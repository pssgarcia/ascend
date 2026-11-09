import kv from "expo-sqlite/kv-store";
import type { KvStore } from "./kvStore";

export type { KvStore } from "./kvStore";

export function createKvStore(): KvStore {
  return { durable: true, get: (k) => kv.getItemSync(k), set: (k, v) => kv.setItemSync(k, v) };
}

