import React, { useEffect } from 'react';
import { BellRing, CheckCircle2, ChevronRight, Clock, RefreshCw, X } from 'lucide-react';
import { attentionCount, type AttentionGroup, type DocTarget } from '../../shared/documentAttention';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  groups: AttentionGroup[];
  onRefresh: () => void;
  onOpen: (target: DocTarget) => void;
}

const SHOWN = 10;
const waitText = (d?: number) => (d === undefined || d <= 0 ? '' : d === 1 ? 'waiting 1 day' : `waiting ${d} days`);

/** The list of things waiting for the person, shared by the notification drawer and the dashboard. */
export const AttentionList: React.FC<{ groups: AttentionGroup[]; onOpen: (target: DocTarget) => void }> = ({ groups, onOpen }) => {
  if (!groups.length) {
    return (
      <div className="py-14 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
        <p className="mt-3 text-sm font-bold text-slate-700">You are all caught up</p>
        <p className="mt-1 text-xs text-slate-400">Policies and reviews that need you will appear here.</p>
      </div>
    );
  }
  return (
    <>
      {groups.map((g) => (
        <section key={g.key} className="mb-5">
          <h3 className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-slate-400">
            {g.label}<span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{g.items.length}</span>
          </h3>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {g.items.slice(0, SHOWN).map((i) => (
              <li key={i.id}>
                <button type="button" onClick={() => onOpen(i.target)} className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left hover:bg-slate-50">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${i.urgent ? 'bg-rose-500' : 'bg-[#6050D0]'}`} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-slate-800">{i.title}</span>
                    {(i.detail || i.waitingDays) ? (
                      <span className="flex items-center gap-1 text-[11px] text-slate-400">
                        {i.waitingDays ? <Clock className="h-3 w-3" /> : null}
                        {[i.detail, waitText(i.waitingDays)].filter(Boolean).join(' · ')}
                      </span>
                    ) : null}
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                </button>
              </li>
            ))}
            {g.items.length > SHOWN && (
              <li><button type="button" onClick={() => onOpen(g.items[0].target)} className="w-full cursor-pointer px-3 py-2 text-left text-xs font-bold text-[#6050D0] hover:bg-slate-50">and {g.items.length - SHOWN} more</button></li>
            )}
          </ul>
        </section>
      ))}
    </>
  );
};

/** The bell's panel. */
export const NotificationCenter: React.FC<Props> = ({ isOpen, onClose, groups, onRefresh, onOpen }) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;
  const total = attentionCount(groups);

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Notifications">
      <button type="button" className="absolute inset-0 bg-slate-900/40" onClick={onClose} aria-label="Close notifications" />
      <aside className="relative flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <header className="flex items-center justify-between bg-slate-900 px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10"><BellRing className="h-5 w-5" /></div>
            <div>
              <h2 className="text-base font-bold leading-tight">Notifications</h2>
              <p className="text-xs text-slate-300">{total ? `${total} ${total === 1 ? 'thing needs' : 'things need'} your attention` : 'Nothing is waiting for you'}</p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={onRefresh} className="rounded-lg p-2 hover:bg-white/10" aria-label="Refresh" title="Refresh"><RefreshCw className="h-4 w-4" /></button>
            <button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-white/10" aria-label="Close"><X className="h-5 w-5" /></button>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto p-4">
          <AttentionList groups={groups} onOpen={(t) => { onClose(); onOpen(t); }} />
        </div>
      </aside>
    </div>
  );
};
