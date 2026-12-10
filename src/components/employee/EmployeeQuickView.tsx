import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Briefcase, FileCheck2, Network, Target, RefreshCw } from 'lucide-react';
import { Package } from 'lucide-react';
import { EmployeeAssets } from '../inventory/EmployeeAssets';
import { lifecycleService } from '../../services/lifecycleService';
import { pmService } from '../../services/pmService';
import { taskService } from '../../services/taskService';
import { Avatar } from '../home/parts';
import type { User } from '../../types';
import { hasPerm } from '../../../shared/permissions';

type Person = { uid:string; name:string; title:string; managerName:string; directReports?:number };
type DocumentStatus = 'recorded' | 'pending' | 'missing';
type Doc = { type:string; label:string; status:DocumentStatus };
type Goal = { id:string; title:string; progress:number; weight?:number };
type Goals = { timeframe:string; goals:Goal[] };
type Tasks = { items:{ id:string; projectId?:string; overdue?:boolean }[]; truncated?:boolean };
type Result<T> = { state:'loading' } | { state:'ready'; value:T } | { state:'unavailable' };
const initial = <T,>():Result<T> => ({state:'loading'});

const names:Record<string,string> = {AADHAAR:'Aadhaar',PAN:'PAN card',PASSPORT:'Passport',DRIVING_LICENSE:'Driving licence',ELECTION_CARD:'Voter ID'};
const statuses:Record<DocumentStatus,string> = {recorded:'Recorded',pending:'Pending review',missing:'Not added'};
const pct = (n:number) => Math.max(0,Math.min(100,Number.isFinite(n)?n:0));

