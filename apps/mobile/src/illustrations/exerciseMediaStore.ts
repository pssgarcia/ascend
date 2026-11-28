import type { ExerciseMediaStore } from "./exerciseMedia";

/** Web: the images are files of the PWA itself; the service worker keeps them after the first view. */
export function createExerciseMediaStore(): ExerciseMediaStore {
  const url = (file: string) => `/exercise-media/${file}`;
  return {
    peek: url,
    fetch: async (file) => {
      try {
        return (await fetch(url(file))).ok ? url(file) : undefined;
      } catch {
        return undefined;
      }
    },
  };
}
