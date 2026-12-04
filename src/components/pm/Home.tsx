import React from 'react';
import { CheckCircle2, ArrowRight, Check } from 'lucide-react';
import { pmService } from '../../services/pmService';
import { openSection } from './pmNav';
import { Loading, useLoad } from '../common/loadUi';
import { Card, btnBig, btnGhost } from '../leave/ui';
import { Empty, Explain } from './common';
import { istToday, quarterOf } from '../../../shared/pmEngine';

export interface Go { review: (id: string) => void; targets: (planId: string) => void; sopcheck: (id: string) => void }

const STEPS = ['Set goals', 'Track work', 'Review', 'Grow'];

/** The first screen for everyone: what is waiting for you, where you are this quarter, and your goals. */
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
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">{d.name ? `Hi ${d.name.split(' ')[0]}, ` : ''}{count === 0 ? 'nothing to do' : `${count} thing${count > 1 ? 's' : ''} to do`}</h2>
        <p className="text-sm text-slate-500">{quarterOf(istToday()).name}</p>
      </div>

      <ol aria-label="Where you are" className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {STEPS.map((label, i) => {
          const n = i + 1; const done = n < d.step; const here = n === d.step;
          return (
            <li key={label} aria-current={here ? 'step' : undefined} className={`rounded-xl border-2 px-3 py-2.5 ${here ? 'border-[#6050D0] bg-brand-50' : done ? 'border-emerald-200 bg-white' : 'border-slate-200 bg-white'}`}>
              <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">{done && <Check className="w-4 h-4 text-emerald-600" />}{n}. {label}</div>
              <div className="text-xs text-slate-500">{done ? 'Done' : here ? 'You are here' : 'Later'}</div>
            </li>
          );
        })}
      </ol>

      {count === 0 ? (
        <Card><div className="flex items-center gap-2 text-emerald-700 text-sm font-bold"><CheckCircle2 className="w-5 h-5" />You are all caught up.</div></Card>
      ) : (
        <div className="space-y-2">
          {d.todo.map((t: any, i: number) => (
            <div key={i} className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3">
              <div><div className="text-sm font-bold text-slate-900">{t.text}</div><div className="text-xs text-slate-500">{who[t.who]}</div></div>
              <button className={i === 0 ? btnBig : btnGhost} onClick={() => open(t)}>Open <ArrowRight className="w-4 h-4" /></button>
            </div>
          ))}
        </div>
      )}

      {d.my?.plan && (
        <Card title="My goals" right={<button className={btnGhost} onClick={() => openSection('mine')}>{d.my.plan.status === 'ACTIVE' ? '+ Add work' : 'Open'}</button>}>
          {kpis.length === 0 ? <Empty text="No goals yet." /> : kpis.map((k) => (
            <div key={k.id} className="flex items-center justify-between gap-3 border-t border-slate-100 first:border-t-0 py-2.5">
              <div><div className="text-sm font-bold text-slate-800">{k.kpi}</div><div className="text-xs text-slate-500">{k.target ? `Target: ${k.target}` : 'Target not set yet'}</div></div>
              <span className={`text-xs font-bold whitespace-nowrap ${k.evidence ? 'text-emerald-700' : 'text-slate-400'}`}>{k.evidence ? `${k.evidence} proof${k.evidence > 1 ? 's' : ''}` : 'No proof yet'}</span>
            </div>
          ))}
        </Card>
      )}

      <Explain title="How does Performance work? (1 minute)">
        <p>You are reviewed on <b>results</b> (goals with targets), <b>behaviour</b> and whether you follow your <b>SOPs</b>. Usually 60 / 25 / 15.</p>
        <p>Your manager sets targets, HR approves, you acknowledge. During the quarter you record work and have a short monthly check-in.</p>
        <p>At quarter end: you rate yourself, your manager rates you and talks it through, HR approves, you agree or record that you disagree. "Not observed" is left out, never counted as zero.</p>
      </Explain>
    </div>
  );
};
