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
  /** One deadline for a whole call (token, request and response body); expiry is a transport failure. */
  timeoutMs?: number;
}

/** Long enough for a slow mobile connection, short enough that a stalled one cannot hold a coordinator slot for minutes. */
export const REQUEST_TIMEOUT_MS = 20_000;

export function createGenerationClient(config: GenerationClientConfig): GenerationClient {
  const doFetch = config.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const base = () => `${config.endpoint().replace(/\/+$/, "")}/generations`;

  const timeoutMs = config.timeoutMs ?? REQUEST_TIMEOUT_MS;

  type Reply = { status: number; payload: unknown } | "auth" | "network";

  /**
   * The status and parsed body, or "auth" without a token, or "network" when it could not be reached, ran out of time or its
   * body never arrived. Never throws and always settles within the deadline. Only THIS client's transport is aborted: the
   * server keeps working on the send, and replaying the same send returns the same server key.
   */
  async function request(method: "GET" | "POST", path: string, body?: unknown): Promise<Reply> {
    const controller = typeof AbortController === "function" ? new AbortController() : undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<"network">((resolve) => {
      timer = setTimeout(() => {
        try {
          controller?.abort();
        } catch {
          // aborting is best effort; the slot is freed by the race either way
        }
        resolve("network");
      }, timeoutMs);
    });
    const work = (async (): Promise<Reply> => {
      let token: string | undefined;
      try {
        token = await config.accessToken();
      } catch {
        token = undefined;
      }
      if (!token) return "auth";
      const meta = config.requestMetadata?.();
      try {
        const res = await doFetch(`${base()}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
            ...(meta ? { "x-ascend-request-id": meta.requestId, "x-ascend-app-build": meta.appBuild, "x-ascend-coach-schema": meta.schemaVersion } : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          ...(controller ? { signal: controller.signal } : {}),
        });
        const payload = await res.json().catch(() => undefined);
        return { status: res.status, payload };
      } catch {
        return "network";
      }
    })();
    work.catch(() => undefined);
    try {
      return await Promise.race([work, deadline]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function submit(path: string, body: unknown): Promise<SubmitResult> {
    const res = await request("POST", path, body);
    if (res === "auth") return { kind: "auth" };
    if (res === "network") return { kind: "transient" };
    const payload = res.payload as { error?: unknown } | undefined;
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
      if (res.status < 200 || res.status >= 300) return { kind: "transient" };
      const parsed = GenerationViewSchema.safeParse(res.payload);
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
