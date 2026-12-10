import React, { useEffect, useState } from 'react';
import { Check, X, Plus, Trash2, Sparkles, Circle, ChevronDown, ChevronRight } from 'lucide-react';
import { pmService } from '../../services/pmService';
import { Loading, useLoad } from '../common/loadUi';
import { Card, Field, Notice, btnGhost, btnPrimary, input, todayIst, useRunner, ConfirmButton } from '../leave/ui';
import { Pill } from '../common/loadUi';
import { Chips, Empty, Explain, GuardedButton, Intro, ResultNote, Tabs } from './common';
import { COMP_GROUPS, competencyProblem, groupOf, kpiProblem, roleGroupProblem, weightsProblem, type KpiDef, DEFAULT_SCALE, EVERY_WORDS } from '../../../shared/pmEngine';

const STEPS = [
  { key: 'settings', label: '1. Check settings' }, { key: 'templates', label: '2. Goal templates' }, { key: 'finish', label: '3. Approve and turn on' },
];

/** Setup in three steps. Recommended settings are already filled in; everything deeper sits behind "Show advanced". */
export const Setup: React.FC = () => {
  const { data, error, loading, reload } = useLoad(() => pmService.get('setup'), []);
  const [step, setStep] = useState('settings');
  if (!data) return <Loading error={error} loading={loading} />;
  const s = data.settings;
  const pendingTemplates = data.templates.filter((t: any) => t.pending).length;
  return (
    <div className="space-y-4">
      <Intro title={s.setupDone ? 'Performance setup' : 'Set up in 3 steps'} what={s.setupDone ? 'Running. Weight, behaviour and goal-template changes need an approver. SOP and timing changes apply at once.' : 'Recommended settings are filled in. Change only if needed. Nothing starts until step 3.'} />
      {s.setupDone && data.changed && <Notice tone="warn">Settings changed but not turned on yet (step 3).</Notice>}
      {s.setupDone && pendingTemplates > 0 && <Notice tone="warn">{pendingTemplates} goal template(s) waiting for an approver (step 2).</Notice>}
      {STEPS.map((x) => {
        const open = step === x.key;
        const ready = data.designations.filter((d: any) => data.templates.some((t: any) => t.designation.toLowerCase() === d.designation.toLowerCase() && !(s.setupDone && t.pending))).length;
        const info = x.key === 'settings' ? { done: s.setupDone || step !== 'settings', hint: `${s.weights.results} / ${s.weights.behaviour} / ${s.weights.sop} · ${s.competencies.length} behaviours · ${s.sops.length} SOP(s)` }
          : x.key === 'templates' ? { done: data.designations.length > 0 && ready === data.designations.length, hint: `${ready} of ${data.designations.length} job titles ready` }
            : { done: s.setupDone && !data.changed, hint: s.setupDone && !data.changed ? 'On' : 'An approver does this' };
        return (
          <div key={x.key} className="space-y-3">
            <button type="button" aria-expanded={open} onClick={() => setStep(x.key)} className={`w-full min-h-[56px] flex flex-wrap items-center justify-between gap-2 text-left bg-white rounded-2xl px-5 py-3 border-2 ${open ? 'border-[#6A3DE8]' : 'border-slate-200'}`}>
              <span className="text-sm font-bold text-slate-900">{x.label}{info.done ? ' ✓' : ''}</span>
              <span className="text-xs text-slate-500">{info.hint}</span>
            </button>
            {open && x.key === 'settings' && <SettingsStep data={data} reload={reload} next={() => setStep('templates')} />}
            {open && x.key === 'templates' && <Templates data={data} reload={reload} next={() => setStep('finish')} />}
            {open && x.key === 'finish' && <Finish data={data} reload={reload} />}
          </div>
        );
      })}
    </div>
  );
};

