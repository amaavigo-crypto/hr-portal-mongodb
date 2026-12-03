/** A Word file can not smuggle script into the page: unsafe links and embedded frames are removed (src/utils/docxPreview.ts). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanRenderedDocx, isSafeDocumentLink } from '../src/utils/docxPreview.ts';

for (const good of ['https://example.com', 'HTTP://example.com', 'mailto:a@b.co', 'tel:+911234', '#section-2']) assert.ok(isSafeDocumentLink(good), good);
for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,<script></script>', 'vbscript:x', 'file:///etc/passwd', '/api/anything', '']) {
  assert.ok(!isSafeDocumentLink(bad), JSON.stringify(bad));
}

const link = (href: string) => {
  const attrs: Record<string, string> = { href };
  return { attrs, getAttribute: (n: string) => attrs[n] ?? null, setAttribute: (n: string, v: string) => { attrs[n] = v; }, removeAttribute: (n: string) => { delete attrs[n]; } };
};
const links = [link('javascript:alert(1)'), link('https://example.com'), link('#top')];
let framesRemoved = 0;
cleanRenderedDocx({ querySelectorAll: (q: string) => (q === 'a' ? links : [{ remove: () => { framesRemoved += 1; } }]) } as any);
assert.equal(framesRemoved, 1);
assert.deepEqual(links.map((l) => l.attrs.href), [undefined, 'https://example.com', '#top']);
assert.equal(links[1].attrs.rel, 'noopener noreferrer');

// Nothing renders Word files except through the safe wrapper.
const viewer = readFileSync('src/components/DocumentViewer.tsx', 'utf8');
assert.ok(!viewer.includes("from 'docx-preview'"));
console.log('docx preview safety: ok');
