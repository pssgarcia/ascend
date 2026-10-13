import { fireEvent, screen } from "@testing-library/react-native";
import React from "react";
import { setLang } from "../src/i18n";
import { formatRest, REST_OPTIONS } from "../src/lib/format";
import { RestPicker } from "../src/ui/RestPicker";
import { renderScreen } from "./harness";

describe("Rest picker", () => {
  beforeEach(() => setLang("en"));

  it("formats rest lengths like the reference app", () => {
    expect(formatRest(0)).toBe("Off");
    expect(formatRest(30)).toBe("30s");
    expect(formatRest(110)).toBe("1min 50s");
    expect(formatRest(120)).toBe("2min");
    expect(REST_OPTIONS[0]).toBe(0);
    expect(REST_OPTIONS.at(-1)).toBe(300);
  });

  it("applies the chosen value on Done", async () => {
    const onDone = jest.fn();
    await renderScreen(<RestPicker visible value={30} subtitle="Rest timer - Bench" onClose={() => {}} onDone={onDone} />);
    expect(await screen.findByText("Rest timer - Bench")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("1min 50s"));
    await fireEvent.press(screen.getByTestId("rest-done"));
    expect(onDone).toHaveBeenCalledWith(110);
  });
});
