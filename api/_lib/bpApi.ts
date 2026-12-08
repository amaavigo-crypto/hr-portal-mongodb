/**
 * Business Partners (Keka-style HRBP), reached as /api/hrbp/bp-<action>.
 *
 * A Business Partner is a person assigned to a group of employees by RULE, not by reporting line:
 *   bpRoles     kinds of partner (HRBP Default, Finance BP ...) with what they may do (perms)
 *   bpScopes    rules: "Department = Sales AND Location = Mumbai -> Priya". One partner per scope.
 *   bpSettings  one per company: approval routing (who approves a PIP / an increment) and email triggers
 *
 * Employees match scopes automatically (new joiners too), independent of their manager. Someone in two scopes of the
 * same role has two partners. Nothing here changes the older HRBP data (hrbpItems): business unit is only read from it.
 */
import { authErrorResponse, requireActiveTenant, type AuthContext } from './authContext.js';
import { adminDb } from './firebaseAdmin.js';
import { loadPeople, loadProfiles, loadSettings, notify, type Person } from './leaveCore.js';

export type Result = { status: number; json: any };
const ok = (extra: Record<string, any> = {}): Result => ({ status: 200, json: { success: true, ...extra } });
const fail = (status: number, error: string): Result => ({ status, json: { success: false, error } });
const db = () => adminDb();
const nowIso = () => new Date().toISOString();
const str = (v: unknown, max = 200) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).replace(/[\u0000-\u001F]/g, ' ').trim().slice(0, max));
const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

export const BP_FIELDS = [
  { key: 'department', label: 'Department' },
  { key: 'designation', label: 'Designation' },
  { key: 'location', label: 'Location' },
  { key: 'businessUnit', label: 'Business unit' },
] as const;
export type BpField = (typeof BP_FIELDS)[number]['key'];
const FIELD_KEYS = BP_FIELDS.map((f) => f.key) as string[];

export const BP_PERMS = [
  { key: 'profile.view', label: 'View employee profile and job details' },
  { key: 'perf.view', label: 'View performance reviews and goals' },
  { key: 'pip.approve', label: 'Approve performance improvement plans' },
  { key: 'increment.approve', label: 'Approve salary increments' },
  { key: 'leave.view', label: 'See pending leave requests' },
  { key: 'exit.view', label: 'See resignations and exits' },
  { key: 'salary.view', label: 'View salary (CTC) in increments' },
] as const;
const PERM_KEYS = BP_PERMS.map((p) => p.key) as string[];
const DEFAULT_HRBP_PERMS = ['profile.view', 'perf.view', 'pip.approve', 'increment.approve', 'leave.view', 'exit.view'];

export const TRIGGER_EVENTS = [
  { key: 'NEW_JOINER', label: 'New joiner added' },
  { key: 'RESIGNATION', label: 'Resignation submitted' },
  { key: 'PIP_STARTED', label: 'Improvement plan started' },
  { key: 'REVIEW_RELEASED', label: 'Review result released' },
  { key: 'INCREMENT_APPROVED', label: 'Increment approved' },
] as const;
export type TriggerEvent = (typeof TRIGGER_EVENTS)[number]['key'];

export type StageType = 'MANAGER' | 'BP' | 'HR' | 'PERSON';
export interface Stage { type: StageType; roleId?: string; personUid?: string }
export interface Condition { field: BpField; op: 'eq' | 'neq'; value: string }
export interface BpRole { id: string; companyId: string; name: string; description: string; perms: string[]; system?: boolean; createdAt?: string; updatedAt?: string }
export interface BpScope { id: string; companyId: string; roleId: string; conditions: Condition[]; bpUid: string; createdAt?: string; updatedAt?: string }
export interface BpSettings {
  id: string; companyId: string;
  routes: { PIP: Stage[]; INCREMENT: Stage[] };
  triggers: { event: TriggerEvent; roleIds: string[]; on: boolean }[];
  lastScan?: string;
}

