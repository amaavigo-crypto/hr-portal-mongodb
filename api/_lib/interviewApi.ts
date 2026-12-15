/**
 * Hiring pipeline, part 2 (reached through hiringRouter.ts as /api/recruitment/<action>):
 *
 *   screen-get / screen-save                    HR screening call: answers, notes, communication rating, outcome
 *   assess-list / assess-assign / assess-result tests and assignments with a pass mark
 *   int-schedule / int-reschedule / int-cancel  interviews with a Google Meet link (when the company connected Google), extra guests, and a calendar invite (.ics) emailed to the candidate, panel and guests
 *   int-list                                    HR sees every interview; an interviewer sees the ones they are on
 *   int-panel-skip                              HR releases an interviewer who cannot give feedback, so the interview is not stuck (reason kept)
 *   int-feedback-get / int-feedback-submit      blind scorecards (see shared/interviewEngine.ts)
 *   int-brief                                   candidate resume and job details for the people on an interview
 *   fb-public-get / fb-public-submit            an outside interviewer's own feedback page (/?feedback=<token>, no sign-in)
 *   int-ai-summary                              summary of the panel's feedback, once everyone has submitted
 *   int-send-reminders                          emails the 24-hour and 1-hour reminders that are due (cron or HR)
 *   cand-detail / pipe-board                    one candidate with everything, and the board of all candidates
 */
import { flowAdvanceHook } from './flowApi.js';
import { createTeamsMeeting, sendWhatsApp } from './integrations.js';
import { cancelGoogleMeeting, createGoogleMeeting, updateGoogleMeeting } from './googleCalendar.js';
import { adminDb } from './firebaseAdmin.js';
import { createHash, randomBytes } from 'node:crypto';
import { inApp } from './leaveCore.js';
import { listJobDescriptions } from './jobDescriptions.js';
import { meetSetup, roomClashes } from './meetLinkApi.js';
import { authErrorResponse, requireActiveTenant, type AuthContext } from './authContext.js';
import { designationKey, getApplication, getCompanyName, listApplications, rateLimited, type ApplicationDoc } from './recruitmentData.js';
import { dispatchLiveEmail } from './serverEmail.js';
import { MANAGE_PERMS, getItem, listItems, newId, putItem, requisitionForApplication, saveRating, scoreFor, whoIs, type Item, type PipeRequest } from './pipelineApi.js';
import {
  DEFAULT_CRITERIA, RECOMMENDATION_LABEL, blindView, buildIcs, reminderTimes, summarise, validateScorecard, type Scorecard,
} from '../../shared/interviewEngine.js';
import { toNameCase } from '../../shared/nameCase.js';
import { stagesFor } from './hiringStageData.js';

type Result = { status: number; json: any };
const db = () => adminDb();
const nowIso = () => new Date().toISOString();
const str = (v: unknown, max = 300) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max));
const num = (v: unknown): number | null => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const ok = (extra: Record<string, any> = {}): Result => ({ status: 200, json: { success: true, ...extra } });
const fail = (status: number, error: string, extra: Record<string, any> = {}): Result => ({ status, json: { success: false, error, ...extra } });
export const companyIsActive = async (cid: string): Promise<boolean> => { const c = await db().collection('companies').doc(cid).get(); return c.exists && c.get('status') === 'ACTIVE'; };
export const clientIp = (h: Record<string, any>) => String(h?.['x-real-ip'] || String(h?.['x-forwarded-for'] || '').split(',')[0] || 'unknown').trim().slice(0, 80);
const isManager = (ctx: AuthContext) => ctx.isCompanyAdmin || MANAGE_PERMS.some((p) => ctx.perms.includes(p));
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ------------------------------------------------------------------ screening

const OUTCOMES = ['PASS', 'HOLD', 'FAIL'] as const;
const OUTCOME_STAGE: Record<string, string> = { PASS: 'Shortlisted', HOLD: 'On Hold', FAIL: 'Rejected' };

async function screenGet(cid: string, q: any): Promise<Result> {
  const items = await listItems(cid, 'screening');
  return ok({ screening: items.find((s) => s.applicationId === str(q.applicationId, 100)) || null });
}

async function screenSave(ctx: AuthContext, b: any): Promise<Result> {
  const cid = ctx.companyId!;
  const a = await getApplication(cid, str(b.applicationId, 100));
  if (!a) return fail(404, 'Candidate not found.');
  const outcome = str(b.outcome, 10);
  if (!OUTCOMES.includes(outcome as any)) return fail(400, 'Choose an outcome: pass, hold or fail.');
  const notes = str(b.notes, 3000);
  if (outcome === 'FAIL' && !notes) return fail(400, 'Add a note explaining why the candidate did not pass.');
  const comm = num(b.communication);
  if (comm !== null && (comm < 0 || comm > 100)) return fail(400, 'Communication must be between 0 and 100.');
  const ans = b.answers && typeof b.answers === 'object' ? b.answers : {};
  const answers = {
    currentCtcLpa: num(ans.currentCtcLpa), expectedCtcLpa: num(ans.expectedCtcLpa), noticePeriod: str(ans.noticePeriod, 60),
    relocation: str(ans.relocation, 60), availability: str(ans.availability, 100), reasonForChange: str(ans.reasonForChange, 500),
  };
  for (const k of ['currentCtcLpa', 'expectedCtcLpa'] as const) if (answers[k] !== null && (answers[k]! < 0 || answers[k]! > 1000)) return fail(400, 'CTC must be in lakhs per annum.');
  const prior = (await listItems(cid, 'screening')).find((s) => s.applicationId === a.id);
  const who = await whoIs(ctx);
  const it: Item = { id: prior?.id || newId(), companyId: cid, kind: 'screening', applicationId: a.id, answers, notes, communication: comm, outcome, screenedBy: who, screenedAt: nowIso(), history: [...(prior?.history || []), { at: nowIso(), by: who, outcome }].slice(-10) };
  await putItem(it);

  // Keep the candidate database in step with what was learned on the call.
  const patch: Record<string, any> = { updatedAt: nowIso() };
  if (answers.currentCtcLpa !== null) patch.currentCtcLpa = answers.currentCtcLpa;
  if (answers.expectedCtcLpa !== null) patch.expectedCtcLpa = answers.expectedCtcLpa;
  if (answers.noticePeriod) patch.noticePeriod = answers.noticePeriod;
  // Only move candidates who have not progressed further: a screening note must not pull someone back from interview.
  if (['New Applicant', 'On Hold', 'Shortlisted'].includes(a.status)) patch.status = OUTCOME_STAGE[outcome];
  await db().collection('applications').doc(a.id).update(patch);
  if (comm !== null) await saveRating(ctx, a.id, { communication: comm });
  await flowAdvanceHook(cid, a.id);
  return ok({ screening: it, stage: patch.status || a.status });
}

// ------------------------------------------------------------------ assessments

const ASSESS_TYPES = ['TECHNICAL', 'APTITUDE', 'ASSIGNMENT', 'OTHER'];

/** App-given tests carry a secret link and the answer key. HR sees the result, never those. */
const assessView = (it: Item): Item => { const { token, questions, answers, mailClaim, ...rest } = it as any; return { ...rest, questionCount: Array.isArray(questions) ? questions.length : rest.totalQuestions }; };

