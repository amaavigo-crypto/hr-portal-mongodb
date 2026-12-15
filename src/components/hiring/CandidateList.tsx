import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Copy, KeyRound, Mail, Plus, RefreshCw, Search, Sparkles, Trash2, Upload, X, XCircle } from 'lucide-react';
import { User } from '../../types';
import { hasPerm } from '../../../shared/permissions';
import { csvToObjects } from '../../../shared/csv';
import { toNameCase } from '../../../shared/nameCase';
import { STAGES, STATUS_OPTIONS, stageLabel } from '../../../shared/hiringStage';
import { applicationsService, ApplicationSettings } from '../../services/applicationsService';
import { recruitmentService } from '../../services/recruitmentService';
import type { CandidateEvaluationResult } from '../../../shared/evaluationTypes';
import { Avatar } from '../home/parts';
import { Pager, newestFirst, usePaged } from '../common/Pager';
import { stageOfRow, type PipelineData } from './PipelineBoard';
import { EMAIL_TEMPLATES, REJECT_REASONS, fileToUpload } from './candidateKit';

const ALL_ROLES = 'All Applications';
const SELECT = 'h-9 rounded-lg border border-[#dfe1e5] bg-white px-3 text-[13px] text-[#16181d] focus:outline-none focus:border-[#4C3EB0]';
const input = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6A3DE8]/40';
const btn = 'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-default disabled:opacity-50';
const SOURCE_LABEL: Record<string, string> = { WEBSITE: 'Website', REFERRAL: 'Referral', MANUAL: 'Added by HR', CSV: 'CSV import', CAREERS: 'Careers page' };
const sourceLabel = (s: string) => SOURCE_LABEL[s] || (s ? s.charAt(0) + s.slice(1).toLowerCase() : '—');
const scoreTone = (n: number) => (n >= 70 ? 'bg-emerald-100 text-emerald-800' : n >= 40 ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800');
const stageTone = ['bg-slate-100 text-slate-700', 'bg-sky-50 text-sky-800', 'bg-violet-50 text-violet-800', 'bg-amber-50 text-amber-800', 'bg-emerald-50 text-emerald-800'];
const PAGE = 20;

/** What needs doing next for one candidate, from what the board already knows. */
export const nextStep = (r: any): string => {
  const st = stageOfRow(r);
  if (st === null) return 'Closed';
  if (r.runStatus === 'STUCK') return 'Flow is stuck: see Hiring settings';
  if (st === 4) return 'Joining';
  if (st === 3) return r.offerStatus ? `Offer ${String(r.offerStatus).replace(/_/g, ' ').toLowerCase()}` : 'Make the offer';
  if (r.nextInterview) return `Interview ${new Date(r.nextInterview).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`;
  if (r.assessmentsPending > 0) return 'Test result pending';
  if (st === 2) return 'Waiting for feedback';
  if (!r.screening) return 'Screen the candidate';
  return 'Schedule an interview';
};

type Dialog = null | 'add' | 'reject' | 'email' | 'move';

export const CandidateList: React.FC<{
  currentUser: User; d: PipelineData; onOpen: (id: string) => void; addOpen: boolean; setAddOpen: (on: boolean) => void;
}> = ({ currentUser, d, onOpen, addOpen, setAddOpen }) => {
  const canManage = hasPerm(currentUser.perms, 'app.manage') || !!currentUser.isCompanyAdmin;
  const canScore = hasPerm(currentUser.perms, 'candidate.evaluate') || !!currentUser.isCompanyAdmin;
  const [legacy, setLegacy] = useState(false);
  const [settings, setSettings] = useState<Partial<ApplicationSettings> | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [origins, setOrigins] = useState('');
  const [prefix, setPrefix] = useState('');
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [stage, setStage] = useState('');
  const [source, setSource] = useState('');
  const [band, setBand] = useState('');
  const [showRejected, setShowRejected] = useState(false);
  const [sort, setSort] = useState<'new' | 'score'>('new');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [scores, setScores] = useState<Map<string, CandidateEvaluationResult>>(new Map());
  const [scoring, setScoring] = useState(false);
  const [scoreMsg, setScoreMsg] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const [gone, setGone] = useState<Set<string>>(new Set());
  const scoredOnce = useRef(false);

  useEffect(() => { if (addOpen) setDialog('add'); }, [addOpen]);
  const closeDialog = () => { setDialog(null); if (addOpen) setAddOpen(false); };

  useEffect(() => {
    if (!canManage) return;
    applicationsService.settings().then((cfg) => {
      setLegacy(!!cfg.legacy);
      if (cfg.legacy) return;
      setSettings(cfg);
      if (cfg.secret) setSecret(cfg.secret);
      setOrigins((cfg.allowedOrigins || []).join('\n'));
      setPrefix(cfg.employeeIdPrefix || '');
    }).catch(() => undefined);
  }, [canManage]);

  const loadScores = useCallback(async (deep = false) => {
    if (!canScore) return;
    setScoring(true); setScoreMsg(null);
    try {
      let tokens = 0;
      for (let i = 0; i < (deep ? 15 : 1); i++) {
        const data = await recruitmentService.getAIEvaluation(ALL_ROLES, deep && i === 0, currentUser.role, deep);
        setScores(new Map(data.candidates.map((c) => [String(c.id), c])));
        const sum = data.aiScoring;
        tokens += (sum?.tokens?.input || 0) + (sum?.tokens?.output || 0);
        if (!deep) { if (sum?.keywordPending) setScoreMsg('Some resumes are still being read. Press Refresh to continue.'); break; }
        if (!sum?.enabled) { setScoreMsg(sum?.note || 'AI scoring is not enabled.'); break; }
        if (sum.note && sum.pending > 0) { setScoreMsg(sum.note); break; }
        if (sum.pending === 0) { setScoreMsg(`AI scoring finished (about ${tokens.toLocaleString()} tokens).`); break; }
      }
    } catch (e: any) { setScoreMsg(e?.message || 'Could not score the candidates.'); } finally { setScoring(false); }
  }, [canScore, currentUser.role]);

  useEffect(() => { if (!scoredOnce.current && d.all.length) { scoredOnce.current = true; void loadScores(false); } }, [d.all.length, loadScores]);

  const run = async (fn: () => Promise<void>, done?: string) => {
    setBusy(true); setNote(null);
    try { await fn(); if (done) setNote(done); } catch (e: any) { setNote(e?.message || 'Something went wrong.'); } finally { setBusy(false); }
  };

  // Changes made here show straight away; the next reload brings the server's view.
  const rows: any[] = useMemo(() => d.all.filter((r) => !gone.has(r.id)).map((r) => (local[r.id] ? { ...r, status: local[r.id], stage: undefined } : r)), [d.all, gone, local]);
  const scoreOf = (id: string) => { const s = scores.get(id); return s && s.scored !== false ? Math.round(s.alignmentScore) : null; };
  const roles = useMemo(() => Array.from(new Set(rows.map((r) => r.designation).filter(Boolean))).sort() as string[], [rows]);
  const sources = useMemo(() => Array.from(new Set(rows.map((r) => r.source).filter(Boolean))).sort() as string[], [rows]);
  const filtered = useMemo(() => {
    const list = rows.filter((r) => {
      const st = stageOfRow(r);
      if (st === null && !showRejected && stage !== 'rejected') return false;
      if (stage === 'rejected' && st !== null) return false;
      if (stage === 'hold' && !/on.?hold/i.test(r.status || '')) return false;
      if (stage && /^\d$/.test(stage) && st !== Number(stage)) return false;
      if (role && r.designation !== role) return false;
      if (source && r.source !== source) return false;
      if (q && !`${r.name} ${r.email} ${r.mobile || ''} ${r.designation}`.toLowerCase().includes(q.toLowerCase())) return false;
      if (band) {
        const n = scoreOf(r.id);
        if (band === 'none' ? n !== null : n === null || (band === 'high' && n < 70) || (band === 'mid' && (n < 40 || n >= 70)) || (band === 'low' && n >= 40)) return false;
      }
      return true;
    });
    return sort === 'score' ? [...list].sort((a, b) => (scoreOf(b.id) ?? -1) - (scoreOf(a.id) ?? -1)) : newestFirst(list, (r) => r.createdAt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, showRejected, stage, role, source, q, band, sort, scores]);
  const pg = usePaged(filtered, PAGE, `${q}|${role}|${stage}|${source}|${band}|${showRejected}|${sort}`);
  const anyFilter = !!(q || role || stage || source || band || showRejected);
  const liveRows = rows.filter((r) => stageOfRow(r) !== null);
  const scoredCount = liveRows.filter((r) => scoreOf(r.id) !== null).length;
  const ids = [...picked].filter((id) => rows.some((r) => r.id === id));
  const allOnPage = pg.shown.length > 0 && pg.shown.every((r) => picked.has(r.id));

  const setStatus = (id: string, status: string) => run(async () => {
    await applicationsService.update(id, { status });
    setLocal((m) => ({ ...m, [id]: status }));
    d.reload();
  });

  const bulk = (b: Parameters<typeof applicationsService.bulk>[0], what: string) => run(async () => {
    const r = await applicationsService.bulk(b);
    if (b.remove) setGone((g) => new Set([...g, ...b.ids]));
    else if (b.status) setLocal((m) => { const n = { ...m }; b.ids.forEach((id) => { n[id] = b.status!; }); return n; });
    setPicked(new Set()); closeDialog(); d.reload();
    setNote(`${what} ${r.done}${r.emailed ? `, emailed ${r.emailed}` : ''}${r.failed ? `, ${r.failed} could not be done` : ''}.`);
  });

  const copy = (text: string) => navigator.clipboard?.writeText(text).then(() => setNote('Copied.')).catch(() => undefined);

  return (
    <div className="space-y-3">
      {canManage && (legacy || settings) && (
        <details className="hx-card p-4 [&_summary::-webkit-details-marker]:hidden" open={secret ? true : undefined}>
          <summary className="flex cursor-pointer items-center gap-2 text-sm"><ChevronRight className="h-4 w-4 text-slate-500" /><span className="font-semibold text-slate-800">Careers integration</span><span className="text-slate-500">{legacy ? 'website candidates' : 'webhook, key, allowed websites'}</span></summary>
          <div className="mt-3 space-y-3">
            {legacy ? (
              <>
                <p className="text-xs text-slate-500">This company reads candidates from its existing website. Copying them in only adds new people and never changes the website. This also runs once a day.</p>
                <button disabled={busy} className={`${btn} border-slate-300 bg-white text-slate-700`} onClick={() => run(async () => { const r = await applicationsService.syncWebsite(); d.reload(); setNote(`Brought in ${r.created} new candidate${r.created === 1 ? '' : 's'} (${r.existing} already here).`); })}><RefreshCw className="h-3.5 w-3.5" /> Bring in website candidates</button>
              </>
            ) : settings && (
              <>
                <p className="text-xs text-slate-500">Send a POST with JSON (name, email, mobile, designation, resumeUrl …) to this address from your site's form or server. Send the key in the <code>X-Webhook-Key</code> header, or list your site below to allow browser posts from it. A GET on the same address returns your open jobs.</p>
                <div className="flex gap-2"><input readOnly value={settings.webhookUrl || ''} className={input} /><button className={`${btn} border-slate-300`} onClick={() => copy(settings.webhookUrl || '')} aria-label="Copy address"><Copy className="h-3.5 w-3.5" /></button></div>
                {secret ? (
                  <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs">
                    <div className="font-bold text-emerald-800">Your key (shown only now — copy it and store it safely)</div>
                    <div className="flex gap-2"><input readOnly value={secret} className={input} /><button className={`${btn} border-emerald-300`} onClick={() => copy(secret)} aria-label="Copy key"><Copy className="h-3.5 w-3.5" /></button></div>
                    <button className="text-emerald-800 underline" onClick={() => setSecret(null)}>I have saved it</button>
                  </div>
                ) : (
                  <button disabled={busy} className={`${btn} border-slate-300 bg-white text-slate-700`} onClick={() => { if (window.confirm('Create a new key? The old key stops working immediately.')) run(async () => { const r = await applicationsService.rotateKey(); setSecret(r.secret || null); setSettings(r); }); }}><KeyRound className="h-3.5 w-3.5" /> Create a new key</button>
                )}
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="text-xs font-semibold text-slate-600">Allowed websites (one per line, e.g. https://careers.example.com)<textarea rows={3} className={input} value={origins} onChange={(e) => setOrigins(e.target.value)} /></label>
                  <label className="text-xs font-semibold text-slate-600">Employee ID prefix (e.g. ACM gives ACM001)<input className={input} value={prefix} maxLength={5} onChange={(e) => setPrefix(e.target.value.toUpperCase())} /></label>
                </div>
                <button disabled={busy} className={`${btn} border-[#6A3DE8] bg-[#6A3DE8] text-white`} onClick={() => run(async () => { const r = await applicationsService.saveSettings(origins.split('\n').map((x) => x.trim()).filter(Boolean), prefix); setSettings(r); setOrigins(r.allowedOrigins.join('\n')); setPrefix(r.employeeIdPrefix); }, 'Saved.')}>Save settings</button>
              </>
            )}
          </div>
        </details>
      )}

      <div className="hx-card flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-[200px] flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden /><input className="h-9 w-full rounded-lg border border-[#dfe1e5] bg-white pl-9 pr-3 text-[13px] focus:border-[#4C3EB0] focus:outline-none" placeholder="Search name, email or phone" aria-label="Search candidates" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select className={SELECT} value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role"><option value="">All roles</option>{roles.map((x) => <option key={x} value={x}>{x}</option>)}</select>
        <select className={SELECT} value={stage} onChange={(e) => setStage(e.target.value)} aria-label="Stage"><option value="">All stages</option>{STAGES.map((s, i) => <option key={s} value={String(i)}>{s}</option>)}<option value="hold">On hold</option><option value="rejected">Rejected</option></select>
        {canScore && <select className={SELECT} value={band} onChange={(e) => setBand(e.target.value)} aria-label="Score"><option value="">Score: any</option><option value="high">70 and above</option><option value="mid">40 to 69</option><option value="low">Below 40</option><option value="none">Not scored</option></select>}
        <select className={SELECT} value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source"><option value="">All sources</option>{sources.map((x) => <option key={x} value={x}>{sourceLabel(x)}</option>)}</select>
        <select className={SELECT} value={sort} onChange={(e) => setSort(e.target.value as 'new' | 'score')} aria-label="Sort"><option value="new">Newest first</option>{canScore && <option value="score">Highest score</option>}</select>
        <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={showRejected} onChange={(e) => setShowRejected(e.target.checked)} /> Show rejected</label>
        {anyFilter && <button type="button" className="h-9 cursor-pointer px-2 text-[13px] font-semibold text-[#3F3393] hover:underline" onClick={() => { setQ(''); setRole(''); setStage(''); setSource(''); setBand(''); setShowRejected(false); }}>Clear filters</button>}
      </div>

      {(note || scoreMsg) && <div className="space-y-1">{scoreMsg && <div className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-800">{scoreMsg}</div>}{note && <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" role="status">{note}</div>}</div>}

      <div className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-xs ${ids.length ? 'border-violet-200 bg-violet-50' : 'border-transparent'}`}>
        {ids.length > 0 && canManage ? (
          <>
            <span className="font-bold text-violet-900">{ids.length} selected</span>
            <button disabled={busy} className={`${btn} border-slate-300 bg-white text-slate-700`} onClick={() => setDialog('move')}>Move to…</button>
            <button disabled={busy} className={`${btn} border-slate-300 bg-white text-slate-700`} onClick={() => setDialog('email')}><Mail className="h-3.5 w-3.5" /> Email</button>
            <button disabled={busy} className={`${btn} border-rose-300 bg-white text-rose-700`} onClick={() => setDialog('reject')}><XCircle className="h-3.5 w-3.5" /> Reject</button>
            {!legacy && <button disabled={busy} className={`${btn} border-rose-300 bg-white text-rose-700`} onClick={() => { if (window.confirm(`Delete ${ids.length} candidate${ids.length === 1 ? '' : 's'}? This cannot be undone.`)) bulk({ ids, remove: true }, 'Deleted'); }}><Trash2 className="h-3.5 w-3.5" /> Delete</button>}
            <button className="text-slate-600 underline" onClick={() => setPicked(new Set())}>Clear</button>
          </>
        ) : <span className="text-slate-500">{filtered.length} candidate{filtered.length === 1 ? '' : 's'}{canManage ? ' · tick candidates to act on several at once' : ''}</span>}
        <span className="flex-1" />
        {canScore && <span className="text-slate-500" title="Only the first 30 applicants per role are scored.">Scored {scoredCount} of {liveRows.length}</span>}
        {canScore && <button disabled={scoring} className={`${btn} border-[#6A3DE8] bg-white text-[#3F3393]`} onClick={() => void loadScores(true)}><Sparkles className="h-3.5 w-3.5" /> {scoring ? 'Scoring…' : 'Evaluate with AI'}</button>}
      </div>

      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[860px] text-left text-xs">
          <thead className="bg-slate-50 text-slate-500"><tr>
            {canManage && <th className="w-8 p-2 pl-3"><input type="checkbox" aria-label="Select all on this page" checked={allOnPage} onChange={(e) => setPicked((p) => { const n = new Set(p); pg.shown.forEach((r) => (e.target.checked ? n.add(r.id) : n.delete(r.id))); return n; })} /></th>}
            <th className="p-2">Candidate</th><th className="p-2">Role</th>{canScore && <th className="p-2">Score</th>}<th className="p-2">Stage</th><th className="p-2">Status</th><th className="p-2">Next step</th><th className="p-2">Applied</th><th className="w-8 p-2" />
          </tr></thead>
          <tbody>
            {d.loading && !rows.length && <tr><td colSpan={9} className="p-6 text-center text-slate-500">Loading candidates…</td></tr>}
            {!d.loading && !filtered.length && <tr><td colSpan={9} className="p-6 text-center text-slate-500">{rows.length ? 'Nothing matches these filters.' : 'No candidates yet. Add one, import a CSV, or connect your careers page.'}</td></tr>}
            {pg.shown.map((r) => {
              const st = stageOfRow(r);
              const sc = scores.get(r.id);
              return (
                <tr key={r.id} className={`cursor-pointer border-t border-slate-100 align-top hover:bg-slate-50 ${picked.has(r.id) ? 'bg-violet-50/60' : ''}`} onClick={() => onOpen(r.id)}>
                  {canManage && <td className="p-2 pl-3" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${r.name}`} checked={picked.has(r.id)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} /></td>}
                  <td className="p-2"><div className="flex items-center gap-2.5"><Avatar name={r.name || '?'} /><div className="min-w-0"><div className="truncate font-semibold text-slate-900">{r.name}</div><div className="truncate text-slate-500">{r.email}{r.mobile ? ` · ${r.mobile}` : ''}</div><div className="text-slate-400">{sourceLabel(r.source)}{r.referredByName ? ` · by ${r.referredByName}` : ''}</div></div></div></td>
                  <td className="p-2 text-slate-700">{r.designation || '—'}</td>
                  {canScore && <td className="p-2" title={sc ? [sc.keyTakeaway, sc.aiNote].filter(Boolean).join('\n') : ''}>{(() => {
                    if (!sc) return <span className="text-slate-400">{scoring ? '…' : '—'}</span>;
                    if (sc.scored === false) return <span className="text-slate-400">Not scored</span>;
                    const n = Math.round(sc.alignmentScore);
                    return <><span className={`inline-block rounded-full px-2 py-0.5 font-bold tabular-nums ${scoreTone(n)}`}>{n}</span><div className="mt-0.5 text-[10px] text-slate-500">{sc.scoringMode === 'AI' ? 'AI' : 'Resume match'}</div></>;
                  })()}</td>}
                  <td className="p-2"><span className={`inline-block rounded-full px-2 py-0.5 font-semibold ${st === null ? 'bg-rose-50 text-rose-700' : stageTone[st]}`}>{stageLabel(st, r.status)}</span>{r.runStatus === 'STUCK' && <div className="mt-1 text-[10px] font-semibold text-rose-700">Flow stuck</div>}</td>
                  <td className="p-2" onClick={(e) => e.stopPropagation()}>
                    <select disabled={!canManage || busy} className="max-w-[150px] rounded border border-slate-300 px-1.5 py-1" aria-label={`Status of ${r.name}`} value={r.status} onChange={(e) => { const v = e.target.value; if (v === 'Rejected') { setPicked(new Set([r.id])); setDialog('reject'); } else void setStatus(r.id, v); }}>
                      {[...new Set([r.status, ...STATUS_OPTIONS])].filter(Boolean).map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </td>
                  <td className="p-2 text-slate-700">{nextStep(r)}</td>
                  <td className="p-2 text-slate-500">{String(r.createdAt || '').slice(0, 10)}</td>
                  <td className="p-2 text-slate-400"><ChevronRight className="h-4 w-4" /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Pager p={pg} noun="candidates" className="border-t border-slate-100 px-3" />
      </section>

      {dialog === 'add' && <AddDialog busy={busy} onClose={closeDialog} onDone={(msg) => { closeDialog(); d.reload(); setNote(msg); }} run={run} roles={roles} />}
      {dialog === 'move' && (
        <Modal title={`Move ${ids.length} candidate${ids.length === 1 ? '' : 's'}`} onClose={closeDialog}>
          <p className="text-sm text-slate-600">Pick the new status. Interviews, offers and joining still move people forward on their own.</p>
          <div className="mt-3 flex flex-wrap gap-2">{STATUS_OPTIONS.filter((s) => s !== 'Rejected').map((s) => <button key={s} disabled={busy} className={`${btn} border-slate-300 bg-white text-slate-700`} onClick={() => bulk({ ids, status: s }, `Moved to ${s}:`)}>{s}</button>)}</div>
        </Modal>
      )}
      {dialog === 'reject' && <RejectDialog count={ids.length} busy={busy} onClose={closeDialog} onSend={(reason, subject, body) => bulk({ ids, status: 'Rejected', reason, ...(subject ? { emailSubject: subject, emailBody: body } : {}) }, 'Rejected')} />}
      {dialog === 'email' && <EmailDialog count={ids.length} busy={busy} onClose={closeDialog} onSend={(subject, body) => bulk({ ids, emailSubject: subject, emailBody: body }, 'Emailed')} />}
    </div>
  );
};

export const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }> = ({ title, onClose, children, wide }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
    <div className={`max-h-[90vh] w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} overflow-y-auto rounded-2xl bg-white p-5 shadow-xl`} onClick={(e) => e.stopPropagation()}>
      <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-base font-semibold text-slate-900">{title}</h2><button type="button" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button></div>
      {children}
    </div>
  </div>
);

export const RejectDialog: React.FC<{ count: number; busy: boolean; onClose: () => void; onSend: (reason: string, subject: string, body: string) => void }> = ({ count, busy, onClose, onSend }) => {
  const t = EMAIL_TEMPLATES.find((x) => x.key === 'reject')!;
  const [reason, setReason] = useState('');
  const [send, setSend] = useState(true);
  const [subject, setSubject] = useState(t.subject);
  const [body, setBody] = useState(t.body);
  return (
    <Modal title={`Reject ${count} candidate${count === 1 ? '' : 's'}`} onClose={onClose}>
      <label className="block text-xs font-semibold text-slate-600">Reason (kept for reports, not sent)
        <select className={input} value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Choose a reason</option>{REJECT_REASONS.map((r) => <option key={r}>{r}</option>)}</select>
      </label>
      <label className="mt-3 flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} /> Email the candidate{count === 1 ? '' : 's'}</label>
      {send && <div className="mt-2 space-y-2"><input className={input} value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Subject" /><textarea className={input} rows={7} value={body} onChange={(e) => setBody(e.target.value)} aria-label="Message" /><p className="text-[11px] text-slate-500">{'{{first_name}}'}, {'{{role}}'} and {'{{company}}'} are filled in for each person.</p></div>}
      <div className="mt-4 flex justify-end gap-2"><button className={`${btn} border-slate-300 bg-white text-slate-700`} onClick={onClose}>Cancel</button><button disabled={busy || !reason || (send && (!subject.trim() || !body.trim()))} className={`${btn} border-rose-600 bg-rose-600 text-white`} onClick={() => onSend(reason, send ? subject : '', send ? body : '')}>Reject{send ? ' and email' : ''}</button></div>
    </Modal>
  );
};

export const EmailDialog: React.FC<{ count: number; busy: boolean; onClose: () => void; onSend: (subject: string, body: string) => void }> = ({ count, busy, onClose, onSend }) => {
  const [tpl, setTpl] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const pick = (k: string) => { setTpl(k); const t = EMAIL_TEMPLATES.find((x) => x.key === k); if (t) { setSubject(t.subject); setBody(t.body); } };
  return (
    <Modal title={`Email ${count} candidate${count === 1 ? '' : 's'}`} onClose={onClose}>
      <label className="block text-xs font-semibold text-slate-600">Start from a template<select className={input} value={tpl} onChange={(e) => pick(e.target.value)}><option value="">Blank email</option>{EMAIL_TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>
      <div className="mt-3 space-y-2"><input className={input} placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Subject" /><textarea className={input} rows={8} placeholder="Message" value={body} onChange={(e) => setBody(e.target.value)} aria-label="Message" /><p className="text-[11px] text-slate-500">{'{{first_name}}'}, {'{{name}}'}, {'{{role}}'} and {'{{company}}'} are filled in for each person. Each email is saved on the candidate's timeline.</p></div>
      <div className="mt-4 flex justify-end gap-2"><button className={`${btn} border-slate-300 bg-white text-slate-700`} onClick={onClose}>Cancel</button><button disabled={busy || !subject.trim() || !body.trim()} className={`${btn} border-[#4C3EB0] bg-[#4C3EB0] text-white`} onClick={() => onSend(subject, body)}><Mail className="h-3.5 w-3.5" /> Send</button></div>
    </Modal>
  );
};

const EMPTY = { name: '', email: '', mobile: '', designation: '', city: '', experience: '', resumeUrl: '' };
const AddDialog: React.FC<{ busy: boolean; roles: string[]; onClose: () => void; onDone: (msg: string) => void; run: (fn: () => Promise<void>) => Promise<void> }> = ({ busy, roles, onClose, onDone, run }) => {
  const [form, setForm] = useState(EMPTY);
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState('');
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const save = () => {
    if (!form.name.trim() || !form.email.trim() || !form.designation.trim()) { setErr('Name, email and role are needed.'); return; }
    setErr('');
    void run(async () => {
      const resume = file ? await fileToUpload(file) : undefined;
      const r = await applicationsService.add({ ...form, ...(resume ? { resume } : {}) } as any);
      const also = r.alsoAppliedFor?.length ? ` They also applied for ${r.alsoAppliedFor.join(', ')}.` : '';
      onDone((r.duplicate ? 'That candidate already applied for this role; the record was refreshed.' : 'Candidate added.') + also);
    });
  };
  return (
    <Modal title="Add candidates" onClose={onClose} wide>
      <div className="grid gap-2 md:grid-cols-2">
        <input className={input} placeholder="Full name" value={form.name} onChange={set('name')} onBlur={() => setForm((x) => ({ ...x, name: toNameCase(x.name) }))} aria-label="Full name" />
        <input className={input} placeholder="Email" type="email" value={form.email} onChange={set('email')} aria-label="Email" />
        <input className={input} placeholder="Mobile" value={form.mobile} onChange={set('mobile')} aria-label="Mobile" />
        <input className={input} placeholder="Role applied for" list="cand-roles" value={form.designation} onChange={set('designation')} aria-label="Role" />
        <datalist id="cand-roles">{roles.map((r) => <option key={r} value={r} />)}</datalist>
        <input className={input} placeholder="City" value={form.city} onChange={set('city')} aria-label="City" />
        <input className={input} placeholder="Experience (years)" value={form.experience} onChange={set('experience')} aria-label="Experience" />
      </div>
      <div className="mt-3 grid gap-2 md:grid-cols-2">
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm text-slate-600"><Upload className="h-4 w-4" /><span className="min-w-0 truncate">{file ? file.name : 'Upload resume (PDF or .docx, 5 MB)'}</span><input type="file" accept=".pdf,.docx" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
        <input className={input} placeholder="…or paste a resume link (https://)" value={form.resumeUrl} onChange={set('resumeUrl')} disabled={!!file} aria-label="Resume link" />
      </div>
      {err && <p className="mt-2 text-xs text-rose-700">{err}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <label className={`${btn} border-slate-300 bg-white text-slate-700`}><Upload className="h-3.5 w-3.5" /> Import CSV instead
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => {
            const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
            void run(async () => {
              const rows = csvToObjects(await f.text());
              if (rows.length === 0) throw new Error('No rows found. The first row must be the column names.');
              const r = await applicationsService.importRows(rows);
              onDone(`Imported ${r.created}, already existed ${r.duplicates}, skipped ${r.errors.length}${r.errors[0] ? ` (row ${r.errors[0].row}: ${r.errors[0].error})` : ''}.`);
            });
          }} />
        </label>
        <div className="flex gap-2"><button className={`${btn} border-slate-300 bg-white text-slate-700`} onClick={onClose}>Cancel</button><button disabled={busy} className={`${btn} border-[#4C3EB0] bg-[#4C3EB0] text-white`} onClick={save}><Plus className="h-3.5 w-3.5" /> {busy ? 'Adding…' : 'Add candidate'}</button></div>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">CSV columns: Name, Email, Mobile, Designation (required), City, Experience, Resume URL. Up to 500 rows at a time.</p>
    </Modal>
  );
};
