# Coach conversational UX refinement - design (Approach B)

Date: 2026-11-08 (America/Sao_Paulo) | Status: approved design B; implementation not started | Branch: `feat/coach-conversational-ux`

## Goal and scope

Make the Coach a natural, contextual conversation, not a questionnaire. Keep the concise conclusion from #40, but make questions answerable, ask only what materially changes guidance, eliminate repeated secondary content and keep every action reachable above the composer. Evolve the existing chat, storage, composer and tutor endpoint; no new chat system, endpoint or provider.

This document and its implementation plan are the only changes in the documentation commit. Implementation belongs to a subsequent Claude Code session on Pedro-PC after the coordinator's handoff.

## Audited baseline (main c48f841)

- `packages/tutor/src/contracts.ts:54-59`: model output has `followUpQuestions: string[]`, max 3 x 160 characters, plus message, analysis and swapProposal.
- `packages/tutor/src/prompt.ts:13-29`: missing-data questions and a "natural next step" permit three follow-ups. Existing relevance/no-duplication guidance is not enforced by presentation.
- `apps/mobile/src/screens/Coach.tsx:58-73,166-177,294-300`: the existing multi-turn pipeline includes previous Coach questions in history, but question-chip taps call `send(q)`, falsely turning the question into the user's message.
- `packages/tutor/src/gateway.ts:25-38,74-84`; `server.ts:361-367,447-456,481-493`; `prompt.ts:62-76`: POST already sends request/context/history; most recent 12 turns, 4,000 characters each; history becomes JSONL in the provider prompt. No persisted provider-side thread is needed.
- `apps/mobile/src/core/coachChats.ts:7-24,34-66`: local JSON storage, 30 chats/200 messages, no reply association. Old analyses retain summary without displaying it.
- `apps/mobile/src/core/coachAnalysis.ts:46-65`: normalization sees analysis only and displays populated fields without comparing them with the message.
- `Coach.tsx:75-88,251-314,431-438`: custom keyboard-height compensation, ScrollView plus in-flow composer, bottom safe-area padding, input maxHeight 120. Every content-size change currently scrolls to the end.

## Invariants (release blockers)

- Preserve Contract A: deterministic engine alone prescribes load, progression, sets, reps, rest and deload; one compatible, confirmed swap at most; grounded evidence and no invented labs/measurements.
- `packages/tutor/src/rules.ts` and `packages/domain` must have an empty implementation diff.
- Preserve strict structured outputs and current analysis/message bounds. Do not add prescription fields to question options.
- OpenRouter policy remains `zdr: true`, `data_collection: "deny"`, `require_parameters: true`; `maxRetries: 0`; no fallback or privacy relaxation, including repair.
- Owner allowlist/access checks, quota, authentication and `FEATURES.coach` remain unchanged. No production deployment or merge in this task.
- Never destructively migrate or rewrite stored conversations. No prompt/answer/credential logging and no secrets in fixtures, screenshots or commits.
- Completed workouts, routine versioning, proposal confirmation and progression rules are untouched.

## 1. Canonical single-question contract

Replace the model's followUpQuestions array with:

```ts
type FollowUp = {
  question: string;                 // trimmed, non-empty, <=160 characters
  kind: "open" | "closed";
  options: string[] | null;
} | null;
```

All keys are required in model JSON. `followUp: null` is normal when enough information is available. Open requires options=null. Closed requires 2-4 distinct non-empty options, each <=40 characters. Compare option uniqueness after whitespace normalization and case-folding; do not silently merge duplicate choices. Reject inconsistent output instead of repairing it silently into a different question.

Keep provider JSON schema simple: a required nullable object with required question/kind/options, options a bounded nullable string array. Use post-parse Zod refinement for kind/options consistency and normalized uniqueness, not a complex discriminated union that changes strict-provider compatibility. Separate the plain provider shape from the runtime-refined schema if the SDK's converter cannot represent the refinement. Both initial and repair outputs pass runtime validation. Preserve existing parse-failure behavior; do not introduce automatic transport retries.

### Wire transition

The provider generates only the canonical followUp. The server ALSO emits `output.followUpQuestions`, derived deterministically as `[followUp.question]` or `[]`. Never ask the model to generate both fields. Build this compatibility alias only after canonical schema and semantic checks have passed. New mobile uses followUp, not both representations.

Existing installed clients require followUpQuestions in CoachAnswerSchema and tolerate additional object keys, so retaining it prevents schema rejection. They cannot receive the new reply UX until updated; their existing question-chip behavior is not fixable by a server alias. This limitation is explicit, not an acceptance claim. Remove the wire alias in a separate future change only after supported installed-client versions no longer need it and compatibility tests/rollout evidence demonstrate that fact; no removal in this PR.

## 2. Existing conversation and composer evolution

Keep legitimate starter-prompt suggestions unchanged. Separate them visually and semantically from a question the Coach asks the user.

A Coach message carries optional canonical followUp. At render time, prefer canonical followUp (including explicit null). If the field is absent, adapt the first valid stored legacy followUps string to an open question with options=null. At most one legacy question is shown. Preserve all original stored fields and remaining legacy questions; never infer closed choices from natural-language text.

