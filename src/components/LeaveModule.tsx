import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BarChart3, CalendarCheck, CalendarDays, ClipboardList, Gauge, ScrollText, Settings, Users, Wallet } from 'lucide-react';
import { User } from '../types';
import { hasPerm } from '../../shared/permissions';
import { leaveService } from '../services/leaveService';
import { AttendanceTab, FixDayDrawer } from './leave/AttendanceTab';
import { TeamAttendance } from './leave/TeamAttendance';
import { AttendanceReportsPage } from './leave/AttendanceReportsPage';
import { AttendanceApplicationPage } from './leave/AttendanceApplicationPage';
import { HrPolicies } from './leave/HrPolicies';
import { PageHead } from './leave/kit';
import { RegularizationPage } from './leave/RegularizationPage';
import { ApprovalsTab, TeamCalendar } from './leave/ApprovalsTab';
import { ApplyLeaveDrawer } from './leave/ApplyLeaveDrawer';
import { HrBalances, HrPeople, HrReports, HrRequests } from './leave/HrOps';
import { HrSetup } from './leave/HrSetup';
import { HrAudit, HrDashboard, HrExceptions, HrYearEnd } from './leave/HrGovernance';
import { LeaveSubNav } from './leave/LeaveSubNav';
import { leaveNav, leaveNavItems, LeaveSection, resolveSection, useLeaveNav } from './leave/leaveNav';
import { MyLeave } from './leave/MyLeave';
import { Today } from './leave/Today';
import { Card, EmptyState, Notice, Skeleton, ToastProvider } from './leave/ui';

/** Attendance: people who can see others get the team view first, with a switch to their own. */
const AttendancePage: React.FC<{ me: any; reload: () => void }> = ({ me, reload }) => {
  const seesOthers = !!(me.canManage || me.canReport || me.isManager || me.isDelegate);
  const [view, setView] = useState<'team' | 'mine'>(() => {
    try { const v = localStorage.getItem('amaavigo_attendance_view'); if (v === 'team' || v === 'mine') return v; } catch { /* private mode */ }
    return 'team';
  });
  const choose = (v: 'team' | 'mine') => { setView(v); try { localStorage.setItem('amaavigo_attendance_view', v); } catch { /* private mode */ } };
  if (!seesOthers) return <AttendanceTab me={me} reload={reload} />;
  const switcher = (
    <div className="inline-flex h-11 items-center rounded-xl border border-[#E4E1EE] bg-white p-1 text-[14px] font-semibold" role="group" aria-label="Whose attendance">
      {([['team', 'Team'], ['mine', 'Mine']] as const).map(([k, l]) => (
        <button key={k} type="button" aria-pressed={view === k} onClick={() => choose(k)} className={`h-full rounded-lg px-4 cursor-pointer ${view === k ? 'bg-[#F1ECFE] text-[#6A3DE8]' : 'text-slate-600 hover:text-slate-900'}`}>{l}</button>
      ))}
    </div>
  );
  return view === 'team' ? <TeamAttendance me={me} switcher={switcher} /> : <AttendanceTab me={me} reload={reload} switcher={switcher} />;
};


