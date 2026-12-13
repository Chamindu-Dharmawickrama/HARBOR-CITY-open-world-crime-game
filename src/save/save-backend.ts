/**
 * Where saves are kept: IndexedDB in the browser (`IndexedDbBackend`), memory in tests or when
 * the browser refuses storage. Values are structured-clonable plain data.
 */
export interface SaveBackend {
  /** 'indexeddb' | 'memory' (shown in the menu when saves will not survive a reload). */
  readonly kind: string;
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

/** In-memory backend (tests; fallback when IndexedDB is unavailable). Stores deep copies. */
export class MemorySaveBackend implements SaveBackend {
  readonly kind = 'memory';
  readonly data = new Map<string, unknown>();

  get(key: string): Promise<unknown> {
    const value = this.data.get(key);
    return Promise.resolve(value === undefined ? undefined : structuredClone(value));
  }

  put(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value));
    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.data.delete(key);
    return Promise.resolve();
  }

  keys(): Promise<string[]> {
    return Promise.resolve([...this.data.keys()]);
  }
}
