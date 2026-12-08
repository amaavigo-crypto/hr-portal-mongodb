/** Persistent management of approved project plans. The LLM is advisory; only validated, explicitly approved actions write Tasks. */
import { createHash } from 'node:crypto';
import { adminDb } from './firebaseAdmin.js';
import { requireActiveTenant,authErrorResponse,type AuthContext } from './authContext.js';
import { hasFeature,serviceHasEnded } from './access.js';
import { loadPeople,companyRequests,notify } from './leaveCore.js';
import { aiJson,aiEnabled } from './openaiHelper.js';
import { replacementOptions,projectSignals,dependencyProblem,managerDay,maxDay,minDay,validDate,overlap,unavailable,movable,openTask,daysBetween,type Row,type CandidateInput } from '../../shared/projectManager.js';
type Result={status:number;json:any};
type Request={method:string;action:string;body?:any;query:Record<string,any>;headers:Record<string,any>};
const db=()=>adminDb(),items=()=>db().collection('hrbpItems');
const stamp=()=>new Date().toISOString(),clean=<T,>(v:T):T=>JSON.parse(JSON.stringify(v));
const canonical=(x:any):any=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const key=(cid:string,kind:string,value:string)=>'pmgr_'+hash([cid,kind,value]).slice(0,44);
const text=(x:unknown,n=300)=>typeof x==='string'?x.trim().slice(0,n):'';
const ok=(extra:Row={}):Result=>({status:200,json:{success:true,...extra}});
const fail=(status:number,error:string):Result=>({status,json:{success:false,error}});
const canManage=(c:AuthContext)=>c.isCompanyAdmin||c.perms.includes('hrbp.manage');
const canAct=(c:AuthContext)=>c.isCompanyAdmin||(c.perms.includes('hrbp.manage')&&c.perms.includes('task.manage'));
const profiles={TECHNOLOGY:{id:'TECHNOLOGY',version:1,name:'Technology delivery manager',instruction:'Specialize in software and technology delivery. Consider integration dependencies, testing, code review, release readiness, technical debt and handover. Never claim access to code repositories or deployment telemetry unless supplied.',tools:['project-state','task-dependencies','availability','verified-skills','capacity','recovery-proposals']}} as const;
const list=async(cid:string,collection:string,kind?:string):Promise<Row[]>=>{let q=db().collection(collection).where('companyId','==',cid);if(kind)q=q.where('kind','==',kind);const s=await q.get();return s.docs.map(d=>({...d.data(),id:d.id}));};
async function get(cid:string,id:string,kind:string){if(!id||id.includes('/'))return null;const s=await items().doc(id).get(),x=s.data();return x&&x.companyId===cid&&x.kind===kind?{...x,id:s.id} as Row:null;}
const settingsId=(cid:string)=>key(cid,'settings','tenant');
const stateId=(cid:string,id:string)=>key(cid,'project',id);
const settings=async(cid:string)=>get(cid,settingsId(cid),'pmgrSettings');
const tenantEnabled=async(cid:string)=>!(await serviceHasEnded(cid))&&await hasFeature(cid,'hrbp')&&await hasFeature(cid,'tasks');
async function context(cid:string){
 const [plans,people,skills,leaves,allocations,tasks,exits,mappings,boards,states,proposals]=await Promise.all([
  list(cid,'hrbpItems','projectPlan'),loadPeople(cid),list(cid,'hrbpItems','skillProfile'),companyRequests(cid),list(cid,'hrbpItems','allocation'),list(cid,'taskItems'),list(cid,'lifecycleExits'),list(cid,'hrbpItems','mapping'),list(cid,'taskProjects'),list(cid,'hrbpItems','pmgrState'),list(cid,'hrbpItems','pmgrProposal')]);
 return {plans:plans.filter(p=>p.status==='APPROVED'),people,skills,leaves,allocations:allocations.filter(a=>plans.some(p=>p.id===a.planId&&p.status==='APPROVED')),tasks,exits,mappings,boards,states,proposals};
}
type Context=Awaited<ReturnType<typeof context>>;
function projectTasks(c:Context,p:Row){return c.tasks.filter(t=>t.projectId===p.approval?.boardId);}
function liveProject(c:Context,p:Row){return !!p.approval?.boardId&&c.boards.some(b=>b.id===p.approval.boardId&&b.status!=='ARCHIVED');}
function projectState(c:Context,p:Row){return c.states.find(x=>x.planId===p.id);}
function planTask(p:Row,t:Row){const map=p.approval?.taskIds||{};const k=Object.keys(map).find(k=>map[k]===t.id);return (p.plan?.tasks||[]).find((x:Row)=>x.key===k);}
function taskFingerprint(t:Row){return hash([t.id,t.projectId,t.assigneeUid,t.status,t.updatedAt,t.startDate,t.dueDate,t.reviewerUid,t.requiresReview,t.kpi,t.evidenceId]);}
function coverage(c:Context,p:Row,day:string){
 const out:Row[]=[];const tasks=projectTasks(c,p);
 if(!liveProject(c,p)||!validDate(p.brief?.endDate)||p.brief.endDate<day)return out;
 for(const seat of p.team||[]){
  if(!seat.uid||!Number.isFinite(seat.allocation)||seat.allocation<=0||seat.allocation>100)continue;
  const role=p.brief?.roles?.[seat.roleIndex];if(!role)continue;
  for(const leave of c.leaves.filter(l=>l.uid===seat.uid&&unavailable(l)&&validDate(l.from)&&validDate(l.to)&&l.to>=day&&l.from<=p.brief.endDate)){
   const from=maxDay(day,leave.from),to=minDay(leave.to,p.brief.endDate);
   if(from>to||daysBetween(from,to)>730)continue;
   const affected=tasks.filter(t=>t.assigneeUid===seat.uid&&openTask(t)&&planTask(p,t)?.assignmentKey===seat.key&&(!validDate(t.startDate)||t.startDate<=to));
   if(!affected.length)continue;
   const eligible=affected.filter(movable);
   const options=replacementOptions(c as CandidateInput,role,seat.uid,from,to,seat.allocation).slice(0,8);
   const chosen=options.find(x=>x.feasible&&eligible.every(t=>t.reviewerUid!==x.uid));
   // Future or provisional absence is a planning signal, not permission to change a live assignment.
   const executable=!!chosen&&eligible.length>0&&leave.status==='APPROVED'&&leave.from<=day;
   const signature=hash([p.id,seat.key,leave.id,leave.from,leave.to,leave.status,eligible.map(taskFingerprint).sort(),chosen?.uid,seat.allocation,executable,options.map(x=>[x.uid,x.feasible,x.free,x.existingTasks,x.reasons])]);
   out.push({signature,planId:p.id,kind:'COVERAGE',seatKey:seat.key,leaveId:leave.id,from,to,absentUid:seat.uid,absentName:seat.name||'',role:role.title,pct:seat.allocation,taskIds:eligible.map(t=>t.id),taskFingerprints:eligible.map(taskFingerprint),affectedCount:affected.length,excludedCount:affected.length-eligible.length,options,selectedUid:chosen?.uid||'',selectedName:chosen?.name||'',executable,reason:executable?'Verified skills and spare capacity; no overlapping open tasks.':'No safe automatic coverage action; review candidates and workload manually.'});
  }
 }
 return out;
}
function signals(c:Context,p:Row,day:string){
 const s=projectState(c,p),tasks=projectTasks(c,p);
 const stat=projectSignals(tasks,s?.dependencies||[],day,p.brief?.endDate||day);
 const absenceCount=tasks.filter(t=>openTask(t)&&c.leaves.some(l=>l.uid===t.assigneeUid&&unavailable(l)&&l.to>=day&&l.from<=(p.brief?.endDate||day)&&(!validDate(t.startDate)||t.startDate<=l.to))).length;
 const missing=(p.plan?.tasks||[]).filter((t:Row)=>!p.approval?.taskIds?.[t.key]||!tasks.some(x=>x.id===p.approval.taskIds[t.key])).length;
 return {...stat,readyToClose:stat.readyToClose&&!missing,missing,absenceCount,health:stat.deadlinePassed?'CRITICAL':stat.overdue.length||stat.blocked.length||stat.rework.length||missing||absenceCount?'AT_RISK':'ON_TRACK'};
}
async function saveProposal(cid:string,p:Row){
 const id=key(cid,'proposal',p.signature),ref=items().doc(id);
 await db().runTransaction(async(tx:any)=>{const s=await tx.get(ref),old=s.data();if(s.exists&&old?.status!=='PENDING'&&old?.status!=='SUPERSEDED')return;if(old?.status==='PENDING'&&old.from===p.from&&old.to===p.to)return;tx.set(ref,clean({...p,id,companyId:cid,kind:'pmgrProposal',actionType:p.kind,status:'PENDING',createdAt:old?.createdAt||stamp(),updatedAt:stamp()}));});
}
async function reconcileReturn(cid:string,c:Context,day:string){
 for(const p of c.proposals.filter(x=>x.actionType==='COVERAGE'&&x.status==='APPLIED'&&x.to<day)){
  const plan=c.plans.find(x=>x.id===p.planId),state=plan&&projectState(c,plan);
  if(!plan||state?.closed)continue;
  const remaining=c.tasks.filter(t=>p.taskIds.includes(t.id)&&t.assigneeUid===p.selectedUid&&openTask(t));
  const eligible=remaining.filter(t=>t.status==='TODO'&&movable(t));
  if(!remaining.length){await items().doc(p.id).update({status:'COMPLETED',updatedAt:stamp()});continue;}
  const person=c.people.find(x=>x.uid===p.absentUid&&x.active);
  const clear=!!person&&c.allocations.some(a=>a.planId===p.planId&&a.uid===p.absentUid&&a.status==='ACTIVE'&&a.from<=day&&a.to>=day)&&!c.leaves.some(l=>l.uid===p.absentUid&&unavailable(l)&&l.from<=day&&l.to>=day);
  const signature=hash(['return',p.id,eligible.map(taskFingerprint),remaining.length,clear]);
  await saveProposal(cid,{signature,kind:'RETURN',planId:p.planId,parentId:p.id,from:day,to:day,selectedUid:p.absentUid,selectedName:p.absentName,absentUid:p.selectedUid,absentName:p.selectedName,taskIds:eligible.map(t=>t.id),taskFingerprints:eligible.map(taskFingerprint),affectedCount:remaining.length,excludedCount:remaining.length-eligible.length,executable:clear&&eligible.length>0,reason:'Return untouched tasks after coverage; in-progress or review work needs a human handover.',options:[]});
 }
}
export async function reviewProjects(cid:string,day=managerDay(),force=false){
 const cfg=await settings(cid);if(!cfg?.enabled||cfg.profile!=='TECHNOLOGY'||!(await tenantEnabled(cid)))return {reviewed:0,proposed:0};
 // A time-bounded lease prevents concurrent workers from charging the model for the same run.
 const lock=items().doc(key(cid,'lease','review')),token=hash([stamp(),Math.random()]);
 const claimed=await db().runTransaction(async(tx:any)=>{const s=await tx.get(lock),x=s.data();if(x?.until>Date.now())return false;tx.set(lock,{id:lock.id,companyId:cid,kind:'pmgrLease',token,until:Date.now()+180000});return true;});
 if(!claimed)return {reviewed:0,proposed:0,busy:true};
 let reviewed=0,proposed=0;
 try{
  const c=await context(cid);
  for(const p of c.plans){
   const prev=projectState(c,p);if(prev?.closed||prev?.paused||!liveProject(c,p))continue;
   const risks=signals(c,p,day),covers=coverage(c,p,day);
   for(const v of covers){await saveProposal(cid,v);proposed++;}
   const current=new Set(covers.map(v=>v.signature));
   for(const stale of c.proposals.filter(x=>x.planId===p.id&&x.actionType==='COVERAGE'&&x.status==='PENDING'&&!current.has(x.signature))){const ref=items().doc(stale.id);await db().runTransaction(async(tx:any)=>{const s=await tx.get(ref);if(s.data()?.status==='PENDING')tx.update(ref,{status:'SUPERSEDED',updatedAt:stamp(),reason:'Project or resource state changed.'});});}
   if(risks.readyToClose){const taskIds=projectTasks(c,p).map(t=>t.id);await saveProposal(cid,{signature:hash(['closure',p.id,taskIds.sort()]),kind:'CLOSE',planId:p.id,taskIds,executable:true,reason:'All recorded tasks are complete. Confirm deliverables and client acceptance before closing.',options:[]});}
   const facts={health:risks.health,total:risks.total,done:risks.done,overdue:risks.overdue.length,blocked:risks.blocked.length,rework:risks.rework.length,missing:risks.missing,deadlinePassed:risks.deadlinePassed,coverage:covers.map(v=>({affected:v.affectedCount,feasible:v.executable,options:v.options.length})),recentDecisions:c.proposals.filter(v=>v.planId===p.id&&v.status!=='PENDING').slice(-10).map(v=>({type:v.actionType,status:v.status}))};
   const digest=hash(facts),changed=prev?.digest!==digest,firstToday=prev?.reviewDay!==day;
   if(!changed&&!firstToday&&!force)continue;
   let briefing=prev?.briefing||'',source=prev?.source||'RULES';
   if(changed||firstToday){
    briefing='Review overdue work, dependencies and resource exceptions. '+(risks.readyToClose?'All tasks are complete; verify acceptance.':'Keep the approved baseline and resolve the listed exceptions.');
    source='RULES';
    // Model sees only aggregate delivery facts: no employee identities, leave reasons, salary, or task descriptions.
    if(aiEnabled()&&(risks.health!=='ON_TRACK'||covers.length||risks.readyToClose)){
     const a=await aiJson({cid,feature:'project-manager-technology',system:profiles.TECHNOLOGY.instruction+' You are advisory only. Use supplied aggregate facts; no invented dates, people, costs or actions. Return JSON {"briefing":"short practical next steps"}.',user:JSON.stringify(facts),cacheKey:'v1:'+digest,maxTokens:350,timeoutMs:25000});
     const v=text(a.data?.briefing,1500);if(v){briefing=v;source='AI';}
    }
   }
   const id=stateId(cid,p.id),ref=items().doc(id),dailyId=key(cid,'daily',p.id+'|'+day),dailyRef=items().doc(dailyId);
   await db().runTransaction(async(tx:any)=>{const current=await tx.get(ref),daily=await tx.get(dailyRef),v=current.data();if(v?.closed||v?.paused)return;const next={...v,id,companyId:cid,kind:'pmgrState',planId:p.id,profile:'TECHNOLOGY',profileVersion:1,reviewDay:day,digest,risks,briefing,source,updatedAt:stamp()};tx.set(ref,clean(next));if(!daily.exists)tx.set(dailyRef,clean({id:dailyId,companyId:cid,kind:'pmgrDaily',planId:p.id,day,risks,briefing,source,createdAt:stamp()}));});
   reviewed++;
  }
  await reconcileReturn(cid,c,day);
  return {reviewed,proposed};
 }finally{await db().runTransaction(async(tx:any)=>{const s=await tx.get(lock);if(s.data()?.token===token)tx.update(lock,{until:0});}).catch(()=>undefined);}
}
let sweeping=false;
export async function sweepProjectManagers(){
 if(sweeping)return;sweeping=true;
 try{const s=await items().where('kind','==','pmgrSettings').get();for(const d of s.docs){const x=d.data();if(!x?.enabled||!x.companyId)continue;try{const co=await db().collection('companies').doc(x.companyId).get();if(co.data()?.status==='ACTIVE')await reviewProjects(x.companyId);}catch{console.warn('[project-manager] tenant review failed');}}}finally{sweeping=false;}
}
async function decide(ctx:AuthContext,b:Row):Promise<Result>{
 const cid=ctx.companyId!,id=text(b.id,120),p=await get(cid,id,'pmgrProposal');
 if(!p||p.status!=='PENDING')return fail(409,'Proposal is no longer pending.');
 if(!canAct(ctx))return fail(403,'Task management and HRBP management permissions required.');
 const cfg=await settings(cid);if(!cfg?.enabled)return fail(409,'Enable the agent first.');
 if(b.decision==='REJECT'){const reason=text(b.reason,500);if(!reason)return fail(400,'Enter a rejection reason.');return db().runTransaction(async(tx:any)=>{const ref=items().doc(id),s=await tx.get(ref);if(s.data()?.status!=='PENDING')return fail(409,'Proposal changed.');tx.update(ref,{status:'REJECTED',reason,decidedBy:ctx.uid,updatedAt:stamp()});return ok();});}
 if(b.decision!=='APPROVE'||!p.executable)return fail(400,'This proposal cannot be executed; review the workload manually.');
 const col=items(),guard=col.doc(key(cid,'guard','portfolio')),guardBefore=await guard.get();
 const c=await context(cid),plan=c.plans.find(x=>x.id===p.planId),state=plan&&projectState(c,plan),day=managerDay();
 if(!plan||!liveProject(c,plan)||state?.closed||state?.paused)return fail(409,'Project is not active.');
 const taskRows=projectTasks(c,plan);
 const ts=taskRows.filter(t=>p.taskIds?.includes(t.id));
 if(p.actionType==='COVERAGE'){
  const fresh=coverage(c,plan,day).find(v=>v.signature===p.signature&&v.executable&&v.selectedUid===p.selectedUid);
  if(!fresh||fresh.from!==p.from||fresh.to!==p.to)return fail(409,'Availability, workload or task state changed. Run a new review.');
 }else if(p.actionType==='RETURN'){
  if(!c.people.some(x=>x.uid===p.selectedUid&&x.active)||!c.allocations.some(a=>a.planId===p.planId&&a.uid===p.selectedUid&&a.status==='ACTIVE'&&a.from<=day&&a.to>=day)||c.leaves.some(l=>l.uid===p.selectedUid&&unavailable(l)&&l.from<=day&&l.to>=day)||ts.some(t=>t.status!=='TODO'||!movable(t)||t.assigneeUid!==p.absentUid))return fail(409,'Return is no longer safe; review manually.');
 }else if(p.actionType==='CLOSE'){
  if(b.accepted!==true||!signals(c,plan,day).readyToClose)return fail(409,'Confirm client acceptance and completion of all recorded deliverables.');
 }else return fail(400,'Unknown action.');
 if(p.actionType!=='CLOSE'&&(!p.taskIds?.length||ts.length!==p.taskIds.length||ts.some(t=>!p.taskFingerprints.includes(taskFingerprint(t))||t.reviewerUid===p.selectedUid||!movable(t))))return fail(409,'Task state changed.');
 const nextName=c.people.find(x=>x.uid===p.selectedUid)?.name||'';
 const result=await (db() as any).runTransaction(async(tx:any)=>{
  const reqRef=col.doc(id),planRef=col.doc(plan.id),stateRef=col.doc(stateId(cid,plan.id));
  const [req,pl,st,lock,config,board]=await Promise.all([tx.get(reqRef),tx.get(planRef),tx.get(stateRef),tx.get(guard),tx.get(col.doc(settingsId(cid))),tx.get(db().collection('taskProjects').doc(plan.approval.boardId))]);
  if(!board.exists||board.data()?.companyId!==cid||board.data()?.status==='ARCHIVED'||config.data()?.enabled!==true||req.data()?.status!=='PENDING'||req.data()?.companyId!==cid||pl.data()?.status!=='APPROVED'||pl.data()?.companyId!==cid||hash({...pl.data(),id:pl.id})!==hash(plan)||st.data()?.closed||st.data()?.paused||hash(lock.data()||null)!==hash(guardBefore.data()||null))return fail(409,'Concurrent project change. Review again.');
  const refs=ts.map(t=>db().collection('taskItems').doc(t.id)),snaps=await Promise.all(refs.map(ref=>tx.get(ref)));
  if(snaps.some((s:any,i:number)=>!s.exists||s.data()?.companyId!==cid||s.data()?.projectId!==plan.approval.boardId||taskFingerprint({...s.data(),id:s.id})!==taskFingerprint(ts[i])))return fail(409,'Task changed while approving.');
  // Check all known booking, leave and skill rows for the chosen employee in the transaction.
  const checks=[...c.tasks.filter(t=>t.assigneeUid===p.selectedUid&&!ts.some(x=>x.id===t.id)).map(t=>({ref:db().collection('taskItems').doc(t.id),row:t})),...c.allocations.filter(a=>a.uid===p.selectedUid).map(a=>({ref:col.doc(a.id),row:a})),...c.exits.filter(a=>a.uid===p.selectedUid).map(a=>({ref:db().collection('lifecycleExits').doc(a.id),row:a})),...c.leaves.filter(a=>a.uid===p.selectedUid||a.id===p.leaveId).map(a=>({ref:db().collection('leaveRequests').doc(a.id),row:a})),...c.skills.filter(a=>a.uid===p.selectedUid).map(a=>({ref:col.doc(a.id),row:a})),...c.mappings.filter(a=>a.employeeUid===p.selectedUid).map(a=>({ref:col.doc(a.id),row:a}))];
  const selected=c.people.find(x=>x.uid===p.selectedUid),employee=selected?await tx.get(db().collection('employees').doc(selected.docId)):null;
  if(selected&&(!employee?.exists||employee.data()?.companyId!==cid||employee.data()?.active===false))return fail(409,'Replacement employment state changed.');
  const checked=await Promise.all(checks.map(x=>tx.get(x.ref)));
  if(checked.some((s:any,i:number)=>!s.exists||hash({...s.data(),id:s.id})!==hash(checks[i].row)))return fail(409,'Resource information changed.');
  const release=p.actionType==='CLOSE'?c.allocations.filter(a=>a.planId===plan.id&&a.status==='ACTIVE'):[];
  const releaseSnaps=await Promise.all(release.map(a=>tx.get(col.doc(a.id))));
  if(releaseSnaps.some((s:any,i:number)=>hash({...s.data(),id:s.id})!==hash(release[i])))return fail(409,'Booking changed.');
  if(p.actionType==='COVERAGE'){
   const aid=key(cid,'coverage-allocation',id);
   tx.set(col.doc(aid),clean({id:aid,companyId:cid,kind:'allocation',planId:plan.id,planName:plan.name,uid:p.selectedUid,name:nextName,role:p.role,pct:p.pct,from:p.from,to:p.to,status:'ACTIVE',createdAt:stamp(),coverageProposalId:id}));
  }
  if(p.actionType==='CLOSE'){
   for(const a of release)tx.update(col.doc(a.id),{status:'ENDED',endedAt:stamp()});
   tx.set(stateRef,clean({...st.data(),id:stateRef.id,companyId:cid,kind:'pmgrState',planId:plan.id,closed:true,closedAt:stamp(),closedBy:ctx.uid}));
  }else for(let i=0;i<ts.length;i++){
   const t=ts[i],log=db().collection('taskLog').doc(key(cid,'task-log',id+'|'+t.id));
   tx.update(refs[i],{assigneeUid:p.selectedUid,assigneeName:nextName,updatedAt:stamp()});
   tx.set(log,{id:log.id,companyId:cid,taskId:t.id,kind:'ACTIVITY',action:'AI_MANAGER_APPROVED',detail:'Approved temporary project reassignment.',byUid:ctx.uid,byName:'Project manager approval',at:stamp()});
  }
  tx.update(reqRef,{status:'APPLIED',decidedBy:ctx.uid,decidedAt:stamp(),updatedAt:stamp()});
  tx.set(guard,{id:guard.id,companyId:cid,kind:'pmgrGuard',version:id,updatedAt:stamp()});return ok();
 },{requireAtomic:true});
 if(result.status===200&&p.selectedUid){const to=c.people.find(x=>x.uid===p.selectedUid)?.email;if(to)await notify(cid,[to],'Project assignment updated','An approved project-management change assigned work to you. Open Tasks to review the assignment.').catch(()=>undefined);}
 return result;
}
async function view(cid:string,ctx:AuthContext){
 const [cfg,c,daily]=await Promise.all([settings(cid),context(cid),list(cid,'hrbpItems','pmgrDaily')]);
 return ok({enabled:!!cfg?.enabled,profile:{id:profiles.TECHNOLOGY.id,name:profiles.TECHNOLOGY.name,version:profiles.TECHNOLOGY.version,tools:profiles.TECHNOLOGY.tools},canConfigure:ctx.isCompanyAdmin,canAct:canAct(ctx),aiEnabled:aiEnabled(),projects:c.plans.map(p=>({id:p.id,name:p.name,startDate:p.brief?.startDate,endDate:p.brief?.endDate,live:liveProject(c,p),state:projectState(c,p)||null,risks:signals(c,p,managerDay()),tasks:projectTasks(c,p).map(t=>({id:t.id,title:t.title,status:t.status,assigneeName:t.assigneeName,startDate:t.startDate,dueDate:t.dueDate}))})),proposals:c.proposals.filter(v=>v.status!=='PENDING'||c.plans.some(p=>p.id===v.planId&&liveProject(c,p)&&!projectState(c,p)?.closed)).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,200),daily:daily.sort((a,b)=>String(b.day).localeCompare(String(a.day))).slice(0,100)});
}
export async function routeProjectManager(r:Request):Promise<Result|null>{
 if(!['manager-view','manager-configure','manager-review','manager-decide','manager-project-settings'].includes(r.action))return null;
 try{
  const ctx=await requireActiveTenant(r.headers),cid=ctx.companyId;if(!cid||!canManage(ctx))return fail(403,'HRBP management permission required.');
  if(!(await tenantEnabled(cid)))return fail(403,'HRBP and Tasks features are required.');
  const b=r.body&&typeof r.body==='object'?r.body:{};
  if(r.action==='manager-view')return r.method==='GET'?await view(cid,ctx):fail(405,'Method not allowed.');
  if(r.method!=='POST')return fail(405,'Method not allowed.');
  if(r.action==='manager-configure'){
   if(!ctx.isCompanyAdmin)return fail(403,'Company admin required.');
   if(b.profile!=='TECHNOLOGY'||typeof b.enabled!=='boolean')return fail(400,'Only the Technology agent is available.');
   const id=settingsId(cid);await items().doc(id).set({id,companyId:cid,kind:'pmgrSettings',profile:'TECHNOLOGY',profileVersion:1,enabled:b.enabled,updatedBy:ctx.uid,updatedAt:stamp()});return ok();
  }
  if(r.action==='manager-review')return ok({result:await reviewProjects(cid,managerDay(),true)});
  if(r.action==='manager-decide')return await decide(ctx,b);
  if(r.action==='manager-project-settings'){
   if(!canAct(ctx))return fail(403,'Task management permission required.');
   const p=await get(cid,text(b.planId,120),'projectPlan');if(!p||p.status!=='APPROVED')return fail(404,'Approved project not found.');
   const c=await context(cid);if(!liveProject(c,p))return fail(409,'Active project board required.');
   const edges=Array.isArray(b.dependencies)?b.dependencies.slice(0,300).map((e:any)=>({taskId:text(e?.taskId,120),dependsOn:text(e?.dependsOn,120)})):[];
   const problem=dependencyProblem(edges,projectTasks(c,p).map(t=>t.id));if(problem)return fail(400,problem);
   const id=stateId(cid,p.id),ref=items().doc(id);
   return db().runTransaction(async(tx:any)=>{const s=await tx.get(ref),x=s.data();if(x?.closed)return fail(409,'Project is closed.');tx.set(ref,clean({...x,id,companyId:cid,kind:'pmgrState',planId:p.id,dependencies:edges,paused:b.paused===true,updatedBy:ctx.uid,updatedAt:stamp()}));return ok();});
  }
  return fail(404,'Unknown action.');
 }catch(e){const known=authErrorResponse(e);if(known)return known;console.warn('[project-manager] action failed');return fail(500,'Project manager could not complete this action. Verify database transaction support and retry.');}
}
