import React, { useState } from 'react';
import { pmService } from '../../services/pmService';
import { Loading, useLoad } from '../common/loadUi';
import { btnGhost, input, useRunner } from '../leave/ui';
import { Empty, ResultNote, score, when } from './common';
import { istToday } from '../../../shared/pmEngine';

/** The four quarters of one year side by side. Employees see shared results; managers and HR also see approved ones. */
export const YearSummary: React.FC<{ uid?: string }> = ({ uid }) => {
  const thisYear = Number(istToday().slice(0, 4));
  const [year, setYear] = useState(String(thisYear));
  const { data, error, loading } = useLoad(() => pmService.get('annual', { uid, year }), [uid, year]);
  return (
    <div className="space-y-2">
      <select aria-label="Year" className={`${input} max-w-[140px]`} value={year} onChange={(e) => setYear(e.target.value)}>
        {[thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
      {!data ? <Loading error={error} loading={loading} /> : data.quarters.length === 0 ? <Empty text="No finished reviews in this year." /> : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[420px]">
              <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Quarter</th><th>Results</th><th>Behaviour</th><th>SOP</th><th>Overall</th></tr></thead>
              <tbody>{data.quarters.map((q: any) => <tr key={q.id} className="border-t border-slate-100"><td className="py-1.5">{q.name}</td><td>{score(q.results)}</td><td>{score(q.behaviour)}</td><td>{score(q.sop)}</td><td className="font-bold">{score(q.overall)} <span className="font-normal text-xs text-slate-500">{q.band}</span></td></tr>)}</tbody>
            </table>
          </div>
          <p className="text-sm font-bold">Year average: {score(data.average)}</p>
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
