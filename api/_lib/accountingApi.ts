/**
 * Accounting export of a finished payroll run, as /api/leave/payroll-accounting-*.
 *   accountingMappings/{companyId}   which ledger name each posting goes to
 */
import { db, nowIso, str } from './leaveCore.js';
import { canReviewPayroll, fingerprint } from './payrollGovernance.js';
import { runHash } from './payrollControlsApi.js';
import { LEDGER_KEYS, LEDGER_LABELS, buildJournal, defaultLedgers, quickbooksCsv, tallyXml, type LedgerMap, type Journal } from '../../shared/accountingExport.js';
import { PayrollError, fail, loadLines, loadPayrollSettings, needManage, needMonth, needView, ok, runId, runOf, money, type Result, type Who } from './payrollKit.js';

async function loadMap(cid: string): Promise<LedgerMap> {
  const snap = await db().collection('accountingMappings').doc(cid).get();
  return { ...defaultLedgers(), ...((snap.exists ? (snap.data() as any).ledgers : null) || {}) };
}

async function getMapping(who: Who): Promise<Result> {
  needView(who);
  const snap = await db().collection('accountingMappings').doc(who.cid).get();
  return ok({ ledgers: await loadMap(who.cid), labels: LEDGER_LABELS, keys: LEDGER_KEYS, configured: snap.exists, company: str(snap.exists ? (snap.data() as any).tallyCompany : '', 120) });
}

async function saveMapping(who: Who, body: any): Promise<Result> {
  needManage(who);
  const ledgers: Partial<LedgerMap> = {};
  for (const k of LEDGER_KEYS) {
    const v = str(body?.ledgers?.[k], 100);
    if (v) ledgers[k] = v;
  }
  await db().collection('accountingMappings').doc(who.cid).set({ companyId: who.cid, ledgers, tallyCompany: str(body?.company, 120), updatedBy: who.ctx.uid, updatedAt: nowIso() });
  return ok({ ledgers: { ...defaultLedgers(), ...ledgers } });
}

interface JournalRecord {
  companyId: string;
  month: string;
  journal: Journal;
  company: string;
  hash: string;
  runHash: string;
  preparedByUid: string;
  preparedAt: string;
  acknowledgement?: { system: string; reference: string; evidence: string; byUid: string; at: string };
}

const journalRef = (cid: string, month: string) => db().collection('payrollAccountingJournals').doc(runId(cid, month));

async function journalPayload(who: Who, month: string, requireLocked = false) {
  const run = await runOf(who.cid, month);
  if (!run || run.status === 'DRAFT' || (requireLocked && !['LOCKED', 'PAID'].includes(run.status))) {
    throw new PayrollError(409, requireLocked ? 'Lock the run before preparing an accounting journal.' : 'Approve the run before exporting.');
  }
  const lines = await loadLines(who.cid, month);
  if (!lines.length) throw new PayrollError(409, 'The run has no payslips.');
  const mapping = await db().collection('accountingMappings').doc(who.cid).get();
  if (requireLocked && (!mapping.exists || !run.contentHash || runHash(month, lines) !== run.contentHash)) {
    throw new PayrollError(409, 'Save the accounting mappings and verify the locked payroll fingerprint.');
  }
  if (lines.some((line) => line.line.historicalMovements?.length) && !mapping.get('ledgers')?.historicalPayrollClearing) {
    throw new PayrollError(409, 'Configure the historical payroll clearing ledger before exporting.');
  }
  const { settings } = await loadPayrollSettings(who.cid);
  const ledgers = { ...defaultLedgers(), ...mapping.get('ledgers') };
  const journal = buildJournal(month, lines.map((line) => line.line), ledgers);
  return {
    run, journal, company: str(mapping.get('tallyCompany'), 120) || run.companySnapshot?.legalName || settings.company.legalName,
  };
}

async function getJournal(who: Who, month: string): Promise<Result> {
  needView(who);
  const result = await journalRef(who.cid, month).get();
  const record = result.data() as JournalRecord | undefined;
  return ok({ record: record || null, canAcknowledge: !!record && record.preparedByUid !== who.ctx.uid && await canReviewPayroll(who) });
}

