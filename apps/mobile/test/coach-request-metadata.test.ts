import { createRequestMetadata, describeBuild, sanitizeBuild } from "../src/core/coachRequestMetadata";

// Public diagnostic labels only: a random id per question, the app build, the wire schema. Never a device or user id.

describe("coach request metadata", () => {
  it("builds a fresh id per question with the build and the fixed schema label", () => {
    let n = 0;
    const meta = createRequestMetadata({ newId: () => `id-${++n}`, build: () => "1.4.0+12" });
    expect(meta()).toEqual({ requestId: "id-1", appBuild: "1.4.0+12", schemaVersion: "coach.followup.v1" });
    expect(meta().requestId).toBe("id-2");
  });

  it("native: version plus native build; web: version plus an unknown build marker; no version: unknown", () => {
    expect(describeBuild({ version: "0.3.0", build: "57" })).toBe("0.3.0+57");
    expect(describeBuild({ version: "0.3.0" })).toBe("0.3.0+unknown");
    expect(describeBuild({ version: "0.3.0", build: null })).toBe("0.3.0+unknown");
    expect(describeBuild({})).toBe("unknown");
    expect(describeBuild({ version: undefined, build: "57" })).toBe("unknown");
  });

  it("sanitizes the build to at most 64 safe ASCII characters", () => {
    expect(sanitizeBuild("1.0 (beta)/é\n ")).toBe("1.0beta");
    expect(sanitizeBuild("x".repeat(200))).toHaveLength(64);
    expect(sanitizeBuild("")).toBe("unknown");
    expect(sanitizeBuild("***")).toBe("unknown");
    expect(describeBuild({ version: "9".repeat(80), build: "1" })).toHaveLength(64);
  });

  it("carries nothing that identifies the install, the device or the person", () => {
    const keys = Object.keys(createRequestMetadata({ newId: () => "00000000-0000-4000-8000-000000000000", build: () => "1.0.0+1" })()).sort();
    expect(keys).toEqual(["appBuild", "requestId", "schemaVersion"]);
  });
});
