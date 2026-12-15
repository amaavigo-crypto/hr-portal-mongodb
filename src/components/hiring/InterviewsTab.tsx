import { Pager, newestFirst, usePaged } from '../common/Pager';
import React, { useEffect, useRef, useState } from 'react';
import { pipelineService } from '../../services/pipelineService';
import { Card, EmptyState, Field, Notice, btnGhost, btnPrimary, input, useRunner } from '../leave/ui';
import { Loading, Pill, useLoad } from '../common/loadUi';

const RECS: [string, string][] = [['STRONG_YES', 'Strong yes'], ['YES', 'Yes'], ['NO', 'No'], ['STRONG_NO', 'Strong no']];
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

/** Scorecard form and, once allowed, the panel's cards. Until everyone has submitted, an interviewer sees only their own. */
export const FeedbackPanel: React.FC<{ interviewId: string; manager: boolean; onChanged?: () => void }> = ({ interviewId, manager, onChanged }) => {
  const fb = useLoad(() => pipelineService.feedback(interviewId), [interviewId]);
  const { run, busy, note } = useRunner();
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [rec, setRec] = useState('YES');
  const [strengths, setStrengths] = useState('');
  const [concerns, setConcerns] = useState('');
  const d = fb.data;
  const view = d?.view;
  const submit = () => run(async () => { await pipelineService.submitFeedback(interviewId, { ratings, recommendation: rec, strengths, concerns }); await fb.reload(); onChanged?.(); }, 'Scorecard submitted. It cannot be changed.');

  return (
    <div className="space-y-3">
      <Loading error={fb.error} loading={fb.loading} />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {(d?.canSubmit ?? d?.onPanel) && !d.iSubmitted && (
        <div className="space-y-3 rounded-lg border border-slate-200 p-3">
          <p className="text-xs text-slate-500">Rate each point from 1 (weak) to 5 (excellent). You will not see colleagues' scorecards until you and everyone else on the panel have submitted.{d.guest ? ' You were in this meeting as a guest, so your feedback is optional but welcome.' : ''}</p>
          {(d.criteria as string[]).map((c) => (
            <div key={c} className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-700">{c}</span>
              <div className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" onClick={() => setRatings({ ...ratings, [c]: n })} className={`h-7 w-7 rounded-md border text-xs font-bold ${ratings[c] === n ? 'border-[#6A3DE8] bg-[#6A3DE8] text-white' : 'border-slate-300 bg-white text-slate-600'}`}>{n}</button>)}</div>
            </div>
          ))}
          <Field label="Recommendation"><select className={input} value={rec} onChange={(e) => setRec(e.target.value)}>{RECS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Strengths"><textarea className={input} rows={2} value={strengths} onChange={(e) => setStrengths(e.target.value)} /></Field>
          <Field label="Concerns"><textarea className={input} rows={2} value={concerns} onChange={(e) => setConcerns(e.target.value)} /></Field>
          <button className={btnPrimary} disabled={busy} onClick={submit}>Submit scorecard</button>
        </div>
      )}
      {view && (
        <div className="text-xs text-slate-500">
          {view.submittedCount} of {view.expectedCount} scorecards submitted.
          {view.hiddenCount > 0 && ` ${view.hiddenCount} hidden until the panel is complete.`}
        </div>
      )}
      {view?.summary && (
        <Notice tone="info">Panel read: <strong>{view.summary.recommendation}</strong> - average {view.summary.average} / 5 ({Object.entries(view.summary.split).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(', ')})</Notice>
      )}
      {(view?.visible || []).map((c: any) => (
        <div key={c.interviewerId} className="rounded-lg border border-slate-200 p-3 text-xs">
          <div className="mb-1 flex items-center justify-between"><span className="font-bold text-slate-800">{c.interviewerName}</span><Pill tone={c.recommendation.includes('YES') ? 'green' : 'red'}>{c.recommendation.replace('_', ' ').toLowerCase()}</Pill></div>
          <div className="text-slate-500">{Object.entries(c.ratings).map(([k, v]) => `${k}: ${v}`).join(' - ')}</div>
          {c.strengths && <p className="mt-1 text-slate-700"><strong>Strengths:</strong> {c.strengths}</p>}
          {c.concerns && <p className="text-slate-700"><strong>Concerns:</strong> {c.concerns}</p>}
        </div>
      ))}
      {manager && view?.summary && (
        <div className="space-y-2">
          <button className={btnGhost} disabled={busy} onClick={() => run(async () => { await pipelineService.aiSummary(interviewId); await fb.reload(); }, 'Summary ready.')}>Summarise the feedback</button>
          {d.aiSummary && <pre className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs text-slate-700">{d.aiSummary.text}</pre>}
        </div>
      )}
    </div>
  );
};

/** HR only: take someone off the feedback list when they cannot give it, so the interview is not stuck waiting for them. */
const SkipInterviewer: React.FC<{ interview: any; onDone: () => void }> = ({ interview, onDone }) => {
  const [who, setWho] = useState<string | null>(null);
  const [why, setWhy] = useState('');
  const { run, busy, note } = useRunner();
  return (
    <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-xs">
      <p className="font-bold text-slate-700">Waiting for: {(interview.pending as any[]).map((p) => p.name).join(', ')}</p>
      <p className="text-slate-500">If someone cannot give feedback, you can take them off the list so the interview can finish.</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {(interview.pending as any[]).map((p) => <button key={p.uid} className={btnGhost} onClick={() => { setWho(who === p.uid ? null : p.uid); setWhy(''); }}>Skip {p.name}</button>)}
      </div>
      {who && (
        <div className="mt-2 space-y-2">
          <label className="font-bold text-slate-700" htmlFor={`skip-${interview.id}`}>Why? (kept on record)</label>
          <input id={`skip-${interview.id}`} className={input} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="For example: joined only to observe" />
          <button className={btnPrimary} disabled={busy || !why.trim()} onClick={() => run(async () => { await pipelineService.skipInterviewer(interview.id, who, why); setWho(null); setWhy(''); await onDone(); }, 'Taken off the list.')}>Take off the list</button>
        </div>
      )}
      {note && <div className="mt-2"><Notice tone={note.tone}>{note.text}</Notice></div>}
    </div>
  );
};

/** The candidate's resume and the job, for the people on the interview. No contact details or pay. */
export const InterviewBrief: React.FC<{ interviewId: string }> = ({ interviewId }) => {
  const b = useLoad(() => pipelineService.brief(interviewId), [interviewId]);
  const d: any = b.data;
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-3 text-xs text-slate-700">
      <Loading error={b.error} loading={b.loading} />
      {d && (
        <>
          <p><strong>{d.candidateName}</strong> - {d.position}{d.experience !== '' && ` - experience: ${d.experience}${typeof d.experience === 'number' ? ' years' : ''}`}{d.qualification && ` - ${d.qualification}`}</p>
          {d.resumeUrl ? <a className={btnGhost} href={d.resumeUrl} target="_blank" rel="noreferrer">Open resume</a> : <p className="text-slate-500">No resume file is saved for this candidate. Ask HR if you need it.</p>}
          {(d.skillsFound || []).length > 0 && <p><strong>Skills in the resume:</strong> {d.skillsFound.join(', ')}</p>}
          <div className="border-t border-slate-100 pt-2">
            <p className="font-bold text-slate-800">Job details{d.jobLocation ? ` - ${d.jobLocation}` : ''}</p>
            {d.keySkills && <p><strong>Key skills:</strong> {d.keySkills}</p>}
            {d.jobDescription ? <p className="mt-1 max-h-64 overflow-y-auto whitespace-pre-wrap">{d.jobDescription}</p> : <p className="text-slate-500">No job description is saved for this role.</p>}
          </div>
        </>
      )}
    </div>
  );
};

/** Interviews: HR sees all; an interviewer sees the ones they are on and can open the scorecard. */
export const InterviewsTab: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const list = useLoad(() => pipelineService.interviews(), []);
  const [open, setOpen] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  // Arriving from a "Give feedback" email link or an in-app update: open that interview.
  const [focus] = useState<string>(() => { try { return sessionStorage.getItem('amaavigo_open_interview') || ''; } catch { return ''; } });
  const focusRef = useRef<HTMLDivElement>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!focus || !list.data) return;
    try { sessionStorage.removeItem('amaavigo_open_interview'); } catch { /* nothing to clear */ }
    const found = (list.data.items || []).find((i: any) => i.id === focus);
    if (!found) { setMissing(true); return; }
    if (found.status !== 'CANCELLED') setOpen(focus);
    setTimeout(() => focusRef.current?.scrollIntoView({ block: 'start' }), 50);
  }, [focus, list.data]);
  const { run, busy, note } = useRunner();
  const items: any[] = list.data?.items || [];
  const manager = !!list.data?.manager;
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const matching = newestFirst(items.filter(i => (i.id === focus || ((filter === 'all' || i.status === filter) && (!query || String(i.candidateName+' '+i.positionTitle+' '+i.round).toLowerCase().includes(query.toLowerCase()))))), (i) => i.startIso);
  // An interview opened from a link always shows first, so it is on page 1.
  const ordered = focus ? [...matching.filter((i) => i.id === focus), ...matching.filter((i) => i.id !== focus)] : matching;
  const pg = usePaged(ordered, 10, `${filter}|${query}`);
  const shown = pg.shown;
  const refresh = async () => { await list.reload(); onChanged?.(); };

  return (
    <div className="space-y-4">
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <Loading error={list.error} loading={list.loading} />
      {missing && <Notice tone="warn">That interview is not in your list. You may have been taken off it, or you are signed in with a different account.</Notice>}
      {!list.loading && items.length === 0 && <EmptyState title="No interviews" text={manager ? 'Schedule one from a candidate.' : 'Interviews you are asked to take will show here.'} />}
      <div className="flex flex-wrap gap-2"><input className="h-9 min-w-[200px] flex-1 rounded-lg border border-slate-200 px-3 text-sm" aria-label="Search interviews" placeholder="Search candidate or role" value={query} onChange={e=>setQuery(e.target.value)}/><select className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm" aria-label="Interview status" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All statuses</option><option value="SCHEDULED">Scheduled</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option></select></div>
      {ordered.length===0 && items.length>0 && <p className="text-sm text-slate-500">No interviews match these filters.</p>}
      {shown.map((i) => (
        <div key={i.id} ref={i.id === focus ? focusRef : undefined}>
        <Card className={i.id === focus ? 'ring-2 ring-[#6A3DE8]/50' : ''} title={`${i.round}: ${i.candidateName}`} subtitle={`${i.positionTitle} - ${when(i.startIso)} - ${i.mode}${i.location ? ` - ${i.location}` : ''}`}
          right={<Pill tone={i.status === 'COMPLETED' ? 'green' : i.status === 'CANCELLED' ? 'slate' : 'blue'}>{i.status.toLowerCase()}</Pill>}>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Panel: {(i.panel as any[]).map((p) => (p.external ? `${p.name} (outside)` : p.name)).join(', ')}</span>
            {(i.guests || []).length > 0 && <span>- Guests: {(i.guests as string[]).join(', ')}</span>}
            <span>- {i.submittedCount}/{(i.panel as any[]).length} scorecards</span>
            {i.iAmOnPanel && !i.iSubmitted && i.status !== 'CANCELLED' && <Pill tone="amber">Your scorecard is due</Pill>}
            {i.iAmGuest && !i.iSubmitted && i.status !== 'CANCELLED' && <Pill tone="blue">You were invited: feedback welcome</Pill>}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {(i.iAmOnPanel || i.iAmGuest || manager) && i.status !== 'CANCELLED' && <button className={btnGhost} onClick={() => setOpen(open === i.id ? null : i.id)}>{open === i.id ? 'Hide' : (i.iAmOnPanel || i.iAmGuest) && !i.iSubmitted ? 'Give feedback' : 'View feedback'}</button>}
            {(i.iAmOnPanel || i.iAmGuest || manager) && i.status !== 'CANCELLED' && <button className={btnGhost} aria-expanded={details === i.id} onClick={() => setDetails(details === i.id ? null : i.id)}>{details === i.id ? 'Hide resume and job' : 'Resume and job details'}</button>}
            {manager && i.status === 'SCHEDULED' && <button className={btnGhost} disabled={busy} onClick={() => run(async () => { await pipelineService.cancel(i.id, ''); await refresh(); }, 'Interview cancelled and everyone notified.')}>Cancel</button>}
          </div>
          {manager && i.status !== 'CANCELLED' && i.status !== 'COMPLETED' && (i.pending || []).length > 0 && (i.panel as any[]).length > 1 && (
            <SkipInterviewer interview={i} onDone={refresh} />
          )}
          {details === i.id && <div className="mt-3"><InterviewBrief interviewId={i.id} /></div>}
          {open === i.id && <div className="mt-3"><FeedbackPanel interviewId={i.id} manager={manager} onChanged={refresh} /></div>}
        </Card>
        </div>
      ))}
      <Pager p={pg} noun="interviews" />
    </div>
  );
};
