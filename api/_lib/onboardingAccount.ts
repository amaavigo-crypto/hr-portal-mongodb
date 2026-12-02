/**
 * The new joiner's own account in this app, tied to their onboarding record.
 *
 * It is created when onboarding starts, with the onboarding employee ID, but stays blocked (inactive, no sign-in, left out of
 * active-staff lists) until HR verifies the documents. Then it is switched on and the sign-in invite is emailed.
 * An account that already existed for the email is only linked: it is never switched on, off or invited from here.
 * Everything is best effort: a problem is written to `accountNote` for HR and never stops onboarding.
 */
import { adminDb } from './firebaseAdmin.js';
import { createBlockedJoinerAccount, inviteJoiner, setJoinerActive } from './tenantAdmin.js';
import { profileId, profileOf } from './leaveCore.js';
import { usesLegacySource } from './recruitmentData.js';

export interface AccountPatch {
  employeeUid?: string;
  accountOrigin?: 'CREATED' | 'LINKED';
  accountState?: 'BLOCKED' | 'ACTIVE' | 'DISABLED';
  accountEmpId?: string;
  accountNote?: string;
  inviteSentAt?: string;
}

const VERIFIED = ['ACCOUNTS_PENDING', 'READY_FOR_JOINING', 'ONBOARDED'];
export const documentsVerified = (status: string) => VERIFIED.includes(status);

/** The joining date drives payroll, attendance and leave, so nothing is counted before it. */
export async function saveJoinDate(cid: string, uid: string, joinDate: string): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(joinDate)) return;
  const prev = await profileOf(cid, uid);
  await adminDb().collection('leaveProfiles').doc(profileId(cid, uid))
    .set(JSON.parse(JSON.stringify({ ...(prev || {}), uid, companyId: cid, joinDate, updatedAt: new Date().toISOString() })));
}

/** Creates the blocked account, or links the one that already exists for this email. Does nothing if already linked. */
export async function ensureAccount(cid: string, rec: any): Promise<AccountPatch> {
  if (rec.employeeUid) return {};
  try {
    const email = String(rec.email || '').trim().toLowerCase();
    const found = await adminDb().collection('employees').where('companyId', '==', cid).where('email', '==', email).get();
    if (found.docs[0]) {
      const emp: any = found.docs[0].data();
      const uid = String(emp.authUid || found.docs[0].id);
      // An account made by an earlier onboarding of this person is still ours to switch on and off.
      const earlier = await adminDb().collection('onboardings').where('companyId', '==', cid).where('employeeUid', '==', uid).get();
      const ours = earlier.docs.some((d: any) => d.data().accountOrigin === 'CREATED');
      const active = emp.active !== false;
      const notes: string[] = [];
      if (String(emp.empId || '') !== String(rec.employeeId || '')) notes.push(`This account has employee ID ${emp.empId || '(none)'}, but onboarding gave ${rec.employeeId}. Check which one to keep.`);
      if (!ours && !active) notes.push('This account is inactive. It was not switched on; do that in Administration > Users if it is the same person.');
      return { employeeUid: uid, accountOrigin: ours ? 'CREATED' : 'LINKED', accountState: active ? 'ACTIVE' : ours ? 'BLOCKED' : 'DISABLED', accountEmpId: String(emp.empId || ''), accountNote: notes.join(' ') };
    }
    const made = await createBlockedJoinerAccount(cid, { name: rec.name, email, title: rec.designation, empId: rec.employeeId });
    const patch: AccountPatch = {
      employeeUid: made.uid, accountOrigin: 'CREATED', accountState: 'BLOCKED', accountEmpId: made.empId,
      accountNote: made.empId === rec.employeeId ? '' : `${rec.employeeId} was already taken, so the account has employee ID ${made.empId}.`,
    };
    try { await saveJoinDate(cid, made.uid, String(rec.onboardingDate || '')); }
    catch { patch.accountNote = `${patch.accountNote} The joining date could not be saved; set it in Leave > People.`.trim(); }
    return patch;
  } catch (e: any) {
    return { accountNote: `Account not created: ${e?.message || 'unknown problem'}` };
  }
}

/** A withdrawn offer or a rejected candidate must never get access, whatever stage the onboarding record is at. */
export async function accessBlocker(cid: string, rec: any): Promise<string> {
  if (rec.offerId) {
    const offer = (await adminDb().collection('hiringItems').doc(String(rec.offerId)).get()).data() as any;
    if (offer?.status === 'WITHDRAWN') return 'The offer was withdrawn.';
  }
  // Same record id as onboarding.ts uses: the home company's older records have no company prefix.
  const statusId = usesLegacySource(cid) ? String(rec.applicationId) : `${cid}__${rec.applicationId}`;
  const status = (await adminDb().collection('candidateStatuses').doc(statusId).get()).data() as any;
  return status?.status === 'REJECTED' ? 'This candidate is marked Rejected.' : '';
}

/** After the documents are verified: switches on an account that onboarding created and emails the sign-in invite. */
export async function grantAccess(cid: string, rec: any, origin?: string): Promise<AccountPatch> {
  const made = await ensureAccount(cid, rec);
  const cur = { ...rec, ...made };
  if (!cur.employeeUid || cur.accountOrigin !== 'CREATED') return made;
  const blocker = await accessBlocker(cid, cur);
  if (blocker) return { ...made, accountNote: `${blocker} The account was not switched on.` };
  try {
    if (cur.accountState === 'ACTIVE') {
      // Already switched on once. If someone has turned it off since (say the person left), never turn it back on from here.
      const emp = (await adminDb().collection('employees').doc(cur.employeeUid).get()).data() as any;
      if (!emp || emp.active === false) return { ...made, accountNote: 'This account has been switched off in Administration > Users, so no invitation was sent.' };
    } else {
      await saveJoinDate(cid, cur.employeeUid, String(cur.onboardingDate || ''));
      await setJoinerActive(cid, cur.employeeUid, true);
    }
  } catch (e: any) {
    return { ...made, accountNote: `The account could not be switched on: ${e?.message || 'unknown problem'}` };
  }
  const on: AccountPatch = { ...made, accountState: 'ACTIVE' };
  try {
    const sent = await inviteJoiner(cid, cur.employeeUid, origin);
    return sent
      ? { ...on, inviteSentAt: new Date().toISOString(), accountNote: made.accountNote || '' }
      : { ...on, accountNote: 'The account is on, but the invitation email could not be sent. Check the email settings, then send it again.' };
  } catch (e: any) {
    return { ...on, accountNote: `The account is on, but the invitation could not be sent: ${e?.message || 'unknown problem'}` };
  }
}

/** Onboarding stopped, rejected or offer withdrawn: only an account that onboarding created is switched off. */
export async function revokeAccess(cid: string, rec: any): Promise<AccountPatch> {
  if (!rec?.employeeUid || rec.accountOrigin !== 'CREATED' || rec.status === 'ONBOARDED') return {};
  try {
    await setJoinerActive(cid, rec.employeeUid, false);
    return { accountState: 'DISABLED', accountNote: '' };
  } catch (e: any) {
    return { accountNote: `The account could not be switched off. Do it in Administration > Users. (${e?.message || 'unknown problem'})` };
  }
}
