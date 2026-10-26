import { BUILTIN_EXERCISES } from "@ascend/domain";
import { draw, figureFor, FIGURES, type Shape } from "../src/illustrations/figures";
import { LOOKS_LIKE } from "../src/illustrations/looksLike";

const points = (s: Shape): Array<[number, number]> =>
  s.t === "line" || s.t === "limb" ? [s.a, s.b] : s.t === "circle" || s.t === "ball" || s.t === "muscle" ? [s.c] : s.pts;

describe("exercise figures", () => {
  it("draws every built-in exercise", () => {
    const missing = BUILTIN_EXERCISES.filter((e) => !figureFor(e.id)).map((e) => e.id);
    expect(missing).toEqual([]);
  });

  it("has no figure for an unknown or custom exercise", () => {
    expect(figureFor("custom:abc")).toBeUndefined();
    expect(Object.keys(FIGURES).every((k) => BUILTIN_EXERCISES.some((e) => e.id === `lib:${k}`))).toBe(true);
  });

  it("borrows figures only for built-ins without their own, from drawn ones", () => {
    for (const [slug, like] of Object.entries(LOOKS_LIKE)) {
      expect([slug, BUILTIN_EXERCISES.some((e) => e.id === `lib:${slug}`), slug in FIGURES, like in FIGURES]).toEqual([slug, true, false, true]);
    }
  });

  it("produces finite coordinates inside a sane box for every phase", () => {
    for (const e of BUILTIN_EXERCISES) {
      const spec = figureFor(e.id)!;
      for (const t of [0, 0.13, 0.25, 0.5, 0.71, 0.99]) {
        const shapes = draw(spec, t, e.primaryMuscle);
        expect(shapes.length).toBeGreaterThan(10);
        for (const s of shapes) {
          for (const [x, y] of points(s)) {
            expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
            expect(x).toBeGreaterThan(-15);
            expect(x).toBeLessThan(115);
            expect(y).toBeGreaterThan(-15);
            expect(y).toBeLessThan(115);
          }
        }
      }
    }
  });

  it("highlights the trained muscle", () => {
    const shapes = draw(figureFor("lib:barbell-curl")!, 0.5, "biceps");
    expect(shapes.some((s) => s.tone === "hl")).toBe(true);
  });
});
