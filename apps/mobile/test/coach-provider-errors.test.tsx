import { fireEvent, screen } from "@testing-library/react-native";
import React from "react";
import Coach from "../src/screens/Coach";
import { mockRouter, renderScreen } from "./harness";

jest.setTimeout(30000);

// A provider failure is told in plain Portuguese and never asks the user to sign in; a real 401 still does. The request
// carries the diagnostic headers beside the unchanged body.

const failure = (status: number, error: string, message: string) =>
  jest.fn(async (_url: string, init?: RequestInit) => {
    if (!init || init.method === "GET") return { ok: true, status: 200, headers: new Headers(), json: async () => ({ configured: true }) } as unknown as Response;
    return { ok: false, status, headers: new Headers(), json: async () => ({ error, message }) } as unknown as Response;
  });

async function ask(text: string) {
  await fireEvent.changeText(await screen.findByLabelText(/Mensagem para o coach|Message the coach/), text);
  await fireEvent.press(screen.getByTestId("coach-send"));
}

describe("Coach: provider failures in Portuguese", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it("upstream 402 (provider_billing) shows the temporary-unavailable text, with a retry and no sign-in prompt", async () => {
    global.fetch = failure(503, "provider_billing", "The coach is temporarily unavailable; try again later") as never;
    await renderScreen(<Coach />, { language: "pt" });
    await ask("Como estou indo?");
    expect(await screen.findByText("Coach temporariamente indisponível. Tente novamente mais tarde.")).toBeTruthy();
    expect(screen.getByText("Tentar de novo")).toBeTruthy();
    expect(screen.queryByTestId("coach-sign-in")).toBeNull();
    expect(mockRouter.push).not.toHaveBeenCalledWith("/login");
    // No provider, model, credit or status detail reaches the screen.
    expect(JSON.stringify(screen.toJSON())).not.toMatch(/402|503|OpenRouter|deepseek|crédito|credit/i);
  });

  it.each([401, 403])("an upstream %i (provider_auth, answered 502) never signs the user out", async () => {
    global.fetch = failure(502, "provider_auth", "The coach is temporarily unavailable; try again later") as never;
    await renderScreen(<Coach />, { language: "pt" });
    await ask("Oi");
    expect(await screen.findByText("Coach temporariamente indisponível. Tente novamente mais tarde.")).toBeTruthy();
    expect(screen.queryByTestId("coach-sign-in")).toBeNull();
  });

  it.each([
    [502, "provider_bad_request", "The coach could not answer right now; try rephrasing your message", "Não consegui responder agora. Tente reformular sua mensagem."],
    [429, "provider_rate_limited", "The coach is busy; wait a moment and try again", "O Coach está ocupado. Aguarde um pouco e tente novamente."],
    [502, "provider_unavailable", "The coach is unavailable right now; try again later", "O Coach está indisponível no momento. Tente novamente mais tarde."],
    [504, "timeout", "The coach took too long to answer; you can try again", "O Coach demorou para responder. Você pode tentar novamente."],
    [422, "invalid_output", "The coach could not prepare a reliable answer; try again", "Não consegui preparar uma resposta confiável. Tente novamente."],
    [502, "unparseable", "The coach could not prepare a reliable answer; try again", "Não consegui preparar uma resposta confiável. Tente novamente."],
    [500, "internal", "The coach could not finish right now; try again", "Não foi possível concluir agora. Tente novamente."],
  ])("%i %s renders its fixed Portuguese sentence", async (status, error, message, expected) => {
    global.fetch = failure(status, error, message) as never;
    await renderScreen(<Coach />, { language: "pt" });
    await ask("Pergunta");
    expect(await screen.findByText(expected)).toBeTruthy();
  });

  it("a genuine app 401 still asks the user to sign in", async () => {
    global.fetch = failure(401, "unauthorized", "Sign in to use the AI coach") as never;
    await renderScreen(<Coach />, { language: "pt" });
    await ask("Oi");
    await fireEvent.press(await screen.findByTestId("coach-sign-in"));
    expect(mockRouter.push).toHaveBeenCalledWith("/login");
  });

  it("sends the diagnostic headers beside the unchanged body, and the token only as Authorization", async () => {
    const fetchMock = failure(502, "provider_unavailable", "The coach is unavailable right now; try again later");
    global.fetch = fetchMock as never;
    await renderScreen(<Coach />, { language: "pt" });
    await ask("Oi");
    await screen.findByText("O Coach está indisponível no momento. Tente novamente mais tarde.");
    const post = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST")!;
    const headers = (post[1] as RequestInit).headers as Record<string, string>;
    expect(headers["x-ascend-request-id"]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(headers["x-ascend-coach-schema"]).toBe("coach.followup.v1");
    expect(headers["x-ascend-app-build"]).toMatch(/^[A-Za-z0-9._+-]{1,64}$/);
    expect(headers.authorization).toBe("Bearer test-token");
    const body = JSON.parse(String((post[1] as RequestInit).body)) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["context", "history", "request"]);
    expect(JSON.stringify(body)).not.toContain("test-token");
  });
});
