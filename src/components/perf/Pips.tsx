import React, { useState } from 'react';
import { Check, Plus, ShieldAlert, Trash2, X } from 'lucide-react';
import { Card, EmptyState, Field, Notice, Segmented, btnDanger, btnGhost, btnPrimary, input, useRunner } from '../leave/ui';
import { PageHead, Pill, dmy } from '../leave/kit';
import { Loading, useLoad } from '../common/loadUi';
import { Avatar, Bar, Table, perf } from './kit';

const STATUS: Record<string, { t: string; tone: string }> = { PENDING: { t: 'Waiting for approval', tone: 'blue' }, ACTIVE: { t: 'In progress', tone: 'amber' }, EXTENDED: { t: 'Extended', tone: 'amber' }, PASSED: { t: 'Passed', tone: 'green' }, FAILED: { t: 'Not improved', tone: 'rose' }, CANCELLED: { t: 'Cancelled', tone: 'slate' }, REJECTED: { t: 'Not approved', tone: 'slate' } };
const TASK: Record<string, { t: string; tone: string }> = { OPEN: { t: 'Open', tone: 'slate' }, IN_PROGRESS: { t: 'In progress', tone: 'amber' }, DONE: { t: 'Done', tone: 'green' }, BEHIND: { t: 'Behind', tone: 'rose' } };
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

