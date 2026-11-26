import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { parseEntitlement, type Entitlement } from "../src/core/entitlement";
import type { Runtime } from "../src/core/runtime";
import Train from "../src/screens/Train";
import { mockRouter, renderScreen, runtime } from "./harness";

// The Free plan's routine limit in the app (PR-04, D108): a hint before creating, never the guarantee (the server
// refuses a routine over the limit anyway).

let mockPlan: Entitlement | undefined;
jest.mock("../src/core/EntitlementProvider", () => ({
  useEntitlement: () => ({ entitlement: mockPlan, loading: false, refresh: async () => {} }),
}));

const free = parseEntitlement({ pro_available: true, plan: "free", limits: { routines: 5 } });
const pro = parseEntitlement({ pro_available: true, plan: "pro", limits: { routines: null } });
// Before launch: Free with a limit on paper, but Pro does not exist for this person yet.
const notLaunched = parseEntitlement({ pro_available: false, plan: "free", limits: { routines: 5 } });

const seedRoutines = (n: number, archived = 0) => async (rt: Runtime) => {
  for (let i = 1; i <= n; i++) {
    const r = await rt.app.routines.create({ name: `R${i}` });
    if (i <= archived) await rt.app.routines.archive(r.id);
  }
};

describe("routine limit", () => {
  it("Free with 5 routines: New routine explains the limit instead of opening the editor", async () => {
    mockPlan = free;
    await renderScreen(<Train />, { seed: seedRoutines(5) });
    fireEvent.press(await screen.findByText("New routine"));
    expect(await screen.findByText("Free plan: up to 5 routines")).toBeTruthy();
    expect(mockRouter.push).not.toHaveBeenCalledWith("/routine/new");
    fireEvent.press(screen.getByText("See plans"));
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/plan"));
  });

  it("counts archived routines", async () => {
    mockPlan = free;
    await renderScreen(<Train />, { seed: seedRoutines(5, 2) });
    fireEvent.press(await screen.findByText("New routine"));
    expect(await screen.findByText("Free plan: up to 5 routines")).toBeTruthy();
  });

  it("Free with 4 routines opens the editor", async () => {
    mockPlan = free;
    await renderScreen(<Train />, { seed: seedRoutines(4) });
    fireEvent.press(await screen.findByText("New routine"));
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/routine/new"));
  });

  it("Free with 5 routines cannot duplicate one", async () => {
    mockPlan = free;
    await renderScreen(<Train />, { seed: seedRoutines(5) });
    fireEvent.press(await screen.findByLabelText("Options for R1"));
    fireEvent.press(await screen.findByText("Duplicate routine"));
    expect(await screen.findByText("Free plan: up to 5 routines")).toBeTruthy();
    expect(await runtime().app.routines.list({ includeArchived: true })).toHaveLength(5);
  });

  it("Pro has no limit; an unread plan, or Pro not launched, lets the creation through", async () => {
    for (const plan of [pro, undefined, notLaunched]) {
      mockPlan = plan;
      await renderScreen(<Train />, { seed: seedRoutines(6) });
      fireEvent.press(await screen.findByText("New routine"));
      await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/routine/new"));
    }
  });
});
