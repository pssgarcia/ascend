import { palettes, radius, space } from "../../../mobile/src/ui/theme";

type Palette = (typeof palettes)["dark"];

const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** One palette as CSS custom properties, `--color-accent-soft: …;`. */
export function paletteVars(palette: Palette): string {
  return Object.entries(palette)
    .map(([key, value]) => `--color-${kebab(key)}: ${value};`)
    .join(" ");
}

/**
 * The app's tokens (D75, `apps/mobile/src/ui/theme.ts`) as CSS: dark by default, light when the system prefers it
 * (landing.md L18). Read from the app's own file, so the site cannot drift from it.
 */
export function themeCss(): string {
  const scale = [
    ...Object.entries(space).map(([k, v]) => `--space-${k}: ${v}px;`),
    ...Object.entries(radius).map(([k, v]) => `--radius-${k}: ${v}px;`),
  ].join(" ");
  return [
    `:root { color-scheme: dark; ${paletteVars(palettes.dark)} ${scale} }`,
    `@media (prefers-color-scheme: light) { :root { color-scheme: light; ${paletteVars(palettes.light)} } }`,
  ].join("\n");
}
