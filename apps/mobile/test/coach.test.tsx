import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import React from "react";
import { Keyboard, Platform, ScrollView, StyleSheet, TextInput } from "react-native";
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
  const posts: Array<{ headers: Record<string, string>; body: { request: string; history: Array<{ role: string; text: string }>; replyContext?: { question: string; kind: string; selectedOption?: string } } }> = [];
  global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
    if (!init || init.method === "GET") return { ok: true, status: 200, json: async () => ({ configured: true }) } as Response;
    const body = JSON.parse(String(init.body)) as { request: string; context: Ctx; history: Array<{ role: string; text: string }>; replyContext?: { question: string; kind: string; selectedOption?: string } };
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

  it("shows the AI notice once, under the latest AI answer, not under the composer", async () => {
    coachServer((q) => ({ message: q === "First" ? "First answer." : "Second answer." }));
    await renderScreen(<Coach />, { seed: seedHistory });
    expect(await screen.findByText("How can I help with your training?")).toBeTruthy();
    expect(screen.queryByTestId("coach-disclaimer")).toBeNull();
    await ask("First");
    expect(await screen.findByText("First answer.")).toBeTruthy();
    expect(screen.getAllByTestId("coach-disclaimer")).toHaveLength(1);
    expect(within(screen.getByTestId("coach-thread")).getByTestId("coach-disclaimer")).toBeTruthy();
    expect(within(screen.getByTestId("coach-composer")).queryByTestId("coach-disclaimer")).toBeNull();
    await ask("Second");
    expect(await screen.findByText("Second answer.")).toBeTruthy();
    expect(screen.getAllByTestId("coach-disclaimer")).toHaveLength(1);
  });

  it("an offline rule answer (no AI) carries no AI notice", async () => {
    coachServer(() => ({ message: "ok" }));
    await renderScreen(<Coach />, { seed: seedHistory });
    await fireEvent.press(await screen.findByTestId("check-training"));
    await waitFor(() => expect(screen.queryByText("How can I help with your training?")).toBeNull());
    expect(screen.queryByTestId("coach-disclaimer")).toBeNull();
  });

  describe("questions the coach asks", () => {
    const closed = { question: "What is your goal?", kind: "closed", options: ["Build muscle", "Maintain weight", "Lose fat"] };
    const open = { question: "How has your weight changed?", kind: "open", options: null };
    const focus = () => (TextInput.prototype as unknown as { focus: jest.Mock }).focus;
    const lastChat = () => runtime().chats.list()[0]!;
    const coachMessage = () => lastChat().messages.find((m) => m.role === "coach")!;

    /** Closed question on "Guide me", open on "I am slow", nothing otherwise. */
    const scripted = () =>
      coachServer((q) => {
        if (q === "Guide me") return { message: "Let me tailor this.", followUp: closed };
        if (q === "I am slow") return { message: "I need a little more.", followUp: open };
        return { message: "Understood.", followUp: null };
      });

    beforeEach(() => focus().mockClear());

    it("a closed question shows quick answers; tapping one sends ONLY that answer, with the question as context", async () => {
      const posts = scripted();
      await renderScreen(<Coach />, { seed: seedHistory });
      await ask("Guide me");
      expect(await screen.findByText("What is your goal?")).toBeTruthy();
      for (const o of closed.options) expect(screen.getByText(o)).toBeTruthy();
      expect(screen.getByLabelText("Answer: Build muscle")).toBeTruthy();
      await fireEvent.press(screen.getByText("Build muscle"));
      expect(await screen.findByText("Understood.")).toBeTruthy();
      expect(posts).toHaveLength(2);
      expect(posts[1]!.body.request).toBe("Build muscle");
      expect(posts[1]!.body.replyContext).toEqual({ question: "What is your goal?", kind: "closed", selectedOption: "Build muscle" });
      // The question is never sent as the user's message: the thread has the guide request and the answer only.
      const messages = lastChat().messages;
      expect(messages.filter((m) => m.role === "user").map((m) => m.text)).toEqual(["Guide me", "Build muscle"]);
      expect(messages[2]!.replyTo).toEqual({ messageId: coachMessage().id, question: "What is your goal?" });
      // The earlier turns tie the answer to its question inside ONE user turn.
      expect(posts[1]!.body.history).toHaveLength(2);
      expect(posts[1]!.body.history[0]).toEqual({ role: "user", text: "Guide me" });
      expect(posts[1]!.body.history[1]!.text).toContain("What is your goal?");
      // The answer bubble keeps the quote, and the question stays on its own message.
      expect(screen.getAllByText("What is your goal?").length).toBe(2);
      expect(screen.getByTestId(`coach-answer-quote-${messages[2]!.id}`)).toBeTruthy();
    });

    it("a second answer to the same question is refused while the conversation is waiting (no duplicate sends)", async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const sent: string[] = [];
      global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
        if (!init || init.method === "GET") return { ok: true, status: 200, json: async () => ({ configured: true }) } as Response;
        const q = (JSON.parse(String(init.body)) as { request: string }).request;
        sent.push(q);
        if (q === "Build muscle") await gate;
        const output = answerOf(q === "Guide me" ? { message: "Let me tailor this.", followUp: closed } : { message: "Understood.", followUp: null });
        return { ok: true, status: 200, json: async () => ({ output, flags: [], retried: false, model: { provider: "openrouter", model: "m", promptVersion: "1" } }) } as Response;
      }) as never;
      await renderScreen(<Coach />, { seed: seedHistory });
      await ask("Guide me");
      await screen.findByText("What is your goal?");
      await fireEvent.press(screen.getByText("Build muscle"));
      await waitFor(() => expect(sent).toEqual(["Guide me", "Build muscle"]));
      expect(screen.getByLabelText("Answer: Maintain weight").props.accessibilityState).toMatchObject({ disabled: true });
      await fireEvent.press(screen.getByText("Maintain weight"));
      release();
      expect(await screen.findByText("Understood.")).toBeTruthy();
      expect(sent).toEqual(["Guide me", "Build muscle"]);
    });

    it("an open question shows Reply; it only prepares the composer: a quote above the input, focus, and no request", async () => {
      const posts = scripted();
      await renderScreen(<Coach />, { seed: seedHistory });
      await ask("I am slow");
      expect(await screen.findByText("How has your weight changed?")).toBeTruthy();
      // Not a prompt chip: no question text is sendable, and there are no quick answers.
      await fireEvent.press(screen.getByText("How has your weight changed?"));
      expect(posts).toHaveLength(1);
      await fireEvent.press(screen.getByText("Reply"));
      expect(posts).toHaveLength(1);
      expect(focus()).toHaveBeenCalled();
      const quote = screen.getByTestId("coach-reply-quote");
      expect(quote).toBeTruthy();
      expect(screen.getByText("Replying to")).toBeTruthy();
      expect(screen.getAllByText("How has your weight changed?").length).toBeGreaterThan(1);

      // Cancel: the quote goes, the typed draft stays, and still nothing was sent.
      await fireEvent.changeText(screen.getByLabelText("Message the coach"), "Lost 2 kg");
      await fireEvent.press(screen.getByLabelText("Cancel reply"));
      expect(screen.queryByTestId("coach-reply-quote")).toBeNull();
      expect(screen.getByLabelText("Message the coach").props.value).toBe("Lost 2 kg");
      expect(posts).toHaveLength(1);

      // Reply again and send: the request is only what the user typed; the question goes beside it.
      await fireEvent.press(screen.getByText("Reply"));
      await fireEvent.press(screen.getByTestId("coach-send"));
      expect(await screen.findByText("Understood.")).toBeTruthy();
      expect(posts[1]!.body.request).toBe("Lost 2 kg");
      expect(posts[1]!.body.replyContext).toEqual({ question: "How has your weight changed?", kind: "open" });
      expect(screen.queryByTestId("coach-reply-quote")).toBeNull();
      const answer = lastChat().messages[2]!;
      expect(answer).toMatchObject({ role: "user", text: "Lost 2 kg", replyTo: { messageId: coachMessage().id, question: "How has your weight changed?" } });
      expect(screen.getByTestId(`coach-answer-quote-${answer.id}`)).toBeTruthy();

      // Reopening the chat keeps the relation.
      await fireEvent.press(screen.getByTestId("coach-new"));
      await fireEvent.press(screen.getByTestId("coach-chats"));
      await fireEvent.press(await screen.findByLabelText("I am slow"));
      expect(await screen.findByTestId(`coach-answer-quote-${answer.id}`)).toBeTruthy();
    });

    it("a closed question can still be answered in free text with Reply (no selected option)", async () => {
      const posts = scripted();
      await renderScreen(<Coach />, { seed: seedHistory });
      await ask("Guide me");
      await screen.findByText("What is your goal?");
      await fireEvent.press(screen.getByText("Reply"));
      await fireEvent.changeText(screen.getByLabelText("Message the coach"), "Get stronger");
      await fireEvent.press(screen.getByTestId("coach-send"));
      expect(await screen.findByText("Understood.")).toBeTruthy();
      expect(posts[1]!.body.request).toBe("Get stronger");
      expect(posts[1]!.body.replyContext).toEqual({ question: "What is your goal?", kind: "closed" });
    });

    it("no question, no Reply and no quick answers", async () => {
      scripted();
      await renderScreen(<Coach />, { seed: seedHistory });
      await ask("Anything");
      expect(await screen.findByText("Understood.")).toBeTruthy();
      expect(screen.queryByText("Reply")).toBeNull();
      expect(screen.queryByLabelText(/^Answer: /)).toBeNull();
    });

    it("a plain message after the question is not tied to it", async () => {
      const posts = scripted();
      await renderScreen(<Coach />, { seed: seedHistory });
      await ask("I am slow");
      await screen.findByText("How has your weight changed?");
      await ask("Something else entirely");
      expect(await screen.findByText("Understood.")).toBeTruthy();
      expect(posts[1]!.body.replyContext).toBeUndefined();
      expect(lastChat().messages[2]!.replyTo).toBeUndefined();
    });

    it("the answer to a failed request is retried with the same association", async () => {
      let n = 0;
      const bodies: Array<{ request: string; replyContext?: unknown }> = [];
      global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
        if (!init || init.method === "GET") return { ok: true, status: 200, json: async () => ({ configured: true }) } as Response;
        const body = JSON.parse(String(init.body)) as { request: string; replyContext?: unknown };
        bodies.push(body);
        n++;
        if (n === 2) return { ok: false, status: 502, json: async () => ({ error: "api", message: "Coach service error (502)" }) } as Response;
        const output = answerOf(n === 1 ? { message: "Let me tailor this.", followUp: closed } : { message: "Back online.", followUp: null });
        return { ok: true, status: 200, json: async () => ({ output, flags: [], retried: false, model: { provider: "openrouter", model: "m", promptVersion: "1" } }) } as Response;
      }) as never;
      await renderScreen(<Coach />, { seed: seedHistory });
      await ask("Guide me");
      await screen.findByText("What is your goal?");
      await fireEvent.press(screen.getByText("Lose fat"));
      await fireEvent.press(await screen.findByText("Try again"));
      expect(await screen.findByText("Back online.")).toBeTruthy();
      const expected = { question: "What is your goal?", kind: "closed", selectedOption: "Lose fat" };
      expect(bodies.map((b) => b.request)).toEqual(["Guide me", "Lose fat", "Lose fat"]);
      expect(bodies[1]!.replyContext).toEqual(expected);
      expect(bodies[2]!.replyContext).toEqual(expected);
      expect(lastChat().messages.filter((m) => m.role === "user" && m.text === "Lose fat")).toHaveLength(1);
      expect(lastChat().messages.find((m) => m.text === "Lose fat")!.replyTo).toEqual({ messageId: coachMessage().id, question: "What is your goal?" });
    });

    it("a free-text answer is retried as free text, and one whose question left the stored window keeps its snapshot as an open reply", async () => {
      const bodies: Array<{ request: string; replyContext?: unknown }> = [];
      global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
        if (!init || init.method === "GET") return { ok: true, status: 200, json: async () => ({ configured: true }) } as Response;
        bodies.push(JSON.parse(String(init.body)) as { request: string; replyContext?: unknown });
        return { ok: true, status: 200, json: async () => ({ output: answerOf({ message: "Back online." }), flags: [], retried: false, model: { provider: "openrouter", model: "m", promptVersion: "1" } }) } as Response;
      }) as never;
      await renderScreen(<Coach />, {
        seed: async (rt) => {
          await seedHistory(rt);
          rt.chats.save({
            id: "pruned",
            title: "Pruned",
            createdAt: 1,
            updatedAt: 9,
            messages: [
              { id: "u-old", role: "user", text: "Lost 2 kg", at: 2, replyTo: { messageId: "gone", question: "How has your weight changed?" } },
              { id: "c-fail", role: "coach", text: "Coach service error (502)", at: 3, failed: true },
            ],
          });
        },
      });
      await fireEvent.press(await screen.findByTestId("coach-chats"));
      await fireEvent.press(await screen.findByLabelText("Pruned"));
      await fireEvent.press(await screen.findByText("Try again"));
      expect(await screen.findByText("Back online.")).toBeTruthy();
      expect(bodies[0]).toMatchObject({ request: "Lost 2 kg", replyContext: { question: "How has your weight changed?", kind: "open" } });
      expect((bodies[0]!.replyContext as Record<string, unknown>).selectedOption).toBeUndefined();
    });

    it("an answered question shows its chosen option highlighted and no longer takes answers or Reply; only the latest is interactive", async () => {
      scripted();
      await renderScreen(<Coach />, { seed: seedHistory });
      await ask("Guide me");
      await screen.findByText("What is your goal?");
      await fireEvent.press(screen.getByText("Build muscle"));
      expect(await screen.findByText("Understood.")).toBeTruthy();
      const first = coachMessage().id;
      const chosen = screen.getByTestId(`coach-option-${first}-0`);
      expect(chosen.props.accessibilityState).toMatchObject({ disabled: true, selected: true });
      expect(screen.getByTestId(`coach-option-${first}-1`).props.accessibilityState).toMatchObject({ disabled: true });
      expect(screen.queryByTestId(`coach-reply-${first}`)).toBeNull();
    });

    it("any later user message (free text, no replyTo) also disables an old question's actions", async () => {
      scripted();
      await renderScreen(<Coach />, { seed: seedHistory });
      await ask("Guide me");
      await screen.findByText("What is your goal?");
      expect(screen.getByTestId(`coach-reply-${coachMessage().id}`)).toBeTruthy();
      await ask("Something else entirely");
      expect(await screen.findByText("Understood.")).toBeTruthy();
      const first = lastChat().messages.find((m) => m.role === "coach")!.id;
      expect(screen.queryByTestId(`coach-reply-${first}`)).toBeNull();
      expect(screen.getByTestId(`coach-option-${first}-0`).props.accessibilityState).toMatchObject({ disabled: true });
    });

    it("a legacy question with a later user message hides Reply and does not crash", async () => {
      scripted();
      await renderScreen(<Coach />, {
        seed: async (rt) => {
          await seedHistory(rt);
          rt.chats.save({ id: "legacy2", title: "Legacy2", createdAt: 1, updatedAt: 9, messages: [{ id: "u0", role: "user", text: "Q", at: 1 }, { id: "c0", role: "coach", text: "Old.", at: 2, followUps: ["Old follow-up?"] }, { id: "u1", text: "A", role: "user", at: 3 }] });
        },
      });
      await fireEvent.press(await screen.findByTestId("coach-chats"));
      await fireEvent.press(await screen.findByLabelText("Legacy2"));
      expect(await screen.findByText("Old follow-up?")).toBeTruthy();
      expect(screen.queryByTestId("coach-reply-c0")).toBeNull();
    });

    it("a trailing sentence repeating the question is not drawn twice", async () => {
      coachServer(() => ({ message: "Let me tailor this. What is your goal?", followUp: closed }));
      await renderScreen(<Coach />, { seed: seedHistory });
      await ask("Guide me");
      await screen.findByText("Let me tailor this.");
      expect(screen.getAllByText("What is your goal?")).toHaveLength(1);
    });

    it("an older chat (followUps strings) draws the first one as an open question with Reply, unchanged on disk", async () => {
      const posts = scripted();
      const stored = { id: "old", role: "coach" as const, text: "Old conclusion.", at: 3, followUps: ["Old follow-up 1?", "Old follow-up 2?"] };
      await renderScreen(<Coach />, {
        seed: async (rt) => {
          await seedHistory(rt);
          rt.chats.save({ id: "legacy", title: "Legacy", createdAt: 1, updatedAt: 9, messages: [{ id: "u-old", role: "user", text: "Old question", at: 2 }, stored] });
        },
      });
      const before = JSON.stringify(runtime().chats.get("legacy"));
      await fireEvent.press(await screen.findByTestId("coach-chats"));
      await fireEvent.press(await screen.findByLabelText("Legacy"));
      expect(await screen.findByText("Old follow-up 1?")).toBeTruthy();
      expect(screen.queryByText("Old follow-up 2?")).toBeNull();
      // Not sendable as a prompt; Reply prepares the composer.
      await fireEvent.press(screen.getByText("Old follow-up 1?"));
      expect(posts).toHaveLength(0);
      expect(JSON.stringify(runtime().chats.get("legacy"))).toBe(before);
      await fireEvent.press(screen.getByText("Reply"));
      expect(screen.getByTestId("coach-reply-quote")).toBeTruthy();
      expect(posts).toHaveLength(0);
      expect(JSON.stringify(runtime().chats.get("legacy"))).toBe(before);
      await fireEvent.changeText(screen.getByLabelText("Message the coach"), "Three days");
      await fireEvent.press(screen.getByTestId("coach-send"));
      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]!.body.replyContext).toEqual({ question: "Old follow-up 1?", kind: "open" });
      // The stored coach message keeps its original fields.
      expect(runtime().chats.get("legacy")!.messages[1]).toEqual(stored);
    });

    it("the reply state never follows the user to another conversation, a new one, or a deleted one", async () => {
      scripted();
      await renderScreen(<Coach />, { seed: seedHistory });
      await ask("I am slow");
      await screen.findByText("How has your weight changed?");
      const reply = async () => {
        await fireEvent.press(screen.getByText("Reply"));
        expect(screen.getByTestId("coach-reply-quote")).toBeTruthy();
      };
      // New conversation.
      await reply();
      await fireEvent.press(screen.getByTestId("coach-new"));
      expect(screen.queryByTestId("coach-reply-quote")).toBeNull();
      // Switching conversations.
      await ask("Guide me");
      await screen.findByText("What is your goal?");
      await fireEvent.press(screen.getByText("Reply"));
      expect(screen.getByTestId("coach-reply-quote")).toBeTruthy();
      await fireEvent.press(screen.getByTestId("coach-chats"));
      await fireEvent.press(await screen.findByLabelText("I am slow"));
      expect(screen.queryByTestId("coach-reply-quote")).toBeNull();
      // Deleting the current one.
      await reply();
      await fireEvent.press(screen.getByTestId("coach-chats"));
      await fireEvent.press(await screen.findByLabelText("Delete conversation I am slow"));
      expect(screen.queryByTestId("coach-reply-quote")).toBeNull();
      expect(runtime().chats.list().map((c) => c.title)).toEqual(["Guide me"]);
    });

    it("starter suggestions still send their prompt as a normal message", async () => {
      const posts = scripted();
      await renderScreen(<Coach />, { seed: seedHistory });
      const [first] = await screen.findAllByTestId("coach-suggestion");
      const label = first!.props.accessibilityLabel as string;
      await fireEvent.press(first!);
      expect(await screen.findByText("Understood.")).toBeTruthy();
      expect(posts[0]!.body.request).toBe(label);
      expect(posts[0]!.body.replyContext).toBeUndefined();
      expect(screen.queryByTestId("coach-reply-quote")).toBeNull();
    });
  });

  it("draws no repeated highlight under the message, while a real warning and the swap card stay outside the collapse", async () => {
    coachServer((_q, ctx) => ({
      message: "Dumbbells are gentler on the shoulders. Keep the same rep range.",
      analysis: {
        insights: [{ text: "Four sessions at 60 kg.", evidenceIds: [] }],
        volumeFrequency: null,
        potentialIssues: [{ text: "Shoulder pain would rule out the barbell.", evidenceIds: [] }],
        recommendations: [{ text: "Keep the same rep range.", explainsEngineRecommendation: false, evidenceIds: [] }],
      },
      swapProposal: { routineId: ctx.routines[0]!.id, rowId: ctx.routines[0]!.exercises[0]!.rowId, currentExerciseId: BENCH, proposedExerciseId: DB_BENCH, rationale: "Same muscle, easier on the shoulders.", assumptions: [] },
    }));
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("Can you swap my bench press for a dumbbell one?");
    expect(await screen.findByText(/^Dumbbells are gentler on the shoulders\. Keep the same rep range\.$/)).toBeTruthy();
    // The recommendation only repeated a sentence of the message: drawn once, as part of the message.
    expect(screen.getAllByText(/Keep the same rep range/)).toHaveLength(1);
    expect(screen.queryByTestId("coach-analysis")).not.toBeNull();
    expect(screen.getByText(/Shoulder pain would rule out the barbell/)).toBeTruthy();
    expect(await screen.findByText(/^Swap Bench Press \(Barbell\) for Bench Press \(Dumbbell\)$/)).toBeTruthy();
    // The novel supporting line is still behind the toggle.
    expect(screen.queryByText(/Four sessions at 60 kg/)).toBeNull();
    await fireEvent.press(screen.getByTestId("coach-analysis-toggle"));
    expect(await screen.findByText(/Four sessions at 60 kg/)).toBeTruthy();
    expect(screen.getAllByText(/Keep the same rep range/)).toHaveLength(1);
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
    // Only the first stored follow-up is drawn, as an open question with Reply; the rest stay stored, not drawn.
    expect(screen.getByText("Old follow-up 1?")).toBeTruthy();
    expect(screen.getByText("Reply")).toBeTruthy();
    expect(screen.queryByText("Old follow-up 2?")).toBeNull();
    expect(runtime().chats.get("legacy-chat")!.messages[1]!.followUps).toHaveLength(4);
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
    // The offline check is shown on screen but never stored in the conversation history.
    expect(runtime().chats.list()).toEqual([]);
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

describe("Coach layout and scrolling", () => {
  const scrollToEnd = () => (ScrollView.prototype as unknown as { scrollToEnd: jest.Mock }).scrollToEnd;
  const grow = (height = 1000) => fireEvent(screen.getByTestId("coach-thread"), "contentSizeChange", 390, height);
  const analysisReply = {
    message: "Seu volume esta concentrado em peito.",
    analysis: { insights: [{ text: "Peito recebeu 12 series.", evidenceIds: [] }], volumeFrequency: null, potentialIssues: [], recommendations: [] },
  };
  const realFetch = global.fetch;
  beforeEach(() => scrollToEnd().mockClear());
  afterEach(() => {
    global.fetch = realFetch;
  });

  it("scrolls to the end when a message arrives, once per arrival, after the content is measured", async () => {
    coachServer(() => ({ message: "First answer." }));
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("First question");
    expect(await screen.findByText("First answer.")).toBeTruthy();
    // Nothing scrolls until the content has been measured; then exactly once.
    expect(scrollToEnd()).not.toHaveBeenCalled();
    await grow(800);
    expect(scrollToEnd()).toHaveBeenCalledTimes(1);
    await grow(900);
    expect(scrollToEnd()).toHaveBeenCalledTimes(1);
    // The next arrival scrolls again.
    await ask("Second question");
    expect(await screen.findAllByText("First answer.")).toHaveLength(2);
    await grow(1200);
    expect(scrollToEnd()).toHaveBeenCalledTimes(2);
  });

  it("does not scroll when the analysis is expanded or collapsed, or when the draft or composer changes", async () => {
    coachServer(() => analysisReply);
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("Como esta meu volume?");
    await screen.findByText("Seu volume esta concentrado em peito.");
    await grow(800);
    expect(scrollToEnd()).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId("coach-analysis-toggle"));
    await grow(1400);
    expect(screen.getByText(/Peito recebeu 12 series/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("coach-analysis-toggle"));
    await grow(800);
    await fireEvent.changeText(screen.getByLabelText("Message the coach"), "uma mensagem\nmuito\nlonga");
    await grow(850);
    expect(scrollToEnd()).toHaveBeenCalledTimes(1);
  });

  it("scrolls when a conversation is opened, and the detector starts over for each one", async () => {
    coachServer(() => ({ message: "An answer." }));
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("Chat A");
    await screen.findByText("An answer.");
    await grow();
    await fireEvent.press(screen.getByTestId("coach-new"));
    await grow(300);
    await ask("Chat B");
    await screen.findAllByText("An answer.");
    await grow();
    scrollToEnd().mockClear();
    await fireEvent.press(screen.getByTestId("coach-chats"));
    await fireEvent.press(await screen.findByLabelText("Chat A"));
    expect(scrollToEnd()).not.toHaveBeenCalled();
    await grow(700);
    expect(scrollToEnd()).toHaveBeenCalledTimes(1);
    await grow(700);
    expect(scrollToEnd()).toHaveBeenCalledTimes(1);
  });

  it("puts the reply quote inside the composer, in the layout flow, above the input", async () => {
    coachServer(() => ({ message: "I need more.", followUp: { question: "How has your weight changed?", kind: "open", options: null } }));
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("Plan");
    await fireEvent.press(await screen.findByText("Reply"));
    const composer = screen.getByTestId("coach-composer");
    const quote = within(composer).getByTestId("coach-reply-quote");
    expect(within(composer).getByLabelText("Cancel reply")).toBeTruthy();
    expect(StyleSheet.flatten(quote.props.style).position).not.toBe("absolute");
    expect(StyleSheet.flatten(composer.props.style).position).not.toBe("absolute");
    // The quote comes before the input in the same container.
    const order: string[] = [];
    const walk = (node: { props?: Record<string, unknown>; children?: unknown[] }) => {
      const id = node.props?.testID === "coach-reply-quote" ? "quote" : node.props?.accessibilityLabel === "Message the coach" ? "input" : undefined;
      if (id && !order.includes(id)) order.push(id);
      for (const child of node.children ?? []) if (child && typeof child === "object") walk(child as never);
    };
    walk(composer as never);
    expect(order).toEqual(["quote", "input"]);
  });

  it("keeps the composer above the keyboard with the bottom space of the safe area, and a bounded multiline input", async () => {
    coachServer(() => ({ message: "ok" }));
    // The screen listens to the keyboard through Keyboard.addListener; the test plays the keyboard's events.
    const handlers: Record<string, Array<(e: unknown) => void>> = {};
    const add = jest.spyOn(Keyboard, "addListener").mockImplementation(((event: string, cb: (e: unknown) => void) => {
      (handlers[event] ??= []).push(cb);
      return { remove() {} };
    }) as never);
    await renderScreen(<Coach />, { seed: seedHistory });
    const composer = await screen.findByTestId("coach-composer");
    // No keyboard: the bottom padding is the larger of the safe-area inset and the minimum gap (the test inset is 0).
    expect(StyleSheet.flatten(composer.props.style).paddingBottom).toBe(8);
    const show = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hide = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    await act(async () => handlers[show]!.forEach((cb) => cb({ endCoordinates: { height: 300 } })));
    expect(StyleSheet.flatten(screen.getByTestId("coach-composer").props.style).paddingBottom).toBe(308);
    await act(async () => handlers[hide]!.forEach((cb) => cb({})));
    expect(StyleSheet.flatten(screen.getByTestId("coach-composer").props.style).paddingBottom).toBe(8);
    const input = screen.getByLabelText("Message the coach");
    expect(input.props.multiline).toBe(true);
    expect(StyleSheet.flatten(input.props.style).maxHeight).toBe(120);
    add.mockRestore();
  });

  it("the analysis toggle is a 44 point target with an accessible expanded state", async () => {
    coachServer(() => analysisReply);
    await renderScreen(<Coach />, { seed: seedHistory });
    await ask("Como esta meu volume?");
    const toggle = await screen.findByTestId("coach-analysis-toggle");
    expect(StyleSheet.flatten(toggle.props.style).minHeight).toBeGreaterThanOrEqual(44);
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: false });
    await fireEvent.press(toggle);
    expect(screen.getByTestId("coach-analysis-toggle").props.accessibilityState).toMatchObject({ expanded: true });
  });
});