async function assessList(cid: string, q: any): Promise<Result> {
  let items = await listItems(cid, 'assessment');
  if (q.applicationId) items = items.filter((i) => i.applicationId === String(q.applicationId));
  return ok({ items: items.map(assessView).sort((a, b) => String(b.assignedAt).localeCompare(String(a.assignedAt))) });
}

async function assessAssign(ctx: AuthContext, b: any): Promise<Result> {
  const cid = ctx.companyId!;
  const a = await getApplication(cid, str(b.applicationId, 100));
  if (!a) return fail(404, 'Candidate not found.');
  const title = str(b.title, 120);
  if (!title) return fail(400, 'Give the assessment a title.');
  const type = ASSESS_TYPES.includes(str(b.type, 20)) ? str(b.type, 20) : 'TECHNICAL';
  const maxScore = num(b.maxScore) ?? 100;
  const passScore = num(b.passScore) ?? Math.round(maxScore * 0.6);
  if (maxScore <= 0 || maxScore > 1000) return fail(400, 'Maximum score is not valid.');
  if (passScore < 0 || passScore > maxScore) return fail(400, 'The pass mark must be between 0 and the maximum score.');
  const link = str(b.link, 500);
  if (link && !/^https?:\/\//i.test(link)) return fail(400, 'The link must start with http:// or https://.');
  const it: Item = { id: newId(), companyId: cid, kind: 'assessment', applicationId: a.id, candidateName: a.name, title, type, link, dueOn: str(b.dueOn, 10), maxScore, passScore, status: 'ASSIGNED', assignedAt: nowIso(), assignedBy: await whoIs(ctx) };
  await putItem(it);
  if (EMAIL_RE.test(a.email)) {
    await safeMail(cid, a.email, a.name, `Assessment for ${a.designation}: ${title}`, [`Hello ${a.name},`, '', `As the next step for the ${a.designation} role, please complete: ${title}.`, link ? `Link: ${link}` : '', it.dueOn ? `Please finish by ${it.dueOn}.` : '', '', 'Thank you.'].filter((x, i, arr) => !(x === '' && arr[i - 1] === '')).join('\n'));
  }
  return ok({ item: it });
}

async function assessResult(ctx: AuthContext, b: any): Promise<Result> {
  const cid = ctx.companyId!;
  const it = await getItem(cid, str(b.id, 100), 'assessment');
  if (!it) return fail(404, 'Assessment not found.');
  if (it.mode === 'AI_TEST') return fail(400, 'This test is marked automatically when the candidate hands it in.');
  const score = num(b.score);
  if (score === null || score < 0 || score > it.maxScore) return fail(400, `Score must be between 0 and ${it.maxScore}.`);
  const next: Item = { ...it, score, status: 'SCORED', result: score >= it.passScore ? 'PASS' : 'FAIL', notes: str(b.notes, 1000), scoredAt: nowIso(), scoredBy: await whoIs(ctx) };
  await putItem(next);
  await flowAdvanceHook(cid, it.applicationId);
  return ok({ item: next });
}

// ------------------------------------------------------------------ interviews

export interface PanelMember { uid: string; name: string; email: string; external?: boolean }

let mailer: typeof dispatchLiveEmail = dispatchLiveEmail;
/** Tests replace the mail sender (pass null to restore the real one). */
export const __setInterviewMailer = (fn: typeof dispatchLiveEmail | null) => { mailer = fn || dispatchLiveEmail; };

async function safeMail(cid: string, to: string, name: string, subject: string, body: string, ics?: { content: string; method: 'REQUEST' | 'CANCEL' }): Promise<boolean> {
  try {
    const r = await mailer({ companyId: cid, to, recipientName: name, subject, body, ics });
    return !!r.success;
  } catch (e: any) {
    console.warn('[Interview] email failed:', e?.message || e);
    return false;
  }
}

/** Panel members are given as employee ids or sign-in ids; both are looked up in this company's employees only. */
async function resolvePanel(cid: string, raw: unknown): Promise<{ panel?: PanelMember[]; error?: string }> {
  const ids = Array.isArray(raw) ? raw.map((x) => str(x, 100)).filter(Boolean) : [];
  if (!ids.length) return { error: 'Add at least one interviewer.' };
  if (ids.length > 8) return { error: 'A panel can have up to 8 interviewers.' };
  const snap = await db().collection('employees').where('companyId', '==', cid).get();
  const panel: PanelMember[] = [];
  for (const id of new Set(ids)) {
    const d = snap.docs.find((x) => x.id === id || x.get('authUid') === id);
    if (!d || d.get('active') === false) return { error: 'One of the interviewers was not found in your company.' };
    panel.push({ uid: String(d.get('authUid') || d.id), name: String(d.get('name') || ''), email: String(d.get('email') || '') });
  }
  return { panel };
}

export const MAX_OUTSIDERS = 5;
export const outsiderUid = (email: string) => `ext_${createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 24)}`;

/** Employees chosen as interviewers, plus outside interviewers (name and email, no login). Together they are the panel. */
export async function resolveFullPanel(cid: string, ids: unknown, outsiders: unknown, candidateEmail: string): Promise<{ panel?: PanelMember[]; error?: string }> {
  const rawOut = Array.isArray(outsiders) ? outsiders : [];
  if (rawOut.length > MAX_OUTSIDERS) return { error: `Add up to ${MAX_OUTSIDERS} outside interviewers.` };
  const internalIds = Array.isArray(ids) ? ids.filter(Boolean) : [];
  let panel: PanelMember[] = [];
  if (internalIds.length || !rawOut.length) {
    const r = await resolvePanel(cid, internalIds);
    if (!r.panel) return r;
    panel = r.panel;
  }
  if (rawOut.length) {
    const staff = await db().collection('employees').where('companyId', '==', cid).get();
    const staffEmails = new Set(staff.docs.filter((d: any) => d.get('active') !== false).map((d: any) => String(d.get('email') || '').trim().toLowerCase()));
    for (const o of rawOut as any[]) {
      const email = str(o?.email, 200).toLowerCase();
      if (!EMAIL_RE.test(email)) return { error: `"${email || str(o?.name, 60)}" needs a valid email address.` };
      if (email === candidateEmail.trim().toLowerCase()) return { error: 'The candidate cannot be an interviewer.' };
      if (staffEmails.has(email)) return { error: `${email} works in your company. Choose them in the interviewers list instead.` };
      const uid = outsiderUid(email);
      if (!panel.some((p) => p.uid === uid)) panel.push({ uid, name: toNameCase(str(o?.name, 80)) || email.split('@')[0], email, external: true });
    }
  }
  if (panel.length > 8) return { error: 'A panel can have up to 8 interviewers.' };
  return { panel };
}

const overlaps = (aStart: number, aMin: number, bStart: number, bMin: number) => aStart < bStart + bMin * 60000 && bStart < aStart + aMin * 60000;

export async function findConflicts(cid: string, panel: PanelMember[], startIso: string, minutes: number, ignoreId?: string): Promise<{ name: string; with: string; at: string }[]> {
  const start = new Date(startIso).getTime();
  const out: { name: string; with: string; at: string }[] = [];
  for (const i of await listItems(cid, 'interview')) {
    if (i.status !== 'SCHEDULED' || i.id === ignoreId) continue;
    if (!overlaps(start, minutes, new Date(i.startIso).getTime(), i.durationMinutes)) continue;
    for (const p of panel) if ((i.panel as PanelMember[]).some((q) => q.uid === p.uid)) out.push({ name: p.name, with: i.candidateName, at: i.startIso });
  }
  return out;
}

/** Extra people who should be in the meeting but are not interviewers (they get the invite, not a scorecard). */
const guestList = (i: Item): string[] => (Array.isArray(i.guests) ? i.guests : []).map((g: any) => String(g || '').trim().toLowerCase()).filter((g: string) => EMAIL_RE.test(g));

/** A signed-in person added to the meeting as a guest (matched by email). Their feedback is welcome but never blocks the interview. */
const isGuestOf = (i: Item, ctx: AuthContext): boolean => !!ctx.email && guestList(i).includes(ctx.email.trim().toLowerCase());
const isPanelOf = (i: Item, ctx: AuthContext): boolean => (i.panel as PanelMember[]).some((p) => p.uid === ctx.uid);

function inviteFor(i: Item, organizer: { name: string; email: string }, cancel = false): string {
  return buildIcs({
    uid: `${i.id}@amaavigo-hiring`, startIso: i.startIso, durationMinutes: i.durationMinutes, sequence: i.sequence, cancel,
    title: `${i.round}: ${i.candidateName} for ${i.positionTitle}`,
    description: `${i.mode} interview for ${i.positionTitle}.${i.location ? `\n${i.location}` : ''}`,
    location: i.location || i.mode, organizerName: organizer.name, organizerEmail: organizer.email,
    attendees: [{ name: i.candidateName, email: i.candidateEmail }, ...(i.panel as PanelMember[]).map((p) => ({ name: p.name, email: p.email })), ...guestList(i).map((email) => ({ name: email.split('@')[0], email }))].filter((x) => EMAIL_RE.test(x.email)),
  });
}

const whenText = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full', timeStyle: 'short' }) + ' IST';

/** The website address used inside emails: the server setting first, otherwise the address a signed-in HR person was using. Never taken from a public page. */
export const appBase = (saved?: string): string => (process.env.APP_BASE_URL || process.env.APP_URL || saved || '').trim().replace(/\/+$/, '');

// ------------------------------------------------------------------ private feedback links for outside interviewers

/** A link stays usable until this long after the interview ends. */
export const FEEDBACK_LINK_DAYS = 7;
const linkId = (token: string) => `fbl_${createHash('sha256').update(token).digest('hex')}`;

/** Only a fingerprint of the token is stored, so the database never holds a usable link. */
export async function feedbackLink(i: Item, uid: string, base: string): Promise<string> {
  const token = randomBytes(24).toString('hex');
  await putItem({ id: linkId(token), companyId: i.companyId, kind: 'fbLink', interviewId: i.id, uid, createdAt: nowIso() });
  return `${base}/?feedback=${token}`;
}

/** Who on this interview signs in to the app: employees on the panel, and guests whose email is an active employee's. */
async function signedInPeople(i: Item): Promise<{ uid: string; email: string }[]> {
  const out = (i.panel as PanelMember[]).filter((p) => !p.external).map((p) => ({ uid: p.uid, email: p.email.trim().toLowerCase() }));
  const guests = guestList(i);
  if (guests.length) {
    const staff = await db().collection('employees').where('companyId', '==', i.companyId).get();
    for (const d of staff.docs) {
      const email = String(d.get('email') || '').trim().toLowerCase();
      if (d.get('active') !== false && guests.includes(email) && !out.some((x) => x.email === email)) out.push({ uid: String(d.get('authUid') || d.id), email });
    }
  }
  return out;
}

/** The line that tells an interviewer where to give feedback. Empty when there is nothing safe to link to. */
async function feedbackLine(i: Item, p: { email: string; uid?: string; external?: boolean }, signedIn: Set<string>): Promise<string> {
  const base = appBase(i.appUrl);
  if (!base) return '';
  if (p.external && p.uid) return `Give your feedback after the interview (a private link for you only, please do not forward it): ${await feedbackLink(i, p.uid, base)}`;
  return signedIn.has(p.email.trim().toLowerCase()) ? `Give feedback after the interview (sign in first): ${base}/?interview=${i.id}` : '';
}

type InviteKind = 'new' | 'moved' | 'cancelled';

async function sendInvites(i: Item, organizer: { name: string; email: string }, kind: InviteKind, only?: PanelMember[]): Promise<number> {
  const cancel = kind === 'cancelled';
  const ics = { content: inviteFor(i, organizer, cancel), method: (cancel ? 'CANCEL' : 'REQUEST') as 'REQUEST' | 'CANCEL' };
  let sent = 0;
  const verb = kind === 'new' ? 'scheduled' : kind === 'moved' ? 'rescheduled' : 'cancelled';
  const everyone: (PanelMember & { candidate?: boolean })[] = [
    { uid: '', name: i.candidateName, email: i.candidateEmail, candidate: true }, ...(i.panel as PanelMember[]),
    ...guestList(i).map((email) => ({ uid: '', name: email.split('@')[0], email })),
  ];
  const people = only || everyone;
  const signedIn = cancel ? [] : await signedInPeople(i);
  const signedInEmails = new Set(signedIn.map((x) => x.email));
  for (const p of people as (PanelMember & { candidate?: boolean })[]) {
    if (!EMAIL_RE.test(p.email)) continue;
    const feedback = cancel || p.candidate ? '' : await feedbackLine(i, p, signedInEmails);
    const lines = [
      `Hello ${p.name},`, '',
      only ? `You have been taken off the ${i.round} with ${i.candidateName} for ${i.positionTitle}. You do not need to attend.`
        : p.candidate ? `Your ${i.round} for ${i.positionTitle} has been ${verb}.` : `${i.round} with ${i.candidateName} for ${i.positionTitle} has been ${verb}.`,
      cancel ? '' : `When: ${whenText(i.startIso)} (${i.durationMinutes} minutes)`,
      cancel ? '' : `Mode: ${i.mode}${i.location && !/^https?:\/\//i.test(i.location) ? ` - ${i.location}` : ''}`,
      cancel || !/^https?:\/\//i.test(i.location || '') ? '' : `Join link: ${i.location}`,
      !cancel && p.candidate && i.mode === 'Video' && i.meetProvider === 'default' ? "You may need to wait until you're let in." : '',
      '', feedback,
      '', cancel ? 'The calendar event has been cancelled.' : 'A calendar invite is attached.',
    ].filter((x, idx, arr) => !(x === '' && arr[idx - 1] === ''));
    if (await safeMail(i.companyId, p.email, p.name, `${cancel ? 'Cancelled: ' : ''}${i.round} - ${i.candidateName} - ${i.positionTitle}`, lines.join('\n'), ics)) sent++;
  }
  // The same news in the app for everyone who signs in.
  const targets = only ? only.filter((p) => !p.external && p.uid).map((p) => p.uid) : (cancel ? await signedInPeople(i) : signedIn).map((x) => x.uid);
  const title = only ? `Taken off an interview: ${i.candidateName}` : `Interview ${verb}: ${i.candidateName}`;
  try { await inApp(i.companyId, targets, title, `${i.round} for ${i.positionTitle}, ${whenText(i.startIso)}.${cancel || only ? '' : ' Open to see details and give feedback.'}`, cancel || only ? 'hiring' : `hiring-interview:${i.id}`); }
  catch (e: any) { console.warn('[Interview] in-app update failed:', e?.message || e); }
  return sent;
}

export interface ScheduleOptions {
  /** A video interview must end up with a meeting link (used when a candidate books by themselves). */
  requireLink?: boolean;
  appUrl?: string;
}

export async function scheduleInterview(cid: string, actor: { name: string; email: string }, b: any, existing?: Item, opts: ScheduleOptions = {}): Promise<Result> {
  const a = existing ? await getApplication(cid, existing.applicationId) : await getApplication(cid, str(b.applicationId, 100));
  if (!a) return fail(404, 'Candidate not found.');
  const parsedStart = new Date(str(b.startIso, 40));
  const startIso = Number.isNaN(parsedStart.getTime()) ? '' : parsedStart.toISOString();
  if (!startIso) return fail(400, 'Choose a valid date and time.');
  if (new Date(startIso).getTime() < Date.now() - 5 * 60000) return fail(400, 'The interview time is in the past.');
  const minutes = num(b.durationMinutes) ?? 45;
  if (!Number.isInteger(minutes) || minutes < 10 || minutes > 480) return fail(400, 'Duration must be between 10 and 480 minutes.');
  const before = (existing?.panel || []) as PanelMember[];
  const { panel, error } = await resolveFullPanel(cid, b.panel ?? before.filter((p) => !p.external).map((p) => p.uid), b.outsiders ?? before.filter((p) => p.external), a.email);
  if (!panel) return fail(400, error || 'Panel is not valid.');
  const mode = ['Video', 'Phone', 'In person'].includes(str(b.mode, 20)) ? str(b.mode, 20) : existing?.mode || 'Video';
  // The company's saved default link fills in when no link was given and nothing makes links automatically.
  const setup = await meetSetup(cid);
  const typed = str(b.location, 300) || '';
  // A reschedule that says nothing about the link keeps the one the interview already has.
  const kept = existing && b.location === undefined && mode === existing.mode && !existing.googleEventId ? String(existing.location || '') : '';
  const useDefault = mode === 'Video' && !typed && !kept && !existing?.googleEventId && !setup.automatic && !!setup.link;
  const room = mode === 'Video' && setup.link && (useDefault || (typed || kept) === setup.link) ? await roomClashes(cid, setup.link, startIso, minutes, existing?.id) : [];
  const conflicts = await findConflicts(cid, panel, startIso, minutes, existing?.id);
  if ((conflicts.length || room.length) && !b.force) {
    const why = [
      conflicts.length ? 'An interviewer already has an interview at that time.' : '',
      room.length ? `The saved meeting link is already in use around that time (${room[0].candidateName}, ${whenText(room[0].at)}). Pick another time or paste a different link.` : '',
    ].filter(Boolean).join(' ');
    return fail(409, why, { conflicts, roomClashes: room, canForce: true });
  }
  const who = actor.name;
  // Guests: other people who should be in the meeting (not interviewers), given as email addresses.
  const rawGuests = Array.isArray(b.guests) ? b.guests : typeof b.guests === 'string' ? b.guests.split(/[,;\s]+/) : (existing?.guests || []);
  const guests = [...new Set(rawGuests.map((g: any) => str(g, 200).toLowerCase()).filter(Boolean))] as string[];
  const badGuest = guests.find((g) => !EMAIL_RE.test(g));
  if (badGuest) return fail(400, `"${badGuest}" is not a valid email address.`);
  if (guests.length > 20) return fail(400, 'Add up to 20 guests.');

  // Video: Google Meet when the company connected Google (the link is made, or the existing event moved), else a Teams link if
  // Teams is switched on, else HR pastes a link as before. A link HR types or pastes is always kept as typed.
  const endIso = new Date(new Date(startIso).getTime() + minutes * 60000).toISOString();
  let location = typed || kept || (useDefault ? setup.link : '');
  let teamsLink = false;
  let googleEventId: string = existing?.googleEventId || '';
  let meetProvider: string = useDefault ? 'default' : existing?.meetProvider || (location ? 'manual' : '');
  let meetNote = '';
  const meeting = {
    title: `${str(b.round, 60) || existing?.round || 'Interview'}: ${a.name} for ${a.designation}`.slice(0, 250), description: `Interview for ${a.designation}.`,
    startIso, endIso, attendees: [a.email, ...panel.map((p) => p.email), ...guests], requestId: `iv-${existing?.id || 'new'}-${Date.now()}`,
  };
  if (mode === 'Video') {
    const ownLink = !useDefault && !!location && location !== existing?.location;   // HR typed or pasted a different link
    if (ownLink) {
      if (googleEventId) { await cancelGoogleMeeting(cid, googleEventId); googleEventId = ''; }
      meetProvider = 'manual';
    } else if (googleEventId) {
      const g = await updateGoogleMeeting(cid, googleEventId, meeting);
      if (g.ok) { location = g.link || existing?.location || ''; meetProvider = 'google'; } else { location = existing?.location || ''; meetNote = `The Google event could not be moved: ${g.error}`; }
    } else if (!location) {
      const g = await createGoogleMeeting(cid, meeting);
      if (g.ok) { location = g.link!; googleEventId = g.eventId!; meetProvider = 'google'; }
      else {
        if (!g.notConnected) meetNote = `Google Meet link could not be made: ${g.error}`;
        const link = await createTeamsMeeting(`${a.designation} interview`, startIso, endIso);
        if (link) { location = link; teamsLink = true; meetProvider = 'teams'; meetNote = ''; }
      }
    }
  } else if (googleEventId) {
    await cancelGoogleMeeting(cid, googleEventId);
    googleEventId = ''; meetProvider = '';
  }
  // Links are meant to be automatic but none could be made: never switch to the shared room without telling anyone.
  if (mode === 'Video' && !location && !meetNote && setup.automatic && setup.link) meetNote = `A ${setup.automatic === 'teams' ? 'Teams' : 'Google Meet'} link could not be made.`;
  if (mode === 'Video' && setup.link && location === setup.link) meetProvider = 'default';
  // Google is connected but failed: schedule nothing, so no invite ever goes out without its link. HR can try again or paste a link.
  if (meetNote) return fail(502, `${meetNote} Nothing was scheduled and no email was sent. Try again in a moment, or paste a meeting link yourself.`);
  if (opts.requireLink && mode === 'Video' && !/^https?:\/\//i.test(location)) {
    if (googleEventId) await cancelGoogleMeeting(cid, googleEventId);
    return fail(502, 'No meeting link could be created. Connect Google Calendar, set up Teams, or add a meeting link to the slots.');
  }
  const it: Item = {
    ...(existing || {}), id: existing?.id || newId(), companyId: cid, kind: 'interview', applicationId: a.id, candidateName: a.name, candidateEmail: a.email, positionTitle: a.designation,
    round: str(b.round, 60) || existing?.round || 'Interview', mode, location, teamsLink, googleEventId, meetProvider, guests, candidateMobile: a.mobile || '', startIso, durationMinutes: minutes, panel,
    status: 'SCHEDULED', sequence: existing ? (existing.sequence || 0) + 1 : 0, criteria: existing?.criteria || [...DEFAULT_CRITERIA],
    scorecards: existing?.scorecards || [], reminders: reminderTimes(startIso, nowIso()).map((r) => ({ ...r, sent: false })),
    appUrl: opts.appUrl || existing?.appUrl || '',
    createdBy: existing?.createdBy || who, createdAt: existing?.createdAt || nowIso(), updatedAt: nowIso(),
  };
  await putItem(it);
  await db().collection('applications').doc(a.id).update({ status: 'Interview Scheduled', interviewDate: startIso.slice(0, 10), updatedAt: nowIso() });
  const sent = await sendInvites(it, actor, existing ? 'moved' : 'new');
  if (existing) {
    // Anyone taken off the interview is told, with a calendar cancellation.
    const still = new Set([...panel.map((p) => p.email.toLowerCase()), ...guests]);
    const removed = [...before, ...guestList(existing).map((email) => ({ uid: '', name: email.split('@')[0], email }))].filter((p) => !still.has(p.email.toLowerCase()));
    if (removed.length) await sendInvites({ ...it, panel: removed, guests: [] }, actor, 'cancelled', removed);
  }
  return ok({ interview: it, invitesSent: sent, meet: { provider: meetProvider, link: mode === 'Video' ? location : '', note: meetNote } });
}

async function intSchedule(ctx: AuthContext, b: any, existing?: Item, origin?: string): Promise<Result> {
  const cid = ctx.companyId!;
  if (!existing && (await listItems(cid, 'booking')).some((x) => x.applicationId === str(b.applicationId, 100) && x.status === 'BOOKING' && Date.parse(x.claimAt) > Date.now() - 60_000)) return fail(409, 'The candidate is booking a time right now. Wait a minute, then refresh.');
  const r = await scheduleInterview(cid, { name: await whoIs(ctx), email: ctx.email }, b, existing, { appUrl: origin });
  // HR picked the time themselves, so any booking link waiting for this candidate stops working.
  if (r.status === 200 && !existing) {
    await (await import('./bookingApi.js')).closeBookingsFor(cid, r.json.interview.applicationId, 'HR scheduled the interview');
    await flowAdvanceHook(cid, r.json.interview.applicationId);
  }
  return r;
}

async function intCancel(ctx: AuthContext, b: any): Promise<Result> {
  const cid = ctx.companyId!;
  const it = await getItem(cid, str(b.id, 100), 'interview');
  if (!it) return fail(404, 'Interview not found.');
  if (it.status === 'CANCELLED') return fail(409, 'Already cancelled.');
  const next: Item = { ...it, status: 'CANCELLED', sequence: (it.sequence || 0) + 1, cancelReason: str(b.reason, 300), updatedAt: nowIso(), reminders: [] };
  await putItem(next);
  if (it.googleEventId) { await cancelGoogleMeeting(cid, it.googleEventId); await putItem({ ...next, googleEventId: '' }); }
  const others = (await listItems(cid, 'interview')).some((i) => i.applicationId === it.applicationId && i.status === 'SCHEDULED' && i.id !== it.id);
  const a = await getApplication(cid, it.applicationId);
  if (a && a.status === 'Interview Scheduled' && !others) await db().collection('applications').doc(a.id).update({ status: 'Shortlisted', interviewDate: '', updatedAt: nowIso() });
  const sent = await sendInvites(next, { name: await whoIs(ctx), email: ctx.email }, 'cancelled');
  return ok({ interview: next, invitesSent: sent });
}

async function intList(ctx: AuthContext, q: any): Promise<Result> {
  const cid = ctx.companyId!;
  let items = await listItems(cid, 'interview');
  const mgr = isManager(ctx);
  if (!mgr) items = items.filter((i) => isPanelOf(i, ctx) || isGuestOf(i, ctx));
  if (q.applicationId) items = items.filter((i) => i.applicationId === String(q.applicationId));
  // Scorecards are never part of the list: they go through the blind view only.
  const out = items.sort((a, b) => String(a.startIso).localeCompare(String(b.startIso))).map(({ scorecards, ...rest }) => ({
    ...rest, submittedCount: (scorecards || []).filter((s: Scorecard) => (rest.panel as PanelMember[]).some((p) => p.uid === s.interviewerId)).length, iSubmitted: (scorecards || []).some((s: Scorecard) => s.interviewerId === ctx.uid),
    iAmOnPanel: isPanelOf(rest as Item, ctx), iAmGuest: !isPanelOf(rest as Item, ctx) && isGuestOf(rest as Item, ctx),
    ...(mgr ? { pending: (rest.panel as PanelMember[]).filter((p) => !(scorecards || []).some((s: Scorecard) => s.interviewerId === p.uid)).map((p) => ({ uid: p.uid, name: p.name })) } : {}),
  }));
  return ok({ items: out, manager: mgr });
}

// ------------------------------------------------------------------ feedback (blind)

function viewFor(it: Item, ctx: AuthContext) {
  const expected = (it.panel as PanelMember[]).map((p) => p.uid);
  const v = blindView(it.scorecards || [], expected, ctx.uid, isManager(ctx));
  // The "x of y" count is about the panel only; guests' extra scorecards are on top of it.
  return { ...v, submittedCount: (it.scorecards || []).filter((c: Scorecard) => expected.includes(c.interviewerId)).length };
}

async function feedbackGet(ctx: AuthContext, q: any): Promise<Result> {
  const it = await getItem(ctx.companyId!, str(q.interviewId, 100), 'interview');
  if (!it) return fail(404, 'Interview not found.');
  const onPanel = isPanelOf(it, ctx);
  const canSubmit = onPanel || isGuestOf(it, ctx);
  if (!canSubmit && !isManager(ctx)) return fail(403, 'You are not on this interview.');
  const v = viewFor(it, ctx);
  return ok({ interviewId: it.id, criteria: it.criteria, onPanel, canSubmit, guest: canSubmit && !onPanel, iSubmitted: (it.scorecards || []).some((s: Scorecard) => s.interviewerId === ctx.uid), view: v, aiSummary: v.summary ? it.aiSummary || null : null });
}

async function feedbackSubmit(ctx: AuthContext, b: any): Promise<Result> {
  const cid = ctx.companyId!;
  const id = str(b.interviewId, 100);
  const first = await getItem(cid, id, 'interview');
  if (!first) return fail(404, 'Interview not found.');
  const panelMe = (first.panel as PanelMember[]).find((p) => p.uid === ctx.uid);
  if (!panelMe && !isGuestOf(first, ctx)) return fail(403, 'Only people on this interview (the panel or guests added to the meeting) can submit a scorecard.');
  const me = panelMe || { uid: ctx.uid, name: await whoIs(ctx), email: ctx.email };
  const saved = await saveScorecard(cid, id, first, { uid: ctx.uid, name: me.name || ctx.email }, b.scorecard);
  if ('error' in saved) return saved.error;
  return ok({ panelComplete: saved.done, view: viewFor(saved.next, ctx) });
}

/** Saves one person's scorecard, once. The caller has already checked that this person may give feedback. */
async function saveScorecard(cid: string, id: string, first: Item, person: { uid: string; name: string }, scorecard: unknown): Promise<{ error: Result } | { next: Item; done: boolean }> {
  if (first.status === 'CANCELLED') return { error: fail(409, 'This interview was cancelled.') };
  const parsed = validateScorecard(scorecard as any, first.criteria);
  if (!parsed.value) return { error: fail(400, parsed.error || 'Scorecard is not valid.') };

  // Re-read inside a transaction so two interviewers submitting together cannot overwrite each other.
  const ref = db().collection('hiringItems').doc(id);
  const outcome = await db().runTransaction(async (tx: any) => {
    const snap = await tx.get(ref);
    const cur = snap.exists ? (snap.data() as Item) : null;
    if (!cur || cur.companyId !== cid) return { error: fail(404, 'Interview not found.') };
    if ((cur.scorecards || []).some((s: Scorecard) => s.interviewerId === person.uid)) return { error: fail(409, 'You have already submitted your scorecard. It cannot be changed.') };
    const card: Scorecard = { ...parsed.value!, interviewerId: person.uid, interviewerName: person.name, submittedAt: nowIso() };
    const cards = [...(cur.scorecards || []), card];
    // Only the panel decides when the interview is complete; a guest's late feedback is added without re-triggering anything.
    const done = cur.status !== 'COMPLETED' && (cur.panel as PanelMember[]).every((p) => cards.some((c) => c.interviewerId === p.uid));
    const next = { ...cur, scorecards: cards, status: done ? 'COMPLETED' : cur.status, updatedAt: nowIso() };
    tx.set(ref, JSON.parse(JSON.stringify(next)));
    return { next, done };
  });
  if ('error' in outcome && outcome.error) return { error: outcome.error };
  const { next, done } = outcome as { next: Item; done: boolean };
  if (done) await afterPanelComplete(cid, next);
  return { next, done };
}


/** Everything that follows once the whole panel has given feedback (or HR released the people who could not). */
async function afterPanelComplete(cid: string, it: Item): Promise<void> {
  const a = await getApplication(cid, it.applicationId);
  if (a && a.status === 'Interview Scheduled') await db().collection('applications').doc(a.id).update({ status: 'Interviewed', updatedAt: nowIso() });
  await flowAdvanceHook(cid, it.applicationId);
}

/**
 * HR releases one interviewer who cannot give feedback (left the company, was only there to listen, never got access...), so the
 * interview does not wait for them forever. A written reason is required and kept. Their scorecard can no longer be added.
 */
async function intPanelSkip(ctx: AuthContext, b: any): Promise<Result> {
  const cid = ctx.companyId!;
  const id = str(b.id, 100);
  const uid = str(b.uid, 128);
  const reason = str(b.reason, 300);
  if (!reason) return fail(400, 'Write why this person is being taken off the feedback list. It is kept on record.');
  const who = await whoIs(ctx);
  const ref = db().collection('hiringItems').doc(id);
  const outcome = await db().runTransaction(async (tx: any) => {
    const snap = await tx.get(ref);
    const cur = snap.exists ? (snap.data() as Item) : null;
    if (!cur || cur.companyId !== cid || cur.kind !== 'interview') return { error: fail(404, 'Interview not found.') };
    if (cur.status === 'CANCELLED') return { error: fail(409, 'This interview was cancelled.') };
    const panel = cur.panel as PanelMember[];
    const member = panel.find((p) => p.uid === uid);
    if (!member) return { error: fail(404, 'That person is not on this interview panel.') };
    if ((cur.scorecards || []).some((s: Scorecard) => s.interviewerId === uid)) return { error: fail(409, 'This person has already submitted their scorecard.') };
    const rest = panel.filter((p) => p.uid !== uid);
    if (!rest.length) return { error: fail(400, 'At least one interviewer must stay on the panel. Cancel or reschedule the interview instead.') };
    const cards = cur.scorecards || [];
    const done = cur.status !== 'COMPLETED' && rest.every((p) => cards.some((c: Scorecard) => c.interviewerId === p.uid));
    const next = {
      ...cur, panel: rest, status: done ? 'COMPLETED' : cur.status, updatedAt: nowIso(),
      skippedPanel: [...(cur.skippedPanel || []), { uid, name: member.name, reason, by: who, at: nowIso() }],
    };
    tx.set(ref, JSON.parse(JSON.stringify(next)));
    return { next, done };
  });
  if ('error' in outcome && outcome.error) return outcome.error;
  const { next, done } = outcome as { next: Item; done: boolean };
  if (done) await afterPanelComplete(cid, next);
  return ok({ panelComplete: done, interview: next });
}

// ------------------------------------------------------------------ the outside interviewer's page (no sign-in)

async function openLink(token: string): Promise<{ error: Result } | { it: Item; member: PanelMember; state: 'OPEN' | 'DONE' | 'CANCELLED' | 'EXPIRED' }> {
  const notValid = { error: fail(404, 'This link is not valid.') };
  if (!/^[a-f0-9]{48}$/.test(token)) return notValid;
  const snap = await db().collection('hiringItems').doc(linkId(token)).get();
  const link = snap.exists ? (snap.data() as Item) : null;
  if (!link || link.kind !== 'fbLink') return notValid;
  const it = await getItem(link.companyId, link.interviewId, 'interview');
  const member = (it?.panel as PanelMember[] | undefined)?.find((p) => p.uid === link.uid && p.external);
  if (!it || !member) return notValid;   // taken off the panel: the link stops working
  if (!(await companyIsActive(link.companyId))) return notValid;
  const done = (it.scorecards || []).some((c: Scorecard) => c.interviewerId === member.uid);
  const ends = Date.parse(it.startIso) + it.durationMinutes * 60000;
  return { it, member, state: done ? 'DONE' : it.status === 'CANCELLED' ? 'CANCELLED' : Date.now() > ends + FEEDBACK_LINK_DAYS * 86400000 ? 'EXPIRED' : 'OPEN' };
}

async function jobDetails(cid: string, a: ApplicationDoc | null, position: string): Promise<{ jobDescription: string; keySkills: string; jobLocation: string }> {
  const req: any = a ? await requisitionForApplication(cid, a) : null;
  let text = String(req?.jd?.text || '');
  if (!text) { try { text = (await listJobDescriptions(cid)).get(designationKey(position))?.text || ''; } catch { /* no saved description */ } }
  return { jobDescription: text.slice(0, 20000), keySkills: String(req?.keySkills || ''), jobLocation: String(req?.location || '') };
}

/** What an outside interviewer sees: their own form and the job. Never the resume, contact details, pay, or anyone's scorecard. */
async function linkGet(token: string, ip: string): Promise<Result> {
  if (rateLimited(`fb-get:${ip}`, 40)) return fail(429, 'Too many requests. Please try again in a minute.');
  const l = await openLink(token);
  if ('error' in l) return l.error;
  const base = { state: l.state, companyName: await getCompanyName(l.it.companyId), interviewerName: l.member.name, candidateName: l.it.candidateName, position: l.it.positionTitle, round: l.it.round, startIso: l.it.startIso, durationMinutes: l.it.durationMinutes };
  if (l.state !== 'OPEN') return ok(base);
  const { jobDescription, keySkills } = await jobDetails(l.it.companyId, await getApplication(l.it.companyId, l.it.applicationId), l.it.positionTitle);
  return ok({ ...base, mode: l.it.mode, criteria: l.it.criteria, jobDescription, keySkills });
}

async function linkSubmit(b: any, ip: string): Promise<Result> {
  if (rateLimited(`fb-send:${ip}`, 10)) return fail(429, 'Too many requests. Please try again in a minute.');
  const l = await openLink(str(b.token, 80));
  if ('error' in l) return l.error;
  if (l.state !== 'OPEN') return fail(409, l.state === 'DONE' ? 'You have already sent your feedback.' : l.state === 'CANCELLED' ? 'This interview was cancelled.' : 'This link has run out. Please contact HR.');
  const saved = await saveScorecard(l.it.companyId, l.it.id, l.it, { uid: l.member.uid, name: `${l.member.name} (outside interviewer)` }, b.scorecard);
  return 'error' in saved ? saved.error : ok({ state: 'DONE' });
}

// ------------------------------------------------------------------ candidate and job details for the people on an interview

async function intBrief(ctx: AuthContext, q: any): Promise<Result> {
  const cid = ctx.companyId!;
  const it = await getItem(cid, str(q.interviewId, 100), 'interview');
  if (!it) return fail(404, 'Interview not found.');
  const manager = isManager(ctx);
  if (!manager && !isPanelOf(it, ctx) && !isGuestOf(it, ctx)) return fail(403, 'You are not on this interview.');
  if (!manager && it.status === 'CANCELLED') return fail(409, 'This interview was cancelled.');
  const a = await getApplication(cid, it.applicationId);
  const resume = String(a?.resumeUrl || '');
  const facts = (await listItems(cid, 'resume')).find((r) => r.applicationId === it.applicationId)?.facts;
  // Deliberately no email, phone number or pay: an interviewer does not need them.
  return ok({
    candidateName: it.candidateName, position: it.positionTitle,
    experience: a?.totalExperienceYears ?? a?.experience ?? '', qualification: String((a as any)?.qualification || ''),
    resumeUrl: /^(https?:\/\/|\/api\/recruitment\/careers-resume-file\?)/i.test(resume) ? resume : '',
    skillsFound: facts?.skillsFound || [],
    ...(await jobDetails(cid, a, it.positionTitle)),
  });
}

// ------------------------------------------------------------------ AI summary

export function plainSummary(cards: Scorecard[], candidate: string, role: string): string {
  const s = summarise(cards);
  const lines = [
    `${candidate} for ${role}: panel leans "${s.recommendation}" (average rating ${s.average} out of 5, ${cards.length} scorecard${cards.length === 1 ? '' : 's'}).`,
    `Votes: ${Object.entries(s.split).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(', ')}.`,
  ];
  const strengths = cards.map((c) => c.strengths).filter(Boolean);
  const concerns = cards.map((c) => c.concerns).filter(Boolean);
  if (strengths.length) lines.push('', 'Strengths raised:', ...strengths.map((x) => `- ${x}`));
  if (concerns.length) lines.push('', 'Concerns raised:', ...concerns.map((x) => `- ${x}`));
  return lines.join('\n');
}

async function aiSummary(cards: Scorecard[], candidate: string, role: string): Promise<{ text: string; generatedBy: 'AI' | 'TEMPLATE'; note?: string }> {
  const base = plainSummary(cards, candidate, role);
  const key = (process.env.OPENAI_API_KEY || '').trim();
  if (!key || key === 'MY_OPENAI_API_KEY') return { text: base, generatedBy: 'TEMPLATE', note: 'OPENAI_API_KEY is not set, so a plain summary was made.' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, signal: controller.signal,
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        messages: [
          { role: 'system', content: 'You summarise interview panel feedback for HR. Be neutral and concise (under 180 words). Report where interviewers agree and disagree, the main strengths, the main concerns and a one-line overall read. Do not invent facts and do not mention anything that is not in the scorecards.' },
          { role: 'user', content: `Candidate: ${candidate}\nRole: ${role}\n\n${cards.map((c, i) => `Interviewer ${i + 1}: recommendation ${RECOMMENDATION_LABEL[c.recommendation]}; ratings ${JSON.stringify(c.ratings)}; strengths: ${c.strengths || '-'}; concerns: ${c.concerns || '-'}`).join('\n')}` },
        ],
      }),
    });
    const data: any = await res.json().catch(() => null);
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    if (!res.ok || !text) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    return { text, generatedBy: 'AI' };
  } catch (e: any) {
    return { text: base, generatedBy: 'TEMPLATE', note: `AI summary failed (${e?.message || 'error'}); a plain summary was made.` };
  } finally {
    clearTimeout(timer);
  }
}

