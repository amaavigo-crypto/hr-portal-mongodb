/**
 * Each company can send its HR email from its own mailbox instead of the platform's shared one.
 *
 * Three ways to connect (a Company Admin does it under Administration > Integrations > Email sender):
 *   google      "Connect Gmail / Google Workspace" (OAuth, permission: send email only)
 *   microsoft   "Connect Microsoft 365 / Outlook" (OAuth, permission: send email only)
 *   smtp        host, port, user and password of any mail server (the password is encrypted; it is never sent back to the browser)
 *
 * One connection per company is stored, encrypted, in the server-only collection `integrationSecrets` (document `mail_<companyId>`).
 * dispatchLiveEmail (serverEmail.ts) asks sendViaCompany first. With no connection, or when the company's own mailbox fails,
 * the platform's shared mailbox sends the message, with the company name as sender name and the company's Reply-To address (if set),
 * so email never stops because a company's connection broke.
 *
 * Actions (reached through emailGate.ts as /api/email/<action>):
 *   mail-status           what is connected and what this deployment supports
 *   mail-connect          Company Admin: returns the Google or Microsoft sign-in address   { provider }
 *   mail-oauth-callback   the provider sends the browser back here (no sign-in header; the signed `state` is the credential)
 *   mail-smtp-save        Company Admin: tests the server, then saves it                    { host, port, secure, user, pass, fromEmail }
 *   mail-reply-to-save    Company Admin: Reply-To address for mail sent from the shared mailbox   { replyTo }
 *   mail-disconnect       Company Admin: forgets the connection (and revokes the Google token)
 *
 * Deployment variables (set once by the platform owner; each provider is simply unavailable until its variables are set):
 *   MAIL_TOKEN_KEY (or GOOGLE_TOKEN_KEY)   any long random text; encrypts stored secrets and signs the sign-in `state`
 *   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET Google OAuth client with the Gmail API enabled (the same client as Calendar works)
 *   MS_OAUTH_CLIENT_ID, MS_OAUTH_CLIENT_SECRET   Microsoft Entra app (multi-tenant) with delegated permission Mail.Send
 *   MS_OAUTH_TENANT                        optional, default `common`
 *   APP_BASE_URL                           public address; redirect address is <APP_BASE_URL>/api/email/mail-oauth-callback
 *                                          (or set MAIL_REDIRECT_URI to use another address, which must match the provider exactly)
 */
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import nodemailer from 'nodemailer';
import { adminDb } from './firebaseAdmin.js';
import { authErrorResponse, requireActiveTenant, type AuthContext } from './authContext.js';

type Result = { status: number; json: any };
type Box = { iv: string; tag: string; data: string };
const db = () => adminDb();
const env = (k: string) => (process.env[k] || '').trim();
const nowMs = () => Date.now();
const ok = (extra: Record<string, any> = {}): Result => ({ status: 200, json: { success: true, ...extra } });
const fail = (status: number, error: string, extra: Record<string, any> = {}): Result => ({ status, json: { success: false, error, ...extra } });

export type MailKind = 'google' | 'microsoft' | 'smtp';
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const GOOGLE_SCOPES = ['openid', 'email', GMAIL_SEND_SCOPE];
const MS_SCOPES = ['openid', 'email', 'profile', 'offline_access', 'https://graph.microsoft.com/Mail.Send'];
const SECRETS = 'integrationSecrets';
const docId = (cid: string) => `mail_${cid}`;
const EMAIL_RE = /^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]+$/;
const ALLOWED_PORTS = [25, 465, 587, 2525];

const keyText = () => env('MAIL_TOKEN_KEY') || env('GOOGLE_TOKEN_KEY');
export const mailKeyReady = () => keyText().length >= 16;
export const googleMailReady = () => !!(env('GOOGLE_CLIENT_ID') && env('GOOGLE_CLIENT_SECRET') && mailKeyReady());
export const microsoftMailReady = () => !!(env('MS_OAUTH_CLIENT_ID') && env('MS_OAUTH_CLIENT_SECRET') && mailKeyReady());

