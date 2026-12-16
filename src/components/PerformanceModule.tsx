import React, { useEffect, useState } from 'react';
import { User } from '../types';
import { hasAnyPerm } from '../../shared/permissions';
import { ToastProvider } from './leave/ui';
import { useLoad } from './common/loadUi';
import { GoCtx, perf, perfGroup, perfNav, perfNavItems, type Go, type PerfSection } from './perf/kit';
import { Summary } from './perf/Summary';
import { GoalDetail, Goals } from './perf/Goals';
import { Feedback } from './perf/Feedback';
import { OneOnOne } from './perf/OneOnOne';
import { ReviewForm, Reviews } from './perf/Reviews';
import { Pips } from './perf/Pips';
import { Cycles } from './perf/Cycles';
import { Calibration } from './perf/Calibration';
import { Increments } from './perf/Increments';
import { ActionCentre, IntelligenceSettings } from './perf/Intelligence';

/**
 * Performance (Keka-style): goals → check-ins → feedback and 1:1s → review cycle → calibration → increment or PIP.
 * Server: api/_lib/perfApi.ts (/api/pm/perf-*). The earlier module is kept, unused, in PerformanceModuleLegacy.tsx.
 */
export const PerformanceModule: React.FC<{ currentUser: User; users: User[] }> = ({ currentUser }) => {
  const hr = !!currentUser.isCompanyAdmin || hasAnyPerm(currentUser.perms, ['pm.manage']);
  const approver = !!currentUser.isCompanyAdmin || hasAnyPerm(currentUser.perms, ['pm.approve']);
  const home = useLoad(() => perf.get('home'), []);
  const flags = home.data?.flags || { isHr: hr, isApprover: approver, isManager: false, isBp: false };
  const items = perfNavItems(flags, home.data?.todo?.length || 0);
  const { section: chosen } = perfNav.useNav();
  const itemsKey = items.map((i) => `${i.key}${i.badge || ''}`).join(',');
  useEffect(() => { perfNav.publish(items); }, [itemsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => perfNav.publish([]), []);
  const section = perfNav.resolve(perfGroup(chosen), items) as PerfSection;
  const [sub,setSub] = useState<Partial<Record<PerfSection,PerfSection>>>(()=>({[perfGroup(chosen)]:chosen as PerfSection}));
  const options: Partial<Record<PerfSection,{key:PerfSection;label:string}[]>> = {
    goals:[{key:'goals',label:'Goals & KPIs'},{key:'feedback',label:'Feedback'},{key:'meetings',label:'1:1 meetings'}],
    reviews:[{key:'reviews',label:'Reviews'},{key:'pips',label:'Improvement plans'},...(flags.isHr||flags.isApprover||flags.isBp?[{key:'calibration' as const,label:'Calibration'}]:[]),...(flags.isHr||flags.isApprover||flags.isManager||flags.isBp?[{key:'increments' as const,label:'Increments'}]:[])],
    settings:[{key:'settings',label:'Performance mode'},{key:'cycles',label:'Review cycles'}],
  };
  const tabs=options[section]||[];
  const child=tabs.some(t=>t.key===sub[section])?sub[section]:section;
  useEffect(()=>{const group=perfGroup(chosen);if(chosen!==group&&items.some(i=>i.key===group)){setSub(s=>({...s,[group]:chosen as PerfSection}));perfNav.setSection(group);}},[chosen,itemsKey]);

  // A goal or a review opens on top of the current section; picking a section closes it.
  const [open, setOpen] = useState<{ kind: 'goal' | 'review'; id: string } | null>(null);
  useEffect(() => { setOpen(null); if (section === 'summary') home.reload(); }, [section]); // eslint-disable-line react-hooks/exhaustive-deps
  const go: Go = {
    goal: (id) => setOpen({ kind: 'goal', id }),
    review: (id) => setOpen({ kind: 'review', id }),
    section: (s) => { setOpen(null); const group=perfGroup(s);setSub(v=>({...v,[group]:s}));perfNav.setSection(group); },
    back: () => { setOpen(null); if (section === 'summary') home.reload(); },
  };

  const body = () => {
    if (open?.kind === 'goal') return <GoalDetail id={open.id} />;
    if (open?.kind === 'review') return <ReviewForm id={open.id} />;
    switch (child) {
      case 'summary': return <Summary data={home.data} error={home.error} loading={home.loading} />;
      case 'goals': return <Goals />;
      case 'team': return <div className="space-y-5"><ActionCentre team/><Goals initialScope="team"/></div>;
      case 'settings': return <IntelligenceSettings canManage={flags.isHr}/>;
      case 'feedback': return <Feedback />;
      case 'meetings': return <OneOnOne />;
      case 'reviews': return <Reviews />;
      case 'pips': return <Pips />;
      case 'cycles': return <Cycles />;
      case 'calibration': return <Calibration />;
      case 'increments': return <Increments />;
      default: return null;
    }
  };
  return (
    <ToastProvider>
      <GoCtx.Provider value={go}>
        <div className="flex-1 overflow-auto p-4 md:p-6 max-w-7xl w-full mx-auto">
          {!open && tabs.length>0 && <div className="flex gap-2 overflow-x-auto border-b border-slate-200 mb-5">{tabs.map(t=><button key={t.key} type="button" aria-current={child===t.key?'page':undefined} onClick={()=>setSub(v=>({...v,[section]:t.key}))} className={'px-3 py-2 whitespace-nowrap text-sm font-semibold border-b-2 '+(child===t.key?'border-violet-600 text-violet-700':'border-transparent text-slate-600')}>{t.label}</button>)}</div>}
          {body()}</div>
      </GoCtx.Provider>
    </ToastProvider>
  );
};
