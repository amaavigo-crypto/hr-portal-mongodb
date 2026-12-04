import { useCallback, useEffect, useState } from 'react';
import { inr, payrollService, previousMonth, shiftMonth } from '../../services/payrollService';
import { btnGhost, btnPrimary, Card, Field, input, Notice, useRunner } from '../leave/ui';

function Differences({ report }: { report: any }) {
  const rows = [
    ['Gross', report.gross], ['Deductions', report.deductions], ['Net', report.net],
    ['Employer cost', report.employerCost], ['TDS', report.tds],
    ...Object.entries(report.statutory).filter(([, change]) => change !== 0),
  ];
  return <dl className="grid gap-2 text-sm sm:grid-cols-3">
    {rows.map(([label, amount]) => <div key={String(label)} className="rounded bg-slate-50 p-2">
      <dt className="text-slate-600">{label}</dt><dd className="font-semibold">{inr(Number(amount))}</dd>
    </div>)}
  </dl>;
}

export function HistoricalPayroll({ canManage }: { canManage: boolean }) {
  const [month, setMonth] = useState(previousMonth());
  const [people, setPeople] = useState<{ uid: string; name: string }[]>([]);
  const [uid, setUid] = useState('');
  const [source, setSource] = useState<any>(null);
  const [revisionId, setRevisionId] = useState('');
  const [component, setComponent] = useState('');
  const [segment, setSegment] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [fraction, setFraction] = useState('1');
  const [record, setRecord] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [evidence, setEvidence] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [reviewId, setReviewId] = useState('');
  const [posting, setPosting] = useState({ month: '', accounting: '', statutory: '', recovery: '' });
  const { busy, note, setNote, run } = useRunner();

  const refresh = useCallback(async () => {
    const [period, proposals] = await Promise.all([payrollService.run(month), payrollService.historicalPayroll(month)]);
    setPeople(period.run?.status === 'PAID' ? period.lines.map((line: any) => ({ uid: line.uid, name: line.employee.name })) : []);
    setRecord(proposals);
  }, [month]);

  useEffect(() => {
    setUid('');
    setSource(null);
    setPreview(null);
    setReviewId('');
    setReviewNote('');
    refresh().catch((err) => setNote({ tone: 'error', text: err.message }));
  }, [refresh, setNote]);

  const openEmployee = (employeeUid: string) => {
    setUid(employeeUid);
    setSource(null);
    setRevisionId('');
    setComponent('');
    setSegment('');
    setAmount('');
    setDate('');
    setPreview(null);
    if (employeeUid) run(async () => setSource(await payrollService.historicalSource(month, employeeUid)));
  };

  const change = {
    ...(revisionId ? { revisionId } : segment ? { salarySegmentStart: segment } : {}),
    salary: !revisionId && component && amount !== '' ? { [component]: Number(amount) } : {},
    attendance: date ? [{ date, fraction: Number(fraction) }] : [],
  };

  return <div className="space-y-4">
    {note && <Notice tone={note.tone === 'ok' ? 'ok' : 'error'}>{note.text}</Notice>}
    <Card title="Historical payroll corrections" subtitle="Recalculate a paid employee record using its archived rules and compare the financial impact.">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Paid source period"><input type="month" className={input} value={month} disabled={busy} onChange={(event) => { if (event.target.value) setMonth(event.target.value); }} /></Field>
        {canManage && <Field label="Employee"><select className={input} value={uid} disabled={busy} onChange={(event) => openEmployee(event.target.value)}>
          <option value="">Choose an employee</option>
          {people.map((person) => <option key={person.uid} value={person.uid}>{person.name}</option>)}
        </select></Field>}
      </div>
      {source && <form className="mt-4 space-y-3" onSubmit={(event) => {
        event.preventDefault();
        run(async () => setPreview((await payrollService.previewHistoricalPayroll({ month, uid, change })).preview));
      }} onChange={() => setPreview(null)}>
        <div className="grid gap-3 sm:grid-cols-2">
          {source.revisions?.length > 0 && <Field label="Approved salary revision">
            <select className={input} value={revisionId} onChange={(event) => setRevisionId(event.target.value)}>
              <option value="">Enter a correction manually</option>
              {source.revisions.map((revision: { id: string; effectiveFrom: string }) =>
                <option key={revision.id} value={revision.id}>Effective {revision.effectiveFrom}</option>)}
            </select>
          </Field>}
          {!revisionId && !!source.salarySegments.length && <Field label="Effective salary segment">
            <select className={input} value={segment} onChange={(event) => {
              setSegment(event.target.value);
              setComponent('');
              setAmount('');
            }}><option value="">Choose a salary segment</option>
              {source.salarySegments.map((entry: any) => <option key={entry.effectiveFrom}>{entry.effectiveFrom}</option>)}
            </select>
          </Field>}
          {!revisionId && <><Field label="Salary component"><select className={input} value={component} disabled={!!source.salarySegments.length && !segment} onChange={(event) => {
            setComponent(event.target.value);
            const selected = source.salarySegments.find((entry: any) => entry.effectiveFrom === segment);
            setAmount((selected?.amounts ?? source.amounts)[event.target.value] ?? '');
          }}>
            <option value="">No salary change</option>
            {source.components.map((item: any) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></Field>
          <Field label="Corrected full-month amount"><input type="number" step="0.01" min="0" className={input} disabled={!component} value={amount} onChange={(event) => setAmount(event.target.value)} /></Field></>}
          {Object.keys(source.payableByDate).length > 0 && <>
            <Field label="Corrected attendance date"><select className={input} value={date} onChange={(event) => setDate(event.target.value)}>
              <option value="">No attendance change</option>
              {Object.keys(source.payableByDate).filter((day) => day >= source.start && day <= source.end).sort().map((day) => <option key={day}>{day}</option>)}
            </select></Field>
            <Field label="Corrected payable fraction"><input className={input} type="number" min="0" max="1" step="0.01" required={!!date} disabled={!date} value={fraction} onChange={(event) => setFraction(event.target.value)} /></Field>
          </>}
        </div>
        <button className={btnPrimary} disabled={busy || (!revisionId && !component && !date)}>Calculate difference</button>
      </form>}
      {preview && <div className="mt-4 space-y-3">
        <Differences report={preview.report} />
        <Field label="Source evidence reference"><input className={input} maxLength={500} value={evidence} onChange={(event) => setEvidence(event.target.value)} /></Field>
        <button className={btnPrimary} disabled={busy || !evidence.trim()} onClick={() => run(async () => {
          await payrollService.proposeHistoricalPayroll({ month, uid, change: preview.change, hash: preview.hash, evidence });
          setPreview(null);
          setEvidence('');
          await refresh();
        }, 'Historical correction submitted for review.')}>Submit for review</button>
      </div>}
    </Card>
    <Card title="Correction review">
      {record?.records.length === 0 && <p className="text-sm text-slate-500">No proposals in this period.</p>}
      <div className="space-y-3">{record?.records.map((proposal: any) => (
        <details key={proposal.id} className="rounded-lg border border-slate-200 p-3">
          <summary className="cursor-pointer font-semibold">{people.find((person) => person.uid === proposal.uid)?.name || proposal.uid} · {proposal.status.toLowerCase()}</summary>
          <div className="mt-3 space-y-2">
            <Differences report={proposal.report} />
            <p className="text-sm text-slate-600">{proposal.evidence}</p>
            {proposal.note && <p className="text-sm text-slate-600">{proposal.note}</p>}
            {proposal.postingMonth && ['QUEUED', 'POSTED'].includes(proposal.status) &&
              <p className="text-sm text-slate-600">Posting period {proposal.postingMonth}</p>}
            {record.canReview && proposal.status === 'REVIEWED' && (
              reviewId !== proposal.id ? <button className={btnGhost} onClick={() => {
                setReviewId(proposal.id);
                setPosting({ month: shiftMonth(month, 1), accounting: '', statutory: '', recovery: '' });
              }}>Schedule in payroll</button> :
                <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
                  event.preventDefault();
                  run(async () => {
                    await payrollService.scheduleHistoricalPayroll({
                      id: proposal.id, hash: proposal.hash, postingMonth: posting.month, accountingReference: posting.accounting,
                      statutoryReference: posting.statutory, recoveryReference: posting.recovery,
                    });
                    setReviewId('');
                    await refresh();
                  }, 'Correction scheduled.');
                }}>
                  <Field label="Posting month"><input type="month" required min={shiftMonth(month, 1)} className={input} value={posting.month} onChange={(event) => setPosting({ ...posting, month: event.target.value })} /></Field>
                  <Field label="Accounting reference"><input required className={input} value={posting.accounting} onChange={(event) => setPosting({ ...posting, accounting: event.target.value })} /></Field>
                  <Field label="Statutory disposition reference"><input required className={input} value={posting.statutory} onChange={(event) => setPosting({ ...posting, statutory: event.target.value })} /></Field>
                  {proposal.report.net < 0 && <Field label="Recovery authorization"><input required className={input} value={posting.recovery} onChange={(event) => setPosting({ ...posting, recovery: event.target.value })} /></Field>}
                  <button className={btnPrimary} disabled={busy}>Schedule correction</button>
                </form>
            )}
            {record.canReview && proposal.status === 'QUEUED' && (
              reviewId !== proposal.id ? <button className={btnGhost} onClick={() => { setReviewId(proposal.id); setReviewNote(''); }}>Release scheduled correction</button> :
                <form className="flex items-end gap-2" onSubmit={(event) => {
                  event.preventDefault();
                  run(async () => {
                    await payrollService.unscheduleHistoricalPayroll({ id: proposal.id, hash: proposal.hash, reason: reviewNote });
                    setReviewId('');
                    await refresh();
                  }, 'Correction released.');
                }}>
                  <Field label="Release reason"><input required className={input} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} /></Field>
                  <button className={btnGhost} disabled={busy}>Release</button>
                </form>
            )}
            {record.canReview && proposal.status === 'PROPOSED' && <>
              {reviewId !== proposal.id ? <button className={btnGhost} onClick={() => { setReviewId(proposal.id); setReviewNote(''); }}>Review</button> : <>
                <Field label="Review evidence"><input className={input} maxLength={500} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} /></Field>
                <div className="flex gap-2">{['REVIEWED', 'REJECTED'].map((status) =>
                  <button key={status} className={status === 'REVIEWED' ? btnPrimary : btnGhost} disabled={busy || !reviewNote.trim()} onClick={() => run(async () => {
                    await payrollService.reviewHistoricalPayroll({ id: proposal.id, hash: proposal.hash, note: reviewNote, status });
                    setReviewId('');
                    await refresh();
                  }, 'Review recorded.')}>{status === 'REVIEWED' ? 'Confirm calculation' : 'Reject'}</button>)}</div>
              </>}
            </>}
          </div>
        </details>
      ))}</div>
    </Card>
  </div>;
}
