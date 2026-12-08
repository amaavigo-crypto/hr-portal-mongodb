/**
 * File Library: folders and files kept by a company's people, private by default and shareable by folder.
 *
 * Records live in `libraryEntries` and are reachable only through here (the browser data gateway refuses the collection).
 * File bytes live on the server's disk in data/library/<companyId>/<entryId>, apart from data/uploads, so the older
 * upload links can never reach them. A file is opened with a link that names the person it was made for; their right to
 * see the file is checked again every time the link is used, so unsharing a folder takes effect at once.
 *
 * Rules (who sees what, what may be moved or deleted) are in shared/libraryRules.ts.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { adminDb } from './firebaseAdmin.js';
import { AuthError, authErrorResponse, requireActiveTenant, type AuthContext } from './authContext.js';
import { loadPeople, personByUid } from './people.js';
import { hasFeature, serviceHasEnded } from './access.js';
import { ensureStorageRoom } from './usage.js';
import { FieldValue } from './fieldValue.js';
import { signStorageToken } from './storageToken.js';
import { hasPerm } from '../../shared/permissions.js';
import {
  descendants, expiredTrash, kindOf, manageable, planDelete, planMove, planPurge, planRestore, trashDays, trashTops, visibleIds,
  type LibraryAccess, type Plan, type RuleEntry, type RulePerson,
} from '../../shared/libraryRules.js';

export interface LibraryRecord extends RuleEntry {
  companyId: string; name: string; createdAt: string; size?: number; sha256?: string; deletedBy?: string;
}

const ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const LINK_SECONDS = 3600;

const libraryRoot = () => process.env.LIBRARY_DIR || path.join(process.cwd(), 'data', 'library');
export const maxLibraryBytes = () => {
  const n = Number(process.env.LIBRARY_MAX_BYTES);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 100 * 1024 * 1024;
};

function companyDir(companyId: string): string {
  if (!ID_RE.test(companyId)) throw new AuthError(400, 'Invalid company.');
  return path.join(libraryRoot(), companyId);
}
function filePath(companyId: string, entryId: string): string {
  if (!ID_RE.test(entryId)) throw new AuthError(404, 'Library file not found.');
  return path.join(companyDir(companyId), entryId);
}

/** Removes every Library file of a company (used when the company is deleted; the records go with the other collections). */
export async function removeCompanyLibraryFiles(companyId: string): Promise<void> {
  await fs.promises.rm(companyDir(companyId), { recursive: true, force: true });
}

// Changes read the tree and then write it, so one company's changes take turns (this runs as a single app server).
const queues = new Map<string, Promise<unknown>>();
function inTurn<T>(companyId: string, work: () => Promise<T>): Promise<T> {
  const run = (queues.get(companyId) || Promise.resolve()).then(work);
  queues.set(companyId, run.catch(() => undefined));
  return run;
}

interface Member { companyId: string; person: RulePerson }

async function member(headers: Record<string, any>): Promise<Member> {
  const c: AuthContext = await requireActiveTenant(headers);
  if (!c.companyId) throw new AuthError(403, 'Sign in with a company account to use the Library.');
  if (!(await hasFeature(c.companyId, 'documents'))) throw new AuthError(403, 'Document Version Control is not part of your plan.');
  const company = await adminDb().collection('companies').doc(c.companyId).get();
  if ((company.data() as any)?.status !== 'ACTIVE') throw new AuthError(403, 'Company is not active.');
  const me = await personByUid(c.companyId, c.uid);
  if (!me?.active) throw new AuthError(403, 'An active employee account is required.');
  return { companyId: c.companyId, person: { id: c.uid, departmentId: me?.departmentId || null, admin: c.isCompanyAdmin || hasPerm(c.perms, 'doc.delete') } };
}

async function everything(companyId: string): Promise<LibraryRecord[]> {
  const snap = await adminDb().collection('libraryEntries').where('companyId', '==', companyId).get();
  return snap.docs.map((d: any) => ({ ...(d.data() as LibraryRecord), id: d.id }));
}
const alive = (rows: LibraryRecord[]) => rows.filter((row) => !row.deletedAt);
const ref = (id: string) => adminDb().collection('libraryEntries').doc(id);
const newId = () => `lib_${randomBytes(12).toString('hex')}`;
const now = () => new Date().toISOString();

