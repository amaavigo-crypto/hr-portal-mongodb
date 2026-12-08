import React, { useEffect, useState } from 'react';
import { User } from '../types';
import { hasAnyPerm } from '../../shared/permissions';
import { ToastProvider } from './leave/ui';
import { useLoad } from './common/loadUi';
import { GoCtx, perf, perfNav, perfNavItems, type Go, type PerfSection } from './perf/kit';
import { Summary } from './perf/Summary';
import { GoalDetail, Goals } from './perf/Goals';
import { Feedback } from './perf/Feedback';
import { OneOnOne } from './perf/OneOnOne';
import { ReviewForm, Reviews } from './perf/Reviews';
import { Pips } from './perf/Pips';
import { Cycles } from './perf/Cycles';
import { Calibration } from './perf/Calibration';
import { Increments } from './perf/Increments';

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
  const section = perfNav.resolve(chosen, items) as PerfSection;

  // A goal or a review opens on top of the current section; picking a section closes it.
  const [open, setOpen] = useState<{ kind: 'goal' | 'review'; id: string } | null>(null);
  useEffect(() => { setOpen(null); if (section === 'summary') home.reload(); }, [section]); // eslint-disable-line react-hooks/exhaustive-deps
  const go: Go = {
    goal: (id) => setOpen({ kind: 'goal', id }),
    review: (id) => setOpen({ kind: 'review', id }),
    section: (s) => { setOpen(null); perfNav.setSection(s); },
    back: () => { setOpen(null); if (section === 'summary') home.reload(); },
  };

  const body = () => {
    if (open?.kind === 'goal') return <GoalDetail id={open.id} />;
    if (open?.kind === 'review') return <ReviewForm id={open.id} />;
    switch (section) {
      case 'summary': return <Summary data={home.data} error={home.error} loading={home.loading} />;
      case 'goals': return <Goals />;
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
        <div className="flex-1 overflow-auto p-4 md:p-6 max-w-7xl w-full mx-auto">{body()}</div>
      </GoCtx.Provider>
    </ToastProvider>
  );
};
