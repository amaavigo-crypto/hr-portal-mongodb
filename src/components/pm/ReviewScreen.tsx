import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, AlertTriangle, Sparkles, Check } from 'lucide-react';
import { pmService } from '../../services/pmService';
import { Loading, useLoad } from '../common/loadUi';
import { Card, Field, Notice, btnDanger, btnGhost, btnPrimary, input, todayIst, useRunner } from '../leave/ui';
import { GuardedButton, Intro, Note, RatingPick, ResultNote, SopPick, StatusChip, ratingText, score, when } from './common';
import { EXAMPLE_RATINGS, MIN_EXAMPLE, SOP_WORDS, needsExample, scoreReview, type SopResult } from '../../../shared/pmEngine';

/** Four steps people recognise. HR only opens a review in step 3 when something is flagged or it needs approval. */
const STEPS = [
  { key: 'SELF', label: 'Self-review', who: 'Employee' },
  { key: 'MANAGER', label: 'Manager review', who: 'Manager, after talking it through' },
  { key: 'HR', label: 'HR check', who: 'HR approves; flagged ones first' },
  { key: 'RESULT', label: 'Result', who: 'Employee agrees or disagrees' },
];
const stepIndex = (s: string) => ({ SELF: 0, MANAGER: 1, HR: 2, APPROVED: 2, PUBLISHED: 3, DISPUTED: 3, ACKNOWLEDGED: 4, RESOLVED: 4 } as Record<string, number>)[s] ?? 0;

