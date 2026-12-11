/**
 * What a company may use right now, from its account's subscription (see shared/billing.ts).
 * No subscription means no restriction: companies that were never given a plan keep working exactly as before.
 *
 * Checked on the server in two places: `requireActiveTenant` stops everything once service has ended, and `featureGate`
 * stops the routes of a module that the plan does not include. Hiding things on screen is only for convenience.
 */
import { adminDb } from './firebaseAdmin.js';
import { accountFeatures, featureLabel, isExpired, type AccountFeatureSettings, type FeatureKey, type Subscription } from '../../shared/billing.js';

export const SERVICE_ENDED = "Your company's subscription has ended. Ask your company administrator to renew it.";

export interface CompanyAccess {
  accountId: string;
  subscription: Subscription | null;
  account: AccountFeatureSettings | null;
}

// A short memory so one screen's many requests do not each look the subscription up. Expiry itself is always judged
// against the current time, so service stops at the exact minute; only a CHANGE to the plan can take this long to reach another server.
const TTL_MS = 20_000;
const cache = new Map<string, { at: number; value: CompanyAccess }>();
export const clearAccessCache = () => cache.clear();

export async function companyAccess(companyId: string): Promise<CompanyAccess> {
  const hit = cache.get(companyId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const company = await adminDb().collection('companies').doc(companyId).get();
  const accountId = String((company.data() as any)?.accountId || `acc_${companyId}`);
  const [sub, acc] = await Promise.all([
    adminDb().collection('subscriptions').doc(accountId).get(),
    adminDb().collection('accounts').doc(accountId).get(),
  ]);
  const value: CompanyAccess = { accountId, subscription: sub.exists ? (sub.data() as Subscription) : null, account: acc.exists ? (acc.data() as AccountFeatureSettings) : null };
  cache.set(companyId, { at: Date.now(), value });
  return value;
}

/** Like companyAccess, but a database hiccup never locks a company out. */
async function safeAccess(companyId: string): Promise<CompanyAccess | null> {
  try {
    return await companyAccess(companyId);
  } catch (err: any) {
    console.warn('[access] could not check the subscription:', err?.message || err);
    return null;
  }
}

export async function serviceHasEnded(companyId: string, now: Date = new Date()): Promise<boolean> {
  const a = await safeAccess(companyId);
  return !!a?.subscription && isExpired(a.subscription, now);
}

/** The modules the company may use (plan + time-limited extras, minus any switched off), or null for "everything". */
export async function planFeatures(companyId: string): Promise<string[] | null> {
  const a = await safeAccess(companyId);
  return a ? accountFeatures(a.subscription, a.account) : null;
}

export const featureMessage = (f: FeatureKey) => `${featureLabel(f)} is not part of your company's plan.`;

export async function hasFeature(companyId: string, feature: FeatureKey): Promise<boolean> {
  const list = await planFeatures(companyId);
  return !list || list.includes(feature);
}
