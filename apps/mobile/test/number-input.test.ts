import { setLang } from "../src/i18n";
import { fromFieldText, parseLocalNumber, toFieldText } from "../src/lib/format";

const units = { weightUnit: "kg" as const, distanceUnit: "km" as const };

describe("number input", () => {
  afterEach(() => setLang("en"));

  it("reads either decimal separator and grouped thousands", () => {
    expect(parseLocalNumber("62,5")).toBe(62.5);
    expect(parseLocalNumber("62.5")).toBe(62.5);
    expect(parseLocalNumber("1.234,5")).toBe(1234.5);
    expect(parseLocalNumber("1,234.5")).toBe(1234.5);
    expect(parseLocalNumber("1.000.000")).toBe(1000000);
    expect(parseLocalNumber("abc")).toBeUndefined();
    expect(parseLocalNumber("1,2,3.4.5")).toBeUndefined();
  });

  it("never shows thousands separators in editable fields, so editing keeps the value", () => {
    setLang("pt");
    const text = toFieldText("metric", "steps_duration", { customMetric: 5500 }, units);
    expect(text).toBe("5500");
    expect(fromFieldText("metric", "steps_duration", text, units)).toEqual({ customMetric: 5500 });
    expect(toFieldText("weight", "weight_reps", { weightKg: 1200 }, units)).toBe("1200");
    expect(fromFieldText("weight", "weight_reps", "102,5", units)).toEqual({ weightKg: 102.5 });
  });
});
