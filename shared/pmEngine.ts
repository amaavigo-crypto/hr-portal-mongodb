/**
 * Performance Management: the rules, in one place, shared by the server and the screens.
 *
 * Three things are measured: Results (KRA/KPI), Behaviour (competencies) and SOP compliance (processes).
 * Ratings are 1 to 5, or "Not observed". "Not observed" is left out, never counted as 0 or 3.
 * Nothing in this file touches the database, so every rule here is easy to test.
 */

// ------------------------------------------------------------------ ratings

export type Rating = 1 | 2 | 3 | 4 | 5 | 'NO';
export const NOT_OBSERVED = 'NO' as const;
export const RATING_WORDS: Record<number, string> = { 1: 'Below Standard', 2: 'Developing', 3: 'Meets Standard', 4: 'Exceeds Standard', 5: 'Exemplary' };
export const RATING_HELP: Record<number, string> = {
  1: 'Repeated, evidenced gaps against what was expected',
  2: 'Some standards met; improvement required',
  3: 'Consistently meets the expected standard',
  4: 'Frequently exceeds expectations, with evidence',
  5: 'Sustained exceptional contribution, with clear evidence',
};
/** HR may rename the five levels. The numbers 1-5 and how scores are worked out never change. */
export interface RatingScale { words: string[]; help: string[] }
export const DEFAULT_SCALE: RatingScale = { words: [1, 2, 3, 4, 5].map((n) => RATING_WORDS[n]), help: [1, 2, 3, 4, 5].map((n) => RATING_HELP[n]) };
export function scaleProblem(s: RatingScale): string | null {
  if (s.words.length !== 5 || s.words.some((x) => x.trim().length < 2)) return 'Give each of the five rating levels a name.';
  if (s.help.length !== 5 || s.help.some((x) => x.trim().length < 5)) return 'Say in a few words what each rating level means.';
  if (new Set(s.words.map((x) => x.trim().toLowerCase())).size !== 5) return 'Two rating levels have the same name.';
  return null;
}
export const isRating = (v: unknown): v is Rating => v === 'NO' || v === 1 || v === 2 || v === 3 || v === 4 || v === 5;
export const scored = (v: unknown): v is 1 | 2 | 3 | 4 | 5 => isRating(v) && v !== 'NO';

/** SOP checklist answer for one process. NA and NV are left out of the score, like "Not observed". */
export type SopResult = 'C' | 'N' | 'NA' | 'NV';
export const SOP_WORDS: Record<SopResult, string> = { C: 'Compliant', N: 'Not compliant', NA: 'Not applicable', NV: 'Not verified' };
export const isSopResult = (v: unknown): v is SopResult => v === 'C' || v === 'N' || v === 'NA' || v === 'NV';

// ------------------------------------------------------------------ defaults HR starts from

export interface Weights { results: number; behaviour: number; sop: number }
export const DEFAULT_WEIGHTS: Weights = { results: 60, behaviour: 25, sop: 15 };

export interface Competency { id: string; name: string; standard: string; group?: string; weight?: number; expected?: number }
export const DEFAULT_COMPETENCIES: Competency[] = [
  { id: 'own', name: 'Ownership & Accountability', standard: 'Accepts responsibility and closes commitments' },
  { id: 'com', name: 'Communication', standard: 'Communicates clearly and in a timely manner' },
  { id: 'team', name: 'Teamwork & Collaboration', standard: 'Cooperates respectfully across functions' },
  { id: 'qual', name: 'Quality Orientation', standard: 'Checks accuracy and corrects defects' },
  { id: 'time', name: 'Time & Priority Management', standard: 'Plans work and flags deadline risks early' },
  { id: 'learn', name: 'Learning & Adaptability', standard: 'Applies feedback and learns relevant skills' },
  { id: 'prob', name: 'Problem Solving', standard: 'Identifies issues and proposes workable solutions' },
  { id: 'cond', name: 'Professional Conduct', standard: 'Maintains respectful, ethical workplace behaviour' },
  { id: 'client', name: 'Client / Stakeholder Responsibility', standard: 'Handles commitments and information professionally' },
  { id: 'proc', name: 'Process Discipline', standard: 'Follows approved processes and documentation' },
  { id: 'sec', name: 'Information Security & Confidentiality', standard: 'Uses approved systems and protects information' },
  { id: 'ai', name: 'Responsible AI & Technology Use', standard: 'Uses authorized AI tools and checks their output' },
];
/** Added automatically for anyone who has people reporting to them. */
export const MANAGER_EXTRAS: Competency[] = [
  { id: 'm_coach', name: 'Coaching & Feedback', standard: 'Gives regular, specific feedback and coaches the team' },
  { id: 'm_deleg', name: 'Delegation & Workload Planning', standard: 'Plans and shares work fairly and realistically' },
  { id: 'm_fair', name: 'Fair Decision-Making', standard: 'Makes consistent, evidence-based decisions' },
  { id: 'm_dev', name: 'Team Development', standard: 'Grows the skills of the people in the team' },
];

