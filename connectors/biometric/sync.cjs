process.env.TZ='Asia/Kolkata';
const ZKLib=require('node-zklib');
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const test=process.argv.includes('--test'),once=process.argv.includes('--once');
const ip=process.env.BIO_IP,key=process.env.BIO_API_KEY,origin=process.env.BIO_PORTAL_URL;
const days=Number(process.env.BIO_LOOKBACK_DAYS||30);
if(!ip||(!test&&(!key||!origin||new URL(origin).protocol!=='https:'))||!Number.isInteger(days)||days<1||days>90)throw Error('Set BIO_IP, HTTPS BIO_PORTAL_URL, BIO_API_KEY and valid BIO_LOOKBACK_DAYS.');
const file=path.join(__dirname,'state-'+crypto.createHash('sha256').update([ip,origin,key].join('|')).digest('hex').slice(0,16)+'.json');
let state={sent:{},pending:{}};
if(!test&&fs.existsSync(file))state=JSON.parse(fs.readFileSync(file,'utf8'));
const save=()=>{fs.writeFileSync(file+'.tmp',JSON.stringify(state),{mode:0o600});fs.renameSync(file+'.tmp',file);};
const id=l=>crypto.createHash('sha256').update(JSON.stringify([l.userId,l.at])).digest('hex');
async function send(body){
 const res=await fetch(new URL('/api/leave/biometric-ingest',origin),{method:'POST',headers:{'Content-Type':'application/json','x-api-key':key},body:JSON.stringify(body),signal:AbortSignal.timeout(120000),redirect:'error'});
 if(!res.ok)throw Error('Portal rejected sync (HTTP '+res.status+').');
 const data=await res.json();if(!data.success)throw Error('Portal did not acknowledge sync.');return data;
}
async function read(){
 const zk=new ZKLib(ip,Number(process.env.BIO_PORT||4370),60000,4000);
 try{
  await zk.createSocket();
  const u=await zk.getUsers(),a=await zk.getAttendances();
  if(u.err||a.err||!Array.isArray(u.data)||!Array.isArray(a.data))throw Error('Device returned an incomplete response.');
  const users=u.data.map(x=>({userId:String(x.userId??''),name:String(x.name??'').trim().slice(0,120)}));
  const logs=a.data.map(x=>{const userId=String(x.deviceUserId??x.userId??'');const at=new Date(x.recordTime);if(!userId||!Number.isFinite(at.getTime()))throw Error('Unexpected device record shape.');return {userId,at:at.toISOString()};});
  if(users.some(u=>!u.userId))throw Error('Unexpected device directory shape.');return {users,logs};
 }finally{await zk.disconnect().catch(()=>{});}
}
async function cycle(){
 const {users,logs}=await read();
 console.log('Device read:',users.length,'users,',logs.length,'scans; latest UTC:',logs.map(x=>x.at).sort().at(-1)||'none');
 if(test)return;
 const cutoff=Date.now()-days*86400000,future=Date.now()+300000;
 for(const l of logs){const ms=Date.parse(l.at);if(ms>future)throw Error('Future device timestamp; check clock and timezone.');if(ms<cutoff)continue;const k=id(l);if(!state.sent[k])state.pending[k]=l;}
 for(const [k,t] of Object.entries(state.sent))if(Date.parse(t)<cutoff)delete state.sent[k];
 save();
 const pending=Object.entries(state.pending).sort((a,b)=>a[1].at.localeCompare(b[1].at));
 for(let i=0;i<pending.length;i+=250){const chunk=pending.slice(i,i+250);const reply=await send({logs:chunk.map(([,l])=>l)});if(reply.accepted!==chunk.length)throw Error('Incomplete acknowledgement.');for(const [k,l] of chunk){state.sent[k]=l.at;delete state.pending[k];}save();}
 await send({complete:true,users});
 console.log('Sync complete:',pending.length,'new/retried scans.');
}
async function run(){do{try{await cycle();}catch(e){console.error('Sync failed:',e?.message||e?.err?.message||'device error');if(test||once){process.exitCode=1;return;}}if(test||once)return;await new Promise(resolve=>setTimeout(resolve,30*60*1000));}while(true);}
run().catch(()=>{process.exitCode=1;});
