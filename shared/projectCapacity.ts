import { dates,validDate,daysBetween,openTask,dependencyProblem,unavailable,type Row } from './projectManager.js';
export interface CapacityProject {id:string; name:string; deadline:string; tasks:Row[]; edges:{taskId:string;dependsOn:string}[]; remaining:Record<string,number>}
export interface CapacityInput {projects:CapacityProject[]; allocations:Row[]; people:Row[]; leaves:Row[]; exits:Row[]; mappings:Row[]; otherTasks:Row[]; day:string; horizon:string}
export interface Transfer {uid:string;fromProject:string;toProject:string;from:string;to:string;pct:number}
const round=(n:number)=>Math.round(n*100)/100;
/** Conservative weekday, fractional-effort scheduling heuristic. No reassignment or parallel work by one person beyond their booked capacity. */
export function capacitySchedule(input:CapacityInput,transfer?:Transfer){
 const {projects,day,horizon}=input;
 const invalid=(reason:string)=>({known:false as const,reason,projects:[] as any[]});
 if(!validDate(day)||!validDate(horizon)||day>horizon||daysBetween(day,horizon)>180)return invalid('Choose a horizon of up to 180 calendar days.');
 if(projects.length>40||projects.reduce((n,p)=>n+p.tasks.length,0)>800)return invalid('Portfolio exceeds simulation limits; split into smaller planning groups.');
 const active=new Set(input.people.filter(p=>p.active).map(p=>p.uid));
 const ids=new Set(projects.map(p=>p.id));
 const book=input.allocations.filter(a=>a.status==='ACTIVE');
 const booked=(uid:string,pid:string,d:string)=>book.filter(a=>a.uid===uid&&a.planId===pid&&a.from<=d&&a.to>=d).reduce((n,a)=>n+Number(a.pct||0),0);
 const committed=(uid:string,d:string)=>book.filter(a=>a.uid===uid&&a.from<=d&&a.to>=d).reduce((n,a)=>n+Number(a.pct||0),0)+(input.mappings.find(m=>m.employeeUid===uid)?.clientAllocation||[]).filter((a:Row)=>(!a.from||a.from<=d)&&(!a.to||a.to>=d)).reduce((n:number,a:Row)=>n+Number(a.percent||0),0);
 if(transfer){
  const t=transfer;
  if(!active.has(t.uid)||!ids.has(t.fromProject)||!ids.has(t.toProject)||t.fromProject===t.toProject||!validDate(t.from)||!validDate(t.to)||t.from<day||t.from>t.to||t.to>horizon||!Number.isFinite(t.pct)||t.pct<=0||t.pct>100)return invalid('Invalid temporary allocation transfer.');
  if(dates(t.from,t.to).some(d=>booked(t.uid,t.fromProject,d)<t.pct||!Number.isFinite(committed(t.uid,d))||committed(t.uid,d)>100))return invalid('Source booking is insufficient or total commitments exceed capacity during the selected dates.');
 }
 const work=projects.flatMap(p=>p.tasks.filter(openTask).map(t=>({p,t,key:p.id+'|'+t.id,effort:Number(p.remaining[t.id]),left:Number(p.remaining[t.id]),finish:'',start:''})));
 if(new Set(work.map(w=>w.key)).size!==work.length)return invalid('Duplicate task identifiers.');
 const bad=projects.filter(p=>!!dependencyProblem(p.edges,p.tasks.map(t=>t.id))||p.tasks.some(t=>!openTask(t)&&t.status!=='DONE'));
 const unknown=work.filter(w=>!Number.isFinite(w.effort)||w.effort<=0||w.effort>365||!active.has(w.t.assigneeUid));
 if(bad.length||unknown.length)return invalid('Provide valid dependencies, active task owners and remaining effort for every unfinished task in the portfolio.');
 const byKey=new Map(work.map(w=>[w.key,w]));
 const available=(uid:string,pid:string,d:string)=>{
  if(!active.has(uid)||input.leaves.some(l=>l.uid===uid&&unavailable(l)&&l.from<=d&&l.to>=d)||input.exits.some(e=>e.uid===uid&&['APPROVED','COMPLETED','MANAGER_APPROVED'].includes(e.status)&&e.lastWorkingDay&&e.lastWorkingDay<=d)||input.mappings.some(m=>m.employeeUid===uid&&m.employmentStatus==='EXITED'))return 0;
  // An unmodelled open assignment may consume unrecorded capacity. Do not assume it is free.
  if(input.otherTasks.some(t=>t.assigneeUid===uid&&openTask(t)&&(!validDate(t.startDate)||t.startDate<=d)))return 0;
  const total=committed(uid,d);if(!Number.isFinite(total)||total>100||total<0)return 0;
  let pct=booked(uid,pid,d);
  if(transfer&&uid===transfer.uid&&d>=transfer.from&&d<=transfer.to){if(pid===transfer.fromProject)pct-=transfer.pct;if(pid===transfer.toProject)pct+=transfer.pct;}
  return Math.max(0,Math.min(100,pct))/100;
 };
 // Earliest deadlines first; test two orderings and choose fewer late projects, then fewer unfinished tasks.
 const run=(order:'deadline'|'effort')=>{
  for(const w of work){w.left=w.effort;w.finish='';w.start='';}
  for(const d of dates(day,horizon)){
   if([0,6].includes(new Date(d+'T00:00:00Z').getUTCDay()))continue;
   const used=new Map<string,number>(),personUsed=new Map<string,number>();
   const ready=work.filter(w=>w.left>0.00001&&(!validDate(w.t.startDate)||w.t.startDate<=d)&&w.p.edges.filter(e=>e.taskId===w.t.id).every(e=>{const parent=byKey.get(w.p.id+'|'+e.dependsOn);return !parent||!!parent.finish&&parent.finish<d;}));
   ready.sort((a,b)=>order==='deadline'?String(a.t.dueDate||a.p.deadline).localeCompare(String(b.t.dueDate||b.p.deadline))||b.left-a.left:b.left-a.left||String(a.p.deadline).localeCompare(String(b.p.deadline)));
   for(const w of ready){const uid=w.t.assigneeUid,k=uid+'|'+w.p.id;const cap=Math.min(available(uid,w.p.id,d)-(used.get(k)||0),1-(personUsed.get(uid)||0));const n=Math.min(w.left,Math.max(0,cap));if(n<=0.00001)continue;if(!w.start)w.start=d;w.left-=n;used.set(k,(used.get(k)||0)+n);personUsed.set(uid,(personUsed.get(uid)||0)+n);if(w.left<=0.00001){w.left=0;w.finish=d;}}
  }
  return projects.map(p=>{const ws=work.filter(w=>w.p.id===p.id);const incomplete=ws.filter(w=>!w.finish);const finish=incomplete.length?null:ws.map(w=>w.finish).sort().at(-1)||day;return {id:p.id,name:p.name,deadline:p.deadline,finish,unfinished:incomplete.length,remainingDays:round(incomplete.reduce((n,w)=>n+w.left,0)),late:!finish||finish>p.deadline,tasks:ws.map(w=>({id:w.t.id,start:w.start||null,finish:w.finish||null,remaining:round(w.left)}))};});
 };
 const a=run('deadline'),b=run('effort');
 const score=(rows:typeof a)=>rows.reduce((n,p)=>n+Number(p.late)*100000+p.unfinished*100+p.remainingDays,0);
 const result=score(b)<score(a)?b:a;
 return {known:true as const,projects:result,reason:'Weekday resource-constrained heuristic using recorded bookings, leave and remaining effort. Tasks retain their current owners; no holiday calendar or unrecorded work estimate. Not a guaranteed or globally optimal delivery plan.'};
}
