# Progression: behavior rules

**Living spec.** It states the rules the app follows **today**. A PR that changes one of these behaviors updates this
file in the same PR. The reasons live in `docs/DECISIONS.md` (D13, D49, D50, D84, D91, D98–D102).

**Premise:** every workout tries to beat the previous one. One workout is enough to earn a step; the app never waits
for two or more sessions. These rules feed the hints inside the active workout, the rule-based suggestions and what the
AI coach explains (`coach.md`); the coach never overrides them.

## Targets during a workout

- P1 Double progression: an exercise is ready for more load when, **in the last workout**, every planned working set
  reached the top of **its own** rep range at no less than its planned load. The top comes from the rep range
  (`tracker.md` R9); a set left without reps has none until its first workout, and gets no step before that.
- P2 One more rep is progression too. Below the top of the range, each set planned with a rep range gets a rep goal:
  the same set's reps last time + 1, kept inside the range. With a heavier load than last time, the goal goes back to
  the bottom of the range. The goal is the set's reps placeholder (`tracker.md` S10), and completing a blank set
  records it (`tracker.md` S8). While no load step is due, the exercise card says the goal is one rep more than last
  time.
- P3 The hint is decided set by set. Each planned working set is compared with its own counterpart in the last
  workout (by planned position when every planned set finds its counterpart, otherwise by order among that workout's
  working sets). Sets added on the day are ignored on both sides. Warm-up, back-off and cluster sets never take part.
- P4 When P1 holds, the card suggests the next load ("Time to go up"): each set steps up from the load it was lifted
  at, so a pyramid keeps its shape. Accepting fills the new load into the pending planned sets of that exercise; sets
  added on the day are not touched. A dismissed hint stays dismissed for that workout.
- P5 A completed set that beat the same set last time shows how: "+N reps" at the same load, or "+X kg" with more
  load.
- P6 Load step: barbell, machine and plate 2.5 kg; dumbbell and kettlebell 2 kg; other 1.25 kg; cable exercises 1.25
  kg; bodyweight, suspension and band exercises are not load-progressed. The next load is the lifted load plus one
  step, not rounded to a grid.

## Engine signals (rule-based suggestions)

These decide, per routine row of a weight-and-reps exercise, whether to suggest more load, hold or deload. They are
stored as suggestions the user applies or dismisses, per exercise, never as a general deload.

- P7 Priority: "ready to progress" (P1) beats "stalled".
- P8 Sessions are only compared at comparable loads. More reps at the same load is progress, never a plateau. Fewer
  reps right after a load increase is progress too.
- P9 Stall: the last 3 sessions are at the same load and the newest neither scores above the oldest of them nor totals
  more reps over the sets both have.
- P10 Regression: the two newest sessions are both more than 5% below the best of the last 6 done at the newest load
  or heavier, and the newest load is not above the previous one. One weak session alone is not a trend.
- P11 Deload (on a stall or a regression): about 10% off, in whole load steps (at least one), counted down from the
  current load; no deload when a step down would leave nothing.
- P12 After a break of 28 days or more since the last workout, the engine proposes no load change; it gives only a
  note suggesting an easier return.
