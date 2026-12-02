import React, { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { onboardingService, STATUS_LABELS, type EmployeeOnboardingDocs } from '../../services/onboardingService';
import { Notice, btnGhost, niceDate } from '../leave/ui';

/** The files a person uploaded for onboarding. Read from the onboarding record each time, so it is never out of date. */
export const EmployeeDocumentsPage: React.FC<{ uid?: string }> = ({ uid }) => {
  const [items, setItems] = useState<EmployeeOnboardingDocs[] | null>(null);
  const [error, setError] = useState('');
  const [openError, setOpenError] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    setItems(null); setError(''); setOpenError('');
    onboardingService.employeeDocs(uid).then(
      (r) => { if (live) setItems(r.items); },
      (e) => { if (live) setError(e?.message || 'Could not load the documents.'); },
    );
    return () => { live = false; };
  }, [uid, version]);

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!items) return <div className="text-sm text-slate-500">Loading…</div>;

  return (
    <div className="space-y-4">
      <div className="flex justify-end"><button type="button" className={btnGhost} onClick={() => setVersion((v) => v + 1)}>Refresh</button></div>
      {openError && <Notice tone="error">{openError}</Notice>}
      {items.length === 0 && <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-sm text-slate-500">No onboarding documents are linked to this account.</div>}
      {items.map((o) => (
        <section key={o.onboardingId} className="bg-white border border-slate-200 rounded-xl p-4">
          <h2 className="text-sm font-bold text-slate-800">Onboarding documents</h2>
          <p className="text-xs text-slate-500">{[o.employeeId, STATUS_LABELS[o.status] || o.status].filter(Boolean).join(' · ')}</p>
          <ul className="mt-2 divide-y divide-slate-100">
            {o.documents.map((d) => (
              <li key={d.key} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-800">{d.label}{!d.required && <span className="font-normal text-slate-400"> (if applicable)</span>}</div>
                  <div className="text-xs text-slate-500 truncate">{d.uploaded ? `${d.uploaded.fileName} · uploaded ${niceDate(d.uploaded.uploadedAt.slice(0, 10))}` : 'Not uploaded'}</div>
                </div>
                {d.uploaded && (
                  <button type="button" className={btnGhost} aria-label={`View ${d.label}`}
                    onClick={() => { setOpenError(''); onboardingService.openEmployeeFile(uid, o.onboardingId, d.key).catch((e) => setOpenError(e?.message || 'Could not open the file.')); }}>
                    <FileText className="w-3.5 h-3.5" />View
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
};
