/** Small in-memory stand-in for the parts of the Firestore Admin API the leave code uses. */
type Doc = Record<string, any>;

/** Real Firestore refuses undefined values anywhere in a document; the fake does too so such bugs show up in tests. */
function rejectUndefined(v: any, path = ''): void {
  if (v === undefined) throw new Error(`Cannot use "undefined" as a Firestore value (found in field "${path}").`);
  if (Array.isArray(v)) v.forEach((x, i) => rejectUndefined(x, `${path}[${i}]`));
  else if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) Object.entries(v).forEach(([k, x]) => rejectUndefined(x, path ? `${path}.${k}` : k));
}

class Snap {
  constructor(public id: string, private d: Doc | undefined, public ref: DocRef) {}
  get exists() { return this.d !== undefined; }
  data() { return this.d === undefined ? undefined : structuredClone(this.d); }
  get(f: string) { return this.d?.[f]; }
}

class DocRef {
  constructor(private store: Map<string, Doc>, public id: string) {}
  async get() { return new Snap(this.id, this.store.get(this.id), this); }
  raw() { return JSON.stringify(this.store.get(this.id) ?? null); }
  async set(data: Doc, opts?: { merge?: boolean }) {
    rejectUndefined(data);
    this.store.set(this.id, opts?.merge ? { ...(this.store.get(this.id) || {}), ...structuredClone(data) } : structuredClone(data));
  }
  async update(data: Doc) {
    rejectUndefined(data);
    if (!this.store.has(this.id)) throw new Error('NOT_FOUND');
    // As in the real adapter, a key such as 'docs.bank' changes that one entry inside the map.
    const next: any = structuredClone(this.store.get(this.id)!);
    for (const [key, value] of Object.entries(structuredClone(data))) {
      const path = key.split('.');
      const last = path.pop()!;
      path.reduce((o: any, k) => (o[k] = o[k] && typeof o[k] === 'object' ? o[k] : {}), next)[last] = value;
    }
    this.store.set(this.id, next);
  }
  async delete() { this.store.delete(this.id); }
}

class Query {
  constructor(private store: Map<string, Doc>, private filters: ((d: Doc) => boolean)[] = [], private max = Infinity, private sort?: [string, 1 | -1]) {}
  where(field: string, op: string, value: any) {
    const f = (d: Doc) => (op === '==' ? d[field] === value : op === 'in' ? value.includes(d[field]) : op === '<=' ? d[field] <= value : op === '>=' ? d[field] >= value : op === 'array-contains' ? Array.isArray(d[field]) && d[field].includes(value) : false);
    return new Query(this.store, [...this.filters, f], this.max, this.sort);
  }
  orderBy(field: string, dir: 'asc' | 'desc' = 'asc') { return new Query(this.store, this.filters, this.max, [field, dir === 'desc' ? -1 : 1]); }
  limit(n: number) { return new Query(this.store, this.filters, n, this.sort); }
  async get() {
    const found = [...this.store.entries()].filter(([, d]) => this.filters.every((f) => f(d)));
    const sort = this.sort;
    if (sort) found.sort(([, a], [, b]) => (a[sort[0]] < b[sort[0]] ? -sort[1] : a[sort[0]] > b[sort[0]] ? sort[1] : 0));
    const docs = found.slice(0, this.max)
      .map(([id, d]) => new Snap(id, d, new DocRef(this.store, id)));
    return { docs, empty: docs.length === 0, size: docs.length, forEach: (fn: (s: Snap) => void) => docs.forEach(fn) };
  }
}

class Collection extends Query {
  private n = 0;
  constructor(private s: Map<string, Doc>) { super(s); }
  doc(id?: string) { return new DocRef(this.s, id ?? `auto${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}${this.n++}`); }
}

class InMemoryFirestore {
  stores = new Map<string, Map<string, Doc>>();
  private store(name: string) { if (!this.stores.has(name)) this.stores.set(name, new Map()); return this.stores.get(name)!; }
  collection(name: string) { return new Collection(this.store(name)); }
  async listCollections() { return [...this.stores.keys()].map((id) => ({ id })); }
  batch() {
    const ops: (() => Promise<void>)[] = [];
    return {
      set: (r: DocRef, d: Doc, o?: any) => { ops.push(() => r.set(d, o)); },
      update: (r: DocRef, d: Doc) => { ops.push(() => r.update(d)); },
      delete: (r: DocRef) => { ops.push(() => r.delete()); },
      commit: async () => { for (const op of ops) await op(); },
    };
  }
  /** Like Firestore: if a document read inside the transaction changed before it commits, the whole function runs again. */
  async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const writes: (() => Promise<void>)[] = [];
      const reads: [DocRef, string][] = [];
      const tx = {
        // The version is noted in the same tick the record is read, so a save landing in between is seen as a conflict.
        get: async (r: DocRef) => { reads.push([r, r.raw()]); const snap = await r.get(); await Promise.resolve(); return snap; },
        set: (r: DocRef, d: Doc, o?: any) => { writes.push(() => r.set(d, o)); },
        update: (r: DocRef, d: Doc) => { writes.push(() => r.update(d)); },
      };
      const out = await fn(tx);
      if (reads.some(([r, v]) => r.raw() !== v)) continue;
      // Like Firestore, the commit is atomic: every write lands in the same tick, so nothing else can read half of it.
      await Promise.all(writes.map((w) => w()));
      return out;
    }
    throw new Error('transaction kept conflicting');
  }
  seed(name: string, id: string, data: Doc) { this.store(name).set(id, structuredClone(data)); }
  all(name: string): Record<string, any>[] { return [...this.store(name).entries()].map(([id, d]) => ({ id, ...d })); }
}

/**
 * `TEST_DB=mongo npx tsx tests/<name>.test.ts` runs the same test against the MongoDB adapter (api/_lib/mongoFirestore.ts)
 * on top of an in-memory stand-in for the driver, instead of the plain in-memory fake above.
 */
import { MongoFirestore } from '../api/_lib/mongoFirestore.ts';
import { StubMongoDb } from './mongoStub.ts';

class MongoBackedFake extends MongoFirestore {
  stub = new StubMongoDb();
  constructor() {
    const stub = new StubMongoDb();
    super(stub as any);
    this.stub = stub;
  }
  get stores() { return new Map([...this.stub.cols].map(([name, c]) => [name, (c as any).rows as Map<string, Doc>])); }
  seed(name: string, id: string, data: Doc) { (this.stub.collection(name) as any).rows.set(id, { _id: id, ...structuredClone(data) }); }
  all(name: string): Record<string, any>[] { return [...(this.stub.collection(name) as any).rows.values()].map(({ _id, ...d }: any) => ({ id: _id, ...d })); }
}

export type FakeFirestore = InMemoryFirestore;
export const FakeFirestore = (process.env.TEST_DB === 'mongo' ? MongoBackedFake : InMemoryFirestore) as unknown as typeof InMemoryFirestore;
