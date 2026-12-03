import { randomUUID } from 'node:crypto';
import type { PayrollQuery, PayrollQueryMessage } from '../../shared/payrollQueries.js';
import { db, nowIso } from './leaveCore.js';
import { actorName, canManagePayrollQueries, fail, needMonth, ok, PayrollError, type Result, type Who } from './payrollKit.js';

type QueryRecord = Omit<PayrollQuery, 'id' | 'messages'> & {
  companyId: string;
  uid: string;
  messages: (PayrollQueryMessage & { authorUid: string })[];
};

function validatedText(value: unknown, limit: number, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > limit) throw new PayrollError(400, `${label} must contain 1 to ${limit} characters.`);
  return text;
}

function present(id: string, { companyId: _companyId, uid: _uid, ...record }: QueryRecord): PayrollQuery {
  return { id, ...record, messages: record.messages.map(({ authorUid: _actor, ...message }) => message) };
}

export async function listPayrollQueries(who: Who, queue: boolean): Promise<Result> {
  const tenant = db().collection('payrollEmployeeQueries').where('companyId', '==', who.cid);
  if (queue && !canManagePayrollQueries(who)) return fail(403, 'Payroll query inbox access is required.');
  const result = await (queue ? tenant : tenant.where('uid', '==', who.ctx.uid)).get();
  const items = result.docs.flatMap((doc) => {
    const record = doc.data() as QueryRecord;
    return queue && record.uid === who.ctx.uid ? [] : [present(doc.id, record)];
  });
  return ok({ items: items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) });
}

export async function createPayrollQuery(who: Who, body: Record<string, unknown>): Promise<Result> {
  const month = needMonth(body.month);
  const subject = validatedText(body.subject, 120, 'Subject');
  const text = validatedText(body.message, 2000, 'Message');
  const id = randomUUID();
  const at = nowIso();
  const record: QueryRecord = {
    companyId: who.cid, uid: who.ctx.uid, employeeName: await actorName(who), month, subject,
    status: 'OPEN', messages: [{ author: 'EMPLOYEE', authorUid: who.ctx.uid, text, at }], updatedAt: at,
  };
  await db().collection('payrollEmployeeQueries').doc(id).set(record);
  return ok({ item: present(id, record) });
}

export async function replyToPayrollQuery(who: Who, body: Record<string, unknown>): Promise<Result> {
  const id = body.id;
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return fail(400, 'Invalid query ID.');
  const fromPayroll = body.fromPayroll === true;
  const resolve = body.resolve === true;
  if ((fromPayroll || resolve) && !canManagePayrollQueries(who)) return fail(403, 'Payroll query inbox access is required.');
  if (resolve && !fromPayroll) return fail(400, 'Resolve the query from the payroll inbox.');
  const text = validatedText(body.message, 2000, 'Message');
  const ref = db().collection('payrollEmployeeQueries').doc(id);
  return db().runTransaction(async (tx: any) => {
    const snapshot = await tx.get(ref);
    const record = snapshot.data() as QueryRecord | undefined;
    if (!record || record.companyId !== who.cid || (!fromPayroll && record.uid !== who.ctx.uid)) {
      return fail(404, 'Payroll query not found.');
    }
    if (fromPayroll && record.uid === who.ctx.uid) return fail(403, 'Another payroll manager must handle your query.');
    if (fromPayroll && record.status === 'RESOLVED') return fail(409, 'The employee can reopen this query by replying.');
    if (record.messages.length >= 100) return fail(409, 'This query has reached its message limit. Submit a new query with this reference.');
    const at = nowIso();
    const updated: QueryRecord = {
      ...record,
      status: resolve ? 'RESOLVED' : 'OPEN',
      messages: [...record.messages, { author: fromPayroll ? 'PAYROLL' : 'EMPLOYEE', authorUid: who.ctx.uid, text, at }],
      updatedAt: at,
    };
    tx.set(ref, updated);
    return ok({ item: present(id, updated) });
  });
}
