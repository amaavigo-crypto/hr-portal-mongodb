import React, { useState } from 'react';
import { ExternalLink, Plus, Trash2, Check, AlertTriangle, ArrowRight, Target, Users, ClipboardCheck, Download } from 'lucide-react';
import { downloadGoalSheet } from './planPdf';
import { GrowthNotes, YearSummary } from './YearSummary';
import { pmService } from '../../services/pmService';
import { openSection } from './pmNav';
import { Loading, useLoad } from '../common/loadUi';
import { Pill } from '../common/loadUi';
import { Card, Drawer, Field, btnGhost, btnPrimary, input, todayIst, useRunner } from '../leave/ui';
import { Empty, Fold, GuardedButton, Note, ResultNote, StatusChip, score, when } from './common';
import { GROWTH_WORDS, DEFAULT_WEIGHTS, groupOf, vagueKpi, type Weights } from '../../../shared/pmEngine';

const PROBATION_WORDS: Record<string, string> = { ON_TRACK: 'On track', CONFIRM: 'Confirm in the role', EXTEND: 'Extend probation', CONCERN: 'Serious concern, HR to discuss' };

type Part = 'deliver' | 'work' | 'process';

/**
 * My performance plan: one page for the review period.
 * Three parts (what I deliver, how I work, how I follow process) and one acknowledgement for all of them.
 * Work, check-ins, reviews and growth sit below as closed rows.
 */
