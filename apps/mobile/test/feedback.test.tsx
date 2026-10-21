import { fireEvent, screen } from "@testing-library/react-native";
import React from "react";
import { FeedbackFailed, submitFeedback } from "../src/core/feedback";
import Feedback from "../src/screens/Feedback";
import { renderScreen } from "./harness";

jest.mock("../src/core/feedback", () => {
  const actual = jest.requireActual("../src/core/feedback");
  return { ...actual, submitFeedback: jest.fn() };
});
const submit = submitFeedback as jest.MockedFunction<typeof submitFeedback>;

describe("Feedback screen", () => {
  beforeEach(() => submit.mockReset());

  it("sends the kind, message and optional reply e-mail, then thanks the user", async () => {
    submit.mockResolvedValue();
    await renderScreen(<Feedback />);
    expect((await screen.findByTestId("feedback-send")).props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByText("Problem"));
    await fireEvent.changeText(screen.getByTestId("feedback-message"), "  The timer froze  ");
    await fireEvent.changeText(screen.getByTestId("feedback-contact"), "me@example.com");
    await fireEvent.press(screen.getByTestId("feedback-send"));
    expect(submit).toHaveBeenCalledWith({ kind: "problem", message: "  The timer froze  ", contact: "me@example.com", language: "en" });
    expect(await screen.findByText("Thank you!")).toBeTruthy();
  });

  it("does not send a malformed reply e-mail", async () => {
    await renderScreen(<Feedback />);
    await fireEvent.changeText(await screen.findByTestId("feedback-message"), "Hi");
    await fireEvent.changeText(screen.getByTestId("feedback-contact"), "me@example");
    expect(screen.getByText("Check the e-mail address.")).toBeTruthy();
    expect(screen.getByTestId("feedback-send").props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId("feedback-contact"), "");
    expect(screen.getByTestId("feedback-send").props.accessibilityState.disabled).toBe(false);
  });

  it("keeps the message and explains when sending fails", async () => {
    submit.mockRejectedValue(new FeedbackFailed("offline"));
    await renderScreen(<Feedback />);
    await fireEvent.changeText(await screen.findByTestId("feedback-message"), "Add a plate calculator");
    await fireEvent.press(screen.getByTestId("feedback-send"));
    expect(await screen.findByText("No connection. Check your internet and try again.")).toBeTruthy();
    expect(screen.getByTestId("feedback-message").props.value).toBe("Add a plate calculator");
  });
});
