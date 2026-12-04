import { priorEsiContributionMonths, type PayrollSettings } from '../../shared/payrollEngine.js';
import { loadLines, runOf } from './payrollKit.js';

export async function loadEsiContinuingEmployees(cid: string, month: string, settings: PayrollSettings) {
  const found = new Set<string>();
  const rule = settings.esic.enabled && settings.esic.continuity;
  if (!rule) return found;
  for (const prior of priorEsiContributionMonths(month, rule)) {
    const run = await runOf(cid, prior);
    if (!run || !['LOCKED', 'PAID'].includes(run.status)) continue;
    for (const line of await loadLines(cid, prior)) {
      if (line.line.esiCovered || line.line.statutory.esicEmployee > 0 || line.line.statutory.esicEmployer > 0) {
        found.add(line.uid);
      }
    }
  }
  return found;
}
