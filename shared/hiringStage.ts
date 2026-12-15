/**
 * The one stage model for hiring. Board columns, list badges, counts and the flow all read this.
 *
 * A candidate's stage is worked out from what has actually happened (screening done, interview booked,
 * offer made, joining started, flow finished) as well as the status text HR picked. The furthest one wins,
 * so the board can never show someone as "Applied" after their interview.
 */
export const STAGES = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired'] as const;
export type StageIndex = 0 | 1 | 2 | 3 | 4;

/** Status text to pick when HR moves a candidate to a stage by hand. */
export const STAGE_STATUS = ['New Applicant', 'Shortlisted', 'Interview Scheduled', 'Selected', 'Joined'] as const;

/** Every status HR can choose in the dropdown, in pipeline order. */
export const STATUS_OPTIONS = ['New Applicant', 'Shortlisted', 'Interview Scheduled', 'Interviewed', 'Selected', 'Joined', 'On Hold', 'Rejected'] as const;

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();

export const isRejectedStatus = (status: unknown) => norm(status).includes('reject');
export const isOnHoldStatus = (status: unknown) => norm(status).replace(/[\s_-]/g, '') === 'onhold';

/** Stage from the status text alone. Rejected gives null. Unknown text counts as Applied. */
export function stageFromStatus(status: unknown): StageIndex | null {
  const s = norm(status);
  if (!s) return 0;
  if (s.includes('reject')) return null;
  if (/(join|hired|onboard)/.test(s)) return 4;
  if (/(offer|select)/.test(s)) return 3;
  if (s.includes('interview')) return 2;
  if (/(screen|shortlist|assess|test)/.test(s)) return 1;
  return 0;
}

export interface StageEvidence {
  status?: string;
  screened?: boolean;
  tested?: boolean;
  interviewed?: boolean;
  /** Offer status, if there is a live or finished offer. */
  offerStatus?: string;
  joining?: boolean;
  /** Hiring-flow run status (RUNNING, WAITING, STUCK, HIRED, REJECTED, STOPPED). */
  runStatus?: string;
}

const DEAD_OFFERS = ['REJECTED', 'DECLINED', 'GHOSTED', 'EXPIRED', 'WITHDRAWN'];

/** The furthest stage the evidence supports, or null if the candidate is rejected. */
export function deriveStage(e: StageEvidence): StageIndex | null {
  if (isRejectedStatus(e.status) || e.runStatus === 'REJECTED') return null;
  let st: number = stageFromStatus(e.status) ?? 0;
  const at = (n: number, yes: unknown) => { if (yes && n > st) st = n; };
  at(1, e.screened || e.tested);
  at(2, e.interviewed);
  const o = String(e.offerStatus || '').toUpperCase();
  at(3, o && !DEAD_OFFERS.includes(o));
  at(4, o === 'ACCEPTED' || o === 'JOINED' || e.joining || e.runStatus === 'HIRED');
  return st as StageIndex;
}

/** One line for a stage badge, e.g. "Interview · on hold". */
export function stageLabel(stage: number | null | undefined, status?: string): string {
  if (stage === null) return 'Rejected';
  const base = STAGES[(stage ?? 0) as StageIndex] || 'Applied';
  return isOnHoldStatus(status) ? `${base} · on hold` : base;
}
