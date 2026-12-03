/** Controlled payroll attendance allocation. Fixed-30 uses 30/N units per actual calendar date.
 * This convention must be reviewed with the company's policy; legacy payroll retains its original calculation.
 */
import { addDays,isIsoDate } from './leaveEngine.js';
import { r2 } from './payrollEngine.js';
export interface AttendanceDay { date:string; status:string }
export interface DatedOverride { lopDelta:number; note:string; date?:string; updatedByUid?:string; updatedAt?:string }
export type AttendanceOverrides = DatedOverride | DatedOverride[];
export const overrideList = (value?:AttendanceOverrides):DatedOverride[] => !value?[]:Array.isArray(value)?value:[value];
export function updateDatedOverrides(value:AttendanceOverrides|undefined, entry:DatedOverride):DatedOverride[] {
  if(!entry.date||!isIsoDate(entry.date)) throw new Error('A valid adjustment date is required.');
  const existing=overrideList(value);
  if(existing.some(x=>!x.date&&x.lopDelta)) throw new Error('Remove the legacy undated adjustment before adding dated entries.');
  const next=existing.filter(x=>x.date!==entry.date);
  if(entry.lopDelta!==0) next.push(entry);
  return next.sort((a,b)=>(a.date||'').localeCompare(b.date||''));
}
export function allocateAttendance(i:{from:string;to:string;join:string;exit?:string;payDays:number;days:AttendanceDay[];unpaid:Record<string,number>;attendance:boolean;lateEvery:number;override?:AttendanceOverrides}) {
  const errors:string[]=[];
  const dates:string[]=[];
  for(let d=i.from;d<=i.to;d=addDays(d,1)) dates.push(d);
  const by=new Map(i.days.map(d=>[d.date,d.status]));
  const payableByDate:Record<string,number>={};
  const unit=i.payDays/dates.length;
  let preJoinDays=0,postExitDays=0,absent=0,halfDay=0,unpaidLeave=0,late=0,manual=0,incomplete=0,marks=0;
  if(!isIsoDate(i.join)) errors.push('Joining date is missing.');
  if(i.exit && (!isIsoDate(i.exit)||i.exit<i.join)) errors.push('Invalid last working day.');
  const adjustments=new Map<string,DatedOverride>();
  for(const o of overrideList(i.override)) {
    if(!o.lopDelta) continue;
    if(!o.date||!isIsoDate(o.date)||o.date<i.from||o.date>i.to){errors.push('Manual attendance adjustment needs a date in this period.');continue;}
    if(o.date<i.join||(i.exit&&o.date>i.exit)){errors.push(o.date+': override date is outside employment.');continue;}
    if(adjustments.has(o.date)){errors.push(o.date+': duplicate adjustment date.');continue;}
    if(!Number.isFinite(o.lopDelta)||Math.abs(o.lopDelta)>1||!o.note?.trim()){errors.push(o.date+': invalid adjustment or missing reason.');continue;}
    adjustments.set(o.date,o);
  }
  for(const d of dates){
    let loss=0;
    if(d<i.join){preJoinDays+=unit;payableByDate[d]=0;continue;}
    if(i.exit&&d>i.exit){postExitDays+=unit;payableByDate[d]=0;continue;}
    const status=by.get(d);
    if(!status||status==='NOT_EMPLOYED')errors.push(d+': missing employment attendance record.');
    if(status==='INCOMPLETE')incomplete++;
    const raw=i.unpaid[d]||0;
    if(!Number.isFinite(raw)||raw<0||raw>1)errors.push(d+': conflicting unpaid leave records.');
    const u=Math.max(0,Math.min(1,raw));
    unpaidLeave+=u*unit;loss+=u;
    if(i.attendance){
      const a=status==='ABSENT'?Math.max(0,1-loss):0;
      const h=status==='HALF_DAY'?Math.min(0.5,1-loss):0;
      absent+=a*unit;halfDay+=h*unit;loss+=a+h;
      if(status==='LATE'&&i.lateEvery>0&&++marks%i.lateEvery===0){const x=Math.min(0.5,1-loss);late+=x*unit;loss+=x;}
    }
    const adjustment=adjustments.get(d);
    if(adjustment){
      const delta=adjustment.lopDelta;
      if(!Number.isFinite(delta)||loss+delta<0||loss+delta>1)errors.push(d+': override exceeds available payable/loss units.');
      else{loss+=delta;manual+=delta*unit;}
    }
    payableByDate[d]=(1-loss)*unit;
  }
  const paidDays=r2(Object.values(payableByDate).reduce((a,b)=>a+b,0));
  return {payableByDate,paidDays,preJoinDays:r2(preJoinDays),postExitDays:r2(postExitDays),lopDays:r2(absent+halfDay+unpaidLeave+late+manual),lop:{absent:r2(absent),halfDay:r2(halfDay),unpaidLeave:r2(unpaidLeave),late:r2(late),manual:r2(manual),corrections:0},incomplete,errors};
}