export const hrbpRoleId = (cid: string) => `${cid}__hrbp`;
const DEFAULT_ROUTES = (cid: string): BpSettings['routes'] => ({ PIP: [{ type: 'BP', roleId: hrbpRoleId(cid) }, { type: 'HR' }], INCREMENT: [{ type: 'HR' }] });
const DEFAULT_TRIGGERS = (cid: string): BpSettings['triggers'] => TRIGGER_EVENTS.map((e) => ({ event: e.key, roleIds: [hrbpRoleId(cid)], on: e.key !== 'INCREMENT_APPROVED' }));

// ------------------------------------------------------------------ storage

export async function rolesOf(cid: string): Promise<BpRole[]> {
  const snap = await db().collection('bpRoles').where('companyId', '==', cid).get();
  let roles = snap.docs.map((d: any) => d.data() as BpRole);
  if (!roles.some((r) => r.id === hrbpRoleId(cid))) {
    // The built-in role exists as soon as anyone looks.
    const def: BpRole = { id: hrbpRoleId(cid), companyId: cid, name: 'HRBP Default', description: 'HR business partner', perms: DEFAULT_HRBP_PERMS, system: true, createdAt: nowIso(), updatedAt: nowIso() };
    await db().collection('bpRoles').doc(def.id).set(def);
    roles = [def, ...roles];
  }
  return roles.sort((a, b) => (a.system ? -1 : b.system ? 1 : a.name.localeCompare(b.name)));
}
export async function scopesOf(cid: string): Promise<BpScope[]> {
  const snap = await db().collection('bpScopes').where('companyId', '==', cid).get();
  return snap.docs.map((d: any) => d.data() as BpScope);
}
export async function bpSettingsOf(cid: string): Promise<BpSettings> {
  const s = await db().collection('bpSettings').doc(cid).get();
  const d = s.exists ? (s.data() as BpSettings) : null;
  return {
    id: cid, companyId: cid,
    routes: { ...DEFAULT_ROUTES(cid), ...(d?.routes || {}) },
    triggers: d?.triggers?.length ? d.triggers : DEFAULT_TRIGGERS(cid),
    lastScan: d?.lastScan,
  };
}

// ------------------------------------------------------------------ who matches what

export interface Attrs { department: string; designation: string; location: string; businessUnit: string }
export interface Org { people: Person[]; byUid: Map<string, Person>; attrs: Map<string, Attrs>; manager: Map<string, string> }

export async function loadOrg(cid: string): Promise<Org> {
  const [people, profiles, { settings }, maps] = await Promise.all([
    loadPeople(cid), loadProfiles(cid), loadSettings(cid),
    db().collection('hrbpItems').where('companyId', '==', cid).where('kind', '==', 'mapping').get(),
  ]);
  const bu = new Map<string, string>();
  maps.docs.forEach((d: any) => { const x = d.data(); if (x?.employeeUid) bu.set(String(x.employeeUid), str(x.businessUnit, 80)); });
  const locName = new Map<string, string>((settings.locations || []).map((l: any) => [String(l.id), str(l.name, 80)]));
  const byUid = new Map<string, Person>();
  const attrs = new Map<string, Attrs>();
  const manager = new Map<string, string>();
  for (const p of people) {
    byUid.set(p.uid, p);
    const prof = profiles.get(p.uid);
    attrs.set(p.uid, { department: p.department, designation: p.title, location: locName.get(String(prof?.locationId || '')) || '', businessUnit: bu.get(p.uid) || '' });
    manager.set(p.uid, String(prof?.managerUid || ''));
  }
  return { people, byUid, attrs, manager };
}

const norm = (s: string) => s.trim().toLowerCase();
export function matches(scope: Pick<BpScope, 'conditions'>, a: Attrs | undefined): boolean {
  if (!a || !scope.conditions.length) return false;
  return scope.conditions.every((c) => {
    const v = norm(String((a as any)[c.field] || ''));
    const want = norm(c.value);
    return c.op === 'neq' ? v !== want : v === want;
  });
}
const conditionKey = (cs: Condition[]) => cs.map((c) => `${c.field}:${c.op}:${norm(c.value)}`).sort().join('&');
export const describeScope = (cs: Condition[]) => cs.map((c) => `${BP_FIELDS.find((f) => f.key === c.field)?.label || c.field} ${c.op === 'neq' ? '≠' : '='} ${c.value}`).join(' AND ');

