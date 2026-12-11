import { jsPDF } from 'jspdf';
import { monthLabel } from '../../services/payrollService';

/** Money for the PDF: the standard PDF fonts have no rupee sign, so numbers are printed with the Indian digit grouping. */
export const num = (n: number | undefined | null) =>
  (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface SlipRows {
  earn: [string, number][];
  ded: [string, number][];
  /** Expense claims paid with the salary: added to net pay, not taxed. */
  reimb: [string, number][];
}

/** The lines of a payslip in the order people expect: salary components, then extras; statutory, then the rest. */
export function slipRows(slip: any): SlipRows {
  const l = slip.line;
  const earn: [string, number][] = l.earnings.map((e: any) => [e.name, e.amount]);
  if (l.encashment?.amount > 0) earn.push([`Leave encashment (${l.encashment.days} day${l.encashment.days === 1 ? '' : 's'})`, l.encashment.amount]);
  (l.adjustments || []).filter((a: any) => a.kind === 'EARNING').forEach((a: any) => earn.push([a.label, a.amount]));

  const s = l.statutory;
  const ded: [string, number][] = [];
  if (s.pfEmployee > 0) ded.push(['Provident fund (employee)', s.pfEmployee]);
  if (s.esicEmployee > 0) ded.push(['ESIC (employee)', s.esicEmployee]);
  if (s.pt > 0) ded.push(['Professional tax', s.pt]);
  l.deductions.forEach((d: any) => ded.push([d.name, d.amount]));
  (l.adjustments || []).filter((a: any) => a.kind === 'DEDUCTION').forEach((a: any) => ded.push([a.label, a.amount]));
  (l.loans || []).forEach((x: any) => ded.push([x.label, x.amount]));
  const reimb: [string, number][] = (l.reimbursements || []).map((r: any) => [r.label, r.amount]);
  return { earn, ded, reimb };
}

/** Indian-style amount in words: 36800 -> "Thirty Six Thousand Eight Hundred", with paise when there are any. */
export function rupeesInWords(amount: number): string {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n: number) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`);
  const three = (n: number) => [n >= 100 ? `${ones[Math.floor(n / 100)]} Hundred` : '', two(n % 100)].filter(Boolean).join(' ');
  const words = (n: number): string => {
    if (n === 0) return 'Zero';
    const parts: string[] = [];
    const crore = Math.floor(n / 1e7); n %= 1e7;
    const lakh = Math.floor(n / 1e5); n %= 1e5;
    const thousand = Math.floor(n / 1e3); n %= 1e3;
    if (crore) parts.push(`${words(crore)} Crore`);
    if (lakh) parts.push(`${two(lakh)} Lakh`);
    if (thousand) parts.push(`${two(thousand)} Thousand`);
    if (n) parts.push(three(n));
    return parts.join(' ');
  };
  const total = Math.round(Math.abs(Number(amount) || 0) * 100);
  const rupees = Math.floor(total / 100);
  const paise = total % 100;
  return `${amount < 0 ? 'Minus ' : ''}${words(rupees)}${paise ? ` and ${two(paise)} Paise` : ''}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-10-01 -> 01-10-2026 */
const dmyDash = (iso?: string) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '');

/** Statutory and other deductions with the short names used on Indian payslips. */
function deductionRows(slip: any): [string, number][] {
  const l = slip.line;
  const s = l.statutory;
  const out: [string, number][] = [];
  if (s.pfEmployee > 0) out.push(['PROVIDENT FUND', s.pfEmployee]);
  if (s.esicEmployee > 0) out.push(['ESIC', s.esicEmployee]);
  if (s.pt > 0) out.push(['PROF.TAX', s.pt]);
  l.deductions.forEach((d: any) => out.push([String(d.name).toUpperCase(), d.amount]));
  (l.adjustments || []).filter((a: any) => a.kind === 'DEDUCTION').forEach((a: any) => out.push([String(a.label).toUpperCase(), a.amount]));
  (l.loans || []).forEach((x: any) => out.push([String(x.label).toUpperCase(), x.amount]));
  return out;
}

