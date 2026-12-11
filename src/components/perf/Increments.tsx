import React, { useEffect, useState } from 'react';
import { Check, Download, Wand2, X } from 'lucide-react';
import { Card, Field, Notice, btnDanger, btnGhost, btnPrimary, input, useRunner } from '../leave/ui';
import { PageHead, Pill } from '../leave/kit';
import { Loading, useLoad } from '../common/loadUi';
import { BAND_TONE, Stat, Table, lakh, perf } from './kit';
import { CyclePicker } from './Calibration';

const ST: Record<string, { t: string; tone: string }> = { DRAFT: { t: 'Draft', tone: 'slate' }, RECOMMENDED: { t: 'Waiting', tone: 'amber' }, APPROVED: { t: 'Approved', tone: 'green' }, REJECTED: { t: 'Not approved', tone: 'rose' } };

const Rules: React.FC<{ cycleId: string; rules: any[]; canEdit: boolean; reload: () => void }> = ({ cycleId, rules, canEdit, reload }) => {
  const [rs, setRs] = useState(rules);
  const { busy, note, run } = useRunner();
  useEffect(() => setRs(rules), [rules]);
  return (
    <Card title="Rule: rating → raise %" subtitle="Applies once ratings are final.">
      <Table cols={['From', 'To', 'Raise']} rows={rs.length}>
        {rs.map((r, i) => (
          <tr key={i}>{(['min', 'max', 'pct'] as const).map((k) => <td key={k} className="px-2 py-2"><input aria-label={k} className={`${input} !w-20`} disabled={!canEdit} inputMode="decimal" value={r[k]} onChange={(e) => setRs(rs.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} /></td>)}</tr>
        ))}
      </Table>
      {note && <div className="mt-2"><Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice></div>}
      {canEdit && <button className={`${btnGhost} mt-3`} disabled={busy} onClick={() => run(async () => { await perf.post('increment-rules', { cycleId, rules: rs }); reload(); }, 'Rules saved')}>Save rules</button>}
    </Card>
  );
};

const Edit: React.FC<{ r: any; hr: boolean; onDone: () => void }> = ({ r, hr, onDone }) => {
  const inc = r.increment || {};
  const [f, setF] = useState({ pct: String(inc.pct ?? r.rulePct ?? ''), ctc: String(inc.ctc ?? ''), promote: !!inc.promote, newTitle: inc.newTitle || '', note: inc.note || '' });
  const { busy, note, run } = useRunner();
  return (
    <Card title={`Recommend: ${r.name}`} className="border-2 border-violet-300">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`Raise % (rule says ${r.rulePct ?? '—'}%)`}><input className={input} inputMode="decimal" value={f.pct} onChange={(e) => setF({ ...f, pct: e.target.value })} /></Field>
        {hr && <Field label="Current CTC (₹ per year)"><input className={input} inputMode="numeric" value={f.ctc} onChange={(e) => setF({ ...f, ctc: e.target.value })} /></Field>}
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.promote} onChange={(e) => setF({ ...f, promote: e.target.checked })} /> Promote</label>
        {f.promote && <Field label="New title"><input className={input} value={f.newTitle} onChange={(e) => setF({ ...f, newTitle: e.target.value })} /></Field>}
        <div className="sm:col-span-2"><Field label="Note"><input className={input} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field></div>
      </div>
      {note && <div className="mt-2"><Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice></div>}
      <div className="mt-3 flex gap-2"><button className={btnPrimary} disabled={busy} onClick={() => run(async () => { await perf.post('increment-save', { reviewId: r.id, pct: Number(f.pct), ctc: f.ctc ? Number(f.ctc) : undefined, promote: f.promote, newTitle: f.newTitle, note: f.note }); onDone(); }, 'Sent for approval')}>Send for approval</button><button className={btnGhost} onClick={onDone}>Cancel</button></div>
    </Card>
  );
};

const PAYROLL: Record<string, string> = { PENDING_REVIEW: 'Payroll: revision waiting for Finance review', SCHEDULED: 'Payroll: revision scheduled, to be applied', APPLIED: 'Payroll: applied', REJECTED: 'Payroll: revision rejected', CANCELLED: 'Payroll: revision cancelled' };

