# Workout 3h alert + rest-end beep — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> Ascend override: coordinator may hand this to Claude Code on Pedro's PC. Do **not** touch `fix/coach-reliability`, Coach/tutor packages, Supabase data, env, or deploy. Branch: `feat/workout-3h-alert-rest-beep` from up-to-date `main`.

**Goal:** Prompt users at 3h (and once more at 4h after snooze) that a workout may have been left running, with a safe suggested end time; play a short foreground rest-end beep on web+native.

**Architecture:** Pure domain helpers for threshold/suggestion; UI modal in ActiveWorkout; Android forgotten notification beside existing WorkoutNotification; rest beep invoked from the existing restExpired effect in SessionProvider. No server changes.

**Tech Stack:** TypeScript, `@ascend/domain`, Expo 57 / RN, Jest (mobile), Vitest (domain), optional `expo-av` only if Web Audio is insufficient for native.

## Global Constraints

- Spec: companion `design.md` in this folder (copy into `docs/superpowers/specs/` + `docs/superpowers/plans/` when committing to the repo).
- Baseline: `main` @ `47e4fe3` (recheck HEAD before coding; reconcile paths).
- Empty diff: `packages/tutor/**`, `apps/api/**`, `api/tutor.js`, feature flags, allowlist.
- No Co-Authored-By / agent trailers; explicit `git add` of task files; no force-push; Pedro merges with merge commit.
- Commands: PowerShell at `C:\dev\ascend` (or confirmed root); check `$LASTEXITCODE` after each.

## File map

Modify:
- `packages/domain/src/finish.ts` and/or new `packages/domain/src/forgottenWorkout.ts` + package exports
- `packages/domain/test/finish-history.test.ts` or new `forgottenWorkout.test.ts`
- `apps/mobile/src/screens/ActiveWorkout.tsx`
- `apps/mobile/src/core/SessionProvider.tsx`
- `apps/mobile/src/core/WorkoutNotification.native.tsx`
- `apps/mobile/src/i18n/pt.ts` (and EN source keys if applicable)
- `apps/mobile/test/workout.test.tsx` (and/or new focused test files)

Create:
- `apps/mobile/src/core/restBeep.ts` (+ `.web.ts` / `.native.ts` if split)
- Optional tiny asset under `apps/mobile/assets/` if not using Web Audio / oscillator on native
- Docs: `docs/superpowers/specs/2026-11-08-workout-3h-alert-rest-beep-design.md`, `docs/superpowers/plans/2026-11-08-workout-3h-alert-rest-beep.md`

---

### Task 0: Branch + baseline

- [ ] **Step 1:** `git fetch` and create `feat/workout-3h-alert-rest-beep` from latest `main`.
- [ ] **Step 2:** Run domain + mobile typecheck/tests once; if baseline red, stop and report (do not “fix” unrelated failures inside this PR).
- [ ] **Step 3:** Copy design/plan into `docs/superpowers/…` and commit docs-only first **or** with Task 1 (coordinator preference: docs with first code commit is fine).

---

### Task 1: Domain constants + suggested duration (TDD)

**Files:** domain source + vitest

- [ ] **Step 1: Write failing tests**
  - `FORGOTTEN_WORKOUT_PROMPT_SECONDS === 10800`
  - `FORGOTTEN_WORKOUT_SNOOZE_SECONDS === 3600`
  - With completed sets, `suggestedForgottenDurationSeconds` ≈ active duration as-of `(max completedAt + 120s)` (exclude pause intervals consistently with `activeDurationSeconds`)
  - No completedAt → returns `null` (caller skips auto-adjust)
  - Never returns negative; never implies end before start

- [ ] **Step 2: Run vitest — expect FAIL**

```powershell
cd C:\dev\ascend\packages\domain; npx vitest run test/forgottenWorkout.test.ts
```

- [ ] **Step 3: Implement** pure helpers; export from package index.

- [ ] **Step 4: Tests PASS; commit**

```text
feat(domain): forgotten-workout duration suggestion helpers
```

---

### Task 2: Rest beep helper (TDD at call-site)

