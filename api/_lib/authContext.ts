/**
 * Verified request identity. Replaces the old spoofable `x-user-role` header.
 * The browser sends `Authorization: Bearer <Firebase ID token>`; we verify the signature with the
 * Admin SDK and read the company / permission claims that only the server can write.
 */
import { adminAuth } from './firebaseAdmin.js';
import { touchActivity } from './userActivity.js';
import { SERVICE_ENDED, featureMessage, hasFeature, serviceHasEnded } from './access.js';
import type { FeatureKey } from '../../shared/billing.js';
import { hasPerm, type TenantClaims } from '../../shared/permissions.js';

export interface AuthContext {
  uid: string;
  email: string;
  companyId: string | null;
  companyStatus: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | null;
  perms: string[];
  isCompanyAdmin: boolean;
  isPlatformAdmin: boolean;
  /** Group administrators can switch between the organisations of their account. */
  isGroupAdmin?: boolean;
  accountId?: string | null;
  /** The organisation the person's employee record belongs to (differs from companyId while switched). */
  homeCompanyId?: string | null;
}

export class AuthError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function header(headers: Record<string, any> | undefined, name: string): string {
  if (!headers) return '';
  const v = headers[name] ?? headers[name.toLowerCase()];
  return Array.isArray(v) ? String(v[0] || '') : String(v || '');
}

export async function authenticate(headers: Record<string, any> | undefined): Promise<AuthContext> {
  const raw = header(headers, 'authorization');
  const token = raw.replace(/^Bearer\s+/i, '').trim();
  if (!token) throw new AuthError(401, 'Sign in required.');

  let decoded: any;
  try {
    decoded = await adminAuth().verifyIdToken(token);
  } catch {
    throw new AuthError(401, 'Your session has expired. Please sign in again.');
  }

  const claims = decoded as TenantClaims & Record<string, any>;
  // Feeds the Founders Dashboard's active-user counts. Throttled to one write an hour per person; never blocks or fails a request.
  await touchActivity(decoded.uid, claims.cid ? String(claims.cid) : null);
  return {
    uid: decoded.uid,
    email: String(decoded.email || '').toLowerCase(),
    companyId: claims.cid ? String(claims.cid) : null,
    companyStatus: (claims.cs as AuthContext['companyStatus']) || null,
    perms: Array.isArray(claims.perms) ? claims.perms.map(String) : [],
    isCompanyAdmin: claims.adm === true,
    isPlatformAdmin: claims.pa === true,
    isGroupAdmin: claims.ga === true && !!claims.aid,
    accountId: claims.aid ? String(claims.aid) : null,
    homeCompanyId: claims.hid ? String(claims.hid) : null,
  };
}

/** Requires a signed-in user whose company is approved and active. Platform admins pass without a company. */
export async function requireActiveTenant(headers: Record<string, any> | undefined): Promise<AuthContext> {
  const ctx = await authenticate(headers);
  if (ctx.isPlatformAdmin) return ctx;
  if (!ctx.companyId) throw new AuthError(403, 'Your account is not linked to a company.');
  if (ctx.companyStatus === 'PENDING') throw new AuthError(403, 'Your company is awaiting approval.');
  if (ctx.companyStatus !== 'ACTIVE') throw new AuthError(403, 'Your company account is not active.');
  if (await serviceHasEnded(ctx.companyId)) throw new AuthError(402, SERVICE_ENDED);
  return ctx;
}

export async function requirePermission(headers: Record<string, any> | undefined, ...anyOf: string[]): Promise<AuthContext> {
  const ctx = await requireActiveTenant(headers);
  if (ctx.isCompanyAdmin) return ctx;
  if (!anyOf.some((p) => hasPerm(ctx.perms, p))) {
    throw new AuthError(403, 'You do not have permission to do this.');
  }
  return ctx;
}

export async function requirePlatformAdmin(headers: Record<string, any> | undefined): Promise<AuthContext> {
  const ctx = await authenticate(headers);
  if (!ctx.isPlatformAdmin) throw new AuthError(403, 'Platform administrators only.');
  return ctx;
}

/**
 * For a router that serves one module: the refusal to send when the caller's plan does not include it, or null to carry on.
 * It only ever refuses a signed-in company user; anything else (public links, cron, bad tokens) is left to the router's own checks.
 */
export async function featureGate(headers: Record<string, any> | undefined, feature: FeatureKey): Promise<{ status: number; json: { success: false; error: string } } | null> {
  if (!header(headers, 'authorization')) return null;
  let ctx: AuthContext;
  try {
    ctx = await authenticate(headers);
  } catch {
    return null;
  }
  if (ctx.isPlatformAdmin || !ctx.companyId || ctx.companyStatus !== 'ACTIVE') return null;
  if (await hasFeature(ctx.companyId, feature)) return null;
  return { status: 403, json: { success: false, error: featureMessage(feature) } };
}

export function authErrorResponse(err: unknown): { status: number; json: { success: false; error: string } } | null {
  if (err instanceof AuthError) return { status: err.status, json: { success: false, error: err.message } };
  return null;
}
