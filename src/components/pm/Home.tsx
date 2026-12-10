import React from 'react';
import { CheckCircle2, ArrowRight, Check } from 'lucide-react';
import { pmService } from '../../services/pmService';
import { openSection } from './pmNav';
import { Loading, useLoad } from '../common/loadUi';
import { Card, btnGhost } from '../leave/ui';
import { Empty, Explain, Fold } from './common';

export interface Go { review: (id: string) => void; targets: (planId: string) => void; sopcheck: (id: string) => void }

const STEPS = ['Set goals', 'Track work', 'Review', 'Grow'];

/** The first screen for everyone: what is waiting for you, where you are this period, and your goals. */
export const Home: React.FC<{ go: Go }> = ({ go }) => {
  const { data: d, error, loading } = useLoad(() => Promise.all([pmService.get('home'), pmService.get('my').catch(() => null)]).then(([home, my]) => ({ ...home, my })), []);
  if (!d) return <Loading error={error} loading={loading} />;
  const open = (t: any) => {
    if (t.go === 'review' && t.id) go.review(t.id);
    else if (t.go === 'targets' && t.id) go.targets(t.id);
    else if (t.go === 'sopcheck' && t.id) go.sopcheck(t.id);
    else openSection(t.go);
  };
  const count = d.todo.length;
  const kpis: any[] = d.my?.plan?.kpis || [];
  const who: Record<string, string> = { me: 'For you', team: 'For your team', hr: 'For HR' };
  const [first, ...rest] = d.todo;
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">{d.name ? `Hi ${d.name.split(' ')[0]}, ` : ''}{count === 0 ? 'nothing to do' : `${count} thing${count > 1 ? 's' : ''} to do`}</h2>
        <p className="text-sm text-slate-500">{d.periodName}</p>
      </div>

      {!first ? (
        <Card><div className="flex items-center gap-2 text-emerald-700 text-sm font-bold"><CheckCircle2 className="w-5 h-5" />You are all caught up.</div></Card>
      ) : (
        <div className="rounded-2xl bg-[#6A3DE8] text-white p-6 flex flex-wrap items-center justify-between gap-4">
          <div><div className="text-lg font-extrabold">{first.text}</div><div className="text-xs mt-1">{who[first.who]} · do this first</div></div>
          <button type="button" className="min-h-[48px] px-6 rounded-xl bg-white text-[#3d2fa8] text-sm font-extrabold inline-flex items-center gap-2" onClick={() => open(first)}>Start <ArrowRight className="w-4 h-4" /></button>
        </div>
      )}

      <ol aria-label="Where you are" className="grid grid-cols-4 gap-2">
        {STEPS.map((label, i) => {
          const n = i + 1; const done = n < d.step; const here = n === d.step;
          return (
            <li key={label} aria-current={here ? 'step' : undefined} className={`border-t-4 pt-2 ${here ? 'border-[#6A3DE8]' : done ? 'border-emerald-600' : 'border-slate-200'}`}>
              <div className="text-sm font-bold text-slate-900">{label}</div>
              <div className="text-xs text-slate-500">{done ? 'Done' : here ? 'You are here' : 'Later'}</div>
            </li>
          );
        })}
      </ol>

      {rest.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl px-5">
          {rest.map((t: any, i: number) => (
            <div key={i} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 first:border-t-0 py-3">
              <div><div className="text-sm font-bold text-slate-900">{t.text}</div><div className="text-xs text-slate-500">{who[t.who]}</div></div>
              <button className={btnGhost} onClick={() => open(t)}>Open <ArrowRight className="w-4 h-4" /></button>
            </div>
          ))}
        </div>
      )}

      {d.my?.plan && (
        <Fold title="My goals" hint={`${kpis.length} goal${kpis.length === 1 ? '' : 's'}`}>
          {kpis.length === 0 ? <Empty text="No goals yet." /> : kpis.map((k) => (
            <div key={k.id} className="flex items-center justify-between gap-3 border-t border-slate-100 first:border-t-0 py-2.5">
              <div><div className="text-sm font-bold text-slate-800">{k.kpi}</div><div className="text-xs text-slate-500">{k.target ? `Target: ${k.target}` : 'Target not set yet'}</div></div>
              <span className={`text-xs font-bold whitespace-nowrap ${k.evidence ? 'text-emerald-700' : 'text-slate-400'}`}>{k.evidence ? `${k.evidence} proof${k.evidence > 1 ? 's' : ''}` : 'No proof yet'}</span>
            </div>
          ))}
          <button className={btnGhost} onClick={() => openSection('mine')}>{d.my.plan.status === 'ACTIVE' ? '+ Add work' : 'Open my plan'}</button>
        </Fold>
      )}

      <Explain title="How does Performance work? (1 minute)">
        <p>You are reviewed on <b>results</b> (goals with targets), <b>behaviour</b> and whether you follow your <b>SOPs</b>. Usually 60 / 25 / 15.</p>
        <p>Your manager sets targets, HR approves, you acknowledge. During the review period you record work and have a short monthly check-in.</p>
        <p>At the end of it: you rate yourself, your manager rates you and talks it through, HR approves, you agree or record that you disagree. "Not observed" is left out, never counted as zero.</p>
      </Explain>
    </div>
  );
};
