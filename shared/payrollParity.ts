import { parseCsv } from './csv.js';
import { r2, sum } from './payrollDecimal.js';
import type { PayrollLine } from './payrollEngine.js';

export const PARITY_FIELDS = [
  'gross', 'deductions', 'net', 'employerCost', 'pfEmployee', 'pfEmployer', 'edli', 'pfAdmin',
  'esicEmployee', 'esicEmployer', 'pt', 'lwfEmployee', 'lwfEmployer', 'tds',
] as const;

type Amounts = Record<(typeof PARITY_FIELDS)[number], number>;
export interface ParityRow { employeeId: string; amounts: Amounts }
export interface ParityDifference {
  employeeId: string;
  status: 'MISSING_BASELINE' | 'MISSING_PAYROLL' | 'MISMATCH';
  amounts: Partial<Amounts>;
}

export function payrollParityRow(employeeId: string, line: PayrollLine): ParityRow {
  return {
    employeeId: employeeId.trim().toUpperCase(),
    amounts: {
      gross: line.gross, deductions: line.totalDeductions, net: line.net, employerCost: line.employerCost,
      pfEmployee: line.statutory.pfEmployee, pfEmployer: line.statutory.pfEmployer, edli: line.statutory.edli,
      pfAdmin: line.statutory.pfAdmin, esicEmployee: line.statutory.esicEmployee, esicEmployer: line.statutory.esicEmployer,
      pt: line.statutory.pt, lwfEmployee: line.statutory.lwfEmployee || 0, lwfEmployer: line.statutory.lwfEmployer || 0, tds: line.tds || 0,
    },
  };
}

export function parsePayrollBaseline(csv: string): ParityRow[] {
  if (!csv.trim() || csv.length > 1_000_000) throw new Error('Upload a payroll baseline CSV of up to 1 MB.');
  const [header, ...rows] = parseCsv(csv.replace(/^\uFEFF/, ''));
  const columns = ['employeeId', ...PARITY_FIELDS];
  if (!header || header.length !== columns.length || columns.some((field, index) => header[index].trim().toLowerCase() !== field.toLowerCase())) {
    throw new Error('Use the exact payroll baseline template columns.');
  }
  if (rows.length === 0 || rows.length > 5000) throw new Error('Provide between 1 and 5,000 payroll records.');
  const seen = new Set<string>();
  return rows.map((row, index) => {
    const employeeId = row[0]?.trim().toUpperCase();
    if (!employeeId || !/^[\p{L}\p{N}][\p{L}\p{N}._ /-]{0,79}$/u.test(employeeId) || seen.has(employeeId) || row.length !== columns.length) {
      throw new Error(`Row ${index + 2} needs a unique, valid employee ID and complete financial values.`);
    }
    seen.add(employeeId);
    const amounts = Object.fromEntries(PARITY_FIELDS.map((field, offset) => {
      const value = row[offset + 1].trim();
      if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(value)) throw new Error(`Row ${index + 2} has an invalid rupee value in ${field}.`);
      return [field, Number(value)];
    })) as Amounts;
    return { employeeId, amounts };
  });
}

export function comparePayrollBaseline(baseline: ParityRow[], candidate: ParityRow[]) {
  const left = new Map(baseline.map((row) => [row.employeeId, row.amounts]));
  const right = new Map(candidate.map((row) => [row.employeeId, row.amounts]));
  if (right.has('') || right.size !== candidate.length) throw new Error('Locked payroll must have a unique employee ID for each line.');
  const differences: ParityDifference[] = [];
  let matched = 0;
  for (const id of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const expected = left.get(id);
    const actual = right.get(id);
    if (!expected || !actual) {
      differences.push({ employeeId: id, status: expected ? 'MISSING_PAYROLL' : 'MISSING_BASELINE', amounts: {} });
      continue;
    }
    const amounts: Partial<Amounts> = {};
    for (const field of PARITY_FIELDS) {
      const difference = r2(sum([actual[field], -expected[field]]));
      if (difference) amounts[field] = difference;
    }
    if (Object.keys(amounts).length) differences.push({ employeeId: id, status: 'MISMATCH', amounts });
    else matched++;
  }
  return { matched, differences, baselineCount: baseline.length, payrollCount: candidate.length };
}
