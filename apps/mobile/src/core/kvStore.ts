export interface KvStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/** Web/default key-value store: localStorage when present, otherwise memory. */
export function createKvStore(): KvStore {
  if (typeof localStorage !== "undefined") {
    return { get: (k) => localStorage.getItem(k), set: (k, v) => localStorage.setItem(k, v) };
  }
  const mem = new Map<string, string>();
  return { get: (k) => mem.get(k) ?? null, set: (k, v) => void mem.set(k, v) };
}
