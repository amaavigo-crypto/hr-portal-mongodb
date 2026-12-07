/**
 * Meet link automation: the candidate picks the interview time (reached through hiringRouter.ts as /api/recruitment/<action>):
 *
 *   slotplan-list / slotplan-save / slotplan-delete   saved interviewers and times per job and round (used by hiring flows)
 *   book-list / book-create / book-resend / book-close   a candidate's booking links (HR only)
 *   book-public-get / book-public-pick                the candidate's own page (/?book=<token>, no sign-in)
 *   sweepBookings                                     reminders, expiry and HR alerts (server.ts every 30 minutes, and hiring-daily)
 *
 * Booking a time goes through the same scheduleInterview() HR uses, so meeting links, invites and flows behave the same way.
 * Records live in hiringItems: kind slotPlan, booking and ivHold (a short lock so two candidates cannot take one interviewer).
 */
import { createHash, randomBytes } from 'node:crypto';
import { adminDb } from './firebaseAdmin.js';
import { authErrorResponse, requireActiveTenant, type AuthContext } from './authContext.js';
import { designationKey, getApplication, getCompanyName, rateLimited, type ApplicationDoc } from './recruitmentData.js';
import { MANAGE_PERMS, getItem, listItems, newId, putItem, whoIs, type Item, type PipeRequest } from './pipelineApi.js';
import { appBase, clientIp, companyIsActive, findConflicts, resolveFullPanel, scheduleInterview, type PanelMember } from './interviewApi.js';
import { flowAdvanceHook } from './flowApi.js';
import { dispatchLiveEmail } from './serverEmail.js';
import { inApp } from './leaveCore.js';
import { meetSetup, roomBusy, roomClashes } from './meetLinkApi.js';
import { MIN_NOTICE_MINUTES, SHARED_ROOM_GAP_MINUTES, bookingDays, cleanSlots, freeSlots, roundKey, type Busy } from '../../shared/booking.js';
import { toNameCase } from '../../shared/nameCase.js';

type Res = { status: number; json: any };
const db = () => adminDb();
let nowFn: () => Date = () => new Date();
/** Tests move the clock to check reminders and expiry. */
export const __setBookingNow = (f: (() => Date) | null) => { nowFn = f || (() => new Date()); };
let mailer: typeof dispatchLiveEmail = dispatchLiveEmail;
export const __setBookingMailer = (f: typeof dispatchLiveEmail | null) => { mailer = f || dispatchLiveEmail; };

const now = () => nowFn().getTime();
const nowIso = () => nowFn().toISOString();
const str = (v: unknown, max = 300) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max));
const ok = (extra: Record<string, any> = {}): Res => ({ status: 200, json: { success: true, ...extra } });
const fail = (status: number, error: string): Res => ({ status, json: { success: false, error } });
const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MODES = ['Video', 'Phone', 'In person'];
const LIVE = ['OPEN', 'BOOKING'];
const CLAIM_MS = 3 * 60_000;
const canManage = (ctx: AuthContext) => ctx.isCompanyAdmin || MANAGE_PERMS.some((p) => ctx.perms.includes(p));
const whenText = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full', timeStyle: 'short' }) + ' IST';

/** What a set of slots offers: who interviews, how, and when. A saved plan and a one-off booking share this shape. */
interface Offer { round: string; mode: string; durationMinutes: number; location: string; panelIds: string[]; outsiders: { name: string; email: string }[]; guests: string[]; slots: string[] }

async function readOffer(cid: string, b: any, candidateEmail: string, keepSlots: string[] = []): Promise<{ offer?: Offer; error?: string }> {
  const round = str(b.round, 60) || 'Interview';
  const mode = MODES.includes(str(b.mode, 20)) ? str(b.mode, 20) : 'Video';
  const minutes = Number(b.durationMinutes ?? 45);
  if (!Number.isInteger(minutes) || minutes < 10 || minutes > 480) return { error: 'Duration must be between 10 and 480 minutes.' };
  const panelIds = Array.isArray(b.panel) ? b.panel.map((x: any) => str(x, 128)).filter(Boolean) : [];
  const outsiders = (Array.isArray(b.outsiders) ? b.outsiders : []).map((o: any) => ({ name: toNameCase(str(o?.name, 80)), email: str(o?.email, 200).toLowerCase() })).filter((o: any) => o.email || o.name);
  const p = await resolveFullPanel(cid, panelIds, outsiders, candidateEmail);
  if (!p.panel) return { error: p.error || 'Choose the interviewers.' };
  const raw = Array.isArray(b.guests) ? b.guests : String(b.guests || '').split(/[,;\s]+/);
  const guests = [...new Set(raw.map((g: any) => str(g, 200).toLowerCase()).filter(Boolean))] as string[];
  const bad = guests.find((g) => !EMAIL_RE.test(g));
  if (bad) return { error: `"${bad}" is not a valid email address.` };
  if (guests.length > 20) return { error: 'Add up to 20 guests.' };
  const location = str(b.location, 300);
  const slots = [...new Set([...cleanSlots(b.slots, now()), ...keepSlots])].sort();
  return { offer: { round, mode, durationMinutes: minutes, location, panelIds, outsiders, guests, slots } };
}

