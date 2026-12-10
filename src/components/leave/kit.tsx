import React from 'react';
import { BarChart3, CalendarCheck, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, FileText, Inbox, LayoutGrid, Palmtree, Search, Target, TrendingUp, Users, Wallet } from 'lucide-react';

/** Shared pieces for the Leave & Attendance screens (violet theme). */

export const btnViolet = 'inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#6A3DE8] px-5 text-sm font-semibold text-white shadow-sm hover:bg-[#5A2FD0] disabled:opacity-50 cursor-pointer transition-colors';
export const btnOutline = 'inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-800 hover:border-violet-300 hover:bg-violet-50/40 disabled:opacity-50 cursor-pointer transition-colors';
export const field = 'h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-200';

/** Picks a fitting icon for a page title when the screen does not pass one, so every page gets the title tile. */
const TITLE_ICONS: [RegExp, React.FC<{ className?: string }>][] = [
  [/attendance|regulari/i, CalendarCheck], [/leave|holiday/i, Palmtree], [/approv/i, Inbox], [/report|summary|analytic/i, BarChart3],
  [/payslip|payroll|salary|tax|claim|loan|bank/i, Wallet], [/goal|target|okr/i, Target], [/review|feedback|calibrat|1:1|one.on.one|pip/i, ClipboardCheck],
  [/increment|compens/i, TrendingUp], [/cycle|calendar/i, CalendarDays], [/partner|people|team|employee/i, Users], [/polic/i, FileText],
];
export const iconForTitle = (title: string): React.FC<{ className?: string }> => TITLE_ICONS.find(([re]) => re.test(title))?.[1] || LayoutGrid;

/** The page title row: soft violet icon tile, big title, one line of help, and the page's buttons on the right. */
export const PageHead: React.FC<{ title: string; subtitle: string; Icon?: React.FC<{ className?: string }>; children?: React.ReactNode }> = ({ title, subtitle, Icon, children }) => {
  const I = Icon || iconForTitle(title);
  return (
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-4">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-[#E6DEFC] bg-[#F1ECFE] text-[#6A3DE8]"><I className="h-7 w-7" /></span>
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold leading-tight tracking-tight text-[#1C1733]">{title}</h1>
          <p className="mt-0.5 text-[15px] text-slate-600">{subtitle}</p>
        </div>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2.5">{children}</div>}
    </header>
  );
};

/** Card colours: [card background and border, icon colour, number pill]. */
const TONES = {
  green: ['bg-gradient-to-br from-emerald-50/70 to-white border-emerald-100', 'text-emerald-600', 'bg-emerald-100/80 text-emerald-700'],
  violet: ['bg-gradient-to-br from-violet-50/80 to-white border-violet-100', 'text-violet-600', 'bg-violet-100/80 text-violet-700'],
  orange: ['bg-gradient-to-br from-amber-50/70 to-white border-amber-100', 'text-amber-500', 'bg-amber-100/80 text-amber-700'],
  amber: ['bg-gradient-to-br from-amber-50/70 to-white border-amber-100', 'text-amber-500', 'bg-amber-100/80 text-amber-700'],
  rose: ['bg-gradient-to-br from-rose-50/70 to-white border-rose-100', 'text-rose-500', 'bg-rose-100/80 text-rose-700'],
  blue: ['bg-gradient-to-br from-sky-50/80 to-white border-sky-100', 'text-sky-600', 'bg-sky-100/80 text-sky-700'],
} as const;
export type Tone = keyof typeof TONES;

/** A number card: icon and label on top, big number with an optional pill (e.g. a percentage), and a line underneath. */
export const Kpi: React.FC<{ label: string; value: React.ReactNode; sub?: React.ReactNode; pill?: React.ReactNode; tone: Tone; Icon: React.FC<{ className?: string }>; onClick?: () => void }> = ({ label, value, sub, pill, tone, Icon, onClick }) => {
  const t = TONES[tone];
  const body = (
    <>
      <span className="flex items-center gap-2.5"><Icon className={`h-6 w-6 shrink-0 ${t[1]}`} /><span className="truncate text-[15px] font-semibold text-slate-800">{label}</span></span>
      <span className="mt-1.5 flex items-center justify-between gap-2">
        <span className="truncate text-[28px] font-bold leading-tight tabular-nums text-[#1C1733]">{value}</span>
        {pill !== undefined && pill !== null && pill !== '' && <span className={`shrink-0 rounded-lg px-2 py-0.5 text-[13px] font-bold tabular-nums ${t[2]}`}>{pill}</span>}
      </span>
      {sub && <span className="mt-1 block truncate text-[13px] text-slate-600">{sub}</span>}
    </>
  );
  const cls = `flex min-w-0 flex-col rounded-2xl border px-5 py-4 text-left shadow-[0_1px_2px_rgba(28,20,60,0.04)] ${t[0]}`;
  return onClick ? <button type="button" onClick={onClick} className={`${cls} w-full cursor-pointer transition-shadow hover:shadow-md`}>{body}</button> : <div className={cls}>{body}</div>;
};

export const Panel: React.FC<{ title?: React.ReactNode; Icon?: React.FC<{ className?: string }>; right?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ title, Icon, right, className = '', children }) => (
  <section className={`min-w-0 rounded-2xl border border-[#EBE8F3] bg-white p-5 shadow-[0_1px_2px_rgba(28,20,60,0.04)] ${className}`}>
    {(title || right) && (
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold text-slate-950">{Icon && <Icon className="h-5 w-5 text-violet-600" />}{title}</h2>{right}
      </div>
    )}
    {children}
  </section>
);

