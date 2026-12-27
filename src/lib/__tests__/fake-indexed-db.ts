/**
 * The part of IndexedDB that `localPersistence` uses, for tests in Node. Transactions run one after another, and one
 * that has nothing left to do completes: a request made later throws, as in a browser.
 */
type Row = Record<string, any>;

class FakeRequest {
  result: any;
  error: unknown = null;
  onsuccess: ((event: any) => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  onupgradeneeded: ((event: any) => void) | null = null;
}

class FakeStore {
  readonly rows = new Map<string, Row>();
  constructor(readonly keyPath: string | string[]) {}
  key = (row: Row) => JSON.stringify(Array.isArray(this.keyPath) ? this.keyPath.map(path => row[path]) : row[this.keyPath]);
}

class FakeTransaction {
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private readonly queue: (() => void)[] = [];
  private isFinished = false;

  constructor(private readonly stores: Map<string, FakeStore>) {}

  private request(run: () => any): FakeRequest {
    if (this.isFinished) throw new Error('TransactionInactiveError');
    const request = new FakeRequest();
    this.queue.push(() => { request.result = run(); request.onsuccess?.({ target: request }); });
    return request;
  }

  objectStore(name: string) {
    const store = this.stores.get(name)!;
    const all = (type?: string) => [...store.rows.values()].filter(row => type === undefined || row.type === type).map(row => structuredClone(row));
    return {
      get: (key: any) => this.request(() => structuredClone(store.rows.get(JSON.stringify(key)))),
      getAll: () => this.request(() => all()),
      index: () => ({ getAll: (type: string) => this.request(() => all(type)) }),
      put: (row: Row) => { const copy = structuredClone(row); return this.request(() => void store.rows.set(store.key(copy), copy)); },
      delete: (key: any) => this.request(() => void store.rows.delete(JSON.stringify(key))),
    };
  }

  async run(): Promise<void> {
    await new Promise(resolve => setImmediate(resolve));
    while (this.queue.length) {
      this.queue.shift()!();
      await new Promise(resolve => setImmediate(resolve));
    }
    this.isFinished = true;
    this.oncomplete?.();
  }
}

/** A database for one browser profile. Stub it as the global `indexedDB`. */
export function fakeIndexedDB() {
  const stores = new Map<string, FakeStore>();
  let last: Promise<void> = Promise.resolve();
  const db = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore: (name: string, { keyPath }: { keyPath: string | string[] }) => {
      stores.set(name, new FakeStore(keyPath));
      return { createIndex: () => {} };
    },
    transaction: () => {
      const transaction = new FakeTransaction(stores);
      last = last.then(() => transaction.run());
      return transaction;
    },
  };
  return {
    clear: () => { for (const store of stores.values()) store.rows.clear(); },
    open: () => {
      const request = new FakeRequest();
      setImmediate(() => {
        request.result = db;
        if (!stores.size) request.onupgradeneeded?.({ target: request });
        request.onsuccess?.({ target: request });
      });
      return request;
    },
  };
}
