import React,{useState} from 'react';
import {Bot,Send,Plus} from 'lucide-react';
import {hrbpService} from '../../services/hrbpService';

type Message={query:string;answer:string;source?:string;rows?:any[];next?:string;scope:string};
const btn='rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const actions=[['Daily briefing','BRIEFING'],['What needs attention?','RISKS'],['Pending decisions','DECISIONS'],['Check coverage','AVAILABILITY'],['Draft status report','REPORT']];
export function ProjectAssistant({projects,onPlan,onNavigate}:{projects:any[];onPlan:(brief?:string,id?:string)=>void;onNavigate:(tab:string,id?:string)=>void}){
 const [query,setQuery]=useState(''),[scope,setScope]=useState(''),[deadline,setDeadline]=useState(''),[simulate,setSimulate]=useState(false),[useAi,setUseAi]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[messages,setMessages]=useState<Message[]>([]);
 const ask=async(q:string,intent?:string)=>{
  if(!q.trim()||busy)return;
  setBusy(true);setError('');
  try{const x=await hrbpService.post('manager-assistant',{query:q,planId:scope,deadline,intent,useAi});setMessages(v=>[...v,{query:q,answer:x.answer,source:x.source,rows:x.rows,next:x.next,scope}].slice(-12));setQuery('');if(x.next==='SIMULATE')setSimulate(true);}
  catch(e:any){setError(e.message||'Could not answer.');}finally{setBusy(false);}
 };
 const next=(m:Message)=>{
  if(m.next==='CREATE_DRAFT'){onPlan(m.query);return;}
  if(m.next==='SIMULATE'){setSimulate(true);return;}
  if(m.next==='PROJECTS')onNavigate('projects',m.scope);
  if(m.next==='DECISIONS')onNavigate('decisions',m.scope);
  if(m.next==='CONTROLS')onNavigate('controls',m.scope);
 };
 return <section className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6 space-y-4">
  <div className="flex flex-wrap items-center gap-3"><span className="rounded-xl bg-violet-100 p-3 text-violet-700"><Bot size={24}/></span><div className="flex-1 min-w-0"><h3 className="text-lg font-semibold">What would you like to accomplish?</h3><p className="text-sm text-slate-500">Ask about your projects, or describe something new.</p></div><button className={btn} onClick={()=>onPlan()}><Plus size={15} className="inline mr-1"/>New project</button></div>
  <div className="flex flex-wrap items-center gap-2"><label className="text-xs font-medium text-slate-600">Project context <select className={btn+' ml-1'} value={scope} onChange={e=>setScope(e.target.value)}><option value="">All active projects</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label className="flex items-center gap-2 text-xs text-slate-500"><input type="checkbox" checked={useAi} onChange={e=>setUseAi(e.target.checked)}/> Optional AI interpretation</label></div>
  <div className="flex flex-wrap gap-2">{actions.map(([q,i])=><button key={i} className={btn} disabled={busy} onClick={()=>void ask(q,i)}>{q}</button>)}<button className={btn} onClick={()=>setSimulate(v=>!v)}>What if deadline changes?</button></div>
  {simulate&&<div className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3"><label className="text-xs">Proposed deadline<input type="date" className="block rounded-lg border bg-white p-2 mt-1" value={deadline} onChange={e=>setDeadline(e.target.value)}/></label><button className={btn} disabled={busy||!scope||!deadline} onClick={()=>void ask('Simulate deadline '+deadline,'WHAT_IF')}>Simulate</button><p className="text-xs text-slate-500 w-full">Select a single project above. Read-only dependency estimate; does not change dates.</p></div>}
  {messages.length>0&&<div className="max-h-[520px] overflow-auto space-y-4 rounded-xl border border-slate-100 p-3" aria-live="polite">{messages.map((m,i)=><div key={i} className="space-y-2"><div className="ml-auto max-w-[85%] rounded-xl bg-violet-50 p-3 text-sm text-slate-800 whitespace-pre-wrap">{m.query}</div><div className="rounded-xl bg-slate-50 p-3"><p className="text-sm whitespace-pre-wrap">{m.answer}</p><p className="text-[11px] text-slate-500 mt-2">{m.source==='AI_ROUTED'?'AI interpreted · verified project records':'Rule-based response'}</p>{m.rows?.map((r,j)=><button key={j} onClick={()=>onNavigate('projects',r.id)} className="mt-2 text-left w-full rounded-lg border bg-white p-3 text-sm"><strong>{r.name}</strong><span className="block text-xs text-slate-600">{r.detail}</span><span className="block text-xs mt-1">{r.health}</span></button>)}{m.next&&<button className={btn+' mt-2'} onClick={()=>next(m)}>{({CREATE_DRAFT:'Prepare project brief',SIMULATE:'Choose deadline',PROJECTS:'Open projects',DECISIONS:'Review decisions',CONTROLS:'Open recovery controls'} as Record<string,string>)[m.next]||'Open'}</button>}{m.next==='PROJECTS'&&<button className={btn+' mt-2 ml-2'} onClick={()=>{const report=[m.answer,...(m.rows||[]).map(r=>r.name+': '+r.detail)].join('\n');void navigator.clipboard.writeText(report).catch(()=>setError('Could not copy report.'));}}>Copy summary</button>}</div></div>)}</div>}
  {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}
  <form className="flex gap-2 items-end" onSubmit={e=>{e.preventDefault();void ask(query);}}><textarea aria-label="Ask project assistant" className="min-w-0 flex-1 rounded-xl border border-slate-300 p-3 text-sm" rows={3} maxLength={4000} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Describe a new project, or ask for its status…"/><button type="submit" disabled={busy||!query.trim()} className="rounded-xl bg-violet-600 px-4 py-3 text-white disabled:opacity-50"><Send size={18}/><span className="sr-only">Send</span></button></form>
  <p className="text-xs text-slate-500">{busy?'Checking project information…':'Common questions use live records without paid AI. Optional interpretation sends your question to the configured AI provider; avoid confidential data. Live changes require approval.'}</p>
 </section>;
}
