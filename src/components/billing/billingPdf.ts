/** The PDF of a payment request or GST tax invoice. */
import { jsPDF } from 'jspdf';
import type { BillingDoc } from '../../../shared/billing';
import { stateCode } from '../../../shared/companyProfile';

// The built-in PDF fonts have no rupee sign, so amounts are written with "Rs." and plain digits grouping.
const rs = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (d?: string) => (d ? d.split('-').reverse().join('-') : '');
const plain = (s: string) => s.replace(/₹/g, 'Rs. ');

export function billingPdf(d: BillingDoc): jsPDF {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const L = 14, R = 196;
  let y = 18;
  const text = (s: string, x: number, size = 9, bold = false, align: 'left' | 'right' = 'left') => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
    pdf.text(plain(s), x, y, { align });
  };
  /** Writes wrapped text and moves down by the number of lines used. */
  const para = (s: string, x: number, width: number, size = 9) => {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(size);
    for (const line of pdf.splitTextToSize(plain(s), width)) {
      if (y > 280) { pdf.addPage(); y = 18; }
      pdf.text(line, x, y);
      y += size * 0.5;
    }
  };
  const rule = () => { pdf.setDrawColor(200); pdf.line(L, y, R, y); y += 6; };
  const invoice = d.kind === 'TAX_INVOICE';

  text(invoice ? 'Tax Invoice' : 'Payment Request', L, 16, true);
  text(`${invoice ? 'Invoice' : 'Request'} no: ${d.number}`, R, 10, true, 'right');
  y += 6;
  text(`Date: ${day(d.date)}`, R, 9, false, 'right');
  y += 5;
  if (!invoice) { text('This is not a tax invoice. The tax invoice is issued when payment is received.', L, 8); y += 4; }
  rule();

  text('From', L, 9, true);
  y += 5;
  text(d.seller.legalName, L, 10, true);
  y += 5;
  para(d.seller.address, L, 150);
  para(`State: ${d.seller.state} (${stateCode(d.seller.state)})`, L, 150);
  para(`GSTIN: ${d.seller.gstin}${d.seller.email ? `   Email: ${d.seller.email}` : ''}`, L, 170);
  y += 3;
  text('Billed to', L, 9, true);
  y += 5;
  text(d.buyer.name, L, 10, true);
  y += 5;
  para(d.buyer.address, L, 150);
  para(`State: ${d.buyer.state} (${d.buyer.stateCode})`, L, 150);
  para(`GSTIN: ${d.buyer.gstin || 'Not registered / not given'}`, L, 150);
  para(`Place of supply: ${d.buyer.state} (${d.buyer.stateCode})`, L, 150);
  para('Reverse charge: No', L, 150);
  if (d.periodStart && d.periodEnd) para(`Service period: ${day(d.periodStart)} to ${day(d.periodEnd)}`, L, 150);
  y += 2;
  rule();

  text('Description', L, 9, true);
  text('SAC', 130, 9, true);
  text('Qty', 158, 9, true, 'right');
  text('Taxable value (Rs.)', R, 9, true, 'right');
  y += 6;
  for (const line of d.lines) {
    const top = y;
    para(line.description, L, 108);
    const after = y;
    y = top;
    text(d.sacCode, 130);
    text(String(line.quantity), 158, 9, false, 'right');
    text(rs(line.amount), R, 9, false, 'right');
    y = Math.max(after, top + 4.5) + 2;
  }
  rule();

  const row = (label: string, value: number, bold = false) => { text(label, 120, bold ? 11 : 9, bold); text(rs(value), R, bold ? 11 : 9, bold, 'right'); y += bold ? 7 : 5; };
  row('Taxable value', d.tax.taxable);
  if (d.tax.intraState) { row(`CGST @ ${d.tax.rate / 2}%`, d.tax.cgst); row(`SGST @ ${d.tax.rate / 2}%`, d.tax.sgst); }
  else row(`IGST @ ${d.tax.rate}%`, d.tax.igst);
  row(invoice ? 'Total (Rs.)' : 'Amount payable (Rs.)', d.tax.total, true);
  y += 4;

  if (invoice) {
    if (d.paidOn) para(`Paid on ${day(d.paidOn)}${d.paymentReference ? `, reference ${d.paymentReference}` : ''}.`, L, 180);
    y += 14;
    text(`For ${d.seller.legalName}`, R, 9, false, 'right');
    y += 16;
    text('Authorised signatory', R, 9, false, 'right');
  } else if (d.seller.paymentInstructions) {
    text('How to pay', L, 9, true);
    y += 5;
    para(d.seller.paymentInstructions, L, 180);
  }
  return pdf;
}

export const downloadBillingPdf = (d: BillingDoc) => billingPdf(d).save(`${d.number.replace(/\//g, '-')}.pdf`);
