import { describe, expect, it, vi } from "vitest";
import { handleCheckout, type CheckoutDeps } from "../src/billing/checkout";
import { billingConfig } from "../src/billing/config";
import { MOCK_WEBHOOK_SECRET, MockProvider } from "../src/billing/mockProvider";
import { supabaseBillingStore, type BillingStore, type CheckoutRefusal } from "../src/billing/store";

const OFFER = { userId: "u1", email: "u1@example.com", plan: "pro" as const, priceCents: 9990 };

function setup(over: Partial<BillingStore> = {}, allow = () => true) {
  const provider = new MockProvider();
  const createCheckout = vi.spyOn(provider, "createCheckout");
  const store: BillingStore = {
    beginCheckout: vi.fn(async () => OFFER),
    beginCancel: vi.fn(),
    customer: vi.fn(async () => null),
    linkCustomer: vi.fn(async (_u, _p, id) => id),
    applyEvent: vi.fn(async () => "processed" as const),
    due: vi.fn(async () => []),
    reconcile: vi.fn(async () => "processed" as const),
    ...over,
  };
  const deps: CheckoutDeps = { provider, store, appUrl: "https://app.example", allow };
  return { deps, store, provider, createCheckout };
}

const post = (body: unknown, headers: Record<string, string> = { authorization: "Bearer tok" }) =>
  new Request("https://evil.example/api/billing/checkout", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });

