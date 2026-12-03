/** What one person may read, and what they still have to acknowledge. Used by the Ask HR document tools. */
import { adminDb } from './firebaseAdmin.js';
import type { AuthContext } from './authContext.js';
import { personByUid } from './people.js';
import { hasPerm } from '../../shared/permissions.js';

const DEPT_ALL = /^all\s+departments?$/i;
const norm = (v: unknown) => String(v || '').trim().toLowerCase();
const dayOf = (v: unknown) => String(v || '').slice(0, 10);
/** Keeps reads small: versions carry whole files. */
const slim = (q: any, ...fields: string[]) => (typeof q.select === 'function' ? q.select(...fields) : q);

/** The published documents this person may open. */
export async function readableDocuments(ctx: AuthContext) {
  const cid = ctx.companyId as string;
  const db = adminDb();
  const person = await personByUid(cid, ctx.uid);
  const [vers, docs] = await Promise.all([
    slim(db.collection('versions').where('companyId', '==', cid).where('status', '==', 'PUBLISHED'),
      'documentMasterId', 'documentId', 'documentTitle', 'versionNumber', 'effectiveFrom', 'publishedAt', 'createdAt').get(),
    db.collection('documents').where('companyId', '==', cid).get(),
  ]);
  const deptId = norm(person?.departmentId);
  const deptName = norm(person?.department);
  // People who write or approve documents see all of them; everyone else sees what their department may read.
  const seesAll = ctx.isCompanyAdmin || ['doc.create', 'doc.review', 'doc.publish'].some((p) => hasPerm(ctx.perms, p));

  const master = new Map<string, any>(docs.docs.map((d: any) => [d.id, d.data()]));
  const items: { id: string; documentId: string; title: string; category: string; versionNumber: string; date: string }[] = [];
  for (const d of vers.docs) {
    const v: any = d.data();
    const m = master.get(String(v.documentMasterId)) || {};
    if (m.active === false) continue;
    if (!seesAll && /specific department/i.test(String(m.confidentiality || ''))) {
      const dn = norm(m.departmentName);
      const di = norm(m.departmentId);
      const allowed = DEPT_ALL.test(dn) || (!!dn && dn === deptName) || (!!di && di === deptId);
      if (!allowed) continue;
    }
    items.push({
      id: d.id, documentId: String(v.documentId || ''), title: String(v.documentTitle || m.title || ''), category: String(m.category || ''),
      versionNumber: String(v.versionNumber || ''), date: dayOf(v.effectiveFrom || v.publishedAt || v.createdAt),
    });
  }
  return items.sort((a, b) => a.title.localeCompare(b.title));
}

/** The person's own pending and completed acknowledgements, or null when acknowledging is not turned on for them. */
export async function myAcknowledgements(ctx: AuthContext) {
  if (!(ctx.isCompanyAdmin || hasPerm(ctx.perms, 'doc.acknowledge'))) return null;
  const cid = ctx.companyId as string;
  const db = adminDb();
  const person = await personByUid(cid, ctx.uid);
  const ids = Array.from(new Set([ctx.uid, person?.docId].filter(Boolean) as string[]));
  const [pub, ...mine] = await Promise.all([
    slim(db.collection('versions').where('companyId', '==', cid).where('status', '==', 'PUBLISHED'), 'documentId').get(),
    ...ids.map((id) => db.collection('acknowledgments').where('companyId', '==', cid).where('employeeId', '==', id).get()),
  ]);
  const live = new Set<string>(pub.docs.map((d: any) => d.id));
  const seen = new Set<string>();
  const active: { documentId: string; title: string; versionNumber: string; at: string }[] = [];
  const completed: typeof active = [];
  for (const snap of mine) {
    for (const d of snap.docs) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const a: any = d.data();
      const row = { documentId: String(a.documentId || ''), title: String(a.documentTitle || ''), versionNumber: String(a.versionNumber || ''), at: dayOf(a.acknowledgedAt || a.createdAt) };
      if (a.status === 'PENDING') {
        if (a.documentVersionId && !live.has(String(a.documentVersionId))) continue; // an older version's record is stale
        active.push(row);
      } else if (a.status === 'ACKNOWLEDGED') completed.push(row);
    }
  }
  completed.sort((a, b) => b.at.localeCompare(a.at));
  return { active, completed };
}
