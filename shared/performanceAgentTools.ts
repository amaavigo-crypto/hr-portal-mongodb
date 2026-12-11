/**
 * Performance agent: tool registry, the pure summarizers and the wording that must NOT be left to the model.
 * Pure code (no database, no network), tested in tests/performanceAgent.test.ts.
 *
 * Read only, and deliberately thin on numbers. Performance data is the most sensitive in the portal, so through the agent:
 *   - HR sees where each review is stuck (stage, overdue, disputed, on hold), never ratings or scores. Those stay on the review screen.
 *   - an employee's own review shows its stage only; the screen shows what was shared
 *   - nobody is ranked or compared, and the agent never recommends a rating, promotion, pay change or termination
 * The route (`/api/pm/perf-*`, the Performance module the screens use) does every permission check; the agent only reshapes what the route returns for this person.
 *
 * `access`:  all  every signed-in person (the route limits managers to their own reports)
 *            hr   pm.manage / pm.approve (or company admin)
 */
import { hasAnyPerm } from './permissions.js';
import { cleanText, daysBetween } from './leaveAgentTools.js';
import { RATING_WORDS } from './perfEngine.js';

export type PerformanceToolAccess = 'all' | 'hr';
export interface PerformanceAgentTool { name: string; kind: 'read'; access: PerformanceToolAccess; description: string; parameters: Record<string, any> }

const none = { type: 'object', properties: {}, additionalProperties: false };

export const PERFORMANCE_AGENT_TOOLS: PerformanceAgentTool[] = [
  {
    name: 'get_my_performance_todo', kind: 'read', access: 'all',
    description: 'Everything waiting for the signed-in person in Performance: their self-review, reviews to write for their team, peer reviews, goal check-ins that are due, improvement plans or increments to approve, and feedback they were asked for. Use it for "what is pending for me in performance".',
    parameters: none,
  },
  {
    name: 'get_my_performance', kind: 'read', access: 'all',
    description: 'The signed-in person\'s OWN Performance picture: this quarter\'s goals (target, weight, progress, status, last check-in) and the stage of each of their reviews. Review stages only, no ratings.',
    parameters: none,
  },
  {
    name: 'explain_performance', kind: 'read', access: 'all',
    description: 'The fixed explanation of how Performance works: what is measured, the 1 to 5 rating scale, how "Not observed" is treated, the review stages and what the agent will not do. Use it for any "how does performance work" question and quote its facts.',
    parameters: none,
  },
  {
    name: 'get_my_team_performance', kind: 'read', access: 'all',
    description: 'For a manager: each direct report\'s goals this quarter (count, average progress, how many at risk or behind) and their latest review stage. Returns nobody for people who manage no one. Only the manager\'s own reports, never ratings.',
    parameters: none,
  },
  {
    name: 'get_review_cycles', kind: 'read', access: 'hr',
    description: 'HR view: each review cycle with its status (draft, launched, calibration, finalised, released), how many reviews it has, how many self-reviews and manager reviews are in, and the due dates.',
    parameters: none,
  },
  {
    name: 'get_reviews_needing_attention', kind: 'read', access: 'hr',
    description: 'HR view: reviews in open cycles that need attention now: employee disagrees with the released result, or the self-review or manager review is overdue. Stage and reason only, never ratings or scores.',
    parameters: { type: 'object', properties: { cycle: { type: 'string', description: 'Optional part of a cycle name, such as Q3 or 2026-Q4.' } }, additionalProperties: false },
  },
];

export interface PerformanceWho { perms?: string[] | null; isCompanyAdmin?: boolean }
export const canRunPerformance = (w: PerformanceWho) => !!w.isCompanyAdmin || hasAnyPerm(w.perms, ['pm.manage', 'pm.approve']);
export const mayUsePerformanceTool = (w: PerformanceWho, t: Pick<PerformanceAgentTool, 'access'>) => t.access === 'all' || canRunPerformance(w);
export const performanceToolsFor = (w: PerformanceWho): PerformanceAgentTool[] => PERFORMANCE_AGENT_TOOLS.filter((t) => mayUsePerformanceTool(w, t));

export function performanceRoleLine(w: PerformanceWho): string {
  return canRunPerformance(w)
    ? 'For Performance this person can see their own goals and review stages, their team\'s goals and review stages if they manage people, and where each review cycle is stuck. Never ratings through you.'
    : 'For Performance this person can see their own goals and review stages, and their team\'s if they manage people.';
}

