import { fireEvent, screen } from "@testing-library/react-native";
import React, { useState } from "react";
import { Pressable, Text } from "react-native";
import { usePicker } from "../src/core/PickerProvider";
import { renderScreen, runtime } from "./harness";

function OpenPicker({ multi }: { multi?: boolean }) {
  const pick = usePicker();
  const [result, setResult] = useState<string>("none");
  return (
    <>
      <Pressable onPress={() => void pick({ multi }).then((r) => setResult(JSON.stringify(r)))}><Text>open picker</Text></Pressable>
      <Text testID="result">{result}</Text>
    </>
  );
}

const rowCount = () => screen.queryAllByRole("button").filter((b) => b.props.accessibilityState && "selected" in b.props.accessibilityState).length;

describe("Exercise picker", () => {
  it("opens filled and draws only a window of the library, not every exercise", async () => {
    await renderScreen(<OpenPicker multi />);
    await fireEvent.press(await screen.findByText("open picker"));
    expect(await screen.findByText("Add exercises")).toBeTruthy();
    const library = (await runtime().app.exercises.all()).length;
    expect(rowCount()).toBeGreaterThan(0);
    expect(rowCount()).toBeLessThan(library / 4);
  });

  it("picks several exercises, keeps them across searches, and returns them", async () => {
    await renderScreen(<OpenPicker multi />);
    await fireEvent.press(await screen.findByText("open picker"));
    const field = await screen.findByLabelText("Search exercises");
    await fireEvent.changeText(field, "bench press");
    await fireEvent.press(await screen.findByRole("button", { name: "Bench Press (Barbell)" }));
    await fireEvent.changeText(field, "squat");
    await fireEvent.press(await screen.findByRole("button", { name: "Squat (Barbell)" }));
    await fireEvent.press(screen.getByText("Add 2"));
    expect(JSON.parse(screen.getByTestId("result").props.children)).toEqual(["lib:barbell-bench-press", "lib:back-squat"]);
  });

  it("returns at once on a single pick", async () => {
    await renderScreen(<OpenPicker />);
    await fireEvent.press(await screen.findByText("open picker"));
    await fireEvent.changeText(await screen.findByLabelText("Search exercises"), "bench press");
    await fireEvent.press(await screen.findByRole("button", { name: "Bench Press (Barbell)" }));
    expect(JSON.parse(screen.getByTestId("result").props.children)).toEqual(["lib:barbell-bench-press"]);
  });
});
