import React, { useEffect, useState } from 'react';
import { CalendarDays, FileText, Mail, MessageSquare, Sparkles, Workflow } from 'lucide-react';
import { recruitmentService } from '../../services/recruitmentService';
import { applicationsService } from '../../services/applicationsService';
import { pipelineService } from '../../services/pipelineService';
import { aiService } from '../../services/hiringExtraService';
import type { CandidateEvaluationResult } from '../../../shared/evaluationTypes';
import { Card, btnGhost, btnPrimary, input } from '../leave/ui';
import { Pager, usePaged } from '../common/Pager';

/** The resume score is the same one the Candidates list shows (all applications, each against its own job). */
const ALL_ROLES = 'All Applications';
const tone = (n: number) => (n >= 70 ? 'bg-emerald-100 text-emerald-800' : n >= 40 ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800');

export const FitCard: React.FC<{ applicationId: string }> = ({ applicationId }) => {
  const [res, setRes] = useState<CandidateEvaluationResult | null | undefined>(undefined);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    recruitmentService.getAIEvaluation(ALL_ROLES).then((d) => { if (live) setRes(d.candidates.find((c) => String(c.id) === applicationId) || null); })
      .catch((e) => { if (live) { setErr(e?.message || 'Could not load the score.'); setRes(null); } });
    return () => { live = false; };
  }, [applicationId]);
  const scored = res && res.scored !== false;
  const n = scored ? Math.round(res!.alignmentScore) : 0;
  return (
    <Card title="Resume fit" subtitle="Same score as the Candidates list">
      {res === undefined && <p className="text-xs text-slate-500">Loading…</p>}
      {res !== undefined && !scored && <p className="text-sm text-slate-600">{err || res?.aiNote || 'Not scored yet. The role needs a job description with skills, and the resume must be a readable PDF or Word file. Only the first 30 applicants per role are scored.'}</p>}
      {scored && (
        <div className="space-y-2">
          <div className="flex items-baseline gap-2"><span className={`rounded-full px-2.5 py-0.5 text-lg font-black tabular-nums ${tone(n)}`}>{n}</span><span className="text-xs text-slate-500">out of 100 · {res!.scoringMode === 'AI' ? 'read by AI' : 'resume keyword match'}</span></div>
          {res!.keyTakeaway && <p className="text-sm text-slate-700">{res!.keyTakeaway}</p>}
          {res!.strengths?.length > 0 && <div><p className="text-xs font-semibold text-emerald-800">Strengths</p><ul className="ml-4 list-disc text-xs text-slate-700">{res!.strengths.slice(0, 4).map((x) => <li key={x}>{x}</li>)}</ul></div>}
          {res!.gaps?.length > 0 && <div><p className="text-xs font-semibold text-rose-800">Gaps</p><ul className="ml-4 list-disc text-xs text-slate-700">{res!.gaps.slice(0, 4).map((x) => <li key={x}>{x}</li>)}</ul></div>}
        </div>
      )}
    </Card>
  );
};

