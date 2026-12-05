import React, { useState } from 'react';
import { ArrowLeft, Check, X, Upload, Plus, Trash2 } from 'lucide-react';
import { pmService } from '../../services/pmService';
import { Loading, useLoad } from '../common/loadUi';
import { Card, ConfirmButton, Drawer, Field, Notice, btnGhost, btnPrimary, input, todayIst, addDaysIso, useRunner } from '../leave/ui';
import { hrbpService } from '../../services/hrbpService';
import { RECOMMENDATION_LABEL } from '../../../shared/talentCycle';
import { GrowthNotes, YearSummary } from './YearSummary';
import { Empty, Fold, GuardedButton, Intro, Note, ResultNote, StatusChip } from './common';
import { GROWTH_WORDS, kpiProblem } from '../../../shared/pmEngine';
import type { Go } from './Home';

type Kind = 'prob' | 'verify' | 'checkin' | 'growth';
const KINDS: Record<Kind, { button: string; text: (n: number) => string }> = {
  prob: { button: 'Write review', text: () => 'Probation review due' },
  verify: { button: 'Verify work', text: (n) => `${n} work item${n > 1 ? 's' : ''} to verify` },
  checkin: { button: 'Do check-in', text: (n) => `${n > 1 ? `${n} check-ins` : 'Monthly check-in'} waiting` },
  growth: { button: 'Growth plan', text: () => 'Growth plan to act on' },
};

