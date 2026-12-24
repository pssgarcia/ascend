import { LEGACY_MESSAGE_MAX, type AnswerBody } from "./contracts";

// The structured answer as plain text: what the next question carries as history, what an answer looks like where only text
// fits, and what installed apps from before it draw.

export function answerLines(a: AnswerBody): string[] {
  return [
    ...(a.caution ? [a.caution] : []),
    a.conclusion,
    ...a.items.map((i) => `- ${i.title}: ${i.value}${i.reason ? `. ${i.reason}` : ""}${i.period ? `. ${i.period}` : ""}`),
    ...(a.nextStep ? [a.nextStep] : []),
  ];
}

export const answerText = (a: AnswerBody): string => answerLines(a).join("\n");

/** The same text within the limit of installed apps: list lines are left out from the end, never cut in the middle. */
export function answerMessage(a: AnswerBody, max: number = LEGACY_MESSAGE_MAX): string {
  for (let n = a.items.length; n >= 0; n--) {
    const text = answerText({ ...a, items: a.items.slice(0, n) });
    if (text.length <= max) return text;
  }
  return [a.caution, a.conclusion].filter(Boolean).join("\n").slice(0, max);
}
