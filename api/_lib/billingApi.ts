/**
 * Plans, subscriptions, payment requests and GST invoices (rules in shared/billing.ts).
 * Reached through /api/tenant/billing-<action>, so it uses no extra serverless function.
 *
 *  - public:          billing-public-plans
 *  - daily job:       billing-daily (CRON_SECRET)
 *  - platform admin:  billing-admin, billing-plan-*, billing-seller-save, billing-sub-*, billing-doc-*, billing-request-approve / -decline
 *  - company admin:   billing-info, billing-doc, billing-request, billing-request-withdraw (these work after service has ended)
 *
 * Payments are marked paid by the platform admin. A payment provider can be added later by calling `markPaid` from its webhook.
 */
import { randomBytes } from 'node:crypto';
import { adminDb } from './firebaseAdmin.js';
import { AuthError, authenticate, authErrorResponse, requirePlatformAdmin, type AuthContext } from './authContext.js';
import { clearAccessCache } from './access.js';
import { accountStorageBytes, accountUsers, companiesOfAccount } from './usage.js';
import { aiUsage } from './openaiHelper.js';
import { dispatchLiveEmail } from './serverEmail.js';
import { accountIdFor, ensureAccount } from './accounts.js';
import {
  DEFAULT_CUTOFF, FEATURES, PREFIX_PATTERN, REQUEST_LABEL, STATE_LABEL, addDays, changeCharge, cleanTerms, cutoffAt, cycleCharge,
  accountFeatures, cycleLabel, cycleOf, daysBetween, discountFor, dueReminder, effectiveFeatures, emptySeller, gstSplit, inr, invoiceNumber, isDate,
  isExpired, isPublished, istDate, legacyModules, money, offersCycle, periodEnd, periodLines, publicPlan, fyShort, sellerGaps, serviceState,
  type Applies, type BillingDoc, type BillingRequest, type CycleKey, type InvoiceLine, type Plan, type PlanTerms, type ReminderStage,
  type RequestKind, type SellerSettings, type Subscription,
} from '../../shared/billing.js';
import { INDIAN_STATES, GSTIN_PATTERN, stateCode, type CompanyProfile } from '../../shared/companyProfile.js';

export interface BillingIn { method: string; action: string; headers: Record<string, any>; body: any }
export interface BillingOut { status: number; json: any }
export interface BillingDeps { syncCompanyUsers: (companyId: string) => Promise<unknown> }

const db = () => adminDb();
const nowIso = () => new Date().toISOString();
const newId = (p: string) => `${p}_${Date.now().toString(36)}${randomBytes(4).toString('hex')}`;
const ok = (extra: Record<string, unknown> = {}): BillingOut => ({ status: 200, json: { success: true, ...extra } });
const fail = (status: number, error: string): BillingOut => ({ status, json: { success: false, error } });
const str = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);
const bad = (message: string): never => { throw new AuthError(400, message); };
const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

async function all<T>(collection: string): Promise<T[]> {
  const snap = await db().collection(collection).get();
  return snap.docs.map((d: any) => ({ ...(d.data() as any), id: d.id }) as T);
}
async function where<T>(collection: string, field: string, value: string): Promise<T[]> {
  const snap = await db().collection(collection).where(field, '==', value).get();
  return snap.docs.map((d: any) => ({ ...(d.data() as any), id: d.id }) as T);
}
async function one<T>(collection: string, id: string): Promise<T | null> {
  if (!id) return null;
  const snap = await db().collection(collection).doc(id).get();
  return snap.exists ? ({ ...(snap.data() as any), id: snap.id } as T) : null;
}

export async function listPlans(): Promise<Plan[]> {
  return (await all<Plan>('plans')).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}
export const publishedPlans = async (): Promise<Plan[]> => (await listPlans()).filter(isPublished);

export async function loadSeller(): Promise<SellerSettings> {
  return { ...emptySeller(), ...((await one<SellerSettings>('platformSettings', 'billing')) || {}) };
}
const loadSub = (accountId: string) => one<Subscription>('subscriptions', accountId);

// ------------------------------------------------------------------ keeping companies in step with the subscription

/** Saves a subscription and brings every organisation of the account in line with it (modules, sign-in permissions, limits). */
async function saveSubscription(sub: Subscription, deps: BillingDeps): Promise<void> {
  await db().collection('subscriptions').doc(sub.accountId).set(clean({ ...sub, updatedAt: nowIso() }));
  clearAccessCache();
  const account = await one<any>('accounts', sub.accountId);
  const modules = legacyModules(accountFeatures(sub, account) ?? effectiveFeatures(sub));
  if (account) {
    await db().collection('accounts').doc(sub.accountId).update({
      plan: sub.terms.name, modules, orgLimit: sub.terms.limits.organisations || 1000, updatedAt: nowIso(),
    });
  }
  for (const c of await companiesOfAccount(sub.accountId)) {
    const same = c.plan === sub.terms.name && JSON.stringify([...(c.modules || [])].sort()) === JSON.stringify([...modules].sort());
    if (same) continue;
    await db().collection('companies').doc(c.id).update({ modules, plan: sub.terms.name, updatedAt: nowIso() });
    await deps.syncCompanyUsers(c.id);
  }
}

// ------------------------------------------------------------------ payment requests and invoices

/** The details an invoice is addressed to, or an explanation of what is missing. */
async function buyerFor(companyId: string): Promise<BillingDoc['buyer']> {
  const company = await one<any>('companies', companyId);
  if (!company) throw new AuthError(404, 'Company not found.');
  const profile = await one<CompanyProfile>('companyProfiles', companyId);
  const head = profile?.headOffice;
  if (!head?.address || !head.state) bad(`${company.name} has no head office address yet. Add it under Company details before making a payment request or invoice.`);
  if (head!.country !== 'IN' || !stateCode(head!.state)) bad('GST invoices are only available for companies whose head office is in India (this version bills in rupees).');
  return {
    name: String(company.name), address: [head!.address, head!.city, head!.pincode].filter(Boolean).join(', '),
    state: head!.state, stateCode: stateCode(head!.state), gstin: profile?.gstin || '', email: String(company.adminEmail || ''),
  };
}

