import { useState, type FormEvent } from 'react';
import type { PayrollException, PayrollExceptionOwner } from '../../../shared/payrollExceptions';
import { btnPrimary, Card, Field, input, Notice } from '../leave/ui';
import { payrollService } from '../../services/payrollService';

type RegisterEntry = PayrollException & { canUpdate: boolean };

export function ExceptionRegister({ month, entries, canCreate, closed, onChange }: {
  month: string; entries: RegisterEntry[]; canCreate: boolean; closed: boolean; onChange: () => Promise<void>;
}) {
  const [showResolved, setShowResolved] = useState(false);
  const [summary, setSummary] = useState('');
  const [owner, setOwner] = useState<PayrollExceptionOwner>('HR');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function record(event: FormEvent<HTMLFormElement>, body: Record<string, unknown>) {
    event.preventDefault();
    const form = event.currentTarget;
    setError('');
    setBusy(true);
    try {
      await payrollService.payrollException({ month, ...body });
      form.reset();
      if (!body.id) setSummary('');
      await onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record the exception.');
    } finally {
      setBusy(false);
    }
  }

  const openEntries = entries.filter((entry) => entry.status !== 'RESOLVED');
  const visible = showResolved ? entries : openEntries;
  return <Card title={`Exception register · ${openEntries.length} open`}>
    <div className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      {canCreate && !closed && <form onSubmit={(event) => void record(event, { summary, owner })} className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <Field label="Payroll exception">
            <input className={input} maxLength={500} required value={summary} onChange={(event) => setSummary(event.target.value)} />
          </Field>
        </div>
        <Field label="Assigned team">
          <select className={input} value={owner} onChange={(event) => setOwner(event.target.value as PayrollExceptionOwner)}>
            <option value="HR">HR</option><option value="FINANCE">Finance</option>
          </select>
        </Field>
        <button className={btnPrimary} disabled={busy}>Record exception</button>
      </form>}
      {entries.length > openEntries.length && <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={showResolved} onChange={(event) => setShowResolved(event.target.checked)} /> Show resolved exceptions
      </label>}
      {visible.length === 0 && <p className="text-sm text-slate-600">No {entries.length ? 'open ' : ''}exceptions.</p>}
      {visible.map((entry) => <details key={entry.id} className="rounded-lg border border-slate-200 p-3">
        <summary className="cursor-pointer text-sm font-semibold">{entry.summary} · {entry.owner === 'HR' ? 'HR' : 'Finance'} · {entry.status.toLowerCase()}</summary>
        {entry.source && <p className="mt-2 text-xs text-slate-600">{entry.source}</p>}
        <ul className="my-2 space-y-1 text-sm text-slate-600">
          {entry.events.map((event, index) => <li key={index}>{new Date(event.at).toLocaleString()} · {event.status.toLowerCase()} · {event.note}</li>)}
        </ul>
        {entry.canUpdate && !closed && <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
          const values = new FormData(event.currentTarget);
          void record(event, { id: entry.id, status: values.get('status'), note: values.get('note') });
        }}>
          <Field label="Status">
            <select className={input} name="status" required defaultValue="">
              <option value="" disabled>Choose status</option>
              {entry.status !== 'OPEN' && <option value="OPEN">Reopen</option>}
              {entry.status !== 'INVESTIGATING' && <option value="INVESTIGATING">Investigating</option>}
              {entry.status !== 'RESOLVED' && <option value="RESOLVED">Resolved</option>}
            </select>
          </Field>
          <div className="min-w-48 flex-1"><Field label="Action or evidence reference"><input className={input} name="note" required maxLength={500} /></Field></div>
          <button className={btnPrimary} disabled={busy}>Save status</button>
        </form>}
      </details>)}
    </div>
  </Card>;
}
