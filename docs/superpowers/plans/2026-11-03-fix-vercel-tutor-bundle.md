# Fix Vercel /api/tutor ERR_MODULE_NOT_FOUND Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make production `GET/POST /api/tutor` load without `ERR_MODULE_NOT_FOUND` for `@ascend/tutor/src/server.ts` on Vercel.

**Architecture:** After #35, root `api/tutor.ts` is ESM and imports `@ascend/tutor/server`, whose `package.json` `"exports"` point at raw `.ts` sources. Vercel compiles `api/tutor.ts` → `api/tutor.js` but does **not** transpile or reliably ship those workspace `.ts` files into `/var/task`, so Node fails with `Cannot find module '/var/task/node_modules/@ascend/tutor/src/server.ts'`. Fix by **esbuild-bundling** the Vercel entry (inline `@ascend/*` workspace packages; keep real npm deps external), emit `api/tutor.js`, stop deploying the unbundled `.ts` entry as the live function source, and run the bundle step in `vercel.json` `buildCommand` before the web build.

**Tech Stack:** esbuild, Vercel serverless `api/`, npm workspaces (`@ascend/tutor`, `@ascend/domain`), `@vercel/functions`, Vitest.

## Global Constraints

- Branch from current `main` (`1784ba6` / #35). Do **not** commit on `main`; use `fix/vercel-tutor-bundle` (or similar).
- Code/commits in English; talk to Pedro in pt-BR if needed.
- Do **not** merge without Pedro's explicit approval (open PR only).
- Do **not** invent or commit API keys. Note that Production still lacks `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` — after this fix, `GET` may return `configured:false` (200) until he adds a key; that is OK. A 500 is not.
- Prefer minimal diff; no drive-by refactors; keep business logic in `@ascend/tutor`.
- No agent attribution in commits or PR body (`Co-Authored-By`, "Generated with…", etc.).
- `FEATURES.coach` stays `false`.
- TDD: extend the vercel entry guard so a bare `@ascend/tutor/server` import in the **deployed** function entry fails the test once we require a bundled JS entry (or assert the bundle script / build output exists and does not leave unresolved `@ascend/*.ts` paths).

## Evidence (do not re-litigate)

Production stderr after #35 READY deploy:
`Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/var/task/node_modules/@ascend/tutor/src/server.ts' imported from /var/task/api/tutor.js`

---

### Task 1: Failing guard for unbundled workspace `.ts` entry

**Files:**
- Modify: `packages/tutor/test/vercelEntry.test.ts`
- Read: `api/tutor.ts`, `package.json`, `vercel.json`, `packages/tutor/package.json`

**Interfaces:**
- Consumes: current root entry + vercelEntry test style (readFileSync + string asserts).
- Produces: RED tests that fail while the **deployed** Vercel handler is still unbundled TypeScript importing `@ascend/tutor/server` (workspace `.ts` export).

- [ ] **Step 1: Write the failing tests**

Extend `packages/tutor/test/vercelEntry.test.ts` with assertions that match the intended end state:

```ts
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../../..");
const entryTs = resolve(root, "api/tutor.ts");
const entryJs = resolve(root, "api/tutor.js");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const vercel = JSON.parse(readFileSync(resolve(root, "vercel.json"), "utf8"));

describe("root Vercel entry api/tutor", () => {
  it("root package.json is type=module", () => {
    expect(pkg.type).toBe("module");
  });

  it("does not re-export from apps/api", () => {
    const src = existsSync(entryTs) ? readFileSync(entryTs, "utf8") : "";
    const js = existsSync(entryJs) ? readFileSync(entryJs, "utf8") : "";
    expect(src + js).not.toMatch(/from\s+["'][^"']*apps\/api/);
  });

  it("ships a bundled api/tutor.js (workspace TS is inlined; no runtime @ascend/tutor/server import)", () => {
    expect(existsSync(entryJs)).toBe(true);
    const js = readFileSync(entryJs, "utf8");
    expect(js).toMatch(/export\s+(async\s+)?function\s+GET\b|export\s*\{[^}]*\bGET\b/);
    expect(js).toMatch(/export\s+(async\s+)?function\s+POST\b|export\s*\{[^}]*\bPOST\b/);
    // Bundled output must not resolve workspace packages to raw .ts at runtime
    expect(js).not.toContain("@ascend/tutor/server");
    expect(js).not.toContain("@ascend/tutor/src/");
  });

  it("vercel buildCommand runs the tutor bundle step before the web build", () => {
    expect(String(vercel.buildCommand)).toMatch(/bundle:vercel-tutor|bundle-vercel-tutor/);
  });
});
```

Adjust exact regexes if the bundle uses `export { GET, POST }` — keep the spirit: **bundled JS exists**, no live `@ascend/tutor/server` string left for Node to resolve to `.ts`.

- [ ] **Step 2: Run and confirm RED**

```bash
cd /home/pedrosoares/Documentos/ascend
npm test -w @ascend/tutor -- test/vercelEntry.test.ts
```

Expected: FAIL because `api/tutor.js` does not exist and/or `buildCommand` lacks the bundle step.

- [ ] **Step 3: Commit**

```bash
git checkout -b fix/vercel-tutor-bundle
git add packages/tutor/test/vercelEntry.test.ts
git commit -m "test: require bundled Vercel api/tutor.js (no workspace .ts at runtime)"
```

Verify commit message has **no** Co-Authored-By / agent trailers.

---

### Task 2: esbuild bundle script + source layout

**Files:**
- Create: `scripts/bundle-vercel-tutor.mjs`
- Create or keep source: move current handler body from `api/tutor.ts` to `apps/api/src/vercel-tutor.ts` (preferred) **or** keep a source file `api/_tutor-entry.ts` outside Vercel's default if needed — **do not** leave an unbundled `api/tutor.ts` that Vercel will compile instead of/in addition to the JS bundle.
- Create: `api/tutor.js` via the script (generated; may be gitignored **or** committed — prefer **generated in CI/Vercel build**, and also generate locally for the guard test).
- Modify: root `package.json` — add `esbuild` (devDependency) and script `"bundle:vercel-tutor": "node scripts/bundle-vercel-tutor.mjs"`.
- Modify: `vercel.json` — prepend bundle to `buildCommand`.
- Modify: `apps/api/package.json` only if needed so `@vercel/functions` remains resolvable; if the bundle externalizes `@vercel/functions`, ensure it is installed at the deploy root (add to **root** `dependencies` if NFT would otherwise omit it when the only importer is the bundled file — prefer listing `@vercel/functions` and the AI SDKs that stay external on root or keep them reachable via workspaces).

**Interfaces:**
- Consumes: handler source with same behavior as current `api/tutor.ts` (GET → `tutorStatus`, POST → rate limit + `handleTutorRequest` + `waitUntil`).
- Produces: `api/tutor.js` ESM bundle; workspace `@ascend/*` **inlined**; externalize at least: `@anthropic-ai/sdk`, `@anthropic-ai/sdk/*`, `openai`, `openai/*`, `zod`, `@vercel/functions`.

- [ ] **Step 1: Add esbuild + script**

Root `package.json` scripts addition:

```json
"bundle:vercel-tutor": "node scripts/bundle-vercel-tutor.mjs"
```

Install (from repo root):

```bash
npm install -D esbuild -w ai-fitness-tutor
```

(or equivalent without breaking workspaces — `npm install -D esbuild` at root).

- [ ] **Step 2: Write `scripts/bundle-vercel-tutor.mjs`**

```js
import * as esbuild from "esbuild";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outfile = resolve(root, "api/tutor.js");
mkdirSync(dirname(outfile), { recursive: true });

await esbuild.build({
  absWorkingDir: root,
  entryPoints: [resolve(root, "apps/api/src/vercel-tutor.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  legalComments: "none",
  // Workspace packages must be inlined (they export .ts).
  packages: "bundle",
  external: [
    "@anthropic-ai/sdk",
    "@anthropic-ai/sdk/*",
    "openai",
    "openai/*",
    "zod",
    "@vercel/functions",
  ],
  logLevel: "info",
});

console.log("wrote", outfile);
```

If esbuild `packages: "bundle"` + `external` array interaction differs by version: use `bundle: true` and the `external` list only (do **not** mark `@ascend/*` external).

- [ ] **Step 3: Move handler source to `apps/api/src/vercel-tutor.ts`**

Copy the current body of `api/tutor.ts` (GET/POST + rate limiters + env) into `apps/api/src/vercel-tutor.ts`. Delete `api/tutor.ts` so Vercel does not dual-build TS+JS.

Ensure `apps/api` still typechecks (path/tsconfig includes `src/`).

- [ ] **Step 4: Wire `vercel.json`**

```json
"buildCommand": "npm run bundle:vercel-tutor && npm run build:web -w @ascend/mobile"
```

Keep `functions` key pointing at the deployed file. If Vercel expects `api/tutor.js`:

```json
"functions": {
  "api/tutor.js": { "maxDuration": 60 }
}
```

(remove the old `api/tutor.ts` functions entry).

- [ ] **Step 5: Ensure externals install on Vercel**

Root or a workspace that always installs must depend on `@vercel/functions`, `@anthropic-ai/sdk`, `openai` (already on `@ascend/tutor`). If the bundled entry is the only consumer of `@vercel/functions` from root's perspective, add `"@vercel/functions": "^3.10.1"` to **root** `dependencies` (same range as `apps/api`) so `npm ci` at install root keeps it in the deployment.

- [ ] **Step 6: Run bundle locally + tests GREEN**

```bash
npm run bundle:vercel-tutor
npm test -w @ascend/tutor -- test/vercelEntry.test.ts
npm test -w @ascend/tutor
```

Expected: vercelEntry GREEN; existing tutor suite GREEN.

- [ ] **Step 7: Commit**

```bash
git add scripts/bundle-vercel-tutor.mjs apps/api/src/vercel-tutor.ts api/tutor.js package.json package-lock.json vercel.json
git add -u api/tutor.ts packages/tutor/test/vercelEntry.test.ts
# If api/tutor.js is gitignored, ensure the ignore is intentional and CI/Vercel always builds it;
# prefer committing the generator + proving the test runs bundle first via npm test script hook if needed.
git commit -m "fix: bundle Vercel api/tutor so workspace TS is not loaded at runtime"
```

**Recommendation:** do **not** commit the large `api/tutor.js` if noisy — instead make the `@ascend/tutor` test script (or vercelEntry test setup) run `npm run bundle:vercel-tutor` first, and rely on Vercel `buildCommand`. If the test needs the file present, run the bundle in the test's `beforeAll` via `execSync` or document `npm run bundle:vercel-tutor` as a prerequisite in the test file comment and in the workspace test script:

```json
"test": "npm run bundle:vercel-tutor --workspace=ai-fitness-tutor || npm run bundle:vercel-tutor; vitest run"
```

Prefer a root `pretest` only if it does not slow unrelated workspaces too much; simplest: call the bundle script at the start of `vercelEntry.test.ts` with `execSync("npm run bundle:vercel-tutor", { cwd: root, stdio: "inherit" })` inside `beforeAll`.

---

### Task 3: Verify + PR (no merge)

- [ ] **Step 1:** Full relevant tests green (`@ascend/tutor`, `@ascend/api` typecheck if applicable).
- [ ] **Step 2:** `git log -1 --format=%B` — strip any agent trailers if present.
- [ ] **Step 3:** Push and open PR to `main`:

```bash
git push -u origin HEAD
gh pr create --title "fix: bundle Vercel api/tutor (ERR_MODULE_NOT_FOUND)" --body "$(cat <<'EOF'
## Problem
After #35, production still 500s:

\`ERR_MODULE_NOT_FOUND: Cannot find module '/var/task/node_modules/@ascend/tutor/src/server.ts' imported from /var/task/api/tutor.js\`

Vercel compiles the root entry but does not ship/transpile workspace \`.ts\` exports.

## Fix
esbuild-bundle the handler into \`api/tutor.js\` (inline \`@ascend/*\`; externalize real npm deps). \`vercel.json\` \`buildCommand\` runs \`bundle:vercel-tutor\` before the web build. Source lives at \`apps/api/src/vercel-tutor.ts\`.

## After merge (Pedro)
1. Confirm Production deploy READY.
2. \`GET https://ascend-one-amber.vercel.app/api/tutor\` → **200 JSON** (not 500). \`configured:false\` is OK until a provider key is set.
3. Anonymous \`POST /api/tutor\` → **401** (or **503** if status treats missing key that way — not 500 from module load).
4. Add \`ANTHROPIC_API_KEY\` or \`OPENAI_API_KEY\` in Vercel Production when ready for \`configured:true\`.

Do not merge without Pedro.
EOF
)"
```

- [ ] **Step 4:** Report PR URL + branch. Do **not** merge. Do **not** claim production is fixed until Pedro merges and live GET is rechecked.

## Done when

- PR open against `main`, tests green, deployed entry is bundled JS without runtime `@ascend/tutor/server` → `.ts`.
- Pedro merges himself; then live acceptance (separate todo) for GET/POST.

## Out of scope

- Turning `FEATURES.coach` on.
- Adding provider API keys (Pedro / Vercel dashboard).
- Etapa 1+ product work.
