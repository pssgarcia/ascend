import { describe, expect, it } from "vitest";
import { PROMPT_VERSION, SYSTEM_PROMPT } from "../src/prompt";
import { stripRepeatedQuestion, validateCoachOutput } from "../src/semantic";

const Q = "Qual é o seu objetivo principal?";

describe("duplicate follow-up question", () => {
  it("prompt says the question lives only in followUp, and the version is bumped", () => {
    expect(SYSTEM_PROMPT).toMatch(/message must not contain or repeat the followUp question/i);
    expect(PROMPT_VERSION).toBe("2026-11-10.conversational.4");
  });

  it("strips an exact trailing question", () => {
    expect(stripRepeatedQuestion(`Seu volume está bom. ${Q}`, { question: Q })).toBe("Seu volume está bom.");
  });
  it("strips accent, case, punctuation and whitespace variants", () => {
    expect(stripRepeatedQuestion("Seu volume está bom.  QUAL E O SEU   OBJETIVO PRINCIPAL", { question: Q })).toBe("Seu volume está bom.");
    expect(stripRepeatedQuestion("Ok. Qual e o seu objetivo principal!", { question: Q })).toBe("Ok.");
  });
  it("strips on containment either way", () => {
    expect(stripRepeatedQuestion("Ok. Me diga: qual é o seu objetivo principal com o treino?", { question: Q })).toBe("Ok.");
    expect(stripRepeatedQuestion("Ok. Seu objetivo principal?", { question: "Qual é o seu objetivo principal agora?" })).toBe("Ok.");
  });
  it("leaves non-matches and null followUp untouched", () => {
    const m = "Seu volume está bom. Descanse mais?";
    expect(stripRepeatedQuestion(m, { question: Q })).toBe(m);
    expect(stripRepeatedQuestion(`Texto. ${Q}`, null)).toBe(`Texto. ${Q}`);
  });
  it("never empties the message", () => {
    expect(stripRepeatedQuestion(Q, { question: Q })).toBe(Q);
  });
});
