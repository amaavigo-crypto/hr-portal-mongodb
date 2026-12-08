import React, { useEffect, useState } from 'react';
import { ArrowDown, Check, Inbox, Plus, ShieldCheck, Trash2, UserRound, Users, X } from 'lucide-react';
import { Card, ConfirmButton, EmptyState, Field, Notice, Segmented, btnDanger, btnGhost, btnPrimary, input, useRunner, ToastProvider } from '../leave/ui';
import { PageHead, Pill, dmy } from '../leave/kit';
import { Loading, useLoad } from '../common/loadUi';
import { hrbpService } from '../../services/hrbpService';
import { pmService } from '../../services/pmService';
import { Avatar, Stat, Table } from '../perf/kit';

/** Business Partners (Keka-style HRBP). Server: api/_lib/bpApi.ts (/api/hrbp/bp-*). */
const bp = { get: <T = any>(a: string, p: Record<string, string | undefined> = {}) => hrbpService.get<T>(`bp-${a}`, p), post: <T = any>(a: string, b: unknown = {}) => hrbpService.post<T>(`bp-${a}`, b) };

const STEPS = [
  ['Create a role', 'HRBP, Finance BP… (Roles)'], ['Add scopes', '“Department = Sales → Priya”'], ['Set permissions', 'What the partner can see and do'],
  ['Route approvals', 'PIPs and increments go to the employee\'s partner'], ['It shows everywhere', 'Profile card, emails, the partner\'s inbox'],
];

// ------------------------------------------------------------------ roles

