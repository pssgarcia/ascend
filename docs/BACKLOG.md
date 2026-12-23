# Backlog

Feature ideas not yet scheduled. When one starts, it gets a GitHub issue (spec and plan live there) and its decisions go to DECISIONS.md.
Personal data from the user's documents (names, registration numbers, PDFs) is never committed; describe only the shape.

## Done (moved out of the backlog)
- Diet v1 (D51) and v2: import, manual creation and editing (D56-D57), daily checklist, water, supplements with per-kg
  dose, free meal, swap calculator from the equivalence tables (D54), raw→cooked calculator.
- Suggested load for today: "Hora de subir" on the exercise card (D49) and per-set rep goals with "+1 rep" (D50).
- Free questions to the coach: the Coach is a chat with multi-turn history (D63), on its own server with real auth and
  a daily quota (D61), Anthropic or OpenAI (D62).
- Coach usage metrics: per-call tokens and outcomes, acceptance of suggestions (D64).

## Suggested order (updated 2026-10-17)
1. Weekly coach summary (proactive; one model call per user per week)
2. Bodyweight log + trend (today there is only one bodyweight in the profile)
3. Phase-aware coach + strength-loss alert (needs 2)
4. Coach memory across conversations (it proposes saving a preference or limit to the profile; the user accepts)
5. Session-only adjustments ("only 30 minutes today", travel routine) without changing the saved routine
6. Check-in report for the nutritionist/coach (B2B2C entry point)

