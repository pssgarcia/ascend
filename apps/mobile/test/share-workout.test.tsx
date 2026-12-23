import { BUILTIN_EXERCISES, routineEvolution, type CompletedWorkout, type UserProfile } from "@ascend/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import WorkoutDetail from "../src/screens/WorkoutDetail";
import { shareDeckOf, type ShareCard } from "../src/lib/shareCards";
import { CARD_HEIGHT, CARD_WIDTH, drawCard, type Backdrop } from "../src/ui/shareShapes";
import { mockParams, renderScreen, runtime } from "./harness";

const DAY = 86_400_000;
const NOW = Date.now();
const BENCH = "lib:barbell-bench-press";
const SQUAT = "lib:back-squat";

function workout(id: string, daysAgo: number, sets: Record<string, Array<[number, number]>>, title = "Push"): CompletedWorkout {
  const endedAt = NOW - daysAgo * DAY;
  return {
    id,
    title,
    notes: "",
    startedAt: endedAt - 3_360_000,
    endedAt,
    durationSeconds: 3360,
    createdAt: endedAt,
    schemaVersion: 1,
    routineRef: { id: "r1", version: 1, nameAtTime: "Push" },
    exercises: Object.entries(sets).map(([exerciseId, list], i) => {
      const e = BUILTIN_EXERCISES.find((x) => x.id === exerciseId)!;
      return {
        exercise: { exerciseId, name: e.name, kind: e.kind, equipment: e.equipment, primaryMuscle: e.primaryMuscle, secondaryMuscles: e.secondaryMuscles },
        restSeconds: 90,
        notes: "",
        plannedIndex: i,
        sets: list.map(([weightKg, reps], k) => ({ type: "normal" as const, weightKg, reps, plannedIndex: k })),
      };
    }),
  } as CompletedWorkout;
}

const old = workout("old", 21, { [BENCH]: [[60, 8]], [SQUAT]: [[100, 6]] });
const last = workout("last", 7, { [BENCH]: [[62.5, 8]], [SQUAT]: [[100, 6]] });
const today = workout("today", 0, { [BENCH]: [[65, 8]], [SQUAT]: [[100, 5]] });
const words = { numbers: "Workout done.", record: { title: "My record", plate: "My heaviest ever" }, progress: "Before and today", total: "Today I lifted" };

const open = async (language: "en" | "pt" = "en", w = today) => {
  mockParams.current = { id: w.id };
  await renderScreen(<WorkoutDetail />, {
    language,
    seed: async (rt) => {
      for (const x of [old, last, w]) await rt.storage.history.append(x);
    },
  });
};
const profile = async (): Promise<UserProfile> => {
  await open();
  return runtime().app.profile.get();
};
const card = <K extends ShareCard["kind"]>(cards: ShareCard[], kind: K) => cards.find((c): c is Extract<ShareCard, { kind: K }> => c.kind === kind);