async function prepareJournal(who: Who, month: string): Promise<Result> {
  needManage(who);
  const target = journalRef(who.cid, month);
  const existing = await target.get();
  if (existing.exists) return ok({ record: existing.data() });
  const { run, journal, company } = await journalPayload(who, month, true);
  if (run.closedAt) return fail(409, 'The payroll period has been closed.');
  if (!journal.balanced || journal.problems.length || !journal.entries.length) return fail(409, 'Resolve the accounting journal validation errors first.');
  const record: JournalRecord = {
    companyId: who.cid, month, journal, company, hash: fingerprint({ journal, company }),
    runHash: run.contentHash!, preparedByUid: who.ctx.uid, preparedAt: nowIso(),
  };
  await target.set(record);
  return ok({ record });
}

async function acknowledgeJournal(who: Who, month: string, body: any): Promise<Result> {
  needView(who);
  if (!(await canReviewPayroll(who))) return fail(403, 'Finance or signatory acknowledgement is required.');
  const target = journalRef(who.cid, month);
  const record = (await target.get()).data() as JournalRecord | undefined;
  const run = await runOf(who.cid, month);
  if (!run || run.closedAt || !record || record.runHash !== run.contentHash) return fail(409, 'Prepare the journal for the current locked payroll first.');
  if (record.acknowledgement) return fail(409, 'The journal acknowledgement is already recorded.');
  if (record.preparedByUid === who.ctx.uid) return fail(403, 'Another person must reconcile the accounting journal.');
  if (body?.expectedHash !== record.hash || record.hash !== fingerprint({ journal: record.journal, company: record.company })) {
    return fail(409, 'Review the accounting journal fingerprint before acknowledging.');
  }
  const system = str(body?.system, 15);
  const reference = str(body?.reference, 120);
  const evidence = str(body?.evidence, 500);
  if (!['TALLY', 'QUICKBOOKS'].includes(system) || !reference || !evidence || body?.amount === '' || body?.amount == null) {
    return fail(400, 'Enter the accounting system, posted total, reference and reconciliation evidence.');
  }
  if (money(body.amount, 'Posted total') !== record.journal.debit) return fail(409, 'The posted total differs from the journal.');
  const acknowledgement = { system, reference, evidence, byUid: who.ctx.uid, at: nowIso() };
  await target.update({ acknowledgement });
  return ok({ record: { ...record, acknowledgement } });
}

async function exportJournal(who: Who, q: any): Promise<Result> {
  needView(who);
  const month = needMonth(q.month);
  const stored = (await journalRef(who.cid, month).get()).data() as JournalRecord | undefined;
  const { journal, company } = stored ?? await journalPayload(who, month);
  const format = str(q.format, 12);
  if (format === 'tally') return ok({ month, format, journal, filename: `Payroll_${month}_Tally.xml`, text: tallyXml(journal, { company }) });
  if (format === 'quickbooks') {
    const df = str(q.dateFormat, 12);
    return ok({ month, format, journal, filename: `Payroll_${month}_QuickBooks.csv`, text: quickbooksCsv(journal, { dateFormat: df === 'MM/DD/YYYY' || df === 'YYYY-MM-DD' ? df : 'DD/MM/YYYY' }) });
  }
  if (format === 'preview') return ok({ month, format, journal });
  return fail(400, 'Choose tally, quickbooks or preview.');
}

export async function routeAccounting(action: string, method: string, who: Who, body: any, query: any): Promise<Result | undefined> {
  try {
    switch (action) {
      case 'accounting-mapping': if (method === 'GET') return await getMapping(who); break;
      case 'save-accounting-mapping': if (method === 'POST') return await saveMapping(who, body); break;
      case 'accounting-journal': if (method === 'GET') return await getJournal(who, needMonth(query.month)); break;
      case 'accounting-prepare': if (method === 'POST') return await prepareJournal(who, needMonth(body?.month)); break;
      case 'accounting-acknowledge': if (method === 'POST') return await acknowledgeJournal(who, needMonth(body?.month), body); break;
      case 'accounting-export': if (method === 'GET') return await exportJournal(who, query); break;
    }
  } catch (err) {
    if (err instanceof PayrollError) return fail(err.status, err.message);
    throw err;
  }
  return undefined;
}
