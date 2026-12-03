/**
 * One profile photo per person, whichever screen it was uploaded on (account menu or employee profile page).
 *
 * Kept in `profilePhotos`. Photos saved earlier may be only in `employeeProfiles.photo`, so reading checks both.
 */
import { adminDb } from './firebaseAdmin.js';

const key = (cid: string, uid: string) => `${cid}__${uid}`;

export async function readProfilePhoto(cid: string, uid: string): Promise<string> {
  for (const name of ['profilePhotos', 'employeeProfiles']) {
    const snap = await adminDb().collection(name).doc(key(cid, uid)).get();
    const photo = snap.exists ? String((snap.data() as any).photo || '') : '';
    if (photo) return photo;
  }
  return '';
}

/** An empty photo removes it from both places. The caller checks permission and the image itself. */
export async function writeProfilePhoto(cid: string, uid: string, photo: string, by: string): Promise<void> {
  const stamp = { companyId: cid, uid, updatedAt: new Date().toISOString() };
  const db = adminDb();
  const own = db.collection('profilePhotos').doc(key(cid, uid));
  const old = db.collection('employeeProfiles').doc(key(cid, uid));
  const batch = db.batch();
  if (photo) batch.set(own, { ...stamp, photo });
  else batch.delete(own);
  if (!photo && (await old.get()).exists) batch.set(old, { ...stamp, photo, updatedBy: by }, { merge: true });
  await batch.commit();
}