/** Behaviours are shown in a few groups so nobody faces one long list. */
export const COMP_GROUPS = ['Delivery', 'Working together', 'Thinking & learning', 'Standards & trust', 'Managing people', 'Role specific'] as const;
const GROUP_OF: Record<string, string> = {
  own: 'Delivery', qual: 'Delivery', time: 'Delivery', com: 'Working together', team: 'Working together', client: 'Working together',
  learn: 'Thinking & learning', prob: 'Thinking & learning', ai: 'Thinking & learning', cond: 'Standards & trust', proc: 'Standards & trust', sec: 'Standards & trust',
};
export const groupOf = (x: { id: string; group?: string }) => x.group || GROUP_OF[x.id] || (x.id.startsWith('m_') ? 'Managing people' : 'Role specific');

/** Role-specific behaviours HR can add to a goal template. Managers get theirs automatically (MANAGER_EXTRAS). */
export const ROLE_PRESETS: Record<string, { name: string; standard: string }[]> = {
  'Business development': [
    { name: 'Commercial professionalism', standard: 'Represents the company honestly and professionally' },
    { name: 'CRM discipline', standard: 'Keeps leads and follow-ups up to date' },
    { name: 'Proposal accuracy', standard: 'Sends correct, approved proposals' },
    { name: 'Client handover', standard: 'Hands clients over with complete information' },
  ],
  Technical: [
    { name: 'Documentation', standard: 'Records work so others can maintain it' },
    { name: 'Code / workflow quality', standard: 'Builds maintainable, reviewed work' },
    { name: 'Testing', standard: 'Tests before release' },
    { name: 'Security practice', standard: 'Protects credentials, data and access' },
    { name: 'Change control', standard: 'Releases changes through the approved steps' },
    { name: 'Technical collaboration', standard: 'Shares knowledge and reviews with others' },
  ],
  Creative: [
    { name: 'Brief interpretation', standard: 'Delivers what the brief asks for' },
    { name: 'Originality', standard: 'Brings fresh, workable ideas' },
    { name: 'Brand consistency', standard: 'Keeps to brand rules' },
    { name: 'Review discipline', standard: 'Uses the review steps before release' },
    { name: 'Feedback responsiveness', standard: 'Acts on feedback promptly' },
  ],
};
export const presetStandard = (name: string) => Object.values(ROLE_PRESETS).flat().find((x) => x.name.toLowerCase() === name.toLowerCase())?.standard || '';

export function competencyProblem(list: Competency[]): string | null {
  if (!list.length) return 'Choose at least one behaviour.';
  const names = list.map((x) => x.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) return 'Two behaviours have the same name. Give each one a different name.';
  for (const x of list) {
    const w = x.weight ?? 1; const e = x.expected ?? 3;
    if (!Number.isInteger(w) || w < 1 || w > 10) return `"${x.name}": weight must be a whole number from 1 to 10.`;
    if (!Number.isInteger(e) || e < 1 || e > 5) return `"${x.name}": expected level must be from 1 to 5.`;
  }
  return null;
}

/** A starting list HR can pick KPIs from when making a role template (the spec's Performance Marketing example plus common ones). */
export const KPI_SUGGESTIONS: { kra: string; kpi: string; measure: string }[] = [
  { kra: 'Campaign Execution', kpi: 'Campaigns launched according to the approved plan', measure: 'Launch checklist / task records' },
  { kra: 'Campaign Optimisation', kpi: 'Timely, documented optimisation', measure: 'Platform and task records' },
  { kra: 'Lead Quality', kpi: 'Valid leads and lead-quality feedback', measure: 'CRM records' },
  { kra: 'Reporting', kpi: 'Accurate, on-time reports', measure: 'Dashboard / report submission' },
  { kra: 'Process Compliance', kpi: 'Tracking and QA checklist completed', measure: 'Approved SOP checklist' },
  { kra: 'Delivery', kpi: 'Deliverables completed on time', measure: 'Task system: completed vs due date' },
  { kra: 'Quality', kpi: 'Work accepted without rework', measure: 'QA / review records' },
  { kra: 'Client Satisfaction', kpi: 'Client feedback on delivered work', measure: 'Client feedback with context' },
  { kra: 'Revenue', kpi: 'New business closed against target', measure: 'CRM: closed deals' },
  { kra: 'Documentation', kpi: 'Work documented as per SOP', measure: 'Repository / document records' },
];