const REC: Record<string, string> = { STRONG_YES: 'Strong yes', YES: 'Yes', NO: 'No', STRONG_NO: 'Strong no' };
export const InterviewSummary: React.FC<{ interviews: any[]; onOpen: () => void }> = ({ interviews, onOpen }) => {
  const live = interviews.filter((i) => i.status !== 'CANCELLED');
  const next = live.filter((i) => i.status === 'SCHEDULED' && Date.parse(i.startIso) > Date.now()).sort((a, b) => a.startIso.localeCompare(b.startIso))[0];
  const done = live.filter((i) => i.status === 'COMPLETED' || Date.parse(i.startIso) <= Date.now());
  return (
    <Card title="Interviews" subtitle="Panel feedback, kept apart from the resume score" right={<button type="button" className={btnGhost} onClick={onOpen}>Open</button>}>
      {!live.length && <p className="text-sm text-slate-600">No interviews yet.</p>}
      {next && <p className="text-sm text-slate-800"><CalendarDays className="mr-1 inline h-4 w-4 text-slate-500" />{next.round || 'Interview'} on {new Date(next.startIso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}</p>}
      {done.map((i) => (
        <div key={i.id} className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs">
          <span className="font-semibold text-slate-800">{i.round || 'Interview'}</span>
          <span className="text-slate-600">{i.submittedCount ?? 0} of {(i.panel || []).length || '?'} scorecards{i.decision ? ` · ${REC[i.decision] || String(i.decision).toLowerCase()}` : ''}</span>
        </div>
      ))}
    </Card>
  );
};

/** Reads the resume (with AI when it is set up, otherwise the rule-based reader) and fills the candidate's details. */
export async function fillFromResume(applicationId: string): Promise<void> {
  try {
    const r: any = await aiService.resume(applicationId);
    if (r?.aiOff) await pipelineService.extractResume(applicationId);
  } catch (e: any) {
    // No AI or no text: the rule-based reader still finds years and skills.
    await pipelineService.extractResume(applicationId).catch(() => { throw e; });
  }
}

const FIELDS: [string, string, 'num' | 'text'][] = [
  ['totalExperienceYears', 'Experience (years)', 'num'], ['employersCount', 'Employers so far', 'num'], ['qualification', 'Qualification', 'text'],
  ['currentCtcLpa', 'Current CTC (LPA)', 'num'], ['expectedCtcLpa', 'Expected CTC (LPA)', 'num'], ['noticePeriod', 'Notice period', 'text'], ['portfolioUrl', 'Portfolio link', 'text'],
];
const has = (v: unknown) => v !== undefined && v !== null && v !== '' && v !== 0;

/** Shows only the details that are known; "Edit" opens all of them. */
export const DetailsCard: React.FC<{ a: any; busy: boolean; onFill: () => void; onSave: (f: Record<string, string>) => void }> = ({ a, busy, onFill, onSave }) => {
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState<Record<string, string>>({});
  const known = FIELDS.filter(([k]) => has(a[k]));
  const val = (k: string) => f[k] ?? (has(a[k]) ? String(a[k]) : '');
  return (
    <Card title="Candidate details" right={<div className="flex gap-2">{a.resumeUrl && <button type="button" className={btnGhost} disabled={busy} onClick={onFill}><Sparkles className="mr-1 inline h-3.5 w-3.5" />Fill from resume</button>}<button type="button" className={btnGhost} onClick={() => { setEdit(!edit); setF({}); }}>{edit ? 'Cancel' : 'Edit'}</button></div>}>
      {!edit && (known.length
        ? <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">{known.map(([k, l]) => <div key={k}><dt className="text-xs text-slate-500">{l}</dt><dd className="truncate text-slate-800">{k === 'portfolioUrl' ? <a className="text-[#6A3DE8] underline" href={String(a[k])} target="_blank" rel="noreferrer">{String(a[k])}</a> : String(a[k])}</dd></div>)}</dl>
        : <p className="text-sm text-slate-600">{a.resumeUrl ? 'Nothing filled in yet. "Fill from resume" reads experience, employers and qualification for you.' : 'Nothing filled in yet. Add a resume or press Edit.'}</p>)}
      {edit && (
        <>
          <div className="grid gap-3 md:grid-cols-2">{FIELDS.map(([k, l, t]) => <label key={k} className="text-xs font-semibold text-slate-600">{l}<input className={input} inputMode={t === 'num' ? 'decimal' : undefined} value={val(k)} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}</div>
          <button type="button" className={`${btnPrimary} mt-3`} disabled={busy || !Object.keys(f).length} onClick={() => { onSave(f); setEdit(false); setF({}); }}>Save details</button>
        </>
      )}
    </Card>
  );
};

const ICON: Record<string, React.ComponentType<{ className?: string }>> = { email: Mail, note: MessageSquare, flow: Workflow, interview: CalendarDays };
type Entry = { at: string; kind: string; text: string; by: string };

/** Everything that happened to this candidate, newest first, with notes. */
export const Timeline: React.FC<{ applicationId: string; refreshKey?: unknown }> = ({ applicationId, refreshKey }) => {
  const [items, setItems] = useState<Entry[] | null>(null);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => applicationsService.timeline(applicationId).then((r) => setItems(r.items)).catch((e) => setErr(e?.message || 'Could not load the timeline.'));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [applicationId, refreshKey]);
  const pg = usePaged(items || [], 10, applicationId);
  const add = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try { await applicationsService.note(applicationId, text.trim()); setText(''); await load(); } catch (e: any) { setErr(e?.message || 'Could not save the note.'); } finally { setBusy(false); }
  };
  return (
    <Card title="Activity" subtitle="Everything that happened, newest first">
      <div className="flex gap-2"><input className={input} placeholder="Add a note for the team" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void add(); }} aria-label="Note" /><button type="button" className={btnPrimary} disabled={busy || !text.trim()} onClick={() => void add()}>Add</button></div>
      {err && <p className="mt-2 text-xs text-rose-700">{err}</p>}
      {items === null && !err && <p className="mt-3 text-xs text-slate-500">Loading…</p>}
      {items && !items.length && <p className="mt-3 text-xs text-slate-500">Nothing recorded yet.</p>}
      <ol className="mt-3 space-y-2">
        {pg.shown.map((e, i) => {
          const Icon = ICON[e.kind] || FileText;
          return (
            <li key={`${e.at}-${i}`} className="flex gap-2.5 text-sm">
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <div className="min-w-0"><p className={`text-slate-800 ${e.kind === 'note' ? 'whitespace-pre-wrap rounded-md bg-amber-50 px-2 py-1' : ''}`}>{e.text}</p><p className="text-[11px] text-slate-500">{new Date(e.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}{e.by ? ` · ${e.by}` : ''}</p></div>
            </li>
          );
        })}
      </ol>
      <Pager p={pg} noun="entries" />
    </Card>
  );
};