export interface Assignment { roleId: string; roleName: string; bpUid: string; bpName: string; scopeId: string; via: string }
/** Every Business Partner of one employee, across roles. */
export function assignmentsFor(uid: string, org: Org, roles: BpRole[], scopes: BpScope[]): Assignment[] {
  const a = org.attrs.get(uid);
  const out: Assignment[] = [];
  for (const s of scopes) {
    const role = roles.find((r) => r.id === s.roleId);
    const bp = org.byUid.get(s.bpUid);
    if (!role || !bp || !bp.active || s.bpUid === uid) continue;
    if (matches(s, a)) out.push({ roleId: role.id, roleName: role.name, bpUid: bp.uid, bpName: bp.name, scopeId: s.id, via: describeScope(s.conditions) });
  }
  return out;
}

/** The partners (uids) of one employee for one role. Used by Performance for PIP / increment approvals. */
export async function bpsFor(cid: string, uid: string, roleId = hrbpRoleId(cid)): Promise<string[]> {
  const [org, roles, scopes] = await Promise.all([loadOrg(cid), rolesOf(cid), scopesOf(cid)]);
  return Array.from(new Set(assignmentsFor(uid, org, roles, scopes).filter((x) => x.roleId === roleId).map((x) => x.bpUid)));
}

/** Employees a partner covers, with the permissions of the role(s) through which they are covered. */
export function coverage(bpUid: string, org: Org, roles: BpRole[], scopes: BpScope[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const s of scopes.filter((x) => x.bpUid === bpUid)) {
    const role = roles.find((r) => r.id === s.roleId);
    if (!role) continue;
    for (const p of org.people) {
      if (!p.active || p.uid === bpUid || !matches(s, org.attrs.get(p.uid))) continue;
      const set = out.get(p.uid) || new Set<string>();
      role.perms.forEach((x) => set.add(x));
      out.set(p.uid, set);
    }
  }
  return out;
}
export async function coverageOf(cid: string, bpUid: string): Promise<Map<string, Set<string>>> {
  const [org, roles, scopes] = await Promise.all([loadOrg(cid), rolesOf(cid), scopesOf(cid)]);
  return coverage(bpUid, org, roles, scopes);
}

const holders = async (cid: string, perm: string): Promise<string[]> => {
  const snap = await db().collection('employees').where('companyId', '==', cid).get();
  const out: string[] = [];
  for (const d of snap.docs) {
    const x = d.data() as any;
    const perms: string[] = Array.isArray(x.perms) ? x.perms : [];
    if (x.active !== false && (x.isCompanyAdmin === true || perms.includes(perm))) out.push(String(x.authUid || d.id));
  }
  return out;
};

/** Who must act on one approval stage for one employee. `fallback` = no partner matched, so HR takes it. */
export async function stageAssignees(cid: string, uid: string, stage: Stage): Promise<{ uids: string[]; label: string; fallback?: boolean }> {
  if (stage.type === 'MANAGER') {
    const org = await loadOrg(cid);
    const m = org.manager.get(uid) || '';
    if (m && org.byUid.get(m)?.active) return { uids: [m], label: 'Reporting manager' };
    return { uids: await holders(cid, 'pm.manage'), label: 'HR (no manager set)', fallback: true };
  }
  if (stage.type === 'BP') {
    const roleId = stage.roleId || hrbpRoleId(cid);
    const roles = await rolesOf(cid);
    const name = roles.find((r) => r.id === roleId)?.name || 'Business Partner';
    const uids = await bpsFor(cid, uid, roleId);
    if (uids.length) return { uids, label: name };
    return { uids: await holders(cid, 'pm.manage'), label: `HR (no ${name} matched)`, fallback: true };
  }
  if (stage.type === 'PERSON' && stage.personUid) return { uids: [stage.personUid], label: 'Named person' };
  return { uids: await holders(cid, 'pm.manage'), label: 'HR' };
}

