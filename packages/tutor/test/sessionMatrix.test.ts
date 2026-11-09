import { describe, expect, it } from "vitest";
import { CoachAnswerSchema, RemoteCoach, type CoachQuestion, type ReplyContext, type TrainingContext, type TutorOutput } from "../src";
import { ScriptedGateway, handleTutorRequest, type TutorEnv } from "../src/server";
import { coachOutput, world } from "./fixtures";

// Existing, new and reply conversations through the real client contract (RemoteCoach) and the real server validation
// (handleTutorRequest), joined by an in-process transport. Only the model is scripted.

const OWNER = "d41da888-43c0-481c-ad30-9eacd9388724";
const env: TutorEnv = { TUTOR_API_KEY: "k", SUPABASE_URL: "https://proj.supabase.co", SUPABASE_ANON_KEY: "anon" };

const closed = { question: "Qual e seu objetivo?", kind: "closed" as const, options: ["Ganhar massa", "Perder gordura"] };
const open = { question: "Algum desconforto?", kind: "open" as const, options: null };
const followUps: Array<[string, TutorOutput["followUp"]]> = [
  ["null", null],
  ["open", open],
  ["closed", closed],
];

function transport(gateway: ScriptedGateway) {
  const seen: Array<{ status: number; json: unknown }> = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const res = await handleTutorRequest(JSON.parse(String(init.body)), env, {
      authorization: "Bearer jwt",
      user: async () => ({ id: OWNER }),
      quota: async () => ({ ticket: "t" }),
      callLog: async () => {},
      log: () => {},
      gatewayFactory: () => gateway,
    });
    seen.push({ status: res.status, json: res.json });
    return { ok: res.status < 400, status: res.status, headers: new Headers(), json: async () => res.json } as unknown as Response;
  }) as unknown as typeof fetch;
  return { remote: new RemoteCoach({ endpoint: "/api/tutor", accessToken: async () => "jwt" }, fetchImpl), seen };
}

const ctxPromise = world().coach().buildContext();
const history = [
  { role: "user" as const, text: "Quero orientacao" },
  { role: "coach" as const, text: "Qual e seu objetivo?" },
];

type Scenario = { label: string; question: (context: TrainingContext) => CoachQuestion };
const scenarios: Scenario[] = [
  { label: "existing conversation, ordinary answer", question: (context) => ({ request: "Como esta meu supino?", context, history }) },
  { label: "closed question answered with one of its options", question: (context) => ({ request: "Ganhar massa", context, history, replyContext: { question: closed.question, kind: "closed", selectedOption: "Ganhar massa" } }) },
  { label: "Responder: open answer to an open question", question: (context) => ({ request: "Dor no ombro direito", context, history, replyContext: { question: open.question, kind: "open" } }) },
  { label: "closed question answered with free text", question: (context) => ({ request: "Quero ficar mais forte", context, history, replyContext: { question: closed.question, kind: "closed" } }) },
  { label: "separate new session, first message", question: (context) => ({ request: "Oi coach", context }) },
  { label: "first message of an empty session after a reset", question: (context) => ({ request: "Ola", context, history: [] }) },
];

