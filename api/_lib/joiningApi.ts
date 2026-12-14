/**
 * From accepted offer to first day (reached through hiringRouter.ts as /api/recruitment/<action>):
 *
 *   joining-board                         everyone who accepted an offer: documents, emergency contact, welcome kit, accounts, assets
 *   asset-list / asset-save               the asset register (tag, type, serial, status)
 *   asset-issue / asset-return            give an asset to a person (new joiner or employee) and take it back
 *   kit-get / kit-save / kit-tick         the welcome kit checklist (company wording) and ticking it off per joiner
 *   it-set                                IT / system setup per joiner: official email, Microsoft 365, Google, Teams, ClickUp, attendance, payroll
 *
 * The onboarding record itself (employee ID, document request, review, credentials) stays in onboarding.ts; this file adds
 * the register and the checklists around it. Assets live in the Inventory register (assetRegister.ts); kit settings in hiringItems.
 */
import { adminDb } from './firebaseAdmin.js';
import { authErrorResponse, requireActiveTenant, type AuthContext } from './authContext.js';
import { ONBOARDING_DOCUMENTS } from './onboarding.js';
import { HOLDING, TYPE_LABEL, categoryId, changeAssets, inventoryState, moveLegacyAssets } from './assetRegister.js';
import { loadPeople } from './people.js';
import { InventoryError, type Actor } from '../../shared/inventoryEngine.js';
import { MANAGE_PERMS, listItems, newId, putItem, whoIs, type Item, type PipeRequest } from './pipelineApi.js';

type Result = { status: number; json: any };
const db = () => adminDb();
const nowIso = () => new Date().toISOString();
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const str = (v: unknown, max = 300) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max));
const ok = (extra: Record<string, any> = {}): Result => ({ status: 200, json: { success: true, ...extra } });
const fail = (status: number, error: string, extra: Record<string, any> = {}): Result => ({ status, json: { success: false, error, ...extra } });
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

const HR_PERMS = [...MANAGE_PERMS, 'onboarding.manage', 'lifecycle.manage'];
const isHr = (ctx: AuthContext) => ctx.isCompanyAdmin || HR_PERMS.some((p) => ctx.perms.includes(p));

// ------------------------------------------------------------------ welcome kit

export const DEFAULT_KIT = {
  items: ['Laptop and charger', 'Employee ID card', 'Welcome note from the founder', 'Company merchandise', 'Who-to-ask list and org chart', 'First-week plan'],
  message: 'Please report to your reporting manager on your first day. Bring a photo ID and the originals of the documents you uploaded. Your laptop, accounts and ID card will be ready, and your manager will walk you through your first week.',
};

export async function welcomeKitFor(cid: string): Promise<{ items: string[]; message: string }> {
  const it = (await listItems(cid, 'kitTemplate'))[0];
  return it ? { items: (it.items as string[]) || DEFAULT_KIT.items, message: String(it.message || DEFAULT_KIT.message) } : DEFAULT_KIT;
}

async function kitGet(cid: string): Promise<Result> {
  return ok({ kit: await welcomeKitFor(cid) });
}

async function kitSave(ctx: AuthContext, b: any): Promise<Result> {
  const cid = ctx.companyId!;
  const items = (Array.isArray(b.items) ? b.items : []).map((x: unknown) => str(x, 80)).filter(Boolean).slice(0, 20);
  if (!items.length) return fail(400, 'Add at least one item to the welcome kit.');
  const prior = (await listItems(cid, 'kitTemplate'))[0];
  await putItem({ id: prior?.id || newId(), companyId: cid, kind: 'kitTemplate', items, message: str(b.message, 1500) || DEFAULT_KIT.message, updatedAt: nowIso(), updatedBy: await whoIs(ctx) });
  return ok({});
}

// ------------------------------------------------------------------ onboarding record access (company-checked)

async function onboardingOf(cid: string, id: string): Promise<Record<string, any> | null> {
  if (!id) return null;
  const s = await db().collection('onboardings').doc(id).get();
  const d = s.exists ? (s.data() as Record<string, any>) : null;
  return d && d.companyId === cid ? { ...d, id } : null;
}

async function kitTick(ctx: AuthContext, b: any): Promise<Result> {
  const rec = await onboardingOf(ctx.companyId!, str(b.onboardingId, 100));
  if (!rec) return fail(404, 'Joiner not found.');
  const kit = await welcomeKitFor(ctx.companyId!);
  const item = str(b.item, 80);
  if (!kit.items.includes(item)) return fail(400, 'That item is not in the welcome kit.');
  const next = { ...(rec.kit || {}), [item]: b.done !== false };
  await db().collection('onboardings').doc(rec.id).set({ kit: next, updatedAt: nowIso() }, { merge: true });
  return ok({ kit: next });
}