/** Email the partners of an employee when a configured event happens. Never throws. */
export async function fireTrigger(cid: string, uid: string, event: TriggerEvent, subject: string, body: string): Promise<number> {
  try {
    const s = await bpSettingsOf(cid);
    const t = s.triggers.find((x) => x.event === event);
    if (!t || !t.on || !t.roleIds.length) return 0;
    const [org, roles, scopes] = await Promise.all([loadOrg(cid), rolesOf(cid), scopesOf(cid)]);
    const to = assignmentsFor(uid, org, roles, scopes).filter((a) => t.roleIds.includes(a.roleId)).map((a) => org.byUid.get(a.bpUid)?.email || '').filter(Boolean);
    if (!to.length) return 0;
    await notify(cid, to, subject, body);
    return to.length;
  } catch (e: any) {
    console.warn('[BP] trigger failed:', e?.message || e);
    return 0;
  }
}

/** Daily: new joiners and resignations since the last run go to their partners. */
export async function bpDaily(cid: string): Promise<{ joiners: number; exits: number }> {
  const s = await bpSettingsOf(cid);
  const since = s.lastScan || new Date(Date.now() - 86_400_000).toISOString();
  const now = nowIso();
  let joiners = 0; let exits = 0;
  const emps = await db().collection('employees').where('companyId', '==', cid).get();
  for (const d of emps.docs) {
    const x = d.data() as any;
    if (x.active === false || !x.createdAt || String(x.createdAt) <= since) continue;
    joiners += (await fireTrigger(cid, String(x.authUid || d.id), 'NEW_JOINER', `New joiner: ${str(x.name, 80)}`, `${str(x.name, 80)} (${str(x.departmentName, 80) || 'no department'}) has joined. You are their business partner.`)) ? 1 : 0;
  }
  const ex = await db().collection('lifecycleExits').where('companyId', '==', cid).get();
  for (const d of ex.docs) {
    const x = d.data() as any;
    if (!x.createdAt || String(x.createdAt) <= since || !x.uid) continue;
    exits += (await fireTrigger(cid, String(x.uid), 'RESIGNATION', 'Resignation submitted', `An employee you partner has submitted a resignation (last day requested: ${str(x.requestedLastDay, 20) || 'not given'}).`)) ? 1 : 0;
  }
  await db().collection('bpSettings').doc(cid).set(clean({ ...s, lastScan: now }));
  return { joiners, exits };
}

// ------------------------------------------------------------------ routes

export interface BpRequest { method: string; action: string; query: Record<string, any>; body?: any; headers: Record<string, any> }
interface C { ctx: AuthContext; cid: string; manage: boolean; view: boolean; org: Org; roles: BpRole[]; scopes: BpScope[] }
const canManage = (ctx: AuthContext) => ctx.isCompanyAdmin || ctx.perms.includes('hrbp.manage');
const canView = (ctx: AuthContext) => canManage(ctx) || ctx.perms.includes('hrbp.view');

function parseConditions(raw: unknown): { conditions?: Condition[]; error?: string } {
  if (!Array.isArray(raw) || !raw.length) return { error: 'Add at least one rule, for example Department = Sales.' };
  if (raw.length > 4) return { error: 'Use at most 4 rules in one scope.' };
  const out: Condition[] = [];
  for (const x of raw) {
    const field = str((x as any)?.field, 30); const value = str((x as any)?.value, 80); const op = (x as any)?.op === 'neq' ? 'neq' : 'eq';
    if (!FIELD_KEYS.includes(field)) return { error: 'Choose a field for every rule.' };
    if (!value) return { error: 'Choose a value for every rule.' };
    out.push({ field: field as BpField, op, value });
  }
  return { conditions: out };
}

const personView = (c: C, uid: string) => { const p = c.org.byUid.get(uid); return p ? { uid: p.uid, name: p.name, email: p.email, department: p.department, title: p.title, active: p.active } : null; };

