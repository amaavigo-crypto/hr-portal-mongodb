/** Large request bodies are read only for signed-in people. */
import assert from 'node:assert/strict';
import { bodyLimitFor } from '../api/_lib/bodyLimits.ts';

const yes = async () => true;
const no = async () => false;
assert.equal(await bodyLimitFor('/api/storage/upload', true, 'Bearer x', no), '100mb');
assert.equal(await bodyLimitFor('/api/storage/upload', false, '', no), '8mb');
assert.equal(await bodyLimitFor('/api/data', true, 'Bearer x', no), '20mb');
assert.equal(await bodyLimitFor('/api/tasks/save', false, 'Bearer x', yes), '20mb');
assert.equal(await bodyLimitFor('/api/onboarding/upload', false, '', no), '8mb');
assert.equal(await bodyLimitFor('/api/tenant/signup', false, 'Bearer forged', no), '8mb');
console.log('body limit tests passed');
