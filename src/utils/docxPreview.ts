/**
 * The one place a Word file is turned into HTML on screen.
 *
 * A .docx file is untrusted input. Left to its defaults, docx-preview shows embedded HTML ("altChunk" parts) in a frame
 * that can run script as this site, and keeps whatever address a link in the file names, including `javascript:`.
 * So embedded HTML is switched off, and the result is cleaned before anyone can click it.
 */
import { renderAsync, type Options } from 'docx-preview';

/** Web and mail links, and jumps inside the document. Everything else is removed. */
export const isSafeDocumentLink = (href: string): boolean => /^(https?:|mailto:|tel:|#)/i.test(href.trim());

export function cleanRenderedDocx(root: ParentNode): void {
  root.querySelectorAll('iframe, frame, object, embed, script').forEach((el) => el.remove());
  root.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href');
    if (href === null) return;
    if (!isSafeDocumentLink(href)) a.removeAttribute('href');
    else if (!href.startsWith('#')) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    }
  });
}

export async function renderDocx(file: Blob | ArrayBuffer, container: HTMLElement, options: Partial<Options> = {}): Promise<void> {
  await renderAsync(file, container, undefined, { ...options, renderAltChunks: false });
  cleanRenderedDocx(container);
}
