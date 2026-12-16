import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ClipboardCheck, Save, Send } from 'lucide-react';
import { Card, EmptyState, Field, Notice, btnGhost, btnPrimary, input, useRunner } from '../leave/ui';
import { PageHead, Pill, dmy } from '../leave/kit';
import { Loading, useLoad } from '../common/loadUi';
import { BAND_TONE, RatingPicker, Table, perf, useGo } from './kit';

const STAGE: Record<string, { t: string; tone: string }> = { SELF: { t: 'Self-review', tone: 'amber' }, MANAGER: { t: 'Manager review', tone: 'blue' }, CALIBRATION: { t: 'HR calibration', tone: 'violet' }, DONE: { t: 'Final', tone: 'green' } };
const RATING_WORDS = ['Below', 'Developing', 'Meets', 'Exceeds', 'Outstanding'];
const EV: Record<string, { t: string; tone: string }> = { PRAISE: { t: 'Praise', tone: 'green' }, FEEDBACK: { t: 'Feedback', tone: 'slate' }, NOTE: { t: 'Internal note', tone: 'amber' }, CHECKIN: { t: 'Check-in', tone: 'violet' }, ONE_ON_ONE: { t: '1:1 action', tone: 'blue' } };

export const Reviews: React.FC = () => {
  const go = useGo();
  const { data, error, loading } = useLoad(() => perf.get('reviews'), []);
  if (!data) return <Loading error={error} loading={loading} />;
  const table = (rows: any[], who: boolean) => (
    <Table cols={[who ? 'Employee' : 'Cycle', 'Stage', 'Due', 'Result', '']} rows={rows.length} empty={<p className="p-4 text-sm text-slate-500">Nothing here.</p>}>
      {rows.map((r) => (
        <tr key={r.id}>
          <td className="px-3 py-3"><div className="font-semibold">{who ? r.name : r.cycleName}</div><div className="text-xs text-slate-500">{who ? `${r.cycleName} · ${r.department || ''}` : `Manager: ${r.managerName || '—'}`}</div></td>
          <td className="px-3 py-3"><Pill tone={STAGE[r.stage]?.tone}>{STAGE[r.stage]?.t || r.stage}</Pill></td>
          <td className="px-3 py-3 text-xs text-slate-600">{r.stage === 'SELF' ? dmy(r.selfDue) : r.stage === 'MANAGER' ? dmy(r.managerDue) : '—'}</td>
          <td className="px-3 py-3">{r.final != null ? <span className="font-semibold">{r.final} <Pill tone={BAND_TONE[r.band] || 'slate'}>{r.band}</Pill></span> : <span className="text-xs text-slate-400">{r.released || who ? '—' : 'Not released'}</span>}</td>
          <td className="px-3 py-3 text-right"><button className={btnGhost} onClick={() => go.review(r.id)}>Open</button></td>
        </tr>
      ))}
    </Table>
  );
  return (
    <div className="space-y-5">
      <PageHead title="Reviews" subtitle="Self-review first, then your manager. HR checks ratings are fair across teams, then releases the result to you." />
      <Card title="My reviews">{table(data.mine, false)}</Card>
      {data.team.length > 0 && <Card title="My team" subtitle="Rate after you have read their self-review.">{table(data.team, true)}</Card>}
      {data.peer.length > 0 && <Card title="Peer reviews asked of you">{table(data.peer, true)}</Card>}
    </div>
  );
};