async function meta(c: C): Promise<Result> {
  const values: Record<string, string[]> = {};
  for (const f of FIELD_KEYS) values[f] = Array.from(new Set(c.org.people.filter((p) => p.active).map((p) => (c.org.attrs.get(p.uid) as any)?.[f] || '').filter(Boolean))).sort() as string[];
  const mine = c.scopes.some((s) => s.bpUid === c.ctx.uid);
  return ok({ fields: BP_FIELDS, values, perms: BP_PERMS, events: TRIGGER_EVENTS, roles: c.roles.map((r) => ({ id: r.id, name: r.name })), isBp: mine, manage: c.manage, view: c.view,
    people: c.org.people.filter((p) => p.active).map((p) => ({ uid: p.uid, name: p.name, department: p.department, title: p.title })) });
}

async function roleList(c: C): Promise<Result> {
  const rows = c.roles.map((r) => {
    const sc = c.scopes.filter((s) => s.roleId === r.id);
    const covered = new Set<string>();
    for (const p of c.org.people) if (p.active && sc.some((s) => matches(s, c.org.attrs.get(p.uid)))) covered.add(p.uid);
    return { ...r, scopes: sc.length, partners: new Set(sc.map((s) => s.bpUid)).size, covered: covered.size };
  });
  return ok({ roles: rows, total: c.org.people.filter((p) => p.active).length });
}

async function roleSave(c: C, b: any): Promise<Result> {
  const name = str(b.name, 60);
  if (!name) return fail(400, 'Give the role a name.');
  const perms = (Array.isArray(b.perms) ? b.perms : []).map((x: unknown) => str(x, 40)).filter((x: string) => PERM_KEYS.includes(x));
  const id = str(b.id, 120);
  const prev = id ? c.roles.find((r) => r.id === id) : null;
  if (id && !prev) return fail(404, 'Role not found.');
  if (c.roles.some((r) => r.id !== id && r.name.toLowerCase() === name.toLowerCase())) return fail(409, 'A role with this name already exists.');
  let basePerms = perms;
  if (!prev && b.cloneFrom) { const src = c.roles.find((r) => r.id === str(b.cloneFrom, 120)); if (src && !Array.isArray(b.perms)) basePerms = [...src.perms]; }
  const role: BpRole = clean({ ...(prev || {}), id: prev?.id || db().collection('bpRoles').doc().id, companyId: c.cid, name, description: str(b.description, 200), perms: basePerms, system: !!prev?.system, createdAt: prev?.createdAt || nowIso(), updatedAt: nowIso() });
  await db().collection('bpRoles').doc(role.id).set(role);
  return ok({ role });
}

async function roleDelete(c: C, b: any): Promise<Result> {
  const role = c.roles.find((r) => r.id === str(b.id, 120));
  if (!role) return fail(404, 'Role not found.');
  if (role.system) return fail(409, 'The built-in HRBP Default role cannot be deleted.');
  if (c.scopes.some((s) => s.roleId === role.id)) return fail(409, 'Remove this role\'s scopes first. A role can only be deleted when nobody is assigned to it.');
  await db().collection('bpRoles').doc(role.id).delete();
  return ok();
}

function scopeRows(c: C, roleId: string) {
  return c.scopes.filter((s) => s.roleId === roleId).map((s) => ({
    ...s, describe: describeScope(s.conditions), bpName: c.org.byUid.get(s.bpUid)?.name || '(not found)', bpActive: !!c.org.byUid.get(s.bpUid)?.active,
    matched: c.org.people.filter((p) => p.active && p.uid !== s.bpUid && matches(s, c.org.attrs.get(p.uid))).length,
  }));
}

async function scopeList(c: C, q: any): Promise<Result> {
  const role = c.roles.find((r) => r.id === str(q.roleId, 120)) || c.roles[0];
  return ok({ role, scopes: scopeRows(c, role.id) });
}

