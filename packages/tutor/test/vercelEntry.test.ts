import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The root package is CJS on Vercel, so api/tutor.ts must not re-export from the ESM apps/api workspace
// (that fails at runtime with ERR_REQUIRE_ESM).
const entry = readFileSync(resolve(__dirname, "../../../api/tutor.ts"), "utf8");

describe("root Vercel entry api/tutor.ts", () => {
  it("does not re-export from the ESM apps/api workspace", () => {
    expect(entry).not.toMatch(/from\s+["'][^"']*apps\/api/);
  });
  it("is compiled as ESM: root package.json is type=module (workspace packages are ESM-only)", () => {
    const root = JSON.parse(readFileSync(resolve(__dirname, "../../../package.json"), "utf8"));
    expect(root.type).toBe("module");
  });
  it("defines GET and POST itself, using @ascend/tutor/server", () => {
    expect(entry).toMatch(/export\s+(async\s+)?function\s+GET\b/);
    expect(entry).toMatch(/export\s+(async\s+)?function\s+POST\b/);
    expect(entry).toContain("@ascend/tutor/server");
  });
});
