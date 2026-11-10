import { fireEvent, screen } from "@testing-library/react-native";
import React, { useState } from "react";
import { Pressable, Text } from "react-native";
import Exercises from "../src/screens/Exercises";
import Train from "../src/screens/Train";
import { renderScreen, runtime } from "./harness";

describe("Exercises screen", () => {
  it("shows the library at once, from the catalog in memory (no load, no spinner)", async () => {
    let searches = 0;
    await renderScreen(<Exercises />, {
      seed: async (rt) => {
        const search = rt.app.exercises.search.bind(rt.app.exercises);
        rt.app.exercises.search = async (q) => {
          searches++;
          return search(q);
        };
      },
    });
    expect(await screen.findByText(/\d+ shown/)).toBeTruthy();
    // Same frame as the header: the rows are there without waiting for anything.
    expect(screen.getAllByRole("button", { name: /\(Barbell\)/ }).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("spinner")).toBeNull();
    expect(searches).toBe(0);
  });

  it("ranks a search and shows the empty state when nothing matches", async () => {
    await renderScreen(<Exercises />);
    const field = await screen.findByLabelText("Search exercises");
    await fireEvent.changeText(field, "bench press");
    expect((await screen.findAllByRole("button", { name: /^Bench Press/ })).length).toBeGreaterThan(0);
    await fireEvent.changeText(field, "zzzz-no-such-exercise");
    expect(await screen.findByText("No exercises match")).toBeTruthy();
  });

  it("lists a custom exercise as soon as it is created", async () => {
    await renderScreen(<Exercises />);
    await fireEvent.changeText(await screen.findByLabelText("Search exercises"), "Jefferson Curl");
    expect(await screen.findByText("No exercises match")).toBeTruthy();
    await fireEvent.press(screen.getByText("+ New"));
    await fireEvent.press(await screen.findByText("Create exercise"));
    expect(await screen.findByRole("button", { name: "Jefferson Curl" })).toBeTruthy();
    expect((await runtime().app.exercises.all()).some((e) => e.name === "Jefferson Curl")).toBe(true);
  });
});

describe("Cached screens", () => {
  it("the workout tab reopens already filled (last result first, then a refresh)", async () => {
    function Toggle() {
      const [shown, setShown] = useState(true);
      return (
        <>
          <Pressable onPress={() => setShown((s) => !s)}><Text>toggle</Text></Pressable>
          {shown ? <Train /> : null}
        </>
      );
    }
    await renderScreen(<Toggle />, {
      seed: async (rt) => {
        await rt.app.routines.create({ name: "Push A", exercises: [{ exerciseId: "lib:barbell-bench-press", restSeconds: 90, notes: "", sets: [{ type: "normal", target: { reps: 8 } }] }] });
      },
    });
    expect(await screen.findByText("Push A")).toBeTruthy();
    await fireEvent.press(screen.getByText("toggle"));
    expect(screen.queryByText("Push A")).toBeNull();
    await fireEvent.press(screen.getByText("toggle"));
    expect(screen.getByText("Push A")).toBeTruthy();
    expect(screen.queryByTestId("spinner")).toBeNull();
  });
});
