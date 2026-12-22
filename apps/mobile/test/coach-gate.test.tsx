import { screen } from "@testing-library/react-native";
import { GatewayError } from "@ascend/tutor";
import React from "react";
import CoachRoute from "../app/coach";
import { parseEntitlement, type Entitlement } from "../src/core/entitlement";
import { localFailureKey } from "../src/core/runtime";
import { setLang } from "../src/i18n";
import { errorText } from "../src/i18n/errors";
import Settings from "../src/screens/Settings";
import { renderScreen } from "./harness";

// The coach by plan (PR-05, docs/specs/pro.md 2.1): the app shows the coach only when Pro exists for the person and their
// plan has it. The server enforces the same rule (403 plan_required), so this only decides what the app shows.

let mockPlan: Entitlement | undefined;
jest.mock("../src/core/EntitlementProvider", () => ({
  useEntitlement: () => ({ entitlement: mockPlan, loading: false, refresh: async () => {} }),
}));
jest.mock("../src/core/CloudProvider", () => {
  const actual = jest.requireActual("../src/core/CloudProvider");
  return {
    ...actual,
    useCloud: () => ({ ...actual.useCloud(), configured: true, ready: true, email: "someone@example.com", userId: "11111111-2222-3333-4444-555555555555" }),
  };
});

const pro = parseEntitlement({ pro_available: true, plan: "pro", status: "granted", source: "owner", features: { coach: true } });
const free = parseEntitlement({ pro_available: true, plan: "free", features: { coach: false } });
// A Pro grant while Pro is not launched for the person (flag off): the server refuses, so the app does not offer it.
const notLaunched = parseEntitlement({ pro_available: false, plan: "pro", features: { coach: true } });

describe("Coach route", () => {
  it("shows the real coach when the plan has it", async () => {
    mockPlan = pro;
    await renderScreen(<CoachRoute />);
    expect(await screen.findByLabelText("Message the coach")).toBeTruthy();
    expect(screen.queryByText("COMING SOON")).toBeNull();
  });

  it("presents the coach as part of Pro to a Free person (#63)", async () => {
    mockPlan = free;
    await renderScreen(<CoachRoute />);
    expect(await screen.findByText("See Ascend Pro")).toBeTruthy();
    expect(screen.queryByText("COMING SOON")).toBeNull();
    expect(screen.queryByLabelText("Message the coach")).toBeNull();
  });

  it.each([
    ["a Pro grant while Pro is not launched for the person", notLaunched],
    ["no plan read (signed out)", undefined],
  ])("keeps %s on the coming-soon page", async (_label, plan) => {
    mockPlan = plan;
    await renderScreen(<CoachRoute />);
    expect(await screen.findByText("COMING SOON")).toBeTruthy();
    expect(screen.queryByLabelText("Message the coach")).toBeNull();
  });
});

describe("plan_required in the chat", () => {
  afterEach(() => setLang("en"));

  it("a send refused for the plan says the coach is part of Ascend Pro, in Portuguese", () => {
    setLang("pt");
    const key = localFailureKey({ local: "rejected", error: "plan_required" });
    expect(errorText(new GatewayError("api", key))).toBe("O coach de IA faz parte do Ascend Pro");
    expect(errorText(new GatewayError("plan_required", "The AI coach is part of Ascend Pro"))).toBe("O coach de IA faz parte do Ascend Pro");
  });
});

describe("Settings: coach server address", () => {
  it("is never shown: the endpoint is resolved automatically, not configured by people", async () => {
    mockPlan = pro;
    await renderScreen(<Settings />);
    await screen.findByText("Privacy");
    expect(screen.queryByText("Coach server")).toBeNull();
    expect(screen.queryByText("Server address")).toBeNull();
  });
});
