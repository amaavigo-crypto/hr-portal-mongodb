import React, { useEffect, useState } from 'react';
import { User } from '../types';
import { hasAnyPerm } from '../../shared/permissions';
import { pmService } from '../services/pmService';
import { pmHrNav, pmNav, pmNavItems, type HrTab, type Section } from './pm/pmNav';
import { Home, type Go } from './pm/Home';
import { Mine } from './pm/Mine';
import { Team, TargetsScreen } from './pm/Team';
import { ReviewScreen } from './pm/ReviewScreen';
import { SopCheckScreen } from './pm/SopCheck';
import { Setup } from './pm/Setup';
import { Exceptions, Plans, Reports, Reviews } from './pm/Hr';
import { Tabs } from './pm/common';
import { ToastProvider } from './leave/ui';

/**
 * LEGACY (hidden since Dec 2026): the earlier KRA/KPI + SOP performance module. Its data (pm* collections) is kept; the app now
 * opens the Keka-style module in PerformanceModule.tsx. Kept so it can be brought back without loss.
 * Performance Management.
 * Everyone lands on "To do". "Me" is your own goals and reviews, "Team" is for managers, "HR" holds setup, targets, reviews and reports.
 */
export const PerformanceModuleLegacy: React.FC<{ currentUser: User; users: User[] }> = ({ currentUser }) => {
  const admin = !!currentUser.isCompanyAdmin;
  const hr = admin || hasAnyPerm(currentUser.perms, ['pm.manage']);
  const approver = admin || hasAnyPerm(currentUser.perms, ['pm.approve']);
  const [flags, setFlags] = useState<{ manager: boolean; reports: boolean; todo: number }>({ manager: false, reports: false, todo: 0 });
  useEffect(() => {
    pmService.get('home').then((h) => setFlags({
      // Probation reviews and SOP checks also live under Team.
      manager: !!h.isManager || (h.todo || []).some((t: any) => t.who === 'team'),
      reports: !!h.canReports, todo: (h.todo || []).length,
    })).catch(() => {});
  }, []);
  const reports = flags.reports || hasAnyPerm(currentUser.perms, ['pm.view']);
  const items = pmNavItems({ hr, approver, manager: flags.manager, reports }, flags.todo);
  const { section: chosen } = pmNav.useNav();
  const itemsKey = items.map((i) => `${i.key}${i.badge || ''}`).join(',');
  useEffect(() => { pmNav.publish(items); }, [itemsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => pmNav.publish([]), []);
  const section = pmNav.resolve(chosen, items) as Section;

  const hrTabs: { key: HrTab; label: string }[] = [
    { key: 'setup', label: 'Setup' },
    ...(hr ? [{ key: 'plans' as const, label: 'Targets' }] : []),
    { key: 'reviews', label: 'Reviews & compare' },
    { key: 'exceptions', label: 'Needs attention' },
    ...(reports || hr || approver ? [{ key: 'reports' as const, label: 'Reports' }] : []),
  ];
  const { section: hrChosen } = pmHrNav.useNav();
  const hrTab = (hrTabs.some((t) => t.key === hrChosen) ? hrChosen : 'reviews') as HrTab;

  // A review, targets form or SOP check opens on top of the current section; picking a section closes it.
  const [open, setOpen] = useState<{ kind: 'review' | 'targets' | 'sopcheck'; id: string } | null>(null);
  useEffect(() => { setOpen(null); }, [section, hrTab]);
  const go: Go = { review: (id) => setOpen({ kind: 'review', id }), targets: (id) => setOpen({ kind: 'targets', id }), sopcheck: (id) => setOpen({ kind: 'sopcheck', id }) };
  const back = () => setOpen(null);

  const body = () => {
    if (open?.kind === 'review') return <ReviewScreen id={open.id} back={back} />;
    if (open?.kind === 'targets') return <TargetsScreen id={open.id} back={back} />;
    if (open?.kind === 'sopcheck') return <SopCheckScreen id={open.id} back={back} />;
    switch (section) {
      case 'home': return <Home go={go} />;
      case 'mine': return <Mine openReview={go.review} />;
      case 'team': return <Team go={go} />;
      case 'reports': return <Reports hr={false} />;
      case 'hr': return (
        <>
          <Tabs value={hrTab} onChange={(k) => pmHrNav.setSection(k)} items={hrTabs} />
          {hrTab === 'setup' && <Setup />}
          {hrTab === 'plans' && <Plans go={go} />}
          {hrTab === 'reviews' && <Reviews go={go} hr={hr} approver={approver} />}
          {hrTab === 'exceptions' && <Exceptions hr={hr} approver={approver} />}
          {hrTab === 'reports' && <Reports hr={hr} />}
        </>
      );
      default: return null;
    }
  };
  return (
    <ToastProvider>
      <div className="flex-1 overflow-auto p-4 md:p-6 max-w-6xl w-full mx-auto">{body()}</div>
    </ToastProvider>
  );
};
