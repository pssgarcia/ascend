import { fireEvent, screen } from "@testing-library/react-native";
import React from "react";
import Login from "../src/screens/Login";
import { mockRouter, renderScreen } from "./harness";

describe("Login screen", () => {
  it("validates the form before allowing sign-in or sign-up", async () => {
    await renderScreen(<Login />);
    const submit = await screen.findByTestId("login-submit");
    expect(submit.props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId("login-email"), "me@example.com");
    await fireEvent.changeText(screen.getByTestId("login-password"), "secret1");
    expect(screen.getByTestId("login-submit").props.accessibilityState.disabled).toBe(false);

    await fireEvent.press(screen.getByText("Create account"));
    expect(screen.getByTestId("login-submit").props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId("login-confirm"), "secret2");
    expect(screen.getByText("The passwords do not match.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("login-confirm"), "secret1");
    expect(screen.getByTestId("login-submit").props.accessibilityState.disabled).toBe(false);
  });

  it("can be skipped", async () => {
    await renderScreen(<Login />);
    await fireEvent.press(await screen.findByTestId("login-later"));
    expect(mockRouter.back.mock.calls.length + mockRouter.replace.mock.calls.length).toBeGreaterThan(0);
  });
});
