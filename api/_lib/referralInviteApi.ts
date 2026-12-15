/**
 * Refer by email: an employee enters a friend's email and the role. The friend gets a private link, fills in their own
 * details and resume, and lands in Candidates as a referral credited to the employee.
 *
 *   ref-invite          any signed-in employee: send an invite
 *   ref-invite-get      public, by link: the role and who referred them
 *   ref-invite-submit   public, by link: the friend's application (once per link)
 */
import { randomBytes } from 'node:crypto';
import { adminDb } from './firebaseAdmin.js';
import { authErrorResponse, requireActiveTenant } from './authContext.js';
import { createApplication, getCompanyName, normalizeApplicationInput, rateLimited } from './recruitmentData.js';
import { getRequisition, listItems, newId, putItem, whoIs, type Item, type PipeRequest } from './pipelineApi.js';
import { appBase } from './interviewApi.js';
import { uploadedResume } from './resumeFiles.js';
import { dispatchLiveEmail } from './serverEmail.js';
import { logEvent } from './candidateEvents.js';

type Res = { status: number; json: any };
const db = () => adminDb();
const nowIso = () => new Date().toISOString();
const ok = (extra: Record<string, any> = {}): Res => ({ status: 200, json: { success: true, ...extra } });
const fail = (status: number, error: string): Res => ({ status, json: { success: false, error } });
const str = (v: unknown, max = 300) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max));
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_DAYS = 14;
const clientIp = (h: Record<string, any>) => String(h?.['x-real-ip'] || String(h?.['x-forwarded-for'] || '').split(',').pop() || '').trim() || 'unknown';

let mailer = dispatchLiveEmail;
export const __setInviteMailer = (fn: typeof dispatchLiveEmail | null) => { mailer = fn || dispatchLiveEmail; };

async function byToken(token: string): Promise<Item | null> {
  if (!/^[a-f0-9]{40}$/.test(token)) return null;
  const snap = await db().collection('hiringItems').where('kind', '==', 'refInvite').where('token', '==', token).limit(1).get();
  return snap.docs.length ? (snap.docs[0].data() as Item) : null;
}

const expired = (it: Item) => Date.parse(String(it.expiresAt || '')) < Date.now();

async function invite(r: PipeRequest): Promise<Res> {
  const ctx = await requireActiveTenant(r.headers);
  if (!ctx.companyId) return fail(403, 'Open this as a company user.');
  const cid = ctx.companyId;
  if (rateLimited(`ref-invite:${ctx.uid}`, 20, 3600_000)) return fail(429, 'You have sent many invites in the last hour. Please try again later.');
  const b = r.body && typeof r.body === 'object' ? r.body : {};
  const email = str(b.email, 200).toLowerCase();
  if (!EMAIL_RE.test(email)) return fail(400, 'Enter their email address.');
  if (email === String(ctx.email || '').toLowerCase()) return fail(400, 'You cannot refer yourself.');
  const req = await getRequisition(cid, str(b.requisitionId, 100));
  if (!req || req.status !== 'JOB_OPEN') return fail(404, 'That job is not open for referrals.');
  const base = appBase(r.origin);
  if (!base) return fail(400, 'The website address (APP_BASE_URL) is not set on the server.');
  const who = await whoIs(ctx);
  const company = await getCompanyName(cid);
  const token = randomBytes(20).toString('hex');
  const it: Item = {
    id: newId(), companyId: cid, kind: 'refInvite', token, email, name: str(b.name, 120), note: str(b.note, 1000),
    requisitionId: req.id, positionTitle: req.positionTitle, referrerUid: ctx.uid, referrerName: who,
    status: 'SENT', createdAt: nowIso(), expiresAt: new Date(Date.now() + VALID_DAYS * 86400000).toISOString(),
  };
  await putItem(it);
  const link = `${base}/?refer=${token}`;
  const hello = it.name ? `Hi ${String(it.name).split(/\s+/)[0]},` : 'Hi,';
  let sent = false;
  try {
    sent = !!(await mailer({
      companyId: cid, to: email, recipientName: it.name || email, fromName: company,
      subject: `${who} referred you for ${req.positionTitle} at ${company}`,
      body: `${hello}\n\n${who} thinks you would be a great fit for the ${req.positionTitle} role at ${company}${it.note ? ` and wrote:\n\n"${it.note}"` : '.'}\n\nIf you are interested, apply here (takes two minutes, attach your resume):\n${link}\n\nThe link works for ${VALID_DAYS} days and can be used once.\n\n${company} Hiring Team`,
    })).success;
  } catch { sent = false; }
  if (!sent) await db().collection('hiringItems').doc(it.id).update({ status: 'EMAIL_FAILED' });
  return ok({ id: it.id, emailSent: sent, link: sent ? undefined : link });
}

