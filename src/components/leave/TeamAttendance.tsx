import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown, ArrowUp, BarChart3, Building2, CalendarCheck, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown, Clock,
  Download, FilePenLine, MoreHorizontal, PieChart, TrendingUp, Umbrella, UserCheck, UserX, Users, Wifi,
} from 'lucide-react';
import { leaveService } from '../../services/leaveService';
import { Avatar } from '../home/parts';
import { Kpi, PageHead, SearchBox, monthShort, shiftMonthStr } from './kit';
import { addDaysIso, Drawer, Notice, Skeleton, thisMonth, todayIst } from './ui';
import { MonthView } from './AttendanceTab';
import { leaveNav } from './leaveNav';
import type { ReportData, ReportDay, ReportPerson } from './attendanceReports';

/**
 * Attendance for everyone the signed-in person may see (HR: the company, managers: their team).
 * Top: today compared with the last working day. Middle: each person's month. Right: the month's mix and quick insights.
 * Counting rules match the attendance reports: attendance % = days present ÷ days that count (present, late, half day,
 * half-day leave, absent, missed check-out); full leave days, holidays and weekly offs are left out.
 */

const IN = new Set(['PRESENT', 'LATE', 'HALF_DAY', 'INCOMPLETE']);
const COUNTED = new Set(['PRESENT', 'LATE', 'HALF_DAY', 'HALF_LEAVE', 'ABSENT', 'INCOMPLETE']);
const OFF = new Set(['HOLIDAY', 'WEEKLY_OFF', 'NOT_EMPLOYED', 'FUTURE']);
const isLate = (d: ReportDay) => d.status === 'LATE' || !!d.late;

/** One day across everyone: who was in, late, on leave, absent, still working. People with a day off are not counted. */
function dayStats(people: ReportPerson[], date: string) {
  let total = 0, present = 0, late = 0, leave = 0, absent = 0, working = 0;
  for (const p of people) {
    const d = p.days.find((x) => x.date === date);
    if (!d || OFF.has(d.status)) continue;
    total++;
    if (IN.has(d.status)) present++;
    if (IN.has(d.status) && isLate(d)) late++;
    if (d.status === 'LEAVE' || d.status === 'HALF_LEAVE') leave++;
    if (d.status === 'ABSENT') absent++;
    if ((d.sessions || []).some((s) => s.in && !s.out)) working++;
  }
  return { total, present, late, leave, absent, working };
}
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 10 : 0);

/** Month totals for one person, up to today. */
function monthOf(p: ReportPerson, today: string) {
  const days = p.days.filter((d) => d.date <= today);
  const c = (f: (d: ReportDay) => boolean) => days.filter(f).length;
  const present = c((d) => d.status === 'PRESENT' || d.status === 'LATE');
  const counted = c((d) => COUNTED.has(d.status));
  return {
    present,
    absent: c((d) => d.status === 'ABSENT'),
    leave: c((d) => d.status === 'LEAVE' || d.status === 'HALF_LEAVE'),
    half: c((d) => d.status === 'HALF_DAY'),
    late: c((d) => d.status === 'LATE'),
    other: c((d) => d.status === 'INCOMPLETE' || d.status === 'HALF_DAY'),
    counted,
    pct: counted ? Math.round((present / counted) * 1000) / 10 : null as number | null,
  };
}

const STATUS_FILTERS = [
  { value: 'ALL', label: 'All Status' },
  { value: 'GOOD', label: '95% and above' },
  { value: 'WATCH', label: '80% to 95%' },
  { value: 'LOW', label: 'Below 80%' },
] as const;
type StatusFilter = typeof STATUS_FILTERS[number]['value'];

