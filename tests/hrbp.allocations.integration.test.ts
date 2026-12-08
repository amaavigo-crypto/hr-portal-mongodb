import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { loadPayrollProjectSources, projectSourcesOn, projectCostShares, splitCost } from '../api/_lib/payrollAnalytics.ts';
const fdb=new FakeFirestore();
__useFakeAdmin({db:fdb,auth:{} as any});
async function main(){
 const cid='hrbp-company',uid='u1';
 fdb.seed('hrbpItems',cid+'__hrbp_policy',{companyId:cid,kind:'hrbpPolicy',enabled:true,createdAt:'2026-01-01T00:00:00Z'});
 fdb.seed('hrbpItems','map1',{companyId:cid,kind:'mapping',employeeUid:uid,approvedAt:'2026-01-01T00:00:00Z',clientAllocation:[{client:'Internal',type:'INTERNAL',percent:100,billable:false,from:'2026-01-01',to:'2026-01-31'}]});
 fdb.seed('hrbpItems','p1',{companyId:cid,kind:'projectPlan',status:'APPROVED'});
 fdb.seed('hrbpItems','a1',{companyId:cid,kind:'allocation',planId:'p1',planName:'Planner project',uid,from:'2026-01-01',to:'2026-01-15',status:'ACTIVE',pct:50});
 const rows=(await loadPayrollProjectSources(cid)).get(uid)!;
 assert.equal(projectSourcesOn(rows,'2026-01-10').length,1);
 assert.equal(projectSourcesOn(rows,'2026-01-10')[0].planId,'p1');
 assert.equal(projectSourcesOn(rows,'2026-01-20')[0].source,'MANUAL');
 const res=projectCostShares('2026-01',{paidDays:1,payDays:1,monthDays:31,payableByDate:{'2026-01-10':1}},rows);
 assert.equal(res.conflict,false);
 assert.deepEqual(splitCost(1000,res.shares).map(x=>x.amount).sort(),[500,500]);
 assert.equal((await loadPayrollProjectSources('other')).size,0);
 console.log('HRBP allocation integration ok');
}
main().catch(e=>{console.error(e);process.exit(1);});
