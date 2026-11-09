export interface KvStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  /**
   * True only when what is written survives an app restart. A store that falls back to memory says `false`; an adapter that
   * does not say (a test fake) is treated as not proven durable by the coach runtime.
   */
  readonly durable?: boolean;
}

function memoryStore(): KvStore {
  const mem = new Map<string, string>();
  return { durable: false, get: (k) => mem.get(k) ?? null, set: (k, v) => void mem.set(k, v) };
}

/** Web/default key-value store: localStorage when it really works, otherwise memory (reported as not durable). */
export function createKvStore(): KvStore {
  if (typeof localStorage !== "undefined" && localStorage) {
    try {
      // Safari private mode and blocked site data expose localStorage but refuse writes.
      const probe = "coach-kv.probe";
      localStorage.setItem(probe, "1");
      const readBack = localStorage.getItem(probe) === "1";
      localStorage.removeItem(probe);
      if (readBack) return { durable: true, get: (k) => localStorage.getItem(k), set: (k, v) => localStorage.setItem(k, v) };
    } catch {
      // fall through to memory
    }
  }
  return memoryStore();
}
