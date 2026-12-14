import assert from 'node:assert/strict';
import { can } from '../src/utils/requisitionPermissions.ts';

// A company admin whose sign-in token carries no permission list (group admin in another organisation).
const admin = { id: 'u1', perms: [], isCompanyAdmin: true } as any;
const staff = { id: 'u2', perms: [], isCompanyAdmin: false } as any;
const req = { status: 'PENDING_ASSIGNMENT' } as any;

assert.equal(can(admin, 'create'), true);
assert.equal(can(admin, 'view', req), true);
assert.equal(can(admin, 'assign', req), true);
assert.equal(can(staff, 'create'), false);
assert.equal(can(staff, 'assign', req), false);
assert.equal(can(admin, 'founderDecide', { status: 'PENDING_FOUNDER' } as any), false, 'approvals still need the permission');
console.log('requisition admin access ok');
