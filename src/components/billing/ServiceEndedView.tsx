/** Shown once a subscription has ended. Employees are told; the company administrator can see invoices and renew. */
import React, { useState } from 'react';
import { Loader2, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import type { Company } from '../../types';
import { ProductInfo } from './ProductInfo';

interface Props {
  company: Company;
  email: string;
  isCompanyAdmin: boolean;
  ended: { at: string; planName: string };
  onCheckAgain: () => Promise<void>;
  onLogout: () => void;
}

export const ServiceEndedView: React.FC<Props> = ({ company, email, isCompanyAdmin, ended, onCheckAgain, onLogout }) => {
  const [checking, setChecking] = useState(false);
  const when = new Date(ended.at).toLocaleString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  const check = async () => { setChecking(true); try { await onCheckAgain(); } finally { setChecking(false); } };
  return (
    <div className="h-screen overflow-y-auto bg-[#F8FAFC] p-4 sm:p-6">
      <div className={`mx-auto space-y-3 ${isCompanyAdmin ? 'max-w-4xl' : 'mt-16 max-w-md'}`}>
        <div className="rounded-2xl border border-rose-200 bg-white p-5 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600"><ShieldAlert className="h-6 w-6" /></div>
          <h1 className="mt-3 text-lg font-black text-slate-900">Service has ended for {company.name}</h1>
          <p className="mt-2 text-sm text-slate-600">
            The {ended.planName} subscription ended on {when} IST. No data has been deleted.
            {isCompanyAdmin ? ' Access returns for everyone once payment is received.' : ' Please ask your company administrator to renew it.'}
          </p>
          <p className="mt-1 text-xs text-slate-400">Signed in as {email}</p>
          <div className="mt-4 flex justify-center gap-2">
            <button onClick={check} disabled={checking} className="inline-flex items-center gap-2 rounded-xl bg-[#6050D0] px-4 py-2 text-sm font-bold text-white hover:bg-[#5243BE] disabled:opacity-60">
              {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Check again
            </button>
            <button onClick={onLogout} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"><LogOut className="h-4 w-4" /> Sign out</button>
          </div>
        </div>
        {isCompanyAdmin && <ProductInfo ended />}
      </div>
    </div>
  );
};
