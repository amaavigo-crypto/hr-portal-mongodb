/**
 * Shared permission model (used by the browser, the API and the migration scripts).
 * Pure TypeScript - no browser or Node imports - so it can be imported from anywhere.
 */

export type ModuleKey = 'document-version-control' | 'talent-acquisition';

/** Legacy portal each role opens in. Keeps the existing HR / Approver / Employee screens working. */
export type Portal = 'CREATOR' | 'REVIEWER' | 'EMPLOYEE';

export interface PermissionDef {
  key: string;
  label: string;
  group: string;
  /** Module that must be enabled for the company for this permission to be usable. Omit for core permissions. */
  module?: ModuleKey;
}

export const PERMISSIONS: PermissionDef[] = [
  { key: 'inventory.manage', label: 'Manage inventory, assignments, repairs and procurement', group: 'Inventory' },
  { key: 'inventory.view', label: 'View inventory and reports', group: 'Inventory' },
  { key: 'inventory.approve', label: 'Approve inventory requests and purchases', group: 'Inventory' },
  { key: 'inventory.recovery', label: 'Independently approve and reconcile asset recovery charges', group: 'Inventory' },
  // Document governance
  { key: 'doc.create', label: 'Create documents and versions', group: 'Documents', module: 'document-version-control' },
  { key: 'doc.review', label: 'Review, approve or reject versions', group: 'Documents', module: 'document-version-control' },
  { key: 'doc.publish', label: 'Publish approved versions', group: 'Documents', module: 'document-version-control' },
  { key: 'doc.delete', label: 'Delete documents', group: 'Documents', module: 'document-version-control' },
  { key: 'doc.acknowledge', label: 'Acknowledge policies', group: 'Documents', module: 'document-version-control' },
  { key: 'doc.suggest', label: 'Submit policy suggestions', group: 'Documents', module: 'document-version-control' },
  { key: 'compliance.view', label: 'View compliance tracking', group: 'Documents', module: 'document-version-control' },
  { key: 'audit.view', label: 'View audit log', group: 'Documents', module: 'document-version-control' },

  // Hiring
  { key: 'req.create', label: 'Raise hiring requisitions', group: 'Hiring', module: 'talent-acquisition' },
  { key: 'req.view_all', label: 'View all requisitions', group: 'Hiring', module: 'talent-acquisition' },
  { key: 'req.assign', label: 'Assign requisitions to an HR owner', group: 'Hiring', module: 'talent-acquisition' },
  { key: 'req.hr_decide', label: 'Approve or reject requisitions as HR', group: 'Hiring', module: 'talent-acquisition' },
  { key: 'req.founder_decide', label: 'Give final approval on requisitions', group: 'Hiring', module: 'talent-acquisition' },
  { key: 'req.manage_jd', label: 'Edit, publish and close job descriptions', group: 'Hiring', module: 'talent-acquisition' },
  { key: 'talent.view', label: 'View talent acquisition overview', group: 'Hiring', module: 'talent-acquisition' },
  { key: 'candidate.evaluate', label: 'Run AI candidate evaluation', group: 'Hiring', module: 'talent-acquisition' },
  { key: 'onboarding.manage', label: 'Run candidate onboarding', group: 'Hiring', module: 'talent-acquisition' },
  { key: 'app.manage', label: 'Manage candidate applications and the application webhook', group: 'Hiring', module: 'talent-acquisition' },
  { key: 'hiring.budget.manage', label: 'Set department hiring budgets (approved headcount and CTC limit)', group: 'Hiring', module: 'talent-acquisition' },

  // HR Business Partner (manage = run the HRBP modules; view = leadership dashboard only)
  { key: 'hrbp.manage', label: 'Run HR Business Partner modules: org structure, talent review, PIPs, engagement, learning, succession', group: 'HRBP' },
  { key: 'hrbp.approve', label: 'Independently approve HRBP structural proposals (requires HRBP management)', group: 'HRBP' },
  { key: 'hrbp.view', label: 'View the HR Business Partner leadership dashboard', group: 'HRBP' },

  // Performance Management (everyone sees their own; managers see their team automatically)
  { key: 'pm.manage', label: 'Run Performance Management: framework, SOPs, KRA/KPI templates, plans, review cycles, evidence, audit and exceptions', group: 'Performance' },
  { key: 'pm.approve', label: 'Approve performance frameworks, KRA/KPI templates and final reviews; amend a final review', group: 'Performance' },
  { key: 'pm.view', label: 'View company-wide Performance dashboards (grouped, never individual scores)', group: 'Performance' },

  // Task Management (everyone sees and works on their own tasks; managers assign to their reports automatically)
  { key: 'task.manage', label: 'Manage all tasks and boards: see, edit and reassign any task, create company-wide boards', group: 'Tasks' },
  { key: 'task.view_all', label: 'View every task and the company-wide Tasks dashboard (read-only)', group: 'Tasks' },

  // Leave and attendance (everyone can apply for leave and mark attendance; managers approve their own team)
  { key: 'leave.manage', label: 'Manage leave and attendance: policies, holidays, balances, all requests', group: 'Leave & Attendance' },
  { key: 'leave.report', label: 'View leave and attendance reports for everyone', group: 'Leave & Attendance' },

  // Payroll (everyone can see their own payslips). Not part of any default role except Company Admin:
  // give these to a role or a person on purpose, because they expose everyone's salary.
  { key: 'payroll.manage', label: 'Run payroll: salary structures, statutory setup, payroll runs, approve and lock', group: 'Payroll' },
  { key: 'payroll.bank.view', label: 'View bank and statutory identifiers on payroll profiles', group: 'Payroll' },
  { key: 'payroll.statutory.export', label: 'Export statutory payroll filing data', group: 'Payroll' },
  { key: 'payroll.analytics', label: 'View aggregated payroll and project cost reports', group: 'Payroll' },
  { key: 'payroll.query.resolve', label: 'Respond to and resolve employee payroll queries', group: 'Payroll' },
  { key: 'payroll.view', label: 'View payroll runs, salaries and payslips for everyone (read-only)', group: 'Payroll' },

  // People lifecycle (everyone sees the directory, their own tasks, exit and letters; managers handle their team's exits)
  { key: 'lifecycle.manage', label: 'Run onboarding tasks, exits and no-dues clearance, and issue letters', group: 'People' },

  // Home page (everyone sees Home; these two let someone fill it)
  { key: 'announce.manage', label: 'Post announcements and the leadership message on Home', group: 'Home' },
  { key: 'home.manage', label: 'Set up Home: quick links and which cards show', group: 'Home' },

  // Wellbeing games (everyone can play; these are for the people who read the results)
  { key: 'wellbeing.view', label: 'View Wellbeing results for groups of 5 or more people (never one person)', group: 'Wellbeing' },
  { key: 'wellbeing.view_individual', label: 'Open one person\'s Wellbeing skill picture (every open is written to an audit log)', group: 'Wellbeing' },
  { key: 'wellbeing.manage', label: 'Set up Wellbeing: which games are on, the daily limit and the skills that matter for each role', group: 'Wellbeing' },

  // Administration
  { key: 'users.manage', label: 'Add, edit and deactivate users', group: 'Administration' },
  { key: 'departments.manage', label: 'Manage departments', group: 'Administration' },
  { key: 'roles.manage', label: 'Create and edit roles', group: 'Administration' },
];

