import type { FollowUp } from "@ascend/tutor";
import type { StoredCoachAnalysis } from "./coachAnalysis";
import type { KvStore } from "./kvStore";

// Coach conversations, kept on this device only (not synced; the recommendations they point to are). The text
// is the user's own and the coach's replies; proposals are stored as Recommendation records and referenced by id.

/** The coach question a user message answers: a snapshot, so it still reads well if the source message is gone. */
export interface ReplyTo {
  messageId: string;
  question: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "coach";
  text: string;
  at: number;
  /** Recommendations shown under a coach message. */
  recommendationIds?: string[];
  /** The one question the coach asks back: open, or closed with quick answers. `null` = nothing to ask; absent on older chats. */
  followUp?: FollowUp;
  /** Older chats: the questions the coach asked back. Kept as stored and shown only through the adapter (an open question). */
  followUps?: string[];
  /** On a user message: the coach question it answers. */
  replyTo?: ReplyTo;
  /** What the coach saw in the data (Contract A); display only. Older chats also hold a `summary` that is kept but never drawn. */
  analysis?: StoredCoachAnalysis;
  /** Exercise swaps the compatibility checks discarded. */
  discarded?: number;
  /** A failed request: the text is the error to show, and the question can be sent again. */
  failed?: boolean;
  /** Written by the app (rule-based check, open suggestions), not by the AI; never sent to the model. */
  local?: boolean;
}

export interface CoachChat {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

const KEY = "coach-chats.v1";
const MAX_CHATS = 30;
const MAX_MESSAGES = 200;

export function createCoachChats(kv: KvStore) {
  const read = (): CoachChat[] => {
    try {
      const raw = kv.get(KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? (parsed as CoachChat[]) : [];
    } catch {
      return [];
    }
  };
  const write = (chats: CoachChat[]) => {
    try {
      kv.set(KEY, JSON.stringify(chats));
    } catch {
      // A full or unavailable store loses chat history, never training data.
    }
  };
  return {
    /** Most recent first. */
    list(): CoachChat[] {
      return read().sort((a, b) => b.updatedAt - a.updatedAt);
    },
    get(id: string): CoachChat | undefined {
      return read().find((c) => c.id === id);
    },
    save(chat: CoachChat): void {
      const next = { ...chat, messages: chat.messages.slice(-MAX_MESSAGES) };
      const others = read().filter((c) => c.id !== chat.id);
      write([next, ...others].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CHATS));
    },
    remove(id: string): void {
      write(read().filter((c) => c.id !== id));
    },
    clear(): void {
      write([]);
    },
  };
}

export type CoachChats = ReturnType<typeof createCoachChats>;

/** Chat title: the first question, on one line. */
export function chatTitle(firstQuestion: string): string {
  const line = firstQuestion.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 57)}…` : line;
}
