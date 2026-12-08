/**
 * HR Business Partner: keeping the people mapping (HRBP-001) in step with what happens to a person.
 *
 * Other modules call these when someone joins, is confirmed or starts an exit. They never throw: the event that
 * triggered them (a confirmation, an onboarding) must not fail because the mapping could not be updated.
 *
 * A "draft" mapping is one the system made for HR to complete: it has the person's manager and employment status,
 * but no business unit, cost centre or HRBP yet. Saving the mapping in People mapping clears the draft flag.
 */
import { createHash } from 'node:crypto';
import { adminDb } from './firebaseAdmin.js';
import { loadPeople, loadProfiles } from './leaveCore.js';

type Status = 'PROBATION' | 'CONFIRMED' | 'NOTICE' | 'CONTRACT' | 'EXITED';

const db = () => adminDb();
const nowIso = () => new Date().toISOString();
const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

async function mappingOf(cid: string, uid: string): Promise<Record<string, any> | null> {
  const s = await db().collection('hrbpItems').where('companyId', '==', cid).where('kind', '==', 'mapping').get();
  return s.docs.map((d: any) => d.data()).find((m: any) => m.employeeUid === uid) || null;
}

/** Makes a draft mapping for this person when they have none. Returns true when one was created. */
export async function ensureDraftMapping(cid: string, uid: string, status: Status): Promise<boolean> {
  try {
    if (await mappingOf(cid, uid)) return false;
    const [people, profiles] = await Promise.all([loadPeople(cid), loadProfiles(cid)]);
    const p = people.find((x) => x.uid === uid);
    if (!p || !p.active) return false;
    const id = cid+'__hrbp_mapping__'+uid;
    const ref=db().collection('hrbpItems').doc(id);
    return await db().runTransaction(async(tx:any)=>{const current=await tx.get(ref);if(current.exists)return false;tx.set(ref,clean({
      id, companyId: cid, kind: 'mapping', employeeUid: p.uid, employeeName: p.name, businessUnit: '', costCentre: '', clientAllocation: [], billable: false,
      hrbpUid: '', hrbpName: '', employmentStatus: status, managerUid: profiles.get(uid)?.managerUid || '', notes: '', draft: true, autoCreated: true,
      createdAt: nowIso(), createdBy: 'System', updatedAt: nowIso(), updatedBy: 'System',
    }));return true;});
  } catch (err) {
    console.error('[HRBP] could not create a draft mapping:', err);
    return false;
  }
}

/** Sets the employment status on the person's mapping, when they have one. */
export async function setMappingStatus(cid: string, uid: string, status: Status, effectiveDate=new Date(Date.now()+5.5*3600000).toISOString().slice(0,10)): Promise<void> {
  try {
    const m = await mappingOf(cid, uid);
    if (m && m.employmentStatus !== status) {const col=db().collection('hrbpItems'),ref=col.doc(m.id),audit=col.doc(),guard=col.doc(cid+'__hrbp_revision');await db().runTransaction(async(tx:any)=>{const s=await tx.get(ref),current=s.data();await tx.get(guard);if(current?.companyId===cid&&current.kind==='mapping'&&current.employeeUid===uid&&current.employmentStatus!==status){const next={...current,employmentStatus:status,updatedAt:nowIso(),updatedBy:'System'};tx.set(ref,clean(next));tx.set(audit,clean({id:audit.id,companyId:cid,kind:'hrbpHistory',recordKind:'mapping',recordId:ref.id,effectiveDate,before:current,after:next,actor:'system',actorName:'Employee lifecycle',createdAt:nowIso()}));tx.set(guard,{id:guard.id,companyId:cid,kind:'hrbpRevision',version:audit.id});}});}
  } catch (err) {
    console.error('[HRBP] could not update the mapping status:', err);
  }
}


/** Reconcile authoritative completed HR actions. No AI and no change to employee access.
 * A completed exit releases a filled position, but never closes the budgeted slot.
 * A future last working date is not released early. Promotions are flagged for human review.
 */
