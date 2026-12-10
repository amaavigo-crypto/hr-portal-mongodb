import React from 'react';
import { createModuleNav, NavItem } from '../moduleNav';
import { pmService } from '../../services/pmService';
import { Pill } from '../leave/kit';

/** Every call of the Keka-style Performance module goes to /api/pm/perf-<action> (server: api/_lib/perfApi.ts). */
export const perf = {
  get: <T = any>(action: string, params: Record<string, string | undefined> = {}) => pmService.get<T>(`perf-${action}`, params),
  post: <T = any>(action: string, body: unknown = {}) => pmService.post<T>(`perf-${action}`, body),
};

export type PerfSection = 'summary' | 'goals' | 'feedback' | 'meetings' | 'reviews' | 'pips' | 'cycles' | 'calibration' | 'increments';
const ALL: PerfSection[] = ['summary', 'goals', 'feedback', 'meetings', 'reviews', 'pips', 'cycles', 'calibration', 'increments'];
export const perfNav = createModuleNav('amaavigo_perf_tab', ALL, 'summary', {});

export interface PerfFlags { isHr: boolean; isApprover: boolean; isManager: boolean; isBp: boolean }
export const perfNavItems = (f: PerfFlags, todo = 0): NavItem[] => [
  { key: 'summary', label: 'Summary', ...(todo ? { badge: todo } : {}), group: 'Me' },
  { key: 'goals', label: 'Goals', group: 'Me' },
  { key: 'feedback', label: 'Feedback', group: 'Me' },
  { key: 'meetings', label: '1:1 meetings', group: 'Me' },
  { key: 'reviews', label: 'Reviews', group: 'Me' },
  { key: 'pips', label: 'Improvement plans', group: 'Me' },
  ...(f.isHr || f.isApprover ? [{ key: 'cycles', label: 'Review cycles', group: 'HR' }] : []),
  ...(f.isHr || f.isApprover || f.isBp ? [{ key: 'calibration', label: 'Calibration', group: 'HR' }] : []),
  ...(f.isHr || f.isApprover || f.isManager || f.isBp ? [{ key: 'increments', label: 'Increments', group: f.isHr || f.isApprover ? 'HR' : 'Me' }] : []),
];

/** Opens a goal, a review or another section from anywhere in the module. */
export interface Go { goal: (id: string) => void; review: (id: string) => void; section: (s: PerfSection) => void; back: () => void }
export const GoCtx = React.createContext<Go>({ goal: () => {}, review: () => {}, section: () => {}, back: () => {} });
export const useGo = () => React.useContext(GoCtx);

export const Bar: React.FC<{ pct: number; tone?: 'violet' | 'amber' | 'rose' | 'green' }> = ({ pct, tone = 'violet' }) => {
  const c = tone === 'amber' ? 'bg-amber-500' : tone === 'rose' ? 'bg-rose-500' : tone === 'green' ? 'bg-emerald-500' : 'bg-[#6A3DE8]';
  return <div className="h-2 min-w-[80px] rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className={`h-full rounded-full ${c}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} /></div>;
};

export const Avatar: React.FC<{ name?: string; size?: 'sm' | 'md' | 'lg' }> = ({ name = '', size = 'md' }) => {
  const s = size === 'lg' ? 'w-14 h-14 text-lg' : size === 'sm' ? 'w-7 h-7 text-[10px]' : 'w-9 h-9 text-xs';
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  return <span aria-hidden className={`${s} shrink-0 rounded-full bg-violet-100 text-violet-700 font-bold inline-flex items-center justify-center`}>{ini}</span>;
};

const GOAL_TONE: Record<string, string> = { ON_TRACK: 'green', AT_RISK: 'amber', BEHIND: 'rose', DONE: 'violet' };
const GOAL_WORD: Record<string, string> = { ON_TRACK: 'On track', AT_RISK: 'At risk', BEHIND: 'Behind', DONE: 'Done' };
export const GoalStatus: React.FC<{ s: string }> = ({ s }) => <Pill tone={GOAL_TONE[s] || 'slate'}>{GOAL_WORD[s] || s}</Pill>;
export const goalTone = (s: string) => (s === 'AT_RISK' ? 'amber' : s === 'BEHIND' ? 'rose' : s === 'DONE' ? 'green' : 'violet') as 'violet' | 'amber' | 'rose' | 'green';

/** 1–5 buttons. */
export const RatingPicker: React.FC<{ value?: number | null; onChange?: (n: number) => void; disabled?: boolean; label: string; max?: number; words?: string[] }> = ({ value, onChange, disabled, label, max = 5, words }) => (
  <div className="flex gap-1.5" role="radiogroup" aria-label={label}>
    {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
      <button key={n} type="button" role="radio" aria-checked={value === n} disabled={disabled} onClick={() => onChange?.(n)} title={words?.[n - 1]}
        className={`min-w-9 h-9 px-2 rounded-full text-sm font-bold border transition-colors ${value === n ? 'bg-[#6A3DE8] border-[#6A3DE8] text-white' : 'bg-white border-slate-300 text-slate-700 hover:border-violet-400'} disabled:opacity-60 disabled:cursor-default`}>
        {words ? words[n - 1] : n}
      </button>
    ))}
  </div>
);

export const Stat: React.FC<{ label: string; value: React.ReactNode; sub?: React.ReactNode }> = ({ label, value, sub }) => (
  <div className="min-w-0 flex-1 basis-48 rounded-2xl border border-violet-100 bg-gradient-to-br from-violet-50/70 to-white px-5 py-4 shadow-[0_1px_2px_rgba(28,20,60,0.04)]">
    <div className="text-[15px] font-semibold text-slate-800 truncate">{label}</div>
    <div className="mt-1.5 text-[28px] font-bold leading-tight text-[#1C1733] tabular-nums truncate">{value}</div>
    {sub && <div className="mt-1 text-[13px] text-slate-600 truncate">{sub}</div>}
  </div>
);

export const Table: React.FC<{ cols: string[]; children: React.ReactNode; empty?: React.ReactNode; rows?: number }> = ({ cols, children, empty, rows }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-sm">
      <thead><tr className="bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500">{cols.map((c) => <th key={c} className="px-3 py-2.5 whitespace-nowrap">{c}</th>)}</tr></thead>
      <tbody className="divide-y divide-slate-100">{children}</tbody>
    </table>
    {rows === 0 && empty}
  </div>
);

export const money = (n?: number | null) => (n === null || n === undefined ? '—' : `₹${Math.round(n).toLocaleString('en-IN')}`);
export const lakh = (n?: number | null) => (n === null || n === undefined ? '—' : `₹${(n / 100000).toFixed(2).replace(/\.00$/, '')}L`);
export const quarterNow = () => { const d = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); return `${d.slice(0, 4)}-Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`; };
export const shiftQuarter = (k: string, n: number) => { const [y, q] = [Number(k.slice(0, 4)), Number(k.slice(6))]; const i = y * 4 + (q - 1) + n; return `${Math.floor(i / 4)}-Q${(i % 4) + 1}`; };
export const quarterLabel = (k: string) => { const q = Number(k.slice(6)); return `${k.slice(0, 4)} Q${q} (${['Jan–Mar', 'Apr–Jun', 'Jul–Sep', 'Oct–Dec'][q - 1]})`; };
export const BAND_TONE: Record<string, string> = { 'A+': 'green', A: 'green', B: 'blue', C: 'amber', D: 'rose' };