// ------------------------------------------------------------------ test hooks

type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json: () => Promise<any>; text: () => Promise<string> }>;
const realFetch: FetchLike = (url, init) => fetch(url, init) as any;
let netFetch: FetchLike = realFetch;
/** Tests replace the network. */
export const __setMailNet = (f: FetchLike | null) => { netFetch = f || realFetch; };
type TransportFactory = (opts: any) => { sendMail: (m: any) => Promise<any>; verify?: () => Promise<any> };
let makeTransport: TransportFactory = (o) => nodemailer.createTransport(o) as any;
/** Tests replace the SMTP transport so nothing leaves the machine. */
export const __setMailTransport = (f: TransportFactory | null) => { makeTransport = f || ((o) => nodemailer.createTransport(o) as any); };
const realLookup = async (host: string) => (await dns.lookup(host, { all: true })).map((a) => a.address);
let lookup: (host: string) => Promise<string[]> = realLookup;
export const __setMailDns = (f: ((host: string) => Promise<string[]>) | null) => { lookup = f || realLookup; };
const tokenCache = new Map<string, { token: string; until: number }>();
export const __clearMailCache = () => tokenCache.clear();

async function timed(url: string, init: any, ms = 12000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try { return await netFetch(url, { ...init, signal: c.signal }); } finally { clearTimeout(t); }
}

// ------------------------------------------------------------------ encryption and signed state

const aesKey = () => crypto.createHash('sha256').update(`mailenc:${keyText()}`).digest();
const macKey = () => crypto.createHash('sha256').update(`mailmac:${keyText()}`).digest();
const b64u = (b: Buffer) => b.toString('base64url');

export function encryptSecret(plain: string): Box {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', aesKey(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return { iv: b64u(iv), tag: b64u(c.getAuthTag()), data: b64u(data) };
}
export function decryptSecret(box: Box): string {
  const d = crypto.createDecipheriv('aes-256-gcm', aesKey(), Buffer.from(box.iv, 'base64url'));
  d.setAuthTag(Buffer.from(box.tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(box.data, 'base64url')), d.final()]).toString('utf8');
}

export function signMailState(p: { cid: string; uid: string; provider: 'google' | 'microsoft' }, ttlMs = 10 * 60_000): string {
  const body = b64u(Buffer.from(JSON.stringify({ ...p, exp: nowMs() + ttlMs, n: crypto.randomBytes(6).toString('hex') })));
  return `${body}.${b64u(crypto.createHmac('sha256', macKey()).update(body).digest())}`;
}
export function verifyMailState(state: string): { cid: string; uid: string; provider: 'google' | 'microsoft' } | null {
  const [body, sig] = String(state || '').split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', macKey()).update(body).digest();
  let got: Buffer;
  try { got = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!p || typeof p.cid !== 'string' || typeof p.uid !== 'string' || typeof p.exp !== 'number' || p.exp < nowMs()) return null;
    if (p.provider !== 'google' && p.provider !== 'microsoft') return null;
    return { cid: p.cid, uid: p.uid, provider: p.provider };
  } catch { return null; }
}

// ------------------------------------------------------------------ stored connection

interface MailSecret {
  companyId: string;
  /** `none` = only a Reply-To address is saved, nothing is connected. */
  kind: MailKind | 'none';
  fromEmail: string;
  status: 'CONNECTED' | 'NEEDS_RECONNECT';
  secret?: Box;
  smtp?: { host: string; port: number; secure: boolean; user: string };
  replyTo?: string;
  connectedBy?: string;
  connectedAt?: string;
  note?: string;
}
async function readDoc(cid: string): Promise<MailSecret | null> {
  const s = await db().collection(SECRETS).doc(docId(cid)).get();
  const d = s.exists ? (s.data() as MailSecret) : null;
  return d && d.companyId === cid ? d : null;
}
const writeDoc = (cid: string, d: MailSecret) => db().collection(SECRETS).doc(docId(cid)).set(d);

