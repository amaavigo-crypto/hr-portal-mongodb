/** Uploaded files: the served type comes from the extension, and a link only ever opens the file it names. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileHeaders, servingType, storedFile } from '../api/_lib/storageFiles.ts';

// nothing that can run script is opened in the browser
for (const name of ['a.html', 'a.htm', 'a.svg', 'a.xml', 'a.xhtml', 'a.js', 'a.bin', 'noextension', 'x.constructor']) {
  assert.deepEqual(servingType(name), { contentType: 'application/octet-stream', inline: false }, name);
}
assert.deepEqual(servingType('Policy.PDF'), { contentType: 'application/pdf', inline: true });
assert.equal(servingType('a.docx').inline, false);
assert.equal(fileHeaders('a.pdf')['X-Content-Type-Options'], 'nosniff');
assert.equal(fileHeaders('a.html')['Content-Disposition'], 'attachment');
assert.match(fileHeaders('a.pdf')['Cache-Control'], /^private/);

// exact names only
const dir = mkdtempSync(join(tmpdir(), 'files-'));
try {
  writeFileSync(join(dir, 'doc_123_abc.pdf'), 'x');
  writeFileSync(join(dir, 'doc_123_abc.pdf.meta.json'), '{}');
  assert.equal(storedFile(dir, 'doc_123_abc.pdf'), join(dir, 'doc_123_abc.pdf'));
  for (const other of ['doc', 'doc_123', 'abc.pdf', 'zz_doc_123_abc.pdf', 'doc_123_abc.pdf.meta.json', '..', '.', '']) {
    assert.equal(storedFile(dir, other), null, other);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('stored file tests passed');