/** Rules the model must follow whenever it talks about Performance. Added to the system prompt. */
export const PERFORMANCE_RULES = [
  '- Performance: you only report what the tools return. Never rank or compare people, never say who is a good or bad performer, and never recommend a rating, promotion, pay change, warning or termination. Do not write or suggest a manager\'s review text or ratings; the review screen has its own draft helper. Ratings and scores are not available to you: point to the review screen. You cannot submit, approve, publish or change anything in Performance.',
].join('\n');

// ------------------------------------------------------------------ summarizers (what the route returns, shaped for the model)

const REVIEW_STAGE: Record<string, string> = { SELF: 'Waiting for self-review', MANAGER: 'Waiting for manager', CALIBRATION: 'With HR for calibration', DONE: 'Complete' };
const GOAL_STATUS: Record<string, string> = { ON_TRACK: 'On track', AT_RISK: 'At risk', BEHIND: 'Behind', DONE: 'Done' };
const CYCLE_STATUS: Record<string, string> = { DRAFT: 'Draft (not launched)', LAUNCHED: 'Launched: reviews in progress', CALIBRATION: 'Calibration', FINALISED: 'Ratings final, not yet released', RELEASED: 'Released to employees' };
const words = (s: unknown) => REVIEW_STAGE[String(s)] || cleanText(s, 60);
const reviewStage = (r: any) => (r?.released ? (r.disagreed ? 'Released: the employee disagrees' : 'Released to the employee') : words(r?.stage));
const day = (s: unknown) => String(s || '').slice(0, 10) || undefined;

/** perf-home → what is waiting for this person. */
export function summarizeTodo(j: any, cap = 20) {
  const todo: any[] = Array.isArray(j?.todo) ? j.todo : [];
  return {
    count: todo.length,
    items: todo.slice(0, cap).map((t) => ({ text: cleanText(t.text, 200), detail: cleanText(t.sub, 160) || undefined })),
    more: Math.max(0, todo.length - cap),
  };
}

/** perf-home (goals) + perf-reviews (mine) → the person's own picture. */
export function summarizeMine(home: any, reviews: any) {
  const goals: any[] = Array.isArray(home?.goals) ? home.goals : [];
  return {
    quarter: cleanText(home?.timeframe, 10),
    overallGoalProgressPercent: goals.length ? Number(home?.progress ?? 0) : null,
    goals: goals.slice(0, 15).map((g) => ({
      goal: cleanText(g.title, 160), target: g.target ?? null, current: g.current ?? null, weightPercent: g.weight ?? null, progressPercent: Number(g.progress ?? 0),
      status: GOAL_STATUS[String(g.status)] || cleanText(g.status, 20), lastCheckIn: day(g.lastCheckinAt) || 'never', keyResults: Array.isArray(g.keyResults) && g.keyResults.length ? g.keyResults.length : undefined,
    })),
    reviews: (Array.isArray(reviews?.mine) ? reviews.mine : []).slice(0, 4).map((r: any) => ({ cycle: cleanText(r.cycleName, 60), stage: reviewStage(r), selfDue: r.stage === 'SELF' ? day(r.selfDue) : undefined })),
    note: goals.length ? 'Ratings and the written review are on the Performance screen. This summary shows stages only.' : 'No goals set for this quarter yet. Goals are added in Performance → Goals.',
  };
}

export function explainPerformance(canRun: boolean) {
  return {
    howItWorks: 'Goals with targets and weights (all of one person\'s goals add up to 100%), regular check-ins on them, continuous feedback and 1:1 meetings during the quarter. Then a review cycle: self-review, manager review (and peers if HR turned them on), HR calibration, then the result is released.',
    whatIsRated: 'The review form has up to three parts with weights set by HR for each cycle: Goals (can be filled from goal progress), Competencies (behaviours rated 1 to 5) and Questions (written answers with one overall rating).',
    ratingScale: Object.entries(RATING_WORDS).map(([n, w]) => `${n} = ${w}`),
    reviewStages: ['Self-review by the employee', 'Manager review (peers too if turned on)', 'HR calibration: ratings are evened out across teams, every change needs a reason', 'Ratings finalised; increments open', 'Released: the employee reads the result and agrees or disagrees'],
    afterTheReview: 'Final ratings turn into raise percentages through the company rule. Raises and improvement plans go through the approval chain set in HR Business Partner → Approval routing.',
    whoSeesWhat: 'You see your own result only after it is released. Managers see their own team. HR and approvers see everyone on the screens.',
    notFor: 'The agent does not rank people, recommend ratings, promotions, pay or terminations, and cannot submit or change anything.',
    ...(canRun ? { forHr: 'You can ask where review cycles stand and which reviews are overdue or disputed. Ratings and scores are only on the review screens.' } : {}),
  };
}