/** A select that looks like the filter chips in the design: icon, value, chevron. */
const FilterSelect: React.FC<{ Icon: React.FC<{ className?: string }>; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label: string }> = ({ Icon, value, onChange, options, label }) => (
  <label className="relative inline-flex h-10 items-center rounded-xl border border-[#E4E1EE] bg-white pl-3 pr-9 text-[13.5px] font-medium text-slate-800 hover:border-violet-300 focus-within:border-violet-400">
    <Icon className="mr-2 h-4 w-4 shrink-0 text-slate-600" />
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className="appearance-none bg-transparent pr-1 outline-none cursor-pointer">
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
    <ChevronDown className="pointer-events-none absolute right-3 h-4 w-4 text-slate-600" />
  </label>
);

/** Change since the last working day. `goodWhenUp` decides the colour: green is always good news. */
const Delta: React.FC<{ now: number; before: number | null; goodWhenUp: boolean | null }> = ({ now, before, goodWhenUp }) => {
  if (before === null) return <span className="text-slate-500">No earlier working day to compare</span>;
  const diff = Math.round((now - before) * 10) / 10;
  if (diff === 0) return <span className="text-slate-600">No change vs last working day</span>;
  const up = diff > 0;
  const tone = goodWhenUp === null ? 'text-slate-700' : up === goodWhenUp ? 'text-emerald-600' : 'text-rose-600';
  const A = up ? ArrowUp : ArrowDown;
  return <span><span className={`inline-flex items-center gap-0.5 font-semibold ${tone}`}><A className="h-3.5 w-3.5" />{up ? '+' : ''}{diff} pts</span> <span className="text-slate-600">vs last working day</span></span>;
};

