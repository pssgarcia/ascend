import { palettes } from "@ascend/brand";
import type { ShareCard, ShareDeck, Stat } from "../lib/shareCards";
import { ellipse, fitText, pileGeometry, PILE_WIDTH, pinShapes, plateColors, plateShapes, shadowShape, textWidth, type Shape } from "./pileShapes";
import { BODY, bodyShapes, OBJECT_DRAWINGS } from "./shareObjects";
import type { Scheme } from "./theme";

// The pictures of a shared workout (docs/specs/pro.md 2.5), drawn like the pile (pileShapes.ts).

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1920;
export const PHOTO_COLOR = palettes.dark.bg;

export type Backdrop = "dark" | "light" | "photo" | "none";

/** Over the person's photo: where the dark fade starts and where it is at its darkest. */
export interface Fade {
  from: number;
  to: number;
}
export interface Layer {
  shapes: Shape[];
  x: number;
  y: number;
  scale: number;
  /** A figure, kept in the middle when the picture shrinks over a photo; text keeps to the left edge. */
  figure?: boolean;
  /** Not a figure, but goes beside the words in the wide picture of a link (linkPicture.ts). */
  beside?: boolean;
  /** The brand at the bottom. */
  foot?: boolean;
}
export interface CardDrawing {
  layers: Layer[];
  /** Missing when the picture has no background of its own. */
  background?: string;
  fade?: Fade;
}

interface Look {
  scheme: Scheme;
  photo: boolean;
  /** Drawn over a photo or a video, now or later: no shadow on a floor that is not there. */
  flat: boolean;
  text: string;
  muted: string;
  accent: string;
  record: string;
}

const LEFT = 80;
const RIGHT = 1000;
const WIDTH = RIGHT - LEFT;
/** Instagram puts its own buttons over the top and the bottom 230 or so, so nothing is drawn there. */
const TOP = 285;
const FOOT = 1690;
/** Over a photo the picture is smaller and sits low, so the person stays in sight. */
const PHOTO_SCALE = 0.75;
const PHOTO_BASE = 1600;

type TextShape = Extract<Shape, { kind: "text" }>;
const text = (x: number, y: number, size: number, fill: string, value: string, more: Partial<TextShape> = {}): Shape => ({ kind: "text", x, y, size, weight: 800, fill, text: value, spacing: -size * 0.03, ...more });
const fitted = (value: string, size: number, width: number) => Math.min(size, width / textWidth(value, 1));
const toneColor = (tone: Stat["tone"], look: Look) => (tone === "record" ? look.record : tone === "up" ? look.accent : look.text);
const flat = (shapes: Shape[], figure = false): Layer => ({ shapes, x: 0, y: 0, scale: 1, figure });

/** The brand mark's strokes in its 100 x 100 box (packages/brand/mark.svg). */
const mark = (color: string): Shape[] => [
  { kind: "path", d: "M21 84L50 17L79 84", stroke: color, strokeWidth: 11.5 },
  { kind: "path", d: "M11.5 60.5H88.5a2.5 2.5 0 0 1 0 5H11.5a2.5 2.5 0 0 1 0-5Z", fill: color },
  { kind: "path", d: "M10.5 48h2a3.5 3.5 0 0 1 3.5 3.5v23a3.5 3.5 0 0 1-3.5 3.5h-2a3.5 3.5 0 0 1-3.5-3.5v-23a3.5 3.5 0 0 1 3.5-3.5Z", fill: color },
  { kind: "path", d: "M87.5 48h2a3.5 3.5 0 0 1 3.5 3.5v23a3.5 3.5 0 0 1-3.5 3.5h-2a3.5 3.5 0 0 1-3.5-3.5v-23a3.5 3.5 0 0 1 3.5-3.5Z", fill: color },
];
const signature = (look: Look): Layer[] => [
  { shapes: mark(look.accent), x: LEFT, y: FOOT - 52, scale: 0.64 },
  flat([text(LEFT + 80, FOOT, 46, look.text, "Ascend"), text(RIGHT, FOOT - 2, 36, look.text, "ascendlift.app", { weight: 700, anchor: "end" })]),
];

function meta(look: Look, title: string, date: string, top = TOP): Shape {
  const after = ` · ${date}`;
  const value = title ? `${fitText(title, 38, WIDTH - textWidth(after, 38))}${after}` : date;
  return text(LEFT, top, 38, look.photo ? look.text : look.muted, value, { weight: 700, spacing: 0 });
}
const title = (look: Look, value: string, y = TOP + 150): Shape => text(LEFT - 4, y, fitted(value, 110, WIDTH), look.text, value, { spacing: -5 });

