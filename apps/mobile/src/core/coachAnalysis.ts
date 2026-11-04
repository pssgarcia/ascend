import type { CoachAnalysis } from "@ascend/tutor";

// What the coach chat shows of an analysis. The model's output is now short and has no `summary`, but chats saved on
// this phone before that change still hold one (and the older, larger maxima). Nothing stored is rewritten or deleted:
// this runs when a message is drawn and only decides what is visible.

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

/** Defensive and pure: any stored value, old or new, malformed or missing, gives a view; `summary` is ignored. */
export function normalizeAnalysis(raw: unknown): CoachView {
  const a = isObject(raw) ? raw : {};
  const issues = evidenced(a.potentialIssues);
  const recs = recommendations(a.recommendations);
  const primaryIndex = Math.max(0, recs.findIndex((r) => r.explainsEngineRecommendation));
  const primary = recs[primaryIndex] ?? null;

  const vf = isObject(a.volumeFrequency) ? a.volumeFrequency : null;
  const observations = vf ? evidenced(vf.observations).slice(0, MAX_OBSERVATIONS) : [];
  const imbalances = vf ? asArray(vf.imbalances).filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, MAX_IMBALANCES) : [];
  const volume = observations.length || imbalances.length ? { observations, imbalances } : null;

  const details = {
    insights: evidenced(a.insights).slice(0, MAX_INSIGHTS),
    volume,
    extraIssues: issues.slice(MAX_ALERTS),
    otherRecs: recs.filter((_, i) => i !== primaryIndex),
  };
  return { primary, alerts: issues.slice(0, MAX_ALERTS), details, hasDetails: !!(details.insights.length || details.volume || details.extraIssues.length || details.otherRecs.length) };
}
