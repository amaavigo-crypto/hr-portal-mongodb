import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Plus, Target, Trash2 } from 'lucide-react';
import { Card, ConfirmButton, EmptyState, Field, Notice, Segmented, btnGhost, btnPrimary, input, useRunner } from '../leave/ui';
import { PageHead, Pill, dmy } from '../leave/kit';
import { Loading, useLoad } from '../common/loadUi';
import { Bar, GoalStatus, Table, goalTone, perf, quarterLabel, quarterNow, shiftQuarter, useGo } from './kit';

const METRIC: Record<string, string> = { NUMBER: 'Number', PERCENT: '%', CURRENCY: '₹ amount', DONE: 'Done / not done' };
const quarterDates = (k: string) => { const y = k.slice(0, 4); const q = Number(k.slice(6)); const m1 = (q - 1) * 3 + 1; const m3 = q * 3; const last = new Date(Date.UTC(Number(y), m3, 0)).getUTCDate(); return { from: `${y}-${String(m1).padStart(2, '0')}-01`, to: `${y}-${String(m3).padStart(2, '0')}-${last}` }; };
const fmt = (metric: string, v: number) => (metric === 'DONE' ? (v >= 1 ? 'Done' : 'Not done') : metric === 'PERCENT' ? `${v}%` : metric === 'CURRENCY' ? `₹${v.toLocaleString('en-IN')}` : String(v));

interface Kr { id?: string; title: string; metric: string; start: number; target: number; current?: number }
const blank = (tf: string, ownerUid = '') => ({ id: '', title: '', description: '', metric: 'NUMBER', start: 0, target: '' as any, weight: '' as any, startDate: quarterDates(tf).from, endDate: quarterDates(tf).to, timeframe: tf, parentId: '', includeInReview: true, keyResults: [] as Kr[], scope: 'INDIVIDUAL', department: '', ownerUid });

