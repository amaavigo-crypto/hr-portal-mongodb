/**
 * POST /api/tenant/audit-trail: every module's history in one list, for Company Admins only. Read-only.
 * Lives under /api/tenant so it does not use another Vercel function. The shape and the filters are in shared/auditTrail.ts.
 *
 * Always limited to the caller's own company (from the verified token, never from the request). Account-level entries are
 * added only for group administrators. `platformAudit` belongs to the platform operator and is never read here.
 */
import { adminDb } from './firebaseAdmin.js';
import { authErrorResponse, requireActiveTenant, AuthError, type AuthContext } from './authContext.js';
import {
  AUDIT_MODULES, AUDIT_SOURCES, actorKey, istRange, matchesAuditFilters, toAuditRow,
  type AuditFilters, type AuditRow,
} from '../../shared/auditTrail.js';

type Result = { status: number; json: any };

/** The newest entries read from each history in one request. Older ones are reached by choosing an earlier date range. */
export const PER_SOURCE_LIMIT = 5000;
const PAGE_SIZE = 50;

const clip = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

async function readSource(c: AuthContext, source: (typeof AUDIT_SOURCES)[number], fromIso: string, toIso: string, limit: number) {
  const account = source.key === 'accountAudit';
  if (account && !(c.isGroupAdmin && c.accountId)) return { rows: [] as AuditRow[], truncated: false };
  let q: any = adminDb().collection(source.key).where(account ? 'accountId' : 'companyId', '==', account ? c.accountId : c.companyId);
  if ('kind' in source) q = q.where('kind', '==', source.kind);
  if (fromIso) q = q.where(source.timeField, '>=', fromIso);
  if (toIso) q = q.where(source.timeField, '<=', toIso);
  // One extra row tells us whether there was more than we are showing.
  const snap = await q.orderBy(source.timeField, 'desc').limit(limit + 1).get();
  const rows = snap.docs.slice(0, limit).map((d: any) => toAuditRow(source.key, d.id, d.data() || {}));
  return { rows: rows as AuditRow[], truncated: snap.docs.length > limit };
}

/** Entries often store only a uid (or an email) as the actor; show the person's name where we know it. */
async function nameActors(companyId: string, rows: AuditRow[]): Promise<void> {
  const snap = await adminDb().collection('employees').where('companyId', '==', companyId).get();
  const byUid = new Map<string, string>();
  for (const d of snap.docs) {
    const e = d.data() as any;
    if (!e.name) continue;
    byUid.set(d.id, String(e.name));
    if (e.authUid) byUid.set(String(e.authUid), String(e.name));
  }
  for (const r of rows) r.actorName = byUid.get(r.actorUid) || r.actorName || r.actorUid || 'System';
}

/** Task entries store only the task id; show the task's title. */
async function nameTasks(companyId: string, rows: AuditRow[]): Promise<void> {
  if (!rows.some((r) => r.module === 'tasks')) return;
  const snap = await adminDb().collection('taskItems').where('companyId', '==', companyId).get();
  const titles = new Map<string, string>(snap.docs.map((d: any) => [d.id, String(d.data()?.title || '')]));
  for (const r of rows) if (r.module === 'tasks') r.record = titles.get(r.record) || r.record;
}

export async function auditTrailRoute(headers: Record<string, any>, body: any, limit = PER_SOURCE_LIMIT): Promise<Result> {
  try {
    const c = await requireActiveTenant(headers);
    if (!c.isCompanyAdmin || !c.companyId) throw new AuthError(403, 'Only company administrators can open the audit trail.');

    const b = body && typeof body === 'object' ? body : {};
    const filters: AuditFilters = {
      module: clip(b.module, 40), action: clip(b.action, 80), actor: clip(b.actor),
      from: clip(b.from, 10), to: clip(b.to, 10), search: clip(b.search),
    };
    if (filters.from && filters.to && filters.from > filters.to) return { status: 400, json: { success: false, error: 'The "from" date is after the "to" date.' } };
    const { fromIso, toIso } = istRange(filters.from, filters.to);

    const read = await Promise.all(AUDIT_SOURCES.map((s) => readSource(c, s, fromIso, toIso, limit)));
    const all = read.flatMap((r) => r.rows);
    await Promise.all([nameActors(c.companyId, all), nameTasks(c.companyId, all)]);
    all.sort((a, b2) => b2.at.localeCompare(a.at) || a.id.localeCompare(b2.id));

    const matched = all.filter((r) => matchesAuditFilters(r, filters));
    const pages = Math.max(1, Math.ceil(matched.length / PAGE_SIZE));
    const page = Math.min(pages, Math.max(1, Math.floor(Number(b.page)) || 1));

    // The dropdowns list what exists: actions follow the chosen module, people follow the date range.
    const actions = Array.from(new Set(all.filter((r) => !filters.module || r.module === filters.module).map((r) => r.action).filter(Boolean))).sort();
    const people = new Map<string, string>();
    for (const r of all) if (actorKey(r)) people.set(actorKey(r), r.actorName);

    return {
      status: 200,
      json: {
        success: true,
        // `all: true` is the CSV export: every matching entry, not one page.
        rows: b.all === true ? matched : matched.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
        total: matched.length,
        page,
        pageSize: PAGE_SIZE,
        truncated: read.some((r) => r.truncated),
        modules: AUDIT_MODULES.filter((m) => m.key !== 'organisations' || c.isGroupAdmin),
        actions,
        people: Array.from(people, ([key, name]) => ({ key, name })).sort((a, b2) => a.name.localeCompare(b2.name)),
      },
    };
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return known;
    console.error('[audit trail] failed:', err?.message || err);
    return { status: 500, json: { success: false, error: 'Could not load the audit trail.' } };
  }
}
