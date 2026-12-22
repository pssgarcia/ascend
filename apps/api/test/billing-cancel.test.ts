import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleCancel } from "../src/billing/cancel";
import { MockProvider } from "../src/billing/mockProvider";
import { supabaseBillingStore, type BillingStore } from "../src/billing/store";

let provider: MockProvider;
let store: BillingStore;
let subscriptionId: string;

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  provider = new MockProvider();
  subscriptionId = (await provider.createCheckout({ customerId: "c1", successUrl: "s", cancelUrl: "c", purchase: { kind: "recurring", plan: "pro", interval: "month", priceCents: 1490 } })).id;
  await provider.pay(subscriptionId);
  store = {
    beginCheckout: vi.fn(),
    beginCancel: vi.fn(async () => ({ provider: "web_mock", subscriptionId })),
    customer: vi.fn(),
    linkCustomer: vi.fn(),
    applyEvent: vi.fn(),
    due: vi.fn(),
    reconcile: vi.fn(async () => "processed" as const),
  };
});

const cancel = (body: unknown, headers: Record<string, string> = { authorization: "Bearer tok" }) =>
  handleCancel(new Request("https://api.example/api/billing/cancel", { method: "POST", headers, body: JSON.stringify(body) }), { provider, store });

describe("POST /api/billing/cancel", () => {
  it("turns the renewal off and stores the new state at once", async () => {
    expect((await cancel({ refund: false })).status).toBe(200);
    expect(store.beginCancel).toHaveBeenCalledWith("tok", false);
    expect(vi.mocked(store.reconcile).mock.calls[0]![1]).toMatchObject({ subscriptionId, status: "active", cancelAtPeriodEnd: true });
  });

  it("refunds within the 7 days", async () => {
    expect((await cancel({ refund: true })).status).toBe(200);
    expect(vi.mocked(store.reconcile).mock.calls[0]![1]).toMatchObject({ status: "refunded" });
  });

  it("does nothing at the gateway when refused, badly asked or not signed in", async () => {
    const refund = vi.spyOn(provider, "refund");
    vi.mocked(store.beginCancel).mockResolvedValueOnce({ refused: "not_refundable" });
    const res = await cancel({ refund: true });
    expect([res.status, ((await res.json()) as { error: string }).error]).toEqual([409, "not_refundable"]);
    expect((await cancel({})).status).toBe(400);
    expect((await cancel({ refund: true }, {})).status).toBe(401);
    vi.mocked(store.beginCancel).mockResolvedValueOnce({ provider: "web_other", subscriptionId });
    expect((await cancel({ refund: true })).status).toBe(502);
    expect(refund).not.toHaveBeenCalled();
  });

  it("asks to try again when the gateway fails, but not once the gateway has done it", async () => {
    vi.spyOn(provider, "refund").mockRejectedValueOnce(new Error("gateway down"));
    expect((await cancel({ refund: true })).status).toBe(502);
    vi.mocked(store.reconcile).mockRejectedValueOnce(new Error("db down"));
    expect((await cancel({ refund: true })).status).toBe(200);
  });

  it("asks the database as the person", async () => {
    const f = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ message: "nothing_to_cancel" }), { status: 400 }));
    const real = supabaseBillingStore({ supabaseUrl: "https://db.example", anonKey: "anon", dbToken: "billing" }, f);
    expect(await real.beginCancel("tok", false)).toEqual({ refused: "nothing_to_cancel" });
    expect(f.mock.calls[0]![0]).toBe("https://db.example/rest/v1/rpc/begin_cancel");
    expect((f.mock.calls[0]![1]!.headers as Record<string, string>).authorization).toBe("Bearer tok");
  });
});