/** A manager's page: one row per person with one next step. Everything for that person opens under their row. */
export const Team: React.FC<{ go: Go }> = ({ go }) => {
  const { data, error, loading, reload } = useLoad(() => Promise.all([pmService.get('team'), pmService.get('sop-checks').catch(() => ({ items: [] }))]).then(([team, sop]) => ({ ...team, sopChecks: sop.items })), []);
  const [person, setPerson] = useState<{ uid: string; name: string } | null>(null);
  // The boxes shown are fixed when the row is opened, so finishing the last item still shows its confirmation.
  const [open, setOpen] = useState<{ uid: string; kinds: Kind[] } | null>(null);
  if (!data) return <Loading error={error} loading={loading} />;
  const uids = new Set(data.people.map((p: any) => p.uid));
  const probation: any[] = data.probation || [];
  const today = todayIst();
  const of = (uid: string) => ({
    prob: probation.filter((x) => x.uid === uid),
    verify: data.evidence.filter((x: any) => x.uid === uid),
    checkin: data.checkins.filter((x: any) => x.uid === uid),
    growth: data.growth.filter((x: any) => x.uid === uid),
  });
  const boxes = (kinds: Kind[], items: Record<Kind, any[]>) => (
    <>
      {kinds.includes('prob') && items.prob.some((p) => !p.own) && <ProbationBox items={items.prob.filter((p) => !p.own)} reload={reload} />}
      {kinds.includes('prob') && items.prob.some((p) => p.own) && <OwnProbationBox items={items.prob.filter((p) => p.own)} reload={reload} />}
      {kinds.includes('verify') && <VerifyBox items={items.verify} reload={reload} />}
      {kinds.includes('checkin') && <CheckinBox items={items.checkin} reload={reload} />}
      {kinds.includes('growth') && <GrowthBox items={items.growth} reload={reload} />}
    </>
  );
  // Probation reviews for someone who is not in the list below (for example their manager changed) must not disappear.
  const others = probation.filter((p) => !uids.has(p.uid));
  return (
    <div className="space-y-4">
      <Intro title="My team" what="One row per person, one next step." />
      <PersonDrawer person={person} close={() => setPerson(null)} />
      {data.sopChecks.some((x: any) => x.pending) && (
        <Card title="SOP checks" subtitle="You own these processes. Answer only your SOP lines.">
          {data.sopChecks.filter((x: any) => x.pending).map((x: any) => (
            <div key={x.id} className="flex items-center justify-between gap-2 border-t border-slate-100 first:border-t-0 py-2 text-sm">
              <span><b>{x.name}</b> · {x.cycleName} · {x.pending} to answer</span>
              <button className={btnPrimary} onClick={() => go.sopcheck(x.id)}>Open</button>
            </div>
          ))}
        </Card>
      )}
      {others.length > 0 && boxes(['prob'], { prob: others, verify: [], checkin: [], growth: [] })}
      <div className="bg-white border border-slate-200 rounded-2xl px-5">
        {data.people.length === 0 ? <Empty text="Nobody reports to you in the portal." /> : data.people.map((p: any) => {
          const items = of(p.uid);
          const have = (Object.keys(KINDS) as Kind[]).filter((k) => items[k].length > 0);
          // A growth plan only becomes a next step when it needs confirming or its follow-up date has come.
          const due = have.filter((k) => k !== 'growth' || items.growth.some((g: any) => g.status === 'PROPOSED' || g.reviewDate <= today));
          const targets = p.plan?.status === 'SET_TARGETS';
          const review = p.review?.status === 'MANAGER';
          const isOpen = open?.uid === p.uid;
          const toggle = () => setOpen(isOpen ? null : { uid: p.uid, kinds: have });
          const todo = [targets && 'Targets not set', review && 'Review waiting for you', ...due.map((k) => KINDS[k].text(items[k].length))].filter(Boolean) as string[];
          return (
            <div key={p.uid} className="border-t border-slate-100 first:border-t-0 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex-1 basis-[200px] min-w-0">
                  <button type="button" className="text-sm font-bold underline decoration-slate-300 hover:decoration-slate-700" onClick={() => setPerson({ uid: p.uid, name: p.name })}>{p.name}</button>
                  <div className="text-xs text-slate-500">{p.designation}</div>
                </div>
                <div className="flex-1 basis-[220px] text-sm">
                  {todo.length ? <span className="text-slate-800">{todo[0]}{todo.length > 1 && <span className="text-xs text-slate-500"> · +{todo.length - 1} more</span>}</span> : <span className="text-emerald-700 font-bold">Nothing waiting for you</span>}
                  <div className="flex flex-wrap items-center gap-x-3 text-xs text-slate-500">
                    {p.plan && !targets && <span>Plan: <StatusChip status={p.plan.status} kind="plan" /></span>}
                    {p.review && !review && <button type="button" className="underline text-left" onClick={() => go.review(p.review.id)}>{p.review.cycleName} review: {p.review.statusText}</button>}
                    {p.plan?.status === 'ON_HOLD' && <span className="text-amber-700">{p.plan.holds.join(' ')}</span>}
                  </div>
                </div>
                <div className="flex gap-2 justify-end sm:w-[230px]">
                  {targets ? <button className={btnPrimary} onClick={() => go.targets(p.plan.id)}>Set targets</button>
                    : review ? <button className={btnPrimary} onClick={() => go.review(p.review.id)}>Review</button>
                      : due.length ? <button className={btnPrimary} aria-expanded={isOpen} onClick={toggle}>{isOpen ? 'Close' : KINDS[due[0]].button}</button> : null}
                  {have.length > 0 && (targets || review || !due.length) && <button className={btnGhost} aria-expanded={isOpen} onClick={toggle}>{isOpen ? 'Close' : 'More'}</button>}
                  {!targets && !review && !have.length && <button className={btnGhost} onClick={() => setPerson({ uid: p.uid, name: p.name })}>View year</button>}
                </div>
              </div>
              {isOpen && open && <div className="mt-3 space-y-3 bg-slate-50 rounded-xl p-3">{boxes(open.kinds, items)}</div>}
            </div>
          );
        })}
      </div>
      <Fold title="Import work from a file"><ImportBox reload={reload} /></Fold>
    </div>
  );
};

const PersonDrawer: React.FC<{ person: { uid: string; name: string } | null; close: () => void }> = ({ person, close }) => {
  const { busy, note, run } = useRunner();
  return (
    <Drawer open={!!person} onClose={close} title={person?.name || ''} subtitle="Year summary">
      {person && (
        <div className="space-y-4">
          <YearSummary key={person.uid} uid={person.uid} />
          <div className="border-t border-slate-100 pt-3">
            <p className="text-xs text-slate-500 mb-1.5">Misconduct is not a performance score. Handing over tells an approver, stores no details, and changes no rating.</p>
            <ResultNote note={note} />
            <ConfirmButton className={btnGhost} disabled={busy} question="Hand over to the separate conduct process?" yes="Hand over" onConfirm={() => run(async () => { await pmService.post('conduct', { uid: person.uid }); }, 'Handed over. Tell the approver the details directly.')}>Hand over a conduct matter…</ConfirmButton>
          </div>
        </div>
      )}
    </Drawer>
  );
};