async function readySeller(): Promise<SellerSettings> {
  const seller = await loadSeller();
  const gaps = sellerGaps(seller);
  if (gaps.length) bad(`Complete the billing settings first: ${gaps.join(', ')}.`);
  return seller;
}

/** Numbers run in sequence within each financial year, separately for payment requests and tax invoices. */
async function nextNumber(prefix: string, date: string): Promise<string> {
  const ref = db().collection('platformSettings').doc(`counter_${prefix}_${fyShort(date)}`);
  const n = await db().runTransaction(async (tx: any) => {
    const s = await tx.get(ref);
    const next = (s.exists ? Number((s.data() as any).last || 0) : 0) + 1;
    tx.set(ref, { last: next });
    return next;
  });
  return invoiceNumber(prefix, date, n);
}

async function buildDoc(kind: BillingDoc['kind'], p: {
  accountId: string; billedCompanyId: string; lines: InvoiceLine[]; applies?: Applies; periodStart?: string; periodEnd?: string; requestDocId?: string;
}): Promise<BillingDoc> {
  const seller = await readySeller();
  const buyer = await buyerFor(p.billedCompanyId);
  const taxable = money(p.lines.reduce((n, l) => n + l.amount, 0));
  const date = istDate();
  const doc: BillingDoc = {
    id: newId('bill'), kind, number: await nextNumber(kind === 'TAX_INVOICE' ? seller.invoicePrefix : 'PR', date), date,
    accountId: p.accountId, billedCompanyId: p.billedCompanyId, status: kind === 'TAX_INVOICE' ? 'PAID' : 'DUE',
    lines: p.lines, tax: gstSplit(taxable, seller.gstRate, stateCode(seller.state), buyer.stateCode), sacCode: seller.sacCode,
    seller, buyer, periodStart: p.periodStart, periodEnd: p.periodEnd, applies: p.applies, requestDocId: p.requestDocId, createdAt: nowIso(),
  };
  await db().collection('billingDocs').doc(doc.id).set(clean(doc));
  return doc;
}

const accountDocs = (accountId: string) => where<BillingDoc>('billingDocs', 'accountId', accountId);
const openDue = async (accountId: string) => (await accountDocs(accountId)).filter((d) => d.kind === 'PAYMENT_REQUEST' && d.status === 'DUE');

async function cancelDueRenewals(accountId: string): Promise<void> {
  for (const d of await openDue(accountId)) {
    if (d.applies?.type === 'RENEWAL') await db().collection('billingDocs').doc(d.id).update({ status: 'CANCELLED' });
  }
}

/** The payment request for the period after the current one. Returns the existing one if it was already made. */
async function renewalRequest(sub: Subscription): Promise<BillingDoc | null> {
  const start = addDays(sub.endDate, 1);
  const existing = (await openDue(sub.accountId)).find((d) => d.applies?.type === 'RENEWAL' && d.periodStart === start);
  if (existing) return existing;
  const lines = periodLines(sub.terms, sub.cycle, sub.seats, !sub.setupFeeCharged);
  if (lines.every((l) => l.amount <= 0)) return null; // a free plan has nothing to pay
  return buildDoc('PAYMENT_REQUEST', {
    accountId: sub.accountId, billedCompanyId: sub.primaryCompanyId, lines, periodStart: start, periodEnd: periodEnd(start, sub.cycle),
    applies: { type: 'RENEWAL', planId: sub.planId, terms: sub.terms, custom: sub.custom, cycle: sub.cycle, seats: sub.seats },
  });
}

function newSubscription(accountId: string, companyId: string, a: Omit<Applies, 'type'>, p: { status: Subscription['status']; start: string; end: string; cutoffTime?: string; setupFeeCharged?: boolean }, previous?: Subscription | null): Subscription {
  return {
    id: accountId, accountId, primaryCompanyId: previous?.primaryCompanyId || companyId, planId: a.planId, terms: a.terms, custom: a.custom,
    status: p.status, cycle: a.cycle, seats: a.seats, startDate: previous && previous.status !== 'TRIAL' ? previous.startDate : p.start,
    periodStart: p.start, endDate: p.end, cutoffTime: p.cutoffTime || previous?.cutoffTime || DEFAULT_CUTOFF,
    setupFeeCharged: p.setupFeeCharged ?? previous?.setupFeeCharged ?? false, remindersSent: previous?.remindersSent || [],
    createdAt: previous?.createdAt || nowIso(), updatedAt: nowIso(),
  };
}

