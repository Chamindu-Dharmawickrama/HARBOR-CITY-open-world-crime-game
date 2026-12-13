import type { SaveBackend } from './save-backend';

export const SAVE_DATABASE = 'harbor-city';
const STORE = 'saves';
const DB_VERSION = 1;

function promised<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
  });
}

/**
 * Saves in IndexedDB (a thin native wrapper: one object store keyed by slot). Writes resolve
 * when their transaction has committed.
 */
export class IndexedDbBackend implements SaveBackend {
  readonly kind = 'indexeddb';

  private constructor(private readonly db: IDBDatabase) {}

  /** Opens (and on first use creates) the database; rejects when the browser refuses storage. */
  static open(factory: IDBFactory = indexedDB, name = SAVE_DATABASE): Promise<IndexedDbBackend> {
    return new Promise((resolve, reject) => {
      const request = factory.open(name, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(new IndexedDbBackend(request.result));
      request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
      request.onblocked = () => reject(new Error('IndexedDB open blocked'));
    });
  }

  async get(key: string): Promise<unknown> {
    const tx = this.db.transaction(STORE, 'readonly');
    return promised(tx.objectStore(STORE).get(key));
  }

  async put(key: string, value: unknown): Promise<void> {
    const tx = this.db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    return done(tx);
  }

  async delete(key: string): Promise<void> {
    const tx = this.db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    return done(tx);
  }

  async keys(): Promise<string[]> {
    const tx = this.db.transaction(STORE, 'readonly');
    const keys = await promised(tx.objectStore(STORE).getAllKeys());
    return keys.filter((k): k is string => typeof k === 'string');
  }
}