async function scopeSave(c: C, b: any): Promise<Result> {
  const role = c.roles.find((r) => r.id === str(b.roleId, 120));
  if (!role) return fail(400, 'Choose a Business Partner role.');
  const parsed = parseConditions(b.conditions);
  if (parsed.error) return fail(400, parsed.error);
  const bp = c.org.byUid.get(str(b.bpUid, 120));
  if (!bp || !bp.active) return fail(400, 'Choose an active employee as the business partner.');
  const id = str(b.id, 120);
  const prev = id ? c.scopes.find((s) => s.id === id && s.roleId === role.id) : null;
  if (id && !prev) return fail(404, 'Scope not found.');
  const key = conditionKey(parsed.conditions!);
  if (c.scopes.some((s) => s.roleId === role.id && s.id !== id && conditionKey(s.conditions) === key)) return fail(409, 'This scope already has a business partner. One scope can have only one partner; edit that scope instead.');
  const scope: BpScope = clean({ id: prev?.id || db().collection('bpScopes').doc().id, companyId: c.cid, roleId: role.id, conditions: parsed.conditions!, bpUid: bp.uid, createdAt: prev?.createdAt || nowIso(), updatedAt: nowIso() });
  await db().collection('bpScopes').doc(scope.id).set(scope);
  return ok({ scope });
}

async function scopeDelete(c: C, b: any): Promise<Result> {
  const s = c.scopes.find((x) => x.id === str(b.id, 120));
  if (!s) return fail(404, 'Scope not found.');
  await db().collection('bpScopes').doc(s.id).delete();
  return ok();
}

async function preview(c: C, b: any): Promise<Result> {
  const parsed = parseConditions(b.conditions);
  if (parsed.error) return fail(400, parsed.error);
  const hits = c.org.people.filter((p) => p.active && matches({ conditions: parsed.conditions! }, c.org.attrs.get(p.uid)));
  return ok({ count: hits.length, sample: hits.slice(0, 8).map((p) => p.name) });
}

/** One employee's organisation details and business partners (the profile card). */
async function employee(c: C, q: any): Promise<Result> {
  const uid = str(q.uid, 120) || c.ctx.uid;
  const isSelf = uid === c.ctx.uid;
  const isMgr = c.org.manager.get(uid) === c.ctx.uid;
  const asBp = coverage(c.ctx.uid, c.org, c.roles, c.scopes).get(uid)?.has('profile.view');
  if (!isSelf && !isMgr && !c.view && !asBp) return fail(403, 'You cannot see this person.');
  const p = personView(c, uid);
  if (!p) return fail(404, 'Employee not found.');
  const a = c.org.attrs.get(uid)!;
  const mgr = c.org.manager.get(uid) || '';
  const list = assignmentsFor(uid, c.org, c.roles, c.scopes);
  const byRole = c.roles.map((r) => ({ roleId: r.id, roleName: r.name, partners: list.filter((x) => x.roleId === r.id) }));
  return ok({ person: p, org: { ...a, manager: c.org.byUid.get(mgr)?.name || '' }, partners: byRole });
}

async function routing(c: C): Promise<Result> {
  const s = await bpSettingsOf(c.cid);
  return ok({ settings: s, roles: c.roles.map((r) => ({ id: r.id, name: r.name })), events: TRIGGER_EVENTS });
}

function parseStages(raw: unknown, c: C): { stages?: Stage[]; error?: string } {
  if (!Array.isArray(raw) || !raw.length) return { error: 'Add at least one approval stage.' };
  if (raw.length > 5) return { error: 'Use at most 5 stages.' };
  const out: Stage[] = [];
  for (const x of raw) {
    const type = str((x as any)?.type, 10) as StageType;
    if (!['MANAGER', 'BP', 'HR', 'PERSON'].includes(type)) return { error: 'Choose who approves each stage.' };
    if (type === 'BP') { const roleId = str((x as any).roleId, 120); if (!c.roles.some((r) => r.id === roleId)) return { error: 'Choose the Business Partner role for each BP stage.' }; out.push({ type, roleId }); continue; }
    if (type === 'PERSON') { const personUid = str((x as any).personUid, 120); if (!c.org.byUid.get(personUid)?.active) return { error: 'Choose the person for each named-person stage.' }; out.push({ type, personUid }); continue; }
    out.push({ type });
  }
  return { stages: out };
}

