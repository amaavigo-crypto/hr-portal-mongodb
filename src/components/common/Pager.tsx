import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Splits a list into pages. Goes back to page 1 whenever `resetKey` changes (a new search or filter),
 * and never sits past the last page when items are removed.
 */
export function usePaged<T>(items: T[], size = 10, resetKey: unknown = '') {
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [resetKey]);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const cur = Math.min(page, pages);
  const shown = useMemo(() => items.slice((cur - 1) * size, cur * size), [items, cur, size]);
  return { shown, page: cur, pages, total: items.length, size, setPage };
}

/** Newest first by any date-like field (ISO strings or anything Date can read). Items without a date go last. */
export function newestFirst<T>(items: T[], dateOf: (x: T) => string | undefined | null): T[] {
  const t = (x: T) => { const v = Date.parse(String(dateOf(x) || '')); return Number.isFinite(v) ? v : -Infinity; };
  return items.map((x, i) => ({ x, i })).sort((a, b) => t(b.x) - t(a.x) || a.i - b.i).map((p) => p.x);
}

/** "Showing 1 – 10 of 42" plus page buttons. Renders nothing when there are no items. */
export const Pager: React.FC<{ p: { page: number; pages: number; total: number; size: number; setPage: (n: number) => void }; noun?: string; className?: string }> = ({ p, noun = 'items', className = '' }) => {
  if (p.total === 0) return null;
  const from = (p.page - 1) * p.size + 1;
  const to = Math.min(p.page * p.size, p.total);
  const nums = Array.from({ length: p.pages }, (_, i) => i + 1).filter((n) => n === 1 || n === p.pages || Math.abs(n - p.page) <= 1);
  const btn = 'inline-flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-lg border px-2 text-xs font-semibold disabled:cursor-default disabled:opacity-40';
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 px-1 py-2 text-xs text-slate-500 ${className}`}>
      <span>Showing {from} – {to} of {p.total} {noun}</span>
      {p.pages > 1 && (
        <nav className="flex items-center gap-1" aria-label="Pages">
          <button type="button" className={`${btn} border-slate-200 bg-white text-slate-600`} disabled={p.page === 1} onClick={() => p.setPage(p.page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
          {nums.map((n, i) => (
            <React.Fragment key={n}>
              {i > 0 && n - nums[i - 1] > 1 && <span className="px-1">…</span>}
              <button type="button" aria-current={n === p.page ? 'page' : undefined} onClick={() => p.setPage(n)} className={`${btn} ${n === p.page ? 'border-[#4C3EB0] bg-[#4C3EB0] text-white' : 'border-slate-200 bg-white text-slate-700'}`}>{n}</button>
            </React.Fragment>
          ))}
          <button type="button" className={`${btn} border-slate-200 bg-white text-slate-600`} disabled={p.page === p.pages} onClick={() => p.setPage(p.page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
        </nav>
      )}
    </div>
  );
};
