import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ChevronRight, Download, File as FileIcon, FileText, Film, Folder, FolderInput, FolderPlus, LayoutGrid, Library as LibraryIcon, List, Loader2, Pencil,
  RotateCcw, Search, Share2, Trash2, Upload, Users, X,
} from 'lucide-react';
import {
  daysLeft, filtersActive, folderTree, kindOf, libraryAccepts, matchesFilters, noFilters, sortEntries,
  type FileKind, type Filters, type LibraryAccess, type SortKey,
} from '../../../shared/libraryRules';
import { library, type LibraryData, type LibraryEntry } from '../../services/libraryService';
import { PageHeader, searchInput, tbl } from '../common/pageChrome';
import { FilePreviewModal } from './FilePreviewModal';

const btn = 'inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl text-sm font-bold cursor-pointer disabled:opacity-50 disabled:cursor-default';
const primary = `${btn} bg-[#6A3DE8] text-white hover:bg-[#5b3ee0]`;
const ghost = `${btn} bg-white border border-slate-300 text-slate-700 hover:bg-slate-50`;
const select = 'h-10 bg-white border border-slate-300 rounded-xl px-3 text-sm text-slate-700';
const iconBtn = 'p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer';
const DRAG = 'application/x-library-items';
const KINDS: Record<FileKind | 'all', string> = { all: 'All types', word: 'Word', pdf: 'PDF', text: 'Text', video: 'Video', other: 'Other' };

const sizeLabel = (n = 0) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);
const dateLabel = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

const EntryIcon: React.FC<{ entry: LibraryEntry; size?: string }> = ({ entry, size = 'w-5 h-5' }) => {
  if (entry.kind === 'folder') return entry.access && entry.access !== 'private' ? <Users className={`${size} text-[#6A3DE8] shrink-0`} /> : <Folder className={`${size} text-violet-400 fill-violet-100 shrink-0`} />;
  const I = kindOf(entry.name) === 'video' ? Film : kindOf(entry.name) === 'other' ? FileIcon : FileText;
  return <I className={`${size} text-slate-500 shrink-0`} />;
};

/** Grid tile colours by kind: folders violet, Word blue, PDF rose, video amber, the rest slate. */
const tileTone = (entry: LibraryEntry) => {
  if (entry.kind === 'folder') return 'bg-violet-50 border-violet-100';
  const k = kindOf(entry.name);
  return k === 'word' ? 'bg-sky-50 border-sky-100' : k === 'pdf' ? 'bg-rose-50 border-rose-100' : k === 'video' ? 'bg-amber-50 border-amber-100' : 'bg-slate-50 border-slate-100';
};

const VIEW_KEY = 'amaavigo_library_view';
type View = 'grid' | 'list';
const readView = (): View => { try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; } };

interface UploadState { key: string; name: string; progress: number; error?: string; note?: string; done?: boolean }
type Dialog = { kind: 'folder' } | { kind: 'rename' | 'share'; entry: LibraryEntry } | { kind: 'move' | 'purge'; ids: string[] };

export interface FileLibraryProps {
  /** Pick mode: choosing a file calls this instead of opening the preview, and nothing can be changed. */
  onPick?: (file: LibraryEntry) => void;
  /** Which files can be chosen in pick mode. */
  pickable?: (file: LibraryEntry) => boolean;
  /** Extra buttons in the preview, for example "Create document". */
  fileActions?: (file: LibraryEntry, close: () => void) => React.ReactNode;
}

