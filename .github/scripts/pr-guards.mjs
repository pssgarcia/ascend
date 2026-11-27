// Pull request guards (#122). Usage: node .github/scripts/pr-guards.mjs <base-ref> <head-ref>
// 1. Migrations already on main are never edited, deleted or renamed, and the numbering has no gaps or repeats: the
//    push to main applies the new ones in production (supabase/migrate) and records a checksum of each.
// 2. A PR that changes behaviour code updates a living spec in docs/specs/ (CLAUDE.md, "Fluxo de trabalho"), or one of
//    its commits says why not with the trailer `Spec-Change: none (<reason>)`.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MIGRATIONS = "supabase/migrations/";
const NAME = /^(\d{4})_[a-z0-9_]+\.sql$/;

/**
 * @param {{ status: string, path: string, newPath?: string }[]} changes `git diff --name-status` against the base
 * @param {string[]} headFiles the .sql file names in supabase/migrations at the head
 */
export function migrationProblems(changes, headFiles) {
  const problems = [];
  for (const { status, path, newPath } of changes) {
    if (!path.startsWith(MIGRATIONS) || status === "A") continue;
    const verb = status.startsWith("R") ? `renamed to ${newPath}` : status === "D" ? "deleted" : "edited";
    problems.push(`${path} is on main and was ${verb}: write a new migration instead`);
  }
  const seen = new Map();
  for (const file of headFiles) {
    const m = NAME.exec(file);
    if (!m) {
      problems.push(`${MIGRATIONS}${file}: name must be NNNN_lower_snake.sql`);
      continue;
    }
    if (seen.has(m[1])) problems.push(`migration number ${m[1]} used twice (${seen.get(m[1])}, ${file})`);
    seen.set(m[1], file);
  }
  const numbers = [...seen.keys()].map(Number).sort((a, b) => a - b);
  numbers.forEach((n, i) => {
    if (n !== i + 1) problems.push(`migration ${String(i + 1).padStart(4, "0")} is missing (found ${String(n).padStart(4, "0")} next)`);
  });
  return problems;
}

const BEHAVIOUR = [/^packages\/[^/]+\/src\//, /^apps\/api\/src\//, /^apps\/mobile\/src\//, /^supabase\/migrations\//];
const isTest = (path) => /(^|\/)test\//.test(path) || /\.test\.[cm]?[jt]sx?$/.test(path);
const TRAILER = /^Spec-Change:\s*none\s*\(\s*\S[^)]*\)\s*$/im;

/**
 * @param {string[]} changed paths changed by the PR
 * @param {string[]} messages full messages of the PR's commits
 */
export function specProblems(changed, messages) {
  if (changed.some((p) => p.startsWith("docs/specs/"))) return [];
  const behaviour = changed.filter((p) => BEHAVIOUR.some((re) => re.test(p)) && !isTest(p));
  if (behaviour.length === 0 || messages.some((m) => TRAILER.test(m))) return [];
  return [
    `behaviour code changed without a docs/specs/ update (${behaviour.slice(0, 5).join(", ")}${behaviour.length > 5 ? ", …" : ""}). ` +
      "Update the area's spec, or add the trailer `Spec-Change: none (<reason>)` to a commit message.",
  ];
}

function main() {
  const [base, head] = process.argv.slice(2);
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  const range = `${base}...${head}`;
  const changes = git("diff", "--name-status", "--find-renames", range)
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [status, path, newPath] = line.split("\t");
      return { status, path, newPath };
    });
  const changed = changes.flatMap((c) => (c.newPath ? [c.path, c.newPath] : [c.path]));
  const messages = git("log", "--format=%B%x00", `${base}..${head}`).split("\0");
  const headFiles = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql"));

  const problems = [...migrationProblems(changes, headFiles), ...specProblems(changed, messages)];
  const added = changes.filter((c) => c.status === "A" && c.path.startsWith(MIGRATIONS)).map((c) => c.path);
  if (added.length) console.log(`New migrations, applied in production on the push to main: ${added.join(", ")}`);
  for (const p of problems) console.log(`::error title=PR guard::${p}`);
  if (problems.length) process.exit(1);
  console.log("PR guards passed");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