**Files:** `restBeep` module(s); hook from `SessionProvider` restExpired effect (same `buzzed` guard).

- [ ] **Step 1:** Unit/module test or SessionProvider test: on first expiry, `playRestBeep` invoked once; tick while still expired does not re-invoke; new rest timer can beep again.
- [ ] **Step 2:** Implement web oscillator (or asset) + native short sound; keep haptics; swallow play errors.
- [ ] **Step 3:** Do **not** add ClientSettings mute.
- [ ] **Step 4:** Commit `feat(mobile): play rest-end beep when timer expires in foreground`

---

### Task 3: In-app 3h / 4h modal (TDD)

**Files:** `ActiveWorkout.tsx`, mobile tests, i18n

- [ ] **Step 1: Failing tests** with fake clock / injected `elapsedSeconds`:
  - `< 3h` → no modal
  - `≥ 3h` → modal visible
  - Keep going → hidden until `≥ 4h`, then once more; after second continue, stay hidden
  - Finish now with fixtures that have `completedAt` calls duration adjust then finish
  - Discard path still confirms

- [ ] **Step 2: Implement modal** using existing `useConfirm` / `Sheet` patterns; wire actions to `run(svc => svc.duration(...))`, `finish`, `discard`.

- [ ] **Step 3: AppState** — when returning to foreground with session over threshold, show if not snoozed.

- [ ] **Step 4: i18n strings** PT (+ EN keys).

- [ ] **Step 5: Tests PASS; commit `feat(mobile): prompt when workout exceeds 3 hours`

---

### Task 4: Android forgotten notification

**Files:** `WorkoutNotification.native.tsx` (+ test if pattern exists for notice helpers)

- [ ] **Step 1:** Schedule/cancel identifier `workout-forgotten` using existing Notifications setup/channels (LOW or DEFAULT — not sticky ongoing). Recompute trigger when session starts, pauses, resumes, or duration adjusts.
- [ ] **Step 2:** Cancel on finish/discard and when prompt count exhausted after second snooze (or reschedule once for +1h).
- [ ] **Step 3:** Permission denied → no throw; in-app path remains.
- [ ] **Step 4:** Commit `feat(android): schedule local notification for 3h forgotten workout`

---

### Task 5: Verification + PR

- [ ] **Step 1: Automated**

```powershell
cd C:\dev\ascend\packages\domain; npx vitest run
cd C:\dev\ascend\apps\mobile; npx tsc --noEmit -p tsconfig.json; npx jest --forceExit
```

Confirm `git diff` has **no** tutor/api coach paths.

- [ ] **Step 2: Manual checklist** (Pedro / device)

| # | Case | Pass? |
|---|------|-------|
| 1 | Start workout, advance/mock to 3h active → modal |
| 2 | Pause before 3h wall time → modal waits for active 3h |
| 3 | Finish now after sets → duration ≈ last set + 2m; history looks right |
| 4 | Continuar → returns at ~4h once; not again |
| 5 | Discard cancels workout + Android notif |
| 6 | Kill app with draft ≥3h, reopen → modal (web + Android) |
| 7 | Rest expiry foreground → one beep + haptic |
| 8 | Android background rest-over notification still fires |
| 9 | Finish normal <3h workout → no modal, no leftover forgotten notif |

- [ ] **Step 3:** Open ready-for-review PR to `main` (merge_method=merge later). Title/body in Pedro voice; no agent footers. Do not merge/deploy.

## Acceptance mapping

| Design AC | Covered by |
|-----------|------------|
| 3h modal / pause exclusion | Task 1–3 tests + manual 1–2 |
| Suggested end +2m | Task 1 + manual 3 |
| Snooze +1h once | Task 3 tests + manual 4 |
| Android schedule/cancel | Task 4 + manual 5,9 |
| Web reopen | Manual 6 |
| Rest beep once | Task 2 + manual 7–8 |
| No Coach diffs | Task 5 diff check |

## Stop / escalate

Audio dependency or Expo config plugin required beyond a small beep → pause and ask before enlarging scope. Exact-alarm issues on Android → fall back to inexact schedule or in-app-only and document in PR.
