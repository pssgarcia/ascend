import { resolveCoachUrl } from "../src/core/clientSettings";

describe("resolveCoachUrl", () => {
  const rows: Array<[string | undefined, string, string]> = [
    ["https://example.test/api/tutor", "web", "https://example.test/api/tutor"],
    ["https://example.test/api/tutor", "android", "https://example.test/api/tutor"],
    ["  https://example.test/api/tutor  ", "ios", "https://example.test/api/tutor"],
    [undefined, "web", "/api/tutor"],
    ["", "web", "/api/tutor"],
    ["   ", "web", "/api/tutor"],
    [undefined, "android", "http://localhost:8787/api/tutor"],
    [undefined, "ios", "http://localhost:8787/api/tutor"],
  ];

  it.each(rows)("resolveCoachUrl(%j, %j) → %j", (fromEnv, platform, result) => {
    expect(resolveCoachUrl(fromEnv, platform)).toBe(result);
  });
});
