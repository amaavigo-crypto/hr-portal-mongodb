/** What the dashboard and the bell show as waiting for a person. */
import assert from 'node:assert/strict';
import { attentionCount, documentAttention } from '../shared/documentAttention.ts';

const documents = [{ id: 'm1', documentId: 'POL-1', title: 'Leave policy', active: true }] as any[];
const versions = [
  { id: 'v1', documentMasterId: 'm1', documentId: 'POL-1', documentTitle: 'Leave policy', versionNumber: '1.0', status: 'PUBLISHED', reviewDueDate: '2026-11-01', createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'v2', documentMasterId: 'm1', documentId: 'POL-1', documentTitle: 'Leave policy', versionNumber: '2.0', status: 'IN_REVIEW', createdById: 'hr', createdAt: '2026-11-28T00:00:00.000Z' },
] as any[];
const base = { today: '2026-12-03', documents, versions, pending: [{ documentId: 'POL-1', title: 'Leave policy', versionNumber: '1.0' }] };
const keys = (g: ReturnType<typeof documentAttention>) => g.map((x) => x.key);

// an employee only sees what they must acknowledge
const employee = documentAttention({ ...base, who: { uid: 'e', perms: ['doc.acknowledge'] } });
assert.deepEqual(keys(employee), ['ack']);
assert.equal(attentionCount(employee), 1);

// an approver sees the review queue and overdue re-reviews
const approver = documentAttention({ ...base, who: { uid: 'a', perms: ['doc.review', 'doc.publish'] } });
assert.ok(keys(approver).includes('review'), keys(approver).join());
assert.ok(approver.find((g) => g.key === 'due')!.items[0].urgent);

// an author does not get told to review
const author = documentAttention({ ...base, pending: [], who: { uid: 'hr', perms: ['doc.create'] } });
assert.equal(keys(author).includes('review'), false);

assert.deepEqual(documentAttention({ today: base.today, documents: [], versions: [], pending: [], who: { uid: 'a', isCompanyAdmin: true } }), []);
console.log('document attention tests passed');
