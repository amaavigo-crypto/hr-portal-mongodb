import { db } from './leaveCore.js';
import { runHash } from './payrollControlsApi.js';
import { fingerprint } from './payrollGovernance.js';
import { clean, lineId, PayrollError, runId, type LineDoc, type RunDoc } from './payrollKit.js';

const versions = () => db().collection('payrollCalculationVersions');
const versionLines = () => db().collection('payrollCalculationVersionLines');

export function archivePayrollVersion(cid: string, month: string, hash: string) {
  return `${runId(cid, month)}__${hash}`;
}

export async function archiveOnLock(tx: any, run: RunDoc, lines: LineDoc[]) {
  if (!run.contentHash || !run.calculationVersionId) throw new PayrollError(409, 'The locked run requires a calculation version.');
  const versionId = run.calculationVersionId;
  const header = versions().doc(versionId);
  const prior = await tx.get(header);
  if (prior.exists) throw new PayrollError(409, 'The calculation version already exists.');
  if (lines.length > 498) throw new PayrollError(409, 'The run exceeds the atomic archival limit.');
  const currentLines = await Promise.all(lines.map((line) =>
    tx.get(db().collection('payrollRunLines').doc(lineId(run.companyId, run.month, line.uid)))));
  const captured = currentLines.map((snapshot) => snapshot.data() as LineDoc | undefined);
  if (captured.some((line) => !line || line.companyId !== run.companyId || line.month !== run.month) ||
    runHash(run.month, captured as LineDoc[]) !== run.contentHash) {
    throw new PayrollError(409, 'The payroll lines changed while locking.');
  }
  tx.set(header, clean({
    companyId: run.companyId, month: run.month, contentHash: run.contentHash, size: captured.length, snapshot: run,
  }));
  for (const line of captured as LineDoc[]) {
    tx.set(versionLines().doc(`${versionId}__${line.uid}`), clean({
      companyId: run.companyId, month: run.month, versionId, uid: line.uid, hash: fingerprint(line), snapshot: line,
    }));
  }
}

export async function loadArchivedPayrollLine(run: RunDoc, uid: string): Promise<{ run: RunDoc; line: LineDoc }> {
  const version = run.calculationVersionId;
  if (!version) throw new PayrollError(409, 'This period predates complete calculation archival.');
  const [header, archived] = await Promise.all([versions().doc(version).get(), versionLines().doc(`${version}__${uid}`).get()]);
  const source = header.data() as { companyId: string; month: string; contentHash: string; snapshot: RunDoc } | undefined;
  const row = archived.data() as { companyId: string; month: string; versionId: string; uid: string; hash: string; snapshot: LineDoc } | undefined;
  if (!source || source.companyId !== run.companyId || source.month !== run.month || source.contentHash !== run.contentHash ||
    !row || row.companyId !== run.companyId || row.month !== run.month || row.versionId !== version || row.uid !== uid) {
    throw new PayrollError(404, 'The archived calculation could not be found.');
  }
  if (row.hash !== fingerprint(row.snapshot) || source.snapshot.policyHash !== fingerprint(source.snapshot.calculationRules) ||
    source.snapshot.policyHash !== row.snapshot.calculationSnapshot?.policyHash) {
    throw new PayrollError(409, 'The archived calculation failed integrity verification.');
  }
  return { run: source.snapshot, line: row.snapshot };
}
