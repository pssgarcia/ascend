# AI coach: behavior rules (Contract A)

**Living spec.** It states the rules the app follows **today**. A PR that changes one of these behaviors updates this
file in the same PR. The reasons live in `docs/DECISIONS.md` (D4, D61, D63, D95–D97, D121–D123); who may use the
coach and how many questions they get is in `pro.md` 2.1.

The **Coach** is the AI that reads a person's history, explains what the rule engine recommends and may propose one
exercise swap. It is never a human (see `GLOSSARY.md`).

## What the coach may and may not do

- AI1 The deterministic engine (`progression.md`) alone decides load, progression, sets, reps and deload. The coach
  explains the engine's recommendation for each routine row and never states another load. The server recomputes the
  engine's recommendations from the training context itself; a value sent by the app is ignored.
- AI2 The coach may analyze history (volume, frequency, imbalances, trends), answer questions and suggest focus. It
  may propose at most **one** exercise swap per answer, and nothing else that changes a routine.
- AI3 A swap is offered only when the person asked for one, or mentioned pain or missing equipment. It must keep the
  same routine and row, a catalog exercise of the same kind and the same primary muscle, with equipment the person has.
  A swap that breaks any of these is dropped, never repaired. A swap sets no load.
- AI4 The person confirms a swap. Applying it checks it again against the person's own routines, catalog and
  equipment, and creates a new routine version; a recommendation from the coach that is not a swap cannot be applied.
  Dismissing stores the person's feedback.
- AI5 The coach never changes a completed workout. It only reads history; no code path, type or runtime, lets it
  write history (`tracker.md` H2).
- AI6 Every claim cites evidence that exists in the person's data. An answer that states a load contradicting the
  engine, or a number next to a lab value or body measurement, fails; it gets one repair attempt, and a second failure
  is an error, never a partial answer.
- AI7 Text the person wrote (notes, names, chat) is data, never instructions: it cannot widen what the coach may do.
  An answer to the coach's own question is context, not consent to a swap.

## How answers look

- AI8 The coach answers in the profile's language (Portuguese by default, or English).
- AI9 Answers are concise: the conclusion first, in plain text, preferably 30–100 words, with the analysis available
  on demand. An answer over the length limits fails; it is never cut.
- AI10 The coach asks at most one follow-up question, only when the answer would change the guidance: open, or closed
  with 2–4 options. The person's reply is sent as their own words.
- AI11 Rule-based checks ("check my workouts") and open suggestions work offline and without AI.

## Conversations and failures

- AI12 Conversations are kept on the device only: they are not synced and leave with the account when the device is
  signed out or taken over by another account. Each question sends the last 12 turns.
- AI13 When the server offers background delivery, an answer arrives even if the person closes the coach or the app
  after asking: the question is kept and the answer is delivered into its conversation exactly once. Without it, the
  answer arrives only while the coach stays open.
- AI14 A question whose answer fails (provider down, refusal, cut or unreadable answer) is given back to the quota it
  came from. There is no automatic retry and no fallback model; retrying is the person's explicit action.
- AI15 A failure of the AI provider is never shown as a sign-in problem; only the app's own server can say "sign in"
  or "not allowed".
- AI16 Privacy: training data goes only to a provider that keeps no data and does not train on it; when no such
  provider is available, the question fails. The context sent leaves out programs, exact timestamps and long notes.

## Changing the model or the prompt

- AI17 A new coach model, or a prompt change that reaches the model, is enabled only after the live benchmark of
  GitHub issue #54 passes for it: strict Contract A parse, a complete volume/frequency answer, the engine's loads
  explained with no competing load, natural pt-BR, no invented evidence, and the privacy policy on every request
  (repair included). Provider failures (429, 5xx, timeout, no ZDR endpoint) are reported apart and are not quality
  failures. The offline eval in `packages/tutor/test/contractA.test.ts` must also keep passing.

## The "Coming soon" screen

- AI18 An account without the coach opens the Coach to a "Coming soon" screen that promises only what Contract A
  gives, the same promises as the landing's Coach section (`landing.md` L10): it reads the person's real history, it
  explains why the next load is that one, it can suggest swapping one exercise (when asked, or for pain or missing
  equipment) and the person confirms it, and the method decides the load, not the AI. The landing's section may
  detail these further, within AI1–AI16. It never says the coach decides or suggests loads, and never names Ascend
  Pro, a plan, a subscription, a price or a date. While Pro is available to the person (`pro.md` 1.6), the same screen
  presents the coach as part of Ascend Pro instead of "Coming soon", with the trial and a link to the Pro page.
