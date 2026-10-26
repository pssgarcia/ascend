// Light and dark palettes (D75): Ascend's green-teal for the brand, actions and progress, amber for records, over
// blue-tinted inks. `colors` is a live object: applyScheme() swaps its values, and the app remounts on a scheme change.

import type { TextStyle } from "react-native";

export type Scheme = "light" | "dark";

const dark = {
  bg: "#0A1013",
  surface: "#131C21",
  surface2: "#1B262C",
  surface3: "#26333A",
  border: "#1E2A30",
  text: "#EDF5F4",
  muted: "#9DB0B2",
  faint: "#7A8D90",
  accent: "#2ED3B3",
  accentInk: "#04221C",
  accentSoft: "rgba(46,211,179,0.14)",
  danger: "#FF6B6B",
  dangerSoft: "rgba(255,107,107,0.14)",
  warn: "#FFC857",
  warnSoft: "rgba(255,200,87,0.14)",
  info: "#5CC8FF",
  infoSoft: "rgba(92,200,255,0.14)",
  success: "#2ED3B3",
  successSoft: "rgba(46,211,179,0.12)",
  /** Icons and text on a `success` fill (a completed set's check). */
  successInk: "#04221C",
  pr: "#FFB547",
  /** Rest timer: sky blue, so time apart from the brand green-teal (D76). */
  rest: "#5CC8FF",
  tabBar: "#0E161A",
  tabPill: "rgba(46,211,179,0.16)",
  card: "#111A1F",
  cardBorder: "#1A252B",
  groupBg: "#0A1013",
  header: "#0E161A",
  overlay: "rgba(0,0,0,0.6)",
};

const light: typeof dark = {
  bg: "#F2F6F5",
  surface: "#E6EDEC",
  surface2: "#DAE3E2",
  surface3: "#C8D4D3",
  border: "#D9E2E1",
  text: "#0C1A1C",
  muted: "#4A5D60",
  faint: "#607275",
  accent: "#0A7D6B",
  accentInk: "#FFFFFF",
  accentSoft: "rgba(10,125,107,0.10)",
  danger: "#C93C3C",
  dangerSoft: "rgba(201,60,60,0.10)",
  warn: "#9A6400",
  warnSoft: "rgba(255,200,87,0.24)",
  info: "#0A6FA8",
  infoSoft: "rgba(10,111,168,0.10)",
  success: "#0A7D6B",
  successSoft: "rgba(10,125,107,0.10)",
  successInk: "#FFFFFF",
  pr: "#AD6800",
  rest: "#0A6FA8",
  tabBar: "#FFFFFF",
  tabPill: "rgba(10,125,107,0.10)",
  card: "#FFFFFF",
  cardBorder: "#DFE7E6",
  groupBg: "#F2F6F5",
  header: "#FFFFFF",
  overlay: "rgba(0,0,0,0.4)",
};

export const palettes = { dark, light };
export const colors: typeof dark = { ...dark };
export let currentScheme: Scheme = "dark";

export function applyScheme(scheme: Scheme): void {
  Object.assign(colors, palettes[scheme]);
  currentScheme = scheme;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 };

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