## Bodyweight + trend
- Log weight (any frequency); show 7-day moving average and weekly rate ("-0.6 kg/week").
- Foundation for the phase-aware coach, the strength-loss alert and the check-in report.
- Optional body measurements and progress photos (photos stay on device / user's own storage).
  Body measurements were requested by a user through in-app feedback (noted 2026-11-20); Free feature in the
  Ascend Pro spec (`docs/specs/pro.md`).

## Diet ("Dieta" tab)
Goal: track **adherence to a professional's protocol**, not calorie counting. The nutritionist already did the math;
the app answers "did I follow it", "how do I swap correctly" and "how much is this cooked".

Shape of a typical protocol PDF (checked on the user's real file, 9 pages, not committed):
- Phase (e.g. cutting), daily kcal target, macros (carbs, protein, fat, fiber), minimum water.
- Meals 1..N, each with options A/B/C, or "CARBO (ESCOLHA 1): 340G X OU 350G Y ..." / "PROTEÍNA (ESCOLHA 1): ..." groups.
- Free meal rule: 1 per week, replaces the last two meals of the day, lost if the plan is broken during the week.
- Raw → cooked conversion by cooking method (air fryer ~30%, oven ~28%, pressure cooker ~25%, pan ~20%).
- Equivalence tables: fruits, carbs, proteins (e.g. 1 egg = 25 g mozzarella = 40 g light cream cheese).
- Supplements with doses and timing (e.g. creatine 1 g per 10 kg bodyweight, vitamin D 4000 IU).

### v1
- Import PDF via `packages/pdf` with a review screen (same pattern as `import-plan` / `planImport.ts`).
  Meal pages extract cleanly → deterministic parser. Tables extract scrambled → manual entry on the review
  screen, or an **opt-in** AI structuring call through `apps/api` (health data: never automatic).
- "Today" card: phase, kcal/macro targets, water counter.
- Daily checklist per meal: tap the option eaten (and which carb/protein in "choose 1" groups).
- Supplements checklist; dose computed from current bodyweight where the rule is per kg.
- Weekly free-meal token.
- Quietly flag when the macros don't add up to the stated kcal (happens on real files).

### v2
- Swap calculator from the equivalence tables ("no sweet potato: how much rice?").
- Cooked-weight calculator ("160 g raw chicken in the air fryer ≈ 112 g cooked").

## Phase-aware coach + strength-loss alert
- In a cut, holding loads is success: the double-progression engine must not read stagnation as a plateau/deload signal.
- Alert when estimated 1RM on main lifts drops more than ~5–8% over 3 weeks during a cut ("deficit may be too aggressive").
- Coach evidence includes diet adherence and bodyweight trend (read-only, like history).

## Check-in report
- Periodic summary to forward to the nutritionist/coach: bodyweight trend, diet adherence, workouts done, load progression.
- Export as PDF or shareable link.

## Training-side ideas from the same round
- Pre-workout readiness (sleep, energy, soreness: 3 taps) as coach evidence.
- Pain/injury notes per exercise → extra guardrail constraint (coach avoids or proposes a substitute).
- "Machine taken" quick swap during a workout (same muscle group + available equipment, from the catalog).
- Weekly coach summary (what improved, what stalled, adherence, next week's focus).
- Plate calculator and warm-up generator (Free when built, docs/specs/pro.md 1.1).

## Second round (non-diet)
Suggested priority: RIR per set → weekly volume per muscle vs target (suggested load and free questions are done).

### During the workout
- ~~**Suggested load for today**~~ (done, D49/D50): instead of only "last time: 80 kg × 10", show the target "today: 82.5 kg × 8"
  from the existing double-progression rule. Brings the coach into every session.
- **RIR per set (optional)**: one tap (0 / 1 / 2 / 3+) so the coach stops guessing effort.
- **"I only have 30 minutes"**: coach condenses today's routine (drops accessory sets, pairs into supersets).
  Applies to that session only; the saved routine is untouched.
- **Estimated workout duration** before starting, from real set/rest history.

### Planning and progress
- **Weekly volume per muscle vs target range** ("Chest: 8 sets this week, range 10–20") + forgotten-muscle warning.
  Muscle distribution already exists in the domain.
- **Goals with deadline and projection** ("bench 100 kg by December") from the estimated-1RM trend; in a cut, "hold X kg".
- **Training blocks (mesocycles)**: 4–6 weeks with a planned deload; at the end the coach proposes the next block.
  Builds on versioned routines.
- **Accumulated fatigue detector**: several sub-par sessions across exercises + low readiness → suggest a light week
  (today deload is decided per exercise).

### Coach
- ~~**Free questions about your history**~~ (done: the chat, D63) ("how much did my squat go up since August?"). Read-only; every answer cites
  the workouts that support it.
- **Temporary travel routine** ("hotel with dumbbells up to 20 kg"): provisional routine that does not replace the main one.

### Integrations and sharing
- **Health Connect** (Android): weight, steps, sleep. Native app only; not possible in the iPhone PWA
  (Apple Health would need a native iOS build).
- ~~**Share workout as an image** (summary + records) for WhatsApp/stories.~~ (done: #71, `pro.md` 2.5)
- **Social feed** (user request, 2026-11-20): follow friends, see their finished workouts in a feed, react/comment,
  share a workout or routine by link. Needs: public profile + privacy settings (private by default; health data is
  sensitive under LGPD), opt-in per workout, moderation/blocking, and server-side tables outside the sync model
  (workouts stay private documents; the feed reads a published copy). Not tied to billing.

## Coach cost, auth and monetization
Estimates only (no live call yet), from the current gateway (Opus 5.5, effort high, context up to 25 exercises × 6
sessions + last 12 workouts ≈ 10–15k input tokens, 3–8k output incl. thinking):
- Per analysis: Opus 5.5 high ≈ $0.15–0.20; Opus 5.5 medium ≈ $0.08–0.12; Sonnet 5.5 ≈ $0.05–0.08; Haiku 5.5 ≈ $0.005.
- Per user/month (Opus high): light (4 analyses) ≈ $0.70; active (weekly summary + 2/week) ≈ $2; heavy (daily free questions) $8–10+.
- Output tokens dominate the bill.

### Prerequisites before opening to other people
- ~~**Real auth on the coach server**~~ and ~~**per-account quotas**~~: done in D61 (Supabase token checked through
  `consume_coach_quota`, daily limit per user). Published on the PWA's Vercel project (D93). The coach UI stays behind `FEATURES.coach`.
- ~~**Log `response.usage` per call**~~: done in D64 (`coach_calls` table and views). Fill `coach_model_prices` to see cost.

### Cost levers
- Rule-based recommendations (double progression, plateau, deload, layoff note) cost nothing: keep them free.
- Try effort `medium` (measure quality first); weekly summary through the Batch API (50% off, async);
  route simple questions to Sonnet/Haiku.
- Record the upstream provider OpenRouter picked (`endpoint_provider`, today only in the Vercel trace) in
  `coach_calls`, to see cache hit rate per provider; needs a migration that changes `finish_coach_call` (D125).

### Business model (draft)
- **Free**: full tracker, offline, rule-based coach, backup/sync.
- **Pro** (e.g. R$ 14,90/month or R$ 99/year): AI coach analyses and free questions, weekly summary, AI-assisted
  PDF import (diet/training), check-in report, training blocks. Free tier gets a small AI quota (e.g. 3/month).
- **Organizations (B2B2C)**, shaped in D119 (terms in `GLOSSARY.md`; milestone "B2B2C: consultorias"): a fitness
  consultancy pays per active client and each linked client gets Sponsored Pro; its professionals follow adherence
  and manage the client's routines and diet in a web panel. After the Pro launch; interviews with 3–5 consultancies first.
- Payments: Android in-app digital subscriptions go through Play Billing (fee ~15% on subscriptions); the iPhone PWA
  is outside the App Store, so Stripe / Mercado Pago (Pix) directly. Confirm current store rules before launch.
- Legal to check: LGPD (health data is sensitive personal data: explicit consent, deletion, processor terms with
  Anthropic/Supabase); in Brazil diet prescription is restricted to nutritionists, so the diet tab tracks a
  professional's protocol and never prescribes; review training-prescription rules (CONFEF) for the coach wording.
- Path: (1) user + friends free, measure real usage; (2) closed beta with 1–3 professionals; (3) open freemium.
