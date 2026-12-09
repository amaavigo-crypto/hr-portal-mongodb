/** Which interviews Hiring Home shows. Pure, so it can be tested. */
export interface HomeInterview { id: string; startIso: string; status: string; candidateName: string; round: string; iAmOnPanel?: boolean; iSubmitted?: boolean }

const WEEK = 7 * 86_400_000;

export const upcomingInterviews = <T extends HomeInterview>(items: T[], nowMs: number): T[] =>
  items.filter((i) => { const t = Date.parse(i.startIso); return i.status !== 'CANCELLED' && i.status !== 'COMPLETED' && t >= nowMs && t <= nowMs + WEEK; })
    .sort((a, b) => a.startIso.localeCompare(b.startIso));

/** Interviews that have started, where this person is on the panel and has not sent a scorecard. */
export const awaitingMyFeedback = <T extends HomeInterview>(items: T[], nowMs: number): T[] =>
  items.filter((i) => i.status !== 'CANCELLED' && !!i.iAmOnPanel && !i.iSubmitted && Date.parse(i.startIso) <= nowMs);

/** A one-shot navigation request. Job permissions are rechecked by the receiving page. */
const JOB_INTENT='amaavigo_hiring_job_intent';
export type HiringJobIntent = {kind:'create'} | {kind:'review'} | {kind:'open';id:string};
export function queueHiringJobIntent(intent:HiringJobIntent) {
  try { sessionStorage.setItem(JOB_INTENT,JSON.stringify(intent)); } catch { /* jobs can still be opened manually */ }
}
export function consumeHiringJobIntent(): HiringJobIntent | null {
  try {
    const raw=sessionStorage.getItem(JOB_INTENT);sessionStorage.removeItem(JOB_INTENT);
    if(!raw)return null;
    const v=JSON.parse(raw);
    if(v?.kind==='create')return {kind:'create'};
    if(v?.kind==='review')return {kind:'review'};
    if(v?.kind==='open'&&typeof v.id==='string'&&v.id)return {kind:'open',id:v.id};
  } catch { /* invalid or inaccessible session storage */ }
  return null;
}
