import React, { useEffect, useRef, useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';
import { kindOf } from '../../../shared/libraryRules';
import { library, type LibraryEntry } from '../../services/libraryService';
import { renderDocx } from '../../utils/docxPreview';

/** Shows one Library file. Word files go through renderDocx, which strips anything that could run. */
export const FilePreviewModal: React.FC<{ file: LibraryEntry; onClose: () => void; actions?: React.ReactNode }> = ({ file, onClose, actions }) => {
  const kind = kindOf(file.name);
  const oldWord = /\.doc$/i.test(file.name);
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!oldWord);
  const word = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setError(''); setUrl(''); setText(''); setLoading(!oldWord);
    (async () => {
      if (oldWord) return;
      if (kind === 'pdf' || kind === 'video') {
        const link = await library.link(file.id);
        if (live) setUrl(link);
      } else {
        const blob = await library.fileData(file.id);
        if (!live) return;
        if (kind === 'word' && word.current) {
          word.current.innerHTML = '';
          await renderDocx(blob, word.current, { inWrapper: true, breakPages: true, className: 'docx-preview-doc' });
        } else setText((await blob.text()).slice(0, 200_000));
      }
      if (live) setLoading(false);
    })().catch((e) => { if (live) { setError(e?.message || 'This file could not be previewed.'); setLoading(false); } });
    return () => { live = false; };
  }, [file.id, kind, oldWord]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={file.name}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-5xl h-[90vh] flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 px-5 py-3 border-b border-slate-200">
          <div className="min-w-0 mr-auto">
            <h2 className="font-extrabold text-slate-900 truncate">{file.name}</h2>
            <p className="text-xs text-slate-500">Added by {file.ownerName}</p>
          </div>
          {actions}
          <button type="button" onClick={() => library.download(file.id).catch((e) => setError(e.message))} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"><Download className="w-4 h-4" /> Download</button>
          <button type="button" onClick={onClose} aria-label="Close preview" className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 min-h-0 overflow-auto bg-slate-50">
          {loading && <div className="flex items-center justify-center gap-2 py-6 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" /> Opening…</div>}
          {error && <p role="alert" className="m-6 text-sm font-semibold text-rose-700">{error}</p>}
          {oldWord && <p className="m-6 text-sm text-slate-600">Old Word files (.doc) have no preview. Download the file to read it.</p>}
          {kind === 'word' && !oldWord && <div ref={word} className="docx-preview-container p-3" />}
          {kind === 'pdf' && url && <iframe src={url} title={file.name} className="w-full h-full border-0" />}
          {kind === 'video' && url && <video src={url} controls className="w-full h-full bg-black" />}
          {kind === 'text' && text && <pre className="m-0 p-6 whitespace-pre-wrap break-words text-sm text-slate-800 font-mono">{text}</pre>}
        </div>
      </div>
    </div>
  );
};
