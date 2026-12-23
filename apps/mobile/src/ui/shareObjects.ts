import { palettes } from "@ascend/brand";
import type { Muscle } from "@ascend/domain";
import type { ObjectId } from "../lib/shareCards";
import { ellipse, plateColors, type Shape } from "./pileShapes";

// Our own drawings for the shared pictures (#198): things to compare a weight with, and a body to light the muscles on.

const { face, side, ring } = plateColors("up", "dark");
const HOLE = palettes.dark.bg;
const rect = (x: number, y: number, w: number, h: number, r: number) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
const box = (x: number, y: number, w: number, h: number, r: number, fill: string): Shape => ({ kind: "path", d: rect(x, y, w, h, r), fill });
const wheel = (x: number, y: number, r: number): Shape[] => [
  { kind: "path", d: ellipse(x, y, r, r), fill: HOLE },
  { kind: "path", d: ellipse(x, y, r * 0.8, r * 0.8), fill: "#45565E" },
  { kind: "path", d: ellipse(x, y, r * 0.32, r * 0.32), fill: palettes.dark.text },
];

export const OBJECT_DRAWINGS: Record<ObjectId, { width: number; height: number; shapes: Shape[] }> = {
  fridge: {
    width: 190,
    height: 350,
    shapes: [box(24, 330, 26, 20, 4, "#45565E"), box(140, 330, 26, 20, 4, "#45565E"), box(0, 0, 190, 336, 22, face), box(0, 118, 190, 10, 0, side), box(22, 52, 12, 46, 6, HOLE), box(22, 150, 12, 86, 6, HOLE), box(128, 28, 38, 22, 6, ring)],
  },
  piano: {
    width: 340,
    height: 250,
    shapes: [
      box(16, 130, 26, 116, 6, side),
      box(298, 130, 26, 116, 6, side),
      box(14, 0, 312, 226, 12, face),
      box(6, 0, 328, 20, 8, side),
      box(90, 42, 160, 48, 6, side),
      box(0, 116, 340, 46, 8, side),
      box(16, 122, 308, 28, 3, palettes.dark.text),
      ...Array.from({ length: 13 }, (_, i) => i).filter((i) => i % 7 !== 2 && i % 7 !== 6).map((i) => box(33 + i * 22, 122, 12, 17, 2, HOLE)),
      box(150, 204, 40, 10, 5, palettes.dark.pr),
    ],
  },
  car: {
    width: 412,
    height: 162,
    shapes: [
      { kind: "path", d: "M14 92C14 74 24 66 46 62L112 54C132 28 152 14 184 14H262C292 14 312 28 330 54L372 62C390 66 398 78 398 96V116C398 124 392 128 384 128H28C18 128 14 122 14 114Z", fill: face },
      { kind: "path", d: "M136 54C150 36 164 28 186 28H212V54ZM224 28H260C282 28 296 36 310 54H224Z", fill: HOLE },
      { kind: "path", d: "M14 104H398V116C398 124 392 128 384 128H28C18 128 14 122 14 114Z", fill: side },
      box(372, 76, 24, 14, 6, palettes.dark.pr),
      ...wheel(98, 126, 34),
      ...wheel(318, 126, 34),
    ],
  },
  bus: {
    width: 470,
    height: 190,
    shapes: [box(0, 0, 470, 160, 24, face), box(0, 116, 470, 44, 14, side), ...[0, 1, 2, 3].map((i) => box(22 + i * 82, 28, 68, 58, 8, HOLE)), box(356, 28, 50, 116, 8, HOLE), box(420, 28, 50, 58, 8, HOLE), box(448, 122, 20, 16, 6, palettes.dark.pr), ...wheel(98, 154, 34), ...wheel(300, 154, 34)],
  },
};

type Region = { muscles: Muscle[]; d: string };
/** Half a body in a 200 x 365 box; the other half is its mirror image. */
const BOTH: Region[] = [
  { muscles: ["traps", "neck"], d: "M88 56C76 62 66 64 60 68L88 74Z" },
  { muscles: ["shoulders"], d: "M58 67C42 68 36 80 37 98C46 100 56 92 62 78Z" },
  { muscles: ["forearms"], d: "M29 143C24 160 20 176 20 190C24 194 31 193 34 188C39 174 44 158 46 141C40 145 34 146 29 143Z" },
  { muscles: [], d: "M20 195C16 204 18 214 24 216C30 214 33 204 33 195Z" },
  { muscles: [], d: "M75 349L90 349L91 362C84 366 72 366 68 362Z" },
];
const UPPER_ARM = "M36 102C30 114 28 126 30 138C38 142 46 138 48 128C51 116 52 106 51 98C46 103 41 104 36 102Z";
const LOWER_LEG = "M73 275C66 294 70 318 76 344L90 344C95 318 96 294 92 275Z";
const FRONT: Region[] = [
  ...BOTH,
  { muscles: ["chest"], d: "M97 74L66 76C60 88 62 102 72 108C84 112 94 108 97 102Z" },
  { muscles: ["abdominals"], d: "M97 108C88 114 78 114 73 112C76 128 76 142 73 156L97 164Z" },
  { muscles: ["biceps"], d: UPPER_ARM },
  { muscles: ["quadriceps"], d: "M86 166L72 160C62 180 62 226 73 268L88 268C80 236 80 198 86 166Z" },
  { muscles: ["adductors"], d: "M97 169L89 167C83 198 83 236 91 266C97 240 98 200 97 169Z" },
  { muscles: [], d: LOWER_LEG },
];
const BACK: Region[] = [
  ...BOTH,
  { muscles: ["upper_back"], d: "M97 74L64 78C62 84 62 90 63 96L97 100Z" },
  { muscles: ["lats"], d: "M97 104L64 100C65 110 68 119 72 126L97 134Z" },
  { muscles: ["lower_back"], d: "M97 138L74 130C74 142 72 150 70 158L97 160Z" },
  { muscles: ["triceps"], d: UPPER_ARM },
  { muscles: ["glutes", "abductors"], d: "M97 164L70 162C62 176 64 192 72 198C84 200 94 196 97 190Z" },
  { muscles: ["hamstrings"], d: "M97 196C88 204 76 204 67 200C64 226 68 250 74 270L92 270C96 246 98 220 97 196Z" },
  { muscles: ["calves"], d: LOWER_LEG },
];
export const BODY = { width: 200, height: 365 };

/** The same path on the other side of the body: these paths only use absolute commands with x y pairs. */
const mirror = (d: string) => d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x: string, y: string) => `${200 - Number(x)} ${y}`);

export function bodyShapes(view: "front" | "back", primary: Muscle[], secondary: Muscle[], fill: { rest: string; primary: string; secondary: string }): Shape[] {
  const on = (r: Region, set: Muscle[]) => r.muscles.length > 0 && (set.includes("full_body") || r.muscles.some((m) => set.includes(m)));
  return [
    { kind: "path", d: ellipse(100, 24, 17, 22), fill: fill.rest },
    { kind: "path", d: rect(90, 42, 20, 18, 6), fill: fill.rest },
    ...(view === "front" ? FRONT : BACK).flatMap((r): Shape[] => {
      const color = on(r, primary) ? fill.primary : on(r, secondary) ? fill.secondary : fill.rest;
      return [{ kind: "path", d: r.d, fill: color }, { kind: "path", d: mirror(r.d), fill: color }];
    }),
  ];
}
