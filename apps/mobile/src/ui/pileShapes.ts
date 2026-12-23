import { palettes } from "@ascend/brand";
import type { Plate, PlateTone } from "../lib/pile";
import { typeface, type Scheme } from "./theme";

// The plate pile as plain shapes (#71): the app draws them with react-native-svg and the shared picture on a canvas, so
// both show the same drawing. Units are those of the 1080 x 1920 picture.

export type Shape =
  | { kind: "path"; d: string; fill?: string; stroke?: string; strokeWidth?: number; opacity?: number }
  | { kind: "text"; x: number; y: number; size: number; weight: 500 | 700 | 800; fill: string; text: string; anchor?: "middle" | "end"; spacing?: number; unit?: { text: string; size: number } };

/** Space between a headline number and its unit. */
export const UNIT_GAP = 26;

export const PILE_WIDTH = 920;
export const RADIUS = 430;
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
export const plateColors = (tone: PlateTone, scheme: Scheme) =>
  tone === "record"
    ? { face: palettes.dark.pr, side: "#D98E22", ring: "#FFD795", ink: "#2B1800" }
    : tone === "up"
      ? { face: palettes.dark.accent, side: "#1FA68D", ring: "#7BE8D3", ink: palettes.dark.accentInk }
      : GRAY[scheme];

export const ellipse = (cx: number, cy: number, rx: number, ry: number) => `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;

/** A little over Manrope's real width, to keep text inside its box without measuring it. */
export const textWidth = (text: string, size: number) => [...text].reduce((w, ch) => w + (ch !== ch.toLowerCase() ? 0.7 : 0.5), 0) * size;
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

export const shapeFont = (weight: 500 | 700 | 800) => typeface(String(weight) as "500" | "700" | "800").fontFamily!;