// ------------------------------------------------------------------ IT / system setup

export const IT_KEYS = [
  { key: 'email', label: 'Official email' }, { key: 'm365', label: 'Microsoft 365' }, { key: 'google', label: 'Google Workspace (if used)' },
  { key: 'teams', label: 'Teams' }, { key: 'clickup', label: 'ClickUp' }, { key: 'attendance', label: 'Attendance profile' }, { key: 'payroll', label: 'Payroll profile' },
] as const;
const IT_STATUS = ['PENDING', 'DONE', 'NOT_NEEDED'] as const;

async function itSet(ctx: AuthContext, b: any): Promise<Result> {
  const rec = await onboardingOf(ctx.companyId!, str(b.onboardingId, 100));
  if (!rec) return fail(404, 'Joiner not found.');
  const key = str(b.key, 20);
  if (!IT_KEYS.some((k) => k.key === key)) return fail(400, 'Unknown setup item.');
  const status = str(b.status, 20);
  if (!(IT_STATUS as readonly string[]).includes(status)) return fail(400, 'Choose Pending, Done or Not needed.');
  const itAccounts = { ...(rec.itAccounts || {}), [key]: { status, note: str(b.note, 200), by: await whoIs(ctx), at: nowIso() } };
  await db().collection('onboardings').doc(rec.id).set({ itAccounts, updatedAt: nowIso() }, { merge: true });
  return ok({ itAccounts });
}

// ------------------------------------------------------------------ asset register

export const ASSET_TYPES = ['LAPTOP', 'DESKTOP', 'MONITOR', 'PHONE', 'ACCESSORY', 'ID_CARD', 'SOFTWARE_LICENSE', 'OTHER'] as const;

type AssetView = { id: string; tag: string; type: string; serial: string; description: string; status: string; holderUid: string; holderName: string; holderOnboardingId: string };

const VIEW_STATUS: Record<string, string> = { available: 'IN_STOCK', assigned: 'ISSUED', return_requested: 'ISSUED', inspection: 'IN_REPAIR', repair: 'IN_REPAIR', lost: 'LOST', retired: 'RETIRED' };

/** Inventory assets in the shape the Joining screen shows. */
async function assetViews(cid: string): Promise<AssetView[]> {
  const [state, joiners] = await Promise.all([inventoryState(cid), db().collection('onboardings').where('companyId', '==', cid).get()]);
  const joinerOf = new Map<string, string>(joiners.docs.filter((d: any) => d.data().employeeUid).map((d: any) => [String(d.data().employeeUid), d.id]));
  const categories = new Map(state.rows.filter((r) => r.kind === 'category').map((r) => [r.id, r.name]));
  const typeOf = (name: string) => Object.keys(TYPE_LABEL).find((k) => TYPE_LABEL[k].toLowerCase() === name.toLowerCase()) || name || 'OTHER';
  return state.rows.filter((r) => r.kind === 'asset').map((r) => ({
    id: r.id, tag: String(r.code), type: typeOf(categories.get(r.categoryId) || ''), serial: String(r.serial || ''), description: r.name,
    status: VIEW_STATUS[r.status] || r.status, holderUid: String(r.employeeId || ''), holderName: String(r.employeeName || ''), holderOnboardingId: joinerOf.get(String(r.employeeId || '')) || '',
  }));
}

/** HR may hand out and take back assets from the Joining screen without the Inventory permission, as before. */
async function assetActor(ctx: AuthContext, extra?: { uid: string; name: string }): Promise<Actor> {
  const people = (await loadPeople(ctx.companyId!)).map(({ uid, name, active }) => ({ uid, name, active: active || uid === extra?.uid }));
  return { uid: ctx.uid, manage: true, approve: false, view: true, recover: false, people };
}

async function assetList(cid: string, q: any): Promise<Result> {
  let items = await assetViews(cid);
  if (q.status) items = items.filter((a) => a.status === str(q.status, 20));
  if (q.uid) items = items.filter((a) => a.holderUid === str(q.uid, 128) && a.status === 'ISSUED');
  return ok({ items: items.sort((a, b) => a.tag.localeCompare(b.tag)), types: ASSET_TYPES });
}

