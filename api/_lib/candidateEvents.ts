/**
 * The candidate timeline: one dated list of everything that happened to an applicant.
 *
 * Most entries are read from records that already exist (application, screening, tests, interviews, offers,
 * hiring-flow history, referral). Things that leave no other record (notes, stage changes, emails sent from
 * the candidate screens) are stored as `candEvent` items.
 */
import { listItems, newId, putItem } from './pipelineApi.js';
import { getApplication, getCompanyName } from './recruitmentData.js';
import { dispatchLiveEmail } from './serverEmail.js';

export type EventKind = 'note' | 'stage' | 'email' | 'system';
export interface TimelineEntry { at: string; kind: string; text: string; by: string }

const nowIso = () => new Date().toISOString();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

let mailer = dispatchLiveEmail;
export const __setEventMailer = (fn: typeof dispatchLiveEmail | null) => { mailer = fn || dispatchLiveEmail; };

export async function logEvent(cid: string, applicationId: string, kind: EventKind, text: string, by: string): Promise<void> {
  try {
    await putItem({ id: newId(), companyId: cid, kind: 'candEvent', applicationId, eventKind: kind, text: String(text).slice(0, 2000), by: String(by || 'HR').slice(0, 120), at: nowIso() });
  } catch (e: any) { console.warn('[Timeline] could not log:', e?.message || e); }
}

/** Fills {{name}}, {{first_name}}, {{role}} and {{company}}. Unknown placeholders are left as they are. */
export function fillTemplate(text: string, v: { name: string; role: string; company: string }): string {
  const first = String(v.name || '').trim().split(/\s+/)[0] || 'there';
  const map: Record<string, string> = { name: v.name || 'there', first_name: first, candidate_name: v.name || 'there', role: v.role || 'the role', company: v.company || 'our team' };
  return String(text || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k) => (k.toLowerCase() in map ? map[k.toLowerCase()] : m));
}

/** Emails one candidate and logs it on their timeline. Returns false if it could not be sent. */
export async function emailCandidate(cid: string, applicationId: string, subject: string, body: string, by: string): Promise<boolean> {
  const a = await getApplication(cid, applicationId);
  if (!a || !EMAIL_RE.test(a.email || '')) return false;
  const company = await getCompanyName(cid);
  const v = { name: a.name, role: a.designation, company };
  const subj = fillTemplate(subject, v).slice(0, 200);
  let sent = false;
  try { sent = !!(await mailer({ companyId: cid, to: a.email, recipientName: a.name, fromName: company, subject: subj, body: fillTemplate(body, v) })).success; } catch { sent = false; }
  await logEvent(cid, applicationId, 'email', sent ? `Email sent: "${subj}"` : `Email could not be sent: "${subj}"`, by);
  return sent;
}

const fmtStatus = (s: string) => String(s || '').replace(/_/g, ' ').toLowerCase();

/** Everything known about one candidate, newest first. */
export async function timelineFor(cid: string, applicationId: string): Promise<TimelineEntry[]> {
  const a = await getApplication(cid, applicationId);
  if (!a) return [];
  const [events, screening, tests, interviews, offers, runs, referrals] = await Promise.all([
    listItems(cid, 'candEvent'), listItems(cid, 'screening'), listItems(cid, 'assessment'), listItems(cid, 'interview'), listItems(cid, 'offer'), listItems(cid, 'flowRun'), listItems(cid, 'referral'),
  ]);
  const mine = <T extends { applicationId?: string }>(l: T[]) => l.filter((x) => x.applicationId === applicationId);
  const out: TimelineEntry[] = [];
  const push = (at: unknown, kind: string, text: string, by = '') => { if (at && text) out.push({ at: String(at), kind, text, by }); };

  push(a.createdAt, 'system', `Applied for ${a.designation}${a.source ? ` (${a.source === 'CAREERS' ? 'careers page' : String(a.source).toLowerCase()})` : ''}.`);
  if (a.reappliedAt) push(a.reappliedAt, 'system', 'Applied again.');
  for (const r of mine(referrals as any[])) push(r.createdAt, 'system', `Referred by ${r.referrerName || 'a colleague'}.`, r.referrerName || '');
  for (const s of mine(screening as any[])) push(s.screenedAt || s.updatedAt || s.createdAt, 'screening', `Screening recorded: ${fmtStatus(s.outcome || 'done')}${s.notes ? ` — ${String(s.notes).slice(0, 200)}` : ''}.`, s.screenedBy || '');
  for (const t of mine(tests as any[])) {
    push(t.createdAt, 'test', `Test assigned: ${t.title || 'assessment'}.`, t.by || '');
    if (t.result) push(t.updatedAt, 'test', `Test result: ${t.score ?? '—'}/${t.maxScore ?? 100} (${fmtStatus(t.result)}).`);
  }
  for (const i of mine(interviews as any[])) {
    push(i.createdAt, 'interview', `${i.round || 'Interview'} scheduled for ${new Date(i.startIso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}.`, i.createdBy || '');
    for (const c of i.scorecards || []) push(c.submittedAt, 'interview', `Feedback from ${c.interviewerName || 'a panelist'}: ${fmtStatus(c.recommendation || '')}.`, c.interviewerName || '');
    if (i.status === 'CANCELLED') push(i.updatedAt, 'interview', `${i.round || 'Interview'} cancelled.`);
  }
  for (const o of mine(offers as any[])) {
    for (const h of o.history || []) push(h.at, 'offer', `Offer ${h.to ? fmtStatus(h.to) : fmtStatus(h.action || 'updated')}${h.note ? ` — ${String(h.note).slice(0, 200)}` : ''}.`, h.by || '');
    if (!(o.history || []).length) push(o.createdAt, 'offer', `Offer created (${fmtStatus(o.status)}).`);
  }
  for (const r of mine(runs as any[])) for (const h of r.history || []) push(h.at, 'flow', h.text, h.by || 'Automation');
  for (const e of mine(events as any[])) push(e.at, e.eventKind || 'note', e.text, e.by || '');
  return out.sort((x, y) => y.at.localeCompare(x.at)).slice(0, 300);
}
