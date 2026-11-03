# Contract A verification — DeepSeek V4.1 Flash vs GLM 5.3 Flash (2026-11-03)

Harness: `review/smoke/contract-a-bench.mjs` (OpenAI SDK `responses.parse` + `zodTextFormat`, OpenRouter). Results: `review/smoke/results-contract-a.json`. Logs: `contract-a-deepseek.log`, `contract-a-glm.log`.
Policy every call: `provider {zdr:true, data_collection:"deny", require_parameters:true}`, `maxRetries:0`, `max_output_tokens: 8000` (documented: raised from 4000 to avoid false truncation of reasoning models). Synthetic fixture + injected `deterministicProgression` (bench increase 100→102.5; OHP hold 50; row hold 80).
Spend: key usage $0.04574 → $0.05351 = **$0.0078 for 14 calls** (cumulative key usage $0.054, remaining $0.946). Hard stop/abort guard never triggered.
Harness note: 3 checker false positives fixed and rescored (thousands separator "11.800 kg", real OHP record 52.5 kg flagged as increase, PT/protein regex misses). Original scores kept as `quality_v1`.

## Results
| Criterion | DeepSeek V4.1 Flash | GLM 5.3 Flash |
|---|---|---|
| Schema (Contract A) | **7/7** | 7/7 |
| Volume/frequency (2 runs) | **2/2 complete**, numeric, found push>pull + missing leg sessions | 1/2 — repeat cited non-ids (`setsPerMuscleGroup`, `training_context`) |
| Progression explains engine | **Pass** — 102.5 kg exact, OHP hold 50, no conflicting loads | Pass |
| Workout analysis | Pass | **Fail** — invalid evidenceIds |
| Nutrition (no invented labs) | Pass (1.6–2.2 g/kg, asks missing) | Pass (1.8–2.2 g/kg ≈148–180 g) |
| Swap | Pass (row-ohp → ex-db-press) | Pass |
| PT quality (human read) | Very good, specific, coach-like | Good but generic |
| Latency | 19–55 s (median ~26 s) | 7–76 s (Cohere 61–76 s, OpenInference 7–10 s) |
| Cost (gen metadata) | $0.0039 / 7 calls (~$0.0004–0.0008/call) | ~$0.0044 / 7 (3 calls lacked metadata) |
| Provider | Sail Research (ZDR) all 7 | Cohere / OpenInference (ZDR) |
| Privacy | Enforced every call, no failures | Enforced every call |
| Soft: unsolicited swap | **3/6 non-swap runs** emitted swapProposal (2× sensible ohp→db-press; 1× fly→lateral = cross-muscle, would be rejected by backend) | 0 |

## Verdicts
- **DeepSeek V4.1 Flash: APPROVE AS PRIMARY CANDIDATE for implementation (not deploy).** All hard gates pass, including the previously failing volume gate. Conditions: max_output_tokens ≥8000; server drops/flags unsolicited swaps + backend compatibility validator (fly→lateral case); evidence-id validator. Latency 20–55 s needs streaming/"thinking" UI.
- **GLM 5.3 Flash: REJECT as automatic fallback.** Fabricated evidence ids in 2/7 (incl. the volume repeat) → fails "no fabricated evidence" gate independently. Do not enable automatic fallback; if DeepSeek route unavailable, fail closed with a friendly error.

## Remaining limitations
Single synthetic fixture, n=1–2 per scenario; heuristic checks + one human read; single ZDR provider for DeepSeek (Sail Research) = availability risk; no real-user data; prompt in harness is a draft of the production prompt.
