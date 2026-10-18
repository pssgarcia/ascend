import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import Coach from "../src/screens/Coach";
import { mockRouter, renderScreen, runtime } from "./harness";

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

type Ctx = { routines: Array<{ id: string; exercises: Array<{ rowId: string }> }>; recentWorkouts: Array<{ id: string }> };

/** A coach server that answers every question with `reply(question, context, history)`. */
function coachServer(reply: (q: string, ctx: Ctx, history: Array<{ role: string; text: string }>) => Record<string, unknown>) {
  const posts: Array<{ headers: Record<string, string>; body: { request: string; history: Array<{ role: string; text: string }> } }> = [];
  global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
    if (!init || init.method === "GET") return { ok: true, status: 200, json: async () => ({ configured: true }) } as Response;
    const body = JSON.parse(String(init.body)) as { request: string; context: Ctx; history: Array<{ role: string; text: string }> };
    posts.push({ headers: init.headers as Record<string, string>, body });
    const output = { followUpQuestions: [], proposals: [], ...reply(body.request, body.context, body.history) };
    return { ok: true, status: 200, json: async () => ({ output, rejected: [], retried: false, model: { provider: "openai", model: "test-model", promptVersion: "1" } }) } as Response;
  }) as never;
  return posts;
}

async function ask(text: string) {
  await fireEvent.changeText(await screen.findByLabelText("Message the coach"), text);
  await fireEvent.press(screen.getByTestId("coach-send"));
}

