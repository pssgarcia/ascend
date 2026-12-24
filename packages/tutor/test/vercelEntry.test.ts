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
const generationsJs = resolve(root, "api/tutor-generations.js");
const legacyCatchAll = resolve(root, "api/tutor/[...path].js");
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
    expect(Object.keys(vercel.functions ?? {}).sort()).toEqual(["api/billing/cancel.js", "api/billing/checkout.js", "api/billing/reconcile.js", "api/billing/webhook.js", "api/share.js", "api/summary.js", "api/tutor-generations.js", "api/tutor.js"]);
    expect(vercel.functions["api/tutor.js"].maxDuration).toBe(60);
    expect(vercel.functions["api/tutor-generations.js"].maxDuration).toBe(60);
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
    expect(fresh === js, "api/tutor-generations.js is stale: run `npm run bundle:vercel-tutor` and commit it").toBe(true);
  }, 30_000);

  it("ships an up-to-date weekly summary bundle, as long-lived as the coach and without the service key", async () => {
    const js = read(resolve(root, "api/summary.js"));
    expect(js).not.toMatch(/from\s*["']@ascend\//);
    expect(js).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(vercel.functions["api/summary.js"].maxDuration).toBe(60);
    const { bundleVercelSummary } = await import(pathToFileURL(resolve(root, "scripts/bundle-vercel-tutor.mjs")).href);
    const fresh: string = await bundleVercelSummary({ write: false });
    expect(fresh === js, "api/summary.js is stale: run `npm run bundle:vercel-tutor` and commit it").toBe(true);
  }, 30_000);

  it("ships an up-to-date link preview bundle, and sends only the services that read previews to it", async () => {
    const js = read(resolve(root, "api/share.js"));
    expect(js).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    const { bundleVercelShare } = await import(pathToFileURL(resolve(root, "scripts/bundle-vercel-tutor.mjs")).href);
    expect((await bundleVercelShare({ write: false })) === js, "api/share.js is stale: run `npm run bundle:vercel-tutor` and commit it").toBe(true);
    const at = vercel.rewrites.findIndex((r: { source: string }) => r.source === "/t/:token");
    expect(at).toBeLessThan(vercel.rewrites.findIndex((r: { destination: string }) => r.destination === "/index.html"));
    const agent = new RegExp(`^${vercel.rewrites[at].has[0].value}$`);
    for (const bot of ["WhatsApp/2.23.20.0", "WhatsApp/2.24.1 i", "facebookexternalhit/1.1 Facebot Twitterbot/1.0", "TelegramBot (like TwitterBot)"]) expect(bot).toMatch(agent);
    for (const person of ["Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1", "Mozilla/5.0 (Linux; Android 15) Chrome/140 WhatsApp/2.24"]) expect(person).not.toMatch(agent);
  }, 30_000);

  it("ships up-to-date billing bundles that carry neither the coach nor the service key", async () => {
    const { BUNDLES, bundleVercelBilling } = await import(pathToFileURL(resolve(root, "scripts/bundle-vercel-tutor.mjs")).href);
    for (const [key, fresh] of Object.entries<string>(await bundleVercelBilling({ write: false }))) {
      const { out } = BUNDLES[key];
      const js = read(resolve(root, out));
      expect(js).not.toMatch(/from\s*["'](@ascend\/|openai|@anthropic-ai)/);
      expect(js).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(fresh === js, `${out} is stale: run \`npm run bundle:vercel-tutor\` and commit it`).toBe(true);
    }
  }, 30_000);

  it("routes the gateway notifications and schedules the daily reconciliation", () => {
    expect(vercel.rewrites).toContainEqual({ source: "/api/billing/webhook/:provider", destination: "/api/billing/webhook?provider=:provider" });
    expect(vercel.crons).toEqual([{ path: "/api/billing/reconcile", schedule: "0 8 * * *" }]);
  });

  // PROD-1: the platform routed only ONE path segment to api/tutor/[...path].js, so GET :id, POST :id/ack and POST :id/retry
  // never reached the function (X-Vercel-Error NOT_FOUND). Plain functions need an explicit rewrite for a splat route.
  describe("generation mailbox routing", () => {
    const rewrites: Array<{ source: string; destination: string }> = vercel.rewrites ?? [];
    const id = "6f1c0b3e-8a52-4d1e-9d63-2f4a7c9e1b10";
    // Evaluates the path rewrites with Vercel's source syntax for what this config uses: literal segments and `:name*` (zero or more
    // segments). The SPA fallback is a regex source and is not a path rewrite, so it is skipped here.
    function apply(url: string): { destination: string } | null {
      for (const r of rewrites) {
        const star = r.source.lastIndexOf("/:");
        if (star < 0 || !r.source.endsWith("*") || !r.source.startsWith("/api/")) continue;
        const prefix = r.source.slice(0, star);
        const param = r.source.slice(star + 1); // ":path*"
        if (url !== prefix && !url.startsWith(prefix + "/")) continue;
        const rest = url.slice(prefix.length).replace(/^\/+|\/+$/g, "");
        return { destination: r.destination.replace(param, rest) };
      }
      return null;
    }

    it("does not rely on a bracket file name, which the platform matched for one segment only", () => {
      expect(existsSync(legacyCatchAll)).toBe(false);
    });

    it("sends all four mailbox routes (create, get, ack, retry) to the generation function with the path kept", () => {
      expect(apply("/api/tutor/generations")?.destination).toBe("/api/tutor-generations?path=");
      expect(apply(`/api/tutor/generations/${id}`)?.destination).toBe(`/api/tutor-generations?path=${id}`);
      expect(apply(`/api/tutor/generations/${id}/ack`)?.destination).toBe(`/api/tutor-generations?path=${id}/ack`);
      expect(apply(`/api/tutor/generations/${id}/retry`)?.destination).toBe(`/api/tutor-generations?path=${id}/retry`);
    });

    it("leaves the synchronous endpoint, other api paths and the app shell alone", () => {
      expect(apply("/api/tutor")).toBeNull();
      expect(apply("/api/tutor/other")).toBeNull();
      expect(apply("/api/tutor/generationsX")).toBeNull();
    });

    it("keeps the SPA fallback away from /api/", () => {
      expect(rewrites.some((r) => r.destination === "/index.html" && r.source.includes("(?!api/"))).toBe(true);
    });
  });
});
