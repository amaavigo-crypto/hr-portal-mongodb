import React,{useState} from 'react';
import {bio} from '../../services/biometricService';
import {todayIst} from '../leave/ui';
import {downloadBioReport} from './biometricExport';
const field='w-full border border-slate-200 rounded-lg p-2 text-sm bg-white';
export const BiometricReportPage:React.FC=()=>{
 const today=todayIst();
 const [from,setFrom]=useState(today.slice(0,8)+'01'),[to,setTo]=useState(today),[uid,setUid]=useState(''),[dept,setDept]=useState(''),[format,setFormat]=useState('xlsx'),[data,setData]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [start,setStart]=useState(''),[end,setEnd]=useState('');
 const generate=async()=>{setBusy(true);setError('');setData(null);try{setData(await bio.report(from,to));}catch(e:any){setError(e.message);}finally{setBusy(false);}};
 const match=(r:any)=>(!uid||r.uid===uid)&&(!dept||r.department===dept);
 const raw=(data?.raw||[]).filter((r:any)=>{const time=new Date(Date.parse(r.at)+19800000).toISOString().slice(11,16);return match(r)&&(!start||time>=start)&&(!end||time<=end);});
 const daily=(data?.days||[]).filter(match);
 const rawTable=[['Employee ID','Employee','Department','Date','Scan time IST','Device user ID'],...raw.map((r:any)=>[r.empId,r.name,r.department,r.date,new Date(Date.parse(r.at)+19800000).toISOString().slice(11,19),r.userId])];
 const dailyTable=[['Employee ID','Employee','Department','Date','First scan','Last scan','Scans','Estimated minutes','Note'],...daily.map((r:any)=>[r.empId,r.name,r.department,r.date,r.first,r.last,r.scans,r.estimatedMinutes??'',r.note])];
 const tables=start||end?[{name:'Raw scans',rows:rawTable}]:[{name:'Daily attendance',rows:dailyTable},{name:'Raw scans',rows:rawTable}];
 return <section className="space-y-4"><div><h2 className="text-xl font-bold">Biometric Attendance Report</h2><p className="text-sm text-slate-500">Employee-wise scans, first arrival and estimated work duration. Not a payroll report.</p></div>
 <div className="bg-white border border-slate-200 rounded-xl p-4 grid sm:grid-cols-2 gap-3">
 <label className="text-xs font-semibold">From date<input className={field} type="date" value={from} max={today} disabled={busy} onChange={e=>{setFrom(e.target.value);setData(null);}}/></label>
 <label className="text-xs font-semibold">To date<input className={field} type="date" value={to} max={today} disabled={busy} onChange={e=>{setTo(e.target.value);setData(null);}}/></label>
 <label className="text-xs font-semibold">From time (optional, IST)<input type="time" className={field} value={start} onChange={e=>setStart(e.target.value)}/></label>
 <label className="text-xs font-semibold">To time (optional, IST)<input type="time" className={field} value={end} onChange={e=>setEnd(e.target.value)}/></label>
 <button disabled={busy||!from||!to||from>to} className="bg-[#6050D0] text-white rounded-lg py-2 text-sm font-bold disabled:opacity-50" onClick={()=>void generate()}>{busy?'Loading…':'Fetch report'}</button>
 </div>
 {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}
 {data&&<div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"><p className="text-xs text-slate-500">Last device sync: {data.lastSync?new Date(data.lastSync).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'None'} · Unmapped scans in range: {data.unmatched}</p><div className="grid sm:grid-cols-3 gap-2">
 <label className="text-xs font-semibold">Employee<select className={field} value={uid} onChange={e=>setUid(e.target.value)}><option value="">All employees</option>{data.people.map((p:any)=><option key={p.uid} value={p.uid}>{p.empId} – {p.name}</option>)}</select></label>
 <label className="text-xs font-semibold">Department<select className={field} value={dept} onChange={e=>setDept(e.target.value)}><option value="">All departments</option>{Array.from(new Set<string>(data.people.map((p:any)=>String(p.department)).filter(Boolean))).sort().map(d=><option key={d}>{d}</option>)}</select></label>
 <label className="text-xs font-semibold">Format<select className={field} value={format} onChange={e=>setFormat(e.target.value)}><option value="xlsx">Excel (.xlsx)</option><option value="pdf">PDF (.pdf)</option><option value="csv">CSV (.csv)</option></select></label></div>
 <p className="text-xs text-slate-500">{start||end?'Time filters export raw scans only.':'Daily rows contain scanned employees only; no scans does not mean absence. CSV exports daily rows; Excel/PDF include raw scans.'}</p>
 <button className="bg-[#6050D0] text-white px-4 py-2 rounded-lg text-sm font-bold disabled:opacity-50" disabled={busy||!!(start&&end&&start>end)} onClick={async()=>{setBusy(true);setError('');try{await downloadBioReport(format,'biometric-'+from+'_'+to,tables);}catch(e:any){setError(e.message);}finally{setBusy(false);}}}>Download report</button>
 <div className="overflow-auto max-h-96"><table className="text-xs w-full text-left"><thead><tr>{tables[0].rows[0].map((x:any,i:number)=><th className="p-2" key={i}>{x}</th>)}</tr></thead><tbody>{tables[0].rows.slice(1,201).map((r:any[],i:number)=><tr key={i} className="border-t">{r.map((v,j)=><td className="p-2 whitespace-nowrap" key={j}>{v}</td>)}</tr>)}</tbody></table></div><p className="text-xs text-slate-500">{tables[0].rows.length-1} rows · Preview limited to 200.</p></div>}
 </section>;
};
