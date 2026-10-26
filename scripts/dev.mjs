// Development environment for testing on the phone with Expo Go before publishing a build/update.
//
//   npm run dev               Metro for Expo Go and the web app (cache cleared) + coach server, if apps/api/.env.local exists
//   npm run dev -- --tunnel   same, through a tunnel (phone on another network, firewall, VPN)
//
// Extra arguments go to `expo start`. The coach server is reachable from the phone at the PC's LAN IP;
// with --tunnel the phone cannot reach it (use `adb reverse tcp:8787 tcp:8787` or set the URL in Settings).
// Every Expo server of this project left from an earlier session (Metro, `expo start --web` on another port, `expo
// serve` of an export) is stopped first, so no tab keeps showing an old build; any other program on the Metro or coach
// port is reported instead. The web app is served by the same Metro (http://localhost:8081); there the page removes
// the PWA service worker, which would otherwise keep serving an old bundle (public/index.html).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const expoArgs = process.argv.slice(2);
const coachEnvFile = join(root, "apps", "api", ".env.local");
const windows = process.platform === "win32";
const METRO_PORT = 8081;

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

/** The process listening on a TCP port and its command line, or undefined when the port is free. */
function portHolder(port) {
  if (windows) {
    const script = [
      `$c = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1`,
      `if ($c) { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"; "$($c.OwningProcess)|$($p.CommandLine)" }`,
    ].join("; ");
    const out = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8" }).stdout?.trim();
    if (!out) return undefined;
    const sep = out.indexOf("|");
    return { pid: Number(out.slice(0, sep)), command: out.slice(sep + 1) };
  }
  const pid = Number(spawnSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" }).stdout?.trim().split("\n")[0]);
  if (!pid) return undefined;
  return { pid, command: spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout?.trim() ?? "" };
}

/** Kills a process and everything it started (on Windows, killing the shell alone leaves Expo and the coach running). */
function killTree(pid) {
  if (windows) {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
}

/** Metro, `expo serve` or the coach server started from this repository (not some other project's dev server). */
function isOurDevServer(command) {
  const normalized = command.replace(/\\+/g, "/").toLowerCase();
  return normalized.includes(root.replace(/\\+/g, "/").toLowerCase()) && /expo\/bin\/cli"?\s+(start|serve)|dev-server\.ts/.test(normalized);
}

/** Expo servers of this repository on any port (an old `start --web --port 8099`, an `expo serve` of an export…). */
function ourExpoServers() {
  const out = windows
    ? spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ForEach-Object { "$($_.ProcessId)|$($_.CommandLine)" }`], { encoding: "utf8" }).stdout
    : spawnSync("ps", ["-eo", "pid=,command="], { encoding: "utf8" }).stdout?.replace(/^\s*(\d+)\s+/gm, "$1|");
  return (out ?? "")
    .split(/\r?\n/)
    .map((line) => ({ pid: Number(line.slice(0, line.indexOf("|"))), command: line.slice(line.indexOf("|") + 1) }))
    .filter((p) => p.pid && p.pid !== process.pid && /expo[\\/]+bin[\\/]+cli/i.test(p.command) && isOurDevServer(p.command));
}

function stopEarlierExpoServers() {
  for (const p of ourExpoServers()) {
    console.log(`[dev] stopping an earlier Expo server of this project (pid ${p.pid}): expo ${p.command.replace(/^.*cli"?\s*/, "")}`);
    killTree(p.pid);
  }
}

/** Frees a port held by an earlier session of this project; exits with an explanation if another program holds it. */
function freePort(port, what) {
  const holder = portHolder(port);
  if (!holder) return;
  if (!isOurDevServer(holder.command)) {
    console.error(`[dev] port ${port} (${what}) is used by another program (pid ${holder.pid}): ${holder.command || "unknown"}`);
    console.error(`[dev] close it and run again (${windows ? `taskkill /PID ${holder.pid} /T /F` : `kill ${holder.pid}`}).`);
    process.exit(1);
  }
  console.log(`[dev] stopping an earlier dev session on port ${port} (${what}, pid ${holder.pid})`);
  killTree(holder.pid);
  for (let i = 0; i < 20 && portHolder(port); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
}

const children = [];
function run(name, args, env = {}) {
  const command = ["npm", ...args].map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(" ");
  // POSIX: own process group, so shutdown can signal npm, the shell and the server together.
  const child = spawn(command, { cwd: root, stdio: "inherit", shell: true, detached: !windows, env: { ...process.env, ...env } });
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
  for (const c of children) if (c.exitCode === null && c.pid) killTree(c.pid);
  process.exit(code);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
process.on("SIGHUP", () => shutdown(0));

const mobileEnv = { EXPO_NO_TELEMETRY: "1" };
const coachEnv = existsSync(coachEnvFile) ? readEnv(coachEnvFile) : undefined;
const coachPort = Number(coachEnv?.PORT || 8787);

stopEarlierExpoServers();
freePort(METRO_PORT, "Metro");
if (coachEnv) freePort(coachPort, "coach server");

if (coachEnv) {
  mobileEnv.EXPO_PUBLIC_TUTOR_URL = `http://${lanIp()}:${coachPort}/api/tutor`;
  if (coachEnv.APP_TOKEN) mobileEnv.EXPO_PUBLIC_TUTOR_TOKEN = coachEnv.APP_TOKEN;
  console.log(`[dev] coach server -> ${mobileEnv.EXPO_PUBLIC_TUTOR_URL}`);
  run("coach", ["run", "dev", "--workspace", "apps/api"]);
} else {
  console.log("[dev] apps/api/.env.local not found: starting without the AI coach server (rule-based coach only).");
}

console.log(`[dev] web app: http://localhost:${METRO_PORT} (same Metro, cache cleared)`);
run("metro", ["run", "start", "--workspace", "apps/mobile", "--", "--go", "--clear", ...expoArgs], mobileEnv);
