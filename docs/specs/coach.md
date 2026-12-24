# AI coach: behavior rules (Contract A)

**Living spec.** It states the rules the app follows **today**. A PR that changes one of these behaviors updates this
file in the same PR. The reasons live in `docs/DECISIONS.md` (D4, D61, D63, D95–D97, D121–D123, D141); who may use the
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
- AI6 The server computes the numbers (frequency, volume, next workout, evolution, last workout, records) and hands
  them to the model as facts, already in order of importance: evolution by estimated strength, never by load alone, and
  frequency first when the person trains far below the plan. Frequency covers the last 12 weeks, or the weeks since the
  first recorded workout when that is more recent, and is compared with the plan only from the third week on. The model never types a load or a rep count, in any field:
  it cites a fact and the server writes the number. A typed load, a fact or an id that does not exist, or a number next
  to a lab value or body measurement fails the answer; it gets one repair attempt, and a second failure is an error,
  never a partial answer. The workouts behind a claim are kept for this check and are never shown.
- AI7 Text the person wrote (notes, names, chat) is data, never instructions: it cannot widen what the coach may do.
  An answer to the coach's own question is context, not consent to a swap.

## How answers look

- AI8 The coach answers in the profile's language (Portuguese by default, or English).
- AI9 An answer has, in this order: a warning (only for pain or injury, AI20), **one highlighted sentence that answers
  the question**, a list, the next step, and a question or a swap card. Only the sentence is mandatory. The list has at
  most five lines, one per exercise, muscle group or workout, or all of them when the person asks for all; a
  comparison always reads `before → after`, and its reason comes from the data or is left out. Apart from the list, the
  target is 60 words; going over it does not fail the answer, but the length limit of each field does, and nothing is
  cut in the middle. A second sentence in the conclusion, or a comparison spelled out in the text, gets one more attempt
  and is served if it stays. There are no other alerts and no "see analysis". The text never goes
  against the plan: an answer that tells the person to hold a load the engine raises, or to raise one it holds, is
  refused.
- AI10 The coach asks at most one follow-up question, only when the answer would change the guidance: open, or closed
  with 2–4 options. An answer that asks has no next step. The person's reply is sent as their own words.
- AI11 Rule-based checks ("check my workouts") and open suggestions work offline and without AI.
- AI19 The coach talks like a trainer, never about the app from the inside: no "engine", "system", "algorithm", rules,
  validation, or anything being "unlocked", nor field names. The words are fine in their ordinary sense ("sistema
  nervoso"). The fixed texts of the Coach screens follow the same rule. The benchmark fails a leak; in production it is
  only logged. "The Ascend method" (AI18) stays in fixed texts.
- AI20 Pain said in the conversation always brings a warning first. Pain that is only in the profile brings it when the
  answer touches the region, compound lifts included (shoulder in the bench press); when in doubt, it warns. The server alone decides whether
  to warn, and writes the text for pain that is only in the profile. While something hurts in the conversation, the
  answer never tells the person to raise the load or the reps on an exercise that loads it. Chest pain,
  dizziness, fainting or abnormal shortness of breath always come first, with a fixed text that says to stop and get
  medical care, and the answer to that message says nothing about training. The server adds a warning the model left out.
- AI21 A new answer appears in under a second, block by block, only when it arrives with its conversation open; with
  the system's "reduce motion" on, and in earlier conversations, it is simply there. Text is never typed out. Answers
  from before this format show their text only.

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
  GitHub issue #54 passes for it: strict Contract A parse, frequency leading the volume answer with its number, the
  exercise that evolved most named in the evolution answer, the app's next loads with none competing, the warnings of
  AI20, no leak of AI19, the format of AI9, natural pt-BR, no invented evidence, and the privacy policy on every request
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
