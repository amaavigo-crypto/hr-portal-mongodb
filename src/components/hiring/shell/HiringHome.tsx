import React, { useEffect, useState } from 'react';
import { ArrowRight, Briefcase, Users, CalendarDays, FileCheck, Plus, Clock, Funnel, Search, CheckCircle2, ChevronRight, AlertCircle, ClipboardList, Download, RefreshCw, UserCheck } from 'lucide-react';
import { User, Requisition } from '../../../types';
import { subscribeToRequisitions } from '../../../services/requisitionService';
import { pipelineService } from '../../../services/pipelineService';
import { offerService, dashService } from '../../../services/hiringExtraService';
import { flowService } from '../../../services/flowService';
import { can, needsMyAction, STATUS_LABEL } from '../../../utils/requisitionPermissions';
import { useLoad } from '../../common/loadUi';
import { ToastProvider } from '../../leave/ui';
import { FlowTasks } from '../../hiringflow/FlowTasks';
import { flowNav } from '../../hiringflow/flowNav';
import { stageOfRow, STAGES } from '../PipelineBoard';
import { upcomingInterviews, awaitingMyFeedback, queueHiringJobIntent } from './homeData';
import type { HiringAccess, HiringModuleId } from './hiringNav';

const at = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const initials=(s:string)=>String(s||'?').trim().split(/\s+/).slice(0,2).map(x=>x.charAt(0).toUpperCase()).join('');
/** Where a task's "Open ..." button lands. */
export const TAB_KEY = 'amaavigo_hiring_open_tab';
const StageIcons=[FileCheck,Search,Users,ClipboardList,CheckCircle2];
const dash='—';

const Stat:React.FC<{label:string;value:React.ReactNode;hint:string;icon:React.ComponentType<{size?:number}>;onClick:()=>void}>=({label,value,hint,icon:Icon,onClick})=><button type="button" onClick={onClick} className="hx-card hx-stat flex min-w-0 items-center gap-3 p-4 text-left"><span className="hx-icon !h-11 !w-11"><Icon size={22}/></span><span className="min-w-0 flex-1"><span className="block text-xs font-semibold text-slate-700">{label}</span><span className="mt-1 block text-[26px] leading-8 font-bold tracking-tight tabular-nums text-slate-950">{value}</span><span className="mt-0.5 block text-[11px] leading-4 text-slate-500">{hint}</span></span></button>;

const Heading:React.FC<{title:string;subtitle:string;icon:React.ComponentType<{size?:number}>;action?:React.ReactNode}>=({title,subtitle,icon:Icon,action})=><div className="mb-4 flex flex-wrap items-start justify-between gap-2"><div className="flex min-w-0 items-start gap-2.5"><span className="mt-0.5 text-[#6533cc]"><Icon size={21}/></span><div><h2 className="text-base font-semibold text-slate-950">{title}</h2><p className="mt-0.5 text-xs text-slate-500">{subtitle}</p></div></div>{action}</div>;
const TextLink:React.FC<{children:React.ReactNode;onClick:()=>void}>=({children,onClick})=><button type="button" className="hx-link" onClick={onClick}>{children}<ArrowRight size={14}/></button>;
const Attention:React.FC<{title:string;subtitle:string;count:number|string;icon:React.ComponentType<{size?:number}>;tone?:'amber'|'rose'|'purple';onClick:()=>void}>=({title,subtitle,count,icon:Icon,tone='purple',onClick})=><button type="button" onClick={onClick} className="hx-attention flex w-full items-center gap-3 border-b border-slate-100 py-3 text-left last:border-0"><span className={`hx-icon !h-9 !w-9 ${tone==='amber'?'!bg-amber-50 !text-amber-700':tone==='rose'?'!bg-rose-50 !text-rose-700':''}`}><Icon size={18}/></span><span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold text-slate-900">{title}</span><span className="block text-xs text-slate-500">{subtitle}</span></span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${tone==='amber'?'bg-amber-50 text-amber-800':tone==='rose'?'bg-rose-50 text-rose-700':'bg-[#efebfc] text-[#6533cc]'}`}>{count}</span><ChevronRight size={15} aria-hidden className="shrink-0 text-slate-400"/></button>;