type Admin = 'policies' | 'overview' | 'requests' | 'people' | 'balances' | 'reports' | 'exceptions' | 'audit' | 'yearend' | 'setup';
const ADMIN_KEY = 'amaavigo_leave_admin_tab';
const readKey = (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const writeKey = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

/**
 * Leave & attendance for every role.
 * Sections: Today · My leave · Attendance · Team calendar · Approvals (managers) · Manage (HR).
 * The section menu is shown in the app sidebar under "Leave & Attendance". Screens without a sidebar (the employee portal)
 * pass `inlineNav` to show the same menu as pills at the top of the page.
 */
export const LeaveModule: React.FC<{ currentUser: User; inlineNav?: boolean }> = (props) => (
  <ToastProvider><LeaveScreens {...props} /></ToastProvider>
);

const LeaveScreens: React.FC<{ currentUser: User; inlineNav?: boolean }> = ({ currentUser, inlineNav }) => {
  const [me, setMe] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { section, items } = useLeaveNav();
  const [admin, setAdminState] = useState<Admin>(() => (readKey(ADMIN_KEY) as Admin) || 'requests');
  const [apply, setApply] = useState<{ open: boolean; typeId?: string }>({ open: false });
  const [fixOpen, setFixOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const setAdmin = (t: Admin) => { setAdminState(t); writeKey(ADMIN_KEY, t); };
  const reload = useCallback(() => leaveService.me().then((r) => { setMe(r); setError(null); }).catch((e) => setError(e.message)), []);
  useEffect(() => { reload(); }, [reload]);
  const bump = () => { setRefreshKey((k) => k + 1); reload(); };

  // Tell the menu (sidebar or pills) which sections this person may open.
  useEffect(() => { leaveNav.publish(leaveNavItems(me)); }, [me]);
  useEffect(() => () => leaveNav.publish([]), []);

  if (error) return <div className="p-6"><Notice tone="error">{error}</Notice></div>;
  if (!me) return <div className="p-6 max-w-5xl mx-auto"><Skeleton rows={5} /></div>;
  if (me.found === false) return <div className="p-6"><Notice tone="error">Your employee record was not found. Ask your administrator.</Notice></div>;

  const ok = me.configured;
  const navItems = leaveNavItems(me); // same list the menu shows, computed here so the first paint never lags the store
  const active: LeaveSection = resolveSection(section, navItems.length ? navItems : items);

  const admins: { key: Admin; label: string; icon: React.FC<{ className?: string }>; show: boolean }[] = [
    { key: 'policies', label: 'Leave Policies', icon: ScrollText, show: me.canManage && ok },
    { key: 'overview', label: 'Overview', icon: Gauge, show: me.canReport && ok },
    { key: 'requests', label: 'All requests', icon: ClipboardList, show: me.canManage && ok },
    { key: 'people', label: 'People', icon: Users, show: me.canManage && ok },
    { key: 'balances', label: 'Balances', icon: Wallet, show: me.canManage && ok },
    { key: 'reports', label: 'Reports', icon: BarChart3, show: me.canReport && ok },
    { key: 'exceptions', label: 'Flags', icon: AlertTriangle, show: me.canReport && ok },
    { key: 'yearend', label: 'Year end', icon: CalendarCheck, show: me.canManage && ok },
    { key: 'audit', label: 'Audit trail', icon: ScrollText, show: me.canManage && ok },
    { key: 'setup', label: 'Settings', icon: Settings, show: me.canManage },
  ];
  const visibleAdmin = admins.filter((t) => t.show);
  const activeAdmin: Admin = !ok && me.canManage ? 'setup' : visibleAdmin.some((t) => t.key === admin) ? admin : (visibleAdmin[0]?.key || 'setup');

  if (!ok && !me.canManage) {
    return (
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        <Card><EmptyState icon={CalendarDays} title="Leave is not set up yet" text="Your HR team has not switched on leave and attendance. Please ask them." /></Card>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50/60">
      <div className="max-w-7xl mx-auto w-full p-3 sm:p-4 md:p-6 space-y-4">
        {inlineNav && <LeaveSubNav variant="pills" />}

        {!ok && me.canManage && <Notice tone="warn">Leave is not set up yet. Pick a template below to start. Everyone else will see the leave screens once you save.</Notice>}

        {active === 'today' && <Today me={me} reload={reload} refreshKey={refreshKey} onApply={(typeId) => setApply({ open: true, typeId })} onOpen={(t) => leaveNav.setSection(t as LeaveSection)} />}
        {active === 'my' && <MyLeave me={me} reload={reload} refreshKey={refreshKey} onApply={(typeId) => setApply({ open: true, typeId })} />}
        {active === 'attendance' && <AttendancePage me={me} reload={reload} />}
        {active === 'regularization' && <RegularizationPage me={me} onChanged={reload} />}
        {active === 'application' && <AttendanceApplicationPage me={me} onChanged={reload} />}
        {active === 'reports' && <AttendanceReportsPage me={me} />}
        {active === 'team' && <TeamCalendar />}
        {active === 'approvals' && <ApprovalsTab reload={reload} />}
        {active === 'manage' && (
          <div className="space-y-5">
            <PageHead title="Manage" subtitle="Manage leave policies, rules and settings." />
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-slate-200" role="tablist">
              {visibleAdmin.map(({ key, label }) => (
                <button key={key} role="tab" aria-selected={activeAdmin === key} onClick={() => setAdmin(key)}
                  className={`-mb-px border-b-2 px-1 pb-3 text-sm font-semibold cursor-pointer ${activeAdmin === key ? 'border-violet-600 text-violet-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
                  {label}
                </button>
              ))}
            </div>
            {activeAdmin === 'policies' && <HrPolicies onEdit={() => setAdmin('setup')} />}
            {activeAdmin === 'overview' && <HrDashboard />}
            {activeAdmin === 'exceptions' && <HrExceptions />}
            {activeAdmin === 'yearend' && <HrYearEnd onChanged={reload} />}
            {activeAdmin === 'audit' && <HrAudit />}
            {activeAdmin === 'setup' && <HrSetup onChanged={reload} />}
            {activeAdmin === 'people' && <HrPeople currentUser={currentUser} canAddPeople={hasPerm(currentUser.perms, 'users.manage')} />}
            {activeAdmin === 'balances' && <HrBalances />}
            {activeAdmin === 'requests' && <HrRequests me={me} />}
            {activeAdmin === 'reports' && <HrReports canManage={me.canManage} />}
          </div>
        )}
      </div>

      {ok && (
        <>
          <ApplyLeaveDrawer key={apply.typeId || 'any'} me={me} open={apply.open} initialType={apply.typeId} onClose={() => setApply({ open: false })} onSent={bump} />
          <FixDayDrawer me={me} day={null} open={fixOpen} onClose={() => setFixOpen(false)} onSent={bump} />
        </>
      )}
    </div>
  );
};