// ------------------------------------------------------------------ validation (the "can't get it wrong" rules)

const whole = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100;

/** Null when fine, otherwise a sentence that says exactly what to fix. */
export function weightsProblem(w: Partial<Weights>): string | null {
  const parts: [keyof Weights, string][] = [['results', 'Results'], ['behaviour', 'Behaviour'], ['sop', 'SOP']];
  for (const [k, label] of parts) if (!whole(w[k])) return `${label} weight must be a whole number from 0 to 100.`;
  const total = (w.results || 0) + (w.behaviour || 0) + (w.sop || 0);
  if (total !== 100) return `The three weights add up to ${total}. They must add up to 100.`;
  if (!w.results) return 'Results cannot be 0. It is the main part of a review.';
  return null;
}

export interface KpiDef { id: string; kra: string; kpi: string; measure: string; weight: number; frequency?: string; source?: string; target?: string; sopId?: string }

// ------------------------------------------------------------------ framework: what HR sets and an approver turns on

/** Different weights for a group of designations (managers, sales, specialists...). */
export interface RoleGroup { id: string; name: string; designations: string[]; weights: Weights }
export interface Framework {
  weights: Weights; roleGroups: RoleGroup[]; competencies: Competency[]; managerExtras: boolean;
  /** Share of KPI weight (0-100) that must be rated before a review can be scored. 0 switches the rule off. */
  minRatedShare: number;
  /** Missing = the default names. */
  scale?: RatingScale;
}
export interface FrameworkVersion extends Framework { version: number; effectiveFrom: string; approvedBy: string; approvedAt: string }
export const DEFAULT_MIN_RATED = 50;
export function weightsFor(fw: Pick<Framework, 'weights' | 'roleGroups'>, designation: string): Weights {
  const d = (designation || '').trim().toLowerCase();
  const g = (fw.roleGroups || []).find((x) => x.designations.some((y) => y.trim().toLowerCase() === d));
  return { ...(g ? g.weights : fw.weights) };
}
export function roleGroupProblem(groups: RoleGroup[]): string | null {
  const used = new Set<string>();
  for (const g of groups) {
    if (!g.name.trim()) return 'Give every role group a name.';
    if (!g.designations.length) return `Role group "${g.name}": pick at least one designation.`;
    const w = weightsProblem(g.weights); if (w) return `Role group "${g.name}": ${w}`;
    for (const d of g.designations) {
      if (used.has(d.toLowerCase())) return `"${d}" is in two role groups. Keep it in one.`;
      used.add(d.toLowerCase());
    }
  }
  return null;
}

// ------------------------------------------------------------------ SOP checkpoints

export interface Checkpoint { id: string; text: string; critical: boolean }
export type Severity = 'LOW' | 'MEDIUM' | 'HIGH';
export const SEVERITY_WORDS: Record<Severity, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High' };
export const isSeverity = (v: unknown): v is Severity => v === 'LOW' || v === 'MEDIUM' || v === 'HIGH';
export interface SopSnap { id: string; title: string; versionNumber?: string; critical: boolean; checkpoints?: Checkpoint[]; processOwnerUid?: string }
export interface SopItem { key: string; sopId: string; sopTitle: string; text: string; critical: boolean; processOwnerUid: string }
/** One line to answer per checkpoint. An SOP without checkpoints is answered as one line. */
export function sopItems(sops: SopSnap[]): SopItem[] {
  return (sops || []).flatMap((x) => {
    const base = { sopId: x.id, sopTitle: x.title, processOwnerUid: x.processOwnerUid || '' };
    return x.checkpoints?.length
      ? x.checkpoints.map((p) => ({ ...base, key: `${x.id}#${p.id}`, text: p.text, critical: !!(p.critical || x.critical) }))
      : [{ ...base, key: x.id, text: 'Followed as written', critical: !!x.critical }];
  });
}

