import { useCallback, useEffect, useState } from 'react';
import { istToday } from '../../../shared/leaveEngine';
import { inr, payrollService } from '../../services/payrollService';
import { btnPrimary, Card, Field, input, Notice, useRunner } from '../leave/ui';

const blank = (month: string) => ({ authority: 'PF', periodStart: month, status: 'FILED', amount: '', filedOn: istToday(), reference: '', evidence: '' });

export function StatutoryFilingRegister({ month }: { month: string }) {
  const [register, setRegister] = useState<any>(null);
  const [form, setForm] = useState(() => blank(month));
  const { note, busy, run, setNote } = useRunner();
  const refresh = useCallback(async () => { setRegister(await payrollService.statutoryFilingRegister(month)); }, [month]);

  useEffect(() => {
    setForm(blank(month));
    setRegister(null);
    refresh().catch((error) => setNote({ tone: 'error', text: error.message }));
  }, [month, refresh, setNote]);

  return <Card title="Statutory return register">
    <div className="space-y-3">
      {note && <Notice tone={note.tone === 'ok' ? 'ok' : 'error'}>{note.text}</Notice>}
      {register?.canReview && <form className="grid items-end gap-3 md:grid-cols-3" onSubmit={(event) => {
        event.preventDefault();
        run(async () => {
          await payrollService.recordStatutoryFiling({ ...form, periodEnd: month });
          setForm(blank(month));
          await refresh();
        }, 'Filing evidence recorded.');
      }}>
        <Field label="Authority"><select className={input} value={form.authority} onChange={(event) => setForm({ ...form, authority: event.target.value })}>
          {['PF', 'ESI', 'PT', 'TDS', 'LWF'].map((authority) => <option key={authority}>{authority}</option>)}
        </select></Field>
        <Field label="Period start"><input required type="month" max={month} className={input} value={form.periodStart} onChange={(event) => setForm({ ...form, periodStart: event.target.value })} /></Field>
        <Field label="Outcome"><select className={input} value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
          <option value="FILED">Filed and acknowledged</option><option value="FAILED">Failed filing attempt</option><option value="NOT_REQUIRED">Return not required</option>
        </select></Field>
        {form.status === 'FILED' && <>
          <Field label="Acknowledgement reference"><input required className={input} value={form.reference} onChange={(event) => setForm({ ...form, reference: event.target.value })} /></Field>
          <Field label="Filed on"><input required type="date" max={istToday()} className={input} value={form.filedOn} onChange={(event) => setForm({ ...form, filedOn: event.target.value })} /></Field>
          <Field label="Filed liability"><input required type="number" min="0" step="0.01" className={input} value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} /></Field>
        </>}
        <Field label="Evidence reference"><input required className={input} value={form.evidence} onChange={(event) => setForm({ ...form, evidence: event.target.value })} /></Field>
        <button className={btnPrimary} disabled={busy}>Record filing outcome</button>
      </form>}
      {register?.records.length === 0 && <p className="text-sm text-slate-600">No filings for periods ending this month.</p>}
      {register?.records.map((record: any) => <details key={record.id} className="rounded-lg border border-slate-200 p-3">
        <summary className="cursor-pointer text-sm font-semibold">{record.authority} · {record.periodStart} to {record.periodEnd} · {inr(record.total)} · {record.status.toLowerCase().replaceAll('_', ' ')}</summary>
        <ul className="mt-2 space-y-1 text-sm text-slate-600">
          {record.attempts.map((attempt: any) => <li key={attempt.at}>{attempt.at.slice(0, 10)} · {attempt.status.toLowerCase().replaceAll('_', ' ')} · {attempt.reference || attempt.evidence}</li>)}
        </ul>
      </details>)}
    </div>
  </Card>;
}
