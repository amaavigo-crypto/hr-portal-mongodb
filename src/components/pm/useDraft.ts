import { useCallback, useEffect, useRef, useState } from 'react';
import { pmService } from '../../services/pmService';

/**
 * Saves a form by itself a moment after typing stops (and on leaving the screen), so nothing is lost.
 * Call `settle()` before submitting: it cancels the waiting save and lets one already on its way finish.
 */
export function useDraft(action: string, body: Record<string, unknown>) {
  const [saved, setSaved] = useState('');
  const first = useRef(true);
  const timer = useRef<number | undefined>(undefined);
  const flight = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef('');
  const text = JSON.stringify(body);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setSaved('');
    pending.current = text;
    timer.current = window.setTimeout(() => {
      pending.current = '';
      flight.current = flight.current
        .then(() => pmService.post(action, { ...JSON.parse(text), submit: false }))
        .then(() => setSaved('Draft saved'))
        .catch(() => setSaved('Draft not saved: check your connection'));
    }, 2000);
    return () => window.clearTimeout(timer.current);
  }, [action, text]);
  // Leaving before the timer fires still saves the last change.
  useEffect(() => () => { if (pending.current) pmService.post(action, { ...JSON.parse(pending.current), submit: false }).catch(() => {}); }, [action]);
  const settle = useCallback(async () => { window.clearTimeout(timer.current); pending.current = ''; await flight.current; }, []);
  return { saved, settle };
}
