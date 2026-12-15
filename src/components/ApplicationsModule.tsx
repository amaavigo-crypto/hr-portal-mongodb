import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Sparkles, RefreshCw, Copy, KeyRound, Plus, Upload, Trash2 } from 'lucide-react';
import { User } from '../types';
import { hasPerm } from '../../shared/permissions';
import { csvToObjects } from '../../shared/csv';
import { applicationsService, ApplicationItem, ApplicationSettings } from '../services/applicationsService';
import { toNameCase } from '../../shared/nameCase';
import { recruitmentService } from '../services/recruitmentService';
import type { CandidateEvaluationResult } from '../../shared/evaluationTypes';

/** All applications are scored together: each against the job description of the role applied for. */
const ALL_ROLES = 'All Applications';
const scoreTone = (n: number) => (n >= 70 ? 'bg-emerald-100 text-emerald-800' : n >= 40 ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800');

const inputCls = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#6A3DE8]/40';
const btnCls = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border transition-colors disabled:opacity-50';

export const ApplicationsModule: React.FC<{ currentUser: User }> = ({ currentUser }) => {
  const canManage = hasPerm(currentUser.perms, 'app.manage');
  const [legacy, setLegacy] = useState(false);
  const [items, setItems] = useState<ApplicationItem[]>([]);
  const [stages, setStages] = useState<string[]>([]);
  const [settings, setSettings] = useState<Partial<ApplicationSettings> | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [origins, setOrigins] = useState('');
  const [prefix, setPrefix] = useState('');
  const [loading, setLoading] = useState(true);
  const loadedOnce = useRef(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [scores, setScores] = useState<Map<string, CandidateEvaluationResult>>(new Map());
  const [scoring, setScoring] = useState(false);
  const [scoreMsg, setScoreMsg] = useState<string | null>(null);
  const canScore = hasPerm(currentUser.perms, 'candidate.evaluate') || !!currentUser.isCompanyAdmin;
  const [form, setForm] = useState({ name: '', email: '', mobile: '', designation: '', city: '', experience: '', resumeUrl: '' });

  const load = useCallback(async () => {
    // Only the first load replaces the screen; later refreshes (after a change) update the list in place.
    if (!loadedOnce.current) setLoading(true);
    setError(null);
    try {
      const [list, st] = await Promise.all([applicationsService.list(), applicationsService.stages()]);
      setLegacy(list.legacy);
      setItems(list.items);
      setStages(st.stages);
      if (!list.legacy && canManage) {
        const cfg = await applicationsService.settings();
        setSettings(cfg);
        if (cfg.secret) setSecret(cfg.secret);
        setOrigins((cfg.allowedOrigins || []).join('\n'));
        setPrefix(cfg.employeeIdPrefix || '');
      }
    } catch (e: any) {
      setError(e.message || 'Could not load applications.');
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, [canManage]);

  useEffect(() => {
    load();
  }, [load]);

  /** Free resume-vs-JD match for everyone; with `deep`, the AI reads each resume too (repeats until all are done). */
  const loadScores = useCallback(async (deep = false) => {
    if (!canScore) return;
    setScoring(true);
    setScoreMsg(null);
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
    } catch (e: any) {
      setScoreMsg(e?.message || 'Could not score the candidates.');
    } finally {
      setScoring(false);
    }
  }, [canScore, currentUser.role]);

  useEffect(() => {
    if (!loading && !legacy && items.length) void loadScores(false);
  }, [loading, legacy, items.length, loadScores]);

  const run = async (fn: () => Promise<void>, done?: string) => {
    setBusy(true);
    setNote(null);
    try {
      await fn();
      if (done) setNote(done);
    } catch (e: any) {
      setNote(e.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const copy = (text: string) => navigator.clipboard?.writeText(text).then(() => setNote('Copied.')).catch(() => undefined);

  if (loading) return <div className="p-6 text-sm text-slate-500">Loading applications…</div>;
  if (error) return <div className="p-6 text-sm text-rose-600">{error}</div>;
  if (legacy) {
    return (
      <div className="p-6 space-y-3 text-sm text-slate-600">
        <p>This company reads candidates from its existing website, so applications are not managed here.</p>
        {canManage && (
          <>
            <p className="text-xs text-slate-500">
              To use the Hiring pipeline tabs (screening, interviews, offers, joining), copy the website's candidates in. It only adds new people,
              never changes the website, and never overwrites a stage you already moved. This also runs once a day.
            </p>
            <button
              disabled={busy}
              className={`${btnCls} border-slate-300 bg-white text-slate-700`}
              onClick={() => run(async () => {
                const r = await applicationsService.syncWebsite();
                setNote(`Brought in ${r.created} new candidate${r.created === 1 ? '' : 's'} (${r.existing} already here).`);
              })}
            >
              <RefreshCw className="w-3.5 h-3.5" /> Bring in website candidates
            </button>
            {note && <div className="text-xs rounded-lg bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2">{note}</div>}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-slate-900">Applications</h2>
        <div className="flex items-center gap-2">
          {canScore && (
            <button disabled={scoring} className={`${btnCls} border-[#6A3DE8] bg-[#6A3DE8] text-white`} onClick={() => void loadScores(true)}>
              <Sparkles className="w-3.5 h-3.5" /> {scoring ? 'Scoring…' : 'Evaluate with AI'}
            </button>
          )}
          <button className={`${btnCls} border-slate-300 bg-white text-slate-700`} onClick={async () => { await load(); void loadScores(false); }}>
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>
      {scoreMsg && <div className="text-xs rounded-lg bg-violet-50 border border-violet-200 text-violet-800 px-3 py-2">{scoreMsg}</div>}
      {note && <div className="text-xs rounded-lg bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2">{note}</div>}

      {canManage && settings && (
        <details className="hx-card p-4 space-y-3" open={secret?true:undefined}>
          <summary className="cursor-pointer text-sm font-semibold text-slate-800">Careers integration · advanced settings</summary>
          <p className="text-xs text-slate-500">
            Send a POST with JSON (name, email, mobile, designation, resumeUrl …) to this address from your site's form or server.
            Send the key in the <code>X-Webhook-Key</code> header, or list your site below to allow browser posts from it.
            A GET on the same address returns your open jobs.
          </p>
          <div className="flex gap-2">
            <input readOnly value={settings.webhookUrl || ''} className={inputCls} />
            <button className={`${btnCls} border-slate-300`} onClick={() => copy(settings.webhookUrl || '')}><Copy className="w-3.5 h-3.5" /></button>
          </div>
          {secret ? (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs space-y-2">
              <div className="font-bold text-emerald-800">Your key (shown only now — copy it and store it safely)</div>
              <div className="flex gap-2">
                <input readOnly value={secret} className={inputCls} />
                <button className={`${btnCls} border-emerald-300`} onClick={() => copy(secret)}><Copy className="w-3.5 h-3.5" /></button>
              </div>
              <button className="underline text-emerald-800" onClick={() => setSecret(null)}>I have saved it</button>
            </div>
          ) : (
            <button
              disabled={busy}
              className={`${btnCls} border-slate-300 bg-white text-slate-700`}
              onClick={() => {
                if (!window.confirm('Create a new key? The old key stops working immediately.')) return;
                run(async () => {
                  const r = await applicationsService.rotateKey();
                  setSecret(r.secret || null);
                  setSettings(r);
                });
              }}
            >
              <KeyRound className="w-3.5 h-3.5" /> Create a new key
            </button>
          )}
          <div className="grid md:grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-slate-600">
              Allowed websites (one per line, e.g. https://careers.example.com)
              <textarea rows={3} className={inputCls} value={origins} onChange={(e) => setOrigins(e.target.value)} />
            </label>
            <label className="text-xs font-semibold text-slate-600">
              Employee ID prefix (e.g. ACM gives ACM001)
              <input className={inputCls} value={prefix} maxLength={5} onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
            </label>
          </div>
          <button
            disabled={busy}
            className={`${btnCls} border-[#6A3DE8] bg-[#6A3DE8] text-white`}
            onClick={() =>
              run(async () => {
                const r = await applicationsService.saveSettings(origins.split('\n').map((x) => x.trim()).filter(Boolean), prefix);
                setSettings(r);
                setOrigins(r.allowedOrigins.join('\n'));
                setPrefix(r.employeeIdPrefix);
              }, 'Saved.')
            }
          >
            Save settings
          </button>
        </details>
      )}

      {canManage && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold text-slate-800">Add a candidate</h3>
          <div className="grid md:grid-cols-3 gap-2">
            {(['name', 'email', 'mobile', 'designation', 'city', 'experience', 'resumeUrl'] as const).map((k) => (
              <input
                key={k}
                className={inputCls}
                placeholder={k === 'resumeUrl' ? 'Resume link (https://…)' : k[0].toUpperCase() + k.slice(1)}
                value={form[k]}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                onBlur={k === 'name' ? () => setForm((x) => ({ ...x, name: toNameCase(x.name) })) : undefined}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              disabled={busy}
              className={`${btnCls} border-[#6A3DE8] bg-[#6A3DE8] text-white`}
              onClick={() =>
                run(async () => {
                  const r = await applicationsService.add(form);
                  setForm({ name: '', email: '', mobile: '', designation: '', city: '', experience: '', resumeUrl: '' });
                  await load();
                  setNote(r.duplicate ? 'That candidate already applied for this role; the record was refreshed.' : 'Candidate added.');
                })
              }
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
            <label className={`${btnCls} border-slate-300 bg-white text-slate-700 cursor-pointer`}>
              <Upload className="w-3.5 h-3.5" /> Import CSV
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  run(async () => {
                    const rows = csvToObjects(await f.text());
                    if (rows.length === 0) throw new Error('No rows found. The first row must be the column names.');
                    const r = await applicationsService.importRows(rows);
                    await load();
                    setNote(`Imported ${r.created}, already existed ${r.duplicates}, skipped ${r.errors.length}${r.errors[0] ? ` (row ${r.errors[0].row}: ${r.errors[0].error})` : ''}.`);
                  });
                }}
              />
            </label>
          </div>
          <p className="text-xs text-slate-500">CSV columns: Name, Email, Mobile, Designation (required), City, Experience, Resume URL. Up to 500 rows at a time.</p>
        </section>
      )}

      {canManage && picked.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs">
          <span className="font-bold text-rose-800">{picked.size} selected</span>
          <button disabled={busy} className={`${btnCls} border-rose-300 bg-white text-rose-700`} onClick={() => {
            const ids = [...picked];
            if (!window.confirm(`Delete ${ids.length} application${ids.length === 1 ? '' : 's'}? This cannot be undone.`)) return;
            run(async () => {
              const done: string[] = [];
              let failed = 0;
              for (const id of ids) {
                try { await applicationsService.remove(id); done.push(id); } catch { failed++; }
              }
              setItems((l) => l.filter((x) => !done.includes(x.id)));
              setPicked(new Set(ids.filter((id) => !done.includes(id))));
              setNote(`Deleted ${done.length}${failed ? `, ${failed} could not be deleted` : ''}.`);
            });
          }}><Trash2 className="w-3.5 h-3.5" /> Delete selected</button>
          <button className="underline text-slate-600" onClick={() => setPicked(new Set())}>Clear selection</button>
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-500 text-left">
            <tr>
              {canManage && <th className="p-2 w-6"><input type="checkbox" aria-label="Select all" checked={items.length > 0 && picked.size === items.length} onChange={(e) => setPicked(e.target.checked ? new Set(items.map((x) => x.id)) : new Set())} /></th>}
              <th className="p-2">Candidate</th><th className="p-2">Role</th><th className="p-2">Source</th>
              <th className="p-2">Applied</th>{canScore && <th className="p-2">Score /100</th>}<th className="p-2">Status</th><th className="p-2">Interview</th><th className="p-2" />
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr><td colSpan={9} className="p-4 text-center text-slate-500">No applications yet.</td></tr>
            )}
            {items.map((a) => (
              <tr key={a.id} className={`border-t border-slate-100 align-top ${picked.has(a.id) ? 'bg-violet-50/60' : ''}`}>
                {canManage && <td className="p-2"><input type="checkbox" aria-label={`Select ${a.name}`} checked={picked.has(a.id)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(a.id); else n.delete(a.id); return n; })} /></td>}
                <td className="p-2">
                  <div className="font-semibold text-slate-800">{a.name}</div>
                  <div className="text-slate-500">{a.email}{a.mobile ? ` · ${a.mobile}` : ''}</div>
                  {a.resumeUrl && <a className="text-[#6A3DE8] underline" href={a.resumeUrl} target="_blank" rel="noopener noreferrer">Resume</a>}
                </td>
                <td className="p-2">{a.designation}</td>
                <td className="p-2">{a.source === 'CAREERS' ? 'Careers page' : a.source}{a.sourceLabel && a.sourceLabel !== 'careers-page' ? <div className="text-slate-500">link: {a.sourceLabel}</div> : null}{a.tags?.length ? <div className="mt-1 text-[#3F3393]">{a.tags.join(', ')}</div> : null}</td>
                <td className="p-2">{a.createdAt.slice(0, 10)}</td>
                {canScore && (() => {
                  const sc = scores.get(a.id);
                  if (!sc) return <td className="p-2 text-slate-400">{scoring ? '…' : '-'}</td>;
                  if (sc.scored === false) return <td className="p-2 text-slate-500" title={sc.aiNote || 'No job description for this role, or the resume could not be read.'}>Not scored{sc.aiNote ? <div className="mt-0.5 max-w-[14rem] text-[10px] leading-snug text-amber-700">{sc.aiNote}</div> : null}</td>;
                  const n = Math.round(sc.alignmentScore);
                  return (
                    <td className="p-2" title={[sc.keyTakeaway, sc.strengths?.length ? `Strengths: ${sc.strengths.slice(0, 3).join('; ')}` : '', sc.gaps?.length ? `Gaps: ${sc.gaps.slice(0, 3).join('; ')}` : ''].filter(Boolean).join('\n')}>
                      <span className={`inline-block rounded-full px-2 py-0.5 font-bold tabular-nums ${scoreTone(n)}`}>{n}</span>
                      <div className="mt-0.5 text-[10px] text-slate-500">{sc.scoringMode === 'AI' ? 'AI' : sc.scoringMode === 'KEYWORDS' ? 'Resume match' : 'Basic'}</div>
                    </td>
                  );
                })()}
                <td className="p-2">
                  <select
                    disabled={!canManage || busy}
                    className="border border-slate-300 rounded px-1.5 py-1"
                    value={a.status}
                    onChange={(e) => run(async () => { await applicationsService.update(a.id, { status: e.target.value }); await load(); })}
                  >
                    {[...new Set([a.status, ...stages])].map((st) => <option key={st}>{st}</option>)}
                  </select>
                </td>
                <td className="p-2">
                  <input
                    type="date"
                    disabled={!canManage || busy}
                    className="border border-slate-300 rounded px-1.5 py-1"
                    defaultValue={a.interviewDate}
                    onBlur={(e) => e.target.value !== a.interviewDate && run(async () => { await applicationsService.update(a.id, { interviewDate: e.target.value }); await load(); })}
                  />
                </td>
                <td className="p-2">
                  {canManage && (
                    <button
                      title="Delete"
                      disabled={busy}
                      className="text-rose-600"
                      onClick={() => window.confirm(`Delete ${a.name}'s application?`) && run(async () => { await applicationsService.remove(a.id); setItems((l) => l.filter((x) => x.id !== a.id)); setPicked((p) => { const n = new Set(p); n.delete(a.id); return n; }); })}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
};