export const Increments: React.FC = () => {
  const [cycleId, setCycleId] = useState('');
  const { data, error, loading, reload } = useLoad(() => (cycleId ? perf.get('increments', { cycleId }) : Promise.resolve(null)), [cycleId]);
  const [editing, setEditing] = useState<any>(null);
  const { busy, note, run } = useRunner();
  const csv = () => {
    const head = ['Employee', 'Department', 'Final rating', 'Band', 'Raise %', 'Promote', 'New title', 'Current CTC', 'New CTC', 'Status'];
    const lines = data.rows.filter((r: any) => r.increment?.status === 'APPROVED').map((r: any) => [r.name, r.department, r.final, r.band, r.increment.pct, r.increment.promote ? 'Yes' : 'No', r.increment.newTitle || '', r.increment.ctc ?? '', r.newCtc ?? '', r.increment.status]);
    const text = [head, ...lines].map((l) => l.map((x: any) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = `increments-${String(data.cycle.name || 'cycle').replace(/\W+/g, '-')}.csv`; a.click();
  };
  return (
    <div className="space-y-5">
      <PageHead title="Salary increments" subtitle="Final ratings become raises through the rule. Managers can suggest a different %; each raise goes through the approval chain set in HRBP → Approval routing.">
        <CyclePicker value={cycleId} onChange={setCycleId} want={['FINALISED', 'RELEASED']} />
      </PageHead>
      {cycleId && !data && <Loading error={error} loading={loading} />}
      {data && (
        <>
          <div className="flex flex-wrap gap-4">
            <Stat label="People" value={data.summary.people} /><Stat label="Average raise" value={`${data.summary.avgPct}%`} />
            <Stat label="Extra cost / year" value={data.summary.extraCost ? lakh(data.summary.extraCost) : '—'} sub="Only where CTC is entered" /><Stat label="Promotions" value={data.summary.promotions} sub={`${data.summary.approved} approved`} />
          </div>
          <div className="grid gap-5 xl:grid-cols-4">
            <div className="space-y-5"><Rules cycleId={cycleId} rules={data.rules} canEdit={data.canRules} reload={reload} />{editing && <Edit r={editing} hr={data.canRules} onDone={() => { setEditing(null); reload(); }} />}</div>
            <Card className="xl:col-span-3" right={<div className="flex gap-2">{data.canRules && <button className={btnGhost} disabled={busy} onClick={() => run(async () => { const r = await perf.post('increment-apply-rule', { cycleId }); reload(); if (!r.applied) throw new Error('Everyone already has a recommendation.'); }, 'Rule applied to everyone without a recommendation')}><Wand2 className="w-4 h-4" />Apply rule to all</button>}<button className={btnGhost} onClick={csv}><Download className="w-4 h-4" />Approved (CSV)</button></div>} title="People">
              <Table cols={['Employee', 'Rating', 'Current CTC', 'Rule', 'Recommended', 'Promote', 'New CTC', 'Approval', '']} rows={data.rows.length} empty={<p className="p-4 text-sm text-slate-500">No final reviews yet.</p>}>
                {data.rows.map((r: any) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2.5"><div className="font-semibold">{r.name}</div><div className="text-xs text-slate-500">{r.department}</div></td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{r.final} <Pill tone={BAND_TONE[r.band] || 'slate'}>{r.band}</Pill></td>
                    <td className="px-3 py-2.5">{r.increment?.ctc ? lakh(r.increment.ctc) : '—'}</td>
                    <td className="px-3 py-2.5">{r.rulePct ?? '—'}%</td>
                    <td className="px-3 py-2.5">{r.increment ? `${r.increment.pct}%` : '—'}<div className="text-[11px] text-slate-500">{r.increment?.recommendedBy || ''}</div></td>
                    <td className="px-3 py-2.5 text-xs">{r.increment?.promote ? `Yes → ${r.increment.newTitle || 'new role'}` : 'No'}</td>
                    <td className="px-3 py-2.5 font-semibold">{r.newCtc ? lakh(r.newCtc) : '—'}</td>
                    <td className="px-3 py-2.5">{r.increment ? <><Pill tone={ST[r.increment.status]?.tone}>{ST[r.increment.status]?.t}</Pill>{r.waitingOn && <div className="text-[11px] text-slate-500">{r.waitingOn}</div>}{r.increment.payroll && <div className="text-[11px] text-slate-500">{PAYROLL[r.increment.payroll.status] || r.increment.payroll.reason || ''}</div>}</> : '—'}</td>
                    <td className="px-3 py-2.5"><div className="flex justify-end gap-1.5">
                      {r.canDecide && <><button aria-label={`Approve ${r.name}`} className={btnPrimary} disabled={busy} onClick={() => run(async () => { await perf.post('increment-decide', { reviewId: r.id, approve: true }); reload(); }, 'Approved')}><Check className="w-4 h-4" /></button><button aria-label={`Reject ${r.name}`} className={btnDanger} disabled={busy} onClick={() => run(async () => { await perf.post('increment-decide', { reviewId: r.id, approve: false }); reload(); }, 'Rejected')}><X className="w-4 h-4" /></button></>}
                      {r.canRecommend && data.open && <button className={btnGhost} onClick={() => setEditing(r)}>{r.increment ? 'Change' : 'Recommend'}</button>}
                    </div></td>
                  </tr>
                ))}
              </Table>
              {note && <div className="mt-3"><Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice></div>}
              <p className="mt-3 text-xs text-slate-500">An approved raise becomes a salary revision in Payroll → Revisions, effective the 1st of next month. Pay changes only after Payroll reviews and applies it. People without a salary in Payroll are skipped (shown on the row).</p>
            </Card>
          </div>
        </>
      )}
    </div>
  );
};
