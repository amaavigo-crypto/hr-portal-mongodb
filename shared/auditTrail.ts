/**
 * The company-wide Audit Trail: one common shape for the histories the modules already keep, plus the filters.
 * Pure TypeScript (no browser or Node imports), used by the server route, both audit screens and the tests.
 */

export const AUDIT_MODULES = [
  { key: 'documents', label: 'Documents' },
  { key: 'hiring', label: 'Hiring requisitions' },
  { key: 'access', label: 'Users & access' },
  { key: 'employee', label: 'Employee records' },
  { key: 'leave', label: 'Leave & Attendance' },
  { key: 'payroll', label: 'Payroll' },
  { key: 'performance', label: 'Performance' },
  { key: 'tasks', label: 'Tasks' },
  { key: 'wellbeing', label: 'Wellbeing' },
  { key: 'inventory', label: 'Inventory' },
  { key: 'organisations', label: 'Organisations' },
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

/** The histories this screen reads, the field that holds the time, and (when the collection mixes things) which rows count. */
export const AUDIT_SOURCES = [
  { key: 'auditLogs', timeField: 'performedAt' },
  { key: 'leaveAudit', timeField: 'at' },
  { key: 'wbAudit', timeField: 'at' },
  { key: 'pmLog', timeField: 'at', kind: 'AUDIT' },
  { key: 'taskLog', timeField: 'at', kind: 'ACTIVITY' },
  /** Account-level (spans organisations): only group administrators see it. */
  { key: 'inventoryEvents', timeField: 'at' },
  { key: 'accountAudit', timeField: 'at' },
] as const;

export type AuditSourceKey = (typeof AUDIT_SOURCES)[number]['key'];

const HIRING_ACTION = /^(REQUISITION_|JD_|JOB_)/;
const ACCESS_ACTIONS = new Set(['USER_UPDATED', 'AUTHORIZATION_UPDATED', 'ROLE_CHANGED']);

/** `auditLogs` holds document, hiring and user entries together; this tells them apart. */
export function auditLogModule(action: string): AuditModuleKey {
  if (HIRING_ACTION.test(action)) return 'hiring';
  if (ACCESS_ACTIONS.has(action)) return 'access';
  return 'documents';
}

export const isDocumentAuditAction = (action: string) => auditLogModule(String(action || '')) === 'documents';

function leaveAuditModule(entity: string): AuditModuleKey {
  if (entity === 'employee') return 'employee';
  if (entity === 'wellbeing') return 'wellbeing';
  if (entity.startsWith('payroll')) return 'payroll';
  return 'leave';
}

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
  const base = { id: `${source}:${id}`, action: text(d.action), ip: '', userAgent: '', record: '', details: '', actorName: '', actorUid: '' };
  switch (source) {
    case 'auditLogs':
      return {
        ...base,
        module: auditLogModule(text(d.action)),
        actorUid: text(d.actorUid || d.performedById),
        actorName: text(d.performedByName),
        record: join(text(d.documentId), d.versionNumber ? `v${d.versionNumber}` : ''),
        details: join(text(d.reason), change(d.oldValue, d.newValue)),
        at: text(d.performedAt),
        ip: text(d.ipAddress),
        userAgent: text(d.userAgent),
      };
    case 'leaveAudit':
      return {
        ...base,
        module: leaveAuditModule(text(d.entity)),
        actorUid: text(d.actorUid),
        actorName: text(d.actor),
        record: join(text(d.entity), text(d.entityId)),
        details: change(d.oldValue, d.newValue),
        at: text(d.at),
      };
    case 'wbAudit':
      return { ...base, module: 'wellbeing', actorUid: text(d.actorUid), actorName: text(d.actor), record: text(d.target), at: text(d.at) };
    case 'pmLog':
      return { ...base, module: 'performance', actorUid: text(d.actorUid), actorName: text(d.actor), record: text(d.ref), details: text(d.detail), at: text(d.at) };
    case 'taskLog':
      return { ...base, module: 'tasks', actorUid: text(d.byUid), actorName: text(d.byName), record: text(d.taskId), details: text(d.detail), at: text(d.at) };
    case 'inventoryEvents':
      return { ...base, module: 'inventory', actorUid: text(d.actor), record: text(d.target), details: text(d.note), at: text(d.at) };
    case 'accountAudit': {
      const { id: _id, accountId: _account, action: _action, by: _by, at: _at, ...rest } = d;
      return { ...base, module: 'organisations', actorUid: text(d.by), record: text(d.name || d.companyId || d.to), details: brief(Object.keys(rest).length ? rest : ''), at: text(d.at) };
    }
  }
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
