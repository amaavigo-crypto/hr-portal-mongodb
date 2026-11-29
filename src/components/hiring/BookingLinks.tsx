import React, { useState } from 'react';
import { pipelineService } from '../../services/pipelineService';
import { Notice, btnGhost, useRunner } from '../leave/ui';
import { Pill } from '../common/loadUi';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const LABEL: Record<string, [string, 'blue' | 'green' | 'amber' | 'slate']> = {
  OPEN: ['waiting for the candidate', 'blue'], BOOKING: ['booking now', 'blue'], BOOKED: ['booked', 'green'], EXPIRED: ['ran out', 'amber'], CLOSED: ['turned off', 'slate'],
};

/** HR's view of the booking links sent to one candidate. */
export const BookingLinks: React.FC<{ links: { data: any; error: string | null; reload: () => Promise<unknown> }; onChanged: () => void }> = ({ links, onChanged }) => {
  const { run, busy, note } = useRunner();
  const [copied, setCopied] = useState('');
  const items: any[] = links.data?.items || [];
  const after = async () => { await links.reload(); onChanged(); };
  if (!items.length && !note && !links.error) return null;
  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs font-bold text-slate-700">Booking links</p>
      {links.error && <Notice tone="error">{links.error}</Notice>}
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {items.map((b) => (
        <div key={b.id} className="rounded-lg border border-slate-200 p-2.5 text-xs text-slate-600">
          <div className="flex items-center justify-between gap-2"><span className="font-bold text-slate-800">{b.round}</span><Pill tone={LABEL[b.status]?.[1] || 'slate'}>{LABEL[b.status]?.[0] || b.status}</Pill></div>
          <div>Sent {when(b.createdAt)} by {b.createdBy}{b.status === 'OPEN' ? ` - open until ${when(b.expiresAt)} - ${b.freeCount} free time${b.freeCount === 1 ? '' : 's'}${b.usesSaved ? ' (saved slots)' : ''}` : ''}{b.status === 'CLOSED' && b.closedReason && b.closedReason !== 'retry' ? ` - ${b.closedReason}` : ''}</div>
          {b.mailError && <Notice tone="error">The email did not go: {b.mailError}</Notice>}
          {b.status !== 'BOOKED' && b.status !== 'BOOKING' && (
            <div className="mt-1.5 flex flex-wrap gap-2">
              {b.link && <button type="button" className={btnGhost} onClick={() => { void navigator.clipboard?.writeText(b.link).then(() => setCopied(b.id)).catch(() => window.getSelection()); }}>{copied === b.id ? 'Link copied' : 'Copy link'}</button>}
              <button type="button" className={btnGhost} disabled={busy} onClick={() => run(async () => { const r: any = await pipelineService.bookResend(b.id); await after(); if (!r.emailSent) throw new Error(r.emailError); }, 'Booking link emailed.')}>{b.status === 'OPEN' ? 'Send again' : 'Send a new link'}</button>
              {b.status === 'OPEN' && <button type="button" className={btnGhost} disabled={busy} onClick={() => run(async () => { await pipelineService.bookClose(b.id); await after(); }, 'Link turned off.')}>Turn off</button>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};
