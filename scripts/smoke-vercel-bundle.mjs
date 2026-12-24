// Boots the committed Vercel bundles in plain Node, the way the platform loads them, and makes requests
// that never reach a model or the network. vercelEntry.test.ts checks the bundles' text under vitest, whose own
// module loader hides load-time failures such as ERR_REQUIRE_ESM; this catches them before a deploy (#112).
// Usage: node scripts/smoke-vercel-bundle.mjs [bundle.js ...]  (defaults to every committed bundle)
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const CHECKS = {
  "api/tutor.js": async (mod) => {
    const status = await mod.GET();
    expectStatus("GET /api/tutor", status, 200);
    const body = await status.json();
    if (typeof body.generations !== "boolean") throw new Error(`GET /api/tutor: unexpected body ${JSON.stringify(body)}`);
    const bad = await mod.POST(new Request("http://smoke.local/api/tutor", { method: "POST", body: "{" }));
    expectStatus("POST /api/tutor with invalid JSON", bad, 400);
  },
  "api/tutor-generations.js": async (mod) => {
    const missing = await mod.GET(new Request("http://smoke.local/api/tutor-generations?path=nope/nope/nope"));
    expectStatus("GET unknown generation route", missing, 404);
    const unconfigured = await mod.GET(new Request("http://smoke.local/api/tutor-generations?path=6f1c0b3e-8a52-4d1e-9d63-2f4a7c9e1b10"));
    expectStatus("GET generation without the store settings", unconfigured, 503);
  },
  "api/summary.js": async (mod) => {
    const post = (body) => mod.POST(new Request("http://smoke.local/api/summary", { method: "POST", body }));
    expectStatus("POST /api/summary with invalid JSON", await post("{"), 400);
    expectStatus("POST /api/summary without the settings", await post("{}"), 503);
  },
  "api/share.js": async (mod) => {
    expectStatus("GET /api/share without the settings", await mod.GET(new Request("http://smoke.local/api/share?token=x")), 200);
  },
  "api/billing/checkout.js": async (mod) => {
    const unconfigured = await mod.POST(new Request("http://smoke.local/api/billing/checkout", { method: "POST", body: "{}" }));
    expectStatus("POST checkout without the billing settings", unconfigured, 503);
  },
  "api/billing/cancel.js": async (mod) => {
    const unconfigured = await mod.POST(new Request("http://smoke.local/api/billing/cancel", { method: "POST", body: "{}" }));
    expectStatus("POST cancel without the billing settings", unconfigured, 503);
  },
  "api/billing/webhook.js": async (mod) => {
    const unconfigured = await mod.POST(new Request("http://smoke.local/api/billing/webhook?provider=web_mock", { method: "POST", body: "{}" }));
    expectStatus("POST webhook without the billing settings", unconfigured, 503);
  },
  "api/billing/reconcile.js": async (mod) => {
    expectStatus("GET reconcile without the billing settings", await mod.GET(new Request("http://smoke.local/api/billing/reconcile")), 503);
  },
};

function expectStatus(label, response, expected) {
  if (response.status !== expected) throw new Error(`${label}: expected ${expected}, got ${response.status}`);
}

async function smoke(file) {
  const mod = await import(pathToFileURL(resolve(root, file)).href);
  await CHECKS[file]?.(mod);
}

// Each bundle runs in its own child process with the coach, billing and Supabase settings removed, so no real key is read
// and a module that only loads because another one already did cannot pass.
if (process.env.SMOKE_CHILD) {
  await smoke(process.env.SMOKE_CHILD);
} else {
  const files = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(CHECKS);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TUTOR_|SUPABASE_|COACH_|BILLING_|CRON_)/.test(k)));
  let failed = false;
  for (const file of files) {
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { cwd: root, env: { ...env, SMOKE_CHILD: file }, encoding: "utf8" });
    if (run.status === 0) {
      console.log(`ok   ${file}`);
    } else {
      failed = true;
      console.error(`FAIL ${file}\n${run.stderr || run.stdout}`);
    }
  }
  process.exit(failed ? 1 : 0);
}
