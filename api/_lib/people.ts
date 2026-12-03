/** Small reads of the company and its people, and company email. */
import { adminDb } from './firebaseAdmin.js';
import { dispatchLiveEmail } from './serverEmail.js';

export interface Person { uid: string; docId: string; name: string; email: string; department: string; departmentId: string; perms: string[]; role: string; active: boolean }

const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

const toPerson = (id: string, x: any): Person => ({
  uid: String(x.authUid || id), docId: id, name: str(x.name, 120) || str(x.email, 120), email: str(x.email, 160).toLowerCase(),
  department: str(x.departmentName, 80), departmentId: str(x.departmentId, 128), perms: Array.isArray(x.perms) ? x.perms : [],
  role: str(x.role, 20), active: x.active !== false,
});

export async function loadPeople(companyId: string): Promise<Person[]> {
  const snap = await adminDb().collection('employees').where('companyId', '==', companyId).get();
  return snap.docs.map((d: any) => toPerson(d.id, d.data()));
}

export async function personByUid(companyId: string, uid: string): Promise<Person | null> {
  const direct = await adminDb().collection('employees').doc(uid).get();
  let d: any = direct.exists ? direct : null;
  if (!d) {
    const q = await adminDb().collection('employees').where('authUid', '==', uid).where('companyId', '==', companyId).limit(1).get();
    d = q.empty ? null : q.docs[0];
  }
  if (!d || d.data().companyId !== companyId) return null;
  return toPerson(d.id, d.data());
}

export async function companyLabel(companyId: string): Promise<string> {
  const snap = await adminDb().collection('companies').doc(companyId).get();
  return str((snap.data() as any)?.name, 80) || 'Your company';
}

export async function notify(companyId: string, to: string[], subject: string, body: string): Promise<void> {
  const list = Array.from(new Set(to.map((x) => x.trim().toLowerCase()).filter((x) => /^\S+@\S+\.\S+$/.test(x))));
  if (list.length === 0) return;
  try {
    const fromName = await companyLabel(companyId);
    await Promise.all(list.map((t) => dispatchLiveEmail({ to: t, recipientName: '', subject, body, fromName }).catch(() => null)));
  } catch (err: any) {
    console.warn('[email] could not send:', err?.message || err);
  }
}
