/** Plan, billing and registration rules (shared/billing.ts and shared/companyProfile.ts). */
import assert from 'node:assert/strict';
import {
  addMonths, changeCharge, cleanTerms, cutoffAt, cycleCharge, dueReminder, effectiveFeatures, gstSplit, invoiceNumber, isExpired,
  periodEnd, remainingShare, serviceState, type Subscription,
} from '../shared/billing.ts';
import { branchNameCase, checkProfile, countries, phoneProblem } from '../shared/companyProfile.ts';

// ---- registration details
assert.ok(countries().length > 200);
assert.equal(countries().find((c) => c.code === 'IN')!.dial, '+91');
assert.equal(branchNameCase('navi mumbai'), 'Navi Mumbai');
assert.equal(branchNameCase('BKC'), 'BKC');
assert.equal(branchNameCase('  iMobile  hub '), 'iMobile Hub');
assert.equal(branchNameCase('andheri-east (west)'), 'Andheri-East (West)');
assert.equal(phoneProblem({ country: 'IN', number: '9876543210' }), '');
assert.ok(phoneProblem({ country: 'IN', number: '12345' }));
assert.ok(phoneProblem({ country: 'US', number: '12' }));

const addr = { address: '1 Main Road', city: 'Mumbai', state: 'Maharashtra', country: 'IN', pincode: '400001' };
const good = { mobile: { country: 'IN', number: '98765 43210' }, headOffice: addr, branches: [] as any[], gstin: '' };
assert.deepEqual(checkProfile(good, (i) => `b${i}`).problems, {}, 'no branches and no GSTIN is fine');
const two = checkProfile({ ...good, branches: [{ ...addr, name: 'delhi' }, { ...addr, name: 'Delhi' }] }, (i) => `b${i}`);
assert.ok(two.problems['branches.1.name'], 'two branches cannot share a name');
const abroad = checkProfile({ ...good, headOffice: { ...addr, country: 'GB', state: 'England', pincode: 'SW1A 1AA' } }, (i) => `b${i}`);
assert.deepEqual(abroad.problems, {}, 'letters are fine in a foreign pincode');
assert.ok(checkProfile({ ...good, gstin: '29ABCDE1234F1Z5' }, String).problems.gstin, 'GSTIN of another state');
assert.deepEqual(checkProfile({ ...good, gstin: '27abcde1234f1z5' }, String).problems, {});

// ---- charges
const { terms, problems } = cleanTerms({
  name: 'Growth', pricePerUser: 100, minimumCharge: 1500, setupFee: 500, cycles: [{ key: 'MONTHLY' }, { key: 'YEARLY', discountPct: 10 }],
  features: ['leave', 'payroll', 'nonsense'], limits: { users: 50 }, trialDays: 14, trialFeatures: ['leave'],
});
assert.deepEqual(problems, []);
assert.deepEqual(terms.features, ['leave', 'payroll']);
assert.equal(cycleCharge(terms, 'MONTHLY', 20), 2000);
assert.equal(cycleCharge(terms, 'MONTHLY', 5), 1500, 'minimum charge');
assert.equal(cycleCharge(terms, 'YEARLY', 20), 21600, '10% off a year');
assert.deepEqual(gstSplit(1000, 18, 'Maharashtra', '27'), gstSplit(1000, 18, 'Maharashtra', '27'));
assert.deepEqual([gstSplit(1000, 18, '27', '27').cgst, gstSplit(1000, 18, '27', '27').sgst, gstSplit(1000, 18, '27', '27').igst], [90, 90, 0]);
assert.deepEqual([gstSplit(1000, 18, '27', '29').cgst, gstSplit(1000, 18, '27', '29').igst, gstSplit(1000, 18, '27', '29').total], [0, 180, 1180]);
assert.ok(invoiceNumber('INV', '2026-12-01', 12).length <= 16);
assert.equal(invoiceNumber('INV', '2027-03-31', 1), 'INV/26-27/0001');
assert.equal(invoiceNumber('INV', '2027-04-01', 1), 'INV/27-28/0001');

// ---- dates
assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
assert.equal(periodEnd('2026-12-01', 'MONTHLY'), '2026-12-31');
assert.equal(periodEnd('2026-12-15', 'YEARLY'), '2027-12-14');

const sub: Subscription = {
  id: 'a', accountId: 'a', primaryCompanyId: 'c', planId: 'p', terms, custom: false, status: 'ACTIVE', cycle: 'MONTHLY', seats: 20,
  startDate: '2026-12-01', periodStart: '2026-12-01', endDate: '2026-12-31', cutoffTime: '23:59', setupFeeCharged: true, remindersSent: [], createdAt: '', updatedAt: '',
};
const at = (ist: string) => new Date(`${ist}+05:30`);
assert.equal(cutoffAt(sub).toISOString(), '2026-12-31T18:29:00.000Z');
assert.equal(isExpired(sub, at('2026-12-31T23:58:59')), false);
assert.equal(isExpired(sub, at('2026-12-31T23:59:00')), true);
assert.equal(serviceState(sub, at('2026-12-10T10:00:00')), 'ACTIVE');
assert.equal(serviceState(sub, at('2026-12-24T10:00:00')), 'EXPIRING');
assert.deepEqual(effectiveFeatures({ ...sub, status: 'TRIAL' }), ['leave']);
assert.deepEqual(effectiveFeatures(sub), ['leave', 'payroll']);

// ---- reminders: 7 days, 3 days, last day; once each; none after expiry
assert.equal(dueReminder(sub, at('2026-12-23T09:00:00')), null);
assert.equal(dueReminder(sub, at('2026-12-24T09:00:00')), 'WEEK');
assert.equal(dueReminder({ ...sub, remindersSent: ['2026-12-31:WEEK'] }, at('2026-12-25T09:00:00')), null);
assert.equal(dueReminder(sub, at('2026-12-28T09:00:00')), 'THREE_DAYS');
assert.equal(dueReminder(sub, at('2026-12-31T09:00:00')), 'LAST_DAY');
assert.equal(dueReminder(sub, at('2027-01-01T09:00:00')), null);
assert.equal(dueReminder({ ...sub, endDate: '2027-01-31', remindersSent: ['2026-12-31:WEEK'] }, at('2027-01-24T09:00:00')), 'WEEK', 'a new end date starts again');

// ---- users added part way through are charged for the time left
assert.ok(Math.abs(remainingShare(sub, at('2026-12-01T09:00:00')) - 1) < 1e-9);
assert.equal(changeCharge(sub, { terms, seats: 30 }, at('2026-12-01T09:00:00')), 1000);
assert.equal(changeCharge(sub, { terms, seats: 30 }, at('2026-12-31T09:00:00')), 32.26);
assert.ok(remainingShare({ ...sub, endDate: '2027-01-31' }, at('2026-12-01T09:00:00')) > 1.9, 'a period paid early counts too');
assert.equal(changeCharge(sub, { terms, seats: 10 }, at('2026-12-01T09:00:00')), 0, 'never negative');
assert.equal(changeCharge({ ...sub, status: 'TRIAL' }, { terms, seats: 30 }), 0);

console.log('billing rules: ok');
