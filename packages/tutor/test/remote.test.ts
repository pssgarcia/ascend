import { describe, expect, it } from "vitest";
import { RemoteCoach, type CoachAnswer, type ReplyContext } from "../src";
import { coachOutput, world } from "./fixtures";

// The HTTP transport of an answer to a coach question: the request stays the user's own words, and the association
// travels beside it as replyContext (omitted entirely when there is none).

const answer: CoachAnswer = { output: coachOutput(), flags: [], retried: false, model: { provider: "p", model: "m", promptVersion: "1" } };

function fakeFetch() {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => answer } as Response;
  }) as unknown as typeof fetch;
  return { impl, calls };
}
const remote = (impl: typeof fetch) => new RemoteCoach({ endpoint: "/api/tutor", accessToken: async () => "jwt" }, impl);
const sent = (calls: Array<{ init?: RequestInit }>) => JSON.parse(String(calls[0]!.init!.body)) as Record<string, unknown>;

describe("RemoteCoach reply context", () => {
  it("posts the answer as the request and replyContext as a separate field, history untouched", async () => {
    const { impl, calls } = fakeFetch();
    const context = await world().coach().buildContext();
    const replyContext: ReplyContext = { question: "Qual objetivo?", kind: "closed", selectedOption: "Ganhar massa" };
    const history = [{ role: "user" as const, text: "Quero orientacao" }, { role: "coach" as const, text: "Qual objetivo?" }];
    await remote(impl).ask({ request: "Ganhar massa", context, history, replyContext });
    const body = sent(calls);
    expect(body.request).toBe("Ganhar massa");
    expect(body.replyContext).toEqual(replyContext);
    expect(body.history).toEqual(history);
    expect(Object.keys(body).sort()).toEqual(["context", "history", "replyContext", "request"]);
  });

  it("omits the field when the user typed a plain message", async () => {
    const { impl, calls } = fakeFetch();
    await remote(impl).ask({ request: "x", context: await world().coach().buildContext() });
    expect(Object.keys(sent(calls)).sort()).toEqual(["context", "history", "request"]);
  });
});