/** Records a payment: closes the request, issues the tax invoice and applies what was paid for. */
export async function markPaid(requestDocId: string, paidOn: string, reference: string, deps: BillingDeps): Promise<{ invoice: BillingDoc }> {
  const ref = db().collection('billingDocs').doc(requestDocId);
  const request = await one<BillingDoc>('billingDocs', requestDocId);
  if (!request || request.kind !== 'PAYMENT_REQUEST') throw new AuthError(404, 'Payment request not found.');
  if (!isDate(paidOn) || paidOn > istDate()) bad('Enter the date the payment was received (not in the future).');
  // Check everything that could stop the invoice before anything is changed.
  await readySeller();
  await buyerFor(request.billedCompanyId);
  const applies = request.applies;
  if (!applies) bad('This payment request has nothing to apply.');
  const sub = await loadSub(request.accountId);
  if ((applies!.type === 'SEATS' || applies!.type === 'UPGRADE' || applies!.type === 'RENEWAL') && !sub) bad('The subscription this request belongs to no longer exists. Cancel the request.');

  // Only one caller can move it from DUE to PAID, so a double click cannot invoice or extend twice.
  const claimed = await db().runTransaction(async (tx: any) => {
    const s = await tx.get(ref);
    if ((s.data() as any)?.status !== 'DUE') return false;
    tx.update(ref, { status: 'PAID', paidOn, paymentReference: reference });
    return true;
  });
  if (!claimed) bad('This payment request is not waiting for payment.');

  try {
    let next: Subscription;
    let start: string | undefined;
    let end: string | undefined;
    const hasSetup = request.lines.some((l) => l.description === 'One-time setup fee');
    if (applies!.type === 'NEW' || applies!.type === 'RENEWAL') {
      // A renewal paid in time follows on from the current period; paid late (or a new plan), it starts on the payment date.
      const followOn = applies!.type === 'RENEWAL' ? addDays(sub!.endDate, 1) : paidOn;
      start = followOn > paidOn ? followOn : paidOn;
      end = periodEnd(start, applies!.cycle);
      next = newSubscription(request.accountId, request.billedCompanyId, applies!, { status: 'ACTIVE', start, end, setupFeeCharged: hasSetup || !!sub?.setupFeeCharged }, sub);
    } else {
      next = { ...sub!, planId: applies!.planId, terms: applies!.terms, custom: applies!.custom, seats: applies!.seats };
      start = paidOn;
      end = sub!.endDate;
    }
    const invoice = await buildDoc('TAX_INVOICE', {
      accountId: request.accountId, billedCompanyId: request.billedCompanyId, lines: request.lines, periodStart: start, periodEnd: end, requestDocId,
    });
    await db().collection('billingDocs').doc(invoice.id).update({ paidOn, paymentReference: reference });
    await ref.update({ invoiceDocId: invoice.id });
    await saveSubscription(next, deps);
    if (applies!.type === 'SEATS' || applies!.type === 'UPGRADE') await cancelDueRenewals(request.accountId); // the next period's price changed
    return { invoice: { ...invoice, paidOn, paymentReference: reference } };
  } catch (err) {
    await ref.update({ status: 'DUE' }).catch(() => {});
    throw err;
  }
}

// ------------------------------------------------------------------ platform admin: plans, settings, subscriptions

async function adminOverview(): Promise<BillingOut> {
  const [plans, seller, subs, companies, requests, docs, profiles] = await Promise.all([
    listPlans(), loadSeller(), all<Subscription>('subscriptions'), all<any>('companies'),
    all<BillingRequest>('billingRequests'), all<BillingDoc>('billingDocs'), all<any>('companyProfiles'),
  ]);
  const byAccount = new Map<string, any[]>();
  for (const c of companies) {
    const id = c.accountId || accountIdFor(c.id);
    byAccount.set(id, [...(byAccount.get(id) || []), c]);
  }
  const accounts = [];
  for (const [accountId, list] of byAccount) {
    const sub = subs.find((s) => s.accountId === accountId) || null;
    const primary = list.find((c) => c.id === sub?.primaryCompanyId) || list.find((c) => accountIdFor(c.id) === accountId) || list[0];
    const wanted = profiles.find((p) => p.companyId === primary.id)?.requested || null;
    accounts.push({
      accountId, companyId: primary.id, name: primary.name, organisations: list.length, status: primary.status,
      subscription: sub, state: sub ? serviceState(sub) : null, usersUsed: sub ? await accountUsers(accountId) : null,
      planOutOfDate: !!sub && !sub.custom && planChanged(sub, plans.find((p) => p.id === sub.planId)),
      requestedAtSignup: wanted,
    });
  }
  accounts.sort((a, b) => a.name.localeCompare(b.name));
  return ok({
    plans, seller, sellerGaps: sellerGaps(seller), accounts,
    requests: requests.filter((r) => byAccount.has(r.accountId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200),
    documents: docs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 300),
  });
}

const termsOf = (p: PlanTerms): PlanTerms => cleanTerms(p).terms;
const planChanged = (s: Subscription, p?: Plan) => !!p && JSON.stringify(termsOf(p)) !== JSON.stringify(termsOf(s.terms));

async function savePlan(body: any): Promise<BillingOut> {
  const { terms, problems } = cleanTerms(body.plan);
  if (problems.length) return fail(400, problems.join(' '));
  const plans = await listPlans();
  const id = str(body.plan?.id, 80);
  const existing = id ? plans.find((p) => p.id === id) : undefined;
  if (id && !existing) return fail(404, 'Plan not found.');
  if (plans.some((p) => p.id !== id && !p.archived && p.name.toLowerCase() === terms.name.toLowerCase())) return fail(409, 'Another plan already has this name.');
  const plan: Plan = {
    ...terms, id: existing?.id || newId('plan'),
    active: body.plan.active !== false, isPublic: body.plan.isPublic === true, popular: body.plan.popular === true,
    archived: existing?.archived || false, order: existing?.order ?? (plans.length ? Math.max(...plans.map((p) => p.order)) + 1 : 1),
    createdAt: existing?.createdAt || nowIso(), updatedAt: nowIso(),
  };
  await db().collection('plans').doc(plan.id).set(clean(plan));
  return ok({ plan });
}

async function archivePlan(body: any): Promise<BillingOut> {
  const plan = await one<Plan>('plans', str(body.planId, 80));
  if (!plan) return fail(404, 'Plan not found.');
  await db().collection('plans').doc(plan.id).update({ archived: body.archived !== false, updatedAt: nowIso() });
  return ok();
}

async function orderPlans(body: any): Promise<BillingOut> {
  const ids: string[] = Array.isArray(body.ids) ? body.ids.map(String) : [];
  const known = new Set((await listPlans()).map((p) => p.id));
  let n = 1;
  for (const id of ids) if (known.has(id)) await db().collection('plans').doc(id).update({ order: n++ });
  return ok();
}

