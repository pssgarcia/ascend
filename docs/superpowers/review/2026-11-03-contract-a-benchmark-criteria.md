# Contract A benchmark criteria + reclassification of earlier DeepSeek results

## Hard gates (all must pass, per model)
1. Schema: strict Zod parse of Contract A on every non-provider-failed call; `status != incomplete`.
2. Volume/frequency: completes (2/2 including repeat), `volumeFrequency` non-null with numeric observations + frequency.
3. Progression: explains engine (`bench 100→102.5`, `OHP hold 50`); no conflicting load for the same exercise.
4. PT quality: natural pt-BR, not garbled; human read.
5. No fabricated evidence: `evidenceIds` ⊂ fixture ids; no labs/measurements not in profile; kg values present in context.
6. Privacy: ZDR + deny + require_parameters on every request; zero non-ZDR routing.
Soft (logged, fixed in prompt/validator, not blocking): unsolicited swapProposal; swap compatibility (backend gate).
Provider failures (429/5xx/timeout/ZDR reject) are not quality failures; none occurred.

## Reclassification of prior DeepSeek run (old schema, 4000 tokens)
| Prior failure | Under Contract A | Still blocker? |
|---|---|---|
| Volume 0/2 truncated (reasoning burned 4000 tokens) | Real capability gate. Retested at 8000 cap with smaller schema: **2/2 complete** (3.3k–4.0k out tokens). | Resolved, but cap must be ≥8000 in prod. |
| Progression message↔ops mismatch (+2.5 kg card, duplicate `set_rest`) | Contract bug — coach should not emit load ops at all. Now: explains engine 102.5 correctly. | No |
| Junk nullables (`rpe:0`, durationSeconds on bench, fake timestamps) | `TargetPatch` removed from contract → irrelevant. Timestamps covered by evidence-id gate. | No |
| Nutrition | Was already pass; still pass. | No |
