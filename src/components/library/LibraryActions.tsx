import React from 'react';
import type { DocumentMaster } from '../../types';
import type { LibraryEntry } from '../../services/libraryService';
import { canBecomeDocument } from '../../utils/libraryImport';

/** "Create document" and "Use as new version", shown on a previewed file to people who write documents. */
export const LibraryActions: React.FC<{
  file: LibraryEntry; canAuthor: boolean; documents: DocumentMaster[];
  onCreateDocument: () => void; onNewVersion: (doc: DocumentMaster) => void;
}> = ({ file, canAuthor, documents, onCreateDocument, onNewVersion }) => {
  if (!canAuthor || !canBecomeDocument(file)) return null;
  return (
    <>
      <button type="button" onClick={onCreateDocument} className="h-9 px-3 rounded-xl bg-[#6d4cf0] text-white text-sm font-bold hover:bg-[#5b3ee0] cursor-pointer">Create document</button>
      {documents.length > 0 && (
        <select aria-label="Use as a new version of" value="" className="h-9 max-w-[14rem] rounded-xl border border-slate-300 bg-white px-2 text-sm font-bold text-slate-700"
          onChange={(e) => { const doc = documents.find((d) => d.id === e.target.value); if (doc) onNewVersion(doc); }}>
          <option value="" disabled>Use as new version of…</option>
          {documents.map((d) => <option key={d.id} value={d.id}>{d.documentId} · {d.title}</option>)}
        </select>
      )}
    </>
  );
};
