/**
 * HTML letter templates. Pure, shared by the server (cleaning on save and issue) and the screens (preview, print).
 * Templates are cleaned of anything that could run code; they are also always shown in a sandboxed frame with scripts off.
 */

/** Big enough for a designed letter with an inline logo. */
export const MAX_LETTER_HTML = 300_000;
export const MAX_LETTER_TEXT = 20_000;

export type LetterFormat = 'text' | 'html';
export const letterFormat = (v: unknown): LetterFormat => (v === 'html' ? 'html' : 'text');

export const escapeHtml = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const BLOCKED_PAIRED = ['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'noscript', 'template', 'svg', 'math'];
const BLOCKED_SINGLE = ['base', 'link', 'meta', 'input', 'button', 'textarea', 'select', 'portal'];

/** Removes scripts, frames, forms, event handlers and javascript: links. Styles, tables and images stay. */
export function sanitizeLetterHtml(html: string): string {
  let out = String(html ?? '');
  out = out.replace(/<!--[\s\S]*?-->/g, '');
  for (const t of BLOCKED_PAIRED) out = out.replace(new RegExp(`<${t}\\b[\\s\\S]*?<\\/${t}\\s*>`, 'gi'), '');
  for (const t of [...BLOCKED_PAIRED, ...BLOCKED_SINGLE]) out = out.replace(new RegExp(`<\\/?${t}\\b[^>]*>`, 'gi'), '');
  // on*="…" handlers, quoted or not
  out = out.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // dangerous URLs in attributes and CSS (data: images are allowed for inline logos)
  out = out.replace(/(href|src|xlink:href|action|formaction|background|poster)\s*=\s*("|')\s*(javascript|vbscript|data(?!:image\/(png|jpe?g|gif|webp);))[^"']*\2/gi, '$1=$2#$2');
  out = out.replace(/(href|src|xlink:href|action|formaction|background|poster)\s*=\s*(javascript|vbscript|data(?!:image\/(png|jpe?g|gif|webp);))[^\s>]*/gi, '$1="#"');
  out = out.replace(/expression\s*\(/gi, '(').replace(/url\(\s*(["']?)\s*(javascript|vbscript):[^)]*\)/gi, 'url()');
  out = out.replace(/@import[^;]*;?/gi, '');
  return out;
}

/** Fills {{fields}}; values are escaped. Fields without a value stay as {{field}} and are reported as missing. */
export function renderHtmlTemplate(body: string, values: Record<string, string>): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const text = body.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (whole, raw: string) => {
    const key = raw.toLowerCase();
    const v = values[key];
    if (v === undefined || v === null || String(v).trim() === '') { missing.add(key); return whole.replace(/\s+/g, ''); }
    return escapeHtml(String(v)).replace(/\n/g, '<br>');
  });
  return { text, missing: [...missing] };
}

/** A plain-text letter as a simple HTML starting point (used when a template is switched to HTML). */
export function textToHtml(text: string): string {
  const paras = String(text || '').split(/\n{2,}/).map((p) => `  <p>${escapeHtml(p).replace(/\n/g, '<br>\n')}</p>`).join('\n');
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  @page { size: A4; margin: 20mm; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 11pt; line-height: 1.5; color: #111; }
  p { margin: 0 0 12px; }
</style>
</head>
<body>
${paras}
</body>
</html>`;
}

/** Text of an HTML letter, for switching a template back to plain text. */
export function htmlToText(html: string): string {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<br\s*\/?>[ \t]*\n?/gi, '\n').replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .split('\n').map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** A full HTML document for the frame or the printer, with the reference number in the top right corner. */
export function letterDocument(html: string, opts: { ref?: string; title?: string } = {}): string {
  const clean = sanitizeLetterHtml(html);
  const ref = opts.ref ? `<div style="position:absolute;top:0;right:0;font:8.5pt Arial,sans-serif;color:#777">Ref: ${escapeHtml(opts.ref)}</div>` : '';
  const title = opts.title ? `<title>${escapeHtml(opts.title)}</title>` : '';
  const shell = `<meta charset="utf-8">${title}<style>html,body{margin:0}body{position:relative;background:#fff}@media screen{body{padding:24px}}</style>`;
  if (/<html[\s>]/i.test(clean)) {
    const withHead = /<head[\s>]/i.test(clean) ? clean.replace(/<head([^>]*)>/i, `<head$1>${shell}`) : clean.replace(/<html([^>]*)>/i, `<html$1><head>${shell}</head>`);
    return /<body[^>]*>/i.test(withHead) ? withHead.replace(/<body([^>]*)>/i, `<body$1>${ref}`) : withHead;
  }
  return `<!DOCTYPE html><html><head>${shell}</head><body>${ref}${clean}</body></html>`;
}
