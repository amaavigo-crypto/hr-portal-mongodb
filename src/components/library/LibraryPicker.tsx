import React from 'react';
import { X } from 'lucide-react';
import type { LibraryEntry } from '../../services/libraryService';
import { canBecomeDocument } from '../../utils/libraryImport';
import { FileLibrary } from './FileLibrary';

/** Choose a Library file to use in a new document or version. */
export const LibraryPicker: React.FC<{ onPick: (file: LibraryEntry) => void; onClose: () => void }> = ({ onPick, onClose }) => (
  <div className="fixed inset-0 z-[80] bg-slate-900/60 flex items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Choose from Library">
    <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
      <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200">
        <h2 className="font-extrabold text-slate-900">Choose from Library</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"><X className="w-5 h-5" /></button>
      </div>
      <div className="overflow-auto p-5">
        <FileLibrary onPick={onPick} pickable={canBecomeDocument} />
      </div>
    </div>
  </div>
);
