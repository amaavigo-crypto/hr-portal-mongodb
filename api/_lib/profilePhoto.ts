/**
 * One profile photo per person, whichever screen it was uploaded on (account menu or employee profile page).
 *
 * It is kept in two places, `profilePhotos` and `employeeProfiles.photo`. Every change is written to both. Photos saved
 * before that may be in only one, so reading checks `profilePhotos` first and then the employee profile.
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
  const own = adminDb().collection('profilePhotos').doc(key(cid, uid));
  if (photo) await own.set({ ...stamp, photo });
  else await own.delete();
  const ref = adminDb().collection('employeeProfiles').doc(key(cid, uid));
  const cur = await ref.get();
  await ref.set(JSON.parse(JSON.stringify({ ...(cur.exists ? cur.data() : {}), ...stamp, photo, updatedBy: by })));
}