Closed question:
- Show its question attached to the Coach message, then 2-4 quick-reply answer buttons.
- Selecting an answer invokes the existing send path with ONLY that answer as user.text/request, plus association metadata. Disable actions while that conversation is pending to prevent duplicate submissions.
- An answer must not resubmit the Coach's question. The original question stays on its original message. Preserve existing ability to type a free-text answer via Responder, including for a closed question when none of its choices fits.

Open question:
- Show question text and a localized `Reply` / `Responder` action, not a prompt chip.
- Responder sets reply state, puts a compact quote inside composer layout, exposes a labelled cancel x and focuses the existing TextInput. No network request occurs until Send.
- Cancel removes the association but retains the typed draft. Clear reply state on new chat, chat switch or deletion of the current chat. Do not carry reply state between conversations.
- After submit, store association on the user message and clear composer reply state. A failed send's retry retains the association; an asynchronous result is still appended to its original chat using the existing openId mechanism.
- Display the compact question quote on the user's answer bubble so the relation survives composer reset and reopening a chat. It is presentation/context, not a new message.

Local user message addition:

```ts
replyTo?: { messageId: string; question: string };
```

The snapshot is <=160 characters, remains useful if the source message falls out of the storage window, and does not require dereferencing a deleted message. Do not store or transmit full hidden analysis with it. Keep existing storage key and caps.

## 3. Reply context across the existing request pipeline

HTTP adds an optional input-only field:

```ts
replyContext?: {
  question: string;                 // trimmed, non-empty, <=160
  kind: "open" | "closed";
  selectedOption?: string;          // trimmed, non-empty, <=40
};
```

Validate with a strict bounded server input schema. Absence remains valid for old clients. selectedOption is allowed only for a closed answer and must equal the actual request text. Free-text reply to any question omits selectedOption. Do not accept arbitrary extra replyContext keys or coerce malformed data. Unknown message ids grant no authority: messageId stays local and server does not attempt to prove authorship of a quoted question.

Thread replyContext through CoachService.ask, CoachQuestion, RemoteCoach, TutorRequest, runCoach and both provider renderers, including repair. `request` remains the actual user's answer, unchanged by the quote. Provider rendering adds `<reply_to_coach_question>` with escaped JSON data separately from `<user_request>`. Extend reserved-tag neutralization to the new tag, and test that question/answer/history text cannot terminate blocks or spoof roles. Preserve the existing injection rule verbatim and add that the new block is equally untrusted data.

Earlier user replies carry association serialized inside their existing history text, e.g. JSON `{answer: m.text, replyTo: {question: m.replyTo.question}}`. Do not fabricate another coach/user turn, duplicate the question as a user message, or mutate stored text. Prior Coach turns include their canonical question (or preserved legacy questions) as today. History limits remain 12 x 4,000; explicit current replyContext preserves the selected question even if it is outside that window.

replyContext is never authentication, authorization, profile data, progression data or swap consent. Swap solicitation still examines only the actual current request and current profile constraints. The request text `Sim` answering `Quer trocar o supino?` is NOT an explicit swap request. Do not concatenate that quote into request to bypass the gate.

## 4. Conversational prompt

Set `PROMPT_VERSION = "2026-11-08.conversational"`.

- At most one question, only when its answer could materially change the current guidance. Prioritize the highest-value missing fact; ask further questions progressively.
- Set followUp=null when enough information is available; never ask just to keep the conversation active. Remove "natural next step".
- Before asking, check profile, training context and earlier conversation. Do not ask again for known goals, schedule, equipment or constraints.
- Use user history selectively. A protein/calorie question does not need a recap of training frequency unless that fact materially changes the advice. Do not turn every answer into a general user audit.
- Distinguish recorded facts from user-reported statements in conversation. Reply answers provide conversational context, not automatic edits to profile or deterministic engine input. If statements conflict, acknowledge the distinction; never override engine numbers or invent evidence ids.
- message owns the conclusion and numbers that answer the question. Analysis contains additional supporting information only. Empty arrays and null volumeFrequency remain expected. ProposalCard owns executable swap details; do not restate them in both message and primary recommendation.
- Keep Contract A engine, swap, evidence, privacy and injection rules verbatim. Only replace the obsolete followUpQuestions instruction/language-field reference and add the conversational rules above. Retain the 30-100 word preference and 700-character bound.

## 5. Redundancy and selective rendering

Change to `normalizeAnalysis(raw: unknown, message: string): CoachView`. Continue tolerating malformed/legacy input, ignoring stored summary, respecting display caps and never mutating input.

Normalize text for exact duplicate comparison with Unicode normalization, lowercase, trimmed/collapsed whitespace and terminal punctuation removal. Do not delete numeric tokens, negate words, compare ids as equivalence or use fuzzy semantic similarity. For a message with multiple sentences, also compare a candidate with each complete normalized sentence; do not use arbitrary substring matches.

