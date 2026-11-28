import { useEffect, useState } from "react";
import { createExerciseMediaStore } from "./exerciseMediaStore";
import { REPDB_IDS } from "./repdbIds";

/** Where pose images come from: what is already on the device now, and a download that keeps them for good. */
export interface ExerciseMediaStore {
  /** URI to show right away, or undefined when the file still has to be downloaded. */
  peek(file: string): string | undefined;
  /** Downloads (once) and returns the URI, or undefined when it cannot be fetched (offline, server error). */
  fetch(file: string): Promise<string | undefined>;
}

export type Pose = "start" | "peak";
export type PoseFiles = Record<Pose, string>;

let store: ExerciseMediaStore | undefined;
const inFlight = new Map<string, Promise<string | undefined>>();

const currentStore = (): ExerciseMediaStore => (store ??= createExerciseMediaStore());

/** Swaps the store (tests); `undefined` goes back to the platform default. */
export function setExerciseMediaStore(next: ExerciseMediaStore | undefined) {
  store = next;
  inFlight.clear();
}

/** Start and peak pose files of a built-in exercise with a RepDB image (D128); undefined for every other exercise. */
export function exercisePoses(exerciseId: string): PoseFiles | undefined {
  if (!exerciseId.startsWith("lib:")) return undefined;
  const repdb = REPDB_IDS[exerciseId.slice(4)];
  return repdb ? { start: `${repdb}-start.webp`, peak: `${repdb}-peak.webp` } : undefined;
}

function load(file: string): Promise<string | undefined> {
  const s = currentStore();
  const ready = s.peek(file);
  if (ready) return Promise.resolve(ready);
  let pending = inFlight.get(file);
  if (!pending) {
    pending = s.fetch(file).finally(() => inFlight.delete(file));
    inFlight.set(file, pending);
  }
  return pending;
}

/** URIs of the requested poses, filled in as soon as they are on the device; undefined until then (or for good when offline). */
export function useExercisePoses(exerciseId: string, poses: readonly Pose[]): Partial<Record<Pose, string>> | undefined {
  const files = exercisePoses(exerciseId);
  const key = files ? poses.map((p) => files[p]).join("|") : "";
  const peekAll = (): Partial<Record<Pose, string>> => {
    const out: Partial<Record<Pose, string>> = {};
    if (files) for (const p of poses) out[p] = currentStore().peek(files[p]);
    return out;
  };
  const [uris, setUris] = useState(peekAll);

  useEffect(() => {
    if (!files) return;
    let alive = true;
    const now = peekAll();
    setUris(now);
    if (poses.every((p) => now[p])) return;
    void Promise.all(poses.map((p) => load(files[p]))).then((loaded) => {
      if (!alive || loaded.some((u) => !u)) return;
      setUris(Object.fromEntries(poses.map((p, i) => [p, loaded[i]])));
    });
    return () => {
      alive = false;
    };
    // `key` covers `files` and `poses`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return files ? uris : undefined;
}

/** Downloads both poses of every listed exercise that has images, one at a time, so a workout works offline later. */
export async function prefetchExerciseMedia(exerciseIds: Iterable<string>): Promise<void> {
  const files = new Set<string>();
  for (const id of exerciseIds) {
    const poses = exercisePoses(id);
    if (poses) {
      files.add(poses.start);
      files.add(poses.peak);
    }
  }
  for (const file of files) await load(file);
}