async function intAiSummary(ctx: AuthContext, b: any): Promise<Result> {
  const cid = ctx.companyId!;
  const it = await getItem(cid, str(b.id, 100), 'interview');
  if (!it) return fail(404, 'Interview not found.');
  const cards: Scorecard[] = it.scorecards || [];
  const complete = (it.panel as PanelMember[]).every((p) => cards.some((c) => c.interviewerId === p.uid));
  if (!complete) return fail(409, `Waiting for ${(it.panel as PanelMember[]).length - cards.length} more scorecard(s). The summary is made once everyone has submitted, so nobody is influenced early.`);
  const res = await aiSummary(cards, it.candidateName, it.positionTitle);
  const next: Item = { ...it, aiSummary: { text: res.text, generatedBy: res.generatedBy, at: nowIso() } };
  await putItem(next);
  return ok({ aiSummary: next.aiSummary, note: res.note });
}

// ------------------------------------------------------------------ reminders

export async function sendDueReminders(only?: string): Promise<{ sent: number; checked: number }> {
  const snap = await db().collection('hiringItems').where('kind', '==', 'interview').get();
  let sent = 0;
  let checked = 0;
  const now = Date.now();
  for (const d of snap.docs) {
    const i = d.data() as Item;
    if (only && i.companyId !== only) continue;
    if (i.status !== 'SCHEDULED' || new Date(i.startIso).getTime() < now) continue;
    const due = (i.reminders || []).filter((r: any) => !r.sent && new Date(r.at).getTime() <= now);
    checked++;
    if (!due.length) continue;
    // A reminder is sent once. If both the 24h and 1h are overdue (cron ran late), only the closest one goes out.
    const pick = due[due.length - 1];
    const people: { uid?: string; name: string; email: string; external?: boolean }[] = [{ name: i.candidateName, email: i.candidateEmail }, ...(i.panel as PanelMember[])];
    const signedIn = new Set((await signedInPeople(i)).map((x) => x.email));
    for (const p of people) {
      if (!EMAIL_RE.test(p.email)) continue;
      if (p.email === i.candidateEmail && i.candidateMobile) await sendWhatsApp(i.candidateMobile, `Reminder: ${i.round} for ${i.positionTitle} ${pick.kind === '1h' ? 'in about an hour' : 'tomorrow'} (${whenText(i.startIso)}).${i.location ? ` ${i.location}` : ''}`);
      if (await safeMail(i.companyId, p.email, p.name, `Reminder: ${i.round} with ${i.candidateName} ${pick.kind === '1h' ? 'in about an hour' : 'tomorrow'}`, `Hello ${p.name},\n\nA reminder: ${i.round} for ${i.positionTitle}\nWhen: ${whenText(i.startIso)}\nMode: ${i.mode}${i.location ? ` - ${i.location}` : ''}\n${p.email === i.candidateEmail ? '' : await feedbackLine(i, p, signedIn)}`)) sent++;
    }
    const reminders = (i.reminders || []).map((r: any) => (new Date(r.at).getTime() <= now ? { ...r, sent: true } : r));
    await d.ref.update({ reminders });
  }
  return { sent, checked };
}

