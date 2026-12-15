import React, { useMemo, useState } from 'react';
import { CalendarClock, ChevronLeft, ChevronRight, ClipboardList, FileText, ListFilter, Search, X } from 'lucide-react';
import { Avatar } from '../home/parts';
import { pipelineService } from '../../services/pipelineService';
import { User } from '../../types';
import { CandidateAi } from './AiTab';
import { Card, EmptyState, Field, Notice, btnGhost, btnPrimary, input, useRunner } from '../leave/ui';
import { PeoplePicker } from '../common/PeoplePicker';
import { Loading, Pill, useLoad } from '../common/loadUi';
import { OffersTab } from './OffersTab';
import { FeedbackPanel } from './InterviewsTab';
import { OutsiderEditor, SlotEditor, slotText, type Outsider } from './BookingParts';
import { BookingLinks } from './BookingLinks';
import { SidePanel } from './shell/SidePanel';
import { STAGES, stageOf } from './PipelineBoard';
import { EmailDialog, RejectDialog, nextStep } from './CandidateList';
import { DetailsCard, FitCard, InterviewSummary, Timeline, fillFromResume } from './CandidateParts';
import { applicationsService } from '../../services/applicationsService';
import { stageLabel } from '../../../shared/hiringStage';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const stageTone = (s: string) => (s === 'Selected' ? 'green' : s === 'Rejected' ? 'red' : s === 'On Hold' ? 'amber' : s.startsWith('Interview') ? 'blue' : 'slate') as 'green' | 'red' | 'amber' | 'blue' | 'slate';

type PanelTab = 'overview' | 'screening' | 'interviews' | 'offer';
const PANEL_TABS: [PanelTab, string][] = [['overview', 'Overview'], ['screening', 'Screening and tests'], ['interviews', 'Interviews'], ['offer', 'Offer']];

