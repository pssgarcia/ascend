# Coach conversational UX refinement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> For Ascend, the coordinator hands this plan to Claude Code on Pedro-PC; do not launch a cloud implementation agent. Spec: `docs/superpowers/specs/2026-11-08-coach-conversational-ux-design.md`.

**Goal:** Turn Coach follow-up questions into contextual open replies or closed quick answers, one useful question at a time, without duplicated information or composer obstruction.

**Architecture:** Evolve the existing CoachService/RemoteCoach/server/prompt history path; add one canonical nullable followUp and a server-derived legacy wire alias. Keep reply metadata separate from user text, adapt old chats only when rendering, and reuse Coach.tsx's composer and existing analysis view.

**Tech Stack:** TypeScript, Zod 4, strict OpenRouter/Anthropic structured outputs, Vitest, Expo/React Native/web, Jest and React Native Testing Library, npm workspaces.

## Global Constraints

- Preserve Contract A: deterministic engine alone prescribes load, progression, sets, reps, rest and deload; one compatible confirmed swap at most; grounded evidence and no invented labs/measurements.
- `packages/tutor/src/rules.ts` and `packages/domain` must have an empty implementation diff.
- Strict structured outputs; all model keys required, optional values nullable; existing message/analysis bounds unchanged.
- OpenRouter: `zdr: true`, `data_collection: "deny"`, `require_parameters: true`; `maxRetries: 0`; no fallback, privacy relaxation or new transport retry.
- Owner allowlist/access checks, quota, authentication and `FEATURES.coach` unchanged. No production deployment or merge.
- No destructive chat migration, no storage-key change, no new chat system/endpoint, no credentials or user-private data in evidence/logs.
- Commits without Co-Authored-By or agent trailers; explicitly stage task files, never `git add .`; leave `.claude-*-prompt.txt` alone.
- Pedro-PC currently has no `rg` executable; use the Git tracked-file listings and reviewed diffs below rather than assuming ripgrep is installed.
- Commands below run in PowerShell at `C:\dev\ascend`; use separate commands or `;`, never `&&`. Check `$LASTEXITCODE` after each required command.
- Existing branch is `feat/coach-conversational-ux` with the approved docs commit. Do not recreate/reset it; confirm clean tracked baseline first.

---

## File and interface map

Tutor:
- `packages/tutor/src/contracts.ts`: FollowUp shape/runtime refinement, ReplyContext input schema/type, canonical output; no model legacy alias.
- `packages/tutor/src/gateway.ts`: optional replyContext on CoachQuestion and HTTP serialization, history limits unchanged.
- `packages/tutor/src/model.ts`: optional replyContext on TutorRequest.
- `packages/tutor/src/coach.ts`: CoachReply.followUp; ask(request, history = [], replyContext?) and canonical response mapping.
- `packages/tutor/src/ask.ts`: propagate replyContext on both attempts, canonical runtime validation.
- `packages/tutor/src/server.ts`: validate optional replyContext, provider plain shape, derive legacy wire alias after checks.
- `packages/tutor/src/prompt.ts`: version, single purposeful question, safe reply block, selective context; unchanged Contract A rules.
- `packages/tutor/src/semantic.ts`: include question/options in answerTexts; no swap-gate relaxation.
- `packages/tutor/src/index.ts`: export new public types/schema needed by mobile through existing boundary.
- Tests: existing `packages/tutor/test/{contractA,gateway,server,coach}.test.ts` and `fixtures.ts`; create `packages/tutor/test/remote.test.ts` with imports from ../src/gateway and ../src/contracts for focused HTTP transport coverage. Prompt snapshot: `packages/tutor/test/__snapshots__/gateway.test.ts.snap`.

