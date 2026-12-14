/** The published plans as the public pricing page sees them. Cached briefly; any problem means "no plans", so the site still loads. */
import { publicPlan, type PublicPlan } from '../../shared/billing.js';
import { publishedPlans } from './billingApi.js';

let cache: { plans: PublicPlan[]; at: number } | null = null;

export async function loadLandingPlans(): Promise<PublicPlan[]> {
  if (cache && Date.now() - cache.at < 60_000) return cache.plans;
  try {
    cache = { plans: (await publishedPlans()).map(publicPlan), at: Date.now() };
    return cache.plans;
  } catch (err: any) {
    console.warn('[landing] could not read the plans:', err?.message || err);
    return cache?.plans || [];
  }
}
