import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, AlertTriangle, Sparkles, Check, Plus, Trash2 } from 'lucide-react';
import { pmService } from '../../services/pmService';
import { Loading, useLoad } from '../common/loadUi';
import { Card, ConfirmButton, Field, Notice, btnDanger, btnGhost, btnPrimary, input, todayIst, useRunner } from '../leave/ui';
import { Chips, GuardedButton, Intro, Note, RatingPick, ResultNote, ScaleContext, StatusChip, ratingText, score, when } from './common';
import { SopSection, sopMissing, type SopDetail } from './SopSection';
import { useDraft } from './useDraft';
import { COMP_GROUPS, CONTEXT_TYPES, EXAMPLE_RATINGS, MIN_EXAMPLE, DEFAULT_SCALE, SEVERITY_WORDS, SOP_WORDS, groupOf, needsExample, scoreReview, sopItems, type SopResult } from '../../../shared/pmEngine';

/** Four steps people recognise. HR only opens a review in step 3 when something is flagged or it needs approval. */
const STEPS = [
  { key: 'SELF', label: 'Self-review', who: 'Employee' },
  { key: 'MANAGER', label: 'Manager review', who: 'Manager, after talking it through' },
  { key: 'HR', label: 'HR check', who: 'HR compares and approves' },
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
    <ScaleContext.Provider value={rv.snap?.scale || DEFAULT_SCALE}>
    <div className="space-y-4">
      <button className={btnGhost} onClick={back}><ArrowLeft className="w-4 h-4" />Back</button>
      <Intro title={`${rv.name} · ${rv.cycleName}`} what={`${rv.snap?.designation || ''}${rv.snap?.department ? ` · ${rv.snap.department}` : ''}${rv.managerName ? ` · Manager: ${rv.managerName}` : ''}`} />
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip status={rv.status} kind="review" />
        {['SELF', 'MANAGER', 'HR'].includes(rv.status) && <span className="text-xs text-slate-500">Self-review due {rv.selfDue} · manager due {rv.managerDue} · HR due {rv.hrDue}</span>}
        {rv.amended && <span className="text-xs font-bold text-amber-700">Amended ({rv.amendments.length})</span>}
        {data.locked && <span className="text-xs font-bold text-slate-700">Period locked</span>}
      </div>
      {!['ON_HOLD', 'DEFERRED'].includes(rv.status) && (
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" aria-label="Progress">{STEPS.map((s, i) => (
          <li key={s.key} aria-current={i === cur ? 'step' : undefined} title={s.who} className={`flex items-center gap-2 ${i === cur ? 'font-extrabold text-[#4b3db8]' : i < cur ? 'font-bold text-emerald-700' : 'text-slate-500'}`}>
            {i > 0 && <span aria-hidden="true" className="text-slate-300">→</span>}
            <span>{s.label}{i < cur ? ' ✓' : ''}{i === cur && <span className="font-medium text-slate-500"> ({s.who})</span>}</span>
          </li>
        ))}</ol>
      )}
      {rv.status === 'ON_HOLD' && <Notice tone="warn">This review is waiting for approved targets. It starts by itself once they are approved.</Notice>}
      {rv.status === 'DEFERRED' && <Notice tone="info">Paused: {rv.deferReason}</Notice>}
      {rv.snap && <ContextLine rv={rv} context={data.context} />}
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
    </ScaleContext.Provider>
  );
};

/** Facts that explain a review period. They are never part of the score. */
const ContextLine: React.FC<{ rv: any; context: any }> = ({ rv, context }) => {
  const bits = [
    rv.leaveDays > 0 && `${rv.leaveDays} day(s) of approved leave`,
    context?.assigned > 0 && `${context.assigned} task(s): ${context.done} done, ${context.late} late, ${context.reworked} sent back, ${context.dueDateChanges} due-date change(s)`,
    context?.projects?.length > 0 && `projects: ${context.projects.map((p: any) => `${p.name} (${p.tasks})`).join(', ')}`,
    context?.openNow > 0 && `${context.openNow} task(s) open now`,
    context?.disputed > 0 && `${context.disputed} disputed task(s) left out`,
  ].filter(Boolean);
  return bits.length ? <p className="text-xs text-slate-500">Context only, never a rating: {bits.join(' · ')}.</p> : null;
};