function must<T>(plan: Plan<T>) {
  if (plan.ok === false) throw new AuthError(400, plan.error);
  return plan;
}

function validName(value: unknown, label: string): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 120 || name === '.' || name === '..' || /[/\\\u0000-\u001f\u007f]/.test(name)) throw new AuthError(400, `Enter a valid ${label}.`);
  return name;
}
function validFileName(value: unknown): string {
  const name = validName(value, 'file name');
  if (kindOf(name) === 'other') throw new AuthError(400, 'The Library takes Word, PDF, text, Markdown and video files.');
  return name;
}

/** A folder the person can see, or null for the top level. */
function parentAt(rows: LibraryRecord[], person: RulePerson, value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const live = alive(rows);
  const parent = live.find((row) => row.id === value && row.kind === 'folder');
  if (!parent || !visibleIds(live, person).has(parent.id)) throw new AuthError(404, 'Folder not found.');
  return parent.id;
}

function present(row: LibraryRecord, person: RulePerson, names: Map<string, string>, copies: Map<string, number>) {
  const { companyId: _c, sha256, deletedBy: _by, deletedWith: _with, ...rest } = row;
  return {
    ...rest,
    ownerName: names.get(row.ownerId) || 'Former member',
    canEdit: manageable(row, person),
    ...(row.kind === 'folder' ? { access: row.access || 'private', departmentId: row.departmentId ?? null } : { copies: (sha256 && copies.get(sha256)) || 1 }),
  };
}

async function removeRows(companyId: string, rows: LibraryRecord[]) {
  for (const row of rows) {
    // The record goes first: a leftover file is only wasted space, a record without its file is a broken entry.
    await ref(row.id).delete();
    if (row.kind === 'file') await fs.promises.rm(filePath(companyId, row.id), { force: true }).catch((e) => console.warn('[library] could not remove a file:', e?.message || e));
  }
}

async function list({ companyId, person }: Member) {
  const rows = await inTurn(companyId, async () => {
    const current = await everything(companyId);
    const expired = new Set(expiredTrash(current, Date.now()));
    if (expired.size) await removeRows(companyId, current.filter((row) => expired.has(row.id)));
    return expired.size ? await everything(companyId) : current;
  });
  const [people, departments] = await Promise.all([
    loadPeople(companyId),
    adminDb().collection('departments').where('companyId', '==', companyId).get(),
  ]);
  const names = new Map(people.map((p) => [p.uid, p.name]));
  const live = alive(rows);
  const seen = visibleIds(live, person);
  const visible = live.filter((row) => seen.has(row.id));
  const copies = new Map<string, number>();
  for (const row of visible) if (row.sha256) copies.set(row.sha256, (copies.get(row.sha256) || 0) + 1);
  return {
    entries: visible.map((row) => present(row, person, names, copies)),
    trash: trashTops(rows, person).map((row) => present(row, person, names, new Map())).sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt))),
    departments: departments.docs.map((d: any) => ({ id: d.id, name: String(d.data().name || '') })).sort((a: any, b: any) => a.name.localeCompare(b.name)),
    me: person.id,
    maxBytes: maxLibraryBytes(),
    trashDays,
  };
}

