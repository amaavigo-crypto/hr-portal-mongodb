/** A company sends its email from its own mailbox (Gmail, Microsoft 365 or SMTP) and falls back to the shared one. */
import assert from 'node:assert/strict';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import {
  routeMailSender, sendViaCompany, encryptSecret, decryptSecret, signMailState, verifyMailState,
  __setMailNet, __setMailTransport, __setMailDns, __clearMailCache, assertPublicHost,
} from '../api/_lib/companyMailer.ts';
import { dispatchLiveEmail } from '../api/_lib/serverEmail.ts';
import { routeEmail } from '../api/_lib/emailGate.ts';

const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } });
const tok = (uid: string, o: { adm?: boolean; cid?: string; perms?: string[] } = {}) =>
  ({ authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@acme.com`, cid: o.cid || 'c1', cs: 'ACTIVE', perms: o.perms || [], adm: o.adm === true })).toString('base64')}` });
const ADMIN = tok('admin', { adm: true });
const STAFF = tok('staff');
const call = (h: any, method: string, action: string, body: any = {}, query: any = {}) => routeMailSender({ method, action, headers: h, body, query, origin: 'https://app.test' })!;
fdb.seed('companies', 'c1', { status: 'ACTIVE', name: 'Acme' });
fdb.seed('companies', 'c2', { status: 'ACTIVE', name: 'Other' });

