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
    const view = normalizeAnalysis(legacy());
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
    expect(JSON.stringify(normalizeAnalysis(legacy()))).not.toContain("LEGACY SUMMARY");
  });

  it("does not mutate what is stored", () => {
    const stored = legacy();
    const before = JSON.stringify(stored);
    normalizeAnalysis(stored);
    expect(JSON.stringify(stored)).toBe(before);
  });

  it("takes the first recommendation when none explains the engine", () => {
    const view = normalizeAnalysis({ insights: [], volumeFrequency: null, potentialIssues: [], recommendations: [rec("first", false), rec("second", false)] });
    expect(view.primary?.text).toBe("first");
    expect(view.details.otherRecs.map((r) => r.text)).toEqual(["second"]);
  });

  it("tolerates missing or malformed fields", () => {
    for (const raw of [undefined, null, {}, [], "x", 7, { insights: "nope", volumeFrequency: 3, potentialIssues: [null, { text: 4 }, ev("ok")], recommendations: {} }]) {
      expect(() => normalizeAnalysis(raw)).not.toThrow();
    }
    const empty = normalizeAnalysis(undefined);
    expect(empty).toEqual({ primary: null, alerts: [], details: { insights: [], volume: null, extraIssues: [], otherRecs: [] }, hasDetails: false });
    expect(normalizeAnalysis({ potentialIssues: [null, { text: 4 }, ev("ok")] }).alerts.map((a) => a.text)).toEqual(["ok"]);
  });

  it("has nothing behind 'see analysis' when only the visible parts exist", () => {
    const view = normalizeAnalysis({ insights: [], volumeFrequency: null, potentialIssues: [ev("careful")], recommendations: [rec("one", true)] });
    expect(view.primary?.text).toBe("one");
    expect(view.alerts).toHaveLength(1);
    expect(view.hasDetails).toBe(false);
  });

  it("treats a volume block with nothing in it as absent", () => {
    const view = normalizeAnalysis({ volumeFrequency: { observations: [], imbalances: [] } });
    expect(view.details.volume).toBeNull();
    expect(view.hasDetails).toBe(false);
  });
});
