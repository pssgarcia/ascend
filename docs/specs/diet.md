# Diet: behavior rules

**Living spec.** It states the rules the app follows **today**. A PR that changes one of these behaviors updates this
file in the same PR. The reasons live in `docs/DECISIONS.md` (D51, D54–D57, D90). Reading a diet from a PDF is in
`imports.md`.

- D-1 The Diet tab **tracks adherence** to a protocol written by a nutritionist. It never prescribes: it suggests no
  foods, amounts, targets, water or doses, and every number it derives comes from the protocol (diet prescription is
  restricted to nutritionists in Brazil).
- D-2 A protocol has meals (each with options, "choose one" groups and fixed items, and an optional time),
  supplements (fixed dose or a dose per kg of bodyweight, with timing), optional macro and water targets, equivalence
  tables, cooking losses and an optional free-meal rule. Limits: 12 meals, 8 options per meal, 20 items per option, 30
  supplements, 10 litres of water.
- D-3 One protocol is active at a time. Importing or creating a new one archives the previous one; days logged under
  it keep showing as they were.
- D-4 A protocol can be created by hand or from a PDF, and the same editor fixes either. Saving needs a name and at
  least one meal with food; empty options, groups and tables are dropped.
- D-5 Editing a saved protocol changes the same protocol in place. Logged days are never rewritten: entries of a
  removed meal or supplement stay in the day but no longer count, so a past day's adherence is recomputed against the
  edited plan. An option or choice that no longer exists falls back to the first one.
- D-6 Deleting a diet (after a confirmation) removes the protocol and every day logged under it, on this device and in
  the cloud; that deletion wins over anything logged meanwhile on another device. Older archived protocols stay
  archived.
- D-7 Each day is logged by local date: meals, water and supplements taken. A meal is done (with the option and
  choices eaten), skipped or off plan; a day without a record is not logged.
  Day adherence = meals on plan (the free meal included) / meals in the protocol.
- D-8 Free meal: per week (from the profile's first day of the week) the protocol allows a number of free meals; one
  replaces the last N meals of that day. When the rule says so, a meal off plan that week voids the free meal.
- D-9 Derived numbers, never new prescriptions: a per-kg supplement dose for the current bodyweight (rounded to half a
  unit); raw ↔ cooked weight from the protocol's cooking loss; an equivalent amount of another food of the same
  equivalence group (grams rounded to 5 g, counts to one decimal). The app does not check the macro targets against the
  stated calories: the plan's numbers are shown as written.
