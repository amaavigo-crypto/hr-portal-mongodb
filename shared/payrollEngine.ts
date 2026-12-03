/**
 * Payroll engine: pure functions, no database, no clock. Shared by the server and the tests.
 *
 * Scope (India): salary components, proration for loss-of-pay days, leave encashment, PF, ESIC,
 * state professional tax, one-off adjustments, loan recoveries and reimbursements. Income tax (TDS) is either
 * a fixed deduction component (MANUAL) or calculated by taxEngine.ts and passed in (AUTO).
 *
 * Statutory rates, ceilings and professional tax slabs below are STARTER VALUES. They change over
 * time (and the new labour codes may change what counts as "wages"), so every one of them is editable
 * in the company's payroll setup. Have an accountant or CA confirm them before paying real salaries.
 */

import Decimal from 'decimal.js';
import { starterTaxSettings, type TaxSettings } from './taxEngine.js';

import { PayrollDecimal, r2, rInt, round, percentOf, sum } from './payrollDecimal.js';

export { r2 } from './payrollDecimal.js';
// Preserve the existing ESIC rule: round to paise before taking the rupee ceiling.
const ceilInt = (value: Decimal.Value) =>
  new PayrollDecimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_CEIL).ceil().toNumber();

// ------------------------------------------------------------------ types

export type ComponentKind = 'EARNING' | 'DEDUCTION';

export interface PayComponent {
  id: string;
  code: string;
  name: string;
  kind: ComponentKind;
  active: boolean;
  /** Earnings only: scaled by paid days / days in the month. Deductions are never prorated. */
  prorate: boolean;
  /** Counts toward the provident fund wage (basic, dearness allowance). */
  pfWage: boolean;
  /** Counts toward the ESIC wage. */
  esicWage: boolean;
  /** The basic salary component (used as the base for percentages and leave encashment). */
  isBasic?: boolean;
  /** House rent allowance (used for the HRA exemption in the old tax regime). */
  isHra?: boolean;
  /** The income tax deduction. In AUTO tax mode this component is replaced by the calculated amount. */
  isTds?: boolean;
}

export interface CtcTemplateRow {
  componentId: string;
  mode: 'PERCENT_OF_CTC' | 'PERCENT_OF_BASIC' | 'FIXED' | 'BALANCE';
  value: number;
}

export interface PtSlab {
  from: number;
  /** null = no upper limit. */
  to: number | null;
  amount: number;
  /** Different amount for February (some states collect the balance of the year then). */
  febAmount?: number;
  gender?: 'ANY' | 'F' | 'M';
}

/**
 * Labour Welfare Fund. The rates differ by state and change often, so none are pre-filled: HR enters, for each state,
 * the months it is deducted in (for example 6 and 12) and the fixed employee and employer amount for that month.
 */
export interface LwfRule {
  /** Calendar months (1-12) in which the fund is deducted. */
  months: number[];
  employee: number;
  employer: number;
}

export interface EsiContinuityRule {
  anchorMonth: number;
  periodMonths: number;
}

export function priorEsiContributionMonths(month: string, rule: EsiContinuityRule): string[] {
  if (!Number.isInteger(rule.anchorMonth) || rule.anchorMonth < 1 || rule.anchorMonth > 12 ||
    !Number.isInteger(rule.periodMonths) || rule.periodMonths < 1 || rule.periodMonths > 12 || 12 % rule.periodMonths !== 0) return [];
  const [year, monthNumber] = month.split('-').map(Number);
  const distance = monthNumber - rule.anchorMonth;
  const elapsed = ((distance % rule.periodMonths) + rule.periodMonths) % rule.periodMonths;
  return Array.from({ length: elapsed }, (_, index) =>
    new Date(Date.UTC(year, monthNumber - index - 2, 1)).toISOString().slice(0, 7));
}

export interface WageFloorRule {
  state: string;
  category: string;
  monthlyFloor: number;
  componentIds: string[];
}