describe("what the pictures say (#198)", () => {
  it("offers every picture on a day with something for each", async () => {
    const all = [old, last, today];
    const deck = shareDeckOf(all, today, await profile(), routineEvolution(all, today));
    expect(deck.cards.map((c) => c.kind)).toEqual(["pile", "exercises", "numbers", "record", "progress", "total", "growth", "simple"]);
    expect(card(deck.cards, "pile")).toMatchObject({ value: "65", unit: "kg", text: "My record: Bench Press" });
    // The squat went below last time: others see its best set instead.
    expect(card(deck.cards, "pile")!.plates.map((p) => p.value)).toEqual(["100 kg x 5", "+2.5 kg"]);
    expect(card(deck.cards, "progress")).toMatchObject({ exercise: "Bench Press", since: "3 weeks", before: { value: "60 kg" }, today: { value: "65 kg" }, gain: "+5 kg" });
    expect(card(deck.cards, "exercises")!.primary).toEqual(expect.arrayContaining(["chest", "quadriceps"]));
  });

  it("leaves out the pictures with nothing to say", async () => {
    const same = workout("same", 0, { [BENCH]: [[60, 8]] });
    const deck = shareDeckOf([old, same], same, await profile());
    expect(deck.cards.map((c) => c.kind)).toEqual(["pile", "exercises", "numbers", "total", "simple"]);
    expect(card(deck.cards, "pile")).toMatchObject({ value: "1", unit: "set", text: "One more workout in the bank" });
  });

  it("never shows progress when an earlier workout was heavier than today", async () => {
    const back = workout("back", 0, { [BENCH]: [[61, 8]] });
    expect(card(shareDeckOf([old, last, back], back, await profile()).cards, "progress")).toBeUndefined();
  });

  it.each([
    [80, undefined, undefined],
    [205, "fridge", "That is the weight of 2 fridges!"],
    [600, "piano", "That is more than the weight of 2 pianos!"],
    [3381, "car", "That is the weight of 3 cars!"],
    [12500, "bus", "That is the weight of 1 bus!"],
  ])("compares %s kg with something no heavier than it", async (kg, object, text) => {
    const w = workout("w", 0, { [BENCH]: [[kg, 1]] });
    const total = card(shareDeckOf([w], w, await profile()).cards, "total");
    expect(total?.object).toBe(object);
    expect(total?.text).toBe(text);
  });

  it("writes the workout as text, without what went below last time", async () => {
    const deck = shareDeckOf([old, last, today], today, await profile());
    expect(deck.text.split("\n").slice(1)).toEqual(["1× Bench Press (+2.5 kg)", "1× Squat", "ascendlift.app"]);
  });

  it("keeps every text and drawing inside the picture, on any background", async () => {
    const p = await profile();
    const long = workout("long", 0, Object.fromEntries(BUILTIN_EXERCISES.filter((e) => e.kind === "weight_reps").slice(0, 14).map((e) => [e.id, [[250, 20], [250, 20], [250, 20]] as Array<[number, number]>])), "A very long name for a routine that nobody would ever read to the end");
    const all = [old, last, today];
    for (const deck of [shareDeckOf(all, today, p, routineEvolution(all, today)), shareDeckOf([long], long, p)]) {
      for (const backdrop of ["dark", "light", "photo", "none"] as Backdrop[]) {
        for (const c of deck.cards) {
          const { layers, background } = drawCard(deck, c, backdrop, words);
          expect(background === undefined).toBe(backdrop === "none");
          for (const l of layers) {
            expect(l.x).toBeGreaterThanOrEqual(0);
            expect(JSON.stringify(l)).not.toMatch(/NaN|null|Infinity/);
            for (const s of l.shapes) {
              if (s.kind !== "text") continue;
              expect(l.x + s.x * l.scale).toBeLessThanOrEqual(CARD_WIDTH);
              expect(l.y + s.y * l.scale).toBeLessThanOrEqual(CARD_HEIGHT - 220);
            }
          }
        }
      }
    }
  });
});

describe("sharing from the workout detail", () => {
  it("has a share button next to the options", async () => {
    await open();
    fireEvent.press(await screen.findByLabelText("Share workout"));
    expect(await screen.findByLabelText("Before and today")).toBeTruthy();
    expect(screen.queryByLabelText("Growth in the routine")).toBeNull();
    fireEvent.press(screen.getByLabelText("No background"));
    await waitFor(() => expect(screen.getByLabelText("No background").props.accessibilityState).toMatchObject({ selected: true }));
  });

  it("calls a workout without a routine by its name in the person's language", async () => {
    await open("pt", workout("free", 0, { [BENCH]: [[60, 8]] }, "Workout"));
    expect((await screen.findAllByText("Treino")).length).toBe(2);
    expect(screen.queryByText("Workout")).toBeNull();
    fireEvent.press(screen.getByText("Editar treino"));
    expect(await screen.findByDisplayValue("Treino")).toBeTruthy();
    expect(screen.queryByDisplayValue("Workout")).toBeNull();
  });
});
