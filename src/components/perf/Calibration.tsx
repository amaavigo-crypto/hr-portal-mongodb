import React, { useEffect, useState } from 'react';
import { Scale } from 'lucide-react';
import { Card, EmptyState, Notice, btnGhost, input, useRunner } from '../leave/ui';
import { PageHead, Pill } from '../leave/kit';
import { Loading, useLoad } from '../common/loadUi';
import { BAND_TONE, Table, perf } from './kit';

const BOX: { n: string; tone: string }[][] = [
  [{ n: 'Enigma', tone: 'bg-amber-50' }, { n: 'Growth employee', tone: 'bg-violet-50' }, { n: 'Star', tone: 'bg-violet-100' }],
  [{ n: 'Dilemma', tone: 'bg-amber-50' }, { n: 'Core player', tone: 'bg-slate-50' }, { n: 'High performer', tone: 'bg-violet-50' }],
  [{ n: 'Under-performer', tone: 'bg-rose-50' }, { n: 'Effective', tone: 'bg-slate-50' }, { n: 'Trusted professional', tone: 'bg-slate-50' }],
];

export const CyclePicker: React.FC<{ value: string; onChange: (id: string) => void; want?: string[] }> = ({ value, onChange, want }) => {
  const { data } = useLoad(() => perf.get('cycle-options'), []);
  const opts = (data?.cycles || []).filter((c: any) => !want || want.includes(c.status));
  useEffect(() => { if (!value && opts[0]) onChange(opts[0].id); }, [opts.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return null;
  if (!opts.length) return <Card><EmptyState icon={Scale} title="No cycle is ready" text="This opens once a review cycle reaches this step." /></Card>;
  return (
    <label className="flex items-center gap-2 text-sm"><span className="font-semibold text-slate-600">Cycle</span>
      <select className={`${input} !w-auto`} value={value} onChange={(e) => onChange(e.target.value)}>{opts.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
  );
};

const Row: React.FC<{ r: any; canEdit: boolean; reload: () => void }> = ({ r, canEdit, reload }) => {
  const [rating, setRating] = useState(String(r.final ?? ''));
  const [reason, setReason] = useState(r.calibration?.reason || '');
  const { busy, note, run } = useRunner();
  const changed = rating !== String(r.final ?? '') || reason !== (r.calibration?.reason || '');
  return (
    <tr>
      <td className="px-3 py-2.5"><div className="font-semibold">{r.name}</div><div className="text-xs text-slate-500">{r.department} · {r.managerName || 'no manager'}</div></td>
      <td className="px-3 py-2.5">{r.managerRating ?? <span className="text-xs text-slate-400">{r.stage === 'DONE' ? '—' : 'not submitted'}</span>}</td>
      <td className="px-3 py-2.5">{canEdit && r.stage === 'CALIBRATION' ? <input aria-label={`Calibrated rating for ${r.name}`} className={`${input} !w-20`} inputMode="decimal" value={rating} onChange={(e) => setRating(e.target.value)} /> : r.final ?? '—'}</td>
      <td className="px-3 py-2.5">{r.band ? <Pill tone={BAND_TONE[r.band]}>{r.band}</Pill> : '—'}</td>
      <td className="px-3 py-2.5 text-xs text-slate-600">{r.box || '—'}</td>
      <td className="px-3 py-2.5 min-w-[220px]">{canEdit && r.stage === 'CALIBRATION' ? (
        <div className="flex gap-2"><input aria-label="Reason" className={input} value={reason} placeholder="Reason for change" onChange={(e) => setReason(e.target.value)} />
          <button className={btnGhost} disabled={busy || !changed} onClick={() => run(async () => { await perf.post('calibrate', { reviewId: r.id, rating: Number(rating), reason }); reload(); }, 'Saved')}>Save</button></div>
      ) : <span className="text-xs text-slate-600">{r.calibration?.reason || '—'}</span>}{note?.tone === 'error' && <div className="text-xs text-rose-600 mt-1">{note.text}</div>}</td>
    </tr>
  );
};

export const Calibration: React.FC = () => {
  const [cycleId, setCycleId] = useState('');
  const [dept, setDept] = useState('');
  const { data, error, loading, reload } = useLoad(() => (cycleId ? perf.get('calibration', { cycleId }) : Promise.resolve(null)), [cycleId]);
  const depts = Array.from(new Set((data?.rows || []).map((r: any) => r.department).filter(Boolean))) as string[];
  const rows = (data?.rows || []).filter((r: any) => !dept || r.department === dept);
  return (
    <div className="space-y-5">
      <PageHead title="Calibration" subtitle="After managers submit, HR compares everyone together and evens out unfair ratings (one harsh manager, one generous one). Every change needs a reason.">
        <CyclePicker value={cycleId} onChange={setCycleId} want={['CALIBRATION', 'FINALISED', 'RELEASED']} />
      </PageHead>
      {cycleId && !data && <Loading error={error} loading={loading} />}
      {data && (
        <>
          {!data.canEdit && <Notice tone="info">{data.cycle.status === 'CALIBRATION' ? 'You can view these ratings. Only HR or an approver can change them.' : 'Ratings are final for this cycle.'}</Notice>}
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Rating spread" subtitle="Share of people per rating: ideal, before calibration (manager) and after.">
              <div className="flex gap-3 text-xs text-slate-600 mb-3 flex-wrap"><span className="inline-flex items-center gap-1"><span className="w-3 h-3 border-2 border-dashed border-slate-500" />Ideal</span><span className="inline-flex items-center gap-1"><span className="w-3 h-3 bg-violet-300" />Before</span><span className="inline-flex items-center gap-1"><span className="w-3 h-3 bg-[#4b2fc8]" />After</span></div>
              <div className="flex items-end gap-3 border-b border-slate-200 pb-1" style={{ height: 200 }}>
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="flex-1 flex flex-col items-center justify-end h-full">
                    <div className="flex items-end gap-1 h-full">
                      <div title={`Ideal ${data.cycle.ideal[i]}%`} className="w-3.5 border-2 border-b-0 border-dashed border-slate-500" style={{ height: `${data.cycle.ideal[i] * 1.8}px` }} />
                      <div title={`Before ${data.pre[i]}%`} className="w-3.5 bg-violet-300" style={{ height: `${data.pre[i] * 1.8}px` }} />
                      <div title={`After ${data.post[i]}%`} className="w-3.5 bg-[#4b2fc8]" style={{ height: `${data.post[i] * 1.8}px` }} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex gap-3 mt-1">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="flex-1 text-center"><div className="text-sm font-bold">{i + 1}</div><div className="text-[11px] text-slate-500">{data.pre[i]}% → {data.post[i]}%</div></div>)}</div>
            </Card>
            <Card title="9-box" subtitle="Performance (final rating) × potential (from the manager).">
              <div className="flex gap-2">
                <div className="text-[11px] font-bold text-slate-500 [writing-mode:vertical-rl] rotate-180 text-center">POTENTIAL → high</div>
                <div className="flex-1 grid grid-cols-3 gap-1.5">
                  {BOX.map((row, ri) => row.map((cell, ci) => { const k = `${3 - ri}-${ci + 1}`; const b = data.box[k]; return (
                    <div key={k} className={`rounded-lg p-2 min-h-[72px] ${cell.tone}`} title={b?.names?.join(', ')}><div className="text-[11px] font-bold text-slate-700">{cell.n}</div><div className="text-xl font-bold">{b?.count || 0}</div>{b?.names?.length ? <div className="text-[10px] text-slate-500 truncate">{b.names.join(', ')}</div> : null}</div>
                  ); }))}
                </div>
              </div>
              <div className="text-[11px] font-bold text-slate-500 text-center mt-1">PERFORMANCE → high</div>
            </Card>
          </div>
          <Card title="People" right={depts.length > 1 ? <select aria-label="Department" className={`${input} !w-auto`} value={dept} onChange={(e) => setDept(e.target.value)}><option value="">All departments</option>{depts.map((d) => <option key={d} value={d}>{d}</option>)}</select> : undefined}>
            <Table cols={['Employee', 'Manager rating', 'Calibrated', 'Band', '9-box', 'Reason for change']} rows={rows.length} empty={<p className="p-4 text-sm text-slate-500">No reviews.</p>}>
              {rows.map((r: any) => <Row key={`${r.id}${r.final}`} r={r} canEdit={data.canEdit} reload={reload} />)}
            </Table>
          </Card>
        </>
      )}
    </div>
  );
};