export interface PayrollSettings {
  wageFloors?: WageFloorRule[];
  /** CALENDAR: pay for the real days of the month. FIXED_30: always treat the month as 30 days. */
  daysBasis: 'CALENDAR' | 'FIXED_30';
  /**
   * ATTENDANCE: absent days (and half days) cut pay as well as unpaid leave.
   * LEAVE_ONLY: only approved unpaid leave cuts pay; attendance records are ignored.
   */
  attendanceMode: 'ATTENDANCE' | 'LEAVE_ONLY';
  deductLateMarks: boolean;
  /** Per-day value used for leave encashment: that component total divided by 30. */
  encashmentBase: 'BASIC' | 'GROSS';
  components: PayComponent[];
  ctcTemplate: CtcTemplateRow[];
  pf: { enabled: boolean; employeePct: number; employerPct: number; edliPct: number; adminPct: number; wageCeiling: number };
  esic: { enabled: boolean; employeePct: number; employerPct: number; wageCeiling: number; continuity?: EsiContinuityRule };
  pt: { enabled: boolean; defaultState: string; states: Record<string, PtSlab[]> };
  /** Labour Welfare Fund by state. Off until HR turns it on and enters the rates. */
  lwf?: { enabled: boolean; states: Record<string, LwfRule> };
  company: { legalName: string; address: string; tan: string; pan: string };
  /** Gratuity for full and final settlements: last basic x daysPerYear / divisor x completed years, up to a cap. */
  gratuity: { enabled: boolean; minYears: number; daysPerYear: number; divisor: number; cap: number };
  /** Notice period used when a settlement does not say otherwise. */
  defaultNoticeDays: number;
  claims: { categories: string[]; billRequiredAbove: number };
  tax: TaxSettings;
}

export interface SalaryStructure {
  /** Full-month amount for each component id. */
  amounts: Record<string, number>;
  state: string;
  wageCategory?: string;
  gender?: 'F' | 'M' | 'O' | '';
  pfApplicable: boolean;
  esicApplicable: boolean;
  /** Contribute PF on the actual wage even above the ceiling. */
  pfOnActualWage: boolean;
}

export interface Adjustment {
  kind: 'EARNING' | 'DEDUCTION';
  label: string;
  amount: number;
}

export interface HistoricalMovement {
  id: string;
  sourceMonth: string;
  hash: string;
  amount: number;
}

export interface LineInput {
  historicalMovements?: HistoricalMovement[];
  esiContinued?: boolean;
  settings: PayrollSettings;
  structure: SalaryStructure;
  /** 1 to 12 and the year, so February can be recognised. */
  month: string;
  paidDays: number;
  /** The divisor for proration: days in the month (CALENDAR) or 30 (FIXED_30). */
  payDays: number;
  encashDays: number;
  adjustments: Adjustment[];
  loanRecoveries: { id: string; label: string; amount: number }[];
  /** Approved expense claims paid with this salary. Added to net pay only: not taxable, no PF, ESIC or PT. */
  reimbursements?: { id: string; label: string; amount: number }[];
  /** AUTO tax mode: the calculated TDS replaces any TDS component on the salary. Leave undefined for MANUAL. */
  tds?: number;
}

export interface LineAmount {
  id: string;
  code: string;
  name: string;
  full: number;
  amount: number;
}

export interface PayrollLine {
  esiCovered?: boolean;
  wageFloorFailed?: boolean;
  historicalMovements?: HistoricalMovement[];
  paidDays: number;
  payDays: number;
  earnings: LineAmount[];
  deductions: LineAmount[];
  adjustments: Adjustment[];
  encashment: { days: number; perDay: number; amount: number };
  loans: { id: string; label: string; amount: number }[];
  reimbursements: { id: string; label: string; amount: number }[];
  reimbursementTotal: number;
  /** Income tax deducted this month (also listed among the deductions). */
  tds: number;
  statutory: {
    pfWage: number;
    pfEmployee: number;
    pfEmployer: number;
    edli: number;
    pfAdmin: number;
    esicWage: number;
    esicEmployee: number;
    esicEmployer: number;
    pt: number;
    /** Labour Welfare Fund. Present only in a month where it is deducted. */
    lwfEmployee?: number;
    lwfEmployer?: number;
  };
  gross: number;
  totalDeductions: number;
  net: number;
  /** Cost to the company: gross plus the employer-side statutory contributions. */
  employerCost: number;
  shortfall: number;
  warnings: string[];
  /** A blocking warning stops the run from being approved until it is fixed. */
  blocking: boolean;
}

