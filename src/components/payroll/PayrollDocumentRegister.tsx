import { useCallback, useEffect, useState } from 'react';
import { addDays, istToday } from '../../../shared/leaveEngine';
import { payrollService } from '../../services/payrollService';
import { btnPrimary, Card, Field, input, Notice, useRunner } from '../leave/ui';

interface TemplateRecord {
  code: string;
  title: string;
  category: string;
  status: string;
  version: string;
}

export function PayrollDocumentRegister() {
  const [data, setData] = useState<{ canCreate: boolean; templates: TemplateRecord[] } | null>(null);
  const [effective, setEffective] = useState(istToday);
  const [reviewDue, setReviewDue] = useState(() => addDays(istToday(), 365));
  const { busy, note, setNote, run } = useRunner();
  const refresh = useCallback(async () => setData(await payrollService.payrollDocuments()), []);
  useEffect(() => {
    refresh().catch((error) => setNote({ tone: 'error', text: error.message }));
  }, [refresh, setNote]);
  return <Card title="Document Governance" subtitle="Payroll policies, forms, registers and checklists follow the Document Governance review and publication process.">
    <div className="space-y-3">
      {note && <Notice tone={note.tone === 'ok' ? 'ok' : 'error'}>{note.text}</Notice>}
      {data?.canCreate && data.templates.some((item) => !item.status) && <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault();
        run(async () => { await payrollService.createPayrollDocuments(effective, reviewDue); await refresh(); }, 'Missing templates submitted for review.');
      }}>
        <Field label="Effective date"><input required min={istToday()} className={input} type="date" value={effective} onChange={(event) => setEffective(event.target.value)} /></Field>
        <Field label="Review due"><input required min={effective} className={input} type="date" value={reviewDue} onChange={(event) => setReviewDue(event.target.value)} /></Field>
        <button className={btnPrimary} disabled={busy}>Submit missing templates</button>
      </form>}
      {data && <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead><tr className="text-slate-600"><th className="p-2">Document</th><th className="p-2">Status</th><th className="p-2">Published version</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{data.templates.map((item) => <tr key={item.code}>
            <td className="p-2"><span className="font-medium">{item.title}</span><span className="block text-xs text-slate-500">{item.code}</span></td>
            <td className="p-2">{item.status ? item.status.toLowerCase().replaceAll('_', ' ') : 'Awaiting creation'}</td>
            <td className="p-2">{item.version || '—'}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </div>
  </Card>;
}