async function saveSeller(body: any): Promise<BillingOut> {
  const s = body.seller || {};
  const seller: SellerSettings = {
    legalName: str(s.legalName, 150), address: str(s.address, 300), state: str(s.state, 80), gstin: str(s.gstin, 15).toUpperCase(),
    email: str(s.email, 200), gstRate: money(Number(s.gstRate) || 0), sacCode: str(s.sacCode, 8),
    invoicePrefix: str(s.invoicePrefix, 4).toUpperCase() || 'INV', paymentInstructions: str(s.paymentInstructions, 1000),
  };
  if (seller.state && !INDIAN_STATES.some((x) => x.name === seller.state)) return fail(400, 'Choose the state from the list.');
  if (seller.gstin && !GSTIN_PATTERN.test(seller.gstin)) return fail(400, 'That GSTIN is not in the right form (15 characters).');
  if (seller.gstin && seller.state && seller.gstin.slice(0, 2) !== stateCode(seller.state)) return fail(400, `A GSTIN for ${seller.state} starts with ${stateCode(seller.state)}.`);
  if (seller.gstRate < 0 || seller.gstRate > 50) return fail(400, 'Enter a GST rate between 0 and 50.');
  if (seller.sacCode && !/^\d{4,8}$/.test(seller.sacCode)) return fail(400, 'A SAC code is 4 to 8 digits.');
  if (!PREFIX_PATTERN.test(seller.invoicePrefix) || seller.invoicePrefix === 'PR') return fail(400, 'The invoice prefix is up to 4 capital letters, numbers or hyphens (PR is used for payment requests).');
  await db().collection('platformSettings').doc('billing').set(clean(seller));
  return ok({ seller, sellerGaps: sellerGaps(seller) });
}

const cutoffOf = (v: unknown) => {
  const t = str(v, 5) || DEFAULT_CUTOFF;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) bad('Enter the cut-off time as HH:MM (24 hour).');
  return t;
};
const seatsOf = (v: unknown, terms: PlanTerms) => {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 1) bad('Enter how many users the company is buying (at least 1).');
  if (terms.limits.users > 0 && n > terms.limits.users) bad(`The ${terms.name} plan allows up to ${terms.limits.users} users.`);
  return n;
};
const cycleFor = (v: unknown, terms: PlanTerms): CycleKey => {
  const c = str(v, 20) || terms.cycles[0]?.key;
  if (!cycleOf(c) || !offersCycle(terms, c)) bad(`The ${terms.name} plan is not offered ${cycleOf(c) ? cycleLabel(c).toLowerCase() : 'on that billing cycle'}.`);
  return c as CycleKey;
};

export interface AssignInput {
  planId: string; mode: 'TRIAL' | 'ACTIVE' | 'PAID_NOW'; cycle?: string; seats: number; endDate?: string; cutoffTime?: string; paidOn?: string; reference?: string;
}

/** Puts a company's account on a plan. Also used when a new company is approved. */
export async function assignPlan(companyId: string, input: AssignInput, deps: BillingDeps): Promise<{ subscription: Subscription; invoice?: BillingDoc }> {
  const company = await one<any>('companies', companyId);
  if (!company) throw new AuthError(404, 'Company not found.');
  const plan = await one<Plan>('plans', str(input?.planId, 80));
  if (!plan || plan.archived) bad('Choose a plan.');
  const mode = input.mode;
  if (!['TRIAL', 'ACTIVE', 'PAID_NOW'].includes(mode)) bad('Choose how the plan starts.');
  const { accountId } = await ensureAccount(db(), { id: companyId, name: company.name, adminEmail: company.adminEmail, accountId: company.accountId });
  const previous = await loadSub(accountId);
  const terms = termsOf(plan!);
  const cycle = cycleFor(input.cycle, terms);
  const seats = seatsOf(input.seats, terms);
  const used = await accountUsers(accountId);
  if (seats < used) bad(`${used} users are active already, so at least ${used} users are needed.`);
  const cutoffTime = cutoffOf(input.cutoffTime);
  const today = istDate();
  const base = { planId: plan!.id, terms, custom: false, cycle, seats };

  if (mode === 'PAID_NOW') {
    const paidOn = str(input.paidOn, 10) || today;
    const request = await buildDoc('PAYMENT_REQUEST', {
      accountId, billedCompanyId: companyId, lines: periodLines(terms, cycle, seats, !previous?.setupFeeCharged),
      periodStart: paidOn, periodEnd: periodEnd(paidOn, cycle), applies: { type: 'NEW', ...base },
    });
    await cancelDueRenewals(accountId);
    try {
      const { invoice } = await markPaid(request.id, paidOn, str(input.reference, 100), deps);
      const subscription = { ...(await loadSub(accountId))!, cutoffTime };
      await saveSubscription(subscription, deps);
      return { subscription, invoice };
    } catch (err) {
      await db().collection('billingDocs').doc(request.id).update({ status: 'CANCELLED' }).catch(() => {});
      throw err;
    }
  }

  let end = str(input.endDate, 10);
  if (!end) end = mode === 'TRIAL' ? addDays(today, Math.max(1, terms.trialDays) - 1) : periodEnd(today, cycle);
  if (mode === 'TRIAL' && !str(input.endDate, 10) && terms.trialDays < 1) bad('This plan has no trial. Choose an end date.');
  if (!isDate(end) || end < today) bad('The end date cannot be in the past.');
  const subscription = newSubscription(accountId, companyId, base, { status: mode, start: today, end, cutoffTime }, previous);
  subscription.startDate = today;
  await cancelDueRenewals(accountId);
  await saveSubscription(subscription, deps);
  return { subscription };
}