// ------------------------------------------------------------------ starter data

const C = (p: Partial<PayComponent> & Pick<PayComponent, 'id' | 'code' | 'name' | 'kind'>): PayComponent => ({
  active: true, prorate: p.kind === 'EARNING', pfWage: false, esicWage: p.kind === 'EARNING', ...p,
});

export const STARTER_COMPONENTS: PayComponent[] = [
  C({ id: 'basic', code: 'BASIC', name: 'Basic salary', kind: 'EARNING', pfWage: true, isBasic: true }),
  C({ id: 'hra', code: 'HRA', name: 'House rent allowance', kind: 'EARNING', isHra: true }),
  C({ id: 'special', code: 'SPL', name: 'Special allowance', kind: 'EARNING' }),
  C({ id: 'conveyance', code: 'CONV', name: 'Conveyance allowance', kind: 'EARNING' }),
  C({ id: 'tds', code: 'TDS', name: 'Income tax (TDS)', kind: 'DEDUCTION', prorate: false, esicWage: false, isTds: true }),
];

export const STARTER_CTC_TEMPLATE: CtcTemplateRow[] = [
  { componentId: 'basic', mode: 'PERCENT_OF_CTC', value: 50 },
  { componentId: 'hra', mode: 'PERCENT_OF_BASIC', value: 40 },
  { componentId: 'conveyance', mode: 'FIXED', value: 1600 },
  { componentId: 'special', mode: 'BALANCE', value: 0 },
];

/**
 * Starter professional tax slabs (monthly rupees). These are NOT verified for the current year:
 * they exist so a company has something to edit. States not listed here have no slabs until HR adds them.
 */
export const STARTER_PT: Record<string, PtSlab[]> = {
  Maharashtra: [
    { from: 0, to: 7500, amount: 0, gender: 'M' },
    { from: 7501, to: 10000, amount: 175, gender: 'M' },
    { from: 10001, to: null, amount: 200, febAmount: 300, gender: 'M' },
    { from: 0, to: 25000, amount: 0, gender: 'F' },
    { from: 25001, to: null, amount: 200, febAmount: 300, gender: 'F' },
  ],
  Karnataka: [
    { from: 0, to: 24999, amount: 0 },
    { from: 25000, to: null, amount: 200 },
  ],
  Gujarat: [
    { from: 0, to: 12000, amount: 0 },
    { from: 12001, to: null, amount: 200 },
  ],
  Telangana: [
    { from: 0, to: 15000, amount: 0 },
    { from: 15001, to: 20000, amount: 150 },
    { from: 20001, to: null, amount: 200 },
  ],
  'Andhra Pradesh': [
    { from: 0, to: 15000, amount: 0 },
    { from: 15001, to: 20000, amount: 150 },
    { from: 20001, to: null, amount: 200 },
  ],
  'West Bengal': [
    { from: 0, to: 10000, amount: 0 },
    { from: 10001, to: 15000, amount: 110 },
    { from: 15001, to: 25000, amount: 130 },
    { from: 25001, to: 40000, amount: 150 },
    { from: 40001, to: null, amount: 200 },
  ],
};

export const INDIAN_STATES = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir',
  'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh',
  'Uttarakhand', 'West Bengal',
];

export function starterPayrollSettings(): PayrollSettings {
  return {
    daysBasis: 'CALENDAR',
    attendanceMode: 'LEAVE_ONLY',
    deductLateMarks: false,
    encashmentBase: 'BASIC',
    components: STARTER_COMPONENTS.map((c) => ({ ...c })),
    ctcTemplate: STARTER_CTC_TEMPLATE.map((r) => ({ ...r })),
    pf: { enabled: true, employeePct: 12, employerPct: 12, edliPct: 0.5, adminPct: 0.5, wageCeiling: 15000 },
    esic: { enabled: true, employeePct: 0.75, employerPct: 3.25, wageCeiling: 21000 },
    pt: { enabled: true, defaultState: 'Maharashtra', states: structuredClone(STARTER_PT) },
    lwf: { enabled: false, states: {} },
    company: { legalName: '', address: '', tan: '', pan: '' },
    gratuity: { enabled: true, minYears: 5, daysPerYear: 15, divisor: 26, cap: 2_000_000 },
    defaultNoticeDays: 30,
    claims: { categories: ['Travel', 'Food', 'Fuel', 'Phone and internet', 'Medical', 'Office supplies', 'Other'], billRequiredAbove: 500 },
    tax: starterTaxSettings(),
  };
}

