import type { Recommendation } from "@ascend/domain";
import { answerText, type ChatTurn, type FollowUp, type ReplyContext } from "@ascend/tutor";
import type { ChatMessage, ReplyTo } from "./coachChats";

// Pure helpers over the stored coach conversation (no storage, no React): which question a coach message asks, how
// an answer is tied to it, and the earlier messages as the model sees them. Nothing here writes to a stored chat: old
// chats are adapted when they are drawn or sent, never rewritten.

const MAX_QUESTION = 160;
const MAX_OPTION = 40;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const optionKey = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/** A stored canonical question, held to the same rules as the model's output; anything else is no question. */
function canonical(raw: unknown): FollowUp {
  if (!isObject(raw) || typeof raw.question !== "string") return null;
  const question = raw.question.trim().slice(0, MAX_QUESTION);
  if (!question) return null;
  if (raw.kind === "open") return raw.options === null || raw.options === undefined ? { question, kind: "open", options: null } : null;
  if (raw.kind !== "closed" || !Array.isArray(raw.options)) return null;
  const options = raw.options.map((o) => (typeof o === "string" ? o.trim() : ""));
  const valid = options.length >= 2 && options.length <= 4 && options.every((o) => o && o.length <= MAX_OPTION) && new Set(options.map(optionKey)).size === options.length;
  return valid ? { question, kind: "closed", options } : null;
}

/**
 * The question a coach message asks the user, for drawing and for retrying an answer. A stored canonical `followUp`
 * (including an explicit null, "nothing to ask") wins; a message saved before it existed has only `followUps`, and its
 * first usable string becomes an OPEN question: choices are never guessed from wording, and a long one is cut for
 * display only (the stored text is untouched).
 */
export function questionForMessage(m: ChatMessage): FollowUp {
  if (!isObject(m)) return null;
  if (m.followUp !== undefined) return canonical(m.followUp);
  if (!Array.isArray(m.followUps)) return null;
  for (const q of m.followUps) {
    if (typeof q !== "string") continue;
    const question = q.trim().slice(0, MAX_QUESTION);
    if (question) return { question, kind: "open", options: null };
  }
  return null;
}

/** What the coach asked, as lines of text in its earlier turn: the canonical question, or the legacy ones as stored. */
function askedLines(m: ChatMessage): string[] {
  if (m.followUp !== undefined) return m.followUp ? [m.followUp.question] : [];
  return Array.isArray(m.followUps) ? m.followUps.filter((q): q is string => typeof q === "string" && !!q.trim()) : [];
}

/**
 * Earlier messages as the model sees them. A coach reply carries its question and its proposals with what the user did
 * with them; a user answer to a coach question is ONE turn that holds the answer and the question it answers (no extra
 * turn, no copy of the question as a user message). Failed and app-written (local) messages are left out.
 */
export function toHistory(messages: ChatMessage[], recs: Map<string, Recommendation>): ChatTurn[] {
  return messages
    .filter((m) => !m.failed && !m.local)
    .map((m): ChatTurn => {
      if (m.role === "user") return { role: "user", text: m.replyTo ? JSON.stringify({ answer: m.text, replyTo: { question: m.replyTo.question } }) : m.text };
      const parts = [m.answer ? answerText(m.answer) : m.text];
      const asked = askedLines(m);
      if (asked.length) parts.push(asked.map((q) => `- ${q}`).join("\n"));
      const proposals = (m.recommendationIds ?? []).flatMap((id) => {
        const r = recs.get(id);
        return r ? [`- ${r.title} (${r.status === "applied" ? "applied" : r.status === "rejected" ? `dismissed${r.feedback ? `: ${r.feedback}` : ""}` : r.status === "superseded" ? "replaced" : "open"})`] : [];
      });
      if (proposals.length) parts.push(`Proposals:\n${proposals.join("\n")}`);
      return { role: "coach", text: parts.join("\n\n") };
    });
}

/**
 * The association of a stored answer, rebuilt to send it again (retry). `selectedOption` comes back only when the source
 * is a closed question that still lists exactly the answered text; a free-text answer, or one whose question has left
 * the stored window, goes again as a reply to the stored question snapshot (open when the source is gone: choices are
 * never invented). Null for a message that answered nothing.
 */
export function retryReply(earlier: ChatMessage[], answer: ChatMessage): { replyTo: ReplyTo; replyContext: ReplyContext } | null {
  const replyTo = answer.replyTo;
  if (!replyTo || typeof replyTo.question !== "string" || !replyTo.question.trim()) return null;
  const source = earlier.find((m) => m.id === replyTo.messageId);
  const q = source ? questionForMessage(source) : null;
  const question = replyTo.question.trim().slice(0, MAX_QUESTION);
  const chosen = q?.kind === "closed" && q.options?.includes(answer.text) ? answer.text : undefined;
  return {
    replyTo: { messageId: replyTo.messageId, question },
    replyContext: { question, kind: q?.kind === "closed" ? "closed" : "open", ...(chosen !== undefined ? { selectedOption: chosen } : {}) },
  };
}

/**
 * How an answer is tied to the question it answers: `replyTo` is stored on the user's message (a bounded snapshot, so
 * it survives the source message falling out of the stored window); `replyContext` is sent beside the answer.
 * `selectedOption` exists only when a closed question was answered with one of its options.
 */
export function replyMetadata(messageId: string, question: NonNullable<FollowUp>, selectedOption?: string): { replyTo: ReplyTo; replyContext: ReplyContext } {
  const text = question.question.trim().slice(0, MAX_QUESTION);
  const option = question.kind === "closed" && selectedOption !== undefined ? selectedOption.trim().slice(0, MAX_OPTION) : "";
  return {
    replyTo: { messageId, question: text },
    replyContext: { question: text, kind: question.kind, ...(option ? { selectedOption: option } : {}) },
  };
}

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Display only: the question lives in its own card, so a last sentence of the message that repeats it (normalized, or
 * one containing the other) is not drawn twice. Never empties the message; the stored text is untouched.
 */
export function stripRepeatedQuestion(text: string, q: FollowUp): string {
  if (!q) return text;
  const wanted = plain(q.question);
  const parts = text.trim().split(/(?<=[.!?;\n])\s+/).filter(Boolean);
  if (!wanted || parts.length < 2) return text;
  const last = plain(parts[parts.length - 1]!);
  const [short, long] = last.length <= wanted.length ? [last, wanted] : [wanted, last];
  if (!last || short.length < 8 || !long.includes(short)) return text;
  return parts.slice(0, -1).join(" ").trim() || text;
}

/**
 * Whether a coach question still takes answers. Only the latest question is interactive: once any user message
 * follows it, it is answered. `selected` is the option chosen (via replyTo) when it is still one of the listed options.
 */
export function questionState(messages: ChatMessage[], index: number): { interactive: boolean; selected?: string } {
  const m = messages[index];
  const later = messages.slice(index + 1).filter((x) => x.role === "user");
  if (!m || !later.length) return { interactive: true };
  const q = questionForMessage(m);
  const answer = later.find((x) => x.replyTo?.messageId === m.id && q?.kind === "closed" && q.options?.includes(x.text));
  return answer ? { interactive: false, selected: answer.text } : { interactive: false };
}
