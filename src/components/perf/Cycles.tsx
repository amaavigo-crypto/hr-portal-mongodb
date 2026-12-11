import React, { useState } from 'react';
import { ArrowLeft, Plus, Rocket, Trash2 } from 'lucide-react';
import { Card, ConfirmButton, EmptyState, Field, Notice, btnGhost, btnPrimary, input, useRunner } from '../leave/ui';
import { PageHead, Pill, dmy } from '../leave/kit';
import { Loading, useLoad } from '../common/loadUi';
import { Table, perf, quarterNow, useGo } from './kit';

const STATUS: Record<string, { t: string; tone: string }> = { DRAFT: { t: 'Setup pending', tone: 'amber' }, LAUNCHED: { t: 'In progress', tone: 'blue' }, CALIBRATION: { t: 'Calibration', tone: 'violet' }, FINALISED: { t: 'Ratings final', tone: 'green' }, RELEASED: { t: 'Released', tone: 'green' } };
const NEXT: Record<string, { to: string; label: string; hint: string }> = {
  LAUNCHED: { to: 'CALIBRATION', label: 'Move to calibration', hint: 'Do this when managers have submitted. HR can then adjust ratings.' },
  CALIBRATION: { to: 'FINALISED', label: 'Finalise ratings', hint: 'Locks ratings. Increments open after this.' },
  FINALISED: { to: 'RELEASED', label: 'Release to employees', hint: 'Employees are emailed and can see their result.' },
};
const quarterDates = (k: string) => { const y = k.slice(0, 4); const q = Number(k.slice(6)); const m3 = q * 3; const last = new Date(Date.UTC(Number(y), m3, 0)).getUTCDate(); return { from: `${y}-${String(m3 - 2).padStart(2, '0')}-01`, to: `${y}-${String(m3).padStart(2, '0')}-${last}` }; };

