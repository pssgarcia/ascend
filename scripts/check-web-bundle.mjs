// Fails when server-only coach code ends up in an exported app bundle (D61): the prompt, the coach loop and
// the model gateways live in @ascend/tutor/server and must never ship to users.
// Usage: node scripts/check-web-bundle.mjs <export dir>   (run after `expo export`; build:web does it)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// Text that only exists in packages/tutor/src/prompt.ts, ask.ts and server.ts.
const MARKERS = ["<training_context>", "You are the training coach", "previous_attempt_problems", "consume_coach_quota", "ScriptedGateway has no more outputs", "You are the analysis coach", "The ENGINE alone prescribes training", "No private (zero data retention) model endpoint", "SUPABASE_SERVICE_ROLE_KEY", "coach_gen_accept", "coach_gen_finish", "coach_gen_claim", "coach_coordinator_secret", "coach_request_end"];

const root = process.argv[2];
if (!root) {
  console.error("usage: node scripts/check-web-bundle.mjs <export dir>");
  process.exit(2);
}

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(js|hbc|html|map)$/.test(name)) yield p;
  }
}

const found = [];
let scanned = 0;
for (const file of files(root)) {
  scanned++;
  const text = readFileSync(file, "latin1");
  for (const m of MARKERS) if (text.includes(m)) found.push(`${file}: "${m}"`);
}
if (scanned === 0) {
  console.error(`check-web-bundle: no bundle files under ${root}`);
  process.exit(1);
}
if (found.length) {
  console.error("check-web-bundle: server-only coach code found in the app bundle:\n" + found.join("\n"));
  process.exit(1);
}
console.log(`check-web-bundle: ${scanned} files clean`);