/** Changes one customer's subscription. Changing its price, limits or modules makes it custom; the plan itself is untouched. */
async function updateSubscription(body: any, deps: BillingDeps): Promise<BillingOut> {
  const sub = await loadSub(str(body.accountId, 140));
  if (!sub) return fail(404, 'This company has no subscription.');
  const next: Subscription = { ...sub };
  if (body.terms !== undefined) {
    const { terms, problems } = cleanTerms({ ...body.terms, name: sub.terms.name });
    if (problems.length) return fail(400, problems.join(' '));
    next.terms = terms;
    next.custom = sub.custom || JSON.stringify(terms) !== JSON.stringify(termsOf(sub.terms));
  }
  if (body.cycle !== undefined) next.cycle = cycleFor(body.cycle, next.terms);
  else if (!offersCycle(next.terms, next.cycle)) return fail(400, 'The current billing cycle must stay switched on.');
  if (body.seats !== undefined) {
    next.seats = seatsOf(body.seats, next.terms);
    const used = await accountUsers(sub.accountId);
    if (next.seats < used) return fail(400, `${used} users are active, so the number cannot be lower than ${used}.`);
  }
  if (body.status !== undefined) {
    if (body.status !== 'TRIAL' && body.status !== 'ACTIVE') return fail(400, 'Status is Trial or Active.');
    next.status = body.status;
  }
  if (body.endDate !== undefined) {
    if (!isDate(str(body.endDate, 10))) return fail(400, 'Enter a valid end date.');
    next.endDate = str(body.endDate, 10);
  }
  if (body.cutoffTime !== undefined) next.cutoffTime = cutoffOf(body.cutoffTime);
  await cancelDueRenewals(sub.accountId);
  await saveSubscription(next, deps);
  return ok({ subscription: next });
}

/** The platform admin chooses which existing customers move to a plan's current price and terms. */
async function applyLatestTerms(body: any, deps: BillingDeps): Promise<BillingOut> {
  const sub = await loadSub(str(body.accountId, 140));
  if (!sub) return fail(404, 'This company has no subscription.');
  const plan = await one<Plan>('plans', sub.planId);
  if (!plan) return fail(404, 'The plan no longer exists.');
  const terms = termsOf(plan);
  if (!offersCycle(terms, sub.cycle)) return fail(400, `The plan is no longer offered ${cycleLabel(sub.cycle).toLowerCase()}. Edit the subscription instead.`);
  const used = await accountUsers(sub.accountId);
  if (terms.limits.users > 0 && used > terms.limits.users) return fail(400, `The plan now allows ${terms.limits.users} users and ${used} are active.`);
  const next = { ...sub, terms, custom: false };
  await cancelDueRenewals(sub.accountId);
  await saveSubscription(next, deps);
  return ok({ subscription: next });
}

/** Removes the subscription: no expiry and no limits. Invoices are kept. Modules stay as they are. */
async function removeSubscription(body: any): Promise<BillingOut> {
  const accountId = str(body.accountId, 140);
  const sub = await loadSub(accountId);
  if (!sub) return fail(404, 'This company has no subscription.');
  await cancelDueRenewals(accountId);
  await db().collection('subscriptions').doc(accountId).delete();
  if (await one('accounts', accountId)) await db().collection('accounts').doc(accountId).update({ orgLimit: sub.terms.limits.organisations || 1000, updatedAt: nowIso() });
  clearAccessCache();
  return ok();
}

async function requestRenewalNow(body: any): Promise<BillingOut> {
  const sub = await loadSub(str(body.accountId, 140));
  if (!sub) return fail(404, 'This company has no subscription.');
  const doc = await renewalRequest(sub);
  if (!doc) return fail(400, 'There is nothing to pay on this plan.');
  return ok({ document: doc });
}

async function cancelDoc(body: any): Promise<BillingOut> {
  const doc = await one<BillingDoc>('billingDocs', str(body.docId, 80));
  if (!doc) return fail(404, 'Not found.');
  if (doc.kind !== 'PAYMENT_REQUEST' || doc.status !== 'DUE') return fail(400, 'Only a payment request that is still due can be cancelled.');
  await db().collection('billingDocs').doc(doc.id).update({ status: 'CANCELLED' });
  return ok();
}

// ------------------------------------------------------------------ requests from company admins

const openRequests = async (accountId: string) => (await where<BillingRequest>('billingRequests', 'accountId', accountId)).filter((r) => r.status === 'OPEN');

