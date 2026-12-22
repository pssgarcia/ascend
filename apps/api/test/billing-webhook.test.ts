import { beforeEach, describe, expect, it, vi } from "vitest";
import { MOCK_WEBHOOK_SECRET, MockProvider } from "../src/billing/mockProvider";
import { handleReconcile } from "../src/billing/reconcile";
import type { BillingStore } from "../src/billing/store";
import { handleWebhook } from "../src/billing/webhook";

const NOW = Date.parse("2027-01-10T12:00:00Z");
const DAY = 86_400_000;

let clock: number;
let provider: MockProvider;
let store: BillingStore;
let subscriptionId: string;
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  clock = NOW;
  provider = new MockProvider(() => clock);
  store = {
    beginCheckout: vi.fn(),
    beginCancel: vi.fn(),
    customer: vi.fn(),
    linkCustomer: vi.fn(),
    applyEvent: vi.fn(async () => "processed" as const),
    due: vi.fn(async () => []),
    reconcile: vi.fn(async () => "processed" as const),
  };
  const checkout = await provider.createCheckout({ customerId: "c1", successUrl: "s", cancelUrl: "c", purchase: { kind: "recurring", plan: "pro", interval: "month", priceCents: 1490 } });
  subscriptionId = checkout.id;
});

describe("POST /api/billing/webhook/<provider>", () => {
  const event = () => ({ id: "evt_1", type: "paid", subscriptionId });
  const send = (body: unknown = event(), { secret = MOCK_WEBHOOK_SECRET, path = "/api/billing/webhook/web_mock" } = {}) =>
    handleWebhook(
      new Request(`https://api.example${path}`, { method: "POST", headers: { "x-mock-secret": secret }, body: typeof body === "string" ? body : JSON.stringify(body) }),
      { provider, store, now: () => clock },
    );

  it("stores the state read from the gateway, not what the notification says", async () => {
    await provider.pay(subscriptionId);
    const res = await send({ ...event(), status: "refunded" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ outcome: "processed" });
    expect(store.applyEvent).toHaveBeenCalledWith("web_mock", event(), await provider.getSubscription(subscriptionId), "2027-01-10T12:00:00.000Z");
  });

  it("refuses a false notification before reading or writing anything", async () => {
    const read = vi.spyOn(provider, "getSubscription");
    expect((await send(event(), { secret: "wrong" })).status).toBe(401);
    expect(read).not.toHaveBeenCalled();
    expect(store.applyEvent).not.toHaveBeenCalled();
  });

  it("knows its provider by the public path and by the rewritten one", async () => {
    expect((await send(event(), { path: "/api/billing/webhook?provider=web_mock" })).status).toBe(200);
    expect((await send(event(), { path: "/api/billing/webhook/web_other" })).status).toBe(404);
    expect((await send(event(), { path: "/api/billing/webhook" })).status).toBe(404);
  });

  it("records an event about something else without asking the gateway", async () => {
    const read = vi.spyOn(provider, "getSubscription");
    await send({ id: "evt_2", type: "account" });
    expect(read).not.toHaveBeenCalled();
    expect(store.applyEvent).toHaveBeenCalledWith("web_mock", { id: "evt_2", type: "account", subscriptionId: null }, null, expect.any(String));
  });

  it("asks for a retry when the gateway or the database fails, but not for an event it recorded as failed", async () => {
    expect((await send({ ...event(), subscriptionId: "missing" })).status).toBe(500);
    vi.mocked(store.applyEvent).mockRejectedValueOnce(new Error("db down"));
    expect((await send()).status).toBe(500);
    vi.mocked(store.applyEvent).mockResolvedValueOnce("failed");
    expect((await send()).status).toBe(200);
    expect(errors).toHaveBeenCalledTimes(3);
  });

  it("refuses an unreadable or huge body", async () => {
    expect((await send("{")).status).toBe(400);
    expect((await send("x".repeat(300_001))).status).toBe(413);
  });
});

describe("GET /api/billing/reconcile", () => {
  const run = (authorization = "Bearer cron", cronSecret: string | undefined = "cron", now = () => clock) =>
    handleReconcile(new Request("https://api.example/api/billing/reconcile", { headers: { authorization } }), { provider, store, cronSecret, now });

  it("runs only with the cron secret", async () => {
    expect((await run("Bearer wrong")).status).toBe(401);
    expect((await handleReconcile(new Request("https://x.example", { headers: { authorization: "Bearer undefined" } }), { provider, store, cronSecret: undefined })).status).toBe(401);
    expect(store.due).not.toHaveBeenCalled();
  });

  it("reads once each what changed at the gateway and what is due in the database", async () => {
    const old = subscriptionId;
    clock = NOW + 10 * DAY;
    const { id: recent } = await provider.createCheckout({ customerId: "c2", successUrl: "s", cancelUrl: "c", purchase: { kind: "recurring", plan: "pro", interval: "month", priceCents: 1490 } });
    vi.mocked(store.due).mockResolvedValue([recent, old]);
    expect(await (await run()).json()).toEqual({ read: 2, failed: 0, left: 0 });
    expect(vi.mocked(store.reconcile).mock.calls.map((c) => c[1].subscriptionId)).toEqual([recent, old]);

    vi.mocked(store.due).mockResolvedValue([]);
    vi.mocked(store.reconcile).mockClear();
    await run();
    expect(vi.mocked(store.reconcile).mock.calls.map((c) => c[1].subscriptionId)).toEqual([recent]);
  });

  it("goes on after one subscription fails", async () => {
    vi.mocked(store.due).mockResolvedValue(["missing"]);
    expect(await (await run()).json()).toEqual({ read: 1, failed: 1, left: 0 });
    expect(store.reconcile).toHaveBeenCalledTimes(1);
  });

  it("stops before the function's time limit and says how many were left", async () => {
    vi.mocked(store.due).mockResolvedValue(["a", "b"]);
    vi.mocked(store.reconcile).mockImplementation(async () => {
      clock += 46_000;
      return "processed";
    });
    expect(await (await run()).json()).toEqual({ read: 1, failed: 0, left: 2 });
  });

  it("answers 500 when it cannot list the work", async () => {
    vi.mocked(store.due).mockRejectedValue(new Error("db down"));
    expect((await run()).status).toBe(500);
  });
});