Mobile:
- `apps/mobile/src/core/coachChats.ts`: optional followUp and replyTo; preserve legacy followUps and local storage as-is.
- Create `apps/mobile/src/core/coachConversation.ts`: pure legacy adaptation, toHistory and reply metadata helpers extracted from Coach.tsx, not a new chat subsystem.
- Create `apps/mobile/test/coach-conversation.test.ts`: pure adaptation/history/input tests.
- `apps/mobile/src/screens/Coach.tsx`: existing composer/reply state, answer handlers, retry, arrival scroll; no unrelated refactor.
- `apps/mobile/src/screens/coach/Analysis.tsx`: accessible 44px analysis toggle.
- `apps/mobile/src/core/coachAnalysis.ts`: message-aware exact redundancy filtering.
- `apps/mobile/src/i18n/pt.ts`: Reply/Replying to/Cancel reply and accessible option labels; existing English source-key convention.
- `apps/mobile/test/coach.test.tsx`, `coach-analysis.test.ts`, `harness.tsx` if focus/scroll instrumentation is needed; confirm harness filename with `git ls-files apps/mobile/test/*harness*` before editing.
- Create `apps/mobile/test/coach-visual.fixture.ts`: deterministic shared fixture data only; browser rendering uses a temporary local harness, not a production route or flag bypass.
- `api/tutor.js`: generated with existing bundle script only.
- Evidence index/images: `docs/superpowers/review/2026-11-08-coach-conversational-ux/`.

Interfaces locked across tasks:

```ts
// contracts.ts
export type FollowUp = TutorOutput["followUp"]; // object | null
export type ReplyContext = {
  question: string;
  kind: "open" | "closed";
  selectedOption?: string;
};
// gateway.ts and model.ts: replyContext?: ReplyContext
// coach.ts
ask(request: string, history: ChatTurn[] = [], replyContext?: ReplyContext): Promise<CoachReply>;
// coachChats.ts
export type ReplyTo = { messageId: string; question: string };
// ChatMessage additions: followUp?: FollowUp; replyTo?: ReplyTo;
// coachConversation.ts
export function questionForMessage(m: ChatMessage): FollowUp;
export function toHistory(messages: ChatMessage[], recs: Map<string, Recommendation>): ChatTurn[];
export function replyMetadata(messageId: string, question: NonNullable<FollowUp>, selectedOption?: string): {
  replyTo: ReplyTo; replyContext: ReplyContext;
};
// coachAnalysis.ts
export function normalizeAnalysis(raw: unknown, message: string): CoachView;
```

## Task 0: Baseline and deterministic before evidence

**Files:** create `apps/mobile/test/coach-visual.fixture.ts`; evidence folder `docs/superpowers/review/2026-11-08-coach-conversational-ux/`; inspect existing `apps/mobile/test/harness` and Expo scripts. No product edits yet.

- [ ] Confirm branch and baseline: `git status --short`; `git log -1 --oneline`; `git merge-base main HEAD`. Stop on unexpected tracked edits or a different branch; leave known untracked prompt files untouched.
- [ ] Run `npm test -w @ascend/tutor`; `npm test -w @ascend/mobile`; `npm run typecheck -w @ascend/tutor`; `npm run typecheck -w @ascend/mobile`. Record actual exit codes and baseline failures, not assumed prior counts.
- [ ] Create deterministic synthetic visual data (no account identifiers or secrets): a short protein answer with an intentional duplicate secondary line, a legacy three-question answer, an expanded-analysis answer, and a historical chat with summary/followUps. Use fixed timestamps/ids and locale pt. Canonical after fixture is:

```ts
export const visualFollowUps = {
  closed: { question: "Qual e seu objetivo atual?", kind: "closed" as const,
    options: ["Ganhar massa", "Manter peso", "Perder gordura"] },
  open: { question: "Como seu peso mudou nas ultimas semanas?", kind: "open" as const, options: null },
};
export const visualLegacyQuestion = ["Qual e seu objetivo atual?", "Quantos dias voce treina?", "Que equipamento tem?"];
```

- [ ] Before implementation, render actual main Coach components with a temporary local browser harness that supplies the deterministic app/runtime state and mocked tutor transport. Use `npm run web -w @ascend/mobile` when supported by that harness. Do not unlock the real app globally, add a production fixture route or use a live account/key. If a faithful harness cannot be run, stop the visual task and report the blocker; do not fake screenshots.
- [ ] Capture five labelled baseline equivalents at 390x844, pt, same font scale: `before-normal.png`, `before-closed-equivalent.png` (legacy question chip), `before-reply-equivalent.png` (old composer with no reply mode), `before-analysis-expanded.png`, `before-legacy.png`. Verify actual branch/hash in the evidence index. Do not label absent main features as already implemented.
- [ ] Add fixture tests asserting stable ids/order and renderable canonical/legacy data, run mobile tests, and commit only fixture/evidence files: `git commit -m "test: capture coach conversational UX baseline"`. Do not commit the temporary browser harness or private browser state.