async function reminders(r: PipeRequest): Promise<Result> {
  const auth = String(r.headers?.authorization || r.headers?.Authorization || '');
  const secret = (process.env.CRON_SECRET || '').trim();
  if (secret && auth === `Bearer ${secret}`) return ok(await sendDueReminders());
  const ctx = await requireActiveTenant(r.headers);
  if (!isManager(ctx)) return fail(403, 'You do not have permission to do this.');
  return ok(await sendDueReminders(ctx.companyId!));
}

// ------------------------------------------------------------------ candidate detail and board

async function candDetail(ctx: AuthContext, q: any): Promise<Result> {
  const cid = ctx.companyId!;
  const a = await getApplication(cid, str(q.applicationId, 100));
  if (!a) return fail(404, 'Candidate not found.');
  const [scoring, screening, assessments, interviews, resume, referral] = await Promise.all([
    scoreFor(cid, a), listItems(cid, 'screening'), listItems(cid, 'assessment'), listItems(cid, 'interview'), listItems(cid, 'resume'), listItems(cid, 'referral'),
  ]);
  const st = (await stagesFor(cid, [a])).get(a.id);
  return ok({
    application: a, ...scoring, stage: st ? st.stage : 0, runStatus: st?.runStatus || '', offerStatus: st?.offerStatus || '',
    screening: screening.find((s) => s.applicationId === a.id) || null,
    assessments: assessments.filter((x) => x.applicationId === a.id).map(assessView),
    interviews: interviews.filter((x) => x.applicationId === a.id).map(({ scorecards, ...rest }) => ({ ...rest, submittedCount: (scorecards || []).length })),
    resumeFacts: resume.find((x) => x.applicationId === a.id)?.facts || null,
    referral: referral.find((x) => x.applicationId === a.id) ? { by: referral.find((x) => x.applicationId === a.id)!.referrerName } : null,
  });
}

