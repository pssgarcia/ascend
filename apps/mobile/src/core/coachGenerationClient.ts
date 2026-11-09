import { GenerationAcceptedSchema, GenerationViewSchema, type CoachRequestMetadata, type GenerationAccepted, type GenerationView } from "@ascend/tutor";
import type { SubmissionSnapshot } from "./coachChats";

// HTTP adapter of the background coach generation endpoints (POST/GET /api/tutor/generations…). It only talks: what the
// answers mean for a send is decided by the coordinator. Every outcome is one of a few closed kinds, so a transport problem is
// never mistaken for a refusal and a refusal is never retried as if it were a transport problem.

export type SubmitResult =
  /** 202: the server owns this send now (a replay of the same send returns the same id). */
  | { kind: "accepted"; accepted: GenerationAccepted }
  /** The server will never accept this exact send (invalid, too large, daily limit, changed content, not allowed): stop. */
  | { kind: "rejected"; status: number; error: string }
  /** Another message of the same chat is still being answered: try again later. */
  | { kind: "busy" }
  /** Not signed in (or the session expired): wait for a new session. */
  | { kind: "auth" }
  /** Network, server or rate-limit trouble: the same send can be replayed safely. */
  | { kind: "transient" };

export type PollResult = { kind: "view"; view: GenerationView } | { kind: "not_found" } | { kind: "auth" } | { kind: "invalid" } | { kind: "transient" };
export type AckResult = "ok" | "not_found" | "auth" | "transient";

export interface GenerationClient {
  create(a: { chatId: string; userMessageId: string; snapshot: SubmissionSnapshot }): Promise<SubmitResult>;
  retry(a: { failedGenerationId: string; chatId: string; userMessageId: string; snapshot: SubmissionSnapshot }): Promise<SubmitResult>;
  get(generationId: string): Promise<PollResult>;
  ack(generationId: string, assistantMessageId: string): Promise<AckResult>;
}

export interface GenerationClientConfig {
  /** The coach endpoint (…/api/tutor); the generation endpoints live under it. */
  endpoint: () => string;
  accessToken: () => Promise<string | undefined>;
  requestMetadata?: () => CoachRequestMetadata;
  fetchImpl?: typeof fetch;
}

export function createGenerationClient(config: GenerationClientConfig): GenerationClient {
  const doFetch = config.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const base = () => `${config.endpoint().replace(/\/+$/, "")}/generations`;

  /** The response, or "auth" without a token, or "network" when it could not be reached. Never throws. */
  async function request(method: "GET" | "POST", path: string, body?: unknown): Promise<Response | "auth" | "network"> {
    const token = await config.accessToken().catch(() => undefined);
    if (!token) return "auth";
    const meta = config.requestMetadata?.();
    try {
      return await doFetch(`${base()}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(meta ? { "x-ascend-request-id": meta.requestId, "x-ascend-app-build": meta.appBuild, "x-ascend-coach-schema": meta.schemaVersion } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      return "network";
    }
  }

  async function submit(path: string, body: unknown): Promise<SubmitResult> {
    const res = await request("POST", path, body);
    if (res === "auth") return { kind: "auth" };
    if (res === "network") return { kind: "transient" };
    const payload = (await res.json().catch(() => undefined)) as { error?: unknown } | undefined;
    const error = typeof payload?.error === "string" ? payload.error : "";
    if (res.status === 202) {
      const parsed = GenerationAcceptedSchema.safeParse(payload);
      return parsed.success ? { kind: "accepted", accepted: parsed.data } : { kind: "transient" };
    }
    if (res.status === 401) return { kind: "auth" };
    if (res.status === 409 && error === "active_generation") return { kind: "busy" };
    // The IP rate limit and an unconfigured or failing server are temporary; the user's own daily limit is not.
    if (res.status === 429 && error !== "quota_exceeded") return { kind: "transient" };
    if (res.status >= 500 || res.status === 408) return { kind: "transient" };
    return { kind: "rejected", status: res.status, error };
  }

  return {
    create: ({ chatId, userMessageId, snapshot }) => submit("", { chatId, userMessageId, input: snapshot }),
    retry: ({ failedGenerationId, chatId, userMessageId, snapshot }) => submit(`/${failedGenerationId}/retry`, { chatId, userMessageId, input: snapshot }),

    async get(generationId) {
      const res = await request("GET", `/${generationId}`);
      if (res === "auth") return { kind: "auth" };
      if (res === "network") return { kind: "transient" };
      if (res.status === 401) return { kind: "auth" };
      if (res.status === 404) return { kind: "not_found" };
      if (!res.ok) return { kind: "transient" };
      const parsed = GenerationViewSchema.safeParse(await res.json().catch(() => undefined));
      return parsed.success ? { kind: "view", view: parsed.data } : { kind: "invalid" };
    },

    async ack(generationId, assistantMessageId) {
      const res = await request("POST", `/${generationId}/ack`, { assistantMessageId });
      if (res === "auth") return "auth";
      if (res === "network") return "transient";
      if (res.status === 401) return "auth";
      if (res.status === 204 || res.status === 200) return "ok";
      if (res.status === 404) return "not_found";
      return "transient";
    },
  };
}