export const ALL_PERMISSION_KEYS: string[] = PERMISSIONS.map((p) => p.key);

export const MODULES: { key: ModuleKey; label: string }[] = [
  { key: 'document-version-control', label: 'Document Version Control' },
  { key: 'talent-acquisition', label: 'Talent Acquisition' },
];

export const ALL_MODULE_KEYS: ModuleKey[] = MODULES.map((m) => m.key);

export interface RoleDef {
  id: string;
  companyId: string;
  name: string;
  description?: string;
  permissions: string[];
  portal: Portal;
  /** Company admin role: always keeps every permission and cannot be edited or deleted. */
  isAdmin?: boolean;
  /** Seeded from a default template (still editable unless isAdmin). */
  isDefault?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RoleTemplate {
  slug: string;
  name: string;
  description: string;
  portal: Portal;
  isAdmin?: boolean;
  permissions: string[];
}

/** Templates seeded for every new company. Admins can edit them (except Company Admin) or add their own roles. */
export const DEFAULT_ROLE_TEMPLATES: RoleTemplate[] = [
  {
    slug: 'company-admin',
    name: 'Company Admin',
    description: 'Full access, including users, departments and roles.',
    portal: 'CREATOR',
    isAdmin: true,
    permissions: ALL_PERMISSION_KEYS,
  },
  {
    slug: 'hr-head',
    name: 'Head HR',
    description: 'Leads HR: assigns requisitions and manages people.',
    portal: 'CREATOR',
    permissions: [
      'doc.create', 'doc.publish', 'doc.delete', 'compliance.view', 'audit.view',
      'req.create', 'req.view_all', 'req.assign', 'req.hr_decide', 'req.manage_jd',
      'talent.view', 'candidate.evaluate', 'onboarding.manage', 'app.manage',
      'users.manage', 'departments.manage', 'doc.acknowledge', 'doc.suggest',
      'leave.manage', 'leave.report', 'lifecycle.manage', 'announce.manage', 'home.manage',
      'hiring.budget.manage', 'hrbp.manage', 'hrbp.view', 'pm.manage', 'pm.approve', 'pm.view', 'task.manage',
      'wellbeing.view', 'wellbeing.manage',
    ],
  },
  {
    slug: 'hr',
    name: 'HR',
    description: 'Handles documents, hiring and onboarding.',
    portal: 'CREATOR',
    permissions: [
      'doc.create', 'compliance.view',
      'req.create', 'req.hr_decide', 'req.manage_jd',
      'talent.view', 'candidate.evaluate', 'onboarding.manage', 'app.manage',
      'doc.acknowledge', 'doc.suggest', 'leave.manage', 'leave.report', 'lifecycle.manage', 'announce.manage', 'pm.manage',
    ],
  },
  {
    slug: 'approver',
    name: 'Approver / Founder',
    description: 'Reviews and publishes policies, gives final hiring approval.',
    portal: 'REVIEWER',
    permissions: [
      'doc.review', 'doc.publish', 'compliance.view', 'audit.view',
      'req.view_all', 'req.assign', 'req.founder_decide', 'talent.view',
      'doc.acknowledge', 'doc.suggest', 'leave.report', 'announce.manage',
      'hiring.budget.manage', 'hrbp.view', 'pm.approve', 'pm.view', 'task.view_all',
    ],
  },
  {
    slug: 'department-head',
    name: 'Department Head',
    description: 'Can raise hiring requisitions for their team.',
    portal: 'EMPLOYEE',
    permissions: ['req.create', 'doc.acknowledge', 'doc.suggest'],
  },
  {
    slug: 'employee',
    name: 'Employee',
    description: 'Reads and acknowledges policies.',
    portal: 'EMPLOYEE',
    permissions: ['doc.acknowledge', 'doc.suggest'],
  },
];

const PORTAL_RANK: Record<Portal, number> = { CREATOR: 3, REVIEWER: 2, EMPLOYEE: 1 };

/** Permissions of removed features. Roles saved earlier may still list them; they grant nothing and are dropped when the role is saved. */
export const RETIRED_PERMISSIONS = ['perf.manage', 'perf.approve', 'perf.view'];

export function isKnownPermission(key: string): boolean {
  return ALL_PERMISSION_KEYS.includes(key);
}

export function permissionModule(key: string): ModuleKey | undefined {
  return PERMISSIONS.find((p) => p.key === key)?.module;
}

/** Union of permissions across roles, restricted to the modules the company has enabled. */
/** Permissions a person gets from their roles, plus any extras granted to them personally. */
export function effectivePermissions(roles: Pick<RoleDef, 'permissions' | 'isAdmin'>[], enabledModules: string[], extras: string[] = []): string[] {
  const set = new Set<string>();
  for (const key of extras) {
    if (!isKnownPermission(key) || RETIRED_PERMISSIONS.includes(key)) continue;
    const mod = permissionModule(key);
    if (mod && !enabledModules.includes(mod)) continue;
    set.add(key);
  }
  for (const role of roles) {
    const source = role.isAdmin ? ALL_PERMISSION_KEYS : role.permissions;
    for (const key of source) {
      if (!isKnownPermission(key)) continue;
      const mod = permissionModule(key);
      if (mod && !enabledModules.includes(mod)) continue;
      set.add(key);
    }
  }
  return Array.from(set).sort();
}

/** Highest portal among the user's roles (HR > Approver > Employee). */
export function portalForRoles(roles: Pick<RoleDef, 'portal'>[]): Portal {
  let best: Portal = 'EMPLOYEE';
  for (const r of roles) {
    if (PORTAL_RANK[r.portal] > PORTAL_RANK[best]) best = r.portal;
  }
  return best;
}

export function hasPerm(perms: string[] | undefined | null, key: string): boolean {
  return !!perms && perms.includes(key);
}

export function hasAnyPerm(perms: string[] | undefined | null, keys: string[]): boolean {
  return !!perms && keys.some((k) => perms.includes(k));
}

/** Modules a user can open, based on their permissions. */
export function modulesForPerms(perms: string[] | undefined | null): ModuleKey[] {
  const out: ModuleKey[] = [];
  const list = perms || [];
  if (list.some((p) => permissionModule(p) === 'document-version-control')) out.push('document-version-control');
  if (list.some((p) => permissionModule(p) === 'talent-acquisition')) out.push('talent-acquisition');
  return out;
}

/**
 * Custom claims written to the Firebase ID token. Kept deliberately small (the hard limit is 1000 bytes).
 *  cid  company id            cs  company status (PENDING | ACTIVE | SUSPENDED)
 *  perms permission keys      adm company admin flag        pa  platform admin flag
 */
export interface TenantClaims {
  cid?: string;
  cs?: 'PENDING' | 'ACTIVE' | 'SUSPENDED';
  perms?: string[];
  adm?: boolean;
  pa?: boolean;
  /** Account id, group-admin flag and home organisation id. Set only for group administrators. */
  aid?: string;
  ga?: boolean;
  hid?: string;
}

export const CLAIMS_BYTE_LIMIT = 900;

export function claimsFitLimit(claims: TenantClaims): boolean {
  return JSON.stringify(claims).length <= CLAIMS_BYTE_LIMIT;
}

/**
 * Short token form of an administrator's permission list: '*' (every permission) followed by '-key' for each one left out
 * (e.g. a module that is switched off). Used only when the full list would not fit in the token.
 */
export function compactAdminPerms(perms: string[]): string[] {
  const have = new Set(perms);
  return ['*', ...ALL_PERMISSION_KEYS.filter((k) => !have.has(k)).map((k) => `-${k}`)];
}

/** Reads the permission list from token claims, expanding the compact '*' form. */
export function expandClaimPerms(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const list = raw.map(String);
  if (list[0] !== '*') return list;
  const left = new Set(list.slice(1).filter((x) => x.startsWith('-')).map((x) => x.slice(1)));
  return ALL_PERMISSION_KEYS.filter((k) => !left.has(k)).sort();
}

/** Roles a user may grant: every permission in the role must already be held by the actor (no privilege escalation). */
export function canGrantPermissions(actorPerms: string[], actorIsAdmin: boolean, requested: string[]): boolean {
  if (actorIsAdmin) return requested.every(isKnownPermission);
  return requested.every((k) => isKnownPermission(k) && actorPerms.includes(k));
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}
