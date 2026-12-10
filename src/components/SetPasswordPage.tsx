/** Opened from the invitation email (/set-password#code=…): choose a password, then go straight into the app. */
import React, { useEffect, useState } from 'react';
import { checkPasswordCode, setPasswordAndSignIn } from '../services/authService';
import { PublicShell } from './PublicShell';

const box = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm';
const button = 'w-full rounded-lg bg-[#6A3DE8] px-3 py-2.5 text-sm font-bold text-white hover:bg-[#5243BE] disabled:opacity-50';

export const SetPasswordPage: React.FC = () => {
  const [code] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('code') || '');
  const [email, setEmail] = useState('');
  const [invalid, setInvalid] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    checkPasswordCode(code).then(setEmail).catch((e) => setInvalid(e.message));
  }, [code]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password.length < 8) return setError('Use at least 8 characters.');
    if (password !== again) return setError('The two passwords do not match.');
    setError('');
    setBusy(true);
    try {
      const signedIn = await setPasswordAndSignIn(code, email, password);
      if (signedIn) window.location.replace('/login');
      else setSaved(true);
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <PublicShell>
      <h1 className="text-lg font-black text-slate-900">Set your password</h1>
      {invalid ? (
        <>
          <p role="alert" className="text-sm text-rose-700">{invalid}</p>
          <a className="text-sm font-bold text-[#6A3DE8] underline" href="/login">Go to sign in</a>
        </>
      ) : saved ? (
        <>
          <p className="text-sm text-slate-700">Your password is saved.</p>
          <a className="text-sm font-bold text-[#6A3DE8] underline" href="/login">Sign in</a>
        </>
      ) : !email ? (
        <p role="status" className="text-sm text-slate-600">Checking your link…</p>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <p className="break-words text-sm text-slate-600">For <b>{email}</b></p>
          <input type="email" value={email} autoComplete="username" readOnly hidden />
          <label className="block text-xs font-bold text-slate-600">New password
            <input className={`${box} mt-1`} type={show ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          <label className="block text-xs font-bold text-slate-600">Type it again
            <input className={`${box} mt-1`} type={show ? 'text' : 'password'} autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password</label>
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <button className={button} disabled={busy}>{busy ? 'Saving…' : 'Save and sign in'}</button>
        </form>
      )}
    </PublicShell>
  );
};
