# Workout 3h forgotten-session alert + rest-end beep — design

Date: 2026-11-08 (America/Sao_Paulo) | Status: Pedro-approved scope (implement) | Branch: `feat/workout-3h-alert-rest-beep` (off `main`)

## Goal and scope

Stop silent “timer still running” workouts and make rest expiry noticeable without watching the screen.

1. **Forgotten-workout prompt** when an active session’s **active** duration reaches **3 hours**: ask whether the user already finished; offer finish with a sensible end time, continue (snooze), or discard.
2. **Rest-end beep** when the rest timer expires while the app is in the **foreground** (web + native). Keep existing Android vibration / rest-over notification behavior.

Out of scope: Coach/tutor code, cluster/back-off sets, social feed, web push / iOS PWA background push, new Settings mute toggle, changing the existing 5h finish confirmation or 7h soft warn.

## Audited baseline (main `47e4fe3`)

- Session draft: local, `ActiveSession.startedAt` + `timeEvents` + optional `durationAdjustSeconds` (`packages/domain/src/session.ts`, SPEC S13–S14). `SessionProvider` ticks every 1s while a session or rest timer is active; loads draft on boot.
- Finish already: soft confirm path if `elapsedSeconds > 420*60` (7h UI); domain throws `ConfirmationRequired` above **5h** unless `acknowledgeLongWorkout` (`finish.ts`, `ActiveWorkout.doFinish`). `WorkoutTimeSheet` already edits duration/start (“forgot to finish”).
- Rest: absolute `endAt` (`restTimer.ts`). On expiry, `SessionProvider` fires **haptics only**. Android `WorkoutNotification.native.tsx` schedules rest-over local notification (HIGH + vibration); web/iOS stub is no-op; foreground handler sets `shouldPlaySound: false`.
- Platforms: Expo web PWA (Vercel) + Android EAS (`app.json`); `expo-notifications` present; SW (`public/sw.js`) is **cache-only** (no push). `ClientSettings` has **no** mute/sound preference.

## Invariants (release blockers)

- Empty implementation diff for Coach/tutor packages and `FEATURES.coach` / allowlist.
- Do not change Contract A, history immutability, or finish semantics beyond using existing `setActiveDuration` / finish / discard APIs.
- Prefer **active** duration (excludes pause) for the 3h threshold so a paused bag-session does not false-trigger as fast as wall clock.
- No secrets in fixtures; no Co-Authored-By / agent trailers.
- Do not apply Supabase DML/DDL in this workstream.

## 1. Forgotten-workout prompt (3h)

### Threshold and state

- Constant (domain): `FORGOTTEN_WORKOUT_PROMPT_SECONDS = 3 * 3600` (fixed; not a profile setting yet).
- Re-alert offset after snooze: **+1 hour** once (`FORGOTTEN_WORKOUT_SNOOZE_SECONDS = 3600`) → second prompt at active duration ≥ 4h. After the second “Continuar”, no further mid-session prompts (5h/7h finish path remains).
- Per-session UI state (device memory / kv keyed by `session.id`): `forgottenPromptCount` (0|1|2) or equivalent snooze-until-active-seconds. Cleared on finish/discard/new session.

### When to show (all platforms)

Show a blocking modal when there is an active session and:

`activeDurationSeconds(session, now) >= thresholdForNextPrompt`

and the modal is not already open. Re-check on: ActiveWorkout mount, AppState → `active`, and the existing 1s tick (open at most once per crossing).

### Copy (source EN → pt via existing i18n)

- Title: “Long workout”
- Body: “This workout has been going for over 3 hours. Did you forget to finish it?”
- After snooze, body may say “over 4 hours” (or keep generic “still running a long time”).

### Actions

| Action | Behavior |
|--------|----------|
| **Finish now** | Compute suggested duration = `suggestedForgottenDurationSeconds(session, now)`: if any completed set has `completedAt`, use `floor((max(completedAt) + 120_000 - startedAt_effective)/1000)` accounting for pauses the same way `activeDurationSeconds` does **or** simpler approved rule: set active duration to `max(0, (maxCompletedAt + 2min - now_clock_basis))` via existing `setActiveDuration` so the **displayed** duration matches last set + 2 minutes. Fallback when no `completedAt`: use **current** `activeDurationSeconds` (do not invent an end). Then run existing finish flow (including open-set confirm and 5h ack if still required after adjustment). |
| **Keep going** | Snooze: increment prompt count; hide modal; schedule next threshold (+1h once). |
| **Discard** | Existing discard confirm; cancel Android forgotten notification. |

