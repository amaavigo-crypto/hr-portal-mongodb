import {randomBytes} from 'node:crypto';
import {db} from './leaveCore.js';
import {companyOfKey,hashKey} from './attendanceIngestApi.js';
import {hasFeature,serviceHasEnded} from './access.js';
import {agentSettings,validPairCode,validAgentHash} from '../../shared/biometricAgent.js';
const keys=()=>db().collection('attendanceApiKeys');
const ok=(x:Record<string,any>={})=>({status:200,json:{success:true,...x}});
const fail=(status:number,error:string)=>({status,json:{success:false,error}});
const now=()=>new Date().toISOString();
const allowed=async(cid:string)=>{const company=(await db().collection('companies').doc(cid).get()).data();return company?.status==='ACTIVE'&&!(await serviceHasEnded(cid))&&await hasFeature(cid,'leave');};
const config=(d:any)=>({label:d.label,ip:d.agentConfig.ip,port:d.agentConfig.port,interval:d.agentConfig.interval,days:d.agentConfig.days});
export async function listAgents(cid:string){
 const s=await keys().where('companyId','==',cid).get();
 return ok({items:s.docs.filter(x=>x.data()?.agentConfig).map(x=>{const d=x.data()!;return {id:x.id,...config(d),pending:d.pairPending===true,active:d.active===true,expiresAt:d.pairExpiresAt||'',lastSeen:d.agentLastSeen||'',lastSync:d.lastUsedAt||'',state:d.agentState||'not-connected',createdAt:d.createdAt||''};})});
}
export async function createPair(cid:string,uid:string,body:any){
 let s;try{s=agentSettings(body);}catch(e){return fail(400,(e as Error).message);}
 if(!(await allowed(cid)))return fail(403,'Attendance unavailable.');
 const existing=await keys().where('companyId','==',cid).get();
 if(existing.docs.filter(x=>{const d=x.data();return d?.active===true||d?.pairPending===true&&Date.parse(d.pairExpiresAt)>Date.now();}).length>=10)return fail(409,'Revoke an old device first (maximum 10).');
 const code='pair_'+randomBytes(24).toString('hex'),expiresAt=new Date(Date.now()+15*60000).toISOString();
 const {label,...agentConfig}=s;
 await keys().doc(hashKey(code)).set({companyId:cid,label,prefix:'pair_',active:false,createdBy:uid,createdAt:now(),agentConfig,pairPending:true,pairExpiresAt:expiresAt});
 return ok({code,expiresAt});
}
export async function claimPair(body:any){
 if(!validPairCode(body?.code)||!validAgentHash(body?.keyHash))return fail(400,'Invalid pairing request.');
 const ref=keys().doc(hashKey(body.code)),target=keys().doc(body.keyHash);
 if(ref.id===target.id)return fail(400,'Invalid pairing request.');
 const d=(await ref.get()).data();
 if(!d||(!d.agentConfig&&!d.pairClaimedHash)||Date.parse(d.pairExpiresAt)<=Date.now()||!(await allowed(d.companyId)))return fail(401,'Invalid or expired pairing code.');
 const done=await db().runTransaction(async tx=>{
  const a=(await tx.get(ref)).data(),b=(await tx.get(target)).data();
  if(!a||Date.parse(a.pairExpiresAt)<=Date.now()||a.companyId!==d.companyId)return false;
  // Idempotent retry after a lost HTTP response, only for the original agent key.
  if(a.pairPending!==true)return a.pairClaimedHash===target.id&&b?.active===true&&b.companyId===a.companyId;
  if(b||!a.agentConfig)return false;
  tx.set(target,{companyId:a.companyId,label:a.label,prefix:'atk_',active:true,createdBy:a.createdBy,createdAt:now(),agentConfig:a.agentConfig,agentState:'paired'});
  tx.set(ref,{pairPending:false,pairClaimedHash:target.id,agentConfig:null},{merge:true});return true;
 });
 return done?ok():fail(401,'Invalid or expired pairing code.');
}
export async function agentPoll(headers:Record<string,any>,body:any){
 const key=headers['x-api-key'];const owner=typeof key==='string'?await companyOfKey(key):undefined;
 if(!owner||!(await allowed(owner.cid)))return fail(401,'Device unavailable or revoked.');
 const ref=keys().doc(owner.id),d=(await ref.get()).data();
 if(!d?.agentConfig||d.pairPending||d.active!==true)return fail(401,'Managed agent required.');
 const state=['paired','online','reading','error'].includes(body?.state)?body.state:'online';
 await ref.set({agentLastSeen:now(),agentState:state},{merge:true});
 return ok({config:config(d)});
}
export async function editAgent(cid:string,uid:string,body:any){
 if(!validAgentHash(body?.id))return fail(400,'Invalid device.');
 let s;try{s=agentSettings(body);}catch(e){return fail(400,(e as Error).message);}
 const ref=keys().doc(body.id),d=(await ref.get()).data();
 if(!d?.agentConfig||d.companyId!==cid||d.active!==true)return fail(404,'Active device not found.');
 const {label,...agentConfig}=s;
 await ref.set({label,agentConfig,agentUpdatedBy:uid,agentUpdatedAt:now()},{merge:true});
 return ok();
}
export async function revokeAgent(cid:string,body:any){
 if(!validAgentHash(body?.id))return fail(400,'Invalid device.');
 const ref=keys().doc(body.id);
 const done=await db().runTransaction(async tx=>{const d=(await tx.get(ref)).data();if(!d?.agentConfig||d.companyId!==cid)return false;tx.set(ref,{active:false,pairPending:false,pairExpiresAt:now(),revokedAt:now()},{merge:true});return true;});
 return done?ok():fail(404,'Device not found.');
}