## Task 1: Single follow-up schema, strict shape and compatibility fixtures (TDD)

**Files:** contracts.ts, index.ts; tutor test/contractA.test.ts, fixtures.ts, coach.test.ts, gateway.test.ts, server.test.ts and their canonical test payloads.
**Produces:** FollowUp, ReplyContext types and plain provider shape/runtime schema.

- [ ] Add failing tests using existing coachOutput fixture (change its default to followUp:null only with implementation):

```ts
it("accepts one open, closed or no question", () => {
  for (const followUp of [null,
    { question: "Como se sente?", kind: "open", options: null },
    { question: "Qual objetivo?", kind: "closed", options: ["Ganhar massa", "Manter peso"] }]) {
    expect(TutorOutputSchema.safeParse({ ...coachOutput(), followUp }).success).toBe(true);
  }
});
it("rejects inconsistent or duplicate choices", () => {
  for (const followUp of [
    { question: "Objetivo?", kind: "open", options: ["A", "B"] },
    { question: "Objetivo?", kind: "closed", options: null },
    { question: "Objetivo?", kind: "closed", options: [" A ", "a"] },
    { question: "Objetivo?", kind: "closed", options: ["", "B"] }]) {
    expect(TutorOutputSchema.safeParse({ ...coachOutput(), followUp }).success).toBe(false);
  }
});
```

- [ ] Add boundary cases: 160/161 question chars, whitespace-only question, 2/4 accepted vs 1/5 choices, 40/41 option chars, missing required options/key, unknown kind, null accepted. Verify outgoing JSON schema has every key required, nullable options/followUp, bounded arrays/strings and no legacy followUpQuestions.
- [ ] Run `npm test -w @ascend/tutor -- test/contractA.test.ts`; expect assertion failures specifically for the new contract.
- [ ] Implement a simple provider shape and runtime refinement. Keep message/analysis/swap definitions unchanged:

```ts
const choiceKey = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
export const FollowUpShapeSchema = z.object({
  question: z.string().min(1).max(160),
  kind: z.enum(["open", "closed"]),
  options: z.array(z.string().min(1).max(40)).min(2).max(4).nullable(),
});
export const FollowUpSchema = FollowUpShapeSchema.superRefine((q, ctx) => {
  const invalid = !q.question.trim() ||
    (q.kind === "open" ? q.options !== null : q.options === null) ||
    (q.options !== null && (q.options.some((s) => !s.trim()) ||
      new Set(q.options.map(choiceKey)).size !== q.options.length));
  if (invalid) ctx.addIssue({ code: "custom", message: "Invalid follow-up question/options" });
});
```

- [ ] Define `TutorModelOutputSchema` with FollowUpShapeSchema.nullable() and the existing fields, no alias; define runtime TutorOutputSchema with FollowUpSchema.nullable(). Export canonical type FollowUp and runtime ReplyContextSchema (strict, bounded, selectedOption allowed only for kind closed). Provider parsing uses plain schema; runCoach still validates runtime schema. No lossy repair/truncation of invalid question data.
- [ ] Convert canonical test payloads to followUp; retain explicit legacy request/wire/chat tests for compatibility. Do not remove regression assertions to accommodate failures.
- [ ] Run full tutor tests and typecheck. At this task boundary service/transport consumers must also compile: minimally map CoachReply.followUp instead of the old array; further reply propagation is Task 2. Commit listed files only: `git commit -m "coach: add single structured follow-up contract"`.

## Task 2: Answer metadata transport and legacy wire alias (TDD)