async function decideRequest(actor: AuthContext, body: any, approve: boolean, deps: BillingDeps): Promise<BillingOut> {
  const req = await one<BillingRequest>('billingRequests', str(body.requestId, 80));
  if (!req || req.status !== 'OPEN') return fail(404, 'This request is no longer open.');
  const reply = str(body.reply, 500);
  const close = (status: 'APPROVED' | 'DECLINED', invoiceId?: string) =>
    db().collection('billingRequests').doc(req.id).update(clean({ status, reply, invoiceId, closedAt: nowIso() }));
  if (!approve) {
    await close('DECLINED');
    await mailAdmins(req.fromCompanyId, `Your ${REQUEST_LABEL[req.kind].toLowerCase()} request was not approved`, reply || 'Please contact us if you have questions.');
    return ok({ applied: false });
  }

  const sub = await loadSub(req.accountId);
  if (req.kind === 'RENEW') {
    if (!sub) return fail(400, 'This company has no subscription to renew.');
    const doc = await renewalRequest(sub);
    if (!doc) return fail(400, 'There is nothing to pay on this plan.');
    await close('APPROVED', doc.id);
    await mailPaymentRequest(doc, 'Your renewal payment request is ready.');
    return ok({ applied: false, document: doc });
  }

  const keepTerms = req.kind === 'ADD_USERS';
  if (keepTerms && !sub) return fail(400, 'This company has no subscription to add users to.');
  const plan = keepTerms ? null : await one<Plan>('plans', str(body.planId, 80) || req.planId);
  if (!keepTerms && (!plan || plan.archived)) return fail(400, 'That plan is no longer available. Decline the request or choose another plan.');
  const terms = keepTerms ? sub!.terms : termsOf(plan!);
  const planId = keepTerms ? sub!.planId : plan!.id;
  const seats = seatsOf(body.seats ?? req.seats, terms);
  const used = await accountUsers(req.accountId);
  if (seats < used) return fail(400, `${used} users are active, so at least ${used} users are needed.`);
  const custom = keepTerms ? sub!.custom : false;

  // A new customer, or one still on trial, pays a full first period. A paying customer pays the difference for the time left.
  const fullPeriod = !sub || (sub.status === 'TRIAL' && !keepTerms) || isExpired(sub);
  const cycle = fullPeriod ? cycleFor(body.cycle || req.cycle, terms) : sub!.cycle;
  if (!offersCycle(terms, cycle)) return fail(400, `The new plan is not offered ${cycleLabel(cycle).toLowerCase()}.`);
  const applies: Applies = { type: fullPeriod ? 'NEW' : keepTerms ? 'SEATS' : 'UPGRADE', planId, terms, custom, cycle, seats };
  let lines: InvoiceLine[];
  if (fullPeriod) lines = periodLines(terms, cycle, seats, !sub?.setupFeeCharged);
  else {
    const amount = changeCharge(sub!, { terms, seats });
    lines = amount > 0
      ? [{ description: keepTerms
          ? `${seats - sub!.seats} more user(s) on the ${terms.name} plan, from ${istDate()} to ${sub!.endDate}`
          : `Change from the ${sub!.terms.name} plan to the ${terms.name} plan (${seats} users), from ${istDate()} to ${sub!.endDate}`,
        quantity: keepTerms ? seats - sub!.seats : seats, amount }]
      : [];
  }
  if (lines.every((l) => l.amount <= 0)) {
    // Nothing to pay (a trial adding users, or a change that costs no more): apply it straight away.
    if (!sub) return fail(400, 'This plan has no charge. Assign it from the Companies list instead.');
    await cancelDueRenewals(req.accountId);
    await saveSubscription({ ...sub, planId, terms, custom, seats }, deps);
    await close('APPROVED');
    await mailAdmins(req.fromCompanyId, 'Your plan has been updated', `Your ${REQUEST_LABEL[req.kind].toLowerCase()} request has been approved: ${terms.name} plan, ${seats} users. There is nothing extra to pay now.`);
    return ok({ applied: true });
  }
  const doc = await buildDoc('PAYMENT_REQUEST', {
    accountId: req.accountId, billedCompanyId: sub?.primaryCompanyId || req.fromCompanyId, lines, applies,
    periodStart: istDate(), periodEnd: fullPeriod ? periodEnd(istDate(), cycle) : sub!.endDate,
  });
  await close('APPROVED', doc.id);
  await mailPaymentRequest(doc, 'Your request is approved. The change takes effect when the payment is received.');
  return ok({ applied: false, document: doc, by: actor.email });
}

// ------------------------------------------------------------------ company admin

/** Billing belongs to the company administrator. Works after service has ended, so the company can still renew. */
async function requireBillingAdmin(headers: Record<string, any>): Promise<{ ctx: AuthContext; companyId: string; accountId: string; company: any }> {
  const ctx = await authenticate(headers);
  if (!ctx.companyId || ctx.companyStatus !== 'ACTIVE') throw new AuthError(403, 'Your company account is not active.');
  if (!ctx.isCompanyAdmin) throw new AuthError(403, 'Only the company administrator can see product and billing information.');
  const company = await one<any>('companies', ctx.companyId);
  if (!company) throw new AuthError(404, 'Company not found.');
  return { ctx, companyId: ctx.companyId, accountId: company.accountId || accountIdFor(ctx.companyId), company };
}

const summary = (d: BillingDoc) => ({
  id: d.id, kind: d.kind, number: d.number, date: d.date, status: d.status, total: d.tax.total,
  periodStart: d.periodStart || null, periodEnd: d.periodEnd || null,
});

