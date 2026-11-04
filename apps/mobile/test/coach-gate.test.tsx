import { screen } from "@testing-library/react-native";
import { COACH_OWNER_IDS } from "@ascend/tutor";
import React from "react";
import CoachRoute from "../app/coach";
import { FEATURES, isCoachUnlocked } from "../src/core/features";
import Settings from "../src/screens/Settings";
import { renderScreen } from "./harness";

// Owner-only coach (Contract A): FEATURES.coach stays off for everyone; the allowlisted Supabase user also gets the
// coach UI. The server enforces the same list (403), so this only decides what the app shows.

let mockUserId: string | undefined;
jest.mock("../src/core/CloudProvider", () => {
  const actual = jest.requireActual("../src/core/CloudProvider");
  return {
    ...actual,
    useCloud: () => ({ ...actual.useCloud(), configured: true, ready: true, email: "someone@example.com", userId: mockUserId }),
  };
});

const OWNER = COACH_OWNER_IDS[0]!;
const STRANGER = "11111111-2222-3333-4444-555555555555";

describe("isCoachUnlocked", () => {
  it("the global flag is off, and stays off", () => {
    expect(FEATURES.coach).toBe(false);
  });

  it("opens for the owner only: not for anonymous, malformed or other accounts", () => {
    expect(isCoachUnlocked(OWNER)).toBe(true);
    for (const other of [undefined, null, "", STRANGER, "d41da888", `${OWNER}x`]) expect(isCoachUnlocked(other as string | null | undefined)).toBe(false);
  });

  it("the global flag opens it for everyone (the day it is switched on)", () => {
    expect(isCoachUnlocked(undefined, { coach: true })).toBe(true);
  });
});

describe("Coach route", () => {
  it("shows the real coach to the owner", async () => {
    mockUserId = OWNER;
    await renderScreen(<CoachRoute />);
    expect(await screen.findByLabelText("Message the coach")).toBeTruthy();
    expect(screen.queryByText("COMING SOON")).toBeNull();
  });

  it.each([["another account", STRANGER], ["signed out", undefined]])("keeps %s on the coming-soon page", async (_label, id) => {
    mockUserId = id;
    await renderScreen(<CoachRoute />);
    expect(await screen.findByText("COMING SOON")).toBeTruthy();
    expect(screen.queryByLabelText("Message the coach")).toBeNull();
  });
});

describe("Settings: coach server address", () => {
  it("is never shown: the endpoint is resolved automatically, not configured by people", async () => {
    mockUserId = OWNER;
    const owner = await renderScreen(<Settings />);
    await screen.findByText("Privacy");
    expect(screen.queryByText("Coach server")).toBeNull();
    expect(screen.queryByText("Server address")).toBeNull();
    owner.unmount();

    mockUserId = STRANGER;
    await renderScreen(<Settings />);
    await screen.findByText("Privacy");
    expect(screen.queryByText("Coach server")).toBeNull();
  });
});