/** Inline, tenant-authorized summary only. Other cards stay interactive in the normal grid. */
export const EmployeeQuickView:React.FC<{id:string;person:Person;manager?:{name:string;title:string};currentUser:User;revision:number}> = ({id,person,manager,currentUser,revision}) => {
  const overviewRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [lines,setLines] = useState<{height:number;origin:number;branches:number[]} | null>(null);
  // Measure untransformed layout coordinates: the grid itself is animated by Motion.
  // Recalculate when async data changes card heights, without restarting the reveal.
  useLayoutEffect(()=>{
    const root=overviewRef.current, list=listRef.current;
    if(!root||!list)return;
    const cards=Array.from(list.children) as HTMLElement[];
    const measure=()=>{
      const height=root.clientHeight;
      const origin=height/2;
      const branches=cards.map(card=>list.offsetTop+card.offsetTop+27);
      setLines(prev=>prev&&prev.height===height&&prev.origin===origin&&prev.branches.length===branches.length&&prev.branches.every((y,i)=>y===branches[i])?prev:{height,origin,branches});
    };
    measure();
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
    observer?.observe(root);observer?.observe(list);cards.forEach(card=>observer?.observe(card));
    window.addEventListener('resize',measure);
    return()=>{observer?.disconnect();window.removeEventListener('resize',measure);};
  },[]);
  const [attempt,setAttempt] = useState(0);
  const [docs,setDocs] = useState<Result<Doc[]>>(initial);
  const [goals,setGoals] = useState<Result<Goals>>(initial);
  const [tasks,setTasks] = useState<Result<Tasks>>(initial);
  const uid = person.uid;
  const allTasks = !!currentUser.isCompanyAdmin || hasPerm(currentUser.perms,'task.manage') || hasPerm(currentUser.perms,'task.view_all');
  const self = uid === (currentUser.authUid || currentUser.id);
  useEffect(()=>{
    let live=true;
    setDocs(initial());setGoals(initial());setTasks(initial());
    lifecycleService.directoryDocumentSummary(uid).then(r=>{if(live)setDocs({state:'ready',value:r.items});}).catch(()=>{if(live)setDocs({state:'unavailable'});});
    pmService.get<Goals>('perf-goals',{scope:'mine',uid}).then(r=>{if(live)setGoals({state:'ready',value:r});}).catch(()=>{if(live)setGoals({state:'unavailable'});});
    if(allTasks||self) {
      taskService.get<Tasks>('list',{scope:allTasks?'all':'mine',uid,status:'open'}).then(r=>{if(live)setTasks({state:'ready',value:r});}).catch(()=>{if(live)setTasks({state:'unavailable'});});
    } else setTasks({state:'unavailable'});
    return()=>{live=false;};
  },[uid,currentUser.companyId,revision,attempt,allTasks,self]);
  const card = (title:string,Icon:React.ElementType,index:number,content:React.ReactNode) => <section key={title} className="e360-connected-card" style={{'--e360-branch-delay': (200 + index*32)+'ms'} as React.CSSProperties}>
    <div className="e360-connected-heading"><span className="e360-connected-icon"><Icon size={18} aria-hidden/></span><h3>{title}</h3></div>{content}
  </section>;
  const goalRows = goals.state==='ready'?goals.value.goals.filter(g=>typeof g.progress==='number'&&Number.isFinite(g.progress)):[];
  const totalWeight=goalRows.reduce((s,g)=>s+Math.max(0,Number(g.weight)||0),0);
  const progress=goalRows.length?Math.round(totalWeight>0?goalRows.reduce((s,g)=>s+pct(g.progress)*Math.max(0,Number(g.weight)||0),0)/totalWeight:goalRows.reduce((s,g)=>s+pct(g.progress),0)/goalRows.length):null;
  const recorded=docs.state==='ready'?docs.value.filter(d=>d.status==='recorded').length:0;
  const pending=docs.state==='ready'?docs.value.filter(d=>d.status==='pending').length:0;
  const busy=docs.state==='loading'||goals.state==='loading'||tasks.state==='loading';
  return <div ref={overviewRef} id={id} className="e360-connected" aria-label={`${person.name} quick overview`}>
    {lines&&lines.height>0&&lines.branches.length>0&&<svg className="e360-connector-svg" width="38" height={lines.height} aria-hidden="true" focusable="false">
      <path className="e360-connector-entry" d={`M0 ${lines.origin} H16`} pathLength={1}/>
      <path className="e360-connector-spine" d={`M16 ${lines.origin} V${Math.min(lines.origin,...lines.branches)}`} pathLength={1}/>
      <path className="e360-connector-spine" d={`M16 ${lines.origin} V${Math.max(lines.origin,...lines.branches)}`} pathLength={1}/>
      {lines.branches.map((y,i)=><g key={i} style={{'--e360-branch-delay':(200+i*32)+'ms'} as React.CSSProperties}>
        <path className="e360-connector-branch" d={`M16 ${y} H34`} pathLength={1}/>
        <circle className="e360-connector-end" cx={34} cy={y} r={3.2}/>
      </g>)}
    </svg>}
    <div className="e360-connected-toolbar"><span>Employee overview</span><button type="button" className="e360-text-link" disabled={busy} onClick={()=>setAttempt(n=>n+1)} aria-label="Refresh employee overview"><RefreshCw size={13} className={busy?'animate-spin':''}/> Refresh</button></div>
    <div ref={listRef} className="e360-connected-list">
      {card('Reporting hierarchy',Network,0,<div className="e360-hierarchy">
        {person.managerName?<><div className="e360-hierarchy-person"><Avatar name={person.managerName}/><div className="min-w-0"><strong>{person.managerName}</strong><small>{manager?.title||'Reporting manager'}</small></div></div><div className="e360-hierarchy-line" aria-hidden/></>:<p className="e360-quick-muted">No reporting manager assigned.</p>}
        <div className="e360-hierarchy-person"><Avatar name={person.name}/><div className="min-w-0"><strong>{person.name}</strong><small>{person.title||'Employee'}</small></div></div>
        {typeof person.directReports==='number'&&<p className="e360-quick-muted">{person.directReports} direct report{person.directReports===1?'':'s'} in directory</p>}
      </div>)}
      {card('Identity documents',FileCheck2,1,docs.state==='loading'?<p className="e360-quick-muted">Loading document status…</p>:docs.state==='unavailable'?<p className="e360-quick-muted">Document status unavailable.</p>:<>
        <div className="e360-doc-summary"><strong>{recorded} of {docs.value.length} ID types recorded</strong><span>{pending} pending</span></div>
        <div className="e360-progress" aria-label={`${recorded} of ${docs.value.length} identity types recorded`}><span style={{width:`${docs.value.length?recorded/docs.value.length*100:0}%`}}/></div>
        <ul className="e360-document-list">{docs.value.map(d=><li key={d.type}><span>{names[d.type]||d.label}</span><span className={`e360-doc-status e360-doc-${d.status}`}>{statuses[d.status]}</span></li>)}</ul>
        <p className="e360-quick-muted">Not all identity types are mandatory.</p>
      </>)}
      {card('Assigned assets',Package,2,<EmployeeAssets uid={uid} revision={revision}/>)}
      {card('Performance & work',Target,3,<>
        {goals.state==='loading'?<p className="e360-quick-muted">Loading performance…</p>:goals.state==='unavailable'?<p className="e360-quick-muted">Performance data unavailable or restricted.</p>:progress===null?<p className="e360-quick-muted">No goals recorded this quarter.</p>:<div><div className="e360-progress-summary"><strong>{progress}%</strong><span>Goal progress · {goals.value.timeframe}</span></div><div className="e360-progress e360-progress-purple" role="progressbar" aria-label="Current quarter goal progress" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}><span style={{width:`${progress}%`}}/></div><p className="e360-quick-muted">{goalRows.length} current-quarter goal{goalRows.length===1?'':'s'}</p></div>}
        <div className="e360-work-summary"><Briefcase size={16} aria-hidden/><div><strong>{tasks.state==='ready'?`${tasks.value.items.length}${tasks.value.truncated?'+':''} open tasks`:tasks.state==='loading'?'Loading tasks…':'Task data unavailable or restricted'}</strong>{tasks.state==='ready'&&<small>{new Set(tasks.value.items.map(t=>t.projectId).filter(Boolean)).size}{tasks.value.truncated?'+':''} project boards with open tasks</small>}</div></div>
      </>)}
    </div>
  </div>;
};
