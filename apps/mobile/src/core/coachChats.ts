import type { FollowUp, GenerationErrorCategory, GenerationStatus } from "@ascend/tutor";
import type { StoredCoachAnalysis } from "./coachAnalysis";
import type { KvStore } from "./kvStore";

// Coach conversations, kept on this device only (not synced; the recommendations they point to are). The text
// is the user's own and the coach's replies; proposals are stored as Recommendation records and referenced by id.
//
// The store is the single source of truth the screens subscribe to. Every write goes through `commit`: it reads the
// LATEST stored chats, applies a pure change, writes, reads back and only then tells subscribers, so a write is never
// built from a stale snapshot, a duplicate id is a no-op, and a failed write is reported instead of looking saved.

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

/** What a background send needs again if it has to be replayed: the exact input of the submission (health data: local only). */
export interface SubmissionSnapshot {
  request: string;
  context: unknown;
  history?: Array<{ role: "user" | "coach"; text: string }>;
  replyContext?: { question: string; kind: "open" | "closed"; selectedOption?: string };
}

/**
 * The local record of ONE logical send to the coach (chat + user message) and of its current server attempt. It lives inside
 * its chat, so the user message and the intent are saved by one write and pruned together.
 */
export interface LocalGenerationIntent {
  chatId: string;
  userMessageId: string;
  /** Whose send this is (the signed-in account); another account's jobs are never processed or shown. */
  ownerScope: string;
  generationId?: string;
  /** `submitting`: sent (or about to be) without a server id yet. Otherwise the last known server status. */
  status: "submitting" | GenerationStatus;
  operation: { kind: "create" } | { kind: "retry"; retryOfGenerationId: string };
  createdAt: string;
  /** Present until the server id is saved; replayed unchanged if the answer to the send never arrived. */
  submissionSnapshot?: SubmissionSnapshot;
  assistantMessageId?: string;
  swapRecommendationId?: string;
  acknowledged?: boolean;
  /**
   * Where the intent ended up, once it did: `delivered` (the answer is in the chat; kept until acknowledged), `failed` (the
   * server failed it; waits for a manual retry), or a local end (`submission_expired`, `delivery_expired`, `rejected`).
   */
  terminal?: "delivered" | "failed" | "submission_expired" | "delivery_expired" | "rejected";
  /** The failure shown in the chat for the current attempt (a coach message with `failed`), replaced when a retry answers. */
  failedMessageId?: string;
  errorCategory?: GenerationErrorCategory;
}

export interface CoachChat {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
  /** Background sends of this conversation (absent on chats from before them). */
  generations?: LocalGenerationIntent[];
}

const KEY = "coach-chats.v1";
const TOMBSTONES_KEY = "coach-chat-tombstones.v1";
const OPEN_KEY = "coach-open-chat.v1";
/** A conversation left while its answer was on the way is reopened for this long. */
const OPEN_MS = 7 * 24 * 3_600_000;
const MAX_CHATS = 30;
const MAX_MESSAGES = 200;
/** A deleted chat stays deleted for as long as the server remembers its sends (30 days). */
const TOMBSTONE_MS = 30 * 24 * 3_600_000;

/** An intent that still needs the app to do something for it (submit, poll, deliver or acknowledge). */
export const intentIsActive = (g: LocalGenerationIntent): boolean => g.terminal === undefined || (g.terminal === "delivered" && g.acknowledged !== true);
/** An intent whose answer is still being produced (the chat shows the typing indicator). */
export const intentIsWorking = (g: LocalGenerationIntent): boolean => g.terminal === undefined;

export type CommitResult<T> = { ok: true; value: T } | { ok: false; reason: "storage" | "missing" | "capacity" | "tombstoned" };