function pile(card: Extract<ShareCard, { kind: "pile" }>, deck: ShareDeck, look: Look): Layer[] {
  const geometry = pileGeometry(card.plates.length);
  const scale = look.photo ? 0.8 : 1;
  const y = 1590 - geometry.height * scale;
  const top = look.photo ? y - 330 : TOP;
  const line = fitted(card.text, 60, WIDTH);
  const cx = PILE_WIDTH / 2;
  return [
    flat([
      meta(look, deck.title, deck.date, top),
      text(LEFT - 6, top + 200, 220, toneColor(card.tone, look), card.value, { spacing: -10, unit: { text: card.unit, size: 104 } }),
      text(LEFT, top + 290, Math.max(40, line), look.text, fitText(card.text, Math.max(40, line), WIDTH)),
    ]),
    {
      shapes: [...(look.flat ? [] : [shadowShape(cx, geometry, look.scheme)]), ...card.plates.flatMap((p, i) => plateShapes(p, cx, geometry.y(i), geometry, look.scheme)), ...pinShapes(cx, geometry.y(card.plates.length - 1))],
      x: CARD_WIDTH / 2 - cx * scale,
      y,
      scale,
      beside: true,
    },
  ];
}

function exercises(card: Extract<ShareCard, { kind: "exercises" }>, deck: ShareDeck, look: Look): Layer[] {
  const rows = card.rows.length + (card.more ? 1 : 0);
  const pitch = Math.min(82, 420 / rows);
  const size = pitch * 0.58;
  const y = (i: number) => TOP + 265 + i * pitch;
  const fill = { rest: plateColors("plain", look.scheme).face, primary: palettes.dark.accent, secondary: look.scheme === "dark" ? "#1C6F63" : "#8FD3C7" };
  const scale = 1.55;
  const body = (view: "front" | "back", center: number): Layer => ({ shapes: bodyShapes(view, card.primary, card.secondary, fill), x: center - (BODY.width / 2) * scale, y: 1000, scale, figure: true });
  return [
    flat([
      meta(look, deck.title, deck.date),
      title(look, card.title),
      ...card.rows.flatMap((r, i) => [text(LEFT, y(i), size, look.accent, r.sets), text(LEFT + size * 1.9, y(i), size, look.text, fitText(r.name, size, WIDTH - size * 1.9), { weight: 700 })]),
      ...(card.more ? [text(LEFT, y(card.rows.length), size, look.muted, card.more, { weight: 700 })] : []),
    ]),
    body("front", 330),
    body("back", 750),
  ];
}

function numbers(card: Extract<ShareCard, { kind: "numbers" }>, deck: ShareDeck, look: Look, heading: string): Layer[] {
  const line = plateColors("plain", look.scheme).face;
  const rows = Math.ceil(card.stats.length / 2);
  return [
    flat([meta(look, deck.title, deck.date), title(look, heading)]),
    {
      ...flat([
        ...card.stats.flatMap((s, i) => {
          const x = LEFT + (i % 2) * 490;
          const y = 830 + Math.floor(i / 2) * 330;
          return [text(x - 4, y, fitted(s.value, 150, 430), toneColor(s.tone, look), s.value, { spacing: -6 }), text(x, y + 66, fitted(s.label, 42, 430), look.muted, s.label, { weight: 700, spacing: 0 })];
        }),
        ...Array.from({ length: rows - 1 }, (_, i): Shape => ({ kind: "path", d: `M${LEFT} ${960 + i * 330}H${RIGHT}`, stroke: line, strokeWidth: 3 })),
      ]),
      beside: true,
    },
  ];
}

function record(card: Extract<ShareCard, { kind: "record" }>, deck: ShareDeck, look: Look, words: { title: string; plate: string }): Layer[] {
  const c = plateColors("record", look.scheme);
  const [cx, cy, r] = [540, 1070, 430];
  const circle = (k: number, more: Partial<Extract<Shape, { kind: "path" }>>): Shape => ({ kind: "path", d: ellipse(cx, cy, r * k, r * k), ...more });
  return [
    flat([
      meta(look, "", deck.date),
      text(LEFT - 4, TOP + 125, 96, look.record, words.title, { spacing: -4 }),
      text(LEFT, TOP + 205, fitted(card.exercise, 52, WIDTH), look.text, card.exercise),
    ]),
    flat([
      circle(1, { fill: c.side }),
      circle(0.93, { fill: c.face }),
      circle(0.86, { stroke: c.ring, strokeWidth: 5, opacity: 0.8 }),
      circle(0.36, { stroke: c.ring, strokeWidth: 5, opacity: 0.6 }),
      circle(0.12, { fill: palettes.dark.bg }),
      text(cx, cy - r * 0.46, fitted(card.weight, 155, r * 1.25), c.ink, card.weight, { anchor: "middle" }),
      text(cx, cy + r * 0.62, fitted(words.plate, 50, r * 1.1), c.ink, words.plate, { anchor: "middle", spacing: 0 }),
    ], true),
  ];
}

