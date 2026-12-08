/**
 * Pure rules for the File Library, used by the server (to decide) and the screen (to show): who can see what,
 * what a move or delete would touch, how Trash works and how the list is searched and sorted.
 * Ported from the standalone DVC app (lib/library-rules.ts).
 */
export const trashDays = 30;

export type LibraryAccess = 'private' | 'company' | 'department';

export interface RuleEntry {
  id: string; ownerId: string; parentId: string | null; kind: 'folder' | 'file';
  name?: string; access?: LibraryAccess; departmentId?: string | null; deletedAt?: string; deletedWith?: string;
}
/** `admin` may rename, move, delete and share anything they can see. It never lets them see more. */
export interface RulePerson { id: string; departmentId: string | null; admin: boolean }
export type Plan<T> = ({ ok: true } & T) | { ok: false; error: string };

const index = <T extends RuleEntry>(rows: T[]) => new Map(rows.map((row) => [row.id, row]));

export function folderAllows(folder: RuleEntry, person: RulePerson) {
  return folder.kind === 'folder' && (folder.access === 'company' ||
    (folder.access === 'department' && !!folder.departmentId && folder.departmentId === person.departmentId));
}

/** Ids of the entries this person may see: their own, anything inside a folder they own, and anything inside a folder shared with them. */
export function visibleIds(rows: RuleEntry[], person: RulePerson) {
  const byId = index(rows);
  const seen = new Set<string>();
  for (const row of rows) {
    let node: RuleEntry | undefined = row;
    for (let step = 0; node && step < 64; step += 1) {
      if (node.ownerId === person.id || folderAllows(node, person)) { seen.add(row.id); break; }
      node = node.parentId ? byId.get(node.parentId) : undefined;
    }
  }
  return seen;
}

export const manageable = (entry: RuleEntry, person: RulePerson) => entry.ownerId === person.id || person.admin;

export function descendants<T extends RuleEntry>(rows: T[], id: string): T[] {
  const children = new Map<string, T[]>();
  for (const row of rows) if (row.parentId) children.set(row.parentId, [...(children.get(row.parentId) || []), row]);
  const found: T[] = [];
  const queue = [id];
  const done = new Set<string>();
  for (let at = 0; at < queue.length; at += 1) {
    for (const child of children.get(queue[at]) || []) {
      if (done.has(child.id)) continue;
      done.add(child.id); found.push(child); queue.push(child.id);
    }
  }
  return found;
}

const unique = (ids: unknown) => {
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || ids.some((value) => typeof value !== 'string' || !value || value.length > 100)) return null;
  return [...new Set(ids as string[])];
};

/** Checks a move of `ids` into folder `parentId` (null = top level). `live` holds the entries that are not in the Trash. */
export function planMove(live: RuleEntry[], person: RulePerson, rawIds: unknown, parentId: string | null): Plan<{ ids: string[] }> {
  const ids = unique(rawIds);
  if (!ids) return { ok: false, error: 'Choose between 1 and 200 items to move.' };
  const byId = index(live);
  const seen = visibleIds(live, person);
  for (const id of ids) {
    const entry = byId.get(id);
    if (!entry || !seen.has(id)) return { ok: false, error: 'An item you selected was not found.' };
    if (!manageable(entry, person)) return { ok: false, error: 'You can only move files and folders that you added.' };
  }
  if (parentId !== null) {
    const target = byId.get(parentId);
    if (!target || target.kind !== 'folder' || !seen.has(parentId)) return { ok: false, error: 'Folder not found.' };
    const blocked = new Set(ids.flatMap((id) => [id, ...descendants(live, id).map((row) => row.id)]));
    if (blocked.has(parentId)) return { ok: false, error: 'A folder cannot be moved into itself.' };
  }
  return { ok: true, ids: ids.filter((id) => byId.get(id)!.parentId !== parentId) };
}

/** Everything a delete would send to the Trash: the chosen items, plus the contents of chosen folders (`with` names the folder). */
export function planDelete(live: RuleEntry[], person: RulePerson, rawIds: unknown): Plan<{ tops: string[]; inside: { id: string; with: string }[] }> {
  const ids = unique(rawIds);
  if (!ids) return { ok: false, error: 'Choose between 1 and 200 items to delete.' };
  const byId = index(live);
  const seen = visibleIds(live, person);
  for (const id of ids) {
    const entry = byId.get(id);
    if (!entry || !seen.has(id)) return { ok: false, error: 'An item you selected was not found.' };
    if (!manageable(entry, person)) return { ok: false, error: 'You can only delete files and folders that you added.' };
    if (entry.kind === 'folder' && descendants(live, id).some((row) => !manageable(row, person))) {
      return { ok: false, error: `“${entry.name || 'This folder'}” contains files added by other people, so it cannot be deleted.` };
    }
  }
  const nested = new Set(ids.flatMap((id) => descendants(live, id).map((row) => row.id)));
  const tops = ids.filter((id) => !nested.has(id));
  return { ok: true, tops, inside: tops.flatMap((top) => descendants(live, top).map((row) => ({ id: row.id, with: top }))) };
}

/** The Trash items this person may see, restore or remove: top-level items they could see and manage. */
export function trashTops<T extends RuleEntry>(all: T[], person: RulePerson): T[] {
  const seen = visibleIds(all, person);
  return all.filter((row) => row.deletedAt && !row.deletedWith && seen.has(row.id) && manageable(row, person));
}

