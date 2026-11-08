import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import Coach from "../src/screens/Coach";
import { mockRouter, renderScreen, runtime } from "./harness";

jest.setTimeout(30000);
const BENCH = "lib:barbell-bench-press";
const DB_BENCH = "lib:dumbbell-bench-press";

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

/** A full Contract A answer: whatever the test sets, the rest is empty. */
const answerOf = (over: Record<string, unknown>) => ({
  message: "ok",
  followUpQuestions: [],
  followUp: null,
  analysis: { insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [] },
  swapProposal: null,
  ...over,
});

type Ctx = { routines: Array<{ id: string; exercises: Array<{ rowId: string }> }>; recentWorkouts: Array<{ id: string }> };

/** A coach server that answers every question with `reply(question, context, history)`. */
function coachServer(reply: (q: string, ctx: Ctx, history: Array<{ role: string; text: string }>) => Record<string, unknown>) {
  const posts: Array<{ headers: Record<string, string>; body: { request: string; history: Array<{ role: string; text: string }> } }> = [];
  global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
    if (!init || init.method === "GET") return { ok: true, status: 200, json: async () => ({ configured: true }) } as Response;
    const body = JSON.parse(String(init.body)) as { request: string; context: Ctx; history: Array<{ role: string; text: string }> };
    posts.push({ headers: init.headers as Record<string, string>, body });
    const raw = reply(body.request, body.context, body.history);
    // The server sends the canonical follow-up and its legacy alias; a scripted legacy-only reply is lifted into an open question.
    const legacy = (raw.followUpQuestions as string[] | undefined) ?? [];
    const output = answerOf({ ...(raw.followUp === undefined && legacy.length ? { followUp: { question: legacy[0], kind: "open", options: null } } : {}), ...raw });
    return { ok: true, status: 200, json: async () => ({ output, flags: [], retried: false, model: { provider: "openrouter", model: "test-model", promptVersion: "1" } }) } as Response;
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

  it("chats with the coach: question, reply with the analysis and a swap card, and the thread goes with the next question", async () => {
    const posts = coachServer((q, ctx) =>
      q === "Can you swap my bench press for a dumbbell one?"
        ? {
            message: "Dumbbells are gentler on the shoulders.",
            followUpQuestions: ["Any shoulder pain?"],
            analysis: {
              insights: [{ text: "Four sessions at 60 kg with 10 reps on every set.", evidenceIds: [ctx.recentWorkouts[0]!.id, BENCH] }],
              volumeFrequency: { observations: [{ text: "Chest: 12 sets in 4 weeks.", evidenceIds: [] }], imbalances: ["No pulling work recorded."] },
              potentialIssues: [{ text: "Shoulder pain would rule out the barbell.", evidenceIds: [] }],
              recommendations: [
                { text: "Other note: keep the same rep range.", explainsEngineRecommendation: false, evidenceIds: [] },
                { text: "The app moves bench to 62.5 kg because every set reached 10 reps.", explainsEngineRecommendation: true, evidenceIds: [BENCH] },
              ],
            },
            swapProposal: { routineId: ctx.routines[0]!.id, rowId: ctx.routines[0]!.exercises[0]!.rowId, currentExerciseId: BENCH, proposedExerciseId: DB_BENCH, rationale: "Same muscle, easier on the shoulders.", assumptions: ["You have dumbbells."] },
          }
        : { message: "Glad to hear it." },
    );
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("Can you swap my bench press for a dumbbell one?");
    expect(await screen.findByText("Dumbbells are gentler on the shoulders.")).toBeTruthy();
    expect(screen.getByText("Can you swap my bench press for a dumbbell one?")).toBeTruthy();
    expect(screen.getByText(/Any shoulder pain\?/)).toBeTruthy();
    // Collapsed: the conclusion, ONE recommendation line (the one that explains the engine) and the alert.
    expect(screen.getByText(/The app moves bench to 62.5 kg/)).toBeTruthy();
    expect(screen.getByText(/Shoulder pain would rule out the barbell/)).toBeTruthy();
    expect(screen.queryByText(/Other note: keep the same rep range/)).toBeNull();
    expect(screen.queryByText(/Four sessions at 60 kg/)).toBeNull();
    expect(screen.queryByText(/Chest: 12 sets in 4 weeks/)).toBeNull();
    expect(screen.queryByText(/No pulling work recorded/)).toBeNull();
    // The swap is a card the user must apply, and it is not behind the collapse.
    expect(await screen.findByText(/^Swap Bench Press \(Barbell\) for Bench Press \(Dumbbell\)$/)).toBeTruthy();
    // "See analysis" opens the rest, and carries no prescription of its own.
    await fireEvent.press(screen.getByTestId("coach-analysis-toggle"));
    expect(await screen.findByText(/Four sessions at 60 kg/)).toBeTruthy();
    expect(screen.getByText(/Chest: 12 sets in 4 weeks/)).toBeTruthy();
    expect(screen.getByText(/No pulling work recorded/)).toBeTruthy();
    expect(screen.getByText(/Other note: keep the same rep range/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("coach-analysis-toggle"));
    expect(screen.queryByText(/Four sessions at 60 kg/)).toBeNull();
    expect((await runtime().app.routines.list())[0]!.exercises[0]!.exerciseId).toBe(BENCH);
    expect(posts[0]!.headers.authorization).toBe("Bearer test-token");
    expect(posts[0]!.body.history).toEqual([]);
    // Only the question, the context and the history leave the phone: no user id.
    expect(Object.keys(posts[0]!.body).sort()).toEqual(["context", "history", "request"]);

    await ask("No pain at all");
    expect(await screen.findByText("Glad to hear it.")).toBeTruthy();
    expect(posts[1]!.body.history).toEqual([
      { role: "user", text: "Can you swap my bench press for a dumbbell one?" },
      { role: "coach", text: expect.stringMatching(/Dumbbells are gentler[\s\S]*Any shoulder pain\?[\s\S]*Swap Bench Press \(Barbell\) for Bench Press \(Dumbbell\) \(open\)/) },
    ]);
    // The conversation is saved on this phone.
    expect(runtime().chats.list()).toHaveLength(1);
    expect(runtime().chats.list()[0]!.title).toBe("Can you swap my bench press for a dumbbell one?");
  });

  it("shows the follow-up as a tappable chip; tapping one asks it as the next question", async () => {
    const posts = coachServer((q) => (q === "Plan please" ? { message: "Here is the plan.", followUpQuestions: ["How many days can you train?", "Any injuries?", "What equipment do you have?"] } : { message: "Three days is plenty." }));
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("Plan please");
    expect(await screen.findByText("Here is the plan.")).toBeTruthy();
    // Chips, not bullet text.
    expect(screen.queryByText(/^• /)).toBeNull();
    expect(screen.getByText("How many days can you train?")).toBeTruthy();
    await fireEvent.press(screen.getByText("How many days can you train?"));
    expect(await screen.findByText("Three days is plenty.")).toBeTruthy();
    expect(posts[1]!.body.request).toBe("How many days can you train?");
    expect(screen.getAllByText("How many days can you train?").length).toBeGreaterThan(0);
  });

  it("has no 'see analysis' toggle when the analysis has nothing beyond the visible parts", async () => {
    coachServer(() => ({
      message: "Protein: about 1.6 to 2.2 g per kg a day.",
      analysis: { insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [] },
    }));
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("How much protein should I eat?");
    expect(await screen.findByText(/1.6 to 2.2 g per kg/)).toBeTruthy();
    expect(screen.queryByTestId("coach-analysis-toggle")).toBeNull();
  });

  it("draws a chat saved before the concise contract (summary, 6 insights, 8 observations, 4 issues, 5 recommendations) without the summary and capped", async () => {
    const item = (text: string) => ({ text, evidenceIds: [] as string[] });
    const legacyAnalysis = {
      summary: "LEGACY SUMMARY repeats the message",
      insights: Array.from({ length: 6 }, (_, i) => item(`legacy insight ${i}`)),
      volumeFrequency: { observations: Array.from({ length: 8 }, (_, i) => item(`legacy observation ${i}`)), imbalances: Array.from({ length: 4 }, (_, i) => `legacy imbalance ${i}`) },
      potentialIssues: Array.from({ length: 4 }, (_, i) => item(`legacy issue ${i}`)),
      recommendations: Array.from({ length: 5 }, (_, i) => ({ text: `legacy rec ${i}`, explainsEngineRecommendation: i === 3, evidenceIds: [] as string[] })),
    };
    await renderScreen(<Coach />, {
      seed: async (rt) => {
        await seedHistory(rt);
        rt.chats.save({
          id: "legacy-chat",
          title: "Old question",
          createdAt: 1,
          updatedAt: 2,
          messages: [
            { id: "u1", role: "user", text: "Old question", at: 1 },
            { id: "c1", role: "coach", text: "Old conclusion.", at: 2, followUps: ["Old follow-up 1?", "Old follow-up 2?", "Old follow-up 3?", "Old follow-up 4?"], analysis: legacyAnalysis as never },
          ],
        });
      },
    });
    await fireEvent.press(await screen.findByTestId("coach-chats"));
    await fireEvent.press(await screen.findByLabelText("Old question"));
    expect(await screen.findByText("Old conclusion.")).toBeTruthy();
    expect(screen.queryByText(/LEGACY SUMMARY/)).toBeNull();
    // Follow-ups are chips, at most three.
    expect(screen.getByText("Old follow-up 3?")).toBeTruthy();
    expect(screen.queryByText("Old follow-up 4?")).toBeNull();
    // One recommendation (the one that explains the engine), the first two issues, nothing else until expanded.
    expect(screen.getByText(/legacy rec 3/)).toBeTruthy();
    expect(screen.queryByText(/legacy rec 0/)).toBeNull();
    expect(screen.getByText(/legacy issue 0/)).toBeTruthy();
    expect(screen.getByText(/legacy issue 1/)).toBeTruthy();
    expect(screen.queryByText(/legacy issue 2/)).toBeNull();
    expect(screen.queryByText(/legacy insight 0/)).toBeNull();
    await fireEvent.press(screen.getByTestId("coach-analysis-toggle"));
    // Expanded: capped lists (3 insights, 4 observations), the issues and recommendations that were not visible are kept.
    expect(screen.getByText(/legacy insight 2/)).toBeTruthy();
    expect(screen.queryByText(/legacy insight 3/)).toBeNull();
    expect(screen.getByText(/legacy observation 3/)).toBeTruthy();
    expect(screen.queryByText(/legacy observation 4/)).toBeNull();
    expect(screen.getByText(/legacy issue 3/)).toBeTruthy();
    expect(screen.getByText(/legacy rec 0/)).toBeTruthy();
    expect(screen.getByText(/legacy rec 4/)).toBeTruthy();
    expect(screen.queryByText(/LEGACY SUMMARY/)).toBeNull();
    // What is stored is untouched.
    expect(runtime().chats.get("legacy-chat")!.messages[1]!.analysis).toEqual(legacyAnalysis);
  });

  it("applying a swap changes the exercise in a new routine version and no load; history is untouched", async () => {
    coachServer((_q, ctx) => ({
      message: "Here is a swap.",
      swapProposal: { routineId: ctx.routines[0]!.id, rowId: ctx.routines[0]!.exercises[0]!.rowId, currentExerciseId: BENCH, proposedExerciseId: DB_BENCH, rationale: "Same muscle.", assumptions: [] },
    }));
    await renderScreen(<Coach />, { seed: seedHistory });
    const before = JSON.stringify(await runtime().app.history.list({ includeDeleted: true }));
    await ask("Swap my bench press please");
    await screen.findByText(/^Swap Bench Press/);
    void fireEvent.press(screen.getByText("Apply"));
    await waitFor(() => expect(screen.getAllByText("Apply").length).toBe(2));
    await fireEvent.press(screen.getAllByText("Apply")[1]!);
    await waitFor(async () => expect((await runtime().app.routines.list())[0]!.version).toBe(2));
    const [routine] = await runtime().app.routines.list();
    expect(routine!.exercises[0]!.exerciseId).toBe(DB_BENCH);
    expect(routine!.exercises[0]!.sets.map((s) => s.target.weightKg)).toEqual([60, 60, 60]);
    expect(routine!.lastVersionSource).toBe("tutor_approved");
    expect(await screen.findByText("Applied")).toBeTruthy();
    expect(JSON.stringify(await runtime().app.history.list({ includeDeleted: true }))).toBe(before);
  });

  it("a cross-muscle swap that slipped past the server is dropped on the phone, with a note", async () => {
    coachServer((_q, ctx) => ({
      message: "Try lateral raises instead.",
      swapProposal: { routineId: ctx.routines[0]!.id, rowId: ctx.routines[0]!.exercises[0]!.rowId, currentExerciseId: BENCH, proposedExerciseId: "lib:lateral-raise-dumbbell", rationale: "x", assumptions: [] },
    }));
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("Swap my bench press please");
    expect(await screen.findByText("Try lateral raises instead.")).toBeTruthy();
    expect(await screen.findByText(/1 exercise swap was discarded because it did not pass the compatibility checks/)).toBeTruthy();
    expect(screen.queryByText(/^Swap Bench Press/)).toBeNull();
    expect(await runtime().coach.list()).toEqual([]);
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
      return { ok: true, status: 200, json: async () => ({ output: answerOf({ message: "Back online." }), flags: [], retried: false, model: { provider: "openrouter", model: "m", promptVersion: "1" } }) } as Response;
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
      return { ok: true, status: 200, json: async () => ({ output: answerOf({ message: n === 1 ? "Late answer." : "Quick answer." }), flags: [], retried: false, model: { provider: "openrouter", model: "m", promptVersion: "1" } }) } as Response;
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