const COLUMN = { rx: 190, ry: 36, base: 1440, height: 570, maxPitch: 88 };
function column(x: number, pitch: number, before: number, added: number, look: Look, stat: Stat, color: string, gain?: string): Shape[] {
  const { rx, ry, base } = COLUMN;
  const count = before + added;
  const top = base - pitch * count;
  const plates = Array.from({ length: count }, (_, i): Shape[] => {
    const c = plateColors(i >= before ? "up" : "plain", look.scheme);
    const y = base - pitch * (i + 1);
    return [
      { kind: "path", d: `M${x - rx} ${y}v${pitch - 4}a${rx} ${ry} 0 0 0 ${2 * rx} 0v${4 - pitch}Z`, fill: c.side },
      { kind: "path", d: ellipse(x, y, rx, ry), fill: c.face },
      { kind: "path", d: ellipse(x, y, rx * 0.8, ry * 0.8), stroke: c.ring, strokeWidth: 3, opacity: 0.7 },
    ];
  }).flat();
  return [
    ...plates,
    ...(gain ? [text(x, top + pitch / 2 + ry + 10, 40, palettes.dark.accentInk, gain, { anchor: "middle" })] : []),
    ...pinShapes(x, top, top - 60),
    text(x, top - 100, fitted(stat.value, 92, 420), color, stat.value, { anchor: "middle" }),
    text(x, base + 110, 44, look.muted, stat.label, { anchor: "middle", weight: 700, spacing: 0 }),
  ];
}
const progress = (card: Extract<ShareCard, { kind: "progress" }>, look: Look, heading: string): Layer[] => {
  const { before, added } = card.plates;
  const pitch = Math.min(COLUMN.maxPitch, COLUMN.height / (before + added));
  return [
    flat([meta(look, card.exercise, card.since), title(look, heading)]),
    flat([...column(290, pitch, before, 0, look, card.before, look.muted), ...column(790, pitch, before, added, look, card.today, look.accent, card.gain)], true),
  ];
};

const MAX_OBJECTS = 12;
function total(card: Extract<ShareCard, { kind: "total" }>, deck: ShareDeck, look: Look, lead: string): Layer[] {
  const { width, height, shapes } = OBJECT_DRAWINGS[card.object];
  const count = Math.min(MAX_OBJECTS, card.count);
  const area = { top: 780, height: 790 };
  const grid = (cols: number) => {
    const rows = Math.ceil(count / cols);
    return { cols, rows, scale: Math.min(2, WIDTH / (cols * width * 1.12), area.height / (rows * height * 1.12)) };
  };
  const { cols, rows, scale } = Array.from({ length: count }, (_, i) => grid(i + 1)).reduce((a, b) => (b.scale > a.scale ? b : a));
  const cell = { w: width * scale * 1.12, h: height * scale * 1.12 };
  const top = area.top + (area.height - rows * cell.h) / 2;
  return [
    flat([
      meta(look, deck.title, deck.date),
      text(LEFT, TOP + 125, 64, look.text, lead),
      text(LEFT - 8, TOP + 315, fitted(card.value, 210, 760), look.accent, card.value, { spacing: -10, unit: { text: card.unit, size: 100 } }),
      text(LEFT, TOP + 415, fitted(card.text, 60, WIDTH), look.text, card.text),
    ]),
    ...Array.from({ length: count }, (_, i): Layer => {
      const row = Math.floor(i / cols);
      const inRow = Math.min(cols, count - row * cols);
      return { shapes, scale, figure: true, x: CARD_WIDTH / 2 - (inRow * cell.w) / 2 + (i % cols) * cell.w + (cell.w - width * scale) / 2, y: top + row * cell.h };
    }),
  ];
}

