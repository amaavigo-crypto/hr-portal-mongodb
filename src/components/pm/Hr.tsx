import React, { useState } from 'react';
import { RefreshCw, Download, Lock, Sparkles } from 'lucide-react';
import { pmService } from '../../services/pmService';
import { Loading, useLoad, Pill } from '../common/loadUi';
import { Card, ConfirmButton, Field, btnGhost, btnPrimary, input, useRunner } from '../leave/ui';
import { Empty, Explain, Fold, GuardedButton, Intro, Note, ResultNote, StatusChip, Tabs, score, when } from './common';
import type { Go } from './Home';
import { downloadGoalSheet } from './planPdf';

/** Everyone's targets. Waiting-for-HR first, then on-hold (with the reason), then the rest. */
export const Plans: React.FC<{ go: Go }> = () => {
  const { data, error, loading, reload } = useLoad(() => pmService.get('plans'), []);
  const [tab, setTab] = useState('todo');
  const [open, setOpen] = useState('');
  const [why, setWhy] = useState('');
  const { busy, note, run } = useRunner();
  if (!data) return <Loading error={error} loading={loading} />;
  const items = data.items as any[];
  const groups: Record<string, any[]> = { todo: items.filter((p) => p.status === 'HR_CHECK'), hold: items.filter((p) => p.status === 'ON_HOLD'), targets: items.filter((p) => p.status === 'SET_TARGETS'), active: items.filter((p) => p.status === 'ACTIVE') };
  const rows = groups[tab];
  return (
    <div className="space-y-4">
      <Intro title="Targets (plans)" what="Each person's plan: KPIs with targets, behaviours and SOPs. Plans are created and updated automatically." todo={groups.todo.length ? 'Approve the targets waiting for you, or send them back with a note.' : groups.hold.length ? 'Fix what the on-hold plans are waiting for.' : undefined} />
      <ResultNote note={note} />
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <Tabs value={tab} onChange={setTab} items={[{ key: 'todo', label: 'Waiting for you', count: groups.todo.length }, { key: 'hold', label: 'On hold', count: groups.hold.length }, { key: 'targets', label: 'With managers', count: groups.targets.length }, { key: 'active', label: 'Active', count: groups.active.length }]} />
        <button className={btnGhost} disabled={busy} onClick={() => run(async () => { await pmService.post('plans-refresh'); await reload(); }, 'Everyone checked.')}><RefreshCw className="w-4 h-4" />Check everyone now</button>
      </div>
      <Card>
        {rows.length === 0 ? <Empty text="Nothing here." /> : rows.map((p) => (
          <div key={p.id} className="border-t border-slate-100 py-2 first:border-t-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm"><b>{p.name}</b> · {p.designation} · {p.department}{p.managerName ? ` · manager ${p.managerName}` : ''}</span>
              <span className="flex items-center gap-2">
                <StatusChip status={p.status} kind="plan" />
                {p.status === 'ACTIVE' && (p.ackAt ? <Pill tone="green">Acknowledged</Pill> : <Pill tone="amber">Not acknowledged</Pill>)}
                {p.status === 'ACTIVE' && p.sopsToAck > 0 && <Pill tone="amber">{p.sopsToAck} SOP(s) to acknowledge</Pill>}
                <button className={btnGhost} onClick={() => setOpen(open === p.id ? '' : p.id)}>{open === p.id ? 'Hide' : p.status === 'HR_CHECK' ? 'Check' : 'View'}</button>
              </span>
            </div>
            {p.status === 'ON_HOLD' && <p className="text-xs text-amber-800 mt-1">Waiting for: {(p.holds || []).join(' ')}</p>}
            {open === p.id && (
              <div className="mt-2 bg-slate-50 rounded-lg p-3 space-y-2">
                <table className="w-full text-sm"><tbody>{p.kpis.map((k: any) => <tr key={k.id} className="border-t border-slate-200 first:border-t-0"><td className="py-1">{k.kpi}</td><td>{k.target || <span className="text-slate-400">no target yet</span>}</td><td className="text-right">{k.weight}%</td></tr>)}</tbody></table>
                <p className="text-xs text-slate-500">{p.competencies.length} behaviours · SOPs: {(p.sops || []).map((x: any) => `${x.title}${x.ackAt ? ' ✓' : ''}`).join(', ') || 'none'}</p>
                <button className={btnGhost} onClick={() => downloadGoalSheet(p, p.name)}><Download className="w-4 h-4" />Goal sheet (PDF)</button>
                {p.status === 'HR_CHECK' && (
                  <div className="space-y-2">
                    <div className="flex gap-2"><button className={btnPrimary} disabled={busy} onClick={() => run(async () => { await pmService.post('plan-approve', { id: p.id }); setOpen(''); await reload(); }, `Approved. ${p.name} has been asked to acknowledge.`)}>Approve</button></div>
                    <Note label="Or send back to the manager with a note" rows={2} value={why} onChange={setWhy} />
                    <GuardedButton className={btnGhost} busy={busy} missing={why.trim().length < 5 ? ['you write what to change'] : []} onClick={() => run(async () => { await pmService.post('plan-return', { id: p.id, note: why }); setWhy(''); setOpen(''); await reload(); }, 'Sent back.')}>Send back</GuardedButton>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </Card>
      <ImprovementPlans />
      {data.noPlan?.length > 0 && <p className="text-xs text-slate-500">No plan yet (setup not finished or just joined): {data.noPlan.map((x: any) => x.name).join(', ')}.</p>}
    </div>
  );
};

/** HR looks over improvement plans so the expected standard and the support are fair. */
const ImprovementPlans: React.FC = () => {
  const { data, reload } = useLoad(() => pmService.get('growth'), []);
  const [text, setText] = useState<Record<string, string>>({});
  const { busy, note, run } = useRunner();
  const rows = (data?.items || []).filter((g: any) => g.type === 'IMPROVEMENT' && g.status === 'ACTIVE' && !g.hrReviewedBy);
  if (!rows.length) return null;
  return (
    <Card title="Improvement plans to look over">
      <ResultNote note={note} />
      {rows.map((g: any) => (
        <div key={g.id} className="border-t border-slate-100 first:border-t-0 py-2 space-y-1">
          <p className="text-sm"><b>{g.name}</b> · manager {g.managerName}</p>
          <p className="text-xs text-slate-600">Objective: {g.objective} · Expected: {g.expected} · Support: {g.support} · Follow-up {g.reviewDate}</p>
          {g.evidenceNote && <p className="text-xs text-slate-500">Based on: {g.evidenceNote}</p>}
          <div className="flex gap-2"><input className={input} placeholder="Note to the manager (optional)" value={text[g.id] || ''} onChange={(e) => setText({ ...text, [g.id]: e.target.value })} />
            <button className={btnPrimary} disabled={busy} onClick={() => run(async () => { await pmService.post('growth-hr-review', { id: g.id, note: text[g.id] || '' }); await reload(); }, 'Marked as reviewed.')}>Reviewed</button></div>
        </div>
      ))}
    </Card>
  );
};

/** Compare side by side (calibration), risky ones on top. Only clean reviews can be approved together. */
export const Reviews: React.FC<{ go: Go; hr: boolean; approver: boolean }> = ({ go, hr, approver }) => {
  const cy = useLoad(() => pmService.get('cycles'), []);
  const [cycle, setCycle] = useState('');
  const [tab, setTab] = useState('todo');
  const rv = useLoad(() => pmService.get('reviews', { scope: 'all', cycle: cycle || undefined }), [cycle]);
  const { busy, note, run } = useRunner();
  if (!cy.data) return <Loading error={cy.error} loading={cy.loading} />;
  const items = (rv.data?.items || []) as any[];
  const groups: Record<string, any[]> = {
    todo: items.filter((r) => r.status === 'HR' || r.status === 'DISPUTED'),
    progress: items.filter((r) => ['SELF', 'MANAGER', 'ON_HOLD', 'DEFERRED', 'APPROVED', 'PUBLISHED'].includes(r.status)),
    done: items.filter((r) => ['ACKNOWLEDGED', 'RESOLVED'].includes(r.status)),
  };
  const rows = groups[tab];
  const clean = groups.todo.filter((r) => r.bulkOk);
  const critical = groups.todo.filter((r) => r.score?.criticalBreach).length;
  const look = groups.todo.filter((r) => !r.score?.criticalBreach && (r.flags?.length || r.status === 'DISPUTED')).length;
  const chosen = cy.data.items.find((c: any) => c.key === cycle);
  const check = (r: any) => (r.status === 'DISPUTED' ? 'Disagrees' : r.score?.criticalBreach ? 'Critical SOP missed' : r.flags?.length ? r.flags.join(' · ') : r.status === 'HR' ? 'Clean' : '');
  const reloadAll = async () => { await cy.reload(); await rv.reload(); };
  return (
    <div className="space-y-4">
      <Intro title="Where everyone is" what="Flagged reviews are on top. Compare side by side before approving. Open a review to change a rating, with a reason." />
      <ResultNote note={note} />
      {hr && cy.data.canOpen.length > 0 && (
        <Card title="Open a review period" subtitle="Periods also open by themselves. Never twice.">
          <div className="flex flex-wrap gap-2">{cy.data.canOpen.map((q: any) => <button key={q.key} className={btnPrimary} disabled={busy} onClick={() => run(async () => { await pmService.post('cycle-open', { key: q.key }); await reloadAll(); }, `${q.name} opened.`)}>Open {q.name}</button>)}</div>
        </Card>
      )}
      <div className="flex flex-wrap gap-2 items-end">
        {cy.data.items.length > 0 && <Field label="Review period"><select className={input} value={cycle} onChange={(e) => setCycle(e.target.value)}><option value="">All periods</option>{cy.data.items.map((c: any) => <option key={c.key} value={c.key}>{c.name} · {c.done}/{c.total} done{c.locked ? ' · locked' : ''}</option>)}</select></Field>}
        {approver && chosen && <button className={btnGhost} disabled={busy} onClick={() => run(async () => { await pmService.post('cycle-lock', { key: chosen.key, locked: !chosen.locked }); await reloadAll(); }, chosen.locked ? 'Unlocked.' : 'Locked.')}><Lock className="w-4 h-4" />{chosen.locked ? 'Unlock period' : 'Lock period'}</button>}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {([['Self-review', ['SELF']], ['With managers', ['MANAGER']], ['Waiting for HR', ['HR', 'DISPUTED']], ['Result shared', ['PUBLISHED', 'ACKNOWLEDGED', 'RESOLVED']]] as [string, string[]][]).map(([label, statuses]) => (
          <div key={label} className={`bg-white rounded-2xl p-4 border-2 ${label === 'Waiting for HR' ? 'border-[#6A3DE8]' : 'border-slate-200'}`}>
            <div className="text-2xl font-extrabold text-slate-900">{rv.data ? items.filter((r) => statuses.includes(r.status)).length : '-'}</div>
            <div className="text-xs font-bold text-slate-600">{label}</div>
          </div>
        ))}
      </div>
      <Tabs value={tab} onChange={setTab} items={[{ key: 'todo', label: 'Waiting for HR', count: groups.todo.length }, { key: 'progress', label: 'In progress', count: groups.progress.length }, { key: 'done', label: 'Done', count: groups.done.length }]} />
      {tab === 'todo' && groups.todo.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {critical > 0 && <Pill tone="red">{critical} critical SOP</Pill>}
          {look > 0 && <Pill tone="amber">{look} need a look</Pill>}
          <Pill tone="green">{clean.length} clean</Pill>
        </div>
      )}
      {tab === 'todo' && groups.todo.some((r) => !r.bulkOk) && (
        <div className="bg-white border border-slate-200 rounded-2xl px-5">
          {groups.todo.filter((r) => !r.bulkOk).map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 first:border-t-0 py-3">
              <span className="text-sm"><b>{r.name}</b> · {score(r.score?.overall)} · <span className={`font-bold ${r.score?.criticalBreach || r.status === 'DISPUTED' ? 'text-rose-700' : 'text-amber-800'}`}>{check(r) || 'Open to check'}</span><span className="block text-xs text-slate-500">{r.cycleName}{r.managerName ? ` · manager ${r.managerName}` : ''}</span></span>
              <button className={btnPrimary} onClick={() => go.review(r.id)}>Open</button>
            </div>
          ))}
        </div>
      )}
      {tab === 'todo' && clean.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-2xl px-5 py-3">
          <span className="text-sm min-w-0 flex-1 basis-[240px]"><b>{clean.length} clean</b> · nothing flagged: {clean.map((r) => r.name).join(', ')}<span className="block text-xs text-slate-500">Flagged reviews must be opened one by one.</span></span>
          <ConfirmButton className={btnPrimary} question={`Approve ${clean.length} without opening?`} yes="Approve" disabled={busy} onConfirm={() => run(async () => { await pmService.post('review-approve-clean', { ids: clean.map((r) => r.id) }); await reloadAll(); }, 'Approved.')}>Approve {clean.length} clean review{clean.length > 1 ? 's' : ''}</ConfirmButton>
        </div>
      )}
      {tab === 'todo' && rows.length > 0 ? (
        <Fold title="Compare side by side" hint={`${rows.length} waiting · scores, last time and checks`}>
      <Card>
        {rv.loading && !rv.data ? <Loading loading /> : rows.length === 0 ? <Empty text="Nothing here." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[820px]">
              <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Person</th><th>Manager</th><th>Results</th><th>Behaviour</th><th>SOP</th><th>Overall</th><th>Last time</th><th>Check</th><th /></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100 align-top">
                  <td className="py-2"><b>{r.name}</b><div className="text-[11px] text-slate-500">{r.cycleName}</div></td>
                  <td>{r.managerName || '-'}</td>
                  <td>{score(r.score?.results)}</td><td>{score(r.score?.behaviour)}</td><td>{score(r.score?.sop)}</td>
                  <td className="font-bold">{score(r.score?.overall)}</td><td className="text-slate-500">{score(r.previousOverall)}</td>
                  <td className={`text-xs max-w-[220px] ${r.score?.criticalBreach || r.status === 'DISPUTED' ? 'text-rose-700 font-bold' : r.flags?.length ? 'text-amber-800' : 'text-emerald-700'}`}>{check(r) || <StatusChip status={r.status} kind="review" />}</td>
                  <td className="text-right"><button className={btnGhost} onClick={() => go.review(r.id)}>Open</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
        </Fold>
      ) : (
      <Card>
        {rv.loading && !rv.data ? <Loading loading /> : rows.length === 0 ? <Empty text="Nothing here." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[820px]">
              <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Person</th><th>Manager</th><th>Results</th><th>Behaviour</th><th>SOP</th><th>Overall</th><th>Last time</th><th>Check</th><th /></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100 align-top">
                  <td className="py-2"><b>{r.name}</b><div className="text-[11px] text-slate-500">{r.cycleName}</div></td>
                  <td>{r.managerName || '-'}</td>
                  <td>{score(r.score?.results)}</td><td>{score(r.score?.behaviour)}</td><td>{score(r.score?.sop)}</td>
                  <td className="font-bold">{score(r.score?.overall)}</td><td className="text-slate-500">{score(r.previousOverall)}</td>
                  <td className={`text-xs max-w-[220px] ${r.score?.criticalBreach || r.status === 'DISPUTED' ? 'text-rose-700 font-bold' : r.flags?.length ? 'text-amber-800' : 'text-emerald-700'}`}>{check(r) || <StatusChip status={r.status} kind="review" />}</td>
                  <td className="text-right"><button className={btnGhost} onClick={() => go.review(r.id)}>Open</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
      )}
    </div>
  );
};

/** Everything that needs a person to act: blocking first, then late, then for information. */
export const Exceptions: React.FC<{ hr: boolean; approver: boolean }> = ({ hr, approver }) => (
  <div className="space-y-4">
    {approver && <Conduct showEmpty={!hr} />}
    {hr ? <ExceptionList /> : !approver && <Card><Empty text="Nothing for you here." /></Card>}
  </div>
);

/** Confidential hand-offs: who and when only. The person concerned never sees theirs. */
const Conduct: React.FC<{ showEmpty: boolean }> = ({ showEmpty }) => {
  const { data, error, loading, reload } = useLoad(() => pmService.get('conduct-list'), []);
  const { busy, note, run } = useRunner();
  if (!data) return showEmpty ? <Loading error={error} loading={loading} /> : null;
  if (!data.items.length) return showEmpty ? <Card><Empty text="Nothing needs your attention." /></Card> : null;
  return (
    <Card title="Conduct matters (confidential)" subtitle="Handed to the separate process. No details are stored here and nothing affects a score.">
      <ResultNote note={note} />
      {data.items.map((x: any) => (
        <div key={x.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 first:border-t-0 py-2 text-sm">
          <span><b>{x.name}</b> · raised by {x.raisedBy} · {x.on}</span>
          {x.status === 'OPEN' ? <button className={btnGhost} disabled={busy} onClick={() => run(async () => { await pmService.post('conduct-close', { id: x.id }); await reload(); }, 'Closed.')}>Mark as taken over</button> : <Pill tone="green">Closed</Pill>}
        </div>
      ))}
    </Card>
  );
};

const ExceptionList: React.FC = () => {
  const [all, setAll] = useState(false);
  const { data, error, loading, reload } = useLoad(() => pmService.get('exceptions', { all: all ? '1' : undefined }), [all]);
  const [open, setOpen] = useState(''); const [text, setText] = useState('');
  const { busy, note, run } = useRunner();
  if (!data) return <Loading error={error} loading={loading} />;
  const tone: Record<string, 'red' | 'amber' | 'slate'> = { BLOCK: 'red', REMIND: 'amber', LOG: 'slate' };
  const word: Record<string, string> = { BLOCK: 'Blocking', REMIND: 'Late', LOG: 'For information' };
  return (
    <div className="space-y-4">
      <Intro title="Needs attention" what="Situations the system could not settle on its own. Blocking items stop someone's plan or review; most clear by themselves once the cause is fixed." />
      <ResultNote note={note} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Show handled items too</label>
      <Card>
        {data.items.length === 0 ? <Empty text="Nothing needs attention." /> : data.items.map((x: any) => (
          <div key={x.id} className="border-t border-slate-100 first:border-t-0 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm"><Pill tone={x.status === 'OPEN' ? tone[x.behaviour] : 'green'}>{x.status === 'OPEN' ? word[x.behaviour] : 'Handled'}</Pill> <b className="ml-1">{x.label}</b>{x.subjectName ? ` · ${x.subjectName}` : ''}<span className="text-xs text-slate-400"> · {when(x.openedAt)}{x.times > 1 ? ` · ${x.times} times` : ''}</span></span>
              {x.status === 'OPEN' && open !== x.id && <button className={btnGhost} onClick={() => { setOpen(x.id); setText(''); }}>Mark handled</button>}
            </div>
            <p className="text-xs text-slate-600 mt-0.5">{x.text}</p>
            {x.resolution && <p className="text-xs text-emerald-700 mt-0.5">Handled: {x.resolution}</p>}
            {open === x.id && <div className="mt-2 flex gap-2 items-start"><input className={input} placeholder="What was done?" value={text} onChange={(e) => setText(e.target.value)} /><GuardedButton busy={busy} missing={text.trim().length < 3 ? ['you write what was done'] : []} onClick={() => run(async () => { await pmService.post('exception-resolve', { id: x.id, note: text }); setOpen(''); await reload(); }, 'Marked as handled.')}>Save</GuardedButton></div>}
          </div>
        ))}
      </Card>
      <Explain title="Which situations are handled how?">
        <p><b>Blocking</b>: no manager, no KRA/KPI template, setup unfinished, review waiting for targets. Fix the cause (for example set the manager in People) and it clears by itself.</p>
        <p><b>Late</b>: targets, acknowledgements, check-ins or review steps past their time. Reminders go out automatically; these appear after the escalation time.</p>
        <p><b>For information</b>: disagreements, critical SOP flags, unusual rating patterns, role or manager changes, new SOP versions, long leave, unmatched imports and discarded AI answers.</p>
      </Explain>
    </div>
  );
};

/** Grouped figures only. Individual scores stay in the review screens. */
export const Reports: React.FC<{ hr: boolean }> = ({ hr }) => {
  const [cycle, setCycle] = useState('');
  const [dept, setDept] = useState('');
  const { data, error, loading } = useLoad(() => pmService.get('report', { cycle: cycle || undefined, dept: dept || undefined }), [cycle, dept]);
  const [insights, setInsights] = useState<{ insights: string[]; ai: boolean } | null>(null);
  const { busy, note, run } = useRunner();
  if (!data) return <Loading error={error} loading={loading} />;
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '-');
  const Tile: React.FC<{ label: string; value: React.ReactNode; sub?: string }> = ({ label, value, sub }) => (
    <div className="bg-white border border-slate-200 rounded-xl p-3"><div className="text-[11px] text-slate-500 font-bold uppercase">{label}</div><div className="text-xl font-extrabold text-slate-900">{value}</div>{sub && <div className="text-[11px] text-slate-500">{sub}</div>}</div>
  );
  const maxDist = Math.max(1, ...Object.values(data.distribution as Record<string, number>));
  return (
    <div className="space-y-4">
      <Intro title="Reports" what={`${data.scope}. Figures in groups. Averages appear only for groups of 3 or more.`} />
      <ResultNote note={note} />
      <div className="flex flex-wrap gap-2 items-end">
        {data.cycles.length > 0 && <Field label="Review period"><select className={input} value={cycle || data.cycle} onChange={(e) => setCycle(e.target.value)}>{data.cycles.map((c: string) => <option key={c} value={c}>{c}</option>)}</select></Field>}
        {data.departmentNames.length > 1 && <Field label="Department"><select className={input} value={dept} onChange={(e) => { setDept(e.target.value); setInsights(null); }}><option value="">All</option>{data.departmentNames.map((d: string) => <option key={d} value={d}>{d}</option>)}</select></Field>}
        <button className={btnGhost} disabled={busy} onClick={() => run(async () => { setInsights(await pmService.post('report-insights', { cycle: cycle || data.cycle, dept })); })}><Sparkles className="w-4 h-4" />Summarise</button>
        {hr && <button className={btnGhost} disabled={busy} onClick={() => run(async () => { await pmService.post('run-daily'); }, 'Daily checks done.')}><RefreshCw className="w-4 h-4" />Run the daily checks now</button>}
      </div>
      {insights && <Card title={insights.ai ? 'Summary (AI, from grouped figures only)' : 'Summary'}><ul className="list-disc pl-5 text-sm space-y-1">{insights.insights.map((x, i) => <li key={i}>{x}</li>)}</ul></Card>}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Tile label="Reviews done" value={pct(data.done, data.total)} sub={`${data.done} of ${data.total}`} />
        <Tile label="Disagreements" value={data.disputed} />
        <Tile label="Critical SOP flags" value={data.criticalFlags} />
        <Tile label="Needs attention" value={data.openExceptions} />
        <Tile label="Plans active" value={data.plans.active} sub={`${data.plans.waiting} waiting · ${data.plans.onHold} on hold`} />
        <Tile label="SOPs acknowledged" value={pct(data.sopAck.acknowledged, data.sopAck.total)} sub={`${data.sopAck.acknowledged} of ${data.sopAck.total}`} />
        <Tile label={`Check-ins ${data.checkins.month}`} value={pct(data.checkins.done, data.checkins.total)} sub={`${data.checkins.done} of ${data.checkins.total}`} />
        <Tile label="Growth plans" value={data.growth.active} sub={`${data.growth.improvement} improvement · ${data.growth.proposed} to confirm`} />
      </div>
      <Card title="Rating distribution (shared reviews)">
        <div className="space-y-1.5">{Object.entries(data.distribution as Record<string, number>).map(([band, n]) => (
          <div key={band} className="flex items-center gap-2 text-sm"><span className="w-36 text-slate-600">{band}</span><div className="flex-1 bg-slate-100 rounded h-4"><div className="bg-[#6A3DE8] h-4 rounded" style={{ width: `${(n / maxDist) * 100}%` }} /></div><span className="w-8 text-right font-bold">{n}</span></div>
        ))}</div>
      </Card>
      <Card title="By department">
        {data.departments.length === 0 ? <Empty text="No shared reviews yet." /> : (
          <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Department</th><th>People</th><th className="text-right">Average</th></tr></thead>
            <tbody>{data.departments.map((d: any) => <tr key={d.department} className="border-t border-slate-100"><td className="py-1.5">{d.department}</td><td>{d.people}</td><td className="text-right">{d.average === null ? <span className="text-slate-400 text-xs">hidden (under 3 people)</span> : score(d.average)}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
      {data.trend.length > 1 && (
        <Card title="Trend">
          <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Period</th><th>Reviewed</th><th className="text-right">Average</th></tr></thead>
            <tbody>{data.trend.map((t: any) => <tr key={t.key} className="border-t border-slate-100"><td className="py-1.5">{t.key}</td><td>{t.reviewed}</td><td className="text-right">{score(t.average)}</td></tr>)}</tbody></table>
        </Card>
      )}
      {data.quality.some((q: any) => q.done > 0) && (
        <Card title="Rework and lateness" subtitle="From finished tasks. About the process, never part of a score.">
          <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Period</th><th>Tasks done</th><th className="text-right">Sent back</th><th className="text-right">Late</th></tr></thead>
            <tbody>{data.quality.filter((q: any) => q.done > 0).map((q: any) => <tr key={q.key} className="border-t border-slate-100"><td className="py-1.5">{q.key}</td><td>{q.done}</td><td className="text-right">{q.reworked}%</td><td className="text-right">{q.late}%</td></tr>)}</tbody></table>
        </Card>
      )}
      <div className="grid md:grid-cols-2 gap-4">
        <Card title="Behaviour gaps" subtitle="Below the expected level, 3 or more people">
          {data.gaps.length === 0 ? <Empty text="None." /> : data.gaps.map((g: any, n: number) => <p key={n} className="text-sm border-t border-slate-100 first:border-t-0 py-1.5"><b>{g.behaviour}</b>{g.designation ? ` · ${g.designation}` : ''}<span className="text-slate-500"> · {score(g.average)} vs {score(g.expected)} ({g.people})</span></p>)}
        </Card>
        <Card title="SOP problems">
          {data.sopGaps.length === 0 ? <Empty text="None." /> : data.sopGaps.map((x: any) => <p key={x.title} className="text-sm border-t border-slate-100 first:border-t-0 py-1.5"><b>{x.title}</b><span className="text-slate-500"> · {x.problems} problem(s){x.high ? `, ${x.high} serious` : ''}</span></p>)}
        </Card>
      </div>
      {data.fairness && (
        <Card title="Fairness checks" subtitle="Things to look at. They never change a score.">
          <p className="text-sm">Rated without proof: <b>{data.fairness.noEvidence}</b> · Same rating everywhere: <b>{data.fairness.sameRating}</b> · Big self vs manager gap: <b>{data.fairness.selfGap}</b></p>
          {data.fairness.raters.map((r: any) => <p key={r.managerName} className="text-sm text-amber-800 mt-1">{r.managerName}'s average is {score(r.average)} against {score(r.company)} overall ({r.reviews} reviews).</p>)}
        </Card>
      )}
    </div>
  );
};
