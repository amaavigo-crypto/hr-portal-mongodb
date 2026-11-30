/**
 * The company-wide Audit Trail. Company Admins open it from Quick Actions on Home or Administration > Audit trail;
 * it has no sidebar item.
 * The server (api/_lib/auditTrailApi.ts) checks the admin, limits everything to their company and does the filtering.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Activity, ArrowLeft, Calendar, Download, History, Layers, RefreshCw, Search, User as UserIcon } from 'lucide-react';
import { apiJson } from '../services/apiClient';
import { auditCsv, auditModuleLabel, type AuditRow } from '../../shared/auditTrail';
import { formatIST } from '../utils/dateFormat';
import { Chip, FilterField, PageHeader, Pagination, filterCard, searchInput, tbl } from './common/pageChrome';

interface TrailResponse {
  rows: AuditRow[];
  total: number;
  page: number;
  pageSize: number;
  truncated: boolean;
  modules: { key: string; label: string }[];
  actions: string[];
  people: { key: string; name: string }[];
}

const NO_FILTERS = { search: '', module: '', action: '', actor: '', from: '', to: '' };

const words = (action: string) => {
  const s = action.replace(/[_-]+/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const select = 'bg-transparent font-bold text-slate-900 focus:outline-hidden cursor-pointer min-w-0 max-w-[13rem]';

/** Without `onBack` (inside Administration) there is no "Back to Home" link. */
export const AuditTrailModule: React.FC<{ onBack?: () => void }> = ({ onBack }) => {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [typed, setTyped] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<TrailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const latest = useRef(0);

  const change = (patch: Partial<typeof NO_FILTERS>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  // The search box waits until typing pauses.
  useEffect(() => {
    if (typed === filters.search) return;
    const t = setTimeout(() => change({ search: typed }), 350);
    return () => clearTimeout(t);
  }, [typed, filters.search]);

  const badRange = !!(filters.from && filters.to && filters.from > filters.to);

  useEffect(() => {
    const mine = ++latest.current;
    if (badRange) {
      setData(null);
      setLoading(false);
      setError('The "from" date is after the "to" date.');
      return;
    }
    setLoading(true);
    setError('');
    apiJson<TrailResponse>('/api/tenant/audit-trail', { ...filters, page })
      .then((r) => { if (mine === latest.current) setData(r); })
      .catch((e) => { if (mine === latest.current) { setData(null); setError(e.message || 'Could not load the audit trail.'); } })
      .finally(() => { if (mine === latest.current) setLoading(false); });
  }, [filters, page, reload, badRange]);

  const exportCsv = async () => {
    setExporting(true);
    setError('');
    try {
      const r = await apiJson<TrailResponse>('/api/tenant/audit-trail', { ...filters, all: true });
      const url = URL.createObjectURL(new Blob([`﻿${auditCsv(r.rows)}`], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `audit-trail-${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      setError(e.message || 'Could not export the audit trail.');
    } finally {
      setExporting(false);
    }
  };

  const filtered = Object.values(filters).some(Boolean) || !!typed;
  const reset = () => { setTyped(''); setFilters(NO_FILTERS); setPage(1); };
  const actionOptions = data?.actions || [];
  const people = data?.people || [];

  return (
    <div>
      {onBack && (
        <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1.5 text-sm font-bold text-slate-600 hover:text-[#6d4cf0] cursor-pointer">
          <ArrowLeft className="w-4 h-4" />Back to Home
        </button>
      )}
      <PageHeader
        icon={History}
        title="Audit Trail"
        subtitle="Recorded activity from across the company. Visible to company administrators only."
        actions={
          <>
            <button type="button" onClick={() => setReload((n) => n + 1)} disabled={loading} className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer">
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />Refresh
            </button>
            <button type="button" onClick={exportCsv} disabled={exporting || loading || !data?.total} className="inline-flex items-center gap-2 h-11 px-4 rounded-xl bg-[#6d4cf0] hover:bg-[#5b3be0] text-white text-sm font-bold disabled:opacity-50 cursor-pointer">
              <Download className="w-4 h-4" />{exporting ? 'Exporting…' : 'Export CSV'}
            </button>
          </>
        }
      />

      <div className={`${filterCard} !flex-row flex-wrap !items-center mb-4`}>
        <div className="relative flex-1 min-w-[16rem]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input type="search" aria-label="Search the audit trail" placeholder="Search action, person, record, details, IP…" value={typed} onChange={(e) => setTyped(e.target.value)} className={searchInput} />
        </div>
        <FilterField icon={Layers} label="Module:">
          <select value={filters.module} onChange={(e) => change({ module: e.target.value, action: '' })} className={select}>
            <option value="">All modules</option>
            {(data?.modules || []).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
            {!data && filters.module && <option value={filters.module}>{auditModuleLabel(filters.module)}</option>}
          </select>
        </FilterField>
        <FilterField icon={Activity} label="Action:">
          <select value={filters.action} onChange={(e) => change({ action: e.target.value })} className={select}>
            <option value="">All actions</option>
            {actionOptions.map((a) => <option key={a} value={a}>{words(a)}</option>)}
            {filters.action && !actionOptions.includes(filters.action) && <option value={filters.action}>{words(filters.action)}</option>}
          </select>
        </FilterField>
        <FilterField icon={UserIcon} label="Done by:">
          <select value={filters.actor} onChange={(e) => change({ actor: e.target.value })} className={select}>
            <option value="">Everyone</option>
            {people.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
            {filters.actor && !people.some((p) => p.key === filters.actor) && <option value={filters.actor}>Selected person</option>}
          </select>
        </FilterField>
        <FilterField icon={Calendar} label="From:">
          <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => change({ from: e.target.value })} className={select} />
        </FilterField>
        <FilterField icon={Calendar} label="To:">
          <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => change({ to: e.target.value })} className={select} />
        </FilterField>
        {filtered && (
          <button type="button" onClick={reset} className="h-11 text-sm text-slate-600 hover:text-rose-600 font-semibold px-3.5 rounded-xl hover:bg-slate-50 border border-slate-200 cursor-pointer">Reset filters</button>
        )}
      </div>

      {error && <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</div>}
      {data?.truncated && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          There are more entries than can be loaded at once, so only the newest are shown, searched and exported. Choose a date range to see older ones.
        </div>
      )}

      <div className={tbl.wrap}>
        <div className="px-4 py-3 flex items-center gap-2">
          <h2 className="text-base font-extrabold text-slate-900">Events</h2>
          <Chip>{loading ? 'Loading…' : `${data?.total ?? 0}`}</Chip>
          <span className="ml-auto text-xs text-slate-500">Times are in IST</span>
        </div>
        <div className="overflow-x-auto">
          <table className={`${tbl.table} !text-xs`}>
            <thead>
              <tr className={tbl.headRow}>
                {['Time', 'Module', 'Action', 'Done by', 'Record', 'Details', 'IP address'].map((h) => <th key={h} scope="col" className={tbl.th}>{h}</th>)}
              </tr>
            </thead>
            <tbody className={`${tbl.body} ${loading ? 'opacity-50' : ''}`}>
              {!data?.rows.length ? (
                <tr><td colSpan={7} className="px-4 py-12 text-center text-sm text-slate-500">{loading ? 'Loading…' : error ? 'Nothing to show.' : filtered ? 'No entries match these filters.' : 'Nothing has been recorded yet.'}</td></tr>
              ) : data.rows.map((r) => (
                <tr key={r.id} className={tbl.row}>
                  <td className="py-3 px-4 whitespace-nowrap text-slate-600">{formatIST(r.at)}</td>
                  <td className="py-3 px-4 whitespace-nowrap"><Chip tone="violet">{auditModuleLabel(r.module)}</Chip></td>
                  <td className="py-3 px-4 font-bold text-slate-900">{words(r.action)}</td>
                  <td className="py-3 px-4 text-slate-800">{r.actorName}</td>
                  <td className="py-3 px-4 text-slate-700 max-w-[14rem] break-words">{r.record || '—'}</td>
                  <td className="py-3 px-4 text-slate-600 min-w-[16rem] max-w-[26rem] break-words" title={r.details}><span className="line-clamp-3">{r.details || '—'}</span></td>
                  <td className="py-3 px-4 whitespace-nowrap font-mono text-slate-500" title={r.userAgent}>{r.ip || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} noun="events" />}
      </div>
    </div>
  );
};
