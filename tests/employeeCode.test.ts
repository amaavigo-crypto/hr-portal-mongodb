import assert from 'node:assert/strict';
import { employeeCodeProblem, nextFreeEmployeeCode, normalizeEmployeeCode, sameEmployeeCode } from '../shared/employeeCode.ts';

// ---------------------------------------------------------------- rules (pure)
assert.equal(normalizeEmployeeCode('  amaa006 '), 'AMAA006');
assert.equal(normalizeEmployeeCode(undefined), '');
assert.equal(employeeCodeProblem('AMAA006'), '');
assert.equal(employeeCodeProblem('e8-014'), '', 'lower case is fine, it is normalised');
assert.equal(employeeCodeProblem('A_1'), '');
assert.match(employeeCodeProblem(''), /Enter an employee code/);
assert.match(employeeCodeProblem('   '), /Enter an employee code/);
assert.match(employeeCodeProblem('A'), /2 to 20/);
assert.match(employeeCodeProblem('A'.repeat(21)), /2 to 20/);
assert.match(employeeCodeProblem('AB CD'), /letters, numbers/);
assert.match(employeeCodeProblem('-AB'), /starting with a letter or number/);
assert.match(employeeCodeProblem('AB/12'), /letters, numbers/);
assert.equal(employeeCodeProblem('A'.repeat(20)), '');
assert.equal(sameEmployeeCode('amaa006', ' AMAA006'), true);
assert.equal(sameEmployeeCode('', ''), false, 'two blanks are not "the same code"');

// the counter skips codes that were set by hand
assert.deepEqual(nextFreeEmployeeCode('AC', 9, []), { code: 'AC009', number: 9 });
assert.deepEqual(nextFreeEmployeeCode('AC', 9, ['AC009']), { code: 'AC010', number: 10 });
assert.deepEqual(nextFreeEmployeeCode('AC', 9, ['ac009', 'AC010', 'AC011']), { code: 'AC012', number: 12 }, 'case-insensitive, runs of taken codes');
assert.deepEqual(nextFreeEmployeeCode('AC', 9, ['AC050']), { code: 'AC009', number: 9 }, 'a code far ahead does not matter');
assert.deepEqual(nextFreeEmployeeCode('AC', 0, []), { code: 'AC001', number: 1 }, 'a bad start number falls back to 1');

console.log('employee code tests passed');