export const isTdsComponent = (c: Pick<PayComponent, 'kind' | 'code' | 'isTds'>) => c.kind === 'DEDUCTION' && (c.isTds === true || c.code.toUpperCase() === 'TDS');
export const isHraComponent = (c: Pick<PayComponent, 'kind' | 'code' | 'id' | 'isHra'>) => c.kind === 'EARNING' && (c.isHra === true || c.id === 'hra' || c.code.toUpperCase() === 'HRA');

export function emptyPayrollSettings(): PayrollSettings {
  return { ...starterPayrollSettings(), components: [], ctcTemplate: [] };
}

// ------------------------------------------------------------------ days

export function daysInMonth(month: string): number {
  const y = parseInt(month.slice(0, 4), 10);
  const m = parseInt(month.slice(5, 7), 10);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export const payDaysFor = (settings: Pick<PayrollSettings, 'daysBasis'>, month: string) => (settings.daysBasis === 'FIXED_30' ? 30 : daysInMonth(month));

/**
 * Days of pay for the month: the basis minus loss-of-pay days minus days before joining.
 * Never below 0 or above the basis.
 */
export function paidDaysFor(payDays: number, lopDays: number, preJoinDays: number): number {
  const payable = sum([payDays, -lopDays, -preJoinDays]);
  return round(PayrollDecimal.min(payDays, PayrollDecimal.max(0, payable)), 2);
}

// ------------------------------------------------------------------ CTC split

export interface SplitResult {
  amounts: Record<string, number>;
  /** Anything that could not be honoured, such as a negative balance. */
  warnings: string[];
}

/**
 * Turns an annual fixed pay (CTC) into monthly component amounts using the company's template.
 * Here "CTC" means the gross monthly salary times 12. Employer PF and ESIC are shown separately on top.
 */
export function splitCtc(annualCtc: number, template: CtcTemplateRow[], components: PayComponent[]): SplitResult {
  const warnings: string[] = [];
  const monthly = round(new PayrollDecimal(Math.max(0, annualCtc)).div(12), 2);
  const amounts: Record<string, number> = {};
  const known = new Set(components.filter((c) => c.kind === 'EARNING' && c.active).map((c) => c.id));
  const basicId = components.find((c) => c.isBasic)?.id;

  const rows = template.filter((r) => known.has(r.componentId));
  // 1) percent of CTC and fixed amounts, 2) percent of basic, 3) the balancing component.
  for (const r of rows) {
    if (r.mode === 'PERCENT_OF_CTC') amounts[r.componentId] = round(percentOf(monthly, r.value), 2);
    else if (r.mode === 'FIXED') amounts[r.componentId] = r2(r.value);
  }
  for (const r of rows) {
    if (r.mode !== 'PERCENT_OF_BASIC') continue;
    const basic = basicId ? amounts[basicId] || 0 : 0;
    if (!basicId || !(basicId in amounts)) warnings.push('The template needs a basic salary row before a percent-of-basic row.');
    amounts[r.componentId] = round(percentOf(basic, r.value), 2);
  }
  const balance = rows.find((r) => r.mode === 'BALANCE');
  const left = round(new PayrollDecimal(monthly).minus(sum(Object.values(amounts))), 2);
  if (balance) {
    if (left < 0) warnings.push(`The fixed parts add up to more than the monthly pay by ${Math.abs(left)}.`);
    amounts[balance.componentId] = Math.max(0, left);
  } else if (left !== 0) {
    warnings.push(`The template leaves ${left} of the monthly pay unallocated. Add a balancing component.`);
  }
  return { amounts, warnings };
}

// ------------------------------------------------------------------ statutory

/** Professional tax for one month. Uses the slabs of the person's state; 0 when none are set. */
export function professionalTax(settings: PayrollSettings, state: string, gender: string | undefined, gross: number, month: string): number {
  if (!settings.pt.enabled) return 0;
  const slabs = settings.pt.states[state] || [];
  if (slabs.length === 0) return 0;
  const female = gender === 'F' && slabs.some((s) => s.gender === 'F');
  const pool = slabs.filter((s) => (female ? s.gender === 'F' : s.gender !== 'F'));
  const slab = pool.find((s) => gross >= s.from && (s.to === null || gross <= s.to));
  if (!slab) return 0;
  const feb = month.slice(5, 7) === '02';
  return rInt(feb && slab.febAmount !== undefined ? slab.febAmount : slab.amount);
}

/** Labour Welfare Fund for one month: the state's fixed amounts in the months it is deducted, nothing otherwise. */
export function labourWelfareFund(settings: Pick<PayrollSettings, 'lwf' | 'pt'>, state: string, month: string, paidDays: number): { employee: number; employer: number } {
  const lwf = settings.lwf;
  if (!lwf?.enabled || paidDays <= 0) return { employee: 0, employer: 0 };
  const rule = lwf.states[state || settings.pt.defaultState];
  if (!rule) return { employee: 0, employer: 0 };
  const m = parseInt(month.slice(5, 7), 10);
  if (!rule.months.includes(m)) return { employee: 0, employer: 0 };
  return { employee: rInt(rule.employee), employer: rInt(rule.employer) };
}

// ------------------------------------------------------------------ one employee, one month

export function calculateLine(i: LineInput): PayrollLine {
  const { settings: s, structure: st } = i;
  const warnings: string[] = [];
  let blocking = false;
  const payDays = i.payDays > 0 ? i.payDays : payDaysFor(s, i.month);
  const paidDays = Math.max(0, Math.min(payDays, i.paidDays));

  const earningsDef = s.components.filter((c) => c.kind === 'EARNING' && c.active);
  const autoTds = i.tds !== undefined;
  const deductionsDef = s.components.filter((c) => c.kind === 'DEDUCTION' && c.active && !(autoTds && isTdsComponent(c)));

  const earnings: LineAmount[] = earningsDef
    .filter((c) => (st.amounts[c.id] || 0) !== 0)
    .map((c) => {
      const full = r2(st.amounts[c.id] || 0);
      const amount = c.prorate ? round(new PayrollDecimal(full).times(paidDays).div(payDays || 1), 2) : full;
      return { id: c.id, code: c.code, name: c.name, full, amount };
    });
  const deductions: LineAmount[] = deductionsDef
    .filter((c) => (st.amounts[c.id] || 0) !== 0)
    .map((c) => {
      const full = r2(st.amounts[c.id] || 0);
      return { id: c.id, code: c.code, name: c.name, full, amount: paidDays > 0 ? full : 0 };
    });

  const tdsAuto = autoTds ? Math.max(0, r2(i.tds || 0)) : 0;
  if (autoTds && tdsAuto > 0 && paidDays > 0) deductions.push({ id: 'tds-auto', code: 'TDS', name: 'Income tax (TDS)', full: tdsAuto, amount: tdsAuto });

  const sumOf = (rows: LineAmount[], pick: (c: PayComponent) => boolean, useFull = false) =>
    round(sum(rows.filter((r) => pick(s.components.find((c) => c.id === r.id)!)).map((r) => useFull ? r.full : r.amount)), 2);

  let wageFloorFailed = false;
  if (s.wageFloors?.length && paidDays > 0) {
    const state = st.state || s.pt.defaultState;
    const rule = s.wageFloors.find((row) => row.state === state && row.category === st.wageCategory);
    if (!rule) {
      blocking = true;
      wageFloorFailed = true;
      warnings.push('The employee needs an approved minimum-wage jurisdiction and category.');
    } else {
      const qualifying = round(sum(earnings.filter((entry) => rule.componentIds.includes(entry.id)).map((entry) => entry.amount)), 2);
      const floor = round(new PayrollDecimal(rule.monthlyFloor).times(paidDays).div(payDays), 2);
      if (qualifying < floor) {
        blocking = true;
        wageFloorFailed = true;
        warnings.push(`Qualifying wages ${qualifying} are below the approved prorated wage floor ${floor}.`);
      }
    }
  }

  // leave encashment
  const baseFull = s.encashmentBase === 'BASIC' ? sumOf(earnings, (c) => !!c.isBasic, true) : sumOf(earnings, () => true, true);
  const perDay = round(new PayrollDecimal(baseFull).div(30), 2);
  const encash = { days: r2(i.encashDays), perDay, amount: round(new PayrollDecimal(i.encashDays).times(perDay), 2) };
  if (i.encashDays > 0 && baseFull === 0) warnings.push('Leave encashment could not be valued: the salary has no basic or earnings.');

  const adjEarn = sum(i.adjustments.filter((a) => a.kind === 'EARNING').map((a) => a.amount));
  const adjDed = sum(i.adjustments.filter((a) => a.kind === 'DEDUCTION').map((a) => a.amount));
  const gross = round(sum(earnings.map((e) => e.amount)).plus(encash.amount).plus(adjEarn), 2);

  // PF
  const pfWage = sumOf(earnings, (c) => c.pfWage);
  let pfEmployee = 0, pfEmployer = 0, edli = 0, pfAdmin = 0;
  if (s.pf.enabled && st.pfApplicable && pfWage > 0) {
    const wage = st.pfOnActualWage ? pfWage : Math.min(pfWage, s.pf.wageCeiling);
    pfEmployee = rInt(percentOf(wage, s.pf.employeePct));
    pfEmployer = rInt(percentOf(wage, s.pf.employerPct));
    edli = rInt(percentOf(Math.min(wage, s.pf.wageCeiling), s.pf.edliPct));
    pfAdmin = rInt(percentOf(wage, s.pf.adminPct));
  }

  // ESIC: eligibility is decided on the full monthly wage so it does not flicker with loss of pay
  const esicWageFull = sumOf(earnings, (c) => c.esicWage, true);
  const esicWage = sumOf(earnings, (c) => c.esicWage);
  let esicEmployee = 0, esicEmployer = 0;
  const esiCovered = s.esic.enabled && st.esicApplicable && esicWageFull > 0 &&
    (esicWageFull <= s.esic.wageCeiling || (!!s.esic.continuity && i.esiContinued === true));
  if (esiCovered) {
    esicEmployee = ceilInt(percentOf(esicWage, s.esic.employeePct));
    esicEmployer = ceilInt(percentOf(esicWage, s.esic.employerPct));
  }

  // professional tax on the month's gross
  const pt = paidDays > 0 ? professionalTax(s, st.state || s.pt.defaultState, st.gender, gross, i.month) : 0;
  if (s.pt.enabled && paidDays > 0 && (s.pt.states[st.state || s.pt.defaultState] || []).length === 0) {
    warnings.push(`No professional tax slabs are set for ${st.state || s.pt.defaultState || 'this state'}; PT is 0.`);
  }

  const lwf = labourWelfareFund(s, st.state || s.pt.defaultState, i.month, paidDays);
  if (s.lwf?.enabled && paidDays > 0 && !s.lwf.states[st.state || s.pt.defaultState]) {
    warnings.push(`No Labour Welfare Fund rate is set for ${st.state || s.pt.defaultState || 'this state'}; LWF is 0.`);
  }

  const loanTotal = round(sum(i.loanRecoveries.map((row) => row.amount)), 2);
  const componentDed = round(sum(deductions.map((row) => row.amount)), 2);
  const reimbursements = (i.reimbursements || []).filter((r) => r.amount > 0);
  const reimbursementTotal = round(sum(reimbursements.map((row) => row.amount)), 2);
  const tdsDeductions = deductions.filter((deduction) => {
    const component = s.components.find((c) => c.id === deduction.id);
    return deduction.id === 'tds-auto' || (component && isTdsComponent(component));
  });
  const tds = round(sum(tdsDeductions.map((row) => row.amount)), 2);
  const totalDeductions = round(sum([componentDed, pfEmployee, esicEmployee, pt, lwf.employee, loanTotal]).plus(adjDed), 2);
  const historicalNet = sum((i.historicalMovements || []).map((movement) => movement.amount));
  const rawNet = round(sum([gross, reimbursementTotal, -totalDeductions]).plus(historicalNet), 2);
  const net = Math.max(0, rawNet);
  const shortfall = rawNet < 0 ? r2(-rawNet) : 0;

  if (paidDays === 0) warnings.push('No paid days this month: nothing is payable.');
  if (shortfall > 0) {
    warnings.push(`Deductions exceed pay by ${shortfall}. Reduce a deduction, loan recovery or adjustment before approving.`);
    blocking = true;
  }
  if (earnings.length === 0 && adjEarn.isZero()) {
    warnings.push('The salary structure has no earnings.');
    blocking = true;
  }

  return {
    ...(s.esic.continuity ? { esiCovered } : {}),
    ...(wageFloorFailed ? { wageFloorFailed } : {}),
    ...(i.historicalMovements?.length ? { historicalMovements: i.historicalMovements } : {}),
    paidDays, payDays, earnings, deductions, adjustments: i.adjustments, encashment: encash, loans: i.loanRecoveries,
    reimbursements, reimbursementTotal, tds,
    statutory: { pfWage, pfEmployee, pfEmployer, edli, pfAdmin, esicWage, esicEmployee, esicEmployer, pt, ...(lwf.employee || lwf.employer ? { lwfEmployee: lwf.employee, lwfEmployer: lwf.employer } : {}) },
    gross, totalDeductions, net, employerCost: round(sum([gross, reimbursementTotal, pfEmployer, edli, pfAdmin, esicEmployer, lwf.employer]), 2), shortfall, warnings, blocking,
  };
}

// ------------------------------------------------------------------ totals

export interface RunTotals {
  headcount: number;
  gross: number;
  deductions: number;
  net: number;
  pfEmployee: number;
  pfEmployer: number;
  esicEmployee: number;
  esicEmployer: number;
  pt: number;
  employerCost: number;
  reimbursements: number;
  tds: number;
  /** Labour Welfare Fund; present only when some line carries it. */
  lwfEmployee?: number;
  lwfEmployer?: number;
}

export function totalsOf(lines: (Pick<PayrollLine, 'gross' | 'totalDeductions' | 'net' | 'employerCost' | 'statutory'> & Partial<Pick<PayrollLine, 'reimbursementTotal' | 'tds'>>)[]): RunTotals {
  const total = (amount: (line: (typeof lines)[number]) => number) => round(sum(lines.map(amount)), 2);
  const hasLwf = lines.some((line) => line.statutory.lwfEmployee || line.statutory.lwfEmployer);
  return {
    headcount: lines.length,
    gross: total((line) => line.gross),
    deductions: total((line) => line.totalDeductions),
    net: total((line) => line.net),
    employerCost: total((line) => line.employerCost),
    reimbursements: total((line) => line.reimbursementTotal || 0),
    tds: total((line) => line.tds || 0),
    pfEmployee: total((line) => line.statutory.pfEmployee),
    pfEmployer: total((line) => line.statutory.pfEmployer),
    esicEmployee: total((line) => line.statutory.esicEmployee),
    esicEmployer: total((line) => line.statutory.esicEmployer),
    pt: total((line) => line.statutory.pt),
    ...(hasLwf ? {
      lwfEmployee: total((line) => line.statutory.lwfEmployee || 0),
      lwfEmployer: total((line) => line.statutory.lwfEmployer || 0),
    } : {}),
  };
}

export const maskAccount = (v: string) => (v.length <= 4 ? v : `${'X'.repeat(Math.max(0, v.length - 4))}${v.slice(-4)}`);

/** What a finished line contributes to the year's tax picture. */
export function lineFacts(line: Pick<PayrollLine, 'gross' | 'earnings' | 'statutory' | 'tds' | 'deductions'>, components: PayComponent[]) {
  const comp = (id: string) => components.find((c) => c.id === id);
  const basic = round(sum(line.earnings.filter((e) => { const c = comp(e.id); return !!c && (c.isBasic || c.pfWage); }).map((row) => row.amount)), 2);
  const hra = round(sum(line.earnings.filter((e) => { const c = comp(e.id); return !!c && isHraComponent(c); }).map((row) => row.amount)), 2);
  // old lines have no tds field: fall back to the TDS deduction
  const tds = line.tds !== undefined ? line.tds : round(sum(line.deductions.filter((d) => d.code.toUpperCase() === 'TDS').map((row) => row.amount)), 2);
  return { gross: line.gross, basic, hra, epf: line.statutory.pfEmployee, pt: line.statutory.pt, tds };
}
