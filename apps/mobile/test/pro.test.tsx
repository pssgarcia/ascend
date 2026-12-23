import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import CoachRoute from "../app/coach";
import { checkoutConfirmed, loadCheckout, saveCheckout } from "../src/core/billing";
import { type Entitlement, parseEntitlement } from "../src/core/entitlement";
import { proNotice } from "../src/core/proNotice";
import Home from "../src/screens/Home";
import Plan from "../src/screens/Plan";
import Pro from "../src/screens/Pro";
import Profile from "../src/screens/Profile";
import { mockParams, mockRouter, renderScreen } from "./harness";

// Buying, trying and cancelling Pro in the app (#63, docs/specs/pro.md 1.3, 1.6, 3.4, 3.9), with the server faked.

const USER = "11111111-2222-3333-4444-555555555555";
const DAY = 86_400_000;
const iso = (days: number) => new Date(Date.now() + days * DAY).toISOString();

let mockPlan: Entitlement | undefined;
const mockRefresh = jest.fn(async () => {});
jest.mock("../src/core/EntitlementProvider", () => ({ useEntitlement: () => ({ entitlement: mockPlan, loading: false, refresh: mockRefresh }) }));
const mockKv = new Map<string, string>();
jest.mock("../src/core/CloudProvider", () => {
  const actual = jest.requireActual("../src/core/CloudProvider");
  return {
    ...actual,
    cloudKv: { get: (k: string) => mockKv.get(k) ?? null, set: (k: string, v: string) => void mockKv.set(k, v) },
    useCloud: () => ({ ...actual.useCloud(), configured: true, ready: true, email: "someone@example.com", userId: "11111111-2222-3333-4444-555555555555" }),
  };
});
const mockRpc = jest.fn();
jest.mock("../src/core/cloud", () => ({
  ...jest.requireActual("../src/core/cloud"),
  supabase: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "token" } } }) }, rpc: (n: string) => mockRpc(n) }),
}));
const mockOpenURL = jest.fn(async (_url: string) => true);
jest.mock("react-native/Libraries/Linking/Linking", () => ({ __esModule: true, default: { openURL: (u: string) => mockOpenURL(u), addEventListener: () => ({ remove: () => {} }), getInitialURL: async () => null } }));

const free = (over: object = {}, billing: object = {}) =>
  parseEntitlement({ pro_available: true, plan: "free", status: "none", limits: { routines: 5 }, billing: { offers: { month: 1990, year: 13990 }, ...billing }, ...over });
const paid = (over: object = {}, billing: object = {}) =>
  parseEntitlement({ pro_available: true, plan: "pro", status: "active", source: "web_mock", interval: "month", current_period_end: iso(20), features: { coach: true }, limits: { routines: null, daily_coach: 10 }, billing: { offers: { month: null, year: null }, renews: true, ...billing }, ...over });
const trial = (left: number, coach_questions = 0) =>
  parseEntitlement({ pro_available: true, plan: left > 0 ? "pro" : "free", status: left > 0 ? "trialing" : "none", source: left > 0 ? "trial" : null, current_period_end: left > 0 ? iso(left) : null, trial_used: true, trial: { ends_at: iso(left), coach_questions }, billing: { offers: { month: 1990, year: 13990 } } });

const kv = { get: (k: string) => mockKv.get(k) ?? null, set: (k: string, v: string) => void mockKv.set(k, v) };
const server = jest.fn();
beforeEach(() => {
  mockKv.clear();
  mockParams.current = {};
  jest.clearAllMocks();
  mockRpc.mockResolvedValue({ data: {}, error: null });
  globalThis.fetch = server as never;
  server.mockResolvedValue({ ok: true, json: async () => ({ url: "https://pay.example/1", ok: true }) });
});
const asked = () => server.mock.calls.map(([url, init]) => [String(url).replace(/^https:\/\/[^/]+/, ""), JSON.parse((init as { body: string }).body)]);

