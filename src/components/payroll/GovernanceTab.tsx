import React, { useCallback, useEffect, useState } from 'react';
import { inr, payrollService, previousMonth } from '../../services/payrollService';
import { ParallelPayrollReview } from './ParallelPayrollReview';
import { PayrollDocumentRegister } from './PayrollDocumentRegister';
import { ExceptionRegister } from './ExceptionRegister';
import { Card, Field, Notice, btnGhost, btnPrimary, input, useRunner } from '../leave/ui';

export const GovernanceTab: React.FC<{canManage:boolean; fixedMonth?: string}> = ({canManage, fixedMonth}) => {
  const [selectedMonth,setMonth]=useState(previousMonth());
  const month = fixedMonth ?? selectedMonth;
  const [data,setData]=useState<any>(null);
  const [effective,setEffective]=useState(previousMonth());
  const [evidence,setEvidence]=useState('');
  const [recovery,setRecovery]=useState('');
  const [review,setReview]=useState<{kind:string;item:any}|null>(null);
  const [reviewNote,setReviewNote]=useState('');
  const [bank,setBank]=useState(false);
  const {busy,note,setNote,run}=useRunner();
  const load=useCallback(async()=>{setData(await payrollService.governance(month));},[month]);
  useEffect(()=>{setData(null);setReview(null);load().catch(e=>setNote({tone:'error',text:e.message}));},[load,setNote]);
  const act=(fn:()=>Promise<any>,message:string)=>run(async()=>{await fn();setReview(null);setReviewNote('');setBank(false);await load();},message);
  const choose=(kind:string,item:any)=>{setReview({kind,item});setReviewNote('');setBank(false);};
  const totals=data?.run?.totals;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-bold text-slate-900">Payroll control centre</h2><p className="text-sm text-slate-500">Review employee readiness, policy versions and monthly evidence.</p></div>{!fixedMonth && <input type="month" aria-label="Payroll month" className={input} value={month} onChange={e=>e.target.value&&setMonth(e.target.value)}/>}</div>
    {note&&<Notice tone={note.tone==='ok'?'ok':'error'}>{note.text}</Notice>}
    {!data?<p className="text-sm text-slate-500">Loading payroll controls…</p>:<>
      {!data.strict&&<Notice>Legacy payroll is not compliant with the controlled specification. Configure three independent approval roles, then submit and approve a CA-reviewed policy.</Notice>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[['Gross payroll',inr(totals?.gross)],['Net payable',inr(totals?.net)],['Employer cost',inr(totals?.employerCost)],['Verified profiles',String(data.profiles.filter((p:any)=>p.verified).length)+' / '+data.profiles.length]].map(([name,value])=><div key={name} className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs text-slate-500">{name}</div><div className="mt-1 text-xl font-bold tabular-nums text-slate-900">{value}</div></div>)}</div>
      <Card title="Approved policy versions" subtitle={data.controlReady?'Independent approval controls configured.':'Set up HR, Finance, signatory and mandatory freeze in Controls.'}>
        {canManage&&<div className="grid md:grid-cols-3 gap-3 items-end mb-4">
          <Field label="Effective payroll month"><input className={input} type="month" value={effective} onChange={e=>setEffective(e.target.value)}/></Field>
          <Field label="Approved recovery limit (%)"><input className={input} type="number" min="0.01" max="100" step="0.01" value={recovery} onChange={e=>setRecovery(e.target.value)}/></Field>
          <Field label="CA / policy evidence reference"><input className={input} value={evidence} onChange={e=>setEvidence(e.target.value)}/></Field>
          <button className={btnPrimary} disabled={busy||!evidence.trim()||!recovery||!data.configured} onClick={()=>act(()=>payrollService.proposePolicy({effectiveMonth:effective,evidence,maxRecoveryPct:Number(recovery),expectedHash:data.settingsHash}),'Policy proposed for independent review.')}>Submit current settings for review</button>
        </div>}
        {data.policies.length===0&&<p className="text-sm text-slate-500">No policy versions yet.</p>}
        <div className="divide-y divide-slate-100">{data.policies.map((p:any)=><div key={p.id} className="py-3 flex flex-wrap items-center justify-between gap-2"><div><div className="text-sm font-semibold">{p.effectiveMonth} · {p.status}</div><div className="text-xs text-slate-500">{p.evidence} · Recovery cap {p.maxRecoveryPct}% · {p.hash.slice(0,12)}</div></div>{data.canReview&&p.status==='PROPOSED'&&<button className={btnGhost} onClick={()=>choose('policy',p)}>Review decision</button>}{data.canWithdraw&&p.status==='APPROVED'&&<button className={btnGhost} onClick={()=>choose('withdraw',p)}>Withdraw policy</button>}</div>)}</div>
      </Card>
      <Card title="Employee payroll readiness" subtitle="Profile verification is tied to the current salary and bank details. Editing those details requires a new review.">
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-xs text-slate-500"><tr><th className="p-2">Employee</th><th className="p-2">Profile</th><th className="p-2">Bank</th><th className="p-2">Exceptions</th><th/></tr></thead><tbody className="divide-y divide-slate-100">{data.profiles.map((p:any)=><tr key={p.uid}><td className="p-2"><div className="font-semibold">{p.name}</div><div className="text-xs text-slate-500">{p.empId} · {p.department}</div></td><td className="p-2">{p.verified?'Verified':'Pending'}</td><td className="p-2">{p.bankVerified?'Verified':p.bankReady?'Review needed':'Incomplete'}</td><td className="p-2 text-xs text-slate-600">{p.issues.join('; ')||'None'}</td><td className="p-2">{p.canVerify&&p.hash&&<button className={btnGhost} onClick={()=>choose('profile',p)}>Verify</button>}</td></tr>)}</tbody></table></div>
      </Card>
      <Card title="Monthly exceptions" subtitle="Resolve source-data problems before approval. Evidence tasks do not override calculation blockers.">
        {data.exceptions.length?data.exceptions.map((e:string,i:number)=><div className="rounded-lg bg-amber-50 text-amber-900 px-3 py-2 mb-2 text-sm" key={i}>{e}</div>):<p className="text-sm text-slate-500">No exceptions recorded for this run.</p>}
      </Card>
      <ExceptionRegister key={month} month={month} entries={data.exceptionRegister} canCreate={canManage} closed={!!data.run?.closedAt} onChange={load} />
      <Card title="Period closure" subtitle="Record filing, accounting and document references after reconciliation."
        right={data.run?.closedAt ? <span className="text-sm font-medium text-slate-600">Closed</span> : data.canClose && data.run?.status === 'PAID' &&
          <button className={btnPrimary} disabled={busy || data.tasks.some((task: any) => task.status !== 'DONE') || data.exceptionRegister.some((entry: any) => entry.status !== 'RESOLVED')}
            onClick={() => act(() => payrollService.closePeriod(month), 'Payroll period closed.')}>Close period</button>}>

        <div className="divide-y divide-slate-100">{data.tasks.map((t:any)=><div key={t.code} className="py-3 flex flex-wrap justify-between items-center gap-2"><div><div className="font-medium text-sm">{t.title}</div><div className="text-xs text-slate-500">{t.owner} · {t.status}{t.evidence?' · '+t.evidence:''}</div></div>{canManage&&!data.run?.closedAt&&<button className={btnGhost} onClick={()=>choose('task',t)}>{t.status==='DONE'?'Update evidence':'Record evidence'}</button>}</div>)}</div>
      </Card>
      <ParallelPayrollReview key={month} month={month} canManage={canManage} />
      <PayrollDocumentRegister />
      <Card title="Payroll history"><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead className="text-xs text-slate-500"><tr>{['Period','Status','Gross','Net','Employer cost'].map(x=><th className="p-2" key={x}>{x}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{data.trends.map((t:any)=><tr key={t.month}><td className="p-2">{t.month}</td><td className="p-2">{t.closedAt ? 'CLOSED' : t.status}</td><td className="p-2 tabular-nums">{inr(t.totals.gross)}</td><td className="p-2 tabular-nums">{inr(t.totals.net)}</td><td className="p-2 tabular-nums">{inr(t.totals.employerCost)}</td></tr>)}</tbody></table></div></Card>
      <Card title="Recent payroll audit" subtitle="Latest 100 events; stored records are not truncated by this view."><div className="max-h-80 overflow-auto divide-y divide-slate-100">{data.audit.map((a:any)=><div key={a.id} className="py-2 text-xs"><strong>{a.action}</strong> · {a.outcome} · {a.month||'Company'}<div className="text-slate-500">{a.at} · {a.actorUid}</div></div>)}</div></Card>
    </>}
    {review&&<div role="dialog" aria-modal="true" aria-label="Payroll review" className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-4"><div className="w-full max-w-lg rounded-2xl bg-white shadow-xl p-6 space-y-4"><h3 className="font-bold text-lg">{review.kind==='withdraw'?'Withdraw payroll policy':review.kind==='policy'?'Policy decision':review.kind==='profile'?'Employee verification':'Closure evidence'}</h3><p className="text-sm text-slate-600">{review.item.name||review.item.title||review.item.evidence}</p>{review.kind==='withdraw'&&<p className="text-xs text-amber-700">The policy stops applying. Controlled payroll ends, so the approval chain, separation of duties and input freeze can be turned off. Months already approved or closed keep their record. This is logged.</p>}{review.kind==='policy'&&<p className="text-xs text-slate-500">Compare the approved CA policy and setup values before approving fingerprint {review.item.hash}.</p>}<Field label="Evidence / review reason"><textarea className={input} value={reviewNote} onChange={e=>setReviewNote(e.target.value)}/></Field>{review.kind==='profile'&&<label className="flex gap-2 text-sm"><input type="checkbox" checked={bank} disabled={!review.item.bankReady} onChange={e=>setBank(e.target.checked)}/> I independently verified the bank details against authorized evidence.</label>}<div className="flex flex-wrap gap-2 justify-end"><button className={btnGhost} onClick={()=>setReview(null)}>Cancel</button>{review.kind==='withdraw'?<button className={btnPrimary} disabled={busy||!reviewNote.trim()} onClick={()=>act(()=>payrollService.withdrawPolicy({id:review.item.id,note:reviewNote}),'Policy withdrawn.')}>Withdraw policy</button>:review.kind==='policy'?<><button className={btnGhost} disabled={busy||!reviewNote.trim()} onClick={()=>act(()=>payrollService.decidePolicy({id:review.item.id,decision:'REJECTED',expectedHash:review.item.hash,note:reviewNote}),'Policy rejected.')}>Reject</button><button className={btnPrimary} disabled={busy||!reviewNote.trim()} onClick={()=>act(()=>payrollService.decidePolicy({id:review.item.id,decision:'APPROVED',expectedHash:review.item.hash,note:reviewNote}),'Policy approved.')}>Approve</button></>:<button className={btnPrimary} disabled={busy||!reviewNote.trim()} onClick={()=>act(()=>review.kind==='profile'?payrollService.verifyProfile({uid:review.item.uid,expectedHash:review.item.hash,evidence:reviewNote,bankVerified:bank}):payrollService.governanceTask({month,code:review.item.code,status:review.item.status==='DONE'?'OPEN':'DONE',evidence:reviewNote}),'Evidence recorded.')}>Save evidence</button>}</div></div></div>}
  </div>;
};