async function inviteGet(r: PipeRequest): Promise<Res> {
  if (rateLimited(`ref-invite-get:${clientIp(r.headers)}`, 60)) return fail(429, 'Too many requests. Please try again in a minute.');
  const it = await byToken(str(r.query?.token, 60));
  if (!it) return fail(404, 'This link is not valid.');
  if (it.status === 'SUBMITTED') return fail(409, 'This link has already been used to apply.');
  if (expired(it)) return fail(410, 'This link has expired. Ask the person who referred you to send a new one.');
  const req = await getRequisition(it.companyId, it.requisitionId);
  if (!req || req.status !== 'JOB_OPEN') return fail(409, 'This role is no longer open.');
  return ok({
    company: await getCompanyName(it.companyId), referrerName: it.referrerName, name: it.name || '', email: it.email,
    job: { title: str(req.positionTitle, 120), department: str(req.departmentName, 120), location: str(req.location, 120), workMode: str(req.workMode, 20), description: String(req.jd?.text || '').slice(0, 20000) },
  });
}

async function inviteSubmit(r: PipeRequest): Promise<Res> {
  const ip = clientIp(r.headers);
  if (rateLimited(`ref-invite-submit:${ip}`, 5)) return fail(429, 'Too many attempts. Please try again in a minute.');
  const b = r.body && typeof r.body === 'object' ? r.body : {};
  const it = await byToken(str(b.token, 60));
  if (!it) return fail(404, 'This link is not valid.');
  if (it.status === 'SUBMITTED') return fail(409, 'This link has already been used to apply.');
  if (expired(it)) return fail(410, 'This link has expired. Ask the person who referred you to send a new one.');
  if (b.consent !== true) return fail(400, 'Please tick the consent box to apply.');
  const cid = it.companyId;
  const req = await getRequisition(cid, it.requisitionId);
  if (!req || req.status !== 'JOB_OPEN') return fail(409, 'This role is no longer open.');
  const { value, error } = normalizeApplicationInput({ name: str(b.name, 120), email: str(b.email, 200), mobile: str(b.mobile, 30), designation: req.positionTitle, resume_url: str(b.resumeUrl, 500), requisition_id: req.id });
  if (!value) return fail(400, error || 'Check your details.');
  if (value.mobile.replace(/\D/g, '').length < 7) return fail(400, 'Enter your phone number.');
  const file = uploadedResume(cid, b.resume);
  if (file.error) return fail(400, file.error);
  if (!file.prepare && !value.resumeUrl) return fail(400, 'Attach your resume as a PDF or Word (.docx) file.');
  // Claim the link first so a double click cannot apply twice.
  let claimed = false;
  await db().runTransaction(async (tx: any) => {
    const ref = db().collection('hiringItems').doc(it.id);
    const snap = await tx.get(ref);
    if (!snap.exists || snap.get('status') === 'SUBMITTED') return;
    tx.update(ref, { status: 'SUBMITTED', submittedAt: nowIso() });
    claimed = true;
  });
  if (!claimed) return fail(409, 'This link has already been used to apply.');
  const res = await createApplication(cid, { ...value, requisitionId: req.id }, 'REFERRAL', {
    protectExisting: true,
    fields: { referredByName: it.referrerName } as any,
    ...(file.prepare ? { prepare: file.prepare } : {}),
  });
  const prior = (await listItems(cid, 'referral')).find((x) => x.applicationId === res.id && x.referrerUid === it.referrerUid);
  if (!prior) {
    await putItem({ id: newId(), companyId: cid, kind: 'referral', applicationId: res.id, requisitionId: req.id, positionTitle: req.positionTitle, candidateName: value.name, referrerUid: it.referrerUid, referrerName: it.referrerName, note: it.note || '', viaInvite: it.id, createdAt: nowIso() });
  }
  await db().collection('hiringItems').doc(it.id).update({ applicationId: res.id });
  await logEvent(cid, res.id, 'system', `Applied through a referral link from ${it.referrerName}.`, value.name);
  return ok({ message: 'Thank you. Your application has been received.' });
}

const ROUTES: Record<string, 'GET' | 'POST'> = { 'ref-invite': 'POST', 'ref-invite-get': 'GET', 'ref-invite-submit': 'POST' };

export async function routeReferralInvite(r: PipeRequest): Promise<Res | null> {
  const method = ROUTES[r.action];
  if (!method) return null;
  try {
    if (r.method !== method) return fail(405, 'Method not allowed.');
    if (r.action === 'ref-invite') return await invite(r);
    if (r.action === 'ref-invite-get') return await inviteGet(r);
    return await inviteSubmit(r);
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return { status: known.status, json: known.json };
    console.error('[Referral invite] error:', err);
    return fail(500, err?.message || 'Referral request failed.');
  }
}

/** Invites the employee sent that have not turned into an application yet (shown in My referrals). */
export async function pendingInvites(cid: string, uid: string | null): Promise<Item[]> {
  return (await listItems(cid, 'refInvite')).filter((x) => (!uid || x.referrerUid === uid) && x.status !== 'SUBMITTED');
}
