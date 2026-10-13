import { screen } from "@testing-library/react-native";
import React from "react";
import CoachSoon from "../src/screens/CoachSoon";
import { renderScreen } from "./harness";

describe("Coach tab placeholder", () => {
  it("says the coach is coming, in Portuguese", async () => {
    await renderScreen(<CoachSoon />, { language: "pt" });
    expect(await screen.findByText("EM BREVE")).toBeTruthy();
    expect(screen.getByText("Seu coach de treino com IA")).toBeTruthy();
    expect(screen.getByText("Você decide")).toBeTruthy();
  });
});