export async function mailStatus(cid: string) {
  const d = await readDoc(cid);
  const connected = !!d && d.kind !== 'none' && d.status === 'CONNECTED';
  return {
    platform: { google: googleMailReady(), microsoft: microsoftMailReady(), smtp: mailKeyReady() },
    kind: d && d.kind !== 'none' ? d.kind : '',
    connected,
    needsReconnect: !!d && d.kind !== 'none' && d.status === 'NEEDS_RECONNECT',
    fromEmail: d && d.kind !== 'none' ? d.fromEmail : '',
    smtpHost: d?.kind === 'smtp' ? `${d.smtp?.host}:${d.smtp?.port}` : '',
    connectedAt: d?.connectedAt || '',
    note: d?.note || '',
    replyTo: d?.replyTo || '',
  };
}

// ------------------------------------------------------------------ SMTP safety

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v === '::1' || v === '::') return true;
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb');
}

/** A company's mail server must be on the public internet: the platform's own network is off limits. */
export async function assertPublicHost(host: string): Promise<string | null> {
  if (!host || host.length > 253 || /[\s/\\@]/.test(host)) return 'Enter the mail server name, for example smtp.yourcompany.com.';
  const addrs = net.isIP(host) ? [host] : await lookup(host).catch(() => [] as string[]);
  if (!addrs.length) return `The server name "${host}" could not be found.`;
  if (addrs.some(isPrivateIp)) return 'That address is on a private network. Use your mail provider\'s public server name.';
  return null;
}

const smtpOptions = (s: NonNullable<MailSecret['smtp']>, pass: string) => ({
  host: s.host, port: s.port, secure: s.secure, auth: { user: s.user, pass },
  connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  tls: { minVersion: 'TLSv1.2' as const },
});

// ------------------------------------------------------------------ access tokens (OAuth)

const redirectUri = (origin?: string) => env('MAIL_REDIRECT_URI') || `${(env('APP_BASE_URL') || origin || '').replace(/\/+$/, '')}/api/email/mail-oauth-callback`;
const homeUrl = (origin?: string) => `${(env('APP_BASE_URL') || origin || '').replace(/\/+$/, '')}/`;
const msTenant = () => env('MS_OAUTH_TENANT') || 'common';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const msToken = () => `https://login.microsoftonline.com/${encodeURIComponent(msTenant())}/oauth2/v2.0/token`;

async function accessToken(cid: string, d: MailSecret): Promise<{ token?: string; error?: string; revoked?: boolean }> {
  const hit = tokenCache.get(cid);
  if (hit && hit.until > nowMs() + 60_000) return { token: hit.token };
  if (!d.secret) return { error: 'The email connection is incomplete.', revoked: true };
  let refresh = '';
  try { refresh = decryptSecret(d.secret); } catch { return { error: 'The stored email connection could not be read.', revoked: true }; }
  const google = d.kind === 'google';
  try {
    const r = await timed(google ? GOOGLE_TOKEN : msToken(), {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(google
        ? { client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), refresh_token: refresh, grant_type: 'refresh_token' }
        : { client_id: env('MS_OAUTH_CLIENT_ID'), client_secret: env('MS_OAUTH_CLIENT_SECRET'), refresh_token: refresh, grant_type: 'refresh_token', scope: MS_SCOPES.join(' ') }).toString(),
    });
    const j: any = await r.json().catch(() => ({}));
    if (j.access_token) {
      tokenCache.set(cid, { token: j.access_token, until: nowMs() + Math.max(120, Number(j.expires_in) || 3000) * 1000 });
      // Microsoft hands out a new refresh token now and then; keep the newest.
      if (!google && typeof j.refresh_token === 'string' && j.refresh_token !== refresh) await writeDoc(cid, { ...d, secret: encryptSecret(j.refresh_token) });
      return { token: j.access_token };
    }
    if (j.error === 'invalid_grant') return { error: 'The provider no longer accepts the connection.', revoked: true };
    return { error: `The provider did not give access (${j.error || r.status}).` };
  } catch (e: any) { return { error: `Could not reach the provider (${e?.message || 'network'}).` }; }
}

