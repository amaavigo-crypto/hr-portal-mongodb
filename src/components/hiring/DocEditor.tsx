import React, { useState } from 'react';
import { isHtmlDoc, sanitizeDocHtml } from '../../../shared/docHtml';
import { btnGhost, input } from '../leave/ui';

/** Shows an offer document: formatted when it is HTML (cleaned first), plain text otherwise. */
export const DocView: React.FC<{ text: string; className?: string }> = ({ text, className = '' }) => (
  isHtmlDoc(text)
    ? <div className={`doc-html text-sm text-slate-700 [&_a]:text-[#4C3EB0] [&_a]:underline [&_h1]:text-xl [&_h1]:font-bold [&_h2]:text-lg [&_h2]:font-bold [&_h3]:font-bold [&_img]:max-w-full [&_li]:ml-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_table]:border-collapse [&_td]:align-top [&_ul]:list-disc [&_ul]:pl-5 ${className}`} dangerouslySetInnerHTML={{ __html: sanitizeDocHtml(text) }} />
    : <pre className={`whitespace-pre-wrap font-sans text-sm text-slate-700 ${className}`}>{text}</pre>
);

/** Text box for an offer document. Plain text or pasted HTML both work; HTML gets a Preview. */
export const DocEditor: React.FC<{ value: string; onChange?: (v: string) => void; readOnly?: boolean }> = ({ value, onChange, readOnly }) => {
  const [preview, setPreview] = useState(false);
  const html = isHtmlDoc(value);
  return (
    <div className="mt-2">
      <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>{html ? 'HTML document. Scripts and unsafe code are removed when you save.' : 'Plain text. You can also paste HTML here.'}</span>
        {html && <button type="button" className={`${btnGhost} !px-2 !py-1 !text-[11px]`} onClick={() => setPreview(!preview)}>{preview ? 'Edit' : 'Preview'}</button>}
      </div>
      {html && preview
        ? <div className="max-h-96 overflow-auto rounded-lg border border-slate-200 bg-white p-3"><DocView text={value} /></div>
        : <textarea className={`${input} h-48 font-mono text-xs`} readOnly={readOnly} value={value} onChange={(e) => onChange?.(e.target.value)} />}
    </div>
  );
};