export const Tabs: React.FC<{ tabs: { key: string; label: string; count?: number }[]; value: string; onChange: (k: string) => void }> = ({ tabs, value, onChange }) => (
  <div className="flex flex-wrap gap-x-7 gap-y-1 border-b border-slate-200" role="tablist">
    {tabs.map((t) => (
      <button key={t.key} type="button" role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
        className={`-mb-px inline-flex items-center gap-2 border-b-2 px-1 pb-3 pt-2 text-sm font-semibold cursor-pointer ${value === t.key ? 'border-violet-600 text-violet-700' : 'border-transparent text-slate-800 hover:text-violet-700'}`}>
        {t.label}
        {t.count !== undefined && <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${value === t.key ? 'bg-violet-600 text-white' : 'bg-slate-100 text-slate-700'}`}>{t.count}</span>}
      </button>
    ))}
  </div>
);

export const Pager: React.FC<{ page: number; total: number; per: number; noun: string; onPage: (n: number) => void }> = ({ page, total, per, noun, onPage }) => {
  const pages = Math.max(1, Math.ceil(total / per));
  const cur = Math.min(page, pages);
  const nums = Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - cur) <= 1);
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
      <span>{total === 0 ? 'Showing 0' : `Showing ${(cur - 1) * per + 1} – ${Math.min(cur * per, total)}`} of {total} {noun}</span>
      {pages > 1 && (
        <div className="flex items-center gap-1.5">
          <button type="button" aria-label="Previous page" disabled={cur === 1} onClick={() => onPage(cur - 1)} className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40 cursor-pointer"><ChevronLeft className="h-4 w-4" /></button>
          {nums.map((n, i) => (
            <React.Fragment key={n}>
              {i > 0 && n - nums[i - 1] > 1 && <span className="px-1 text-slate-400">…</span>}
              <button type="button" onClick={() => onPage(n)} aria-current={n === cur ? 'page' : undefined} className={`h-9 w-9 rounded-lg border text-sm font-semibold cursor-pointer ${n === cur ? 'border-violet-600 bg-violet-600 text-white' : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'}`}>{n}</button>
            </React.Fragment>
          ))}
          <button type="button" aria-label="Next page" disabled={cur === pages} onClick={() => onPage(cur + 1)} className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40 cursor-pointer"><ChevronRight className="h-4 w-4" /></button>
        </div>
      )}
    </div>
  );
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthShort = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** "Jan 2025" box with previous and next arrows. */
export const MonthChip: React.FC<{ month: string; onShift: (n: number) => void; disableNext?: boolean }> = ({ month, onShift, disableNext }) => (
  <div className="flex h-11 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2 shadow-sm">
    <CalendarDays className="ml-1 h-4 w-4 text-violet-600" />
    <span className="min-w-[5.5rem] px-1 text-center text-sm font-semibold text-slate-800">{monthShort(month)}</span>
    <button type="button" aria-label="Previous month" onClick={() => onShift(-1)} className="rounded-lg p-1.5 hover:bg-slate-100 cursor-pointer"><ChevronLeft className="h-4 w-4" /></button>
    <button type="button" aria-label="Next month" disabled={disableNext} onClick={() => onShift(1)} className="rounded-lg p-1.5 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"><ChevronRight className="h-4 w-4" /></button>
  </div>
);

export const shiftMonthStr = (month: string, n: number) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };

export const SearchBox: React.FC<{ value: string; onChange: (v: string) => void; placeholder: string; className?: string }> = ({ value, onChange, placeholder, className = '' }) => (
  <label className={`relative block ${className}`}>
    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
    <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={`${field} w-full pl-9`} aria-label={placeholder} />
  </label>
);

export const Select: React.FC<{ value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label: string; className?: string }> = ({ value, onChange, options, label, className = '' }) => (
  <label className={`relative inline-block ${className}`}>
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={`${field} w-full appearance-none pr-9 font-medium cursor-pointer`}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
  </label>
);

export const THead: React.FC<{ cols: string[] }> = ({ cols }) => (
  <thead><tr className="bg-[#F8F7FC] text-[13px] font-semibold text-slate-700">{cols.map((c) => <th key={c} className="whitespace-nowrap px-3 py-3 first:rounded-l-lg last:rounded-r-lg">{c}</th>)}</tr></thead>
);

export const pillTone: Record<string, string> = {
  green: 'bg-emerald-50 text-emerald-700', amber: 'bg-amber-50 text-amber-700', rose: 'bg-rose-50 text-rose-700', violet: 'bg-violet-50 text-violet-700',
  blue: 'bg-sky-50 text-sky-700', slate: 'bg-slate-100 text-slate-600', orange: 'bg-brand-50 text-brand-700',
};
export const Pill: React.FC<{ tone?: string; children: React.ReactNode }> = ({ tone = 'slate', children }) => (
  <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${pillTone[tone] || pillTone.slate}`}>{children}</span>
);

/** DD Mon YYYY. */
export const dmy = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
/** "09:02" to "09:02 AM". */
export const t12 = (hhmm?: string | null) => {
  if (!hhmm) return '--';
  const [h, m] = hhmm.split(':').map(Number);
  return `${String(h % 12 || 12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
