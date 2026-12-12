import {
  activeDurationSeconds,
  addTime,
  detectLivePRs,
  emptyHistoryIndex,
  isExpired,
  nextForgottenPromptSeconds,
  placeholderFor,
  previousSetFor,
  repGoalFor,
  setProgressFor,
  remainingSeconds,
  sessionProgressionHint,
  startRestTimer,
  subtractTime,
  type ActiveSession,
  type CompletedSet,
  type ExerciseRecords,
  type HistoryIndex,
  type LivePR,
  type ProgressionHint,
  type RestTimer,
  type SetValues,
} from "@ascend/domain";
import type { FinishReport, StartResult, StartSource } from "@ascend/app";
import * as Haptics from "expo-haptics";
import { AppState } from "react-native";
import { t } from "../i18n";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { commitActiveCell } from "../ui/kit";
import { errorMessage, useApp } from "./AppProvider";
import { createKvStore, type KvStore } from "./kvStore";
import { playRestBeep } from "./restBeep";
import { shouldPlayRestCue } from "./restCue";

interface SessionContextValue {
  ready: boolean;
  session?: ActiveSession;
  /** Set when a stored draft was unreadable and discarded. */
  recovered?: string;
  now: number;
  elapsedSeconds: number;
  restTimer: RestTimer | null;
  restRemaining: number;
  restExpired: boolean;
  start: (source: StartSource) => Promise<StartResult | undefined>;
  discard: () => Promise<void>;
  finish: (opts?: { acknowledgeLongWorkout?: boolean }) => Promise<FinishReport>;
  /** Runs a command on the session service and adopts the returned session. */
  run: (fn: (svc: ReturnType<typeof useApp>["rt"]["app"]["session"]) => Promise<ActiveSession>) => Promise<void>;
  complete: (i: number, j: number, done: boolean) => Promise<void>;
  /** Adds a block of reps to a cluster set and starts the short block rest. */
  clusterBlock: (i: number, j: number, reps: number) => Promise<void>;
  placeholder: (i: number, j: number) => SetValues;
  /** Last performance of the equivalent set (same exercise, set type and position), if any. */
  previous: (i: number, j: number) => CompletedSet | undefined;
  livePRs: (i: number, j: number) => LivePR[];
  /** Rep goal of a set planned with a rep range: one more than last time, within the range (D50). */
  repGoal: (i: number, j: number) => { reps: number; previousReps: number } | undefined;
  /** How a completed set beat the same set last time (more load, or more reps at the same load). */
  setProgress: (i: number, j: number) => { weightKg?: number; reps?: number } | undefined;
  /** Double-progression hint for exercise `i` (offline rule over history), unless the user dismissed it. */
  progression: (i: number) => ProgressionHint | undefined;
  dismissProgression: (i: number) => void;
  addRest: () => void;
  subtractRest: () => void;
  skipRest: () => void;
  togglePause: () => Promise<void>;
  paused: boolean;
  /** Active seconds at which the "forgot to finish?" prompt is due next; null once the user answered it twice. */
  forgottenNextSeconds: number | null;
  /** The workout has run past that point and the user has not answered yet. */
  forgottenDue: boolean;
  /** "Keep going": silences this prompt; the next one comes an hour later, once. */
  snoozeForgotten: () => void;
}

const Ctx = createContext<SessionContextValue | null>(null);

const DISMISSED_KEY = "aft.dismissed-progression";
const FORGOTTEN_KEY = "aft.forgotten-prompt";
const REST_KEY = "aft.rest-timer";
let kv: KvStore | undefined;
function store(): KvStore {
  return (kv ??= createKvStore());
}

/** Dismissed progression hints of the current workout only; another workout's ids are dropped. */
function loadDismissed(sessionId: string): ReadonlySet<string> {
  try {
    const raw = store().get(DISMISSED_KEY);
    const saved = raw ? (JSON.parse(raw) as { sessionId?: string; ids?: string[] }) : undefined;
    return new Set(saved?.sessionId === sessionId ? (saved.ids ?? []) : []);
  } catch {
    return new Set();
  }
}

function saveDismissed(sessionId: string, ids: ReadonlySet<string>) {
  try {
    store().set(DISMISSED_KEY, JSON.stringify({ sessionId, ids: [...ids] }));
  } catch {
    // stays dismissed in memory for this run
  }
}

/** The running rest of the current workout: iOS reloads a home-screen app that was in the background, and Android can
 * restart it, so the rest must survive leaving the app. */
function loadRest(sessionId: string): RestTimer | null {
  try {
    const raw = store().get(REST_KEY);
    const saved = raw ? (JSON.parse(raw) as { sessionId?: string; timer?: RestTimer | null }) : undefined;
    const timer = saved?.sessionId === sessionId ? saved.timer : null;
    return timer && typeof timer.startedAt === "number" && typeof timer.endAt === "number" ? timer : null;
  } catch {
    return null;
  }
}

