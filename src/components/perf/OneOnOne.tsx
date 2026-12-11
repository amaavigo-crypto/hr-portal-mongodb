import React, { useEffect, useState } from 'react';
import { CalendarPlus, Check, Plus, Trash2, Users } from 'lucide-react';
import { Card, EmptyState, Field, Notice, btnGhost, btnPrimary, input, useRunner } from '../leave/ui';
import { PageHead, Pill, dmy } from '../leave/kit';
import { Loading, useLoad } from '../common/loadUi';
import { Avatar, perf } from './kit';

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

const Schedule: React.FC<{ people: { uid: string; name: string }[]; onDone: () => void }> = ({ people, onDone }) => {
  const [f, setF] = useState({ withUid: people[0]?.uid || '', date: today(), time: '11:00', recurrence: 'WEEKLY', link: '' });
  const { busy, note, run } = useRunner();
  return (
    <Card title="Schedule a 1:1">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="With"><select className={input} value={f.withUid} onChange={(e) => setF({ ...f, withUid: e.target.value })}>{people.map((p) => <option key={p.uid} value={p.uid}>{p.name}</option>)}</select></Field>
        <Field label="Repeats"><select className={input} value={f.recurrence} onChange={(e) => setF({ ...f, recurrence: e.target.value })}><option value="WEEKLY">Weekly</option><option value="FORTNIGHTLY">Every 2 weeks</option><option value="MONTHLY">Monthly</option><option value="NONE">Once</option></select></Field>
        <Field label="Date"><input type="date" className={input} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Time"><input type="time" className={input} value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></Field>
        <div className="sm:col-span-2"><Field label="Meeting link (optional)"><input className={input} value={f.link} onChange={(e) => setF({ ...f, link: e.target.value })} placeholder="https://meet.google.com/…" /></Field></div>
      </div>
      {note && <div className="mt-3"><Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice></div>}
      <div className="mt-3 flex gap-2"><button className={btnPrimary} disabled={busy || !f.withUid} onClick={() => run(async () => { await perf.post('meeting-save', f); onDone(); }, '1:1 booked')}>Book 1:1</button><button className={btnGhost} onClick={onDone}>Cancel</button></div>
    </Card>
  );
};

