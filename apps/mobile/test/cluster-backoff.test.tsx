import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import ActiveWorkout from "../src/screens/ActiveWorkout";
import RoutineEditor from "../src/screens/RoutineEditor";
import WorkoutDetail from "../src/screens/WorkoutDetail";
import { mockParams, renderScreen, runtime } from "./harness";

const BENCH = "lib:barbell-bench-press";

async function seedEmptyBench(rt: ReturnType<typeof runtime>, type?: "backoff" | "cluster") {
  await rt.app.session.start({ kind: "empty" });
  await rt.app.session.addExercise(BENCH);
  if (type) await rt.app.session.setType(0, 0, type);
}

async function typeInto(testID: string, text: string) {
  const cell = screen.getByTestId(testID);
  await fireEvent(cell, "focus");
  await fireEvent.changeText(cell, text);
  await fireEvent(cell, "blur");
}

describe("set type sheet", () => {
  it("offers back-off and cluster, and turns a set into a cluster set with its block strip", async () => {
    await renderScreen(<ActiveWorkout />, { seed: (rt) => seedEmptyBench(rt) });
    expect(screen.queryByTestId("cluster-0-0")).toBeNull();
    await fireEvent.press(await screen.findByLabelText("Set 1 type"));
    for (const name of ["Normal set", "Warm-up", "Drop set", "Failure", "Back-off set", "Cluster set"]) expect(screen.getByText(name)).toBeTruthy();
    await fireEvent.press(screen.getByText("Cluster set"));
    expect(await screen.findByTestId("cluster-0-0")).toBeTruthy();
    expect(screen.getByLabelText("Set C type")).toBeTruthy();
  });

  it("labels a back-off set B and shows no block strip for it", async () => {
    await renderScreen(<ActiveWorkout />, { seed: (rt) => seedEmptyBench(rt, "backoff") });
    expect(await screen.findByLabelText("Set B type")).toBeTruthy();
    expect(screen.queryByTestId("cluster-0-0")).toBeNull();
  });
});

describe("cluster blocks in the active workout", () => {
  it("adds blocks, shows the sum, starts the 20 s rest, undoes, and completes with the normal rest", async () => {
    await renderScreen(<ActiveWorkout />, { seed: (rt) => seedEmptyBench(rt, "cluster") });
    await screen.findByTestId("cluster-0-0");

    // With nothing typed a block takes the placeholder (3 reps without history).
    await fireEvent.press(screen.getByTestId("block-add-0-0"));
    await waitFor(() => expect(screen.getByTestId("cluster-blocks-0-0")).toHaveTextContent("3"));
    await waitFor(() => expect(screen.getByTestId("rest-remaining")).toHaveTextContent("0:20"));

    await typeInto("block-reps-0-0", "5");
    await fireEvent.press(screen.getByTestId("block-add-0-0"));
    await waitFor(() => expect(screen.getByTestId("cluster-blocks-0-0")).toHaveTextContent("3 + 5 = 8"));
    expect(screen.getByTestId("cell-0-0-reps").props.value).toBe("8");

    await fireEvent.press(screen.getByTestId("block-undo-0-0"));
    await waitFor(() => expect(screen.getByTestId("cluster-blocks-0-0")).toHaveTextContent("3"));
    expect(screen.getByTestId("cell-0-0-reps").props.value).toBe("3");

    await typeInto("cell-0-0-weight", "70");
    await fireEvent.press(screen.getByTestId("check-0-0"));
    await waitFor(() => expect(screen.getByTestId("rest-remaining")).toHaveTextContent("1:30"));
    expect(screen.queryByTestId("block-add-0-0")).toBeNull();
    const saved = (await runtime().app.session.current()).session!.exercises[0]!.sets[0]!;
    expect(saved).toMatchObject({ type: "cluster", completed: true, blocks: [3], values: { weightKg: 70, reps: 3 } });
  });

  it("typing the total by hand drops the block breakdown", async () => {
    await renderScreen(<ActiveWorkout />, { seed: (rt) => seedEmptyBench(rt, "cluster") });
    await screen.findByTestId("cluster-0-0");
    await fireEvent.press(screen.getByTestId("block-add-0-0"));
    await waitFor(() => expect(screen.getByTestId("cluster-blocks-0-0")).toHaveTextContent("3"));
    await typeInto("cell-0-0-reps", "9");
    await waitFor(() => expect(screen.queryByTestId("cluster-blocks-0-0")).toBeNull());
    expect((await runtime().app.session.current()).session!.exercises[0]!.sets[0]!.blocks).toBeUndefined();
  });
});

describe("saved workout and routine editor", () => {
  it("shows the blocks of a cluster set in the saved workout", async () => {
    let id = "";
    await renderScreen(<WorkoutDetail />, {
      seed: async (rt) => {
        await seedEmptyBench(rt, "cluster");
        await rt.app.session.updateValues(0, 0, { weightKg: 70 });
        await rt.app.session.clusterBlock(0, 0, 5);
        await rt.app.session.clusterBlock(0, 0, 3);
        await rt.app.session.complete(0, 0, true);
        id = (await rt.app.session.finish()).workout.id;
        mockParams.current = { id };
      },
    });
    expect(await screen.findByTestId("set-blocks-0-0")).toHaveTextContent("5 + 3");
  });

  it("the routine editor offers the six set types", async () => {
    mockParams.current = { id: "" };
    await renderScreen(<RoutineEditor />, {
      seed: async (rt) => {
        const r = await rt.app.routines.create({ name: "Push", exercises: [{ exerciseId: BENCH, restSeconds: 90, notes: "", sets: [{ type: "normal", target: { reps: 8, weightKg: 60 } }] }] });
        mockParams.current = { id: r.id };
      },
    });
    await fireEvent.press(await screen.findByLabelText("Set 1 type"));
    for (const name of ["Normal set", "Warm-up", "Drop set", "Failure", "Back-off set", "Cluster set"]) expect(screen.getByText(name)).toBeTruthy();
    await fireEvent.press(screen.getByText("Cluster set"));
    expect(await screen.findByLabelText("Set C type")).toBeTruthy();
  });
});