// ------------------------------------------------------------------ sending

export interface OutMessage {
  to: string; subject: string; text: string; html: string;
  /** Sender name shown to the reader (the company). */
  fromName?: string;
  ics?: { content: string; method: 'REQUEST' | 'CANCEL' };
}
export interface CompanySendResult {
  /** True when the company has its own connection (even if sending failed). False: use the shared mailbox. */
  handled: boolean; ok?: boolean; provider?: string; messageId?: string; error?: string;
  /** Reply-To for the shared mailbox when the company has set one. */
  replyTo?: string;
}

const cleanName = (n?: string) => (n || '').replace(/["<>\r\n]/g, '').trim().slice(0, 80);
const fromHeader = (name: string | undefined, email: string) => (cleanName(name) ? `"${cleanName(name)}" <${email}>` : email);

async function sendGoogle(cid: string, d: MailSecret, m: OutMessage): Promise<{ ok: boolean; messageId?: string; error?: string; revoked?: boolean }> {
  const at = await accessToken(cid, d);
  if (!at.token) return { ok: false, error: at.error, revoked: at.revoked };
  const built = await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' } as any).sendMail({
    from: fromHeader(m.fromName, d.fromEmail), to: m.to, subject: m.subject, text: m.text, html: m.html, ...(d.replyTo ? { replyTo: d.replyTo } : {}),
    ...(m.ics ? { icalEvent: { method: m.ics.method, content: m.ics.content, filename: 'interview.ics' } } : {}),
  });
  try {
    const r = await timed('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST', headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: (built as any).message.toString('base64url') }),
    });
    const j: any = await r.json().catch(() => ({}));
    if (r.ok && j.id) return { ok: true, messageId: j.id };
    if (r.status === 401) tokenCache.delete(cid);
    return { ok: false, error: `Gmail did not send the message (${j?.error?.message || r.status}).`, revoked: r.status === 401 || (r.status === 403 && /insufficient|scope/i.test(String(j?.error?.message))) };
  } catch (e: any) { return { ok: false, error: `Could not reach Gmail (${e?.message || 'network'}).` }; }
}

async function sendMicrosoft(cid: string, d: MailSecret, m: OutMessage): Promise<{ ok: boolean; messageId?: string; error?: string; revoked?: boolean }> {
  const at = await accessToken(cid, d);
  if (!at.token) return { ok: false, error: at.error, revoked: at.revoked };
  const message: any = {
    subject: m.subject, body: { contentType: 'HTML', content: m.html },
    toRecipients: [{ emailAddress: { address: m.to } }],
    ...(d.replyTo ? { replyTo: [{ emailAddress: { address: d.replyTo } }] } : {}),
    ...(m.ics ? { attachments: [{ '@odata.type': '#microsoft.graph.fileAttachment', name: 'interview.ics', contentType: `text/calendar; method=${m.ics.method}`, contentBytes: Buffer.from(m.ics.content, 'utf8').toString('base64') }] } : {}),
  };
  try {
    const r = await timed('https://graph.microsoft.com/v1.0/me/sendMail', {
      method: 'POST', headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, saveToSentItems: true }),
    });
    if (r.status === 202 || r.ok) return { ok: true, messageId: `graph-${nowMs()}` };
    const j: any = await r.json().catch(() => ({}));
    if (r.status === 401) tokenCache.delete(cid);
    return { ok: false, error: `Microsoft did not send the message (${j?.error?.message || r.status}).`, revoked: r.status === 401 };
  } catch (e: any) { return { ok: false, error: `Could not reach Microsoft (${e?.message || 'network'}).` }; }
}