**Files:** contracts.ts, gateway.ts, model.ts, coach.ts, ask.ts, server.ts, index.ts; test/server.test.ts, coach.test.ts, remote.test.ts (new focused transport tests), fixtures.ts.
**Consumes:** FollowUp, ReplyContext.
**Produces:** request remains answer-only; replyContext survives both attempts; old-client output alias.

- [ ] Write tests at RemoteCoach, service and server boundaries. Assert POST request is `Ganhar massa`, replyContext is `{question:"Qual objetivo?",kind:"closed",selectedOption:"Ganhar massa"}`; history remains separately serialized. Existing clients omitting replyContext still succeed.
- [ ] Input failures: question >160/empty, selectedOption >40/empty, invalid kind, selectedOption on open, unknown metadata key, selectedOption not exactly equal to request ->400, no provider call. Do not weaken current auth checks or trust body identity.
- [ ] Add server raw-wire assertions with a ScriptedGateway answer for null/open/closed:

```ts
expect(body.output.followUpQuestions).toEqual(
  body.output.followUp === null ? [] : [body.output.followUp.question]);
// Validate response with the previous client's output shape: message,
// followUpQuestions, analysis, swapProposal; extra followUp is tolerated.
expect(legacyAnswerSchema.safeParse(body).success).toBe(true);
```

- [ ] Add a repair case proving gateway.requests[0/1].replyContext are identical, and a service case that propagates the third argument without changing request/history. Run tutor tests -> fail on missing propagation/alias.
- [ ] Implement signatures from the interface map and pass the optional field without serializing undefined. Server validates it separately:

```ts
const parsedReply = ReplyContextSchema.optional().safeParse(o.replyContext);
if (!parsedReply.success || (parsedReply.data?.selectedOption !== undefined &&
    parsedReply.data.selectedOption !== o.request)) {
  return { status: 400, json: { error: "bad_request", message: "replyContext is invalid" } };
}
const question = { request: o.request, context: o.context,
  history: o.history, replyContext: parsedReply.data };
// After runCoach validation; never in provider schema:
const wireOutput = { ...output,
  followUpQuestions: output.followUp ? [output.followUp.question] : [] };
```

- [ ] Keep server identity/owner/quota logic in place and ensure canonical CoachAnswerSchema accepts the additional alias by normal unknown-key stripping. Retain all current history limits.
- [ ] Run `npm test -w @ascend/tutor`; `npm run typecheck -w @ascend/tutor`. Commit exact changed files: `git commit -m "coach: carry reply context and retain legacy wire replies"`.

## Task 3: Guardrails cover follow-ups without granting swap consent (TDD)

**Files:** packages/tutor/src/semantic.ts; packages/tutor/test/contractA.test.ts.
**Consumes:** canonical followUp, actual request.

- [ ] Add direct answerTexts coverage for open question and all closed options, plus a regression where an option with an engine-conflicting bench load produces the same hard conflict as message text. Test an option that states a fabricated lab number is rejected; do not mistake a genuine question ending in ? for an asserted lab result.
- [ ] Reuse the existing valid compatible swap fixture in contractA.test.ts. Call runCoach with request `Sim`, replyContext `{question:"Quer trocar o supino?",kind:"closed",selectedOption:"Sim"}`, no profile pain/equipment constraint and a proposed swap. Expect `swapProposal:null` and flag `swap_dropped:unsolicited`. Contrast with current request `Quero trocar o supino` and existing profile-constraint controls.
- [ ] Run `npm test -w @ascend/tutor -- test/contractA.test.ts`; expect missing answerTexts coverage to fail.
- [ ] Add only the following data to answerTexts; retain the rest and swapSolicited(request, ctx) unchanged:

```ts
...(o.followUp ? [o.followUp.question, ...(o.followUp.options ?? [])] : []),
```

- [ ] Run the full Contract A suite, tutor typecheck, then commit only semantic/test changes: `git commit -m "coach: validate follow-up text without implicit swap consent"`.

## Task 4: Safe conversational prompt and snapshot (TDD)

**Files:** packages/tutor/src/prompt.ts, server.ts; packages/tutor/test/gateway.test.ts; __snapshots__/gateway.test.ts.snap.
**Consumes:** TutorRequest.replyContext.