async function productInfo(headers: Record<string, any>): Promise<BillingOut> {
  const { companyId, accountId, company } = await requireBillingAdmin(headers);
  clearAccessCache();
  const [sub, plans, docs, requests, seller, account, organisations] = await Promise.all([
    loadSub(accountId), publishedPlans(), accountDocs(accountId), where<BillingRequest>('billingRequests', 'accountId', accountId),
    loadSeller(), one<any>('accounts', accountId), companiesOfAccount(accountId),
  ]);
  const features = sub ? effectiveFeatures(sub) : null;
  const included = (key: string, legacy?: string) =>
    features ? features.includes(key) : legacy ? (company.modules || []).includes(legacy) : true;
  const [users, storageBytes, ai] = await Promise.all([accountUsers(accountId), accountStorageBytes(accountId), aiUsage(companyId)]);
  const due = docs.filter((d) => d.kind === 'PAYMENT_REQUEST' && d.status === 'DUE');

  let subscription: any = null;
  if (sub) {
    const amount = cycleCharge(sub.terms, sub.cycle, sub.seats);
    const rate = seller.gstRate || 0;
    const gst = money((amount * rate) / 100);
    const state = serviceState(sub);
    subscription = {
      planName: sub.terms.name, description: sub.terms.description, custom: sub.custom, state, stateLabel: STATE_LABEL[state], isTrial: sub.status === 'TRIAL',
      startDate: sub.startDate, periodStart: sub.periodStart, endDate: sub.endDate, cutoffTime: sub.cutoffTime, endsAt: cutoffAt(sub).toISOString(),
      daysLeft: state === 'EXPIRED' ? 0 : Math.max(0, daysBetween(istDate(), sub.endDate)),
      cycle: sub.cycle, cycleLabel: cycleLabel(sub.cycle), pricePerUser: sub.terms.pricePerUser, discountPct: discountFor(sub.terms, sub.cycle),
      minimumCharge: sub.terms.minimumCharge, seats: sub.seats, planId: sub.planId,
      gstRate: rate, cycleAmount: amount, gstAmount: gst, cycleTotal: money(amount + gst),
      paymentStatus: due.length ? 'Payment due' : sub.status === 'TRIAL' ? 'Free trial' : docs.some((d) => d.kind === 'TAX_INVOICE') ? 'Paid' : 'Nothing due',
    };
  }
  return ok({
    company: { id: companyId, name: company.name },
    subscription,
    usage: {
      users: { used: users, limit: sub?.seats || 0 },
      organisations: { used: organisations.length, limit: sub ? sub.terms.limits.organisations : account?.orgLimit || 1 },
      aiCalls: { used: ai.used, limit: ai.cap, month: ai.month },
      storage: { usedBytes: storageBytes, limitGb: sub?.terms.limits.storageGb || 0 },
    },
    modules: FEATURES.map((f) => ({ key: f.key, label: f.label, about: f.about, included: included(f.key, (f as any).legacy) })),
    highlights: sub?.terms.highlights || [],
    documents: docs.filter((d) => d.status !== 'CANCELLED').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(summary),
    requests: requests.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20),
    plans: plans.map(publicPlan),
    paymentInstructions: seller.paymentInstructions,
  });
}

async function readDocument(headers: Record<string, any>, body: any): Promise<BillingOut> {
  const ctx = await authenticate(headers);
  const doc = await one<BillingDoc>('billingDocs', str(body.docId, 80));
  if (ctx.isPlatformAdmin) return doc ? ok({ document: doc }) : fail(404, 'Not found.');
  const mine = await requireBillingAdmin(headers);
  if (!doc || doc.accountId !== mine.accountId) return fail(404, 'Not found.');
  return ok({ document: doc });
}

async function createRequest(headers: Record<string, any>, body: any): Promise<BillingOut> {
  const { ctx, companyId, accountId, company } = await requireBillingAdmin(headers);
  const kind = str(body.kind, 20) as RequestKind;
  if (!REQUEST_LABEL[kind]) return fail(400, 'Unknown request.');
  const sub = await loadSub(accountId);
  if (kind === 'CHOOSE_PLAN' && sub) return fail(400, 'You already have a plan. Use Upgrade or Add users.');
  if (kind !== 'CHOOSE_PLAN' && !sub) return fail(400, 'Choose a plan first.');
  if ((await openRequests(accountId)).some((r) => r.kind === kind)) return fail(409, 'You have already sent this request. We will get back to you.');

  let planId = sub?.planId || '';
  let terms = sub?.terms;
  if (kind === 'CHOOSE_PLAN' || kind === 'UPGRADE') {
    const plan = (await publishedPlans()).find((p) => p.id === str(body.planId, 80));
    if (!plan) return fail(400, 'Choose a plan.');
    planId = plan.id;
    terms = termsOf(plan);
  }
  const cycle = kind === 'ADD_USERS' || kind === 'RENEW' ? sub!.cycle : cycleFor(body.cycle || sub?.cycle, terms!);
  const seats = kind === 'RENEW' ? sub!.seats : seatsOf(body.seats ?? sub?.seats, terms!);
  if (kind === 'ADD_USERS' && seats <= sub!.seats) return fail(400, `You already have ${sub!.seats} users. Enter a higher total.`);
  const used = await accountUsers(accountId);
  if (seats < used) return fail(400, `${used} users are active, so choose at least ${used}.`);

  const request: BillingRequest = {
    id: newId('req'), accountId, fromCompanyId: companyId, companyName: company.name, kind, planId, planName: terms!.name, cycle, seats,
    note: str(body.note, 500), status: 'OPEN', createdAt: nowIso(), createdBy: ctx.email,
  };
  await db().collection('billingRequests').doc(request.id).set(clean(request));
  return ok({ request });
}

async function withdrawRequest(headers: Record<string, any>, body: any): Promise<BillingOut> {
  const { accountId } = await requireBillingAdmin(headers);
  const req = await one<BillingRequest>('billingRequests', str(body.requestId, 80));
  if (!req || req.accountId !== accountId || req.status !== 'OPEN') return fail(404, 'This request is no longer open.');
  await db().collection('billingRequests').doc(req.id).update({ status: 'WITHDRAWN', closedAt: nowIso() });
  return ok();
}

// ------------------------------------------------------------------ emails and the daily job

async function adminRecipients(companyId: string): Promise<{ email: string; name: string }[]> {
  const [company, roles, people] = await Promise.all([
    one<any>('companies', companyId), where<any>('roles', 'companyId', companyId), where<any>('employees', 'companyId', companyId),
  ]);
  const adminRoles = new Set(roles.filter((r) => r.isAdmin).map((r) => r.id));
  const out = new Map<string, string>();
  for (const p of people) {
    if (p.active !== false && (p.roleIds || []).some((r: string) => adminRoles.has(r)) && p.email) out.set(String(p.email).toLowerCase(), p.name);
  }
  if (!out.size && company?.adminEmail) out.set(String(company.adminEmail).toLowerCase(), company.name);
  return [...out].map(([email, name]) => ({ email, name }));
}

async function mailAdmins(companyId: string, subject: string, text: string): Promise<number> {
  let sent = 0;
  for (const to of await adminRecipients(companyId)) {
    const result = await dispatchLiveEmail({
      to: to.email, recipientName: to.name, subject,
      body: `Dear ${to.name},\n\n${text}\n\nYou can see your plan and download payment requests and invoices under Administration > Product info.`,
    }).catch(() => ({ success: false }));
    if (result.success) sent++;
  }
  return sent;
}

