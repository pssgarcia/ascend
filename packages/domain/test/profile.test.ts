import { describe, expect, it } from "vitest";
import { DISPLAY_NAME_MAX, normalizeDisplayName } from "../src";

describe("normalizeDisplayName", () => {
  it("trims and collapses whitespace", () => {
    expect(normalizeDisplayName("  Pedro   Soares \n")).toBe("Pedro Soares");
  });

  it("keeps accents and non-Latin letters", () => {
    expect(normalizeDisplayName("João Antônio")).toBe("João Antônio");
    expect(normalizeDisplayName("李雷")).toBe("李雷");
  });

  it("drops control and invisible formatting characters", () => {
    expect(normalizeDisplayName("Ana\u0000​‮ Lima")).toBe("Ana Lima");
  });

  it("clears names with nothing readable", () => {
    expect(normalizeDisplayName("")).toBeUndefined();
    expect(normalizeDisplayName("   ")).toBeUndefined();
    expect(normalizeDisplayName("--- !!!")).toBeUndefined();
    expect(normalizeDisplayName(undefined)).toBeUndefined();
  });

  it("cuts long names without splitting a character", () => {
    const long = "😀".repeat(DISPLAY_NAME_MAX + 10) + "a";
    const out = normalizeDisplayName(long)!;
    expect(Array.from(out)).toHaveLength(DISPLAY_NAME_MAX);
  });
});
