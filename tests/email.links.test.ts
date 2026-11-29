/** Web addresses in emails are clickable, and nothing typed into a message can add its own HTML. */
import assert from 'node:assert/strict';
import { convertBodyToOutlookHtml as html } from '../api/_lib/serverEmail.ts';

const url = `https://hr.example.com/?test=${'a'.repeat(48)}`;
assert.ok(html(`Open your test: ${url}\nPlease start soon.`).includes(`<a href="${url}"`));
assert.ok(html(`- Link: ${url}`).includes(`<a href="${url}"`));
assert.ok(html(`- ${url}`).includes(`<a href="${url}"`), 'a list item that is only an address is not split at "https:"');
assert.ok(html(`1. Go to ${url}`).includes(`<a href="${url}"`));
assert.match(html('See https://a.com/x. Or (https://b.com)'), /href="https:\/\/a\.com\/x"[^>]*>https:\/\/a\.com\/x<\/a>\./);
assert.match(html('(https://b.com)'), /href="https:\/\/b\.com"[^>]*>https:\/\/b\.com<\/a>\)/);
assert.ok(html('https://a.com/?a=1&b=2').includes('href="https://a.com/?a=1&amp;b=2"'));
const nasty = html('<img src=x onerror=alert(1)> javascript:alert(1) https://a.com/"onmouseover="x');
assert.ok(!/<img|href="javascript|"onmouseover="x/.test(nasty));
console.log('email link tests passed');
