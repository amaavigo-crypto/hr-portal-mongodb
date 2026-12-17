import assert from 'node:assert/strict';
import { investigate, type InvestigationTool } from '../api/_lib/projectAgentV2.ts';
const tool:InvestigationTool={name:'project_status',description:'Read facts',parameters:{type:'object',properties:{project:{type:'string'}},required:['project'],additionalProperties:false},run:a=>({project:a.project,unassigned:5})};
const call=(name='project_status',args='{"project":"P1"}')=>({status:'completed',output:[{type:'function_call',name,arguments:args,call_id:'call_1'}]});
const answer={status:'completed',output:[{type:'message',content:[{type:'output_text',text:'Five tasks are unassigned.'}]}]};
async function main(){
 let requests=0,reservations=0;
 const request:typeof fetch=async(_url,init)=>{const b=JSON.parse(String(init?.body));assert.equal(b.store,false);assert.equal(b.parallel_tool_calls,false);requests++;if(requests===2)assert.ok(b.input.some((x:any)=>x.type==='function_call_output'&&JSON.parse(x.output).unassigned===5));return new Response(JSON.stringify(requests===1?call():answer));};
 const opts={cid:'test',query:'What is wrong?',context:'P1',tools:[tool],request,reserve:async()=>{reservations++;return '';}};
 const result=await investigate(opts);assert.equal(result.answer,'Five tasks are unassigned.');assert.deepEqual(result.tools,['project_status']);assert.equal(reservations,2);
 const bad=await investigate({...opts,request:async()=>new Response(JSON.stringify(call('assign_task')))});assert.match(bad.error||'',/allowlist/);
 const invalid=await investigate({...opts,request:async()=>new Response(JSON.stringify(call('project_status','{"project":"P1","extra":"write"}')))});assert.match(invalid.error||'',/arguments/);
 const limited=await investigate({...opts,reserve:async()=> 'limit',request:async()=>{throw Error('must not call');}});assert.equal(limited.error,'limit');
 const unsupported=await investigate({...opts,request:async()=>new Response(JSON.stringify(answer))});assert.match(unsupported.error||'',/evidence/);
 console.log('Project agent V2 tests passed.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
