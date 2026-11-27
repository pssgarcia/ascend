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
    const submitEnabled = () => !screen.getByTestId("login-submit").props.accessibilityState.disabled;
    expect(submitEnabled()).toBe(false);
    // New accounts need 8+ characters (sign-in still takes the 6 older accounts were made with).
    expect(screen.getByText("Use a password with at least 8 characters.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("login-password"), "secret12");
    await fireEvent.changeText(screen.getByTestId("login-confirm"), "secret13");
    expect(screen.getByText("The passwords do not match.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("login-confirm"), "secret12");
    // ...and a name.
    expect(submitEnabled()).toBe(false);
    await fireEvent.changeText(screen.getByTestId("login-name"), "  ");
    expect(submitEnabled()).toBe(false);
    await fireEvent.changeText(screen.getByTestId("login-name"), "Ana");
    expect(submitEnabled()).toBe(true);
  });

  it("rejects malformed e-mails and offers a fix for a mistyped provider", async () => {
    await renderScreen(<Login />);
    await fireEvent.press(await screen.findByText("Create account"));
    await fireEvent.changeText(screen.getByTestId("login-name"), "Ana");
    await fireEvent.changeText(screen.getByTestId("login-password"), "secret12");
    await fireEvent.changeText(screen.getByTestId("login-confirm"), "secret12");
    for (const bad of ["ana@gmail", "ana gmail.com", "ana@@gmail.com", "ana@gmail.c0m"]) {
      await fireEvent.changeText(screen.getByTestId("login-email"), bad);
      expect(screen.getByTestId("login-submit").props.accessibilityState.disabled).toBe(true);
    }
    await fireEvent.changeText(screen.getByTestId("login-email"), "ana@gmail.ckm");
    await fireEvent.press(screen.getByTestId("login-email-suggestion"));
    expect(screen.getByTestId("login-email").props.value).toBe("ana@gmail.com");
    expect(screen.queryByTestId("login-email-suggestion")).toBeNull();
  });

  it("offers no way to use the app without an account; Back only closes the screen", async () => {
    await renderScreen(<Login />);
    await screen.findByTestId("login-submit");
    expect(screen.queryByText("Not now")).toBeNull();
    expect(screen.queryByText(/without an account/)).toBeNull();
    await fireEvent.press(screen.getByTestId("login-back"));
    expect(mockRouter.back.mock.calls.length + mockRouter.replace.mock.calls.length).toBeGreaterThan(0);
  });
});