async function routingSave(c: C, b: any): Promise<Result> {
  const s = await bpSettingsOf(c.cid);
  const pip = parseStages(b.routes?.PIP, c); if (pip.error) return fail(400, `Improvement plan: ${pip.error}`);
  const inc = parseStages(b.routes?.INCREMENT, c); if (inc.error) return fail(400, `Increment: ${inc.error}`);
  const events = TRIGGER_EVENTS.map((e) => e.key) as string[];
  const triggers = (Array.isArray(b.triggers) ? b.triggers : []).filter((t: any) => events.includes(String(t?.event))).map((t: any) => ({
    event: t.event, on: !!t.on, roleIds: (Array.isArray(t.roleIds) ? t.roleIds : []).map((x: unknown) => str(x, 120)).filter((x: string) => c.roles.some((r) => r.id === x)),
  }));
  const next: BpSettings = clean({ ...s, routes: { PIP: pip.stages!, INCREMENT: inc.stages! }, triggers: triggers.length ? triggers : s.triggers });
  await db().collection('bpSettings').doc(c.cid).set(next);
  return ok({ settings: next });
}

/** The partner's day: their employees, and everything waiting that concerns them. */
async function inbox(c: C): Promise<Result> {
  const cover = coverage(c.ctx.uid, c.org, c.roles, c.scopes);
  const uids = Array.from(cover.keys());
  const has = (uid: string, perm: string) => !!cover.get(uid)?.has(perm);
  const myRoles = Array.from(new Set(c.scopes.filter((s) => s.bpUid === c.ctx.uid).map((s) => c.roles.find((r) => r.id === s.roleId)?.name).filter(Boolean)));
  const items: any[] = [];
  const [pips, reviews, leave, exits] = await Promise.all([
    db().collection('perfPips').where('companyId', '==', c.cid).get(),
    db().collection('perfReviews').where('companyId', '==', c.cid).get(),
    db().collection('leaveRequests').where('companyId', '==', c.cid).where('status', '==', 'PENDING').get(),
    db().collection('lifecycleExits').where('companyId', '==', c.cid).get(),
  ]);
  for (const d of pips.docs) {
    const x = d.data() as any;
    const step = x.approvals?.[x.step];
    if (x.status === 'PENDING' && step && (step.uids || []).includes(c.ctx.uid)) items.push({ kind: 'PIP', id: x.id, uid: x.uid, name: x.name, detail: `${x.durationDays}-day plan raised by ${x.managerName || 'manager'}`, since: x.createdAt, actionable: true });
  }
  for (const d of reviews.docs) {
    const x = d.data() as any;
    const inc = x.increment;
    const step = inc?.approvals?.[inc.step];
    if (inc?.status === 'RECOMMENDED' && step && (step.uids || []).includes(c.ctx.uid)) items.push({ kind: 'INCREMENT', id: x.id, uid: x.uid, name: x.name, detail: `${inc.pct}% raise${inc.promote ? ' + promotion' : ''} (final rating ${x.final ?? '—'})`, since: inc.recommendedAt, actionable: true });
  }
  for (const d of leave.docs) {
    const x = d.data() as any;
    const uid = String(x.uid || '');
    if (has(uid, 'leave.view')) items.push({ kind: 'LEAVE', id: d.id, uid, name: c.org.byUid.get(uid)?.name || '', detail: `${str(x.typeName || x.typeId, 40)} · ${str(x.from, 10)} to ${str(x.to, 10)}`, since: x.createdAt, actionable: false });
  }
  let exitsYear = 0;
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString();
  for (const d of exits.docs) {
    const x = d.data() as any;
    const uid = String(x.uid || '');
    // Leavers are no longer active, so they are matched on their last known details rather than through `cover`.
    if (x.status === 'COMPLETED' && String(x.createdAt || '') >= yearAgo && c.scopes.some((s) => s.bpUid === c.ctx.uid && matches(s, c.org.attrs.get(uid)))) exitsYear++;
    if (['SUBMITTED', 'MANAGER_APPROVED'].includes(x.status) && has(uid, 'exit.view')) items.push({ kind: 'EXIT', id: d.id, uid, name: c.org.byUid.get(uid)?.name || '', detail: `Resignation · ${x.status === 'SUBMITTED' ? 'waiting for manager' : 'manager approved'}`, since: x.createdAt, actionable: false });
  }
  items.sort((a, b) => String(a.since || '').localeCompare(String(b.since || '')));
  const onPip = pips.docs.map((d: any) => d.data()).filter((x: any) => cover.has(x.uid) && ['ACTIVE', 'EXTENDED'].includes(x.status)).length;
  const employees = uids.map((u) => ({ ...personView(c, u)!, ...c.org.attrs.get(u)!, perms: Array.from(cover.get(u) || []) })).sort((a, b) => a.name.localeCompare(b.name));
  return ok({ roles: myRoles, employees, items, stats: { employees: uids.length, waiting: items.filter((i) => i.actionable).length, onPip, attrition: uids.length ? Math.round((exitsYear / (uids.length + exitsYear)) * 100) : 0 } });
}

