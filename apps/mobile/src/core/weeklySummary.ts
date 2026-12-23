import { currentWeek, lastFullWeek, type CompletedWorkout } from "@ascend/domain";
import { weeklyFacts, WeeklySummaryAnswerSchema, type WeekReading, type WeeklyFacts, type WeeklySummaryAnswer } from "@ascend/tutor";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useApp, useData } from "./AppProvider";
import { supabase } from "./cloud";
import { cloudKv, useCloud } from "./CloudProvider";
import { useEntitlement } from "./EntitlementProvider";

// The app's side of the weekly summary (docs/specs/pro.md 2.3). The numbers are computed here, so they show at once and
// offline; the server computes them again from the cloud, asks the model and stores both, once per week.

/** `unreachable`: no connection, or the week's workouts are not in the cloud yet. Neither uses up a try. */
type Asked = WeeklySummaryAnswer | "plan_required" | "unreachable" | "error";

const POLL_MS = 3000;
/** The server gives up on a generation after 90 s. */
const POLL_LIMIT = 30;

async function ask(endpoint: string, retry: boolean, workouts: number): Promise<Asked> {
  try {
    const { data } = await supabase().auth.getSession();
    if (!data.session) return "error";
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${data.session.access_token}` },
      body: JSON.stringify({ retry, workouts }),
    });
    if (res.status === 403) return "plan_required";
    if (res.status === 409) return "unreachable";
    if (!res.ok) return "error";
    const parsed = WeeklySummaryAnswerSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : "error";
  } catch {
    return "unreachable";
  }
}

export type ReadingState = { kind: "writing" } | { kind: "ready"; reading: WeekReading } | { kind: "failed"; canRetry: boolean; unreachable?: boolean } | { kind: "locked" };

export interface WeekView {
  facts: WeeklyFacts;
  state: ReadingState | { kind: "in_progress" };
  retry: () => void;
}

/** Last week for the person who opened the summary, or the week in progress for someone whose first full week is not over. */
export function useWeek(): WeekView | undefined {
  const { profile, settings } = useApp();
  const { userId, syncNow } = useCloud();
  const { entitlement } = useEntitlement();
  const { data: local } = useData(async (rt) => {
    const now = Date.now();
    const all = (await rt.app.history.list()).filter((w) => !w.deleted);
    const last = lastFullWeek(now);
    const inProgress = !all.some((w) => w.endedAt < last.to);
    return { inProgress, facts: weeklyFacts(all, inProgress ? currentWeek(now) : last, profile) };
  }, [profile]);

  const pro = !!entitlement?.features.weeklySummary;
  const [state, setState] = useState<ReadingState>();
  const [stored, setStored] = useState<WeeklyFacts>();
  /** The latest request: only its answer counts, and none after the screen closes. */
  const request = useRef(0);
  useEffect(() => () => void request.current++, []);

  const expected = local && !local.inProgress ? local.facts.workouts : 0;
  const endpoint = settings.get().coachUrl.replace(/\/tutor\/?$/, "/summary");
  const run = useCallback(
    async (retry: boolean) => {
      const mine = ++request.current;
      // Someone back on Free still reads a summary written while they were Pro: ask quietly.
      setState({ kind: pro ? "writing" : "locked" });
      if (pro) await syncNow();
      let answer = await ask(endpoint, retry, expected);
      for (let i = 0; i < POLL_LIMIT && request.current === mine && typeof answer === "object" && answer.status === "generating"; i++) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        answer = await ask(endpoint, false, expected);
      }
      if (request.current !== mine) return;
      if (typeof answer === "object" && answer.status === "ready" && answer.reading) {
        setStored(answer.facts ?? undefined);
        setState({ kind: "ready", reading: answer.reading });
      } else if (!pro || answer === "plan_required") setState({ kind: "locked" });
      else if (typeof answer === "object") setState({ kind: "failed", canRetry: answer.status !== "failed" || answer.can_retry });
      else setState({ kind: "failed", canRetry: true, unreachable: answer === "unreachable" });
    },
    [pro, syncNow, endpoint, expected],
  );

  // Once per opening, and again when the plan changes (the trial can start from the locked slide). `run` changes with every
  // sync, which must not ask again.
  const latest = useRef(run);
  latest.current = run;
  const wanted = !!userId && !!entitlement && expected > 0;
  useEffect(() => {
    if (wanted) void latest.current(false);
  }, [wanted, pro]);

  if (!local) return undefined;
  if (local.inProgress) return { facts: local.facts, state: { kind: "in_progress" }, retry: () => undefined };
  // A failure the server recorded needs an explicit retry; anything else is simply asked again.
  return { facts: stored ?? local.facts, state: state ?? { kind: pro ? "writing" : "locked" }, retry: () => void run(state?.kind === "failed" && !state.unreachable) };
}

// Which week this person already opened on this device: the Home card is for a summary they have not seen.
const openedKey = (userId: string) => `week-opened:${userId}`;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** Whether last week has a summary not opened yet on this device. */
export function useNewWeek(workouts: readonly CompletedWorkout[] | undefined): { isNew: boolean; markOpened: () => void } {
  const { userId } = useCloud();
  const { entitlement } = useEntitlement();
  const opened = useSyncExternalStore(subscribe, () => (userId ? cloudKv.get(openedKey(userId)) : null), () => null);
  const week = lastFullWeek(Date.now());
  const markOpened = useCallback(() => {
    if (!userId) return;
    cloudKv.set(openedKey(userId), week.start);
    listeners.forEach((fn) => fn());
  }, [userId, week.start]);
  const trained = !!workouts?.some((w) => !w.deleted && w.endedAt >= week.from && w.endedAt < week.to);
  return { isNew: !!userId && !!entitlement?.proAvailable && trained && opened !== week.start, markOpened };
}
