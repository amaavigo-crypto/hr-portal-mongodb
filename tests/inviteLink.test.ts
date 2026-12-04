/** The invitation link opens the app's own page and keeps Firebase's one-time code. */
import assert from 'node:assert/strict';
import { appPasswordLink } from '../api/_lib/inviteLink.ts';

const fb = 'https://x.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=ab-C_1&apiKey=k';
assert.equal(appPasswordLink(fb, 'https://hr.example.com'), 'https://hr.example.com/set-password#code=ab-C_1');
assert.equal(appPasswordLink(fb, 'http://hr.example.com'), 'https://hr.example.com/set-password#code=ab-C_1');
assert.equal(appPasswordLink(fb, 'http://localhost:3000'), 'http://localhost:3000/set-password#code=ab-C_1');
assert.equal(appPasswordLink('https://reset.example/a@b.com', 'https://hr.example.com'), 'https://reset.example/a@b.com');
assert.equal(appPasswordLink(fb, 'not a url'), fb);
console.log('invite link tests passed');
