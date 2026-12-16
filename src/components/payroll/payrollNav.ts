import { Banknote, ShieldCheck, ClipboardList, DoorOpen, FileCheck, FileText, HandCoins, PlayCircle, Receipt, Percent, Settings, TrendingUp, Inbox, Landmark, Wallet, MessageSquare, ListChecks, Workflow } from 'lucide-react';
import { createModuleNav, NavItem } from '../moduleNav';

// Temporary UI visibility switch. Backend payroll workflows remain enabled.
export const SHOW_PAYROLL_AUTOMATIONS = false;

export const PAYROLL_SECTIONS = ['payslips', 'salaryHistory', 'claims', 'tax', 'queries', 'queryInbox', 'governance', 'monthly', 'automation', 'analytics', 'run', 'inputs', 'adjustments', 'salaries', 'revisions', 'historical', 'approvals', 'settlements', 'taxadmin', 'statutory', 'payments', 'controls', 'setup'] as const;
export type PayrollSection = (typeof PAYROLL_SECTIONS)[number];

export const payrollNav = createModuleNav('amaavigo_payroll_tab', [...PAYROLL_SECTIONS], 'payslips', {
  payslips: FileText, salaryHistory: Wallet, claims: Receipt, tax: Percent, queries: MessageSquare, queryInbox: Inbox, governance: ShieldCheck, monthly: ListChecks, automation: Workflow, analytics: TrendingUp, run: PlayCircle, inputs: ClipboardList, adjustments: HandCoins,
  salaries: Wallet, revisions: TrendingUp, historical: ClipboardList, approvals: Inbox, settlements: DoorOpen, taxadmin: FileCheck, statutory: Landmark, payments: Banknote, controls: ShieldCheck, setup: Settings,
});

/** Which sections this person gets. `me` is the response of payrollService.me(). */
export function payrollNavItems(me: any | null): NavItem[] {
  if (!me) return [];
  const all: (NavItem & { show: boolean })[] = [
    { key: 'payslips', label: 'My payslips', group: 'My pay', show: true },
    { key: 'salaryHistory', label: 'Salary history', group: 'My pay', show: true },
    { key: 'claims', label: 'My claims', group: 'My pay', show: true },
    { key: 'tax', label: 'My tax', group: 'My pay', show: true },
    { key: 'queries', label: 'My payroll queries', group: 'My pay', show: true },
    { key: 'queryInbox', label: 'Payroll query inbox', group: 'Employee support', show: !!me.canManageQueries },
    { key: 'governance', label: 'Payroll overview & governance', group: 'Review and reporting', show: !!me.canView },
    { key: 'monthly', label: 'Monthly payroll', group: 'Monthly processing', show: !!me.canView },
    { key: 'automation', label: 'Payroll automations', group: 'Review and reporting', show: SHOW_PAYROLL_AUTOMATIONS && !!me.canView },
    { key: 'analytics', label: 'Payroll analytics', group: 'Review and reporting', show: !!me.canViewAnalytics },
    { key: 'run', label: 'Payroll run', group: 'Monthly processing', show: !!me.canView },
    { key: 'inputs', label: 'Attendance inputs', group: 'Monthly processing', show: !!me.canView },
    { key: 'adjustments', label: 'Adjustments & loans', group: 'Monthly processing', show: !!me.canView },
    { key: 'salaries', label: 'Salaries', group: 'Compensation', show: !!me.canView },
    { key: 'revisions', label: 'Revisions', group: 'Compensation', show: !!me.canView },
    { key: 'historical', label: 'Historical corrections', group: 'Compensation', show: !!me.canView },
    { key: 'approvals', label: 'Claim approvals', group: 'Employee support', show: !!(me.canView || me.isManager) },
    { key: 'settlements', label: 'Full & final', group: 'Compensation', show: !!me.canView },
    { key: 'taxadmin', label: 'Tax declarations', group: 'Compliance and payments', show: !!me.canView },
    { key: 'statutory', label: 'Statutory filings', group: 'Compliance and payments', show: !!me.canView },
    { key: 'payments', label: 'Bank payments', group: 'Compliance and payments', show: !!me.canView },
    { key: 'controls', label: 'Controls & cost centres', group: 'Configuration', show: !!me.canView },
    { key: 'setup', label: 'Setup', group: 'Configuration', show: !!me.canView },
  ];
  // the menu starts a new heading each time the group changes, so each group's items are kept together
  const groups = ['My pay', 'Review and reporting', 'Monthly processing', 'Compensation', 'Employee support', 'Compliance and payments', 'Configuration'];
  return all.filter((i) => i.show).sort((a, b) => groups.indexOf(a.group!) - groups.indexOf(b.group!)).map(({ show: _s, ...i }) => i);
}
