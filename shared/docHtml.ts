/**
 * HTML for offer documents (offer letter, checklist, NDA, agreement).
 *
 * HR can paste HTML. It is cleaned with an allow-list before it is saved and again before it is shown, so a
 * pasted page cannot run scripts, load outside code, or reach anything but plain formatting, tables, links and images.
 * No DOM is used, so the same function runs on the server and in the browser.
 */

const ALLOWED = new Set([
  'p', 'br', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'small', 'sub', 'sup',
  'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col', 'a', 'img', 'hr', 'blockquote', 'pre', 'center',
]);
/** These are removed together with everything inside them. */
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript', 'svg', 'math', 'head', 'title', 'form', 'textarea', 'select', 'button', 'frameset', 'applet']);
const VOID = new Set(['br', 'img', 'hr', 'col']);

const PLAIN_ATTRS: Record<string, string[]> = {
  td: ['colspan', 'rowspan', 'align', 'valign', 'width', 'height'],
  th: ['colspan', 'rowspan', 'align', 'valign', 'width', 'height'],
  table: ['width', 'border', 'cellpadding', 'cellspacing', 'align'],
  col: ['span', 'width'], colgroup: ['span', 'width'],
  img: ['alt', 'width', 'height'],
  ol: ['start', 'type'],
  p: ['align'], div: ['align'], h1: ['align'], h2: ['align'], h3: ['align'], h4: ['align'], h5: ['align'], h6: ['align'],
};
const STYLE_PROPS = new Set([
  'color', 'background-color', 'background', 'font-weight', 'font-style', 'font-size', 'font-family', 'text-align', 'text-decoration', 'text-transform', 'text-indent',
  'line-height', 'letter-spacing', 'vertical-align', 'white-space', 'width', 'max-width', 'min-width', 'height', 'display',
  'margin', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right', 'padding', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
  'border', 'border-top', 'border-bottom', 'border-left', 'border-right', 'border-color', 'border-width', 'border-style', 'border-collapse', 'border-spacing', 'border-radius',
  'list-style-type',
]);
const STYLE_VALUE = /^[#a-z0-9\s.,%()\-"'!+]+$/i;
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', colon: ':', tab: '\t', newline: '\n', lpar: '(', rpar: ')' };

export const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function decode(v: string): string {
  return v
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => { const n = parseInt(h, 16); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; })
    .replace(/&#(\d+);?/g, (_, d) => { const n = parseInt(d, 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; })
    .replace(/&([a-z]+);?/gi, (m, name) => NAMED[String(name).toLowerCase()] ?? m);
}

function safeUrl(raw: string, allowData: boolean): string | null {
  const v = decode(raw).replace(/[\u0000- \u007f-\u009f]+/g, '');
  if (!v) return null;
  if (allowData) return /^(https:\/\/|data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$)/i.test(v) ? v : null;
  return /^(https?:\/\/|mailto:|tel:|#)/i.test(v) ? v : null;
}

function safeStyle(raw: string): string {
  const v = decode(raw).replace(/\/\*[\s\S]*?\*\//g, '');
  if (/[\\<>@{}]|url\s*\(|expression|javascript|behavior|binding|image-set|var\s*\(/i.test(v)) return '';
  const out: string[] = [];
  for (const part of v.split(';')) {
    const i = part.indexOf(':');
    if (i < 1) continue;
    const prop = part.slice(0, i).trim().toLowerCase();
    const val = part.slice(i + 1).trim();
    if (STYLE_PROPS.has(prop) && val && val.length <= 120 && STYLE_VALUE.test(val)) out.push(`${prop}:${val}`);
  }
  return out.join(';');
}

/** One tag: name, then attributes as name, optional "double", 'single' or bare value. */
const TAG = /<\s*(\/?)\s*([a-z][a-z0-9]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>`=]+))?)*)\s*(\/?)>/iy;
const ATTR = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`=]+)))?/g;

function rebuild(name: string, attrText: string): string {
  const keep: string[] = [];
  const plain = PLAIN_ATTRS[name] || [];
  let m: RegExpExecArray | null;
  ATTR.lastIndex = 0;
  while ((m = ATTR.exec(attrText))) {
    const an = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    if (an === 'style') { const s = safeStyle(val); if (s) keep.push(`style="${escapeHtml(s)}"`); }
    else if (name === 'a' && an === 'href') { const u = safeUrl(val, false); if (u) keep.push(`href="${escapeHtml(u)}"`); }
    else if (name === 'img' && an === 'src') { const u = safeUrl(val, true); if (u) keep.push(`src="${escapeHtml(u)}"`); }
    else if (plain.includes(an)) { const d = decode(val).trim(); if (d.length <= 40 && /^[a-z0-9%.\-\s]*$/i.test(d)) keep.push(`${an}="${escapeHtml(d)}"`); }
  }
  if (name === 'a') keep.push('target="_blank"', 'rel="noopener noreferrer"');
  return keep.length ? ` ${keep.join(' ')}` : '';
}

export function sanitizeDocHtml(input: string): string {
  const src = String(input ?? '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<![^>]*>|<\?[^>]*>/g, '');
  let out = '';
  let i = 0;
  const open: string[] = [];
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) { out += src.slice(i); break; }
    out += src.slice(i, lt);
    TAG.lastIndex = lt;
    const m = TAG.exec(src);
    if (!m) { out += '&lt;'; i = lt + 1; continue; }
    i = lt + m[0].length;
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    if (DROP_WITH_CONTENT.has(name)) {
      if (!closing && !m[4]) {
        const end = new RegExp(`<\\s*/\\s*${name}\\s*>`, 'i').exec(src.slice(i));
        i = end ? i + end.index + end[0].length : src.length;
      }
      continue;
    }
    if (!ALLOWED.has(name)) continue;
    if (closing) {
      const at = open.lastIndexOf(name);
      if (at >= 0) { while (open.length > at) out += `</${open.pop()}>`; }
      continue;
    }
    out += `<${name}${rebuild(name, m[3] || '')}${VOID.has(name) ? ' /' : ''}>`;
    if (!VOID.has(name)) open.push(name);
  }
  while (open.length) out += `</${open.pop()}>`;
  return out;
}

/** True when the text is HTML (has a real tag) and not a plain-text letter. */
export function isHtmlDoc(s: unknown): boolean {
  return typeof s === 'string' && /<\/?(p|div|br|table|tr|td|th|h[1-6]|ul|ol|li|span|b|strong|i|em|u|a|img|hr|blockquote|center|pre)(\s[^>]*)?\/?>/i.test(s);
}
