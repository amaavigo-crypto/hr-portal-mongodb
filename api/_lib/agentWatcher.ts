/**
 * Daily watcher for Ask HR: the agent speaks first. Runs once a day from a cron (`GET /api/assistant/daily`, protected by
 * CRON_SECRET). Who is told what is decided in shared/agentWatcher.ts; this file reads the records and delivers.
 *
 *  - It only reads company data and sends messages. It never changes a record and never calls the AI model, so it costs nothing.
 *  - One digest per person per day: an email, and a copy in `agentWatchLog` that the Ask HR panel shows when the person
 *    opens it. Running it twice in a day sends nothing twice.
 *  - HR means the people who publish documents.
 *  - `?dry=1` returns what would be sent without sending or saving anything.
 */
import { adminDb } from './firebaseAdmin.js';
import { companyLabel, loadPeople, notify } from './people.js';
import { buildDigests, emailBody, type Digest, type WatchInput } from '../../shared/agentWatcher.js';
import { documentWatch } from '../../shared/documentAgentTools.js';
import { addDays, istDay } from '../../shared/dates.js';
import { loadDocumentData } from './documentAgent.js';
import { str, type Result } from './agentKit.js';

const db = () => adminDb();
export const WATCH_LOG = 'agentWatchLog';
const logId = (cid: string, uid: string, day: string) => `${cid}__${uid}__${day}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 200);

/** Reads what the watcher needs for one company. */
export async function gatherWatchInput(cid: string, today: string): Promise<WatchInput> {
  const [everyone, data] = await Promise.all([loadPeople(cid), loadDocumentData(cid)]);
  const people = everyone.filter((p) => p.active).map((p) => ({ uid: p.uid, name: p.name, email: p.email }));
  return {
    today,
    people,
    hrUids: everyone.filter((p) => p.active && p.perms.includes('doc.publish')).map((p) => p.uid),
    documents: documentWatch(data.versions, data.published, data.acks, people, today),
  };
}

export interface WatchSummary { people: number; sent: number; alreadySent: number; preview?: { to: string; title: string; sections: Digest['sections'] }[] }

export async function runWatcher(cid: string, opts: { dry?: boolean; today?: string } = {}): Promise<WatchSummary> {
  const today = opts.today || istDay();
  const digests = buildDigests(await gatherWatchInput(cid, today));
  if (opts.dry) return { people: digests.length, sent: 0, alreadySent: 0, preview: digests.map((d) => ({ to: d.email || d.name, title: d.title, sections: d.sections })) };
  const company = digests.length ? await companyLabel(cid) : '';
  const link = (process.env.APP_BASE_URL || '').trim().replace(/\/+$/, '');
  let sent = 0;
  let alreadySent = 0;
  for (const d of digests) {
    const ref = db().collection(WATCH_LOG).doc(logId(cid, d.uid, today));
    if ((await ref.get()).exists) { alreadySent++; continue; }
    // The log entry goes first: if anything after it fails, the person is not messaged twice by a rerun.
    await ref.set({ companyId: cid, uid: d.uid, date: today, title: d.title, short: d.short, sections: d.sections, count: d.count, seen: false, createdAt: new Date().toISOString() });
    if (d.email) await notify(cid, [d.email], d.title, emailBody(d, company, link));
    sent++;
  }
  return { people: digests.length, sent, alreadySent };
}

/** The cron entry point: every active company, one failure never stops the rest. */
export async function runWatcherAll(opts: { dry?: boolean } = {}): Promise<Result> {
  const snap = await db().collection('companies').where('status', '==', 'ACTIVE').get();
  const results: Record<string, any> = {};
  for (const d of snap.docs) {
    try { results[d.id] = await runWatcher(d.id, opts); } catch (e: any) { results[d.id] = { error: str(e?.message, 200) || 'failed' }; }
  }
  return { status: 200, json: { success: true, dry: !!opts.dry, companies: snap.size, results } };
}
/** The newest digest for this person from today or yesterday that they have not dismissed, for the Ask HR panel. */
export async function latestNudge(cid: string, uid: string, today = istDay()): Promise<Result> {
  const snap = await db().collection(WATCH_LOG).where('companyId', '==', cid).where('uid', '==', uid).get();
  const d = snap.docs.map((x: any) => ({ id: x.id, ...(x.data() as any) }))
    .filter((x: any) => x.date >= addDays(today, -1) && !x.seen)
    .sort((a: any, b: any) => b.date.localeCompare(a.date))[0];
  return { status: 200, json: { success: true, nudge: d ? { id: d.id, date: d.date, title: d.title, count: d.count, sections: d.sections } : null } };
}

export async function markNudgeSeen(cid: string, uid: string, id: string): Promise<Result> {
  const ref = db().collection(WATCH_LOG).doc(str(id, 200) || 'none');
  const s = await ref.get();
  const d: any = s.exists ? s.data() : null;
  if (!d || d.companyId !== cid || d.uid !== uid) return { status: 404, json: { success: false, error: 'Not found.' } };
  await ref.update({ seen: true });
  return { status: 200, json: { success: true } };
}