- [ ] Add tests for version `2026-11-08.conversational`, null when sufficient, exactly one material question, no "natural next step", known profile/history facts not re-asked, nutrition relevance and distinction of user statements from recorded facts. Preserve assertions for verbatim engine/swap/evidence/injection rules.
- [ ] Test replyContext appears in its own escaped block and user_request contains only the actual answer. Test injected closing/opening tags in request, history and reply question, including nested/split reserved tags; no spoofed roles or duplicate turns. Both providers and repair receive the same safe rendering.
- [ ] Run `npm test -w @ascend/tutor -- test/gateway.test.ts`; expect new assertions to fail.
- [ ] Extend renderUserTurnParts/renderUserTurn by an optional final replyContext argument; update both provider calls. Extend BLOCK_TAGS with `reply_to_coach_question` and safely serialize:

```ts
const reply = replyContext
  ? `<reply_to_coach_question>\n${safeJson(replyContext)}\n</reply_to_coach_question>\n\n`
  : "";
// Existing conversation block remains oldest-first JSONL.
const turn = `${conversation}${reply}<user_request>\n${neutralize(request.slice(0, 2000))}\n</user_request>`;
```

- [ ] Add the exact conversational requirements from spec section 4; change obsolete field names to followUp and its question/options language fields; retain safety rules verbatim. Keep reply metadata out of logs and context/engine calculations.
- [ ] Run `npm test -w @ascend/tutor -- test/gateway.test.ts -u`; inspect snapshot diff for ONLY approved communication/tag changes, then full tutor tests/typecheck. Commit: `git commit -m "coach: ask one contextual question and render safe reply context"`.

## Task 5: Non-destructive local question/reply normalization (TDD)

**Files:** apps/mobile/src/core/coachChats.ts; create core/coachConversation.ts and test/coach-conversation.test.ts; Coach.tsx imports existing toHistory from helper.
**Consumes:** FollowUp/ReplyContext, ChatMessage, Recommendation status map.
**Produces:** questionForMessage, replyMetadata, toHistory signatures in interface map.

- [ ] Write helper tests: canonical null takes precedence over old followUps; first non-empty valid legacy question becomes open/null options; missing/malformed input is safe; no stored object mutation. A legacy question longer than 160 chars is display-adapted to the bounded snapshot only, never rewritten on disk; do not execute it.
- [ ] Test earlier user reply is ONE user turn with answer+question association; Coach turn still contains its own question/proposal status; failed/local messages remain excluded; no extra user/Coach turn invented. Example:

```ts
const turns = toHistory([
  { id:"c", role:"coach", text:"Me diga seu objetivo.", at:1,
    followUp:{ question:"Qual objetivo?", kind:"open", options:null } },
  { id:"u", role:"user", text:"Ganhar massa", at:2,
    replyTo:{ messageId:"c", question:"Qual objetivo?" } },
], new Map());
expect(turns).toHaveLength(2);
expect(JSON.parse(turns[1]!.text)).toEqual({ answer:"Ganhar massa",
  replyTo:{ question:"Qual objetivo?" } });
```

- [ ] Run `npm test -w @ascend/mobile -- coach-conversation`; expect missing helper failure.
- [ ] Add optional ChatMessage fields without changing load/save. Implement questionForMessage with canonical-field presence detection (explicit null must not revive a legacy question), defensive legacy adaptation and render-only caps. Extract existing proposal-status toHistory logic without changing status meanings. For associated user turns serialize exactly:

```ts
return { role: "user", text: m.replyTo
  ? JSON.stringify({ answer:m.text, replyTo:{ question:m.replyTo.question } })
  : m.text };
```

- [ ] replyMetadata copies bounded question snapshot and returns selectedOption only when supplied for a closed answer. Retain prior history caps in gateway, not new limits in storage.
- [ ] Run focused tests plus `npm run typecheck -w @ascend/mobile`; commit explicit helper/storage/screen import/test files: `git commit -m "coach: preserve reply associations and adapt legacy questions"`.

## Task 6: Answerable question UI and existing composer reply mode (TDD)

