import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import YourName from "../src/screens/YourName";
import { mockRouter, renderScreen, runtime } from "./harness";

describe("Your name screen", () => {
  it("asks for a name, cleans it and saves it to the profile", async () => {
    await renderScreen(<YourName />);
    expect(await screen.findByText("What should we call you?")).toBeTruthy();
    expect(screen.getByTestId("name-save").props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId("name-input"), "   ");
    expect(screen.getByTestId("name-save").props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId("name-input"), "  Ana   Lima ");
    await fireEvent.press(screen.getByTestId("name-save"));
    await waitFor(async () => expect((await runtime().app.profile.get()).displayName).toBe("Ana Lima"));
    expect(mockRouter.back.mock.calls.length + mockRouter.replace.mock.calls.length).toBeGreaterThan(0);
  });

  it("edits an existing name", async () => {
    await renderScreen(<YourName />, { seed: async (rt) => void (await rt.app.profile.save({ displayName: "Ana" })) });
    expect(await screen.findByText("Your name", { exact: true })).toBeTruthy();
    expect(screen.getByTestId("name-input").props.value).toBe("Ana");
  });
});
