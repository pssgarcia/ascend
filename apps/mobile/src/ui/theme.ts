// Light and dark palettes. The accent is a standard system blue; neutrals follow the platform greys.
// `colors` is a live object: applyScheme() swaps its values, and the app remounts on a scheme change.

export type Scheme = "light" | "dark";

const dark = {
  bg: "#000000",
  surface: "#1C1C1E",
  surface2: "#2C2C2E",
  surface3: "#3A3A3C",
  border: "#2C2C2E",
  text: "#FFFFFF",
  muted: "#AEB3B7",
  faint: "#83898F",
  accent: "#0A84FF",
  accentInk: "#FFFFFF",
  accentSoft: "rgba(10,132,255,0.18)",
  danger: "#FF5A4A",
  dangerSoft: "rgba(255,90,74,0.16)",
  warn: "#F7D000",
  warnSoft: "rgba(247,208,0,0.14)",
  info: "#5AB0FF",
  infoSoft: "rgba(90,176,255,0.16)",
  success: "#2ACC58",
  successSoft: "rgba(42,204,88,0.16)",
  pr: "#F7AB00",
  rest: "#2EC4B6",
  tabBar: "#1C1C1E",
  tabPill: "rgba(10,132,255,0.16)",
  card: "#1C1C1E",
  cardBorder: "transparent",
  groupBg: "#000000",
  header: "#1C1C1E",
  overlay: "rgba(0,0,0,0.6)",
};

const light: typeof dark = {
  bg: "#FFFFFF",
  surface: "#F2F3F5",
  surface2: "#E8EAED",
  surface3: "#DDE0E4",
  border: "#E4E6E9",
  text: "#0B1220",
  muted: "#5B6470",
  faint: "#83898F",
  accent: "#0A84FF",
  accentInk: "#FFFFFF",
  accentSoft: "rgba(10,132,255,0.12)",
  danger: "#E34B37",
  dangerSoft: "rgba(227,75,55,0.12)",
  warn: "#B27C00",
  warnSoft: "rgba(247,208,0,0.22)",
  info: "#0A84FF",
  infoSoft: "rgba(10,132,255,0.10)",
  success: "#1E9E45",
  successSoft: "rgba(42,204,88,0.14)",
  pr: "#D98E00",
  rest: "#0F8F85",
  tabBar: "#FFFFFF",
  tabPill: "rgba(10,132,255,0.10)",
  card: "#FFFFFF",
  cardBorder: "#E4E6E9",
  groupBg: "#F2F3F5",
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

export const font = {
  title: { fontSize: 32, fontWeight: "700" as const, letterSpacing: -0.5 },
  h2: { fontSize: 20, fontWeight: "700" as const },
  h3: { fontSize: 16, fontWeight: "600" as const },
  body: { fontSize: 15, fontWeight: "400" as const },
  small: { fontSize: 13, fontWeight: "400" as const },
  tiny: { fontSize: 11, fontWeight: "600" as const, letterSpacing: 0.4 },
  mono: { fontSize: 15, fontWeight: "600" as const, fontVariant: ["tabular-nums" as const] },
};

export const MIN_TOUCH = 44;
