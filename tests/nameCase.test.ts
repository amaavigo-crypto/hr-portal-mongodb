import assert from 'node:assert/strict';
import { toNameCase } from '../shared/nameCase';
import { normalizeApplicationInput } from '../api/_lib/recruitmentData';
import { cleanFamilyMember } from '../shared/employeeFamily';
import { PERSONAL_FIELDS, checkPersonalField } from '../shared/employeePersonal';

const cases: [string, string][] = [
  ['sahil sagvekar', 'Sahil Sagvekar'], ['SAHIL SAGVEKAR', 'Sahil Sagvekar'], ['  sahil   SAGVEKAR ', 'Sahil Sagvekar'],
  ['Ronald McDonald', 'Ronald McDonald'], ['AK Sharma', 'AK Sharma'], ['Ravi Kumar III', 'Ravi Kumar III'],
  ["maria d'souza", "Maria D'Souza"], ['anne-marie o’brien', 'Anne-Marie O’Brien'], ['a.k. sharma', 'A.K. Sharma'],
  ['ravi (rk) iyer', 'Ravi (Rk) Iyer'], ['élodie', 'Élodie'], ['साहिल', 'साहिल'], ['New.Person@x.com', 'New.Person@x.com'], ['', ''],
];
for (const [input, expected] of cases) {
  assert.equal(toNameCase(input), expected, input);
  assert.equal(toNameCase(toNameCase(input)), toNameCase(input), `stable: ${input}`);
}

// Candidate applications (careers page, referrals, webhooks, CSV)
assert.equal(normalizeApplicationInput({ name: 'PRIYA SHAH', email: 'p@x.com' }).value?.name, 'Priya Shah');
assert.equal(normalizeApplicationInput({ first_name: 'ronald', last_name: 'McDonald', email: 'r@x.com' }).value?.name, 'Ronald McDonald');

// Family members
const fam: any = cleanFamilyMember({ name: 'meena iyer', relation: 'Mother' }, '2026-11-30');
assert.equal(fam.value.name, 'Meena Iyer');

// Personal info: only the people fields
const field = (key: string) => PERSONAL_FIELDS.find((f) => f.key === key)!;
for (const key of ['contactPerson', 'emg1Name', 'emg2Name']) assert.deepEqual(checkPersonalField(field(key), 'asha rao'), { value: 'Asha Rao' }, key);
assert.deepEqual(checkPersonalField(field('permanentAddress'), '12 mg road'), { value: '12 mg road' });

console.log('nameCase: all checks passed');