const SettingsStep: React.FC<{ data: any; reload: () => void; next: () => void }> = ({ data, reload, next }) => {
  const s = data.settings;
  const [advanced, setAdvanced] = useState(false);
  const [tab, setTab] = useState('weights');
  const groups = new Set(s.competencies.map((x: any) => groupOf(x))).size;
  const parts: [number, string][] = [[s.weights.results, 'Results'], [s.weights.behaviour, 'Behaviour'], [s.weights.sop, 'SOP']];
  return (
    <div className="space-y-4">
      <Card>
        <div className="grid grid-cols-3 gap-2">{parts.map(([v, l]) => <div key={l} className="rounded-xl bg-slate-50 p-3 text-center"><div className="text-2xl font-extrabold text-slate-900">{v}%</div><div className="text-xs text-slate-500">{l}</div></div>)}</div>
        <p className="text-sm text-slate-600 mt-3">{s.competencies.length} behaviours in {groups} groups · reviews {EVERY_WORDS[(s.reviewEvery || 'QUARTER') as keyof typeof EVERY_WORDS].toLowerCase()}, monthly check-ins · {s.sops.length} SOP(s) from Document Governance</p>
        <div className="flex flex-wrap gap-2 mt-3">
          {data.canEdit && <button className={btnGhost} aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>{advanced ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}{advanced ? 'Hide advanced' : 'Change settings (advanced)'}</button>}
          <button className={btnPrimary} onClick={next}>Looks right, continue</button>
        </div>
        {!data.canEdit && <p className="text-xs text-slate-500 mt-2">HR edits these. You approve them in step 3.</p>}
      </Card>
      {advanced && data.canEdit && (
        <>
          <Tabs value={tab} onChange={setTab} items={[{ key: 'weights', label: 'Weights' }, { key: 'behaviours', label: 'Behaviours' }, { key: 'sops', label: 'SOPs' }, { key: 'learning', label: 'Learning' }, { key: 'timing', label: 'Timing & extras' }]} />
          {tab === 'weights' && <Weights data={data} reload={reload} />}
          {tab === 'behaviours' && <Behaviours data={data} reload={reload} />}
          {tab === 'sops' && <Sops data={data} reload={reload} />}
          {tab === 'learning' && <Learning data={data} reload={reload} />}
          {tab === 'timing' && <Timing data={data} reload={reload} />}
        </>
      )}
      {s.setupDone && data.canEdit && <Governance />}
      {s.history?.length > 0 && (
        <Card title="Versions" subtitle="Each approved version is kept.">
          {[...(s.scheduled ? [s.scheduled] : []), s.active, ...s.history].filter(Boolean).map((v: any) => (
            <p key={v.version} className="text-sm border-t border-slate-100 first:border-t-0 py-1.5"><b>Version {v.version}</b> · from {v.effectiveFrom || '-'} · {v.weights.results}/{v.weights.behaviour}/{v.weights.sop} · approved by {v.approvedBy}{s.scheduled?.version === v.version ? ' (scheduled)' : s.active?.version === v.version ? ' (in force)' : ''}</p>
          ))}
        </Card>
      )}
    </div>
  );
};

const toNum = (w: any) => ({ results: Number(w.results), behaviour: Number(w.behaviour), sop: Number(w.sop) });
const WeightBoxes: React.FC<{ w: any; onChange: (w: any) => void }> = ({ w, onChange }) => (
  <div className="grid grid-cols-3 gap-3 max-w-md">
    {(['results', 'behaviour', 'sop'] as const).map((k) => <Field key={k} label={k === 'results' ? 'Results' : k === 'behaviour' ? 'Behaviour' : 'SOP'}><input type="number" min={0} max={100} className={input} value={w[k]} onChange={(e) => onChange({ ...w, [k]: e.target.value })} /></Field>)}
  </div>
);
const Toggle: React.FC<{ on: boolean; onClick: () => void; children: React.ReactNode }> = ({ on, onClick, children }) => (
  <button type="button" aria-pressed={on} onClick={onClick} className={`px-2 py-0.5 rounded-full text-[11px] border ${on ? 'bg-[#6A3DE8] text-white border-[#6A3DE8]' : 'bg-white border-slate-300'}`}>{children}</button>
);

