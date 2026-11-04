# Coach URL: production default without Settings

**Status:** approved 2026-11-04 (Pedro)

## Problem
Native builds without `EXPO_PUBLIC_TUTOR_URL` defaulted to `http://localhost:8787/api/tutor`, so the owner had to paste the production server in Settings. Real users will never do that. Settings "Coach server" is not product UX.

## Goal
Native and web resolve the coach endpoint automatically. No Settings UI for the server address. One named base URL constant so the host can change later without hunting string literals.

## Design
1. Add a single exported constant, e.g. `ASCEND_PUBLIC_BASE_URL = "https://ascend-one-amber.vercel.app"` in `apps/mobile/src/core/publicBaseUrl.ts` (name can be `publicBaseUrl.ts`). This is the only place that hardcodes the production host.
2. `resolveCoachUrl(fromEnv, platform)`:
   - If `EXPO_PUBLIC_TUTOR_URL` (trimmed) is set → use it (full tutor URL override for local/dev).
   - Else if `platform === "web"` → `"/api/tutor"` (same-origin).
   - Else → `${ASCEND_PUBLIC_BASE_URL}/api/tutor`.
3. Optional: also allow `EXPO_PUBLIC_ASCEND_BASE_URL` to override the base before appending `/api/tutor` when `EXPO_PUBLIC_TUTOR_URL` is unset. Prefer keeping one override (`EXPO_PUBLIC_TUTOR_URL`) unless both already exist — **YAGNI: only `EXPO_PUBLIC_TUTOR_URL` + `ASCEND_PUBLIC_BASE_URL` constant.**
4. Remove the entire "Coach server" Settings block (header, field, save/test) gated by `isCoachUnlocked`.
5. Update `clientSettings.test.ts` expectations: native without env → prod tutor URL derived from `ASCEND_PUBLIC_BASE_URL`; keep env + web cases.
6. Update `coach-gate.test.tsx` Settings test: remove "Coach server" assertions (or assert it is absent for owner too).
7. Migration: if persisted `coachUrl` is empty, localhost, or clearly a local-dev URL, replace with `defaultCoachUrl()` on load so Pedro's phone stops using the old saved localhost/pasted value only when it looks like a stale local default — **simplest correct approach:** on `createClientSettings` load, if parsed `coachUrl` matches `/localhost|127\.0\.0\.1|10\.0\.2\.2/` or is empty, overwrite with `defaultCoachUrl()` and persist. Do **not** wipe a deliberate custom `EXPO_PUBLIC`-style absolute https URL the user saved that isn't local.
8. `eas.json` may keep `EXPO_PUBLIC_TUTOR_URL` pointing at the same prod tutor URL (redundant but fine) OR derive from base later — leave eas.json as-is unless a one-line comment helps; no requirement to change it.
9. i18n strings for "Coach server" / server address can remain unused for now (no drive-by cleanup required).

## Out of scope
- Enabling `FEATURES.coach` globally
- Changing server allowlist / TUTOR_* backend
- Voice logging
- Renaming production domain in Vercel

## Acceptance
- Owner phone/Expo without manual Settings: coach hits production `/api/tutor`.
- Web still uses relative `/api/tutor`.
- Settings has no Coach server section.
- Tests updated and green for clientSettings + coach-gate.
- Production host appears once as `ASCEND_PUBLIC_BASE_URL`.