function growth(card: Extract<ShareCard, { kind: "growth" }>, deck: ShareDeck, look: Look): Layer[] {
  const { points } = card;
  const [first, last] = [points[0]!, points.at(-1)!];
  const [low, high] = [Math.min(...points.map((p) => p.value)), Math.max(...points.map((p) => p.value))];
  const at = points.map((p) => [LEFT + ((p.at - first.at) / (last.at - first.at || 1)) * WIDTH, 1330 - ((p.value - low) / (high - low || 1)) * 500] as const);
  const line = at.map(([x, y]) => `${x} ${y}`).join("L");
  const [endX, endY] = at.at(-1)!;
  return [
    flat([
      meta(look, deck.title, deck.date),
      text(LEFT - 8, TOP + 215, fitted(card.value, 230, WIDTH), look.accent, card.value, { spacing: -10 }),
      text(LEFT, TOP + 315, fitted(card.text, 58, WIDTH), look.text, card.text),
      { kind: "path", d: `M${line}V1420H${LEFT}Z`, fill: look.accent, opacity: 0.16 },
      { kind: "path", d: `M${line}`, stroke: look.accent, strokeWidth: 14 },
      { kind: "path", d: ellipse(endX, endY, 26, 26), fill: look.accent },
      text(LEFT, 1500, 36, look.muted, card.from, { weight: 700, spacing: 0 }),
      text(RIGHT, 1500, 36, look.text, card.to, { weight: 700, spacing: 0, anchor: "end" }),
    ]),
  ];
}

/** Made for a photo, a row at its foot. Without one the same numbers fill the picture. */
function simple(card: Extract<ShareCard, { kind: "simple" }>, look: Look): Layer[] {
  const n = card.stats.length;
  const stats = card.stats.flatMap((s, i) => {
    if (look.photo) {
      const x = LEFT + (WIDTH / n) * (i + 0.5);
      return [text(x, 1480, fitted(s.value, 72, WIDTH / n - 30), look.text, s.value, { anchor: "middle" }), text(x, 1535, fitted(s.label, 36, WIDTH / n - 30), look.text, s.label, { anchor: "middle", weight: 700, spacing: 0 })];
    }
    const y = 960 + (i - (n - 1) / 2) * 330;
    return [text(540, y, fitted(s.value, 170, WIDTH), look.text, s.value, { anchor: "middle", spacing: -7 }), text(540, y + 72, 44, look.muted, s.label, { anchor: "middle", weight: 700, spacing: 0 })];
  });
  return [flat(stats), { ...flat([text(500, FOOT, 46, look.text, "Ascend")]), foot: true }, { shapes: mark(look.accent), x: 420, y: FOOT - 52, scale: 0.64, foot: true }];
}

export interface CardWords {
  numbers: string;
  record: { title: string; plate: string };
  progress: string;
  total: string;
}

export function drawCard(deck: ShareDeck, card: ShareCard, backdrop: Backdrop, words: CardWords): CardDrawing {
  const scheme: Scheme = backdrop === "light" ? "light" : "dark";
  const c = palettes[scheme];
  const photo = backdrop === "photo";
  const look: Look = { scheme, photo, flat: photo || backdrop === "none", text: c.text, muted: photo || backdrop === "none" ? "#C8D4D3" : c.muted, accent: c.accent, record: c.prInk };
  const content = (): Layer[] => {
    switch (card.kind) {
      case "pile": return pile(card, deck, look);
      case "exercises": return exercises(card, deck, look);
      case "numbers": return numbers(card, deck, look, words.numbers);
      case "record": return record(card, deck, look, words.record);
      case "progress": return progress(card, look, words.progress);
      case "total": return total(card, deck, look, words.total);
      case "growth": return growth(card, deck, look);
      case "simple": return simple(card, look);
    }
  };
  const drawn = content();
  // The pile and the plain numbers have a layout of their own for photos.
  const lowered = photo && card.kind !== "pile" && card.kind !== "simple";
  const layers = lowered ? drawn.map((l) => ({ ...l, x: (l.figure ? CARD_WIDTH / 2 : LEFT) * (1 - PHOTO_SCALE) + l.x * PHOTO_SCALE, y: PHOTO_BASE * (1 - PHOTO_SCALE) + l.y * PHOTO_SCALE, scale: l.scale * PHOTO_SCALE })) : drawn;
  const fade = (): Fade => {
    if (card.kind === "simple") return { from: 960, to: 1560 };
    if (card.kind !== "pile") return { from: 160, to: 840 };
    const top = 1590 - pileGeometry(card.plates.length).height * 0.8 - 330;
    return { from: top - 460, to: top + 220 };
  };
  return {
    layers: card.kind === "simple" ? layers : [...layers, ...signature(look).map((l) => ({ ...l, foot: true }))],
    background: backdrop === "none" ? undefined : backdrop === "photo" ? PHOTO_COLOR : c.bg,
    fade: photo ? fade() : undefined,
  };
}