export const FileLibrary: React.FC<FileLibraryProps> = ({ onPick, pickable, fileActions }) => {
  const picking = !!onPick;
  const [data, setData] = useState<LibraryData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ text: string; undo?: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [inTrash, setInTrash] = useState(false);
  const [filters, setFilters] = useState<Filters>(noFilters);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'name', desc: false });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [preview, setPreview] = useState<LibraryEntry | null>(null);
  const [uploads, setUploads] = useState<UploadState[]>([]);
  const [hover, setHover] = useState<string | null | undefined>(undefined);
  // Grid by default; the choice is remembered in this browser.
  const [view, setViewState] = useState<View>(readView);
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* storage blocked */ } };
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try { setData(await library.list()); setError(''); } catch (e: any) { setError(e?.message || 'Could not open the Library.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const entries: LibraryEntry[] = data?.entries || [];
  const byId = new Map(entries.map((e) => [e.id, e]));
  // The open folder may have been deleted or unshared since it was opened.
  const current = folderId && byId.has(folderId) ? folderId : null;
  const path: LibraryEntry[] = [];
  for (let node = current ? byId.get(current) : undefined; node && path.length < 50; node = node.parentId ? byId.get(node.parentId) : undefined) path.unshift(node);

  const searching = filtersActive(filters);
  const shown = inTrash ? data?.trash || [] : sortEntries(
    entries.filter((e) => {
      if (pickable && e.kind === 'file' && !pickable(e)) return false;
      if (searching) return matchesFilters(e, filters);
      // Something shared from inside a folder this person can not see is listed at the top level.
      return (e.parentId && byId.has(e.parentId) ? e.parentId : null) === current;
    }),
    sort.key, sort.desc,
  );
  const chosen = shown.filter((e) => selected.has(e.id));
  const locked = chosen.some((e) => !e.canEdit);
  const owners = [...new Map(entries.map((e) => [e.ownerId, e.ownerName])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const departmentName = (id?: string | null) => data?.departments.find((d) => d.id === id)?.name || 'a department';
  const subtitle = (e: LibraryEntry) => {
    if (e.kind !== 'folder') return searching && !inTrash ? `In ${(e.parentId && byId.get(e.parentId)?.name) || 'Library'}` : '';
    if (inTrash) return 'Folder';
    const count = entries.filter((x) => x.parentId === e.id).length;
    const shared = e.access === 'company' ? ' · Shared with everyone' : e.access === 'department' ? ` · Shared with ${departmentName(e.departmentId)}` : '';
    return `${count} item${count === 1 ? '' : 's'}${shared}`;
  };

  const go = (id: string | null) => { setFolderId(id); setSelected(new Set()); setFilters(noFilters); setNotice(null); };
  const showTrash = (on: boolean) => { setInTrash(on); setSelected(new Set()); setNotice(null); };

  async function run(job: () => Promise<unknown>, done?: { text: string; undo?: string[] }) {
    setBusy(true); setError(''); setNotice(null);
    try {
      await job();
      setSelected(new Set()); setDialog(null);
      if (done) setNotice(done);
      await load();
    } catch (e: any) {
      setError(e?.message || 'That did not work.');
      await library.list().then(setData).catch(() => {});
    } finally { setBusy(false); }
  }
  const remove = (ids: string[]) => run(() => library.remove(ids), { text: `Moved ${ids.length === 1 ? '1 item' : `${ids.length} items`} to Trash. Items are deleted for good after ${data?.trashDays} days.`, undo: ids });
  const move = (ids: string[], to: string | null) => run(() => library.move(ids, to), { text: `Moved ${ids.length === 1 ? '1 item' : `${ids.length} items`} to ${to ? byId.get(to)?.name || 'the folder' : 'Library'}.` });

  async function uploadFiles(files: File[], to: string | null) {
    const stamp = Date.now();
    const batch = files.map((f, i) => ({ key: `${stamp}-${i}`, name: f.name, progress: 0 }));
    setUploads((list) => [...list.filter((u) => !u.done), ...batch]);
    const patch = (key: string, change: Partial<UploadState>) => setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...change } : u)));
    for (const [i, file] of files.entries()) {
      const { key } = batch[i];
      try {
        if (data && file.size > data.maxBytes) throw new Error(`Files can be up to ${Math.floor(data.maxBytes / 1048576)} MB.`);
        const result = await library.upload(file, to, (progress) => patch(key, { progress }));
        patch(key, { done: true, progress: 1, note: result.duplicates.length ? `Same content as ${result.duplicates.join(', ')}. Uploaded anyway.` : undefined });
      } catch (e: any) {
        patch(key, { done: true, error: e?.message || 'Upload failed.' });
      }
    }
    await load();
  }

  // Drag and drop: files from the computer are uploaded, Library items are moved.
  const dropTarget = (to: string | null) => (picking || inTrash ? {} : {
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(DRAG) || e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); setHover(to); } },
    onDragLeave: () => setHover(undefined),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault(); e.stopPropagation(); setHover(undefined);
      const moving = e.dataTransfer.getData(DRAG);
      if (moving) {
        const ids = (JSON.parse(moving) as string[]).filter((id) => id !== to);
        if (ids.length) void move(ids, to);
      } else if (e.dataTransfer.files.length) void uploadFiles([...e.dataTransfer.files], to);
    },
  });
  const draggable = (entry: LibraryEntry) => (picking || inTrash || !entry.canEdit ? {} : {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DRAG, JSON.stringify(selected.has(entry.id) ? [...selected] : [entry.id]));
      e.dataTransfer.effectAllowed = 'move';
    },
  });

  const open = (entry: LibraryEntry) => {
    if (inTrash) return;
    if (entry.kind === 'folder') go(entry.id);
    else if (onPick) onPick(entry);
    else setPreview(entry);
  };
  const toggle = (id: string) => setSelected((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  const header = (key: SortKey, label: string) => (
    <th className={tbl.th}>
      <button type="button" className="font-bold cursor-pointer" onClick={() => setSort({ key, desc: sort.key === key && !sort.desc })}>
        {label}{sort.key === key ? (sort.desc ? ' ↓' : ' ↑') : ''}
      </button>
    </th>
  );

  const rowActions = (entry: LibraryEntry) => inTrash ? (
    <>
      <button type="button" className={iconBtn} title="Restore" aria-label={`Restore ${entry.name}`} onClick={() => run(() => library.restore([entry.id]), { text: 'Restored.' })}><RotateCcw className="w-4 h-4" /></button>
      <button type="button" className={iconBtn} title="Delete for good" aria-label={`Delete ${entry.name} for good`} onClick={() => setDialog({ kind: 'purge', ids: [entry.id] })}><Trash2 className="w-4 h-4" /></button>
    </>
  ) : (
    <>
      {entry.kind === 'file' && <button type="button" className={iconBtn} title="Download" aria-label={`Download ${entry.name}`} onClick={() => library.download(entry.id).catch((e) => setError(e.message))}><Download className="w-4 h-4" /></button>}
      {entry.canEdit && entry.kind === 'folder' && <button type="button" className={iconBtn} title="Who can see this" aria-label={`Share ${entry.name}`} onClick={() => setDialog({ kind: 'share', entry })}><Share2 className="w-4 h-4" /></button>}
      {entry.canEdit && (
        <>
          <button type="button" className={iconBtn} title="Rename" aria-label={`Rename ${entry.name}`} onClick={() => setDialog({ kind: 'rename', entry })}><Pencil className="w-4 h-4" /></button>
          <button type="button" className={iconBtn} title="Move to…" aria-label={`Move ${entry.name}`} onClick={() => setDialog({ kind: 'move', ids: [entry.id] })}><FolderInput className="w-4 h-4" /></button>
          <button type="button" className={iconBtn} title="Move to Trash" aria-label={`Move ${entry.name} to Trash`} onClick={() => remove([entry.id])}><Trash2 className="w-4 h-4" /></button>
        </>
      )}
    </>
  );
  const viewToggle = (
    <div className="inline-flex h-10 items-center rounded-xl border border-slate-300 bg-white p-1" role="group" aria-label="View">
      {([['grid', LayoutGrid, 'Grid view'], ['list', List, 'List view']] as const).map(([v, I, label]) => (
        <button key={v} type="button" aria-pressed={view === v} aria-label={label} title={label} onClick={() => setView(v)}
          className={`h-full w-9 rounded-lg flex items-center justify-center cursor-pointer ${view === v ? 'bg-[#F1ECFE] text-[#6A3DE8]' : 'text-slate-500 hover:text-slate-800'}`}><I className="w-4 h-4" /></button>
      ))}
    </div>
  );

  return (
    <div className="flex flex-col gap-4" {...dropTarget(current)}>
      {!picking && (
        <PageHeader icon={LibraryIcon} title={inTrash ? 'Library Trash' : 'File Library'}
          subtitle={inTrash ? `Restore items, or remove them for good. They are deleted automatically after ${data?.trashDays || 30} days.` : 'Your files are private until you share the folder they are in.'}
          actions={inTrash ? <button type="button" className={ghost} onClick={() => showTrash(false)}><ArrowLeft className="w-4 h-4" /> Back to Library</button> : (
            <>
              <button type="button" className={ghost} onClick={() => showTrash(true)}><Trash2 className="w-4 h-4" /> Trash{data?.trash.length ? ` (${data.trash.length})` : ''}</button>
              <button type="button" className={ghost} onClick={() => setDialog({ kind: 'folder' })} disabled={!data}><FolderPlus className="w-4 h-4" /> New folder</button>
              <button type="button" className={primary} onClick={() => picker.current?.click()} disabled={!data}><Upload className="w-4 h-4" /> Upload files</button>
              <input ref={picker} type="file" multiple accept={libraryAccepts} className="hidden" onChange={(e) => { const files = [...(e.target.files || [])]; e.target.value = ''; if (files.length) void uploadFiles(files, current); }} />
            </>
          )} />
      )}

      {!inTrash && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative flex-1 min-w-[14rem]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input className={searchInput} aria-label="Search the Library" placeholder="Search all files and folders" value={filters.text} onChange={(e) => setFilters({ ...filters, text: e.target.value })} />
          </label>
          <select className={select} aria-label="File type" value={filters.kind} onChange={(e) => setFilters({ ...filters, kind: e.target.value as Filters['kind'] })}>
            {(['all', 'word', 'pdf', 'text', 'video'] as const).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}
          </select>
          {!picking && (
            <>
              <select className={select} aria-label="Added by" value={filters.owner} onChange={(e) => setFilters({ ...filters, owner: e.target.value })}>
                <option value="">Added by anyone</option>
                {owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
              <input type="date" className={select} aria-label="Added from" title="Added from" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
              <input type="date" className={select} aria-label="Added until" title="Added until" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
            </>
          )}
          {searching && <button type="button" className="text-sm font-bold text-[#6A3DE8] cursor-pointer" onClick={() => setFilters(noFilters)}>Clear</button>}
          {view === 'grid' && (
            <select className={select} aria-label="Sort by" value={`${sort.key}:${sort.desc ? 'desc' : 'asc'}`} onChange={(e) => { const [key, dir] = e.target.value.split(':'); setSort({ key: key as SortKey, desc: dir === 'desc' }); }}>
              <option value="name:asc">Name A–Z</option><option value="name:desc">Name Z–A</option>
              <option value="date:desc">Newest first</option><option value="date:asc">Oldest first</option>
              <option value="size:desc">Largest first</option><option value="size:asc">Smallest first</option>
            </select>
          )}
          {viewToggle}
        </div>
      )}
      {inTrash && <div className="flex justify-end">{viewToggle}</div>}

      {!inTrash && (
        <nav aria-label="Folder path" className="flex flex-wrap items-center gap-1 text-sm font-bold text-slate-900">
          <button type="button" className={`px-2 py-1 rounded-lg hover:bg-slate-100 cursor-pointer ${hover === null ? 'bg-violet-100' : ''}`} onClick={() => go(null)} {...dropTarget(null)}>Library</button>
          {path.map((p) => (
            <React.Fragment key={p.id}>
              <ChevronRight className="w-4 h-4 text-slate-400" />
              <button type="button" className={`px-2 py-1 rounded-lg hover:bg-slate-100 cursor-pointer ${hover === p.id ? 'bg-violet-100' : ''}`} onClick={() => go(p.id)} {...dropTarget(p.id)}>{p.name}</button>
            </React.Fragment>
          ))}
          {searching && <span className="ml-2 font-normal text-slate-500">Results from every folder</span>}
        </nav>
      )}

      {error && <p role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-semibold text-rose-700">{error}</p>}
      {notice && (
        <p role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-semibold text-emerald-800">
          {notice.text}
          {notice.undo && <button type="button" className="underline cursor-pointer" onClick={() => run(() => library.restore(notice.undo!), { text: 'Restored.' })}>Undo</button>}
          <button type="button" aria-label="Dismiss" className="ml-auto cursor-pointer" onClick={() => setNotice(null)}><X className="w-4 h-4" /></button>
        </p>
      )}

      {!picking && chosen.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-violet-50 border border-violet-200 px-4 py-2.5">
          <span className="text-sm font-bold text-slate-800 mr-auto">{chosen.length} selected</span>
          {inTrash ? (
            <>
              <button type="button" className={ghost} disabled={busy} onClick={() => run(() => library.restore(chosen.map((e) => e.id)), { text: 'Restored.' })}><RotateCcw className="w-4 h-4" /> Restore</button>
              <button type="button" className={`${ghost} text-rose-700`} disabled={busy} onClick={() => setDialog({ kind: 'purge', ids: chosen.map((e) => e.id) })}><Trash2 className="w-4 h-4" /> Delete for good</button>
            </>
          ) : (
            <>
              <button type="button" className={ghost} disabled={busy || locked} title={locked ? 'Some of these were added by other people' : undefined} onClick={() => setDialog({ kind: 'move', ids: chosen.map((e) => e.id) })}><FolderInput className="w-4 h-4" /> Move to…</button>
              <button type="button" className={`${ghost} text-rose-700`} disabled={busy || locked} title={locked ? 'Some of these were added by other people' : undefined} onClick={() => remove(chosen.map((e) => e.id))}><Trash2 className="w-4 h-4" /> Move to Trash</button>
            </>
          )}
        </div>
      )}

      <div className={view === 'grid' && data && shown.length ? '' : tbl.wrap}>
        {!data ? (
          <p className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">{error ? 'The Library is not available.' : <><Loader2 className="w-4 h-4 animate-spin" /> Loading…</>}</p>
        ) : !shown.length ? (
          <p className="py-10 text-center text-sm text-slate-500">
            {inTrash ? 'The Trash is empty.' : searching ? 'No matches. Try another search or clear the filters.' : picking ? 'No usable files here.' : 'This folder is empty. Drop files here, or use Upload files or New folder.'}
          </p>
        ) : view === 'grid' ? (
          <>
            {!picking && (
              <label className="mb-2 inline-flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer">
                <input type="checkbox" checked={chosen.length === shown.length} onChange={(e) => setSelected(new Set(e.target.checked ? shown.map((x) => x.id) : []))} /> Select all
              </label>
            )}
            <ul className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]" aria-label="Library items">
              {shown.map((entry) => {
                const on = selected.has(entry.id) || hover === entry.id;
                return (
                  <li key={entry.id} {...draggable(entry)} {...(entry.kind === 'folder' ? dropTarget(entry.id) : {})}
                    className={`group relative flex flex-col rounded-2xl border bg-white p-3 transition-shadow hover:shadow-md ${on ? 'border-violet-300 ring-2 ring-violet-200' : 'border-[#EBE8F3]'}`}>
                    {!picking && (
                      <input type="checkbox" aria-label={`Select ${entry.name}`} checked={selected.has(entry.id)} onChange={() => toggle(entry.id)}
                        className={`absolute left-3 top-3 z-10 h-4 w-4 cursor-pointer ${selected.has(entry.id) ? '' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'}`} />
                    )}
                    <button type="button" onClick={() => open(entry)} className="flex flex-col text-left cursor-pointer min-w-0" title={entry.name}>
                      <span className={`flex h-28 items-center justify-center rounded-xl border ${tileTone(entry)}`}><EntryIcon entry={entry} size="w-12 h-12" /></span>
                      <span className="mt-2.5 flex items-center gap-2 min-w-0">
                        <span className="truncate font-bold text-slate-900">{entry.name}</span>
                        {(entry.copies || 1) > 1 && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800" title={`${entry.copies} files have identical content`}>Duplicate</span>}
                      </span>
                      <span className="block truncate text-xs text-slate-500">
                        {subtitle(entry) || (entry.kind === 'file' ? sizeLabel(entry.size) : '')}
                      </span>
                      <span className="mt-1 block truncate text-xs text-slate-500">
                        {entry.ownerName} · {inTrash ? `deleted for good in ${daysLeft(entry.deletedAt!)} days` : dateLabel(entry.createdAt)}{entry.kind === 'file' && subtitle(entry) ? ` · ${sizeLabel(entry.size)}` : ''}
                      </span>
                    </button>
                    {!picking && <div className="mt-2 flex items-center justify-end gap-0.5 border-t border-slate-100 pt-2">{rowActions(entry)}</div>}
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <div className="overflow-x-auto">
            <table className={tbl.table}>
              <thead>
                <tr className={tbl.headRow}>
                  {!picking && <th className="w-10 px-4"><input type="checkbox" aria-label="Select all" checked={chosen.length === shown.length} onChange={(e) => setSelected(new Set(e.target.checked ? shown.map((x) => x.id) : []))} /></th>}
                  {header('name', 'Name')}
                  <th className={tbl.th}>Added by</th>
                  {inTrash ? <th className={tbl.th}>Deleted for good in</th> : header('date', 'Added')}
                  {header('size', 'Size')}
                  {!picking && <th className={tbl.th}><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody className={tbl.body}>
                {shown.map((entry) => (
                  <tr key={entry.id} className={`${tbl.row} ${selected.has(entry.id) || hover === entry.id ? 'bg-violet-50' : ''}`} {...draggable(entry)} {...(entry.kind === 'folder' ? dropTarget(entry.id) : {})}>
                    {!picking && <td className="px-4"><input type="checkbox" aria-label={`Select ${entry.name}`} checked={selected.has(entry.id)} onChange={() => toggle(entry.id)} /></td>}
                    <td className={tbl.td}>
                      <button type="button" className="flex items-center gap-3 text-left cursor-pointer min-w-0" onClick={() => open(entry)}>
                        <EntryIcon entry={entry} />
                        <span className="min-w-0">
                          <span className="flex items-center gap-2">
                            <span className="font-bold text-slate-900 break-all">{entry.name}</span>
                            {(entry.copies || 1) > 1 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800" title={`${entry.copies} files have identical content`}>Duplicate</span>}
                          </span>
                          {subtitle(entry) && <span className="block text-xs text-slate-500">{subtitle(entry)}</span>}
                        </span>
                      </button>
                    </td>
                    <td className={`${tbl.td} text-slate-600 whitespace-nowrap`}>{entry.ownerName}</td>
                    <td className={`${tbl.td} text-slate-600 whitespace-nowrap`}>{inTrash ? `${daysLeft(entry.deletedAt!)} days` : dateLabel(entry.createdAt)}</td>
                    <td className={`${tbl.td} text-slate-600 whitespace-nowrap`}>{entry.kind === 'file' ? sizeLabel(entry.size) : '—'}</td>
                    {!picking && <td className={`${tbl.td} whitespace-nowrap text-right`}>{rowActions(entry)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {uploads.length > 0 && (
        <aside aria-label="Uploads" className="fixed bottom-4 right-4 z-40 w-80 max-w-[calc(100%-2rem)] rounded-xl border border-slate-200 bg-white shadow-lg">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100 text-sm font-bold">
            <span>{uploads.some((u) => !u.done) ? 'Uploading…' : 'Uploads finished'}</span>
            {uploads.every((u) => u.done) && <button type="button" aria-label="Close uploads" className={iconBtn} onClick={() => setUploads([])}><X className="w-4 h-4" /></button>}
          </div>
          <ul className="max-h-56 overflow-auto p-4 space-y-3">
            {uploads.map((u) => (
              <li key={u.key} className="text-xs">
                <div className="flex justify-between gap-2"><span className="truncate font-semibold">{u.name}</span><span className="text-slate-500">{u.error ? 'Failed' : u.done ? 'Done' : `${Math.round(u.progress * 100)}%`}</span></div>
                <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className={`h-1.5 rounded-full ${u.error ? 'bg-rose-500' : 'bg-[#6A3DE8]'}`} style={{ width: `${u.error ? 100 : Math.round(u.progress * 100)}%` }} /></div>
                {(u.error || u.note) && <p className={`mt-1 ${u.error ? 'text-rose-700' : 'text-amber-700'}`}>{u.error || u.note}</p>}
              </li>
            ))}
          </ul>
        </aside>
      )}

      {dialog && data && <LibraryDialog dialog={dialog} data={data} busy={busy} error={error} close={() => { setDialog(null); setError(''); }}
        createFolder={(name) => run(() => library.createFolder(name, current))}
        rename={(id, name) => run(() => library.rename(id, name))}
        share={(id, access, departmentId) => run(() => library.share(id, access, departmentId), { text: 'Sharing updated.' })}
        move={move}
        purge={(ids) => run(() => library.purge(ids), { text: 'Deleted for good.' })} />}

      {preview && <FilePreviewModal file={preview} onClose={() => setPreview(null)} actions={fileActions?.(preview, () => setPreview(null))} />}
    </div>
  );
};

const LibraryDialog: React.FC<{
  dialog: Dialog; data: LibraryData; busy: boolean; error: string; close: () => void;
  createFolder: (name: string) => void; rename: (id: string, name: string) => void;
  share: (id: string, access: LibraryAccess, departmentId?: string) => void;
  move: (ids: string[], to: string | null) => void; purge: (ids: string[]) => void;
}> = ({ dialog, data, busy, error, close, createFolder, rename, share, move, purge }) => {
  const entry = dialog.kind === 'rename' || dialog.kind === 'share' ? dialog.entry : undefined;
  const [name, setName] = useState(dialog.kind === 'rename' ? dialog.entry.name : '');
  const [access, setAccess] = useState<LibraryAccess>(entry?.access || 'private');
  const [departmentId, setDepartmentId] = useState(entry?.departmentId || data.departments[0]?.id || '');
  const [target, setTarget] = useState('');
  const title = { folder: 'New folder', rename: 'Rename', share: `Who can see “${entry?.name}”`, move: 'Move to', purge: 'Delete for good?' }[dialog.kind];
  const tree = dialog.kind === 'move' ? folderTree(data.entries, dialog.ids) : [];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (dialog.kind === 'folder') createFolder(name);
    else if (dialog.kind === 'rename') rename(dialog.entry.id, name);
    else if (dialog.kind === 'share') share(dialog.entry.id, access, access === 'department' ? departmentId : undefined);
    else if (dialog.kind === 'move') move(dialog.ids, target || null);
    else if (dialog.kind === 'purge') purge(dialog.ids);
  };
  const field = 'w-full h-11 border border-slate-300 rounded-xl px-3 text-sm bg-white';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <form onSubmit={submit} className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-4">
        <h2 className="font-extrabold text-slate-900 break-words">{title}</h2>
        {(dialog.kind === 'folder' || dialog.kind === 'rename') && <input autoFocus required maxLength={120} className={field} aria-label="Name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />}
        {dialog.kind === 'share' && (
          <>
            <select className={field} aria-label="Who can see this folder" value={access} onChange={(e) => setAccess(e.target.value as LibraryAccess)}>
              <option value="private">Only me</option>
              <option value="department">One department</option>
              <option value="company">Everyone in the company</option>
            </select>
            {access === 'department' && (
              <select required className={field} aria-label="Department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                {data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            )}
            <p className="text-xs text-slate-500">Everything inside the folder gets the same access. People it is shared with can read it and add their own files.</p>
          </>
        )}
        {dialog.kind === 'move' && (
          <select className={field} aria-label="Destination folder" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Library (top level)</option>
            {tree.map(({ folder, depth }) => <option key={folder.id} value={folder.id}>{'  '.repeat(depth)}{folder.name}</option>)}
          </select>
        )}
        {dialog.kind === 'purge' && <p className="text-sm text-slate-600">This removes {dialog.ids.length === 1 ? 'the item' : `${dialog.ids.length} items`} and anything inside. It can not be undone.</p>}
        {error && <p role="alert" className="text-sm font-semibold text-rose-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghost} onClick={close}>Cancel</button>
          <button type="submit" className={dialog.kind === 'purge' ? `${btn} bg-rose-600 text-white` : primary} disabled={busy || (dialog.kind === 'share' && access === 'department' && !departmentId)}>
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}{dialog.kind === 'purge' ? 'Delete for good' : dialog.kind === 'move' ? 'Move' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
};
