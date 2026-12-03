import { useEffect, useState, type FormEvent } from 'react';
import type { PayrollQuery } from '../../../shared/payrollQueries';
import { istToday } from '../../../shared/leaveEngine';
import { monthLabel, payrollService } from '../../services/payrollService';
import { btnGhost, btnPrimary, Card, Field, input, Notice } from '../leave/ui';

export function QueriesTab({ queue = false }: { queue?: boolean }) {
  const [items, setItems] = useState<PayrollQuery[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [month, setMonth] = useState(istToday().slice(0, 7));
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let current = true;
    payrollService.queries(queue).then(({ items: records }) => {
      if (current) setItems(records);
    }).catch((err: Error) => {
      if (current) setError(err.message);
    });
    return () => { current = false; };
  }, [queue]);

  async function save(operation: () => Promise<{ item: PayrollQuery }>) {
    setBusy(true);
    setError('');
    try {
      const { item } = await operation();
      setItems((records) => [item, ...(records ?? []).filter((record) => record.id !== item.id)]);
      setSelected(item.id);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save your message.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await save(() => payrollService.createQuery({ month, subject, message }))) {
      setSubject('');
      setMessage('');
    }
  }

  const active = items?.find((item) => item.id === selected);
  async function sendReply(resolve: boolean) {
    if (!active) return;
    if (await save(() => payrollService.replyToQuery({ id: active.id, message: reply, fromPayroll: queue, resolve }))) {
      setReply('');
    }
  }

  return (
    <div className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      {!queue && <Card title="Ask a payroll question">
        <form onSubmit={submit} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
            <Field label="Payroll month"><input className={input} type="month" required value={month} onChange={(event) => setMonth(event.target.value)} /></Field>
            <Field label="Subject"><input className={input} required maxLength={120} value={subject} onChange={(event) => setSubject(event.target.value)} /></Field>
          </div>
          <Field label="Question" hint="Keep bank account numbers and tax identifiers out of messages.">
            <textarea className={input} required rows={3} maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)} />
          </Field>
          <button className={btnPrimary} disabled={busy}>Send question</button>
        </form>
      </Card>}
      <Card title={queue ? 'Payroll query inbox' : 'My payroll queries'}>
        {items === null && !error && <p className="text-sm text-slate-600">Loading queries…</p>}
        {items?.length === 0 && <p className="text-sm text-slate-600">No payroll queries yet.</p>}
        <ul className="divide-y divide-slate-200">
          {items?.map((item) => (
            <li key={item.id}>
              <button type="button" disabled={busy} aria-expanded={selected === item.id} className="w-full py-3 text-left hover:bg-slate-50" onClick={() => { setSelected(selected === item.id ? null : item.id); setReply(''); }}>
                <span className="block text-sm font-semibold text-slate-900">{item.subject}</span>
                <span className="text-xs text-slate-600">{queue && `${item.employeeName} · `}{monthLabel(item.month)} · {item.status === 'OPEN' ? 'Open' : 'Resolved'}</span>
              </button>
              {selected === item.id && <div className="space-y-3 pb-4">
                <ol className="space-y-2">
                  {item.messages.map((entry, index) => (
                    <li key={index} className="rounded-lg bg-slate-50 p-3">
                      <p className="text-xs font-semibold text-slate-700">{entry.author === 'PAYROLL' ? 'Payroll' : item.employeeName} · {new Date(entry.at).toLocaleString()}</p>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-900">{entry.text}</p>
                    </li>
                  ))}
                </ol>
                {(!queue || item.status === 'OPEN') && <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void sendReply(false); }}>
                  <Field label="Reply"><textarea className={input} rows={2} required maxLength={2000} value={reply} onChange={(event) => setReply(event.target.value)} /></Field>
                  <div className="flex flex-wrap gap-2">
                    <button className={btnPrimary} disabled={busy || !reply.trim()}>{item.status === 'RESOLVED' ? 'Reply and reopen' : 'Send reply'}</button>
                    {queue && <button className={btnGhost} type="button" disabled={busy || !reply.trim()} onClick={() => void sendReply(true)}>Reply and resolve</button>}
                  </div>
                </form>}
              </div>}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
