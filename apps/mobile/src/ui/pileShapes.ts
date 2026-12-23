import { palettes } from "@ascend/brand";
import type { Plate, PlateTone, ShareCardData } from "../lib/pile";
import { typeface, type Scheme } from "./theme";

// The plate pile as plain shapes (#71): the app draws them with react-native-svg and the shared picture on a canvas, so
// both show the same drawing. Units are those of the 1080 x 1920 picture.

export type Shape =
  | { kind: "path"; d: string; fill?: string; stroke?: string; strokeWidth?: number; opacity?: number }
  | { kind: "text"; x: number; y: number; size: number; weight: 500 | 700 | 800; fill: string; text: string; anchor?: "end"; spacing?: number; unit?: { text: string; size: number } };

/** Space between a headline number and its unit. */
export const UNIT_GAP = 26;

export const PILE_WIDTH = 920;
const RADIUS = 430;
const PIN = 34;
const PIN_TOP = 12;
const FIRST_PLATE = 200;

export interface PileGeometry {
  /** Distance between two plates, and the height of one. */
  pitch: number;
  plate: number;
  /** Half the depth of a plate as seen from above. It shrinks with the plate, or the curve would cover the names. */
  rim: number;
  height: number;
  /** Centre of the top face of a plate, counted from the bottom one. */
  y: (index: number) => number;
}

export function pileGeometry(count: number): PileGeometry {
  const pitch = Math.min(100, 640 / Math.max(1, count));
  const plate = pitch - 4;
  const rim = pitch * 0.73;
  const y = (index: number) => FIRST_PLATE + (count - 1 - index) * pitch;
  return { pitch, plate, rim, height: y(0) + plate + rim + 12, y };
}

const GRAY: Record<Scheme, { face: string; side: string; ring: string; ink: string }> = {
  dark: { face: "#2C3A41", side: "#1E292F", ring: "#45565E", ink: palettes.dark.text },
  light: { face: "#C8D4D3", side: "#B4C3C2", ring: "#EDF5F4", ink: palettes.light.text },
};
const plateColors = (tone: PlateTone, scheme: Scheme) =>
  tone === "record"
    ? { face: palettes.dark.pr, side: "#D98E22", ring: "#FFD795", ink: "#2B1800" }
    : tone === "up"
      ? { face: palettes.dark.accent, side: "#1FA68D", ring: "#7BE8D3", ink: palettes.dark.accentInk }
      : GRAY[scheme];