async function change(m: Member, action: string, body: any): Promise<Record<string, unknown>> {
  const { companyId, person } = m;
  const rows = await everything(companyId);
  const live = alive(rows);
  const ids = body.ids ?? (body.id ? [body.id] : undefined);
  const visibleLive = (id: unknown) => {
    const entry = live.find((row) => row.id === id);
    if (!entry || !visibleIds(live, person).has(entry.id)) throw new AuthError(404, 'Item not found.');
    return entry;
  };

  if (action === 'folder') {
    const id = newId();
    const folder: LibraryRecord = {
      id, companyId, ownerId: person.id, parentId: parentAt(rows, person, body.parentId), kind: 'folder',
      name: validName(body.name, 'folder name'), createdAt: now(), access: 'private', departmentId: null,
    };
    await ref(id).set(folder as any);
    return { id };
  }
  if (action === 'rename') {
    const entry = visibleLive(body.id);
    if (!manageable(entry, person)) throw new AuthError(403, 'You can only rename files and folders that you added.');
    await ref(entry.id).update({ name: entry.kind === 'file' ? validFileName(body.name) : validName(body.name, 'folder name') });
    return {};
  }
  if (action === 'move') {
    const parentId = typeof body.parentId === 'string' && body.parentId ? body.parentId : null;
    const plan = must(planMove(live, person, ids, parentId));
    for (const id of plan.ids) await ref(id).update({ parentId });
    return { moved: plan.ids.length };
  }
  if (action === 'delete') {
    const plan = must(planDelete(live, person, ids));
    const deletedAt = now();
    for (const id of plan.tops) await ref(id).update({ deletedAt, deletedBy: person.id });
    for (const item of plan.inside) await ref(item.id).update({ deletedAt, deletedBy: person.id, deletedWith: item.with });
    return { deleted: plan.tops.length, days: trashDays };
  }
  if (action === 'restore') {
    const plan = must(planRestore(rows, person, ids));
    const gone = FieldValue.delete();
    for (const id of plan.restore) await ref(id).update({ deletedAt: gone, deletedBy: gone, deletedWith: gone });
    for (const id of plan.reparent) await ref(id).update({ parentId: null });
    return { restored: plan.restore.length };
  }
  if (action === 'purge') {
    const plan = must(planPurge(rows, person, ids));
    const remove = new Set(plan.remove);
    await removeRows(companyId, rows.filter((row) => remove.has(row.id)));
    return { removed: remove.size };
  }
  if (action === 'access') {
    const folder = visibleLive(body.id);
    if (folder.kind !== 'folder') throw new AuthError(400, 'Only folders can be shared.');
    if (!manageable(folder, person)) throw new AuthError(403, 'Only the person who created a folder can change who can see it.');
    const access = body.access as LibraryAccess;
    if (!['private', 'company', 'department'].includes(access)) throw new AuthError(400, 'Choose who can see this folder.');
    let departmentId: string | null = null;
    if (access === 'department') {
      departmentId = String(body.departmentId || '');
      const dept = ID_RE.test(departmentId) ? await adminDb().collection('departments').doc(departmentId).get() : null;
      if (!dept?.exists || (dept.data() as any).companyId !== companyId) throw new AuthError(400, 'Department not found.');
    }
    await ref(folder.id).update({ access, departmentId });
    return { inside: descendants(live, folder.id).length };
  }
  if (action === 'link') {
    const entry = visibleLive(body.id);
    if (entry.kind !== 'file') throw new AuthError(404, 'Library file not found.');
    return { url: fileLink(companyId, entry.id, person.id), name: entry.name };
  }
  throw new AuthError(404, `Unknown Library action "${action}".`);
}

const READ_ONLY = new Set(['list', 'link']);

function failure(err: unknown): { status: number; json: any } {
  const known = authErrorResponse(err);
  if (known) return known;
  console.error('[library] error:', err);
  return { status: 500, json: { success: false, error: 'The Library request failed.' } };
}

/** POST /api/library/<action> with a JSON body. */
export async function routeLibrary(r: { method: string; action: string; body: any; headers: Record<string, any> }): Promise<{ status: number; json: any }> {
  try {
    if (r.method !== 'POST') throw new AuthError(405, 'Method not allowed.');
    const m = await member(r.headers);
    const body = r.body && typeof r.body === 'object' ? r.body : {};
    const result = r.action === 'list' ? await list(m)
      : READ_ONLY.has(r.action) ? await change(m, r.action, body)
        : await inTurn(m.companyId, () => change(m, r.action, body));
    return { status: 200, json: { success: true, ...result } };
  } catch (err) {
    return failure(err);
  }
}

