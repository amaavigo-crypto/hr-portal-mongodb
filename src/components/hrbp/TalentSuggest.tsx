import React from 'react';
import { hrbpService } from '../../services/hrbpService';
import { useLoad } from '../common/loadUi';
import { Card } from '../leave/ui';

const LEVEL_WORDS: Record<number, string> = { 1: '1 · Low', 2: '2 · Medium', 3: '3 · High' };

/**
 * Talent review, fed by Performance: each person's latest HR-approved review suggests their 9-box performance level.
 * HR still saves the talent review below and always decides potential and flight risk.
 */
export const TalentSuggest: React.FC = () => {
  const { data, error } = useLoad(() => hrbpService.get('talent-suggest'), []);
  const items: any[] = data?.items || [];
  if (error || !data) return null;
  return (
    <Card title="Suggested from Performance reviews" subtitle="Performance level from each person's latest HR-approved review (below 2.5 = 1, below 3.75 = 2, otherwise 3). Use it when you rate performance below; potential is always your call.">
      {items.length === 0 ? <p className="text-sm text-slate-500">No approved Performance reviews yet. Suggestions appear here once reviews are approved.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[480px]">
            <thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500"><th className="py-1.5">Employee</th><th>Latest review</th><th className="text-right">Score</th><th className="text-right">Suggested performance</th></tr></thead>
            <tbody>{items.map((it) => (
              <tr key={it.employeeUid} className="border-t border-slate-100">
                <td className="py-1.5 font-semibold">{it.employeeName}</td>
                <td className="text-slate-600">{it.cycleName}</td>
                <td className="text-right">{Number(it.overall).toFixed(2)} <span className="text-xs text-slate-500">({it.band})</span></td>
                <td className="text-right font-bold">{it.performance ? LEVEL_WORDS[it.performance] : '-'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Card>
  );
};
