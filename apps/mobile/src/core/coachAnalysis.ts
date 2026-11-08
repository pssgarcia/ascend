import type { CoachAnalysis } from "@ascend/tutor";

// What the coach chat shows of an analysis. The model's output is now short and has no `summary`, but chats saved on
// this phone before that change still hold one (and the older, larger maxima). Nothing stored is rewritten or deleted:
// this runs when a message is drawn and only decides what is visible. The message wins: a line that repeats it, or
// another line already shown, is not drawn twice (exact text after normalization only: never ids, numbers or similarity).

export type Evidenced = CoachAnalysis["insights"][number];
export type Rec = CoachAnalysis["recommendations"][number];

/** An analysis as stored: the current shape, plus the `summary` that older replies carry and that is never drawn. */
export type StoredCoachAnalysis = CoachAnalysis & { summary?: string };

export interface CoachView {
  /** The one recommendation line shown without expanding: the one that explains the engine, else the first. */
  primary: Rec | null;
  /** Points of attention: always visible (at most two). */
  alerts: Evidenced[];
  /** Behind "See analysis". */
  details: { insights: Evidenced[]; volume: CoachAnalysis["volumeFrequency"]; extraIssues: Evidenced[]; otherRecs: Rec[] };
  hasDetails: boolean;
}

/** Display maxima: the current schema's. Older, longer lists are cut for display only; the stored copy keeps them. */
const MAX_ALERTS = 2;
const MAX_INSIGHTS = 3;
const MAX_OBSERVATIONS = 4;
const MAX_IMBALANCES = 3;

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function evidenced(v: unknown): Evidenced[] {
  return asArray(v).flatMap((x) => {
    if (!isObject(x) || typeof x.text !== "string" || !x.text.trim()) return [];
    return [{ text: x.text, evidenceIds: asArray(x.evidenceIds).filter((id): id is string => typeof id === "string") }];
  });
}

function recommendations(v: unknown): Rec[] {
  return asArray(v).flatMap((x) => {
    if (!isObject(x) || typeof x.text !== "string" || !x.text.trim()) return [];
    return [{ text: x.text, explainsEngineRecommendation: x.explainsEngineRecommendation === true, evidenceIds: asArray(x.evidenceIds).filter((id): id is string => typeof id === "string") }];
  });
}

/** The text two lines must share to be "the same": Unicode-normalized, lower case, collapsed spaces, no final punctuation. */
const textKey = (s: string) => s.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ").replace(/[.!?;:]+$/u, "").trim();

/** Keeps the first of each text not in `seen`, and adds what it keeps to `seen`. Order is preserved. */
function fresh<T>(items: T[], text: (x: T) => string, seen: Set<string>): T[] {
  return items.filter((x) => {
    const key = textKey(text(x));
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Defensive and pure: any stored value, old or new, malformed or missing, gives a view; `summary` is ignored.
 * `message` is what the chat already shows as the conclusion. Precedence, first to last: the message, the points of
 * attention (alerts), the recommendation lines, what the data shows, volume observations, imbalances. A later line that
 * repeats an earlier one is left out; a real alert is never dropped for sharing evidence ids or numbers, only when the
 * message or an earlier alert already shows its exact text.
 */
export function normalizeAnalysis(raw: unknown, message: string): CoachView {
  const a = isObject(raw) ? raw : {};
  const text = typeof message === "string" ? message : "";
  const seen = new Set<string>();
  // The message in full and each of its sentences.
  for (const s of [text, ...text.split(/(?<=[.!?])\s+/)]) {
    const key = textKey(s);
    if (key) seen.add(key);
  }

  // Alerts first; the issues beyond the visible ones stay in the details (legacy replies hold more than two).
  const issues = fresh(evidenced(a.potentialIssues), (x) => x.text, seen);
  const alerts = issues.slice(0, MAX_ALERTS);
  const extraIssues = issues.slice(MAX_ALERTS);

  // The primary line is chosen after the filtering, still preferring the one that explains the engine.
  const recs = fresh(recommendations(a.recommendations), (x) => x.text, seen);
  const primaryIndex = Math.max(0, recs.findIndex((r) => r.explainsEngineRecommendation));
  const primary = recs[primaryIndex] ?? null;

  const vf = isObject(a.volumeFrequency) ? a.volumeFrequency : null;
  const insights = fresh(evidenced(a.insights), (x) => x.text, seen).slice(0, MAX_INSIGHTS);
  const observations = vf ? fresh(evidenced(vf.observations), (x) => x.text, seen).slice(0, MAX_OBSERVATIONS) : [];
  const imbalances = vf ? fresh(asArray(vf.imbalances).filter((x): x is string => typeof x === "string" && !!x.trim()), (x) => x, seen).slice(0, MAX_IMBALANCES) : [];
  const volume = observations.length || imbalances.length ? { observations, imbalances } : null;

  const details = { insights, volume, extraIssues, otherRecs: recs.filter((_, i) => i !== primaryIndex) };
  return { primary, alerts, details, hasDetails: !!(details.insights.length || details.volume || details.extraIssues.length || details.otherRecs.length) };
}
