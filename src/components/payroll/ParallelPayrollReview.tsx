import { useCallback, useEffect, useState } from 'react';
import { PARITY_FIELDS, type ParityDifference } from '../../../shared/payrollParity';
import { downloadCsv } from '../../services/leaveService';
import { payrollService } from '../../services/payrollService';
import { btnGhost, btnPrimary, Card, Field, input, Notice, useRunner } from '../leave/ui';

export function ParallelPayrollReview({ month, canManage }: { month: string; canManage: boolean }) {
  const [data, setData] = useState<any>(null);
  const [file, setFile] = useState<File | null>(null);
  const [reference, setReference] = useState('');
  const [note, setReviewNote] = useState('');
  const [explanations, setExplanations] = useState<Record<string, string>>({});
  const { busy, note: notice, setNote, run } = useRunner();
  const refresh = useCallback(async () => { setData(await payrollService.parallelPayroll(month)); }, [month]);
  useEffect(() => { refresh().catch((error) => setNote({ tone: 'error', text: error.message })); }, [refresh, setNote]);

  const record = data?.record;
  return <Card title="Parallel payroll comparison" subtitle="Compare a locked cycle with its approved baseline. HR and Finance sign off independently.">
    <div className="space-y-3">
      {notice && <Notice tone={notice.tone === 'ok' ? 'ok' : 'error'}>{notice.text}</Notice>}
      {data && <p className="text-sm text-slate-600">Signed-off periods: {data.signedPeriods.length ? data.signedPeriods.join(', ') : 'None'}</p>}
      {data && canManage && (!record || record.status === 'COMPARED') && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            if (!file || file.size > 1_000_000) throw new Error('Choose a CSV file of up to 1 MB.');
            await payrollService.reviewParallelPayroll({ operation: 'compare', month, reference, csv: await file.text() });
            await refresh();
          }, 'Payroll comparison saved.');
        }}>
          <button type="button" className={btnGhost} onClick={() => downloadCsv('parallel-payroll-baseline.csv', [['employeeId', ...PARITY_FIELDS]])}>CSV template</button>
          <Field label="Approved baseline"><input className={input} type="file" accept=".csv,text/csv" required onChange={(event) => setFile(event.target.files?.[0] || null)} /></Field>
          <Field label="Baseline source reference"><input className={input} required maxLength={500} value={reference} onChange={(event) => setReference(event.target.value)} /></Field>
          <button className={btnPrimary} disabled={busy || !file}>Compare baseline</button>
        </form>
      )}
      {record && <>
        <p className="text-sm font-medium">{record.status.toLowerCase().replaceAll('_', ' ')} · {record.report.matched} matched · {record.report.differences.length} discrepancies</p>
        {record.report.differences.map((difference: ParityDifference) => <div className="rounded-lg border border-slate-200 p-3" key={difference.employeeId}>
          <p className="text-sm font-medium">{difference.employeeId} · {difference.status.toLowerCase().replaceAll('_', ' ')}</p>
          <p className="text-xs text-slate-600">{Object.entries(difference.amounts).map(([key, delta]) => `${key}: ${delta}`).join(' · ')}</p>
          {record.status === 'COMPARED' && data.canHr && <Field label="Explanation">
            <input className={input} maxLength={500} value={explanations[difference.employeeId] || ''}
              onChange={(event) => setExplanations({ ...explanations, [difference.employeeId]: event.target.value })} />
          </Field>}
          {record.resolutions?.find((resolution: any) => resolution.employeeId === difference.employeeId)?.cause &&
            <p className="text-sm">{record.resolutions.find((resolution: any) => resolution.employeeId === difference.employeeId).cause}</p>}
        </div>)}
        {((record.status === 'COMPARED' && data.canHr) || (record.status === 'HR_REVIEWED' && data.canFinance)) && <form className="space-y-2" onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            await payrollService.reviewParallelPayroll({ operation: record.status === 'COMPARED' ? 'review-hr' : 'sign-off', month, hash: record.hash, note, explanations });
            setReviewNote('');
            await refresh();
          }, 'Payroll review recorded.');
        }}>
          <Field label="Review evidence"><input className={input} required value={note} onChange={(event) => setReviewNote(event.target.value)} /></Field>
          <button className={btnPrimary} disabled={busy}>{record.status === 'COMPARED' ? 'Record HR review' : 'Sign off as Finance'}</button>
        </form>}
      </>}
    </div>
  </Card>;
}
