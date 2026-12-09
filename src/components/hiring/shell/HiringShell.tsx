import React from 'react';
import { hiringTabs, tabOfModule, type HiringAccess, type HiringModuleId, type HiringTabKey } from './hiringNav';
import { Segmented } from './Segmented';
import './hiring.css';

const descriptions: Record<HiringTabKey,string> = {home:'See what needs your attention today.',jobs:'Manage hiring requests, approvals and open positions.',candidates:'Track candidates from application to joining.',interviews:'Manage interview schedules and feedback.',onboarding:'Prepare new joiners for their first day.',automation:'Configure recruitment rules and workflows.'};
export const HiringShell: React.FC<{active:string;access:HiringAccess;onNavigate:(m:HiringModuleId)=>void;children:React.ReactNode}> = ({active,access,onNavigate,children}) => {
  const tabs=hiringTabs(access);
  const current=active==='talent-acquisition'?'talent-acquisition-overview':active;
  const selected=tabOfModule(active);
  const tab=tabs.find(t=>t.key===selected);
  return <div className="hx hx-workspace flex min-h-full w-full min-w-0 flex-1 flex-col">
    <main className="flex min-w-0 flex-1 flex-col"><header className="px-4 pb-2 pt-6 sm:px-7"><p className="text-xs text-slate-500">Hiring / {tab?.label||'Overview'}</p><h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">{tab?.label||'Overview'}</h2><p className="mt-1 text-sm text-slate-500">{descriptions[selected]}</p></header>
      {tab&&tab.pages.length>1&&<div className="px-4 pt-3 sm:px-7"><Segmented label={tab.label+' views'} value={current as HiringModuleId} onChange={onNavigate} options={tab.pages.map(p=>({value:p.module,label:p.label}))}/></div>}
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </main>
  </div>;
};