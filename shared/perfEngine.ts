/**
 * Performance (Keka-style) rules shared by the server and the browser. Pure functions, no I/O.
 *
 * The loop: goals (weighted, with key results) → check-ins → feedback and 1:1s all year →
 * review cycle (self → manager, optional peers) → calibration (bell curve, 9-box) → increment or PIP.
 */

export type Metric = 'NUMBER' | 'PERCENT' | 'CURRENCY' | 'DONE';
export type GoalStatus = 'ON_TRACK' | 'AT_RISK' | 'BEHIND' | 'DONE';
export const METRICS: Metric[] = ['NUMBER', 'PERCENT', 'CURRENCY', 'DONE'];
export const GOAL_STATUSES: GoalStatus[] = ['ON_TRACK', 'AT_RISK', 'BEHIND', 'DONE'];
export const GOAL_STATUS_WORDS: Record<GoalStatus, string> = { ON_TRACK: 'On track', AT_RISK: 'At risk', BEHIND: 'Behind', DONE: 'Done' };
export const METRIC_WORDS: Record<Metric, string> = { NUMBER: 'Number', PERCENT: '%', CURRENCY: '₹ amount', DONE: 'Done / not done' };

export interface KeyResult { id: string; title: string; metric: Metric; start: number; target: number; current: number }

/** Progress of one measurable thing, 0–100. Works for "lower is better" too (target below start). */
export function measureProgress(m: { metric: Metric; start?: number; target: number; current: number }): number {
  if (m.metric === 'DONE') return m.current >= 1 ? 100 : 0;
  const start = Number(m.start || 0);
  const span = Number(m.target) - start;
  if (!Number.isFinite(span) || span === 0) return Number(m.current) >= Number(m.target) ? 100 : 0;
  const p = ((Number(m.current) - start) / span) * 100;
  return Math.max(0, Math.min(100, Math.round(p)));
}

/** A goal with key results takes the average of its key results; otherwise its own measure. */
export function goalProgress(g: { metric: Metric; start?: number; target: number; current: number; keyResults?: KeyResult[] }): number {
  const krs = g.keyResults || [];
  if (krs.length) return Math.round(krs.reduce((s, k) => s + measureProgress(k), 0) / krs.length);
  return measureProgress(g);
}

/** Weights of one person's goals in one time frame must add up to 100. Returns a problem or null. */
export function weightProblem(weights: number[]): string | null {
  if (!weights.length) return null;
  if (weights.some((w) => !Number.isFinite(w) || w < 0 || w > 100)) return 'Each weight must be between 0 and 100.';
  const total = Math.round(weights.reduce((s, w) => s + w, 0) * 100) / 100;
  return total === 100 ? null : `Goal weights add up to ${total}%. They must add up to 100%.`;
}

/** Quarter key like 2026-Q4 for an ISO date. */
export const quarterKey = (iso: string) => `${iso.slice(0, 4)}-Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1}`;
export function quarterRange(key: string): { from: string; to: string } | null {
  const m = /^(\d{4})-Q([1-4])$/.exec(key);
  if (!m) return null;
  const q = Number(m[2]);
  const from = `${m[1]}-${String((q - 1) * 3 + 1).padStart(2, '0')}-01`;
  const endMonth = q * 3;
  const last = new Date(Date.UTC(Number(m[1]), endMonth, 0)).getUTCDate();
  return { from, to: `${m[1]}-${String(endMonth).padStart(2, '0')}-${last}` };
}

// ------------------------------------------------------------------ reviews

export type Rating = 1 | 2 | 3 | 4 | 5;
export const RATING_WORDS: Record<number, string> = { 1: 'Below expectations', 2: 'Developing', 3: 'Meets expectations', 4: 'Exceeds expectations', 5: 'Outstanding' };
export const isRating = (v: unknown): v is Rating => v === 1 || v === 2 || v === 3 || v === 4 || v === 5;

/** Upper bounds (inclusive, in %) of goal progress for ratings 1..4; anything above the last is a 5. */
export const DEFAULT_PROGRESS_MAP = [20, 40, 70, 90];
export function ratingFromProgress(progress: number, map: number[] = DEFAULT_PROGRESS_MAP): Rating {
  for (let i = 0; i < 4; i++) if (progress <= (map[i] ?? DEFAULT_PROGRESS_MAP[i])) return (i + 1) as Rating;
  return 5;
}

export interface SectionWeights { goals: number; competencies: number; questions: number }
export const DEFAULT_SECTIONS: SectionWeights = { goals: 60, competencies: 25, questions: 15 };
export const DEFAULT_COMPETENCIES = ['Ownership', 'Teamwork', 'Communication', 'Customer focus', 'Quality of work'];
export const DEFAULT_QUESTIONS = ['What was your biggest win this period?', 'What should improve next period?'];

export function sectionProblem(s: SectionWeights): string | null {
  const vals = [s.goals, s.competencies, s.questions];
  if (vals.some((v) => !Number.isFinite(v) || v < 0 || v > 100)) return 'Section weights must be between 0 and 100.';
  const t = vals.reduce((a, b) => a + b, 0);
  return t === 100 ? null : `Section weights add up to ${t}%. They must add up to 100%.`;
}

