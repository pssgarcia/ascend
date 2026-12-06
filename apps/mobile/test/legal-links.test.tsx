import { fireEvent, screen } from "@testing-library/react-native";
import React from "react";
import { Linking } from "react-native";
import { LoginForm } from "../src/screens/Login";
import Settings from "../src/screens/Settings";
import { renderScreen } from "./harness";

const PAGES = { terms: "https://example.test/termos", privacy: "https://example.test/privacidade" };
let mockPages: typeof PAGES | undefined;
jest.mock("../src/core/legalPages", () => ({
  get LEGAL_PAGES() {
    return mockPages;
  },
}));

describe("terms and privacy links (#147)", () => {
  let openURL: jest.SpyInstance;
  beforeEach(() => {
    mockPages = PAGES;
    openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  });
  afterEach(() => openURL.mockRestore());

  it("the create-account form says creating the account accepts the terms and the privacy policy, with both links", async () => {
    await renderScreen(<LoginForm initialMode="signup" onDone={() => {}} />, { language: "pt" });
    expect(await screen.findByText(/Ao criar sua conta, você concorda com os/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("login-terms"));
    expect(openURL).toHaveBeenLastCalledWith(PAGES.terms);
    await fireEvent.press(screen.getByTestId("login-privacy"));
    expect(openURL).toHaveBeenLastCalledWith(PAGES.privacy);
    expect(screen.getByText("Termos de uso")).toBeTruthy();
    expect(screen.getByText("Política de privacidade")).toBeTruthy();
  });

  it("the sign-in form has no consent line", async () => {
    await renderScreen(<LoginForm initialMode="signin" onDone={() => {}} />);
    await screen.findByTestId("login-submit");
    expect(screen.queryByTestId("login-legal")).toBeNull();
  });

  it("Settings → Privacy links to both pages", async () => {
    await renderScreen(<Settings />);
    await fireEvent.press(await screen.findByText("Privacy policy"));
    expect(openURL).toHaveBeenLastCalledWith(PAGES.privacy);
    await fireEvent.press(screen.getByText("Terms of use"));
    expect(openURL).toHaveBeenLastCalledWith(PAGES.terms);
  });

  it("shows no link anywhere while the pages are not live", async () => {
    mockPages = undefined;
    await renderScreen(<LoginForm initialMode="signup" onDone={() => {}} />);
    await screen.findByTestId("login-submit");
    expect(screen.queryByTestId("login-legal")).toBeNull();
    await renderScreen(<Settings />);
    await screen.findByText("Anonymous usage and error reports");
    expect(screen.queryByText("Privacy policy")).toBeNull();
    expect(screen.queryByText("Terms of use")).toBeNull();
  });
});