const Editor: React.FC<{ initial: any; departments: string[]; onDone: () => void }> = ({ initial, departments, onDone }) => {
  const [f, setF] = useState<any>(initial);
  const [matched, setMatched] = useState<number | null>(null);
  const { busy, note, run } = useRunner();
  const locked = f.status && f.status !== 'DRAFT';
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const total = Number(f.sections.goals) + Number(f.sections.competencies) + Number(f.sections.questions);
  const save = async () => { const r = await perf.post('cycle-save', { ...f, sections: { goals: Number(f.sections.goals), competencies: Number(f.sections.competencies), questions: Number(f.sections.questions) } }); setF(r.cycle); setMatched(r.matched); return r; };
  const steps = ['Cycle details', 'Reviewers', 'Review form', 'Employees'];
  return (
    <div className="space-y-5">
      <PageHead title={f.id ? f.name : 'New review cycle'} subtitle="Set it up in four steps, then launch. Everyone included gets an email and the form lands in their Reviews.">
        <button className={btnGhost} onClick={onDone}><ArrowLeft className="w-4 h-4" />All cycles</button>
      </PageHead>
      <ol className="flex flex-wrap gap-2">{steps.map((s, i) => <li key={s} className="flex flex-1 basis-40 items-center gap-2 rounded-xl bg-white border border-slate-200 px-3 py-2"><span className="w-6 h-6 rounded-full bg-[#6A3DE8] text-white text-xs font-bold inline-flex items-center justify-center">{i + 1}</span><span className="text-sm font-semibold">{s}</span></li>)}</ol>
      {locked && <Notice tone="info">This cycle has launched. Only the name and deadlines can still change.</Notice>}
      <Card title="1 · Cycle details">
        <div className="grid gap-3 md:grid-cols-4">
          <div className="md:col-span-2"><Field label="Name"><input className={input} value={f.name} onChange={(e) => set('name', e.target.value)} /></Field></div>
          <Field label="Frequency"><select className={input} disabled={locked} value={f.frequency} onChange={(e) => set('frequency', e.target.value)}><option value="QUARTERLY">Quarterly</option><option value="HALF_YEARLY">Half-yearly</option><option value="YEARLY">Yearly</option><option value="ADHOC">One-off</option></select></Field>
          <Field label="Goals from quarter"><input className={input} disabled={locked} value={f.goalTimeframe} onChange={(e) => set('goalTimeframe', e.target.value)} placeholder="2026-Q4" /></Field>
          <Field label="Period from"><input type="date" className={input} value={f.periodFrom} onChange={(e) => set('periodFrom', e.target.value)} /></Field>
          <Field label="Period to"><input type="date" className={input} value={f.periodTo} onChange={(e) => set('periodTo', e.target.value)} /></Field>
          <Field label="Self-review due"><input type="date" className={input} value={f.selfDue || ''} onChange={(e) => set('selfDue', e.target.value)} /></Field>
          <Field label="Manager review due"><input type="date" className={input} value={f.managerDue || ''} onChange={(e) => set('managerDue', e.target.value)} /></Field>
        </div>
      </Card>
      <Card title="2 · Who reviews?" subtitle="Self and manager are on by default. Add peers for a 360° view.">
        <div className="flex flex-wrap gap-2">
          {[['self', 'Self', true], ['manager', 'Reporting manager', false], ['peers', 'Peers (manager picks them)', true]].map(([k, l, can]) => (
            <label key={k as string} className={`flex flex-1 basis-48 items-center gap-2 rounded-xl border px-3 py-2.5 text-sm ${f.reviewers[k as string] ? 'border-violet-400 bg-violet-50' : 'border-slate-200'}`}>
              <input type="checkbox" disabled={locked || !can} checked={!!f.reviewers[k as string]} onChange={(e) => set('reviewers', { ...f.reviewers, [k as string]: e.target.checked })} /> {l}
            </label>
          ))}
        </div>
      </Card>
      <Card title="3 · Review form" className="border-2 border-violet-200">
        <div className="grid gap-3 md:grid-cols-3">
          {[['goals', 'Goals', 'Pulls in the quarter\'s goals; can auto-rate from progress'], ['competencies', 'Competencies', 'Behaviours rated 1–5'], ['questions', 'Questions', 'Written answers, one overall rating']].map(([k, l, d]) => (
            <Field key={k} label={`${l} weight (%)`} hint={d}><input className={input} inputMode="numeric" disabled={locked} value={f.sections[k]} onChange={(e) => set('sections', { ...f.sections, [k]: e.target.value })} /></Field>
          ))}
        </div>
        <div className="mt-2">{total === 100 ? <Pill tone="green">Total 100%</Pill> : <Pill tone="amber">Total {total}%: must be 100%</Pill>}</div>
        <div className="grid gap-4 mt-4 md:grid-cols-2">
          <Field label="Competencies (one per line)"><textarea className={input} rows={5} disabled={locked} value={(f.competencies || []).join('\n')} onChange={(e) => set('competencies', e.target.value.split('\n'))} /></Field>
          <Field label="Questions (one per line)"><textarea className={input} rows={5} disabled={locked} value={(f.questions || []).join('\n')} onChange={(e) => set('questions', e.target.value.split('\n'))} /></Field>
        </div>
        <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" disabled={locked} checked={f.autoRateGoals} onChange={(e) => set('autoRateGoals', e.target.checked)} /> Fill goal ratings from goal progress</label>
        {f.autoRateGoals && (
          <div className="mt-2 flex flex-wrap gap-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex-1 basis-28 rounded-lg border border-slate-200 p-2 text-center">
                <div className="text-xs text-slate-500">{i === 0 ? '0' : Number(f.progressMap[i - 1]) + 1}–{i === 4 ? 100 : (
                  <input aria-label={`Upper bound for rating ${i + 1}`} className="w-12 border-b border-slate-300 text-center" disabled={locked} value={f.progressMap[i]} onChange={(e) => set('progressMap', f.progressMap.map((x: any, j: number) => (j === i ? e.target.value : x)))} />
                )}%</div>
                <div className="text-sm font-bold">→ {i + 1}</div>
              </div>
            ))}
          </div>
        )}
      </Card>
      <Card title="4 · Employees">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Departments (none = everyone)"><select multiple className={`${input} h-28`} disabled={locked} value={f.include.departments} onChange={(e) => set('include', { ...f.include, departments: Array.from(e.target.selectedOptions).map((o) => o.value) })}>{departments.map((d) => <option key={d} value={d}>{d}</option>)}</select></Field>
          <Field label="Only people who joined before (optional)"><input type="date" className={input} disabled={locked} value={f.include.joinedBefore} onChange={(e) => set('include', { ...f.include, joinedBefore: e.target.value })} /></Field>
        </div>
        {matched !== null && <div className="mt-3 text-sm"><strong>{matched}</strong> people included.</div>}
        {note && <div className="mt-3"><Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice></div>}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button className={btnGhost} disabled={busy} onClick={() => run(async () => { await save(); }, 'Saved')}>Save</button>
          {!locked && <button className={btnPrimary} disabled={busy || total !== 100} onClick={() => run(async () => { const r = await save(); const l = await perf.post('cycle-launch', { id: r.cycle.id }); setF(l.cycle); if (l.noManager?.length) throw new Error(`Launched for ${l.created}. No manager set for: ${l.noManager.join(', ')}. HR can review them.`); }, 'Launched')}><Rocket className="w-4 h-4" />Launch</button>}
        </div>
      </Card>
    </div>
  );
};