message has display precedence. Remove exact normalized duplicates from recommendations, insights, observations and imbalances, and between those secondary items. Choose primary after duplicate removal, retaining the current engine-explanation preference. Omit sections with no remaining new information and recompute hasDetails after filtering. Preserve novel evidence/detail, not a paraphrase merely because a field is present. Prompt-side non-repetition handles semantic paraphrases that an exact deterministic rule cannot safely identify.

Safety alerts receive precedence over other secondary items. A real risk must remain visible either in the message or as a visible alert; only an exact duplicate already visible may be suppressed. Never discard an alert for sharing evidence ids, numbers or a metric with another item. Legacy extra alerts remain in expanded details unless an exact already-visible equivalent exists. Preserve ProposalCards outside the analysis collapse and their confirmation flow.

## 6. Layout and scrolling

- Quote belongs inside the measured composer flow, not an absolute overlay. Composer, quote and cancel remain above the keyboard with bottom safe area preserved.
- Scroll to end on initial chat load/new message arrival, not on every content-size change. A pending layout flag may wait for content measurement; expanding/collapsing analysis and input-height changes must not trigger end scrolling. Reset the arrival detector per conversation.
- Keep content scrollable to its true bottom. `Ver analise` / localized `Ver análise` must be fully reachable above composer, with minHeight >=44 and an accessible expanded state.
- Review the custom keyboard padding against Android window resize/pan configuration. Use one compensation owner; do not add KeyboardAvoidingView on top of full-height padding blindly. Tests should protect arithmetic/structure, while native checks prove real keyboard behavior.
- Preserve max input height unless device evidence demands an adjustment. Test a long draft, a small viewport, expanded analysis and reply quote together. No important content may be hidden behind composer.

## 7. Verification and evidence

Automated:
- Tutor schema accepts open/closed/null and rejects inconsistent kinds/options, duplicate/empty/overlong options and questions. Outgoing strict schema has all required keys and no model-generated legacy alias. Server wire alias is derived correctly.
- New replyContext input bounds, actual answer unchanged, old request without metadata accepted, transport and single-repair propagation, escaped rendering, earlier-history association and no spoofed tags/roles.
- answerTexts includes followUp.question and every option; existing load/lab checks cover them. Reply metadata is not swap consent, even if quoted question proposes a swap.
- Mobile open/closed/null, no POST on Responder/cancel, focus/quote, answer-only POST with replyContext, retry association, chat switching/deletion, asynchronous result isolation, starter prompts unchanged, old followUps become open replies without storage mutation.
- Redundancy and legacy analysis tests, preserved alerts and proposals, analysis target >=44, message-arrival scrolling rather than expansion scrolling.
- Full tutor/mobile tests and both typechecks, bundle regeneration and protected-diff checks.

Visual evidence: deterministic seeded data and scripted tutor transport, no live key. Capture baseline main and after with identical viewport, locale and fixtures: normal response, closed question/options, reply mode, expanded analysis and legacy chat. For features absent on main, label the baseline equivalent honestly (legacy question chip / composer without reply), not a fabricated before state. Keep captures and a short evidence index in `docs/superpowers/review/2026-11-08-coach-conversational-ux/`. Expo web is supported; no Storybook/Playwright dependency is required just to capture screenshots. A fixture must be local/test-only and must not alter production access or FEATURES.coach.

Web screenshots do not prove native keyboard/safe-area behavior. Pedro's manual device checklist: Android keyboard opening/closing, gesture/navigation safe area, long multiline input, reply/cancel, scroll to final analysis toggle with keyboard open/closed, and landscape/small viewport where available. Record pass/fail or clearly mark not verified; do not claim native verification from Jest/web.

TECH (not Claude) runs a live multi-turn before/after bench from the box after implementation using `/workspace/ascend-docs/review/smoke/concise-before-after-bench.mjs` as the pattern. Add closed answer, open answer and facts already in context (expect followUp=null); retain protein, progression and swap controls. Record actual schema/quality/engine/swap/latency/cost outcomes; no fabricated live results. Claude does not need or retrieve the key.

## Acceptance and stop conditions

- User answers, not original questions, become user messages; reply association persists and reaches the model even beyond the history window.
- At most one purposeful question; null when sufficient; structured closed choices or free open reply both work. Old chats remain readable and unchanged.
- No exact redundant secondary information; important alerts and confirmed-swap behavior remain intact. Conclusion remains concise and relevant.
- Composer/reply/keyboard/safe-area and analysis visibility meet automated/web checks; native evidence limitations are explicit.
- Full tests/typechecks pass, api/tutor.js is rebuilt, protected diffs are empty. TECH live bench and Pedro native check are merge gates; ready-for-review PR may list them as outstanding, never as passed.
- Stop and report on strict-provider schema incompatibility, failed Contract A regression, privacy/access/engine change, destructive chat migration, unavailable evidence tooling, or required access refusal. Do not relax schema/privacy/access to get green.
- Implementation handoff: Claude executes the companion plan, commits without Co-Authored-By/agent trailers, and opens a normal ready-for-review PR to main only when the coordinator explicitly authorizes that external action. No draft PR, no auto-merge/deploy. Pedro merges with a normal merge commit after gates pass.