describe("pricing card", () => {
  it("comes with the annual picked and opens its payment page", async () => {
    mockPlan = free({ trial_used: true });
    await renderScreen(<Pro />);
    expect(await screen.findByText("R$\u00a011.66/month")).toBeTruthy();
    expect(screen.getByText("R$\u00a0139.90 per year")).toBeTruthy();
    expect(screen.getByText("Save 41%")).toBeTruthy();
    expect(screen.queryByText(/founding member/i)).toBeNull();
    fireEvent.press(screen.getByText("Subscribe to the annual plan"));
    await waitFor(() => expect(mockOpenURL).toHaveBeenCalledWith("https://pay.example/1"));
    expect(asked()).toEqual([["/api/billing/checkout", { interval: "year" }]]);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith("/plan");
    expect(loadCheckout(kv, USER)).toMatchObject({ paidUntil: 0 });
  });

  it("buys the monthly when picked, and shows the founder offer only while there is one", async () => {
    mockPlan = free({}, { founder_until: iso(10) });
    await renderScreen(<Pro />);
    expect(await screen.findByText(/founding member badge/)).toBeTruthy();
    fireEvent.press(screen.getByText("Monthly"));
    fireEvent.press(await screen.findByText("Subscribe to the monthly plan"));
    await waitFor(() => expect(asked()).toEqual([["/api/billing/checkout", { interval: "month" }]]));
  });

  it("explains a refusal and waits for nothing", async () => {
    mockPlan = free();
    server.mockResolvedValue({ ok: false, json: async () => ({ error: "not_configured" }) });
    await renderScreen(<Pro />);
    fireEvent.press(await screen.findByText("Subscribe to the annual plan"));
    expect(await screen.findByText("Payments are not open yet.")).toBeTruthy();
    expect(mockOpenURL).not.toHaveBeenCalled();
    expect(loadCheckout(kv, USER)).toBeUndefined();
  });

  it("sells nothing to someone who already pays, and does not exist before launch", async () => {
    mockPlan = paid();
    await renderScreen(<Pro />);
    expect(await screen.findByText("You already have Ascend Pro.")).toBeTruthy();
    expect(screen.queryByText(/Subscribe to/)).toBeNull();
    mockPlan = parseEntitlement({ pro_available: false });
    await renderScreen(<Pro />);
    expect(screen.queryByText("What changes")).toBeNull();
  });
});

describe("trial", () => {
  it("starts from the Pro page, once", async () => {
    mockPlan = free();
    await renderScreen(<Pro />);
    fireEvent.press(await screen.findByText("Try Pro for 7 days"));
    await waitFor(() => expect(mockRouter.dismissTo).toHaveBeenCalledWith("/plan"));
    expect(mockRpc).toHaveBeenCalledWith("start_trial");
    mockPlan = free({ trial_used: true });
    await renderScreen(<Pro />);
    await screen.findByText("Subscribe to the annual plan");
    expect(screen.queryByText("Try Pro for 7 days")).toBeNull();
  });

  it("is offered where a Free person meets the coach", async () => {
    mockPlan = free();
    await renderScreen(<CoachRoute />);
    fireEvent.press(await screen.findByText("Try Pro for 7 days"));
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("start_trial"));
    expect(screen.queryByText("COMING SOON")).toBeNull();
  });

  it("says what it was used for when it is over", async () => {
    mockPlan = trial(-1, 12);
    await renderScreen(<Pro />);
    expect(await screen.findByText(/^Your trial ended on /)).toBeTruthy();
    expect(screen.getByText("You asked the coach 12 questions.")).toBeTruthy();
  });
});

describe("notices", () => {
  const kind = (e: Entitlement) => proNotice(e, Date.now())?.kind;
  it("warns 2 days before the trial ends, on the last day and when it is over", () => {
    expect([5, 1.5, 0.5, -1, -8].map((d) => kind(trial(d)))).toEqual([undefined, "trial-soon", "trial-last", "trial-ended", undefined]);
  });
  it("warns before the annual ends, and never someone who subscribed or was given Pro", () => {
    expect(kind(paid({ interval: "year" }, { offers: { month: null, year: 13990 } }))).toBe("annual-ending");
    expect(kind(paid({ interval: "year" }))).toBeUndefined();
    expect(kind(paid({ trial: { ends_at: iso(-1) } }))).toBeUndefined();
    expect(kind(paid({ status: "granted", source: "owner", interval: null, trial: { ends_at: iso(-1) } }))).toBeUndefined();
  });
  it("stays dismissed on Home", async () => {
    mockPlan = trial(1.5);
    await renderScreen(<Home />);
    fireEvent.press(await screen.findByTestId("pro-notice-dismiss"));
    await waitFor(() => expect(screen.queryByTestId("pro-notice")).toBeNull());
    await renderScreen(<Home />);
    await screen.findByText("How do you want to start?");
    expect(screen.queryByTestId("pro-notice")).toBeNull();
  });
});

