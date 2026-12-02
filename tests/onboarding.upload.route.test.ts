import assert from 'node:assert/strict';
import express from 'express';
import { __useFakeAdmin } from '../api/_lib/firebaseAdmin.ts';
import { FakeFirestore } from './fakeFirestore.ts';
import { registerOnboardingRoutes } from '../api/_lib/onboardingExpress.ts';

// A candidate has no login: the upload must work over real HTTP with only the private link.
const fdb = new FakeFirestore();
__useFakeAdmin({ db: fdb, auth: { verifyIdToken: async () => { throw new Error('no login'); } } });
const token = 'a'.repeat(48);
fdb.seed('onboardings', 'o1', { id: 'o1', companyId: 'c1', token, status: 'DOCS_REQUESTED', docs: {}, events: [] });

async function main() {
  const app = express();
  app.use(express.json());
  registerOnboardingRoutes(app);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as any).port}/api/onboarding`;
  const put = (t: string, body: Buffer) => fetch(`${base}/upload?token=${t}&docKey=photo&fileName=me.jpeg`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(body) });
  try {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2 * 1024 * 1024)]);
    const res = await put(token, jpeg);
    assert.equal(res.status, 200, await res.text());
    assert.equal(fdb.all('onboardings')[0].docs.photo.size, jpeg.length);
    assert.equal((await put('b'.repeat(48), jpeg)).status, 404, 'a wrong link is refused');
    assert.equal((await fetch(`${base}/public-info?token=${token}`)).status, 200);
    assert.equal((await fetch(`${base}/list`)).status, 401, 'HR actions still need a sign-in');
    console.log('onboarding.upload.route.test.ts passed');
  } finally {
    server.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