const NewPip: React.FC<{ people: any[]; onDone: () => void }> = ({ people, onDone }) => {
  const [f, setF] = useState({ uid: people[0]?.uid || '', reason: '', durationDays: 60, startDate: today(), template: '', tasks: [{ text: '', due: '' }] });
  const { busy, note, run } = useRunner();
  return (
    <Card title="Start an improvement plan" subtitle="It goes for approval first (by default: the employee's HRBP, then HR). The employee sees it once approved.">
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Employee"><select className={input} value={f.uid} onChange={(e) => setF({ ...f, uid: e.target.value })}>{people.map((p) => <option key={p.uid} value={p.uid}>{p.name}</option>)}</select></Field>
          <Field label="Length"><select className={input} value={f.durationDays} onChange={(e) => setF({ ...f, durationDays: Number(e.target.value) })}>{[30, 45, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}</select></Field>
          <Field label="Starts"><input type="date" className={input} value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
        </div>
        <Field label="Why is it needed?"><textarea className={input} rows={3} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Q4 rating 1.6. SLA well under team average for two quarters." /></Field>
        <div>
          <div className="text-xs font-semibold text-slate-600 mb-1">What must improve (clear, measurable)</div>
          {f.tasks.map((t, i) => (
            <div key={i} className="flex flex-wrap gap-2 mb-2">
              <input aria-label="Expectation" className={`${input} flex-[3_1_220px]`} value={t.text} onChange={(e) => setF({ ...f, tasks: f.tasks.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} placeholder="Close 95% of tickets within SLA" />
              <input aria-label="Due" type="date" className={`${input} flex-[1_1_130px]`} value={t.due} onChange={(e) => setF({ ...f, tasks: f.tasks.map((x, j) => (j === i ? { ...x, due: e.target.value } : x)) })} />
              <button aria-label="Remove" className={btnGhost} onClick={() => setF({ ...f, tasks: f.tasks.filter((_, j) => j !== i) })}><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
          <button className={btnGhost} onClick={() => setF({ ...f, tasks: [...f.tasks, { text: '', due: '' }] })}><Plus className="w-4 h-4" />Add expectation</button>
        </div>
        {note && <Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice>}
        <div className="flex gap-2"><button className={btnPrimary} disabled={busy || !f.uid} onClick={() => run(async () => { await perf.post('pip-save', f); onDone(); }, 'Sent for approval')}>Send for approval</button><button className={btnGhost} onClick={onDone}>Cancel</button></div>
      </div>
    </Card>
  );
};

const PipDetail: React.FC<{ p: any; reload: () => void }> = ({ p, reload }) => {
  const { busy, note, run } = useRunner();
  const [ci, setCi] = useState({ status: 'IMPROVING', note: '' });
  const [outcome, setOutcome] = useState('');
  const [decision, setDecision] = useState('');
  const act = (body: any, msg: string) => run(async () => { await perf.post('pip-update', { id: p.id, ...body }); reload(); }, msg);
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap justify-between gap-4">
          <div><h2 className="text-lg font-bold">{p.name}</h2><div className="text-sm text-slate-500">{dmy(p.startDate)} → {dmy(p.endDate)} · {p.durationDays} days · raised by {p.raisedBy}</div></div>
          <div className="min-w-[200px]"><Pill tone={STATUS[p.status]?.tone}>{STATUS[p.status]?.t}</Pill>{['ACTIVE', 'EXTENDED'].includes(p.status) && <><div className="text-xs text-slate-500 mt-2">Day {Math.min(p.dayOf, p.durationDays)} of {p.durationDays}</div><Bar pct={Math.round((Math.min(p.dayOf, p.durationDays) / p.durationDays) * 100)} tone="amber" /></>}</div>
        </div>
        <div className="mt-3 text-sm"><span className="text-xs font-semibold text-slate-500 block">Why</span>{p.reason}</div>
        {p.outcome && <div className="mt-3"><Notice tone={p.status === 'PASSED' ? 'ok' : 'warn'}>Outcome: {p.outcome}</Notice></div>}
      </Card>
      <Card title="Approval chain">
        <ol className="flex flex-wrap gap-2">
          <li className="flex-1 basis-40 rounded-xl px-3 py-2 bg-emerald-50 text-emerald-800"><div className="text-[10px] font-bold">RAISED</div><div className="text-sm font-semibold">{p.raisedBy}</div></li>
          {(p.approvals || []).map((a: any, i: number) => (
            <li key={i} className={`flex-1 basis-40 rounded-xl px-3 py-2 ${a.decision ? (a.decision.approve ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800') : i === p.step && p.status === 'PENDING' ? 'bg-[#6A3DE8] text-white' : 'bg-slate-100 text-slate-600'}`}>
              <div className="text-[10px] font-bold">{a.decision ? (a.decision.approve ? 'APPROVED' : 'REJECTED') : i === p.step && p.status === 'PENDING' ? 'WAITING' : 'NEXT'}</div>
              <div className="text-sm font-semibold">{a.decision?.by || a.label}</div>{a.fallback && <div className="text-[11px]">No partner matched, HR decides</div>}
            </li>
          ))}
        </ol>
        {p.canDecide && (
          <div className="mt-3 space-y-2"><textarea aria-label="Note" className={input} rows={2} placeholder="Note (optional)" value={decision} onChange={(e) => setDecision(e.target.value)} />
            <div className="flex gap-2"><button className={btnPrimary} disabled={busy} onClick={() => run(async () => { await perf.post('pip-decide', { id: p.id, approve: true, note: decision }); reload(); }, 'Approved')}><Check className="w-4 h-4" />Approve</button><button className={btnDanger} disabled={busy} onClick={() => run(async () => { await perf.post('pip-decide', { id: p.id, approve: false, note: decision }); reload(); }, 'Rejected')}><X className="w-4 h-4" />Reject</button></div></div>
        )}
      </Card>
      <Card title="What must improve">
        <Table cols={['Expectation', 'Due', 'Status']} rows={p.tasks.length}>
          {p.tasks.map((t: any) => (
            <tr key={t.id}><td className="px-3 py-2.5 text-sm">{t.text}</td><td className="px-3 py-2.5 text-xs text-slate-600">{t.due ? dmy(t.due) : '—'}</td>
              <td className="px-3 py-2.5">{p.canManage ? <select aria-label="Status" className={`${input} !py-1 w-36`} value={t.status} onChange={(e) => act({ tasks: [{ id: t.id, status: e.target.value }] }, 'Updated')}>{Object.entries(TASK).map(([k, v]) => <option key={k} value={k}>{v.t}</option>)}</select> : <Pill tone={TASK[t.status]?.tone}>{TASK[t.status]?.t}</Pill>}</td></tr>
          ))}
        </Table>
      </Card>
      <div className="grid gap-5 md:grid-cols-2">
        <Card title="Check-ins">
          {(p.checkins || []).length === 0 ? <p className="text-sm text-slate-500">No check-ins yet.</p> : <ul className="divide-y divide-slate-100">{[...p.checkins].reverse().map((c: any) => <li key={c.id} className="py-2 text-sm"><strong>{dmy(c.date)}</strong> <Pill tone={c.status === 'IMPROVING' ? 'green' : c.status === 'WORSE' ? 'rose' : 'slate'}>{c.status === 'IMPROVING' ? 'Improving' : c.status === 'WORSE' ? 'Worse' : 'No change'}</Pill><div className="text-xs text-slate-600 mt-0.5">{c.note} · {c.by}</div></li>)}</ul>}
          {p.canManage && (
            <div className="mt-3 space-y-2"><Segmented size="sm" value={ci.status} onChange={(v) => setCi({ ...ci, status: v })} options={[{ value: 'IMPROVING', label: 'Improving' }, { value: 'NO_CHANGE', label: 'No change' }, { value: 'WORSE', label: 'Worse' }]} />
              <textarea aria-label="Check-in note" className={input} rows={2} value={ci.note} onChange={(e) => setCi({ ...ci, note: e.target.value })} placeholder="What was discussed" />
              <button className={btnGhost} disabled={busy || !ci.note.trim()} onClick={() => { act({ checkin: ci }, 'Check-in added'); setCi({ status: 'IMPROVING', note: '' }); }}>Add check-in</button></div>
          )}
        </Card>
        {p.canManage && (
          <Card title="End or extend">
            <Field label="Outcome"><textarea className={input} rows={2} value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="SLA at 96% for four weeks." /></Field>
            <div className="mt-3 flex flex-col gap-2">
              <button className={btnPrimary} disabled={busy} onClick={() => act({ close: 'PASSED', outcome }, 'Plan closed: passed')}>Passed: close plan</button>
              <button className={btnGhost} disabled={busy} onClick={() => act({ extendDays: 30 }, 'Extended by 30 days')}>Extend by 30 days</button>
              <button className={btnDanger} disabled={busy} onClick={() => act({ close: 'FAILED', outcome }, 'Plan closed: not improved')}>Not improved</button>
              <button className={btnGhost} disabled={busy} onClick={() => act({ close: 'CANCELLED', outcome }, 'Plan cancelled')}>Cancel plan</button>
            </div>
          </Card>
        )}
      </div>
      {note && <Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice>}
    </div>
  );
};

export const Pips: React.FC = () => {
  const { data, error, loading, reload } = useLoad(() => perf.get('pips'), []);
  const [sel, setSel] = useState('');
  const [adding, setAdding] = useState(false);
  if (!data) return <Loading error={error} loading={loading} />;
  const current = data.pips.find((p: any) => p.id === sel) || data.pips[0];
  return (
    <div className="space-y-5">
      <PageHead title="Improvement plans" subtitle="For someone who is struggling: a fixed-length plan with clear expectations, regular check-ins and an approval chain. It ends in pass, extend or exit.">
        {data.reports.length > 0 && <button className={btnPrimary} onClick={() => setAdding(true)}><Plus className="w-4 h-4" />Start a plan</button>}
      </PageHead>
      {adding ? <NewPip people={data.reports} onDone={() => { setAdding(false); reload(); }} /> : data.pips.length === 0 ? <Card><EmptyState icon={ShieldAlert} title="No improvement plans" text="Plans you raise, approve or are part of show here." /></Card> : (
        <div className="grid gap-5 lg:grid-cols-3">
          <Card className="!p-3">
            {data.pips.map((p: any) => (
              <button key={p.id} onClick={() => setSel(p.id)} className={`w-full flex items-center gap-3 rounded-xl p-3 text-left border ${current?.id === p.id ? 'bg-violet-50 border-violet-200' : 'border-transparent hover:bg-slate-50'}`}>
                <Avatar name={p.name} /><div className="min-w-0 flex-1"><div className="text-sm font-semibold truncate">{p.name}</div><div className="text-xs text-slate-500 truncate">{p.department} · {p.waitingOn || `${p.durationDays} days`}</div></div><Pill tone={STATUS[p.status]?.tone}>{STATUS[p.status]?.t}</Pill>
              </button>
            ))}
          </Card>
          <div className="lg:col-span-2">{current && <PipDetail p={current} reload={reload} />}</div>
        </div>
      )}
    </div>
  );
};
