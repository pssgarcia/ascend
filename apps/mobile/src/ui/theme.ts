// Light and dark palettes (D75) live in `@ascend/brand`, shared with the landing. `colors` is a live object:
// applyScheme() swaps its values, and the app remounts on a scheme change.

import { type Palette, palettes, radius, space } from "@ascend/brand";
import type { TextStyle } from "react-native";

export { palettes, radius, space };

export type Scheme = "light" | "dark";

export const colors: Palette = { ...palettes.dark };
export let currentScheme: Scheme = "dark";

export function applyScheme(scheme: Scheme): void {
  Object.assign(colors, palettes[scheme]);
  currentScheme = scheme;
}

/** Corner of a square exercise thumbnail (12 at the usual 44). */
export const thumbRadius = (size: number) => Math.round(size * 0.27);

// Manrope ships one file per weight (loaded in app/_layout.tsx). Android cannot derive weights from a custom font
// (a fontWeight on it falls back to the system font), so each weight selects its own family and the weight is reset.
export const FONT_FILES = {
  400: "Manrope_400Regular",
  500: "Manrope_500Medium",
  600: "Manrope_600SemiBold",
  700: "Manrope_700Bold",
  800: "Manrope_800ExtraBold",
} as const;

export function typeface(weight: TextStyle["fontWeight"] = "400"): Pick<TextStyle, "fontFamily" | "fontWeight"> {
  const n = weight === "bold" ? 700 : weight === "normal" || weight === undefined ? 400 : Number(weight);
  const key = n >= 800 ? 800 : n >= 700 ? 700 : n >= 600 ? 600 : n >= 500 ? 500 : 400;
  return { fontFamily: FONT_FILES[key], fontWeight: "normal" };
}

export const font = {
  title: { fontSize: 30, fontWeight: "800" as const, letterSpacing: -0.8 },
  h2: { fontSize: 19, fontWeight: "800" as const, letterSpacing: -0.3 },
  h3: { fontSize: 16, fontWeight: "600" as const },
  body: { fontSize: 15, fontWeight: "400" as const },
  small: { fontSize: 13, fontWeight: "400" as const },
  tiny: { fontSize: 11, fontWeight: "600" as const, letterSpacing: 0.4 },
  mono: { fontSize: 15, fontWeight: "600" as const, fontVariant: ["tabular-nums" as const] },
};

export const MIN_TOUCH = 44;
