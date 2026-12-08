import React, { useState } from 'react';
import { allocationPeak, allocationSummary, type Allocation } from '../../../shared/hrbpEngine';
import { hrbpService } from '../../services/hrbpService';
import { User } from '../../types';
import { Card, EmptyState, Field, Notice, btnGhost, btnPrimary, input, useRunner } from './ui';
import { Loading, Pill, useLoad } from '../common/loadUi';

export type FieldSpec =
  | { key: string; label: string; type: 'text' | 'number' | 'date' | 'textarea' | 'checkbox'; hint?: string; wide?: boolean }
  | { key: string; label: string; type: 'select'; options: string[] | { value: string; label: string }[]; wide?: boolean }
  | { key: string; label: string; type: 'person'; wide?: boolean }
  | { key: string; label: string; type: 'allocation'; wide?: boolean }
  | {key:string;label:string;type:'master';source:string;display:string;wide?:boolean}
  /** One item per line. `parse` turns the text into what the server expects; `format` does the reverse. */
  | { key: string; label: string; type: 'lines'; hint?: string; parse: (t: string) => unknown; format: (v: any) => string; wide?: boolean };

interface Props {
  title: string;
  subtitle?: string;
  prefix: string;
  users: User[];
  fields: FieldSpec[];
  /** How a stored record is shown in the list. */
  row: (it: any) => { title: string; sub?: string; pill?: { text: string; tone?: 'green' | 'amber' | 'red' | 'blue' | 'slate' } };
  /** Starting values for a new record. */
  blank?: Record<string, any>;
  /** The record key that holds the employee, used to open "edit" with the right person. */
  listParams?: Record<string, string>;
  allowDelete?: boolean;
}

const personValue = (users: User[], it: any, key: string) => users.find((u) => u.authUid === it[key] || u.id === it[key])?.id || it[key] || '';

