import { BUILTIN_EXERCISES } from "@ascend/domain";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { existsSync, readdirSync } from "fs";
import path from "path";
import React from "react";
import { exercisePoses, prefetchExerciseMedia, setExerciseMediaStore, type ExerciseMediaStore } from "../src/illustrations/exerciseMedia";
import { REPDB_IDS } from "../src/illustrations/repdbIds";
import Credits from "../src/screens/Credits";
import ExerciseDetail from "../src/screens/ExerciseDetail";
import Settings from "../src/screens/Settings";
import { ExerciseThumb } from "../src/ui/ExerciseThumb";
import { mockParams, mockRouter, renderScreen } from "./harness";

const MEDIA_DIR = path.join(__dirname, "..", "public", "exercise-media");

/** A store with some files already on the device; `fetch` records what was asked for. */
function fakeStore(onDevice: string[] = [], online = true) {
  const local = new Set(onDevice);
  const fetched: string[] = [];
  const store: ExerciseMediaStore = {
    peek: (file) => (local.has(file) ? `file:///media/${file}` : undefined),
    fetch: async (file) => {
      fetched.push(file);
      if (!online) return undefined;
      local.add(file);
      return `file:///media/${file}`;
    },
  };
  return { store, fetched };
}

afterEach(() => setExerciseMediaStore(undefined));

describe("RepDB exercise images (#132)", () => {
  it("maps only built-in exercises, and every mapped exercise ships both poses", () => {
    const builtIn = new Set(BUILTIN_EXERCISES.map((e) => e.id.slice(4)));
    const missing: string[] = [];
    for (const [slug, repdb] of Object.entries(REPDB_IDS)) {
      expect([slug, builtIn.has(slug)]).toEqual([slug, true]);
      for (const pose of ["start", "peak"]) if (!existsSync(path.join(MEDIA_DIR, `${repdb}-${pose}.webp`))) missing.push(`${repdb}-${pose}`);
    }
    expect(missing).toEqual([]);
  });

  it("ships no image that no exercise uses", () => {
    const used = new Set(Object.values(REPDB_IDS).flatMap((id) => [`${id}-start.webp`, `${id}-peak.webp`]));
    expect(readdirSync(MEDIA_DIR).filter((f) => !used.has(f))).toEqual([]);
  });

  it("gives the two pose files of a mapped built-in, and nothing for others", () => {
    expect(exercisePoses("lib:barbell-bench-press")).toEqual({ start: "bench-press-start.webp", peak: "bench-press-peak.webp" });
    expect(exercisePoses("lib:farmers-walk")).toBeUndefined();
    expect(exercisePoses("custom:abc")).toBeUndefined();
  });

  it("prefetches both poses of mapped exercises once, skipping unmapped and already stored ones", async () => {
    const { store, fetched } = fakeStore(["squat-start.webp"]);
    setExerciseMediaStore(store);
    await prefetchExerciseMedia(["lib:barbell-bench-press", "lib:back-squat", "lib:barbell-bench-press", "lib:farmers-walk", "custom:x"]);
    expect(fetched.sort()).toEqual(["bench-press-peak.webp", "bench-press-start.webp", "squat-peak.webp"]);
  });

  it("thumbnail shows the start pose when it is on the device", async () => {
    setExerciseMediaStore(fakeStore(["bench-press-start.webp"]).store);
    await renderScreen(<ExerciseThumb exercise={{ exerciseId: "lib:barbell-bench-press", name: "Bench Press (Barbell)", equipment: "barbell", primaryMuscle: "chest" }} />);
    const photo = await screen.findByTestId("exercise-photo");
    expect(photo.props.source).toEqual({ uri: "file:///media/bench-press-start.webp" });
  });

  it("thumbnail keeps the drawn figure while offline and the image was never downloaded", async () => {
    const { store, fetched } = fakeStore([], false);
    setExerciseMediaStore(store);
    await renderScreen(<ExerciseThumb exercise={{ exerciseId: "lib:barbell-bench-press", name: "Bench Press (Barbell)", equipment: "barbell", primaryMuscle: "chest" }} />);
    await act(async () => {});
    expect(fetched).toEqual(["bench-press-start.webp"]);
    expect(screen.queryByTestId("exercise-photo")).toBeNull();
    expect(screen.getByTestId("exercise-figure")).toBeTruthy();
  });

  it("thumbnail of an exercise without an image is the drawn figure, with no download", async () => {
    const { store, fetched } = fakeStore();
    setExerciseMediaStore(store);
    await renderScreen(<ExerciseThumb exercise={{ exerciseId: "lib:farmers-walk", name: "Farmers Walk", equipment: "dumbbell", primaryMuscle: "forearms" }} />);
    await act(async () => {});
    expect(fetched).toEqual([]);
    expect(screen.getByTestId("exercise-figure")).toBeTruthy();
  });

  it("exercise page loops between the two poses once they are downloaded", async () => {
    const { store, fetched } = fakeStore();
    setExerciseMediaStore(store);
    mockParams.current = { id: "lib:barbell-bench-press" };
    await renderScreen(<ExerciseDetail />);
    const loop = await screen.findByTestId("exercise-loop");
    expect(loop).toBeTruthy();
    expect(fetched.sort()).toEqual(["bench-press-peak.webp", "bench-press-start.webp"]);
    const uris = screen.getAllByTestId(/^exercise-loop-/).map((n) => n.props.source.uri);
    expect(uris).toEqual(["file:///media/bench-press-start.webp", "file:///media/bench-press-peak.webp"]);
  });

  it("exercise page of an unmapped exercise keeps the animated figure", async () => {
    setExerciseMediaStore(fakeStore().store);
    mockParams.current = { id: "lib:farmers-walk" };
    await renderScreen(<ExerciseDetail />);
    expect(await screen.findByTestId("exercise-figure")).toBeTruthy();
    expect(screen.queryByTestId("exercise-loop")).toBeNull();
  });

  it("Settings opens Credits, which links to RepDB", async () => {
    await renderScreen(<Settings />);
    await fireEvent.press(await screen.findByText("Credits"));
    expect(mockRouter.push).toHaveBeenCalledWith("/credits");

    await renderScreen(<Credits />);
    expect(await screen.findByRole("link", { name: "Exercise data by RepDB (repdb.co)" })).toBeTruthy();
  });
});
