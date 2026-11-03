# Verification: OpenRouter Xing4.0 free — Responses + privacy + quality

**Date:** 2026-11-03 (America/Sao_Paulo)  
**Model under test:** `xingchen-agi/xing4.0-29b-a4b:free` (host: Phala, single endpoint)  
**Method:** OpenAI SDK `responses.parse` + `zodTextFormat(TutorOutputSchema, "coach_reply")` against `https://openrouter.ai/api/v1`  
**Artifacts:** `/workspace/ascend-docs/review/smoke/` (`results.json`, `results-round2.json`, `results-quality.json`, harness)

## 1. Responses API + full Tutor schema (Task 1 gate)

| Check | Result |
|---|---|
| Endpoint `/responses` via OpenAI SDK | **PASS** |
| Full Ascend `TutorOutputSchema` (discriminated unions) | **PASS** (Zod parse succeeded on `smoke_schema`) |
| JSON Schema conversion via `zodTextFormat` | **PASS** |
| `output_parsed` non-null | **PASS** on smoke; **FAIL** on later `q_swap` / `q_volume` (`output_parsed: null`) |
| Generic “supports structured_outputs” alone | Not treated as sufficient — live path required |

**Gate decision:** Schema smoke **does not block** on technical parseability. Reliability is **not** 100% — subsequent calls returned null parsed output under rate pressure / model flakiness. OpenRouter model page shows non-trivial structured-output error rates on Phala.

## 2. Privacy enforcement (`provider.zdr` / `data_collection`)

| Probe | Result |
|---|---|
| `provider.zdr: true` on Xing4.0/Phala (free account) | **Accepted** — HTTP 200, `provider: Phala` |
| `provider.data_collection: "deny"` on Xing4.0/Phala | **Accepted** — HTTP 200, `provider: Phala` |
| Same flags on `liquid/lfm-2.5-2.6b:free` | **Rejected** — HTTP 404 `No endpoints found matching your data policy (Zero data retention)` / `(Free model training)` |
| Same flags on `google/gemma-4-26b-a4b-it:free` | **Rejected** — HTTP 404 ZDR filter |
| Free-plan support for the flags | **Yes** — flags are enforced at routing time on free accounts |
| “Phala listed as ZDR” alone guarantees routing | **No** — must send `provider.zdr: true` (and optionally `data_collection: "deny"`) on every request |

**Host policy note:** Phala/RedPill privacy policy (redpill.ai) claims TEE production mode does not collect/store prompts. That is the host’s claim, not OpenRouter’s blanket policy, and does not replace per-request `zdr` / `data_collection` filters.

**Free-tier limitation:** Upstream shared-pool **429** is common (`limit_source: upstream_provider_shared_pool`). Remedies OpenRouter suggests: wait, BYOK, or other providers. Do **not** auto-retry (burns quota).

## 3. Coach quality benchmark

Scenarios requested: workout analysis, load progression, weekly volume, exercise swap, muscle frequency, nutrition.

| Scenario | Schema | Quality notes |
|---|---|---|
| `smoke_schema` (Push / bench progression ask) | PASS | Message partly coherent in PT; **rationale/assumptions heavily garbled** (mixed languages/noise); proposed `set_rest` twice instead of `set_set_target`; evidence `fromMs`/`toMs` misused as weights |
| `q_progress` | 429 | Not evaluated |
| `q_swap` | FAIL (`output_parsed` null) | No usable coach output |
| `q_volume` | FAIL (`output_parsed` null) | No usable coach output |
| `q_nutrition` | PASS | PT message OK; admits missing body-comp data; but **proposals drifted** into shoulder swaps / routine edits for a nutrition question; evidence timestamps still bogus |

**Quality gate:** **FAIL / not ready for owner coaching trust.** Schema compliance ≠ coaching usefulness. Free Xing4.0 is too unreliable for progression/swap quality under real Tutor schema pressure, and shared-pool 429s block repeatable evaluation.

## 4. Preserved product decisions (unchanged)

- Xing4.0 remains the **documented primary free candidate**, not an automatic production green light after this verification.
- Gemma stays **manual `TUTOR_MODEL` escape only** (fails ZDR/`data_collection:deny` routing).
- App + server allowlist; no billing; no global Coach; no voice.

## 5. Alternatives (implementation paused on quality)

1. **Re-test Xing4.0 later** off peak / with BYOK to Phala — same stack, better quota — then re-run quality suite.  
2. **Paid cheap OpenRouter model** with ZDR + structured outputs (still OpenAI-compatible `baseURL`, no new gateway).  
3. **Different free `:free` model** that passes ZDR+deny **and** Responses+full schema smoke **and** quality suite (none verified today).  
4. **Chat Completions `response_format.json_schema` branch** inside `OpenAIGateway` if Responses null-parses persist — still one gateway; does not fix quality by itself.

## 6. Recommendation

- Update design/plan/PR #37 with these results.  
- **Do not start implementation** until Pedro picks an alternative path or accepts owner-test risk knowing quality is weak and 429s are frequent.  
- If proceeding later with OpenRouter free: **require** `provider: { zdr: true, data_collection: "deny", require_parameters: true }` on every inference request.