describe("Coach chat", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it("starts clean, with suggestions; how it works sits behind the help button", async () => {
    coachServer(() => ({ message: "ok" }));
    await renderScreen(<Coach />, { seed: seedHistory });
    expect(await screen.findByText("How can I help with your training?")).toBeTruthy();
    // Three suggested questions, one per theme; tapping one sends it.
    const suggestions = screen.getAllByTestId("coach-suggestion");
    expect(suggestions).toHaveLength(3);
    expect(new Set(suggestions.map((s) => s.props.accessibilityLabel)).size).toBe(3);
    expect(screen.queryByText(/Completed workouts are never edited by the coach/)).toBeNull();
    await fireEvent.press(screen.getByTestId("coach-help"));
    expect(await screen.findByText("Completed workouts are never edited by the coach.")).toBeTruthy();
  });

  it("chats with the coach: question, reply with a checked proposal, and the thread goes with the next question", async () => {
    const posts = coachServer((q, ctx) =>
      q === "Should I rest longer?"
        ? {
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
                evidence: [{ type: "workout", workoutId: ctx.recentWorkouts[0]!.id }],
                changes: [{ op: "set_rest", routineId: ctx.routines[0]!.id, rowId: ctx.routines[0]!.exercises[0]!.rowId, restSeconds: 120 }],
              },
            ],
          }
        : { message: "Glad to hear it." },
    );
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("Should I rest longer?");
    expect(await screen.findByText("You are ready to add a little weight.")).toBeTruthy();
    expect(screen.getByText("Should I rest longer?")).toBeTruthy();
    expect(screen.getByText(/Any shoulder pain\?/)).toBeTruthy();
    expect(await screen.findByText("Longer rest on bench")).toBeTruthy();
    expect(posts[0]!.headers.authorization).toBe("Bearer test-token");
    expect(posts[0]!.body.history).toEqual([]);

    await ask("No pain at all");
    expect(await screen.findByText("Glad to hear it.")).toBeTruthy();
    expect(posts[1]!.body.history).toEqual([
      { role: "user", text: "Should I rest longer?" },
      { role: "coach", text: expect.stringMatching(/You are ready to add a little weight\.[\s\S]*Any shoulder pain\?[\s\S]*Longer rest on bench \(open\)/) },
    ]);
    // The conversation is saved on this phone.
    expect(runtime().chats.list()).toHaveLength(1);
    expect(runtime().chats.list()[0]!.title).toBe("Should I rest longer?");
  });

  it("checks the training with fixed rules (no AI) and applies a proposal as a new routine version", async () => {
    const fetchMock = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ configured: false }) }));
    global.fetch = fetchMock as never;
    await renderScreen(<Coach />, { seed: seedHistory });
    await fireEvent.press(await screen.findByTestId("check-training"));
    expect(await screen.findByText("Progress Push A")).toBeTruthy();
    expect(await screen.findByText(/60 kg → 62.5 kg/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Show the reasoning"));
    expect(await screen.findByText(/add load only after hitting the top of the rep range/)).toBeTruthy();

    const before = JSON.stringify(await runtime().app.history.list({ includeDeleted: true }));
    void fireEvent.press(screen.getByText("Apply"));
    await waitFor(() => expect(screen.getAllByText("Apply").length).toBe(2));
    await fireEvent.press(screen.getAllByText("Apply")[1]!);
    await waitFor(async () => expect((await runtime().app.routines.list())[0]!.version).toBe(2));
    const [routine] = await runtime().app.routines.list();
    expect(routine!.exercises[0]!.sets.map((s) => s.target.weightKg)).toEqual([62.5, 62.5, 62.5]);
    expect(routine!.lastVersionSource).toBe("tutor_approved");
    expect(await screen.findByText("Applied")).toBeTruthy();
    expect(JSON.stringify(await runtime().app.history.list({ includeDeleted: true }))).toBe(before);
    // No question went to the AI.
    expect(fetchMock.mock.calls.every((c) => (c as unknown[])[1] === undefined || ((c as unknown[])[1] as RequestInit).method !== "POST")).toBe(true);
  });

  it("asks a signed-out user to sign in and never sends the question", async () => {
    const fetchMock = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ configured: true }) }));
    global.fetch = fetchMock as never;
    await renderScreen(<Coach />, { seed: seedHistory, accessToken: async () => undefined });
    await ask("Plan please");
    await fireEvent.press(await screen.findByTestId("coach-sign-in"));
    expect(mockRouter.push).toHaveBeenCalledWith("/login");
    expect(fetchMock.mock.calls.every((c) => (c as unknown[])[1] === undefined || ((c as unknown[])[1] as RequestInit).method !== "POST")).toBe(true);
  });

  it("shows a failed reply with a retry, and sends the same question again", async () => {
    let calls = 0;
    global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
      if (!init || init.method === "GET") return { ok: true, status: 200, json: async () => ({ configured: true }) } as Response;
      calls++;
      if (calls === 1) return { ok: false, status: 502, json: async () => ({ error: "api", message: "Coach service error (502)" }) } as Response;
      return { ok: true, status: 200, json: async () => ({ output: { message: "Back online.", followUpQuestions: [], proposals: [] }, rejected: [], retried: false, model: { provider: "openai", model: "m", promptVersion: "1" } }) } as Response;
    }) as never;
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("Hello?");
    await fireEvent.press(await screen.findByText("Try again"));
    expect(await screen.findByText("Back online.")).toBeTruthy();
    expect(screen.getAllByText("Hello?")).toHaveLength(1);
  });

  it("lists saved conversations and starts a new one", async () => {
    coachServer(() => ({ message: "First answer." }));
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("First question");
    expect(await screen.findByText("First answer.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("coach-new"));
    expect(await screen.findByText("How can I help with your training?")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("coach-chats"));
    await fireEvent.press(await screen.findByLabelText("First question"));
    expect(await screen.findByText("First answer.")).toBeTruthy();
  });

  it("a reply that arrives after switching conversations stays in its own, and does not block the new one", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let asked = 0;
    global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
      if (!init || init.method === "GET") return { ok: true, status: 200, json: async () => ({ configured: true }) } as Response;
      const n = ++asked;
      if (n === 1) await gate;
      return { ok: true, status: 200, json: async () => ({ output: { message: n === 1 ? "Late answer." : "Quick answer.", followUpQuestions: [], proposals: [] }, rejected: [], retried: false, model: { provider: "openai", model: "m", promptVersion: "1" } }) } as Response;
    }) as never;
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("Slow question");
    expect(await screen.findByText("Slow question")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("coach-new"));
    await ask("Other question");
    expect(await screen.findByText("Quick answer.")).toBeTruthy();

    release();
    await waitFor(() => expect(runtime().chats.list().some((c) => c.messages.some((m) => m.text === "Late answer."))).toBe(true));
    expect(screen.queryByText("Late answer.")).toBeNull();
    expect(screen.getByText("Other question")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("coach-chats"));
    await fireEvent.press(await screen.findByLabelText("Slow question"));
    expect(await screen.findByText("Late answer.")).toBeTruthy();
  });

  it("a failed training check leaves no question without an answer", async () => {
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ configured: false }) })) as never;
    await renderScreen(<Coach />, { seed: seedHistory });
    runtime().coach.refreshRuleBased = async () => {
      throw new Error("Storage is full");
    };
    await fireEvent.press(await screen.findByTestId("check-training"));
    expect(await screen.findByText(/Storage is full/)).toBeTruthy();
    expect(runtime().chats.list()).toEqual([]);
    expect(screen.getByText("How can I help with your training?")).toBeTruthy();
  });

  it("explains when the AI coach is not connected and still offers the offline check", async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })) as never;
    await renderScreen(<Coach />);
    expect(await screen.findByText(/The AI coach is not connected/)).toBeTruthy();
    expect(screen.getByTestId("check-training")).toBeTruthy();
  });
});
