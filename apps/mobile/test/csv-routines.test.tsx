import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import Settings from "../src/screens/Settings";
import { renderScreen, runtime } from "./harness";

const mockCsv = [
  '"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"',
  '"Upper","10 Oct 2026, 15:24","10 Oct 2026, 17:06","","Bench Press (Barbell)",,"8 a 12",0,"warmup",40,12,,,',
  '"Upper","10 Oct 2026, 15:24","10 Oct 2026, 17:06","","Bench Press (Barbell)",,"8 a 12",1,"failure",80,8,,,',
  '"Lower","9 Oct 2026, 21:03","9 Oct 2026, 22:10","","Squat (Barbell)",,"",0,"normal",100,5,,,',
].join("\n");

jest.mock("expo-document-picker", () => ({ getDocumentAsync: async () => ({ canceled: false, assets: [{ uri: "file:///tmp/export.csv" }] }) }));
jest.mock("../src/core/files", () => ({ readPickedText: async () => mockCsv }));

async function openChooser() {
  await fireEvent.press(await screen.findByLabelText("Import routines from CSV"));
  expect(await screen.findByText("Choose routines")).toBeTruthy();
}

describe("Routines from CSV", () => {
  it("asks before touching a routine that already exists, and can replace it", async () => {
    await renderScreen(<Settings />, {
      seed: async (rt) => {
        await rt.app.routines.create({ name: "Upper", exercises: [{ exerciseId: "lib:back-squat", restSeconds: 60, notes: "", sets: [{ type: "normal", target: { reps: 5 } }] }] });
      },
    });
    await openChooser();
    expect(screen.getByText("already exists")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("csv-create-routines"));
    expect(await screen.findByText("These routines already exist")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("csv-replace"));
    await waitFor(async () => expect((await runtime().app.routines.list()).map((r) => [r.name, r.version])).toEqual(expect.arrayContaining([["Upper", 2], ["Lower", 1]])));
    const upper = (await runtime().app.routines.list()).find((r) => r.name === "Upper")!;
    expect(upper.exercises[0]).toMatchObject({ exerciseId: "lib:barbell-bench-press", notes: "8 a 12" });
  });

  it("can keep the existing routine", async () => {
    await renderScreen(<Settings />, {
      seed: async (rt) => {
        await rt.app.routines.create({ name: "Upper", exercises: [] });
      },
    });
    await openChooser();
    await fireEvent.press(screen.getByTestId("csv-create-routines"));
    await fireEvent.press(await screen.findByTestId("csv-keep"));
    await waitFor(async () => expect((await runtime().app.routines.list()).length).toBe(2));
    const upper = (await runtime().app.routines.list()).find((r) => r.name === "Upper")!;
    expect(upper.version).toBe(1);
    expect(upper.exercises).toEqual([]);
  });
});
