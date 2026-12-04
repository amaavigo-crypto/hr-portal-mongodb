import { useCallback, useEffect, useState } from 'react';
import { payrollService, previousMonth } from '../../services/payrollService';
import { btnGhost, Card, Field, input, Notice, useRunner } from '../leave/ui';

type Workflow = { id: string; name: string; method: 'GET' | 'POST' };
interface Receipt { id: string; workflow: string; eventId: string; status: string; createdAt: string; reviewedAt: string; reason?: string; outcome: Record<string, string | number | boolean | null> | null }

export function PayrollAutomation() {
  const [month, setMonth] = useState(previousMonth());
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [data, setData] = useState<{ workflows: Workflow[]; receipts: Receipt[]; canReview: boolean } | null>(null);
  const { note, busy, run, setNote } = useRunner();
  const load = useCallback(async () => { setData(await payrollService.payrollAutomation(month)); }, [month]);
  useEffect(() => {
    let active = true;
    setData(null);
    setNote(null);
    payrollService.payrollAutomation(month).then((result) => { if (active) setData(result); })
      .catch((error) => { if (active) setNote({ tone: 'error', text: error.message }); });
    return () => { active = false; };
  }, [month, setNote]);
  const needsAttention = (receipt: Receipt) => ['REVIEW_REQUIRED', 'REJECTED', 'PROCESSING'].includes(receipt.status) ||
    Object.entries(receipt.outcome || {}).some(([key, value]) => key.endsWith('Attention') && value === true);
  const receipts = data?.receipts.filter((receipt) => !attentionOnly || needsAttention(receipt)) || [];

  return <div className="space-y-4">
    {note && <Notice tone={note.tone === 'ok' ? 'ok' : 'error'}>{note.text}</Notice>}
    <Card title="Payroll automations" right={<Field label="Payroll period">
      <input className={input} type="month" value={month} disabled={busy} onChange={(event) => event.target.value && setMonth(event.target.value)} />
    </Field>}>
      <ul className="divide-y divide-slate-100">
        {data?.workflows.map((workflow) => <li key={workflow.id} className="flex items-center justify-between gap-3 py-2 text-sm">
          <span><strong>{workflow.name}</strong><span className="ml-2 text-xs text-slate-500">{workflow.id}</span></span>
          {workflow.method === 'GET' && <button className={btnGhost} disabled={busy} onClick={() => run(async () => {
            await payrollService.runPayrollAutomation(month, workflow.id, crypto.randomUUID());
            await load();
          }, 'Workflow checked.')}>Run check</button>}
        </li>)}
      </ul>
    </Card>
    <Card title="Workflow activity" right={<button className={btnGhost} disabled={busy} onClick={() => run(load)}>Refresh</button>}>
      <label className="mb-3 flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={attentionOnly} onChange={(event) => setAttentionOnly(event.target.checked)} />
        Needs attention ({data?.receipts.filter(needsAttention).length || 0})
      </label>
      {!data && !note && <p role="status" className="text-sm text-slate-600">Loading workflow activity…</p>}
      {data && receipts.length === 0 && <p className="text-sm text-slate-600">{attentionOnly ? 'No events need attention.' : 'No workflow events this period.'}</p>}
      <ul className="divide-y divide-slate-100">
        {data && receipts.map((receipt) => <li key={receipt.id} className="py-2 text-sm">
          <strong>{data.workflows.find((workflow) => workflow.id === receipt.workflow)?.name || receipt.workflow}</strong>
          <span className="ml-2 text-slate-600">{receipt.status.toLowerCase().replaceAll('_', ' ')} · {new Date(receipt.createdAt).toLocaleString()}</span>
          {receipt.status === 'REVIEW_REQUIRED' && <p className="mt-1 text-xs text-amber-800">Check the payroll audit and the original action before retrying this event.</p>}
          {receipt.reason && <p className="mt-1 text-xs text-rose-700">Reason: {receipt.reason}</p>}
          {data.canReview && ['REVIEW_REQUIRED', 'REJECTED'].includes(receipt.status) && <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => {
            event.preventDefault();
            const evidence = String(new FormData(event.currentTarget).get('evidence') || '');
            void run(async () => {
              await payrollService.reviewPayrollAutomation(month, receipt.id, evidence);
              await load();
            }, 'Workflow review recorded.');
          }}>
            <Field label={receipt.status === 'REJECTED' ? 'What was done about it' : 'Reconciliation evidence'}><input className={input} name="evidence" maxLength={500} required /></Field>
            <button className={btnGhost} disabled={busy}>{receipt.status === 'REJECTED' ? 'Clear' : 'Record review'}</button>
          </form>}
          {receipt.outcome && <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
            {Object.entries(receipt.outcome).filter(([, value]) => value !== null).map(([key, value]) => <div key={key} className="flex gap-1">
              <dt>{key.replace(/([A-Z])/g, ' $1').toLowerCase()}</dt><dd>{typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value}</dd>
            </div>)}
          </dl>}
        </li>)}
      </ul>
    </Card>
  </div>;
}
