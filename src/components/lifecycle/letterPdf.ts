import { jsPDF } from 'jspdf';
import { letterDocument } from '../../../shared/letterHtml';

/** Plain letter on A4: the text as issued, wrapped, with the reference number at the top right. */
export function downloadLetterPdf(letter: { number: string; title: string; recipient: string; text: string }) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 56;
  let y = 64;
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(120).text(`Ref: ${letter.number}`, W - M, y, { align: 'right' });
  doc.setTextColor(0);
  y += 22;
  doc.setFontSize(11);
  const lines = letter.text.split('\n');
  const first = lines.findIndex((l) => l.trim());
  lines.forEach((raw, i) => {
    const wrapped: string[] = raw.trim() === '' ? [''] : doc.splitTextToSize(raw, W - 2 * M);
    doc.setFont('helvetica', i === first ? 'bold' : 'normal').setFontSize(i === first ? 14 : 11);
    for (const w of wrapped) {
      if (y > H - 64) { doc.addPage(); y = 64; }
      doc.text(w, M, y);
      y += i === first ? 20 : 15;
    }
  });
  doc.save(`${letter.number.replace(/[^A-Za-z0-9]+/g, '-')}-${letter.recipient.replace(/[^A-Za-z0-9]+/g, '-')}.pdf`);
}

/**
 * HTML letter: printed from a hidden frame so the layout and CSS stay exact; the browser's print dialog offers "Save as PDF".
 * The frame runs no scripts (the HTML is cleaned and the sandbox has scripts off).
 */
export function printLetterHtml(letter: { number: string; title: string; recipient: string; text: string }) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  const name = `${letter.number.replace(/[^A-Za-z0-9]+/g, '-')}-${letter.recipient.replace(/[^A-Za-z0-9]+/g, '-')}`;
  frame.srcdoc = letterDocument(letter.text, { ref: letter.number, title: name });
  frame.onload = () => {
    const win = frame.contentWindow;
    const done = () => setTimeout(() => frame.remove(), 500);
    if (!win) { done(); return; }
    // Images (logos) need a moment after load before printing.
    setTimeout(() => { try { win.focus(); win.print(); } finally { done(); } }, 250);
  };
  document.body.appendChild(frame);
}

/** Plain-text letters download as a PDF; HTML letters open the print dialog. */
export function downloadLetter(letter: { number: string; title: string; recipient: string; text: string; format?: string }) {
  if (letter.format === 'html') printLetterHtml(letter);
  else downloadLetterPdf(letter);
}