export async function reconcileHrbp(cid:string):Promise<{confirmed:number;released:number;failed:number}>{
 const col=db().collection('hrbpItems'),t=new Date(Date.now()+5.5*3600000).toISOString().slice(0,10);
 const [prob,exits,positions,people,promotions]=await Promise.all([
  col.where('companyId','==',cid).where('kind','==','prob').get(),
  db().collection('lifecycleExits').where('companyId','==',cid).get(),
  col.where('companyId','==',cid).where('kind','==','position').get(),loadPeople(cid),col.where('companyId','==',cid).where('kind','==','promo').get()]);
 const active=new Set(people.filter(p=>p.active).map(p=>p.uid));
 const due=new Set(exits.docs.map(d=>d.data()).filter(x=>x?.status==='COMPLETED'&&x.lastWorkingDay&&x.lastWorkingDay<=t).map(x=>String(x!.uid)));
 const result={confirmed:0,released:0,failed:0};
 const receiptId=(type:string,source:string)=>'hrbpe_'+createHash('sha256').update(cid+'|'+type+'|'+source).digest('hex').slice(0,40);
 const receipt=async(type:string,source:string,uid:string,status:string,detail:string)=>{
  const id=receiptId(type,source),ref=col.doc(id);
  await db().runTransaction(async(tx:any)=>{const snap=await tx.get(ref),old=snap.data();if(old?.status==='DONE'&&status!=='DONE')return;if(old?.status===status&&old?.detail===detail&&status!=='RETRY')return;
   tx.set(ref,clean({id,companyId:cid,kind:'hrbpEvent',type,source,employeeUid:uid,employeeName:people.find(p=>p.uid===uid)?.name||'',status,detail,attempts:Number(old?.attempts||0)+1,createdAt:old?.createdAt||nowIso(),updatedAt:nowIso()}));});
 };
 for(const d of promotions.docs){const x=d.data();if(!x?.uid||x.status!=='APPLIED'||!x.appliedAt||String(x.effectiveDate||'')>t)continue;try{
   const matches=positions.docs.some(p=>{const a=p.data();return a?.status==='FILLED'&&a.incumbentUid===x.uid&&a.title===x.toTitle;});
   await receipt('PROMOTION',d.id,x.uid,matches?'DONE':'REVIEW',matches?'Approved promotion matches occupied position.':'Approved promotion requires a position assignment review.');
 }catch{result.failed++;}}

 const latest=new Map<string,any>();for(const d of prob.docs){const x=d.data();if(!x?.uid)continue;const old=latest.get(x.uid);if(!old||String(x.createdAt)>String(old.createdAt))latest.set(x.uid,x);}
 for(const [uid,x] of latest){if(x.status!=='CONFIRMED'||!active.has(uid)||due.has(uid))continue;try{
  const m=await mappingOf(cid,uid);
  if(!m){if(await ensureDraftMapping(cid,uid,'CONFIRMED'))result.confirmed++;else result.failed++;}
  else if(m.employmentStatus==='PROBATION'){await setMappingStatus(cid,uid,'CONFIRMED');result.confirmed++;}
  const current=await mappingOf(cid,uid);if(!current||current.employmentStatus==='PROBATION')throw new Error('Mapping not reconciled');
  await receipt('CONFIRMATION',String(x.id||uid),uid,'DONE','Employee mapping reconciled.');
 }catch{result.failed++;try{await receipt('CONFIRMATION',String(x.id||uid),uid,'RETRY','Mapping reconciliation will retry.');}catch{}}}
 for(const uid of due){const exit=exits.docs.map(d=>({id:d.id,...d.data()} as any)).filter(x=>x.uid===uid&&x.status==='COMPLETED'&&x.lastWorkingDay<=t).sort((a,b)=>String(b.lastWorkingDay).localeCompare(String(a.lastWorkingDay)))[0];try{
  if((await col.doc(receiptId('EXIT',String(exit?.id||uid))).get()).data()?.status==='DONE')continue;
  const profiles=await loadProfiles(cid);const joined=profiles.get(uid)?.joinDate||people.find(p=>p.uid===uid)?.createdDate||'';
  if(joined&&exit?.completedAt&&joined>exit.lastWorkingDay){await receipt('EXIT',exit.id,uid,'REVIEW','A later joining date exists; verify employment history before releasing positions.');continue;}
  const m=await mappingOf(cid,uid);
  if(m&&m.employmentStatus!=='EXITED')await setMappingStatus(cid,uid,'EXITED',exit?.lastWorkingDay?new Date(Date.parse(exit.lastWorkingDay+'T00:00:00Z')+86400000).toISOString().slice(0,10):t);
  for(const d of positions.docs){const p=d.data();if(p?.status!=='FILLED'||p.incumbentUid!==uid)continue;
   const audit=col.doc(),guard=col.doc(cid+'__hrbp_revision'),ref=col.doc(d.id);
   const released=await (db() as any).runTransaction(async(tx:any)=>{
    const s=await tx.get(ref);await tx.get(guard);const old=s.data();
    if(!old||old.companyId!==cid||old.kind!=='position'||old.status!=='FILLED'||old.incumbentUid!==uid)return false;
    const next={...old,status:'VACANT',incumbentUid:'',incumbentName:'',reviewRequired:true,vacancyReason:'Completed employee exit; review replacement or closure',updatedAt:nowIso(),updatedBy:'System'};
    tx.set(ref,clean(next));tx.set(audit,clean({id:audit.id,companyId:cid,kind:'hrbpHistory',recordKind:'position',recordId:ref.id,effectiveDate:t,before:old,after:next,actor:'system',actorName:'Lifecycle reconciliation',createdAt:nowIso()}));tx.set(guard,{id:guard.id,companyId:cid,kind:'hrbpRevision',version:audit.id});return true;
   },{requireAtomic:true});
   if(released)result.released++;
  }
  const current=await mappingOf(cid,uid);if(current&&current.employmentStatus!=='EXITED')throw new Error('Exit mapping not updated');
  await receipt('EXIT',String(exit?.id||uid),uid,'DONE','Completed exit reconciled; released slots remain vacant.');
 }catch{result.failed++;try{await receipt('EXIT',String(exit?.id||uid),uid,'RETRY','Exit reconciliation will retry.');}catch{}}}
 return result;
}
let sweeping=false;
/** Periodic reconciliation for tenants that explicitly enable controlled HRBP. */
export async function reconcileHrbpAll(){
 if(sweeping)return; sweeping=true;
 try{
  const policies=await db().collection('hrbpItems').where('kind','==','hrbpPolicy').get();
  for(const d of policies.docs){const p=d.data();if(!p?.enabled||!p.companyId)continue;
   try{const company=await db().collection('companies').doc(p.companyId).get();if(company.data()?.status!=='ACTIVE')continue;
    const r=await reconcileHrbp(p.companyId);if(r.failed)console.warn('[HRBP reconciliation] incomplete operations:',r.failed);
   }catch{console.warn('[HRBP reconciliation] tenant reconciliation failed');}
  }
 }finally{sweeping=false;}
}
