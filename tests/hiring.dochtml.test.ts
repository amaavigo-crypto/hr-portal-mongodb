/** HTML in offer documents: allow-list cleaning and safe merge fields. */
import assert from 'node:assert/strict';
import { sanitizeDocHtml, isHtmlDoc } from '../shared/docHtml.ts';
import { buildPack } from '../shared/offerEngine.ts';

const bad = [
  '<script>alert(1)</script>x', '<img src=x onerror=alert(1)>', '<a href="javascript:alert(1)">a</a>', '<a href="&#106;avascript:alert(1)">a</a>',
  '<a href=" jav&#x0A;ascript:alert(1)">a</a>', '<div style="background:url(javascript:alert(1))">x</div>', '<iframe src="https://e.com"></iframe>',
  '<svg onload=alert(1)>', '<p onclick="x()">t</p>', '<a href="data:text/html;base64,AAAA">a</a>', '<img src="http://e.com/a.png">', '<<script>script>alert(1)//<</script>',
  '<style>body{display:none}</style>t', '<div style="width:expression(alert(1))">x</div>', '<a href="https://ok.com" title="a>b" onmouseover="x()">l</a>',
];
for (const b of bad) {
  const out = sanitizeDocHtml(b);
  assert.ok(!/on\w+\s*=|javascript:|<script|<iframe|<svg|<style|expression|url\(|data:text/i.test(out.replace(/&lt;script/gi, '')), `unsafe: ${b} -> ${out}`);
}
assert.equal(sanitizeDocHtml('<p style="text-align:center;color:#333;position:fixed">Hi <b>there</b></p>'), '<p style="text-align:center;color:#333">Hi <b>there</b></p>');
assert.equal(sanitizeDocHtml('<table><tr><td colspan="2">A</td></tr></table>'), '<table><tr><td colspan="2">A</td></tr></table>');
assert.match(sanitizeDocHtml('<a href="https://x.com/a?b=1&c=2">l</a>'), /href="https:\/\/x\.com\/a\?b=1&amp;c=2" target="_blank" rel="noopener noreferrer"/);
assert.match(sanitizeDocHtml('<img src="https://x.com/l.png" width="80">'), /<img src="https:\/\/x\.com\/l\.png" width="80" \/>/);
assert.equal(sanitizeDocHtml('<p>open'), '<p>open</p>');
assert.equal(sanitizeDocHtml('a < b and {{x}}'), 'a &lt; b and {{x}}');
assert.ok(isHtmlDoc('<p>x</p>') && !isHtmlDoc('Dear Sam,\nsalary < 5 LPA') && !isHtmlDoc('plain'));

// Candidate details are text, never markup, in an HTML wording. Plain wording is untouched.
const input: any = { companyName: 'Acme <b>&</b> Co', companyAddress: '', candidateName: 'Sam <script>alert(1)</script>', designation: 'Dev', department: 'Eng', managerName: 'M', location: 'Mumbai', workMode: 'Office', employmentType: 'Full-time', joinDate: '2027-01-14', validTill: '2027-01-01', probationMonths: 3, ctcLpa: 8, signatoryName: 'F', signatoryTitle: 'Founder', today: '2026-12-15' };
const r = buildPack(input, { offerLetter: '<h1>{{company_name}}</h1><p>Dear {{candidate_name}}</p><script>x()</script>', nda: 'Plain {{candidate_name}}' });
assert.ok(r.pack.offerLetter.startsWith('<h1>Acme &lt;b&gt;&amp;&lt;/b&gt; Co</h1>'));
assert.ok(!/<script/i.test(r.pack.offerLetter) && r.pack.offerLetter.includes('Sam &lt;script&gt;'));
assert.ok(r.pack.nda.includes('Plain Sam <script>'));
console.log('hiring.dochtml: ok');
