import React from 'react';
import { MessageSquareHeart, Target } from 'lucide-react';
import { Card, EmptyState } from '../leave/ui';
import { PageHead, Pill, dmy } from '../leave/kit';
import { Loading } from '../common/loadUi';
import { ActionCentre } from './Intelligence';
import { Avatar, Bar, Stat, goalTone, quarterLabel, useGo, type PerfSection } from './kit';

const FLOW: { t: string; d: string; tone: string }[] = [
  { t: 'Goals', d: 'what to achieve', tone: 'bg-violet-50' }, { t: 'Check-ins', d: 'update progress', tone: 'bg-violet-50' }, { t: 'Feedback + 1:1s', d: 'all year', tone: 'bg-violet-50' },
  { t: 'Review', d: 'self → manager', tone: 'bg-amber-50' }, { t: 'Calibration', d: 'HR makes it fair', tone: 'bg-amber-50' }, { t: 'Raise / PIP', d: 'the outcome', tone: 'bg-emerald-50' },
];

export const Summary: React.FC<{ data: any; error: string | null; loading: boolean }> = ({ data, error, loading }) => {
  const go = useGo();
  if (!data) return <Loading error={error} loading={loading} />;
  const open = (t: any) => {
    if (t.go === 'review') go.review(t.id);
    else if (t.go === 'goal') go.goal(t.id);
    else go.section((t.go === 'pip' ? 'pips' : t.go) as PerfSection);
  };
  return (
    <div className="space-y-5">
      <PageHead title="Performance" subtitle="Goals, feedback and reviews in one place. What you do all year ends up in your review, so nothing depends on memory.">
        <button className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border border-slate-300 bg-white text-slate-700 hover:bg-slate-50" onClick={() => go.section('feedback')}><MessageSquareHeart className="w-4 h-4" />Give praise</button>
      </PageHead>
      <ActionCentre/>
      <details className="rounded-xl border border-slate-200 bg-white p-3"><summary className="cursor-pointer text-sm font-semibold text-slate-700">How Performance works</summary>
      <Card title="How this module works" subtitle="One loop per review period.">
        <ol className="flex flex-wrap gap-2">
          {FLOW.map((f, i) => (
            <li key={f.t} className={`flex-1 basis-36 rounded-xl px-3 py-2.5 ${f.tone}`}>
              <div className="text-[10px] font-bold text-slate-500">STEP {i + 1}</div>
              <div className="text-sm font-bold text-slate-900">{f.t}</div>
              <div className="text-xs text-slate-600">{f.d}</div>
            </li>
          ))}
        </ol>
      </Card></details>
      <div className="flex flex-wrap gap-4">
        <Stat label={`Goal progress · ${data.timeframe}`} value={`${data.progress}%`} sub={`${data.goals.length} goal${data.goals.length === 1 ? '' : 's'}`} />
        <Stat label="Praise received" value={data.stats.praise} sub={`${data.stats.praiseMonth} this month`} />
        <Stat label="Next 1:1" value={data.stats.next ? `${dmy(data.stats.next.date)}` : '—'} sub={data.stats.next ? `${data.stats.next.time} with ${data.stats.next.with}` : 'None booked'} />
        <Stat label="Review" value={data.stats.review ? `Due ${dmy(data.stats.review.due)}` : '—'} sub={data.stats.review?.name || 'No review open'} />
      </div>
      <div className="grid gap-5 lg:grid-cols-5">
        <Card title="Waiting for you" className="lg:col-span-3">
          {data.todo.length === 0 ? <EmptyState icon={Target} title="Nothing waiting" text="You are up to date." /> : (
            <ul className="divide-y divide-slate-100">
              {data.todo.map((t: any, i: number) => (
                <li key={i} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1"><div className="text-sm font-semibold text-slate-900">{t.text}</div><div className="text-xs text-slate-500">{t.sub}</div></div>
                  <button className="px-3 py-2 rounded-lg text-xs font-bold bg-[#6A3DE8] text-white hover:bg-[#5b3ad6]" onClick={() => open(t)}>Open</button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recent feedback" className="lg:col-span-2">
          {data.recent.length === 0 ? <p className="text-sm text-slate-500">No feedback yet.</p> : (
            <ul className="divide-y divide-slate-100">
              {data.recent.map((f: any) => (
                <li key={f.id} className="flex gap-3 py-3">
                  <Avatar name={f.fromName} />
                  <div className="min-w-0"><div className="text-sm"><strong>{f.fromName}</strong> {f.kind === 'PRAISE' ? <Pill tone="green">Praise · {f.category}</Pill> : <Pill>Feedback (private)</Pill>}</div><div className="text-xs text-slate-600 mt-0.5">“{f.message}”</div></div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Card title={`My goals · ${quarterLabel(data.timeframe)}`} right={<button className="text-xs font-bold text-violet-700 hover:underline" onClick={() => go.section('goals')}>All goals</button>}>
        {data.goals.length === 0 ? <EmptyState icon={Target} title="No goals for this quarter" text="Add your goals so your review has something to measure." action={<button className="px-3 py-2 rounded-lg text-xs font-bold bg-[#6A3DE8] text-white" onClick={() => go.section('goals')}>Add goals</button>} /> : (
          <ul className="divide-y divide-slate-100">
            {data.goals.map((g: any) => (
              <li key={g.id} className="py-3">
                <button className="w-full text-left" onClick={() => go.goal(g.id)}>
                  <div className="flex justify-between gap-3 text-sm"><span className="font-semibold text-slate-900">{g.title}</span><span className="text-slate-500 shrink-0">{g.weight}% weight · {g.progress}%</span></div>
                  <div className="mt-2"><Bar pct={g.progress} tone={goalTone(g.status)} /></div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
};