async function assetSave(ctx: AuthContext, b: any): Promise<Result> {
  const cid = ctx.companyId!;
  const tag = str(b.tag, 40).toUpperCase();
  if (!tag) return fail(400, 'Give the asset a tag, for example LAP-014.');
  const type = str(b.type, 30);
  if (!(ASSET_TYPES as readonly string[]).includes(type)) return fail(400, 'Choose the asset type.');
  const serial = str(b.serial, 80);
  const id = await changeAssets(cid, await assetActor(ctx), async (a) => {
    const assets = a.state.rows.filter((r) => r.kind === 'asset');
    if (assets.some((r) => String(r.code).toUpperCase() === tag)) throw new InventoryError(`An asset with the tag ${tag} already exists.`, 409);
    if (serial && assets.some((r) => String(r.serial).toLowerCase() === serial.toLowerCase())) throw new InventoryError(`An asset with the serial ${serial} already exists.`, 409);
    return a.run({ action: 'asset-add', code: tag, name: str(b.description, 200) || TYPE_LABEL[type], categoryId: categoryId(a, TYPE_LABEL[type]), serial, purchaseDate: isDay(str(b.purchasedOn, 10)) ? str(b.purchasedOn, 10) : '', condition: 'Good' })[0].target;
  });
  return ok({ item: (await assetViews(cid)).find((x) => x.id === id) });
}

/** Who can hold an asset: a joiner on the board (onboardingId) or an employee in this company (uid). */
async function holderFrom(cid: string, b: any): Promise<{ uid: string; name: string; joiner: boolean } | { error: string; status: number }> {
  const onboardingId = str(b.onboardingId, 100);
  if (onboardingId) {
    const rec = await onboardingOf(cid, onboardingId);
    if (!rec) return { error: 'Joiner not found.', status: 404 };
    if (!rec.employeeUid) return { error: 'This joiner has no account yet. Open Onboarding and create it first.', status: 409 };
    return { uid: String(rec.employeeUid), name: str(rec.name, 100), joiner: true };
  }
  const uid = str(b.uid, 128);
  if (uid) {
    const person = (await loadPeople(cid)).find((p) => p.uid === uid);
    return person ? { uid, name: person.name, joiner: false } : { error: 'Employee not found.', status: 404 };
  }
  return { error: 'Choose who the asset is for.', status: 400 };
}

async function assetIssue(ctx: AuthContext, b: any): Promise<Result> {
  const cid = ctx.companyId!;
  const id = str(b.id, 100);
  if (!(await inventoryState(cid)).rows.some((r) => r.id === id && r.kind === 'asset')) return fail(404, 'Asset not found.');
  const h = await holderFrom(cid, b);
  if ('error' in h) return fail(h.status, h.error);
  // A joiner's account stays switched off until the first day, but they can already be handed their laptop.
  const actor = await assetActor(ctx, h.joiner ? h : undefined);
  await changeAssets(cid, actor, async (a, tx) => {
    const row = a.state.rows.find((r) => r.id === id)!;
    if (row.status !== 'available') throw new InventoryError(HOLDING.includes(row.status) ? `This asset is already with ${row.employeeName}.` : 'This asset is not in stock.', 409);
    const exit = await tx.get(db().collection('lifecycleExits').doc(`${cid}__${h.uid}`));
    if (['APPROVED', 'COMPLETED'].includes(exit.data()?.status)) throw new InventoryError('Employee is in an approved exit process.', 409);
    a.run({ action: 'assign', id, employeeId: h.uid });
  });
  return ok({ item: (await assetViews(cid)).find((x) => x.id === id) });
}

async function assetReturn(ctx: AuthContext, b: any): Promise<Result> {
  const cid = ctx.companyId!;
  const id = str(b.id, 100);
  if (!(await inventoryState(cid)).rows.some((r) => r.id === id && r.kind === 'asset')) return fail(404, 'Asset not found.');
  const on = str(b.returnedOn, 10) || todayIst();
  if (!isDay(on)) return fail(400, 'Enter a valid date.');
  const condition = ['GOOD', 'DAMAGED', 'LOST'].includes(str(b.condition, 10)) ? str(b.condition, 10) : 'GOOD';
  const note = str(b.note, 200) || `Returned on ${on} (Joining screen)`;
  await changeAssets(cid, await assetActor(ctx), async (a) => {
    if (!HOLDING.includes(a.state.rows.find((r) => r.id === id)!.status)) throw new InventoryError('This asset is not issued to anyone.', 409);
    a.run(condition === 'LOST' ? { action: 'mark-lost', id, note } : { action: 'return', id, condition: condition === 'DAMAGED' ? 'Damaged' : 'Good', note });
  });
  return ok({ item: (await assetViews(cid)).find((x) => x.id === id) });
}

