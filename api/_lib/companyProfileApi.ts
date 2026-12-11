/**
 * The details a company gave when it registered (mobile, head office, branches, GSTIN).
 *  - Company administrators see and edit them under Administration > Company details.
 *  - HR may see them and choose to use a branch as a leave location. Nothing becomes a leave location by itself.
 *  - Platform administrators see them when reviewing a company, and may correct them (invoices need the head office).
 */
import { randomBytes } from 'node:crypto';
import { adminDb } from './firebaseAdmin.js';
import { AuthError, authenticate, authErrorResponse, requireActiveTenant, type AuthContext } from './authContext.js';
import { checkProfile, emptyProfile, type Branch, type CompanyProfile } from '../../shared/companyProfile.js';
import { DEFAULT_WEEKLY_OFF, nationalHolidays } from '../../shared/leaveEngine.js';
import { hasPerm } from '../../shared/permissions.js';

export interface ProfileOut { status: number; json: any }
const db = () => adminDb();
const ok = (extra: Record<string, unknown> = {}): ProfileOut => ({ status: 200, json: { success: true, ...extra } });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}): ProfileOut => ({ status, json: { success: false, error, ...extra } });
const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

export const newBranchId = () => `b${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;

export interface StoredProfile extends CompanyProfile {
  companyId: string;
  /** The plan picked at registration, for the platform admin to see when approving. */
  requested?: { planId: string; planName: string; cycle: string; seats: number } | null;
  updatedAt: string;
}

export async function loadProfile(companyId: string): Promise<StoredProfile | null> {
  const snap = await db().collection('companyProfiles').doc(companyId).get();
  return snap.exists ? (snap.data() as StoredProfile) : null;
}

const mayEdit = (c: AuthContext) => c.isPlatformAdmin || c.isCompanyAdmin;
const mayUseForLeave = (c: AuthContext) => c.isCompanyAdmin || hasPerm(c.perms, 'leave.manage');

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
  if (!mayEdit(ctx) && !mayUseForLeave(ctx)) return fail(403, 'Only HR and company administrators can see company details.');
  const company = await db().collection('companies').doc(companyId).get();
  if (!company.exists) return fail(404, 'Company not found.');
  const stored = await loadProfile(companyId);
  return ok({
    logo: String((company.data() as any)?.logoUrl || ''),
    profile: stored || { ...emptyProfile(), companyId },
    requested: stored?.requested || null, saved: !!stored,
    canEdit: mayEdit(ctx), canUseForLeave: !ctx.isPlatformAdmin && mayUseForLeave(ctx),
  });
}

/** Renaming a branch that is used for leave renames its location too. */
async function renameLocations(companyId: string, branches: Branch[], by: string, byUid: string): Promise<void> {
  const linked = branches.filter((b) => b.leaveLocationId);
  if (!linked.length) return;
  const { loadSettings } = await import('./leaveCore.js');
  const { settings, configured } = await loadSettings(companyId);
  if (!configured || settings.requireApproval) return; // policy changes then go through approval in Leave setup
  let changed = false;
  const locations = settings.locations.map((l) => {
    const branch = linked.find((b) => b.leaveLocationId === l.id && l.id === `br_${b.id}`);
    if (!branch || branch.name === l.name) return l;
    changed = true;
    return { ...l, name: branch.name };
  });
  if (changed) {
    const { saveSettings } = await import('./leaveApi.js');
    await saveSettings(companyId, { ...settings, locations }, by, byUid);
  }
}

async function save(headers: Record<string, any>, body: any): Promise<ProfileOut> {
  const { ctx, companyId } = await caller(headers, body);
  if (!mayEdit(ctx)) return fail(403, 'Only the company administrator can change company details.');
  if (!(await db().collection('companies').doc(companyId).get()).exists) return fail(404, 'Company not found.');
  const stored = await loadProfile(companyId);
  const { profile, problems } = checkProfile(body.profile, newBranchId);
  if (Object.keys(problems).length) return fail(400, Object.values(problems)[0], { problems });
  // The leave link is set only by the "Use as leave location" choice, never by what the browser sends.
  const links = new Map((stored?.branches || []).map((b) => [b.id, b.leaveLocationId]));
  profile.branches = profile.branches.map(({ leaveLocationId: _ignored, ...b }) => (links.get(b.id) ? { ...b, leaveLocationId: links.get(b.id) } : b));
  const next: StoredProfile = { ...profile, companyId, requested: stored?.requested || null, updatedAt: new Date().toISOString() };
  await db().collection('companyProfiles').doc(companyId).set(clean(next));
  await renameLocations(companyId, next.branches, ctx.email, ctx.uid).catch((e) => console.warn('[company] could not rename a leave location:', e?.message || e));
  return ok({ profile: next });
}

/** Company logo, used on payslips and the careers page: a PNG, JPEG or WebP image of at most 300 KB, or '' to remove it. */
export const LOGO_PATTERN = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/;
async function saveLogo(headers: Record<string, any>, body: any): Promise<ProfileOut> {
  const { ctx, companyId } = await caller(headers, body);
  if (!mayEdit(ctx)) return fail(403, 'Only the company administrator can change the logo.');
  if (!(await db().collection('companies').doc(companyId).get()).exists) return fail(404, 'Company not found.');
  const logo = String(body.logo || '');
  if (logo && !LOGO_PATTERN.test(logo)) return fail(400, 'Upload a PNG, JPEG or WebP image.');
  if (logo.length > 410_000) return fail(400, 'The logo must be 300 KB or smaller.');
  await db().collection('companies').doc(companyId).update({ logoUrl: logo, updatedAt: new Date().toISOString() });
  return ok({ logo });
}

/**
 * Turns "Use as leave location" on or off for one branch. Turning it off only removes the link:
 * the location, its holidays and anyone assigned to it stay in Leave setup.
 */
async function branchLeave(headers: Record<string, any>, body: any): Promise<ProfileOut> {
  const ctx = await requireActiveTenant(headers);
  if (!ctx.companyId || !mayUseForLeave(ctx)) return fail(403, 'Only HR or the company administrator can do this.');
  const stored = await loadProfile(ctx.companyId);
  const branch = stored?.branches.find((b) => b.id === String(body.branchId || ''));
  if (!stored || !branch) return fail(404, 'Branch not found. Save your branches first.');
  const write = async (leaveLocationId?: string) => {
    const branches = stored.branches.map((b) => {
      if (b.id !== branch.id) return b;
      const { leaveLocationId: _old, ...rest } = b;
      return leaveLocationId ? { ...rest, leaveLocationId } : rest;
    });
    const next = { ...stored, branches, updatedAt: new Date().toISOString() };
    await db().collection('companyProfiles').doc(ctx.companyId!).set(clean(next));
    return ok({ profile: next });
  };
  if (body.use !== true) return write(undefined);

  const { loadSettings } = await import('./leaveCore.js');
  const { settings, configured } = await loadSettings(ctx.companyId);
  if (!configured) return fail(409, 'Set up Leave & Attendance first, then use this branch as a leave location.');
  const ownId = `br_${branch.id}`;
  const existing = settings.locations.find((l) => l.id === ownId) || settings.locations.find((l) => l.name.trim().toLowerCase() === branch.name.toLowerCase());
  if (existing) return write(existing.id);
  if (settings.requireApproval) return fail(409, `Leave policy changes need approval in your company. Add "${branch.name}" as a location in the leave policy draft, then switch this on to link it.`);
  if (settings.locations.length >= 30) return fail(409, 'Leave setup already has the most locations it can hold (30).');
  const year = new Date(Date.now() + 5.5 * 3600_000).getUTCFullYear();
  const first = settings.locations[0];
  const location = {
    id: ownId, name: branch.name,
    weeklyOff: { ...(first?.weeklyOff || DEFAULT_WEEKLY_OFF) },
    holidays: (first?.holidays || nationalHolidays(year)).map((h) => ({ ...h })),
  };
  const { saveSettings } = await import('./leaveApi.js');
  await saveSettings(ctx.companyId, { ...settings, locations: [...settings.locations, location] }, ctx.email, ctx.uid);
  return write(ownId);
}

export async function routeCompanyProfile(r: { method: string; action: string; headers: Record<string, any>; body: any }): Promise<ProfileOut> {
  try {
    if (r.method !== 'POST') return fail(405, 'Method not allowed.');
    const body = r.body && typeof r.body === 'object' ? r.body : {};
    if (r.action === 'company-profile-get') return await get(r.headers, body);
    if (r.action === 'company-profile-save') return await save(r.headers, body);
    if (r.action === 'company-branch-leave') return await branchLeave(r.headers, body);
    if (r.action === 'company-logo-save') return await saveLogo(r.headers, body);
    return fail(404, 'Unknown request.');
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return known;
    console.error('[company] error:', err);
    return fail(500, err?.message || 'Request failed.');
  }
}