/** A video interview needs a link: typed in, or made by Google or Teams. Checked early so no candidate is sent a dead end. */
async function linkProblem(cid: string, offer: Offer): Promise<string> {
  if (offer.mode !== 'Video' || /^https?:\/\//i.test(offer.location)) return '';
  const s = await meetSetup(cid);
  return s.automatic || s.link ? '' : 'Add a meeting link, or ask a Company Admin to save a default one or connect Google Calendar (Administration > Integrations), so the candidate gets a link.';
}

/** The saved default link, when a booking made from these slots would meet in that one shared room. Otherwise ''. */
async function sharedRoom(cid: string, offer: Offer): Promise<string> {
  if (offer.mode !== 'Video') return '';
  const s = await meetSetup(cid);
  return s.link && (offer.location === s.link || (!offer.location && !s.automatic)) ? s.link : '';
}

async function panelOf(cid: string, offer: Offer, candidateEmail: string): Promise<PanelMember[] | null> {
  return (await resolveFullPanel(cid, offer.panelIds, offer.outsiders, candidateEmail)).panel || null;
}

async function busyFor(cid: string, panel: PanelMember[], offer: Offer): Promise<Busy[]> {
  const ids = new Set(panel.map((p) => p.uid));
  const own = (await listItems(cid, 'interview')).filter((i) => i.status === 'SCHEDULED' && (i.panel as PanelMember[]).some((p) => ids.has(p.uid))).map((i) => ({ startIso: i.startIso, durationMinutes: i.durationMinutes }));
  const room = await sharedRoom(cid, offer);
  return room ? [...own, ...(await roomBusy(cid, room))] : own;
}

// ------------------------------------------------------------------ saved slots (per job and round)

const planId = (cid: string, designation: string, round: string) => `slotplan_${createHash('sha256').update(`${cid}|${designationKey(designation)}|${roundKey(round)}`).digest('hex').slice(0, 40)}`;

/** The slots saved for this job and round, or the ones saved for any job. */
export async function findPlan(cid: string, designation: string, round: string): Promise<Item | null> {
  return (await getItem(cid, planId(cid, designation, round), 'slotPlan')) || (await getItem(cid, planId(cid, '', round), 'slotPlan'));
}

async function planList(cid: string): Promise<Res> {
  const items = (await listItems(cid, 'slotPlan')).sort((a, b) => `${a.designation}|${a.round}`.localeCompare(`${b.designation}|${b.round}`));
  const out = [];
  for (const p of items) {
    const slots = (p.slots as string[]).filter((s) => Date.parse(s) > now());
    const panel = await panelOf(cid, p as unknown as Offer, '');
    const free = panel ? freeSlots(slots, p.durationMinutes, await busyFor(cid, panel, p as unknown as Offer), now()) : [];
    out.push({ id: p.id, designation: p.designation, round: p.round, mode: p.mode, durationMinutes: p.durationMinutes, location: p.location, panelIds: p.panelIds, outsiders: p.outsiders, guests: p.guests, slots, freeCount: free.length, panelProblem: panel ? '' : 'An interviewer is no longer available. Edit these slots.' });
  }
  return ok({ items: out });
}

async function planSave(ctx: AuthContext, b: any, origin?: string): Promise<Res> {
  const cid = ctx.companyId!;
  const { offer, error } = await readOffer(cid, b, '');
  if (!offer) return fail(400, error!);
  if (!offer.slots.length) return fail(400, 'Add at least one time in the future.');
  const problem = await linkProblem(cid, offer);
  if (problem) return fail(400, problem);
  const designation = str(b.designation, 120);
  const id = planId(cid, designation, offer.round);
  const old = b.id && b.id !== id ? await getItem(cid, str(b.id, 100), 'slotPlan') : null;
  await putItem({ id, companyId: cid, kind: 'slotPlan', designation, ...offer, appUrl: origin || '', createdBy: await whoIs(ctx), createdByUid: ctx.uid, createdByEmail: ctx.email, updatedAt: nowIso() });
  if (old) await db().collection('hiringItems').doc(old.id).delete();
  // Applicants who were waiting for slots get their link now.
  for (const run of await listItems(cid, 'flowRun')) if (run.status === 'WAITING' || run.status === 'STUCK') await flowAdvanceHook(cid, run.applicationId);
  return ok({ id });
}

async function planDelete(cid: string, b: any): Promise<Res> {
  const p = await getItem(cid, str(b.id, 100), 'slotPlan');
  if (!p) return fail(404, 'Not found.');
  await db().collection('hiringItems').doc(p.id).delete();
  return ok({});
}

// ------------------------------------------------------------------ booking links

/** The times and people a booking offers right now: its saved plan (so new times appear on old links) or its own. */
async function offerOf(bk: Item): Promise<Offer | null> {
  if (!bk.planId) return bk.offer as Offer;
  const p = await getItem(bk.companyId, bk.planId, 'slotPlan');
  return p ? (p as unknown as Offer) : null;
}

async function freeFor(bk: Item): Promise<{ offer: Offer; panel: PanelMember[]; free: string[] } | null> {
  const offer = await offerOf(bk);
  if (!offer) return null;
  const panel = await panelOf(bk.companyId, offer, bk.candidateEmail);
  if (!panel) return null;
  return { offer, panel, free: freeSlots(offer.slots, offer.durationMinutes, await busyFor(bk.companyId, panel, offer), now()) };
}

const expired = (bk: Item) => now() >= Date.parse(bk.expiresAt);
const bookingsOf = async (cid: string, applicationId: string) => (await listItems(cid, 'booking')).filter((b) => b.applicationId === applicationId).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

/** Turns off every unused booking link of one applicant. */
export async function closeBookingsFor(cid: string, applicationId: string, reason: string, exceptId = ''): Promise<number> {
  let n = 0;
  for (const bk of await bookingsOf(cid, applicationId)) {
    if (bk.id === exceptId || !LIVE.includes(bk.status)) continue;
    await putItem({ ...bk, status: 'CLOSED', closedReason: reason, updatedAt: nowIso() }); n++;
  }
  return n;
}

/** Changes a booking only if it is still what we expect, so two servers or two clicks cannot both act on it. */
async function claim(id: string, fn: (cur: Item) => Item | null): Promise<Item | null> {
  const ref = db().collection('hiringItems').doc(id);
  let out: Item | null = null;
  await db().runTransaction(async (tx: any) => {
    out = null;
    const s = await tx.get(ref);
    if (!s.exists) return;
    const next = fn(s.data() as Item);
    if (!next) return;
    tx.set(ref, clean(next));
    out = next;
  });
  return out;
}

async function sendLink(bk: Item, kind: 'new' | 'reminder'): Promise<{ ok: boolean; error: string }> {
  const base = appBase(bk.appUrl);
  if (!base) return { ok: false, error: 'The website address (APP_BASE_URL) is not set on the server.' };
  const company = await getCompanyName(bk.companyId);
  const offer = await offerOf(bk);
  try {
    const r = await mailer({
      companyId: bk.companyId, to: bk.candidateEmail, recipientName: bk.candidateName, fromName: company,
      subject: `${kind === 'reminder' ? 'Reminder: choose' : 'Choose'} your interview time - ${bk.positionTitle} at ${company}`,
      body: [`Hello ${bk.candidateName},`, '', kind === 'reminder' ? `You have not chosen a time yet for your ${bk.round} for the ${bk.positionTitle} role.` : `Please choose a time for your ${bk.round} for the ${bk.positionTitle} role at ${company}.`, '',
        `Choose your time: ${base}/?book=${bk.token}`, `It takes about ${offer?.durationMinutes || 45} minutes. Please choose before ${whenText(bk.expiresAt)}.`, 'This link is only for you, so please do not forward it.', '', company].join('\n'),
    });
    return r.success ? { ok: true, error: '' } : { ok: false, error: r.error || r.note || 'The email service did not accept the message.' };
  } catch (e: any) { return { ok: false, error: e?.message || 'The email could not be sent.' }; }
}

/** Tells the HR person who owns this booking, by email and in the app. */
async function tellHr(bk: Item, title: string, text: string): Promise<void> {
  try {
    if (EMAIL_RE.test(bk.createdByEmail || '')) {
      const company = await getCompanyName(bk.companyId);
      await mailer({ companyId: bk.companyId, to: bk.createdByEmail, recipientName: bk.createdBy || '', fromName: company, subject: title, body: `Hello ${bk.createdBy || ''},\n\n${text}\n\nOpen Hiring > Candidates in the HR portal.` });
    }
    if (bk.createdByUid) await inApp(bk.companyId, [bk.createdByUid], title, text, 'hiring-candidates');
  } catch (e: any) { console.warn('[Booking] HR alert failed:', e?.message || e); }
}

interface NewBooking { app: ApplicationDoc; round: string; planId: string; offer: Offer | null; days: number; by: { name: string; uid: string; email: string }; appUrl: string; flowKey?: string }

function bookingDoc(cid: string, id: string, n: NewBooking): Item {
  return {
    id, companyId: cid, kind: 'booking', token: randomBytes(24).toString('hex'), applicationId: n.app.id, candidateName: n.app.name, candidateEmail: n.app.email, positionTitle: n.app.designation,
    round: n.round, planId: n.planId, offer: n.offer, days: n.days, expiresAt: new Date(now() + n.days * 86_400_000).toISOString(), status: 'OPEN', flowKey: n.flowKey || '',
    createdBy: n.by.name, createdByUid: n.by.uid, createdByEmail: n.by.email, appUrl: n.appUrl, createdAt: nowIso(), updatedAt: nowIso(),
  };
}

async function mailAndRecord(bk: Item): Promise<{ ok: boolean; error: string }> {
  const r = await sendLink(bk, 'new');
  await claim(bk.id, (cur) => ({ ...cur, ...(r.ok ? { mailedAt: nowIso(), mailError: '' } : { mailError: r.error.slice(0, 300) }) }));
  return r;
}

const scheduledSameRound = async (cid: string, applicationId: string, round: string) =>
  (await listItems(cid, 'interview')).some((i) => i.applicationId === applicationId && i.status === 'SCHEDULED' && roundKey(i.round) === roundKey(round));

async function bookCreate(ctx: AuthContext, b: any, origin?: string): Promise<Res> {
  const cid = ctx.companyId!;
  const a = await getApplication(cid, str(b.applicationId, 100));
  if (!a) return fail(404, 'Candidate not found.');
  if (a.status === 'Rejected') return fail(409, 'This candidate is marked Rejected.');
  if (!EMAIL_RE.test(a.email || '')) return fail(400, 'This candidate has no email address.');
  if (!appBase(origin)) return fail(400, 'The website address (APP_BASE_URL) is not set on the server.');
  let offer: Offer | null = null;
  let plan: Item | null = null;
  let round = str(b.round, 60) || 'Interview';
  if (b.useSaved) {
    plan = await findPlan(cid, a.designation, round);
    if (!plan) return fail(404, `There are no saved slots for "${round}". Add the times here instead.`);
    round = plan.round;
  } else {
    const r = await readOffer(cid, b, a.email);
    if (!r.offer) return fail(400, r.error!);
    offer = r.offer;
  }
  if (await scheduledSameRound(cid, a.id, round)) return fail(409, `A "${round}" interview is already scheduled. Reschedule or cancel it instead.`);
  const using = offer || (plan as unknown as Offer);
  const problem = await linkProblem(cid, using);
  if (problem) return fail(400, problem);
  const panel = await panelOf(cid, using, a.email);
  if (!panel) return fail(400, 'An interviewer on these slots is no longer available.');
  if (!freeSlots(using.slots, using.durationMinutes, await busyFor(cid, panel, using), now()).length) return fail(400, `Add at least one time that starts more than ${MIN_NOTICE_MINUTES} minutes from now and does not clash with the interviewers' other interviews.`);
  await closeBookingsFor(cid, a.id, 'HR sent a new link');
  const bk = bookingDoc(cid, newId(), { app: a, round, planId: plan?.id || '', offer, days: bookingDays(b.days), by: { name: await whoIs(ctx), uid: ctx.uid, email: ctx.email }, appUrl: origin || '' });
  await putItem(bk);
  const sent = await mailAndRecord(bk);
  await flowAdvanceHook(cid, a.id);
  return ok({ id: bk.id, emailSent: sent.ok, emailError: sent.error });
}

async function bookResend(ctx: AuthContext, b: any, origin?: string): Promise<Res> {
  const cid = ctx.companyId!;
  const bk = await getItem(cid, str(b.id, 100), 'booking');
  if (!bk) return fail(404, 'Booking link not found.');
  if (bk.status === 'BOOKED') return fail(409, 'The candidate has already picked a time.');
  const a = await getApplication(cid, bk.applicationId);
  if (!a || a.status === 'Rejected') return fail(409, 'This candidate can no longer be invited.');
  if (await scheduledSameRound(cid, a.id, bk.round)) return fail(409, `A "${bk.round}" interview is already scheduled.`);
  const stale = bk.status !== 'OPEN' || expired(bk);
  const fresh: Item = {
    ...bk, status: 'OPEN', closedReason: '', appUrl: origin || bk.appUrl, createdBy: await whoIs(ctx), createdByUid: ctx.uid, createdByEmail: ctx.email, updatedAt: nowIso(),
    // A link that had run out or been turned off gets a new address, so the old email stays dead.
    ...(stale ? { token: randomBytes(24).toString('hex'), expiresAt: new Date(now() + bookingDays(bk.days) * 86_400_000).toISOString(), createdAt: nowIso(), remindedAt: '', noSlotsAlertAt: '', mailedAt: '' } : {}),
  };
  const view = await freeFor(fresh);
  if (!view || !view.free.length) return fail(400, 'There are no free times on this link. Send a new link with new times, or add times to the saved slots.');
  await closeBookingsFor(cid, a.id, 'HR sent a new link', bk.id);
  await putItem(fresh);
  const sent = await mailAndRecord(fresh);
  await flowAdvanceHook(cid, a.id);
  return ok({ emailSent: sent.ok, emailError: sent.error });
}

async function bookClose(cid: string, b: any): Promise<Res> {
  const done = await claim(str(b.id, 100), (cur) => (cur.companyId === cid && cur.kind === 'booking' && cur.status === 'OPEN' ? { ...cur, status: 'CLOSED', closedReason: 'HR turned the link off', updatedAt: nowIso() } : null));
  if (!done) return fail(409, 'This link is not open any more.');
  await flowAdvanceHook(cid, done.applicationId);
  return ok({});
}

async function bookList(cid: string, q: any): Promise<Res> {
  const applicationId = str(q.applicationId, 100);
  const items = [];
  for (const bk of (await bookingsOf(cid, applicationId)).slice(0, 10)) {
    const live = bk.status === 'OPEN';
    const view = live ? await freeFor(bk) : null;
    const base = appBase(bk.appUrl);
    items.push({
      id: bk.id, round: bk.round, status: live && expired(bk) ? 'EXPIRED' : bk.status, expiresAt: bk.expiresAt, createdBy: bk.createdBy, createdAt: bk.createdAt,
      closedReason: bk.closedReason || '', mailError: bk.mailedAt ? '' : bk.mailError || '', freeCount: view?.free.length || 0, usesSaved: !!bk.planId,
      link: live && !expired(bk) && base ? `${base}/?book=${bk.token}` : '',
    });
  }
  const a = await getApplication(cid, applicationId);
  const saved = a ? (await listItems(cid, 'slotPlan')).filter((p) => !p.designation || designationKey(p.designation) === designationKey(a.designation)).map((p) => p.round) : [];
  return ok({ items, savedRounds: [...new Set(saved)] });
}

// ------------------------------------------------------------------ the hiring flow's side

/** A flow step set to "Candidate picks it" with no interview yet: send the link once, or say what HR needs to do. */
export async function flowBooking(
  cid: string, run: { id: string; applicationId: string }, step: { id: string; settings: Record<string, any>; ownerUid?: string; title: string }, a: ApplicationDoc,
  owner: { name: string; uid: string; email: string } | null,
): Promise<{ why: string; help?: string }> {
  const round = String(step.settings.round || 'Interview');
  const key = `${run.id}:${step.id}`;
  const all = await bookingsOf(cid, a.id);
  const open = all.find((b) => LIVE.includes(b.status) && !expired(b));
  if (open) {
    const view = await freeFor(open);
    const why = `Waiting for the candidate to pick a time (link open until ${String(open.expiresAt).slice(0, 10)}).`;
    return view && view.free.length ? { why } : { why, help: `The candidate has a booking link but there are no free times left for "${round}". Add times, or schedule it yourself.` };
  }
  const mine = all.filter((b) => b.flowKey === key && b.closedReason !== 'retry');
  const last = mine[0];
  if (last) {
    const why = 'Waiting for HR: the candidate has no working booking link.';
    if (last.status === 'BOOKED') return { why, help: 'The interview the candidate booked was cancelled. Send a new booking link or schedule it yourself.' };
    if (last.status === 'OPEN' || last.status === 'EXPIRED') return { why, help: 'The candidate did not pick a time before the link ran out. Send a new link or schedule it yourself.' };
    return { why, help: 'The booking link was turned off. Send a new link or schedule it yourself.' };
  }
  const waiting = `Waiting to send the booking link for "${round}".`;
  if (!EMAIL_RE.test(a.email || '')) return { why: waiting, help: 'The candidate has no email address. Schedule the interview yourself.' };
  const plan = await findPlan(cid, a.designation, round);
  if (!plan) return { why: waiting, help: `Add interview slots for "${round}" (${a.designation}) under Hiring > Automation > Interview slots. The link is then sent by itself.` };
  const panel = await panelOf(cid, plan as unknown as Offer, a.email);
  if (!panel) return { why: waiting, help: `An interviewer on the "${round}" slots is no longer available. Edit the slots.` };
  if (!freeSlots(plan.slots, plan.durationMinutes, await busyFor(cid, panel, plan as unknown as Offer), now()).length) return { why: waiting, help: `There are no free times left for "${round}". Add more under Hiring > Automation > Interview slots, or schedule it yourself.` };
  const problem = await linkProblem(cid, plan as unknown as Offer);
  if (problem) return { why: waiting, help: problem };
  if (!appBase(plan.appUrl)) return { why: waiting, help: 'The website address (APP_BASE_URL) is not set on the server.' };

  // One id per step and attempt, so two engines running at once send one link.
  const id = `book_${createHash('sha256').update(`${key}|${all.filter((b) => b.flowKey === key).length}`).digest('hex').slice(0, 40)}`;
  const by = owner || { name: plan.createdBy, uid: plan.createdByUid, email: plan.createdByEmail };
  const bk = bookingDoc(cid, id, { app: a, round: plan.round, planId: plan.id, offer: null, days: bookingDays(step.settings.bookingDays), by, appUrl: plan.appUrl, flowKey: key });
  const ref = db().collection('hiringItems').doc(id);
  let created = false;
  await db().runTransaction(async (tx: any) => { const s = await tx.get(ref); if (s.exists) { created = false; return; } created = true; tx.set(ref, clean(bk)); });
  if (!created) return { why: 'The booking link is being sent.' };
  const sent = await mailAndRecord(bk);
  return sent.ok ? { why: `Booking link sent. Waiting for the candidate to pick a time (link open until ${bk.expiresAt.slice(0, 10)}).` }
    : { why: 'The booking link could not be emailed.', help: `The booking link could not be emailed: ${sent.error} Open the candidate and press "Send again".` };
}

/** HR pressed Retry on this step: forget its old link so the app can send a fresh one. */
export async function retryFlowBooking(cid: string, applicationId: string, key: string): Promise<void> {
  for (const bk of await bookingsOf(cid, applicationId)) if (bk.flowKey === key) await putItem({ ...bk, status: bk.status === 'BOOKED' ? bk.status : 'CLOSED', closedReason: 'retry', updatedAt: nowIso() });
}

// ------------------------------------------------------------------ the candidate's page (no sign-in)

async function byToken(token: string): Promise<Item | null> {
  if (!/^[a-f0-9]{48}$/.test(token)) return null;
  const s = await db().collection('hiringItems').where('token', '==', token).get();
  const found = s.docs.map((x: any) => x.data() as Item).find((x: Item) => x.kind === 'booking') || null;
  return found && (await companyIsActive(found.companyId)) ? found : null;
}

/** What the candidate may see: the job, the free times and their own booking. Never who interviews, or anyone's email. */
async function publicState(bk: Item): Promise<Record<string, any>> {
  const base = { companyName: await getCompanyName(bk.companyId), candidateName: bk.candidateName, position: bk.positionTitle, round: bk.round };
  if (bk.status === 'BOOKED') {
    const i = await getItem(bk.companyId, bk.interviewId, 'interview');
    if (!i || i.status === 'CANCELLED') return { ...base, state: 'CLOSED' };
    return { ...base, state: 'BOOKED', startIso: i.startIso, durationMinutes: i.durationMinutes, mode: i.mode, location: i.location };
  }
  if (bk.status === 'CLOSED') return { ...base, state: 'CLOSED' };
  if (bk.status === 'EXPIRED' || expired(bk)) return { ...base, state: 'EXPIRED' };
  const a = await getApplication(bk.companyId, bk.applicationId);
  if (!a || a.status === 'Rejected') return { ...base, state: 'CLOSED' };
  const view = await freeFor(bk);
  if (!view || !view.free.length) return { ...base, state: 'NO_SLOTS' };
  return { ...base, state: 'OPEN', slots: view.free, durationMinutes: view.offer.durationMinutes, mode: view.offer.mode, expiresAt: bk.expiresAt };
}

/** Holds the interviewers for a moment while one booking is written. Returns false when someone else is taking that time. */
async function hold(cid: string, bookingId: string, uids: string[], start: number, minutes: number, room: boolean): Promise<boolean> {
  const ref = db().collection('hiringItems').doc(`ivhold_${cid}`);
  let got = false;
  await db().runTransaction(async (tx: any) => {
    got = false;
    const s = await tx.get(ref);
    const holds: any[] = ((s.exists ? (s.data() as Item).holds : []) || []).filter((h: any) => h.until > now() && h.bookingId !== bookingId);
    const end = start + minutes * 60_000;
    const gap = SHARED_ROOM_GAP_MINUTES * 60_000;
    if (holds.some((h) => (start < h.end && h.start < end && h.uids.some((u: string) => uids.includes(u))) || (room && h.room && start < h.end + gap && h.start < end + gap))) return;
    got = true;
    tx.set(ref, { id: ref.id, companyId: cid, kind: 'ivHold', holds: [...holds, { bookingId, uids, start, end, room, until: now() + CLAIM_MS }] });
  });
  return got;
}

async function release(cid: string, bookingId: string): Promise<void> {
  const ref = db().collection('hiringItems').doc(`ivhold_${cid}`);
  await db().runTransaction(async (tx: any) => {
    const s = await tx.get(ref);
    if (!s.exists) return;
    const cur = s.data() as Item;
    tx.set(ref, { ...cur, holds: (cur.holds || []).filter((h: any) => h.bookingId !== bookingId) });
  });
}

async function publicPick(token: string, slot: string): Promise<Res> {
  const found = await byToken(token);
  if (!found) return fail(404, 'This link is not valid.');
  if (rateLimited(`book-pick-link:${found.id}`, 8, 10 * 60_000)) return fail(429, 'Too many tries. Please wait a few minutes.');
  const state = await publicState(found);
  if (state.state !== 'OPEN' && !(state.state === 'NO_SLOTS' && found.status === 'OPEN')) return fail(409, state.state === 'BOOKED' ? 'You have already booked a time.' : 'This link can no longer be used. Please contact HR.');
  if (await scheduledSameRound(found.companyId, found.applicationId, found.round)) {
    await closeBookingsFor(found.companyId, found.applicationId, 'An interview was already scheduled');
    return fail(409, 'This interview is already scheduled. Please check your email.');
  }
  const bk = await claim(found.id, (cur) => (cur.token === token && (cur.status === 'OPEN' || (cur.status === 'BOOKING' && Date.parse(cur.claimAt) < now() - CLAIM_MS)) ? { ...cur, status: 'BOOKING', claimAt: nowIso() } : null));
  if (!bk) return fail(409, 'Your booking is already being made. Please wait a moment and refresh.');
  const reopen = () => claim(bk.id, (cur) => (cur.status === 'BOOKING' ? { ...cur, status: 'OPEN', claimAt: '' } : null));
  const taken = 'That time has just been taken. Please choose another one.';
  try {
    const view = await freeFor(bk);
    const when = Number.isFinite(Date.parse(slot)) ? new Date(slot).toISOString() : '';
    if (!view || !view.free.includes(when)) { await reopen(); return fail(409, taken); }
    const room = await sharedRoom(bk.companyId, view.offer);
    if (!(await hold(bk.companyId, bk.id, view.panel.map((p) => p.uid), Date.parse(when), view.offer.durationMinutes, !!room))) { await reopen(); return fail(409, taken); }
    try {
      // Checked again while the interviewers are held.
      if ((await findConflicts(bk.companyId, view.panel, when, view.offer.durationMinutes)).length || (room && (await roomClashes(bk.companyId, room, when, view.offer.durationMinutes)).length)) { await reopen(); return fail(409, taken); }
      const o = view.offer;
      const r = await scheduleInterview(bk.companyId, { name: bk.createdBy, email: bk.createdByEmail }, {
        applicationId: bk.applicationId, startIso: when, durationMinutes: o.durationMinutes, round: bk.round, mode: o.mode, location: o.location, panel: o.panelIds, outsiders: o.outsiders, guests: o.guests,
      }, undefined, { requireLink: true, appUrl: bk.appUrl });
      if (r.status !== 200) {
        await reopen();
        await tellHr(bk, `Booking failed: ${bk.candidateName} (${bk.round})`, `${bk.candidateName} tried to book a time but the interview could not be created: ${r.json.error}`);
        return fail(502, 'We could not confirm that time just now. Nothing was booked. HR has been told. Please try again later.');
      }
      const interview = r.json.interview as Item;
      await claim(bk.id, (cur) => ({ ...cur, status: 'BOOKED', claimAt: '', interviewId: interview.id, pickedAt: nowIso() }));
      await closeBookingsFor(bk.companyId, bk.applicationId, 'The candidate booked a time', bk.id);
      await tellHr(bk, `Interview booked: ${bk.candidateName} (${bk.round})`, `${bk.candidateName} chose ${whenText(when)} for the ${bk.round} (${bk.positionTitle}). The invites have been sent.`);
      await flowAdvanceHook(bk.companyId, bk.applicationId);
      return ok(await publicState({ ...bk, status: 'BOOKED', interviewId: interview.id }));
    } finally { await release(bk.companyId, bk.id); }
  } catch (e: any) {
    console.error('[Booking] pick failed:', e);
    await reopen();
    return fail(500, 'Something went wrong. Please try again.');
  }
}

// ------------------------------------------------------------------ reminders, expiry and alerts

export async function sweepBookings(): Promise<{ checked: number; reminded: number; expired: number; alerts: number }> {
  const out = { checked: 0, reminded: 0, expired: 0, alerts: 0 };
  const snap = await db().collection('hiringItems').where('kind', '==', 'booking').get();
  const active = new Map<string, boolean>();
  for (const d of snap.docs) {
    let bk = d.data() as Item;
    if (!LIVE.includes(bk.status)) continue;
    try {
      if (!active.has(bk.companyId)) { const c = await db().collection('companies').doc(bk.companyId).get(); active.set(bk.companyId, c.exists && c.get('status') === 'ACTIVE'); }
      if (!active.get(bk.companyId)) continue;
      out.checked++;
      if (bk.status === 'BOOKING') {
        if (Date.parse(bk.claimAt) > now() - CLAIM_MS) continue;
        const back = await claim(bk.id, (cur) => (cur.status === 'BOOKING' ? { ...cur, status: 'OPEN', claimAt: '' } : null));
        if (!back) continue;
        bk = back;
      }
      const a = await getApplication(bk.companyId, bk.applicationId);
      if (!a || a.status === 'Rejected') { await closeBookingsFor(bk.companyId, bk.applicationId, 'The application was closed'); continue; }
      if (expired(bk)) {
        const mine = await claim(bk.id, (cur) => (cur.status === 'OPEN' ? { ...cur, status: 'EXPIRED', updatedAt: nowIso() } : null));
        if (!mine) continue;
        out.expired++;
        await tellHr(mine, `No time picked: ${mine.candidateName} (${mine.round})`, `${mine.candidateName} did not pick a time before the booking link ran out. Send a new link or schedule the interview yourself.`);
        await flowAdvanceHook(mine.companyId, mine.applicationId);
        continue;
      }
      if (!bk.mailedAt) { await mailAndRecord(bk); continue; }
      const view = await freeFor(bk);
      if (!view || !view.free.length) {
        const mine = await claim(bk.id, (cur) => (cur.status === 'OPEN' && !cur.noSlotsAlertAt ? { ...cur, noSlotsAlertAt: nowIso() } : null));
        if (mine) { out.alerts++; await tellHr(mine, `No free times left: ${mine.candidateName} (${mine.round})`, `${mine.candidateName} has a booking link but there are no free times on it. Add times to the saved slots, send a new link, or schedule the interview yourself.`); }
        continue;
      }
      if (bk.noSlotsAlertAt) await claim(bk.id, (cur) => ({ ...cur, noSlotsAlertAt: '' }));
      // One reminder, in the last day of the link, and not straight after it was sent.
      if (!bk.remindedAt && Date.parse(bk.expiresAt) - now() <= 86_400_000 && now() - Date.parse(bk.mailedAt) >= 6 * 3600_000) {
        const mine = await claim(bk.id, (cur) => (cur.status === 'OPEN' && !cur.remindedAt ? { ...cur, remindedAt: nowIso() } : null));
        if (mine && (await sendLink(mine, 'reminder')).ok) out.reminded++;
      }
    } catch (e: any) { console.warn('[Booking] sweep failed for one link:', e?.message || e); }
  }
  return out;
}

// ------------------------------------------------------------------ router

const ROUTES: Record<string, 'GET' | 'POST'> = {
  'slotplan-list': 'GET', 'slotplan-save': 'POST', 'slotplan-delete': 'POST', 'book-list': 'GET', 'book-create': 'POST', 'book-resend': 'POST', 'book-close': 'POST',
  'book-public-get': 'GET', 'book-public-pick': 'POST',
};

export async function routeBooking(r: PipeRequest): Promise<Res | null> {
  const method = ROUTES[r.action];
  if (!method) return null;
  try {
    if (r.method !== method) return fail(405, 'Method not allowed.');
    const b = r.body && typeof r.body === 'object' ? r.body : {};
    if (r.action.startsWith('book-public-')) {
      const ip = clientIp(r.headers);
      if (rateLimited(`${r.action}:${ip}`, r.action === 'book-public-get' ? 40 : 10)) return fail(429, 'Too many requests. Please try again in a minute.');
      if (r.action === 'book-public-pick') return await publicPick(str(b.token, 80), str(b.slot, 40));
      const bk = await byToken(str(r.query.token, 80));
      return bk ? ok(await publicState(bk)) : fail(404, 'This link is not valid.');
    }
    const ctx = await requireActiveTenant(r.headers);
    if (!ctx.companyId) return fail(403, 'Open this as a company user.');
    if (!canManage(ctx)) return fail(403, 'Only the people who manage hiring can do this.');
    const cid = ctx.companyId;
    switch (r.action) {
      case 'slotplan-list': return await planList(cid);
      case 'slotplan-save': return await planSave(ctx, b, r.origin);
      case 'slotplan-delete': return await planDelete(cid, b);
      case 'book-list': return await bookList(cid, r.query);
      case 'book-create': return await bookCreate(ctx, b, r.origin);
      case 'book-resend': return await bookResend(ctx, b, r.origin);
      default: return await bookClose(cid, b);
    }
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return known;
    console.error('[Booking] error:', err);
    return fail(500, 'The booking request failed.');
  }
}