const HomeBody:React.FC<{currentUser:User;access:HiringAccess;onNavigate:(m:HiringModuleId)=>void}>=({currentUser,access,onNavigate})=>{
  const founderish=!!currentUser.isCompanyAdmin||(currentUser.perms||[]).includes('req.founder_decide');
  const [reqs,setReqs]=useState<Requisition[]|null>(null);
  const [period,setPeriod]=useState(0);
  const seeJobs=access.talent||access.canRequest;
  useEffect(()=>{if(!seeJobs)return;try{return subscribeToRequisitions(setReqs);}catch{return;}},[seeJobs]);
  const board=useLoad(()=>access.talent?pipelineService.board():Promise.resolve(null),[access.talent]);
  const interviews=useLoad(()=>pipelineService.interviews(),[]);
  const flow=useLoad(()=>access.manageFlows?flowService.state():Promise.resolve(null),[access.manageFlows]);
  const offers=useLoad(()=>access.talent?offerService.list():Promise.resolve(null),[access.talent]);
  const metrics=useLoad(()=>access.talent?dashService.dashboard():Promise.resolve(null),[access.talent]);
  const openTab=(tab:string)=>{
    // Keep legacy task and candidate deep links, but route the interview workspace directly.
    if(tab==='interviews'){onNavigate(access.talent?'talent-acquisition-interviews':'my-hiring');return;}
    try{sessionStorage.setItem(TAB_KEY,tab);}catch{/* no storage */}
    if(!access.talent)onNavigate('my-hiring');
    else onNavigate(tab==='joining'?'talent-acquisition-onboarding':'talent-acquisition-pipeline');
  };
  const openJobs=()=>onNavigate('talent-acquisition-requisitions');
  const openJob=(r:Requisition)=>{queueHiringJobIntent({kind:'open',id:r.id});openJobs();};
  const createJob=()=>{queueHiringJobIntent({kind:'create'});openJobs();};
  const reviewJobs=()=>{queueHiringJobIntent({kind:'review'});openJobs();};
  const visible=(reqs||[]).filter(r=>can(currentUser,'view',r));
  const jobs=visible.filter(r=>r.status==='JOB_OPEN').sort((a,b)=>String(b.updatedAt||b.createdAt).localeCompare(String(a.updatedAt||a.createdAt)));
  const myReqs=visible.filter(r=>needsMyAction(currentUser,r));
  const rows:any[]|null=board.data?.rows||null;
  const active=rows?rows.filter(r=>{const s=stageOfRow(r);return s!==null&&s<4;}).length:null;
  const now=Date.now();
  const periodRows=rows?.filter(r=>!period||(Number.isFinite(Date.parse(r.createdAt))&&Date.parse(r.createdAt)>=now-period*86400000&&Date.parse(r.createdAt)<=now))||[];
  const inStage=(i:number)=>periodRows.filter(r=>stageOfRow(r)===i).length;
  const items:any[]=interviews.data?.items||[];
  const upcoming=upcomingInterviews(items,now);
  const mine=awaitingMyFeedback(items,now);
  const pending=interviews.data?.manager?items.filter(i=>i.status!=='CANCELLED'&&Date.parse(i.startIso)<=now&&((i.pending||[]).length>0||(i.iAmOnPanel&&!i.iSubmitted))):mine;
  const pendingOffers=offers.data?.items?offers.data.items.filter((o:any)=>o.status==='PENDING_FOUNDER').length:null;
  const avg=metrics.data?.dashboard?.timeToHire?.averageDays;
  const stuck=flow.data?.counts?.STUCK||0;
  // One list of what needs this person now, most urgent first.
  type Work={key:string;title:string;sub:string;tone?:'amber'|'rose';icon:React.ComponentType<{size?:number}>;onClick:()=>void};
  const openInterview=(id:string)=>{try{sessionStorage.setItem('amaavigo_open_interview',id);}catch{/* the list still opens */}openTab('interviews');};
  const todayEnd=new Date();todayEnd.setHours(23,59,59,999);
  const work:Work[]=[
    ...(access.manageFlows&&stuck>0?[{key:'stuck',title:`${stuck} applicant${stuck===1?'':'s'} stuck in the hiring flow`,sub:'Fix or remove them',tone:'rose' as const,icon:AlertCircle,onClick:()=>{flowNav.setSection('runs');onNavigate('hiring-automation');}}]:[]),
    ...mine.map(i=>({key:`fb-${i.id}`,title:`Give feedback: ${i.candidateName}`,sub:`${i.round} · ${at(i.startIso)}`,tone:'amber' as const,icon:ClipboardList,onClick:()=>openInterview(i.id)})),
    ...(founderish?(offers.data?.items||[]).filter((o:any)=>o.status==='PENDING_FOUNDER').map((o:any)=>({key:`of-${o.id}`,title:`Approve offer: ${o.candidateName}`,sub:o.designation||'Offer',tone:'amber' as const,icon:FileCheck,onClick:()=>openTab('offers')})):[]),
    ...myReqs.map(r=>({key:`rq-${r.id}`,title:`Hiring request: ${r.positionTitle}`,sub:STATUS_LABEL[r.status]||r.status,icon:Briefcase,onClick:()=>openJob(r)})),
    ...upcoming.filter(i=>Date.parse(i.startIso)<=todayEnd.getTime()&&(i.iAmOnPanel||interviews.data?.manager)).map(i=>({key:`iv-${i.id}`,title:`Interview today: ${i.candidateName}`,sub:`${i.round} · ${at(i.startIso)}`,icon:CalendarDays,onClick:()=>openInterview(i.id)})),
    ...(interviews.data?.manager?pending.filter(i=>!mine.some(m=>m.id===i.id)).slice(0,5).map(i=>({key:`pf-${i.id}`,title:`Feedback missing: ${i.candidateName}`,sub:`${i.round} · panel has not finished`,icon:CalendarDays,onClick:()=>openInterview(i.id)})):[]),
  ];
  const refresh=()=>{void interviews.reload();if(access.talent){void board.reload();void offers.reload();void metrics.reload();}if(access.manageFlows)void flow.reload();};
  const exportJobs=()=>{
    const cell=(v:unknown)=>{let str=String(v??'');if(/^[\s]*[=+@-]/.test(str))str="'"+str;return '"'+str.replace(/"/g,'""')+'"';};
    const lines=[['Job','Department','Openings','Hiring manager','Status'],...jobs.map(r=>[r.positionTitle,r.departmentName,r.vacancies,r.reportingManager?.name||r.requestedBy?.name||'',STATUS_LABEL[r.status]])];
    const url=URL.createObjectURL(new Blob([lines.map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='open-jobs.csv';a.click();URL.revokeObjectURL(url);
  };

  return <div className="hx-dashboard px-4 pb-8 pt-5 sm:px-6">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-[26px] font-bold leading-tight tracking-tight text-slate-950">Hiring Overview</h1><p className="mt-1 text-sm text-slate-500">Track hiring progress, manage your pipeline and take the next best actions.</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="hx-secondary" aria-label="Refresh hiring dashboard" onClick={refresh}><RefreshCw size={15}/></button>
        {seeJobs&&<button type="button" className="hx-secondary disabled:opacity-50" disabled={!jobs.length} onClick={exportJobs}><Download size={16}/> Export</button>}
        {can(currentUser,'create')&&<button type="button" className="hx-primary" onClick={createJob}><Plus size={18}/> Create job</button>}
        {!can(currentUser,'create')&&seeJobs&&<button type="button" className="hx-primary" onClick={openJobs}>View jobs</button>}
        {access.talent&&<button type="button" className="hx-secondary" onClick={()=>onNavigate('talent-acquisition-applications')}><UserCheck size={16}/> Add candidate</button>}
      </div>
    </div>

    <section aria-label="Hiring summary" className="hx-kpis mb-4">
      {seeJobs&&<Stat label="Open jobs" value={reqs?jobs.length:dash} hint="Published jobs" icon={Briefcase} onClick={openJobs}/>}
      {access.talent&&<Stat label="Active candidates" value={active??dash} hint={board.error?'Unavailable':'Across current stages'} icon={Users} onClick={()=>onNavigate('talent-acquisition-pipeline')}/>}
      <Stat label="Interviews this week" value={interviews.data?upcoming.length:dash} hint="Next 7 days" icon={CalendarDays} onClick={()=>openTab('interviews')}/>
      {access.talent&&<Stat label="Offers pending" value={pendingOffers??dash} hint={offers.error?'Unavailable':'Awaiting founder approval'} icon={FileCheck} onClick={()=>openTab('offers')}/>}
      {access.talent&&<Stat label="Time to hire" value={typeof avg==='number'&&Number.isFinite(avg)?<>{avg}<span className="ml-1 text-xs font-medium">days</span></>:dash} hint={metrics.error?'Unavailable':'Average from hiring reports'} icon={Clock} onClick={()=>onNavigate('talent-acquisition-overview')}/>}
    </section>

    <div className={`grid items-stretch gap-4 ${access.talent?'xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]':''}`}>
      {access.talent&&<section className="hx-card min-w-0 p-4">
        <Heading title="Hiring pipeline" subtitle="Candidates at each current stage" icon={Funnel} action={<select aria-label="Application date range" value={period} onChange={e=>setPeriod(Number(e.target.value))} className="hx-select"><option value={0}>All time</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select>}/>
        {board.error?<p className="text-sm text-rose-700" role="alert">{board.error}</p>:<div className="flex items-stretch gap-1.5 overflow-x-auto pb-1">{STAGES.map((name,i)=>{const Icon=StageIcons[i];return <React.Fragment key={name}><button type="button" onClick={()=>onNavigate('talent-acquisition-pipeline')} className={`hx-funnel-stage min-w-[96px] flex-1 rounded-xl p-3 text-center ${i===4?'hx-funnel-joined':''}`}><Icon size={21}/><span className="mt-2 block text-xs font-semibold text-slate-800">{i===4?'Joining / joined':name}</span><span className="mt-1 block text-2xl font-bold tabular-nums text-slate-950">{rows?inStage(i):dash}</span></button>{i<STAGES.length-1&&<ChevronRight className="self-center shrink-0 text-slate-400" size={16}/>}</React.Fragment>})}</div>}
        <div className="mt-3 flex justify-end"><TextLink onClick={()=>onNavigate('talent-acquisition-pipeline')}>View candidates</TextLink></div>
      </section>}
      <section className="hx-card min-w-0 p-4">
        <Heading title="Today & upcoming interviews" subtitle="Scheduled in the next 7 days" icon={CalendarDays} action={<TextLink onClick={()=>openTab('interviews')}>View all</TextLink>}/>
        {interviews.error?<p role="alert" className="text-sm text-rose-700">{interviews.error}</p>:upcoming.length===0?<p className="py-5 text-sm text-slate-500">{interviews.loading?'Loading interviews…':'No upcoming interviews.'}</p>:<div>{upcoming.slice(0,4).map(i=><button key={i.id} type="button" className="hx-attention flex w-full items-center gap-3 border-b border-slate-100 py-2.5 text-left last:border-0" onClick={()=>{try{sessionStorage.setItem('amaavigo_open_interview',i.id);}catch{/* no storage */}openTab('interviews');}}><span className="hx-avatar">{initials(i.candidateName)}</span><span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold text-slate-900">{i.candidateName}</span><span className="block truncate text-xs text-slate-500">{i.positionTitle||i.round}</span></span><span className="text-right text-xs text-slate-600">{at(i.startIso)}</span></button>)}</div>}
      </section>
      {seeJobs&&<section className="hx-card min-w-0 p-4">
        <Heading title="Open jobs" subtitle="Published positions and hiring managers" icon={Briefcase} action={<TextLink onClick={openJobs}>View all jobs</TextLink>}/>
        <div className="overflow-x-auto"><table className="hx-job-table w-full min-w-[450px] text-left text-xs"><thead><tr><th>Role</th><th>Department</th><th>Openings</th><th>Hiring manager</th><th>Next action</th></tr></thead><tbody>{jobs.slice(0,5).map(r=><tr key={r.id}><td><button type="button" className="font-semibold text-[#5928c5] hover:underline text-left" onClick={()=>openJob(r)}>{r.positionTitle}</button></td><td>{r.departmentName||dash}</td><td className="tabular-nums">{r.vacancies}</td><td>{r.reportingManager?.name||r.requestedBy?.name||dash}</td><td><button type="button" className="font-medium text-[#5928c5] hover:underline whitespace-nowrap" onClick={()=>openJob(r)}>View job</button></td></tr>)}</tbody></table></div>
        {!jobs.length&&<p className="py-5 text-center text-sm text-slate-500">{reqs?'No published jobs to show.':'Loading jobs…'}</p>}
      </section>}
      <section className="hx-card min-w-0 p-4">
        <Heading title="My work" subtitle="What is waiting for you, most urgent first" icon={AlertCircle}/>
        {work.length===0?<p className="py-5 text-sm text-slate-500">{interviews.loading||board.loading?'Loading…':'You are all caught up.'}</p>:
          <ul>{work.slice(0,8).map(w=><li key={w.key}><button type="button" onClick={w.onClick} className="hx-attention flex w-full items-center gap-3 border-b border-slate-100 py-2.5 text-left last:border-0">
            <span className={`hx-icon !h-8 !w-8 ${w.tone==='amber'?'!bg-amber-50 !text-amber-700':w.tone==='rose'?'!bg-rose-50 !text-rose-700':''}`}><w.icon size={16}/></span>
            <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold text-slate-900">{w.title}</span><span className="block truncate text-xs text-slate-500">{w.sub}</span></span>
            <ChevronRight size={16} className="shrink-0 text-slate-400"/></button></li>)}</ul>}
        {work.length>8&&<p className="pt-2 text-xs text-slate-500">and {work.length-8} more</p>}
      </section>
    </div>
    <div className="hx-insights mt-4 flex flex-wrap items-center gap-3 rounded-xl p-4"><span className="hx-icon"><ClipboardList size={20}/></span><div className="min-w-0 flex-1"><h3 className="text-sm font-semibold text-slate-950">Hiring insights</h3><p className="text-xs text-slate-600">{access.talent&&rows?`${active??0} active candidates${reqs?' · '+jobs.length+' published jobs':''}. Review outstanding actions to keep things moving.`:'Keep approvals and interview feedback up to date.'}</p></div>{access.talent&&<TextLink onClick={()=>onNavigate('talent-acquisition-overview')}>Hiring reports</TextLink>}<TextLink onClick={()=>onNavigate('my-hiring')}>My referrals & interviews</TextLink></div>
    <section className="hx-card mt-4 p-4"><FlowTasks onOpenTab={openTab} onChanged={()=>{void flow.reload();void board.reload();}}/></section>
  </div>;
};
export const HiringHome:React.FC<React.ComponentProps<typeof HomeBody>>=p=><ToastProvider><HomeBody {...p}/></ToastProvider>;
