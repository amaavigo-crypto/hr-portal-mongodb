/** Turning a Library file into the document content of a new document or version. */
import { kindOf } from '../../shared/libraryRules';
import { library, type LibraryEntry } from '../services/libraryService';

/** Documents are saved through a 100 MB JSON request, and encoding a file adds a third to its size. */
export const MAX_DOCUMENT_FILE_BYTES = 70 * 1024 * 1024;

const TYPES: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
};
const extension = (name: string) => name.split('.').pop()!.toLowerCase();

/** Old .doc files can not be read in the browser, so they stay Library-only. */
export const canBecomeDocument = (entry: { name: string }) => extension(entry.name) in TYPES;
export const isPlainText = (name: string) => kindOf(name) === 'text';

/**
 * Text taken out of a Library file may have been written by someone else, and the document view shows content as HTML.
 * Escaping "<" keeps it as text.
 */
export const asText = (content: string) => content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function libraryEntryToFile(entry: LibraryEntry): Promise<File> {
  if (!canBecomeDocument(entry)) throw new Error('This file type can not be made into a document.');
  if ((entry.size || 0) > MAX_DOCUMENT_FILE_BYTES) throw new Error('Files over 70 MB can be kept in the Library but are too large to make into a document.');
  const blob = await library.fileData(entry.id);
  return new File([blob], entry.name, { type: TYPES[extension(entry.name)] });
}
