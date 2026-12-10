import React,{useEffect,useState} from 'react';
import {bio} from '../../../services/biometricService';
import {useLoad} from '../useLoad';
export const BiometricOverview:React.FC<{refreshKey:number}>=({refreshKey})=>{
 const [tick,setTick]=useState(0),[tab,setTab]=useState<'arrivals'|'notPunched'>('arrivals');
 const q=useLoad(bio.overview,[refreshKey,tick]);
 useEffect(()=>{const id=setInterval(()=>setTick(x=>x+1),60000);return()=>clearInterval(id);},[]);
 const d=q.data;if(!d?.configured)return null;
 const stale=d.devices.some((x:any)=>!x.lastSync||Date.now()-Date.parse(x.lastSync)>40*60000);
 const n=d.arrivals.length;
 return <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
 <div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-bold text-slate-900">Today's biometric attendance</h2><p className="text-xs text-slate-500">First fingerprint scan per active employee · IST</p></div><div className="text-xs text-slate-600">{q.error?'Refresh failed':stale?'Sync overdue':'Last sync'}: {d.lastSync?new Date(d.lastSync).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'Not synced'}</div></div>
 <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">{[['Active employees',d.total],['Punched in',n],['No scan yet',d.notPunched.length],['Unmapped scans',d.unmatched]].map(([label,value])=><div key={label} className="border border-slate-200 rounded-lg p-3"><p className="text-xs text-slate-500">{label}</p><p className="text-2xl font-bold tabular-nums">{value}</p></div>)}</div>
 <div className="h-2 rounded-full bg-slate-100 overflow-hidden"><div className="h-full bg-emerald-500" style={{width:(d.total?n/d.total*100:0)+'%'}}/></div>
 <div className="flex gap-2">{(['arrivals','notPunched'] as const).map(t=><button key={t} className={'rounded-lg px-3 py-2 text-xs font-semibold '+(tab===t?'bg-[#6A3DE8] text-white':'bg-slate-100')} onClick={()=>setTab(t)}>{t==='arrivals'?'First arrivals':'No scan yet'}</button>)}</div>
 <div className="max-h-64 overflow-auto"><table className="text-sm w-full text-left"><thead><tr className="text-xs text-slate-500"><th className="p-2">Employee</th><th className="p-2">Department</th><th className="p-2">First scan</th></tr></thead><tbody>{d[tab].map((p:any)=><tr key={p.uid} className="border-t border-slate-100"><td className="p-2 font-medium">{p.name} <span className="text-xs text-slate-500">{p.empId}</span></td><td className="p-2">{p.department}</td><td className="p-2 tabular-nums">{p.first||'—'}</td></tr>)}</tbody></table>{!d[tab].length&&<p className="p-2 text-xs text-slate-500">No matching employees.</p>}</div>
 <p className="text-xs text-slate-500">No scan does not mean absent; leave, holidays, later shifts and pending sync may apply. Web punches are not counted here.</p>
 </section>;
};
