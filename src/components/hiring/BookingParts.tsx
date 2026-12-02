import React, { useState } from 'react';
import { X } from 'lucide-react';
import { Field, btnGhost, input } from '../leave/ui';
import { toNameCase } from '../../../shared/nameCase';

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
