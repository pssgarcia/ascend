// Decides whether a push to main may ship as an EAS Update (D41).
// Usage: node .github/scripts/release-check.mjs <base-sha> <head-sha>
// Writes publish=true|false and reason=... to $GITHUB_OUTPUT.
// An update must never carry a native change: old APKs would run JS they cannot support.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const [base, head] = process.argv.slice(2);
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const show = (sha, path) => {
  try {
    return JSON.parse(git("show", `${sha}:${path}`));
  } catch {
    return null;
  }
};
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function decide() {
  const changed = git("diff", "--name-only", base, head).split("\n").filter(Boolean);
  const appCode = changed.filter(
    (f) =>
      (f.startsWith("apps/mobile/") || f.startsWith("packages/")) &&
      !f.startsWith("apps/mobile/public/") &&
      !/(^|\/)test\//.test(f) &&
      !/\.test\.tsx?$/.test(f) &&
      !f.endsWith(".md"),
  );
  if (appCode.length === 0) return { publish: false, reason: "no app code changed" };

  const appBefore = show(base, "apps/mobile/app.json")?.expo ?? {};
  const appAfter = show(head, "apps/mobile/app.json")?.expo ?? {};
  if (appBefore.version !== appAfter.version) {
    return { publish: false, reason: `version changed to ${appAfter.version}: build a new APK` };
  }
  const { web: _wb, ...nativeBefore } = appBefore;
  const { web: _wa, ...nativeAfter } = appAfter;
  if (!same(nativeBefore, nativeAfter)) {
    return { publish: false, reason: "native config in app.json changed: build a new APK (bump version)" };
  }
  const depsBefore = show(base, "apps/mobile/package.json")?.dependencies;
  const depsAfter = show(head, "apps/mobile/package.json")?.dependencies;
  if (!same(depsBefore, depsAfter)) {
    return { publish: false, reason: "app dependencies changed: check for native modules, then build or force an update" };
  }
  if (!same(show(base, "apps/mobile/eas.json"), show(head, "apps/mobile/eas.json"))) {
    return { publish: false, reason: "eas.json changed: check it, then build or force an update" };
  }
  return { publish: true, reason: `${appCode.length} app file(s) changed` };
}

const { publish, reason } = decide();
console.log(`publish=${publish} (${reason})`);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `publish=${publish}\nreason=${reason}\n`);
}
