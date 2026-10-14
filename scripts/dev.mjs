// Development environment for testing on the phone with Expo Go before publishing a build/update.
//
//   npm run dev               Metro for Expo Go (cache cleared) + coach server, if apps/api/.env.local exists
//   npm run dev -- --tunnel   same, through a tunnel (phone on another network, firewall, VPN)
//
// Extra arguments go to `expo start`. The coach server is reachable from the phone at the PC's LAN IP;
// with --tunnel the phone cannot reach it (use `adb reverse tcp:8787 tcp:8787` or set the URL in Settings).
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const expoArgs = process.argv.slice(2);
const coachEnvFile = join(root, "apps", "api", ".env.local");

function lanIp() {
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === "IPv4" && !a.internal && /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a.address)) return a.address;
    }
  }
  return "localhost";
}

function readEnv(file) {
  const env = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

const children = [];
function run(name, args, env = {}) {
  const command = ["npm", ...args].map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(" ");
  const child = spawn(command, { cwd: root, stdio: "inherit", shell: true, env: { ...process.env, ...env } });
  child.on("exit", (code) => {
    console.log(`[dev] ${name} exited (${code ?? "signal"})`);
    shutdown(code ?? 0);
  });
  children.push(child);
}

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const c of children) if (c.exitCode === null) c.kill();
  process.exit(code);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

const mobileEnv = { EXPO_NO_TELEMETRY: "1" };
if (existsSync(coachEnvFile)) {
  const coachEnv = readEnv(coachEnvFile);
  const port = coachEnv.PORT || "8787";
  mobileEnv.EXPO_PUBLIC_TUTOR_URL = `http://${lanIp()}:${port}/api/tutor`;
  if (coachEnv.APP_TOKEN) mobileEnv.EXPO_PUBLIC_TUTOR_TOKEN = coachEnv.APP_TOKEN;
  console.log(`[dev] coach server -> ${mobileEnv.EXPO_PUBLIC_TUTOR_URL}`);
  run("coach", ["run", "dev", "--workspace", "apps/api"]);
} else {
  console.log("[dev] apps/api/.env.local not found: starting without the AI coach server (rule-based coach only).");
}

run("metro", ["run", "start", "--workspace", "apps/mobile", "--", "--go", "--clear", ...expoArgs], mobileEnv);