type Who = 'any' | 'view' | 'manage';
const ROUTES: Record<string, { method: 'GET' | 'POST'; who: Who; run: (c: C, b: any, q: any) => Promise<Result> }> = {
  'bp-meta': { method: 'GET', who: 'any', run: (c) => meta(c) },
  'bp-roles': { method: 'GET', who: 'view', run: (c) => roleList(c) },
  'bp-role-save': { method: 'POST', who: 'manage', run: (c, b) => roleSave(c, b) },
  'bp-role-delete': { method: 'POST', who: 'manage', run: (c, b) => roleDelete(c, b) },
  'bp-scopes': { method: 'GET', who: 'view', run: (c, _b, q) => scopeList(c, q) },
  'bp-scope-save': { method: 'POST', who: 'manage', run: (c, b) => scopeSave(c, b) },
  'bp-scope-delete': { method: 'POST', who: 'manage', run: (c, b) => scopeDelete(c, b) },
  'bp-preview': { method: 'POST', who: 'manage', run: (c, b) => preview(c, b) },
  'bp-employee': { method: 'GET', who: 'any', run: (c, _b, q) => employee(c, q) },
  'bp-routing': { method: 'GET', who: 'view', run: (c) => routing(c) },
  'bp-routing-save': { method: 'POST', who: 'manage', run: (c, b) => routingSave(c, b) },
  'bp-inbox': { method: 'GET', who: 'any', run: (c) => inbox(c) },
};

/** Returns null when the action is not a Business Partner action, so the HRBP router carries on. */
export async function routeBp(r: BpRequest): Promise<Result | null> {
  if (!r.action.startsWith('bp-')) return null;
  const route = ROUTES[r.action];
  if (!route) return fail(404, 'Unknown Business Partner action.');
  try {
    if (r.method !== route.method) return fail(405, 'Method not allowed.');
    const ctx = await requireActiveTenant(r.headers);
    if (!ctx.companyId) return fail(403, 'Open this as a company user.');
    const manage = canManage(ctx); const view = canView(ctx);
    if (route.who === 'manage' && !manage) return fail(403, 'You do not have permission to do this.');
    if (route.who === 'view' && !view) return fail(403, 'You do not have permission to do this.');
    const [org, roles, scopes] = await Promise.all([loadOrg(ctx.companyId), rolesOf(ctx.companyId), scopesOf(ctx.companyId)]);
    const c: C = { ctx, cid: ctx.companyId, manage, view, org, roles, scopes };
    return await route.run(c, r.body && typeof r.body === 'object' ? r.body : {}, r.query || {});
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return { status: known.status, json: known.json };
    console.error('[BP] error:', err);
    return fail(500, err?.message || 'Business Partner request failed.');
  }
}