/** POST /api/library/upload?name=…&parentId=… with the file itself as the body. */
export async function uploadToLibrary(r: { headers: Record<string, any>; query: Record<string, any>; body: Readable }): Promise<{ status: number; json: any }> {
  let temporary = '';
  try {
    const m = await member(r.headers);
    const name = validFileName(r.query.name);
    const limit = maxLibraryBytes();
    const tooBig = () => new AuthError(413, `Files can be up to ${Math.floor(limit / 1024 / 1024)} MB.`);
    if (Number(r.headers['content-length']) > limit) throw tooBig();
    parentAt(await everything(m.companyId), m.person, r.query.parentId); // refuse before receiving the file

    const id = newId();
    const target = filePath(m.companyId, id);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    temporary = `${target}.part`;
    const hash = createHash('sha256');
    let size = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _enc, done) {
        size += chunk.length;
        if (size > limit) return done(tooBig());
        hash.update(chunk);
        done(null, chunk);
      },
    });
    await pipeline(r.body, meter, fs.createWriteStream(temporary, { flags: 'wx' }));
    if (!size) throw new AuthError(400, 'The file is empty.');
    const sha256 = hash.digest('hex');

    return await inTurn(m.companyId, async () => {
      const rows = await everything(m.companyId);
      // Checked again: the folder may have been deleted or unshared while the file was arriving.
      const parentId = parentAt(rows, m.person, r.query.parentId);
      await ensureStorageRoom(m.companyId, size);
      await fs.promises.rename(temporary, target);
      temporary = target;
      const record: LibraryRecord = { id, companyId: m.companyId, ownerId: m.person.id, parentId, kind: 'file', name, createdAt: now(), size, sha256 };
      await ref(id).set(record as any);
      temporary = '';
      // Identical files are allowed. The person is only told about them.
      const live = alive(rows);
      const seen = visibleIds(live, m.person);
      const duplicates = live.filter((row) => row.sha256 === sha256 && seen.has(row.id)).slice(0, 5).map((row) => row.name);
      return { status: 201, json: { success: true, id, name, duplicates } };
    });
  } catch (err) {
    return failure(err);
  } finally {
    if (temporary) await fs.promises.rm(temporary, { force: true }).catch(() => {});
  }
}

const signature = (companyId: string, entryId: string, uid: string, expires: number) => signStorageToken(`library:${companyId}:${entryId}:${uid}:${expires}`);

export function fileLink(companyId: string, entryId: string, uid: string, nowMs = Date.now()): string {
  const expires = Math.floor(nowMs / 1000) + LINK_SECONDS;
  const q = new URLSearchParams({ c: companyId, u: uid, e: String(expires), t: signature(companyId, entryId, uid, expires) });
  return `/api/library/file/${entryId}?${q}`;
}

/**
 * GET /api/library/file/:id (opened by <iframe>, <video> and download links, which cannot send a sign-in header).
 * The link must be unexpired and unaltered, and the person it names must still be able to see the file.
 */
export async function openLibraryFile(entryId: string, query: Record<string, any>): Promise<{ status: 200; path: string; name: string } | { status: 403 | 404; error: string }> {
  const refused = { status: 403 as const, error: 'This file link has expired or is not valid. Open the file again from the Library.' };
  const companyId = String(query.c || '');
  const uid = String(query.u || '');
  const expires = Number(query.e);
  const given = Buffer.from(String(query.t || ''));
  if (!ID_RE.test(entryId) || !ID_RE.test(companyId) || !uid || !Number.isInteger(expires) || expires * 1000 < Date.now()) return refused;
  const expected = Buffer.from(signature(companyId, entryId, uid, expires));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return refused;

  const [me, company, rows] = await Promise.all([personByUid(companyId, uid), adminDb().collection('companies').doc(companyId).get(), everything(companyId)]);
  if (!me || !me.active || (company.data() as any)?.status !== 'ACTIVE' || await serviceHasEnded(companyId) || !(await hasFeature(companyId, 'documents'))) return refused;
  const live = alive(rows);
  const entry = live.find((row) => row.id === entryId && row.kind === 'file');
  const person: RulePerson = { id: uid, departmentId: me.departmentId || null, admin: false };
  if (!entry || !visibleIds(live, person).has(entry.id)) return { status: 404, error: 'File not found.' };
  const stored = filePath(companyId, entry.id);
  if (!fs.existsSync(stored)) return { status: 404, error: 'File not found.' };
  return { status: 200, path: stored, name: entry.name };
}
