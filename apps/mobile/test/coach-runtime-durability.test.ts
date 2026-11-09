import { createClientSettings } from "../src/core/clientSettings";
// The web implementation, loaded by file (jest-expo resolves the bare name to the native store).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createKvStore } = require("../src/core/kvStore.ts") as typeof import("../src/core/kvStore");
import { createRuntime } from "../src/core/runtime";
import type { KvStore } from "../src/core/kvStore";

// The runtime decides whether chat storage survives a restart; the coordinator must only ACK what is really kept.

const userMessage = { id: "m1", role: "user" as const, text: "q", at: 1 };
const durableKv = (): KvStore => {
  const mem = new Map<string, string>();
  return { durable: true, get: (k) => mem.get(k) ?? null, set: (k, v) => void mem.set(k, v) };
};

describe("runtime chat-storage durability", () => {
  it("the in-memory fallback is not durable: background sends are refused", async () => {
    const rt = await createRuntime(createClientSettings(), { forceMemory: true, accessToken: async () => "t", ownerId: async () => "owner" });
    expect(rt.coordinator.durable()).toBe(false);
    await expect(rt.coordinator.send({ chatId: "c1", title: "t", userMessage, history: [] })).resolves.toEqual({ ok: false, reason: "ephemeral" });
    expect(rt.chats.get("c1")).toBeUndefined();
  });

  it("an injected durable store allows them", async () => {
    const rt = await createRuntime(createClientSettings(), { forceMemory: true, kv: durableKv(), accessToken: async () => "t", ownerId: async () => "owner" });
    expect(rt.coordinator.durable()).toBe(true);
  });

  it("without localStorage the default store reports itself as not durable", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { value: undefined, configurable: true });
    try {
      expect(createKvStore().durable).toBe(false);
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it("a localStorage that throws on write is not durable either", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: () => null,
        setItem: () => {
          throw new Error("denied");
        },
        removeItem: () => undefined,
      },
      configurable: true,
    });
    try {
      expect(createKvStore().durable).toBe(false);
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