export const CONTEXT_TYPES: Record<string, string> = { DEPENDENCY: 'Waited on someone else', SCOPE: 'Scope changed', CLIENT: 'Client approval delayed', WORKLOAD: 'Workload', OTHER: 'Other' };
export function kpiProblem(kpis: KpiDef[]): string | null {
  if (!kpis.length) return 'Add at least one KPI.';
  if (kpis.length > 12) return 'Use 12 KPIs or fewer. More than that is hard to rate fairly.';
  for (const [i, k] of kpis.entries()) {
    if (!k.kra.trim() || !k.kpi.trim()) return `KPI ${i + 1}: fill in both the responsibility area and the KPI.`;
    if (!whole(k.weight) || k.weight === 0) return `KPI ${i + 1} ("${k.kpi}"): weight must be a whole number from 1 to 100.`;
  }
  const total = kpis.reduce((s, k) => s + k.weight, 0);
  if (total !== 100) return `KPI weights add up to ${total}. They must add up to 100.`;
  return null;
}

// ------------------------------------------------------------------ review periods: calendar quarters

export interface Quarter { key: string; name: string; from: string; to: string }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function quarterOf(date: string): Quarter {
  const y = Number(date.slice(0, 4)); const m = Number(date.slice(5, 7));
  const q = Math.floor((m - 1) / 3) + 1;
  return quarter(y, q);
}
export function quarter(y: number, q: number): Quarter {
  const m1 = (q - 1) * 3 + 1; const m3 = m1 + 2;
  const last = new Date(Date.UTC(y, m3, 0)).getUTCDate();
  const p = (n: number) => String(n).padStart(2, '0');
  return { key: `${y}-Q${q}`, name: `Q${q} ${y} (${MONTHS[m1 - 1]}–${MONTHS[m3 - 1]})`, from: `${y}-${p(m1)}-01`, to: `${y}-${p(m3)}-${p(last)}` };
}
export function quarterByKey(key: string): Quarter | null {
  const m = /^(\d{4})-Q([1-4])$/.exec(key || '');
  return m ? quarter(Number(m[1]), Number(m[2])) : null;
}
/** The quarter that ended most recently before `date` (the one whose review opens on the first day of the next quarter). */
export function previousQuarter(date: string): Quarter {
  const cur = quarterOf(date);
  const y = Number(cur.key.slice(0, 4)); const q = Number(cur.key.slice(6));
  return q === 1 ? quarter(y - 1, 4) : quarter(y, q - 1);
}

// ------------------------------------------------------------------ how often formal reviews happen

export type ReviewEvery = 'QUARTER' | 'HALF' | 'YEAR';
export const EVERY_WORDS: Record<ReviewEvery, string> = { QUARTER: 'Every quarter', HALF: 'Every half year', YEAR: 'Once a year' };
export const isEvery = (v: unknown): v is ReviewEvery => v === 'QUARTER' || v === 'HALF' || v === 'YEAR';
function half(y: number, h: number): Quarter {
  return h === 1 ? { key: `${y}-H1`, name: `H1 ${y} (Jan–Jun)`, from: `${y}-01-01`, to: `${y}-06-30` } : { key: `${y}-H2`, name: `H2 ${y} (Jul–Dec)`, from: `${y}-07-01`, to: `${y}-12-31` };
}
const wholeYear = (y: number): Quarter => ({ key: `${y}-Y`, name: `Year ${y}`, from: `${y}-01-01`, to: `${y}-12-31` });
export function periodOf(date: string, every: ReviewEvery = 'QUARTER'): Quarter {
  const y = Number(date.slice(0, 4));
  return every === 'YEAR' ? wholeYear(y) : every === 'HALF' ? half(y, Number(date.slice(5, 7)) <= 6 ? 1 : 2) : quarterOf(date);
}
export const previousPeriod = (date: string, every: ReviewEvery = 'QUARTER') => periodOf(addDays(periodOf(date, every).from, -1), every);
export function periodByKey(key: string): Quarter | null {
  const h = /^(\d{4})-H([12])$/.exec(key || ''); if (h) return half(Number(h[1]), Number(h[2]));
  const y = /^(\d{4})-Y$/.exec(key || ''); if (y) return wholeYear(Number(y[1]));
  return quarterByKey(key);
}

// ------------------------------------------------------------------ scoring