describe("POST /api/billing/checkout", () => {
  it("sells the annual as one payment in up to 12 installments, at the server's price, returning to the app", async () => {
    const { deps, createCheckout, store } = setup();
    const res = await handleCheckout(post({ interval: "year", priceCents: 1 }), deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "https://app.example/plan?checkout=success" });
    expect(store.beginCheckout).toHaveBeenCalledWith("tok", "year");
    expect(createCheckout.mock.calls[0]![0]).toEqual({
      customerId: "mock_cus_u1",
      purchase: { kind: "one_time", plan: "pro", interval: "year", priceCents: 9990, maxInstallments: 12 },
      successUrl: "https://app.example/plan?checkout=success",
      cancelUrl: "https://app.example/plan?checkout=cancel",
    });
  });

  it("sells the monthly as a renewing subscription", async () => {
    const { deps, createCheckout } = setup({ beginCheckout: async () => ({ ...OFFER, priceCents: 1490 }) });
    await handleCheckout(post({ interval: "month" }), deps);
    expect(createCheckout.mock.calls[0]![0].purchase).toEqual({ kind: "recurring", plan: "pro", interval: "month", priceCents: 1490 });
  });

  it("reuses the linked customer, and the one a concurrent checkout linked first", async () => {
    const linked = setup({ customer: async () => "cus_old" });
    await handleCheckout(post({ interval: "year" }), linked.deps);
    expect(linked.createCheckout.mock.calls[0]![0].customerId).toBe("cus_old");
    expect(linked.store.linkCustomer).not.toHaveBeenCalled();

    const raced = setup({ linkCustomer: async () => "cus_winner" });
    await handleCheckout(post({ interval: "year" }), raced.deps);
    expect(raced.createCheckout.mock.calls[0]![0].customerId).toBe("cus_winner");
  });

  it.each<[CheckoutRefusal, number]>([["unauthorized", 401], ["pro_unavailable", 403], ["already_subscribed", 409]])(
    "refuses %s before reaching the gateway",
    async (refused, status) => {
      const { deps, createCheckout } = setup({ beginCheckout: async () => ({ refused }) });
      const res = await handleCheckout(post({ interval: "year" }), deps);
      expect(res.status).toBe(status);
      expect(await res.json()).toMatchObject({ error: refused });
      expect(createCheckout).not.toHaveBeenCalled();
    },
  );

  it("refuses a missing token, a bad body and too many requests", async () => {
    const { deps, store } = setup();
    expect((await handleCheckout(post({ interval: "year" }, {}), deps)).status).toBe(401);
    expect((await handleCheckout(post("{"), deps)).status).toBe(400);
    expect((await handleCheckout(post({ interval: "week" }), deps)).status).toBe(400);
    expect(store.beginCheckout).not.toHaveBeenCalled();
    expect((await handleCheckout(post({ interval: "year" }), setup({}, () => false).deps)).status).toBe(429);
  });

  it("answers 502 without the person's data when the gateway fails", async () => {
    const { deps, provider } = setup();
    vi.spyOn(provider, "createCheckout").mockRejectedValue(new Error("gateway down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await handleCheckout(post({ interval: "year" }), deps);
    expect(res.status).toBe(502);
    expect(log.mock.calls.join()).not.toMatch(/u1/);
    log.mockRestore();
  });
});

describe("billingConfig", () => {
  const env = { BILLING_PROVIDER: "mock", BILLING_DB_TOKEN: "t", APP_URL: "https://app.example", SUPABASE_URL: "https://db.example", SUPABASE_ANON_KEY: "anon" };
  it("runs the mock only outside Vercel, and only when complete", () => {
    expect(billingConfig(env)?.provider.name).toBe("web_mock");
    for (const VERCEL_ENV of ["production", "preview", "development"]) expect(billingConfig({ ...env, VERCEL_ENV })).toBeNull();
    for (const key of Object.keys(env)) expect(billingConfig({ ...env, [key]: undefined }), key).toBeNull();
  });
});

describe("supabaseBillingStore", () => {
  const answer = (status: number, body: unknown) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
  const store = (f: typeof fetch) => supabaseBillingStore({ supabaseUrl: "https://db.example/", anonKey: "anon", dbToken: "billing" }, f);
  const sent = (f: ReturnType<typeof answer>) => {
    const [url, init] = f.mock.calls[0]!;
    return { url, auth: (init!.headers as Record<string, string>).authorization, body: JSON.parse(init!.body as string) as unknown };
  };

  it("asks for the offer as the person and reads the refusals", async () => {
    const f = answer(200, { user_id: "u1", email: "u1@example.com", plan: "pro", interval: "year", price_cents: 9990 });
    expect(await store(f).beginCheckout("tok", "year")).toEqual(OFFER);
    expect(sent(f)).toEqual({ url: "https://db.example/rest/v1/rpc/begin_checkout", auth: "Bearer tok", body: { p_interval: "year" } });
    expect(await store(answer(401, {})).beginCheckout("x", "year")).toEqual({ refused: "unauthorized" });
    expect(await store(answer(400, { code: "P0001", message: "already_subscribed" })).beginCheckout("x", "year")).toEqual({ refused: "already_subscribed" });
    await expect(store(answer(500, { message: "secret" })).beginCheckout("x", "year")).rejects.toThrow("begin_checkout failed (500)");
  });

  it("writes the gateway state with the billing credential", async () => {
    const provider = new MockProvider(() => Date.parse("2027-01-10T12:00:00Z"));
    const { id } = await provider.createCheckout({
      customerId: "c1", successUrl: "s", cancelUrl: "c",
      purchase: { kind: "one_time", plan: "pro", interval: "year", priceCents: 9990, maxInstallments: 12 },
    });
    await provider.pay(id);
    const f = answer(200, "processed");
    const event = { id: "evt", type: "paid", subscriptionId: id };
    expect(await store(f).applyEvent("web_mock", event, await provider.getSubscription(id), "2027-01-10T12:00:01Z")).toBe("processed");
    expect(sent(f)).toEqual({
      url: "https://db.example/rest/v1/rpc/apply_billing_event",
      auth: "Bearer billing",
      body: {
        p_provider: "web_mock", p_event_id: "evt", p_event_type: "paid",
        p_subscription: {
          customer_id: "c1", subscription_id: id, kind: "one_time", plan: "pro", interval: "year", price_cents: 9990, status: "active",
          fetched_at: "2027-01-10T12:00:01Z", paid_at: "2027-01-10T12:00:00.000Z",
        },
      },
    });
  });
});

describe("MockProvider", () => {
  it("follows a monthly subscription from checkout to cancellation", async () => {
    const provider = new MockProvider();
    const { id } = await provider.createCheckout({ customerId: "c", successUrl: "s", cancelUrl: "c", purchase: { kind: "recurring", plan: "pro", interval: "month", priceCents: 1490 } });
    expect((await provider.getSubscription(id)).status).toBe("pending");
    await provider.pay(id);
    await provider.cancelAtPeriodEnd(id);
    expect(await provider.getSubscription(id)).toMatchObject({ status: "active", cancelAtPeriodEnd: true });
    await provider.setStatus(id, "refunded");
    expect((await provider.getSubscription(id)).status).toBe("refunded");
  });

  it("accepts only its own webhooks", () => {
    const provider = new MockProvider();
    expect(provider.verifyWebhook(new Headers())).toBe(false);
    expect(provider.verifyWebhook(new Headers({ "x-mock-secret": MOCK_WEBHOOK_SECRET }))).toBe(true);
    expect(provider.normalizeEvent('{"id":"e","type":"t"}')).toEqual({ id: "e", type: "t", subscriptionId: null });
  });
});
