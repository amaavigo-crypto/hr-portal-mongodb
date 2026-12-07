import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Mail } from 'lucide-react';
import { mailSenderService, type MailSenderStatus } from '../services/mailSenderService';

const input =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#6050D0] focus:outline-none focus:ring-2 focus:ring-[#6050D0]/20';
const primaryBtn =
  'inline-flex items-center gap-2 rounded-xl bg-[#6050D0] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#5243BE] disabled:opacity-60';
const ghostBtn =
  'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50';

const REASONS: Record<string, string> = {
  access_denied: 'Sign-in was cancelled.',
  expired: 'The sign-in took too long. Please try again.',
  scope: 'The permission to send email was not granted. When asked, allow sending email.',
  norefresh: 'The provider did not give a lasting connection. Press Connect again and accept every permission.',
  noemail: 'The provider did not tell us which mailbox this is. Please try again.',
  notready: 'This sign-in is not set up on this deployment yet. The platform owner must add its settings first.',
};
const KIND: Record<string, string> = { google: 'Gmail / Google Workspace', microsoft: 'Microsoft 365 / Outlook', smtp: 'your mail server (SMTP)' };

/** Set by App.tsx when the provider sends the browser back to /?mail=... after the connect screen. */
export const readMailFlash = (): { result: string; reason: string; provider: string } | null => {
  try { const v = sessionStorage.getItem('mailFlash'); return v ? JSON.parse(v) : null; } catch { return null; }
};

const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

type Flash = { kind: 'error' | 'success'; text: string };