/** A list plus a form, driven by a field list. Used for the simple HRBP records (mapping, KPIs, certificates, training needs ...). */
export const GenericManager: React.FC<Props> = ({ title, subtitle, prefix, users, fields, row, blank = {}, listParams, allowDelete = true }) => {
  const list = useLoad(() => hrbpService.get(`${prefix}-list`, listParams), [prefix]);
  const [f, setF] = useState<Record<string, any>>(blank);
  const [editing, setEditing] = useState<string>('');
  const [search, setSearch] = useState('');
  const { run, busy, note } = useRunner();
  const items: any[] = list.data?.items || [];
  const [page,setPage]=useState(1);const pageSize=20;
  const filtered = items.filter(it => { const r = row(it); return `${r.title} ${r.sub || ''}`.toLowerCase().includes(search.trim().toLowerCase()); });
  const staff = users.filter((u) => u.active !== false).sort((a, b) => a.name.localeCompare(b.name));

  const edit = (it: any) => {
    const v: Record<string, any> = {};
    for (const fl of fields) v[fl.key] = fl.type === 'person' ? personValue(users, it, fl.key) : fl.type === 'lines' ? fl.format(it[fl.key]) : fl.type === 'allocation' ? (it[fl.key] || []).map((a: any) => ({ ...a, billable: a.billable ?? !!it.billable })) : it[fl.key] ?? '';
    setF(v);
    setEditing(it.id);
  };
  const reset = () => { setF(blank); setEditing(''); };
  const save = () => run(async () => {
    const body: Record<string, any> = { ...f, id: editing || undefined };
    for (const fl of fields) if (fl.type === 'lines') body[fl.key] = fl.parse(String(f[fl.key] || ''));
    if(prefix==='map' && editing){const old=items.find(x=>x.id===editing);if(old){if(!f.businessUnitId)body.businessUnit=old.businessUnit;if(!f.costCentreId)body.costCentre=old.costCentre;}}
    await hrbpService.post(`${prefix}-save`, body);
    reset();
    await list.reload();
  }, ['map','pos','cost','bu','rule','kpi'].includes(prefix)?'Submitted. In controlled mode, review Approvals & history before the change takes effect.':'Saved.');

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <div className="lg:col-span-3">
        <Card title={title} subtitle={subtitle}>
          <Loading error={list.error} loading={list.loading} />
          {!list.loading && items.length === 0 && <EmptyState title="Nothing here yet" text="Add the first one using the form." />}
          <div className="mb-3 flex items-center gap-3"><input className={input} aria-label="Search records" placeholder="Search records…" value={search} onChange={e => {setSearch(e.target.value);setPage(1);}} /><span className="whitespace-nowrap text-xs text-slate-500">{filtered.length} / {items.length}</span></div>
          {search && !filtered.length && items.length > 0 && <EmptyState title="No matches" text="Try another search." />}
          <div className="divide-y divide-slate-100">
            {filtered.slice((Math.min(page,Math.max(1,Math.ceil(filtered.length/pageSize)))-1)*pageSize,Math.min(page,Math.max(1,Math.ceil(filtered.length/pageSize)))*pageSize).map((it) => {
              const r = row(it);
              return (
                <div key={it.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0"><div className="font-semibold text-slate-900">{r.title}</div>{r.sub && <div className="text-slate-500">{r.sub}</div>}</div>
                  <div className="flex items-center gap-2">
                    {r.pill && <Pill tone={r.pill.tone}>{r.pill.text}</Pill>}
                    <button className={btnGhost} onClick={() => edit(it)}>Edit</button>
                    {allowDelete && <button className={btnGhost} onClick={() => { if (window.confirm('Delete this record?')) void run(async () => { await hrbpService.post(`${prefix}-delete`, { id: it.id }); await list.reload(); }); }}>Delete</button>}
                  </div>
                </div>
              );
            })}
          </div>
          {filtered.length>pageSize&&<div className="mt-3 flex items-center justify-between border-t pt-3"><button className={btnGhost} disabled={page<=1} onClick={()=>setPage(x=>Math.max(1,x-1))}>Previous</button><span className="text-xs text-slate-500">Page {Math.min(page,Math.ceil(filtered.length/pageSize))} of {Math.ceil(filtered.length/pageSize)}</span><button className={btnGhost} disabled={page>=Math.ceil(filtered.length/pageSize)} onClick={()=>setPage(x=>x+1)}>Next</button></div>}
        </Card>
      </div>
      <div className="lg:col-span-2">
        <Card title={editing ? 'Edit record' : 'New record'} subtitle="Complete the relevant fields, then submit." >
          {note && <Notice tone={note.tone}>{note.text}</Notice>}
          <div className="space-y-3">
            {fields.map((fl) => (
              <Field key={fl.key} label={fl.label} hint={'hint' in fl ? fl.hint : undefined}>
                {fl.type === 'textarea' ? <textarea className={input} rows={3} value={f[fl.key] ?? ''} onChange={(e) => setF({ ...f, [fl.key]: e.target.value })} />
                  : fl.type === 'lines' ? <textarea className={input} rows={4} value={f[fl.key] ?? ''} onChange={(e) => setF({ ...f, [fl.key]: e.target.value })} />
                  : fl.type === 'master' ? <MasterPicker source={fl.source} display={fl.display} value={f[fl.key]||''} onChange={v=>setF({...f,[fl.key]:v})}/>
                  : fl.type === 'allocation' ? <AllocationEditor value={Array.isArray(f[fl.key]) ? f[fl.key] : []} onChange={v => setF({ ...f, [fl.key]: v })} />
                  : fl.type === 'checkbox' ? <input type="checkbox" checked={!!f[fl.key]} onChange={(e) => setF({ ...f, [fl.key]: e.target.checked })} />
                  : fl.type === 'select' ? (
                    <select className={input} value={f[fl.key] ?? ''} onChange={(e) => setF({ ...f, [fl.key]: e.target.value })}>
                      <option value="">Choose</option>
                      {fl.options.map((o) => typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  ) : fl.type === 'person' ? (
                    <select className={input} value={f[fl.key] ?? ''} onChange={(e) => setF({ ...f, [fl.key]: e.target.value })}>
                      <option value="">Choose a person</option>
                      {staff.map((u) => <option key={u.id} value={u.id}>{u.name}{u.departmentName ? ` - ${u.departmentName}` : ''}</option>)}
                    </select>
                  ) : <input className={input} type={fl.type} value={f[fl.key] ?? ''} onChange={(e) => setF({ ...f, [fl.key]: e.target.value })} />}
              </Field>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <button className={btnPrimary} disabled={busy} onClick={save}>Save</button>
            {editing && <button className={btnGhost} onClick={reset}>Cancel edit</button>}
          </div>
        </Card>
      </div>
    </div>
  );
};

function AllocationEditor({ value, onChange }: { value: Allocation[]; onChange: (v: Allocation[]) => void }) {
  const {total,billablePercent:billable}=allocationSummary(value,false);
  const peak=allocationPeak(value);
  const patch = (i: number, next: Partial<typeof value[number]>) => onChange(value.map((a, j) => j === i ? {...a, ...next} : a));
  return <div className="space-y-2">
    {value.map((a, i) => <div key={i} className="space-y-2 rounded-lg border border-slate-200 p-2">
      <select className={input} aria-label="Allocation type" value={a.type||'CLIENT'} onChange={e=>patch(i,{type:e.target.value as Allocation['type']})}><option value="CLIENT">Client</option><option value="PROJECT">Project</option><option value="PRODUCT">Product</option><option value="INTERNAL">Internal</option></select>
      <div className="grid grid-cols-2 gap-2"><label className="text-xs">Start date<input type="date" className={input} value={a.from||''} onChange={e=>patch(i,{from:e.target.value})}/></label><label className="text-xs">End date<input type="date" className={input} value={a.to||''} onChange={e=>patch(i,{to:e.target.value})}/></label></div>
      <input className={input} aria-label={`Project ${i+1}`} placeholder="Client or internal project" value={a.client} onChange={e => patch(i, {client: e.target.value})}/>
      <div className="flex items-center gap-2"><input className={input} type="number" min={1} max={100} aria-label="Allocation percent" value={a.percent} onChange={e => patch(i,{percent:Number(e.target.value)})}/>
      <label className="flex items-center gap-1 whitespace-nowrap text-xs"><input type="checkbox" checked={!!a.billable} onChange={e => patch(i,{billable:e.target.checked})}/>Billable</label>
      <button type="button" className={btnGhost} onClick={() => onChange(value.filter((_,j)=>i!==j))}>Remove</button></div>
    </div>)}
    <button type="button" className={btnGhost} onClick={() => onChange([...value,{client:'',percent:0,billable:false}])}>+ Add allocation</button>
    <div className={`rounded-md p-2 text-xs font-semibold ${peak>100?'bg-rose-50 text-rose-700':'bg-slate-50 text-slate-600'}`}>{total}% assigned today · {billable}% billable today · {peak}% peak overlap {peak>100?'· Reduce overlapping allocations to 100% or less':''}</div>
  </div>;
}

function MasterPicker({source,display,value,onChange}:{source:string;display:string;value:string;onChange:(v:string)=>void}){const list=useLoad(()=>hrbpService.get(source),[source]);return <><select className={input} value={value} onChange={e=>onChange(e.target.value)}><option value="">Choose</option>{(list.data?.items||[]).filter((x:any)=>x.active!==false&&x.status!=='CLOSED').map((x:any)=><option key={x.id} value={x.id}>{x[display]}{x.incumbentName?' · '+x.incumbentName:''}</option>)}</select><Loading error={list.error} loading={list.loading}/></>}
