import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import React, { useState } from "react";
import { View } from "react-native";
import Coach from "../src/screens/Coach";
import { renderScreen, runtime } from "./harness";

jest.setTimeout(40000);

// The coach screen on top of the app-level coordinator: the screen can be closed, replaced or reopened while an answer is on its
// way, and the conversation still ends up with exactly one answer (or a recoverable failure). The server is a scripted fetch.

const OWNER_VIEW = (over: Record<string, unknown> = {}) => ({
  generationId: "11111111-1111-4111-8111-111111111111",
  chatId: "",
  userMessageId: "",
  assistantMessageId: "22222222-2222-4222-8222-222222222222",
  swapRecommendationId: "33333333-3333-4333-8333-333333333333",
  status: "processing",
  attemptNo: 1,
  deadlineAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  finishedAt: null,
  errorCategory: null,
  delivered: false,
  deliveryExpired: false,
  result: null,
  ...over,
});
const answerBody = (message: string) => ({
  output: { message, followUp: null, analysis: { insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [] }, swapProposal: null },
  flags: [],
  retried: false,
  model: { provider: "openrouter", model: "test-model", promptVersion: "1" },
});

/** A server with the mailbox switched on. `state.view` is what GET returns; every call is recorded. */
function mailbox() {
  const state = {
    posts: [] as Array<{ path: string; body: Record<string, unknown> }>,
    gets: 0,
    acks: 0,
    ids: { generationId: "11111111-1111-4111-8111-111111111111" },
    view: (a: { chatId: string; userMessageId: string }) => OWNER_VIEW({ ...a }),
    createStatus: 202,
    retryGenerationId: "44444444-4444-4444-8444-444444444444",
  };
  const response = (status: number, body?: unknown) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body }) as unknown as Response;
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (!init || init.method === "GET") {
      if (!u.includes("/generations/")) return response(200, { configured: true, generations: true });
      state.gets += 1;
      const id = u.split("/generations/")[1]!;
      const anchors = state.posts.map((p) => p.body).find((b) => typeof b.chatId === "string") as { chatId: string; userMessageId: string };
      const view = state.view(anchors) as { generationId: string };
      return response(200, { ...view, generationId: id });
    }
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    const path = u.split("/generations")[1] ?? "";
    state.posts.push({ path, body });
    if (path.endsWith("/ack")) {
      state.acks += 1;
      return response(204);
    }
    const generationId = path.endsWith("/retry") ? state.retryGenerationId : state.ids.generationId;
    return response(state.createStatus, { generationId, chatId: body.chatId, userMessageId: body.userMessageId, status: "pending", deadlineAt: "2026-01-01T00:00:00.000Z" });
  }) as never;
  return state;
}

const hostApi: { setShow?: (v: boolean) => void } = {};
/** Coach screen that can be navigated away from and back to while the app (and its coordinator) stays alive. */
function Host() {
  const [show, setShow] = useState(true);
  hostApi.setShow = setShow;
  return show ? <Coach /> : <View testID="away" />;
}

async function ask(text: string) {
  await fireEvent.changeText(await screen.findByLabelText("Message the coach"), text);
  await fireEvent.press(screen.getByTestId("coach-send"));
}
const navigate = async (show: boolean) => act(async () => hostApi.setShow!(show));
const onlyChat = () => runtime().chats.list()[0]!;

