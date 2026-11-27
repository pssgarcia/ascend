import { createTelemetry, type TelemetryDeps } from "../src/core/telemetry";

function setup(opts: { fail?: boolean; stored?: string } = {}) {
  const store = new Map<string, string>(opts.stored ? [["aft.telemetry", opts.stored]] : []);
  const calls: Array<{ fn: string; body: Record<string, unknown> }> = [];
  let day = "2026-10-18";
  let ids = 0;
  const deps: TelemetryDeps = {
    kv: { get: (k) => store.get(k) ?? null, set: (k, v) => void store.set(k, v) },
    rpc: async (fn, body) => {
      calls.push({ fn, body });
      if (opts.fail) throw new Error("offline");
    },
    platform: "android",
    version: "0.3.0+abc",
    newId: () => `id-${++ids}`,
    today: () => day,
  };
  return { deps, calls, store, setDay: (d: string) => void (day = d), make: () => createTelemetry(deps) };
}

describe("anonymous usage reports", () => {
  it("pings once a day with a stable random id, and again when the account state changes", async () => {
    const s = setup();
    const tm = s.make();
    await tm.ping(false);
    await tm.ping(false);
    expect(s.calls).toEqual([{ fn: "app_ping", body: { install_id: "id-1", platform: "android", app_version: "0.3.0+abc", signed_in: false } }]);
    await tm.ping(true);
    expect(s.calls).toHaveLength(2);
    // A new app run on the same day sends nothing; the next day it pings with the same id.
    await s.make().ping(true);
    expect(s.calls).toHaveLength(2);
    s.setDay("2026-10-19");
    await s.make().ping(true);
    expect(s.calls.at(-1)!.body.install_id).toBe("id-1");
  });

  it("a failed ping is tried again later and never throws", async () => {
    const s = setup({ fail: true });
    const tm = s.make();
    await expect(tm.ping(false)).resolves.toBeUndefined();
    await tm.ping(false);
    expect(s.calls).toHaveLength(2);
  });

  it("errors carry the screen, are sent once per message and capped per run", async () => {
    const s = setup();
    const tm = s.make();
    tm.setScreen("/history/[id]");
    tm.reportError(new TypeError("x is undefined"), true);
    tm.reportError(new TypeError("x is undefined"), true);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]).toMatchObject({ fn: "app_report_error", body: { screen: "/history/[id]", fatal: true, message: "TypeError: x is undefined", platform: "android" } });
    for (let i = 0; i < 20; i++) tm.reportError(new Error(`e${i}`), false);
    expect(s.calls).toHaveLength(10);
  });

  it("always on: an install that had switched reports off before D70 sends them again", async () => {
    const s = setup({ stored: JSON.stringify({ installId: "old-id", off: true }) });
    const tm = s.make();
    await tm.ping(true);
    tm.reportError(new Error("boom"), true);
    expect(s.calls.map((c) => [c.fn, c.body.install_id])).toEqual([["app_ping", "old-id"], ["app_report_error", "old-id"]]);
  });

  it("gives feedback the same install id, platform and version", () => {
    const s = setup();
    const tm = s.make();
    expect(tm.origin()).toEqual({ install_id: "id-1", platform: "android", app_version: "0.3.0+abc" });
    expect(s.make().origin().install_id).toBe("id-1");
  });

  it("a broken stored value starts over instead of failing", async () => {
    const s = setup({ stored: "{not json" });
    await s.make().ping(false);
    expect(s.calls).toHaveLength(1);
  });
});

describe("the app's reporter on a native build", () => {
  it("creates the install id without the Web Crypto global, which Hermes does not have", () => {
    const webCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
    try {
      jest.isolateModules(() => {
        const { telemetry } = require("../src/core/telemetry") as typeof import("../src/core/telemetry");
        expect(telemetry().origin().install_id).toMatch(/^[0-9a-f-]{36}$/);
      });
    } finally {
      if (webCrypto) Object.defineProperty(globalThis, "crypto", webCrypto);
    }
  });
});
