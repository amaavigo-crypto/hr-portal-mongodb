import React, { useCallback, useEffect, useState } from 'react';
import { publicHiringService } from '../services/pipelineService';
import { PublicShell } from './PublicShell';

const dayOf = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** Public page opened from the booking email (/?book=<token>). No login; the token is the credential. */
export const BookingPage: React.FC = () => {
  const token = new URLSearchParams(window.location.search).get('book') || '';
  const [info, setInfo] = useState<any>(null);
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setInfo(await publicHiringService.booking(token)); } catch (e: any) { setError(e?.message || 'This link is not valid.'); }
  }, [token]);
  useEffect(() => { load(); }, [load]);

  const confirm = async () => {
    setBusy(true); setError('');
    try { setInfo(await publicHiringService.pick(token, chosen)); }
    catch (e: any) { setChosen(''); await load(); setError(e?.message || 'Could not book that time.'); }
    finally { setBusy(false); }
  };

  if (!info) return <PublicShell><p className="text-sm text-slate-600" role={error ? 'alert' : undefined}>{error || 'Loading...'}</p></PublicShell>;
  const days: Record<string, string[]> = {};
  for (const s of (info.slots || []) as string[]) (days[dayOf(s)] ||= []).push(s);

  return (
    <PublicShell company={info.companyName}>
      <div>
        <h1 className="text-xl font-bold text-slate-900">{info.state === 'BOOKED' ? 'Your interview is booked' : 'Choose your interview time'}</h1>
        <p className="mt-1 text-sm text-slate-600">Hello {info.candidateName}. {info.round} for {info.position}.</p>
      </div>
      {error && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">{error}</p>}
      {info.state === 'OPEN' && (
        <>
          <p className="text-sm text-slate-600">It takes about {info.durationMinutes} minutes ({String(info.mode).toLowerCase()}). Times are shown in your own time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</p>
          {Object.entries(days).map(([day, list]) => (
            <fieldset key={day}>
              <legend className="mb-1.5 text-sm font-bold text-slate-800">{day}</legend>
              <div className="flex flex-wrap gap-2">
                {list.map((s) => <button key={s} type="button" aria-pressed={chosen === s} onClick={() => setChosen(s)} className={`cursor-pointer rounded-lg border px-4 py-2 text-sm font-semibold ${chosen === s ? 'border-[#c2500a] bg-[#c2500a] text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-[#c2500a]'}`}>{timeOf(s)}</button>)}
              </div>
            </fieldset>
          ))}
          <button type="button" disabled={!chosen || busy} onClick={confirm} className="w-full cursor-pointer rounded-lg bg-[#c2500a] px-4 py-3 text-sm font-bold text-white hover:bg-[#a84308] disabled:cursor-default disabled:opacity-50">
            {busy ? 'Booking...' : chosen ? `Confirm ${dayOf(chosen)}, ${timeOf(chosen)}` : 'Pick a time above'}
          </button>
        </>
      )}
      {info.state === 'BOOKED' && (
        <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <p><strong>{dayOf(info.startIso)}, {timeOf(info.startIso)}</strong> ({info.durationMinutes} minutes, {String(info.mode).toLowerCase()})</p>
          {/^https?:\/\//i.test(info.location || '') ? <p><a className="font-bold underline" href={info.location} target="_blank" rel="noreferrer">Join the meeting</a></p> : info.location ? <p>{info.location}</p> : null}
          <p>A calendar invite has been emailed to you. To change the time, reply to HR.</p>
        </div>
      )}
      {info.state === 'EXPIRED' && <p className="text-sm text-slate-700">This link has run out. Please contact HR for a new one.</p>}
      {info.state === 'CLOSED' && <p className="text-sm text-slate-700">This link is no longer in use. Please check your email or contact HR.</p>}
      {info.state === 'NO_SLOTS' && <p className="text-sm text-slate-700">There are no free times right now. HR will be told. You can check this link again later.</p>}
    </PublicShell>
  );
};
