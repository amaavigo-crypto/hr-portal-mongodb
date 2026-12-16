import React from 'react';
import { Card, Notice, btnGhost, btnPrimary, useRunner } from '../leave/ui';
import { Loading, useLoad } from '../common/loadUi';
import { perf, useGo } from './kit';

export const ActionCentre:React.FC<{team?:boolean}> = ({team=false})=>{
  const go=useGo();
  const {data,error,loading,reload}=useLoad(()=>perf.get('intelligence',{scope:team?'team':'mine'}),[team]);
  if(!data)return <Loading error={error} loading={loading}/>;
  if(data.mode==='BASIC')return null;
  return <Card title={team?'Team goals needing attention':'Your next steps'} right={<button className={btnGhost} onClick={reload}>Refresh</button>}>
    <p className="text-xs text-slate-500 mb-3">Deadline and check-in signals only. Discuss context; these are not performance ratings.</p>
    {!data.items.length?<p className="text-sm text-slate-600">Nothing needs attention right now.</p>:<ul className="divide-y divide-slate-100">{data.items.map((v:any)=><li key={v.goalId+v.code} className="py-3 flex items-start gap-3"><div className="flex-1 min-w-0"><div className="text-sm font-semibold">{v.owner?v.owner+' · ':''}{v.title}</div><div className="text-xs text-amber-700">{v.message}</div><p className="text-xs text-slate-600">{v.action}</p></div><button className={btnGhost} onClick={()=>go.goal(v.goalId)}>Open</button></li>)}</ul>}
    {data.total>data.items.length&&<p className="text-xs text-slate-500">Showing {data.items.length} of {data.total} signals.</p>}
  </Card>;
};
export const IntelligenceSettings:React.FC<{canManage:boolean}> = ({canManage})=>{
  const {data,error,loading,reload}=useLoad(()=>perf.get('intelligence-settings'),[]);
  const {busy,note,run}=useRunner();
  if(!data)return <Loading error={error} loading={loading}/>;
  return <Card title="Performance mode" subtitle="One module, optional intelligence. Existing goals and approvals remain intact.">
    {note&&<Notice tone={note.tone==='error'?'error':'ok'}>{note.text}</Notice>}
    <div className="grid gap-3 md:grid-cols-3">{[{id:'BASIC',name:'Basic',desc:'Manual goals, feedback and reviews.'},{id:'AUTOMATED',name:'Automated',desc:'Live goal signals, reviewed work evidence and role templates.'},{id:'INTELLIGENT',name:'Intelligent',desc:'Automated features plus optional AI goal drafts.'}].map(m=><button key={m.id} disabled={busy||!canManage||data.mode===m.id} onClick={()=>void run(async()=>{await perf.post('intelligence-save',{mode:m.id});reload();},'Mode saved.')} className={'text-left rounded-xl border p-4 '+(data.mode===m.id?'border-violet-500 bg-violet-50':'border-slate-200 hover:bg-slate-50')}><strong>{m.name}{data.mode===m.id?' · Active':''}</strong><p className="text-xs mt-2 text-slate-600">{m.desc}</p></button>)}</div>
    <p className="text-xs mt-3 text-slate-500">AI drafts use generic role categories only. No employee ratings, salaries or personal records are sent. A manager or employee must edit and publish every goal.</p>
  </Card>;
};
