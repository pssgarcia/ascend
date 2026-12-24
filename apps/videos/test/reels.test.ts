import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Cue } from "../src/audio.ts";

type Reel = { duration: number; frame(t: number): string; sounds: Cue[] };
const names = readdirSync(new URL("../src/reels/", import.meta.url)).map((f) => f.replace(/\.ts$/, ""));

describe.each(names)("reel %s", (name) => {
  it("draws every frame with real numbers and keeps the sounds inside the video", async () => {
    const reel = (await import(`../src/reels/${name}.ts`)) as Reel;
    for (let i = 0; i < reel.duration * 30; i++) {
      const svg = reel.frame(i / 30).replace(/data:image[^"]+/g, "");
      expect(svg.length, `frame ${i}`).toBeGreaterThan(0);
      expect(svg, `frame ${i}`).not.toMatch(/NaN|undefined|Infinity/);
    }
    for (const cue of reel.sounds) {
      expect(cue.at).toBeGreaterThanOrEqual(0);
      expect(cue.at).toBeLessThan(reel.duration);
    }
  });
});