function saveRest(sessionId: string, timer: RestTimer | null) {
  try {
    store().set(REST_KEY, JSON.stringify({ sessionId, timer }));
  } catch {
    // the rest keeps running in memory for this run
  }
}

/** How many times the user already answered "keep going" in this workout (kept per workout on the device). */
function loadForgottenAnswered(sessionId: string): number {
  try {
    const raw = store().get(FORGOTTEN_KEY);
    const saved = raw ? (JSON.parse(raw) as { sessionId?: string; answered?: number }) : undefined;
    return saved?.sessionId === sessionId && typeof saved.answered === "number" ? saved.answered : 0;
  } catch {
    return 0;
  }
}

function saveForgottenAnswered(sessionId: string, answered: number) {
  try {
    store().set(FORGOTTEN_KEY, JSON.stringify({ sessionId, answered }));
  } catch {
    // stays answered in memory for this run
  }
}

export function useSession(): SessionContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession must be used inside SessionProvider");
  return v;
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const { rt, rev, bump, toast, profile } = useApp();
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<ActiveSession | undefined>();
  const [recovered, setRecovered] = useState<string | undefined>();
  const [index, setIndex] = useState<HistoryIndex>(emptyHistoryIndex);
  const [records, setRecords] = useState<Record<string, ExerciseRecords>>({});
  const [restTimer, setRestTimer] = useState<RestTimer | null>(null);
  // Session-exercise ids whose progression hint was dismissed. Kept on the device per workout, so the hint stays closed
  // when the workout screen closes and when Android restarts the app in the background.
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (session?.id) setDismissed(loadDismissed(session.id));
  }, [session?.id]);
  const [forgottenAnswered, setForgottenAnswered] = useState(0);
  useEffect(() => {
    setForgottenAnswered(session?.id ? loadForgottenAnswered(session.id) : 0);
  }, [session?.id]);
  // Saving is declared before restoring: in the commit where the session appears, the restore must not be overwritten.
  const restRestoredFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (session?.id && restRestoredFor.current === session.id) saveRest(session.id, restTimer);
  }, [session?.id, restTimer]);
  useEffect(() => {
    if (!session?.id) return;
    setRestTimer(loadRest(session.id));
    restRestoredFor.current = session.id;
  }, [session?.id]);
  const [now, setNow] = useState(Date.now());
  const buzzed = useRef<number | null>(null);

  // Load the draft once.
  useEffect(() => {
    let alive = true;
    rt.app.session.current().then((c) => {
      if (!alive) return;
      setSession(c.session);
      setRecovered(c.recovered);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [rt]);

  // Erasing the device's data (sign-out with removal, or another account taking it over) removes the draft too: the
  // workout must not stay on screen for the next person.
  useEffect(() => {
    if (!session?.id) return;
    let alive = true;
    rt.storage.session.load().then((draft) => {
      if (!alive || draft) return;
      setSession(undefined);
      setRestTimer(null);
    });
    return () => {
      alive = false;
    };
  }, [rt, rev, session?.id]);

  // History index for placeholders; refreshed when history changes.
  useEffect(() => {
    let alive = true;
    rt.app.history.index().then((i) => alive && setIndex(i));
    return () => {
      alive = false;
    };
  }, [rt, rev, session?.id]);

  // Records for the exercises in the session (live PR badges).
  const exerciseIds = session ? [...new Set(session.exercises.map((e) => e.exercise.exerciseId))].sort().join("|") : "";
  useEffect(() => {
    if (!exerciseIds) return;
    let alive = true;
    Promise.all(exerciseIds.split("|").map(async (id) => [id, await rt.app.history.records(id)] as const)).then((pairs) => {
      if (alive) setRecords(Object.fromEntries(pairs));
    });
    return () => {
      alive = false;
    };
  }, [rt, exerciseIds, rev]);

  const active = !!session || !!restTimer;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    setNow(Date.now());
    return () => clearInterval(t);
  }, [active]);

  // Coming back to the app: refresh the clock at once instead of waiting for a throttled timer.
  useEffect(() => {
    if (!session) return;
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active") setNow(Date.now());
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- subscribe while a session exists, not on every session change.
  }, [!!session]);

  const restExpired = !!restTimer && isExpired(restTimer, now);
  useEffect(() => {
    if (restTimer && restExpired && buzzed.current !== restTimer.endAt) {
      // Consumed either way: an expiry that happened while hidden is not replayed when the app comes back.
      buzzed.current = restTimer.endAt;
      if (shouldPlayRestCue(restTimer.endAt, now)) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        playRestBeep();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `now` is the render in which the timer expired; it is deliberately not a dependency.
  }, [restTimer, restExpired]);

  const run = useCallback<SessionContextValue["run"]>(
    async (fn) => {
      try {
        setSession(await fn(rt.app.session));
      } catch (e) {
        toast(errorMessage(e), "error");
      }
    },
    [rt, toast],
  );

  const start = useCallback(
    async (source: StartSource) => {
      try {
        const result = await rt.app.session.start(source);
        setSession(result.session);
        setRecovered(undefined);
        setRestTimer(null);
        if (result.fellBackToEmpty) toast(t("That routine is no longer available, so an empty workout was started."));
        return result;
      } catch (e) {
        toast(errorMessage(e), "error");
        return undefined;
      }
    },
    [rt, toast],
  );

  const discard = useCallback(async () => {
    await rt.app.session.discard();
    setSession(undefined);
    setRestTimer(null);
  }, [rt]);

  const finish = useCallback(
    async (opts: { acknowledgeLongWorkout?: boolean } = {}) => {
      commitActiveCell();
      const report = await rt.app.session.finish(opts);
      setSession(undefined);
      setRestTimer(null);
      bump();
      return report;
    },
    [rt, bump],
  );

  const complete = useCallback(
    async (i: number, j: number, done: boolean) => {
      // A value still being typed goes in first; otherwise completing fills the set from the placeholder (the rep goal).
      commitActiveCell();
      try {
        const r = await rt.app.session.complete(i, j, done);
        setSession(r.session);
        if (done) {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
          if (r.startRestTimerSeconds) setRestTimer(startRestTimer(r.startRestTimerSeconds, Date.now()));
        }
      } catch (e) {
        toast(errorMessage(e), "error");
      }
    },
    [rt, toast],
  );

  const clusterBlock = useCallback(
    async (i: number, j: number, reps: number) => {
      commitActiveCell();
      try {
        const r = await rt.app.session.clusterBlock(i, j, reps);
        setSession(r.session);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
        if (r.startRestTimerSeconds) setRestTimer(startRestTimer(r.startRestTimerSeconds, Date.now()));
      } catch (e) {
        toast(errorMessage(e), "error");
      }
    },
    [rt, toast],
  );

  const paused = session?.timeEvents.at(-1)?.type === "pause";
  const togglePause = useCallback(async () => {
    await run((svc) => (paused ? svc.resume() : svc.pause()));
  }, [run, paused]);

  const forgottenNextSeconds = nextForgottenPromptSeconds(forgottenAnswered);
  const snoozeForgotten = useCallback(() => {
    if (!session) return;
    const next = forgottenAnswered + 1;
    setForgottenAnswered(next);
    saveForgottenAnswered(session.id, next);
  }, [session, forgottenAnswered]);

  const value = useMemo<SessionContextValue>(
    () => ({
      ready,
      session,
      recovered,
      now,
      elapsedSeconds: session ? activeDurationSeconds(session, now) : 0,
      restTimer,
      // `now` ticks once a second, so right after a timer starts it can still be older than the start.
      restRemaining: restTimer ? remainingSeconds(restTimer, Math.max(now, restTimer.startedAt)) : 0,
      restExpired,
      start,
      discard,
      finish,
      run,
      complete,
      clusterBlock,
      placeholder: (i, j) => (session ? placeholderFor(session, i, j, index) : {}),
      previous: (i, j) => (session?.exercises[i]?.sets[j] ? previousSetFor(session, i, j, index) : undefined),
      repGoal: (i, j) => (session?.exercises[i]?.sets[j] ? repGoalFor(session, i, j, index) : undefined),
      setProgress: (i, j) => (session?.exercises[i]?.sets[j] ? setProgressFor(session, i, j, index) : undefined),
      livePRs: (i, j) => {
        if (!session) return [];
        const ex = session.exercises[i];
        if (!ex) return [];
        return detectLivePRs(session, i, j, records[ex.exercise.exerciseId] ?? {}, { includeWarmups: profile.warmupSetsCount, bodyweightKg: profile.bodyweightKg });
      },
      progression: (i) => {
        const ex = session?.exercises[i];
        if (!session || !ex || dismissed.has(ex.id)) return undefined;
        return sessionProgressionHint(session, i, index);
      },
      dismissProgression: (i) => {
        const id = session?.exercises[i]?.id;
        if (!session || !id) return;
        const next = new Set(dismissed).add(id);
        setDismissed(next);
        saveDismissed(session.id, next);
      },
      addRest: () => setRestTimer((t) => (t ? addTime(t) : t)),
      subtractRest: () => setRestTimer((t) => (t ? subtractTime(t, Date.now()) : t)),
      skipRest: () => setRestTimer(null),
      togglePause,
      paused,
      forgottenNextSeconds,
      forgottenDue: !!session && forgottenNextSeconds !== null && activeDurationSeconds(session, now) >= forgottenNextSeconds,
      snoozeForgotten,
    }),
    [ready, session, recovered, now, restTimer, restExpired, start, discard, finish, run, complete, clusterBlock, index, records, profile, togglePause, paused, dismissed, forgottenNextSeconds, snoozeForgotten],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