export function createCoachChats(kv: KvStore, opts: { now?: () => number } = {}) {
  const now = opts.now ?? Date.now;
  const listeners = new Set<() => void>();

  const read = (): CoachChat[] => {
    try {
      const raw = kv.get(KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? (parsed as CoachChat[]) : [];
    } catch {
      return [];
    }
  };
  /** Writes and reads back: true only when what is stored is what was meant to be. */
  const write = (chats: CoachChat[]): boolean => {
    const text = JSON.stringify(chats);
    try {
      kv.set(KEY, text);
      return kv.get(KEY) === text;
    } catch {
      // A full or unavailable store loses chat history, never training data.
      return false;
    }
  };
  const notify = () => {
    for (const l of [...listeners]) {
      try {
        l();
      } catch {
        // a broken subscriber never blocks the others
      }
    }
  };

  const readTombstones = (): Record<string, number> => {
    try {
      const parsed = JSON.parse(kv.get(TOMBSTONES_KEY) ?? "{}") as Record<string, number>;
      const t = now();
      return Object.fromEntries(Object.entries(parsed).filter(([, at]) => typeof at === "number" && t - at < TOMBSTONE_MS));
    } catch {
      return {};
    }
  };
  const writeTombstones = (t: Record<string, number>) => {
    try {
      kv.set(TOMBSTONES_KEY, JSON.stringify(t));
    } catch {
      // best effort: a lost tombstone only means a very late answer could reach a deleted chat's id, which no longer exists
    }
  };

  /** Keeps the newest chats and messages, but never drops a chat or a user message an active send still points at. */
  const prune = (chats: CoachChat[]): CoachChat[] => {
    const sorted = [...chats].sort((a, b) => b.updatedAt - a.updatedAt);
    const protectedChat = (c: CoachChat) => (c.generations ?? []).some(intentIsActive);
    const keep = new Set<string>();
    let normal = 0;
    for (const c of sorted) {
      if (protectedChat(c)) keep.add(c.id);
      else if (normal < MAX_CHATS) {
        keep.add(c.id);
        normal += 1;
      }
    }
    return sorted
      .filter((c) => keep.has(c.id))
      // A finished send whose user message is gone (the question was resent as a new one) has nothing left to point at.
      .map((c) => (c.generations?.length ? { ...c, generations: c.generations.filter((g) => intentIsActive(g) || c.messages.some((m) => m.id === g.userMessageId)) } : c))
      .map((c) => {
        if (c.messages.length <= MAX_MESSAGES) return c;
        const anchors = new Set((c.generations ?? []).filter(intentIsActive).flatMap((g) => [g.userMessageId, ...(g.failedMessageId ? [g.failedMessageId] : [])]));
        return { ...c, messages: c.messages.filter((m, i) => i >= c.messages.length - MAX_MESSAGES || anchors.has(m.id)) };
      });
  };

  /**
   * The one write path. `change` receives the latest chats and returns the new list plus a value, or a refusal reason; nothing
   * is written for a refusal. Subscribers hear about a change only after it is stored and read back.
   */
  function commit<T>(change: (chats: CoachChat[]) => { chats: CoachChat[]; value: T } | { refuse: "missing" | "capacity" | "tombstoned" }): CommitResult<T> {
    const out = change(read());
    if ("refuse" in out) return { ok: false, reason: out.refuse };
    if (!write(prune(out.chats))) return { ok: false, reason: "storage" };
    notify();
    return { ok: true, value: out.value };
  }

  const withChat = (chats: CoachChat[], id: string, f: (c: CoachChat) => CoachChat): CoachChat[] => chats.map((c) => (c.id === id ? f(c) : c));
  const mergeById = (existing: ChatMessage[], added: ChatMessage[]): ChatMessage[] => {
    const have = new Set(existing.map((m) => m.id));
    return [...existing, ...added.filter((m) => !have.has(m.id))];
  };
  const upsertIntent = (list: LocalGenerationIntent[] | undefined, intent: LocalGenerationIntent): LocalGenerationIntent[] => [
    ...(list ?? []).filter((g) => g.userMessageId !== intent.userMessageId),
    intent,
  ];

  return {
    /** Most recent first. */
    list(): CoachChat[] {
      return read().sort((a, b) => b.updatedAt - a.updatedAt);
    },
    get(id: string): CoachChat | undefined {
      return read().find((c) => c.id === id);
    },
    /** Replaces a whole conversation (used by tests and migrations); the screens use the merge operations below. */
    save(chat: CoachChat): void {
      commit((chats) => ({ chats: [{ ...chat, messages: chat.messages.slice(-MAX_MESSAGES) }, ...chats.filter((c) => c.id !== chat.id)], value: undefined }));
    },
    remove(id: string): void {
      // A late answer for this chat is dropped, never used to bring it back.
      writeTombstones({ ...readTombstones(), [id]: now() });
      commit((chats) => ({ chats: chats.filter((c) => c.id !== id), value: undefined }));
    },
    clear(): void {
      writeTombstones({});
      commit(() => ({ chats: [], value: undefined }));
    },
    isTombstoned(id: string): boolean {
      return id in readTombstones();
    },

    /** Listens for committed changes (this tab's, and on the web other tabs' via storage events). Returns the unsubscribe. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Tells subscribers the stored value may have changed from outside (another tab). */
    refresh(): void {
      notify();
    },
    commit,

    /**
     * Adds messages to a conversation, by id: a message already there is left as it is. With `create` the conversation is made
     * on the first message; without it a conversation that is gone (deleted while waiting) stays gone. `intent` is saved by
     * the same write.
     */
    append(chatId: string, added: ChatMessage[], options: { create?: { title: string }; intent?: LocalGenerationIntent } = {}): CommitResult<CoachChat> {
      return commit<CoachChat>((chats) => {
        const at = now();
        let found = chats.find((c) => c.id === chatId);
        if (!found) {
          if (!options.create) return { refuse: "missing" };
          if (id_in(readTombstones(), chatId)) return { refuse: "tombstoned" };
          // Every slot is held by a conversation with a send in flight: refuse instead of dropping work silently.
          if (chats.length >= MAX_CHATS && chats.every((c) => (c.generations ?? []).some(intentIsActive))) return { refuse: "capacity" };
          found = { id: chatId, title: options.create.title, createdAt: at, updatedAt: at, messages: [] };
          chats = [found, ...chats];
        }
        const next = { ...found, updatedAt: at, messages: mergeById(found.messages, added), ...(options.intent ? { generations: upsertIntent(found.generations, options.intent) } : {}) };
        return { chats: withChat(chats, chatId, () => next), value: next };
      });
    },

    /** Changes one background send of a conversation. Refused (missing) when the conversation or the send is gone. */
    updateIntent(chatId: string, userMessageId: string, change: (g: LocalGenerationIntent) => LocalGenerationIntent): CommitResult<LocalGenerationIntent> {
      return commit<LocalGenerationIntent>((chats) => {
        const chat = chats.find((c) => c.id === chatId);
        const current = chat?.generations?.find((g) => g.userMessageId === userMessageId);
        if (!chat || !current) return { refuse: "missing" };
        const next = change(current);
        return { chats: withChat(chats, chatId, (c) => ({ ...c, generations: upsertIntent(c.generations, next) })), value: next };
      });
    },

    /** Removes messages by id (a failed question being asked again). A conversation that is gone stays gone. */
    removeMessages(chatId: string, ids: string[]): CommitResult<void> {
      return commit<void>((chats) => {
        if (!chats.some((c) => c.id === chatId)) return { refuse: "missing" };
        return { chats: withChat(chats, chatId, (c) => ({ ...c, messages: c.messages.filter((m) => !ids.includes(m.id)) })), value: undefined };
      });
    },

    /** Removes a finished send from its conversation (nothing else changes). */
    dropIntent(chatId: string, userMessageId: string): CommitResult<void> {
      return commit((chats) => {
        if (!chats.some((c) => c.id === chatId)) return { refuse: "missing" };
        return { chats: withChat(chats, chatId, (c) => ({ ...c, generations: (c.generations ?? []).filter((g) => g.userMessageId !== userMessageId) })), value: undefined };
      });
    },

    /**
     * Puts the answer to a send into its conversation, right after the user message, exactly once: a message with that id that
     * is already there (and not a failure) is kept as it is; a failure message named in `replaceId` is replaced in place.
     * Refused (missing) when the conversation or the user message is gone, and for a deleted conversation.
     */
    deliver(chatId: string, userMessageId: string, message: ChatMessage, options: { replaceId?: string; intent?: (g: LocalGenerationIntent | undefined) => LocalGenerationIntent | undefined } = {}): CommitResult<{ added: boolean }> {
      return commit<{ added: boolean }>((chats) => {
        const chat = chats.find((c) => c.id === chatId);
        if (!chat) return { refuse: "missing" };
        const anchor = chat.messages.findIndex((m) => m.id === userMessageId && m.role === "user");
        if (anchor < 0) return { refuse: "missing" };
        const current = chat.messages.find((m) => m.id === message.id);
        let messages = chat.messages;
        let added = false;
        if (current && !current.failed) {
          // A coach answer is never overwritten.
        } else if (current) {
          messages = chat.messages.map((m) => (m.id === message.id ? message : m));
          added = true;
        } else if (options.replaceId && chat.messages.some((m) => m.id === options.replaceId)) {
          messages = chat.messages.map((m) => (m.id === options.replaceId ? message : m));
          added = true;
        } else {
          messages = [...chat.messages.slice(0, anchor + 1), message, ...chat.messages.slice(anchor + 1)];
          added = true;
        }
        const cur = chat.generations?.find((g) => g.userMessageId === userMessageId);
        const intent = options.intent ? options.intent(cur) : cur;
        const next: CoachChat = { ...chat, updatedAt: now(), messages, ...(intent ? { generations: upsertIntent(chat.generations, intent) } : {}) };
        return { chats: withChat(chats, chatId, () => next), value: { added } };
      });
    },

    /** The screen was left while this conversation's answer was still being produced: reopen it next time. */
    rememberOpen(chatId: string): void {
      try {
        kv.set(OPEN_KEY, JSON.stringify({ chatId, at: now() }));
      } catch {
        // best effort
      }
    },
    /** The conversation to reopen (once), if one was remembered and still exists. */
    recallOpen(): string | undefined {
      try {
        const raw = JSON.parse(kv.get(OPEN_KEY) ?? "null") as { chatId?: string; at?: number } | null;
        kv.set(OPEN_KEY, "null");
        if (!raw?.chatId || typeof raw.at !== "number" || now() - raw.at > OPEN_MS) return undefined;
        return read().some((c) => c.id === raw.chatId) ? raw.chatId : undefined;
      } catch {
        return undefined;
      }
    },

    /** Every send, in every conversation, that still needs the app to do something. */
    activeIntents(): LocalGenerationIntent[] {
      return read().flatMap((c) => (c.generations ?? []).filter(intentIsActive));
    },
    /** All sends of a conversation (finished ones included). */
    intentsOf(chatId: string): LocalGenerationIntent[] {
      return read().find((c) => c.id === chatId)?.generations ?? [];
    },
    /** Whether a new conversation can be started (a slot is free or can be reclaimed). */
    hasRoom(): boolean {
      const chats = read();
      return chats.length < MAX_CHATS || chats.some((c) => !(c.generations ?? []).some(intentIsActive));
    },
  };
}

const id_in = (record: Record<string, number>, id: string) => id in record;

export type CoachChats = ReturnType<typeof createCoachChats>;

/** Chat title: the first question, on one line. */
export function chatTitle(firstQuestion: string): string {
  const line = firstQuestion.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 57)}…` : line;
}