export const CandidateDrawer: React.FC<{ id: string; users: User[]; canApproveOffers?: boolean; onClose: () => void; onChanged: () => void }> = ({ id, users, canApproveOffers = false, onClose, onChanged }) => {
  const d = useLoad(() => pipelineService.candidate(id), [id]);
  const { run, busy, note } = useRunner();
  const a = d.data?.application;
  const [scr, setScr] = useState({ outcome: 'PASS', notes: '', communication: '', currentCtcLpa: '', expectedCtcLpa: '', noticePeriod: '' });
  const [asg, setAsg] = useState({ title: '', type: 'TECHNICAL', maxScore: '100', passScore: '60', link: '', dueOn: '' });
  const [iv, setIv] = useState({ startLocal: '', durationMinutes: '45', mode: 'Video', location: '', round: 'Interview', panel: [] as string[], guests: '' });
  const google = useLoad(() => pipelineService.googleStatus(), []);
  const meet = useLoad(() => pipelineService.meetLink(), []);
  const savedLink: string = iv.mode === 'Video' && meet.data && !meet.data.automatic ? meet.data.link || '' : '';
  const [picker, setPicker] = useState<'hr' | 'candidate'>('hr');
  const [outsiders, setOutsiders] = useState<Outsider[]>([]);
  const [slots, setSlots] = useState<string[]>([]);
  const [useSaved, setUseSaved] = useState(false);
  const plans = useLoad(() => pipelineService.slotPlans(), []);
  // Saved (predefined) times for this candidate's job, or for any job, so HR can pick one instead of typing a date.
  const savedTimes = useMemo(() => {
    const job = String(a?.designation || '').trim().toLowerCase();
    const out: { key: string; at: string; plan: any }[] = [];
    for (const p of (plans.data?.items || []) as any[]) {
      const d = String(p.designation || '').trim().toLowerCase();
      if (d && d !== job) continue;
      for (const at of p.slots as string[]) out.push({ key: `${p.id}|${at}`, at, plan: p });
    }
    return out.sort((x, y) => x.at.localeCompare(y.at));
  }, [plans.data, a?.designation]);
  const pickSaved = (key: string) => {
    const hit = savedTimes.find((x) => x.key === key);
    if (!hit) return;
    const d = new Date(hit.at);
    const pad = (n: number) => String(n).padStart(2, '0');
    const p = hit.plan;
    setIv((cur) => ({ ...cur, startLocal: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`,
      round: p.round || cur.round, mode: p.mode || cur.mode, durationMinutes: String(p.durationMinutes || cur.durationMinutes), location: p.location || cur.location, panel: p.panelIds?.length ? p.panelIds : cur.panel, guests: (p.guests || []).join(', ') || cur.guests }));
    if (p.outsiders?.length) setOutsiders(p.outsiders);
  };
  const [days, setDays] = useState('3');
  const links = useLoad(() => pipelineService.bookings(id), [id]);
  const savedRounds: string[] = links.data?.savedRounds || [];
  const savedForRound = savedRounds.find((r) => r.trim().toLowerCase() === iv.round.trim().toLowerCase());
  const fromSaved = picker === 'candidate' && useSaved && !!savedForRound;
  const sendBookingLink = () => run(async () => {
    const r: any = await pipelineService.bookCreate({ ...iv, applicationId: id, days: Number(days), useSaved: fromSaved, slots, outsiders, guests: iv.guests.split(/[,;\s]+/).filter(Boolean), durationMinutes: Number(iv.durationMinutes) });
    await Promise.all([links.reload(), reload()]);
    if (!r.emailSent) throw new Error(`The link was created but the email did not go: ${r.emailError} Copy the link below or press "Send again".`);
    setSlots([]);
  }, 'Booking link emailed to the candidate.');
  const [conflict, setConflict] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [view, setView] = useState<PanelTab>('overview');
  const [act, setAct] = useState<null | 'reject' | 'email'>(null);
  const reload = async () => { await d.reload(); onChanged(); };
  const staff = users.filter((u) => u.active !== false).sort((x, y) => x.name.localeCompare(y.name));
  const schedule = (force = false) => run(async () => {
    try {
      await pipelineService.schedule({ ...iv, outsiders, guests: iv.guests.split(/[,;\s]+/).filter(Boolean), applicationId: id, startIso: new Date(iv.startLocal).toISOString(), durationMinutes: Number(iv.durationMinutes), force });
      setConflict(null);
      await Promise.all([reload(), links.reload()]);
    } catch (e: any) {
      setConflict(/already has an interview|meeting link is already in use/i.test(e?.message || '') ? e.message : null);
      throw e;
    }
  }, 'Interview scheduled. The schedule email and calendar invite went to the candidate, the panel and any guests.');

  const interviewsList: any[] = d.data?.interviews || [];
  const stage = a ? (d.data?.stage !== undefined ? d.data.stage : stageOf(a.status)) : null;
  const next = a ? nextStep({ status: a.status, stage, runStatus: d.data.runStatus, offerStatus: d.data.offerStatus, screening: d.data.screening?.outcome, assessmentsPending: (d.data.assessments || []).filter((x: any) => x.status !== 'SCORED').length, nextInterview: interviewsList.filter((i) => i.status === 'SCHEDULED' && Date.parse(i.startIso) > Date.now()).map((i) => i.startIso).sort()[0] || '' }) : null;

  return (
    <SidePanel label={a?.name || 'Candidate'} onClose={onClose}
      header={(
        <>
          <div className="flex items-start gap-3">
            <Avatar name={a?.name || '?'} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-lg font-semibold text-[#16181d]">{a?.name || 'Candidate'}</h2>
              {a && <p className="truncate text-[13px] text-[#5c626d]">{a.designation} · {a.email}</p>}
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="cursor-pointer rounded-md p-1.5 text-[#5c626d] hover:bg-[#f1f2f4]"><X className="h-5 w-5" /></button>
          </div>
          {a && (
            <>
              <div className="flex flex-wrap items-center gap-2"><Pill tone={stage === null ? 'red' : stage >= 3 ? 'green' : stage === 2 ? 'blue' : 'slate'}>{stageLabel(stage, a.status)}</Pill>{a.status && <span className="text-xs text-slate-500">Status: {a.status}</span>}{d.data.referral && <Pill tone="blue">Referred by {d.data.referral.by}</Pill>}{a.resumeUrl && <a className="text-xs text-[#6A3DE8] underline" href={a.resumeUrl} target="_blank" rel="noreferrer">Resume</a>}</div>
              {stage !== null && (
                <ol className="mt-3 grid grid-cols-5 gap-1.5" aria-label={`Stage: ${STAGES[stage]}`}>
                  {STAGES.map((label, i) => (
                    <li key={label} aria-current={i === stage ? 'step' : undefined}>
                      <span className={`block h-1 rounded ${i < stage ? 'bg-[#3d434d]' : i === stage ? 'bg-[#4C3EB0]' : 'bg-[#e8e9ec]'}`} />
                      <span className={`mt-1.5 block truncate text-[11px] ${i === stage ? 'font-semibold text-[#16181d]' : 'text-[#5c626d]'}`}>{label}</span>
                    </li>
                  ))}
                </ol>
              )}
              <div className="-mb-px mt-3 flex gap-4 overflow-x-auto" role="tablist" aria-label="Candidate sections">
                {PANEL_TABS.map(([k, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)} className={`h-10 cursor-pointer border-b-2 text-[13px] ${view === k ? 'border-[#4C3EB0] font-semibold text-[#16181d]' : 'border-transparent font-medium text-[#5c626d] hover:text-[#16181d]'}`}>{label}</button>
                ))}
              </div>
            </>
          )}
        </>
      )}
      footer={a && stage !== null ? (
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => setAct('reject')} className="h-9 cursor-pointer rounded-lg border border-rose-200 bg-white px-4 text-[13px] font-semibold text-rose-700 hover:border-rose-400">Reject</button>
          <button type="button" onClick={() => setAct('email')} className="h-9 cursor-pointer rounded-lg border border-[#dfe1e5] bg-white px-4 text-[13px] font-semibold text-[#16181d] hover:border-[#4C3EB0]">Email</button>
          <button type="button" onClick={() => setView('screening')} className="h-9 cursor-pointer rounded-lg border border-[#dfe1e5] bg-white px-4 text-[13px] font-semibold text-[#16181d] hover:border-[#4C3EB0]">Screening and tests</button>
          <button type="button" onClick={() => setView('interviews')} className="h-9 cursor-pointer rounded-lg bg-[#4C3EB0] px-4 text-[13px] font-semibold text-white hover:bg-[#3F3393]">Schedule interview</button>
        </div>
      ) : undefined}>
      <Loading error={d.error} loading={d.loading && !d.data} />
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {a && d.data && (
        <div className="space-y-4">
          {view === 'offer' && <OffersTab key={id} applicationId={id} canApprove={canApproveOffers} />}
          {view === 'overview' && (
            <>
              {next && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F1EFFC] px-4 py-3"><div><p className="text-xs font-semibold text-[#3F3393]">Next step</p><p className="text-sm text-[#16181d]">{next}</p></div>
                {stage !== null && stage < 2 && !d.data.screening && <button type="button" className={btnGhost} onClick={() => setView('screening')}>Record screening</button>}</div>}
              <div className="grid gap-4 md:grid-cols-2">
                <FitCard applicationId={id} />
                <InterviewSummary interviews={interviewsList} onOpen={() => setView('interviews')} />
              </div>
              <DetailsCard a={a} busy={busy} onFill={() => run(async () => { await fillFromResume(id); await reload(); }, 'Details filled from the resume. Check them and correct anything wrong.')}
                onSave={(fields) => run(async () => { await pipelineService.candSave({ applicationId: id, ...fields }); await reload(); }, 'Saved.')} />
              <Timeline applicationId={id} refreshKey={d.data} />
              <details className="hx-card p-0 [&_summary::-webkit-details-marker]:hidden"><summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-800">More AI tools <span className="font-normal text-slate-500">· hiring recommendation, screening link, email drafts</span></summary><div className="border-t border-slate-100 p-3"><CandidateAi applicationId={id} onChanged={reload} /></div></details>
            </>
          )}
          {view === 'screening' && (
            <>
            <Card title="HR screening" subtitle={d.data.screening ? `Last: ${d.data.screening.outcome.toLowerCase()} by ${d.data.screening.screenedBy}` : 'Record the screening call. Pass shortlists, fail rejects, hold parks the candidate.'}>
              <div className="grid gap-3 md:grid-cols-3">
                <Field label="Outcome"><select className={input} value={scr.outcome} onChange={(e) => setScr({ ...scr, outcome: e.target.value })}><option value="PASS">Pass</option><option value="HOLD">Hold</option><option value="FAIL">Fail</option></select></Field>
                <Field label="Communication (0-100)"><input className={input} type="number" min={0} max={100} value={scr.communication} onChange={(e) => setScr({ ...scr, communication: e.target.value })} /></Field>
                <Field label="Notice period"><input className={input} value={scr.noticePeriod} onChange={(e) => setScr({ ...scr, noticePeriod: e.target.value })} /></Field>
                <Field label="Current CTC (LPA)"><input className={input} type="number" value={scr.currentCtcLpa} onChange={(e) => setScr({ ...scr, currentCtcLpa: e.target.value })} /></Field>
                <Field label="Expected CTC (LPA)"><input className={input} type="number" value={scr.expectedCtcLpa} onChange={(e) => setScr({ ...scr, expectedCtcLpa: e.target.value })} /></Field>
              </div>
              <Field label="Notes"><textarea className={`${input} mt-2`} rows={2} value={scr.notes} onChange={(e) => setScr({ ...scr, notes: e.target.value })} /></Field>
              <button className={`${btnPrimary} mt-3`} disabled={busy} onClick={() => run(async () => { await pipelineService.screenSave({ applicationId: id, outcome: scr.outcome, notes: scr.notes, communication: scr.communication, answers: { currentCtcLpa: scr.currentCtcLpa, expectedCtcLpa: scr.expectedCtcLpa, noticePeriod: scr.noticePeriod } }); await reload(); }, 'Screening saved.')}>Save screening</button>
            </Card>

            <Card title="Assessments">
              {d.data.assessments.length === 0 && <p className="text-xs text-slate-500">None assigned.</p>}
              {d.data.assessments.map((x: any) => (
                <div key={x.id} className="flex items-center justify-between gap-2 border-b border-slate-100 py-2 text-xs">
                  <div><div className="font-bold text-slate-800">{x.title}</div><div className="text-slate-500">pass mark {x.passScore} / {x.maxScore}{x.dueOn ? ` - due ${x.dueOn}` : ''}</div></div>
                  {x.status === 'SCORED' ? <Pill tone={x.result === 'PASS' ? 'green' : 'red'}>{x.score} - {x.result.toLowerCase()}</Pill> : (
                    <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('s') as HTMLInputElement).value; run(async () => { await pipelineService.assessResult({ id: x.id, score: v }); await reload(); }, 'Result saved.'); }}>
                      <input name="s" type="number" min={0} max={x.maxScore} className={`${input} w-20`} placeholder="Score" /><button className={btnGhost}>Save</button>
                    </form>
                  )}
                </div>
              ))}
              <div className="mt-3 grid gap-3 md:grid-cols-3">
                <Field label="Title"><input className={input} value={asg.title} onChange={(e) => setAsg({ ...asg, title: e.target.value })} /></Field>
                <Field label="Type"><select className={input} value={asg.type} onChange={(e) => setAsg({ ...asg, type: e.target.value })}><option>TECHNICAL</option><option>APTITUDE</option><option>ASSIGNMENT</option><option>OTHER</option></select></Field>
                <Field label="Due date"><input className={input} type="date" value={asg.dueOn} onChange={(e) => setAsg({ ...asg, dueOn: e.target.value })} /></Field>
                <Field label="Max score"><input className={input} type="number" value={asg.maxScore} onChange={(e) => setAsg({ ...asg, maxScore: e.target.value })} /></Field>
                <Field label="Pass mark"><input className={input} type="number" value={asg.passScore} onChange={(e) => setAsg({ ...asg, passScore: e.target.value })} /></Field>
                <Field label="Test link"><input className={input} value={asg.link} onChange={(e) => setAsg({ ...asg, link: e.target.value })} placeholder="https://" /></Field>
              </div>
              <button className={`${btnPrimary} mt-3`} disabled={busy || !asg.title} onClick={() => run(async () => { await pipelineService.assessAssign({ applicationId: id, ...asg }); setAsg({ ...asg, title: '', link: '' }); await reload(); }, 'Assigned. The candidate has been emailed.')}>Assign and email</button>
            </Card>
            </>
          )}
          {view === 'interviews' && (
          <Card title="Interviews">
            {d.data.interviews.map((i: any) => (
              <div key={i.id} className="border-b border-slate-100 py-2 text-xs">
                <div className="flex items-center justify-between gap-2"><div><span className="font-bold text-slate-800">{i.round}</span> <span className="text-slate-500">{when(i.startIso)} - {i.mode}</span></div><Pill tone={i.status === 'COMPLETED' ? 'green' : i.status === 'CANCELLED' ? 'slate' : 'blue'}>{i.status.toLowerCase()}</Pill></div>
                <div className="text-slate-500">Panel: {(i.panel as any[]).map((p) => (p.external ? `${p.name} (outside)` : p.name)).join(', ')} - {i.submittedCount}/{(i.panel as any[]).length} scorecards</div>
                {Array.isArray(i.guests) && i.guests.length > 0 && <div className="text-slate-500">Also invited: {i.guests.join(', ')}</div>}
                {i.status !== 'CANCELLED' && /^https?:\/\//i.test(i.location || '') && <div><a className="text-[#6A3DE8] underline" href={i.location} target="_blank" rel="noreferrer">{i.meetProvider === 'google' ? 'Join Google Meet' : 'Meeting link'}</a></div>}
                {i.status !== 'CANCELLED' && <button className={`${btnGhost} mt-1`} onClick={() => setOpen(open === i.id ? null : i.id)}>{open === i.id ? 'Hide feedback' : 'Feedback'}</button>}
                {open === i.id && <div className="mt-2"><FeedbackPanel interviewId={i.id} manager onChanged={reload} /></div>}
              </div>
            ))}
            <BookingLinks links={links} onChanged={reload} />
            <fieldset className="mt-4 border-t border-slate-100 pt-3">
              <legend className="sr-only">Who picks the time?</legend>
              <p aria-hidden className="mb-1.5 text-xs font-bold text-slate-700">Who picks the time?</p>
              <div className="flex flex-wrap gap-2">
                {([['hr', "I'll pick it"], ['candidate', 'Candidate picks it']] as const).map(([v, label]) => (
                  <label key={v} className={`cursor-pointer rounded-lg border px-3 py-2 text-xs font-bold ${picker === v ? 'border-[#4C3EB0] bg-[#F1EFFC] text-[#3F3393]' : 'border-slate-300 bg-white text-slate-700'}`}>
                    <input type="radio" name="who-picks" className="sr-only" checked={picker === v} onChange={() => setPicker(v)} />{label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {picker === 'hr' && savedTimes.length > 0 && (
                <div className="md:col-span-2"><Field label="Pick a saved slot (fills in the time, round and interviewers)" hint="Saved under Hiring settings > Interview slots.">
                  <select className={input} value="" onChange={(e) => pickSaved(e.target.value)}>
                    <option value="">Choose a saved slot...</option>
                    {savedTimes.map((x) => <option key={x.key} value={x.key}>{slotText(x.at)}{x.plan.round ? ` - ${x.plan.round}` : ''}{x.plan.mode ? ` (${x.plan.mode})` : ''}</option>)}
                  </select></Field></div>
              )}
              {picker === 'hr' && <Field label="Date and time (your time)"><input className={input} type="datetime-local" value={iv.startLocal} onChange={(e) => setIv({ ...iv, startLocal: e.target.value })} /></Field>}
              <Field label="Round"><input className={input} value={iv.round} onChange={(e) => setIv({ ...iv, round: e.target.value })} /></Field>
              {picker === 'candidate' && <Field label="Days the candidate has to pick"><input className={input} type="number" min={1} max={14} value={days} onChange={(e) => setDays(e.target.value)} /></Field>}
              {picker === 'candidate' && savedForRound && <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 md:col-span-2"><input type="checkbox" checked={useSaved} onChange={(e) => setUseSaved(e.target.checked)} />Use the saved slots for "{savedForRound}" (their interviewers, times and meeting details)</label>}
              {!fromSaved && <>
              <Field label="Mode"><select className={input} value={iv.mode} onChange={(e) => setIv({ ...iv, mode: e.target.value })}><option>Video</option><option>Phone</option><option>In person</option></select></Field>
              <Field label="Minutes"><input className={input} type="number" value={iv.durationMinutes} onChange={(e) => setIv({ ...iv, durationMinutes: e.target.value })} /></Field>
              <div className="md:col-span-2"><Field label={iv.mode === 'Video' && google.data?.connected ? 'Meeting link (leave empty to create a Google Meet)' : savedLink ? 'Meeting link (leave empty to use the saved link)' : 'Meeting link or address'}><input className={input} value={iv.location} onChange={(e) => setIv({ ...iv, location: e.target.value })} placeholder={iv.mode === 'Video' && google.data?.connected ? 'A Google Meet link is created for you' : savedLink} /></Field>
                {savedLink && !iv.location.trim() && <p className="mt-1 break-words text-[11px] text-slate-500">The company's saved link will be sent: {savedLink}. It is one shared room, so use the waiting room.</p>}
                {iv.mode === 'Video' && !savedLink && google.data && !google.data.connected && (
                  <p className="mt-1 text-[11px] text-amber-700">
                    {google.data.needsReconnect ? 'The Google Calendar connection stopped working. ' : 'Google Calendar is not connected, so paste a meeting link. '}
                    {google.data.canManage ? 'Connect it under Administration > Integrations to get Google Meet links automatically.' : 'Ask a Company Admin to connect it under Administration > Integrations.'}
                  </p>
                )}
                {iv.mode === 'Video' && google.data?.connected && <p className="mt-1 text-[11px] text-slate-500">Meetings are created on {google.data.email || 'the connected Google account'}.</p>}</div>
              <div className="md:col-span-2"><Field label="Other people to invite (optional, email addresses separated by commas)"><input className={input} value={iv.guests} onChange={(e) => setIv({ ...iv, guests: e.target.value })} placeholder="founder@company.com, manager@company.com" /></Field>
                <p className="mt-1 text-[11px] text-slate-500">Guests get the schedule email and invite. Only the interviewers below fill in feedback after the interview.</p></div>
              <div className="md:col-span-2"><Field label="Interviewers (tick to select)">
                <PeoplePicker label="Interviewers" people={staff} value={iv.panel} onChange={(panel) => setIv({ ...iv, panel })} /></Field></div>
              <div className="md:col-span-2"><OutsiderEditor value={outsiders} onChange={setOutsiders} /></div>
              {picker === 'candidate' && <div className="md:col-span-2"><SlotEditor slots={slots} onChange={setSlots} /></div>}
              </>}
            </div>
            {conflict && picker === 'hr' && <Notice tone="warn">{conflict} You can also <button className="underline" onClick={() => schedule(true)}>schedule anyway</button>.</Notice>}
            {picker === 'hr'
              ? <button className={`${btnPrimary} mt-3`} disabled={busy || !iv.startLocal || (iv.panel.length === 0 && outsiders.length === 0)} onClick={() => schedule(false)}>Schedule and send invites</button>
              : <button className={`${btnPrimary} mt-3`} disabled={busy || (!fromSaved && (!slots.length || (iv.panel.length === 0 && outsiders.length === 0)))} onClick={sendBookingLink}>Send booking link</button>}
          </Card>
          )}
        </div>
      )}
      {act === 'reject' && <RejectDialog count={1} busy={busy} onClose={() => setAct(null)} onSend={(reason, subject, body) => run(async () => { await applicationsService.bulk({ ids: [id], status: 'Rejected', reason, ...(subject ? { emailSubject: subject, emailBody: body } : {}) }); setAct(null); await reload(); }, 'Candidate rejected.')} />}
      {act === 'email' && <EmailDialog count={1} busy={busy} onClose={() => setAct(null)} onSend={(subject, body) => run(async () => { const r = await applicationsService.bulk({ ids: [id], emailSubject: subject, emailBody: body }); setAct(null); await reload(); if (!r.emailed) throw new Error('The email could not be sent. Check the company mailbox in Settings.'); }, 'Email sent.')} />}
    </SidePanel>
  );
};
