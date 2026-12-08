/** File Library: who can see and change what, uploads, signed links, Trash, and company isolation (api/_lib/libraryApi.ts). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { MongoFirestore } from '../api/_lib/mongoFirestore.ts';
import { fileLink, openLibraryFile, removeCompanyLibraryFiles, routeLibrary, uploadToLibrary } from '../api/_lib/libraryApi.ts';
import { StubMongoDb } from './mongoStub.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'library-test-'));
process.env.LIBRARY_DIR = dir;
process.env.STORAGE_URL_SECRET = 'test-secret';
process.env.MONGODB_URI = 'mongodb://stub'; // so field removals use the Mongo adapter's markers

async function main() {
  const db = new MongoFirestore(new StubMongoDb() as any);
  __useFakeAdmin({ db, auth: { verifyIdToken: async (t: string) => JSON.parse(Buffer.from(t, 'base64').toString()) } });

  const person = async (uid: string, companyId: string, departmentId: string, claims: Record<string, unknown> = {}) => {
    await db.collection('employees').doc(uid).set({ id: uid, authUid: uid, companyId, name: uid, email: `${uid}@x.com`, departmentId, active: true });
    return { authorization: `Bearer ${Buffer.from(JSON.stringify({ uid, email: `${uid}@x.com`, cid: companyId, cs: 'ACTIVE', ...claims })).toString('base64')}` };
  };
  await db.collection('companies').doc('c1').set({ id: 'c1', name: 'One', status: 'ACTIVE' });
  await db.collection('companies').doc('c2').set({ id: 'c2', name: 'Two', status: 'ACTIVE' });
  await db.collection('departments').doc('d_hr').set({ id: 'd_hr', companyId: 'c1', name: 'HR' });
  await db.collection('departments').doc('d_other').set({ id: 'd_other', companyId: 'c2', name: 'Other company' });
  const asha = await person('asha', 'c1', 'd_hr');
  const bela = await person('bela', 'c1', 'd_it');
  const hari = await person('hari', 'c1', 'd_hr');
  const boss = await person('boss', 'c1', 'd_it', { adm: true });
  const stranger = await person('stranger', 'c2', 'd_hr', { adm: true });

  const call = (headers: any, action: string, body: any = {}) => routeLibrary({ method: 'POST', action, headers, body });
  const ok = async (headers: any, action: string, body: any = {}) => {
    const r = await call(headers, action, body);
    assert.equal(r.status, 200, `${action}: ${r.json.error}`);
    return r.json;
  };
  const names = async (headers: any) => (await ok(headers, 'list')).entries.map((e: any) => e.name).sort();
  const upload = (headers: any, name: string, content: string, parentId = '') =>
    uploadToLibrary({ headers, query: { name, parentId }, body: Readable.from([Buffer.from(content)]) });
  const open = (url: string) => {
    const u = new URL(url, 'http://x');
    return openLibraryFile(u.pathname.split('/').pop()!, Object.fromEntries(u.searchParams));
  };

  // Private by default
  assert.equal((await call({}, 'list')).status, 401);
  const folder = (await ok(asha, 'folder', { name: 'Handbooks' })).id;
  const first = await upload(asha, 'leave.pdf', 'leave rules', folder);
  assert.equal(first.status, 201, first.json.error);
  const file = first.json.id;
  assert.deepEqual(await names(asha), ['Handbooks', 'leave.pdf']);
  for (const other of [bela, boss, stranger]) assert.deepEqual(await names(other), [], 'private means private, admins included');
  assert.equal((await call(bela, 'link', { id: file })).status, 404);
  assert.equal((await upload(bela, 'x.pdf', 'x', folder)).status, 404);

  // Uploads: type, size, names
  assert.equal((await upload(asha, 'page.html', '<script>')).status, 400);
  assert.equal((await upload(asha, '../up.pdf', 'x')).status, 400);
  assert.equal((await upload(asha, 'empty.pdf', '')).status, 400);
  process.env.LIBRARY_MAX_BYTES = '4';
  assert.equal((await upload(asha, 'big.pdf', '12345')).status, 413);
  delete process.env.LIBRARY_MAX_BYTES;
  assert.deepEqual(fs.readdirSync(path.join(dir, 'c1')), [file], 'refused uploads leave nothing behind');
  const copy = await upload(asha, 'leave copy.pdf', 'leave rules');
  assert.deepEqual(copy.json.duplicates, ['leave.pdf']);

  // Sharing with a department, then the company
  assert.equal((await call(asha, 'access', { id: folder, access: 'department', departmentId: 'd_other' })).status, 400);
  await ok(asha, 'access', { id: folder, access: 'department', departmentId: 'd_hr' });
  assert.deepEqual(await names(hari), ['Handbooks', 'leave.pdf']);
  assert.deepEqual(await names(bela), []);
  assert.deepEqual(await names(stranger), [], 'the same department id in another company sees nothing');
  const link = (await ok(hari, 'link', { id: file })).url;
  const opened = await open(link);
  assert.equal(opened.status, 200);
  assert.equal(fs.readFileSync((opened as any).path, 'utf8'), 'leave rules');
  assert.equal((await open(link.replace('u=hari', 'u=bela'))).status, 403, 'a link can not be re-addressed');
  assert.equal((await open(fileLink('c1', file, 'hari', Date.now() - 2 * 3600_000))).status, 403, 'links expire');
  await ok(asha, 'access', { id: folder, access: 'private' });
  assert.equal((await open(link)).status, 404, 'unsharing stops an already issued link');
  await ok(asha, 'access', { id: folder, access: 'company' });
  assert.deepEqual(await names(bela), ['Handbooks', 'leave.pdf']);

  // Others may look, and add to a shared folder, but not change what is not theirs
  for (const [action, body] of [['rename', { id: file, name: 'mine.pdf' }], ['move', { ids: [file], parentId: null }], ['delete', { ids: [file] }], ['access', { id: folder, access: 'private' }]] as const) {
    assert.ok([400, 403].includes((await call(bela, action, body)).status), action);
  }
  const belas = (await upload(bela, 'notes.txt', 'notes', folder)).json.id;
  assert.equal((await call(asha, 'delete', { ids: [folder] })).status, 400, 'a folder holding other people\'s files is not deleted by its owner');
  await ok(bela, 'delete', { ids: [belas] });

  // A company admin may manage what is shared with them
  await ok(boss, 'rename', { id: file, name: 'Leave policy.pdf' });
  assert.equal((await call(boss, 'rename', { id: file, name: 'bad.exe' })).status, 400);
  assert.equal((await call(boss, 'rename', { id: copy.json.id, name: 'x.pdf' })).status, 404, 'but not what is private');

  // Moves
  const sub = (await ok(asha, 'folder', { name: 'Old', parentId: folder })).id;
  assert.equal((await call(asha, 'move', { ids: [folder], parentId: sub })).status, 400);
  await ok(asha, 'move', { ids: [copy.json.id], parentId: sub });

  // Trash, restore, purge
  await ok(asha, 'delete', { ids: [folder] });
  assert.deepEqual(await names(asha), []);
  assert.equal((await open(link)).status, 404);
  assert.deepEqual((await ok(asha, 'list')).trash.map((e: any) => e.name), ['Handbooks']);
  assert.deepEqual((await ok(bela, 'list')).trash.map((e: any) => e.name), ['notes.txt'], 'Trash shows your own items only');
  await ok(asha, 'restore', { ids: [folder] });
  assert.deepEqual(await names(asha), ['Handbooks', 'Leave policy.pdf', 'Old', 'leave copy.pdf']);
  await ok(asha, 'delete', { ids: [copy.json.id] });
  assert.deepEqual((await ok(boss, 'list')).trash.map((e: any) => e.name).sort(), ['leave copy.pdf', 'notes.txt'], 'an admin sees trashed items from places shared with them');
  assert.equal((await call(stranger, 'purge', { ids: [copy.json.id] })).status, 400);
  await ok(asha, 'purge', { ids: [copy.json.id] });
  assert.ok(!fs.existsSync(path.join(dir, 'c1', copy.json.id)));

  // Items older than the Trash period are removed when the Library is opened
  await ok(asha, 'delete', { ids: [folder] });
  await db.collection('libraryEntries').doc(folder).update({ deletedAt: '2000-01-01T00:00:00.000Z' });
  assert.deepEqual((await ok(asha, 'list')).trash, []);
  assert.ok(!fs.existsSync(path.join(dir, 'c1', file)));

  // Deleted company
  await upload(asha, 'last.pdf', 'last');
  await removeCompanyLibraryFiles('c1');
  assert.ok(!fs.existsSync(path.join(dir, 'c1')));

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('library api: ok');
}
main().catch((e) => { console.error(e); process.exit(1); });
