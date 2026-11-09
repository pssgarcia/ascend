// Operator-only smoke of the deployed coach route. DEFAULT IS A DRY RUN: it prints the plan and never opens a socket.
//
//   node scripts/smoke-coach-production.mjs                       # dry run (no network, no token read)
//   node scripts/smoke-coach-production.mjs --execute --approved-run-id=<record> --base-url=https://<approved origin> \
//        --max-calls=4 --budget-usd=0.05 --price-input-per-mtok=<ceiling> --price-output-per-mtok=<ceiling> [--output=report.json]
//
// A live run also needs ASCEND_SMOKE_OWNER_ACCESS_TOKEN (short-lived owner token, never an argument) and
// ASCEND_SMOKE_APPROVED_ORIGIN (the origin from the approval record, which must equal --base-url). Pedro's explicit
// approval of target, date, scenarios, budget and the normal production quota writes is required BEFORE any live run;
// these flags are not that approval. Never wired into CI.
import * as esbuild from "esbuild";
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Bundles the TypeScript smoke logic in memory (no files written) so the real RemoteCoach and schemas are used. */
async function load() {
  const out = await esbuild.build({
    absWorkingDir: root,
    entryPoints: ["packages/tutor/src/productionSmoke.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    target: "node20",
    logLevel: "silent",
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
}

export async function main(argv, env, fetchImpl = fetch, print = (s) => console.log(s)) {
  const smoke = await load();
  let config;
  try {
    config = smoke.parseSmokeArgs(argv, env);
    if (!config.execute) {
      // Dry run: ignores the token entirely and prints only planned scenario metadata.
      print(JSON.stringify(smoke.planDryRun(config), null, 2));
      return 0;
    }
    const report = await smoke.runSmoke({ config, env, fetchImpl });
    const text = JSON.stringify(report, null, 2);
    if (config.output) writeFileSync(resolve(process.cwd(), config.output), text + "\n");
    print(text);
    return report.stoppedBecause ? 2 : 0;
  } catch (e) {
    if (e instanceof smoke.SmokeConfigError) {
      print(JSON.stringify({ mode: "refused", reason: e.message }));
      return 1;
    }
    // Never print the error object: it could carry request details.
    print(JSON.stringify({ mode: "failed", reason: "unexpected error" }));
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
