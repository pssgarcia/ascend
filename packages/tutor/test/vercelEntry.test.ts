import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// Vercel compiles the files in api/ but neither ships nor transpiles workspace packages whose exports point at
// raw .ts (production failed with ERR_MODULE_NOT_FOUND for @ascend/tutor/src/server.ts). So the deployed
// function is a committed esbuild bundle, api/tutor.js, with @ascend/* inlined and npm deps left external.
// Regenerate it with `npm run bundle:vercel-tutor` after changing the handler or the workspace code it inlines.
const root = resolve(__dirname, "../../..");
const entryTs = resolve(root, "api/tutor.ts");
const entryJs = resolve(root, "api/tutor.js");
const generationsJs = resolve(root, "api/tutor/[...path].js");
const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const vercel = JSON.parse(readFileSync(resolve(root, "vercel.json"), "utf8"));

describe("root Vercel entry api/tutor", () => {
  it("root package.json is type=module (workspace packages are ESM-only)", () => {
    expect(pkg.type).toBe("module");
  });

  it("does not re-export from apps/api", () => {
    expect(read(entryTs) + read(entryJs)).not.toMatch(/from\s+["'][^"']*apps\/api/);
  });

  it("does not deploy an unbundled api/tutor.ts next to the bundle", () => {
    expect(existsSync(entryTs)).toBe(false);
  });

  it("ships a bundled api/tutor.js (workspace TS inlined; no runtime @ascend/* import)", () => {
    expect(existsSync(entryJs)).toBe(true);
    const js = read(entryJs);
    expect(js).toMatch(/export\s+(async\s+)?function\s+GET\b|export\s*\{[^}]*\bGET\b/);
    expect(js).toMatch(/export\s+(async\s+)?function\s+POST\b|export\s*\{[^}]*\bPOST\b/);
    expect(js).not.toMatch(/from\s*["']@ascend\//);
    expect(js).not.toMatch(/import\(\s*["']@ascend\//);
    expect(js).not.toContain("@ascend/tutor/server");
    expect(js).not.toContain("@ascend/tutor/src/");
  });

  it("vercel buildCommand runs the tutor bundle step before the web build", () => {
    const cmd = String(vercel.buildCommand);
    expect(cmd).toMatch(/bundle:vercel-tutor/);
    expect(cmd.indexOf("bundle:vercel-tutor")).toBeLessThan(cmd.indexOf("build:web"));
    // Both coach functions state their own duration: the generation catch-all is not covered by the tutor.js rule.
    expect(Object.keys(vercel.functions ?? {}).sort()).toEqual(["api/tutor.js", "api/tutor/*.js"]);
    expect(vercel.functions["api/tutor.js"].maxDuration).toBe(60);
    expect(vercel.functions["api/tutor/*.js"].maxDuration).toBe(60);
  });

  it("committed api/tutor.js is up to date with its sources (run `npm run bundle:vercel-tutor`)", async () => {
    const script = resolve(root, "scripts/bundle-vercel-tutor.mjs");
    expect(existsSync(script)).toBe(true);
    const { bundleVercelTutor } = await import(pathToFileURL(script).href);
    const fresh: string = await bundleVercelTutor({ write: false });
    expect(fresh === read(entryJs), "api/tutor.js is stale: run `npm run bundle:vercel-tutor` and commit it").toBe(true);
  }, 30_000);
  it("ships a bundled generation catch-all with no runtime @ascend/* import, the service key read only there, and is up to date", async () => {
    expect(existsSync(generationsJs)).toBe(true);
    const js = read(generationsJs);
    expect(js).toMatch(/export\s+(async\s+)?function\s+GET\b|export\s*\{[^}]*\bGET\b/);
    expect(js).toMatch(/export\s+(async\s+)?function\s+POST\b|export\s*\{[^}]*\bPOST\b/);
    expect(js).not.toMatch(/from\s*["']@ascend\//);
    expect(js).toContain("SUPABASE_SERVICE_ROLE_KEY");
    // The synchronous function never needs (or sees) the service key.
    expect(read(entryJs)).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    const { bundleVercelGenerations } = await import(pathToFileURL(resolve(root, "scripts/bundle-vercel-tutor.mjs")).href);
    const fresh: string = await bundleVercelGenerations({ write: false });
    expect(fresh === js, "api/tutor/[...path].js is stale: run `npm run bundle:vercel-tutor` and commit it").toBe(true);
  }, 30_000);
});
