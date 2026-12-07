import React,{useEffect,useState} from 'react';
import {bio} from '../../services/biometricService';
import {todayIst} from './ui';
export const BiometricMapping:React.FC=()=>{
 const [data,setData]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[picked,setPicked]=useState<Record<string,string>>({}),[from,setFrom]=useState(todayIst());
 const load=async()=>{setError('');try{setData(await bio.directory());}catch(e:any){setError(e.message);}};
 useEffect(()=>{void load();},[]);
 const normalize=(s:unknown)=>String(s||'').trim().toLowerCase().replace(/\s+/g,' ');
 const suggest=()=>{
  const selected:Record<string,string>={};
  for(const d of data?.devices||[])for(const u of d.users){
   if(data.mappings.some((m:any)=>m.deviceId===d.id&&m.userId===u.userId))continue;
   const hits=data.people.filter((p:any)=>normalize(p.name)===normalize(u.name)&&normalize(p.empId)===normalize(u.userId));
   const names=data.people.filter((p:any)=>normalize(p.name)===normalize(u.name)&&/\p{L}/u.test(String(u.name))&&String(u.name).trim().includes(' '));
   const match=hits.length===1?hits[0]:names.length===1?names[0]:null;
   if(match)selected[d.id+':'+u.userId]=match.uid;
  }
  setPicked(prev=>({...selected,...prev}));
 };
 const confirmAll=async()=>{
  if(!from||!window.confirm('Confirm all selected identities? Review each name and effective date first.'))return;
  setBusy(true);setError('');let done=0;
  try{for(const d of data?.devices||[])for(const u of d.users){const uid=picked[d.id+':'+u.userId];if(!uid||data.mappings.some((m:any)=>m.deviceId===d.id&&m.userId===u.userId))continue;await bio.map({deviceId:d.id,userId:u.userId,uid,from});done++;}await load();}
  catch(e:any){await load();setError(done+' mappings saved. Stopped: '+e.message);}finally{setBusy(false);}
 };
 return <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"><div className="flex justify-between gap-2"><div><h3 className="font-bold">Biometric employee mapping</h3><p className="text-xs text-slate-500">Confirm device identities once. Do not match based on names alone.</p></div><button className="text-xs font-bold text-[#6050D0]" onClick={()=>void load()}>Refresh</button></div>
 {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}
 {!data?.devices.length&&<p className="text-xs text-slate-500">Run the office connector with a company device key to register users.</p>}
 <label className="block text-xs font-semibold">Mapping effective from <input type="date" max={todayIst()} value={from} onChange={e=>setFrom(e.target.value)} className="ml-2 border rounded p-1"/></label>
 <div className="flex gap-2"><button className="text-xs font-bold border rounded px-3 py-1.5" disabled={busy||!data?.devices.length} onClick={suggest}>Suggest matches</button><button className="text-xs font-bold bg-[#6050D0] text-white rounded px-3 py-1.5 disabled:opacity-50" disabled={busy||!Object.values(picked).some(Boolean)||!from} onClick={()=>void confirmAll()}>Confirm selected mappings</button></div>
 {data?.devices.map((d:any)=><div key={d.id} className="space-y-2"><p className="font-semibold text-sm">{d.label}</p><div className="overflow-auto"><table className="w-full text-xs text-left"><thead><tr><th className="p-2">Device ID</th><th>Device name</th><th>Portal employee</th><th>Action</th></tr></thead><tbody>{d.users.map((u:any)=>{const k=d.id+':'+u.userId;const m=data.mappings.find((m:any)=>m.deviceId===d.id&&m.userId===u.userId);return <tr className="border-t" key={k}><td className="p-2">{u.userId}</td><td>{u.name}</td><td>{m?(data.people.find((p:any)=>p.uid===m.uid)?.name||'Inactive employee')+' · '+m.from:<select className="border rounded p-1 max-w-full" value={picked[k]||''} onChange={e=>setPicked(x=>({...x,[k]:e.target.value}))}><option value="">Select employee</option>{data.people.map((p:any)=><option value={p.uid} key={p.uid}>{p.empId} – {p.name}</option>)}</select>}</td><td>{m?'Mapped':<button className="text-[#6050D0] font-bold disabled:opacity-40" disabled={busy||!picked[k]||!from} onClick={async()=>{setBusy(true);setError('');try{await bio.map({deviceId:d.id,userId:u.userId,uid:picked[k],from});await load();}catch(e:any){setError(e.message);}finally{setBusy(false);}}}>Confirm</button>}</td></tr>;})}</tbody></table></div></div>)}
 <p className="text-xs text-slate-500">Only scans on or after the effective date are assigned. Review historical ID reuse before choosing an earlier date.</p>
 </section>;
};
