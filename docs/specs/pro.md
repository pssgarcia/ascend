# Ascend Pro: product and billing spec

**Living spec.** It states the rules of Pro and billing. A PR that changes a behavior described here updates this spec
in the same PR.
**Marking:** each rule is **[in effect]** (the app or the server already enforces it, behind the `pro` flag while Pro is
not launched) or **[launch target]** (decided, not built yet).
**Decisions:** D105 onward in `docs/DECISIONS.md` (the why of each rule). Implementation plan in the milestone "Ascend
Pro: billing + novas features"; pending decisions in issue #52. How it is built: the "Billing" section of
[`docs/ARCHITECTURE.md`](../ARCHITECTURE.md#billing-ascend-pro). What the coach does (what the AI may do) is in
[`coach.md`](coach.md); this spec only covers who has access and how much.
**Goal:** monetize the Ascend PWA without making the Free plan worse, without tying business rules to the payment
gateway and without losing offline use during a workout.

---

# 1. Product

## 1.1 Plans

### Ascend Free
Everything the app does today, with one restriction:
- Logging workouts, loads and reps; full history.
- Up to **5 routines** (see 2.2). **[in effect]**
- Deterministic progression (double progression, "+1 rep", "Time to go up"), stagnation detection and deload by the
  rules engine (`progression.md`). They cost nothing and stay Free.
- Current statistics (Statistics screen: 1RM, volume, records, muscle distribution, streak).
- Diet (protocol adherence, `diet.md`).
- Backup and sync.
- **Basic post-workout summary** without AI: the day's records and a comparison with the previous workout (see 2.4).
  **[in effect]**
- **Body measurements** (new feature, requested by a user; own spec, outside billing; see 1.5).

### Ascend Pro
Everything in Free, plus:
1. **AI coach**: 10 questions a day, at most 150 in 30 days (2.1). **[in effect]**
2. **Unlimited routines.** **[in effect]**
3. **Smart weekly summary.** **[in effect]**
4. **Full post-workout summary** (2.4). **[in effect]**

Free has no coach quota: the trial is how people try the coach (1.3). v1 gets no more Pro features; new training tools
(plate calculator, warm-up generator) go to Free when built, and AI-assisted PDF import is decided after launch, with
usage data (D113).

## 1.2 Access matrix

| Feature | Free | Pro | Enforced on the server | Status |
|---|---:|---:|:---:|---|
| Workout logging, history, current statistics | Yes | Yes | — | in effect |
| Progression and stagnation engine (rules) | Yes | Yes | — | in effect |
| Routines (archived ones count) | 5 | Unlimited | Yes | in effect |
| AI coach | No | 10/day, 150 in 30 days (+ annual bonus) | Yes | in effect |
| Weekly summary | No | 1 per week (+1 retry if it fails) | Yes | launch target |
| Post-workout summary | Basic | Full | No (computed locally, no cost) | in effect |
| Diet, backup, sync, body measurements | Yes | Yes | — | in effect (measurements: target) |

General rules **[in effect]**:
- Every Pro feature is enforced on the server. The app only shows states and invitations; no Pro feature is unlocked by
  local settings, by a parameter the app sends or by a plan stored on the device.
- Nobody loses data because of their plan. A downgrade does not delete routines, coach conversations or summaries
  already generated (they stay readable).
- Coach quotas come from the plan defined on the server, never from the app.
- Deliberate exception: the full post-workout summary is a local computation with no cost; the app shows the Pro version
  based on the last known plan. Bypassing it costs nothing and exposes no one else's data, so it is not enforced on the
  server (D113).

## 1.3 Trial (D111)

- 7 days of Pro, **once per account** (also when the person taps several times at once), without asking for a card or
  Pix, with the **full Pro quota** (10/day, D114). **[in effect]**
- It starts when the person taps "Try Pro for 7 days" (at one of the entry points in 1.6 or on the Plan screen), not at
  sign-up: people who already use the app get the trial too, and it starts when they are interested.
  **[in effect]**
- Someone who already has Pro cannot start a trial. **[in effect]**
- The weekly summary must show up during the trial: since it is on demand (2.3), someone who trained the previous week
  sees the summary on day one; a new user gets at least one Monday within the 7 days. The summary screen shows the
  week in progress ("your summary is ready on Monday") to someone without a full week yet. **[in effect]**
- End of trial = normal downgrade: nothing is deleted; routines created during the trial stay, but no new ones can be
  created above 5. **[in effect]** A card on Home 2 days before, which the person can dismiss (a notification once they exist;
  see the Notifications milestone). **[in effect]**
- Subscribing during the trial ends the trial (the subscription takes over). **[in effect]**
- On the last day and when it ends, the app opens the pricing card (3.9) with the annual plan selected and shows what
  the person used during the trial (D117): coach questions and summaries generated **[in effect]**.
  Each opens by itself once per device, never during a workout, and not more than 7 days after the end.

## 1.4 Required account (D106, D127) **[in effect]**

The app requires an account, ahead of the billing launch (D127). The "use without an account" mode (data only on the
device) is removed. The gate itself (straight to the create-account form) is in `sync.md` (Y12); it never mentions payment.

- The app **stays local-first**: with the account signed in, workouts work without signal at the gym and sync later.
  "No offline" here means no anonymous use, not no offline operation.
- People already using it without an account are stopped by the gate at the next open (never mid-workout); on first
  sign-in, local data goes up automatically through the existing sync (`sync.md` Y10). Nothing is deleted. Routines above the Free limit go up too (see 2.2, "older accounts").
- Consequence: every limit goes through the server, because all data goes through sync.

## 1.5 Out of v1

- Advanced dashboard, advanced muscle volume, period comparison: these analyses already exist and run on the device;
  taking them out of Free breaks the rule of not making Free worse. Revisit with usage data.
- Advanced nutrition analysis: the diet module records **adherence**, not calories eaten; existing macros are targets.
  There is no real data for "average calories eaten".
- Coach comment on the post-workout summary (2.4).
- Body measurements: a new Free feature, with its own spec (backlog "Bodyweight + trend").
- App Store / Play Store purchases (store phase; see 3.7).
- B2B2C for coaching businesses (D119): comes after the Pro launch. Billing only has to keep the door open: sponsored
  Pro is one more access source (3.2), and the coaching business is one more payer. Terms in `GLOSSARY.md`.

## 1.6 Pro entry points

Where Pro shows up for the person. **All of this appears only while Pro is available to them** (gradual rollout
controlled on the server, D120); until then, the app shows no plan, limit, trial or invitation. **[in effect]**

Contextual (shown when the person hits a limit or a Pro feature):
- When trying to create the 6th routine (create, duplicate or import): explains the limit and leads to the Pro
  page. **[in effect]**
- When a Free user taps the Coach: an introduction to the Coach and "Try Pro for 7 days". **[in effect]**
- In the post-workout summary: the Pro part appears locked, with an invitation to the trial (2.4). **[in effect]**
- In the weekly summary: a locked preview for Free users. **[in effect]**
- On the last day of the trial and when it ends: pricing card (1.3, 3.9). **[in effect]**

Fixed and discreet:
- A "Plan" row in Settings, with the current plan, opening the Plan screen (plan, status, routine and coach usage).
  **[in effect]**
- A card at the top of Profile: for Free users, an invitation with the trial; for Pro users, "Your plan: Pro"
  and the founder badge. **[in effect]**
- The Pro page: what changes from Free to Pro, the trial and the pricing card (3.9). It lists only what already exists;
  each summary joins it when built. **[in effect]**
- A "Pro" button on the Train tab. The behavior for people who already have Pro or are on the trial is still to be
  decided, following the rule below. **[launch target]**

Rules:
- Someone who already pays never sees an invitation to pay.
- No "Upgrade" button in every tab header and no permanent banners.

---

# 2. Pro features

## 2.1 AI coach

What the coach can do, how it answers and what happens when an answer fails is in [`coach.md`](coach.md). This section
covers access and quotas.

- **Access [in effect]:** only people with Pro (subscription, trial or granted access) use the coach; for Free users
  the server refuses before any model call and the app does not open the coach. The invitation (1.6) is a launch
  target.
- **Limits (D114) [in effect]:** 10 questions a day and at most 150 in 30 rolling days. The daily quota is counted per
  person and renews at midnight São Paulo time. Each question is counted once; when the answer fails, the question is
  given back. The 30-day cap only shows in the app when about 20 are left. The quota comes from the plan; the app does
  not set it.
- **Annual bonus (D116):** 100 questions per annual purchase, used only when the daily or 30-day quota runs out; an
  answer that fails gives the question back to the bonus when the bonus paid for it. **[in effect]** Granted at
  each annual purchase (D134), ready to use at once; the balance expires at the end of that purchase's period; a refund
  removes the bonus. Annual plan only. **[in effect on the server]**
- **Owner and testers [in effect]:** have Pro through granted access (3.2), not through an exception in the code.
- **What the app shows:** on the Plan screen, what is left for the day, for the 30 days (near the cap) and in the
  bonus. **[in effect]** With each answer and when the quota runs out, what is left and when the quota renews.
  **[launch target]**

Acceptance criteria:
- Free: refused before any model call.
- Pro within quota: normal answer, with what is left.
- Pro out of daily or 30-day quota and without bonus: refused, with the renewal time.
- Annual Pro out of quota with bonus: normal answer, using the bonus.
- N simultaneous questions with quota k < N: exactly k go through.
- Provider failure: the question is given back.

## 2.2 Unlimited routines (D108)

**Free [in effect]:** up to 5 routines. All non-deleted routines count, archived ones included. **Routines** are
counted, never versions of a routine. Deleting a routine frees the slot; archiving does not. Archived routines stay
visible (collapsed at the end of the Train tab) so they can be deleted.

Server enforcement **[in effect]**:
- The limit applies when a routine comes into existence: creating a new one or restoring a deleted one.
- Editing, archiving or deleting an existing routine always goes through.
- Two simultaneous creations do not break the limit.
- A refused routine leaves no stray versions on the server.

In the app **[in effect]**:
- The app shows the notice (1.6) when trying to create the 6th routine. This is only UX; the guarantee is the
  server's.
- If sync refuses a routine because of the limit (outdated plan on the device or offline creation), the routine stays
  on the device marked "not synced — Free plan limit", stays usable there and is offered again on every sync. This
  refusal is distinct from "storage full". Offering an upgrade or deleting another routine at that moment is a
  **[launch target]**.

Older accounts: someone who already has more than 5 routines on the server keeps all of them; they just cannot create
new ones until they are below 5 or subscribe. **[in effect]** Local data of someone who never had an account: on first
sign-in, the first 5 routines (by creation date) go up; the rest stay local and marked, as above. **[launch target]**

Downgrade: no routine is removed. **[in effect]**

Acceptance criteria:
- Free with 5 routines: the 6th is refused, including by a direct write to the server, without going through the app.
- Free with 5, one archived: the 6th is refused. Delete one: the 6th goes through.
- Restoring a deleted one with 5 active: refused.
- Pro: 6+ go through.
- Two concurrent creations with 4 routines: one goes through, the other is refused.
- Someone who already had 7 routines: edits and deletes normally; cannot create.

## 2.3 Smart weekly summary (D109, D136) **[in effect]**

**Generated on demand**, not on a schedule. It covers the last full week, Monday to Sunday, São Paulo time.

What the person sees: full-screen slides, one question each, like stories.
- **Days**: did I show up? A circle per day, against the planned days when set, and the weeks in a row.
- **Exercises**: how many are moving up; only the stalled and regressing ones are named.
- **Records** of the week, when there are any.
- **Pace**: sets of the week next to the ones before and to the usual week.
- **Focus**: the only slide the AI writes: one thing to pay attention to in the week that has just started, and why. From
  here the person can open the Coach with a question about it already written; they send it, and only then does it use the
  quota.
- A slide with nothing to say is left out. The slides move on by themselves; tap to go on, tap the left edge to go back,
  hold or press pause to stop. With the system's reduced motion setting on, or a screen reader, nothing moves by itself.

Flow:
1. The app computes the numbers from the workouts on the device and shows them at once, offline too.
2. For a Pro user it syncs and asks the server for the text while the person goes through the slides (the server uses
   only data that is in the cloud).
3. The server checks the plan and reserves that week's generation for the person, once.
4. It computes the same indicators from the whole history in the cloud (see below).
5. The AI interprets them, under the same rules as Contract A (`coach.md`): it does not decide load, sets or reps. The
   text has no numbers (the slides before it have them), no advice to raise or lower a load, no deload and at most two
   sentences. A text that breaks a rule is written again once, then refused.
6. Text and numbers are stored. Later openings show what was stored.

Indicators:
- Consistency: workouts, days with a workout against the profile's training days per week (when set), and weeks in a
  row with a workout. Two workouts on the same day are one day.
- Work done: sets and volume, with the profile's counting options, next to each of the 4 weeks before. The usual week is
  the average of those that had a workout, and weeks before the person's first workout ever are left out.
- Records: the ones the app celebrated in the week's workouts (`tracker.md` A3, A4), at most one per exercise, from the
  best before to the best of the week. They are checked against the whole history, not only the 4 weeks.
- Engine signals: progressing, stalled or regressing (`progression.md` P9, P10) for each exercise trained in the week, as
  it stood when the week ended. Exercises without enough data are left out.
- Workouts after the week never change its numbers. A workout belongs to the week in which it ended.

Rules:
- One generation per person per week and at most one retry, only if the first one failed (D114). The limit is against
  abuse, not about cost.
- Its own budget: it does not use the coach's daily quota.
- If the AI fails, the numbers are stored and shown anyway, with a notice; the person can ask for the retry.
- Without internet, or while workouts of that week are still missing in the cloud, the last slide says so and no try is
  used: the one text of the week is never written about half of it.
- A week without workouts shows only the days and makes no model call.
- Someone whose first full week is not over yet sees the week in progress and "your summary is ready on Monday".
- Summaries already generated stay readable after a downgrade. The app opens the last full week only.
- Free users see the slide with their days and then a locked one with the invitation to the trial (1.6). Starting the
  trial there opens the summary in place.

It opens from a card on Home when last week had a workout, until the person opens the summary or dismisses the card on
that device.

There is no "your summary is here" notification. A scheduled delivery can be added later, once there are native push
notifications, without changing these rules.

Acceptance criteria:
- Free: refused.
- Two simultaneous openings: one generation.
- Model failure: indicators available; retry possible.
- Indicators match the logged workouts.

## 2.4 Post-workout summary (D112, split in D113) **[in effect]**

The end-of-workout screen shows, **without AI**:

**Free (basic):**
- Praise first, one line the log can prove, the rarest first: the first workout ever, a milestone (10, 25 and every 50
  workouts), the heaviest load ever logged in an exercise (called the best
  workout so far only when at least half of the exercises went up too), every compared exercise above last time, at least half of
  them, some of them. A workout with nothing above the last one is told so kindly, never as a win.
  Duration, sets and volume are one line.
- The workout as a pile of weight plates, one per exercise, falling one by one with a light vibration. At the bottom
  and gray, what did not go up; above, what went up; on top and last to fall, the records of the day (`tracker.md`
  A3). Each plate has the exercise and what changed ("+2.5 kg", "+1 rep", "same", "-1 rep"), or its best set when there
  is nothing to compare with. With more than 10 exercises, the ones that did not fit share the bottom plate. A screen
  reader hears it as one sentence. Pressing it opens the workout.
- Once the last plate lands, the two apps to share to (2.5) come in; the blocks below come in as the person scrolls to
  them, each one once. "Done" is there from the start.
- Confetti only for the first four cases of the praise, after the last plate. With the system's reduced motion setting
  on, nothing moves: the pile is already there and the words and the numbers are the same.
- Per exercise, a comparison with the previous workout of the same routine: +load, +reps, same or below (same rule as
  the engine: one more rep at the same load is progression, `progression.md` P2). Working sets are compared in order
  and warm-ups are left out. More load counts as progress whatever the reps; on assisted exercises, less help is more
  load. With the same load and reps, fewer sets than last time is below. Timed holds compare time. Runs, stairs and
  other cardio, and exercises that were not in the previous workout, get no comparison.

**Pro (full), on top of basic:**
- **Am I getting stronger?** How much the person grew in this routine over the last 12 weeks, as a percentage and a
  curve: for each loaded exercise of the workout, the best estimated 1RM so far against its first workout in the
  window, averaged. It follows the best so far, so fewer reps right after a load step do not lower it. Only the heaviest
  load so far counts: a lighter one leaves the curve where it was, whatever the reps (same rule as `coach.md` AI24,
  D142). It needs 3 workouts of the routine, names the exercise that grew the most and says the number is an estimate. With no growth it
  says so.
- **What do I do next?** The next workout of the routine, exercise by exercise, as the engine sees it now: go up, go
  back (with the reason) or the reps to aim for (`progression.md` P1, P2, P9 to P11). Changes come first. It is
  advice: the routine is not changed by it.
- **Ask the coach**, the last row of the next workout: opens the Coach with a question about the workout already
  written; the person sends it, and only then does it use the quota.
- After v1: a coach comment on the workout, on demand (button), using the quota; never automatic.

The target for the next session ("+1 rep" / "Time to go up", `progression.md`) already shows during the workout in
Free and stays there.

Rules: computed on the device, works offline, zero cost. A workout with no comparable previous workout shows only the
day's numbers (and, when it came from a routine, a line saying the comparison starts next time). For Free users, the
Pro part appears locked, with their own curve but not the number, and an invitation to the trial (1.6); starting the
trial there opens it in place.
Someone with an unpaid renewal sees no invitation, and while Pro is not available to the person the summary is only the
basic one.

## 2.5 Share a workout as an image (#71, #198) **[in effect]**

For everyone, from the end of a workout and from the share button or the menu of any workout in the history (`tracker.md` H5).

- Vertical 1080 × 1920 pictures, swiped sideways. Each appears only when the workout has something to say in it:
  1. the pile of plates with a headline in the person's own voice;
  2. the exercises, and the muscles they work on a body seen from the front and the back (secondary muscles fainter);
  3. the numbers: time, total weight, sets, exercises that went up, records;
  4. the heaviest-load record of the day;
  5. before and today: the load that grew the most since the first workout of the last 12 weeks, only when today is the
     heaviest of them. The two piles keep the real proportion between the loads;
  6. the total weight compared with something no heavier than it (a fridge, 100 kg; a piano, 250 kg; a car, 1,100 kg;
     a bus, 12 t). Under 100 kg there is no comparison and no picture;
  7. the growth in the routine, for those whose plan has the full post-workout summary (2.4), only when it is positive;
  8. only time, total weight and sets, made for a photo.
- The background is dark, light, a photo of the person's own, or none (a transparent picture to place over something).
- The headline of the pile is the heaviest-load record of the day ("22 kg. My record:
  Dumbbell bench press"); without one, how many exercises beat the last workout; without that, the sets done.
- No picture shows what went below last time: that plate has the best set instead.
- The person sees the result before sharing. The picture is made on the device. It goes to Ascend only as the
  picture of a link (2.6), and with a photo as background, the photo goes in it.
- WhatsApp and X open that app itself, with the text and the link (2.6) already written. A web page cannot attach a file
  there, so the link shows the picture (2.6), which is also copied, for the person to paste.
- Instagram opens the phone's share sheet with only the picture, and the person picks Instagram there: that is the only
  way a web page gets the picture into it. Where there is no share sheet (a computer) it is not offered.
- "Other apps" opens the phone's share sheet with the picture, the text and the link. Downloading saves the picture; on
  an iPhone it opens the share sheet, which has "Save Image".
- The workout can also be copied as text: title, date, each exercise with its sets and what went up.

## 2.6 The link of a shared workout (#72) **[in effect]**

For everyone. Sharing to WhatsApp, X or other apps, or copying the text, also sends a link, `ascendlift.app/t/<token>`, that opens the
workout. There is nothing to turn on: sharing creates the page, and only whoever has the link can open it (the token is
random and search engines are told not to index it). Downloading the picture or
sharing to Instagram creates no page and sends no link.

- **What it shows**, with or without an account: the first name of whoever shared it, the date, the title, time, volume,
  sets, each exercise with its sets, and which exercises were a weight record. Never notes, RPE, body weight, other
  workouts or the e-mail.
- **In a chat, the link shows the picture the person chose** (D140), above the text: the same content laid out wide, with
  the words on the left and the drawing, or their photo, on the right, because chats only show wide pictures large. Its
  title is "Treino de <first name> no Ascend". Each chosen picture gets a link of its own. Ascend keeps the newest 50 of
  a person and stops serving one when the workout or the account is deleted; a chat that already showed it keeps its
  copy. Links from before this, and the native app's, show the logo.
- It shows the workout as it is now: a correction appears there, and deleting the workout or the account ends the link.
- **Save this workout to my routines** keeps exercises, sets and reps (as rep ranges, `tracker.md` R9), without the other person's loads. An exercise they
  created is matched by name or created. It counts toward the routine limit (2.1 of the plan). Without an account the
  person creates one first and comes back to the workout; the account gets `signup_source = workout`.
- Without a connection the picture goes without a link. Some apps drop the text that comes with a picture. The native app
  sends only the picture.

---

# 3. Billing

## 3.1 Principle **[in effect]**

The app knows only the person's **effective plan**. The gateway processes payments; the server confirms the state of
each subscription with the gateway, stores that state and enforces the limits; the app presents. The business rules do
not depend on which gateway is used.

## 3.2 Access source (D107) **[in effect]**

- A person's plan is never stored separately: it is always **derived** from two sources, and the best plan between
  them wins. With neither, the person is Free. One source of truth, no divergence.
  - **Subscriptions** that grant access now (3.4).
  - **Granted access** without a subscription, valid and not revoked: owner, tester, courtesy, support, trial (1.3) and,
    later, Pro sponsored by a coaching business (D119). It may or may not have an end date.
- The limits and features of each plan (routines, coach quotas, summary retries, annual bonus) are defined on the
  server, per plan.
- Each subscription records the interval (monthly or annual), whether it renews (monthly) or was paid once (annual,
  D134), the price charged and whether it is a founder subscription (D115).
- Billing data is not a sync document: it does not go to the device the way workouts or routines do.

## 3.3 What the app shows **[in effect]**

The app asks the server for the person's plan: plan, status, source, end of the period or trial, whether renewal was
cancelled, interval, whether it is a founder, whether the trial was already used, features, limits and usage (questions
left for the day, the 30 days and the bonus; routines in use). Also what the person may buy now and for how much (the
same rule that charges, so the app never shows another price), until when a refund is open, and whether a renewal is
unpaid or a payment is being confirmed.

The app keeps the last response to show offline; it never unlocks anything on the server. Any unexpected response is
read as Free, never as more access.

## 3.4 Lifecycle

States: pending, trialing, active, past due, cancelled, expired, refunded.

Grants Pro access **[in effect]**:
- Trialing and active. Access that does not renew (annual, or monthly with renewal turned off) ends with its period
  even if the gateway never says so.
- Cancelled while the paid period lasts (cancelled, but already paid up to the date).
- Past due, for 7 days from the first failed renewal (D135). A new payment ends the lateness. Someone who never paid
  (first charge refused) gets nothing.

Does not grant access: pending, expired, refunded, cancelled after the end of the period. **[in effect]**

Refund under the right of withdrawal (CDC): within 7 days of the first payment of a subscription, or of each annual
purchase, the person asks and gets it without anyone's approval (D135). Full refund, access ends immediately and the
annual bonus is removed. A monthly renewal does not open a new 7 days.

After the 7 days (D117), cancelling turns renewal off; access lasts until the end of the paid period, with no
pro-rata refund (for monthly and annual alike). Both are on the Plan screen, one confirmation away. **[in effect]** The terms of use must say
this clearly (3.8). **[launch target]**

Late payment on the Plan screen **[in effect]**: during the 7 days, until when Pro stays on; after them, that the account
is Free and that cancelling the renewal frees the person to choose a plan again.

Buying **[in effect; no real gateway yet, so the app answers that payments are not open]** (D134):
- The server decides who may buy and the price; the app only says monthly or annual.
- Someone with a renewing subscription, also with a late payment, cannot buy another one.
- **The annual is 12 months paid once and never charges again by itself.** The next year can be bought in the last
  30 days of the current one and starts when it ends, so no paid day is lost. Before that, or to switch to monthly with
  paid time left, the purchase is refused.
- Granted access and the trial do not block a purchase.
- Payment happens on the gateway's page. Until the server confirms it (Pix takes a while), the Plan screen says it is
  waiting and checks by itself; coming back from the page is never taken as proof of payment. The person can say they did
  not pay, and the wait ends by itself after a day.
- The app warns before the annual ends: a card on Home in its last 30 days, which the person can dismiss (a notification
  once they exist).

## 3.5 Payment notifications and consistency **[in effect on the server, with the simulated gateway only]**

- Every gateway notification has its authenticity checked before anything else; if it is invalid, nothing is written.
- Each notification is recorded once; a repeated one is not processed again.
- **Notification order is not reliable:** on each notification, the server fetches the subscription's current state
  from the gateway and stores that state. Repeated or out-of-order notifications converge to the same result.
- A daily reconciliation covers lost notifications: it asks the gateway what changed in the last 3 days (a purchase
  whose first notification was lost is unknown to us), rereads every subscription that can still change, and tries
  again the notifications that could not be stored.
- A notification about a customer we do not know is recorded as failed, not refused, so the gateway does not stop
  sending the others.
- The notification log keeps no name, document or e-mail.
- Notifications carry no one's sign-in; the server credential billing uses to write serves no other part of the app.

## 3.6 Security

- Only the server writes subscriptions, gateway customers, payment notifications and granted access.
  Each person reads only their own billing data and writes none of it. **[in effect]**
- Weekly summaries are written only through the functions that count the tries, and each person reads only their own.
  **[in effect]**
- The app never sets its own plan or its own limit. **[in effect]**
- The billing server's database credential can only run the billing functions; it reads and writes no table.
  **[in effect]**
- Gateway credentials only on the server. **[launch target]**
- Audit trail: every payment notification is recorded and every granted access says who granted it.
  **[in effect]**
- Isolation between people and attempts to manipulate the plan from the app are tested. **[in effect]**

## 3.7 Gateway and stores (D110) **[launch target]**

- Billing talks to the gateway through its own interface; switching gateways or adding a store does not change these
  rules. Development and tests use a simulated gateway, which never runs on a deployed server.
- Real gateway: Brazilian, with **recurring card and Pix Automático** (monthly) and, for annual, **upfront Pix or card
  in up to 12 interest-free installments** (D115; drops to 6 if the gateway's installment fee is high; the fee is part
  of the selection criteria). Candidates: Asaas and AbacatePay first, then Pagar.me and Mercado Pago. The choice
  depends on the CNPJ. Pix Automático needs a CNPJ active for at least 6 months (Asaas's requirement, reported as a
  Central Bank rule), so a launch before that has the monthly plan by card only.
- **At first Pro is sold only through Google Play and the App Store (D138, #197).** The model accepts both as
  subscription sources; buying through them and validating their purchases are not built yet. The gateway above waits
  for demand (#64). Someone who uses the web subscribes in the store app, and Pro works on both.
- **In the stores the annual renews by itself, and the app says so clearly:** the price and the date of the next charge
  next to the buy button and on the Plan screen, how to cancel, and a warning 30 days before the renewal.
- To decide before building it (#197): installments, who handles the 7-day refund, the trial and the founder price.
  Until it is built, 3.4 and 3.9 describe the gateway rules, which the app still shows. Check the store rules in force before publishing (Apple 3.1.3(b), CADE decisions, Play Billing).

## 3.8 Legal requirements (before real charging) **[launch target]**

- CNPJ and NFS-e issuance.
- Terms of use and privacy policy (LGPD: health data is sensitive).
- 7-day right of withdrawal (CDC) and cancelling as simple as subscribing.
- Account deletion available in the app.
- Cancellation and refund policy (3.4) and the founder price and bonus rules in the terms.

## 3.9 Price, annual plan and pricing card (D115–D117, D138)

| | Monthly | Annual |
|---|---|---|
| Price | R$ 19,90/month | R$ 139,90/year (R$ 11,66/month, 41% off) |
| Payment | Recurring card or Pix Automático | Upfront Pix or card in up to 12 interest-free installments |
| Renewal | Automatic | None: the person buys the next year (D134) |
| Founder price | — | Bought during the launch period: R$ 139,90 for the next years too, while each is bought before the current one ends |
| "Founding member" badge | — | Yes (same rule as the founder price) |
| Question bonus | — | 100 per year (2.1) |

Prices are in the server's plan **[in effect]**, and the store products must carry the same ones (D138); charging is a **[launch target]**. The price is a starting point,
revisited after measuring the real cost per Pro user. The end of the founder period is set at launch and must be real
(a published date); until it is set, nobody is a founder. The server applies the founder price and badge. **[in effect on
the server]**

Pricing card **[in effect]**:
- Annual **preselected**, labeled "Best value", price shown as "R$ 11,66/month" with "R$ 139,90 per year" below,
  "Save 41%" and the benefits (+100 bonus questions; founder price and badge only while there is a founder period, with
  its date).
- Monthly below it, not highlighted.
- For someone who can still try Pro, the trial is the main button and subscribing the second one.
- No countdown and no false urgency.

Margin control (D118): track the AI cost per Pro user per month and in total, against net revenue. Target: AI cost below
25% of net revenue; above that, revise the plans' quotas.