async function pipeBoard(cid: string, q: any): Promise<Result> {
  const [apps, screening, assessments, interviews] = await Promise.all([listApplications(cid), listItems(cid, 'screening'), listItems(cid, 'assessment'), listItems(cid, 'interview')]);
  const list = apps.filter((a) => !q.designation || a.designationKey === String(q.designation).toLowerCase());
  const stages = await stagesFor(cid, list);
  const rows = list.map((a: ApplicationDoc) => {
    const st = stages.get(a.id);
    const ints = interviews.filter((i) => i.applicationId === a.id);
    const next = ints.filter((i) => i.status === 'SCHEDULED').sort((x, y) => String(x.startIso).localeCompare(String(y.startIso)))[0];
    const as = assessments.filter((x) => x.applicationId === a.id);
    return {
      id: a.id, name: a.name, email: a.email, mobile: a.mobile || '', resumeUrl: a.resumeUrl || '', interviewDate: a.interviewDate || '', experience: a.experience || '', city: a.city || '',
      stage: st ? st.stage : 0, runStatus: st?.runStatus || '', offerStatus: st?.offerStatus || '',
      designation: a.designation, status: a.status, source: a.source, referredByName: a.referredByName || '', createdAt: a.createdAt, sourceLabel: a.sourceLabel || '', tags: a.tags || [],
      screening: screening.find((s) => s.applicationId === a.id)?.outcome || '', assessmentsPending: as.filter((x) => x.status === 'ASSIGNED').length, assessmentsFailed: as.filter((x) => x.result === 'FAIL').length,
      nextInterview: next ? next.startIso : '', interviewsDone: ints.filter((i) => i.status === 'COMPLETED').length,
    };
  });
  return ok({ rows });
}