export interface ScoreInput {
  kpis: { id: string; weight: number; rating: unknown }[];
  comps: { id: string; rating: unknown; weight?: number }[];
  /** One entry per checkpoint. `sop` groups checkpoints of one SOP; without it each entry is its own SOP. */
  sops: { id: string; sop?: string; critical: boolean; result: unknown }[];
  /** Share of KPI weight that must be rated (0 = no rule). */
  minRatedShare?: number;
  /** Names of the five levels, for the band. */
  words?: string[];
}
export type Pillar = 'results' | 'behaviour' | 'sop';
export interface Score {
  results: number | null; behaviour: number | null; sop: number | null;
  overall: number | null; band: string;
  /** Pillars with nothing rated. Results and Behaviour block the review; an empty SOP part is left out and the weights rescaled. */
  missing: Pillar[];
  /** Weights actually used (after rescaling for an empty SOP part). */
  used: Weights;
  /** A critical process marked "Not compliant". Never averaged away: HR must look at it before approving. */
  criticalBreach: boolean;
  blocking: string[];
}
const r2 = (n: number) => Math.round(n * 100) / 100;
export const bandOf = (n: number | null, words: string[] = DEFAULT_SCALE.words) => (n === null ? 'Not scored' : words[Math.min(5, Math.max(1, Math.round(n))) - 1]);

export function scoreReview(input: ScoreInput, w: Weights): Score {
  const k = input.kpis.filter((x) => scored(x.rating) && x.weight > 0);
  const kw = k.reduce((s, x) => s + x.weight, 0);
  const results = kw ? r2(k.reduce((s, x) => s + x.weight * (x.rating as number), 0) / kw) : null;

  const c = input.comps.filter((x) => scored(x.rating));
  const cw = c.reduce((s, x) => s + (x.weight || 1), 0);
  const behaviour = c.length ? r2(c.reduce((s, x) => s + (x.weight || 1) * (x.rating as number), 0) / cw) : null;

  // Each SOP counts once, however many checkpoints it has. Share compliant maps onto 1-5: all = 5, none = 1.
  const bySop = new Map<string, boolean[]>();
  for (const x of input.sops) if (x.result === 'C' || x.result === 'N') bySop.set(x.sop || x.id, [...(bySop.get(x.sop || x.id) || []), x.result === 'C']);
  const shares = [...bySop.values()].map((l) => l.filter(Boolean).length / l.length);
  const sop = shares.length ? r2(1 + (4 * shares.reduce((a, x) => a + x, 0)) / shares.length) : null;
  const criticalBreach = input.sops.some((x) => x.critical && x.result === 'N');

  const missing: Pillar[] = [];
  if (results === null) missing.push('results');
  if (behaviour === null) missing.push('behaviour');
  if (sop === null) missing.push('sop');

  const blocking: string[] = [];
  if (results === null) blocking.push('No KPI has a rating yet. Rate at least one KPI (or the review cannot be scored).');
  if (behaviour === null) blocking.push('No behaviour has a rating yet. Rate at least one behaviour.');
  const allWeight = input.kpis.reduce((s, x) => s + Math.max(0, x.weight), 0);
  const ratedShare = allWeight ? Math.round((kw / allWeight) * 100) : 0;
  if (results !== null && input.minRatedShare && ratedShare < input.minRatedShare) {
    blocking.push(`Not enough evidence: only ${ratedShare}% of the KPI weight is rated, ${input.minRatedShare}% is needed. Rate more KPIs, or ask HR to pause the review.`);
  }

  let used: Weights = { ...w };
  if (sop === null && w.sop > 0) {
    const rest = w.results + w.behaviour;
    used = { results: r2((w.results * 100) / rest), behaviour: r2((w.behaviour * 100) / rest), sop: 0 };
  }
  const overall = blocking.length ? null : r2(((results || 0) * used.results + (behaviour || 0) * used.behaviour + (sop || 0) * used.sop) / 100);
  return { results, behaviour, sop, overall, band: bandOf(overall, input.words), missing, used, criticalBreach, blocking };
}

/** Ratings at the ends of the scale (1, 2 and 5) must be backed by an example the manager saw at work. */
export const EXAMPLE_RATINGS = [1, 2, 5];
export const MIN_EXAMPLE = 10;
/** Names of behaviours rated 1, 2 or 5 without an example of at least MIN_EXAMPLE characters. */
export function needsExample(comps: { id: string; name: string }[], ratings: Record<string, unknown>, notes: Record<string, string> = {}): string[] {
  return comps.filter((x) => EXAMPLE_RATINGS.includes(ratings[x.id] as number) && (notes[x.id] || '').trim().length < MIN_EXAMPLE).map((x) => x.name);
}