/** Probation reviews are kept by HR Business Partner; managers can write them here too. */
const ProbationBox: React.FC<{ items: any[]; reload: () => void }> = ({ items, reload }) => {
  const [open, setOpen] = useState('');
  const blank = { rating: '', kpiPct: '', recommendation: '', strengths: '', improvements: '' };
  const [f, setF] = useState(blank);
  const { busy, note, run } = useRunner();
  const missing = [!f.rating && 'you pick a rating', !f.recommendation && 'you pick a recommendation', f.strengths.trim().length < 5 && 'you write what is going well', f.improvements.trim().length < 5 && 'you write what to improve'].filter(Boolean) as string[];
  return (
    <Card title="Probation reviews">
      <ResultNote note={note} />
      {items.map((p) => {
        const id = `${p.id}_${p.key}`;
        return (
          <div key={id} className="border-t border-slate-100 first:border-t-0 py-2">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span><b>{p.name}</b> · {p.label}{p.final ? ' (final)' : ''} · due {p.dueOn}</span>
              {open !== id && <button className={btnPrimary} onClick={() => { setOpen(id); setF(blank); }}>Write review</button>}
            </div>
            {open === id && (
              <div className="mt-2 space-y-2">
                <div className="grid md:grid-cols-3 gap-2">
                  <Field label="Overall rating"><select className={input} value={f.rating} onChange={(e) => setF({ ...f, rating: e.target.value })}><option value="">Pick…</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
                  <Field label="Goals met % (optional)"><input type="number" min={0} max={200} className={input} value={f.kpiPct} onChange={(e) => setF({ ...f, kpiPct: e.target.value })} /></Field>
                  <Field label="Recommendation"><select className={input} value={f.recommendation} onChange={(e) => setF({ ...f, recommendation: e.target.value })}><option value="">Pick…</option>{Object.entries(RECOMMENDATION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
                </div>
                <Note label="What is going well" rows={2} value={f.strengths} onChange={(v) => setF({ ...f, strengths: v })} />
                <Note label="What to improve" rows={2} value={f.improvements} onChange={(v) => setF({ ...f, improvements: v })} />
                <div className="flex gap-2 items-start">
                  <GuardedButton busy={busy} missing={missing} onClick={() => run(async () => { await hrbpService.post('prob-feedback', { id: p.id, key: p.key, rating: Number(f.rating), kpiPct: f.kpiPct === '' ? undefined : Number(f.kpiPct), recommendation: f.recommendation, strengths: f.strengths, improvements: f.improvements }); setOpen(''); await reload(); }, 'Probation review sent.')}>Submit</GuardedButton>
                  <button className={btnGhost} onClick={() => setOpen('')}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </Card>
  );
};

/** For companies without HR Business Partner: role fit, learning and performance at each milestone. */
const OwnProbationBox: React.FC<{ items: any[]; reload: () => void }> = ({ items, reload }) => {
  const blank = { roleFit: '', learning: '', performance: '', outcome: '' };
  const [open, setOpen] = useState('');
  const [f, setF] = useState(blank);
  const { busy, note, run } = useRunner();
  const missing = [f.roleFit.trim().length < 5 && 'role fit', f.learning.trim().length < 5 && 'learning', f.performance.trim().length < 5 && 'performance', !f.outcome && 'an outcome'].filter(Boolean) as string[];
  return (
    <Card title="Probation reviews">
      <ResultNote note={note} />
      {items.map((p) => (
        <div key={p.id} className="border-t border-slate-100 first:border-t-0 py-2">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span><b>{p.name}</b> · {p.label}{p.final ? ' (final)' : ''} · due {p.dueOn}</span>
            {open !== p.id && <button className={btnPrimary} onClick={() => { setOpen(p.id); setF(blank); }}>Write review</button>}
          </div>
          {open === p.id && (
            <div className="mt-2 space-y-2">
              <Note label="Role fit" rows={2} value={f.roleFit} onChange={(v) => setF({ ...f, roleFit: v })} />
              <Note label="Learning" rows={2} value={f.learning} onChange={(v) => setF({ ...f, learning: v })} />
              <Note label="Performance" rows={2} value={f.performance} onChange={(v) => setF({ ...f, performance: v })} />
              <Field label="Outcome"><select className={`${input} max-w-xs`} value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}><option value="">Pick…</option><option value="ON_TRACK">On track</option><option value="CONFIRM">Confirm in the role</option><option value="EXTEND">Extend probation</option><option value="CONCERN">Serious concern, HR to discuss</option></select></Field>
              <div className="flex gap-2 items-start">
                <GuardedButton busy={busy} missing={missing} onClick={() => run(async () => { await pmService.post('probation-save', { id: p.id, ...f }); setOpen(''); await reload(); }, 'Probation review saved.')}>Submit</GuardedButton>
                <button className={btnGhost} onClick={() => setOpen('')}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      ))}
    </Card>
  );
};

const VerifyBox: React.FC<{ items: any[]; reload: () => void }> = ({ items, reload }) => {
  const { busy, note, run } = useRunner();
  const [why, setWhy] = useState<Record<string, string>>({});
  const [rejecting, setRejecting] = useState('');
  return (
    <Card title={`Work to verify${items.length ? ` (${items.length})` : ''}`} subtitle="Does this work count toward the KPI? Verified work shows up in the review. It never becomes a rating on its own.">
      <ResultNote note={note} />
      {items.length === 0 ? <Empty text="Nothing to verify." /> : items.map((e) => (
        <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-2 text-sm">
          <span><b>{e.name}</b> · {e.date} · {e.link ? <a className="underline" href={e.link} target="_blank" rel="noreferrer">{e.title}</a> : e.title} <span className="text-xs text-slate-500">→ {e.kpiName}</span>{e.status === 'DISPUTED' && <span className="block text-xs text-amber-800">Disputed by {e.disputedBy}: {e.disputeNote}</span>}</span>
          {rejecting === e.id ? (
            <span className="flex gap-2 items-center">
              <input className={input} placeholder="Why does it not count?" value={why[e.id] || ''} onChange={(ev) => setWhy({ ...why, [e.id]: ev.target.value })} />
              <GuardedButton busy={busy} missing={(why[e.id] || '').trim().length < 3 ? ['you say why'] : []} onClick={() => run(async () => { await pmService.post('ev-verify', { id: e.id, ok: false, note: why[e.id] }); setRejecting(''); reload(); }, 'Marked as not counting.')}>Confirm</GuardedButton>
              <button className={btnGhost} onClick={() => setRejecting('')}>Cancel</button>
            </span>
          ) : (
            <span className="flex gap-2">
              <button className={btnPrimary} disabled={busy} onClick={() => run(async () => { await pmService.post('ev-verify', { id: e.id, ok: true }); reload(); }, 'Verified.')}><Check className="w-4 h-4" />Counts</button>
              <button className={btnGhost} disabled={busy} onClick={() => setRejecting(e.id)}><X className="w-4 h-4" />Does not count</button>
            </span>
          )}
        </div>
      ))}
    </Card>
  );
};

const CheckinBox: React.FC<{ items: any[]; reload: () => void }> = ({ items, reload }) => {
  const [open, setOpen] = useState('');
  const [comment, setComment] = useState('');
  const { busy, note, run } = useRunner();
  return (
    <Card title={`Monthly check-ins${items.length ? ` (${items.length})` : ''}`} subtitle="Talk for a few minutes: what went well, what is blocking, focus for next month. Then write a one-line summary.">
      <ResultNote note={note} />
      {items.length === 0 ? <Empty text="No check-ins waiting." /> : items.map((ci) => (
        <div key={ci.id} className="border-t border-slate-100 py-2">
          <div className="flex items-center justify-between"><span className="text-sm"><b>{ci.name}</b> · {ci.month}</span>{open !== ci.id && <button className={btnGhost} onClick={() => { setOpen(ci.id); setComment(ci.managerComment || ''); }}>Do the check-in</button>}</div>
          {open === ci.id && (
            <div className="mt-2 space-y-2">
              {(ci.wentWell || ci.blockers || ci.nextFocus) ? <div className="text-xs text-slate-600 bg-slate-50 rounded-lg p-2">Their notes: went well: {ci.wentWell || '-'} · blocking: {ci.blockers || '-'} · next: {ci.nextFocus || '-'}</div> : <p className="text-xs text-slate-500">They did not add notes (that is fine).</p>}
              <Note label="Summary of the conversation" rows={2} value={comment} onChange={setComment} />
              <GuardedButton busy={busy} missing={comment.trim().length < 5 ? ['you write a short summary'] : []} onClick={() => run(async () => { await pmService.post('checkin-save', { id: ci.id, managerComment: comment, done: true }); setOpen(''); reload(); }, 'Check-in done.')}>Mark done</GuardedButton>
            </div>
          )}
        </div>
      ))}
    </Card>
  );
};

const GrowthBox: React.FC<{ items: any[]; reload: () => void }> = ({ items, reload }) => {
  const [edit, setEdit] = useState<any>(null);
  const { busy, note, run } = useRunner();
  const save = (confirm: boolean) => run(async () => { await pmService.post('growth-save', { ...edit, actions: edit.actions.filter((a: any) => a.text.trim()), confirm }); setEdit(null); reload(); }, confirm ? 'Confirmed and shared.' : 'Saved.');
  const missing = edit ? [
    edit.objective.trim().length < 5 && 'you write the objective',
    !(edit.reviewDate > todayIst()) && 'you pick a follow-up date in the future',
    edit.type !== 'RECOGNITION' && !edit.actions.some((a: any) => a.text.trim()) && 'you add at least one action',
    edit.type === 'IMPROVEMENT' && edit.expected.trim().length < 5 && 'you write the expected standard',
    edit.type === 'IMPROVEMENT' && edit.support.trim().length < 5 && 'you write the support you will give',
  ].filter(Boolean) as string[] : [];
  return (
    <Card title={`Growth plans${items.length ? ` (${items.length})` : ''}`} subtitle="After each review the system drafts a plan from the outcome. Check it, change anything, and confirm.">
      <ResultNote note={note} />
      {items.length === 0 ? <Empty text="No growth plans waiting." /> : items.map((g) => (
        <div key={g.id} className="border-t border-slate-100 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm"><b>{g.name}</b> · {GROWTH_WORDS[g.type as keyof typeof GROWTH_WORDS]} after {g.cycleName}</span>
            <span className="flex gap-2 items-center"><StatusChip status={g.status} kind="growth" />
              {g.status === 'PROPOSED' && edit?.id !== g.id && <button className={btnPrimary} onClick={() => setEdit({ id: g.id, type: g.type, objective: g.objective, expected: g.expected || '', support: g.support || '', gap: g.gap || '', evidenceNote: g.evidenceNote || '', startDate: g.startDate || todayIst(), reviewDate: g.reviewDate, actions: [...g.actions, { text: '' }] })}>Check and confirm</button>}
              {g.status === 'ACTIVE' && <CloseGrowth g={g} reload={reload} />}
            </span>
          </div>
          {edit?.id === g.id && (
            <div className="mt-2 space-y-2">
              <Field label="Type"><select className={input} value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })}>{Object.entries(GROWTH_WORDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
              <Note label="Objective" rows={2} value={edit.objective} onChange={(v) => setEdit({ ...edit, objective: v })} />
              {edit.type !== 'RECOGNITION' && <div className="grid md:grid-cols-2 gap-2"><Note label="The gap" rows={2} value={edit.gap} onChange={(v) => setEdit({ ...edit, gap: v })} /><Note label="Based on (what you saw, with dates)" rows={2} value={edit.evidenceNote} onChange={(v) => setEdit({ ...edit, evidenceNote: v })} /></div>}
              {edit.type === 'IMPROVEMENT' && <div className="grid md:grid-cols-2 gap-2"><Note label="Expected standard" rows={2} value={edit.expected} onChange={(v) => setEdit({ ...edit, expected: v })} /><Note label="Support you will give" rows={2} value={edit.support} onChange={(v) => setEdit({ ...edit, support: v })} /></div>}
              {edit.type !== 'RECOGNITION' && <Field label="Actions (training, coaching, a stretch task…)">
                <div className="space-y-1">{edit.actions.map((a: any, i: number) => <input key={i} className={input} value={a.text} placeholder={`Action ${i + 1}`} onChange={(e) => { const actions = edit.actions.map((x: any, j: number) => (j === i ? { ...x, text: e.target.value } : x)); if (i === actions.length - 1 && e.target.value) actions.push({ text: '' }); setEdit({ ...edit, actions }); }} />)}</div>
              </Field>}
              <Field label="Start date"><input type="date" className={input} value={edit.startDate} onChange={(e) => setEdit({ ...edit, startDate: e.target.value })} /></Field>
              <Field label="Follow-up date"><input type="date" className={input} min={addDaysIso(todayIst(), 1)} value={edit.reviewDate} onChange={(e) => setEdit({ ...edit, reviewDate: e.target.value })} /></Field>
              <div className="flex gap-2 items-start"><GuardedButton busy={busy} missing={missing} onClick={() => save(true)}>Confirm and share</GuardedButton><button className={btnGhost} onClick={() => save(false)}>Save for later</button><button className={btnGhost} onClick={() => setEdit(null)}>Cancel</button></div>
            </div>
          )}
          {g.status === 'ACTIVE' && <GrowthNotes g={g} reload={reload} />}
        </div>
      ))}
    </Card>
  );
};

const CloseGrowth: React.FC<{ g: any; reload: () => void }> = ({ g, reload }) => {
  const [open, setOpen] = useState(false); const [outcome, setOutcome] = useState('');
  const { busy, run } = useRunner();
  if (!open) return <button className={btnGhost} onClick={() => setOpen(true)}>Record outcome</button>;
  return (
    <span className="flex gap-2 items-center">
      <input className={input} placeholder="What happened?" value={outcome} onChange={(e) => setOutcome(e.target.value)} />
      <GuardedButton busy={busy} missing={outcome.trim().length < 5 ? ['you write the outcome'] : []} onClick={() => run(async () => { await pmService.post('growth-close', { id: g.id, outcome }); reload(); }, 'Completed.')}>Complete</GuardedButton>
    </span>
  );
};

/** Upload a CSV of finished work (from a task tool or a sheet). Rows that match nobody are listed, never guessed. */
export const ImportBox: React.FC<{ reload: () => void }> = ({ reload }) => {
  const { busy, note, run } = useRunner();
  const [problems, setProblems] = useState<string[]>([]);
  const [msg, setMsg] = useState('');
  const onFile = (f: File | undefined) => {
    if (!f) return;
    setMsg('');
    f.text().then((csv) => run(async () => { const r = await pmService.post('ev-import', { csv }); setProblems(r.problems || []); setMsg(r.message || ''); reload(); }));
  };
  return (
    <Card title="Import work from a file" subtitle="Optional. A CSV with columns: Email, Date (YYYY-MM-DD), KPI (the KPI wording), Title, Link. Imported work waits for the manager to verify it.">
      {msg && <Notice tone="ok">{msg}</Notice>}
      <ResultNote note={note} />
      <label className={`${btnGhost} cursor-pointer`}><Upload className="w-4 h-4" />Choose CSV file<input type="file" accept=".csv,text/csv" className="hidden" disabled={busy} onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} /></label>
      {problems.length > 0 && <ul className="mt-2 text-xs text-rose-700 list-disc pl-5 space-y-0.5">{problems.slice(0, 20).map((p, i) => <li key={i}>{p}</li>)}{problems.length > 20 && <li>…and {problems.length - 20} more</li>}</ul>}
    </Card>
  );
};

/** The manager fills one box per KPI. "Send to HR" stays locked until every target is filled and weights total 100. */
export const TargetsScreen: React.FC<{ id: string; back: () => void }> = ({ id, back }) => {
  const { data, error, loading, reload } = useLoad(() => pmService.get('plan', { id }), [id]);
  const [kpis, setKpis] = useState<any[] | null>(null);
  const [removed, setRemoved] = useState<string[]>([]);
  const { busy, note, run } = useRunner();
  if (!data) return <Loading error={error} loading={loading} />;
  const plan = data.plan;
  const rows = kpis || plan.kpis.map((k: any) => ({ ...k }));
  const setRow = (i: number, patch: any) => setKpis(rows.map((x: any, j: number) => (j === i ? { ...x, ...patch } : x)));
  const total = rows.reduce((s: number, k: any) => s + (Number(k.weight) || 0), 0);
  const weightProblem = kpiProblem(rows.map((k: any) => ({ ...k, weight: Number(k.weight) })));
  const missing = [...rows.filter((k: any) => !String(k.target || '').trim()).map((k: any) => `a target for "${k.kpi || 'the new goal'}"`), ...(weightProblem ? [weightProblem.replace(/\.$/, '')] : [])];
  const body = (send: boolean) => ({
    id, send, remove: removed,
    kpis: rows.filter((k: any) => !k.isNew).map((k: any) => ({ id: k.id, target: k.target, weight: Number(k.weight) })),
    add: rows.filter((k: any) => k.isNew).map((k: any) => ({ kra: k.kra, kpi: k.kpi, measure: k.measure, weight: Number(k.weight), target: k.target })),
  });
  // After saving, read the plan again so new goals carry their real ids.
  const save = (send: boolean) => run(async () => { await pmService.post('plan-targets', body(send)); if (send) { back(); return; } await reload(); setKpis(null); setRemoved([]); }, send ? 'Sent to HR for approval.' : 'Saved.');
  return (
    <div>
      <button className={`${btnGhost} mb-3`} onClick={back}><ArrowLeft className="w-4 h-4" />Back</button>
      <Intro title={`Targets for ${plan.name}`} what={`${plan.designation} · ${plan.department}. The KPIs come from HR's template for this role. You set the numbers.`} todo="One target per goal (number, % or deadline), then Send to HR." />
      {plan.hrNote && <Notice tone="warn">HR asked for a change: "{plan.hrNote}"</Notice>}
      <ResultNote note={note} />
      {!data.canSetTargets ? <Notice tone="info">These targets are not waiting for you ({plan.status.replace(/_/g, ' ').toLowerCase()}).</Notice> : (
        <Card>
          <div className="space-y-3">
            {rows.map((k: any, i: number) => (
              <div key={k.id} className="grid md:grid-cols-[1fr_1fr_90px_auto] gap-2 items-end border-b border-slate-100 pb-3">
                {k.isNew ? (
                  <div className="space-y-1">
                    <input aria-label="Goal" className={input} placeholder="Goal (what is delivered)" value={k.kpi} onChange={(e) => setRow(i, { kpi: e.target.value })} />
                    <input aria-label="Area" className={input} placeholder="Area (required)" value={k.kra} onChange={(e) => setRow(i, { kra: e.target.value })} />
                    <input aria-label="Measured by" className={input} placeholder="Measured by" value={k.measure} onChange={(e) => setRow(i, { measure: e.target.value })} />
                  </div>
                ) : <div><b className="text-sm">{k.kpi}</b><div className="text-xs text-slate-500">{k.kra}{k.measure ? ` · measured by ${k.measure}` : ''}</div></div>}
                <Field label="Target"><input className={input} value={k.target || ''} placeholder="e.g. 20 per month, 95% on time" onChange={(e) => setRow(i, { target: e.target.value })} /></Field>
                <Field label="Weight %"><input type="number" min={1} max={100} className={input} value={k.weight} onChange={(e) => setRow(i, { weight: e.target.value })} /></Field>
                <button type="button" aria-label="Remove goal" className={btnGhost} onClick={() => { if (!k.isNew) setRemoved([...removed, k.id]); setKpis(rows.filter((_: any, j: number) => j !== i)); }}><Trash2 className="w-4 h-4" /></button>
              </div>
            ))}
            <button type="button" className={btnGhost} onClick={() => setKpis([...rows, { id: `new${Date.now()}`, isNew: true, kra: '', kpi: '', measure: '', target: '', weight: 0 }])}><Plus className="w-4 h-4" />Add a goal</button>
            <p className={`text-xs font-bold ${total === 100 ? 'text-emerald-700' : 'text-rose-700'}`}>Weights total: {total}% {total === 100 ? '✓' : '(must be 100%)'}</p>
            <div className="flex gap-2 items-start"><GuardedButton busy={busy} missing={missing} onClick={() => save(true)}>Send to HR</GuardedButton><button className={btnGhost} disabled={busy || !!weightProblem} onClick={() => save(false)}>Save for later</button></div>
          </div>
        </Card>
      )}
    </div>
  );
};