// ------------------------------------------------------------------ router

const ACTIONS: Record<string, { method: 'GET' | 'POST'; who: 'manage' | 'tenant' }> = {
  'screen-get': { method: 'GET', who: 'manage' }, 'screen-save': { method: 'POST', who: 'manage' },
  'assess-list': { method: 'GET', who: 'manage' }, 'assess-assign': { method: 'POST', who: 'manage' }, 'assess-result': { method: 'POST', who: 'manage' },
  'int-schedule': { method: 'POST', who: 'manage' }, 'int-reschedule': { method: 'POST', who: 'manage' }, 'int-cancel': { method: 'POST', who: 'manage' }, 'int-panel-skip': { method: 'POST', who: 'manage' },
  'int-list': { method: 'GET', who: 'tenant' }, 'int-feedback-get': { method: 'GET', who: 'tenant' }, 'int-feedback-submit': { method: 'POST', who: 'tenant' },
  'int-brief': { method: 'GET', who: 'tenant' },
  'int-ai-summary': { method: 'POST', who: 'manage' }, 'int-send-reminders': { method: 'POST', who: 'tenant' },
  'cand-detail': { method: 'GET', who: 'manage' }, 'pipe-board': { method: 'GET', who: 'manage' },
};

export async function routeInterview(r: PipeRequest): Promise<Result | null> {
  if (r.action === 'fb-public-get' || r.action === 'fb-public-submit') {
    try {
      if (r.method !== (r.action === 'fb-public-get' ? 'GET' : 'POST')) return fail(405, 'Method not allowed.');
      const ip = clientIp(r.headers);
      return r.action === 'fb-public-get' ? await linkGet(str(r.query.token, 80), ip) : await linkSubmit(r.body && typeof r.body === 'object' ? r.body : {}, ip);
    } catch (err: any) {
      console.error('[Interview] feedback link error:', err);
      return fail(500, 'Something went wrong. Please try again.');
    }
  }
  const spec = ACTIONS[r.action];
  if (!spec) return null;
  try {
    // The reminder run is called by Vercel's cron as a GET, and by HR as a POST.
    if (r.action === 'int-send-reminders') return r.method === 'GET' || r.method === 'POST' ? await reminders(r) : fail(405, 'Method not allowed.');
    if (r.method !== spec.method) return fail(405, 'Method not allowed.');
    const ctx = await requireActiveTenant(r.headers);
    if (!ctx.companyId) return fail(403, 'Open this as a company user.');
    if (spec.who === 'manage' && !isManager(ctx)) return fail(403, 'You do not have permission to do this.');
    const cid = ctx.companyId;
    const b = r.body && typeof r.body === 'object' ? r.body : {};
    switch (r.action) {
      case 'screen-get': return await screenGet(cid, r.query);
      case 'screen-save': return await screenSave(ctx, b);
      case 'assess-list': return await assessList(cid, r.query);
      case 'assess-assign': return await assessAssign(ctx, b);
      case 'assess-result': return await assessResult(ctx, b);
      case 'int-schedule': return await intSchedule(ctx, b, undefined, r.origin);
      case 'int-reschedule': {
        const it = await getItem(cid, str(b.id, 100), 'interview');
        if (!it) return fail(404, 'Interview not found.');
        if (it.status === 'CANCELLED') return fail(409, 'This interview was cancelled. Schedule a new one.');
        return await intSchedule(ctx, b, it, r.origin);
      }
      case 'int-cancel': return await intCancel(ctx, b);
      case 'int-panel-skip': return await intPanelSkip(ctx, b);
      case 'int-list': return await intList(ctx, r.query);
      case 'int-feedback-get': return await feedbackGet(ctx, r.query);
      case 'int-feedback-submit': return await feedbackSubmit(ctx, b);
      case 'int-brief': return await intBrief(ctx, r.query);
      case 'int-ai-summary': return await intAiSummary(ctx, b);
      case 'cand-detail': return await candDetail(ctx, r.query);
      default: return await pipeBoard(cid, r.query);
    }
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return { status: known.status, json: known.json };
    console.error('[Interview] error:', err);
    return fail(500, err?.message || 'Interview request failed.');
  }
}
