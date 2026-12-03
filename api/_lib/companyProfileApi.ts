/**
 * The details a company gave when it registered (mobile, head office, branches, GSTIN).
 *  - Company administrators see and edit them under Administration > Company details.
 *  - Platform administrators see them when reviewing a company, and may correct them .
 */
import { randomBytes } from 'node:crypto';
import { adminDb } from './firebaseAdmin.js';
import { AuthError, authenticate, authErrorResponse, requireActiveTenant, type AuthContext } from './authContext.js';
import { checkProfile, emptyProfile, type CompanyProfile } from '../../shared/companyProfile.js';

export interface ProfileOut { status: number; json: any }
const db = () => adminDb();
const ok = (extra: Record<string, unknown> = {}): ProfileOut => ({ status: 200, json: { success: true, ...extra } });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}): ProfileOut => ({ status, json: { success: false, error, ...extra } });
const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

export const newBranchId = () => `b${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;

export interface StoredProfile extends CompanyProfile {
  companyId: string;
  updatedAt: string;
}

export async function loadProfile(companyId: string): Promise<StoredProfile | null> {
  const snap = await db().collection('companyProfiles').doc(companyId).get();
  return snap.exists ? (snap.data() as StoredProfile) : null;
}

const mayEdit = (c: AuthContext) => c.isPlatformAdmin || c.isCompanyAdmin;

async function caller(headers: Record<string, any>, body: any): Promise<{ ctx: AuthContext; companyId: string }> {
  const first = await authenticate(headers);
  if (first.isPlatformAdmin) {
    const companyId = String(body?.companyId || '').slice(0, 128);
    if (!companyId) throw new AuthError(400, 'Choose a company.');
    return { ctx: first, companyId };
  }
  const ctx = await requireActiveTenant(headers);
  // A company user only ever reaches their own company, whatever the request says.
  return { ctx, companyId: ctx.companyId! };
}

async function get(headers: Record<string, any>, body: any): Promise<ProfileOut> {
  const { ctx, companyId } = await caller(headers, body);
  if (!mayEdit(ctx)) return fail(403, 'Only company administrators can see company details.');
  const company = await db().collection('companies').doc(companyId).get();
  if (!company.exists) return fail(404, 'Company not found.');
  const stored = await loadProfile(companyId);
  return ok({ profile: stored || { ...emptyProfile(), companyId }, saved: !!stored, canEdit: true });
}

async function save(headers: Record<string, any>, body: any): Promise<ProfileOut> {
  const { ctx, companyId } = await caller(headers, body);
  if (!mayEdit(ctx)) return fail(403, 'Only the company administrator can change company details.');
  if (!(await db().collection('companies').doc(companyId).get()).exists) return fail(404, 'Company not found.');
  const { profile, problems } = checkProfile(body.profile, newBranchId);
  if (Object.keys(problems).length) return fail(400, Object.values(problems)[0], { problems });
  profile.branches = profile.branches.map(({ leaveLocationId: _ignored, ...b }) => b);
  const next: StoredProfile = { ...profile, companyId, updatedAt: new Date().toISOString() };
  await db().collection('companyProfiles').doc(companyId).set(clean(next));
  return ok({ profile: next });
}

export async function routeCompanyProfile(r: { method: string; action: string; headers: Record<string, any>; body: any }): Promise<ProfileOut> {
  try {
    if (r.method !== 'POST') return fail(405, 'Method not allowed.');
    const body = r.body && typeof r.body === 'object' ? r.body : {};
    if (r.action === 'company-profile-get') return await get(r.headers, body);
    if (r.action === 'company-profile-save') return await save(r.headers, body);
    return fail(404, 'Unknown request.');
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return known;
    console.error('[company] error:', err);
    return fail(500, err?.message || 'Request failed.');
  }
}
