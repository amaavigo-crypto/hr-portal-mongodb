import { randomUUID, createHash } from 'node:crypto';
import { adminDb } from './firebaseAdmin.js';
import { requireActiveTenant, AuthError, authErrorResponse } from './authContext.js';
import { loadPeople } from './people.js';
import { hasPerm } from '../../shared/permissions.js';
import { emptyState, transition, visibleRows, InventoryError, type State, type Actor } from '../../shared/inventoryEngine.js';
import { routeLibrary } from './libraryApi.js';
import { moveLegacyAssets } from './assetRegister.js';
export async function routeInventory(r:{method:string;action:string;headers:Record<string,any>;body:any}) {
  const ok=(data:any)=>({status:200,json:{success:true,...data}});
  try{
    if(r.method!=='POST')throw new AuthError(405,'Method not allowed.');
    const ctx=await requireActiveTenant(r.headers);const cid=ctx.companyId;
    if(!cid||ctx.companyStatus!=='ACTIVE')throw new AuthError(403,'Active company required.');
    const db=adminDb();const company=await db.collection('companies').doc(cid).get();
    if(company.data()?.status!=='ACTIVE')throw new AuthError(403,'Company is not active.');
    const people=await loadPeople(cid);const me=people.find(p=>p.uid===ctx.uid&&p.active);
    if(!me&&!ctx.isCompanyAdmin)throw new AuthError(403,'Active employee required.');
    const perm=(p:string)=>ctx.isCompanyAdmin||hasPerm(ctx.perms,p);
    const actor:Actor={uid:ctx.uid,manage:perm('inventory.manage'),view:perm('inventory.view'),approve:perm('inventory.approve'),recover:perm('inventory.recovery'),people:people.map(({uid,name,active})=>({uid,name,active}))};
    await moveLegacyAssets(cid);
    const ref=db.collection('inventoryStates').doc(cid);const b=r.body||{};
    if(r.action==='inventory-list'||r.action==='inventory-employee'){
      const snap=await ref.get();const state:State=snap.exists?snap.data() as unknown as State:emptyState();
      if(r.action==='inventory-employee'){
        const uid=String(b.uid||ctx.uid);if(uid!==ctx.uid&&!actor.manage&&!actor.view&&!perm('lifecycle.manage'))throw new AuthError(403,'Employee inventory access restricted.');
        if(!people.some(p=>p.uid===uid))throw new AuthError(404,'Employee not found.');
        return ok({assets:state.rows.filter(x=>x.kind==='asset'&&x.employeeId===uid).map(({id,name,code,status,condition,acknowledgedAt})=>({id,name,code,status,condition,acknowledgedAt}))});
      }
      const wide=actor.manage||actor.view||actor.approve||actor.recover;
      const history=actor.manage||actor.view?(await db.collection('inventoryEvents').where('companyId','==',cid).orderBy('at','desc').limit(200).get()).docs.map(d=>{const x=d.data();return {id:d.id,actor:x.actor,action:x.action,target:x.target,at:x.at,note:x.note}}):[];
      return ok({rows:visibleRows(state,actor),revision:state.revision,access:{manage:actor.manage,view:actor.view,approve:actor.approve,recover:actor.recover},people:wide?actor.people:[],history});
    }
    if(r.action!=='inventory-command')throw new AuthError(404,'Unknown inventory route.');
    if(!b.command||typeof b.command.action!=='string')throw new AuthError(400,'Command required.');
    const requestId=String(b.requestId||'');if(!/^[a-f0-9-]{36}$/i.test(requestId))throw new AuthError(400,'Valid request ID required.');
    if(b.command.fileId){const f=await routeLibrary({method:'POST',action:'list',headers:r.headers,body:{}});if(f.status!==200)throw new AuthError(403,'File Library unavailable.');actor.files=((f.json as any).entries||[]).filter((x:any)=>x.kind==='file').map((x:any)=>x.id);}
    const fingerprint=createHash('sha256').update(JSON.stringify(b.command)).digest('hex');const receipt=db.collection('inventoryReceipts').doc(`${cid}_${requestId}`);
    const at=new Date().toISOString(),id=randomUUID();
    // The repository's Mongo adapter accepts requireAtomic; never use its standalone fallback for these writes.
    const result=await (db as any).runTransaction(async(tx:any)=>{
      const prev=await tx.get(receipt);if(prev.exists){const p=prev.data();if(p.actor!==ctx.uid||p.fingerprint!==fingerprint)throw new AuthError(409,'Request ID already used.');return {revision:p.revision,replayed:true};}
      const liveCompany=await tx.get(db.collection('companies').doc(cid));if(liveCompany.data()?.status!=='ACTIVE')throw new AuthError(403,'Company is not active.');
      const snap=await tx.get(ref);const state:State=snap.exists?snap.data():emptyState();
      if(b.command.action==='assign'){const target=actor.people.find(p=>p.uid===b.command.employeeId);if(!target?.active)throw new AuthError(409,'Employee is not active.');const exit=await tx.get(db.collection('lifecycleExits').doc(`${cid}__${target.uid}`));if(['APPROVED','COMPLETED'].includes(exit.data()?.status))throw new AuthError(409,'Employee is in an approved exit process.');}
      if(b.command.action==='reassign'||b.command.action==='asset-import'){const ids=b.command.action==='reassign'?[b.command.employeeId]:(Array.isArray(b.command.rows)?b.command.rows:[]).map((x:any)=>x?.employeeId).filter(Boolean);for(const uid of [...new Set(ids.map(String))]){const exit=await tx.get(db.collection('lifecycleExits').doc(`${cid}__${uid}`));if(['APPROVED','COMPLETED'].includes(exit.data()?.status))throw new AuthError(409,'An employee is in an approved exit process.');}}
      const out=transition(state,b.command,actor,at,id);
      tx.set(ref,{companyId:cid,...out.state});
      for(const e of out.events)tx.set(db.collection('inventoryEvents').doc(e.id),{companyId:cid,...e});
      tx.set(receipt,{companyId:cid,actor:ctx.uid,fingerprint,revision:out.state.revision,at});
      return {revision:out.state.revision};
    },{requireAtomic:true});
    return ok(result);
  }catch(e:any){const auth=authErrorResponse(e);if(auth)return auth;if(e instanceof InventoryError)return {status:e.status,json:{success:false,error:e.message}};if(e?.code==='PAYROLL_TRANSACTION_REQUIRED')return {status:409,json:{success:false,error:'Inventory requires MongoDB replica-set transactions.'}};console.error('[inventory]',e?.code||e?.name);return {status:500,json:{success:false,error:'Inventory operation failed.'}};}
}