// ---- pretend providers
const net: { method: string; url: string; body: any; auth: string }[] = [];
let revoked = false;
const jwt = (p: any) => `x.${Buffer.from(JSON.stringify(p)).toString('base64url')}.y`;
__setMailNet(async (url: string, init: any = {}) => {
  const body = typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : init.body;
  net.push({ method: init.method || 'GET', url, body, auth: init.headers?.Authorization || '' });
  const reply = (status: number, j: any) => ({ ok: status < 300, status, json: async () => j, text: async () => JSON.stringify(j) });
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    const p = new URLSearchParams(String(init.body));
    if (p.get('grant_type') === 'authorization_code') return reply(200, { access_token: 'g-at', refresh_token: 'g-rt-SECRET', expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/gmail.send', id_token: jwt({ email: 'HR@Acme.com' }) });
    return revoked ? reply(400, { error: 'invalid_grant' }) : reply(200, { access_token: 'g-at2', expires_in: 3600 });
  }
  if (url.startsWith('https://oauth2.googleapis.com/revoke')) return reply(200, {});
  if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages/send')) return reply(200, { id: 'gm1' });
  if (url.includes('login.microsoftonline.com') && url.endsWith('/token')) {
    const p = new URLSearchParams(String(init.body));
    if (p.get('grant_type') === 'authorization_code') return reply(200, { access_token: 'm-at', refresh_token: 'm-rt-SECRET', expires_in: 3600, scope: 'Mail.Send User.Read openid profile email', id_token: jwt({ preferred_username: 'people@Acme.com' }) });
    return revoked ? reply(400, { error: 'invalid_grant' }) : reply(200, { access_token: 'm-at2', refresh_token: 'm-rt-NEW', expires_in: 3600 });
  }
  if (url === 'https://graph.microsoft.com/v1.0/me/sendMail') return reply(202, {});
  return reply(404, {});
});
const smtpSent: any[] = [];
let smtpVerifyFails = false;
__setMailTransport((opts: any) => ({
  verify: async () => { if (smtpVerifyFails) throw new Error('535 bad login'); },
  sendMail: async (m: any) => { smtpSent.push({ opts, m }); return { messageId: '<smtp1@x>' }; },
}));
__setMailDns(async (h: string) => (h === 'smtp.private.test' ? ['10.0.0.5'] : h === 'localhost' ? ['127.0.0.1'] : h === 'nope.test' ? [] : ['203.0.113.10']));

const msg = { to: 'cand@x.com', subject: 'Interview', text: 'Hi', html: '<p>Hi</p>', fromName: 'Acme' };

async function main() {
  process.env.GOOGLE_CLIENT_ID = 'gid'; process.env.GOOGLE_CLIENT_SECRET = 'gsec'; process.env.MAIL_TOKEN_KEY = 'a-long-random-test-key-for-mail';
  process.env.MS_OAUTH_CLIENT_ID = 'mid'; process.env.MS_OAUTH_CLIENT_SECRET = 'msec'; process.env.APP_BASE_URL = 'https://app.test';
  delete process.env.SMTP_USER; delete process.env.SMTP_PASS;

  // ---- encryption and state
  const box = encryptSecret('pw');
  assert.equal(decryptSecret(box), 'pw');
  assert.ok(!JSON.stringify(box).includes('pw'));
  assert.throws(() => decryptSecret({ ...box, tag: encryptSecret('z').tag }));
  const st = signMailState({ cid: 'c1', uid: 'u', provider: 'google' });
  assert.deepEqual(verifyMailState(st), { cid: 'c1', uid: 'u', provider: 'google' });
  assert.equal(verifyMailState(st.slice(0, -2) + 'xx'), null);
  assert.equal(verifyMailState(signMailState({ cid: 'c1', uid: 'u', provider: 'google' }, -1)), null);

  // ---- nothing connected: shared mailbox, Reply-To only
  assert.deepEqual(await sendViaCompany('c1', msg), { handled: false });
  const s0 = await call(STAFF, 'GET', 'mail-status');
  assert.equal(s0.json.connected, false); assert.equal(s0.json.canManage, false); assert.deepEqual(s0.json.platform, { google: true, microsoft: true, smtp: true });
  assert.equal((await call(STAFF, 'POST', 'mail-smtp-save', {})).status, 403, 'staff cannot change the sender');
  assert.equal((await call(STAFF, 'POST', 'mail-connect', { provider: 'google' })).status, 403);
  assert.equal((await call({}, 'GET', 'mail-status')).status, 401);
  assert.equal((await call(ADMIN, 'POST', 'mail-reply-to-save', { replyTo: 'not an email' })).status, 400);
  assert.equal((await call(ADMIN, 'POST', 'mail-reply-to-save', { replyTo: 'HR@Acme.com' })).json.replyTo, 'hr@acme.com');
  assert.deepEqual(await sendViaCompany('c1', msg), { handled: false, replyTo: 'hr@acme.com' });

  // ---- SMTP: safety checks, then save
  const smtp = { host: 'smtp.acme.com', port: 587, user: 'hr@acme.com', pass: 'S3cret!', fromEmail: 'hr@acme.com' };
  assert.equal((await call(ADMIN, 'POST', 'mail-smtp-save', { ...smtp, port: 22 })).status, 400, 'odd ports refused');
  assert.equal((await call(ADMIN, 'POST', 'mail-smtp-save', { ...smtp, host: 'smtp.private.test' })).status, 400, 'private network refused');
  assert.equal((await call(ADMIN, 'POST', 'mail-smtp-save', { ...smtp, host: '169.254.169.254' })).status, 400, 'metadata address refused');
  assert.equal((await call(ADMIN, 'POST', 'mail-smtp-save', { ...smtp, host: 'localhost' })).status, 400);
  assert.equal((await call(ADMIN, 'POST', 'mail-smtp-save', { ...smtp, host: 'nope.test' })).status, 400, 'unknown name refused');
  assert.equal((await call(ADMIN, 'POST', 'mail-smtp-save', { ...smtp, pass: '' })).status, 400);
  smtpVerifyFails = true;
  assert.equal((await call(ADMIN, 'POST', 'mail-smtp-save', smtp)).status, 400, 'a wrong password is not saved');
  assert.equal((await fdb.collection('integrationSecrets').doc('mail_c1').get()).data().kind, 'none', 'nothing saved but the Reply-To');
  smtpVerifyFails = false;
  const saved = await call(ADMIN, 'POST', 'mail-smtp-save', smtp);
  assert.equal(saved.status, 200); assert.equal(saved.json.kind, 'smtp'); assert.equal(saved.json.connected, true);
  assert.ok(!JSON.stringify(saved.json).includes('S3cret'), 'the password never comes back');
  const raw = await fdb.collection('integrationSecrets').doc('mail_c1').get();
  assert.ok(!JSON.stringify(raw.data()).includes('S3cret'), 'stored encrypted');
  assert.equal(raw.data().replyTo, 'hr@acme.com', 'Reply-To kept');

  // ---- sending over SMTP
  const r1 = await sendViaCompany('c1', msg);
  assert.equal(r1.ok, true); assert.equal(r1.provider, 'Company SMTP (hr@acme.com)');
  assert.equal(smtpSent.at(-1).m.from, '"Acme" <hr@acme.com>'); assert.equal(smtpSent.at(-1).m.replyTo, 'hr@acme.com');
  assert.equal(smtpSent.at(-1).opts.auth.pass, 'S3cret!'); assert.equal(smtpSent.at(-1).opts.host, 'smtp.acme.com');
  assert.deepEqual(await sendViaCompany('c2', msg), { handled: false }, 'another company does not use it');
  // saving again with a blank password keeps the old one
  assert.equal((await call(ADMIN, 'POST', 'mail-smtp-save', { ...smtp, pass: '' })).status, 200);
  assert.equal((await sendViaCompany('c1', msg)).ok, true);

  // ---- dispatchLiveEmail uses it, and falls back when it fails
  const d1 = await dispatchLiveEmail({ companyId: 'c1', to: 'cand@x.com', recipientName: 'Cand', subject: 'Hello', body: 'Hi', fromName: 'Acme' });
  assert.equal(d1.success, true); assert.match(d1.provider, /Company SMTP/);
  assert.equal((await dispatchLiveEmail({ to: 'cand@x.com', recipientName: 'C', subject: 'Hello', body: 'Hi' })).provider, 'Internal Enterprise Dispatcher', 'no company: shared path');
  const before = smtpSent.length;
  __setMailTransport(() => ({ sendMail: async () => { throw new Error('connection refused'); } }));
  const d2 = await dispatchLiveEmail({ companyId: 'c1', to: 'cand@x.com', recipientName: 'C', subject: 'Hello', body: 'Hi' });
  assert.equal(d2.success, true, 'falls back to the shared mailbox'); assert.equal(d2.provider, 'Internal Enterprise Dispatcher');
  assert.equal(smtpSent.length, before);

  // ---- the gate's test email goes through the company mailbox
  __setMailTransport((opts: any) => ({ verify: async () => {}, sendMail: async (m: any) => { smtpSent.push({ opts, m }); return { messageId: '<t>' }; } }));
  const t = await routeEmail({ method: 'POST', action: 'test', body: {}, headers: tok('admin', { adm: true }) });
  assert.equal(t.status, 200); assert.match(t.json.provider, /Company SMTP/);

  // ---- disconnect keeps Reply-To
  const off = await call(ADMIN, 'POST', 'mail-disconnect');
  assert.equal(off.json.connected, false); assert.equal(off.json.replyTo, 'hr@acme.com');
  assert.deepEqual(await sendViaCompany('c1', msg), { handled: false, replyTo: 'hr@acme.com' });

  // ---- Google (Gmail)
  const gc = await call(ADMIN, 'POST', 'mail-connect', { provider: 'google' });
  assert.equal(gc.status, 200);
  const gu = new URL(gc.json.url);
  assert.equal(gu.searchParams.get('scope'), 'openid email https://www.googleapis.com/auth/gmail.send');
  assert.equal(gu.searchParams.get('redirect_uri'), 'https://app.test/api/email/mail-oauth-callback');
  const gstate = gu.searchParams.get('state')!;
  assert.equal((await call({}, 'GET', 'mail-oauth-callback', {}, { code: 'good', state: 'tampered' })).json.__redirect, 'https://app.test/?mail=error&reason=expired');
  const gcb = await call({}, 'GET', 'mail-oauth-callback', {}, { code: 'good', state: gstate });
  assert.equal(gcb.status, 302); assert.match(gcb.json.__redirect, /mail=connected&provider=google/);
  const gs = await call(ADMIN, 'GET', 'mail-status');
  assert.equal(gs.json.kind, 'google'); assert.equal(gs.json.fromEmail, 'hr@acme.com');
  assert.ok(!JSON.stringify((await fdb.collection('integrationSecrets').doc('mail_c1').get()).data()).includes('g-rt-SECRET'), 'refresh token stored encrypted');
  const g1 = await sendViaCompany('c1', { ...msg, ics: { content: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR', method: 'REQUEST' } });
  assert.equal(g1.ok, true); assert.equal(g1.provider, 'Gmail (hr@acme.com)');
  const gsend = net.filter((n) => n.url.includes('messages/send')).at(-1)!;
  assert.equal(gsend.auth, 'Bearer g-at2');
  const mime = Buffer.from(gsend.body.raw, 'base64url').toString('utf8');
  assert.match(mime, /From: "?Acme"? <hr@acme.com>/); assert.match(mime, /To: cand@x.com/); assert.match(mime, /Reply-To: hr@acme.com/); assert.match(mime, /text\/calendar/);
  // revoked at Google: the company is marked for reconnect and the shared mailbox takes over
  revoked = true; __clearMailCache();
  const g2 = await sendViaCompany('c1', msg);
  assert.equal(g2.handled, true); assert.equal(g2.ok, false);
  assert.equal((await call(ADMIN, 'GET', 'mail-status')).json.needsReconnect, true);
  assert.deepEqual(await sendViaCompany('c1', msg), { handled: false, replyTo: 'hr@acme.com' });
  const g3 = await dispatchLiveEmail({ companyId: 'c1', to: 'cand@x.com', recipientName: 'C', subject: 'Hello', body: 'Hi' });
  assert.equal(g3.success, true);
  revoked = false;
  assert.equal((await call(ADMIN, 'POST', 'mail-disconnect')).json.connected, false);
  assert.ok(net.some((n) => n.url.startsWith('https://oauth2.googleapis.com/revoke')), 'revoked at Google');

  // ---- Microsoft 365
  const mc = await call(ADMIN, 'POST', 'mail-connect', { provider: 'microsoft' });
  const mu = new URL(mc.json.url);
  assert.equal(mu.hostname, 'login.microsoftonline.com'); assert.match(mu.pathname, /\/common\/oauth2\/v2.0\/authorize/);
  assert.match(mu.searchParams.get('scope')!, /Mail\.Send/);
  const mcb = await call({}, 'GET', 'mail-oauth-callback', {}, { code: 'good', state: mu.searchParams.get('state')! });
  assert.match(mcb.json.__redirect, /mail=connected&provider=microsoft/);
  assert.equal((await call(ADMIN, 'GET', 'mail-status')).json.fromEmail, 'people@acme.com');
  __clearMailCache();
  const m1 = await sendViaCompany('c1', { ...msg, ics: { content: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR', method: 'REQUEST' } });
  assert.equal(m1.ok, true); assert.equal(m1.provider, 'Microsoft 365 (people@acme.com)');
  const msend = net.filter((n) => n.url.endsWith('/me/sendMail')).at(-1)!;
  assert.equal(msend.auth, 'Bearer m-at2');
  assert.equal(msend.body.message.toRecipients[0].emailAddress.address, 'cand@x.com');
  assert.equal(msend.body.message.replyTo[0].emailAddress.address, 'hr@acme.com');
  assert.equal(msend.body.message.attachments[0].name, 'interview.ics');
  const stored = (await fdb.collection('integrationSecrets').doc('mail_c1').get()).data();
  assert.equal(decryptSecret(stored.secret), 'm-rt-NEW', 'the new Microsoft refresh token is kept');

  // ---- a connection made for one company cannot be started or finished for another
  assert.equal((await call(tok('x', { adm: true, cid: 'c2' }), 'GET', 'mail-status')).json.connected, false);
  const otherState = signMailState({ cid: 'c2', uid: 'x', provider: 'google' });
  await call({}, 'GET', 'mail-oauth-callback', {}, { code: 'good', state: otherState });
  assert.equal((await call(ADMIN, 'GET', 'mail-status')).json.kind, 'microsoft', 'c1 is untouched by a c2 callback');
  assert.equal((await call(tok('x', { adm: true, cid: 'c2' }), 'GET', 'mail-status')).json.kind, 'google');
  // missing provider settings: refused with a clear message
  delete process.env.MS_OAUTH_CLIENT_ID;
  assert.equal((await call(ADMIN, 'POST', 'mail-connect', { provider: 'microsoft' })).status, 409);
  // public-host helper
  assert.ok(await assertPublicHost('10.1.2.3')); assert.ok(await assertPublicHost('::1')); assert.ok(await assertPublicHost('fd00::1')); assert.equal(await assertPublicHost('8.8.8.8'), null);

  console.log('company mailer tests passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