async function sendSmtp(d: MailSecret, m: OutMessage): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  if (!d.smtp || !d.secret) return { ok: false, error: 'The mail server settings are incomplete.' };
  try {
    const bad = await assertPublicHost(d.smtp.host);
    if (bad) return { ok: false, error: bad };
    const info = await makeTransport(smtpOptions(d.smtp, decryptSecret(d.secret))).sendMail({
      from: fromHeader(m.fromName, d.fromEmail), to: m.to, subject: m.subject, text: m.text, html: m.html, ...(d.replyTo ? { replyTo: d.replyTo } : {}),
      ...(m.ics ? { icalEvent: { method: m.ics.method, content: m.ics.content, filename: 'interview.ics' } } : {}),
    });
    return { ok: true, messageId: info?.messageId };
  } catch (e: any) { return { ok: false, error: `The mail server did not accept the message (${String(e?.message || 'error').slice(0, 160)}).` }; }
}

/**
 * Sends through the company's own connection. Never throws.
 * `handled: false` means there is no usable connection, so the caller uses the shared mailbox (with `replyTo`, if given).
 */
export async function sendViaCompany(cid: string, m: OutMessage): Promise<CompanySendResult> {
  let d: MailSecret | null = null;
  try { d = await readDoc(cid); } catch { return { handled: false }; }
  if (!d) return { handled: false };
  const replyTo = d.replyTo || undefined;
  if (d.kind === 'none' || !mailKeyReady()) return { handled: false, replyTo };
  if (d.status !== 'CONNECTED') return { handled: false, replyTo };
  if (d.kind === 'google' && !googleMailReady()) return { handled: false, replyTo };
  if (d.kind === 'microsoft' && !microsoftMailReady()) return { handled: false, replyTo };
  const r: { ok: boolean; messageId?: string; error?: string; revoked?: boolean } =
    d.kind === 'google' ? await sendGoogle(cid, d, m) : d.kind === 'microsoft' ? await sendMicrosoft(cid, d, m) : await sendSmtp(d, m);
  if (r.ok) return { handled: true, ok: true, provider: `${label(d.kind)} (${d.fromEmail})`, messageId: r.messageId };
  if (r.revoked) {
    tokenCache.delete(cid);
    await writeDoc(cid, { ...d, status: 'NEEDS_RECONNECT', note: r.error || 'The connection stopped working.' }).catch(() => undefined);
  }
  console.warn(`[Mail] ${d.kind} send failed for ${cid}:`, r.error);
  return { handled: true, ok: false, error: r.error, provider: `${label(d.kind)} (${d.fromEmail})`, replyTo };
}
const label = (k: MailKind | 'none') => (k === 'google' ? 'Gmail' : k === 'microsoft' ? 'Microsoft 365' : 'Company SMTP');

// ------------------------------------------------------------------ routes

export interface MailRequest { method: string; action: string; query: Record<string, any>; body?: any; headers: Record<string, any>; origin?: string }
const ACTIONS = ['mail-status', 'mail-connect', 'mail-oauth-callback', 'mail-smtp-save', 'mail-reply-to-save', 'mail-disconnect'];
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function idEmail(idToken: unknown): string {
  try {
    const p = JSON.parse(Buffer.from(String(idToken || '').split('.')[1], 'base64url').toString('utf8'));
    const e = p.email || p.preferred_username || '';
    return typeof e === 'string' ? e.toLowerCase() : '';
  } catch { return ''; }
}

