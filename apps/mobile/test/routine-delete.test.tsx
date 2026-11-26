import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { cloudKv } from "../src/core/CloudProvider";
import type { Runtime } from "../src/core/runtime";
import RoutineDetail from "../src/screens/RoutineDetail";
import Train from "../src/screens/Train";
import { mockParams, mockRouter, renderScreen, runtime } from "./harness";

const BENCH = "lib:barbell-bench-press";

/** "Push" with one finished workout, "Legs", and a program using both. */
async function seed(rt: Runtime) {
  const push = await rt.app.routines.create({ name: "Push", exercises: [{ exerciseId: BENCH, restSeconds: 90, notes: "", sets: [{ type: "normal", target: { reps: 8, weightKg: 60 } }] }] });
  const legs = await rt.app.routines.create({ name: "Legs" });
  await rt.app.routines.createProgram({ name: "Split", routineIds: [push.id, legs.id] });
  await rt.app.session.start({ kind: "routine", routineId: push.id });
  await rt.app.session.complete(0, 0, true);
  await rt.app.session.finish({ acknowledgeLongWorkout: true });
  mockParams.current = { id: push.id };
}

const pendingDeletions = (): string[] => JSON.parse(cloudKv.get("sync-deletions") ?? "[]") as string[];

describe("delete a routine", () => {
  it("from the Workout tab menu, after a confirmation; past workouts are kept and the cloud copy is queued", async () => {
    await renderScreen(<Train />, { seed });
    fireEvent.press(await screen.findByLabelText("Options for Push"));
    void fireEvent.press(await screen.findByText("Delete routine")); // resolves only after the confirmation
    expect(await screen.findByText('Delete "Push"?')).toBeTruthy();
    expect(screen.getByText(/Past workouts from it are kept/)).toBeTruthy();
    fireEvent.press(screen.getAllByText("Delete routine").at(-1)!);

    await waitFor(() => expect(screen.queryByLabelText("Routine Push")).toBeNull());
    const app = runtime().app;
    expect((await app.routines.list({ includeArchived: true })).map((r) => r.name)).toEqual(["Legs"]);
    const [workout] = await app.history.list();
    expect(workout!.routineRef?.nameAtTime).toBe("Push");
    expect((await app.routines.programs())[0]!.slots).toHaveLength(1);
    const id = workout!.routineRef!.id;
    expect(pendingDeletions()).toEqual(expect.arrayContaining([`routine:${id}`, `routine_version:${id}:1`]));
  });

  it("keeps the routine when the confirmation is cancelled", async () => {
    await renderScreen(<Train />, { seed });
    fireEvent.press(await screen.findByLabelText("Options for Push"));
    void fireEvent.press(await screen.findByText("Delete routine"));
    fireEvent.press(await screen.findByText("Cancel"));
    await waitFor(() => expect(screen.queryByText('Delete "Push"?')).toBeNull());
    expect(await runtime().app.routines.list()).toHaveLength(2);
  });

  it("archived routines (they count toward the Free limit) can be deleted from the Workout tab", async () => {
    await renderScreen(<Train />, {
      seed: async (rt) => {
        await seed(rt);
        await rt.app.routines.archive(mockParams.current.id!);
      },
    });
    fireEvent.press(await screen.findByLabelText("Archived routines (1)"));
    void fireEvent.press(await screen.findByLabelText("Delete routine Push"));
    fireEvent.press(await screen.findByText("Delete routine"));
    await waitFor(() => expect(screen.queryByLabelText("Archived routines (1)")).toBeNull());
    expect((await runtime().app.routines.list({ includeArchived: true })).map((r) => r.name)).toEqual(["Legs"]);
    expect(await runtime().app.history.list()).toHaveLength(1);
  });

  it("from the routine page, then goes back", async () => {
    await renderScreen(<RoutineDetail />, { seed });
    fireEvent.press(await screen.findByLabelText("Options for Push"));
    void fireEvent.press(await screen.findByText("Delete routine"));
    await screen.findByText('Delete "Push"?');
    fireEvent.press(screen.getAllByText("Delete routine").at(-1)!);
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(await runtime().app.routines.list()).toHaveLength(1);
    expect(await runtime().app.history.list()).toHaveLength(1);
  });

  it("is refused while a workout from it is in progress", async () => {
    await renderScreen(<RoutineDetail />, {
      seed: async (rt) => {
        await seed(rt);
        await rt.app.session.start({ kind: "routine", routineId: mockParams.current.id! });
      },
    });
    fireEvent.press(await screen.findByLabelText("Options for Push"));
    void fireEvent.press(await screen.findByText("Delete routine"));
    await screen.findByText('Delete "Push"?');
    fireEvent.press(screen.getAllByText("Delete routine").at(-1)!);
    expect(await screen.findByText("Finish or discard the workout in progress before deleting this routine")).toBeTruthy();
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(await runtime().app.routines.list()).toHaveLength(2);
  });

  it("confirms in Portuguese", async () => {
    await renderScreen(<Train />, { seed, language: "pt" });
    fireEvent.press(await screen.findByLabelText("Opções de Push"));
    void fireEvent.press(await screen.findByText("Excluir rotina"));
    expect(await screen.findByText('Excluir "Push"?')).toBeTruthy();
    expect(screen.getByText(/Os treinos já feitos com ela continuam no histórico/)).toBeTruthy();
  });
});