**Files:** apps/mobile/src/screens/Coach.tsx, src/i18n/pt.ts, test/coach.test.tsx; harness only if focus instrumentation requires it.
**Consumes:** helper metadata/history and CoachService.ask(request, history, replyContext).

- [ ] Replace the test currently at coach.test.tsx:133-146 that asserts sending the original question. Update answerOf default to canonical followUp:null with wire alias for compatibility cases, and typed captured POST bodies to include optional ReplyContext.
- [ ] Add failing tests for open/closed/null and each interaction:

```ts
// Existing ask/renderScreen/coachServer helpers are retained.
const posts = coachServer((q) => q === "Orientacao"
  ? { message:"Vamos ajustar.", followUp:{ question:"Qual objetivo?",
      kind:"closed", options:["Ganhar massa", "Manter peso"] } }
  : { message:"Entendido.", followUp:null });
await renderScreen(<Coach />, { seed:seedHistory });
await ask("Orientacao");
await fireEvent.press(await screen.findByText("Ganhar massa"));
await waitFor(() => expect(posts).toHaveLength(2));
expect(posts[1]!.body.request).toBe("Ganhar massa");
expect(posts[1]!.body.replyContext).toEqual({ question:"Qual objetivo?",
  kind:"closed", selectedOption:"Ganhar massa" });
```

- [ ] Open test: press `coach-reply-{messageId}` -> no new POST, quote visible in `coach-reply-quote`, input focus method called. Cancel using `coach-cancel-reply` -> quote disappears, draft retained, no POST. Submit free text -> request equals typed text, replyContext has question/kind but no selectedOption, persisted replyTo exists and answer bubble quote survives reopening.
- [ ] Add retry failure test preserving replyTo/replyContext, chat switch/new/delete clears reply, pending disables answer actions, old-chat followUps render Responder not a sendable chip, starter suggestions still send prompts. Preserve existing async response isolation test.
- [ ] Run `npm test -w @ascend/mobile -- coach.test.tsx`; verify failures reflect new behavior.
- [ ] Implement local `activeReply` state (replyTo + replyContext) and input ref. Extend existing send(text, base=chat, association?) so default is the current activeReply but explicit retry uses the original user-message association. Persist only user text/replyTo. Pass association.replyContext to rt.coach.ask without concatenating quote into request.

```ts
// In the existing composer; quote is a child in the same in-flow area.
{activeReply ? <View testID="coach-reply-quote">
  <T numberOfLines={2}>{activeReply.replyTo.question}</T>
  <IconButton icon={<Icon name="x" size={18} />} label={t("Cancel reply")}
    onPress={() => setActiveReply(null)} testID="coach-cancel-reply" />
</View> : null}
// Responder handler: setActiveReply(replyMetadata(m.id, question));
// input.current?.focus(); no send call.
```

- [ ] Closed buttons call send(option, chat, replyMetadata(m.id, question, option)); Responder remains available for free text. User bubble renders stored replyTo.question compactly, then unchanged m.text. New Coach messages store followUp, not duplicate aliases.
- [ ] Retry reconstructs kind from source canonical question or legacy open adapter. Determine selectedOption only for a closed source whose option exactly equals stored user.text; otherwise omit it. If source was pruned, preserve snapshot as open free reply; this retains question/answer association without inventing closed options. Do not infer consent from either path.
- [ ] Run full mobile tests/typecheck and tutor tests, commit only UI/i18n/test files: `git commit -m "coach: answer questions with quick replies and composer reply mode"`.

## Task 7: Message-aware redundancy filtering (TDD)

**Files:** core/coachAnalysis.ts, screens/Coach.tsx, test/coach-analysis.test.ts, test/coach.test.tsx.
**Consumes:** normalizeAnalysis(raw, message); existing CoachView shape remains compatible.

- [ ] Add failing tests for message exact/sentence duplicate, whitespace/case/terminal punctuation normalization, repeated insight/recommendation/observation/imbalance across sections, primary selected after filtering and hasDetails false when nothing novel remains.
- [ ] Add preservation cases: same evidenceIds but different risk text, same number but different implication, negated statement vs positive, different loads/numbers, legacy extraIssues retained, legacy summary ignored and source JSON unchanged. Alerts win over matching other secondary items; an exact already-visible message alert may be omitted only because its full text remains visible.
- [ ] Run `npm test -w @ascend/mobile -- coach-analysis.test.ts`; expect duplicate assertions to fail.
- [ ] Add deterministic exact-text keys, not fuzzy/ids/numeric equivalence:

