import { fireEvent, screen } from "@testing-library/react-native";
import React from "react";
import { detectInstallEnv } from "../src/core/installApp";
import InstallApp from "../src/screens/InstallApp";
import { renderScreen } from "./harness";

const IPHONE_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Mobile Safari/537.36";
const INSTAGRAM = `${IPHONE_SAFARI} Instagram 350.0.0.0 (iPhone15,2; iOS 18_5; pt_BR)`;
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Safari/537.36";

describe("install environment", () => {
  it("tells iPhone, iPad, Android and computers apart", () => {
    expect(detectInstallEnv(IPHONE_SAFARI)).toEqual({ platform: "ios", inAppBrowser: false, iosNotSafari: false });
    expect(detectInstallEnv(IPHONE_CHROME).iosNotSafari).toBe(true);
    expect(detectInstallEnv(IPAD, 5).platform).toBe("ios");
    expect(detectInstallEnv(IPAD, 0).platform).toBe("desktop");
    expect(detectInstallEnv(ANDROID).platform).toBe("android");
    expect(detectInstallEnv(DESKTOP).platform).toBe("desktop");
  });

  it("spots browsers inside other apps", () => {
    expect(detectInstallEnv(INSTAGRAM).inAppBrowser).toBe(true);
    expect(detectInstallEnv(IPHONE_SAFARI).inAppBrowser).toBe(false);
  });
});

// Tests run as native iOS, which counts as installed; pretend to be Chrome on Android with an install prompt.
const mockPrompt = jest.fn(async () => true);
jest.mock("../src/core/installApp", () => ({
  ...jest.requireActual("../src/core/installApp"),
  installEnv: () => ({ platform: "android", inAppBrowser: false, iosNotSafari: false }),
  useInstallApp: () => ({ installed: false, canPrompt: true, prompt: mockPrompt }),
}));

describe("Add to home screen screen", () => {
  it("opens on the visitor's platform, switches platforms and uses the browser's install prompt", async () => {
    await renderScreen(<InstallApp />);
    expect(await screen.findByText("Install Ascend on your phone")).toBeTruthy();
    expect(screen.getByText("Open the browser menu")).toBeTruthy();
    await fireEvent.press(screen.getByText("iPhone"));
    expect(screen.getByText("Tap the Share button")).toBeTruthy();
    expect(screen.getByText('Tap "Add to Home Screen"')).toBeTruthy();
    await fireEvent.press(screen.getByText("Computer"));
    expect(screen.getByText("Click the install icon in the address bar")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("install-now"));
    expect(mockPrompt).toHaveBeenCalledTimes(1);
  });
});
