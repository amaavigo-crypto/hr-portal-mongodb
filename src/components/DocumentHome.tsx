import React from 'react';
import { History } from 'lucide-react';
import { attentionCount, type AttentionGroup, type DocTarget } from '../../shared/documentAttention';
import { AttentionList } from './NotificationCenter';

interface Props {
  name: string;
  groups: AttentionGroup[];
  /** Published documents in the company. */
  publishedCount: number;
  onOpen: (target: DocTarget) => void;
  onOpenAuditTrail?: () => void;
}

/** The first screen: a few numbers and everything waiting for the signed-in person. */
export const DocumentHome: React.FC<Props> = ({ name, groups, publishedCount, onOpen, onOpenAuditTrail }) => {
  const count = (key: AttentionGroup['key']) => groups.find((g) => g.key === key)?.items.length || 0;
  const tiles = [
    { label: 'Published documents', value: publishedCount },
    { label: 'To acknowledge', value: count('ack') },
    { label: 'Waiting for review', value: count('review') },
    { label: 'Due for review', value: count('due') },
  ];
  const total = attentionCount(groups);
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-slate-900">Hello, {name.split(' ')[0]}</h1>
          <p className="text-sm text-slate-500">{total ? `${total} ${total === 1 ? 'thing needs' : 'things need'} your attention.` : 'Nothing is waiting for you.'}</p>
        </div>
        {onOpenAuditTrail && (
          <button type="button" onClick={onOpenAuditTrail} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
            <History className="h-3.5 w-3.5" /> Audit trail
          </button>
        )}
      </div>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="text-2xl font-black text-slate-900">{t.value}</div>
            <div className="text-xs text-slate-500">{t.label}</div>
          </div>
        ))}
      </div>
      <AttentionList groups={groups} onOpen={onOpen} />
    </div>
  );
};
