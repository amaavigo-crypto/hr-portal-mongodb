import React, { useState } from 'react';
import { X } from 'lucide-react';
import { Field, btnGhost, input } from '../leave/ui';
import { toNameCase } from '../../../shared/nameCase';
import { generateSlots } from '../../../shared/slotGen';

export const slotText = (iso: string) => new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Times a candidate can choose from, added one by one in the viewer's own time zone. */
export const SlotEditor: React.FC<{ slots: string[]; onChange: (slots: string[]) => void }> = ({ slots, onChange }) => {
  const [value, setValue] = useState('');
  const add = () => {
    const t = new Date(value).getTime();
    if (!Number.isFinite(t) || t <= Date.now()) return;
    onChange([...new Set([...slots, new Date(t).toISOString()])].sort());
    setValue('');
  };
  return (
    <div className="space-y-2">
      <div className="flex items-end gap-2">
        <div className="flex-1"><Field label="Add a time the interviewers are free (your time)"><input className={input} type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} /></Field></div>
        <button type="button" className={btnGhost} disabled={!value || new Date(value).getTime() <= Date.now()} onClick={add}>Add time</button>
      </div>
      <SlotGenerator onAdd={(more) => onChange([...new Set([...slots, ...more])].sort())} />
      {slots.length === 0 ? <p className="text-[11px] text-slate-500">No times added yet. The app does not read calendars, so add only times the interviewers are free.</p> : (
        <ul className="flex flex-wrap gap-1.5">
          {slots.map((s) => (
            <li key={s} className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white py-1 pl-3 pr-1 text-xs text-slate-700">
              {slotText(s)}
              <button type="button" aria-label={`Remove ${slotText(s)}`} className="cursor-pointer rounded-full p-0.5 hover:bg-slate-100" onClick={() => onChange(slots.filter((x) => x !== s))}><X className="h-3.5 w-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const pad = (n: number) => String(n).padStart(2, '0');
const tomorrow = () => { const d = new Date(Date.now() + 86400000); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/** Adds many back-to-back times at once: a date (or a few days), a start, an end and a length. */
const SlotGenerator: React.FC<{ onAdd: (iso: string[]) => void }> = ({ onAdd }) => {
  const [g, setG] = useState({ date: tomorrow(), days: '1', from: '13:00', to: '16:00', minutes: '60', weekdays: true });
  const [msg, setMsg] = useState('');
  const dates = () => {
    const out: string[] = [];
    const [y, m, d] = g.date.split('-').map(Number);
    if (!y || !m || !d) return out;
    for (let i = 0; out.length < Math.min(14, Math.max(1, Number(g.days) || 1)) && i < 30; i++) {
      const day = new Date(y, m - 1, d + i);
      if (g.weekdays && Number(g.days) > 1 && (day.getDay() === 0 || day.getDay() === 6)) continue;
      out.push(`${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`);
    }
    return out;
  };
  const preview = generateSlots({ dates: dates(), from: g.from, to: g.to, minutes: Number(g.minutes) });
  return (
    <details className="rounded-lg border border-slate-200 bg-slate-50 p-3 [&_summary::-webkit-details-marker]:hidden">
      <summary className="cursor-pointer text-xs font-semibold text-[#3F3393]">Add several times at once</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-5">
        <Field label="From date"><input className={input} type="date" value={g.date} onChange={(e) => setG({ ...g, date: e.target.value })} /></Field>
        <Field label="Days"><input className={input} type="number" min={1} max={14} value={g.days} onChange={(e) => setG({ ...g, days: e.target.value })} /></Field>
        <Field label="Start"><input className={input} type="time" value={g.from} onChange={(e) => setG({ ...g, from: e.target.value })} /></Field>
        <Field label="End"><input className={input} type="time" value={g.to} onChange={(e) => setG({ ...g, to: e.target.value })} /></Field>
        <Field label="Each (minutes)"><select className={input} value={g.minutes} onChange={(e) => setG({ ...g, minutes: e.target.value })}>{['15', '20', '30', '45', '60', '90', '120'].map((x) => <option key={x}>{x}</option>)}</select></Field>
      </div>
      {Number(g.days) > 1 && <label className="mt-2 flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={g.weekdays} onChange={(e) => setG({ ...g, weekdays: e.target.checked })} /> Skip Saturdays and Sundays</label>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className={btnGhost} disabled={!preview.length} onClick={() => { onAdd(preview); setMsg(`Added ${preview.length} time${preview.length === 1 ? '' : 's'}.`); }}>Add {preview.length || ''} time{preview.length === 1 ? '' : 's'}</button>
        <span className="text-[11px] text-slate-500">{preview.length ? `${preview.slice(0, 4).map(slotText).join(', ')}${preview.length > 4 ? ` and ${preview.length - 4} more` : ''}` : 'Pick an end after the start, in the future.'}</span>
        {msg && <span className="text-[11px] text-emerald-700">{msg}</span>}
      </div>
    </details>
  );
};

export interface Outsider { name: string; email: string }

/** Interviewers who do not sign in to the app. Each gets a private feedback link by email. */
export const OutsiderEditor: React.FC<{ value: Outsider[]; onChange: (v: Outsider[]) => void }> = ({ value, onChange }) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const add = () => { onChange([...value.filter((v) => v.email !== email.trim().toLowerCase()), { name: name.trim(), email: email.trim().toLowerCase() }]); setName(''); setEmail(''); };
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-slate-600">Outside interviewers (no login, optional)</p>
      {value.map((o) => (
        <div key={o.email} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-700">
          <span>{o.name || o.email.split('@')[0]} <span className="text-slate-500">{o.email}</span></span>
          <button type="button" aria-label={`Remove ${o.email}`} className="cursor-pointer rounded p-0.5 hover:bg-slate-100" onClick={() => onChange(value.filter((x) => x.email !== o.email))}><X className="h-3.5 w-3.5" /></button>
        </div>
      ))}
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <input className={input} aria-label="Outside interviewer name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setName(toNameCase(name))} />
        <input className={input} aria-label="Outside interviewer email" type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button type="button" className={btnGhost} disabled={!valid} onClick={add}>Add</button>
      </div>
      <p className="text-[11px] text-slate-500">Each one gets a private feedback link by email, for this interview only. It stops working 7 days after the interview. They see the job details and their own form, not the resume or other people's feedback.</p>
    </div>
  );
};