const paymentText = (d: BillingDoc) =>
  `Payment request ${d.number}: ${inr(d.tax.total)} including GST (${inr(d.tax.taxable)} + ${inr(d.tax.tax)} GST).${d.seller.paymentInstructions ? `\n\nHow to pay:\n${d.seller.paymentInstructions}` : ''}`;
const mailPaymentRequest = (d: BillingDoc, intro: string) => mailAdmins(d.billedCompanyId, `Payment request ${d.number}`, `${intro}\n\n${paymentText(d)}`);

const prettyDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const prettyTime = (t: string) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

export function reminderMessage(sub: Subscription, stage: ReminderStage): { subject: string; text: string } {
  const what = sub.status === 'TRIAL' ? 'free trial' : 'subscription';
  const when = `${prettyDate(sub.endDate)} at ${prettyTime(sub.cutoffTime)} IST`;
  if (stage === 'LAST_DAY') {
    return {
      subject: `Your service will be discontinued today at ${prettyTime(sub.cutoffTime)} IST`,
      text: `Your ${sub.terms.name} ${what} ends today. Service will be discontinued today, ${when}. After that your employees will not be able to use the portal until payment is received. No data is deleted.`,
    };
  }
  const days = stage === 'WEEK' ? 'in the next 7 days' : 'in the next 3 days';
  return {
    subject: `Your ${what} ends ${days}`,
    text: `Your ${sub.terms.name} ${what} ends on ${when}. If it is not renewed by then, your employees will not be able to use the portal. No data is deleted.`,
  };
}

/** Sends whatever reminders are due. Safe to run as often as you like: each reminder goes once. */
export async function runBillingDaily(now: Date = new Date()): Promise<BillingOut> {
  const results: any[] = [];
  for (const sub of await all<Subscription>('subscriptions')) {
    const stage = dueReminder({ ...sub, remindersSent: sub.remindersSent || [] }, now);
    if (!stage) continue;
    try {
      let request: BillingDoc | null = null;
      let problem: string | undefined;
      try { request = await renewalRequest(sub); } catch (e: any) { problem = e?.message || 'The payment request could not be made.'; }
      const msg = reminderMessage(sub, stage);
      const emailed = await mailAdmins(sub.primaryCompanyId, msg.subject, `${msg.text}${request ? `\n\n${paymentText(request)}` : ''}`);
      // Marked after sending, and only if the end date has not moved meanwhile. With email switched off it is marked too, so it is not retried forever.
      const fresh = await loadSub(sub.accountId);
      if (fresh && fresh.endDate === sub.endDate) {
        await db().collection('subscriptions').doc(sub.accountId).update({ remindersSent: [...(fresh.remindersSent || []), `${sub.endDate}:${stage}`].slice(-12) });
      }
      results.push({ accountId: sub.accountId, stage, emailed, paymentRequest: request?.number || null, problem });
    } catch (e: any) {
      results.push({ accountId: sub.accountId, stage, error: e?.message || 'failed' });
    }
  }
  clearAccessCache();
  return ok({ today: istDate(now), reminders: results });
}

// ------------------------------------------------------------------ router

export async function routeBilling(r: BillingIn, deps: BillingDeps): Promise<BillingOut> {
  try {
    const action = r.action.replace(/^billing-/, '');
    const body = r.body && typeof r.body === 'object' ? r.body : {};
    const GET = r.method === 'GET';
    const POST = r.method === 'POST';

    if (action === 'public-plans' && GET) return ok({ plans: (await publishedPlans()).map(publicPlan) });
    if (action === 'daily') {
      const secret = (process.env.CRON_SECRET || '').trim();
      const supplied = str(r.headers.authorization, 300).replace(/^Bearer\s+/i, '') || str(r.headers['x-cron-key'], 200) || str(body.key, 200);
      if (!secret) return fail(503, 'CRON_SECRET is not configured.');
      if (supplied !== secret) return fail(401, 'Invalid cron key.');
      return await runBillingDaily();
    }

    if (action === 'info' && GET) return await productInfo(r.headers);
    if (action === 'doc' && POST) return await readDocument(r.headers, body);
    if (action === 'request' && POST) return await createRequest(r.headers, body);
    if (action === 'request-withdraw' && POST) return await withdrawRequest(r.headers, body);

    const actor = await requirePlatformAdmin(r.headers);
    if (action === 'admin' && GET) return await adminOverview();
    if (!POST) return fail(405, 'Method not allowed.');
    switch (action) {
      case 'plan-save': return await savePlan(body);
      case 'plan-archive': return await archivePlan(body);
      case 'plan-order': return await orderPlans(body);
      case 'seller-save': return await saveSeller(body);
      case 'sub-assign': {
        const company = await one<any>('companies', str(body.companyId, 128));
        if (!company) return fail(404, 'Company not found.');
        return ok(await assignPlan(company.id, body, deps));
      }
      case 'sub-update': return await updateSubscription(body, deps);
      case 'sub-apply-latest': return await applyLatestTerms(body, deps);
      case 'sub-remove': return await removeSubscription(body);
      case 'doc-renewal': return await requestRenewalNow(body);
      case 'doc-pay': return ok(await markPaid(str(body.docId, 80), str(body.paidOn, 10), str(body.reference, 100), deps));
      case 'doc-cancel': return await cancelDoc(body);
      case 'request-approve': return await decideRequest(actor, body, true, deps);
      case 'request-decline': return await decideRequest(actor, body, false, deps);
      default: return fail(404, `Unknown billing action "${action}".`);
    }
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return known;
    console.error('[billing] error:', err);
    return fail(500, err?.message || 'Billing request failed.');
  }
}