async function callback(r: MailRequest): Promise<Result> {
  const back = (q: string) => ({ status: 302, json: { __redirect: `${homeUrl(r.origin)}?${q}` } });
  const state = verifyMailState(String(r.query.state || ''));
  if (!state) return back('mail=error&reason=expired');
  if (r.query.error) return back(`mail=error&reason=${encodeURIComponent(String(r.query.error).slice(0, 60))}`);
  const code = String(r.query.code || '');
  if (!code) return back('mail=error&reason=nocode');
  const google = state.provider === 'google';
  if (!(google ? googleMailReady() : microsoftMailReady())) return back('mail=error&reason=notready');
  try {
    const co = await db().collection('companies').doc(state.cid).get();
    if (!co.exists || co.get('status') !== 'ACTIVE') return back('mail=error&reason=company');
    const tr = await timed(google ? GOOGLE_TOKEN : msToken(), {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(google
        ? { code, client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), redirect_uri: redirectUri(r.origin), grant_type: 'authorization_code' }
        : { code, client_id: env('MS_OAUTH_CLIENT_ID'), client_secret: env('MS_OAUTH_CLIENT_SECRET'), redirect_uri: redirectUri(r.origin), grant_type: 'authorization_code', scope: MS_SCOPES.join(' ') }).toString(),
    });
    const tj: any = await tr.json().catch(() => ({}));
    if (!tj.refresh_token) return back(`mail=error&reason=${encodeURIComponent(tj.error || 'norefresh')}`);
    const granted = String(tj.scope || '').toLowerCase().split(' ');
    const canSend = google ? granted.includes(GMAIL_SEND_SCOPE) : granted.includes('mail.send') || granted.includes('https://graph.microsoft.com/mail.send');
    if (!canSend) return back('mail=error&reason=scope');
    const email = idEmail(tj.id_token);
    if (!EMAIL_RE.test(email)) return back('mail=error&reason=noemail');
    const prev = await readDoc(state.cid);
    await writeDoc(state.cid, {
      companyId: state.cid, kind: state.provider, fromEmail: email, status: 'CONNECTED', secret: encryptSecret(tj.refresh_token),
      ...(prev?.replyTo ? { replyTo: prev.replyTo } : {}), connectedBy: state.uid, connectedAt: new Date(nowMs()).toISOString(),
    });
    tokenCache.delete(state.cid);
    return back(`mail=connected&provider=${state.provider}`);
  } catch (e: any) {
    console.warn('[Mail] callback failed:', e?.message || e);
    return back('mail=error&reason=failed');
  }
}

async function smtpSave(cid: string, ctx: AuthContext, b: any): Promise<Result> {
  if (!mailKeyReady()) return fail(409, 'This deployment cannot store mail passwords yet. The platform owner needs to set MAIL_TOKEN_KEY.');
  const prev = await readDoc(cid);
  const host = str(b.host, 253).toLowerCase();
  const port = Number(b.port);
  const user = str(b.user, 200);
  const fromEmail = str(b.fromEmail, 200).toLowerCase() || (EMAIL_RE.test(user) ? user.toLowerCase() : '');
  let pass = typeof b.pass === 'string' ? b.pass.replace(/[\r\n]/g, '').slice(0, 300) : '';
  if (!ALLOWED_PORTS.includes(port)) return fail(400, `Use port ${ALLOWED_PORTS.join(', ')}. Most providers use 587 (or 465 with SSL).`);
  if (!user) return fail(400, 'Enter the user name for the mail server.');
  if (!EMAIL_RE.test(fromEmail)) return fail(400, 'Enter the email address the messages should come from.');
  let secret: Box | undefined;
  if (!pass && prev?.kind === 'smtp' && prev.secret && prev.smtp?.user === user && prev.smtp?.host === host) { secret = prev.secret; try { pass = decryptSecret(prev.secret); } catch { secret = undefined; } }
  if (!pass) return fail(400, 'Enter the password (for Gmail or Microsoft use an app password).');
  const bad = await assertPublicHost(host);
  if (bad) return fail(400, bad);
  const smtp = { host, port, secure: b.secure === true || port === 465, user };
  try {
    const t = makeTransport(smtpOptions(smtp, pass));
    if (t.verify) await t.verify();
  } catch (e: any) { return fail(400, `The mail server refused the sign-in (${String(e?.message || 'error').slice(0, 160)}). Check the server, port, user and password.`); }
  await writeDoc(cid, {
    companyId: cid, kind: 'smtp', fromEmail, status: 'CONNECTED', smtp, secret: secret || encryptSecret(pass),
    ...(prev?.replyTo ? { replyTo: prev.replyTo } : {}), connectedBy: ctx.uid, connectedAt: new Date(nowMs()).toISOString(),
  });
  return ok(await mailStatus(cid));
}

