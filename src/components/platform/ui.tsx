/** Small shared pieces for the platform admin's plans and billing screens. */
import React from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';

export const primary = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#6050D0] px-3 py-2 text-xs font-bold text-white hover:bg-[#5243BE] disabled:opacity-50';
export const ghost = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
export const danger = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50';
export const card = 'rounded-2xl border border-slate-200 bg-white p-4';

export const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }> = ({ title, onClose, children, wide }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label={title}>
    <div className={`flex max-h-full w-full flex-col rounded-2xl bg-white shadow-xl ${wide ? 'max-w-3xl' : 'max-w-lg'}`}>
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
        <h2 className="text-base font-black text-slate-900">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
      </div>
      <div className="space-y-3 overflow-y-auto px-5 py-4">{children}</div>
    </div>
  </div>
);

export const Alert: React.FC<{ tone: 'error' | 'ok' | 'warn'; children: React.ReactNode }> = ({ tone, children }) => (
  <p role={tone === 'error' ? 'alert' : undefined} className={`flex items-start gap-2 rounded-xl border p-3 text-xs font-medium ${tone === 'error' ? 'border-rose-200 bg-rose-50 text-rose-700' : tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
    {tone === 'ok' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}<span className="min-w-0">{children}</span>
  </p>
);

export const Check: React.FC<{ checked: boolean; onChange: (v: boolean) => void; label: React.ReactNode; hint?: string }> = ({ checked, onChange, label, hint }) => (
  <label className="flex items-start gap-2 text-sm text-slate-700">
    <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    <span><span className="font-semibold">{label}</span>{hint && <span className="block text-[11px] text-slate-400">{hint}</span>}</span>
  </label>
);
