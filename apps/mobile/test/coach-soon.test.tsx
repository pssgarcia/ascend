import { screen } from "@testing-library/react-native";
import React from "react";
import CoachSoon from "../src/screens/CoachSoon";
import { renderScreen } from "./harness";

describe("Coach tab placeholder", () => {
  it("says the coach is coming, in Portuguese", async () => {
    await renderScreen(<CoachSoon />, { language: "pt" });
    expect(await screen.findByText("EM BREVE")).toBeTruthy();
    expect(screen.getByText("Seu coach de treino com IA")).toBeTruthy();
  });

  // #146: the same promise as the landing (landing.md L10) and Contract A (D95).
  it("promises what Contract A gives: history, explanations, one confirmed swap, and the method decides the load", async () => {
    await renderScreen(<CoachSoon />);
    expect(await screen.findByText("Reads your real history")).toBeTruthy();
    expect(screen.getByText("Explains your next load")).toBeTruthy();
    expect(screen.getByText("Suggests a swap when you need one")).toBeTruthy();
    expect(screen.getByText(/You confirm it\./)).toBeTruthy();
    expect(screen.getByText("The method decides the load")).toBeTruthy();
    expect(screen.queryByText(/Suggests your next weight|Adds load/)).toBeNull();
  });

  it("never names a plan, a subscription or a date", async () => {
    await renderScreen(<CoachSoon />, { language: "pt" });
    await screen.findByText("EM BREVE");
    const text = JSON.stringify(screen.toJSON());
    expect(text).not.toMatch(/Pro\b|plano|assinatura|R\$|20\d\d/i);
  });
});