/** Assets still held by someone: used by exit clearance screens. */
export async function assetsHeldBy(cid: string, uid: string): Promise<AssetView[]> {
  await moveLegacyAssets(cid);
  return (await assetViews(cid)).filter((a) => a.holderUid === uid);
}

// ------------------------------------------------------------------ joining board

async function joiningBoard(cid: string): Promise<Result> {
  const [offers, assets, kit] = await Promise.all([listItems(cid, 'offer'), assetViews(cid), welcomeKitFor(cid)]);
  const snap = await db().collection('onboardings').where('companyId', '==', cid).get();
  const recs = new Map<string, any>(snap.docs.map((d: any) => [d.id, { ...d.data(), id: d.id }]));
  const rows = offers
    .filter((o) => ['ACCEPTED', 'JOINED'].includes(o.status) || o.onboardingId)
    .map((o) => {
      const rec = o.onboardingId ? recs.get(o.onboardingId) : null;
      const required = ONBOARDING_DOCUMENTS.filter((d) => d.required);
      const uploaded = rec ? required.filter((d) => rec.docs?.[d.key]).length : 0;
      const kitDone = rec ? kit.items.filter((i) => rec.kit?.[i]).length : 0;
      return {
        offerId: o.id, onboardingId: o.onboardingId || '', candidateName: o.candidateName, designation: o.designation, department: o.department, joiningDate: o.joiningDate,
        ctcLpa: o.approvedCtcLpa, offerStatus: o.status, onboardingError: o.onboardingError || '', employeeId: rec?.employeeId || o.employeeId || '',
        onboardingStatus: rec?.status || '', docsUploaded: uploaded, docsRequired: required.length, emergency: !!rec?.emergency?.name,
        kit: { done: kitDone, total: kit.items.length, ticks: rec?.kit || {} }, itAccounts: rec?.itAccounts || {},
        assets: assets.filter((a) => a.status === 'ISSUED' && rec && a.holderOnboardingId === rec.id).map((a) => ({ id: a.id, tag: a.tag, type: a.type })),
      };
    })
    .sort((a, b) => String(a.joiningDate).localeCompare(String(b.joiningDate)));
  return ok({ rows, kit, itKeys: IT_KEYS, today: todayIst() });
}

// ------------------------------------------------------------------ routing

const ACTIONS: Record<string, 'GET' | 'POST'> = {
  'joining-board': 'GET', 'asset-list': 'GET', 'asset-save': 'POST', 'asset-issue': 'POST', 'asset-return': 'POST',
  'kit-get': 'GET', 'kit-save': 'POST', 'kit-tick': 'POST', 'it-set': 'POST',
};

export async function routeJoining(r: PipeRequest): Promise<Result | null> {
  const method = ACTIONS[r.action];
  if (!method) return null;
  try {
    if (r.method !== method) return fail(405, 'Method not allowed.');
    const ctx = await requireActiveTenant(r.headers);
    if (!ctx.companyId) return fail(403, 'Open this as a company user.');
    if (!isHr(ctx)) return fail(403, 'You do not have permission to do this.');
    const cid = ctx.companyId;
    const b = r.body && typeof r.body === 'object' ? r.body : {};
    if (r.action === 'joining-board' || r.action.startsWith('asset-')) await moveLegacyAssets(cid);
    switch (r.action) {
      case 'joining-board': return await joiningBoard(cid);
      case 'asset-list': return await assetList(cid, r.query);
      case 'asset-save': return await assetSave(ctx, b);
      case 'asset-issue': return await assetIssue(ctx, b);
      case 'asset-return': return await assetReturn(ctx, b);
      case 'kit-get': return await kitGet(cid);
      case 'kit-save': return await kitSave(ctx, b);
      case 'kit-tick': return await kitTick(ctx, b);
      default: return await itSet(ctx, b);
    }
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return { status: known.status, json: known.json };
    if (err instanceof InventoryError) return fail(err.status, err.message);
    if (err?.code === 'PAYROLL_TRANSACTION_REQUIRED') return fail(409, 'The asset register requires MongoDB replica-set transactions.');
    console.error('[Joining] error:', err);
    return fail(500, err?.message || 'Joining request failed.');
  }
}
