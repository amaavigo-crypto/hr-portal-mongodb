import React, { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { toNameCase } from '../../shared/nameCase';

/** Public page a referred friend opens from their email (/?refer=<token>). No sign-in. */
interface Invite { company: string; referrerName: string; name: string; email: string; job: { title: string; department: string; location: string; workMode: string; description: string } }

async function call<T>(url: string, body?: unknown): Promise<T> {
  let res: Response;
  try { res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined); }
  catch { throw new Error('Could not reach the server. Check your connection and try again.'); }
  if (res.status === 413) throw new Error('That file is too large to send. Please attach a smaller resume.');
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new Error(data?.error || 'Something went wrong. Please try again.');
  return data as T;
}

const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
  r.onerror = () => reject(new Error('Could not read that file.'));
  r.readAsDataURL(file);
});

const input = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base outline-none focus:border-[#4C3EB0] sm:text-sm';

export const ReferralApplyPage: React.FC = () => {
  const token = new URLSearchParams(window.location.search).get('refer') || '';
  const [inv, setInv] = useState<Invite | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [f, setF] = useState({ name: '', email: '', mobile: '', consent: false });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    call<Invite & { success: boolean }>(`/api/recruitment/ref-invite-get?token=${encodeURIComponent(token)}`)
      .then((d) => { setInv(d); setF((x) => ({ ...x, name: d.name || '', email: d.email || '' })); document.title = `${d.job.title} at ${d.company}`; })
      .catch((e: Error) => setLoadErr(e.message));
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!file) return setError('Attach your resume as a PDF or Word (.docx) file.');
    if (!/\.(pdf|docx)$/i.test(file.name)) return setError('The resume must be a PDF or Word (.docx) file.');
    if (file.size > 5 * 1024 * 1024) return setError('The resume must be 5 MB or smaller.');
    setBusy(true);
    try {
      const out = await call<{ message: string }>('/api/recruitment/ref-invite-submit', { token, ...f, resume: { name: file.name, data: await readBase64(file) } });
      setDone(out.message);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto max-w-xl space-y-5">
        {!inv && !loadErr && <p className="text-sm text-slate-500">Loading…</p>}
        {loadErr && <div role="alert" className="rounded-2xl border border-rose-200 bg-white p-5 text-sm text-rose-800">{loadErr}</div>}
        {inv && (
          <>
            <header>
              <p className="text-sm text-slate-500">{inv.company}</p>
              <h1 className="text-2xl font-bold text-slate-900">{inv.job.title}</h1>
              <p className="text-sm text-slate-600">{[inv.job.department, inv.job.location, inv.job.workMode].filter(Boolean).join(' · ')}</p>
              <p className="mt-3 rounded-lg bg-[#F1EFFC] px-3 py-2 text-sm text-[#3F3393]">{inv.referrerName} referred you for this role.</p>
            </header>
            {inv.job.description && <details className="rounded-2xl border border-slate-200 bg-white p-4"><summary className="cursor-pointer text-sm font-semibold text-slate-800">About the role</summary><p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{inv.job.description}</p></details>}
            {done ? (
              <div role="status" className="flex items-start gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-5 text-emerald-900"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" /><p className="text-sm font-semibold">{done}</p></div>
            ) : (
              <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
                <h2 className="text-lg font-bold text-slate-900">Apply</h2>
                <label className="block text-sm font-semibold text-slate-800">Full name<input required maxLength={120} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} onBlur={() => setF((x) => ({ ...x, name: toNameCase(x.name) }))} className={input} /></label>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm font-semibold text-slate-800">Email<input required type="email" maxLength={200} autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} className={input} /></label>
                  <label className="block text-sm font-semibold text-slate-800">Phone<input required type="tel" maxLength={30} autoComplete="tel" value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} className={input} /></label>
                </div>
                <label className="block text-sm font-semibold text-slate-800">Resume (PDF or .docx, up to 5 MB)<input required type="file" accept=".pdf,.docx" onChange={(e) => setFile(e.target.files?.[0] || null)} className="mt-1 block w-full text-sm font-normal file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:font-semibold" /></label>
                <label className="flex items-start gap-2.5 text-sm text-slate-700"><input required type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} className="mt-1 h-4 w-4 shrink-0 accent-[#4C3EB0]" /><span>I agree that {inv.company} may keep my details and resume to consider me for this and similar roles.</span></label>
                {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
                <button type="submit" disabled={busy} className="h-11 w-full cursor-pointer rounded-xl bg-[#4C3EB0] text-sm font-bold text-white hover:bg-[#3F3393] disabled:opacity-60">{busy ? 'Sending…' : 'Submit application'}</button>
              </form>
            )}
          </>
        )}
      </div>
    </main>
  );
};