const ellipse = (cx: number, cy: number, rx: number, ry: number) => `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;

/** A little over Manrope's real width, to keep text inside its box without measuring it. */
const textWidth = (text: string, size: number) => [...text].reduce((w, ch) => w + (ch !== ch.toLowerCase() ? 0.7 : 0.5), 0) * size;
export function fitText(text: string, size: number, width: number): string {
  if (textWidth(text, size) <= width) return text;
  let end = text.length - 1;
  while (end > 1 && textWidth(`${text.slice(0, end)}…`, size) > width) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}

/** A plate seen from slightly above; `cx` and `y` are the centre of its top face. */
export function plateShapes(plate: Plate, cx: number, y: number, { plate: h, rim }: PileGeometry, scheme: Scheme): Shape[] {
  const c = plateColors(plate.tone, scheme);
  const size = Math.min(42, h * 0.6);
  const left = cx - RADIUS * 0.8;
  const right = cx + RADIUS * 0.8;
  const base = y + h / 2 + rim * 0.6 + size * 0.36;
  return [
    { kind: "path", d: `M${cx - RADIUS} ${y}v${h}a${RADIUS} ${rim} 0 0 0 ${2 * RADIUS} 0v${-h}Z`, fill: c.side },
    { kind: "path", d: ellipse(cx, y, RADIUS, rim), fill: c.face },
    { kind: "path", d: ellipse(cx, y, RADIUS * 0.8, rim * 0.8), stroke: c.ring, strokeWidth: 4, opacity: 0.7 },
    { kind: "path", d: ellipse(cx, y, 62, 13), fill: palettes.dark.bg },
    { kind: "text", x: left, y: base, size, weight: 700, fill: c.ink, text: fitText(plate.name, size, right - left - textWidth(plate.value, size) - 24) },
    { kind: "text", x: right, y: base, size, weight: 800, fill: c.ink, text: plate.value, anchor: "end" },
  ];
}

/** The pin from its tip down to `bottom`. */
export const pinShapes = (cx: number, bottom: number, top = PIN_TOP): Shape[] => [
  { kind: "path", d: `M${cx - PIN} ${top}V${bottom}a${PIN} 8 0 0 0 ${2 * PIN} 0V${top}Z`, fill: "#9DB0B2" },
  { kind: "path", d: `M${cx - PIN} ${top}V${bottom}a${PIN} 8 0 0 0 20 7V${top}Z`, fill: "#C8D4D3" },
  { kind: "path", d: ellipse(cx, top, PIN, 9), fill: "#EDF5F4" },
];

export const shadowShape = (cx: number, { height, rim }: PileGeometry, scheme: Scheme): Shape => ({ kind: "path", d: ellipse(cx, height - rim - 4, 456, rim), fill: scheme === "dark" ? "#070B0D" : "#DAE3E2" });

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1920;
export const CARD_COLOR = palettes.dark.bg;
/** Over the person's photo: where the dark fade starts and where it is at its darkest. */
export interface Fade {
  from: number;
  to: number;
}
export interface CardDrawing {
  layers: Layer[];
  fade?: Fade;
}

export interface Layer {
  shapes: Shape[];
  x: number;
  y: number;
  scale: number;
}

/** The brand mark's strokes in its 100 x 100 box (packages/brand/mark.svg). */
const MARK: Shape[] = [
  { kind: "path", d: "M21 84L50 17L79 84", stroke: palettes.dark.accent, strokeWidth: 11.5 },
  { kind: "path", d: "M11.5 60.5H88.5a2.5 2.5 0 0 1 0 5H11.5a2.5 2.5 0 0 1 0-5Z", fill: palettes.dark.accent },
  { kind: "path", d: "M10.5 48h2a3.5 3.5 0 0 1 3.5 3.5v23a3.5 3.5 0 0 1-3.5 3.5h-2a3.5 3.5 0 0 1-3.5-3.5v-23a3.5 3.5 0 0 1 3.5-3.5Z", fill: palettes.dark.accent },
  { kind: "path", d: "M87.5 48h2a3.5 3.5 0 0 1 3.5 3.5v23a3.5 3.5 0 0 1-3.5 3.5h-2a3.5 3.5 0 0 1-3.5-3.5v-23a3.5 3.5 0 0 1 3.5-3.5Z", fill: palettes.dark.accent },
];

/**
 * The shared picture. The top and the bottom 230 or so stay empty, where Instagram puts its own buttons. Over a photo
 * the pile is smaller and everything moves down, so the person stays in sight.
 */
export function drawCard(card: ShareCardData, photo: boolean): CardDrawing {
  const { headline } = card;
  const geometry = pileGeometry(card.plates.length);
  const scale = photo ? 0.8 : 1;
  const pileY = 1590 - geometry.height * scale;
  const top = photo ? pileY - 330 : 285;
  const color = headline.tone === "record" ? palettes.dark.pr : headline.tone === "up" ? palettes.dark.accent : palettes.dark.text;
  const line = Math.max(40, Math.min(60, 920 / textWidth(headline.text, 1)));
  const date = ` · ${card.date}`;
  const words: Shape[] = [
    { kind: "text", x: 80, y: top, size: 38, weight: 700, fill: photo ? palettes.dark.text : palettes.dark.muted, text: card.title ? `${fitText(card.title, 38, 920 - textWidth(date, 38))}${date}` : card.date },
    { kind: "text", x: 74, y: top + 200, size: 220, weight: 800, fill: color, text: headline.value, spacing: -10, unit: { text: headline.unit, size: 104 } },
    { kind: "text", x: 80, y: top + 290, size: line, weight: 800, fill: palettes.dark.text, text: fitText(headline.text, line, 940), spacing: -1.5 },
    { kind: "text", x: 160, y: 1690, size: 46, weight: 800, fill: palettes.dark.text, text: "Ascend", spacing: -1 },
    { kind: "text", x: 1000, y: 1688, size: 36, weight: 700, fill: palettes.dark.text, text: "ascendlift.app", anchor: "end" },
  ];
  const cx = PILE_WIDTH / 2;
  const pile: Shape[] = [
    ...(photo ? [] : [shadowShape(cx, geometry, "dark")]),
    ...card.plates.flatMap((p, i) => plateShapes(p, cx, geometry.y(i), geometry, "dark")),
    ...pinShapes(cx, geometry.y(card.plates.length - 1)),
  ];
  const layers: Layer[] = [
    { shapes: words, x: 0, y: 0, scale: 1 },
    { shapes: pile, x: CARD_WIDTH / 2 - cx * scale, y: pileY, scale },
    { shapes: MARK, x: 80, y: 1638, scale: 0.64 },
  ];
  return { layers, fade: photo ? { from: top - 460, to: top + 220 } : undefined };
}

export const shapeFont = (weight: 500 | 700 | 800) => typeface(String(weight) as "500" | "700" | "800").fontFamily!;