export const ReviewForm: React.FC<{ id: string }> = ({ id }) => {
  const go = useGo();
  const { data, error, loading, reload } = useLoad(() => perf.get('review', { id }), [id]);
  const { busy, note, run } = useRunner();
  const [f, setF] = useState<any>({ goals: {}, comps: {}, answers: {}, questionsRating: null, potential: null, comment: '' });
  const [peers, setPeers] = useState<string[]>([]);
  const [ack, setAck] = useState('');
  const r = data?.review; const cy = data?.cycle; const role = data?.role;
  const part: 'self' | 'manager' | 'peer' | null = !r ? null : role.self && r.stage === 'SELF' ? 'self' : role.manager && r.stage === 'MANAGER' ? 'manager' : role.peer && r.stage !== 'DONE' && !role.self ? 'peer' : null;
  useEffect(() => {
    if (!r) return;
    const src = part === 'self' ? r.self : part === 'manager' ? r.manager : part === 'peer' ? (r.peers || [])[0] : null; // a peer only receives their own entry
    setF({ goals: src?.goals || {}, comps: src?.comps || {}, answers: src?.answers || {}, questionsRating: src?.questionsRating ?? null, potential: src?.potential ?? null, comment: src?.comment || '' });
    setPeers(r.peerUids || []);
  }, [r?.id, r?.stage, part]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = useMemo(() => {
    if (!data || part !== 'manager') return null;
    const gs = data.goals.map((g: any) => ({ w: g.weight, r: f.goals[g.id] ?? (cy.autoRateGoals ? g.auto : null) })).filter((x: any) => x.r);
    const wsum = gs.reduce((s: number, x: any) => s + x.w, 0);
    const gScore = gs.length ? (wsum ? gs.reduce((s: number, x: any) => s + x.r * x.w, 0) / wsum : gs.reduce((s: number, x: any) => s + x.r, 0) / gs.length) : null;
    const cs = cy.competencies.map((k: string) => f.comps[k]).filter(Boolean);
    const cScore = cs.length ? cs.reduce((a: number, b: number) => a + b, 0) / cs.length : null;
    const parts = [[gScore, cy.sections.goals], [cScore, cy.sections.competencies], [f.questionsRating, cy.sections.questions]].filter(([v, w]) => v != null && (w as number) > 0) as [number, number][];
    const tw = parts.reduce((s, [, w]) => s + w, 0);
    return tw ? Math.round((parts.reduce((s, [v, w]) => s + v * w, 0) / tw) * 10) / 10 : null;
  }, [f, data, part]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Loading error={error} loading={loading} />;
  const editable = !!part;
  const save = (submit: boolean) => run(async () => { await perf.post('review-save', { id: r.id, part, ...f, submit }); reload(); }, submit ? 'Submitted' : 'Draft saved');
  const setG = (gid: string, n: number) => setF((x: any) => ({ ...x, goals: { ...x.goals, [gid]: n } }));
  const setC = (k: string, n: number) => setF((x: any) => ({ ...x, comps: { ...x.comps, [k]: n } }));
  const stages = [
    { k: 'SELF', t: `Self-review · ${r.name}`, on: cy.reviewers.self },
    { k: 'MANAGER', t: `Manager · ${r.managerName || '—'}`, on: true },
    { k: 'CALIBRATION', t: 'HR calibration', on: true },
    { k: 'DONE', t: r.released ? 'Released to employee' : 'Final', on: true },
  ].filter((s) => s.on);
  const order = ['SELF', 'MANAGER', 'CALIBRATION', 'DONE'];
  const showSelf = r.self && (role.manager || role.hr || role.bp || role.self);
  return (
    <div className="space-y-5">
      <PageHead title={`${cy.name} · ${r.name}`} subtitle={part === 'manager' ? 'Rate after reading the self-review. Goal ratings start from goal progress; praise, feedback and 1:1 notes sit beside the form.' : part === 'self' ? 'Rate yourself honestly. Your manager sees this before writing their review.' : part === 'peer' ? 'Your view of how they work. Their manager and HR see it.' : 'Review details.'}>
        <button className={btnGhost} onClick={go.back}><ArrowLeft className="w-4 h-4" />Back</button>
      </PageHead>
      <ol className="flex flex-wrap gap-2">
        {stages.map((s) => { const i = order.indexOf(s.k); const cur = order.indexOf(r.stage); const st = i < cur || (s.k === 'DONE' && r.stage === 'DONE') ? 'bg-emerald-50 text-emerald-800' : i === cur ? 'bg-[#6A3DE8] text-white' : 'bg-slate-100 text-slate-600'; return (
          <li key={s.k} className={`flex-1 basis-40 rounded-xl px-3 py-2 ${st}`}><div className="text-[10px] font-bold">{i < cur ? 'DONE' : i === cur ? 'NOW' : 'NEXT'}</div><div className="text-sm font-semibold">{s.t}</div></li>
        ); })}
      </ol>
      {r.released && role.self && (
        <Card title="Your result" className="border-2 border-emerald-300">
          <div className="flex flex-wrap items-center gap-6"><div><div className="text-3xl font-bold">{r.final ?? '—'} <span className="text-base text-slate-500">/ 5</span></div><Pill tone={BAND_TONE[r.band] || 'slate'}>Band {r.band}</Pill></div>
            <div className="flex-1 min-w-60 text-sm text-slate-700">{r.manager?.comment || Object.values(r.manager?.answers || {})[0] as string || ''}</div></div>
          {r.ack ? <div className="mt-3"><Notice tone={r.ack.agree ? 'ok' : 'warn'}>You {r.ack.agree ? 'acknowledged' : 'disagreed with'} this review on {dmy(r.ack.at)}.{r.ack.comment ? ` “${r.ack.comment}”` : ''}</Notice></div> : (
            <div className="mt-3 space-y-2"><textarea aria-label="Comment" className={input} rows={2} placeholder="Comment (optional)" value={ack} onChange={(e) => setAck(e.target.value)} />
              <div className="flex gap-2"><button className={btnPrimary} disabled={busy} onClick={() => run(async () => { await perf.post('review-ack', { id: r.id, agree: true, comment: ack }); reload(); }, 'Acknowledged')}>I agree</button><button className={btnGhost} disabled={busy} onClick={() => run(async () => { await perf.post('review-ack', { id: r.id, agree: false, comment: ack }); reload(); }, 'Sent to your manager and HR')}>I disagree</button></div></div>
          )}
        </Card>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {cy.sections.goals > 0 && part !== 'peer' && (
            <Card title={`Goals · ${cy.sections.goals}%`} subtitle={cy.autoRateGoals ? 'A rating from goal progress fills in when you leave one empty.' : undefined}>
              {data.goals.length === 0 ? <p className="text-sm text-slate-500">No goals in this review's quarter were marked for review.</p> : (
                <div className="divide-y divide-slate-100">
                  {data.goals.map((g: any) => (
                    <div key={g.id} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="flex-1 basis-56"><div className="text-sm font-semibold">{g.title}</div><div className="text-xs text-slate-500">{g.weight}% weight · progress {g.progress}%{g.auto ? ` · from progress: ${g.auto}` : ''}{showSelf && part !== 'self' && r.self?.goals?.[g.id] ? ` · self: ${r.self.goals[g.id]}` : ''}</div></div>
                      <RatingPicker label={`Rating for ${g.title}`} value={editable ? f.goals[g.id] ?? null : (r.manager || r.self)?.goals?.[g.id] ?? null} onChange={(n) => setG(g.id, n)} disabled={!editable} />
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
          {cy.sections.competencies > 0 && (
            <Card title={`Competencies · ${cy.sections.competencies}%`}>
              <div className="divide-y divide-slate-100">
                {cy.competencies.map((k: string) => (
                  <div key={k} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="flex-1 basis-56"><div className="text-sm font-semibold">{k}</div>{part === 'manager' && <div className="text-xs text-slate-500">{showSelf && r.self?.comps?.[k] ? `Self: ${r.self.comps[k]}` : ''}{(r.peers || []).filter((p: any) => p.comps?.[k]).map((p: any) => ` · ${p.name}: ${p.comps[k]}`).join('')}</div>}</div>
                    <RatingPicker label={`Rating for ${k}`} value={editable ? f.comps[k] ?? null : (r.manager || r.self)?.comps?.[k] ?? null} onChange={(n) => setC(k, n)} disabled={!editable} />
                  </div>
                ))}
              </div>
            </Card>
          )}
          {cy.sections.questions > 0 && part !== 'peer' && (
            <Card title={`Questions · ${cy.sections.questions}%`}>
              <div className="space-y-4">
                {cy.questions.map((q: string) => (
                  <Field key={q} label={q}>
                    {showSelf && part === 'manager' && r.self?.answers?.[q] && <span className="block text-xs font-normal text-slate-500 mb-1">{r.name}: “{r.self.answers[q]}”</span>}
                    <textarea className={input} rows={3} disabled={!editable} value={editable ? f.answers[q] || '' : (r.manager || r.self)?.answers?.[q] || ''} onChange={(e) => setF((x: any) => ({ ...x, answers: { ...x.answers, [q]: e.target.value } }))} />
                  </Field>
                ))}
                {part === 'manager' && <Field label="Overall rating for these answers"><RatingPicker label="Answers rating" value={f.questionsRating} onChange={(n) => setF((x: any) => ({ ...x, questionsRating: n }))} /></Field>}
              </div>
            </Card>
          )}
          {part === 'peer' && <Card title="Comment"><textarea aria-label="Comment" className={input} rows={4} value={f.comment} onChange={(e) => setF((x: any) => ({ ...x, comment: e.target.value }))} /></Card>}
        </div>
        <div className="space-y-5">
          {part === 'manager' && (
            <Card title="Overall" className="border-2 border-violet-300">
              <div className="text-3xl font-bold">{live ?? '—'} <span className="text-base text-slate-500">/ 5</span></div>
              <div className="text-xs text-slate-500">Goals {cy.sections.goals}% · Competencies {cy.sections.competencies}% · Questions {cy.sections.questions}%</div>
              <div className="mt-4"><Field label="Potential (for the 9-box)"><RatingPicker label="Potential" max={3} words={['Low', 'Medium', 'High']} value={f.potential} onChange={(n) => setF((x: any) => ({ ...x, potential: n }))} /></Field></div>
            </Card>
          )}
          {editable && (
            <Card>
              {note && <div className="mb-3"><Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice></div>}
              <div className="flex flex-col gap-2"><button className={btnPrimary} disabled={busy} onClick={() => save(true)}><Send className="w-4 h-4" />{part === 'manager' ? 'Submit to HR' : 'Submit'}</button><button className={btnGhost} disabled={busy} onClick={() => save(false)}><Save className="w-4 h-4" />Save draft</button></div>
            </Card>
          )}
          {!editable && (role.manager || role.hr) && r.score && (
            <Card title="Score"><div className="text-2xl font-bold">{r.final ?? r.score.overall} <Pill tone={BAND_TONE[r.band] || 'slate'}>{r.band || '—'}</Pill></div>
              <div className="text-xs text-slate-500 mt-1">Manager: {r.score.overall}{r.calibration ? ` · calibrated by ${r.calibration.by}: “${r.calibration.reason}”` : ''}</div></Card>
          )}
          {cy.reviewers.peers && (role.manager || role.hr) && r.stage !== 'DONE' && (
            <Card title="Peer reviewers">
              <select aria-label="Peers" multiple className={`${input} h-32`} value={peers} onChange={(e) => setPeers(Array.from(e.target.selectedOptions).map((o) => o.value))}>{data.people.map((p: any) => <option key={p.uid} value={p.uid}>{p.name}</option>)}</select>
              <button className={`${btnGhost} mt-2`} disabled={busy} onClick={() => run(async () => { await perf.post('review-peers', { id: r.id, uids: peers }); reload(); }, 'Peers asked')}>Save peers</button>
              {(r.peers || []).length > 0 && <ul className="mt-3 text-xs text-slate-600 space-y-1">{r.peers.map((p: any) => <li key={p.uid}><strong>{p.name}</strong>{p.submitted ? '' : ' (draft)'}{p.comment ? `: “${p.comment}”` : ''}</li>)}</ul>}
            </Card>
          )}
          {(data.taskEvidence||[]).length>0&&<Card title="Reviewed work during this cycle" subtitle="Supporting context, not an automatic rating."><ul className="divide-y divide-slate-100">{data.taskEvidence.map((t:any)=><li key={t.id} className="py-2 text-sm">{t.title}<div className="text-xs text-slate-500">{dmy(t.at)} · {t.verification==='KPI_VERIFIED'?'KPI verified':'Task reviewed'}</div></li>)}</ul></Card>}
          {data.evidence.length > 0 && (
            <Card title="Evidence from the year" subtitle="Pulled in from feedback, goal check-ins and 1:1s.">
              <ul className="divide-y divide-slate-100">{data.evidence.map((e: any, i: number) => <li key={i} className="py-2 text-xs"><Pill tone={EV[e.kind]?.tone}>{EV[e.kind]?.t || e.kind}</Pill> <span className="text-slate-400">{dmy(e.at)} · {e.from}</span><div className="mt-1 text-slate-700">{e.text}</div></li>)}</ul>
            </Card>
          )}
          {!editable && !r.released && role.self && r.stage !== 'SELF' && <Card><EmptyState icon={ClipboardCheck} title="Submitted" text="Your manager and HR will finish the review. You will be emailed when the result is released." /></Card>}
        </div>
      </div>
      <p className="text-xs text-slate-400">Ratings: {RATING_WORDS.map((w, i) => `${i + 1} ${w}`).join(' · ')}</p>
    </div>
  );
};
