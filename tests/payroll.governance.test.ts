import assert from 'node:assert/strict';
import { blendSalarySegments, fingerprint, salaryForPeriod } from '../api/_lib/payrollGovernance.ts';
import { hasApprovedFunding } from '../api/_lib/payrollControlsApi.ts';
import { defaultControls } from '../shared/payrollControls.ts';
import { starterPayrollSettings } from '../shared/payrollEngine.ts';
assert.equal(fingerprint({ b: 2, a: 1 }), fingerprint({ a: 1, b: 2 }));
assert.notEqual(fingerprint({ a: 1 }), fingerprint({ a: 2 }));
const settings = starterPayrollSettings();
settings.daysBasis='CALENDAR';
const id=settings.components.find(c=>c.kind==='EARNING'&&c.prorate)!.id;
const st:any={amounts:{[id]:45000},annualCtc:540000};
const v=(date:string,amount:number)=>({effectiveFrom:date,amounts:{[id]:amount},annualCtc:amount*12,source:'TEST',by:'test',at:date});
const versions=[v('2026-01-01',30000),v('2026-06-16',45000)];
const row:any={paidDays:30,monthDays:30};
assert.equal(salaryForPeriod(st,versions,row,'2026-05',settings).structure.amounts[id],30000);
assert.equal(salaryForPeriod(st,versions,row,'2026-06',settings).structure.amounts[id],37500);
assert.equal(salaryForPeriod(st,versions,row,'2026-06',settings).errors.length,0);
assert.ok(salaryForPeriod(st,versions,{...row,paidDays:29},'2026-06',settings).errors.length);
const dated=Object.fromEntries(Array.from({length:30},(_,i)=>['2026-06-'+String(i+1).padStart(2,'0'),i===0?0:i===20?0.5:1]));
const partial=salaryForPeriod(st,versions,{...row,paidDays:28.5,payableByDate:dated},'2026-06',settings);
assert.equal(partial.errors.length,0);
assert.equal(Math.round(partial.structure.amounts[id]*28.5/30*100)/100,35750);
assert.ok(salaryForPeriod(st,versions,{...row,paidDays:29,payableByDate:dated},'2026-06',settings).errors.length);
const joining = { ...row, joinDate: '2026-06-16', paidDays: 15 };
const joinSalary = salaryForPeriod(st, [v('2026-06-16', 45000)], joining, '2026-06', settings);
assert.equal(joinSalary.errors.length, 0);
assert.equal(joinSalary.structure.amounts[id], 45000);
assert.ok(salaryForPeriod(st,[],row,'2026-06',settings).errors.length);
assert.deepEqual(partial.segments?.map((segment) => segment.effectiveFrom), ['2026-06-01', '2026-06-16']);
const modified = { ...dated, '2026-06-21': 1 };
const repaired = blendSalarySegments(partial.segments!, { monthDays: 30, paidDays: 29 }, settings, modified);
assert.equal(repaired.errors.length, 0);
assert.equal(Math.round(repaired.amounts[id] * 29 / 30 * 100) / 100, 36500);

const controls = defaultControls();
controls.entity = { ...controls.entity, bankName: 'Fixture bank', bankAccount: '0000001234', bankIfsc: 'TEST0001234' };
const accountHash = fingerprint([controls.entity.bankName, controls.entity.bankAccount, controls.entity.bankIfsc]);
const funding: any = { contentHash: 'run-hash', totals: { net: 1000 }, approvals: { FINANCE: {
  hash: 'run-hash', funding: { available: 1000, reference: 'Funding statement', debitAccountFingerprint: accountHash },
} } };
assert.equal(hasApprovedFunding(funding, controls), true);
assert.equal(hasApprovedFunding({ ...funding, totals: { net: 1000.01 } }, controls), false);
assert.equal(hasApprovedFunding({ ...funding, contentHash: 'changed' }, controls), false);
assert.equal(hasApprovedFunding(funding, { ...controls, entity: { ...controls.entity, bankAccount: '0000001235' } }), false);

console.log('Payroll governance tests passed');
