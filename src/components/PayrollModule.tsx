import React, { useCallback, useEffect, useState } from 'react';
import { User } from '../types';
import { payrollService } from '../services/payrollService';
import { Notice } from './leave/ui';
import { AdjustmentsTab } from './payroll/AdjustmentsTab';
import { ClaimApprovals, MyClaims } from './payroll/ClaimsTab';
import { RevisionsTab } from './payroll/RevisionsTab';
import { SettlementsTab } from './payroll/SettlementsTab';
import { MyTax, TaxAdmin } from './payroll/TaxTab';
import { HistoricalPayroll } from './payroll/HistoricalPayroll';
import { InputsTab } from './payroll/InputsTab';
import { MySalaryHistory } from './payroll/MySalaryHistory';
import { MyPayslips } from './payroll/MyPayslips';
import { QueriesTab } from './payroll/QueriesTab';
import { PayrollSetup } from './payroll/PayrollSetup';
import { GovernanceTab } from './payroll/GovernanceTab';
import { PayrollAutomation } from './payroll/PayrollAutomation';
import { PayrollAnalytics } from './payroll/PayrollAnalytics';
import { MonthlyPayroll } from './payroll/MonthlyPayroll';
import { RunTab } from './payroll/RunTab';
import { StatutoryTab } from './payroll/StatutoryTab';
import { PaymentsTab } from './payroll/PaymentsTab';
import { ControlsTab } from './payroll/ControlsTab';
import { Salaries } from './payroll/Salaries';
import { ModuleSubNav } from './moduleNav';
import { payrollNav, payrollNavItems } from './payroll/payrollNav';

/** Screens that draw their own page title. */
const OWN_HEAD: string[] = ['payslips', 'claims', 'tax', 'approvals', 'monthly'];

/**
 * Payroll for every role: everyone sees their payslips; people with payroll access get the rest.
 * The section menu is shown in the app sidebar under "Payroll". Screens without a sidebar (the employee portal)
 * pass `inlineNav` to show the same menu as pills at the top of the page.
 */
export const PayrollModule: React.FC<{ currentUser: User; inlineNav?: boolean }> = ({ inlineNav }) => {
  const [me, setMe] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { section, items } = payrollNav.useNav();

  const reload = useCallback(() => payrollService.me().then((r) => { setMe(r); setError(null); }).catch((e) => setError(e.message)), []);
  useEffect(() => { reload(); }, [reload]);

  // Tell the menu (sidebar or pills) which sections this person may open.
  useEffect(() => { payrollNav.publish(payrollNavItems(me)); }, [me]);
  useEffect(() => () => payrollNav.publish([]), []);

  if (error) return <div className="p-6"><Notice tone="error">{error}</Notice></div>;
  if (!me) return <div className="p-6 text-sm text-slate-500">Loading…</div>;

  const navItems = payrollNavItems(me); // same list the menu shows, computed here so the first paint never lags the store
  const active = payrollNav.resolve(section, navItems.length ? navItems : items);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-7xl mx-auto w-full p-4 md:p-6 space-y-4">
        {inlineNav ? (
          <div>
            <h2 className="text-lg font-bold text-slate-900">Payroll</h2>
          </div>
        ) : (
          <div aria-label="You are here">
            {!OWN_HEAD.includes(active) && (
              <>
                <h1 className="text-3xl font-bold tracking-tight text-slate-950">Payroll</h1>
                <p className="mt-1 text-sm text-slate-600">{me.canManage ? 'Manage employee payroll, salary structure and payments.' : me.canView ? 'You can view payroll (read-only).' : 'Your payslips appear here once a month is finalised.'}</p>
              </>
            )}
          </div>
        )}
        {inlineNav && navItems.length > 1 && <ModuleSubNav nav={payrollNav} label="Payroll sections" variant="pills" />}
        {me.canView && !me.configured && !me.canManage && <Notice>Payroll has not been set up yet.</Notice>}
        {active === 'payslips' && <MyPayslips />}
        {active === 'salaryHistory' && <MySalaryHistory />}
        {active === 'claims' && <MyClaims />}
        {active === 'tax' && <MyTax />}
        {active === 'queries' && <QueriesTab key="mine" />}
        {active === 'queryInbox' && <QueriesTab key="queue" queue />}
        {active === 'governance' && <GovernanceTab canManage={me.canManage} />}
        {active === 'monthly' && <MonthlyPayroll canManage={me.canManage} />}
        {active === 'automation' && <PayrollAutomation />}
        {active === 'analytics' && <PayrollAnalytics />}
        {active === 'run' && <RunTab canManage={me.canManage} />}
        {active === 'inputs' && <InputsTab />}
        {active === 'adjustments' && <AdjustmentsTab canManage={me.canManage} />}
        {active === 'salaries' && <Salaries canManage={me.canManage} />}
        {active === 'revisions' && <RevisionsTab canManage={me.canManage} />}
        {active === 'historical' && <HistoricalPayroll canManage={me.canManage} />}
        {active === 'approvals' && <ClaimApprovals canManage={me.canManage} />}
        {active === 'settlements' && <SettlementsTab canManage={me.canManage} />}
        {active === 'taxadmin' && <TaxAdmin canManage={me.canManage} />}
        {active === 'statutory' && <StatutoryTab canManage={me.canManage} />}
        {active === 'payments' && <PaymentsTab canManage={me.canManage} />}
        {active === 'controls' && <ControlsTab canManage={me.canManage} isAdmin={!!me.isCompanyAdmin} />}
        {active === 'setup' && <PayrollSetup canManage={me.canManage} onChanged={reload} />}
      </div>
    </div>
  );
};