const Donut: React.FC<{ parts: { label: string; value: number; color: string }[]; center: string; caption: string }> = ({ parts, center, caption }) => {
  const total = parts.reduce((n, p) => n + p.value, 0);
  const R = 62, C = 2 * Math.PI * R;
  let off = 0;
  return (
    <div className="relative h-[150px] w-[150px] shrink-0">
      <svg viewBox="0 0 168 168" className="h-full w-full -rotate-90" role="img" aria-label={`${center} ${caption}`}>
        <circle cx="84" cy="84" r={R} fill="none" stroke="#F1EFF7" strokeWidth="26" />
        {total > 0 && parts.filter((p) => p.value > 0).map((p) => {
          const len = (p.value / total) * C;
          const el = <circle key={p.label} cx="84" cy="84" r={R} fill="none" stroke={p.color} strokeWidth="26" strokeDasharray={`${Math.max(0, len - 1.5)} ${C}`} strokeDashoffset={-off} />;
          off += len;
          return el;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[22px] font-bold leading-none text-[#1C1733]">{center}</span>
        <span className="mt-1 text-[13px] text-slate-600">{caption}</span>
      </div>
    </div>
  );
};

const PER_OPTIONS = [8, 10, 25, 50];

export const TeamAttendance: React.FC<{ me: any; switcher?: React.ReactNode }> = ({ me, switcher }) => {
  const today = todayIst();
  const [month, setMonth] = useState(thisMonth());
  const [data, setData] = useState<ReportData | null>(null);
  const [recent, setRecent] = useState<ReportData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dept, setDept] = useState('ALL');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [q, setQ] = useState('');
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [page, setPage] = useState(1);
  const [per, setPer] = useState(8);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [viewing, setViewing] = useState<ReportPerson | null>(null);
  const isNow = month === thisMonth();
  const canManage = !!me.canManage;

  // The month table and the right-hand overview.
  useEffect(() => {
    setData(null); setError(null); setPage(1); setPicked(new Set());
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
    leaveService.attendanceReport({ from: `${month}-01`, to: last }).then((r: ReportData) => setData(r)).catch((e: any) => setError(e?.message || 'Could not load attendance.'));
  }, [month]);
  // Today and the days before it, for the cards (the last working day can be in the previous month).
  useEffect(() => {
    leaveService.attendanceReport({ from: addDaysIso(today, -14), to: today }).then((r: ReportData) => setRecent(r)).catch(() => setRecent(null));
  }, [today]);

  const cards = useMemo(() => {
    if (!recent) return null;
    const now = dayStats(recent.people, today);
    const dates = Array.from(new Set(recent.people.flatMap((p) => p.days.map((d) => d.date)))).filter((d) => d < today).sort().reverse();
    const prevDate = dates.find((d) => dayStats(recent.people, d).total > 0) || null;
    const prev = prevDate ? dayStats(recent.people, prevDate) : null;
    return { now, prev };
  }, [recent, today]);

  const departments = useMemo(() => Array.from(new Set((data?.people || []).map((p) => p.department).filter(Boolean))).sort(), [data]);
  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (data?.people || [])
      .map((p) => ({ p, m: monthOf(p, today) }))
      .filter(({ p }) => dept === 'ALL' || p.department === dept)
      .filter(({ p }) => !term || p.name.toLowerCase().includes(term) || (p.empId || '').toLowerCase().includes(term))
      .filter(({ m }) => status === 'ALL' || (m.pct !== null && (status === 'GOOD' ? m.pct >= 95 : status === 'WATCH' ? m.pct >= 80 && m.pct < 95 : m.pct < 80)))
      .sort((a, b) => a.p.name.localeCompare(b.p.name) * sortDir);
  }, [data, q, dept, status, sortDir, today]);
  const pages = Math.max(1, Math.ceil(rows.length / per));
  const cur = Math.min(page, pages);
  const shown = rows.slice((cur - 1) * per, cur * per);

  // The month's mix of person-days, for the donut. Each day falls in exactly one slice, so the slices add up.
  const mix = useMemo(() => {
    const t = { onTime: 0, late: 0, leave: 0, absent: 0, other: 0 };
    for (const p of data?.people || []) for (const d of p.days) {
      if (d.date > today) continue;
      if (d.status === 'PRESENT') t.onTime++;
      else if (d.status === 'LATE') t.late++;
      else if (d.status === 'LEAVE' || d.status === 'HALF_LEAVE') t.leave++;
      else if (d.status === 'ABSENT') t.absent++;
      else if (d.status === 'HALF_DAY' || d.status === 'INCOMPLETE') t.other++;
    }
    const total = t.onTime + t.late + t.leave + t.absent + t.other;
    return { ...t, total };
  }, [data, today]);
  const mixParts = [
    { label: 'On time', value: mix.onTime, color: '#7C4DF0', dot: 'bg-[#7C4DF0]' },
    { label: 'On Leave', value: mix.leave, color: '#60A5FA', dot: 'bg-[#60A5FA]' },
    { label: 'Absent', value: mix.absent, color: '#FB7185', dot: 'bg-[#FB7185]' },
    { label: 'Late', value: mix.late, color: '#FBBF24', dot: 'bg-[#FBBF24]' },
    { label: 'Other', value: mix.other, color: '#CBD5E1', dot: 'bg-[#CBD5E1]' },
  ];

  const exportCsv = (onlyPicked: boolean) => {
    setExportOpen(false);
    const list = onlyPicked ? rows.filter((r) => picked.has(r.p.uid)) : rows;
    const qq = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Emp ID', 'Employee', 'Department', 'Present', 'Absent', 'Leave', 'Half day', 'Late', 'Attendance %'].join(',')]
      .concat(list.map(({ p, m }) => [p.empId, p.name, p.department, m.present, m.absent, m.leave, m.half, m.late, m.pct ?? ''].map(qq).join(',')));
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `attendance-${month}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  const allOnPage = shown.length > 0 && shown.every((r) => picked.has(r.p.uid));
  const togglePage = () => setPicked((s) => { const n = new Set(s); shown.forEach((r) => (allOnPage ? n.delete(r.p.uid) : n.add(r.p.uid))); return n; });
  const toggle = (uid: string) => setPicked((s) => { const n = new Set(s); n.has(uid) ? n.delete(uid) : n.add(uid); return n; });

  const now = cards?.now; const prev = cards?.prev;
  const nums = (Array.from({ length: pages }, (_, i) => i + 1)).filter((n) => n === 1 || n === pages || Math.abs(n - cur) <= 1);
  const outline = 'inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-[#E4E1EE] bg-white px-4 text-[15px] font-semibold text-slate-800 hover:border-violet-300 hover:bg-violet-50/40 cursor-pointer transition-colors';
  const primary = 'inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#6A3DE8] px-5 text-[15px] font-semibold text-white shadow-sm shadow-violet-500/30 hover:bg-[#5A2FD0] cursor-pointer transition-colors';

  const insights = now ? [
    { Icon: TrendingUp, tone: 'text-emerald-600 bg-emerald-50', title: prev ? `Attendance ${pct(now.present, now.total) >= pct(prev.present, prev.total) ? 'improved' : 'dropped'} by ${Math.abs(Math.round((pct(now.present, now.total) - pct(prev.present, prev.total)) * 10) / 10)} pts` : `${pct(now.present, now.total)}% present today`, sub: prev ? 'vs last working day' : 'No earlier working day to compare', go: 'reports' as const },
    { Icon: Clock, tone: 'text-amber-500 bg-amber-50', title: `${now.late} ${now.late === 1 ? 'person' : 'people'} came in late`, sub: prev ? `${prev.late} on the last working day` : 'Today', go: 'reports' as const },
    { Icon: CalendarDays, tone: 'text-violet-600 bg-violet-50', title: `${now.leave} ${now.leave === 1 ? 'person is' : 'people are'} on leave`, sub: prev ? `${prev.leave} on the last working day` : 'Today', go: 'team' as const },
    { Icon: Users, tone: 'text-sky-600 bg-sky-50', title: `${now.absent} ${now.absent === 1 ? 'person was' : 'people were'} absent`, sub: prev ? `${prev.absent} on the last working day` : 'Today', go: 'reports' as const },
  ] : [];

  return (
    <div className="space-y-5">
      <PageHead title="Attendance" subtitle="Track, review, and manage employee attendance." Icon={CalendarDays}>
        {switcher}
        <div className="relative">
          <button type="button" className={outline} onClick={() => setExportOpen((v) => !v)} aria-haspopup="menu" aria-expanded={exportOpen} disabled={!data}><Download className="h-[18px] w-[18px]" />Export<ChevronDown className="h-4 w-4" /></button>
          {exportOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setExportOpen(false)} aria-hidden />
              <div role="menu" className="absolute right-0 top-12 z-40 w-60 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
                <button type="button" role="menuitem" onClick={() => exportCsv(false)} className="w-full rounded-lg px-3 py-2 text-left text-sm text-slate-800 hover:bg-violet-50 cursor-pointer">Month as CSV ({rows.length} people)</button>
                <button type="button" role="menuitem" disabled={picked.size === 0} onClick={() => exportCsv(true)} className="w-full rounded-lg px-3 py-2 text-left text-sm text-slate-800 hover:bg-violet-50 disabled:opacity-40 cursor-pointer">Selected people only ({picked.size})</button>
                <button type="button" role="menuitem" onClick={() => { setExportOpen(false); leaveNav.setSection('reports'); }} className="w-full rounded-lg border-t border-slate-100 px-3 py-2 text-left text-sm text-slate-800 hover:bg-violet-50 cursor-pointer">More reports…</button>
              </div>
            </>
          )}
        </div>
        <button type="button" className={outline} onClick={() => leaveNav.setSection('regularization')}><FilePenLine className="h-[18px] w-[18px]" />Regularization</button>
        {canManage && <button type="button" className={primary} onClick={() => leaveNav.setSection('manage')}><CalendarCheck className="h-[18px] w-[18px]" />Mark attendance</button>}
      </PageHead>

      {error && <Notice tone="error">{error}</Notice>}

      {/* Today */}
      {now ? (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-5">
          <Kpi tone="green" Icon={UserCheck} label="Present" value={now.present} pill={`${pct(now.present, now.total)}%`} sub={<Delta now={pct(now.present, now.total)} before={prev ? pct(prev.present, prev.total) : null} goodWhenUp />} />
          <Kpi tone="rose" Icon={UserX} label="Absent" value={now.absent} pill={`${pct(now.absent, now.total)}%`} sub={<Delta now={pct(now.absent, now.total)} before={prev ? pct(prev.absent, prev.total) : null} goodWhenUp={false} />} />
          <Kpi tone="blue" Icon={Umbrella} label="On Leave" value={now.leave} pill={`${pct(now.leave, now.total)}%`} sub={<Delta now={pct(now.leave, now.total)} before={prev ? pct(prev.leave, prev.total) : null} goodWhenUp={null} />} />
          <Kpi tone="amber" Icon={Clock} label="Late Arrivals" value={now.late} pill={`${pct(now.late, now.present)}%`} sub={<Delta now={pct(now.late, now.present)} before={prev ? pct(prev.late, prev.present) : null} goodWhenUp={false} />} />
          <Kpi tone="violet" Icon={Wifi} label="Working Now" value={now.working} pill={`${pct(now.working, now.total)}%`} sub="Currently checked in" />
        </div>
      ) : !error && <Skeleton rows={1} />}
      {now && <p className="-mt-2 text-xs text-slate-500">Today: {now.total} {now.total === 1 ? 'person has' : 'people have'} a working day. Late arrivals are counted within Present; their % is of those present.</p>}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_25rem]">
        {/* Month table */}
        <section className="min-w-0 rounded-2xl border border-[#EBE8F3] bg-white p-5 shadow-[0_1px_2px_rgba(28,20,60,0.04)]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-[#1C1733]">Monthly Attendance</h2>
              <p className="mt-0.5 text-[14px] text-slate-600">Employee-wise attendance for the selected month.</p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" aria-label="Previous month" onClick={() => setMonth(shiftMonthStr(month, -1))} className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#E4E1EE] bg-white hover:bg-slate-50 cursor-pointer"><ChevronLeft className="h-4 w-4" /></button>
              <span className="inline-flex h-10 min-w-[8.5rem] items-center justify-center gap-2 rounded-xl border border-[#E4E1EE] bg-white px-3 text-[15px] font-medium text-slate-800"><CalendarDays className="h-4 w-4 text-slate-600" />{monthShort(month)}</span>
              <button type="button" aria-label="Next month" disabled={isNow} onClick={() => setMonth(shiftMonthStr(month, 1))} className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#E4E1EE] bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"><ChevronRight className="h-4 w-4" /></button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <FilterSelect Icon={Building2} label="Department" value={dept} onChange={(v) => { setDept(v); setPage(1); }} options={[{ value: 'ALL', label: 'All Departments' }, ...departments.map((d) => ({ value: d, label: d }))]} />
            <FilterSelect Icon={TrendingUp} label="Attendance" value={status} onChange={(v) => { setStatus(v as StatusFilter); setPage(1); }} options={STATUS_FILTERS.map((s) => ({ value: s.value, label: s.label }))} />
            <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search employees..." className="ml-auto w-full sm:w-60" />
          </div>

          {!data && !error ? <div className="mt-4"><Skeleton rows={5} /></div> : data && (
            <>
              <div className="mt-4 overflow-x-auto rounded-xl border border-[#EBE8F3]">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead>
                    <tr className="bg-[#F8F7FC] text-[13px] font-semibold text-slate-700">
                      <th className="w-10 px-4 py-3"><input type="checkbox" aria-label="Select everyone on this page" checked={allOnPage} onChange={togglePage} className="h-4 w-4 rounded border-slate-300 accent-[#6A3DE8] cursor-pointer" /></th>
                      <th className="px-3 py-3"><button type="button" onClick={() => setSortDir((d) => (d === 1 ? -1 : 1))} className="inline-flex items-center gap-1 cursor-pointer">Employee<ChevronsUpDown className="h-3.5 w-3.5 text-slate-400" /></button></th>
                      <th className="px-3 py-3">Department</th>
                      {([['P', 'bg-emerald-100 text-emerald-700', 'Days present'], ['A', 'bg-rose-100 text-rose-600', 'Days absent'], ['L', 'bg-sky-100 text-sky-700', 'Days on leave (incl. half-day leave)'], ['H', 'bg-violet-100 text-violet-700', 'Half days worked']] as const).map(([k, c, t]) => (
                        <th key={k} className="px-2 py-3 text-center"><span title={t} className={`inline-flex h-6 w-7 items-center justify-center rounded-md text-xs font-bold ${c}`}>{k}</span></th>
                      ))}
                      <th className="px-3 py-3">Attendance %</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0EEF6]">
                    {shown.length === 0 && <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-500">No one matches these filters.</td></tr>}
                    {shown.map(({ p, m }) => (
                      <tr key={p.uid} className={picked.has(p.uid) ? 'bg-violet-50/40' : ''}>
                        <td className="px-4 py-3"><input type="checkbox" aria-label={`Select ${p.name}`} checked={picked.has(p.uid)} onChange={() => toggle(p.uid)} className="h-4 w-4 rounded border-slate-300 accent-[#6A3DE8] cursor-pointer" /></td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-3">
                            <Avatar name={p.name || '?'} />
                            <div className="min-w-0"><div className="truncate font-semibold text-slate-900">{p.name}</div><div className="truncate text-xs text-slate-500">{p.empId}</div></div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">{p.department || '—'}</td>
                        <td className="px-2 py-2.5 text-center tabular-nums text-slate-800">{m.present}</td>
                        <td className="px-2 py-2.5 text-center tabular-nums text-slate-800">{m.absent}</td>
                        <td className="px-2 py-2.5 text-center tabular-nums text-slate-800">{m.leave}</td>
                        <td className="px-2 py-2.5 text-center tabular-nums text-slate-800">{m.half}</td>
                        <td className="px-3 py-2.5">
                          {m.pct === null ? <span className="text-xs text-slate-400">No working days yet</span> : (
                            <div className="flex items-center gap-3">
                              <div className="h-2 w-28 overflow-hidden rounded-full bg-[#EEEBF6]"><div className={`h-full rounded-full ${m.pct >= 80 ? 'bg-gradient-to-r from-[#6A3DE8] to-[#8B5CF6]' : 'bg-rose-400'}`} style={{ width: `${m.pct}%` }} /></div>
                              <span className="w-12 text-right font-semibold tabular-nums text-slate-900">{m.pct.toFixed(1)}%</span>
                            </div>
                          )}
                        </td>
                        <td className="relative px-4 py-2.5 text-right">
                          <button type="button" aria-label={`Actions for ${p.name}`} aria-haspopup="menu" aria-expanded={menu === p.uid} onClick={() => setMenu(menu === p.uid ? null : p.uid)} className="inline-flex h-8 w-9 items-center justify-center rounded-lg border border-[#E4E1EE] bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"><MoreHorizontal className="h-4 w-4" /></button>
                          {menu === p.uid && (
                            <>
                              <div className="fixed inset-0 z-30" onClick={() => setMenu(null)} aria-hidden />
                              <div role="menu" className="absolute right-4 top-11 z-40 w-48 rounded-xl border border-slate-200 bg-white p-1.5 text-left shadow-lg">
                                <button type="button" role="menuitem" onClick={() => { setMenu(null); setViewing(p); }} className="w-full rounded-lg px-3 py-2 text-left text-sm text-slate-800 hover:bg-violet-50 cursor-pointer">View month</button>
                                {canManage && <button type="button" role="menuitem" onClick={() => { setMenu(null); leaveNav.setSection('manage'); }} className="w-full rounded-lg px-3 py-2 text-left text-sm text-slate-800 hover:bg-violet-50 cursor-pointer">Mark attendance</button>}
                              </div>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
                <span>{rows.length === 0 ? 'Showing 0' : `Showing ${(cur - 1) * per + 1}–${Math.min(cur * per, rows.length)}`} of {rows.length} employees</span>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#E4E1EE] bg-white px-3 text-[13px] text-slate-700">
                    Rows per page:
                    <select value={per} onChange={(e) => { setPer(Number(e.target.value)); setPage(1); }} className="bg-transparent font-semibold outline-none cursor-pointer" aria-label="Rows per page">
                      {PER_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                  <div className="flex items-center gap-1">
                    <button type="button" aria-label="Previous page" disabled={cur === 1} onClick={() => setPage(cur - 1)} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4E1EE] bg-white disabled:opacity-40 cursor-pointer"><ChevronLeft className="h-4 w-4" /></button>
                    {nums.map((n, i) => (
                      <React.Fragment key={n}>
                        {i > 0 && n - nums[i - 1] > 1 && <span className="px-1 text-slate-400">…</span>}
                        <button type="button" onClick={() => setPage(n)} aria-current={n === cur ? 'page' : undefined} className={`h-9 min-w-9 rounded-lg px-2 text-sm font-semibold cursor-pointer ${n === cur ? 'bg-[#6A3DE8] text-white' : 'text-slate-800 hover:bg-slate-100'}`}>{n}</button>
                      </React.Fragment>
                    ))}
                    <button type="button" aria-label="Next page" disabled={cur === pages} onClick={() => setPage(cur + 1)} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4E1EE] bg-white disabled:opacity-40 cursor-pointer"><ChevronRight className="h-4 w-4" /></button>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>

        {/* Right column */}
        <div className="space-y-5">
          <section className="rounded-2xl border border-[#EBE8F3] bg-white p-5 shadow-[0_1px_2px_rgba(28,20,60,0.04)]">
            <h2 className="flex items-center gap-2 text-lg font-bold text-[#1C1733]"><PieChart className="h-5 w-5 text-violet-600" />Attendance Overview</h2>
            <p className="mt-0.5 text-[13.5px] text-slate-600">{monthShort(month)} • {dept === 'ALL' ? 'All employees' : dept} • person-days so far</p>
            {!data ? <div className="mt-4"><Skeleton rows={3} /></div> : mix.total === 0 ? <p className="py-10 text-center text-sm text-slate-500">No working days recorded this month yet.</p> : (
              <div className="mt-4 flex flex-wrap items-center gap-4">
                <Donut parts={mixParts} center={`${pct(mix.onTime + mix.late, mix.total)}%`} caption="Present" />
                <ul className="min-w-[9.5rem] flex-1 space-y-2.5 text-[13.5px]">
                  {mixParts.map((x) => (
                    <li key={x.label} className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2 text-slate-800"><span className={`h-2.5 w-2.5 shrink-0 rounded-full ${x.dot}`} /><span className="truncate" title={x.label === 'Other' ? 'Half days and missed check-outs' : undefined}>{x.label}</span></span>
                      <span className="shrink-0 tabular-nums text-slate-700">{pct(x.value, mix.total)}% ({x.value})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-[#EBE8F3] bg-white p-5 shadow-[0_1px_2px_rgba(28,20,60,0.04)]">
            <h2 className="flex items-center gap-2.5 text-lg font-bold text-[#1C1733]"><BarChart3 className="h-5 w-5 text-violet-600" />Quick Insights</h2>
            {!now ? <div className="mt-3"><Skeleton rows={3} /></div> : (
              <ul className="mt-3 divide-y divide-[#F0EEF6]">
                {insights.map((x) => (
                  <li key={x.title}>
                    <button type="button" onClick={() => leaveNav.setSection(x.go)} className="flex w-full items-center gap-3 py-3 text-left hover:bg-slate-50/70 rounded-lg px-1 cursor-pointer">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${x.tone}`}><x.Icon className="h-[18px] w-[18px]" /></span>
                      <span className="min-w-0 flex-1"><span className="block truncate text-[14.5px] font-semibold text-slate-900">{x.title}</span><span className="block truncate text-[12.5px] text-slate-600">{x.sub}</span></span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <Drawer open={!!viewing} onClose={() => setViewing(null)} title={viewing ? viewing.name : ''} subtitle={viewing ? [viewing.empId, viewing.department].filter(Boolean).join(' · ') : undefined}>
        {viewing && <MonthView uid={viewing.uid} />}
      </Drawer>
    </div>
  );
};

