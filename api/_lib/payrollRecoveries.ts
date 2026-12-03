import { db } from './leaveCore.js';
import { PayrollError, type LineDoc } from './payrollKit.js';
import { r2 } from '../../shared/payrollEngine.js';

/** Read every referenced record before any writes. Reconciliation, not lock, settles recoveries. */
export async function prepareRecoveryWrites(tx:any,cid:string,month:string,lines:Pick<LineDoc, 'uid' | 'line'>[],correctionIds:string[],now:string) {
  const writes:{ref:any;data:any}[]=[];
  const loans=new Map<string,{uid:string;amount:number}>();
  const claims=new Map<string,{uid:string;amount:number}>();
  for(const l of lines){
    for(const x of l.line.loans){
      if(loans.has(x.id)) throw new PayrollError(409,'Duplicate loan recovery in approved payroll.');
      loans.set(x.id,{uid:l.uid,amount:x.amount});
    }
    for(const x of l.line.reimbursements||[]){
      if(claims.has(x.id)) throw new PayrollError(409,'Duplicate claim in approved payroll.');
      claims.set(x.id,{uid:l.uid,amount:x.amount});
    }
  }
  if(loans.size+claims.size+correctionIds.length>395) throw new PayrollError(409,'Reconciliation exceeds atomic transaction capacity.');
  for(const [id,x] of loans){
    const ref=db().collection('payrollLoans').doc(id),s=await tx.get(ref),d=s.data();
    if(!s.exists||d.companyId!==cid||d.uid!==x.uid) throw new PayrollError(409,'Loan recovery record is missing.');
    if((d.appliedMonths||[]).includes(month)) continue;
    if(!Number.isFinite(x.amount)||x.amount<=0||r2(d.balance)<r2(x.amount)) throw new PayrollError(409,'Loan balance changed after approval.');
    const balance=r2(d.balance-x.amount);
    writes.push({ref,data:{...d,balance,active:balance>0&&d.active,appliedMonths:[...(d.appliedMonths||[]),month]}});
  }
  for(const [id,x] of claims){
    const ref=db().collection('payrollClaims').doc(id),s=await tx.get(ref),d=s.data();
    if(!s.exists||d.companyId!==cid||d.uid!==x.uid) throw new PayrollError(409,'Claim record is missing.');
    if(d.status==='PAID'&&d.paidMonth===month) continue;
    if(d.status!=='APPROVED'||r2(d.approvedAmount)!==r2(x.amount)) throw new PayrollError(409,'Claim changed after approval.');
    writes.push({ref,data:{...d,status:'PAID',paidMonth:month}});
  }
  for(const id of new Set(correctionIds)){
    const ref=db().collection('leavePayrollInputs').doc(id),s=await tx.get(ref),d=s.data();
    if(!s.exists||d.companyId!==cid||d.applyMonth!==month) throw new PayrollError(409,'Leave correction changed after approval.');
    if(d.status==='PENDING') writes.push({ref,data:{...d,status:'APPLIED',appliedAt:now}});
  }
  return writes;
}
