import { cleanSkills, skillFit, type BriefRole } from './projectPlanner.js';

export type Row = Record<string, any>;
export const DAY = 86400000;
export const managerDay = () => new Date(Date.now()+19800000).toISOString().slice(0,10);
export const overlap = (a:string,b:string,c:string,d:string) => a<=d&&c<=b;
export const validDate = (x:unknown): x is string => typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
export const openTask = (t:Row) => ['TODO','IN_PROGRESS','REWORK','IN_REVIEW'].includes(t.status);
export const movable = (t:Row) => ['TODO','IN_PROGRESS','REWORK'].includes(t.status)&&!t.kpi&&!t.evidenceId;
export const unavailable = (l:Row) => ['APPROVED','CANCEL_REQUESTED'].includes(l.status)||(l.emergency===true&&['PENDING','INFO_REQUESTED'].includes(l.status));
export const maxDay = (a:string,b:string) => a>b?a:b;
export const minDay = (a:string,b:string) => a<b?a:b;
export const daysBetween = (a:string,b:string) => Math.floor((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/DAY)+1;
export const dates = (from:string,to:string) => Array.from({length:Math.max(0,Math.min(730,daysBetween(from,to)))},(_,i)=>new Date(Date.parse(from+'T00:00:00Z')+i*DAY).toISOString().slice(0,10));
export interface CandidateOption { uid:string;name:string;fit:number;free:number;existingTasks:number;otherBoards:number;matched:string[];feasible:boolean;reasons:string[] }
export interface CandidateInput { people:Row[];skills:Row[];leaves:Row[];allocations:Row[];tasks:Row[];exits:Row[];mappings:Row[] }
export function replacementOptions(input:CandidateInput, role:Pick<BriefRole,'title'|'skills'>, absentUid:string, from:string,to:string,pct:number):CandidateOption[]{
 if(!validDate(from)||!validDate(to)||from>to||daysBetween(from,to)>730||!Number.isFinite(pct)||pct<=0||pct>100)return [];
 const days=dates(from,to);
 return input.people.filter(p=>p.active&&p.uid!==absentUid).map(p=>{
  const profile=input.skills.find(x=>x.uid===p.uid&&x.status==='CONFIRMED');
  const s=skillFit(role,{title:p.title,skills:cleanSkills(profile?.skills||[]),source:'confirmed'});
  const bookings=input.allocations.filter(a=>a.uid===p.uid&&a.status==='ACTIVE'&&validDate(a.from)&&validDate(a.to));
  const manual=input.mappings.find(m=>m.employeeUid===p.uid);
  // Count manual commitments too, even when payroll treats planner as authoritative.
  // This is conservative; it avoids overbooking when the sources are not reconciled.
  const busy=Math.max(0,...days.map(d=>bookings.filter(a=>a.from<=d&&a.to>=d).reduce((n,a)=>n+Number(a.pct||0),0)+(manual?.clientAllocation||[]).filter((a:Row)=>(!a.from||a.from<=d)&&(!a.to||a.to>=d)).reduce((n:number,a:Row)=>n+Number(a.percent||0),0)));
  const tasks=input.tasks.filter(t=>t.assigneeUid===p.uid&&openTask(t)&&(!validDate(t.startDate)||t.startDate<=to));
  const reasons:string[]=[];
  if(!profile||!role.skills.length||s.missing.length||s.fit<60)reasons.push('Required skills not sufficiently verified');
  if(input.leaves.some(l=>l.uid===p.uid&&unavailable(l)&&overlap(from,to,l.from,l.to)))reasons.push('Unavailable during coverage');
  if(input.exits.some(e=>e.uid===p.uid&&['APPROVED','COMPLETED','MANAGER_APPROVED'].includes(e.status)&&e.lastWorkingDay&&e.lastWorkingDay<=to)||manual?.employmentStatus==='EXITED')reasons.push('Employment availability needs review');
  if(!Number.isFinite(busy)||busy+pct>100)reasons.push('Insufficient uncommitted allocation');
  if(tasks.length)reasons.push('Existing overlapping or undated open tasks require workload review');
  return {uid:p.uid,name:p.name,fit:s.fit,free:Number.isFinite(busy)?Math.max(0,100-busy):0,existingTasks:tasks.length,otherBoards:new Set(tasks.map(t=>t.projectId||'unassigned')).size,matched:s.matched,feasible:!reasons.length,reasons};
 }).sort((a,b)=>Number(b.feasible)-Number(a.feasible)||b.fit-a.fit||b.free-a.free||a.name.localeCompare(b.name));
}
export function dependencyProblem(edges:{taskId:string;dependsOn:string}[],ids:string[]):string{
 const known=new Set(ids),graph=new Map<string,string[]>();
 for(const e of edges){if(!known.has(e.taskId)||!known.has(e.dependsOn)||e.taskId===e.dependsOn)return 'Dependencies must link two different tasks on this project.';graph.set(e.taskId,[...(graph.get(e.taskId)||[]),e.dependsOn]);}
 const done=new Set<string>(),path=new Set<string>();
 function cycle(id:string):boolean{if(path.has(id))return true;if(done.has(id))return false;path.add(id);if((graph.get(id)||[]).some(cycle))return true;path.delete(id);done.add(id);return false;}
 return ids.some(cycle)?'Circular task dependencies are not allowed.':'';
}
export function projectSignals(tasks:Row[],edges:{taskId:string;dependsOn:string}[],day:string,end:string){
 const by=new Map(tasks.map(t=>[t.id,t]));
 const open=tasks.filter(openTask),overdue=open.filter(t=>validDate(t.dueDate)&&t.dueDate<day);
 const blocked=edges.filter(e=>by.has(e.taskId)&&openTask(by.get(e.taskId)!)&&by.get(e.dependsOn)?.status!=='DONE').map(e=>({taskId:e.taskId,dependsOn:e.dependsOn}));
 return {total:tasks.length,done:tasks.filter(t=>t.status==='DONE').length,overdue:overdue.map(t=>t.id),blocked,rework:open.filter(t=>t.status==='REWORK'||Number(t.reworkCount||0)>1).map(t=>t.id),deadlinePassed:day>end&&open.length>0,readyToClose:tasks.length>0&&!open.length&&tasks.every(t=>t.status==='DONE')};
}