export const BpRoles: React.FC<{ manage: boolean; openScopes: (roleId: string) => void }> = ({ manage, openScopes }) => {
  const { data, error, loading, reload } = useLoad(() => bp.get('roles'), []);
  const meta = useLoad(() => bp.get('meta'), []);
  const [f, setF] = useState({ name: '', description: '', cloneFrom: '' });
  const { busy, note, run } = useRunner();
  return (
    <ToastProvider>
      <div className="space-y-5">
        <PageHead title="Business Partners" subtitle="Define the kinds of partner your company has. A partner looks after a group of employees by rule, not by reporting line. “HRBP Default” is built in." />
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-5 lg:col-span-2">
            <Card>
              {!data ? <Loading error={error} loading={loading} /> : (
                <Table cols={['Role', 'Scopes', 'Partners', 'Employees covered', '']} rows={data.roles.length}>
                  {data.roles.map((r: any) => (
                    <tr key={r.id}>
                      <td className="px-3 py-3"><button className="font-semibold text-violet-700 hover:underline" onClick={() => openScopes(r.id)}>{r.name}</button><div className="text-xs text-slate-500">{r.description || '—'}{r.system ? ' · built in' : ''}</div></td>
                      <td className="px-3 py-3">{r.scopes}</td><td className="px-3 py-3">{r.partners}</td>
                      <td className="px-3 py-3">{r.covered} <span className="text-xs text-slate-400">of {data.total}</span></td>
                      <td className="px-3 py-3"><div className="flex justify-end gap-2"><button className={btnGhost} onClick={() => openScopes(r.id)}>Scopes</button>
                        {manage && !r.system && <ConfirmButton question="Delete role?" onConfirm={() => run(async () => { await bp.post('role-delete', { id: r.id }); reload(); }, 'Role deleted')}><Trash2 className="w-4 h-4" /></ConfirmButton>}</div></td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
            {manage && (
              <Card title="Create role">
                <div className="grid gap-3 md:grid-cols-3">
                  <Field label="Role name"><input className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Finance BP" /></Field>
                  <Field label="Start from"><select className={input} value={f.cloneFrom} onChange={(e) => setF({ ...f, cloneFrom: e.target.value })}><option value="">Scratch</option>{(data?.roles || []).map((r: any) => <option key={r.id} value={r.id}>Copy of {r.name}</option>)}</select></Field>
                  <Field label="Description"><input className={input} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Expenses and payroll questions" /></Field>
                </div>
                {note && <div className="mt-3"><Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice></div>}
                <div className="mt-3 flex justify-end"><button className={btnPrimary} disabled={busy || !f.name.trim()} onClick={() => run(async () => { const r = await bp.post('role-save', f); setF({ name: '', description: '', cloneFrom: '' }); reload(); meta.reload(); openScopes(r.role.id); }, 'Role created')}><Plus className="w-4 h-4" />Save role</button></div>
              </Card>
            )}
          </div>
          <Card title="How Business Partners work">
            <ol className="space-y-3">{STEPS.map(([a, b], i) => <li key={a} className="flex gap-3"><span className="w-6 h-6 rounded-full bg-violet-100 text-violet-700 text-xs font-bold inline-flex items-center justify-center shrink-0">{i + 1}</span><div><div className="text-sm font-semibold">{a}</div><div className="text-xs text-slate-500">{b}</div></div></li>)}</ol>
            <p className="mt-4 text-xs text-slate-500">There is no separate HRBP workspace: partners use the normal Performance, Leave and Exit screens, filtered to their people, plus their inbox here.</p>
          </Card>
        </div>
      </div>
    </ToastProvider>
  );
};

// ------------------------------------------------------------------ scopes + permissions

interface Cond { field: string; op: 'eq' | 'neq'; value: string }
export const BpScopes: React.FC<{ manage: boolean; roleId: string; setRoleId: (id: string) => void }> = ({ manage, roleId, setRoleId }) => {
  const meta = useLoad(() => bp.get('meta'), []);
  const roles = useLoad(() => bp.get('roles'), []);
  const { data, error, loading, reload } = useLoad(() => bp.get('scopes', { roleId: roleId || undefined }), [roleId]);
  const [conds, setConds] = useState<Cond[]>([{ field: 'department', op: 'eq', value: '' }]);
  const [bpUid, setBpUid] = useState('');
  const [editId, setEditId] = useState('');
  const [preview, setPreview] = useState<{ count: number; sample: string[] } | null>(null);
  const [perms, setPerms] = useState<string[]>([]);
  const { busy, note, run } = useRunner();
  const role = data?.role;
  useEffect(() => { if (role) setPerms(role.perms || []); }, [role?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!manage || !conds.every((c) => c.value)) { setPreview(null); return; }
    const t = setTimeout(() => bp.post('preview', { conditions: conds }).then(setPreview).catch(() => setPreview(null)), 300);
    return () => clearTimeout(t);
  }, [JSON.stringify(conds), manage]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data || !meta.data) return <Loading error={error || meta.error} loading={loading || meta.loading} />;
  const m = meta.data;
  const setC = (i: number, k: keyof Cond, v: string) => setConds(conds.map((c, j) => (j === i ? { ...c, [k]: v, ...(k === 'field' ? { value: '' } : {}) } : c)));
  const reset = () => { setConds([{ field: 'department', op: 'eq', value: '' }]); setBpUid(''); setEditId(''); };
  return (
    <ToastProvider>
      <div className="space-y-5">
        <PageHead title={`${role.name} · scopes & permissions`} subtitle="Scopes are rules: “everyone where Department = Sales gets Priya”. New joiners match on their own. Permissions decide what the partner can see and do for those people.">
          <select aria-label="Role" className={`${input} !w-auto`} value={role.id} onChange={(e) => setRoleId(e.target.value)}>{(roles.data?.roles || [role]).map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        </PageHead>
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-5 lg:col-span-2">
            <Card>
              <Table cols={['Scope (rule)', 'Business partner', 'Employees', '']} rows={data.scopes.length} empty={<EmptyState icon={Users} title="No scopes yet" text="Add a rule below to assign a partner." />}>
                {data.scopes.map((s: any) => (
                  <tr key={s.id}>
                    <td className="px-3 py-3"><div className="flex flex-wrap gap-1 items-center">{s.conditions.map((c: Cond, i: number) => <React.Fragment key={i}>{i > 0 && <span className="text-[11px] font-bold text-slate-400">AND</span>}<Pill tone="violet">{m.fields.find((f: any) => f.key === c.field)?.label} {c.op === 'neq' ? '≠' : '='} {c.value}</Pill></React.Fragment>)}</div></td>
                    <td className="px-3 py-3"><div className="flex items-center gap-2"><Avatar name={s.bpName} size="sm" />{s.bpName}{!s.bpActive && <Pill tone="rose">inactive</Pill>}</div></td>
                    <td className="px-3 py-3">{s.matched}</td>
                    <td className="px-3 py-3">{manage && <div className="flex justify-end gap-2"><button className={btnGhost} onClick={() => { setEditId(s.id); setConds(s.conditions); setBpUid(s.bpUid); }}>Edit</button><ConfirmButton question="Remove?" onConfirm={() => run(async () => { await bp.post('scope-delete', { id: s.id }); reload(); }, 'Scope removed')}><Trash2 className="w-4 h-4" /></ConfirmButton></div>}</td>
                  </tr>
                ))}
              </Table>
            </Card>
            {manage && (
              <Card title={editId ? 'Edit scope' : 'Add scope'} className="border-2 border-violet-200">
                <div className="space-y-2">
                  {conds.map((c, i) => (
                    <div key={i} className="flex flex-wrap items-end gap-2">
                      {i > 0 && <span className="text-xs font-bold text-slate-400 pb-3">AND</span>}
                      <div className="flex-[1_1_140px]"><Field label="Field"><select className={input} value={c.field} onChange={(e) => setC(i, 'field', e.target.value)}>{m.fields.map((f: any) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></Field></div>
                      <div className="flex-[0_1_80px]"><Field label="Is"><select className={input} value={c.op} onChange={(e) => setC(i, 'op', e.target.value)}><option value="eq">=</option><option value="neq">≠</option></select></Field></div>
                      <div className="flex-[1_1_160px]"><Field label="Value"><input className={input} list={`bp-values-${c.field}`} value={c.value} onChange={(e) => setC(i, 'value', e.target.value)} placeholder="Choose or type" /></Field></div>
                      {conds.length > 1 && <button aria-label="Remove rule" className={btnGhost} onClick={() => setConds(conds.filter((_, j) => j !== i))}><X className="w-4 h-4" /></button>}
                    </div>
                  ))}
                  {m.fields.map((f: any) => <datalist key={f.key} id={`bp-values-${f.key}`}>{(m.values[f.key] || []).map((v: string) => <option key={v} value={v} />)}</datalist>)}
                  {conds.length < 4 && <button className={btnGhost} onClick={() => setConds([...conds, { field: 'location', op: 'eq', value: '' }])}><Plus className="w-4 h-4" />AND</button>}
                </div>
                <div className="mt-3"><Field label="Business partner for this scope"><select className={input} value={bpUid} onChange={(e) => setBpUid(e.target.value)}><option value="">Choose a person</option>{m.people.map((p: any) => <option key={p.uid} value={p.uid}>{p.name} · {p.title || p.department}</option>)}</select></Field></div>
                {preview && <div className="mt-3 rounded-lg bg-violet-50 px-3 py-2 text-sm"><strong>Preview:</strong> {preview.count} employee{preview.count === 1 ? '' : 's'} match{preview.sample.length ? ` (${preview.sample.join(', ')}${preview.count > preview.sample.length ? '…' : ''})` : ''}. Anyone who joins later and matches gets this partner automatically.</div>}
                {note && <div className="mt-3"><Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice></div>}
                <div className="mt-3 flex justify-end gap-2">{editId && <button className={btnGhost} onClick={reset}>Cancel</button>}<button className={btnPrimary} disabled={busy || !bpUid} onClick={() => run(async () => { await bp.post('scope-save', { id: editId || undefined, roleId: role.id, conditions: conds, bpUid }); reset(); reload(); }, 'Scope saved')}>Save scope</button></div>
              </Card>
            )}
            <Card title="Rules of scopes"><ul className="space-y-1.5 text-sm text-slate-700 list-disc pl-5"><li>One scope has one partner.</li><li>Matching is automatic and ignores the reporting manager.</li><li>Someone in two scopes of the same role has two partners (both shown).</li><li>No match: the field stays empty and HR handles their approvals.</li></ul></Card>
          </div>
          <Card title="Permissions for this role">
            <div className="divide-y divide-slate-100">
              {m.perms.map((p: any) => (
                <label key={p.key} className="flex items-center gap-2 py-2 text-sm"><input type="checkbox" disabled={!manage} checked={perms.includes(p.key)} onChange={(e) => setPerms(e.target.checked ? [...perms, p.key] : perms.filter((x) => x !== p.key))} /> {p.label}</label>
              ))}
            </div>
            {manage && <button className={`${btnPrimary} w-full mt-3`} disabled={busy} onClick={() => run(async () => { await bp.post('role-save', { id: role.id, name: role.name, description: role.description, perms }); reload(); }, 'Permissions saved')}><ShieldCheck className="w-4 h-4" />Save permissions</button>}
          </Card>
        </div>
      </div>
    </ToastProvider>
  );
};

// ------------------------------------------------------------------ approval routing + email triggers

const TYPES = [{ value: 'MANAGER', label: 'Reporting manager' }, { value: 'BP', label: 'Business Partner' }, { value: 'HR', label: 'HR (Performance admins)' }, { value: 'PERSON', label: 'Specific person' }];

const Chain: React.FC<{ title: string; start: string; end: string; stages: any[]; roles: any[]; people: any[]; disabled: boolean; onChange: (s: any[]) => void }> = ({ title, start, end, stages, roles, people, disabled, onChange }) => {
  const set = (i: number, patch: any) => onChange(stages.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <Card title={title}>
      <div className="flex flex-col gap-1.5 max-w-xl">
        <div className="rounded-xl bg-slate-100 px-3 py-2.5"><div className="text-[10px] font-bold text-slate-500">TRIGGER</div><div className="text-sm font-semibold">{start}</div></div>
        {stages.map((s, i) => (
          <React.Fragment key={i}>
            <ArrowDown className="w-4 h-4 text-slate-400 self-center" aria-hidden />
            <div className="rounded-xl border-2 border-violet-200 bg-violet-50/50 px-3 py-2.5">
              <div className="flex items-center justify-between"><div className="text-[10px] font-bold text-violet-700">STAGE {i + 1}</div>{!disabled && stages.length > 1 && <button aria-label="Remove stage" className="text-slate-400 hover:text-rose-600" onClick={() => onChange(stages.filter((_, j) => j !== i))}><X className="w-4 h-4" /></button>}</div>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                <select aria-label="Who approves" className={input} disabled={disabled} value={s.type} onChange={(e) => set(i, { type: e.target.value, roleId: e.target.value === 'BP' ? roles[0]?.id : undefined, personUid: undefined })}>{TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
                {s.type === 'BP' && <select aria-label="Which partner role" className={input} disabled={disabled} value={s.roleId} onChange={(e) => set(i, { roleId: e.target.value })}>{roles.map((r) => <option key={r.id} value={r.id}>{r.name} of the employee</option>)}</select>}
                {s.type === 'PERSON' && <select aria-label="Person" className={input} disabled={disabled} value={s.personUid || ''} onChange={(e) => set(i, { personUid: e.target.value })}><option value="">Choose</option>{people.map((p) => <option key={p.uid} value={p.uid}>{p.name}</option>)}</select>}
              </div>
            </div>
          </React.Fragment>
        ))}
        {!disabled && stages.length < 5 && <button className={`${btnGhost} self-start mt-1`} onClick={() => onChange([...stages, { type: 'HR' }])}><Plus className="w-4 h-4" />Add stage</button>}
        <ArrowDown className="w-4 h-4 text-slate-400 self-center" aria-hidden />
        <div className="rounded-xl bg-emerald-50 px-3 py-2.5 text-emerald-800"><div className="text-[10px] font-bold">DONE</div><div className="text-sm font-semibold">{end}</div></div>
      </div>
    </Card>
  );
};

export const BpRouting: React.FC<{ manage: boolean }> = ({ manage }) => {
  const { data, error, loading, reload } = useLoad(() => bp.get('routing'), []);
  const meta = useLoad(() => bp.get('meta'), []);
  const [s, setS] = useState<any>(null);
  const { busy, note, run } = useRunner();
  useEffect(() => { if (data) setS(data.settings); }, [data]);
  if (!data || !s || !meta.data) return <Loading error={error || meta.error} loading={loading || meta.loading} />;
  const setTrig = (event: string, patch: any) => setS({ ...s, triggers: s.triggers.map((t: any) => (t.event === event ? { ...t, ...patch } : t)) });
  return (
    <ToastProvider>
      <div className="space-y-5">
        <PageHead title="Approval routing" subtitle="Add a stage, pick “Business Partner” and the role. Each request then goes to the requester's own partner, so one setup works for the whole company.">
          {manage && <button className={btnPrimary} disabled={busy} onClick={() => run(async () => { await bp.post('routing-save', s); reload(); }, 'Routing saved')}><Check className="w-4 h-4" />Save</button>}
        </PageHead>
        {note && <Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice>}
        <div className="grid gap-5 lg:grid-cols-2">
          <Chain title="Performance improvement plan" start="Manager or HR starts a plan" end="Plan starts; employee and manager are emailed" stages={s.routes.PIP} roles={data.roles} people={meta.data.people} disabled={!manage} onChange={(PIP) => setS({ ...s, routes: { ...s.routes, PIP } })} />
          <Chain title="Salary increment" start="Manager (or HR) recommends a raise" end="Approved; ready for payroll" stages={s.routes.INCREMENT} roles={data.roles} people={meta.data.people} disabled={!manage} onChange={(INCREMENT) => setS({ ...s, routes: { ...s.routes, INCREMENT } })} />
        </div>
        <Notice tone="info">Riya (Sales) gets a PIP → it goes to the partner whose scope matches Riya. Amit (Tech) → Tech's partner. If nobody matches, HR decides that stage.</Notice>
        <Card title="Email triggers" subtitle="Who is told when something happens to one of their people.">
          <Table cols={['Event', 'Notify', 'On']} rows={s.triggers.length}>
            {s.triggers.map((t: any) => (
              <tr key={t.event}>
                <td className="px-3 py-2.5 text-sm font-semibold">{data.events.find((e: any) => e.key === t.event)?.label || t.event}</td>
                <td className="px-3 py-2.5"><div className="flex flex-wrap gap-2">{data.roles.map((r: any) => <label key={r.id} className="inline-flex items-center gap-1.5 text-sm"><input type="checkbox" disabled={!manage} checked={t.roleIds.includes(r.id)} onChange={(e) => setTrig(t.event, { roleIds: e.target.checked ? [...t.roleIds, r.id] : t.roleIds.filter((x: string) => x !== r.id) })} />Employee's {r.name}</label>)}</div></td>
                <td className="px-3 py-2.5"><input type="checkbox" aria-label="On" disabled={!manage} checked={t.on} onChange={(e) => setTrig(t.event, { on: e.target.checked })} /></td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-slate-500">New joiners and resignations are checked once a day; plan, review and increment events are sent straight away.</p>
        </Card>
      </div>
    </ToastProvider>
  );
};

// ------------------------------------------------------------------ the profile card

export const BpMine: React.FC<{ canLookup: boolean }> = ({ canLookup }) => {
  const [uid, setUid] = useState('');
  const meta = useLoad(() => (canLookup ? bp.get('meta') : Promise.resolve(null)), [canLookup]);
  const { data, error, loading } = useLoad(() => bp.get('employee', { uid: uid || undefined }), [uid]);
  return (
    <div className="space-y-5">
      <PageHead title={uid ? 'Employee · business partners' : 'My business partners'} subtitle="Who looks after you in HR, finance and payroll. Set automatically from your department, designation, location or business unit.">
        {canLookup && meta.data && <select aria-label="Employee" className={`${input} !w-auto`} value={uid} onChange={(e) => setUid(e.target.value)}><option value="">Me</option>{meta.data.people.map((p: any) => <option key={p.uid} value={p.uid}>{p.name}</option>)}</select>}
      </PageHead>
      {!data ? <Loading error={error} loading={loading} /> : (
        <>
          <Card>
            <div className="flex flex-wrap items-center gap-4"><Avatar name={data.person.name} size="lg" /><div className="flex-1 min-w-0"><div className="text-xl font-bold">{data.person.name}</div><div className="text-sm text-slate-500">{[data.person.title, data.person.department, data.org.location].filter(Boolean).join(' · ')}</div></div>{data.person.active ? <Pill tone="green">Active</Pill> : <Pill>Inactive</Pill>}</div>
          </Card>
          <Card title="Organisation details">
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3 text-sm">
              {[['Department', data.org.department], ['Designation', data.org.designation], ['Location', data.org.location], ['Business unit', data.org.businessUnit], ['Reporting manager', data.org.manager]].map(([k, v]) => <div key={k} className="border-b border-slate-100 pb-2"><dt className="text-xs font-semibold text-slate-500">{k}</dt><dd className="font-semibold">{v || '—'}</dd></div>)}
            </dl>
          </Card>
          <Card title="Business partners" subtitle="Set by scopes, not by hand." className="border-2 border-violet-200">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {data.partners.map((r: any) => r.partners.length ? r.partners.map((p: any) => (
                <div key={`${r.roleId}-${p.bpUid}`} className="flex items-center gap-3 rounded-xl bg-violet-50 p-3"><Avatar name={p.bpName} /><div className="min-w-0"><div className="text-[11px] font-bold uppercase text-slate-500">{r.roleName}</div><div className="font-bold truncate">{p.bpName}</div><div className="text-xs text-slate-500 truncate">via {p.via}</div></div></div>
              )) : (
                <div key={r.roleId} className="flex items-center gap-3 rounded-xl border border-dashed border-slate-300 p-3"><span className="w-9 h-9 rounded-full bg-slate-100 inline-flex items-center justify-center"><UserRound className="w-4 h-4 text-slate-400" /></span><div><div className="text-[11px] font-bold uppercase text-slate-500">{r.roleName}</div><div className="text-sm text-slate-500">Not assigned</div></div></div>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
};

// ------------------------------------------------------------------ the partner's inbox

const KIND: Record<string, { t: string; tone: string }> = { PIP: { t: 'Improvement plan', tone: 'rose' }, INCREMENT: { t: 'Increment', tone: 'green' }, LEAVE: { t: 'Leave', tone: 'amber' }, EXIT: { t: 'Resignation', tone: 'rose' } };

export const BpInbox: React.FC<{ openModule?: (m: string) => void }> = ({ openModule }) => {
  const { data, error, loading, reload } = useLoad(() => bp.get('inbox'), []);
  const [tab, setTab] = useState<'waiting' | 'people'>('waiting');
  const { busy, note, run } = useRunner();
  if (!data) return <Loading error={error} loading={loading} />;
  const decide = (i: any, approve: boolean) => run(async () => {
    if (i.kind === 'PIP') await pmService.post('perf-pip-decide', { id: i.id, approve });
    else await pmService.post('perf-increment-decide', { reviewId: i.id, approve });
    reload();
  }, approve ? 'Approved' : 'Rejected');
  return (
    <ToastProvider>
      <div className="space-y-5">
        <PageHead title="My partner inbox" subtitle={data.roles.length ? `You are ${data.roles.join(', ')} for ${data.stats.employees} people. Approvals routed to you, and what is happening with your people.` : 'You are not a business partner for anyone yet. HR assigns partners in Business Partners → Scopes.'} />
        <div className="flex flex-wrap gap-4">
          <Stat label="My employees" value={data.stats.employees} /><Stat label="Waiting for me" value={data.stats.waiting} />
          <Stat label="On improvement plans" value={data.stats.onPip} /><Stat label="Attrition · 12 months" value={`${data.stats.attrition}%`} />
        </div>
        <Segmented value={tab} onChange={(v) => setTab(v)} options={[{ value: 'waiting', label: `Inbox (${data.items.length})` }, { value: 'people', label: `My employees (${data.employees.length})` }]} />
        {note && <Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice>}
        {tab === 'waiting' ? (
          <Card>
            <Table cols={['Employee', 'Request', 'Details', 'Since', '']} rows={data.items.length} empty={<EmptyState icon={Inbox} title="Nothing waiting" text="Approvals routed to you and open requests of your people show here." />}>
              {data.items.map((i: any) => (
                <tr key={`${i.kind}-${i.id}`}>
                  <td className="px-3 py-3"><div className="flex items-center gap-2"><Avatar name={i.name} size="sm" /><span className="font-semibold">{i.name}</span></div></td>
                  <td className="px-3 py-3"><Pill tone={KIND[i.kind]?.tone}>{KIND[i.kind]?.t}</Pill></td>
                  <td className="px-3 py-3 text-xs text-slate-600">{i.detail}</td>
                  <td className="px-3 py-3 text-xs text-slate-500">{i.since ? dmy(i.since) : '—'}</td>
                  <td className="px-3 py-3">{i.actionable ? <div className="flex justify-end gap-1.5"><button className={btnPrimary} disabled={busy} onClick={() => decide(i, true)}>Approve</button><button className={btnDanger} disabled={busy} onClick={() => decide(i, false)}>Reject</button></div>
                    : openModule && <div className="flex justify-end"><button className={btnGhost} onClick={() => openModule(i.kind === 'LEAVE' ? 'leave-management' : 'employee')}>Open</button></div>}</td>
                </tr>
              ))}
            </Table>
          </Card>
        ) : (
          <Card>
            <Table cols={['Employee', 'Department', 'Designation', 'Location', 'Business unit', 'You can']} rows={data.employees.length} empty={<p className="p-4 text-sm text-slate-500">No one yet.</p>}>
              {data.employees.map((p: any) => (
                <tr key={p.uid}><td className="px-3 py-2.5"><div className="flex items-center gap-2"><Avatar name={p.name} size="sm" /><span className="font-semibold">{p.name}</span></div></td><td className="px-3 py-2.5">{p.department || '—'}</td><td className="px-3 py-2.5">{p.title || '—'}</td><td className="px-3 py-2.5">{p.location || '—'}</td><td className="px-3 py-2.5">{p.businessUnit || '—'}</td><td className="px-3 py-2.5 text-xs text-slate-500">{p.perms.length} permissions</td></tr>
              ))}
            </Table>
          </Card>
        )}
        <Card title="Where the rest of your work happens"><p className="text-sm text-slate-600">Calibrate your people's ratings in Performance → Calibration, see their improvement plans in Performance → Improvement plans, and their increments in Performance → Increments. Same screens as everyone else, filtered to the people you partner.</p></Card>
      </div>
    </ToastProvider>
  );
};

/** Business partners as fields on the employee profile (Organisation tab). Shows nothing when the HRBP module is off or not allowed. */
export const BpProfileFields: React.FC<{ uid: string }> = ({ uid }) => {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => { let live = true; bp.get('employee', { uid }).then((d) => live && setRows(d.partners)).catch(() => live && setRows(null)); return () => { live = false; }; }, [uid]);
  if (!rows || !rows.length) return null;
  return (
    <div className="mt-6">
      <h4 className="text-sm font-black text-slate-800 mb-3">Business Partners</h4>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-4">
        {rows.map((r: any) => (
          <div key={r.roleId}><div className="text-[11px] font-semibold text-slate-500">{r.roleName}</div><div className="text-sm text-slate-800">{r.partners.length ? r.partners.map((p: any) => p.bpName).join(', ') : '—'}</div></div>
        ))}
      </div>
    </div>
  );
};
