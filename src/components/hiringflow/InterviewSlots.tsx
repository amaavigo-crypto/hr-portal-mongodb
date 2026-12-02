import React, { useState } from 'react';
import { pipelineService } from '../../services/pipelineService';
import { User } from '../../types';
import { Card, EmptyState, Field, Notice, btnDanger, btnGhost, btnPrimary, input, useRunner } from '../leave/ui';
import { Loading, Pill, useLoad } from '../common/loadUi';
import { OutsiderEditor, SlotEditor, slotText, type Outsider } from '../hiring/BookingParts';

const EMPTY = { id: '', designation: '', round: '', mode: 'Video', durationMinutes: '45', location: '', panel: [] as string[], outsiders: [] as Outsider[], guests: '', slots: [] as string[] };

/** Saved interviewers and free times per job and round. A flow step set to "Candidate picks it" sends these by itself. */
export const InterviewSlots: React.FC<{ users: User[] }> = ({ users }) => {
  const list = useLoad(() => pipelineService.slotPlans(), []);
  const google = useLoad(() => pipelineService.googleStatus(), []);
  const meet = useLoad(() => pipelineService.meetLink(), []);
  const savedLink: string = meet.data && !meet.data.automatic ? meet.data.link || '' : '';
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const { run, busy, note } = useRunner();
  const items: any[] = list.data?.items || [];
  const staff = users.filter((u) => u.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  const nameOf = (id: string) => staff.find((u) => u.id === id)?.name || 'someone no longer here';
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const edit = (p: any) => setForm({ id: p.id, designation: p.designation, round: p.round, mode: p.mode, durationMinutes: String(p.durationMinutes), location: p.location, panel: p.panelIds, outsiders: p.outsiders, guests: (p.guests || []).join(', '), slots: p.slots });
  const save = () => run(async () => {
    await pipelineService.slotPlanSave({ ...form, durationMinutes: Number(form!.durationMinutes), guests: form!.guests.split(/[,;\s]+/).filter(Boolean) });
    setForm(null); await list.reload();
  }, 'Slots saved. Applicants who were waiting for them have been sent their booking link.');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-sm text-slate-600">Save who interviews and when they are free, for each job and round. A flow's interview step set to "Candidate picks it" uses the slots with the same round name. New times also appear on links already sent.</p>
        {!form && <button type="button" className={btnPrimary} onClick={() => setForm({ ...EMPTY })}>Add interview slots</button>}
      </div>
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <Loading error={list.error} loading={list.loading && !list.data} />
      {form && (
        <Card title={form.id ? 'Edit interview slots' : 'New interview slots'}>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Job title (leave empty for any job)" hint="Must match the job title on the candidate."><input className={input} value={form.designation} maxLength={120} onChange={(e) => set({ designation: e.target.value })} /></Field>
            <Field label="Round name" hint="Must match the round name in the flow step."><input className={input} value={form.round} maxLength={60} placeholder="For example: Technical round" onChange={(e) => set({ round: e.target.value })} /></Field>
            <Field label="Mode"><select className={input} value={form.mode} onChange={(e) => set({ mode: e.target.value })}><option>Video</option><option>Phone</option><option>In person</option></select></Field>
            <Field label="Minutes"><input className={input} type="number" min={10} max={480} value={form.durationMinutes} onChange={(e) => set({ durationMinutes: e.target.value })} /></Field>
            <div className="md:col-span-2"><Field label={form.mode === 'Video' ? (google.data?.connected ? 'Meeting link (leave empty to create a Google Meet for each booking)' : savedLink ? 'Meeting link (leave empty to use the saved link)' : 'Meeting link') : 'Phone note or address'} hint={form.mode !== 'Video' ? undefined : savedLink ? `Empty means the company's saved link at the time of booking (now ${savedLink}). Times that would put two interviews in that room are hidden from candidates.` : google.data && !google.data.connected ? 'Google Calendar is not connected. Paste a link, unless Teams is set up on the server. A link pasted here is the same for every booking.' : undefined}><input className={input} value={form.location} maxLength={300} onChange={(e) => set({ location: e.target.value })} /></Field></div>
            <div className="md:col-span-2"><Field label="Interviewers (hold Ctrl or Cmd to pick several)"><select multiple className={`${input} h-28`} value={form.panel} onChange={(e) => set({ panel: Array.from(e.target.selectedOptions).map((o) => o.value) })}>{staff.map((u) => <option key={u.id} value={u.id}>{u.name}{u.departmentName ? ` - ${u.departmentName}` : ''}</option>)}</select></Field></div>
            <div className="md:col-span-2"><OutsiderEditor value={form.outsiders} onChange={(outsiders) => set({ outsiders })} /></div>
            <div className="md:col-span-2"><Field label="Other people to invite (optional, email addresses separated by commas)"><input className={input} value={form.guests} onChange={(e) => set({ guests: e.target.value })} /></Field></div>
            <div className="md:col-span-2"><SlotEditor slots={form.slots} onChange={(slots) => set({ slots })} /></div>
          </div>
          <div className="mt-3 flex gap-2">
            <button type="button" className={btnPrimary} disabled={busy || !form.round.trim() || !form.slots.length || (!form.panel.length && !form.outsiders.length)} onClick={save}>Save slots</button>
            <button type="button" className={btnGhost} onClick={() => setForm(null)}>Cancel</button>
          </div>
        </Card>
      )}
      {!list.loading && !items.length && !form && <EmptyState title="No interview slots yet" text="Add them when candidates should pick their own interview time." />}
      {items.map((p) => (
        <Card key={p.id} title={`${p.round}: ${p.designation || 'any job'}`} subtitle={`${p.mode}, ${p.durationMinutes} minutes - ${[...p.panelIds.map(nameOf), ...p.outsiders.map((o: any) => `${o.name || o.email} (outside)`)].join(', ')}`}
          right={<Pill tone={p.freeCount ? 'green' : 'amber'}>{p.freeCount ? `${p.freeCount} free` : 'no free times'}</Pill>}>
          {p.panelProblem && <Notice tone="warn">{p.panelProblem}</Notice>}
          <p className="text-xs text-slate-600">{p.slots.length ? p.slots.map(slotText).join('  |  ') : 'All the saved times have passed.'}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className={btnGhost} onClick={() => edit(p)}>Edit</button>
            <button type="button" className={btnDanger} disabled={busy} onClick={() => { if (window.confirm('Delete these slots? Booking links that use them will show no free times.')) run(async () => { await pipelineService.slotPlanDelete(p.id); await list.reload(); }, 'Deleted.'); }}>Delete</button>
          </div>
        </Card>
      ))}
    </div>
  );
};