const Weights: React.FC<{ data: any; reload: () => void }> = ({ data, reload }) => {
  const [w, setW] = useState({ ...data.settings.weights });
  const [groups, setGroups] = useState<any[]>(data.settings.roleGroups.map((g: any) => ({ ...g, weights: { ...g.weights } })));
  const [min, setMin] = useState<number>(data.settings.minRatedShare);
  const [scale, setScale] = useState(() => { const x = data.settings.scale || DEFAULT_SCALE; return { words: [...x.words], help: [...x.help] }; });
  const { busy, note, run } = useRunner();
  const problem = weightsProblem(toNum(w)) || roleGroupProblem(groups.map((g) => ({ ...g, weights: toNum(g.weights) })));
  const setG = (i: number, patch: any) => setGroups(groups.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  return (
    <Card title="How much each part counts" subtitle="Must add up to 100.">
      <WeightBoxes w={w} onChange={setW} />
      <h4 className="text-sm font-bold mt-4">Different weights for some roles (optional)</h4>
      <div className="space-y-3 mt-2">
        {groups.map((g, i) => (
          <div key={g.id} className="border border-slate-200 rounded-lg p-3 space-y-2">
            <div className="flex gap-2"><input className={input} placeholder="Name, e.g. Managers" value={g.name} onChange={(e) => setG(i, { name: e.target.value })} /><button aria-label="Remove" className={btnGhost} onClick={() => setGroups(groups.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button></div>
            <div className="flex flex-wrap gap-1">{data.designations.map((d: any) => <Toggle key={d.designation} on={g.designations.includes(d.designation)} onClick={() => setG(i, { designations: g.designations.includes(d.designation) ? g.designations.filter((x: string) => x !== d.designation) : [...g.designations, d.designation] })}>{d.designation}</Toggle>)}</div>
            <WeightBoxes w={g.weights} onChange={(next) => setG(i, { weights: next })} />
          </div>
        ))}
        <button className={btnGhost} onClick={() => setGroups([...groups, { id: `g_${Date.now().toString(36)}`, name: '', designations: [], weights: { ...w } }])}><Plus className="w-4 h-4" />Add a role group</button>
      </div>
      <div className="max-w-xs mt-4"><Field label="Minimum goals rated before a score counts (% of goal weight)" hint="0 switches this rule off."><input type="number" min={0} max={100} className={input} value={min} onChange={(e) => setMin(Number(e.target.value))} /></Field></div>
      <h4 className="text-sm font-bold mt-4">Rating names (1 to 5)</h4>
      <div className="space-y-1.5 mt-2">{scale.words.map((w2: string, i: number) => (
        <div key={i} className="grid grid-cols-[24px_1fr_2fr] gap-2 items-center">
          <b className="text-sm">{i + 1}</b>
          <input aria-label={`Name for ${i + 1}`} className={input} value={w2} onChange={(e) => setScale({ ...scale, words: scale.words.map((y: string, j: number) => (j === i ? e.target.value : y)) })} />
          <input aria-label={`Meaning of ${i + 1}`} className={input} value={scale.help[i]} onChange={(e) => setScale({ ...scale, help: scale.help.map((y: string, j: number) => (j === i ? e.target.value : y)) })} />
        </div>
      ))}</div>
      <p className={`text-xs font-bold mt-2 ${problem ? 'text-rose-700' : 'text-emerald-700'}`}>{problem || 'Weights add up ✓'}</p>
      <ResultNote note={note} />
      <div className="mt-2"><GuardedButton busy={busy} missing={problem ? [problem.replace(/\.$/, '')] : []} onClick={() => run(async () => { await pmService.post('setup-save', { step: 'weights', weights: toNum(w), roleGroups: groups.map((g) => ({ ...g, weights: toNum(g.weights) })), minRatedShare: min, scale }); await reload(); }, 'Saved.')}>Save</GuardedButton></div>
    </Card>
  );
};

const Behaviours: React.FC<{ data: any; reload: () => void }> = ({ data, reload }) => {
  const [list, setList] = useState<any[]>(data.settings.competencies.map((x: any) => ({ ...x, group: groupOf(x), weight: x.weight || 1, expected: x.expected || 3 })));
  const [extras, setExtras] = useState<boolean>(data.settings.managerExtras !== false);
  const { busy, note, run } = useRunner();
  const named = list.filter((x) => x.name.trim());
  const sisters = useLoad(() => pmService.get('shared-behaviours'), []);
  const problem = competencyProblem(named);
  const set = (i: number, patch: any) => setList(list.map((y, j) => (j === i ? { ...y, ...patch } : y)));
  return (
    <Card title="Behaviours" subtitle="Weight 1–10 (how much it counts against the others). Expected 1–5 (the level the role needs).">
      {sisters.data?.organisations?.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-3">
          {sisters.data.organisations.map((o: any) => <button key={o.id} type="button" className={btnGhost} onClick={() => setList(o.competencies.map((x: any) => ({ ...x, group: groupOf(x), weight: x.weight || 1, expected: x.expected || 3 })))}>Use the list from {o.name}</button>)}
          <span className="text-xs text-slate-500">Replaces the list below. Nothing changes until you save and it is approved.</span>
        </div>
      )}
      <div className="space-y-2">{list.map((x, i) => (
        <div key={x.id} className="grid md:grid-cols-[1fr_1.6fr_150px_70px_70px_auto] gap-2 items-end">
          <Field label="Name"><input className={input} value={x.name} onChange={(e) => set(i, { name: e.target.value })} /></Field>
          <Field label="What good looks like"><input className={input} value={x.standard} onChange={(e) => set(i, { standard: e.target.value })} /></Field>
          <Field label="Group"><select className={input} value={x.group} onChange={(e) => set(i, { group: e.target.value })}>{COMP_GROUPS.map((g) => <option key={g}>{g}</option>)}</select></Field>
          <Field label="Weight"><input type="number" min={1} max={10} className={input} value={x.weight} onChange={(e) => set(i, { weight: Number(e.target.value) })} /></Field>
          <Field label="Expected"><input type="number" min={1} max={5} className={input} value={x.expected} onChange={(e) => set(i, { expected: Number(e.target.value) })} /></Field>
          <button aria-label="Remove" className={btnGhost} onClick={() => setList(list.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button>
        </div>
      ))}</div>
      <button className={`${btnGhost} mt-2`} onClick={() => setList([...list, { id: `c_${Date.now().toString(36)}`, name: '', standard: '', group: 'Role specific', weight: 1, expected: 3 }])}><Plus className="w-4 h-4" />Add a behaviour</button>
      <label className="flex items-center gap-2 text-sm mt-3"><input type="checkbox" checked={extras} onChange={(e) => setExtras(e.target.checked)} />People with reports are also rated on coaching, delegation, fair decisions and team development</label>
      <ResultNote note={note} />
      <div className="mt-2"><GuardedButton busy={busy} missing={problem ? [problem.replace(/\.$/, '')] : []} onClick={() => run(async () => { await pmService.post('setup-save', { step: 'behaviours', competencies: named, managerExtras: extras }); await reload(); }, 'Saved.')}>Save</GuardedButton></div>
    </Card>
  );
};

const Sops: React.FC<{ data: any; reload: () => void }> = ({ data, reload }) => {
  const [sops, setSops] = useState<any[]>(data.settings.sops.map((x: any) => ({ ...x, checkpoints: (x.checkpoints || []).map((p: any) => ({ ...p })) })));
  const [pick, setPick] = useState('');
  const { busy, note, run } = useRunner();
  const unused = data.documents.filter((d: any) => !sops.some((x) => x.documentId === d.documentId));
  const add = () => { const d = data.documents.find((x: any) => x.documentId === pick); if (!d) return; setSops([...sops, { documentId: d.documentId, title: d.title, departments: d.department && data.departments.includes(d.department) ? [d.department] : [], designations: [], critical: false, checkpoints: [] }]); setPick(''); };
  const set = (i: number, patch: any) => setSops(sops.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const toggle = (i: number, key: 'departments' | 'designations', v: string) => set(i, { [key]: sops[i][key].includes(v) ? sops[i][key].filter((y: string) => y !== v) : [...sops[i][key], v] });
  return (
    <Card title="Which SOPs apply to whom" subtitle="Published documents only. No departments = everyone.">
      {data.documents.length === 0 && <Notice tone="warn">No published documents yet. Publish your SOPs in Documents first.</Notice>}
      <div className="flex gap-2 items-end">
        <Field label="Add a document"><select className={input} value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Pick a published document…</option>{unused.map((d: any) => <option key={d.documentId} value={d.documentId}>{d.title} ({d.documentId}, v{d.versionNumber})</option>)}</select></Field>
        <button className={btnGhost} disabled={!pick} onClick={add}><Plus className="w-4 h-4" />Add</button>
      </div>
      <div className="space-y-3 mt-3">
        {sops.length === 0 ? <Empty text="No SOPs chosen." /> : sops.map((x, i) => (
          <div key={x.documentId} className="border border-slate-200 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between gap-2"><b className="text-sm">{x.title}</b><button aria-label="Remove" className={btnGhost} onClick={() => setSops(sops.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button></div>
            <div className="text-xs text-slate-500">Departments ({x.departments.length ? x.departments.length : 'everyone'}):</div>
            <div className="flex flex-wrap gap-1">{data.departments.map((d: string) => <Toggle key={d} on={x.departments.includes(d)} onClick={() => toggle(i, 'departments', d)}>{d}</Toggle>)}</div>
            <div className="text-xs text-slate-500">Only these designations (optional):</div>
            <div className="flex flex-wrap gap-1">{data.designations.map((d: any) => <Toggle key={d.designation} on={x.designations.includes(d.designation)} onClick={() => toggle(i, 'designations', d.designation)}>{d.designation}</Toggle>)}</div>
            <Field label="Induction video link (optional)"><input className={input} placeholder="https://…" value={x.videoUrl || ''} onChange={(e) => set(i, { videoUrl: e.target.value })} /></Field>
            <div className="grid md:grid-cols-3 gap-2">
              <Field label="Process owner"><select className={input} value={x.processOwnerUid || ''} onChange={(e) => set(i, { processOwnerUid: e.target.value })}><option value="">Manager answers</option>{data.people.map((p: any) => <option key={p.uid} value={p.uid}>{p.name}</option>)}</select></Field>
              <Field label="Applies from"><input type="date" className={input} value={x.effectiveFrom || ''} onChange={(e) => set(i, { effectiveFrom: e.target.value })} /></Field>
              <Field label="Review the SOP by"><input type="date" className={input} value={x.reviewDate || ''} onChange={(e) => set(i, { reviewDate: e.target.value })} /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={x.critical} onChange={(e) => set(i, { critical: e.target.checked })} />Whole SOP is critical (security, legal, money)</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!x.trainingRequired} onChange={(e) => set(i, { trainingRequired: e.target.checked })} />Needs training (creates a task for each person, per version)</label>
            <div className="text-xs font-semibold text-slate-600">Checkpoints (optional; without any, the SOP is one line)</div>
            {x.checkpoints.map((p: any, n: number) => (
              <div key={p.id} className="flex flex-wrap gap-2 items-center">
                <input aria-label="Checkpoint" className={`${input} flex-1 min-w-[200px]`} value={p.text} placeholder="e.g. Tracking tested before launch" onChange={(e) => set(i, { checkpoints: x.checkpoints.map((y: any, j: number) => (j === n ? { ...y, text: e.target.value } : y)) })} />
                <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={p.critical} onChange={(e) => set(i, { checkpoints: x.checkpoints.map((y: any, j: number) => (j === n ? { ...y, critical: e.target.checked } : y)) })} />Critical</label>
                <button aria-label="Remove checkpoint" className={btnGhost} onClick={() => set(i, { checkpoints: x.checkpoints.filter((_: any, j: number) => j !== n) })}><Trash2 className="w-4 h-4" /></button>
              </div>
            ))}
            <button className={btnGhost} disabled={x.checkpoints.length >= 15} onClick={() => set(i, { checkpoints: [...x.checkpoints, { id: `p${Date.now().toString(36)}`, text: '', critical: false }] })}><Plus className="w-4 h-4" />Add a checkpoint</button>
          </div>
        ))}
      </div>
      <ResultNote note={note} />
      <div className="mt-2"><button className={btnPrimary} disabled={busy} onClick={() => run(async () => { await pmService.post('setup-save', { step: 'sops', sops }); await reload(); }, 'Saved.')}>Save SOPs</button></div>
    </Card>
  );
};

const blankKpi = (): KpiDef => ({ id: `k_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`, kra: '', kpi: '', measure: '', weight: 0 });

const Templates: React.FC<{ data: any; reload: () => void; next: () => void }> = ({ data, reload, next }) => {
  const [edit, setEdit] = useState<{ designation: string; kpis: KpiDef[]; extra: string } | null>(null);
  const [preset, setPreset] = useState(Object.keys(data.presets)[0] || '');
  const [showAll, setShowAll] = useState(false);
  const templateOf = (designation: string) => data.templates.find((x: any) => x.designation.toLowerCase() === designation.toLowerCase());
  const gaps = data.designations.filter((d: any) => { const t = templateOf(d.designation); return !t || (data.settings.setupDone && t.pending); });
  const shownDesignations = showAll ? data.designations : gaps;
  const extraList = (text: string) => text.split(',').map((x) => x.trim()).filter(Boolean);
  const [checks, setChecks] = useState<Record<string, { problem: string | null; suggestion: string }>>({});
  const { busy, note, run } = useRunner();
  useEffect(() => setChecks({}), [edit?.designation]);
  const open = (designation: string) => {
    const t = data.templates.find((x: any) => x.designation.toLowerCase() === designation.toLowerCase());
    setEdit({ designation, kpis: t ? t.kpis.map((k: any) => ({ ...k })) : [blankKpi()], extra: (t?.extraCompetencies || []).join(', ') });
  };
  const p = edit ? kpiProblem(edit.kpis.map((k) => ({ ...k, weight: Number(k.weight) }))) : null;
  const total = edit ? edit.kpis.reduce((s, k) => s + (Number(k.weight) || 0), 0) : 0;
  const setK = (i: number, patch: Partial<KpiDef>) => setEdit(edit && { ...edit, kpis: edit.kpis.map((k, j) => (j === i ? { ...k, ...patch } : k)) });
  if (edit) return (
    <Card title={`KRA/KPI template: ${edit.designation}`} subtitle="What this role is expected to deliver. Managers set the actual numbers (targets) for each person. Weights must total 100.">
      <div className="space-y-2">
        {edit.kpis.map((k, i) => (
          <div key={k.id} className="border border-slate-200 rounded-lg p-2">
            <div className="grid md:grid-cols-[1fr_2fr_1.3fr_80px_auto] gap-2">
              <input className={input} placeholder="Responsibility area (KRA)" value={k.kra} onChange={(e) => setK(i, { kra: e.target.value })} />
              <input className={input} placeholder="KPI: what is delivered" value={k.kpi} onChange={(e) => setK(i, { kpi: e.target.value })} />
              <input className={input} placeholder="Measured by (evidence source)" value={k.measure} onChange={(e) => setK(i, { measure: e.target.value })} />
              <input type="number" min={1} max={100} className={input} placeholder="%" value={k.weight || ''} onChange={(e) => setK(i, { weight: Number(e.target.value) })} />
              <button aria-label="Remove" className={btnGhost} onClick={() => setEdit({ ...edit, kpis: edit.kpis.filter((_, j) => j !== i) })}><Trash2 className="w-4 h-4" /></button>
            </div>
            <div className="grid md:grid-cols-3 gap-2 mt-2">
              <select aria-label="How often checked" className={input} value={k.frequency || 'MONTHLY'} onChange={(e) => setK(i, { frequency: e.target.value })}><option value="WEEKLY">Checked weekly</option><option value="MONTHLY">Checked monthly</option><option value="QUARTERLY">Checked quarterly</option></select>
              <input aria-label="Data source" className={input} placeholder="Where the data comes from" value={k.source || ''} onChange={(e) => setK(i, { source: e.target.value })} />
              <select aria-label="Linked SOP" className={input} value={k.sopId || ''} onChange={(e) => setK(i, { sopId: e.target.value })}><option value="">No linked SOP</option>{data.settings.sops.map((x: any) => <option key={x.documentId} value={x.documentId}>{x.title}</option>)}</select>
            </div>
            {checks[k.id]?.problem && <p className="text-[11px] text-amber-700 mt-1">{checks[k.id].problem}</p>}
            {checks[k.id]?.suggestion && <p className="text-[11px] text-slate-600 mt-1">Suggestion: {checks[k.id].suggestion} <button className="underline" onClick={() => setK(i, { kpi: checks[k.id].suggestion })}>Use it</button></p>}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 mt-2">
        <button className={btnGhost} disabled={edit.kpis.length >= 12} onClick={() => setEdit({ ...edit, kpis: [...edit.kpis, blankKpi()] })}><Plus className="w-4 h-4" />Add a KPI</button>
        <select className={`${input} max-w-xs`} value="" onChange={(e) => { const s = data.suggestions[Number(e.target.value)]; if (s) setEdit({ ...edit, kpis: [...edit.kpis.filter((k) => k.kpi || k.kra), { ...blankKpi(), ...s }] }); }}><option value="">Add from suggestions…</option>{data.suggestions.map((s: any, i: number) => <option key={i} value={i}>{s.kra}: {s.kpi}</option>)}</select>
        <button className={btnGhost} disabled={busy} onClick={() => run(async () => { const r = await pmService.post('kpi-check', { kpis: edit.kpis }); setChecks(Object.fromEntries(r.notes.map((n: any) => [n.id, n]))); })}><Sparkles className="w-4 h-4" />Check the wording</button>
      </div>
      <p className={`text-xs font-bold mt-2 ${total === 100 ? 'text-emerald-700' : 'text-rose-700'}`}>Weights total: {total}% {total === 100 ? '✓' : '(must be 100%)'}</p>
      <Field label="Extra behaviours for this role only (optional, comma-separated)" hint="For example: CRM discipline, Code quality, Brand consistency"><input className={input} value={edit.extra} onChange={(e) => setEdit({ ...edit, extra: e.target.value })} /></Field>
      <div className="flex flex-wrap gap-2 items-center mt-2">
        <span className="text-xs text-slate-500">Ready-made sets:</span>
        <Chips value={preset} onChange={setPreset} items={Object.keys(data.presets).map((k) => ({ key: k, label: k }))} />
        <button className={btnGhost} onClick={() => setEdit({ ...edit, extra: Array.from(new Set([...extraList(edit.extra), ...data.presets[preset].map((x: any) => x.name)])).join(', ') })}>Add set</button>
      </div>
      <ResultNote note={note} />
      <div className="flex gap-2 items-start mt-2">
        <GuardedButton busy={busy} missing={p ? [p.replace(/\.$/, '')] : []} onClick={() => run(async () => { await pmService.post('tpl-save', { designation: edit.designation, kpis: edit.kpis.map((k) => ({ ...k, weight: Number(k.weight) })), extraCompetencies: edit.extra.split(',').map((x) => x.trim()).filter(Boolean) }); setEdit(null); await reload(); }, "Template saved.")}>Save template</GuardedButton>
        <button className={btnGhost} onClick={() => setEdit(null)}>Cancel</button>
      </div>
    </Card>
  );
  return (
    <Card title="Goal templates by designation" subtitle="One per designation. No approved template = those people wait.">
      <ResultNote note={note} />
      {data.designations.length === 0 ? <Empty text="Nobody has a designation yet. Set designations in People first." /> : shownDesignations.length === 0 ? <p className="text-sm font-bold text-emerald-700">Every job title has goals.</p> : (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Designation</th><th>People</th><th>Template</th><th /></tr></thead>
          <tbody>{shownDesignations.map((d: any) => {
            const t = data.templates.find((x: any) => x.designation.toLowerCase() === d.designation.toLowerCase());
            return (
              <tr key={d.designation} className="border-t border-slate-100">
                <td className="py-1.5 font-semibold">{d.designation}</td><td>{d.people}</td>
                <td>{t ? <span className="text-xs font-bold space-x-1"><span className="text-emerald-700">{t.kpis.length} KPIs · v{t.version}</span>{t.pending && data.settings.setupDone && <Pill tone="amber">Waiting for approval</Pill>}</span> : <span className="text-amber-700 text-xs font-bold">Missing</span>}</td>
                <td className="text-right space-x-2">{t?.pending && data.settings.setupDone && data.canApprove && <button className={btnPrimary} disabled={busy} onClick={() => run(async () => { await pmService.post('tpl-approve', { id: t.id }); await reload(); }, 'Approved.')}>Approve</button>}{data.canEdit && <button className={t ? btnGhost : btnPrimary} onClick={() => open(d.designation)}>{t ? 'Edit' : 'Create'}</button>}{!data.canEdit && t && <span className="text-xs text-slate-500">{t.kpis.map((k: any) => `${k.kpi} ${k.weight}%`).join(' · ')}</span>}{t && data.canEdit && <ConfirmButton question="Delete this template? Plans already started keep their KPIs." yes="Delete" onConfirm={() => run(async () => { await pmService.post('tpl-delete', { id: t.id }); await reload(); }, 'Deleted.')}><Trash2 className="w-4 h-4" /></ConfirmButton>}</td>
              </tr>
            );
          })}</tbody>
        </table>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className={btnPrimary} onClick={next}>Continue</button>
        {data.designations.length > gaps.length && <button type="button" className={btnGhost} aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show only gaps' : `Show all ${data.designations.length} job titles`}</button>}
      </div>
    </Card>
  );
};

const Learning: React.FC<{ data: any; reload: () => void }> = ({ data, reload }) => {
  const [list, setList] = useState<any[]>(() => (data.settings.learning || []).map((x: any) => ({ ...x, topics: x.topics.join(', ') })));
  const { busy, note, run } = useRunner();
  const set = (i: number, patch: any) => setList(list.map((y, j) => (j === i ? { ...y, ...patch } : y)));
  return (
    <Card title="Learning materials" subtitle="Your approved list. A growth plan suggests an item when one of its topics appears in what needs work.">
      <div className="space-y-2">{list.map((x, i) => (
        <div key={x.id} className="grid md:grid-cols-[1fr_1.4fr_1.2fr_auto] gap-2">
          <input aria-label="Title" className={input} placeholder="Title" value={x.title} onChange={(e) => set(i, { title: e.target.value })} />
          <input aria-label="Link" className={input} placeholder="https://…" value={x.url} onChange={(e) => set(i, { url: e.target.value })} />
          <input aria-label="Topics" className={input} placeholder="Topics, comma-separated" value={x.topics} onChange={(e) => set(i, { topics: e.target.value })} />
          <button aria-label="Remove" className={btnGhost} onClick={() => setList(list.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button>
        </div>
      ))}</div>
      <button className={`${btnGhost} mt-2`} onClick={() => setList([...list, { id: `l_${Date.now().toString(36)}`, title: '', url: '', topics: '' }])}><Plus className="w-4 h-4" />Add material</button>
      <ResultNote note={note} />
      <div className="mt-2"><button className={btnPrimary} disabled={busy} onClick={() => run(async () => { await pmService.post('setup-save', { step: 'learning', learning: list.map((x) => ({ ...x, topics: x.topics.split(',').map((t: string) => t.trim()).filter(Boolean) })) }); await reload(); }, 'Saved.')}>Save</button></div>
    </Card>
  );
};

/** Controlled copies of the approved framework and KPI sheet, reviewed and published in Documents. */
const Governance: React.FC = () => {
  const { data, reload } = useLoad(() => pmService.get('govern'), []);
  const { busy, note, run } = useRunner();
  if (!data?.available) return null;
  return (
    <Card title="Document Governance" subtitle="Send a controlled copy for review. It is published from Documents.">
      <ResultNote note={note} />
      {data.items.map((x: any) => {
        const waiting = x.status === 'IN_REVIEW';
        const upToDate = !!x.version && !x.changed && x.status !== 'REVISION_REQUIRED';
        return (
          <div key={x.kind} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 first:border-t-0 py-2 text-sm">
            <span><b>{x.title}</b> <span className="text-xs text-slate-500">{x.code}{x.version ? ` · v${x.version} · ${x.status.replace(/_/g, ' ').toLowerCase()}` : ' · not registered'}{x.changed ? ' · settings changed since' : ''}</span></span>
            {data.canRegister && x.ready && !waiting && !upToDate && <button className={btnGhost} disabled={busy} onClick={() => run(async () => { await pmService.post('govern-register', { kind: x.kind }); await reload(); }, 'Sent for review in Documents.')}>{x.version ? 'Send new version' : 'Register'}</button>}
          </div>
        );
      })}
      {!data.canRegister && <p className="text-xs text-slate-500 mt-1">Needs the permission to create documents.</p>}
    </Card>
  );
};

const Timing: React.FC<{ data: any; reload: () => void }> = ({ data, reload }) => {
  const s = data.settings;
  const [t, setT] = useState({ ...s.timing });
  const [feedUrl, setFeedUrl] = useState(s.feedUrl || '');
  const [aiOn, setAiOn] = useState(!!s.aiOn);
  const [reviewEvery, setReviewEvery] = useState<string>(s.reviewEvery || 'QUARTER');
  const [probation, setProbation] = useState<string>((s.probationDays || []).join(', '));
  const { busy, note, run } = useRunner();
  const n = (k: keyof typeof t, label: string, hint: string) => <Field label={label} hint={hint}><input type="number" min={0} max={30} className={input} value={t[k]} onChange={(e) => setT({ ...t, [k]: Number(e.target.value) })} /></Field>;
  return (
    <Card title="Timing and extras" subtitle="The system chases people for you.">
      <div className="grid md:grid-cols-2 gap-3 mb-3">
        <Field label="Formal reviews" hint="Applies to periods opened from now on"><select className={input} value={reviewEvery} onChange={(e) => setReviewEvery(e.target.value)}>{Object.entries(EVERY_WORDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Probation review on days after joining" hint="Example: 30, 90, 180. Empty = off. Not used if HR Business Partner runs probation."><input className={input} value={probation} onChange={(e) => setProbation(e.target.value)} /></Field>
      </div>
      <div className="grid md:grid-cols-3 gap-3">
        {n('selfDays', 'Days for the self-review', 'After the period opens')}
        {n('managerDays', 'Days for the manager', 'After the self-review deadline')}
        {n('hrDays', 'Days for HR approval', 'After the manager deadline')}
        {n('publishDelayDays', 'Share with employee after (days)', '0 = share as soon as approved')}
        {n('remindEvery', 'Remind every (days)', 'For anything waiting')}
        {n('escalateAfter', 'Tell HR after (days)', 'When something is still late')}
      </div>
      <Field label="Evidence feed: Google Sheet link (optional)" hint="Read every morning. Columns: email, date, kpi, title, link."><input className={input} value={feedUrl} placeholder="https://docs.google.com/spreadsheets/d/…" onChange={(e) => setFeedUrl(e.target.value)} /></Field>
      {s.feedLast && <p className="text-[11px] text-slate-500">Last read: {s.feedLast}</p>}
      <label className="flex items-center gap-2 text-sm mt-2"><input type="checkbox" checked={aiOn} disabled={!data.aiAvailable} onChange={(e) => setAiOn(e.target.checked)} />Use AI for draft review text, KPI wording and report summaries {data.aiAvailable ? '(never rates, never decides, never sees names)' : '(AI is not configured on this server)'}</label>
      <ResultNote note={note} />
      <div className="mt-3"><button className={btnPrimary} disabled={busy} onClick={() => run(async () => { await pmService.post('setup-save', { step: 'timing', timing: t, feedUrl, aiOn, reviewEvery, probationDays: probation.split(',').map((x) => x.trim()).filter(Boolean).map(Number) }); await reload(); }, 'Saved.')}>Save</button></div>
    </Card>
  );
};

const Finish: React.FC<{ data: any; reload: () => void }> = ({ data, reload }) => {
  const s = data.settings;
  const [from, setFrom] = useState(todayIst());
  const { busy, note, run } = useRunner();
  const blocks = data.readiness.items.filter((i: any) => !i.ok && i.block).map((i: any) => i.text.replace(/\.$/, ''));
  const needs = !s.setupDone || data.changed;
  const send = (stepName: 'submit' | 'finish', done: string) => run(async () => { await pmService.post('setup-save', { step: stepName, effectiveFrom: s.setupDone ? from : undefined }); await reload(); }, done);
  return (
    <Card title={needs ? 'Approve and turn on' : 'Running'} subtitle="Red stops the start. Amber is allowed, but check it.">
      <ul className="space-y-1 text-sm">{data.readiness.items.map((i: any, n: number) => (
        <li key={n} className="flex items-start gap-2">{i.ok ? <Check className="w-4 h-4 text-emerald-600 mt-0.5" /> : i.block ? <X className="w-4 h-4 text-rose-600 mt-0.5" /> : <Circle className="w-4 h-4 text-amber-500 mt-0.5" />}<span className={i.ok ? 'text-slate-600' : i.block ? 'text-rose-700' : 'text-amber-800'}>{i.text}</span></li>
      ))}</ul>
      {s.submittedAt && <p className="text-xs text-slate-600 mt-3">Sent for approval by {s.submittedBy}.</p>}
      {needs && data.canApprove && s.setupDone && <div className="max-w-xs mt-3"><Field label="Takes effect from"><input type="date" className={input} min={todayIst()} value={from} onChange={(e) => setFrom(e.target.value)} /></Field></div>}
      <ResultNote note={note} />
      {needs && (
        <div className="mt-3">
          {data.canApprove
            ? <GuardedButton busy={busy} missing={blocks} onClick={() => send('finish', s.setupDone ? 'Turned on.' : 'Turned on. Plans have started and managers were asked to set targets.')}>{s.setupDone ? 'Approve changes' : 'Approve and turn on'}</GuardedButton>
            : <GuardedButton busy={busy} missing={blocks} onClick={() => send('submit', 'Sent to the approver.')}>Send for approval</GuardedButton>}
          {!data.canApprove && <p className="text-xs text-slate-500 mt-1">Someone with the Performance approval permission (or a company admin) turns it on.</p>}
        </div>
      )}
      <div className="mt-3">
        <Explain title="What happens after turning on?">
          <p>Every employee gets a plan from their designation's template. Managers are asked to set targets. Anything missing shows as "on hold" with the reason and starts by itself when fixed.</p>
          <p>A daily check handles joiners, role changes, new SOP versions, check-ins, reminders, performance reviews and sharing.</p>
        </Explain>
      </div>
    </Card>
  );
};