export const Cycles: React.FC = () => {
  const go = useGo();
  const { data, error, loading, reload } = useLoad(() => perf.get('cycles'), []);
  const [edit, setEdit] = useState<any>(null);
  const { busy, note, run } = useRunner();
  if (!data) return <Loading error={error} loading={loading} />;
  if (edit) return <Editor initial={edit} departments={data.departments} onDone={() => { setEdit(null); reload(); }} />;
  const fresh = () => { const tf = quarterNow(); const d = quarterDates(tf); return { ...data.defaults, name: `${tf.replace('-', ' ')} review`, goalTimeframe: tf, periodFrom: d.from, periodTo: d.to, include: { departments: [], joinedBefore: '' } }; };
  return (
    <div className="space-y-5">
      <PageHead title="Review cycles" subtitle="HR sets up a review once per period, launches it, moves it through calibration and releases the results.">
        <button className={btnPrimary} onClick={() => setEdit(fresh())}><Plus className="w-4 h-4" />Create review cycle</button>
      </PageHead>
      <Card>
        <Table cols={['Cycle', 'Period', 'Progress', 'Status', '']} rows={data.cycles.length} empty={<EmptyState title="No review cycles yet" text="Create one to start reviews." />}>
          {data.cycles.map((c: any) => (
            <tr key={c.id}>
              <td className="px-3 py-3"><div className="font-semibold">{c.name}</div><div className="text-xs text-slate-500">{String(c.frequency || 'quarterly').replace('_', '-').toLowerCase()} · goals {c.goalTimeframe || '—'}</div></td>
              <td className="px-3 py-3 text-xs text-slate-600 whitespace-nowrap">{dmy(c.periodFrom)} – {dmy(c.periodTo)}</td>
              <td className="px-3 py-3 text-xs text-slate-600">{c.total ? `${c.selfDone}/${c.total} self · ${c.managerDone}/${c.total} manager` : '—'}</td>
              <td className="px-3 py-3"><Pill tone={STATUS[c.status]?.tone}>{STATUS[c.status]?.t}</Pill></td>
              <td className="px-3 py-3"><div className="flex flex-wrap justify-end gap-2">
                <button className={btnGhost} onClick={() => setEdit(c)}>{c.status === 'DRAFT' ? 'Continue setup' : 'Settings'}</button>
                {['CALIBRATION', 'FINALISED', 'RELEASED'].includes(c.status) && <button className={btnGhost} onClick={() => go.section(c.status === 'CALIBRATION' ? 'calibration' : 'increments')}>{c.status === 'CALIBRATION' ? 'Calibrate' : 'Increments'}</button>}
                {NEXT[c.status] && <button className={btnPrimary} title={NEXT[c.status].hint} disabled={busy} onClick={() => run(async () => {
                  try { await perf.post('cycle-status', { id: c.id, to: NEXT[c.status].to }); }
                  catch (e: any) { if (NEXT[c.status].to === 'FINALISED' && /not submitted/.test(e?.message || '') && window.confirm(`${e.message}\n\nFinalise anyway?`)) await perf.post('cycle-status', { id: c.id, to: 'FINALISED', force: true }); else throw e; }
                  reload();
                }, 'Done')}>{NEXT[c.status].label}</button>}
                {c.status === 'DRAFT' && <ConfirmButton question="Delete?" onConfirm={() => run(async () => { await perf.post('cycle-delete', { id: c.id }); reload(); }, 'Deleted')}><Trash2 className="w-4 h-4" /></ConfirmButton>}
              </div></td>
            </tr>
          ))}
        </Table>
        {note && <div className="mt-3"><Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice></div>}
      </Card>
      <Card title="How a cycle moves"><ol className="grid gap-2 text-sm text-slate-700 md:grid-cols-5">{['Setup → Launch', 'Self-reviews, then managers', 'Calibration: HR evens out ratings', 'Finalise: increments open', 'Release: employees see results'].map((s, i) => <li key={s} className="rounded-xl bg-slate-50 px-3 py-2"><span className="text-[10px] font-bold text-slate-500 block">STEP {i + 1}</span>{s}</li>)}</ol></Card>
    </div>
  );
};