/** Administration > Integrations: lets a Company Admin send the company's email from its own mailbox. */
export const EmailSenderCard: React.FC = () => {
  const [st, setSt] = useState<MailSenderStatus | null>(null);
  const [busy, setBusy] = useState('');
  const [flash, setFlash] = useState<Flash | null>(null);
  const [smtp, setSmtp] = useState({ host: '', port: '587', user: '', pass: '', fromEmail: '' });
  const [showSmtp, setShowSmtp] = useState(false);
  const [replyTo, setReplyTo] = useState('');

  const load = async () => {
    try { const s = await mailSenderService.status(); setSt(s); setReplyTo(s.replyTo); } catch (e) { setFlash({ kind: 'error', text: msg(e) }); }
  };
  useEffect(() => {
    const f = readMailFlash();
    if (f) {
      try { sessionStorage.removeItem('mailFlash'); } catch { /* nothing to clear */ }
      setFlash(f.result === 'connected'
        ? { kind: 'success', text: `Connected. Email from your HR portal now goes out from your ${KIND[f.provider] || 'own'} mailbox.` }
        : { kind: 'error', text: REASONS[f.reason] || 'The mailbox could not be connected. Please try again.' });
    }
    load();
  }, []);

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name); setFlash(null);
    try { await fn(); } catch (e) { setFlash({ kind: 'error', text: msg(e) }); } finally { setBusy(''); }
  };
  const connect = (p: 'google' | 'microsoft') => run(p, async () => { const r = await mailSenderService.connect(p); window.location.href = r.url; });
  const saveSmtp = () => run('smtp', async () => {
    const port = Number(smtp.port);
    const s = await mailSenderService.saveSmtp({ host: smtp.host.trim(), port, secure: port === 465, user: smtp.user.trim(), pass: smtp.pass, fromEmail: smtp.fromEmail.trim() });
    setSt(s); setShowSmtp(false); setSmtp({ ...smtp, pass: '' });
    setFlash({ kind: 'success', text: 'Mail server saved. Press "Send test email" to check it.' });
  });
  const disconnect = () => run('off', async () => {
    if (!window.confirm('Disconnect this mailbox? Email will go out from the shared platform mailbox again.')) return;
    setSt(await mailSenderService.disconnect());
    setFlash({ kind: 'success', text: 'Disconnected. Email goes out from the shared platform mailbox.' });
  });
  const test = () => run('test', async () => {
    const r = await mailSenderService.test();
    setFlash({ kind: 'success', text: `Test email sent to ${r.sentTo} via ${r.provider}.${r.note && /shared mailbox was used/.test(r.note) ? ` ${r.note}` : ''}` });
    await load();
  });
  const saveReply = () => run('reply', async () => { const s = await mailSenderService.saveReplyTo(replyTo.trim()); setSt(s); setReplyTo(s.replyTo); setFlash({ kind: 'success', text: s.replyTo ? 'Reply-To saved.' : 'Reply-To removed.' }); });

  const manage = !!st?.canManage;
  const field = (k: keyof typeof smtp, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-[11px] font-bold text-slate-600">{label}
      <input className={`${input} mt-1 font-normal`} value={smtp[k]} onChange={(e) => setSmtp({ ...smtp, [k]: e.target.value })} maxLength={253} {...props} />
    </label>
  );

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      {flash && (
        <div className={`mb-3 flex items-start gap-2 rounded-xl border p-2.5 text-xs font-medium ${flash.kind === 'error' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
          {flash.kind === 'error' ? <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
          <div className="min-w-0 break-words">{flash.text}</div>
        </div>
      )}
      <div className="text-sm font-black text-slate-900">Email sender</div>
      <p className="mt-1 max-w-xl text-xs text-slate-500">
        Choose the mailbox your HR emails (invitations, offers, interview schedules, leave and reminders) are sent from, for example hr@yourcompany.com.
        Until you connect one, they go out from the shared platform mailbox with your company name, and replies go to the Reply-To address below.
      </p>
      {st && (
        <p className="mt-2 text-xs font-semibold">
          {st.connected ? <span className="text-emerald-700">Sending from {st.fromEmail} ({KIND[st.kind]})</span>
            : st.needsReconnect ? <span className="text-amber-700">The connection stopped working{st.note ? ` (${st.note})` : ''}. Email is going out from the shared mailbox. Connect again.</span>
            : <span className="text-slate-500">Not connected. Using the shared platform mailbox.</span>}
        </p>
      )}
      {manage && st && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={primaryBtn} disabled={!!busy || !st.platform.google} onClick={() => connect('google')} title={st.platform.google ? '' : 'Not set up on this deployment yet'}>
            {busy === 'google' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />} Connect Gmail / Google Workspace
          </button>
          <button className={primaryBtn} disabled={!!busy || !st.platform.microsoft} onClick={() => connect('microsoft')} title={st.platform.microsoft ? '' : 'Not set up on this deployment yet'}>
            {busy === 'microsoft' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />} Connect Microsoft 365 / Outlook
          </button>
          <button className={ghostBtn} disabled={!!busy || !st.platform.smtp} onClick={() => setShowSmtp((v) => !v)}>Use my own mail server (SMTP)</button>
          {st.connected && <button className={ghostBtn} disabled={!!busy} onClick={test}>{busy === 'test' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Send test email</button>}
          {(st.connected || st.needsReconnect) && <button className={ghostBtn} disabled={!!busy} onClick={disconnect}>Disconnect</button>}
        </div>
      )}
      {manage && st && (!st.platform.google || !st.platform.microsoft) && (
        <p className="mt-2 text-[11px] text-slate-400">
          {!st.platform.google && !st.platform.microsoft ? 'Gmail and Microsoft sign-in are not set up on this deployment yet; the platform owner can enable them.' : !st.platform.google ? 'Gmail sign-in is not set up on this deployment yet.' : 'Microsoft sign-in is not set up on this deployment yet.'}
        </p>
      )}
      {manage && showSmtp && (
        <div className="mt-3 grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
          {field('host', 'Mail server', { placeholder: 'smtp.yourcompany.com' })}
          {field('port', 'Port (587, or 465 for SSL)', { inputMode: 'numeric', placeholder: '587' })}
          {field('user', 'User name', { autoComplete: 'off', placeholder: 'hr@yourcompany.com' })}
          {field('pass', 'Password (Gmail / Microsoft: use an app password)', { type: 'password', autoComplete: 'new-password' })}
          {field('fromEmail', 'Send from address', { type: 'email', placeholder: 'hr@yourcompany.com' })}
          <div className="flex items-end gap-2">
            <button className={primaryBtn} disabled={!!busy || !smtp.host || !smtp.user || !smtp.pass} onClick={saveSmtp}>
              {busy === 'smtp' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Check and save
            </button>
            <button className={ghostBtn} onClick={() => setShowSmtp(false)}>Cancel</button>
          </div>
          <p className="text-[11px] text-slate-400 sm:col-span-2">We sign in to your server to check it before saving. The password is stored encrypted and is never shown again.</p>
        </div>
      )}
      {manage && st && (
        <div className="mt-4 border-t border-slate-100 pt-3">
          <label className="block text-[11px] font-bold text-slate-600">Reply-To address (used while the shared mailbox sends for you)</label>
          <div className="mt-1 flex max-w-md gap-2">
            <input className={input} type="email" placeholder="hr@yourcompany.com" value={replyTo} maxLength={200} onChange={(e) => setReplyTo(e.target.value)} />
            <button className={ghostBtn} disabled={!!busy || replyTo.trim() === st.replyTo} onClick={saveReply}>Save</button>
          </div>
        </div>
      )}
      {!manage && st && <p className="mt-2 text-[11px] text-slate-400">Only a Company Admin can change this.</p>}
      <p className="mt-3 text-[11px] text-slate-400">Gmail and Microsoft only get permission to send email on your behalf. They cannot read your mailbox. You can disconnect here at any time.</p>
    </div>
  );
};