export const Mine: React.FC<{ openReview: (id: string) => void }> = ({ openReview }) => {
  const { data, error, loading, reload } = useLoad(() => Promise.all([pmService.get('my'), pmService.get('home').catch(() => ({ todo: [] }))]).then(([my, home]) => ({ ...my, todo: home.todo || [] })), []);
  const { busy, note, run } = useRunner();
  const [part, setPart] = useState<Part>('deliver');
  const [reading, setReading] = useState<{ title: string; text: string } | null>(null);
  const [workOpen, setWorkOpen] = useState(false);
  const [workKpi, setWorkKpi] = useState({ id: '', n: 0 });
  if (!data) return <Loading error={error} loading={loading} />;
  const plan = data.plan;
  const w: Weights = data.weights || DEFAULT_WEIGHTS;
  const act = (action: string, body: any, done?: string) => run(async () => { await pmService.post(action, body); await reload(); }, done);
  // A blank tab is opened straight away (so the browser does not block it), then pointed at the file. Inline files show here instead.
  const openSop = (x: any) => {
    const tab = window.open('', '_blank');
    run(async () => {
      const r = await pmService.post('sop-open', { planId: plan.id, documentId: x.documentId });
      if (r.url && tab) tab.location.href = r.url;
      else { tab?.close(); setReading({ title: x.title, text: r.text || 'This document has no readable text here. Open it from Documents.' }); }
      await reload();
    });
  };

  const sops: any[] = plan?.sops || [];
  const kpis: any[] = plan?.kpis || [];
  const comps: any[] = plan?.competencies || [];
  const active = plan?.status === 'ACTIVE';
  const fullyAcked = active && !!plan.ackAt && sops.every((x) => x.ackAt);
  const unopened = sops.filter((x) => !x.ackAt && !x.openedAt);
  const verified = kpis.reduce((n, k) => n + (k.evidence || 0), 0);
  const weightTotal = kpis.reduce((n, k) => n + (Number(k.weight) || 0), 0);
  const dueCheckin = (data.checkins || []).find((ci: any) => ci.status !== 'DONE');
  const pastCheckins = (data.checkins || []).filter((ci: any) => ci.status === 'DONE');
  const waiting = data.reviews.filter((r: any) => r.status === 'SELF' || r.status === 'PUBLISHED');
  const addWork = (id: string) => { setWorkKpi({ id, n: workKpi.n + 1 }); setWorkOpen(true); setTimeout(() => document.getElementById('pm-my-work')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 0); };

  const steps = [
    { label: 'Plan created from your role', done: !!plan && plan.status !== 'ON_HOLD' },
    { label: 'Manager set targets', done: !!plan && ['HR_CHECK', 'ACTIVE'].includes(plan.status) },
    { label: 'HR approved', done: active },
    { label: fullyAcked ? 'You acknowledged' : 'Your acknowledgement', done: fullyAcked },
  ];
  const firstOpen = steps.findIndex((s) => !s.done);

  const parts: { key: Part; weight: number; label: string; meta: string; icon: React.ReactNode }[] = [
    { key: 'deliver', weight: w.results, label: 'What I deliver', meta: `${kpis.length} KPI${kpis.length === 1 ? '' : 's'} · ${verified} verified work item${verified === 1 ? '' : 's'}`, icon: <Target className="w-4 h-4" /> },
    { key: 'work', weight: w.behaviour, label: 'How I work', meta: `${comps.length} behaviour${comps.length === 1 ? '' : 's'}`, icon: <Users className="w-4 h-4" /> },
    { key: 'process', weight: w.sop, label: 'How I follow process', meta: sops.length ? `${sops.length} SOP${sops.length === 1 ? '' : 's'}${unopened.length ? ` · ${unopened.length} to read` : ''}` : 'No SOPs for your role', icon: <ClipboardCheck className="w-4 h-4" /> },
  ];

  return (
    <div className="space-y-4">
      <div>
        <div className="text-xs font-bold text-slate-500">Performance · {data.periodName}</div>
        <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">My performance plan</h2>
        {plan && <p className="text-sm text-slate-600 mt-0.5">{plan.designation}{plan.department ? ` · ${plan.department}` : ''}{plan.managerName ? ` · Manager: ${plan.managerName}` : ''}</p>}
        {active && <button type="button" className={`${btnGhost} mt-2`} onClick={() => downloadGoalSheet(plan, data.myName)}><Download className="w-4 h-4" />Goal sheet (PDF)</button>}
      </div>
      <ResultNote note={note} />
      <Drawer open={!!reading} onClose={() => setReading(null)} title={reading?.title || ''} subtitle="Read it to the end, then close this. Reading is recorded; you acknowledge everything together below.">
        <div className="whitespace-pre-wrap text-sm text-slate-700">{reading?.text}</div>
      </Drawer>

      {!plan ? (
        <Card><Empty text="You have no plan yet. It is created automatically from your role; HR will tell you if anything is missing." /></Card>
      ) : (
        <>
          {waiting.map((r: any) => (
            <div key={r.id} className="rounded-2xl bg-[#6A3DE8] text-white p-5 flex flex-wrap items-center justify-between gap-3">
              <div className="text-base font-extrabold">{r.status === 'SELF' ? `Your ${r.cycleName} self-review is open` : `Your ${r.cycleName} result is ready. Read it and respond.`}</div>
              <button type="button" className="min-h-[44px] px-5 rounded-xl bg-white text-[#3d2fa8] text-sm font-extrabold" onClick={() => openReview(r.id)}>Open</button>
            </div>
          ))}

          {fullyAcked ? (
            <p className="text-sm font-bold text-emerald-700">Created from role → targets set → HR approved → you acknowledged ✓</p>
          ) : (
            <ol aria-label="Plan progress" className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              {steps.map((s, i) => (
                <li key={s.label} className="flex items-center gap-2">
                  {i > 0 && <span aria-hidden="true" className={`hidden sm:block w-8 h-0.5 ${s.done ? 'bg-emerald-300' : 'bg-slate-200'}`} />}
                  <span className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold ${s.done ? 'bg-emerald-600 text-white' : i === firstOpen ? 'bg-[#6A3DE8] text-white' : 'bg-slate-100 text-slate-500'}`}>{s.done ? <Check className="w-3.5 h-3.5" /> : i + 1}</span>
                  <span className={`text-xs font-bold ${s.done ? 'text-emerald-700' : i === firstOpen ? 'text-slate-900' : 'text-slate-500'}`}>{s.label}</span>
                </li>
              ))}
            </ol>
          )}

          {!active && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-900">
              {plan.status === 'ON_HOLD' ? `Your plan is waiting for HR to finish something: ${(plan.holds || []).join(' ')}` : plan.status === 'SET_TARGETS' ? 'Your manager is setting your targets.' : 'HR is checking the targets your manager set.'} You will get an email when it is ready. You can already see what you will be measured on below.
            </div>
          )}

          <div className="space-y-4 min-w-0">
              <div role="tablist" aria-label="Parts of my plan" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {parts.map((p) => (
                  <button key={p.key} type="button" role="tab" aria-selected={part === p.key} onClick={() => setPart(p.key)}
                    className={`text-left rounded-xl bg-white px-3.5 py-3 border-2 transition-colors ${part === p.key ? 'border-[#6A3DE8] shadow-sm' : 'border-slate-200 hover:border-slate-300'}`}>
                    <span className="flex items-center justify-between gap-2"><span className={`text-3xl font-extrabold ${part === p.key ? 'text-[#4b3db8]' : 'text-slate-900'}`}>{p.weight}%</span><span className="text-slate-400">{p.icon}</span></span>
                    <span className="block text-sm font-extrabold text-slate-900 mt-1">{p.label}</span>
                    <span className="block text-xs text-slate-500 mt-0.5">{p.meta}</span>
                  </button>
                ))}
              </div>

              {part === 'deliver' && (
                <Card title="What I deliver" subtitle="Your KPIs and targets. Work you record (and your manager verifies) is shown as evidence; counts are never turned into a rating by themselves."
                  right={kpis.length > 0 && <span className={`text-[11px] font-bold px-2 py-1 rounded-full ${weightTotal === 100 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>Weights {weightTotal}% of 100%</span>}>
                  {kpis.length === 0 ? <Empty text="No KPIs yet. They come from your role's template." /> : (
                    <div className="divide-y divide-slate-100">
                      {kpis.map((k) => {
                        const vague = k.target ? vagueKpi(k.target) : null;
                        return (
                          <div key={k.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                            <div className="min-w-0 flex-1 basis-[240px]">
                              <div className="text-sm font-bold text-slate-900">{k.kpi}</div>
                              <div className="text-sm text-slate-700">{k.target ? `Target: ${k.target}` : <span className="text-slate-400">Manager to set the target</span>} · weight {k.weight}%</div>
                              <div className="text-xs text-slate-500">{k.kra}{k.measure ? ` · measured by ${k.measure}` : ''} · {k.evidence || 0} verified{k.pending ? ` (+${k.pending} waiting)` : ''}</div>
                              {vague && <div className="text-[11px] text-amber-700 mt-0.5 flex items-start gap-1"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />Unclear target. Ask your manager how it is measured.</div>}
                            </div>
                            {active && <button type="button" className={btnGhost} onClick={() => addWork(k.id)}><Plus className="w-4 h-4" />Add work</button>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>
              )}

              {part === 'work' && (
                <Card title="How I work" subtitle="Behaviour you show at work, rated 1–5 at review time with examples. 'Not observed' is left out of the score, never counted as 0.">
                  {comps.length === 0 ? <Empty text="No behaviours set yet." /> : (
                    <div className="space-y-3">
                      {Array.from(new Set(comps.map((x) => groupOf(x)))).map((g) => (
                        <div key={g}>
                          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{g}</div>
                          <div className="divide-y divide-slate-100">
                            {comps.filter((x) => groupOf(x) === g).map((x) => (
                              <div key={x.id} className="py-2"><div className="text-sm font-bold text-slate-800">{x.name}</div>{x.standard && <div className="text-xs text-slate-500">{x.standard}</div>}</div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              )}

              {part === 'process' && (
                <Card title="How I follow process" subtitle="The SOPs for your role. Reading, acknowledging and actually following are recorded separately; following is checked at review time.">
                  {sops.length === 0 ? <Empty text="No SOPs apply to your role. This part is left out and the other weights are rescaled." /> : (
                    <div className="divide-y divide-slate-100">
                      {sops.map((x) => (
                        <div key={x.documentId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-slate-800 flex flex-wrap items-center gap-1.5">{x.title}{x.critical && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-rose-50 text-rose-700">Critical · never averaged away</span>}</div>
                            <div className="text-xs text-slate-500">Version {x.versionNumber || '-'}{x.assignedOn ? ` · assigned ${x.assignedOn}` : ''}</div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${x.openedAt || x.ackAt ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{x.openedAt || x.ackAt ? 'Read' : 'Not opened yet'}</span>
                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${x.ackAt ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{x.ackAt ? `Acknowledged ${when(x.ackAt)}` : 'Not acknowledged'}</span>
                            {x.videoUrl && <a className={btnGhost} href={x.videoUrl} target="_blank" rel="noreferrer">Induction video</a>}
                            <button className={btnGhost} disabled={busy} onClick={() => openSop(x)}><ExternalLink className="w-3.5 h-3.5" />Open</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              )}

              {active && (
                <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  {fullyAcked ? (
                    <p className="text-sm font-bold text-emerald-700 flex items-center gap-1.5"><Check className="w-4 h-4" />Acknowledged on {when(plan.ackAt)}. If an SOP changes, only that SOP will ask again.</p>
                  ) : (
                    <>
                      <p className="text-sm text-slate-700 flex-1 min-w-[240px]">One click acknowledges your targets, behaviours and the current SOP versions together.{unopened.length > 0 && ' Open each SOP first (in "How I follow process").'}</p>
                      <GuardedButton busy={busy} missing={unopened.map((x) => `you open "${x.title}"`)} onClick={() => act('plan-ack-all', { id: plan.id }, 'Thank you. Your plan is acknowledged.')}>Acknowledge my plan</GuardedButton>
                    </>
                  )}
                </div>
              )}
            </div>

          <div className="rounded-xl bg-brand-50 border border-brand-100 px-4 py-3 text-xs text-brand-900 leading-relaxed">
            <b>How you are scored:</b> What I deliver {w.results}% · How I work {w.behaviour}% · How I follow process {w.sop}%. Task counts and login hours are never turned into ratings, and missing evidence never lowers your score.
          </div>
        </>
      )}

      {active && (
        <div id="pm-my-work">
          <Fold title="My work" hint={data.evidence.length ? `${data.evidence.length} recorded` : 'Record what you deliver'} open={workOpen} onToggle={setWorkOpen}>
            <MyWork key={workKpi.n} kpiId={workKpi.id} plan={plan} items={data.evidence} reload={reload} />
          </Fold>
        </div>
      )}

      {plan && (
        <Fold title="Monthly check-in" hint={dueCheckin ? `${dueCheckin.month} is open` : 'Nothing due'} defaultOpen={!!dueCheckin && !dueCheckin.wentWell}>
          <p className="text-xs text-slate-500">Three short questions: what went well, what is blocked, what is next. Your notes are optional and feed your performance review.</p>
          {dueCheckin ? <CheckinForm ci={dueCheckin} reload={reload} /> : <p className="text-sm text-slate-500">{active ? 'Nothing due. The next one appears on the 1st of the month.' : 'Check-ins start once your targets are approved.'}</p>}
          {pastCheckins.length > 0 && <h4 className="text-sm font-bold pt-2">Earlier check-ins</h4>}
          {pastCheckins.map((ci: any) => (
            <div key={ci.id} className="border border-slate-200 rounded-lg px-3 py-2 text-sm"><div className="flex justify-between"><b>{ci.month}</b><StatusChip status="DONE" /></div><p className="text-slate-700 mt-1">{ci.managerComment}</p></div>
          ))}
        </Fold>
      )}

      <Fold title="Reviews and my year" hint={data.reviews.length ? `${data.reviews.length} review${data.reviews.length > 1 ? 's' : ''}` : 'No reviews yet'}>
      <Card title="My reviews">
        {data.reviews.length === 0 ? <Empty text="No reviews yet. A review opens at the end of each review period." /> : (
          <div className="space-y-2">
            {data.reviews.map((r: any) => (
              <button key={r.id} onClick={() => openReview(r.id)} className="w-full flex items-center justify-between gap-2 border border-slate-200 rounded-lg px-3 py-2 hover:bg-slate-50 text-left">
                <span className="text-sm font-semibold">{r.cycleName}{r.score?.overall ? <span className="text-slate-500 font-normal"> · {score(r.score.overall)} ({r.score.band})</span> : ''}</span>
                <StatusChip status={r.status} kind="review" />
              </button>
            ))}
          </div>
        )}
      </Card>

      {data.probation?.length > 0 && (
        <Card title="My probation reviews">
          {data.probation.map((p: any) => <div key={p.id} className="border-t border-slate-100 first:border-t-0 py-2 text-sm"><b>{p.label}</b> · {PROBATION_WORDS[p.outcome]} <span className="text-xs text-slate-500">· {p.doneBy}, {p.doneOn}</span><p className="text-xs text-slate-600">Role fit: {p.roleFit} · Learning: {p.learning} · Performance: {p.performance}</p></div>)}
        </Card>
      )}
      {(data.reviews.length > 0 || data.years?.length > 0) && <Card title="My year"><YearSummary /></Card>}
      </Fold>

      {(data.growth.length > 0 || data.learning?.length > 0) && (
      <Fold title="Growth plan and learning" hint={data.growth.some((g: any) => g.status === 'ACTIVE') ? 'Active plan' : undefined} defaultOpen={data.growth.some((g: any) => g.status === 'ACTIVE')}>
      {data.learning?.length > 0 && (
        <Card title="Learning materials" subtitle="Approved by HR.">
          {data.learning.map((l: any) => <p key={l.id} className="text-sm py-0.5"><a className="underline" href={l.url} target="_blank" rel="noreferrer">{l.title}</a>{l.topics.length ? <span className="text-xs text-slate-500"> · {l.topics.join(', ')}</span> : ''}</p>)}
        </Card>
      )}

      {data.growth.length > 0 && (
        <Card title="My growth plans">
          {data.growth.map((g: any) => (
            <div key={g.id} className="border border-slate-200 rounded-lg px-3 py-2 mb-2">
              <div className="flex items-center justify-between gap-2"><b className="text-sm">{GROWTH_WORDS[g.type as keyof typeof GROWTH_WORDS]} · after {g.cycleName}</b><StatusChip status={g.status} kind="growth" /></div>
              <p className="text-sm text-slate-700 mt-1">{g.objective}</p>
              {g.expected && <p className="text-xs text-slate-500 mt-1">Expected: {g.expected}. Support: {g.support}</p>}
              <ul className="mt-2 space-y-1">{g.actions.map((a: any, i: number) => (
                <li key={i}><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={a.done} disabled={g.status !== 'ACTIVE' || busy} onChange={(e) => act('growth-action', { id: g.id, index: i, done: e.target.checked })} />{a.text}</label></li>
              ))}</ul>
              <p className="text-xs text-slate-500 mt-1">Follow-up on {g.reviewDate}{g.outcome ? ` · Outcome: ${g.outcome}` : ''}</p>
              <GrowthNotes g={g} reload={reload} />
            </div>
          ))}
        </Card>
      )}

      </Fold>
      )}

      {data.pastPlans.length > 0 && <p className="text-xs text-slate-500">Earlier plans kept for your history: {data.pastPlans.map((p: any) => `${p.designation} (${p.department}) until ${p.effectiveTo}`).join('; ')}.</p>}
    </div>
  );
};

/** Record work against a KPI. Your manager verifies it; it is information for the review, not a score by itself. */
const MyWork: React.FC<{ kpiId: string; plan: any; items: any[]; reload: () => void }> = ({ kpiId, plan, items, reload }) => {
  const [f, setF] = useState({ kpiId, date: todayIst(), title: '', link: '' });
  const { busy, note, run } = useRunner();
  const [disputing, setDisputing] = useState('');
  const [why, setWhy] = useState('');
  const missing = [!f.kpiId && 'you pick a KPI', f.title.trim().length < 4 && 'you describe the work', !f.date && 'you pick the date'].filter(Boolean) as string[];
  return (
    <div>
      <p className="text-xs text-slate-500 mb-2">Your manager verifies it. Finished tasks are added here automatically where they are linked to a KPI.</p>
      <ResultNote note={note} />
      <div className="grid md:grid-cols-4 gap-2 items-end">
        <Field label="Which KPI?"><select className={input} value={f.kpiId} onChange={(e) => setF({ ...f, kpiId: e.target.value })}><option value="">Pick one…</option>{plan.kpis.map((k: any) => <option key={k.id} value={k.id}>{k.kpi}</option>)}</select></Field>
        <Field label="What did you do?"><input className={input} value={f.title} placeholder="e.g. Diwali campaign launched" onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="When?"><input type="date" className={input} max={todayIst()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Link (optional)"><input className={input} value={f.link} placeholder="https://…" onChange={(e) => setF({ ...f, link: e.target.value })} /></Field>
      </div>
      <div className="mt-2"><GuardedButton busy={busy} missing={missing} onClick={() => run(async () => { await pmService.post('ev-add', f); setF({ ...f, title: '', link: '' }); reload(); }, 'Added. Your manager will verify it.')}><Plus className="w-4 h-4" />Add work</GuardedButton></div>
      <div className="mt-3 divide-y divide-slate-100">
        {items.length === 0 ? <Empty text="Nothing recorded yet." /> : items.slice(0, 30).map((e) => (
          <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
            <span><span className="text-slate-400 mr-2">{e.date}</span>{e.link ? <a className="underline" href={e.link} target="_blank" rel="noreferrer">{e.title}</a> : e.title} <span className="text-xs text-slate-500">→ {e.kpiName}</span>{e.note ? <span className="text-xs text-rose-600"> ({e.note})</span> : ''}</span>
            <span className="flex items-center gap-2">{e.status === 'DISPUTED' ? <Pill tone="amber">Disputed</Pill> : <StatusChip status={e.status} />}{['PENDING', 'VERIFIED'].includes(e.status) && disputing !== e.id && <button type="button" className="text-xs underline text-slate-500" onClick={() => { setDisputing(e.id); setWhy(''); }}>Not my work?</button>}{e.status === 'PENDING' && e.source === 'MANUAL' && <button aria-label="Delete" className="text-slate-400 hover:text-rose-600" onClick={() => run(async () => { await pmService.post('ev-delete', { id: e.id }); reload(); })}><Trash2 className="w-4 h-4" /></button>}</span>
            {disputing === e.id && (
              <div className="basis-full flex flex-wrap gap-2 items-start">
                <input aria-label="Why is it not your work?" className={`${input} flex-1 min-w-[220px]`} placeholder="Who else did it, or why is it not yours?" value={why} onChange={(ev) => setWhy(ev.target.value)} />
                <GuardedButton busy={busy} missing={why.trim().length < 5 ? ['you say why'] : []} onClick={() => run(async () => { await pmService.post('ev-dispute', { id: e.id, note: why }); setDisputing(''); reload(); }, 'Marked as disputed.')}>Send</GuardedButton>
                <button type="button" className={btnGhost} onClick={() => setDisputing('')}>Cancel</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

/** This month's check-in: what went well, what is blocked, what help is needed. */
const CheckinForm: React.FC<{ ci: any; reload: () => void }> = ({ ci, reload }) => {
  const [f, setF] = useState({ wentWell: ci.wentWell || '', blockers: ci.blockers || '', nextFocus: ci.nextFocus || '' });
  const { busy, note, run } = useRunner();
  return (
    <div className="space-y-2">
      <ResultNote note={note} />
      <Note label="What went well?" rows={2} value={f.wentWell} onChange={(v) => setF({ ...f, wentWell: v })} />
      <Note label="What is blocked?" rows={2} value={f.blockers} onChange={(v) => setF({ ...f, blockers: v })} />
      <Note label="Focus for next month" rows={2} value={f.nextFocus} onChange={(v) => setF({ ...f, nextFocus: v })} />
      <button className={`${btnPrimary} w-full`} disabled={busy} onClick={() => run(async () => { await pmService.post('checkin-save', { id: ci.id, ...f }); reload(); }, 'Saved. Your manager will see it.')}>Save my notes</button>
    </div>
  );
};
