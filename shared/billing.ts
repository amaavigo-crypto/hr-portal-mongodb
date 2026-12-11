/**
 * Plans, subscriptions and GST invoices: the rules only (no database, no browser). Money is in rupees with 2 decimals.
 *
 *  - A PLAN is what the platform admin sells. A SUBSCRIPTION is one customer account's copy of a plan's terms, so a later
 *    price change never alters existing customers. "Custom" means those terms were changed for that customer.
 *  - Users are bought in advance ("seats"); that number is the limit. Extra seats are charged for the time left.
 *  - Service stops at `cutoffTime` IST on `endDate`.
 */

export const FEATURES = [
  { key: 'documents', label: 'Document Version Control', about: 'Policies and documents with versions, approvals, acknowledgements and compliance tracking.', legacy: 'document-version-control' },
  { key: 'hiring', label: 'Hiring', about: 'Requisitions, candidates, interviews, offers, onboarding and hiring automation.', legacy: 'talent-acquisition' },
  { key: 'leave', label: 'Leave & Attendance', about: 'Leave applications and approvals, balances, check-in and check-out, holidays and reports.' },
  { key: 'payroll', label: 'Payroll', about: 'Salary structures, monthly runs, payslips, tax, claims and statutory files.' },
  { key: 'people', label: 'People: onboarding, exits and letters', about: 'Onboarding tasks, resignations and clearance, and HR letters. Employee records are always included.' },
  { key: 'performance', label: 'Performance', about: 'Targets, check-ins, reviews and development plans.' },
  { key: 'hrbp', label: 'HR Business Partner', about: 'Organisation planning, talent review, engagement, learning, succession and project planning.' },
  { key: 'tasks', label: 'Tasks', about: 'My tasks, boards, projects and dashboards.' },
  { key: 'wellbeing', label: 'Wellbeing', about: 'Short games for a break, with a team skill picture for HR.' },
  { key: 'assistant', label: 'Ask HR assistant', about: 'A chat assistant that answers from the company\'s own records and policies.' },
] as const;
export type FeatureKey = (typeof FEATURES)[number]['key'];
export const FEATURE_KEYS: string[] = FEATURES.map((f) => f.key);
export const featureLabel = (k: string) => FEATURES.find((f) => f.key === k)?.label || k;
/** The two older module switches that follow the matching plan features. */
export const legacyModules = (features: string[]): string[] =>
  FEATURES.filter((f) => 'legacy' in f && features.includes(f.key)).map((f) => (f as { legacy: string }).legacy);

export const CYCLES = [
  { key: 'MONTHLY', label: 'Monthly', months: 1 },
  { key: 'QUARTERLY', label: 'Quarterly', months: 3 },
  { key: 'HALF_YEARLY', label: 'Half-yearly', months: 6 },
  { key: 'YEARLY', label: 'Yearly', months: 12 },
] as const;
export type CycleKey = (typeof CYCLES)[number]['key'];
export const cycleOf = (k: string) => CYCLES.find((c) => c.key === k);
export const cycleLabel = (k: string) => cycleOf(k)?.label || k;

/** In limits, 0 means "no limit". */
export interface PlanLimits { users: number; organisations: number; aiCallsPerMonth: number; storageGb: number }

export interface PlanTerms {
  name: string;
  description: string;
  pricePerUser: number; // per user per month, before GST
  minimumCharge: number; // per month, before GST
  setupFee: number; // once, before GST
  cycles: { key: CycleKey; discountPct: number }[];
  features: string[];
  limits: PlanLimits;
  trialDays: number;
  /** Modules open during a trial. Empty means the same modules as the paid plan. */
  trialFeatures: string[];
  highlights: string[];
}

export interface Plan extends PlanTerms {
  id: string;
  active: boolean; // can be chosen
  isPublic: boolean; // shown on the pricing page and at registration
  popular: boolean;
  archived: boolean;
  order: number;
  createdAt: string;
  updatedAt: string;
}

export type SubStatus = 'TRIAL' | 'ACTIVE';

