import React, { useMemo, useState } from 'react';
import { Briefcase, CheckCircle2, Handshake, UserCheck, Users } from 'lucide-react';
import { Requisition } from '../../types';
import { stageOf, usePipelineData } from './PipelineBoard';
import { Avatar } from '../home/parts';

const TONES = {
  purple: ['bg-gradient-to-br from-violet-100/80 to-indigo-50', 'bg-violet-100 text-violet-600'],
  blue: ['bg-gradient-to-br from-sky-100/80 to-blue-50', 'bg-sky-100 text-sky-600'],
  green: ['bg-gradient-to-br from-emerald-100/70 to-green-50', 'bg-emerald-100 text-emerald-600'],
  orange: ['bg-gradient-to-br from-brand-100/80 to-brand-50', 'bg-brand-100 text-[#6050D0]'],
} as const;

const Tile: React.FC<{ label: string; value: React.ReactNode; tone: keyof typeof TONES; Icon: React.FC<{ className?: string }>; trend?: number | null }> = ({ label, value, tone, Icon, trend }) => (
  <div className={`flex items-center gap-3 rounded-2xl border border-white px-4 py-3.5 ${TONES[tone][0]}`}>
    <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${TONES[tone][1]}`}><Icon className="h-6 w-6" /></span>
    <span className="min-w-0 flex-1"><span className="block text-3xl font-bold leading-tight tabular-nums text-slate-950">{value}</span><span className="block truncate text-sm text-slate-700">{label}</span></span>
    {trend !== undefined && trend !== null && trend !== 0 && <span className={`self-end text-sm font-bold ${trend > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{trend > 0 ? '↑ +' : '↓ '}{trend}%</span>}
  </div>
);

const Card: React.FC<{ title: string; right?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ title, right, className = '', children }) => (
  <section className={`min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}><div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-bold text-slate-950">{title}</h2>{right}</div>{children}</section>
);

const REQ_STATUS: Record<string, [string, string]> = {
  JOB_OPEN: ['Open', 'bg-emerald-50 text-emerald-700'],
  JD_DRAFT: ['In Progress', 'bg-sky-50 text-sky-700'],
  PENDING_ASSIGNMENT: ['Awaiting HR', 'bg-amber-50 text-amber-700'],
  PENDING_HR: ['Awaiting HR', 'bg-amber-50 text-amber-700'],
  PENDING_FOUNDER: ['Awaiting approval', 'bg-amber-50 text-amber-700'],
};
const PAGE = 5;
/** Requisitions that are still live (open or on their way to opening), newest first, with how many candidates each has. */
const OpenRequisitions: React.FC<{ reqs: Requisition[]; rows: any[]; onViewAll?: () => void }> = ({ reqs, rows, onViewAll }) => {
  const [page, setPage] = useState(1);
  const list = useMemo(() => reqs.filter((r) => REQ_STATUS[r.status]).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))), [reqs]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const cur = Math.min(page, pages);
  const shown = list.slice((cur - 1) * PAGE, cur * PAGE);
  const applicants = (r: Requisition) => rows.filter((a) => a.requisitionId === r.id || (!a.requisitionId && String(a.designation || '').toLowerCase() === r.positionTitle.toLowerCase())).length;
  if (!list.length) return null;
  return (
    <Card title="Open Requisitions" right={onViewAll ? <button type="button" onClick={onViewAll} className="text-sm font-semibold text-violet-700 hover:underline">View All →</button> : undefined}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead><tr className="bg-slate-50 text-xs font-semibold text-slate-600">{['Requisition ID', 'Role', 'Department', 'Hiring Manager', 'Open Since', 'Applicants', 'Status'].map((h) => <th key={h} className="px-3 py-2.5 first:rounded-l-lg last:rounded-r-lg">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((r) => {
              const [label, tone] = REQ_STATUS[r.status];
              const mgr = r.reportingManager?.name || r.requestedBy?.name || '';
              return (
                <tr key={r.id} className="text-slate-800">
                  <td className="px-3 py-2.5 font-semibold">{r.reqNo}</td>
                  <td className="px-3 py-2.5">{r.positionTitle}</td>
                  <td className="px-3 py-2.5">{r.departmentName}</td>
                  <td className="px-3 py-2.5"><span className="flex items-center gap-2">{mgr && <Avatar name={mgr} />}<span className="truncate">{mgr || '—'}</span></span></td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{new Date(r.publishedAt || r.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                  <td className="px-3 py-2.5 tabular-nums">{applicants(r)}</td>
                  <td className="px-3 py-2.5"><span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{label}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>Showing {(cur - 1) * PAGE + 1}–{Math.min(cur * PAGE, list.length)} of {list.length} requisitions</span>
        {pages > 1 && <div className="flex items-center gap-1">
          <button type="button" aria-label="Previous page" disabled={cur === 1} onClick={() => setPage(cur - 1)} className="h-7 w-7 rounded-lg border border-slate-200 disabled:opacity-40">‹</button>
          {Array.from({ length: pages }, (_, i) => i + 1).slice(0, 7).map((n) => <button key={n} type="button" onClick={() => setPage(n)} aria-current={n === cur ? 'page' : undefined} className={`h-7 w-7 rounded-lg border text-xs font-semibold ${n === cur ? 'border-violet-600 bg-violet-600 text-white' : 'border-slate-200 text-slate-700'}`}>{n}</button>)}
          <button type="button" aria-label="Next page" disabled={cur === pages} onClick={() => setPage(cur + 1)} className="h-7 w-7 rounded-lg border border-slate-200 disabled:opacity-40">›</button>
        </div>}
      </div>
    </Card>
  );
};

/** Bird's-eye hiring numbers (the summary tiles) and the live requisitions table. A tile is left out when its data is not available to this person. */
export const OverviewDashboard: React.FC<{ refreshKey: number; days: number; onOpenRequisitions?: () => void }> = ({ refreshKey, days, onOpenRequisitions }) => {
  const d = usePipelineData(days, refreshKey);
  const rows = d.rows;
  const boardOk = !d.error;
  const openReqs = d.reqs.filter((r) => r.status === 'JOB_OPEN').length;

  return (
    <div className="space-y-5">
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5" aria-label="Hiring summary">
        <Tile label="Open Requisitions" value={openReqs} tone="purple" Icon={Briefcase} trend={d.trend.reqs} />
        {boardOk && <Tile label="Total Applications" value={d.loading && !rows.length ? '—' : rows.length} tone="blue" Icon={Users} trend={d.trend.candidates} />}
        {boardOk && <Tile label="Interviews" value={rows.filter((r) => stageOf(r.status) === 2).length} tone="green" Icon={CheckCircle2} trend={d.trend.interviews} />}
        {boardOk && <Tile label="Offers" value={rows.filter((r) => stageOf(r.status) === 3).length} tone="orange" Icon={Handshake} trend={d.trend.offers} />}
        {boardOk && <Tile label="Joined" value={rows.filter((r) => stageOf(r.status) === 4).length} tone="blue" Icon={UserCheck} trend={d.trend.joined} />}
      </section>

      <OpenRequisitions reqs={d.reqs} rows={d.all} onViewAll={onOpenRequisitions} />
    </div>
  );
};
