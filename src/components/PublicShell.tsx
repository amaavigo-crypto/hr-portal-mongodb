import React from 'react';

/** The plain card used by pages that open from an email link, without signing in. */
export const PublicShell: React.FC<{ company?: string; children: React.ReactNode }> = ({ company, children }) => (
  <div className="min-h-screen bg-[#F6F7F9] px-4 py-8">
    <main className="mx-auto max-w-xl space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      {company && <p className="text-xs font-bold uppercase tracking-wide text-[#c2500a]">{company}</p>}
      {children}
    </main>
  </div>
);
