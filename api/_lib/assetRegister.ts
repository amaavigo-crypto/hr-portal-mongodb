/**
 * The one asset register: Inventory's state (inventoryStates). The Inventory module and Hiring > Joining both use it.
 * Rows from the old Joining register (hiringItems, kind "asset") are moved across the first time either screen is used.
 */
import { randomUUID } from 'node:crypto';
import { adminDb } from './firebaseAdmin.js';
import { loadPeople } from './people.js';
import { listItems } from './pipelineApi.js';
import { emptyState, transition, InventoryError, type Actor, type Command, type Event, type Row, type State } from '../../shared/inventoryEngine.js';

export const TYPE_LABEL: Record<string, string> = {
  LAPTOP: 'Laptop', DESKTOP: 'Desktop', MONITOR: 'Monitor', PHONE: 'Phone', ACCESSORY: 'Accessory', ID_CARD: 'ID card', SOFTWARE_LICENSE: 'Software licence', OTHER: 'Other',
};

const db = () => adminDb();
const stateRef = (cid: string) => db().collection('inventoryStates').doc(cid);
const lower = (v: unknown) => String(v || '').toLowerCase();
export const HOLDING = ['assigned', 'return_requested'];

export async function inventoryState(cid: string): Promise<State> {
  const snap = await stateRef(cid).get();
  return snap.exists ? (snap.data() as unknown as State) : emptyState();
}

/** Runs engine commands one after another and keeps the events. */
function applier(start: State, actor: Actor) {
  let state = start;
  const events: Event[] = [];
  const run = (command: Command) => {
    const out = transition(state, command, actor, new Date().toISOString(), randomUUID());
    state = out.state;
    events.push(...out.events);
    return out.events;
  };
  return { run, events, get state() { return state; } };
}

function save(tx: any, cid: string, state: State, events: Event[]) {
  tx.set(stateRef(cid), { companyId: cid, ...state });
  for (const e of events) tx.set(db().collection('inventoryEvents').doc(e.id), { companyId: cid, ...e });
}

/** Id of the category with this name, creating it if it is missing. */
export function categoryId(a: ReturnType<typeof applier>, name: string): string {
  const hit = a.state.rows.find((r) => r.kind === 'category' && lower(r.name) === lower(name));
  return hit ? hit.id : a.run({ action: 'category-add', name })[0].target;
}

/** One atomic change to the register. `build` gets the current state inside the transaction. */
export async function changeAssets<T>(cid: string, actor: Actor, build: (a: ReturnType<typeof applier>, tx: any) => Promise<T>): Promise<T> {
  return (db() as any).runTransaction(async (tx: any) => {
    const snap = await tx.get(stateRef(cid));
    const a = applier(snap.exists ? snap.data() : emptyState(), actor);
    const out = await build(a, tx);
    if (a.events.length) save(tx, cid, a.state, a.events);
    return out;
  }, { requireAtomic: true });
}

export async function assetsInUseBy(cid: string, uid: string): Promise<Row[]> {
  return (await inventoryState(cid)).rows.filter((r) => r.kind === 'asset' && r.employeeId === uid);
}

/**
 * Moves old Joining assets into Inventory. Safe to call any number of times; the old records are kept and marked.
 * The same serial (or the same tag, when serials do not differ) is treated as the same physical item.
 */
export async function moveLegacyAssets(cid: string): Promise<void> {
  try {
    const pending = (await listItems(cid, 'asset')).filter((x) => !x.movedAt);
    if (!pending.length) return;
    const joiners = await db().collection('onboardings').where('companyId', '==', cid).get();
    const uidOfJoiner = new Map<string, string>(joiners.docs.map((d: any) => [d.id, String(d.data().employeeUid || '')]));
    const people = (await loadPeople(cid)).map(({ uid, name }) => ({ uid, name, active: true }));
    const actor: Actor = { uid: 'system', manage: true, approve: false, view: true, recover: false, people };

    await changeAssets(cid, actor, async (a, tx) => {
      const moved: { ref: any; patch: Record<string, any> }[] = [];
      for (const item of pending) {
        const ref = db().collection('hiringItems').doc(item.id);
        const old: any = (await tx.get(ref)).data();
        if (!old || old.movedAt) continue;
        const holder = old.status === 'ISSUED' ? String(old.holderUid || uidOfJoiner.get(old.holderOnboardingId) || '') : '';
        const known = people.some((p) => p.uid === holder);
        const assets = () => a.state.rows.filter((r) => r.kind === 'asset');
        const serial = String(old.serial || '');
        const same = assets().find((r) => (serial && lower(r.serial) === lower(serial)) || (lower(r.code) === lower(old.tag) && (!serial || !r.serial)));
        let id = same?.id || '';
        if (!same) {
          let code = String(old.tag);
          for (let n = 2; assets().some((r) => lower(r.code) === lower(code)); n++) code = `${old.tag}-${n}`;
          const label = TYPE_LABEL[old.type] || 'Other';
          id = a.run({ action: 'asset-add', code, name: old.description || label, categoryId: categoryId(a, label), serial, purchaseDate: old.purchasedOn || '', condition: 'Good' })[0].target;
        }
        const free = a.state.rows.find((r) => r.id === id)!.status === 'available';
        if (old.status === 'ISSUED' && free) {
          if (known) a.run({ action: 'assign', id, employeeId: holder });
          else {
            // Nobody to assign it to: keep it out of stock until someone checks.
            const row = a.state.rows.find((r) => r.id === id)!;
            Object.assign(row, { status: 'inspection', notes: `Was issued to ${old.holderName || 'someone'} in the Joining register. Check it, then assign again.` });
          }
        }
        if (old.status === 'RETIRED' && free && !same) a.run({ action: 'retire', id, note: 'Retired in the Joining register.' });
        moved.push({ ref, patch: { ...old, movedAt: new Date().toISOString(), inventoryId: id, ...(same ? { moveNote: `Matched existing inventory asset ${same.code}` } : {}) } });
      }
      for (const m of moved) tx.set(m.ref, m.patch);
    });
  } catch (e) {
    // The screens must still open; the move is tried again next time.
    console.error('[assets] could not move old Joining assets:', e instanceof InventoryError ? e.message : (e as any)?.code || (e as any)?.message);
  }
}