export interface ReviewInput {
  /** goalId -> rating, with the goal's weight */
  goals: { weight: number; rating?: number | null }[];
  competencies: (number | null | undefined)[];
  /** one overall rating for the written answers */
  questions?: number | null;
}
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Overall score of one review. A section with nothing rated is left out and the others are rescaled,
 * so a missing part never counts as zero. Returns null parts when not scorable.
 */
export function scoreReview(r: ReviewInput, w: SectionWeights): { goals: number | null; competencies: number | null; questions: number | null; overall: number | null } {
  const rated = r.goals.filter((g) => isRating(g.rating));
  const wSum = rated.reduce((s, g) => s + Math.max(0, g.weight), 0);
  const goals = rated.length ? round1(wSum > 0 ? rated.reduce((s, g) => s + (g.rating as number) * Math.max(0, g.weight), 0) / wSum : rated.reduce((s, g) => s + (g.rating as number), 0) / rated.length) : null;
  const comps = r.competencies.filter(isRating) as number[];
  const competencies = comps.length ? round1(comps.reduce((a, b) => a + b, 0) / comps.length) : null;
  const questions = isRating(r.questions) ? r.questions : null;
  const parts: [number | null, number][] = [[goals, w.goals], [competencies, w.competencies], [questions, w.questions]];
  const live = parts.filter(([v, wt]) => v !== null && wt > 0) as [number, number][];
  const tw = live.reduce((s, [, wt]) => s + wt, 0);
  const overall = live.length && tw > 0 ? round1(live.reduce((s, [v, wt]) => s + v * wt, 0) / tw) : null;
  return { goals, competencies, questions, overall };
}

export type Band = 'A+' | 'A' | 'B' | 'C' | 'D';
export function bandOf(rating: number | null | undefined): Band | null {
  if (rating === null || rating === undefined || !Number.isFinite(rating)) return null;
  if (rating >= 4.5) return 'A+';
  if (rating >= 3.5) return 'A';
  if (rating >= 2.5) return 'B';
  if (rating >= 1.5) return 'C';
  return 'D';
}

/** Ideal share of people per rounded rating 1..5 (percent). */
export const DEFAULT_IDEAL = [5, 15, 50, 20, 10];
/** Percent of people per rounded rating 1..5. */
export function distribution(ratings: (number | null | undefined)[]): number[] {
  const xs = ratings.filter((r): r is number => typeof r === 'number' && Number.isFinite(r));
  const counts = [0, 0, 0, 0, 0];
  for (const r of xs) counts[Math.min(5, Math.max(1, Math.round(r))) - 1]++;
  return counts.map((c) => (xs.length ? Math.round((c / xs.length) * 100) : 0));
}

/** Performance level 1..3 for the 9-box from a final rating. */
export function perfLevel(rating: number | null | undefined): 1 | 2 | 3 | null {
  if (rating === null || rating === undefined || !Number.isFinite(rating)) return null;
  return rating < 2.5 ? 1 : rating < 3.5 ? 2 : 3;
}
/** 9-box names, [potential-1][performance-1]. */
export const NINE_BOX: string[][] = [
  ['Under-performer', 'Effective', 'Trusted professional'],
  ['Dilemma', 'Core player', 'High performer'],
  ['Enigma', 'Growth employee', 'Star'],
];
export const nineBoxName = (performance: number, potential: number) => NINE_BOX[potential - 1]?.[performance - 1] || '';

// ------------------------------------------------------------------ increments

export interface IncrementRule { min: number; max: number; pct: number }
export const DEFAULT_INCREMENT_RULES: IncrementRule[] = [
  { min: 4.5, max: 5, pct: 20 }, { min: 3.5, max: 4.49, pct: 14 }, { min: 2.5, max: 3.49, pct: 9 }, { min: 1.5, max: 2.49, pct: 4 }, { min: 0, max: 1.49, pct: 0 },
];
export function incrementFor(rating: number | null | undefined, rules: IncrementRule[] = DEFAULT_INCREMENT_RULES): number | null {
  if (rating === null || rating === undefined || !Number.isFinite(rating)) return null;
  const r = rules.find((x) => rating >= x.min && rating <= x.max);
  return r ? r.pct : null;
}
export const newCtc = (ctc: number, pct: number) => Math.round(ctc * (1 + pct / 100));

// ------------------------------------------------------------------ status words

export const CYCLE_WORDS: Record<string, string> = { DRAFT: 'Setup pending', LAUNCHED: 'In progress', CALIBRATION: 'Calibration', FINALISED: 'Ratings final', RELEASED: 'Released' };
export const REVIEW_STAGE_WORDS: Record<string, string> = { SELF: 'Self-review', MANAGER: 'Manager review', CALIBRATION: 'HR calibration', DONE: 'Done' };
export const PIP_WORDS: Record<string, string> = { PENDING: 'Waiting for approval', ACTIVE: 'In progress', EXTENDED: 'Extended', PASSED: 'Passed', FAILED: 'Not improved', CANCELLED: 'Cancelled', REJECTED: 'Rejected' };
export const PRAISE_CATEGORIES = ['Ownership', 'Teamwork', 'Innovation', 'Customer first', 'Leadership', 'Going the extra mile'];