/** One screen for every step of a review. It shows only what this person may do now; everything else is read-only. */
export const ReviewScreen: React.FC<{ id: string; back: () => void }> = ({ id, back }) => {
  const { data, error, loading, reload } = useLoad(() => pmService.get('review', { id }), [id]);
  if (!data) return <div><button className={`${btnGhost} mb-3`} onClick={back}><ArrowLeft className="w-4 h-4" />Back</button><Loading error={error} loading={loading} /></div>;
  const rv = data.review; const can = data.can;
  const cur = stepIndex(rv.status);
  return (
    <div className="space-y-4">
      <button className={btnGhost} onClick={back}><ArrowLeft className="w-4 h-4" />Back</button>
      <Intro title={`${rv.name} · ${rv.cycleName}`} what={`${rv.snap?.designation || ''}${rv.snap?.department ? ` · ${rv.snap.department}` : ''}${rv.managerName ? ` · Manager: ${rv.managerName}` : ''}`} />
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip status={rv.status} kind="review" />
        {['SELF', 'MANAGER', 'HR'].includes(rv.status) && <span className="text-xs text-slate-500">Self-review due {rv.selfDue} · manager due {rv.managerDue} · HR due {rv.hrDue}</span>}
        {rv.amended && <span className="text-xs font-bold text-amber-700">Amended ({rv.amendments.length})</span>}
      </div>
      {!['ON_HOLD', 'DEFERRED'].includes(rv.status) && (
        <ol className="grid grid-cols-2 md:grid-cols-4 gap-2" aria-label="Progress">{STEPS.map((s, i) => (
          <li key={s.key} aria-current={i === cur ? 'step' : undefined} className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border-2 ${i === cur ? 'border-[#FA7014] bg-orange-50' : 'border-slate-200 bg-white'}`}>
            <span className={`w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-xs font-bold ${i < cur ? 'bg-emerald-600 text-white' : i === cur ? 'bg-[#FA7014] text-white' : 'bg-slate-100 text-slate-500'}`}>{i < cur ? <Check className="w-4 h-4" /> : i + 1}</span>
            <span className="min-w-0"><span className="block text-sm font-bold text-slate-900">{s.label}</span><span className="block text-[11px] text-slate-500">{s.who}</span></span>
          </li>
        ))}</ol>
      )}
      {rv.status === 'ON_HOLD' && <Notice tone="warn">This review is waiting for approved targets. It starts by itself once they are approved.</Notice>}
      {rv.status === 'DEFERRED' && <Notice tone="info">Paused: {rv.deferReason}</Notice>}
      {rv.leaveDays > 0 && !['ON_HOLD'].includes(rv.status) && <p className="text-xs text-slate-500">Context only (never a rating): {rv.leaveDays} day(s) of approved leave in this quarter.</p>}
      {rv.hrReturnNote && rv.status === 'MANAGER' && <Notice tone="warn">HR asked for a change: "{rv.hrReturnNote}"</Notice>}

      {can.self ? <SelfForm rv={rv} evidence={data.evidence} reload={reload} />
        : can.manager ? <ManagerForm rv={rv} evidence={data.evidence} checkins={data.checkins} canAi={can.aiDraft} reload={reload} />
        : rv.snap && <ReadOnly rv={rv} evidence={data.evidence} />}

      <Actions rv={rv} can={can} reload={reload} back={back} />
      {data.history?.length > 0 && (
        <Card title="History" subtitle="Every step is recorded and cannot be changed.">
          <ul className="text-xs text-slate-600 space-y-0.5">{data.history.map((h: any, i: number) => <li key={i}><span className="text-slate-400">{when(h.at)}</span> · {h.action.replace(/_/g, ' ').toLowerCase()} · {h.actor}{h.detail ? ` · ${h.detail}` : ''}</li>)}</ul>
        </Card>
      )}
    </div>
  );
};

const workFor = (evidence: any[], kpiId: string) => evidence.filter((e) => e.kpiId === kpiId);
const WorkList: React.FC<{ items: any[] }> = ({ items }) => items.length === 0 ? <p className="text-[11px] text-slate-400">No recorded work for this KPI.</p> : (
  <ul className="text-[11px] text-slate-600 mt-1 space-y-0.5">{items.slice(0, 6).map((e) => <li key={e.id}>{e.date} · {e.title}{e.status === 'PENDING' ? ' (not verified yet)' : ''}</li>)}{items.length > 6 && <li>…and {items.length - 6} more</li>}</ul>
);

const SelfForm: React.FC<{ rv: any; evidence: any[]; reload: () => void }> = ({ rv, evidence, reload }) => {
  const [f, setF] = useState(() => ({ kpis: { ...(rv.self?.kpis || {}) }, comps: { ...(rv.self?.comps || {}) }, achievements: rv.self?.achievements || '', improve: rv.self?.improve || '', training: rv.self?.training || '' }));
  const { busy, note, run } = useRunner();
  const missing = [...rv.snap.kpis.filter((k: any) => !f.kpis[k.id]).map((k: any) => `a rating for "${k.kpi}"`), ...rv.snap.comps.filter((x: any) => !f.comps[x.id]).map((x: any) => `a rating for "${x.name}"`), ...(f.achievements.trim().length < 10 ? ['a few words about what you achieved'] : [])];
  const save = (submit: boolean) => run(async () => { await pmService.post('review-self', { id: rv.id, ...f, submit }); await reload(); }, submit ? 'Sent to your manager.' : 'Saved. You can finish later.');
  return (
    <>
      <Card title="1. My results (KPIs)" subtitle="Pick 1–5 for each, or 'Not observed' if there is nothing to show. Hover a number to see what it means.">
        {rv.snap.kpis.map((k: any) => (
          <div key={k.id} className="border-t border-slate-100 py-3 first:border-t-0">
            <div className="text-sm"><b>{k.kpi}</b> <span className="text-xs text-slate-500">· target: {k.target} · weight {k.weight}%</span></div>
            <WorkList items={workFor(evidence, k.id)} />
            <div className="mt-2"><RatingPick label={k.kpi} value={f.kpis[k.id]} onChange={(v) => setF({ ...f, kpis: { ...f.kpis, [k.id]: v } })} /></div>
          </div>
        ))}
      </Card>
      <Card title="2. How I work (behaviours)">
        {rv.snap.comps.map((x: any) => (
          <div key={x.id} className="border-t border-slate-100 py-2 first:border-t-0">
            <div className="text-sm"><b>{x.name}</b>{x.standard && <span className="text-xs text-slate-500"> · {x.standard}</span>}</div>
            <div className="mt-1.5"><RatingPick label={x.name} value={f.comps[x.id]} onChange={(v) => setF({ ...f, comps: { ...f.comps, [x.id]: v } })} /></div>
          </div>
        ))}
      </Card>
      <Card title="3. In my own words">
        <Note label="What I achieved this quarter" value={f.achievements} onChange={(v) => setF({ ...f, achievements: v })} />
        <Note label="What I want to improve" rows={2} value={f.improve} onChange={(v) => setF({ ...f, improve: v })} />
        <Note label="Training or support I need (one per line)" rows={2} value={f.training} onChange={(v) => setF({ ...f, training: v })} />
        <ResultNote note={note} />
        <div className="flex gap-2 items-start"><GuardedButton busy={busy} missing={missing} onClick={() => save(true)}>Send to my manager</GuardedButton><button className={btnGhost} disabled={busy} onClick={() => save(false)}>Save for later</button></div>
      </Card>
    </>
  );
};

const ManagerForm: React.FC<{ rv: any; evidence: any[]; checkins: any[]; canAi: boolean; reload: () => void }> = ({ rv, evidence, checkins, canAi, reload }) => {
  const m = rv.manager || {};
  const [f, setF] = useState(() => ({ kpis: { ...(m.kpis || {}) }, comps: { ...(m.comps || {}) }, compNotes: { ...(m.compNotes || {}) } as Record<string, string>, sops: { ...(m.sops || {}) } as Record<string, SopResult>, strengths: m.strengths || '', improve: m.improve || '', training: m.training || '', comment: m.comment || '', discussedOn: m.discussedOn || '' }));
  const { busy, note, run } = useRunner();
  const [aiNote, setAiNote] = useState('');
  const live = useMemo(() => scoreReview({
    kpis: rv.snap.kpis.map((k: any) => ({ id: k.id, weight: k.weight, rating: f.kpis[k.id] })),
    comps: rv.snap.comps.map((x: any) => ({ id: x.id, rating: f.comps[x.id] })),
    sops: rv.snap.sops.map((x: any) => ({ id: x.id, critical: x.critical, result: f.sops[x.id] })),
  }, rv.snap.weights), [f, rv]);
  const noExample = needsExample(rv.snap.comps, f.comps, f.compNotes);
  const missing = [
    ...rv.snap.kpis.filter((k: any) => !f.kpis[k.id]).map((k: any) => `a rating for "${k.kpi}"`),
    ...rv.snap.comps.filter((x: any) => !f.comps[x.id]).map((x: any) => `a rating for "${x.name}"`),
    ...noExample.map((n) => `an example for "${n}"`),
    ...rv.snap.sops.filter((x: any) => !f.sops[x.id]).map((x: any) => `an answer for SOP "${x.title}"`),
    ...live.blocking,
    ...(!f.discussedOn ? ['you enter the date you discussed it with them'] : []),
    ...(f.comment.trim().length < 10 ? ['an overall comment'] : []),
  ];
  const save = (submit: boolean) => run(async () => { await pmService.post('review-manager', { id: rv.id, ...f, submit }); await reload(); }, submit ? 'Sent to HR.' : 'Saved.');
  const draft = () => run(async () => { const r = await pmService.post('ai-draft', { id: rv.id }); setF((x) => ({ ...x, strengths: x.strengths || r.draft.strengths, improve: x.improve || r.draft.improve, training: x.training || r.draft.training })); setAiNote(r.note || ''); });
  const self = rv.self || {};
  const used = live.used || rv.snap.weights;
  const bars: [string, number | null, number][] = [['Results', live.results, used.results], ['Behaviour', live.behaviour, used.behaviour], ['SOPs', live.sop, used.sop]];
  return (
    <div className="grid lg:grid-cols-3 gap-4 items-start">
      <div className="lg:col-span-2 space-y-4 min-w-0">
        {rv.selfSkipped && <Notice tone="info">{rv.name} did not do the self-review by {rv.selfDue}. You can continue without it.</Notice>}
        <Card title={`1. What they delivered · ${rv.snap.weights.results}%`} subtitle="Their own rating is in grey. Recorded work for the quarter is under each KPI. Rate against the agreed target.">
          {rv.snap.kpis.map((k: any) => (
            <div key={k.id} className="border-t border-slate-100 py-3 first:border-t-0">
              <div className="text-sm"><b>{k.kpi}</b> <span className="text-xs text-slate-500">· target: {k.target} · weight {k.weight}%</span></div>
              <div className="text-xs text-slate-500">They said: {ratingText(self.kpis?.[k.id])}</div>
              <WorkList items={workFor(evidence, k.id)} />
              <div className="mt-2"><RatingPick label={k.kpi} value={f.kpis[k.id]} onChange={(v) => setF({ ...f, kpis: { ...f.kpis, [k.id]: v } })} /></div>
            </div>
          ))}
        </Card>
        <Card title={`2. How they worked · ${rv.snap.weights.behaviour}%`} subtitle="Rate what you observed at work, never personality, motives or private life. A 1, 2 or 5 needs an example you saw.">
          {rv.snap.comps.map((x: any) => {
            const v = f.comps[x.id];
            const needs = EXAMPLE_RATINGS.includes(v as number);
            const short = needs && (f.compNotes[x.id] || '').trim().length < MIN_EXAMPLE;
            return (
              <div key={x.id} className="border-t border-slate-100 py-2.5 first:border-t-0">
                <div className="text-sm"><b>{x.name}</b>{x.standard && <span className="text-xs text-slate-500"> · {x.standard}</span>} <span className="text-xs text-slate-400">· they said: {ratingText(self.comps?.[x.id])}</span></div>
                <div className="mt-1.5"><RatingPick label={x.name} value={v} onChange={(nv) => setF({ ...f, comps: { ...f.comps, [x.id]: nv } })} /></div>
                {needs && (
                  <div className="mt-2">
                    <input className={input} aria-label={`Example for ${x.name}`} value={f.compNotes[x.id] || ''} placeholder="What did you see? e.g. Flagged the delayed client approval two days early" onChange={(e) => setF({ ...f, compNotes: { ...f.compNotes, [x.id]: e.target.value } })} />
                    {short && <p className="text-[11px] text-amber-700 mt-1">A {v} needs a short example you saw at work.</p>}
                  </div>
                )}
              </div>
            );
          })}
        </Card>
        <Card title={`3. How they followed process · ${rv.snap.weights.sop}%`} subtitle="'Not applicable' and 'Not verified' are left out. A critical SOP not followed is flagged for HR, never averaged away.">
          {rv.snap.sops.length === 0 ? <p className="text-sm text-slate-500">No SOPs apply. This part is left out and the other weights are rescaled.</p> : rv.snap.sops.map((x: any) => (
            <div key={x.id} className="border-t border-slate-100 py-2 first:border-t-0">
              <div className="text-sm"><b>{x.title}</b> <span className="text-xs text-slate-500">v{x.versionNumber}</span>{x.critical && <span className="ml-1 text-[11px] font-bold text-rose-700">CRITICAL</span>}</div>
              <div className="mt-1.5"><SopPick value={f.sops[x.id]} onChange={(v) => setF({ ...f, sops: { ...f.sops, [x.id]: v } })} /></div>
            </div>
          ))}
        </Card>
        {checkins.length > 0 && (
          <Card title="Check-ins this quarter">
            <ul className="text-xs text-slate-600 space-y-1">{checkins.map((c: any) => <li key={c.id}><b>{c.month}</b> · {c.status === 'DONE' ? c.managerComment : 'not done'}</li>)}</ul>
          </Card>
        )}
        <Card title="4. Your words" right={canAi && <button className={btnGhost} disabled={busy} onClick={draft}><Sparkles className="w-4 h-4" />Draft from recorded work</button>}>
          {aiNote && <Notice tone="info">{aiNote}</Notice>}
          {canAi && !aiNote && <p className="text-[11px] text-slate-500 mb-2">The AI draft uses only recorded work. Edit it before sending; it never rates.</p>}
          {self.achievements && <p className="text-xs text-slate-500 mb-2">They wrote: "{self.achievements}"</p>}
          <Note label="Strengths" rows={2} value={f.strengths} onChange={(v) => setF({ ...f, strengths: v })} />
          <Note label="Areas to improve" rows={2} value={f.improve} onChange={(v) => setF({ ...f, improve: v })} />
          <Note label="Training or support (one per line)" rows={2} value={f.training} onChange={(v) => setF({ ...f, training: v })} hint="These go to the development plan and to HRBP's training needs." />
          <Note label="Overall comment" rows={3} value={f.comment} onChange={(v) => setF({ ...f, comment: v })} />
        </Card>
      </div>

      <div className="space-y-4 min-w-0 lg:sticky lg:top-2">
        <Card title="Live result">
          <div className="flex items-baseline gap-1.5"><span className="text-4xl font-extrabold text-[#FA7014] tracking-tight">{score(live.overall)}</span><span className="text-sm text-slate-500">/ 5</span></div>
          <p className="text-sm font-bold text-slate-800">{live.overall !== null ? live.band : 'Not scored yet'}</p>
          <div className="mt-3 space-y-2.5">
            {bars.map(([label, v, wt]) => (
              <div key={label}>
                <div className="flex justify-between text-xs"><span>{label} · {wt}%</span><b>{v === null ? (label === 'SOPs' ? 'left out' : '-') : score(v)}</b></div>
                <div className="h-2 rounded bg-slate-100 overflow-hidden mt-1"><div className="h-2 rounded bg-[#FA7014]" style={{ width: v === null ? '0%' : `${(v / 5) * 100}%` }} /></div>
              </div>
            ))}
          </div>
          {live.criticalBreach && <p className="mt-3 text-xs font-bold text-rose-700 bg-rose-50 rounded-lg px-2.5 py-2 flex items-start gap-1.5"><AlertTriangle className="w-4 h-4 shrink-0" />A critical SOP was marked not compliant. HR reviews it separately; it is not hidden in the average.</p>}
          <p className="text-[11px] text-slate-500 mt-3">Not observed, N/A and not verified are left out. {rv.name} sees this only after HR approves.</p>
        </Card>
        <Card title="Send to HR">
          <Field label="Date you discussed it with them" hint="The review cannot go to HR before you have talked it through."><input type="date" className={input} min={rv.from} max={todayIst()} value={f.discussedOn} onChange={(e) => setF({ ...f, discussedOn: e.target.value })} /></Field>
          <ResultNote note={note} />
          <div className="flex flex-col gap-2 mt-2"><GuardedButton busy={busy} missing={missing} onClick={() => save(true)}>Send to HR</GuardedButton><button className={btnGhost} disabled={busy} onClick={() => save(false)}>Save for later</button></div>
        </Card>
      </div>
    </div>
  );
};

const ReadOnly: React.FC<{ rv: any; evidence: any[] }> = ({ rv, evidence }) => {
  const self = rv.self || {}; const m = rv.manager || {}; const hasM = Object.keys(m).length > 0;
  return (
    <>
      {rv.score && (
        <Card title={['PUBLISHED', 'DISPUTED', 'ACKNOWLEDGED', 'RESOLVED'].includes(rv.status) ? `${rv.cycleName} result` : 'Score so far'}>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="flex items-baseline gap-1.5"><span className="text-4xl font-extrabold text-[#FA7014] tracking-tight">{score(rv.score.overall)}</span><span className="text-sm text-slate-500">/ 5</span></div>
              <p className="text-sm font-bold text-slate-800">{rv.score.band}</p>
            </div>
            <div className="grid grid-cols-3 gap-2 flex-1 min-w-[260px] max-w-md">
              {([['Results', rv.score.results, rv.score.used.results], ['Behaviour', rv.score.behaviour, rv.score.used.behaviour], ['SOPs', rv.score.sop, rv.score.used.sop]] as [string, number | null, number][]).map(([l, v, wt]) => (
                <div key={l} className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-[11px] text-slate-500">{l} · {wt}%</div><div className="text-sm font-bold">{v === null ? 'left out' : score(v)}</div></div>
              ))}
            </div>
          </div>
          {rv.score.criticalBreach && <p className="mt-3 text-xs font-bold text-rose-700">A critical SOP was marked not compliant. HR reviewed it separately.</p>}
        </Card>
      )}
      {rv.flags?.length > 0 && <Notice tone="warn"><b>For HR to check:</b> {rv.flags.join(' · ')}</Notice>}
      <Card title="Ratings">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Item</th><th>Self</th>{hasM && <th>Manager</th>}</tr></thead>
          <tbody>
            {rv.snap.kpis.map((k: any) => <tr key={k.id} className="border-t border-slate-100"><td className="py-1.5"><b>{k.kpi}</b><div className="text-[11px] text-slate-500">target {k.target} · {k.weight}% · {workFor(evidence, k.id).length} work item(s)</div></td><td>{ratingText(self.kpis?.[k.id])}</td>{hasM && <td>{ratingText(m.kpis?.[k.id])}</td>}</tr>)}
            {rv.snap.comps.map((x: any) => <tr key={x.id} className="border-t border-slate-100"><td className="py-1">{x.name}{hasM && m.compNotes?.[x.id] ? <div className="text-[11px] text-slate-500">Example: {m.compNotes[x.id]}</div> : null}</td><td>{ratingText(self.comps?.[x.id])}</td>{hasM && <td>{ratingText(m.comps?.[x.id])}</td>}</tr>)}
            {hasM && rv.snap.sops.map((x: any) => <tr key={x.id} className="border-t border-slate-100"><td className="py-1">SOP: {x.title}{x.critical ? ' (critical)' : ''}</td><td>-</td><td>{SOP_WORDS[m.sops?.[x.id] as SopResult] || '-'}</td></tr>)}
          </tbody>
        </table>
      </Card>
      <Card title="Comments">
        {self.achievements && <p className="text-sm mb-2"><b>Employee:</b> {self.achievements}{self.improve ? ` · Wants to improve: ${self.improve}` : ''}</p>}
        {hasM && <div className="text-sm space-y-1"><p><b>Strengths:</b> {m.strengths || '-'}</p><p><b>To improve:</b> {m.improve || '-'}</p><p><b>Training:</b> {m.training || '-'}</p><p><b>Manager's comment:</b> {m.comment}</p><p className="text-xs text-slate-500">Discussed on {m.discussedOn}</p></div>}
        {!hasM && !self.achievements && <p className="text-sm text-slate-500">Nothing written yet.</p>}
        {rv.hr?.note && <p className="text-sm mt-2"><b>HR note:</b> {rv.hr.note}</p>}
        {rv.response && <p className="text-sm mt-2"><b>Employee response:</b> {rv.response.agree ? 'Acknowledged.' : `Disagrees: "${rv.response.comment}"`}</p>}
        {rv.resolution && <p className="text-sm mt-2"><b>HR decision:</b> {rv.resolution.note}</p>}
      </Card>
    </>
  );
};

/** Only the actions this person may take right now. Each one asks for exactly what it needs. */
const Actions: React.FC<{ rv: any; can: any; reload: () => void; back: () => void }> = ({ rv, can, reload }) => {
  const { busy, note, run } = useRunner();
  const [text, setText] = useState(''); const [mode, setMode] = useState('');
  useEffect(() => { setText(''); setMode(''); }, [rv.status]);
  const act = (action: string, body: any, done: string) => run(async () => { await pmService.post(action, { id: rv.id, ...body }); setMode(''); setText(''); await reload(); }, done);
  const any = Object.entries(can).some(([k, v]) => v && !['self', 'manager', 'aiDraft'].includes(k));
  if (!any) return null;
  const needText = (min: number, what: string) => (text.trim().length < min ? [what] : []);
  return (
    <Card title="What you can do now">
      <ResultNote note={note} />
      <div className="space-y-3">
        {can.skipSelf && <div><p className="text-sm text-slate-600 mb-1">The self-review was due on {rv.selfDue} and is not done.</p><button className={btnPrimary} disabled={busy} onClick={() => act('review-skip-self', {}, 'You can now do your part.')}>Continue without the self-review</button></div>}
        {can.approve && (
          <div className="space-y-2">
            {rv.score?.criticalBreach && <Notice tone="error">A critical SOP was marked not compliant. Write what you checked before approving. Misconduct follows the separate investigation process.</Notice>}
            <Note label={rv.score?.criticalBreach ? 'What you checked (required)' : 'Note (optional)'} rows={2} value={mode === 'approve' ? text : ''} onChange={(v) => { setMode('approve'); setText(v); }} />
            <div className="flex gap-2 items-start">
              <GuardedButton busy={busy} missing={rv.score?.criticalBreach ? needText(10, 'you write what you checked') : []} onClick={() => act('review-approve', { note: mode === 'approve' ? text : '' }, 'Approved.')}>Approve</GuardedButton>
              <button className={btnGhost} onClick={() => { setMode('return'); setText(''); }}>Send back to manager</button>
            </div>
            {mode === 'return' && <div className="space-y-2"><Note label="What should the manager change?" rows={2} value={text} onChange={setText} /><GuardedButton busy={busy} missing={needText(5, 'you write what to change')} onClick={() => act('review-return', { note: text }, 'Sent back.')}>Send back</GuardedButton></div>}
          </div>
        )}
        {can.publish && <div><p className="text-sm text-slate-600 mb-1">Approved. It will be shared with {rv.name} on {rv.publishOn}.</p><button className={btnPrimary} disabled={busy} onClick={() => act('review-publish', {}, 'Shared.')}>Share now</button></div>}
        {can.respond && (
          <div className="space-y-2">
            <p className="text-sm text-slate-700">Please read your review above, then:</p>
            <div className="flex gap-2"><button className={btnPrimary} disabled={busy} onClick={() => act('review-respond', { agree: true }, 'Thank you. Your review is complete.')}>I have read it and acknowledge it</button><button className={btnGhost} onClick={() => setMode('disagree')}>I disagree with something</button></div>
            {mode === 'disagree' && <div className="space-y-2"><Note label="What do you disagree with? It is kept exactly as you write it." value={text} onChange={setText} /><GuardedButton busy={busy} missing={needText(10, 'you write what you disagree with')} onClick={() => act('review-respond', { agree: false, comment: text }, 'Recorded. HR has been told.')}>Record my disagreement</GuardedButton></div>}
          </div>
        )}
        {can.resolve && <div className="space-y-2"><Note label="HR decision on the disagreement (the employee sees this)" rows={2} value={mode === 'resolve' ? text : ''} onChange={(v) => { setMode('resolve'); setText(v); }} /><GuardedButton busy={busy} missing={mode === 'resolve' ? needText(10, 'you write the decision') : ['you write the decision']} onClick={() => act('review-resolve', { note: text }, 'Resolved.')}>Record decision</GuardedButton><p className="text-[11px] text-slate-500">If the review itself must change, use "Amend" below instead.</p></div>}
        {can.amend && (mode === 'amend' ? (
          <div className="space-y-2"><Note label="Reason for the amendment (kept on the record)" rows={2} value={text} onChange={setText} /><GuardedButton busy={busy} className={btnDanger} missing={needText(10, 'you write the reason')} onClick={() => act('review-amend', { reason: text }, 'Reopened for the manager.')}>Reopen for amendment</GuardedButton></div>
        ) : <button className={btnGhost} onClick={() => { setMode('amend'); setText(''); }}>Amend this review…</button>)}
        {can.defer && (mode === 'defer' ? (
          <div className="space-y-2"><Note label="Why is it paused?" rows={2} value={text} onChange={setText} /><GuardedButton busy={busy} missing={needText(5, 'you write why')} onClick={() => act('review-defer', { reason: text }, 'Paused.')}>Pause review</GuardedButton></div>
        ) : <button className={btnGhost} onClick={() => { setMode('defer'); setText(''); }}>Pause (e.g. long leave)…</button>)}
        {can.resume && <button className={btnPrimary} disabled={busy} onClick={() => act('review-resume', {}, 'Resumed.')}>Resume review</button>}
      </div>
    </Card>
  );
};