/** Restoring brings back the chosen items and what was deleted with them; items whose folder is gone return to the top level. */
export function planRestore(all: RuleEntry[], person: RulePerson, rawIds: unknown): Plan<{ restore: string[]; reparent: string[] }> {
  const ids = unique(rawIds);
  if (!ids) return { ok: false, error: 'Choose between 1 and 200 items to restore.' };
  const allowed = new Set(trashTops(all, person).map((row) => row.id));
  if (ids.some((id) => !allowed.has(id))) return { ok: false, error: 'An item you selected is not in the Trash.' };
  const byId = index(all);
  const restore = new Set(ids);
  for (const row of all) if (row.deletedWith && restore.has(row.deletedWith)) restore.add(row.id);
  const reparent = ids.filter((id) => {
    const parent = byId.get(id)!.parentId;
    if (!parent) return false;
    const holder = byId.get(parent);
    return !holder || (!!holder.deletedAt && !restore.has(parent));
  });
  return { ok: true, restore: [...restore], reparent };
}

/** Permanently removing the chosen Trash items and what was deleted with them. */
export function planPurge(all: RuleEntry[], person: RulePerson, rawIds: unknown): Plan<{ remove: string[] }> {
  const ids = unique(rawIds);
  if (!ids) return { ok: false, error: 'Choose between 1 and 200 items to delete.' };
  const allowed = new Set(trashTops(all, person).map((row) => row.id));
  if (ids.some((id) => !allowed.has(id))) return { ok: false, error: 'An item you selected is not in the Trash.' };
  const remove = new Set(ids);
  for (const row of all) if (row.deletedWith && remove.has(row.deletedWith)) remove.add(row.id);
  return { ok: true, remove: [...remove] };
}

/** Trash items that have been there longer than the retention period, with what was deleted along with them. */
export function expiredTrash(all: RuleEntry[], nowMs: number) {
  const cutoff = nowMs - trashDays * 86_400_000;
  const old = new Set(all.filter((row) => row.deletedAt && !row.deletedWith && Date.parse(row.deletedAt) < cutoff).map((row) => row.id));
  return all.filter((row) => old.has(row.id) || (row.deletedWith && old.has(row.deletedWith))).map((row) => row.id);
}

export const daysLeft = (deletedAt: string, nowMs = Date.now()) =>
  Math.max(0, Math.ceil((Date.parse(deletedAt) + trashDays * 86_400_000 - nowMs) / 86_400_000));

/** Folders a person could move items into, in tree order with depth, leaving out the moving folders and everything inside them. */
export function folderTree<T extends RuleEntry & { name: string }>(entries: T[], excluded: string[]) {
  const blocked = new Set(excluded.flatMap((id) => [id, ...descendants(entries, id).map((row) => row.id)]));
  const ids = new Set(entries.map((entry) => entry.id));
  const folders = entries.filter((entry) => entry.kind === 'folder' && !blocked.has(entry.id));
  const out: { folder: T; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const folder of folders.filter((item) => (item.parentId && ids.has(item.parentId) ? item.parentId : null) === parent).sort((a, b) => a.name.localeCompare(b.name))) {
      out.push({ folder, depth });
      if (depth < 64) walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export type FileKind = 'word' | 'pdf' | 'text' | 'video' | 'other';
const KINDS: Record<string, FileKind> = { doc: 'word', docx: 'word', pdf: 'pdf', txt: 'text', md: 'text', mp4: 'video', webm: 'video', mov: 'video', m4v: 'video', mkv: 'video', avi: 'video' };
export const kindOf = (name: string): FileKind => KINDS[name.match(/\.([^.]+)$/)?.[1].toLowerCase() || ''] || 'other';
/** The file types the Library accepts. */
export const libraryAccepts = Object.keys(KINDS).map((ext) => `.${ext}`).join(',');

export interface Filters { text: string; kind: FileKind | 'all'; owner: string; from: string; to: string }
export const noFilters: Filters = { text: '', kind: 'all', owner: '', from: '', to: '' };
export const filtersActive = (filters: Filters) => !!(filters.text.trim() || filters.kind !== 'all' || filters.owner || filters.from || filters.to);

interface Searchable extends RuleEntry { name: string; createdAt: string; size?: number }

/** Search across every folder. Type, uploader and date filters apply to files, so folders match by name only when those are unused. */
export function matchesFilters(entry: Searchable, filters: Filters) {
  const text = filters.text.trim().toLocaleLowerCase();
  if (text && !entry.name.toLocaleLowerCase().includes(text)) return false;
  const narrowed = filters.kind !== 'all' || filters.owner || filters.from || filters.to;
  if (!narrowed) return true;
  if (entry.kind === 'folder') return false;
  if (filters.kind !== 'all' && kindOf(entry.name) !== filters.kind) return false;
  if (filters.owner && entry.ownerId !== filters.owner) return false;
  const day = entry.createdAt.slice(0, 10);
  return (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to);
}

export type SortKey = 'name' | 'date' | 'size';
export function sortEntries<T extends Searchable>(entries: T[], key: SortKey, descending: boolean) {
  const sign = descending ? -1 : 1;
  const compare = (a: T, b: T) => key === 'date' ? a.createdAt.localeCompare(b.createdAt) : key === 'size' ? (a.size || 0) - (b.size || 0)
    : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  return [...entries].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'folder' ? -1 : 1) || sign * compare(a, b) || a.name.localeCompare(b.name));
}