const workFor = (evidence: any[], kpiId: string) => evidence.filter((e) => e.kpiId === kpiId);
const WorkList: React.FC<{ items: any[] }> = ({ items }) => items.length === 0 ? <p className="text-[11px] text-slate-400">No recorded work for this goal.</p> : (
  <ul className="text-[11px] text-slate-600 mt-1 space-y-0.5">{items.slice(0, 6).map((e) => <li key={e.id}>{e.date} · {e.link ? <a className="underline" href={e.link} target="_blank" rel="noreferrer">{e.title}</a> : e.title}{e.status === 'PENDING' ? ' (not verified yet)' : e.status === 'DISPUTED' ? ' (ownership disputed, not counted)' : ''}{e.late ? ' · late' : ''}{e.rework ? ` · reworked ${e.rework}×` : ''}</li>)}{items.length > 6 && <li>…and {items.length - 6} more</li>}</ul>
);

const ContextEditor: React.FC<{ value: { type: string; note: string }[]; onChange: (v: { type: string; note: string }[]) => void }> = ({ value, onChange }) => (
  <div className="space-y-1.5">
    <div className="text-xs font-semibold text-slate-600">Did anything outside your control affect delivery? (optional)</div>
    {value.map((x, i) => (
      <div key={i} className="flex gap-2">
        <select aria-label="Reason" className={`${input} max-w-[220px]`} value={x.type} onChange={(e) => onChange(value.map((y, j) => (j === i ? { ...y, type: e.target.value } : y)))}>{Object.entries(CONTEXT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <input aria-label="Details" className={input} placeholder="Details" value={x.note} onChange={(e) => onChange(value.map((y, j) => (j === i ? { ...y, note: e.target.value } : y)))} />
        <button type="button" aria-label="Remove" className={btnGhost} onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button>
      </div>
    ))}
    {value.length < 5 && <button type="button" className={btnGhost} onClick={() => onChange([...value, { type: 'DEPENDENCY', note: '' }])}><Plus className="w-4 h-4" />Add</button>}
  </div>
);

const PartTabs: React.FC<{ value: number; onChange: (n: number) => void; items: { label: string; done: boolean }[] }> = ({ value, onChange, items }) => (
  <div className="flex flex-wrap gap-2" role="tablist">
    {items.map((p, i) => (
      <button key={p.label} type="button" role="tab" aria-selected={value === i} onClick={() => onChange(i)}
        className={`flex-1 min-w-[170px] min-h-[48px] rounded-xl border-2 text-sm font-bold ${value === i ? 'border-[#6050D0] bg-brand-50' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
        {p.label}{p.done ? ' ✓' : ''}
      </button>
    ))}
  </div>
);

/** Goals shown one at a time. The numbered buttons jump to any goal and show which are rated. */
const OneGoal: React.FC<{ kpis: any[]; index: number; setIndex: (n: number) => void; done: (id: string) => boolean; row: (k: any) => React.ReactNode }> = ({ kpis, index, setIndex, done, row }) => {
  const at = Math.min(index, kpis.length - 1);
  const k = kpis[at];
  if (!k) return null;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <span className="text-xs text-slate-500">Goal {at + 1} of {kpis.length}</span>
        <div className="flex flex-wrap gap-1.5">
          {kpis.map((x, i) => (
            <button key={x.id} type="button" aria-label={`Goal ${i + 1}: ${x.kpi}${done(x.id) ? ', rated' : ', not rated'}`} aria-current={i === at ? 'step' : undefined} onClick={() => setIndex(i)}
              className={`min-w-[36px] h-9 px-2 rounded-lg border-2 text-xs font-bold ${i === at ? 'border-[#6050D0] bg-brand-50' : 'border-slate-200 bg-white'}`}>{i + 1}{done(x.id) ? ' ✓' : ''}</button>
          ))}
        </div>
      </div>
      {row(k)}
      {at > 0 && <button type="button" className={`${btnGhost} mt-3`} onClick={() => setIndex(at - 1)}>Previous goal</button>}
    </div>
  );
};

/** Behaviours shown one group at a time, so nobody faces a wall of twelve. */
const BehaviourGroups: React.FC<{ comps: any[]; done: (id: string) => boolean; row: (x: any) => React.ReactNode }> = ({ comps, done, row }) => {
  const order = [...COMP_GROUPS] as string[];
  const names = Array.from(new Set(comps.map((x) => groupOf(x)))).sort((a, b) => (order.indexOf(a) + 100) % 100 - (order.indexOf(b) + 100) % 100);
  const [g, setG] = useState(names[0] || '');
  const shown = comps.filter((x) => groupOf(x) === g);
  return (
    <div className="space-y-3">
      <Chips value={g} onChange={setG} items={names.map((n) => ({ key: n, label: n, done: comps.filter((x) => groupOf(x) === n).every((x) => done(x.id)) }))} />
      <Card>{shown.map((x) => <div key={x.id} className="border-t border-slate-100 py-3 first:border-t-0">{row(x)}</div>)}</Card>
    </div>
  );
};

const SelfForm: React.FC<{ rv: any; evidence: any[]; reload: () => void }> = ({ rv, evidence, reload }) => {
  const [f, setF] = useState(() => ({ kpis: { ...(rv.self?.kpis || {}) }, comps: { ...(rv.self?.comps || {}) }, compNotes: { ...(rv.self?.compNotes || {}) } as Record<string, string>, context: rv.self?.context || [], achievements: rv.self?.achievements || '', improve: rv.self?.improve || '', training: rv.self?.training || '' }));
  const [part, setPart] = useState(0);
  const [goal, setGoal] = useState(0);
  const { busy, note, run } = useRunner();
  const { saved, settle } = useDraft('review-self', { id: rv.id, ...f });
  const mk = rv.snap.kpis.filter((k: any) => !f.kpis[k.id]).map((k: any) => `a rating for "${k.kpi}"`);
  const mc = rv.snap.comps.filter((x: any) => !f.comps[x.id]).map((x: any) => `a rating for "${x.name}"`);
  const mw = f.achievements.trim().length < 10 ? ['a few words about what you achieved'] : [];
  const send = () => run(async () => { await settle(); await pmService.post('review-self', { id: rv.id, ...f, submit: true }); await reload(); }, 'Sent to your manager.');
  return (
    <div className="space-y-4">
      <PartTabs value={part} onChange={setPart} items={[{ label: `Results · ${rv.snap.weights.results}%`, done: !mk.length }, { label: `Behaviour · ${rv.snap.weights.behaviour}%`, done: !mc.length }, { label: 'In my words', done: !mw.length }]} />
      {part === 0 && (
        <Card subtitle="1–5 for each, or 'Not observed' if there is nothing to show.">
          <OneGoal kpis={rv.snap.kpis} index={goal} setIndex={setGoal} done={(id) => !!f.kpis[id]} row={(k) => (
            <div key={k.id}>
              <div className="text-lg font-extrabold text-slate-900">{k.kpi}</div>
              <div className="text-sm text-slate-600 mb-1">Target: {k.target} · weight {k.weight}%</div>
              <WorkList items={workFor(evidence, k.id)} />
              <div className="mt-3"><RatingPick label={k.kpi} value={f.kpis[k.id]} onChange={(v) => setF({ ...f, kpis: { ...f.kpis, [k.id]: v } })} /></div>
            </div>
          )} />
        </Card>
      )}
      {part === 1 && (
        <BehaviourGroups comps={rv.snap.comps} done={(id) => !!f.comps[id]} row={(x) => (
          <>
            <div className="text-sm"><b>{x.name}</b>{x.standard && <span className="text-xs text-slate-500"> · {x.standard}</span>}</div>
            <div className="mt-1.5"><RatingPick label={x.name} value={f.comps[x.id]} onChange={(v) => setF({ ...f, comps: { ...f.comps, [x.id]: v } })} /></div>
            <input aria-label={`Note or proof for ${x.name}`} className={`${input} mt-2`} placeholder="Example or link (optional)" value={f.compNotes[x.id] || ''} onChange={(e) => setF({ ...f, compNotes: { ...f.compNotes, [x.id]: e.target.value } })} />
          </>
        )} />
      )}
      {part === 2 && (
        <Card>
          <div className="space-y-3">
            <Note label="What I achieved in this period" value={f.achievements} onChange={(v) => setF({ ...f, achievements: v })} />
            <Note label="What I want to improve" rows={2} value={f.improve} onChange={(v) => setF({ ...f, improve: v })} />
            <Note label="Training or support I need (one per line)" rows={2} value={f.training} onChange={(v) => setF({ ...f, training: v })} />
            <ContextEditor value={f.context} onChange={(v) => setF({ ...f, context: v })} />
          </div>
        </Card>
      )}
      <ResultNote note={note} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-xs text-slate-500">"Not observed" is left out, never zero. {saved || 'Draft saves by itself.'}</p>
        {part === 0 && goal < rv.snap.kpis.length - 1 ? <button className={btnPrimary} onClick={() => setGoal(goal + 1)}>Next goal</button> : part < 2 ? <button className={btnPrimary} onClick={() => setPart(part + 1)}>Next part</button> : <GuardedButton busy={busy} missing={[...mk, ...mc, ...mw]} onClick={send}>Send to my manager</GuardedButton>}
      </div>
    </div>
  );
};

/** The server works the same way: the process owner's SOP answers stand over the manager's. */
const withOwner = (rv: any, sops: Record<string, SopResult>) => ({ ...sops, ...Object.fromEntries(Object.entries<any>(rv.ownerSops || {}).map(([k, v]) => [k, v.result])) });
const liveScore = (rv: any, f: { kpis: any; comps: any; sops: any }) => {
  const results = withOwner(rv, f.sops);
  return scoreReview({
    kpis: rv.snap.kpis.map((k: any) => ({ id: k.id, weight: k.weight, rating: f.kpis[k.id] })),
    comps: rv.snap.comps.map((x: any) => ({ id: x.id, rating: f.comps[x.id], weight: x.weight })),
    sops: sopItems(rv.snap.sops).map((i) => ({ id: i.key, sop: i.sopId, critical: i.critical, result: results[i.key] })),
    minRatedShare: rv.snap.minRatedShare || 0,
    words: rv.snap.scale?.words,
  }, rv.snap.weights);
};

const ManagerForm: React.FC<{ rv: any; evidence: any[]; checkins: any[]; canAi: boolean; reload: () => void }> = ({ rv, evidence, checkins, canAi, reload }) => {
  const m = rv.manager || {};
  const words: string[] = (rv.snap.scale || DEFAULT_SCALE).words;
  const [evidenceNotes, setEvidenceNotes] = useState<{ items: any[]; note: string } | null>(null);
  const [f, setF] = useState(() => ({ kpis: { ...(m.kpis || {}) }, comps: { ...(m.comps || {}) }, compNotes: { ...(m.compNotes || {}) } as Record<string, string>, sops: { ...(m.sops || {}) } as Record<string, SopResult>, sopDetail: { ...(m.sopDetail || {}) } as Record<string, SopDetail>, context: m.context || [], strengths: m.strengths || '', improve: m.improve || '', training: m.training || '', comment: m.comment || '', discussedOn: m.discussedOn || '' }));
  const [part, setPart] = useState(0);
  const [goal, setGoal] = useState(0);
  const { busy, note, run } = useRunner();
  const { saved, settle } = useDraft('review-manager', { id: rv.id, ...f });
  const [aiNote, setAiNote] = useState('');
  const live = useMemo(() => liveScore(rv, f), [f, rv]);
  const self = rv.self || {};
  const mk = rv.snap.kpis.filter((k: any) => !f.kpis[k.id]).map((k: any) => `a rating for "${k.kpi}"`);
  const mc = [...rv.snap.comps.filter((x: any) => !f.comps[x.id]).map((x: any) => `a rating for "${x.name}"`), ...needsExample(rv.snap.comps, f.comps, f.compNotes).map((n) => `an example for "${n}"`)];
  const ms = sopMissing(rv.snap.sops, f.sops, f.sopDetail, rv.ownerSops || {});
  const missing = [...mk, ...mc, ...ms, ...live.blocking, ...(!f.discussedOn ? ['the date you discussed it with them'] : []), ...(f.comment.trim().length < 10 ? ['an overall comment'] : [])];
  const send = () => run(async () => { await settle(); await pmService.post('review-manager', { id: rv.id, ...f, submit: true }); await reload(); }, 'Sent to HR.');
  const draft = () => run(async () => { const r = await pmService.post('ai-draft', { id: rv.id }); setF((x) => ({ ...x, strengths: x.strengths || r.draft.strengths, improve: x.improve || r.draft.improve, training: x.training || r.draft.training })); setAiNote(r.note || ''); });
  return (
    <div className="space-y-4">
      {rv.selfSkipped && <Notice tone="info">{rv.name} did not do the self-review by {rv.selfDue}. You can continue without it.</Notice>}
      <PartTabs value={part} onChange={setPart} items={[{ label: `Results · ${rv.snap.weights.results}%`, done: !mk.length }, { label: `Behaviour · ${rv.snap.weights.behaviour}%`, done: !mc.length }, { label: `SOP · ${rv.snap.weights.sop}%`, done: !ms.length }, { label: 'Discuss and send', done: !!f.discussedOn && f.comment.trim().length >= 10 }]} />

      {part === 0 && (
        <Card subtitle="Rate against the agreed target. Their own rating is shown in grey.">
          <OneGoal kpis={rv.snap.kpis} index={goal} setIndex={setGoal} done={(id) => !!f.kpis[id]} row={(k) => (
            <div key={k.id}>
              <div className="text-lg font-extrabold text-slate-900">{k.kpi}</div>
              <div className="text-sm text-slate-600">Target: {k.target} · weight {k.weight}%</div>
              <div className="text-sm text-slate-600 mb-1">They said: <b>{ratingText(self.kpis?.[k.id], words)}</b></div>
              <WorkList items={workFor(evidence, k.id)} />
              <div className="mt-3"><RatingPick label={k.kpi} value={f.kpis[k.id]} onChange={(v) => setF({ ...f, kpis: { ...f.kpis, [k.id]: v } })} /></div>
            </div>
          )} />
          {(self.context || []).length > 0 && <p className="text-xs text-slate-600 mt-2">They noted: {self.context.map((x: any) => `${CONTEXT_TYPES[x.type]}${x.note ? ` (${x.note})` : ''}`).join('; ')}</p>}
          <div className="mt-3 border-t border-slate-100 pt-3"><ContextEditor value={f.context} onChange={(v) => setF({ ...f, context: v })} /></div>
        </Card>
      )}

      {part === 1 && (
        <>
          <p className="text-xs text-slate-500">Rate what you saw at work, never personality, motives or private life. A 1, 2 or 5 needs an example.</p>
          {canAi && <button type="button" className={btnGhost} disabled={busy} onClick={() => run(async () => { await settle(); setEvidenceNotes(await pmService.post('ai-behaviour', { id: rv.id })); })}><Sparkles className="w-4 h-4" />Show what was written down, by behaviour</button>}
          {evidenceNotes && <Notice tone="info">{evidenceNotes.note}</Notice>}
          <BehaviourGroups comps={rv.snap.comps} done={(id) => !!f.comps[id]} row={(x) => {
            const v = f.comps[x.id];
            const needs = EXAMPLE_RATINGS.includes(v as number);
            return (
              <>
                <div className="text-sm"><b>{x.name}</b>{x.standard && <span className="text-xs text-slate-500"> · {x.standard}</span>} <span className="text-xs text-slate-400">· expected {x.expected || 3} · they said: {ratingText(self.comps?.[x.id], words)}{self.compNotes?.[x.id] ? ` ("${self.compNotes[x.id]}")` : ''}</span></div>
                {evidenceNotes && <p className="text-xs text-slate-600 mt-1 bg-slate-50 rounded-lg px-2 py-1">{evidenceNotes.items.find((i: any) => i.id === x.id)?.summary || 'Nothing written down for this behaviour.'}</p>}
                <div className="mt-1.5"><RatingPick label={x.name} value={v} onChange={(nv) => setF({ ...f, comps: { ...f.comps, [x.id]: nv } })} /></div>
                {needs && (
                  <div className="mt-2">
                    <input className={input} aria-label={`Example for ${x.name}`} value={f.compNotes[x.id] || ''} placeholder="What did you see at work?" onChange={(e) => setF({ ...f, compNotes: { ...f.compNotes, [x.id]: e.target.value } })} />
                    {(f.compNotes[x.id] || '').trim().length < MIN_EXAMPLE && <p className="text-[11px] text-amber-700 mt-1">Example needed for a {v}.</p>}
                  </div>
                )}
              </>
            );
          }} />
        </>
      )}

      {part === 2 && (
        <Card subtitle="A problem on a critical check is flagged for HR, never averaged away.">
          <SopSection sops={rv.snap.sops} results={f.sops} detail={f.sopDetail} locked={rv.ownerSops || {}} onChange={(sops, sopDetail) => setF((x) => ({ ...x, sops, sopDetail }))} />
        </Card>
      )}

      {part === 3 && (
        <>
          {checkins.length > 0 && (
            <Card title="Check-ins in this period">
              <ul className="text-xs text-slate-600 space-y-1">{checkins.map((c: any) => <li key={c.id}><b>{c.month}</b> · {c.status === 'DONE' ? c.managerComment : 'not done'}</li>)}</ul>
            </Card>
          )}
          <Card title="Talk it through, then write" right={canAi && <button className={btnGhost} disabled={busy} onClick={draft}><Sparkles className="w-4 h-4" />Draft from recorded work</button>}>
            <div className="space-y-3">
              {aiNote && <Notice tone="info">{aiNote}</Notice>}
              {self.achievements && <p className="text-xs text-slate-500">They wrote: "{self.achievements}"</p>}
              <Field label="Date you discussed it with them"><input type="date" className={`${input} block max-w-xs`} min={rv.from} max={todayIst()} value={f.discussedOn} onChange={(e) => setF({ ...f, discussedOn: e.target.value })} /></Field>
              <Note label="Overall comment" rows={3} value={f.comment} onChange={(v) => setF({ ...f, comment: v })} />
              <Note label="Strengths" rows={2} value={f.strengths} onChange={(v) => setF({ ...f, strengths: v })} />
              <Note label="Areas to improve" rows={2} value={f.improve} onChange={(v) => setF({ ...f, improve: v })} />
              <Note label="Training or support (one per line)" rows={2} value={f.training} onChange={(v) => setF({ ...f, training: v })} />
            </div>
          </Card>
        </>
      )}

      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm"><b className="text-xl text-[#6050D0]">{score(live.overall)}</b> / 5 {live.overall !== null && <span className="font-bold">{live.band}</span>}
          <span className="block text-xs text-slate-500">Results {score(live.results)} · Behaviour {score(live.behaviour)} · SOP {live.sop === null ? 'left out' : score(live.sop)}</span></div>
        {live.criticalBreach && <span className="text-xs font-bold text-rose-700 inline-flex items-center gap-1"><AlertTriangle className="w-4 h-4" />Critical SOP flagged for HR</span>}
        <span className="text-xs text-slate-500">"Not observed" is left out, never zero. {saved || 'Draft saves by itself.'}</span>
      </div>
      <ResultNote note={note} />
      <div className="flex justify-end">
        {part === 0 && goal < rv.snap.kpis.length - 1 ? <button className={btnPrimary} onClick={() => setGoal(goal + 1)}>Next goal</button> : part < 3 ? <button className={btnPrimary} onClick={() => setPart(part + 1)}>Next part</button> : <GuardedButton busy={busy} missing={missing} onClick={send}>Send to HR</GuardedButton>}
      </div>
    </div>
  );
};

const ReadOnly: React.FC<{ rv: any; evidence: any[] }> = ({ rv, evidence }) => {
  const words: string[] = (rv.snap.scale || DEFAULT_SCALE).words;
  const self = rv.self || {}; const m = rv.manager || {}; const hasM = Object.keys(m).length > 0;
  return (
    <>
      {rv.score && (
        <Card title={['PUBLISHED', 'DISPUTED', 'ACKNOWLEDGED', 'RESOLVED'].includes(rv.status) ? `${rv.cycleName} result` : 'Score so far'}>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="flex items-baseline gap-1.5"><span className="text-4xl font-extrabold text-[#6050D0] tracking-tight">{score(rv.score.overall)}</span><span className="text-sm text-slate-500">/ 5</span></div>
              <p className="text-sm font-bold text-slate-800">{rv.score.band}</p>
            </div>
            <div className="grid grid-cols-3 gap-2 flex-1 min-w-[260px] max-w-md">
              {([['Results', rv.score.results, rv.score.used.results], ['Behaviour', rv.score.behaviour, rv.score.used.behaviour], ['SOPs', rv.score.sop, rv.score.used.sop]] as [string, number | null, number][]).map(([l, v, wt]) => (
                <div key={l} className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-[11px] text-slate-500">{l} · {wt}%</div><div className="text-sm font-bold">{v === null ? 'left out' : score(v)}</div></div>
              ))}
            </div>
          </div>
          {rv.score.criticalBreach && <p className="mt-3 text-xs font-bold text-rose-700">A critical SOP was marked not compliant. HR reviews it separately.</p>}
        </Card>
      )}
      {rv.flags?.length > 0 && <Notice tone="warn"><b>For HR to check:</b> {rv.flags.join(' · ')}</Notice>}
      <Card title="Ratings">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[460px]">
            <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Item</th><th>Self</th>{hasM && <th>Manager</th>}</tr></thead>
            <tbody>
              {rv.snap.kpis.map((k: any) => <tr key={k.id} className="border-t border-slate-100"><td className="py-1.5"><b>{k.kpi}</b><div className="text-[11px] text-slate-500">target {k.target} · {k.weight}% · {workFor(evidence, k.id).length} work item(s)</div></td><td>{ratingText(self.kpis?.[k.id], words)}</td>{hasM && <td>{ratingText(m.kpis?.[k.id], words)}</td>}</tr>)}
              {rv.snap.comps.map((x: any) => <tr key={x.id} className="border-t border-slate-100"><td className="py-1">{x.name}{hasM && m.compNotes?.[x.id] ? <div className="text-[11px] text-slate-500">Example: {m.compNotes[x.id]}</div> : null}</td><td>{ratingText(self.comps?.[x.id], words)}</td>{hasM && <td>{ratingText(m.comps?.[x.id], words)}</td>}</tr>)}
              {hasM && sopItems(rv.snap.sops).map((i) => {
                const d = m.sopDetail?.[i.key];
                return <tr key={i.key} className="border-t border-slate-100"><td className="py-1">SOP: {i.sopTitle} · {i.text}{i.critical ? ' (critical)' : ''}{d?.action && <div className="text-[11px] text-slate-500">{d.severity ? `${SEVERITY_WORDS[d.severity as keyof typeof SEVERITY_WORDS]} · ` : ''}fix: {d.action}{d.note ? ` · ${d.note}` : ''}</div>}</td><td>-</td><td>{SOP_WORDS[m.sops?.[i.key] as SopResult] || '-'}</td></tr>;
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Comments">
        {self.achievements && <p className="text-sm mb-2"><b>Employee:</b> {self.achievements}{self.improve ? ` · Wants to improve: ${self.improve}` : ''}</p>}
        {(self.context || []).length > 0 && <p className="text-xs text-slate-600 mb-2">Employee noted: {self.context.map((x: any) => `${CONTEXT_TYPES[x.type]}${x.note ? ` (${x.note})` : ''}`).join('; ')}</p>}
        {(m.context || []).length > 0 && <p className="text-xs text-slate-600 mb-2">Manager noted: {m.context.map((x: any) => `${CONTEXT_TYPES[x.type]}${x.note ? ` (${x.note})` : ''}`).join('; ')}</p>}
        {hasM && <div className="text-sm space-y-1"><p><b>Strengths:</b> {m.strengths || '-'}</p><p><b>To improve:</b> {m.improve || '-'}</p><p><b>Training:</b> {m.training || '-'}</p><p><b>Manager's comment:</b> {m.comment}</p><p className="text-xs text-slate-500">Discussed on {m.discussedOn}</p></div>}
        {!hasM && !self.achievements && <p className="text-sm text-slate-500">Nothing written yet.</p>}
        {rv.hr?.note && <p className="text-sm mt-2"><b>HR note:</b> {rv.hr.note}</p>}
        {rv.response && <p className="text-sm mt-2"><b>Employee response:</b> {rv.response.agree ? 'Acknowledged.' : `Disagrees: "${rv.response.comment}"`}</p>}
        {rv.resolution && <p className="text-sm mt-2"><b>HR decision:</b> {rv.resolution.note}</p>}
        {rv.calibration?.length > 0 && <div className="text-xs text-slate-600 mt-2"><b>Calibration:</b>{rv.calibration.map((x: any, i: number) => <div key={i}>{x.name}: {ratingText(x.from, words)} → {ratingText(x.to, words)} · {x.by} · {x.reason}</div>)}</div>}
      </Card>
    </>
  );
};

/** HR or an approver corrects a rating before approving. The original stays on the record. */
const Calibrate: React.FC<{ rv: any; reload: () => void; close: () => void }> = ({ rv, reload, close }) => {
  const words: string[] = (rv.snap.scale || DEFAULT_SCALE).words;
  const [changes, setChanges] = useState<Record<string, number | 'NO'>>({});
  const [reason, setReason] = useState('');
  const { busy, note, run } = useRunner();
  const rows = [...rv.snap.kpis.map((k: any) => ({ key: `kpi:${k.id}`, name: k.kpi, now: rv.manager.kpis?.[k.id] })), ...rv.snap.comps.map((x: any) => ({ key: `comp:${x.id}`, name: x.name, now: rv.manager.comps?.[x.id] }))];
  const list = Object.entries(changes).map(([key, rating]) => ({ kind: key.split(':')[0], id: key.slice(key.indexOf(':') + 1), rating }));
  return (
    <div className="border border-slate-200 rounded-xl p-3 space-y-2">
      <ResultNote note={note} />
      {rows.map((r) => (
        <div key={r.key} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{r.name} <span className="text-xs text-slate-500">now {ratingText(r.now, words)}</span></span>
          <select aria-label={`New rating for ${r.name}`} className={`${input} max-w-[220px]`} value={changes[r.key] ?? ''} onChange={(e) => { const next = { ...changes }; if (!e.target.value) delete next[r.key]; else next[r.key] = e.target.value === 'NO' ? 'NO' : Number(e.target.value); setChanges(next); }}>
            <option value="">Keep</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {words[n - 1]}</option>)}<option value="NO">Not observed</option>
          </select>
        </div>
      ))}
      <Note label="Why? (kept on the record)" rows={2} value={reason} onChange={setReason} />
      <div className="flex gap-2 items-start">
        <GuardedButton busy={busy} missing={[...(!list.length ? ['you change a rating'] : []), ...(reason.trim().length < 10 ? ['you write why'] : [])]} onClick={() => run(async () => { await pmService.post('review-calibrate', { id: rv.id, changes: list, reason }); close(); await reload(); }, 'Ratings updated.')}>Save changes</GuardedButton>
        <button className={btnGhost} onClick={close}>Cancel</button>
      </div>
    </div>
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
            {rv.score?.criticalBreach && <Notice tone="error">A critical SOP was marked not compliant. Write what you checked before approving. Misconduct follows the separate process.</Notice>}
            <Note label={rv.score?.criticalBreach ? 'What you checked (required)' : 'Note (optional)'} rows={2} value={mode === 'approve' ? text : ''} onChange={(v) => { setMode('approve'); setText(v); }} />
            <div className="flex flex-wrap gap-2 items-start">
              <GuardedButton busy={busy} missing={rv.score?.criticalBreach ? needText(10, 'you write what you checked') : []} onClick={() => act('review-approve', { note: mode === 'approve' ? text : '' }, 'Approved.')}>Approve</GuardedButton>
              <button className={btnGhost} onClick={() => { setMode('return'); setText(''); }}>Send back to manager</button>
              {can.calibrate && <button className={btnGhost} onClick={() => setMode('calibrate')}>Change a rating…</button>}
            </div>
            {mode === 'return' && <div className="space-y-2"><Note label="What should the manager change?" rows={2} value={text} onChange={setText} /><GuardedButton busy={busy} missing={needText(5, 'you write what to change')} onClick={() => act('review-return', { note: text }, 'Sent back.')}>Send back</GuardedButton></div>}
            {mode === 'calibrate' && <Calibrate rv={rv} reload={reload} close={() => setMode('')} />}
          </div>
        )}
        {can.publish && <div><p className="text-sm text-slate-600 mb-1">Approved. It will be shared with {rv.name} on {rv.publishOn}.</p><button className={btnPrimary} disabled={busy} onClick={() => act('review-publish', {}, 'Shared.')}>Share now</button></div>}
        {can.respond && (
          <div className="space-y-2">
            <p className="text-sm text-slate-700">Please read your review above, then:</p>
            <div className="flex flex-wrap gap-2"><button className={btnPrimary} disabled={busy} onClick={() => act('review-respond', { agree: true }, 'Thank you. Your review is complete.')}>I have read it and acknowledge it</button><button className={btnGhost} onClick={() => setMode('disagree')}>I disagree with something</button></div>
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
        {can.conduct && (
          <div className="border-t border-slate-100 pt-3">
            <p className="text-xs text-slate-500 mb-1.5">Misconduct is not a performance score. Handing over tells an approver, stores no details, and changes nothing here.</p>
            <ConfirmButton className={btnGhost} question="Hand over to the separate conduct process?" yes="Hand over" onConfirm={() => run(async () => { await pmService.post('conduct', { uid: rv.uid }); }, 'Handed over. Tell the approver the details directly.')}>Hand over a conduct matter…</ConfirmButton>
          </div>
        )}
      </div>
    </Card>
  );
};
