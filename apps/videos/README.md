# Ascend videos

Instagram reels drawn in code: each frame is an SVG, the sound is synthesized, ffmpeg joins them. 1080×1920, 30 fps.

```bash
npm run render --workspace apps/videos -- 01-goal                 # dist/01-goal.mp4 and its contact sheet
npm run render --workspace apps/videos -- 01-goal --still 6.5     # one frame, dist/01-goal-6.5.png
npm run profile --workspace apps/videos                           # the profile picture, dist/profile.png
```

Needs Node 24+ (runs TypeScript directly) and `ffmpeg` on the PATH. `dist/` is not committed.

- `src/mascot.ts`: the mountain, shaped like the "A" of the mark, so it can turn into the logo. The amber headband appears only on a record.
- `src/reels/`: one file per video: `duration`, `frame(t)` and the `sounds` cues.
- Keep text between y 250 and y 1500: Instagram covers the rest with its own interface.
- Claims follow `docs/specs/landing.md` (L7 to L10): only what the app does today, the Coach as "Em breve".
- `assets/workout.png` is the app's real workout screen (web build, 360 points wide at 3x) with made-up data: last
  workout 3×10 squats at 100 kg and 3×8 bench presses at 80 kg. Never use a person's own data in a capture.