```ts
const textKey = (s: string) => s.normalize("NFKC").toLowerCase().trim()
  .replace(/\s+/g, " ").replace(/[.!?;:]+$/u, "");
const messageKeys = new Set([message, ...message.split(/(?<=[.!?])\s+/)]
  .map(textKey).filter(Boolean));
```

- [ ] Filter real alerts first against message keys, reserve alert keys, then recommendations (choose primary after filtering), insights, observations and imbalances. Preserve original display order within each category and existing list caps; keep novel legacy extra alerts in details. Remove empty volume blocks/sections and recompute hasDetails. Update EVERY call to normalizeAnalysis with m.text or explicit test message; no undefined implicit comparison.
- [ ] Add a UI test proving no duplicate highlight while real warning/card remains outside collapse. Full mobile tests/typecheck -> pass; commit: `git commit -m "coach: render only novel supporting analysis"`.

## Task 8: Composer geometry, arrival scrolling and analysis target (TDD)

**Files:** screens/Coach.tsx, screens/coach/Analysis.tsx, test/coach.test.tsx; inspect current Expo Android configuration before changing any keyboard policy. Only change configuration if measured native evidence justifies it; otherwise report the manual check as outstanding.

- [ ] Add tests with mocked ScrollView.scrollToEnd and content-size events: initial load/new user/new Coach message triggers arrival scrolling after layout; expanding/collapsing analysis or changing draft/composer size does not. Chat switch resets arrival state. Test quote is in composer flow, not absolute overlay.
- [ ] Assert analysis toggle style minHeight>=44 and expanded accessibility state; bottom padding still includes safe area without keyboard. Test input remains multiline and bounded height. These assertions do not claim real native geometry.
- [ ] Run focused mobile tests -> fail on unconditional onContentSizeChange scrolling/target size.
- [ ] Implement a per-chat arrival detector using chat id plus last message id/count, setting a pending-scroll ref only on chat load or new-message arrival. onContentSizeChange consumes the flag once; never set it when analysis opens. Keep old content padding and in-flow composer; no duplicate keyboard compensation.

```ts
// Analysis.tsx toggle style addition:
return { flexDirection:"row" as const, alignItems:"center" as const,
  gap:4, alignSelf:"flex-start" as const, minHeight:44 };
```

- [ ] Inspect keyboard event height, window resize mode and safe insets together on Android. Do not blindly add KeyboardAvoidingView to the existing keyboard-height padding. If native access is unavailable, keep safe current behavior and record the risk/checklist; stop short of claiming the keyboard issue fixed.
- [ ] Run mobile tests/typecheck; commit: `git commit -m "coach: preserve composer space and scroll only on message arrival"`.

## Task 9: After screenshots, generated bundle and regression gates

**Files:** api/tutor.js (generated), visual fixture/evidence folder; test harness changes only when needed for deterministic proof. No secrets/live model key.

- [ ] Reuse Task 0's exact fixture, pt locale, viewport and temporary local browser harness with branch components. Start with `npm run web -w @ascend/mobile`. Alternate documented build: `npm run build:web -w @ascend/mobile`; serve exported output only with a local static server compatible with the Expo output. Do not deploy. Monitor startup errors, shut down the server after capture and retain no browser private state.
- [ ] Capture `after-normal.png`, `after-closed.png`, `after-reply.png`, `after-analysis-expanded.png`, `after-legacy.png`. Inspect each actual screenshot: no repeated highlight, answer buttons not question prompts, quote/cancel inside composer, full analysis toggle visible, legacy Responder correct. Record source commit/build, platform/browser, dimensions and limitations in `README.md` in the evidence folder. Do not substitute Jest text snapshots for visual evidence.
- [ ] Record native manual checklist for Pedro: Android keyboard open/close, long draft + reply quote, gesture/nav safe area, analysis expanded and final toggle reachable, landscape/small viewport where available. Mark unchecked items explicitly; web does not prove native keyboard behavior.
- [ ] Rebuild generated API: `npm run bundle:vercel-tutor`. Review api/tutor.js for canonical schema + replyContext + legacy response alias and preserved privacy/gate behavior. Never hand-edit the bundle.
- [ ] Run, recording fresh results and counts:

