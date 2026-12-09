import React,{useState} from 'react';
import {CalendarDays,ChevronLeft,ChevronRight} from 'lucide-react';
import {pipelineService} from '../../../services/pipelineService';
import {useLoad,Loading} from '../../common/loadUi';
import {InterviewsTab} from '../InterviewsTab';
import {ToastProvider} from '../../leave/ui';
const DAY=86400000, zone='Asia/Kolkata';
const dayKey=(ms:number)=>new Date(ms+19800000).toISOString().slice(0,10);
const label=(ms:number)=>new Date(ms).toLocaleDateString('en-IN',{timeZone:zone,weekday:'short',day:'numeric',month:'short'});
const time=(iso:string)=>new Date(iso).toLocaleTimeString('en-IN',{timeZone:zone,hour:'numeric',minute:'2-digit'});
const Body:React.FC<{onCandidates:()=>void}>=({onCandidates})=>{
 const d=useLoad(()=>pipelineService.interviews(),[]);
 const [offset,setOffset]=useState(0),[selected,setSelected]=useState<string|null>(null);
 const rows:any[]=d.data?.items||[];
 const now=Date.now(),today=dayKey(now);
 const monday=Date.parse(today+'T00:00:00+05:30')-((new Date(today+'T12:00:00+05:30').getUTCDay()+6)%7)*DAY+offset*7*DAY;
 const days=Array.from({length:7},(_,i)=>monday+i*DAY);
 const pending=rows.filter(i=>i.status!=='CANCELLED'&&Date.parse(i.startIso)<=now&&((i.pending||[]).length>0||(i.iAmOnPanel&&!i.iSubmitted)));
 const chosen=rows.find(i=>i.id===selected);
 return <div className="space-y-4 px-4 py-5 sm:px-7">
 <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-slate-500">All times in IST.</p><div className="flex gap-2"><button className="hx-secondary" onClick={()=>d.reload()}>Refresh</button><button className="hx-primary" onClick={onCandidates}><CalendarDays size={16}/> Schedule from candidate</button></div></div>
 <Loading error={d.error} loading={d.loading}/>
 <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[{label:'Upcoming',n:rows.filter(i=>i.status==='SCHEDULED'&&Date.parse(i.startIso)>=now).length},{label:'Awaiting feedback',n:pending.length},{label:'Completed',n:rows.filter(i=>i.status==='COMPLETED').length},{label:'Cancelled',n:rows.filter(i=>i.status==='CANCELLED').length}].map(c=><section key={c.label} className="hx-card p-4"><p className="text-sm text-slate-500">{c.label}</p><p className="mt-2 text-2xl font-semibold">{d.data?c.n:'—'}</p></section>)}</div>
 <div className="grid items-start gap-4 2xl:grid-cols-[minmax(0,1fr)_280px]"><section className="hx-card min-w-0 p-4"><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Interview calendar</h3><div className="flex items-center gap-2"><button className="hx-secondary" aria-label="Previous week" onClick={()=>setOffset(o=>o-1)}><ChevronLeft size={16}/></button><span className="text-xs">{label(days[0])} – {label(days[6])}</span><button className="hx-secondary" aria-label="Next week" onClick={()=>setOffset(o=>o+1)}><ChevronRight size={16}/></button><button className="hx-secondary" onClick={()=>setOffset(0)}>This week</button></div></div>
 <div className="overflow-x-auto"><div className="grid min-w-[665px] grid-cols-7 divide-x divide-slate-200 rounded-lg border border-slate-200">{days.map(ms=>{const k=dayKey(ms),events=rows.filter(i=>i.status!=='CANCELLED'&&Number.isFinite(Date.parse(i.startIso))&&dayKey(Date.parse(i.startIso))===k).sort((a,b)=>a.startIso.localeCompare(b.startIso));return <div key={k} className="min-h-[240px] min-w-0"><div className={`border-b border-slate-200 p-2 text-center text-xs font-semibold ${k===today?'hx-nav-active':'bg-slate-50'}`}>{label(ms)}<p className="text-slate-500 font-normal">{events.length} interviews</p></div><div className="space-y-2 p-1.5">{events.map(i=><button key={i.id} type="button" aria-pressed={selected===i.id} onClick={()=>setSelected(i.id)} className={`w-full rounded-md border-l-2 border-[#4c3eb0] bg-[#f1effc] p-2 text-left text-xs ${selected===i.id?'ring-1 ring-[#4c3eb0]':''}`}><span className="block text-[#3f3393]">{time(i.startIso)}</span><b className="block break-words">{i.candidateName}</b><span className="block break-words text-slate-600">{i.round}</span></button>)}</div></div>})}</div></div></section>
 <aside className="space-y-3"><section className="hx-card p-4"><h3 className="font-semibold">Pending feedback ({pending.length})</h3>{pending.length?pending.slice(0,6).map(i=><button key={i.id} className="block w-full border-b border-slate-100 py-3 text-left text-sm" onClick={()=>setSelected(i.id)}>{i.candidateName}<small className="block text-slate-500">{i.round}</small></button>):<p className="mt-3 text-sm text-slate-500">Nothing waiting.</p>}</section><section className="hx-card p-4"><h3 className="font-semibold">Interview details</h3>{chosen?<div className="mt-3 space-y-2 text-sm"><b>{chosen.candidateName}</b><p>{chosen.positionTitle} · {chosen.round}</p><p>{label(Date.parse(chosen.startIso))} · {time(chosen.startIso)}</p><p>{chosen.status}</p><button className="hx-secondary" onClick={()=>document.getElementById('hiring-interview-list')?.scrollIntoView({block:'start'})}>Manage below</button></div>:<p className="mt-3 text-sm text-slate-500">Select an interview.</p>}</section></aside></div>
 <section id="hiring-interview-list" className="hx-card p-4"><h3 className="mb-4 font-semibold">All interviews & scorecards</h3><InterviewsTab onChanged={d.reload}/></section>
 </div>;
};
export const HiringInterviewsWorkspace:React.FC<React.ComponentProps<typeof Body>>=p=><ToastProvider><Body {...p}/></ToastProvider>;