/** Earnings with the monthly rate (full amount) next to what was earned this month. */
function earningRows(slip: any): [string, number | null, number][] {
  const l = slip.line;
  const out: [string, number | null, number][] = l.earnings.map((e: any) => [String(e.name).toUpperCase(), Number(e.full ?? e.amount) || 0, e.amount]);
  if (l.encashment?.amount > 0) out.push([`LEAVE ENCASHMENT (${l.encashment.days} DAY${l.encashment.days === 1 ? '' : 'S'})`, null, l.encashment.amount]);
  (l.adjustments || []).filter((a: any) => a.kind === 'EARNING').forEach((a: any) => out.push([String(a.label).toUpperCase(), null, a.amount]));
  return out;
}

async function imageSize(src: string): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Payslip PDF in the classic Indian layout: header with logo, employee grid, days strip, earnings and deductions table, net pay in words. */
export async function downloadPayslipPdf(slip: any) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const { RUPEE_FONT_REGULAR, RUPEE_FONT_BOLD } = await import('./rupeeFont');
  doc.addFileToVFS('rupee-regular.ttf', RUPEE_FONT_REGULAR);
  doc.addFont('rupee-regular.ttf', 'rupee', 'normal');
  doc.addFileToVFS('rupee-bold.ttf', RUPEE_FONT_BOLD);
  doc.addFont('rupee-bold.ttf', 'rupee', 'bold');

  const W = doc.internal.pageSize.getWidth();
  const M = 24;
  const R = W - M;
  const e = slip.employee || {};
  const d = slip.details || {};
  const l = slip.line;
  const inp = slip.inputs || {};
  const [yy, mm] = String(slip.month).split('-').map(Number);
  const lastDay = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const from = `01-${String(mm).padStart(2, '0')}-${yy}`;
  const to = `${lastDay}-${String(mm).padStart(2, '0')}-${yy}`;
  const monthShort = `${MONTHS[mm - 1]}-${String(yy).slice(2)}`;

  const font = (bold: boolean, size: number) => doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size);
  /** Text that may contain the rupee sign: the sign is drawn in the embedded font, the rest in Helvetica. */
  const text = (str: string, x: number, y: number, opts: { bold?: boolean; size?: number; align?: 'left' | 'right' | 'center' } = {}) => {
    const bold = !!opts.bold;
    const size = opts.size ?? 8;
    const parts = str.split('₹');
    const widthOf = (t: string, rupee = false) => { doc.setFont(rupee ? 'rupee' : 'helvetica', bold ? 'bold' : 'normal').setFontSize(size); return doc.getTextWidth(t); };
    const total = parts.reduce((n, p, i) => n + widthOf(p) + (i < parts.length - 1 ? widthOf('₹', true) : 0), 0);
    let cx = opts.align === 'right' ? x - total : opts.align === 'center' ? x - total / 2 : x;
    parts.forEach((p, i) => {
      font(bold, size); doc.text(p, cx, y); cx += doc.getTextWidth(p);
      if (i < parts.length - 1) { doc.setFont('rupee', bold ? 'bold' : 'normal').setFontSize(size); doc.text('₹', cx, y); cx += doc.getTextWidth('₹'); }
    });
    font(false, 8);
  };
  /** Shrinks the font until the text fits the width. */
  const fit = (str: string, x: number, y: number, maxW: number, opts: { bold?: boolean; size?: number; align?: 'left' | 'right' | 'center' } = {}) => {
    let size = opts.size ?? 8;
    font(!!opts.bold, size);
    while (size > 5 && doc.getTextWidth(str) > maxW) { size -= 0.25; font(!!opts.bold, size); }
    text(str, x, y, { ...opts, size });
  };
  doc.setLineWidth(0.7).setDrawColor(0);

  // ---------------------------------------------------------------- header
  let y = 30;
  if (slip.company?.logo) {
    const size = await imageSize(slip.company.logo);
    if (size) {
      const h = Math.min(30, (95 * size.h) / size.w);
      const w = (h * size.w) / size.h;
      const fmt = /^data:image\/png/i.test(slip.company.logo) ? 'PNG' : /^data:image\/webp/i.test(slip.company.logo) ? 'WEBP' : 'JPEG';
      try { doc.addImage(slip.company.logo, fmt, M, y - 6, w, h); } catch { /* an unreadable image is left out */ }
    }
  }
  fit(String(slip.company?.legalName || 'Payslip'), W / 2, y + 4, W - 2 * 130, { bold: true, size: 10.5, align: 'center' });
  if (slip.company?.address) fit(String(slip.company.address).replace(/\s*\n\s*/g, ', '), W / 2 + 40, y + 21, W - 2 * M - 120, { bold: true, size: 8, align: 'center' });
  fit(`Salary Slip For The Month Of ${monthShort} (From ${from} To ${to})`, W / 2 + 40, y + 38, W - 2 * M - 120, { bold: true, size: 9.5, align: 'center' });

  // ---------------------------------------------------------------- employee grid
  y = 88;
  const rowH = 14.5;
  const mid = M + (R - M) * 0.5;
  const grid: [string, string, string, string][] = [
    ['Employee Name', e.name || '', 'Code', e.empId || ''],
    ["Father's Name", d.fatherName || '', 'DOJ', dmyDash(e.joinDate)],
    ['', '', 'DOC', dmyDash(d.confirmationDate)],
    ['PAN', e.pan || '', 'PF A/c No', d.pfNumber || ''],
    ['Gender', d.gender || '', 'UAN', e.uan || ''],
    ['Designation', e.title || '', '', ''],
    ['Department', e.department || '', 'Bank Name', e.bankName || ''],
    ['', '', 'Bank A/C No.', e.bankAccountMasked || ''],
  ];
  doc.rect(M, y, R - M, grid.length * rowH + 4);
  grid.forEach(([k1, v1, k2, v2], i) => {
    const ty = y + 11 + i * rowH;
    if (k1) { text(k1, M + 3, ty, { size: 8 }); fit(`: ${v1}`, M + 82, ty, mid - M - 90, { bold: true, size: 8 }); }
    if (k2) { text(k2, mid + 14, ty, { size: 8 }); fit(`: ${v2}`, mid + 82, ty, R - mid - 88, { bold: true, size: 8 }); }
  });
  y += grid.length * rowH + 4;

  // ---------------------------------------------------------------- days strip
  const f2 = (n: any) => (Number(n) || 0).toFixed(2);
  const days: [string, string][] = [
    ['Month Days', f2(inp.monthDays)], ['Pay Days', f2(l.paidDays)], ['LOP Days', f2(inp.lopDays)],
    ['WeekOffs', f2(inp.weeklyOffs)], ['Holidays', f2(inp.holidays)], ['Overtime Hours', f2(inp.overtimeHours ?? l.overtimeHours)],
  ];
  doc.rect(M, y, R - M, 16);
  const slot = (R - M) / days.length;
  days.forEach(([k, v], i) => {
    const x = M + 3 + i * slot;
    font(false, 8); doc.text(k, x, y + 11);
    const kw = doc.getTextWidth(k);
    text(`: ${v}`, x + kw + 4, y + 11, { bold: true, size: 8 });
  });
  y += 16 + 7;

  // ---------------------------------------------------------------- earnings | deductions
  const cols = [0.295, 0.125, 0.14, 0.295, 0.145].map((f) => f * (R - M));
  const xs = cols.reduce<number[]>((acc, w, i) => [...acc, acc[i] + w], [M]);
  const earn = earningRows(slip);
  const ded = deductionRows(slip);
  const bodyRows = Math.max(earn.length, ded.length, 1);
  const headH = 16, lineH = 14.5, totH = 17;
  const tableH = headH + bodyRows * lineH + 4 + totH;
  doc.rect(M, y, R - M, tableH);
  doc.line(M, y + headH, R, y + headH);
  doc.line(M, y + tableH - totH, R, y + tableH - totH);
  xs.slice(1, -1).forEach((x) => doc.line(x, y, x, y + tableH));
  const heads = ['Earnings', 'Salary Rate', 'Amount ₹', 'Deductions', 'Amount ₹'];
  heads.forEach((h, i) => text(h, xs[i] + cols[i] / 2, y + 11, { bold: true, size: 8.5, align: 'center' }));
  for (let i = 0; i < bodyRows; i++) {
    const ty = y + headH + 11 + i * lineH;
    const er = earn[i];
    if (er) {
      fit(er[0], xs[0] + 3, ty, cols[0] - 6, { size: 8 });
      if (er[1] !== null) text(num(er[1]), xs[2] - 3, ty, { size: 8, align: 'right' });
      text(num(er[2]), xs[3] - 3, ty, { size: 8, align: 'right' });
    }
    const dr = ded[i];
    if (dr) {
      fit(dr[0], xs[3] + 3, ty, cols[3] - 6, { size: 8 });
      text(num(dr[1]), xs[5] - 3, ty, { size: 8, align: 'right' });
    }
  }
  const rateTotal = earn.reduce((n, r) => n + (r[1] ?? 0), 0);
  const ty = y + tableH - 5.5;
  text('Total Earnings', xs[0] + 3, ty, { bold: true, size: 8.5 });
  text(num(rateTotal), xs[2] - 3, ty, { bold: true, size: 8.5, align: 'right' });
  text(num(l.gross), xs[3] - 3, ty, { bold: true, size: 8.5, align: 'right' });
  text('Total Deductions', xs[3] + 3, ty, { bold: true, size: 8.5 });
  text(num(l.totalDeductions), xs[5] - 3, ty, { bold: true, size: 8.5, align: 'right' });
  y += tableH + 3;

  // ---------------------------------------------------------------- extras that change net pay
  const reimb: [string, number][] = (l.reimbursements || []).map((r: any) => [String(r.label), r.amount]);
  const hist: [string, number][] = (l.historicalMovements || []).map((m: any) => [`Correction for ${m.sourceMonth}`, m.amount]);
  const extras: [string, number][] = [...reimb.map(([a, b]) => [`Reimbursement: ${a}`, b] as [string, number]), ...hist];
  if (extras.length) {
    const h = extras.length * 13 + 6;
    doc.rect(M, y, R - M, h);
    extras.forEach(([label, amount], i) => {
      fit(label, M + 3, y + 12 + i * 13, (R - M) * 0.7, { size: 8 });
      text(num(amount), R - 3, y + 12 + i * 13, { size: 8, align: 'right' });
    });
    y += h + 3;
  }

  // ---------------------------------------------------------------- net pay
  doc.rect(M, y, R - M, 32);
  text('Net Pay', M + 3, y + 11, { bold: true, size: 8.5 });
  text(`: ₹ ${num(l.net)}`, M + 82, y + 11, { bold: true, size: 8.5 });
  text('In words', M + 3, y + 26, { bold: true, size: 8.5 });
  fit(`: ₹INR ${rupeesInWords(l.net)} Only`, M + 82, y + 26, R - M - 90, { bold: true, size: 8.5 });
  y += 32;
  doc.rect(M, y, R - M, 16);
  text('*This is a system generated payslip and does not require signature', M + 3, y + 11, { bold: true, size: 8 });
  y += 16 + 14;

  const s = l.statutory;
  if (s.pfEmployer > 0 || s.esicEmployer > 0) {
    font(false, 7); doc.setTextColor(110);
    doc.text(`Employer contributions this month (not deducted from pay): provident fund ${num(s.pfEmployer)}${s.esicEmployer > 0 ? `, ESIC ${num(s.esicEmployer)}` : ''}.`, M, y);
    doc.setTextColor(0);
  }
  doc.save(`payslip-${slip.month}-${String(e.empId || e.name).replace(/[^a-z0-9]+/gi, '-')}.pdf`);
}
