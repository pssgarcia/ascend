import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import Coach from "../src/screens/Coach";
import { renderScreen, runtime } from "./harness";

jest.setTimeout(30000);
const BENCH = "lib:barbell-bench-press";

/** Three bench sessions at 60 kg where every set hits the top of the 8-10 range. */
async function seedHistory(rt: ReturnType<typeof runtime>) {
  await rt.app.profile.save({ experience: "intermediate", autoUpdateRoutine: false });
  const routine = await rt.app.routines.create({
    name: "Push A",
    exercises: [{ exerciseId: BENCH, restSeconds: 60, notes: "", sets: [0, 1, 2].map(() => ({ type: "normal" as const, target: { repRange: { min: 8, max: 10 }, weightKg: 60 } })) }],
  });
  for (let n = 0; n < 4; n++) {
    await rt.app.session.start({ kind: "routine", routineId: routine.id });
    for (const j of [0, 1, 2]) {
      await rt.app.session.updateValues(0, j, { weightKg: 60, reps: 10 });
      await rt.app.session.complete(0, j, true);
    }
    await rt.app.session.finish({ acknowledgeLongWorkout: true });
  }
}

describe("Coach", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it("proposes a progression from the data, explains it, and applies it as a new routine version", async () => {
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ configured: false }) })) as never;
    await renderScreen(<Coach />, { seed: seedHistory });
    await fireEvent.press(await screen.findByTestId("refresh-suggestions"));
    expect(await screen.findByText("Progress Push A")).toBeTruthy();
    // The change is shown in plain language with before -> after.
    expect(await screen.findByText(/60 kg → 62.5 kg/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Show the reasoning"));
    expect(await screen.findByText(/add load only after hitting the top of the rep range/)).toBeTruthy();
    expect(screen.getByText("BASED ON (RECORDED DATA)")).toBeTruthy();

    const before = JSON.stringify(await runtime().app.history.list({ includeDeleted: true }));
    void fireEvent.press(screen.getByText("Apply"));
    // The confirmation sheet adds a second "Apply" button; the last one is the confirmation.
    await waitFor(() => expect(screen.getAllByText("Apply").length).toBe(2));
    await fireEvent.press(screen.getAllByText("Apply")[1]!);
    await waitFor(async () => expect((await runtime().app.routines.list())[0]!.version).toBe(2));
    const [routine] = await runtime().app.routines.list();
    expect(routine!.exercises[0]!.sets.map((s) => s.target.weightKg)).toEqual([62.5, 62.5, 62.5]);
    expect(routine!.lastVersionSource).toBe("tutor_approved");
    // Completed workouts are untouched.
    expect(JSON.stringify(await runtime().app.history.list({ includeDeleted: true }))).toBe(before);
  });

  it("asks the AI coach through the server and shows its reply and a checked proposal", async () => {
    global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
      if (!init || init.method === "GET") return { ok: true, status: 200, json: async () => ({ configured: true, model: "test-model" }) } as Response;
      const { context } = JSON.parse(String(init.body)) as { context: { routines: Array<{ id: string; exercises: Array<{ rowId: string }> }>; recentWorkouts: Array<{ id: string }> } };
      const routine = context.routines[0]!;
      const output = {
        message: "You are ready to add a little weight.",
        followUpQuestions: ["Any shoulder pain?"],
        proposals: [
          {
            kind: "modify_routine",
            title: "Longer rest on bench",
            summary: "Rest 2 minutes between bench sets.",
            rationale: "Your last sets were all 10 reps.",
            confidence: "medium",
            assumptions: [],
            evidence: [{ type: "workout", workoutId: context.recentWorkouts[0]!.id }],
            changes: [{ op: "set_rest", routineId: routine.id, rowId: routine.exercises[0]!.rowId, restSeconds: 120 }],
          },
        ],
      };
      return { ok: true, status: 200, json: async () => ({ output }) } as Response;
    }) as never;

    await renderScreen(<Coach />, { seed: seedHistory });
    await fireEvent.changeText(await screen.findByLabelText("Ask the coach"), "Should I rest longer?");
    await fireEvent.press(screen.getByTestId("ask-coach"));
    expect(await screen.findByText("You are ready to add a little weight.")).toBeTruthy();
    expect(screen.getByText(/Any shoulder pain\?/)).toBeTruthy();
    expect(await screen.findByText("Longer rest on bench")).toBeTruthy();
    expect(screen.getByText(/AI · test-model|AI ·/)).toBeTruthy();
    const stored = await runtime().storage.recommendations.list();
    expect(stored.some((r) => r.title === "Longer rest on bench" && r.status === "proposed")).toBe(true);
  });

  it("explains when the AI coach is not connected and still allows rule-based suggestions", async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })) as never;
    await renderScreen(<Coach />);
    expect(await screen.findByText(/The AI coach is not connected/)).toBeTruthy();
    expect(screen.getByTestId("refresh-suggestions")).toBeTruthy();
  });
});
