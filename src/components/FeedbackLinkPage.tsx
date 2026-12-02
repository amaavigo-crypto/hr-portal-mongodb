import React, { useEffect, useState } from 'react';
import { publicHiringService } from '../services/pipelineService';
import { PublicShell } from './PublicShell';

const RECS: [string, string][] = [['STRONG_YES', 'Strong yes'], ['YES', 'Yes'], ['NO', 'No'], ['STRONG_NO', 'Strong no']];
const box = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm';

/** An outside interviewer's own feedback form (/?feedback=<token>). One interview, one person, sent once. */
export const FeedbackLinkPage: React.FC = () => {
  const token = new URLSearchParams(window.location.search).get('feedback') || '';
  const [info, setInfo] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [rec, setRec] = useState('');
  const [strengths, setStrengths] = useState('');
  const [concerns, setConcerns] = useState('');

  useEffect(() => { publicHiringService.feedbackPage(token).then(setInfo).catch((e) => setError(e?.message || 'This link is not valid.')); }, [token]);

  const send = async () => {
    setBusy(true); setError('');
    try { await publicHiringService.sendFeedback(token, { ratings, recommendation: rec, strengths, concerns }); setInfo({ ...info, state: 'DONE' }); }
    catch (e: any) { setError(e?.message || 'Could not send your feedback.'); }
    finally { setBusy(false); }
  };

  if (!info) return <PublicShell><p className="text-sm text-slate-600" role={error ? 'alert' : undefined}>{error || 'Loading...'}</p></PublicShell>;
  const complete = (info.criteria || []).every((c: string) => ratings[c]) && rec && (strengths.trim() || concerns.trim());

  return (
    <PublicShell company={info.companyName}>
      <div>
        <h1 className="text-xl font-bold text-slate-900">Interview feedback: {info.candidateName}</h1>
        <p className="mt-1 text-sm text-slate-600">Hello {info.interviewerName}. {info.round} for {info.position}, {new Date(info.startIso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.</p>
      </div>
      {info.state === 'DONE' && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">Thank you. Your feedback has been received. It cannot be changed.</p>}
      {info.state === 'CANCELLED' && <p className="text-sm text-slate-700">This interview was cancelled, so no feedback is needed.</p>}
      {info.state === 'EXPIRED' && <p className="text-sm text-slate-700">This link has run out. Please contact HR.</p>}
      {info.state === 'OPEN' && (
        <>
          {(info.jobDescription || info.keySkills) && (
            <details className="rounded-lg border border-slate-200 p-3 text-sm text-slate-700">
              <summary className="cursor-pointer font-bold text-slate-800">Job details</summary>
              {info.keySkills && <p className="mt-2"><strong>Key skills:</strong> {info.keySkills}</p>}
              {info.jobDescription && <p className="mt-2 whitespace-pre-wrap">{info.jobDescription}</p>}
            </details>
          )}
          <p className="text-xs text-slate-500">Rate each point from 1 (weak) to 5 (excellent). Send this after the interview. You can send it once.</p>
          {(info.criteria as string[]).map((c) => (
            <div key={c} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-semibold text-slate-700">{c}</span>
              <div className="flex gap-1.5" role="group" aria-label={c}>{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" aria-pressed={ratings[c] === n} onClick={() => setRatings({ ...ratings, [c]: n })} className={`h-9 w-9 cursor-pointer rounded-lg border text-sm font-bold ${ratings[c] === n ? 'border-[#c2500a] bg-[#c2500a] text-white' : 'border-slate-300 bg-white text-slate-600'}`}>{n}</button>)}</div>
            </div>
          ))}
          <label className="block text-sm font-semibold text-slate-700">Recommendation
            <select className={`${box} mt-1 font-normal`} value={rec} onChange={(e) => setRec(e.target.value)}><option value="">Choose...</option>{RECS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </label>
          <label className="block text-sm font-semibold text-slate-700">Strengths<textarea className={`${box} mt-1 font-normal`} rows={3} maxLength={2000} value={strengths} onChange={(e) => setStrengths(e.target.value)} /></label>
          <label className="block text-sm font-semibold text-slate-700">Concerns<textarea className={`${box} mt-1 font-normal`} rows={3} maxLength={2000} value={concerns} onChange={(e) => setConcerns(e.target.value)} /></label>
          {error && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{error}</p>}
          <button type="button" disabled={!complete || busy} onClick={send} className="w-full cursor-pointer rounded-lg bg-[#c2500a] px-4 py-3 text-sm font-bold text-white hover:bg-[#a84308] disabled:cursor-default disabled:opacity-50">{busy ? 'Sending...' : 'Send feedback'}</button>
          {!complete && <p className="text-center text-xs text-slate-500">To send: rate every point, choose a recommendation and add a comment.</p>}
        </>
      )}
    </PublicShell>
  );
};