const Meeting: React.FC<{ m: any; me: string; onSaved: () => void }> = ({ m, onSaved }) => {
  const [d, setD] = useState<any>(m);
  const [newPoint, setNewPoint] = useState('');
  const [newAction, setNewAction] = useState({ text: '', ownerUid: m.employeeUid, due: '' });
  const { busy, note, run } = useRunner();
  useEffect(() => setD(m), [m]);
  const save = (patch: any, msg?: string) => run(async () => { await perf.post('meeting-save', { id: m.id, ...patch }); onSaved(); }, msg);
  const done = m.status === 'DONE';
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-bold">{m.otherName} · {m.recurrence === 'NONE' ? 'one-off' : String(m.recurrence || 'weekly').toLowerCase()} 1:1</h2><div className="text-sm text-slate-500">{dmy(m.date)}, {m.time}{m.link ? <> · <a className="text-violet-700 underline" href={m.link} target="_blank" rel="noreferrer">Join</a></> : null}</div></div>
          <div className="flex gap-2">{done ? <Pill tone="green">Done</Pill> : <button className={btnPrimary} disabled={busy} onClick={() => save({ status: 'DONE' }, m.recurrence !== 'NONE' ? 'Marked done. Next 1:1 booked.' : 'Marked done')}><Check className="w-4 h-4" />Mark done</button>}</div>
        </div>
      </Card>
      <Card title="Talking points" subtitle="Both of you can add points before the meeting.">
        <ul className="divide-y divide-slate-100">
          {(d.agenda || []).map((a: any, i: number) => (
            <li key={a.id} className="flex items-center gap-2 py-2">
              <input type="checkbox" aria-label={`Discussed: ${a.text}`} checked={!!a.done} onChange={(e) => { const agenda = d.agenda.map((x: any, j: number) => (j === i ? { ...x, done: e.target.checked } : x)); setD({ ...d, agenda }); save({ agenda }); }} />
              <span className={`flex-1 text-sm ${a.done ? 'line-through text-slate-400' : ''}`}>{a.text} <span className="text-xs text-slate-400">· {a.by}</span></span>
              <button aria-label="Remove" className="p-1 text-slate-400 hover:text-rose-600" onClick={() => { const agenda = d.agenda.filter((_: any, j: number) => j !== i); setD({ ...d, agenda }); save({ agenda }); }}><Trash2 className="w-4 h-4" /></button>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex gap-2"><input aria-label="New talking point" className={input} value={newPoint} onChange={(e) => setNewPoint(e.target.value)} placeholder="Add a talking point" />
          <button className={btnGhost} disabled={!newPoint.trim()} onClick={() => { const agenda = [...(d.agenda || []), { text: newPoint.trim(), done: false }]; setNewPoint(''); save({ agenda }); }}><Plus className="w-4 h-4" />Add</button></div>
      </Card>
      <div className="grid gap-5 md:grid-cols-2">
        <Card title="Shared notes" subtitle="Both of you see these."><textarea className={input} rows={6} value={d.sharedNotes || ''} onChange={(e) => setD({ ...d, sharedNotes: e.target.value })} onBlur={() => d.sharedNotes !== m.sharedNotes && save({ sharedNotes: d.sharedNotes })} /></Card>
        <Card title="My private notes" subtitle="Only you see these."><textarea className={input} rows={6} value={d.myNotes || ''} onChange={(e) => setD({ ...d, myNotes: e.target.value })} onBlur={() => d.myNotes !== m.myNotes && save({ myNotes: d.myNotes })} /></Card>
      </div>
      <Card title="Action items" subtitle="Open items carry over to the next 1:1.">
        <ul className="divide-y divide-slate-100">
          {(d.actions || []).map((a: any, i: number) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 py-2">
              <input type="checkbox" aria-label={`Done: ${a.text}`} checked={!!a.done} onChange={(e) => { const actions = d.actions.map((x: any, j: number) => (j === i ? { ...x, done: e.target.checked } : x)); setD({ ...d, actions }); save({ actions }); }} />
              <span className={`flex-1 text-sm ${a.done ? 'line-through text-slate-400' : ''}`}>{a.text}</span>
              <span className="text-xs text-slate-500">{a.ownerUid === m.managerUid ? m.managerName : m.employeeName}{a.due ? ` · ${dmy(a.due)}` : ''}</span>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex flex-wrap gap-2">
          <input aria-label="New action item" className={`${input} flex-[3_1_200px]`} value={newAction.text} onChange={(e) => setNewAction({ ...newAction, text: e.target.value })} placeholder="Add an action item" />
          <select aria-label="Owner" className={`${input} flex-[1_1_120px]`} value={newAction.ownerUid} onChange={(e) => setNewAction({ ...newAction, ownerUid: e.target.value })}><option value={m.employeeUid}>{m.employeeName}</option><option value={m.managerUid}>{m.managerName}</option></select>
          <input aria-label="Due" type="date" className={`${input} flex-[1_1_120px]`} value={newAction.due} onChange={(e) => setNewAction({ ...newAction, due: e.target.value })} />
          <button className={btnGhost} disabled={!newAction.text.trim()} onClick={() => { const actions = [...(d.actions || []), { ...newAction, text: newAction.text.trim(), done: false }]; setNewAction({ text: '', ownerUid: m.employeeUid, due: '' }); save({ actions }); }}><Plus className="w-4 h-4" />Add</button>
        </div>
      </Card>
      {note && <Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice>}
    </div>
  );
};

export const OneOnOne: React.FC = () => {
  const { data, error, loading, reload } = useLoad(() => perf.get('meetings'), []);
  const [sel, setSel] = useState('');
  const [booking, setBooking] = useState(false);
  if (!data) return <Loading error={error} loading={loading} />;
  const people = [...data.reports, ...(data.manager ? [data.manager] : [])];
  const all = [...data.upcoming, ...data.past];
  const current = all.find((m: any) => m.id === sel) || data.upcoming[0] || data.past[0];
  const row = (m: any) => (
    <button key={m.id} onClick={() => { setSel(m.id); setBooking(false); }} className={`w-full flex items-center gap-3 rounded-xl p-3 text-left border ${current?.id === m.id ? 'bg-violet-50 border-violet-200' : 'border-transparent hover:bg-slate-50'}`}>
      <Avatar name={m.otherName} /><div className="min-w-0 flex-1"><div className="text-sm font-semibold truncate">{m.otherName}</div><div className="text-xs text-slate-500">{dmy(m.date)} · {m.time}</div></div>{m.status === 'DONE' ? <Pill>Done</Pill> : <Pill tone="blue">Upcoming</Pill>}
    </button>
  );
  return (
    <div className="space-y-5">
      <PageHead title="1:1 meetings" subtitle="A regular chat between manager and report. Agenda, notes and action items are saved, so reviews have a record of every conversation.">
        {people.length > 0 && <button className={btnPrimary} onClick={() => setBooking(true)}><CalendarPlus className="w-4 h-4" />Schedule 1:1</button>}
      </PageHead>
      {people.length === 0 && all.length === 0 ? <Card><EmptyState icon={Users} title="No 1:1s" text="1:1s are between you and your manager or the people who report to you. No manager is set for you yet." /></Card> : (
        <div className="grid gap-5 lg:grid-cols-3">
          <Card className="lg:col-span-1 !p-3">
            <div className="px-2 pb-1 text-xs font-bold uppercase text-slate-500">Upcoming</div>
            {data.upcoming.length ? data.upcoming.map(row) : <p className="px-2 pb-2 text-sm text-slate-500">None booked.</p>}
            {data.past.length > 0 && <div className="px-2 pt-3 pb-1 text-xs font-bold uppercase text-slate-500">Past</div>}
            {data.past.map(row)}
          </Card>
          <div className="lg:col-span-2">
            {booking ? <Schedule people={people} onDone={() => { setBooking(false); reload(); }} /> : current ? <Meeting m={current} me="" onSaved={reload} /> : <Card><EmptyState icon={Users} title="Book your first 1:1" /></Card>}
          </div>
        </div>
      )}
    </div>
  );
};
