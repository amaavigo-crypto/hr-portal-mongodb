/** HTML letter templates: cleaning, escaping merge values, and the text <-> HTML switch. */
import assert from 'node:assert/strict';
import { htmlToText, letterDocument, renderHtmlTemplate, sanitizeLetterHtml, textToHtml } from '../shared/letterHtml.ts';

const dirty = `<html><head><script>alert(1)</script><style>p{color:red}</style></head><body>
<p onclick="steal()" class="x">Hi</p><a href="javascript:alert(1)">x</a><a href='JavaScript:evil()'>y</a>
<img src="data:image/png;base64,AAAA"><img src="data:text/html;base64,AAAA"><iframe src="https://evil"></iframe>
<form action="/x"><input name="a"></form><svg><script>1</script></svg><div style="background:url(javascript:alert(1))">z</div></body></html>`;
const clean = sanitizeLetterHtml(dirty);
assert.ok(!/<script/i.test(clean), 'script removed');
assert.ok(!/onclick/i.test(clean), 'handlers removed');
assert.ok(!/javascript:/i.test(clean), 'javascript: links removed');
assert.ok(!/<iframe|<form|<input|<svg/i.test(clean), 'frames, forms and svg removed');
assert.ok(clean.includes('data:image/png;base64,AAAA'), 'inline png logo kept');
assert.ok(!clean.includes('data:text/html'), 'other data: urls removed');
assert.ok(clean.includes('<style>p{color:red}</style>') && clean.includes('class="x"'), 'styles kept');

const r = renderHtmlTemplate('<p>Dear {{employee_name}}, CTC {{ctc}} {{ missing_one }}</p>', { employee_name: '<b>Asha</b> & co', ctc: '' });
assert.equal(r.text, '<p>Dear &lt;b&gt;Asha&lt;/b&gt; &amp; co, CTC {{ctc}} {{missing_one}}</p>');
assert.deepEqual(r.missing.sort(), ['ctc', 'missing_one']);

const html = textToHtml('Dear {{employee_name}},\n\nLine one\nLine two');
assert.ok(html.includes('<p>Dear {{employee_name}},</p>') && html.includes('Line one<br>'));
assert.equal(htmlToText(html), 'Dear {{employee_name}},\n\nLine one\nLine two');

const doc = letterDocument('<p>Body</p>', { ref: 'OFR/2026/0001', title: 'a' });
assert.ok(doc.startsWith('<!DOCTYPE html>') && doc.includes('Ref: OFR/2026/0001') && doc.includes('<title>a</title>'));
const doc2 = letterDocument('<html><head><style>x{}</style></head><body class="b"><p>B</p></body></html>', { ref: 'R1' });
assert.ok(doc2.includes('<body class="b"><div') && doc2.includes('Ref: R1') && doc2.includes('<meta charset="utf-8">'));
console.log('letter html ok');
