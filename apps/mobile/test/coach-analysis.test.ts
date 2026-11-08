import { normalizeAnalysis, type StoredCoachAnalysis } from "../src/core/coachAnalysis";

const ev = (text: string, evidenceIds: string[] = []) => ({ text, evidenceIds });
const rec = (text: string, explainsEngineRecommendation: boolean) => ({ text, explainsEngineRecommendation, evidenceIds: [] as string[] });
const many = <T,>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));

/** What a chat saved before the concise contract holds: a summary and the old, larger maxima. */
const legacy = (): StoredCoachAnalysis => ({
  summary: "LEGACY SUMMARY that repeats the message",
  insights: many(6, (i) => ev(`insight ${i}`)),
  volumeFrequency: { observations: many(8, (i) => ev(`obs ${i}`)), imbalances: many(4, (i) => `imbalance ${i}`) },
  potentialIssues: many(4, (i) => ev(`issue ${i}`)),
  recommendations: [rec("rec 0", false), rec("rec 1", true), rec("rec 2", false), rec("rec 3", false), rec("rec 4", false)],
});

describe("normalizeAnalysis", () => {
  it("reads a legacy payload (summary, 6 insights, 8 observations, 4 issues, 5 recommendations) without throwing", () => {
    const view = normalizeAnalysis(legacy(), "");
    // One recommendation line: the one that explains the engine, not just the first.
    expect(view.primary?.text).toBe("rec 1");
    // Two alerts stay visible; the other issues go behind "see analysis" instead of being dropped.
    expect(view.alerts.map((a) => a.text)).toEqual(["issue 0", "issue 1"]);
    expect(view.details.extraIssues.map((a) => a.text)).toEqual(["issue 2", "issue 3"]);
    // Every recommendation is still reachable.
    expect(view.details.otherRecs.map((r) => r.text)).toEqual(["rec 0", "rec 2", "rec 3", "rec 4"]);
    // Supporting lists are capped to the new maxima for display only.
    expect(view.details.insights).toHaveLength(3);
    expect(view.details.volume?.observations).toHaveLength(4);
    expect(view.details.volume?.imbalances).toHaveLength(3);
    expect(view.hasDetails).toBe(true);
  });

  it("never exposes the legacy summary", () => {
    expect(JSON.stringify(normalizeAnalysis(legacy(), ""))).not.toContain("LEGACY SUMMARY");
  });

  it("does not mutate what is stored", () => {
    const stored = legacy();
    const before = JSON.stringify(stored);
    normalizeAnalysis(stored, "");
    expect(JSON.stringify(stored)).toBe(before);
  });

  it("takes the first recommendation when none explains the engine", () => {
    const view = normalizeAnalysis({ insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [rec("first", false), rec("second", false)] }, "");
    expect(view.primary?.text).toBe("first");
    expect(view.details.otherRecs.map((r) => r.text)).toEqual(["second"]);
  });

  it("tolerates missing or malformed fields", () => {
    for (const raw of [undefined, null, {}, [], "x", 7, { insights: "nope", volumeFrequency: 3, potentialIssues: [null, { text: 4 }, ev("ok")], recommendations: {} }]) {
      expect(() => normalizeAnalysis(raw, "")).not.toThrow();
    }
    const empty = normalizeAnalysis(undefined, "");
    expect(empty).toEqual({ primary: null, alerts: [], details: { insights: [], volume: null, extraIssues: [], otherRecs: [] }, hasDetails: false });
    expect(normalizeAnalysis({ potentialIssues: [null, { text: 4 }, ev("ok")] }, "").alerts.map((a) => a.text)).toEqual(["ok"]);
  });

  it("has nothing behind 'see analysis' when only the visible parts exist", () => {
    const view = normalizeAnalysis({ insights: [], volumeFrequency: null, potentialIssues: [ev("careful")], recommendations: [rec("one", true)] }, "");
    expect(view.primary?.text).toBe("one");
    expect(view.alerts).toHaveLength(1);
    expect(view.hasDetails).toBe(false);
  });

  it("treats a volume block with nothing in it as absent", () => {
    const view = normalizeAnalysis({ volumeFrequency: { observations: [], imbalances: [] } }, "");
    expect(view.details.volume).toBeNull();
    expect(view.hasDetails).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Message-aware redundancy: the message wins, exact duplicates go, novel detail stays.
// ---------------------------------------------------------------------------

function deepFreeze<T>(v: T): T {
  if (v && typeof v === "object") {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

const analysis = (over: Partial<StoredCoachAnalysis> = {}): StoredCoachAnalysis => ({ insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [], ...over });
const MESSAGE = "Mire em 1,6 a 2,2 g de proteína por kg. Distribua em 3 a 5 refeições.";

describe("normalizeAnalysis against the message", () => {
  it("drops a recommendation that repeats the message, whole or as one of its sentences", () => {
    const whole = normalizeAnalysis(analysis({ recommendations: [rec(MESSAGE, false)] }), MESSAGE);
    expect(whole.primary).toBeNull();
    expect(whole.hasDetails).toBe(false);
    const sentence = normalizeAnalysis(analysis({ recommendations: [rec("Distribua em 3 a 5 refeições.", false), rec("Prefira fontes magras.", false)] }), MESSAGE);
    expect(sentence.primary?.text).toBe("Prefira fontes magras.");
    expect(sentence.details.otherRecs).toEqual([]);
  });

  it("compares after Unicode normalization, case, whitespace and terminal punctuation only", () => {
    const decomposed = "Distribua em 3 a 5 refeições"; // c + cedilla and o + tilde, combining marks
    const variants = ["  DISTRIBUA   em 3 a 5 refeições!!  ", "distribua em 3 a 5 refeições;", decomposed];
    for (const text of variants) expect(normalizeAnalysis(analysis({ insights: [ev(text)] }), MESSAGE).details.insights).toEqual([]);
    // Anything else is a different statement: other digits, a negation, extra words, a partial sentence.
    for (const text of ["Distribua em 3 a 6 refeições.", "Não distribua em 3 a 5 refeições.", "Distribua em 3 a 5 refeições pequenas.", "Distribua em 3 a 5"]) {
      expect(normalizeAnalysis(analysis({ insights: [ev(text)] }), MESSAGE).details.insights.map((i) => i.text)).toEqual([text]);
    }
  });

  it("keeps a statement that only shares evidence ids, numbers or words with the message", () => {
    const view = normalizeAnalysis(
      analysis({
        insights: [ev("Mire em 1,6 a 2,2 g de proteína por kg de peso seco.", ["w1"])],
        potentialIssues: [ev("Distribua em 3 a 5 refeições, mas o jantar ficou de fora.", ["w1"])],
        recommendations: [rec("Mire em 1,8 a 2,2 g de proteína por kg.", false)],
      }),
      MESSAGE,
    );
    expect(view.alerts).toHaveLength(1);
    expect(view.primary?.text).toBe("Mire em 1,8 a 2,2 g de proteína por kg.");
    expect(view.details.insights).toHaveLength(1);
  });

  it("removes a repeat across the secondary sections too: alerts, then recommendations, insights, observations and imbalances", () => {
    const view = normalizeAnalysis(
      analysis({
        potentialIssues: [ev("Pernas tiveram poucas séries.")],
        recommendations: [rec("Inclua mais um treino de pernas.", false), rec("pernas tiveram poucas séries", false)],
        insights: [ev("Inclua mais um treino de pernas."), ev("Peito recebeu 12 séries.")],
        volumeFrequency: { observations: [ev("Peito recebeu 12 séries!"), ev("Costas: 10 séries."), ev("Costas: 10 séries.")], imbalances: ["Peito recebeu 12 séries.", "Empurrar supera puxar.", "empurrar supera puxar"] },
      }),
      "Foque em pernas.",
    );
    expect(view.alerts.map((a) => a.text)).toEqual(["Pernas tiveram poucas séries."]);
    expect(view.primary?.text).toBe("Inclua mais um treino de pernas.");
    expect(view.details.otherRecs).toEqual([]);
    expect(view.details.insights.map((i) => i.text)).toEqual(["Peito recebeu 12 séries."]);
    expect(view.details.volume?.observations.map((i) => i.text)).toEqual(["Costas: 10 séries."]);
    expect(view.details.volume?.imbalances).toEqual(["Empurrar supera puxar."]);
  });

  it("chooses the primary recommendation after filtering, still preferring the one that explains the engine", () => {
    const messageHasEngine = normalizeAnalysis(analysis({ recommendations: [rec("O app sobe o supino para 62,5 kg.", true), rec("Mantenha a mesma faixa.", false)] }), "O app sobe o supino para 62,5 kg.");
    expect(messageHasEngine.primary?.text).toBe("Mantenha a mesma faixa.");
    const stillEngine = normalizeAnalysis(analysis({ recommendations: [rec("Outra nota.", false), rec("O app sobe o supino para 62,5 kg.", true)] }), "Resposta curta.");
    expect(stillEngine.primary?.text).toBe("O app sobe o supino para 62,5 kg.");
    expect(stillEngine.details.otherRecs.map((r) => r.text)).toEqual(["Outra nota."]);
  });

  it("has no details when nothing novel remains, and sections empty by filtering disappear", () => {
    const view = normalizeAnalysis(
      analysis({ insights: [ev("Distribua em 3 a 5 refeições.")], volumeFrequency: { observations: [ev("Mire em 1,6 a 2,2 g de proteína por kg.")], imbalances: [] }, recommendations: [rec(MESSAGE, false)] }),
      MESSAGE,
    );
    expect(view).toEqual({ primary: null, alerts: [], details: { insights: [], volume: null, extraIssues: [], otherRecs: [] }, hasDetails: false });
  });

  it("never drops a real alert for sharing evidence or numbers; a hidden duplicate loses to the alert", () => {
    const view = normalizeAnalysis(
      analysis({
        potentialIssues: [ev("Supino parado há 4 semanas em 60 kg.", ["w1", "b1"]), ev("Pernas quase sem séries.", ["w1"])],
        recommendations: [rec("Supino parado há 4 semanas em 60 kg.", false), rec("Siga o plano do app.", true)],
        insights: [ev("Supino em 60 kg desde 4 semanas atrás.", ["w1", "b1"])],
      }),
      "Seu supino não avança.",
    );
    expect(view.alerts.map((a) => a.text)).toEqual(["Supino parado há 4 semanas em 60 kg.", "Pernas quase sem séries."]);
    expect(view.primary?.text).toBe("Siga o plano do app.");
    expect(view.details.otherRecs).toEqual([]);
    expect(view.details.insights).toHaveLength(1);
  });

  it("an alert the message already shows in full is not drawn twice, but a different risk is kept", () => {
    const risk = "Dor no ombro pede cuidado com o supino.";
    const view = normalizeAnalysis(analysis({ potentialIssues: [ev(risk), ev("Volume de ombro alto.")] }), `${risk} Converse com um profissional.`);
    expect(view.alerts.map((a) => a.text)).toEqual(["Volume de ombro alto."]);
    expect(normalizeAnalysis(analysis({ potentialIssues: [ev(risk)] }), "Outra mensagem.").alerts.map((a) => a.text)).toEqual([risk]);
  });

  it("keeps legacy extra alerts in the details unless an exact visible equivalent exists", () => {
    const view = normalizeAnalysis(
      analysis({ potentialIssues: [ev("Alerta 0"), ev("Alerta 1"), ev("Alerta 2"), ev("alerta 1."), ev("Alerta 3"), ev("Resposta curta")] }),
      "Resposta curta",
    );
    expect(view.alerts.map((a) => a.text)).toEqual(["Alerta 0", "Alerta 1"]);
    expect(view.details.extraIssues.map((a) => a.text)).toEqual(["Alerta 2", "Alerta 3"]);
  });

  it("ignores a stored summary, never mutates what is stored, and tolerates anything", () => {
    const stored = deepFreeze({ ...analysis({ recommendations: [rec(MESSAGE, false), rec("Nova.", false)] }), summary: MESSAGE });
    const before = JSON.stringify(stored);
    const view = normalizeAnalysis(stored, MESSAGE);
    expect(JSON.stringify(view)).not.toContain("summary");
    expect(view.primary?.text).toBe("Nova.");
    expect(JSON.stringify(stored)).toBe(before);
    for (const raw of [undefined, null, 7, "x", [], { recommendations: "nope" }]) {
      for (const message of ["", MESSAGE, undefined as never, null as never]) expect(() => normalizeAnalysis(raw, message)).not.toThrow();
    }
  });

  it("still applies the display caps after the filtering", () => {
    const view = normalizeAnalysis(analysis({ insights: [ev("Distribua em 3 a 5 refeições."), ...many(5, (i) => ev(`Insight ${i}`))] }), MESSAGE);
    expect(view.details.insights.map((i) => i.text)).toEqual(["Insight 0", "Insight 1", "Insight 2"]);
  });
});