export async function routeMailSender(r: MailRequest): Promise<Result | null> {
  if (!ACTIONS.includes(r.action)) return null;
  try {
    if (r.action === 'mail-oauth-callback') return r.method === 'GET' ? await callback(r) : fail(405, 'Method not allowed.');
    const ctx = await requireActiveTenant(r.headers);
    const cid = ctx.companyId;
    if (!cid) return fail(403, 'Open this as a company user.');
    if (r.action === 'mail-status') {
      if (r.method !== 'GET') return fail(405, 'Method not allowed. Use GET.');
      return ok({ ...(await mailStatus(cid)), canManage: ctx.isCompanyAdmin });
    }
    if (r.method !== 'POST') return fail(405, 'Method not allowed. Use POST.');
    if (!ctx.isCompanyAdmin) return fail(403, 'Only a Company Admin can change how this company sends email.');
    const b = r.body && typeof r.body === 'object' ? r.body : {};
    if (r.action === 'mail-connect') {
      const provider = b.provider === 'microsoft' ? 'microsoft' : b.provider === 'google' ? 'google' : '';
      if (!provider) return fail(400, 'Choose Google or Microsoft.');
      if (!(provider === 'google' ? googleMailReady() : microsoftMailReady())) return fail(409, `${provider === 'google' ? 'Google' : 'Microsoft'} sign-in is not set up on this deployment yet. The platform owner needs to add its settings first.`);
      const state = signMailState({ cid, uid: ctx.uid, provider });
      const url = provider === 'google'
        ? 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: env('GOOGLE_CLIENT_ID'), redirect_uri: redirectUri(r.origin), response_type: 'code', scope: GOOGLE_SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state }).toString()
        : `https://login.microsoftonline.com/${encodeURIComponent(msTenant())}/oauth2/v2.0/authorize?` + new URLSearchParams({ client_id: env('MS_OAUTH_CLIENT_ID'), redirect_uri: redirectUri(r.origin), response_type: 'code', response_mode: 'query', scope: MS_SCOPES.join(' '), prompt: 'select_account', state }).toString();
      return ok({ url });
    }
    if (r.action === 'mail-smtp-save') return await smtpSave(cid, ctx, b);
    if (r.action === 'mail-reply-to-save') {
      const replyTo = str(b.replyTo, 200).toLowerCase();
      if (replyTo && !EMAIL_RE.test(replyTo)) return fail(400, 'Enter a valid email address, or leave it empty.');
      const d = (await readDoc(cid)) || { companyId: cid, kind: 'none' as const, fromEmail: '', status: 'CONNECTED' as const };
      const next: MailSecret = { ...d };
      if (replyTo) next.replyTo = replyTo; else delete next.replyTo;
      await writeDoc(cid, next);
      return ok(await mailStatus(cid));
    }
    // mail-disconnect
    const d = await readDoc(cid);
    if (d && d.kind !== 'none') {
      if (d.kind === 'google' && d.secret) {
        try { await timed('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: decryptSecret(d.secret) }).toString() }, 6000); } catch { /* forgetting it here is what matters */ }
      }
      if (d.replyTo) await writeDoc(cid, { companyId: cid, kind: 'none', fromEmail: '', status: 'CONNECTED', replyTo: d.replyTo });
      else await db().collection(SECRETS).doc(docId(cid)).delete();
    }
    tokenCache.delete(cid);
    return ok(await mailStatus(cid));
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return { status: known.status, json: known.json };
    console.error('[Mail] route error:', err);
    return fail(500, err?.message || 'Email request failed.');
  }
}