**Preferred suggestion algorithm (spec):**

```
suggestedEndMs = max(completedAt over completed sets) + 120_000
suggestedActiveSeconds = activeDurationSeconds(session, suggestedEndMs)
  // i.e. treat "now" as suggestedEndMs for the clock helper, clamped >= 0
```

If no completed sets with `completedAt`, skip auto-adjust and let the user finish/discard/edit via `WorkoutTimeSheet` manually.

### Android local notification

- On session start / resume from draft, schedule (or refresh) one notification id e.g. `workout-forgotten` at the wall time when **active** duration would hit 3h if the user stays unpaused from now (recompute on pause/resume and on duration adjust). Cancel on finish, discard, or successful snooze **until** re-scheduled for the +1h mark (or cancel entirely after second snooze).
- Tap opens `/workout` (same as existing ongoing/rest notifications).
- If notification permission denied: in-app modal still works.
- Web / iOS PWA: **no** scheduled background notification in v1. Prompt only when app is opened/foregrounded with a live draft ≥ threshold.

### Interaction with existing 5h / 7h finish gates

Unchanged. The 3h/4h prompts are proactive; saving still uses current ConfirmationRequired / too_long warns.

## 2. Rest-end beep (foreground)

### Behavior

When `restTimer` transitions to expired (`isExpired` true) while AppState is `active` (or web document visible):

1. Keep existing haptic Success notification.
2. Play a **short** (~150–300 ms) cue sound once per `restTimer.endAt` (reuse the existing `buzzed` ref guard so it does not loop every tick).

### Platform notes

- **No mute preference exists** (`ClientSettings`) → do not add one; always attempt play. Failures are silent.
- **Web:** Web Audio API oscillator (or tiny static asset) — no new package required if oscillator used.
- **Native:** prefer a minimal dependency already in ecosystem; if adding audio, `expo-av` + tiny bundled wav is acceptable. Do not enable sticky foreground notification sound spam; this cue is in-app only.
- **Android background:** existing scheduled rest-over notification + vibration remains the background path; do not regress it.
- **iOS PWA / Safari:** beep only while page is open; no claim of background alert.

## 3. Files (expected)

| Area | Files |
|------|--------|
| Domain | `packages/domain/src/finish.ts` or small `forgottenWorkout.ts` exporting constants + `suggestedForgottenDurationSeconds`; export from package index; tests in `packages/domain/test/…` |
| Session UI | `apps/mobile/src/screens/ActiveWorkout.tsx` (modal); optionally thin helper under `apps/mobile/src/core/` |
| Tick / AppState | `apps/mobile/src/core/SessionProvider.tsx` (shared prompt signal and/or rest beep call site — rest beep already keyed off restExpired here) |
| Notifications | `apps/mobile/src/core/WorkoutNotification.native.tsx` (schedule/cancel forgotten id); web stub unchanged aside from no-op |
| Rest sound | `apps/mobile/src/core/restBeep.ts` + `.web.ts` / `.native.ts` if platform split |
| i18n | `apps/mobile/src/i18n/pt.ts` (+ en sources if the project dual-keys EN→pt) |
| Tests | domain unit tests; `apps/mobile/test/workout.test.tsx` (or new focused tests) |

## 4. Acceptance criteria

- Active session with active duration ≥ 3h shows the modal on workout screen / foreground; paused time does not count toward the threshold.
- Finish now with completed sets adjusts duration to last `completedAt` + 2 minutes (within 1s tolerance) then saves via existing finish.
- Keep going hides modal and shows again once at ≥ 4h; not again after second continue.
- Finish/discard cancels Android forgotten notification; no orphan sticky alert after save.
- Web: reopen with stale draft ≥ 3h shows modal; no dependency on SW push.
- Rest expiry in foreground plays one short sound + existing haptic; does not fire every second; background Android rest-over path still works.
- Full domain + mobile tests and typechecks green; no Coach file diffs.

## 5. Open decisions (defaults locked unless Pedro overrides)

| Topic | Default |
|-------|---------|
| Threshold | Fixed 3h constant |
| Suggested end buffer | +2 minutes after last `completedAt` |
| Continuar | One snooze, re-alert at +1h, then stop |
| Platforms in-app | All |
| Scheduled notif | Android only |
| Mute setting | None (always play) |

## Stop conditions

Stop and report if: audio package conflicts with Expo 57 / web bundle budget; notification exact-alarm permission blocks scheduling without a safe fallback; finish suggestion formula would make `endedAt < startedAt` (clamp instead); or any change would require Coach edits.
