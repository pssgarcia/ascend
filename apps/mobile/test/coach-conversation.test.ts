import type { Recommendation } from "@ascend/domain";
import type { ChatMessage } from "../src/core/coachChats";
import { questionForMessage, questionState, replyMetadata, retryReply, stripRepeatedQuestion, toHistory } from "../src/core/coachConversation";

/** Freezes a value deeply: any write by the code under test throws in strict mode. */
function deepFreeze<T>(v: T): T {
  if (v && typeof v === "object") {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

const coach = (over: Partial<ChatMessage> = {}): ChatMessage => ({ id: "c", role: "coach", text: "Me diga seu objetivo.", at: 1, ...over });
const user = (over: Partial<ChatMessage> = {}): ChatMessage => ({ id: "u", role: "user", text: "Ganhar massa", at: 2, ...over });
const long = (n: number) => "a".repeat(n);

describe("questionForMessage", () => {
  it("prefers the canonical question, and an explicit null does not revive a legacy one", () => {
    const open = { question: "Como se sente?", kind: "open" as const, options: null };
    expect(questionForMessage(coach({ followUp: open, followUps: ["Old?"] }))).toEqual(open);
    expect(questionForMessage(coach({ followUp: null, followUps: ["Old?", "Older?"] }))).toBeNull();
    const closed = { question: "Qual objetivo?", kind: "closed" as const, options: ["Ganhar massa", "Manter peso"] };
    expect(questionForMessage(coach({ followUp: closed }))).toEqual(closed);
  });

  it("adapts the first valid legacy question to an open question, never inferring choices", () => {
    expect(questionForMessage(coach({ followUps: ["Quantos dias voce treina?", "Que equipamento tem?"] }))).toEqual({ question: "Quantos dias voce treina?", kind: "open", options: null });
    expect(questionForMessage(coach({ followUps: ["", "   ", "Ha dor?"] }))).toEqual({ question: "Ha dor?", kind: "open", options: null });
    // Natural-language "options" in the text stay text.
    expect(questionForMessage(coach({ followUps: ["Prefere A ou B?"] }))).toMatchObject({ kind: "open", options: null });
  });

  it("is safe on missing or malformed input", () => {
    expect(questionForMessage(coach())).toBeNull();
    expect(questionForMessage(coach({ followUps: [] }))).toBeNull();
    expect(questionForMessage(coach({ followUps: "nope" as never }))).toBeNull();
    expect(questionForMessage(coach({ followUps: [1, null, {}] as never }))).toBeNull();
    expect(questionForMessage(coach({ followUp: "x" as never }))).toBeNull();
    expect(questionForMessage(coach({ followUp: { question: "", kind: "open", options: null } }))).toBeNull();
    expect(questionForMessage(coach({ followUp: { question: "Q?", kind: "weird", options: null } as never }))).toBeNull();
    expect(questionForMessage(coach({ followUp: { question: "Q?", kind: "closed", options: null } }))).toBeNull();
    expect(questionForMessage(coach({ followUp: { question: "Q?", kind: "closed", options: ["a"] } }))).toBeNull();
    expect(questionForMessage(coach({ followUp: { question: "Q?", kind: "closed", options: ["a", "A"] } }))).toBeNull();
    expect(questionForMessage(undefined as never)).toBeNull();
  });

  it("caps a long legacy question for display only and never writes to what is stored", () => {
    const stored = deepFreeze(coach({ followUps: [long(300)] }));
    const q = questionForMessage(stored)!;
    expect(q.question).toHaveLength(160);
    expect(stored.followUps![0]).toHaveLength(300);
    // Nothing was executed or rewritten: reading again gives the same view.
    expect(questionForMessage(stored)).toEqual(q);
  });

  it("does not mutate canonical input either", () => {
    const stored = deepFreeze(coach({ followUp: { question: "  Qual objetivo?  ", kind: "closed", options: [" A ", "B"] } }));
    expect(questionForMessage(stored)).toEqual({ question: "Qual objetivo?", kind: "closed", options: ["A", "B"] });
    expect(stored.followUp!.question).toBe("  Qual objetivo?  ");
  });
});

describe("toHistory", () => {
  it("keeps an answer and its question together in ONE user turn and invents no other turn", () => {
    const turns = toHistory(
      [coach({ id: "c", followUp: { question: "Qual objetivo?", kind: "open", options: null } }), user({ replyTo: { messageId: "c", question: "Qual objetivo?" } })],
      new Map(),
    );
    expect(turns).toHaveLength(2);
    expect(turns[0]).toEqual({ role: "coach", text: "Me diga seu objetivo.\n\n- Qual objetivo?" });
    expect(JSON.parse(turns[1]!.text)).toEqual({ answer: "Ganhar massa", replyTo: { question: "Qual objetivo?" } });
    expect(turns[1]!.role).toBe("user");
  });

  it("a plain user message stays plain text", () => {
    expect(toHistory([user({ text: "Oi" })], new Map())).toEqual([{ role: "user", text: "Oi" }]);
  });

  it("a coach turn keeps its legacy questions and the status of its proposals", () => {
    const rec = (status: Recommendation["status"], feedback?: string) => ({ id: "r", title: "Swap A for B", status, ...(feedback ? { feedback } : {}) }) as unknown as Recommendation;
    const msg = coach({ followUps: ["Q1?", "Q2?"], recommendationIds: ["r"] });
    const text = (r: Recommendation) => toHistory([msg], new Map([["r", r]]))[0]!.text;
    expect(text(rec("proposed"))).toBe("Me diga seu objetivo.\n\n- Q1?\n- Q2?\n\nProposals:\n- Swap A for B (open)");
    expect(text(rec("applied"))).toContain("(applied)");
    expect(text(rec("rejected", "nao quero"))).toContain("(dismissed: nao quero)");
    expect(text(rec("superseded"))).toContain("(replaced)");
    // A proposal that no longer exists is not mentioned.
    expect(toHistory([msg], new Map())[0]!.text).toBe("Me diga seu objetivo.\n\n- Q1?\n- Q2?");
  });

  it("leaves out failed and local messages", () => {
    const turns = toHistory([user({ id: "u1", text: "A" }), coach({ id: "c1", failed: true }), user({ id: "u2", text: "B", local: true }), coach({ id: "c2", local: true, text: "L" }), user({ id: "u3", text: "C" })], new Map());
    expect(turns).toEqual([{ role: "user", text: "A" }, { role: "user", text: "C" }]);
  });

  it("does not mutate the stored messages", () => {
    const messages = deepFreeze([coach({ followUp: { question: "Q?", kind: "open", options: null } }), user({ replyTo: { messageId: "c", question: "Q?" } })]);
    expect(() => toHistory(messages, new Map())).not.toThrow();
  });
});

describe("retryReply", () => {
  const closed = coach({ id: "c", followUp: { question: "Qual objetivo?", kind: "closed", options: ["Ganhar massa", "Manter peso"] } });
  const answered = (text: string, extra: Partial<ChatMessage> = {}) => user({ text, replyTo: { messageId: "c", question: "Qual objetivo?" }, ...extra });

  it("an exact option of a closed source goes again as a selected option", () => {
    expect(retryReply([closed], answered("Ganhar massa"))).toEqual({
      replyTo: { messageId: "c", question: "Qual objetivo?" },
      replyContext: { question: "Qual objetivo?", kind: "closed", selectedOption: "Ganhar massa" },
    });
  });

  it("free text to a closed source keeps the kind and no selected option", () => {
    expect(retryReply([closed], answered("Ficar forte"))!.replyContext).toEqual({ question: "Qual objetivo?", kind: "closed" });
    expect(retryReply([closed], answered("ganhar massa"))!.replyContext).toEqual({ question: "Qual objetivo?", kind: "closed" });
  });

  it("a legacy or an open source is an open reply", () => {
    const legacy = coach({ id: "c", followUps: ["Qual objetivo?"] });
    expect(retryReply([legacy], answered("Ganhar massa"))!.replyContext).toEqual({ question: "Qual objetivo?", kind: "open" });
    const open = coach({ id: "c", followUp: { question: "Qual objetivo?", kind: "open", options: null } });
    expect(retryReply([open], answered("Ganhar massa"))!.replyContext).toEqual({ question: "Qual objetivo?", kind: "open" });
  });

  it("a pruned source keeps the snapshot as an open reply; a message that answered nothing gives none", () => {
    expect(retryReply([], answered("Ganhar massa"))).toEqual({
      replyTo: { messageId: "c", question: "Qual objetivo?" },
      replyContext: { question: "Qual objetivo?", kind: "open" },
    });
    expect(retryReply([closed], user())).toBeNull();
    expect(retryReply([closed], answered("x", { replyTo: { messageId: "c", question: "  " } }))).toBeNull();
  });
});

describe("replyMetadata", () => {
  const closed = { question: "  Qual objetivo?  ", kind: "closed" as const, options: ["Ganhar massa", "Manter peso"] };
  const open = { question: "Como se sente?", kind: "open" as const, options: null };

  it("a closed answer carries the selected option", () => {
    expect(replyMetadata("c", closed, "Ganhar massa")).toEqual({
      replyTo: { messageId: "c", question: "Qual objetivo?" },
      replyContext: { question: "Qual objetivo?", kind: "closed", selectedOption: "Ganhar massa" },
    });
  });

  it("a free-text reply, to a closed or an open question, carries none", () => {
    expect(replyMetadata("c", closed).replyContext).toEqual({ question: "Qual objetivo?", kind: "closed" });
    expect(replyMetadata("c", open).replyContext).toEqual({ question: "Como se sente?", kind: "open" });
    // An option can only be selected on a closed question.
    expect(replyMetadata("c", open, "x").replyContext).toEqual({ question: "Como se sente?", kind: "open" });
  });

  it("keeps the question snapshot within 160 characters", () => {
    const m = replyMetadata("c", { question: long(200), kind: "open", options: null });
    expect(m.replyTo.question).toHaveLength(160);
    expect(m.replyContext.question).toHaveLength(160);
  });
});

describe("stripRepeatedQuestion (display)", () => {
  const q = { question: "Qual é o seu objetivo principal?", kind: "open" as const, options: null };
  it("removes a trailing sentence that repeats the question, tolerant of accents, case and punctuation", () => {
    expect(stripRepeatedQuestion("Volume ok. Qual é o seu objetivo principal?", q)).toBe("Volume ok.");
    expect(stripRepeatedQuestion("Volume ok. QUAL E O SEU OBJETIVO PRINCIPAL", q)).toBe("Volume ok.");
    expect(stripRepeatedQuestion("Volume ok. Me diga qual é o seu objetivo principal agora?", q)).toBe("Volume ok.");
  });
  it("leaves other text, a null question and an otherwise empty message alone", () => {
    expect(stripRepeatedQuestion("Volume ok. Descansa?", q)).toBe("Volume ok. Descansa?");
    expect(stripRepeatedQuestion("Volume ok. Qual é o seu objetivo principal?", null)).toBe("Volume ok. Qual é o seu objetivo principal?");
    expect(stripRepeatedQuestion("Qual é o seu objetivo principal?", q)).toBe("Qual é o seu objetivo principal?");
  });
});

describe("questionState", () => {
  const closed = { question: "Qual objetivo?", kind: "closed" as const, options: ["Ganhar massa", "Manter peso"] };
  it("the latest coach message is interactive", () => {
    const msgs = [user({ id: "u0" }), coach({ id: "c1", followUp: closed })];
    expect(questionState(msgs, 1)).toEqual({ interactive: true });
  });
  it("answered with replyTo: not interactive, selected option reported", () => {
    const msgs = [coach({ id: "c1", followUp: closed }), user({ id: "u1", text: "Manter peso", replyTo: { messageId: "c1", question: closed.question } })];
    expect(questionState(msgs, 0)).toEqual({ interactive: false, selected: "Manter peso" });
  });
  it("any later user message disables it, without a selection", () => {
    const msgs = [coach({ id: "c1", followUp: closed }), user({ id: "u1", text: "outra coisa" })];
    expect(questionState(msgs, 0)).toEqual({ interactive: false });
  });
  it("legacy chats (followUps, no replyTo) work", () => {
    const msgs = [coach({ id: "c1", followUps: ["Old?"] }), user({ id: "u1" })];
    expect(questionState(msgs, 0)).toEqual({ interactive: false });
    expect(questionState([coach({ id: "c1", followUps: ["Old?"] })], 0)).toEqual({ interactive: true });
  });
});
