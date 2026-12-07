import {createHash} from 'node:crypto';
import {db,loadPeople} from './leaveCore.js';
import {companyOfKey} from './attendanceIngestApi.js';
import {hasFeature,serviceHasEnded} from './access.js';
import {indiaDay,summarizeBio,validDay,type BioPunch,type BioMapping} from '../../shared/biometric.js';
const ok=(json:Record<string,any>={})=>({status:200,json:{success:true,...json}});
const fail=(status:number,error:string)=>({status,json:{success:false,error}});
const hash=(...parts:string[])=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const idOK=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=120&&!/[\x00-\x1f]/.test(v);
const devices=()=>db().collection('biometricDevices');
const mappings=()=>db().collection('biometricMappings');
const punches=()=>db().collection('biometricPunches');
const now=()=>new Date().toISOString();
export async function receiveBiometric(headers:Record<string,any>,body:any){
 const key=headers['x-api-key'];
 const owner=typeof key==='string'?await companyOfKey(key):undefined;
 if(!owner)return fail(401,'Invalid or revoked attendance key.');
 const {cid,id}=owner;
 if(await serviceHasEnded(cid)||!(await hasFeature(cid,'leave')))return fail(403,'Attendance unavailable.');
 if(body.complete===true){
  if(!Array.isArray(body.users)||body.users.length>5000||body.users.some((u:any)=>!idOK(u?.userId)||typeof u.name!=='string'||u.name.length>120))return fail(400,'Invalid user directory.');
  const users=body.users.map((u:any)=>({userId:u.userId,name:u.name}));
  if(new Set(users.map((u:any)=>u.userId)).size!==users.length)return fail(400,'Duplicate device user IDs.');
  const k:any=(await db().collection('attendanceApiKeys').doc(id).get()).data();
  await devices().doc(id).set({companyId:cid,label:String(k?.label||'Biometric terminal'),users,lastSync:now()},{merge:true});
  await db().collection('attendanceApiKeys').doc(id).set({lastUsedAt:now()},{merge:true});return ok();
 }
 if(!Array.isArray(body.logs)||!body.logs.length||body.logs.length>500)return fail(400,'Send 1–500 raw scans.');
 const parsed:BioPunch[]=[];
 for(const l of body.logs){
  if(!idOK(l?.userId)||typeof l.at!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(l.at))return fail(400,'Invalid scan.');
  const ms=Date.parse(l.at);if(!Number.isFinite(ms)||new Date(ms).toISOString()!==l.at||ms>Date.now()+300000||ms<Date.now()-366*86400000)return fail(400,'Timestamp outside supported window.');
  parsed.push({deviceId:id,userId:l.userId,at:l.at,date:indiaDay(l.at)});
 }
 const entries=[...new Map(parsed.map(p=>[hash(cid,id,p.userId,p.at),p]))];
 for(let i=0;i<entries.length;i+=100){const batch=db().batch();for(const [key,p] of entries.slice(i,i+100))batch.set(punches().doc(key),{companyId:cid,...p});await batch.commit();}
 return ok({accepted:parsed.length});
}
export async function biometricDirectory(cid:string){
 const [d,m,p]=await Promise.all([devices().where('companyId','==',cid).get(),mappings().where('companyId','==',cid).get(),loadPeople(cid)]);
 return ok({devices:d.docs.map(x=>({id:x.id,...x.data()})),mappings:m.docs.map(x=>x.data()),people:p.filter(x=>x.active).map(x=>({uid:x.uid,empId:x.empId,name:x.name,department:x.department}))});
}
export async function mapBiometric(cid:string,actor:string,body:any){
 const {deviceId,userId,uid,from}=body;
 if(typeof deviceId!=='string'||!/^([a-f0-9]{64})$/.test(deviceId)||!idOK(userId)||!idOK(uid)||typeof from!=='string'||!validDay(from)||from>indiaDay(now()))return fail(400,'Invalid mapping or effective date.');
 const device:any=(await devices().doc(deviceId).get()).data();
 if(!device||device.companyId!==cid||!device.users?.some((u:any)=>u.userId===userId))return fail(404,'Device user not found.');
 if(!(await loadPeople(cid)).some(p=>p.uid===uid&&p.active))return fail(404,'Active employee not found.');
 const ref=mappings().doc(hash(cid,deviceId,userId));
 const result=await db().runTransaction(async tx=>{const old=await tx.get(ref);if(old.exists)return false;tx.set(ref,{companyId:cid,deviceId,userId,uid,from,by:actor,createdAt:now()});return true;});
 return result?ok():fail(409,'Mapping already exists. Historical identities require a reviewed correction.');
}
export async function biometricReport(cid:string,query:Record<string,any>,overview=false){
 const today=indiaDay(now()),from=overview?today:String(query.from||''),to=overview?today:String(query.to||'');
 if(!validDay(from)||!validDay(to)||from>to||to>today||Date.parse(to)-Date.parse(from)>92*86400000)return fail(400,'Choose a valid range up to 93 days.');
 const [d,m,p,l]=await Promise.all([devices().where('companyId','==',cid).get(),mappings().where('companyId','==',cid).get(),loadPeople(cid),punches().where('companyId','==',cid).where('date','>=',from).where('date','<=',to).limit(50001).get()]);
 if(l.docs.length>50000)return fail(400,'Too many scans. Choose a shorter range.');
 const people=p.map(({uid,empId,name,department,active})=>({uid,empId,name,department,active}));
 const status=d.docs.map(x=>({label:String(x.data()?.label||'Device'),lastSync:String(x.data()?.lastSync||'')}));
 const lastSync=status.map(x=>x.lastSync).sort().pop()||'';
 const result=summarizeBio(people,l.docs.map(x=>x.data() as BioPunch),m.docs.map(x=>x.data() as BioMapping));
 if(overview){const active=people.filter(p=>p.active),ids=new Set(active.map(p=>p.uid)),arrivals=result.days.filter(x=>ids.has(x.uid)),present=new Set(arrivals.map(x=>x.uid));return ok({configured:status.length>0,lastSync,devices:status,total:active.length,arrivals,notPunched:active.filter(p=>!present.has(p.uid)),unmatched:result.unmatched});}
 return ok({configured:status.length>0,lastSync,people,...result});
}
