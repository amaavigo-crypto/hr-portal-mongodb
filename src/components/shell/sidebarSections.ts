import type { User } from '../../types';
import { hasAnyPerm } from '../../../shared/permissions';
import type { ModuleNav, NavItem } from '../moduleNav';
import { leaveNav, leaveNavItems } from '../leave/leaveNav';
import { payrollNav, payrollNavItems } from '../payroll/payrollNav';
import { peopleNav, peopleNavItems } from '../lifecycle/peopleNav';
import { employeeNav, employeeNavItems } from '../employee/employeeNav';
import { hrbpNav, hrbpNavItems } from '../hrbp/hrbpNav';
import { perf, perfNav, perfNavItems } from '../perf/kit';
import { taskNav, taskNavItems } from '../tasks/taskNav';
import { inventoryNav, inventoryNavItems } from '../inventory/inventoryNav';
import { wellbeingNav, wellbeingNavItems } from '../wellbeing/wellbeingNav';
import { leaveService } from '../../services/leaveService';
import { payrollService } from '../../services/payrollService';
import { lifecycleService } from '../../services/lifecycleService';
import { hrbpService } from '../../services/hrbpService';
import { taskService } from '../../services/taskService';
import { wellbeingService } from '../../services/wellbeingService';

/**
 * Sidebar dropdowns open without opening the module, so the sidebar needs each module's section list before the
 * module page has mounted. These loaders build the same list the module page publishes (same item functions,
 * same server calls). Once the page mounts it publishes its own list, which replaces this one.
 */
export type SectionModule = 'leave-management' | 'payroll' | 'people' | 'employee' | 'hrbp' | 'performance' | 'tasks' | 'wellbeing' | 'inventory';

const isAdmin = (u: User) => !!u.isCompanyAdmin;

const LOADERS: Record<SectionModule, { nav: Pick<ModuleNav, 'getState' | 'publish'>; load: (u: User) => Promise<NavItem[]> }> = {
  'leave-management': { nav: leaveNav as any, load: async () => leaveNavItems(await leaveService.me()) as NavItem[] },
  payroll: { nav: payrollNav, load: async () => payrollNavItems(await payrollService.me()) },
  people: { nav: peopleNav, load: async () => peopleNavItems(await lifecycleService.me()) },
  employee: { nav: employeeNav, load: async (u) => employeeNavItems(isAdmin(u) || hasAnyPerm(u.perms, ['lifecycle.manage', 'leave.manage']), isAdmin(u)) },
  hrbp: {
    nav: hrbpNav,
    load: async (u) => {
      const manage = isAdmin(u) || hasAnyPerm(u.perms, ['hrbp.manage']);
      const view = manage || hasAnyPerm(u.perms, ['hrbp.view']);
      const meta: any = await hrbpService.get('bp-meta').catch(() => null);
      return hrbpNavItems(view, manage, !!meta?.isBp);
    },
  },
  performance: {
    nav: perfNav,
    load: async (u) => {
      const hr = isAdmin(u) || hasAnyPerm(u.perms, ['pm.manage']);
      const approver = isAdmin(u) || hasAnyPerm(u.perms, ['pm.approve']);
      const home: any = await perf.get('home').catch(() => null);
      return perfNavItems(home?.flags || { isHr: hr, isApprover: approver, isManager: false, isBp: false }, home?.todo?.length || 0);
    },
  },
  tasks: {
    nav: taskNav,
    load: async () => {
      const meta: any = await taskService.get('meta').catch(() => null);
      return taskNavItems((meta?.counts?.overdue || 0) + (meta?.counts?.review || 0));
    },
  },
  inventory: { nav: inventoryNav, load: async (u) => inventoryNavItems(isAdmin(u) || hasAnyPerm(u.perms, ['inventory.manage','inventory.view','inventory.approve','inventory.recovery'])) },
  wellbeing: { nav: wellbeingNav, load: async () => { const me: any = await wellbeingService.me(); return me ? wellbeingNavItems(me.access) : []; } },
};

const pending = new Set<SectionModule>();

/** Make sure the sidebar has this module's sections. Does nothing when they are already known. */
export async function ensureSections(module: SectionModule, user: User): Promise<void> {
  const entry = LOADERS[module];
  if (!entry || entry.nav.getState().items.length || pending.has(module)) return;
  pending.add(module);
  try {
    const items = await entry.load(user);
    // The module page may have published while this was loading; its list wins.
    if (!entry.nav.getState().items.length && items.length) entry.nav.publish(items);
  } catch { /* the dropdown stays empty; opening the module still works */ } finally { pending.delete(module); }
}
