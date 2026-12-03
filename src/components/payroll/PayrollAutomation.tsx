import { useCallback, useEffect, useState } from 'react';
import { payrollService, previousMonth } from '../../services/payrollService';
import { btnGhost, Card, Field, input, Notice, useRunner } from '../leave/ui';

type Workflow = { id: string; name: string; method: 'GET' | 'POST' };
interface Receipt { id: string; workflow: string; eventId: string; status: string; createdAt: string; outcome: Record<string, string | number | boolean | null> | null }

export function PayrollAutomation() {
  const [month, setMonth] = useState(previousMonth());
  const [data, setData] = useState<{ workflows: Workflow[]; receipts: Receipt[] } | null>(null);
  const { note, busy, run, setNote } = useRunner();
  const load = useCallback(async () => { setData(await payrollService.payrollAutomation(month)); }, [month]);
  useEffect(() => { setData(null); load().catch((error) => setNote({ tone: 'error', text: error.message })); }, [load, setNote]);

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
    <Card title="Workflow activity">
      {data?.receipts.length === 0 && <p className="text-sm text-slate-600">No workflow events this period.</p>}
      <ul className="divide-y divide-slate-100">
        {data?.receipts.map((receipt) => <li key={receipt.id} className="py-2 text-sm">
          <strong>{data.workflows.find((workflow) => workflow.id === receipt.workflow)?.name || receipt.workflow}</strong>
          <span className="ml-2 text-slate-600">{receipt.status.toLowerCase()} · {new Date(receipt.createdAt).toLocaleString()}</span>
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