```powershell
npm test -w @ascend/tutor
npm test -w @ascend/mobile
npm run typecheck -w @ascend/tutor
npm run typecheck -w @ascend/mobile
git diff --check
git diff main -- packages/tutor/src/rules.ts packages/domain packages/tutor/src/owner.ts
git diff main -- packages/tutor/src/server.ts
git diff main -- apps/mobile/src
```

- [ ] Protected diff must be empty. Review entire `git diff main` to prove feature/access/privacy lines unchanged, no unexpected dependencies, no chat rewrites or secret material. Re-run bundle script and confirm no generated drift. If any test fails, diagnose and fix in-scope; no weakening assertions.
- [ ] Commit only bundle, reviewed tests/fixture and evidence files with `git commit -m "coach: verify conversational UX and rebuild tutor bundle"`. Include no raw account data or session files. Report missing native/live gates, not a blanket production-ready claim.

## Task 10: Coordinator/TECH live bench and review handoff (not Claude execution)

**Owner:** TECH on the box; Claude supplies its branch SHA, tests, screenshots and outstanding gates. Claude must not retrieve a vault key or run a paid provider bench.

- [ ] TECH extends the pattern in `/workspace/ascend-docs/review/smoke/concise-before-after-bench.mjs` under a separate conversational bench filename/output; do not overwrite existing concise results. Use the same model/privacy/settings for before vs after, bounded multi-turn requests and synthetic user data.
- [ ] Scenarios: (a) Coach asks closed goal -> actual option answer + replyContext -> coherent continuation; (b) open weight-trend answer -> associated reply -> coherent continuation; (c) goal/days/equipment already in context/history -> followUp null for a question that needs no missing information. Retain protein relevance/no unnecessary frequency recap, engine exact-load and requested/unsolicited swap controls.
- [ ] Record raw canonical/wire schema acceptance, no repeat-known questions, expected null, answer relevance, no duplicate user question, engine exact numbers, swap-gate non-consent, response lengths, tokens, reported cost and latency. Label smoke sample size; do not claim statistical confidence from one run/cell. Quality regression -> HOLD.
- [ ] TECH reports MERGE OK/HOLD with actual before/after evidence; Pedro completes native checklist. These are merge gates, not requirements for Claude to possess secrets.
- [ ] Claude reports implementation summary, exact verification commands/results, evidence paths and remaining gates to the coordinator. When the coordinator has explicit owner authorization for publishing, push feat/coach-conversational-ux and open a NORMAL READY-FOR-REVIEW PR to main, NOT a draft. Title `Coach conversational UX refinement`; body includes behavior changes, compatibility alias/removal criterion, tests/screenshots, native/live status, no agent footers. If authorization is absent, prepare the full PR text locally and stop before external publication.
- [ ] No automatic merge/deploy. Pedro merges with a normal merge commit after review and live/native gates. No squash/rebase/force-push workaround.

## Stop conditions and final self-review

Stop and report rather than bypassing: access refusal, unexpected tracked edits, incompatible strict JSON schema, runtime refinement omitted from validation, Contract A regression, privacy/owner/FEATURES/engine changes, destructive legacy migration, or inability to produce honest screenshots. Missing device access/live key is an explicit verification gap assigned to Pedro/TECH, never reason to relax invariants.

Before handoff, verify spec coverage: schema/alias Tasks 1-2; reply transport Task 2; guardrails Task 3; purposeful/contextual prompt Task 4; legacy/history Task 5; open/closed/retry UI Task 6; redundancy Task 7; layout Task 8; tests/bundle/visual evidence Task 9; live/native/ready-PR gates Task 10. Check type names match the interface map, all new strings localized, no model-generated duplicate alias, no original Coach question used as current request and no agent trailers. Report actual state, never assumed passes.
