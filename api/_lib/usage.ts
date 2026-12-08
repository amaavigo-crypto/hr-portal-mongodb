/**
 * What a customer has used against the limits of its plan: users, file storage and AI calls.
 * A user is an active employee with a login whose exit has not been completed.
 */
import { adminDb } from './firebaseAdmin.js';
import { AuthError } from './authContext.js';
import { companyAccess } from './access.js';

const db = () => adminDb();
const GB = 1024 ** 3;

export async function companiesOfAccount(accountId: string): Promise<any[]> {
  const found = await db().collection('companies').where('accountId', '==', accountId).get();
  if (!found.empty) return found.docs.map((d: any) => ({ ...(d.data() as any), id: d.id }));
  // Companies made before accounts existed are not linked yet; their account id is derived from their own id.
  const own = await db().collection('companies').doc(accountId.replace(/^acc_/, '')).get();
  return own.exists ? [{ ...(own.data() as any), id: own.id }] : [];
}

export async function companyUsers(companyId: string): Promise<number> {
  const [people, exits] = await Promise.all([
    db().collection('employees').where('companyId', '==', companyId).get(),
    db().collection('lifecycleExits').where('companyId', '==', companyId).where('status', '==', 'COMPLETED').get(),
  ]);
  const left = new Set(exits.docs.map((d: any) => String(d.data().uid)));
  return people.docs.filter((d: any) => {
    const e = d.data() as any;
    return e.active !== false && !!e.authUid && !left.has(String(e.authUid));
  }).length;
}

export async function accountUsers(accountId: string): Promise<number> {
  let total = 0;
  for (const c of await companiesOfAccount(accountId)) total += await companyUsers(c.id);
  return total;
}

/** Call before creating or reactivating a person. Companies without a subscription have no limit. */
export async function ensureSeatAvailable(companyId: string): Promise<void> {
  const { accountId, subscription } = await companyAccess(companyId);
  if (!subscription || subscription.seats <= 0) return;
  if ((await accountUsers(accountId)) < subscription.seats) return;
  throw new AuthError(403, `All ${subscription.seats} users your company has bought are in use. The company administrator can ask for more under Administration > Product info > Add users, or deactivate someone who has left.`);
}

/** Where uploaded files are kept, and which field holds the (base64) content. */
const FILE_STORES: [collection: string, field: string][] = [
  ['onboardingFiles', 'data'], ['leaveDocData', 'dataUrl'], ['resumeFiles', 'data'], ['lifecycleExitFiles', 'dataUrl'],
  ['payrollClaimFiles', 'data'], ['payrollClaimFiles', 'dataUrl'], ['employeeIdentityData', 'dataUrl'],
  ['employeeQualificationData', 'dataUrl'], ['profilePhotos', 'photo'],
];
/** The size of the file a base64 string (or data URL) stands for. */
export const base64Bytes = (v: unknown): number => {
  if (typeof v !== 'string' || !v) return 0;
  const body = v.startsWith('data:') ? v.slice(v.indexOf(',') + 1) : v;
  return Math.floor((body.length * 3) / 4);
};

async function measureCompany(companyId: string): Promise<number> {
  let bytes = 0;
  for (const [name, field] of FILE_STORES) {
    const snap = await db().collection(name).where('companyId', '==', companyId).get();
    snap.docs.forEach((d: any) => { bytes += base64Bytes(d.data()?.[field]); });
  }
  // Document files kept on the server's disk (their sizes are noted when they are uploaded).
  const uploads = await db().collection('storageUploads').where('companyId', '==', companyId).get();
  uploads.docs.forEach((d: any) => { bytes += Number(d.data()?.sizeBytes || 0); });
  const library = await db().collection('libraryEntries').where('companyId', '==', companyId).get();
  library.docs.forEach((d: any) => { bytes += Number(d.data()?.size || 0); });
  return bytes;
}

/** Adding up files means reading them, so the figure is kept and refreshed at most this often. */
const STORAGE_MAX_AGE_MS = 6 * 3600_000;

export async function companyStorageBytes(companyId: string): Promise<number> {
  const ref = db().collection('companyUsage').doc(companyId);
  const snap = await ref.get();
  const cached = snap.exists ? (snap.data() as any) : null;
  if (cached && Date.now() - Date.parse(cached.measuredAt) < STORAGE_MAX_AGE_MS) return Number(cached.storageBytes || 0);
  const storageBytes = await measureCompany(companyId);
  await ref.set({ companyId, storageBytes, measuredAt: new Date().toISOString() });
  return storageBytes;
}

export async function accountStorageBytes(accountId: string): Promise<number> {
  let total = 0;
  for (const c of await companiesOfAccount(accountId)) total += await companyStorageBytes(c.id);
  return total;
}

/** Call before storing a file. Refuses it when the plan's storage would be exceeded; otherwise counts it. */
export async function ensureStorageRoom(companyId: string | null | undefined, addBytes: number): Promise<void> {
  if (!companyId || addBytes <= 0) return;
  const { accountId, subscription } = await companyAccess(companyId);
  const limitGb = subscription?.terms.limits.storageGb || 0;
  if (!limitGb) return;
  if ((await accountStorageBytes(accountId)) + addBytes > limitGb * GB) {
    throw new AuthError(403, `This file does not fit: your company's plan includes ${limitGb} GB of storage and it is full. The company administrator can ask for an upgrade under Administration > Product info.`);
  }
  const ref = db().collection('companyUsage').doc(companyId);
  const snap = await ref.get();
  if (snap.exists) await ref.update({ storageBytes: Number((snap.data() as any).storageBytes || 0) + addBytes });
}
