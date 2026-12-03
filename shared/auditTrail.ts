/**
 * The company-wide Audit Trail: document actions and user/access changes from `auditLogs`, plus the filters.
 * Pure TypeScript (no browser or Node imports), used by the server route, both audit screens and the tests.
 */

export const AUDIT_MODULES = [
  { key: 'documents', label: 'Documents' },
  { key: 'access', label: 'Users & access' },
] as const;

export type AuditModuleKey = (typeof AUDIT_MODULES)[number]['key'];

export const auditModuleLabel = (k: string) => AUDIT_MODULES.find((m) => m.key === k)?.label || k;

export interface AuditRow {
  /** Unique across every source: "<source>:<record id>". */
  id: string;
  module: AuditModuleKey;
  action: string;
  actorUid: string;
  actorName: string;
  /** What was acted on (document number, task, person, record). */
  record: string;
  details: string;
  /** ISO timestamp. */
  at: string;
  ip: string;
  userAgent: string;
}

/** The histories this screen reads and the field that holds the time. */
export const AUDIT_SOURCES = [
  { key: 'auditLogs', timeField: 'performedAt' },
] as const;

export type AuditSourceKey = (typeof AUDIT_SOURCES)[number]['key'];

const ACCESS_ACTIONS = new Set(['USER_UPDATED', 'AUTHORIZATION_UPDATED', 'ROLE_CHANGED']);

/** `auditLogs` holds document and user entries together; this tells them apart. */
export function auditLogModule(action: string): AuditModuleKey {
  return ACCESS_ACTIONS.has(action) ? 'access' : 'documents';
}

export const isDocumentAuditAction = (action: string) => auditLogModule(String(action || '')) === 'documents';

const text = (v: unknown) => (v === undefined || v === null ? '' : String(v));

/** Old/new values are stored as objects or strings; show them as short readable text. */
function brief(v: unknown): string {
  if (v === undefined || v === null || v === '') return '';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 600 ? `${s.slice(0, 600)}…` : s;
}

const change = (before: unknown, after: unknown): string => {
  const a = brief(before);
  const b = brief(after);
  if (a && b) return `${a} → ${b}`;
  if (b) return b;
  return a ? `Was: ${a}` : '';
};

const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');

export function toAuditRow(source: AuditSourceKey, id: string, d: Record<string, any>): AuditRow {
  return {
    id: `${source}:${id}`,
    module: auditLogModule(text(d.action)),
    action: text(d.action),
    actorUid: text(d.actorUid || d.performedById),
    actorName: text(d.performedByName),
    record: join(text(d.documentId), d.versionNumber ? `v${d.versionNumber}` : ''),
    details: join(text(d.reason), change(d.oldValue, d.newValue)),
    at: text(d.performedAt),
    ip: text(d.ipAddress),
    userAgent: text(d.userAgent),
  };
}

export interface AuditFilters {
  module?: string;
  action?: string;
  /** The person who did it (uid, or the name when an old entry has no uid). */
  actor?: string;
  /** Calendar days in India time, YYYY-MM-DD, both inclusive. */
  from?: string;
  to?: string;
  search?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The UTC timestamps that bound the chosen India-time days. Empty string = open ended. */
export function istRange(from?: string, to?: string): { fromIso: string; toIso: string } {
  const at = (day: string, time: string) => {
    const d = new Date(`${day}T${time}+05:30`);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  };
  return {
    fromIso: from && DAY.test(from) ? at(from, '00:00:00.000') : '',
    toIso: to && DAY.test(to) ? at(to, '23:59:59.999') : '',
  };
}

export const actorKey = (r: Pick<AuditRow, 'actorUid' | 'actorName'>) => r.actorUid || r.actorName;

export function matchesAuditFilters(r: AuditRow, f: AuditFilters): boolean {
  if (f.module && r.module !== f.module) return false;
  if (f.action && r.action !== f.action) return false;
  if (f.actor && actorKey(r) !== f.actor) return false;
  const q = (f.search || '').trim().toLowerCase();
  if (q && ![r.action, r.actorName, r.record, r.details, r.ip, auditModuleLabel(r.module)].some((v) => v.toLowerCase().includes(q))) return false;
  return true;
}

/** A cell that starts like a formula is prefixed so a spreadsheet shows it as text. */
function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function auditCsv(rows: AuditRow[]): string {
  const head = ['Time (IST)', 'Module', 'Action', 'Done By', 'Record', 'Details', 'IP Address', 'Browser'];
  const ist = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour12: false });
  };
  return [head, ...rows.map((r) => [ist(r.at), auditModuleLabel(r.module), r.action, r.actorName, r.record, r.details, r.ip, r.userAgent])]
    .map((line) => line.map(csvCell).join(','))
    .join('\r\n');
}