/** The 9-box performance level (1-3) suggested by a review's overall score. HR still decides; potential is never suggested. */
export function nineBoxLevel(overall: number | null | undefined): 1 | 2 | 3 | null {
  if (overall === null || overall === undefined || !Number.isFinite(overall)) return null;
  return overall < 2.5 ? 1 : overall < 3.75 ? 2 : 3;
}

/** What follows a published review. */
export type GrowthType = 'IMPROVEMENT' | 'DEVELOPMENT' | 'RECOGNITION';
export const growthFor = (overall: number | null): GrowthType => (overall !== null && overall < 2.5 ? 'IMPROVEMENT' : overall !== null && overall >= 4 ? 'RECOGNITION' : 'DEVELOPMENT');
export const GROWTH_WORDS: Record<GrowthType, string> = { IMPROVEMENT: 'Improvement plan', DEVELOPMENT: 'Development plan', RECOGNITION: 'Recognition' };

/** Managers whose average sits far from the company's, for HR to look at. Never changes a score. */
export function inconsistentRaters(rows: { managerUid: string; managerName: string; overall: number }[], gap = 0.75) {
  if (rows.length < 4) return [] as { managerName: string; average: number; company: number; reviews: number }[];
  const mean = (l: number[]) => l.reduce((a, x) => a + x, 0) / l.length;
  const company = mean(rows.map((r) => r.overall));
  const by = new Map<string, { name: string; list: number[] }>();
  for (const r of rows) { const e = by.get(r.managerUid) || { name: r.managerName, list: [] }; e.list.push(r.overall); by.set(r.managerUid, e); }
  return [...by.values()].filter((e) => e.list.length >= 3 && Math.abs(mean(e.list) - company) >= gap)
    .map((e) => ({ managerName: e.name, average: r2(mean(e.list)), company: r2(company), reviews: e.list.length }));
}

// ------------------------------------------------------------------ AI guard

const FORBIDDEN_INFERENCE = /\b(personalit\w*|introver\w*|extrover\w*|emotional(?:ly)?\s+(?:stab\w*|unstab\w*|fragile)|loyal\w*|disloyal\w*|motivat\w*|demotivat\w*|attitude problem|mental health|depress\w*|anxi\w*|health|illness|sick\w*|pregnan\w*|religio\w*|caste|gender|marital|married|ethnic\w*|race|racial|disabilit\w*|sexual\w*|political\w*|dating|affair|biometric|login (?:hours|duration)|private (?:chat|message)\w*)\b/i;
/** AI output must stay on documented work. Anything that infers personality, motivation, loyalty, health or protected traits is rejected. */
export function unsupportedInference(text: string): string | null {
  const m = FORBIDDEN_INFERENCE.exec(text || '');
  return m ? m[0] : null;
}

/** A plain rule-based check of KPI wording, used when AI is off and as a first pass when it is on. */
export function vagueKpi(text: string): string | null {
  const t = (text || '').toLowerCase();
  if (t.length < 8) return 'Too short to measure. Say what is delivered and how it is counted.';
  if (/\b(good|better|best|proper|properly|nice|great|excellent|improve|as needed|asap|etc)\b/.test(t) && !/\d|%|on time|per (day|week|month|quarter)|within/.test(t)) return 'Sounds vague. Add how it is measured (a number, a %, "on time", "within N days").';
  return null;
}

// ------------------------------------------------------------------ dates (India time, like the rest of the app)

export const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
export const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

// ------------------------------------------------------------------ status words used by the screens

export const PLAN_WORDS: Record<string, string> = { ON_HOLD: 'On hold: setup missing', SET_TARGETS: 'Manager to set targets', HR_CHECK: 'Waiting for HR', ACTIVE: 'Active', CLOSED: 'Closed (kept for history)' };
export const REVIEW_WORDS: Record<string, string> = {
  ON_HOLD: 'On hold: setup missing', SELF: 'Waiting for self-review', MANAGER: 'Waiting for manager', HR: 'Waiting for HR calibration and approval', APPROVED: 'Approved, shared soon',
  PUBLISHED: 'Shared: waiting for employee', ACKNOWLEDGED: 'Done', DISPUTED: 'Employee disagrees', RESOLVED: 'Done (disagreement handled)', DEFERRED: 'Paused (long leave)',
};
export const GROWTH_STATUS_WORDS: Record<string, string> = { PROPOSED: 'Manager to confirm', ACTIVE: 'In progress', DONE: 'Completed', CANCELLED: 'Cancelled' };