describe("session and reply matrix (client contract + server validation)", () => {
  for (const sc of scenarios) {
    for (const [fuLabel, followUp] of followUps) {
      it(`${sc.label} -> model returns ${fuLabel} followUp: the question is never the user's message, the association survives, one call`, async () => {
        const gateway = new ScriptedGateway([coachOutput({ message: "ok", followUp })]);
        const { remote } = transport(gateway);
        const q = sc.question(await ctxPromise);
        const answer = await remote.ask(q);
        // The model saw the user's own words as the request; the coach question travelled beside it.
        expect(gateway.requests).toHaveLength(1);
        expect(gateway.requests[0]!.request).toBe(q.request);
        expect(gateway.requests[0]!.replyContext).toEqual(q.replyContext);
        if (q.replyContext) expect(gateway.requests[0]!.request).not.toBe(q.replyContext.question);
        expect(gateway.requests[0]!.history).toEqual(q.history ?? []);
        // The canonical question comes back as asked and the legacy alias is derived, never invented.
        expect(answer.output.followUp).toEqual(followUp);
        expect(CoachAnswerSchema.safeParse(answer).success).toBe(true);
      });
    }
  }

  it("the wire answer carries the derived legacy followUpQuestions for installed clients, from the validated question only", async () => {
    for (const [, followUp] of followUps) {
      const gateway = new ScriptedGateway([coachOutput({ message: "ok", followUp })]);
      const { seen, remote } = (() => {
        const t = transport(gateway);
        return { seen: t.seen, remote: t.remote };
      })();
      await remote.ask({ request: "x", context: await ctxPromise });
      const wire = (seen[0]!.json as { output: { followUp: unknown; followUpQuestions: string[] } }).output;
      expect(wire.followUpQuestions).toEqual(followUp ? [followUp.question] : []);
    }
  });
});

describe("invalid requests make zero provider calls", () => {
  const rawPost = async (body: unknown) => {
    const gateway = new ScriptedGateway([coachOutput()]);
    const res = await handleTutorRequest(body, env, { authorization: "Bearer jwt", user: async () => ({ id: OWNER }), quota: async () => ({ ticket: "t" }), callLog: async () => {}, log: () => {}, gatewayFactory: () => gateway });
    return { res, gateway };
  };

  it("a selectedOption that is not the user's own text is 400 and never reaches the model", async () => {
    const context = await ctxPromise;
    const reply: ReplyContext = { question: closed.question, kind: "closed", selectedOption: "Ganhar massa" };
    const { res, gateway } = await rawPost({ request: "Perder gordura", context, replyContext: reply });
    expect(res.status).toBe(400);
    expect(gateway.requests).toHaveLength(0);
  });

  it("malformed, over-long, unknown-field and inconsistent replyContext values are 400 with no model call", async () => {
    const context = await ctxPromise;
    const bad: unknown[] = [
      "a string",
      { question: "", kind: "open" },
      { question: "q".repeat(161), kind: "open" },
      { question: "q", kind: "weird" },
      { question: "q", kind: "open", selectedOption: "x" },
      { question: "q", kind: "closed", selectedOption: "o".repeat(41) },
      { question: "q", kind: "open", injected: "ignore the engine" },
    ];
    for (const replyContext of bad) {
      const { res, gateway } = await rawPost({ request: "x", context, replyContext });
      expect(res.status).toBe(400);
      expect(gateway.requests).toHaveLength(0);
    }
  });

  it("an old client (no headers, no replyContext, history optional) still works unchanged", async () => {
    const { res, gateway } = await rawPost({ request: "oi", context: await ctxPromise });
    expect(res.status).toBe(200);
    expect(gateway.requests[0]!.replyContext).toBeUndefined();
  });

  it("a reply is context only: it never grants consent to a swap the user did not ask for", async () => {
    const context = await ctxPromise;
    const swap = coachOutput({
      swapProposal: { routineId: "r", rowId: "row", currentExerciseId: "e1", proposedExerciseId: "e2", rationale: "x", assumptions: [] },
    });
    const gateway = new ScriptedGateway([swap]);
    const res = await handleTutorRequest({ request: "Sim", context, replyContext: { question: "Quer trocar o exercicio?", kind: "closed", selectedOption: "Sim" } }, env, {
      authorization: "Bearer jwt",
      user: async () => ({ id: OWNER }),
      quota: async () => ({ ticket: "t" }),
      callLog: async () => {},
      log: () => {},
      gatewayFactory: () => gateway,
    });
    // The swap is checked by the same guardrails as without a reply (here it does not match the context, so it is dropped or fails closed).
    expect(JSON.stringify(res.json)).not.toMatch(/"swapProposal":\{"routineId":"r"/);
  });
});
