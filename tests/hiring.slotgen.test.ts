/** Bulk interview slots: back-to-back start times. */
import assert from 'node:assert/strict';
import { generateSlots } from '../shared/slotGen.ts';

const now = new Date(2026, 11, 15, 12, 0).getTime();
const local = (iso: string) => { const d = new Date(iso); return `${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

assert.deepEqual(generateSlots({ dates: ['2026-12-16'], from: '13:00', to: '16:00', minutes: 60, now }).map(local), ['16 13:00', '16 14:00', '16 15:00']);
assert.deepEqual(generateSlots({ dates: ['2026-12-16'], from: '13:00', to: '14:00', minutes: 45, now }).map(local), ['16 13:00']);
assert.deepEqual(generateSlots({ dates: ['2026-12-15'], from: '11:00', to: '14:00', minutes: 60, now }).map(local), ['15 12:00', '15 13:00'].filter((x) => x !== '15 12:00'), 'past and current times are left out');
assert.equal(generateSlots({ dates: ['2026-12-16'], from: '16:00', to: '13:00', minutes: 60, now }).length, 0, 'end before start');
assert.equal(generateSlots({ dates: ['2026-12-16'], from: '13:00', to: '16:00', minutes: 5, now }).length, 0, 'too short');
assert.equal(generateSlots({ dates: ['2026-12-16', '2026-12-17'], from: '13:00', to: '16:00', minutes: 60, now }).length, 6);
assert.equal(generateSlots({ dates: ['2026-12-16', '2026-12-16'], from: '13:00', to: '16:00', minutes: 60, now }).length, 3, 'no duplicates');
console.log('hiring.slotgen: ok');
