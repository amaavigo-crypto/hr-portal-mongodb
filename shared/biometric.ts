export interface BioPerson { uid:string; empId:string; name:string; department:string; active:boolean }
export interface BioPunch { deviceId:string; userId:string; at:string; date:string }
export interface BioMapping { deviceId:string; userId:string; uid:string; from:string }
export function validDay(s:string):boolean { const n=Date.parse(s); return /^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===s; }
export const indiaDay=(at:string)=>new Date(Date.parse(at)+19800000).toISOString().slice(0,10);
export const indiaTime=(at:string)=>new Date(Date.parse(at)+19800000).toISOString().slice(11,19);
export function summarizeBio(people:BioPerson[],punches:BioPunch[],mappings:BioMapping[]){
 const byUid=new Map(people.map(p=>[p.uid,p]));
 const byDevice=new Map(mappings.map(m=>[JSON.stringify([m.deviceId,m.userId]),m]));
 const groups=new Map<string,{person:BioPerson;date:string;times:Set<string>}>();
 const raw:(BioPunch&{uid:string;empId:string;name:string;department:string})[]=[];
 let unmatched=0;
 for(const log of punches){
  const m=byDevice.get(JSON.stringify([log.deviceId,log.userId]));
  const p=m&&log.date>=m.from?byUid.get(m.uid):undefined;
  if(!p){unmatched++;continue;}
  raw.push({...log,uid:p.uid,empId:p.empId,name:p.name,department:p.department});
  const k=JSON.stringify([p.uid,log.date]);let g=groups.get(k);
  if(!g){g={person:p,date:log.date,times:new Set()};groups.set(k,g);}
  g.times.add(log.at);
 }
 const days=[...groups.values()].map(({person:p,date,times})=>{
  const t=[...times].sort();
  const ambiguous=t.length%2!==0||t.some((v,i)=>i>0&&Date.parse(v)-Date.parse(t[i-1])<120000);
  let minutes=0;if(!ambiguous)for(let i=0;i<t.length;i+=2)minutes+=(Date.parse(t[i+1])-Date.parse(t[i]))/60000;
  return {uid:p.uid,empId:p.empId,name:p.name,department:p.department,date,first:indiaTime(t[0]),last:indiaTime(t[t.length-1]),scans:t.length,estimatedMinutes:ambiguous?null:Math.round(minutes),note:ambiguous?'Review: odd or closely spaced scans':'Estimated alternating scans'};
 });
 days.sort((a,b)=>a.date.localeCompare(b.date)||a.first.localeCompare(b.first)||a.uid.localeCompare(b.uid));
 raw.sort((a,b)=>a.at.localeCompare(b.at));return {days,raw,unmatched};
}
