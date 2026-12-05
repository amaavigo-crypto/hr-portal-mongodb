import React, { useState } from 'react';
import { input } from '../leave/ui';
import { SopPick } from './common';
import { SEVERITY_WORDS, SOP_WORDS, sopItems, type SopItem, type SopResult, type SopSnap } from '../../../shared/pmEngine';

export type SopDetail = { severity?: string; action?: string; note?: string; by?: string };
type Props = {
  sops: SopSnap[];
  results: Record<string, SopResult>;
  detail: Record<string, SopDetail>;
  /** Lines already answered by the process owner: shown, not editable. */
  locked?: Record<string, any>;
  onChange: (results: Record<string, SopResult>, detail: Record<string, SopDetail>) => void;
};

/** Lines still waiting for an answer, or a problem without its seriousness and fix. */
export function sopMissing(sops: SopSnap[], results: Record<string, SopResult>, detail: Record<string, SopDetail>, locked: Record<string, any> = {}): string[] {
  return sopItems(sops).filter((i) => !locked[i.key]).flatMap((i) => {
    if (!results[i.key]) return [`an answer for "${i.sopTitle}: ${i.text}"`];
    if (results[i.key] === 'N' && !(detail[i.key]?.severity && (detail[i.key]?.action || '').trim().length >= 5)) return [`how serious and what fix for "${i.sopTitle}: ${i.text}"`];
    return [];
  });
}

/** One line with its four answers; a problem asks how serious it was and what fix is needed. */
export const SopLine: React.FC<{ item: SopItem; result?: SopResult; detail?: SopDetail; locked?: any; onResult: (v: SopResult) => void; onDetail: (d: SopDetail) => void }> = ({ item, result, detail = {}, locked, onResult, onDetail }) => (
  <div className={item.critical ? 'border-2 border-rose-300 rounded-xl p-3' : 'py-1.5'}>
    {item.critical && <div className="text-[11px] font-extrabold text-rose-700">CRITICAL CHECK · answer on its own</div>}
    <div className="text-sm font-semibold text-slate-800 mb-1.5">{item.text}</div>
    {locked ? (
      <p className="text-xs text-slate-600">{SOP_WORDS[locked.result as SopResult]}{locked.severity ? ` · ${SEVERITY_WORDS[locked.severity as keyof typeof SEVERITY_WORDS]}` : ''}{locked.action ? ` · fix: ${locked.action}` : ''} <span className="text-slate-400">(answered by the process owner, {locked.by})</span></p>
    ) : (
      <>
        <SopPick value={result} onChange={onResult} />
        {result === 'N' && (
          <div className="mt-2 bg-slate-50 rounded-lg p-2.5 grid md:grid-cols-[140px_1fr] gap-2">
            <select aria-label="How serious?" className={input} value={detail.severity || ''} onChange={(e) => onDetail({ ...detail, severity: e.target.value })}>
              <option value="">How serious?</option>{Object.entries(SEVERITY_WORDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <input aria-label="Fix needed" className={input} placeholder="Fix needed" value={detail.action || ''} onChange={(e) => onDetail({ ...detail, action: e.target.value })} />
            <input aria-label="What happened" className={`${input} md:col-span-2`} placeholder="What happened, and where it can be checked (optional)" value={detail.note || ''} onChange={(e) => onDetail({ ...detail, note: e.target.value })} />
          </div>
        )}
      </>
    )}
  </div>
);

/** Quick answer per SOP ("All followed"), details only when needed. Critical checks are always answered one by one. */
export const SopSection: React.FC<Props> = ({ sops, results, detail, locked = {}, onChange }) => {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const items = sopItems(sops);
  if (!sops.length) return <p className="text-sm text-slate-500">No SOPs apply. This part is left out and the other weights are rescaled.</p>;
  const line = (i: SopItem) => (
    <SopLine key={i.key} item={i} result={results[i.key]} detail={detail[i.key]} locked={locked[i.key]}
      onResult={(v) => onChange({ ...results, [i.key]: v }, detail)} onDetail={(d) => onChange(results, { ...detail, [i.key]: d })} />
  );
  return (
    <div className="space-y-4">
      {sops.map((s) => {
        const mine = items.filter((i) => i.sopId === s.id);
        const normal = mine.filter((i) => !i.critical);
        const quick = normal.filter((i) => !locked[i.key]);
        const allOk = quick.length > 0 && quick.every((i) => results[i.key] === 'C');
        const expanded = open[s.id] || normal.some((i) => locked[i.key] || (results[i.key] && results[i.key] !== 'C'));
        return (
          <div key={s.id} className="border-t border-slate-100 pt-3 first:border-t-0 first:pt-0 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><b className="text-sm">{s.title}</b> <span className="text-xs text-slate-500">v{s.versionNumber}{normal.length ? ` · ${normal.length} normal check${normal.length > 1 ? 's' : ''}` : ''}</span>{(s as any).videoUrl && <a className="text-xs underline ml-2" href={(s as any).videoUrl} target="_blank" rel="noreferrer">Induction video</a>}</div>
              {quick.length > 0 && (
                <div className="flex gap-2">
                  <button type="button" aria-pressed={allOk} className={`min-h-[36px] px-3.5 rounded-lg border text-xs font-bold ${allOk ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-emerald-600 text-emerald-700 bg-white'}`}
                    onClick={() => { onChange({ ...results, ...Object.fromEntries(quick.map((i) => [i.key, 'C' as SopResult])) }, detail); setOpen({ ...open, [s.id]: false }); }}>All followed</button>
                  <button type="button" aria-expanded={!!expanded} className="min-h-[36px] px-3.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700"
                    onClick={() => setOpen({ ...open, [s.id]: !open[s.id] })}>Problem, or couldn't check</button>
                </div>
              )}
            </div>
            {expanded && normal.map(line)}
            {mine.filter((i) => i.critical).map(line)}
          </div>
        );
      })}
    </div>
  );
};