export interface Subscription {
  id: string; // the account id
  accountId: string;
  primaryCompanyId: string;
  planId: string;
  terms: PlanTerms;
  custom: boolean;
  status: SubStatus;
  cycle: CycleKey;
  seats: number;
  startDate: string; // YYYY-MM-DD
  periodStart: string;
  endDate: string; // last day of service
  cutoffTime: string; // HH:MM, India time
  setupFeeCharged: boolean;
  /** "<endDate>:<stage>" for each reminder already sent. */
  remindersSent: string[];
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_CUTOFF = '23:59';
export const money = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
export const inr = (n: number) => `₹${money(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const IST_MS = 5.5 * 3600_000;
export const istDate = (now: Date = new Date()) => new Date(now.getTime() + IST_MS).toISOString().slice(0, 10);
const utc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(utc(d)).toISOString().slice(0, 10) === d;
export const addDays = (d: string, n: number) => new Date(utc(d) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / 86_400_000);
/** Same day `n` months later, held to the end of a shorter month. */
export function addMonths(d: string, n: number): string {
  const y = +d.slice(0, 4), m = +d.slice(5, 7) - 1 + n, day = +d.slice(8, 10);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10);
}
/** The last day of a billing period that starts on `start`. */
export const periodEnd = (start: string, cycle: CycleKey) => addDays(addMonths(start, cycleOf(cycle)!.months), -1);

/** The exact moment service stops. */
export const cutoffAt = (s: Pick<Subscription, 'endDate' | 'cutoffTime'>) => new Date(`${s.endDate}T${s.cutoffTime || DEFAULT_CUTOFF}:00+05:30`);
export const isExpired = (s: Pick<Subscription, 'endDate' | 'cutoffTime'>, now: Date = new Date()) => now.getTime() >= cutoffAt(s).getTime();

export type ServiceState = 'TRIAL' | 'ACTIVE' | 'EXPIRING' | 'EXPIRED';
export function serviceState(s: Subscription, now: Date = new Date()): ServiceState {
  if (isExpired(s, now)) return 'EXPIRED';
  if (daysBetween(istDate(now), s.endDate) <= 7) return 'EXPIRING';
  return s.status;
}
export const STATE_LABEL: Record<ServiceState, string> = { TRIAL: 'Trial', ACTIVE: 'Active', EXPIRING: 'Expiring soon', EXPIRED: 'Expired' };

export type ReminderStage = 'WEEK' | 'THREE_DAYS' | 'LAST_DAY';
/**
 * The reminder due today, if any. One per stage per end date. If the daily job missed a day, the stage that applies now is
 * sent (never an older one), and nothing is sent after service has stopped.
 */
export function dueReminder(s: Subscription, now: Date = new Date()): ReminderStage | null {
  if (isExpired(s, now)) return null;
  const left = daysBetween(istDate(now), s.endDate);
  const stage: ReminderStage | null = left <= 0 ? 'LAST_DAY' : left <= 3 ? 'THREE_DAYS' : left <= 7 ? 'WEEK' : null;
  return stage && !s.remindersSent.includes(`${s.endDate}:${stage}`) ? stage : null;
}

export const discountFor = (t: PlanTerms, cycle: CycleKey) => t.cycles.find((c) => c.key === cycle)?.discountPct || 0;
export const isPublished = (p: Plan) => p.active && p.isPublic && !p.archived;
export const offersCycle = (t: PlanTerms, cycle: string) => t.cycles.some((c) => c.key === cycle);

/** One billing period before GST. The minimum charge is applied after the discount. */
export function cycleCharge(t: PlanTerms, cycle: CycleKey, seats: number): number {
  const months = cycleOf(cycle)!.months;
  const discounted = t.pricePerUser * seats * months * (1 - discountFor(t, cycle) / 100);
  return money(Math.max(discounted, t.minimumCharge * months));
}

export interface InvoiceLine { description: string; quantity: number; amount: number }

export function periodLines(t: PlanTerms, cycle: CycleKey, seats: number, withSetupFee: boolean): InvoiceLine[] {
  const disc = discountFor(t, cycle);
  const lines: InvoiceLine[] = [{
    description: `${t.name} plan, ${cycleLabel(cycle).toLowerCase()}, ${seats} user${seats === 1 ? '' : 's'} at ${inr(t.pricePerUser)} per user per month${disc ? `, ${disc}% discount` : ''}`,
    quantity: seats, amount: cycleCharge(t, cycle, seats),
  }];
  if (withSetupFee && t.setupFee > 0) lines.push({ description: 'One-time setup fee', quantity: 1, amount: money(t.setupFee) });
  return lines;
}

/** What the customer may use now: a trial can be limited to fewer modules than the paid plan. */
export const effectiveFeatures = (s: Pick<Subscription, 'status' | 'terms'>): string[] =>
  s.status === 'TRIAL' && s.terms.trialFeatures?.length ? s.terms.trialFeatures : s.terms.features;

/** A module given to an account outside its plan, for a set number of days (last day included). */
export interface FeatureGrant { until: string; days: number; grantedAt: string; grantedBy?: string }
/** Account-wide module switches kept by platform administrators. */
export interface AccountFeatureSettings {
  /** Modules switched on for the account. Missing means all of them. */
  featuresOn?: string[];
  featureGrants?: Record<string, FeatureGrant>;
}

/** Grants still running today (India time). */
export const activeGrants = (acc: AccountFeatureSettings | null | undefined, now: Date = new Date()): string[] => {
  const today = istDate(now);
  return Object.entries(acc?.featureGrants || {}).filter(([k, g]) => FEATURE_KEYS.includes(k) && !!g?.until && g.until >= today).map(([k]) => k);
};

/**
 * What an account's organisations may use: the plan's modules plus any running grants, minus modules the platform administrator
 * switched off. Null means everything (no plan and nothing switched off).
 */
export function accountFeatures(sub: Pick<Subscription, 'status' | 'terms'> | null | undefined, acc: AccountFeatureSettings | null | undefined, now: Date = new Date()): string[] | null {
  const on = Array.isArray(acc?.featuresOn) ? acc!.featuresOn! : null;
  if (!sub && !on) return null;
  const allowed = sub ? new Set([...effectiveFeatures(sub), ...activeGrants(acc, now)]) : new Set(FEATURE_KEYS);
  return FEATURE_KEYS.filter((k) => allowed.has(k) && (!on || on.includes(k)));
}

/**
 * The time still paid for, counting today, measured in billing periods. It is above 1 when the next period has already been
 * paid for early, so users added then are charged for all the time they will have.
 */
export function remainingShare(s: Pick<Subscription, 'cycle' | 'endDate'>, now: Date = new Date()): number {
  const after = addDays(s.endDate, 1);
  const oneCycle = daysBetween(addMonths(after, -cycleOf(s.cycle)!.months), after);
  const left = daysBetween(istDate(now), s.endDate) + 1;
  return Math.max(0, left / oneCycle);
}
/** What changing from the current terms/seats to new ones costs for the rest of this period (never negative). */
export function changeCharge(s: Subscription, next: { terms: PlanTerms; seats: number }, now: Date = new Date()): number {
  if (s.status === 'TRIAL') return 0;
  const cycle = s.cycle;
  const diff = cycleCharge(next.terms, cycle, next.seats) - cycleCharge(s.terms, cycle, s.seats);
  return money(Math.max(0, diff) * remainingShare(s, now));
}

export interface SellerSettings {
  legalName: string;
  address: string;
  state: string;
  gstin: string;
  email: string;
  gstRate: number;
  sacCode: string;
  invoicePrefix: string;
  paymentInstructions: string;
}
export const emptySeller = (): SellerSettings => ({ legalName: '', address: '', state: '', gstin: '', email: '', gstRate: 0, sacCode: '', invoicePrefix: 'INV', paymentInstructions: '' });
/** What still has to be filled in before a tax invoice may be issued. */
export function sellerGaps(s: SellerSettings): string[] {
  const gaps: string[] = [];
  if (!s.legalName) gaps.push('billing company legal name');
  if (!s.address) gaps.push('address');
  if (!s.state) gaps.push('state');
  if (!s.gstin) gaps.push('GSTIN');
  if (!(s.gstRate > 0)) gaps.push('GST rate');
  if (!s.sacCode) gaps.push('SAC code');
  return gaps;
}

export interface TaxSplit { taxable: number; rate: number; intraState: boolean; cgst: number; sgst: number; igst: number; tax: number; total: number }
/** Same state: the rate is split into CGST and SGST. Another state: IGST. */
export function gstSplit(taxable: number, rate: number, sellerState: string, buyerState: string): TaxSplit {
  const base = money(taxable);
  const intraState = !!sellerState && sellerState === buyerState;
  const half = intraState ? money((base * rate) / 200) : 0;
  const igst = intraState ? 0 : money((base * rate) / 100);
  const tax = money(half * 2 + igst);
  return { taxable: base, rate, intraState, cgst: half, sgst: half, igst, tax, total: money(base + tax) };
}

/** India's financial year, for invoice numbering: "26-27". */
export const fyShort = (date: string) => {
  const y = +date.slice(0, 4) - (+date.slice(5, 7) >= 4 ? 0 : 1);
  return `${String(y).slice(2)}-${String(y + 1).slice(2)}`;
};
/** At most 16 characters, as GST invoice numbers require: PREFIX/26-27/0001. */
export const invoiceNumber = (prefix: string, date: string, n: number) => `${prefix}/${fyShort(date)}/${String(n).padStart(4, '0')}`;
export const PREFIX_PATTERN = /^[A-Z0-9-]{1,4}$/;

const num = (v: unknown, max: number, whole = false) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(max, whole ? Math.floor(n) : money(n));
};
const clip = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

export function cleanTerms(input: any): { terms: PlanTerms; problems: string[] } {
  const cycles = CYCLES.flatMap((c) => {
    const found = (Array.isArray(input?.cycles) ? input.cycles : []).find((x: any) => x?.key === c.key);
    return found ? [{ key: c.key, discountPct: num(found.discountPct, 100) }] : [];
  });
  const terms: PlanTerms = {
    name: clip(input?.name, 60), description: clip(input?.description, 300),
    pricePerUser: num(input?.pricePerUser, 10_000_000), minimumCharge: num(input?.minimumCharge, 100_000_000), setupFee: num(input?.setupFee, 100_000_000),
    cycles,
    features: FEATURE_KEYS.filter((k) => Array.isArray(input?.features) && input.features.includes(k)),
    limits: {
      users: num(input?.limits?.users, 1_000_000, true), organisations: num(input?.limits?.organisations, 1000, true),
      aiCallsPerMonth: num(input?.limits?.aiCallsPerMonth, 10_000_000, true), storageGb: num(input?.limits?.storageGb, 1_000_000, true),
    },
    trialDays: num(input?.trialDays, 365, true),
    trialFeatures: FEATURE_KEYS.filter((k) => Array.isArray(input?.trialFeatures) && input.trialFeatures.includes(k)),
    highlights: (Array.isArray(input?.highlights) ? input.highlights : []).map((h: unknown) => clip(h, 150)).filter(Boolean).slice(0, 20),
  };
  const problems: string[] = [];
  if (terms.name.length < 2) problems.push('Give the plan a name.');
  if (!terms.cycles.length) problems.push('Offer at least one billing cycle.');
  if (!terms.features.length) problems.push('Include at least one module.');
  return { terms, problems };
}

/** The part of a plan anyone may see on the pricing page. */
export const publicPlan = (p: Plan) => ({
  id: p.id, name: p.name, description: p.description, pricePerUser: p.pricePerUser, minimumCharge: p.minimumCharge, setupFee: p.setupFee,
  cycles: p.cycles, features: p.features, limits: p.limits, trialDays: p.trialDays, trialFeatures: p.trialFeatures || [], highlights: p.highlights, popular: p.popular,
});
export type PublicPlan = ReturnType<typeof publicPlan>;

export type RequestKind = 'CHOOSE_PLAN' | 'UPGRADE' | 'ADD_USERS' | 'RENEW';
export const REQUEST_LABEL: Record<RequestKind, string> = { CHOOSE_PLAN: 'New plan', UPGRADE: 'Upgrade', ADD_USERS: 'Add users', RENEW: 'Renewal' };

export interface BillingRequest {
  id: string;
  accountId: string;
  fromCompanyId: string;
  companyName: string;
  kind: RequestKind;
  planId: string;
  planName: string;
  cycle: CycleKey;
  seats: number; // total users wanted
  note: string;
  status: 'OPEN' | 'APPROVED' | 'DECLINED' | 'WITHDRAWN';
  reply?: string;
  invoiceId?: string;
  createdAt: string;
  createdBy: string;
  closedAt?: string;
}

/** What paying a payment request changes. */
export interface Applies {
  type: 'NEW' | 'RENEWAL' | 'SEATS' | 'UPGRADE';
  planId: string;
  terms: PlanTerms;
  custom: boolean;
  cycle: CycleKey;
  seats: number;
}

export interface BillingDoc {
  id: string;
  kind: 'PAYMENT_REQUEST' | 'TAX_INVOICE';
  number: string;
  date: string;
  accountId: string;
  billedCompanyId: string;
  status: 'DUE' | 'PAID' | 'CANCELLED';
  lines: InvoiceLine[];
  tax: TaxSplit;
  sacCode: string;
  seller: SellerSettings;
  buyer: { name: string; address: string; state: string; stateCode: string; gstin: string; email: string };
  periodStart?: string;
  periodEnd?: string;
  applies?: Applies;
  /** On a tax invoice: the payment request it settles. */
  requestDocId?: string;
  /** On a paid payment request: its tax invoice. */
  invoiceDocId?: string;
  paidOn?: string;
  paymentReference?: string;
  createdAt: string;
}
