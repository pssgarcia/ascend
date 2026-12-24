import { completedWorkoutSchema, type CompletedWorkout, type WeightUnit } from "@ascend/domain";
import { supabase } from "./cloud";
import { cloudKv } from "./CloudProvider";

// The link of a shared workout (#72, docs/specs/pro.md 2.6; supabase/migrations/0026).

/** The landing's domain, which sends /t/<token> on to the app (apps/landing/vercel.json). */
export const sharedWorkoutUrl = (token: string): string => `https://ascendlift.app/t/${token}`;

export interface SharedWorkout {
  /** First name of whoever shared it. */
  name?: string;
  unit: WeightUnit;
  volumeKg: number;
  /** Exercises lifted heavier than ever in this workout. */
  records: string[];
  workout: CompletedWorkout;
}

export async function publishWorkout(token: string, workoutId: string, facts: { volumeKg: number; records: string[] }, preview?: string): Promise<void> {
  const { error } = await supabase().rpc("share_workout", { p_token: token, p_workout_id: workoutId, p_volume_kg: facts.volumeKg, p_records: facts.records, ...(preview ? { p_preview: preview } : {}) });
  if (error) throw new Error(error.message);
}

/** Written by someone else's device, so it is checked before it reaches a screen. */
export function parseSharedWorkout(token: string, raw: unknown): SharedWorkout | null {
  const r = raw as { name?: unknown; unit?: unknown; volume_kg?: unknown; records?: unknown; workout?: { endedAt?: unknown; exercises?: unknown } } | null;
  if (!r || !Array.isArray(r.workout?.exercises)) return null;
  const parsed = completedWorkoutSchema.safeParse({
    ...r.workout,
    id: token,
    notes: "",
    createdAt: r.workout.endedAt,
    schemaVersion: 1,
    exercises: r.workout.exercises.map((e: object) => ({ ...e, notes: "" })),
  });
  if (!parsed.success) return null;
  return {
    name: typeof r.name === "string" ? r.name : undefined,
    unit: r.unit === "lb" ? "lb" : "kg",
    volumeKg: Number(r.volume_kg) || 0,
    records: Array.isArray(r.records) ? r.records.filter((x) => typeof x === "string") : [],
    workout: parsed.data as CompletedWorkout,
  };
}

/** Null when there is no such link, or the workout was deleted or has not reached the cloud yet. */
export async function fetchSharedWorkout(token: string): Promise<SharedWorkout | null> {
  const { data, error } = await supabase().rpc("shared_workout", { p_token: token });
  if (error) throw new Error(error.message);
  return parseSharedWorkout(token, data);
}

// Someone signed out who wants to keep the workout creates an account first, which may go through an e-mail or Google
// and start the app again; the link waits here for them to come back.
const PENDING = "ascend.pending-shared-workout";
const PENDING_MS = 24 * 3600_000;

export const setPendingShared = (token: string | undefined): void => cloudKv.set(PENDING, token ? JSON.stringify({ token, at: Date.now() }) : "");

export function pendingShared(): string | undefined {
  try {
    const { token, at } = JSON.parse(cloudKv.get(PENDING) || "{}") as { token?: string; at?: number };
    return token && at && Date.now() - at < PENDING_MS ? token : undefined;
  } catch {
    return undefined;
  }
}
