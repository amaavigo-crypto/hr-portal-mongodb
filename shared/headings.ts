/**
 * Title Case for the headings of Excel/CSV files: "Gross salary paid" becomes "Gross Salary Paid". Short forms stay in
 * capitals and small words stay lowercase unless first. For headings only, never for data. Government and bank upload
 * files keep the exact headings those portals expect, so they do not use this.
 */
const SHORT_FORMS = new Set(['id', 'pan', 'uan', 'ifsc', 'pf', 'esi', 'esic', 'tds', 'tan', 'ctc', 'lop', 'pt', 'lwf', 'edli', 'epf', 'eps', 'ip', 'ist', 'kpi', 'url', 'utr', 'bsr', 'gst', 'gstin', 'hr']);
const SMALL_WORDS = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'per', 'the', 'to', 'with']);

export function titleHeading(heading: string): string {
  let first = true;
  return heading.replace(/[A-Za-z][A-Za-z']*/g, (word, at: number) => {
    const isFirst = first;
    first = false;
    const low = word.toLowerCase();
    if (SHORT_FORMS.has(low)) return low.toUpperCase();
    // "In / Out" and "Check-In": a word right after a slash or hyphen is capitalised even if it is a small word.
    const joined = /[-/]\s*$/.test(heading.slice(0, at));
    if (!isFirst && !joined && SMALL_WORDS.has(low)) return low;
    return word[0].toUpperCase() + word.slice(1);
  });
}
export const titleHeadings = (headings: string[]): string[] => headings.map(titleHeading);
