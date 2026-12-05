import React, { useState } from 'react';
import { pmService } from '../../services/pmService';
import { Loading, useLoad } from '../common/loadUi';
import { btnGhost, input, useRunner } from '../leave/ui';
import { Empty, ResultNote, score, when } from './common';
import { istToday } from '../../../shared/pmEngine';

/** The review periods of one year side by side, and the saved year record. Employees see shared results; managers and HR also see approved ones. */
export const YearSummary: React.FC<{ uid?: string }> = ({ uid }) => {
  const thisYear = Number(istToday().slice(0, 4));
  const [year, setYear] = useState(String(thisYear));
  const { data, error, loading, reload } = useLoad(() => pmService.get('annual', { uid, year }), [uid, year]);
  const [comment, setComment] = useState('');
  const { busy, note, run } = useRunner();
  return (
    <div className="space-y-2">
      <select aria-label="Year" className={`${input} max-w-[140px]`} value={year} onChange={(e) => setYear(e.target.value)}>
        {[thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
      {!data ? <Loading error={error} loading={loading} /> : data.quarters.length === 0 ? <Empty text="No finished reviews in this year." /> : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[420px]">
              <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Period</th><th>Results</th><th>Behaviour</th><th>SOP</th><th>Overall</th></tr></thead>
              <tbody>{data.quarters.map((q: any) => <tr key={q.id} className="border-t border-slate-100"><td className="py-1.5">{q.name}</td><td>{score(q.results)}</td><td>{score(q.behaviour)}</td><td>{score(q.sop)}</td><td className="font-bold">{score(q.overall)} <span className="font-normal text-xs text-slate-500">{q.band}</span></td></tr>)}</tbody>
            </table>
          </div>
          <p className="text-sm font-bold">Year average: {score(data.average)}</p>
          {data.saved && <p className="text-xs text-emerald-700">Year record saved on {when(data.saved.savedOn)} by {data.saved.savedBy}{data.saved.comment ? `: ${data.saved.comment}` : ''}</p>}
          {data.canSave && (
            <div className="flex flex-wrap gap-2">
              <input aria-label="Year comment" className={`${input} flex-1 min-w-[200px]`} placeholder="Comment for the year (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
              <button type="button" className={btnGhost} disabled={busy} onClick={() => run(async () => { await pmService.post('annual-save', { uid, year, comment }); setComment(''); await reload(); }, 'Year record saved.')}>{data.saved ? 'Save again' : 'Save year record'}</button>
            </div>
          )}
          <ResultNote note={note} />
          {data.quarters.map((q: any) => (q.strengths || q.improve) && <p key={q.id} className="text-xs text-slate-600"><b>{q.name}:</b> {q.strengths && `strengths: ${q.strengths}`}{q.strengths && q.improve ? ' · ' : ''}{q.improve && `to improve: ${q.improve}`}</p>)}
        </>
      )}
    </div>
  );
};

/** Short dated notes on how a growth plan is going, from the employee, manager or HR. */
export const GrowthNotes: React.FC<{ g: any; reload: () => void }> = ({ g, reload }) => {
  const [text, setText] = useState('');
  const { busy, note, run } = useRunner();
  return (
    <div className="mt-2 space-y-1">
      {g.resources?.length > 0 && <p className="text-xs text-slate-600">Suggested learning: {g.resources.map((r: any, i: number) => <React.Fragment key={r.url}>{i > 0 && ', '}<a className="underline" href={r.url} target="_blank" rel="noreferrer">{r.title}</a></React.Fragment>)}</p>}
      {(g.notes || []).map((n: any, i: number) => <p key={i} className="text-xs text-slate-600">{when(n.on)} · {n.by}: {n.text}</p>)}
      {g.status === 'ACTIVE' && (
        <div className="flex gap-2">
          <input aria-label="Progress note" className={input} placeholder="Add a progress note" value={text} onChange={(e) => setText(e.target.value)} />
          <button type="button" className={btnGhost} disabled={busy || text.trim().length < 3} onClick={() => run(async () => { await pmService.post('growth-note', { id: g.id, text }); setText(''); await reload(); })}>Add</button>
        </div>
      )}
      <ResultNote note={note} />
    </div>
  );
};
