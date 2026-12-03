/**
 * OpenAI settings and the monthly call limit per company (AI_MONTHLY_CALLS, default 500), so a loop or a busy week
 * cannot run up a bill. Without OPENAI_API_KEY the AI features stay quietly off.
 * Env: OPENAI_API_KEY, AI_MONTHLY_CALLS.
 */
import { adminDb } from './firebaseAdmin.js';

export const aiKey = (): string => {
  const k = (process.env.OPENAI_API_KEY || '').trim();
  return !k || k === 'MY_OPENAI_API_KEY' ? '' : k;
};
export const aiEnabled = () => !!aiKey();
export const monthlyCap = () => { const n = Number(process.env.AI_MONTHLY_CALLS); return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 500; };
const thisMonth = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7);

/** Reserves one call, or says why not. Done in a transaction so parallel requests cannot all slip under the limit. */
export async function reserveAiCall(cid: string): Promise<string> {
  const ref = adminDb().collection('aiUsage').doc(`${cid}_${thisMonth()}`);
  const cap = monthlyCap();
  return adminDb().runTransaction(async (tx: any) => {
    const s = await tx.get(ref);
    const calls = s.exists ? Number((s.data() as any).calls || 0) : 0;
    if (calls >= cap) return `The monthly AI limit (${cap} calls) has been reached. It resets next month.`;
    tx.set(ref, { companyId: cid, month: thisMonth(), calls: calls + 1, updatedAt: new Date().toISOString() });
    return '';
  });
}
