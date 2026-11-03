# Revision notes: OpenRouter + owner-only Coach

**Date:** 2026-11-03  
**Related:** updated design `docs/superpowers/specs/2026-11-03-openrouter-owner-coach-design.md`, plan `docs/superpowers/plans/2026-11-03-openrouter-owner-coach.md`  
**Repo status:** review files only — **no** code, env, or deploy changes in this pass.

## 1. Architectural decisions that changed (and why)

1. **Allowlist: app-only → app + server**  
   UI hiding is not auth. Authenticated non-owners must get **403** from `/api/tutor` before quota and before the AI provider. Identity comes from verified Supabase Auth on the Bearer token, never from a client UUID field.

2. **Model id: deferred → pinned `xingchen-agi/xing4.0-29b-a4b:free`**  
   Need a concrete `:free` id with structured-output support and a host policy that prefers no-train + zero retention. Live OpenRouter catalog (2026-11-03) showed this id with `structured_outputs` on Phala (ZDR / no-train per OpenRouter provider table). Still overridable via `TUTOR_MODEL`.

3. **Resilience: unspecified → timeout, 429/unavailable mapping, caps, no transport retry**  
   Free tiers punish retries; fitness traffic needs predictable failure modes without leaking secrets.

4. **Privacy: implicit → explicit minimization + host-policy documentation**  
   OpenRouter’s defaults are not automatically every upstream’s policy. Prefer ZDR hosts; document limitations.

5. **Pricing: “zero ok” → zero ok for free row, never coerce unknown → $0**  
   `coach_daily_stats` already LEFT JOINs prices (NULL cost if missing). Keep that; insert an explicit zero row for the free model; track actual model string per call.

6. **Tests: light → security + provider failure matrix**  
   Cover 401/403/spoof/no-provider-call, timeout, 429, missing usage, gateway env mapping, vercel bundle.

## 2. What stayed the same

- OpenRouter via existing OpenAI-compatible gateway + `baseURL` (no new gateway class).  
- Clean `TUTOR_*` only.  
- Temporary owner-only testing; no global Coach; no billing/credits.  
- Voice → draft → edit → confirm out of scope.  
- Same-origin `/api/tutor` + existing quota/metrics RPCs.

## 3. Remaining open questions / risks

See design § “Open questions / risks”. Blockers before code: Pedro’s Supabase UUID; approval of this revision; implement-time smoke of Responses structured outputs against the pinned free model.

## 4. Suggested next step

Approve (or tweak) the revised design + plan. Then implement on Pedro’s machine via Claude Code per Ascend workflow — still **no** production deploy without explicit approval.


## 5. Repo exploration corrections (post-draft)

Folded into the design + plan after a read-only pass on `pssgarcia/ascend` (no repo writes):

1. **Auth has no UUID today** — only `consume_coach_quota` with Bearer; add `GET /auth/v1/user`. Allowlist **before** quota. Keep owner **403** separate from “RPC 403 → 401”.
2. **`RemoteCoach`** must map HTTP 403 (today falls through to generic `api`).
3. **Pricing myth** — `finish_coach_call` never reads prices. Real gaps: `sum(cost_usd)` skips NULL (under-report); missing usage stored as 0; gateway hardcodes provider `openai` and configured model (not `response.model`).
4. **SDK defaults** — OpenAI/Anthropic `maxRetries: 2` and ~10 min timeout must become `0` + `TUTOR_TIMEOUT_MS`. Public 502 must stop echoing provider `e.message`.
5. **`runCoach` content-repair retry** — keep ≤1 by default (not a transport retry); optional later disable on free OpenRouter.
6. **UI gates** — `FEATURES.coach` only in `coach.tsx` + Settings (no CoachFab found). Session user id lives in `CloudProvider` (`session?.user.id`); `useCloud()` must expose it for `isCoachUnlocked`.
7. **Free catalog** (same day): also listed with structured_outputs — `nvidia/nemotron-3.5-super-vl:free`, `dots-studio/dots-3-note-preview:free`, `liquid/lfm-2.5-2.6b:free` (too small). Pin stays **xingchen / Phala ZDR** unless privacy+smoke say otherwise.


## 6. Verification (2026-11-03)

See `2026-11-03-openrouter-verification.md`.

- Responses + full Tutor schema: **PASS** (flaky later / null parses observed).
- Privacy flags on free plan: **work**; require them in code; Phala listing alone is insufficient.
- Quality: **not good enough** for trusted coaching; implementation paused for Pedro’s call on alternatives.
- Gemma remains manual-only (fails ZDR/deny routing).

## 2026-11-03 — Contract A supersedes load-proposing coach
See `docs/superpowers/specs/2026-11-03-coach-contract-a-design.md`, plan `docs/superpowers/plans/2026-11-03-coach-contract-a.md`, criteria `review/2026-11-03-contract-a-benchmark-criteria.md`, verification `review/2026-11-03-contract-a-verification.md`. DeepSeek V4.1 Flash approved as primary candidate (not deploy); GLM rejected as fallback.
