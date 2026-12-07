// Ascend's colour and spacing tokens (D75), shared by the app (`apps/mobile/src/ui/theme.ts`) and the landing
// (`apps/landing`), so the two cannot drift. Green-teal for the brand, actions and progress, amber for records, over
// blue-tinted inks. Plain data: no React Native, no platform code.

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
  accentStrong: "#2ED3B3",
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
  /** Amber text on a surface (records), readable where `pr` is only an edge. */
  prInk: "#FFB547",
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

const light: Palette = {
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
  accentStrong: "#08685A",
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
  prInk: "#7A4900",
  rest: "#0A6FA8",
  tabBar: "#FFFFFF",
  tabPill: "rgba(10,125,107,0.10)",
  card: "#FFFFFF",
  cardBorder: "#DFE7E6",
  groupBg: "#F2F6F5",
  header: "#FFFFFF",
  overlay: "rgba(0,0,0,0.4)",
};

export type Palette = typeof dark;
export const palettes = { dark, light };

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 };
