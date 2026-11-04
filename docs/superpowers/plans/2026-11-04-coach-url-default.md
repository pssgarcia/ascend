# Coach URL default (no Settings) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Native coach uses production tutor URL via a single `ASCEND_PUBLIC_BASE_URL` constant; remove Settings server UI; env override only.

**Architecture:** `resolveCoachUrl` prefers `EXPO_PUBLIC_TUTOR_URL`, else web relative path, else `${ASCEND_PUBLIC_BASE_URL}/api/tutor`. Settings no longer edits `coachUrl`. Stale localhost persisted values migrate to the new default on load.

**Tech Stack:** Expo / React Native, Jest, TypeScript, Ascend monorepo `apps/mobile`.

## Global Constraints
- No Co-Authored-By / agent trailers in commits or PR body.
- Prefer Create a merge commit later (do not squash); open a normal PR.
- Do not flip `FEATURES.coach`.
- Do not change server/tutor API contract.
- Standing: branch off up-to-date `main`; PR-only until Pedro merges.

---

### Task 1: BASE_URL + resolveCoachUrl + tests

**Files:**
- Create: `apps/mobile/src/core/publicBaseUrl.ts`
- Modify: `apps/mobile/src/core/clientSettings.ts`
- Modify: `apps/mobile/test/clientSettings.test.ts`

**Interfaces:**
- Produces: `export const ASCEND_PUBLIC_BASE_URL = "https://ascend-one-amber.vercel.app" as const;`
- Produces: `resolveCoachUrl` behavior as in design; `defaultCoachUrl()` unchanged signature.

- [ ] **Step 1: Write failing tests** in `apps/mobile/test/clientSettings.test.ts`

Replace native-without-env expectations so they expect `${ASCEND_PUBLIC_BASE_URL}/api/tutor` (import the constant). Keep env override + web `/api/tutor` cases. Add a case that trimmed env wins over base.

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd C:/dev/ascend/apps/mobile && npx jest test/clientSettings.test.ts --no-coverage
```

- [ ] **Step 3: Implement**

`publicBaseUrl.ts`:
```ts
/** Production public origin for the Ascend PWA / API host. Change here if the domain moves. */
export const ASCEND_PUBLIC_BASE_URL = "https://ascend-one-amber.vercel.app" as const;
```

`clientSettings.ts` `resolveCoachUrl`:
```ts
import { ASCEND_PUBLIC_BASE_URL } from "./publicBaseUrl";

export function resolveCoachUrl(fromEnv: string | undefined, platform: string): string {
  const trimmed = fromEnv?.trim();
  if (trimmed) return trimmed;
  if (platform === "web") return "/api/tutor";
  return `${ASCEND_PUBLIC_BASE_URL}/api/tutor`;
}
```

On `createClientSettings` load, after merging JSON: if `current.coachUrl` is falsy or matches localhost/127.0.0.1/10.0.2.2, set `current.coachUrl = defaultCoachUrl()` and persist.

- [ ] **Step 4: Run tests — expect PASS**

```bash
cd C:/dev/ascend/apps/mobile && npx jest test/clientSettings.test.ts --no-coverage
```

- [ ] **Step 5: Commit** (no agent trailers)

```bash
git add apps/mobile/src/core/publicBaseUrl.ts apps/mobile/src/core/clientSettings.ts apps/mobile/test/clientSettings.test.ts
git commit -m "fix(mobile): default native coach URL from ASCEND_PUBLIC_BASE_URL"
```

---

### Task 2: Remove Settings Coach server UI + gate tests

**Files:**
- Modify: `apps/mobile/src/screens/Settings.tsx` (remove Coach server block + unused state/handlers for url/testCoach if only used there)
- Modify: `apps/mobile/test/coach-gate.test.tsx` (Settings section: assert "Coach server" is null for owner)

- [ ] **Step 1: Update failing/adjusting test** — owner Settings must NOT show "Coach server".

- [ ] **Step 2: Run** `npx jest test/coach-gate.test.tsx --no-coverage` — expect FAIL on old assertion.

- [ ] **Step 3: Remove UI block** `{isCoachUnlocked(...) ? ( ... Coach server ... ) : null}` and dead imports/state (`url`, `setUrl`, `testCoach`, `testing` if unused). Keep `isCoachUnlocked` import only if still needed elsewhere in Settings; remove if not.

- [ ] **Step 4: Run coach-gate + clientSettings tests PASS**

```bash
cd C:/dev/ascend/apps/mobile && npx jest test/clientSettings.test.ts test/coach-gate.test.tsx --no-coverage
```

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src/screens/Settings.tsx apps/mobile/test/coach-gate.test.tsx
git commit -m "fix(mobile): remove Coach server Settings; users never configure endpoint"
```

---

### Task 3: Docs + PR

**Files:**
- Already: `docs/superpowers/specs/2026-11-04-coach-url-default-design.md`
- Already: `docs/superpowers/plans/2026-11-04-coach-url-default.md`
- Open PR against `main` from branch `fix/coach-url-default` (create branch at start if not already).

- [ ] **Step 1:** Ensure branch `fix/coach-url-default` from latest `main`.
- [ ] **Step 2:** Add design+plan if not committed; commit docs.
- [ ] **Step 3:** Push and `gh pr create` — title/body by Pedro voice, **no** Co-Authored-By / Generated-with footers. Body: problem, BASE_URL approach, Settings removed, test plan, note merge_method=merge preference.
- [ ] **Step 4:** Report PR URL + test results. Stop (do not merge).

## Verification
- Jest: clientSettings + coach-gate green
- Manual (Pedro later): reopen app without touching Settings → coach works against prod