describe("Plan: payment", () => {
  it("waits for the payment, then confirms it", async () => {
    mockPlan = free();
    saveCheckout(kv, USER, mockPlan);
    const view = await renderScreen(<Plan />);
    expect(await screen.findByText("Waiting for your payment")).toBeTruthy();
    expect(screen.queryByText("See Ascend Pro")).toBeNull();
    await view.unmount();
    mockPlan = paid();
    await renderScreen(<Plan />);
    expect(await screen.findByText("Payment confirmed")).toBeTruthy();
    expect(loadCheckout(kv, USER)).toBeUndefined();
  });

  it("stops waiting when the person says they did not pay, or comes back from a cancelled page", async () => {
    mockPlan = free();
    saveCheckout(kv, USER, mockPlan);
    await renderScreen(<Plan />);
    fireEvent.press(await screen.findByText("I did not pay"));
    expect(await screen.findByText("See Ascend Pro")).toBeTruthy();
    saveCheckout(kv, USER, mockPlan);
    mockParams.current = { checkout: "cancel" };
    await renderScreen(<Plan />);
    await screen.findByText("See Ascend Pro");
    expect(loadCheckout(kv, USER)).toBeUndefined();
  });

  it("confirms the next annual only when the period grows, and forgets a checkout after a day", () => {
    const annual = paid({ interval: "year" });
    saveCheckout(kv, USER, annual);
    const open = loadCheckout(kv, USER)!;
    expect(checkoutConfirmed(open, annual)).toBe(false);
    expect(checkoutConfirmed(open, paid({ interval: "year", current_period_end: iso(385) }))).toBe(true);
    expect(loadCheckout(kv, USER, Date.now() + DAY)).toBeUndefined();
  });
});

describe("Plan: managing the subscription", () => {
  it("cancels the renewal after asking", async () => {
    mockPlan = paid();
    await renderScreen(<Plan />);
    fireEvent.press(await screen.findByText("Cancel renewal"));
    await screen.findByText("Cancel the renewal?");
    expect(server).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText("Do not renew"));
    await waitFor(() => expect(asked()).toEqual([["/api/billing/cancel", { refund: false }]]));
    expect(screen.queryByText("Cancel and get a refund")).toBeNull();
  });

  it("refunds within the 7 days, also the annual, which has no renewal", async () => {
    mockPlan = paid({ interval: "year", cancel_at_period_end: true }, { renews: false, refundable_until: iso(3) });
    await renderScreen(<Plan />);
    fireEvent.press(await screen.findByText("Cancel and get a refund"));
    fireEvent.press(await screen.findByText("Get a refund"));
    await waitFor(() => expect(asked()).toEqual([["/api/billing/cancel", { refund: true }]]));
    expect(screen.queryByText("Cancel renewal")).toBeNull();
  });

  it("shows a late payment, with Pro on and after it ended", async () => {
    mockPlan = paid({ status: "past_due", current_period_end: iso(4) }, { overdue: true });
    await renderScreen(<Plan />);
    expect(await screen.findByText("Monthly plan · Payment overdue")).toBeTruthy();
    expect(screen.getByText(/^Pro stays on until /)).toBeTruthy();
    mockPlan = free({}, { offers: { month: null, year: null }, renews: true, overdue: true });
    await renderScreen(<Plan />);
    expect(await screen.findByText(/went back to Free/)).toBeTruthy();
    expect(screen.getByText("Cancel renewal")).toBeTruthy();
    expect(screen.queryByText("See Ascend Pro")).toBeNull();
  });
});

describe("Profile", () => {
  it("says nothing before launch", async () => {
    mockPlan = parseEntitlement({ pro_available: false });
    await renderScreen(<Profile />);
    await screen.findByLabelText("Statistics");
    expect(screen.queryByLabelText("Ascend Pro")).toBeNull();
  });

  it("invites Free people and names the plan of the others", async () => {
    mockPlan = free();
    await renderScreen(<Profile />);
    fireEvent.press(await screen.findByLabelText("Ascend Pro"));
    expect(mockRouter.push).toHaveBeenCalledWith("/pro");
    mockPlan = paid({ founder: true });
    await renderScreen(<Profile />);
    fireEvent.press(await screen.findByLabelText("Your plan: Pro"));
    expect(mockRouter.push).toHaveBeenCalledWith("/plan");
    expect(screen.getByText("Founding member")).toBeTruthy();
  });
});