export const GoalForm: React.FC<{ initial: any; parents: any[]; canCompany: boolean; team: { uid: string; name: string }[]; onSaved: () => void; onCancel: () => void }> = ({ initial, parents, canCompany, team, onSaved, onCancel }) => {
  const [f, setF] = useState<any>(initial);
  const [profile,setProfile]=useState('GENERAL');
  const modes=useLoad(()=>perf.get('intelligence-settings'),[]);
  const { busy, note, run } = useRunner();
  useEffect(() => setF(initial), [initial]);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const setKr = (i: number, k: string, v: any) => setF((x: any) => ({ ...x, keyResults: x.keyResults.map((r: Kr, j: number) => (j === i ? { ...r, [k]: v } : r)) }));
  const save = () => run(async () => {
    await perf.post('goal-save', { ...f, target: Number(f.target), weight: Number(f.weight || 0), keyResults: f.keyResults.map((k: Kr) => ({ ...k, target: Number(k.target), start: Number(k.start || 0) })) });
    onSaved();
  }, f.id ? 'Goal saved' : 'Goal published');
  return (
    <Card title={f.id ? 'Edit goal' : 'Add a goal'}>
      <div className="space-y-3">
        {canCompany && !f.id && (
          <Field label="Goal level"><Segmented size="sm" value={f.scope} onChange={(v) => set('scope', v)} options={[{ value: 'INDIVIDUAL', label: 'Person' }, { value: 'DEPARTMENT', label: 'Department' }, { value: 'COMPANY', label: 'Company' }]} /></Field>
        )}
        {f.scope === 'INDIVIDUAL' && team.length > 0 && !f.id && (
          <Field label="For"><select className={input} value={f.ownerUid} onChange={(e) => set('ownerUid', e.target.value)}>{team.map((p) => <option key={p.uid} value={p.uid}>{p.name}</option>)}</select></Field>
        )}
        {f.scope === 'DEPARTMENT' && <Field label="Department"><input className={input} value={f.department} onChange={(e) => set('department', e.target.value)} placeholder="Sales" /></Field>}
        {!f.id && modes.data && modes.data.mode!=='BASIC' && <details className="rounded-lg border border-violet-200 p-3"><summary className="cursor-pointer text-sm font-semibold">Start from a goal template</summary><div className="mt-2 flex flex-wrap gap-2">
          <select aria-label="Role template" className={input} value={profile} onChange={e=>setProfile(e.target.value)}>{['GENERAL','TECHNOLOGY','SALES','RECRUITMENT','MARKETING','SUPPORT','LOGISTICS','ACCOUNTING','AUTOMATION'].map(p=><option key={p}>{p}</option>)}</select>
          <button type="button" className={btnGhost} disabled={busy} onClick={()=>void run(async()=>{const x=await perf.post('goal-draft',{profile});setF((v:any)=>({...v,...x.draft}));},'Template loaded. Set your target and weight.')}>Use template</button>
          {modes.data.mode==='INTELLIGENT'&&<button type="button" className={btnGhost} disabled={busy} onClick={()=>void run(async()=>{const x=await perf.post('goal-draft',{profile,ai:true});setF((v:any)=>({...v,...x.draft}));},'Draft loaded. Review before publishing.')}>Draft with AI</button>}
        </div></details>}
        <Field label="Goal name"><input className={input} value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="Close ₹50L new revenue" /></Field>
        <Field label="Acceptance criteria / description"><textarea className={input} rows={3} value={f.description||''} onChange={e=>set('description',e.target.value)}/></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Measured as"><select className={input} value={f.metric} onChange={(e) => set('metric', e.target.value)}>{Object.entries(METRIC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          {f.metric !== 'DONE' && <Field label="Target"><input className={input} inputMode="decimal" value={f.target} onChange={(e) => set('target', e.target.value)} /></Field>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start"><input type="date" className={input} value={f.startDate} onChange={(e) => set('startDate', e.target.value)} /></Field>
          <Field label="End"><input type="date" className={input} value={f.endDate} onChange={(e) => set('endDate', e.target.value)} /></Field>
        </div>
        <Field label="Align to parent goal (optional)">
          <select className={input} value={f.parentId} onChange={(e) => set('parentId', e.target.value)}>
            <option value="">— none —</option>
            {parents.filter((p) => p.id !== f.id).map((p) => <option key={p.id} value={p.id}>{p.scope === 'COMPANY' ? 'Company' : p.scope === 'DEPARTMENT' ? p.department || 'Department' : p.ownerName}: {p.title}</option>)}
          </select>
        </Field>
        {f.scope === 'INDIVIDUAL' && <Field label="Weight (%)" hint="All goals of one person in a quarter must add up to 100%."><input className={input} inputMode="numeric" value={f.weight} onChange={(e) => set('weight', e.target.value)} /></Field>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.includeInReview} onChange={(e) => set('includeInReview', e.target.checked)} /> Include this goal in the performance review</label>
        <div>
          <div className="text-xs font-semibold text-slate-600 mb-1">Key results (optional)</div>
          <p className="text-xs text-slate-500 mb-2">When a goal has key results, its progress is their average and check-ins update them.</p>
          {f.keyResults.map((k: Kr, i: number) => (
            <div key={i} className="flex flex-wrap gap-2 mb-2 items-center">
              <input aria-label="Key result" className={`${input} flex-[2_1_160px]`} value={k.title} onChange={(e) => setKr(i, 'title', e.target.value)} placeholder="New logos" />
              <select aria-label="Measured as" className={`${input} flex-[1_1_100px]`} value={k.metric} onChange={(e) => setKr(i, 'metric', e.target.value)}>{Object.entries(METRIC).map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select>
              {k.metric !== 'DONE' && <input aria-label="Target" className={`${input} flex-[1_1_80px]`} inputMode="decimal" value={k.target as any} onChange={(e) => setKr(i, 'target', e.target.value)} placeholder="Target" />}
              <button type="button" aria-label="Remove key result" className={btnGhost} onClick={() => setF((x: any) => ({ ...x, keyResults: x.keyResults.filter((_: any, j: number) => j !== i) }))}><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
          <button type="button" className={btnGhost} onClick={() => setF((x: any) => ({ ...x, keyResults: [...x.keyResults, { title: '', metric: 'NUMBER', start: 0, target: '' }] }))}><Plus className="w-4 h-4" />Add key result</button>
        </div>
        {note && <Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice>}
        <div className="flex gap-2"><button className={btnPrimary} disabled={busy} onClick={save}>{f.id ? 'Save goal' : 'Publish goal'}</button><button className={btnGhost} onClick={onCancel}>Cancel</button></div>
      </div>
    </Card>
  );
};

export const Goals: React.FC<{initialScope?:'mine'|'team'|'company'}> = ({initialScope='mine'}) => {
  const go = useGo();
  const [tf, setTf] = useState(quarterNow());
  const [scope, setScope] = useState<'mine' | 'team' | 'company'>(initialScope);
  const [editing, setEditing] = useState<any>(null);
  const { data, error, loading, reload } = useLoad(() => perf.get('goals', { timeframe: tf, scope, all: scope === 'team' ? '1' : undefined }), [tf, scope]);
  const team = useLoad(() => perf.get('feedback'), []);
  const teamList = [{ uid: '', name: 'Me' }, ...((team.data?.reports || []) as any[])];
  return (
    <div className="space-y-5">
      <PageHead title="Goals" subtitle="What to achieve this quarter. Each goal has a target and a weight (all of one person's goals add up to 100%), and can link up to a team or company goal.">
        <button className={btnPrimary} onClick={() => setEditing({ ...blank(tf), scope: scope === 'company' ? 'COMPANY' : 'INDIVIDUAL' })}><Plus className="w-4 h-4" />Add goal</button>
      </PageHead>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented value={scope} onChange={(v) => setScope(v)} options={[{ value: 'mine', label: 'My goals' }, ...(data?.canTeam ? [{ value: 'team' as const, label: 'Team goals' }] : []), { value: 'company', label: 'Company & department' }]} />
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-1">
          <button aria-label="Previous quarter" className="p-2 text-slate-600" onClick={() => setTf(shiftQuarter(tf, -1))}><ChevronLeft className="w-4 h-4" /></button>
          <span className="text-sm font-semibold text-slate-800 px-1">{quarterLabel(tf)}</span>
          <button aria-label="Next quarter" className="p-2 text-slate-600" onClick={() => setTf(shiftQuarter(tf, 1))}><ChevronRight className="w-4 h-4" /></button>
        </div>
      </div>
      <div className="grid gap-5 xl:grid-cols-3">
        <div className={editing ? 'xl:col-span-2' : 'xl:col-span-3'}>
          <Card>
            {!data ? <Loading error={error} loading={loading} /> : (
              <>
                <Table cols={[scope === 'mine' ? 'Goal' : 'Goal / owner', 'Aligned to', 'Weight', 'Progress', 'Status', 'Due']} rows={data.goals.length}
                  empty={<EmptyState icon={Target} title="No goals here yet" text="Add a goal for this quarter." />}>
                  {data.goals.map((g: any) => (
                    <tr key={g.id} className="hover:bg-slate-50 cursor-pointer" onClick={() => go.goal(g.id)}>
                      <td className="px-3 py-3"><div className="font-semibold text-slate-900">{g.title}</div><div className="text-xs text-slate-500">{scope !== 'mine' ? (g.ownerName || (g.scope === 'COMPANY' ? 'Company' : g.department)) + ' · ' : ''}{g.keyResults?.length ? `${g.keyResults.length} key results` : `${fmt(g.metric, g.current)} of ${fmt(g.metric, g.target)}`}</div></td>
                      <td className="px-3 py-3 text-xs text-slate-600">{data.parents.find((p: any) => p.id === g.parentId)?.title || '—'}</td>
                      <td className="px-3 py-3">{g.scope === 'INDIVIDUAL' ? `${g.weight}%` : '—'}</td>
                      <td className="px-3 py-3 min-w-[140px]"><Bar pct={g.progress} tone={goalTone(g.status)} /><div className="text-xs text-slate-500 mt-1">{g.progress}%</div></td>
                      <td className="px-3 py-3"><GoalStatus s={g.status} /></td>
                      <td className="px-3 py-3 text-xs text-slate-600 whitespace-nowrap">{dmy(g.endDate)}</td>
                    </tr>
                  ))}
                </Table>
                {scope === 'mine' && data.goals.length > 0 && (
                  <div className="mt-3 flex items-center gap-2 text-sm"><strong>Total weight: {data.weightTotal}%</strong>{data.weightProblem ? <Pill tone="amber">{data.weightProblem}</Pill> : <Pill tone="green">adds up to 100%</Pill>}</div>
                )}
              </>
            )}
          </Card>
        </div>
        {editing && (
          <GoalForm initial={editing} parents={data?.parents || []} canCompany={!!data?.canCompany} team={scope === 'team' ? teamList.filter((p) => p.uid) : []}
            onSaved={() => { setEditing(null); reload(); }} onCancel={() => setEditing(null)} />
        )}
      </div>
    </div>
  );
};

export const GoalDetail: React.FC<{ id: string }> = ({ id }) => {
  const go = useGo();
  const { data, error, loading, reload } = useLoad(() => perf.get('goal', { id }), [id]);
  const [ci, setCi] = useState({ krId: '', value: '', status: 'ON_TRACK', note: '' });
  const [edit, setEdit] = useState(false);
  const [linked,setLinked]=useState<string[]>([]);
  useEffect(()=>{setLinked((data?.work||[]).map((t:any)=>t.id));},[data]);
  const { busy, note, run } = useRunner();
  const parents = useLoad(() => (data?.goal ? perf.get('goals', { timeframe: data.goal.timeframe, uid: data.goal.ownerUid || undefined }) : Promise.resolve(null)), [data?.goal?.id]);
  useEffect(() => { if (data?.goal?.keyResults?.length && !ci.krId) setCi((x) => ({ ...x, krId: data.goal.keyResults[0].id })); }, [data?.goal?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Loading error={error} loading={loading} />;
  const g = data.goal;
  const krs: any[] = g.keyResults || [];
  if (edit) return <GoalForm initial={{ ...g, target: g.target, weight: g.weight }} parents={parents.data?.parents || []} canCompany={false} team={[]} onSaved={() => { setEdit(false); reload(); }} onCancel={() => setEdit(false)} />;
  const submit = () => run(async () => { await perf.post('checkin', { goalId: g.id, krId: ci.krId, value: Number(ci.value), status: ci.status, note: ci.note }); setCi((x) => ({ ...x, value: '', note: '' })); reload(); }, 'Checked in');
  return (
    <div className="space-y-5">
      <PageHead title={g.title} subtitle="Check in every week or two: type the new number, pick a status, add a note. Progress rolls up to the goals above.">
        <button className={btnGhost} onClick={go.back}><ArrowLeft className="w-4 h-4" />Back</button>
        {data.canEdit && <button className={btnGhost} onClick={() => setEdit(true)}>Edit</button>}
        {data.canEdit && <ConfirmButton question="Delete this goal?" onConfirm={() => run(async () => { await perf.post('goal-delete', { id: g.id }); go.back(); }, 'Goal deleted')}><Trash2 className="w-4 h-4" />Delete</ConfirmButton>}
      </PageHead>
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <div className="flex flex-wrap items-center gap-6">
              <div className="flex-1 basis-60"><div className="text-[11px] font-bold uppercase text-slate-500">Progress{krs.length ? ' (from key results)' : ''}</div><div className="text-3xl font-bold">{g.progress}%</div><Bar pct={g.progress} tone={goalTone(g.status)} /></div>
              <dl className="flex flex-wrap gap-5 text-sm">
                <div><dt className="text-xs text-slate-500">Owner</dt><dd className="font-semibold">{g.ownerName || (g.scope === 'COMPANY' ? 'Company' : g.department)}</dd></div>
                {g.scope === 'INDIVIDUAL' && <div><dt className="text-xs text-slate-500">Weight</dt><dd className="font-semibold">{g.weight}%</dd></div>}
                <div><dt className="text-xs text-slate-500">Due</dt><dd className="font-semibold">{dmy(g.endDate)}</dd></div>
                <div><dt className="text-xs text-slate-500">Status</dt><dd><GoalStatus s={g.status} /></dd></div>
              </dl>
            </div>
          </Card>
          {krs.length > 0 && (
            <Card title="Key results">
              <ul className="divide-y divide-slate-100">
                {krs.map((k) => { const p = k.metric === 'DONE' ? (k.current >= 1 ? 100 : 0) : Math.max(0, Math.min(100, Math.round(((k.current - (k.start || 0)) / ((k.target - (k.start || 0)) || 1)) * 100))); return (
                  <li key={k.id} className="py-3"><div className="flex flex-wrap justify-between gap-2 text-sm"><span className="font-semibold">{k.title}</span><span className="text-slate-500">{fmt(k.metric, k.current)} of {fmt(k.metric, k.target)} · {p}%</span></div><div className="mt-2"><Bar pct={p} /></div></li>
                ); })}
              </ul>
            </Card>
          )}
          {data.mode!=='BASIC' && (data.signals||[]).length>0 && <Card title="Goal support"><ul className="space-y-2">{data.signals.map((s:any)=><li key={s.code}><strong className="text-sm">{s.message}</strong><p className="text-xs text-slate-600">{s.action}</p></li>)}</ul></Card>}
          {data.mode!=='BASIC' && (data.canLinkWork || (data.work||[]).length>0) && <Card title="Reviewed work evidence" subtitle="Evidence is linked by a manager or HR and is not automatically converted into a rating.">
            <p className="text-sm font-semibold mb-2">{(data.work||[]).length} linked reviewed tasks</p>
            {data.canLinkWork?<><div className="max-h-64 overflow-auto space-y-2">{(data.workOptions||[]).map((t:any)=><label key={t.id} className="flex items-start gap-2 text-sm"><input type="checkbox" checked={linked.includes(t.id)} onChange={e=>setLinked(v=>e.target.checked?[...v,t.id]:v.filter(x=>x!==t.id))}/><span>{t.title}<span className="block text-xs text-slate-500">{dmy(t.at)} · {t.verification==='KPI_VERIFIED'?'KPI verified':'Task reviewed'}</span></span></label>)}</div><button className={btnPrimary} disabled={busy} onClick={()=>void run(async()=>{await perf.post('goal-work-link',{id:g.id,taskIds:linked});reload();},'Evidence links saved.')}>Save evidence links</button></>:<ul className="space-y-1">{data.work.map((t:any)=><li key={t.id} className="text-sm">{t.title} · {dmy(t.at)}</li>)}</ul>}
            {note&&<Notice tone={note.tone==='error'?'error':'ok'}>{note.text}</Notice>}
          </Card>}
          <Card title="Check-in history">
            {data.checkins.length === 0 ? <p className="text-sm text-slate-500">No check-ins yet.</p> : (
              <ol className="space-y-3">
                {data.checkins.map((x: any) => (
                  <li key={x.id} className="flex gap-3"><span className="mt-1.5 w-2 h-2 rounded-full bg-[#6A3DE8] shrink-0" aria-hidden />
                    <div><div className="text-sm"><strong>{x.after}%</strong> <GoalStatus s={x.status} /> <span className="text-xs text-slate-500">{dmy(x.at)} · {x.by}{krs.length ? ` · ${x.label}` : ''}</span></div>{x.note && <div className="text-xs text-slate-600">{x.note}</div>}</div>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
        <div className="space-y-5">
          {data.canEdit && g.progress < 100 && (
            <Card title="New check-in" className="border-2 border-violet-300">
              <div className="space-y-3">
                {krs.length > 0 && <Field label="Key result"><select className={input} value={ci.krId} onChange={(e) => setCi({ ...ci, krId: e.target.value })}>{krs.map((k) => <option key={k.id} value={k.id}>{k.title}</option>)}</select></Field>}
                <Field label={(krs.find((k) => k.id === ci.krId) || g).metric === 'DONE' ? 'Done? (1 = yes, 0 = no)' : 'New value'}><input className={input} inputMode="decimal" value={ci.value} onChange={(e) => setCi({ ...ci, value: e.target.value })} /></Field>
                <Field label="Status"><Segmented size="sm" value={ci.status} onChange={(v) => setCi({ ...ci, status: v })} options={[{ value: 'ON_TRACK', label: 'On track' }, { value: 'AT_RISK', label: 'At risk' }, { value: 'BEHIND', label: 'Behind' }, { value: 'DONE', label: 'Done' }]} /></Field>
                <Field label="Note (your manager sees this)"><textarea className={input} rows={3} value={ci.note} onChange={(e) => setCi({ ...ci, note: e.target.value })} /></Field>
                {note && <Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice>}
                <button className={`${btnPrimary} w-full`} disabled={busy || ci.value === ''} onClick={submit}>Check in</button>
              </div>
            </Card>
          )}
          <Card title="Alignment">
            <div className="space-y-2">
              {data.chain.map((p: any, i: number) => (
                <div key={p.id} className="rounded-lg border border-slate-200 px-3 py-2" style={{ marginLeft: i * 16 }}><div className="text-[10px] font-bold text-slate-500">{p.scope === 'COMPANY' ? 'COMPANY' : p.scope === 'DEPARTMENT' ? (p.department || 'DEPARTMENT').toUpperCase() : (p.ownerName || '').toUpperCase()}</div><div className="text-sm">{p.title} · {p.progress}%</div></div>
              ))}
              <div className="rounded-lg border-2 border-[#6A3DE8] bg-violet-50 px-3 py-2" style={{ marginLeft: data.chain.length * 16 }}><div className="text-[10px] font-bold text-violet-700">THIS GOAL</div><div className="text-sm">{g.title} · {g.progress}%</div></div>
              {data.children.map((p: any) => <div key={p.id} className="rounded-lg border border-dashed border-slate-300 px-3 py-2" style={{ marginLeft: (data.chain.length + 1) * 16 }}><div className="text-[10px] font-bold text-slate-500">{(p.ownerName || 'ALIGNED').toUpperCase()}</div><div className="text-sm">{p.title} · {p.progress}%</div></div>)}
              {data.chain.length === 0 && data.children.length === 0 && <p className="text-xs text-slate-500">Not linked to other goals. Edit the goal to align it to a team or company goal.</p>}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};