describe("Coach with the background mailbox", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it("send, leave the screen at once, come back after the answer: one question bubble, one answer, acknowledged once", async () => {
    const server = mailbox();
    await renderScreen(<Host />);
    await ask("How is my bench?");
    await waitFor(() => expect(server.posts.some((p) => p.path === "")).toBe(true));
    // The send was saved before it left: the chat and the intent exist.
    expect(onlyChat().messages.map((m) => m.role)).toEqual(["user"]);
    await navigate(false);
    expect(screen.getByTestId("away")).toBeTruthy();
    // The server finishes while no screen exists.
    server.view = (a) => OWNER_VIEW({ ...a, status: "completed", result: answerBody("Your bench is progressing.") });
    await act(async () => runtime().coordinator.kick());
    await waitFor(() => expect(onlyChat().messages).toHaveLength(2));
    await waitFor(() => expect(server.acks).toBe(1));
    await navigate(true);
    expect(await screen.findByText("Your bench is progressing.")).toBeTruthy();
    expect(screen.getAllByText("How is my bench?")).toHaveLength(1);
    expect(onlyChat().generations ?? []).toEqual([]);
    expect(screen.queryByLabelText("Looking at your workouts…")).toBeNull();
  });

  it("coming back before the answer shows the typing indicator, then the answer arrives into the open screen without any action", async () => {
    const server = mailbox();
    await renderScreen(<Host />);
    await ask("Explain my loads");
    await waitFor(() => expect(server.posts.length).toBeGreaterThan(0));
    await navigate(false);
    await navigate(true);
    expect(await screen.findByLabelText("Looking at your workouts…")).toBeTruthy();
    expect(screen.getAllByText("Explain my loads")).toHaveLength(1);
    server.view = (a) => OWNER_VIEW({ ...a, status: "completed", result: answerBody("Here is why.") });
    await act(async () => runtime().coordinator.kick());
    expect(await screen.findByText("Here is why.")).toBeTruthy();
    expect(screen.queryByLabelText("Looking at your workouts…")).toBeNull();
    expect(screen.getAllByText("Explain my loads")).toHaveLength(1);
  });

  it("the question is sent with the same anchors and the exact input it was saved with (history, reply context, fresh context)", async () => {
    const server = mailbox();
    await renderScreen(<Host />);
    await ask("First question");
    await waitFor(() => expect(server.posts.length).toBeGreaterThan(0));
    const first = server.posts[0]!.body as { chatId: string; userMessageId: string; input: { request: string; history: unknown[]; context: { catalog: unknown[] } } };
    expect(first.input.request).toBe("First question");
    expect(first.input.history).toEqual([]);
    expect(first.input.context.catalog.length).toBeGreaterThan(0);
    const chat = onlyChat();
    expect(chat.id).toBe(first.chatId);
    expect(chat.messages[0]!.id).toBe(first.userMessageId);
  });

  it("a failed answer is shown in Portuguese-safe fixed text with Try again; Try again retries exactly that attempt on the same bubble", async () => {
    const server = mailbox();
    server.view = (a) => OWNER_VIEW({ ...a, status: "failed", errorCategory: "provider_billing", finishedAt: "2026-01-01T00:00:00.000Z", error: { category: "provider_billing", message: "The coach is temporarily unavailable; try again later" } });
    await renderScreen(<Host />);
    await ask("Will this fail?");
    expect(await screen.findByText("The coach is temporarily unavailable; try again later")).toBeTruthy();
    expect(server.posts.filter((p) => p.path.endsWith("/retry"))).toHaveLength(0);
    // The user taps Try again: the retry names the failed attempt, and the new answer replaces the failure in place.
    server.view = (a) => OWNER_VIEW({ ...a, generationId: server.retryGenerationId, assistantMessageId: "55555555-5555-4555-8555-555555555555", attemptNo: 2, status: "completed", result: answerBody("Second time works.") });
    await fireEvent.press(await screen.findByText("Try again"));
    expect(await screen.findByText("Second time works.")).toBeTruthy();
    const retries = server.posts.filter((p) => p.path.endsWith("/retry"));
    expect(retries).toHaveLength(1);
    expect(retries[0]!.path).toBe(`/${server.ids.generationId}/retry`);
    expect(screen.getAllByText("Will this fail?")).toHaveLength(1);
    expect(screen.queryByText("The coach is temporarily unavailable; try again later")).toBeNull();
    expect(onlyChat().messages.map((m) => m.role)).toEqual(["user", "coach"]);
  });

  it("a server without the mailbox keeps using the synchronous endpoint exactly as before (no generation call)", async () => {
    const posts: string[] = [];
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      if (!init || init.method === "GET") return { ok: true, status: 200, headers: new Headers(), json: async () => ({ configured: true }) } as unknown as Response;
      posts.push(String(url));
      return { ok: true, status: 200, headers: new Headers(), json: async () => answerBody("sync answer") } as unknown as Response;
    }) as never;
    await renderScreen(<Host />);
    await ask("Plain question");
    expect(await screen.findByText("sync answer")).toBeTruthy();
    expect(posts.every((u) => !u.includes("/generations"))).toBe(true);
    expect(onlyChat().generations ?? []).toEqual([]);
  });

  it("a send that fails to save locally never reaches the network", async () => {
    const server = mailbox();
    await renderScreen(<Host />);
    const rt = runtime();
    const real = rt.chats.append;
    rt.chats.append = () => ({ ok: false, reason: "storage" });
    await ask("Will not be saved");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    rt.chats.append = real;
    expect(server.posts).toHaveLength(0);
  });
});
