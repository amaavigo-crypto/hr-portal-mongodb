import React from 'react';
import { LayoutDashboard, Briefcase, Users, CalendarDays, UserCheck, Settings2 } from 'lucide-react';
import { hiringTabs, tabOfModule, type HiringAccess, type HiringModuleId, type HiringTabKey } from './hiringNav';
import { Segmented } from './Segmented';
import './hiring.css';

const icons = {home:LayoutDashboard,jobs:Briefcase,candidates:Users,interviews:CalendarDays,onboarding:UserCheck,automation:Settings2};
const descriptions: Record<HiringTabKey,string> = {home:'Track hiring progress, manage your pipeline and take the next action — all in one place.',jobs:'Manage open positions, hiring requests and approvals.',candidates:'Track candidates from application to joining.',interviews:'Manage interview schedules and feedback.',onboarding:'Prepare new joiners for their first day.',automation:'Configure recruitment rules and workflows.'};
export const HiringShell: React.FC<{active:string;access:HiringAccess;onNavigate:(m:HiringModuleId)=>void;children:React.ReactNode}> = ({active,access,onNavigate,children}) => {
  const tabs=hiringTabs(access);
  const current=active==='talent-acquisition'?'talent-acquisition-overview':active;
  const selected=tabOfModule(active);
  const tab=tabs.find(t=>t.key===selected);
  const label=selected==='home' ? current==='talent-acquisition-overview'?'Hiring reports':current==='my-hiring'?'My hiring':'Hiring overview' : tab?.label || 'Hiring';
  return <div className="hx hx-workspace flex min-h-full w-full min-w-0 flex-1 flex-col">
    <div className="hx-topnav sticky top-0 z-20 bg-white">
      <nav aria-label="Hiring sections" className="flex min-w-0 items-stretch overflow-x-auto px-3 sm:px-6">
        {tabs.map(t=>{const Icon=icons[t.key];const on=t.key===selected;return <button key={t.key} type="button" id={`nav-submodule-hiring-${t.key}`} aria-current={on?'page':undefined} onClick={()=>onNavigate(t.pages[0].module)} className={`hx-top-tab ${on?'hx-top-tab-active':''}`}><Icon size={17} aria-hidden/><span>{t.label}</span></button>})}
      </nav>
    </div>
    <div className="flex min-w-0 flex-1 flex-col">
      {current!=='talent-hiring' && <header className="px-4 pb-2 pt-6 sm:px-7"><h1 className="text-2xl font-semibold tracking-tight text-slate-950">{label}</h1><p className="mt-1 text-sm text-slate-500">{descriptions[selected]}</p></header>}
      {current!=='talent-hiring'&&tab&&tab.pages.length>1&&<div className="px-4 pt-3 sm:px-7"><Segmented label={tab.label+' views'} value={current as HiringModuleId} onChange={onNavigate} options={tab.pages.map(p=>({value:p.module,label:p.label}))}/></div>}
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  </div>;
};