/** perf-reviews (team) + perf-goals (team) → the manager's direct reports. */
export function summarizeTeam(reviews: any, goals: any, cap = 25) {
  const rows: any[] = Array.isArray(reviews?.team) ? reviews.team : [];
  const gs: any[] = Array.isArray(goals?.goals) ? goals.goals : [];
  type Row = { name: string; review?: any; goals: any[] };
  const people = new Map<string, Row>();
  for (const r of rows) { const p: Row = people.get(r.uid) || { name: r.name, goals: [] }; if (!p.review || String(r.cycleName) > String(p.review.cycleName)) p.review = r; people.set(r.uid, p); }
  for (const g of gs) { const p: Row = people.get(g.ownerUid) || { name: g.ownerName, goals: [] }; p.goals.push(g); people.set(g.ownerUid, p); }
  const list = [...people.values()];
  return {
    directReports: list.length,
    quarter: cleanText(goals?.timeframe, 10) || undefined,
    people: list.slice(0, cap).map((p) => ({
      name: cleanText(p.name, 80),
      goals: p.goals.length, averageGoalProgressPercent: p.goals.length ? Math.round(p.goals.reduce((s, g) => s + Number(g.progress || 0), 0) / p.goals.length) : null,
      goalsAtRiskOrBehind: p.goals.filter((g) => g.status === 'AT_RISK' || g.status === 'BEHIND').length || undefined,
      latestReview: p.review ? `${cleanText(p.review.cycleName, 60)}: ${reviewStage(p.review)}` : 'No review yet',
    })),
    note: list.length ? undefined : 'This person has no direct reports with goals or reviews in the portal.',
  };
}

/** perf-cycles → each cycle's status and progress. */
export function summarizeCycles(j: any) {
  return {
    cycles: (Array.isArray(j?.cycles) ? j.cycles : []).slice(0, 6).map((c: any) => ({
      cycle: cleanText(c.name, 60), status: CYCLE_STATUS[String(c.status)] || cleanText(c.status, 20), reviews: Number(c.total ?? 0),
      selfReviewsIn: Number(c.selfDone ?? 0), managerReviewsIn: Number(c.managerDone ?? 0), selfDue: day(c.selfDue), managerDue: day(c.managerDue),
    })),
  };
}

/** Why a review needs attention, or '' when it does not. Stage and dates only. */
export function attentionReason(r: any, today: string): string {
  if (r?.released && r.disagreed) return 'The employee disagrees with the review';
  if (r?.released) return '';
  const s = String(r?.stage || '');
  if (s === 'SELF' && r.selfDue && today > r.selfDue) return `Self-review overdue by ${daysBetween(r.selfDue, today)} days`;
  if (s === 'MANAGER' && r.managerDue && today > r.managerDue) return `Manager review overdue by ${daysBetween(r.managerDue, today)} days`;
  return '';
}

/** perf-reviews (all, for each open cycle) → reviews needing attention. */
export function summarizeAttention(j: any, today: string, cap = 25) {
  const items: any[] = Array.isArray(j?.items) ? j.items : [];
  const rows = items.map((r) => ({ r, why: attentionReason(r, today) })).filter((x) => x.why);
  return {
    needAttention: rows.length, outOfReviews: items.length,
    items: rows.slice(0, cap).map(({ r, why }) => ({
      name: cleanText(r.name, 80), cycle: cleanText(r.cycleName, 60), stage: reviewStage(r), why, manager: cleanText(r.managerName, 80) || undefined,
    })),
    more: Math.max(0, rows.length - cap),
    reminder: 'Stages only. Ratings and scores are on the review screen, and are not for ranking or for pay, promotion or termination decisions made through chat.',
  };
}
