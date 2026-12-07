import { type Palette, palettes, radius, space } from "@ascend/brand";

const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** One palette as CSS custom properties, `--color-accent-soft: …;`. */
export function paletteVars(palette: Palette): string {
  return Object.entries(palette)
    .map(([key, value]) => `--color-${kebab(key)}: ${value};`)
    .join(" ");
}

/**
 * The app's tokens (D75, `@ascend/brand`) as CSS: dark by default, light when the system prefers it
 * (landing.md L18). The app reads the same package, so the two cannot drift.
 */
export function themeCss(): string {
  const scale = [
    ...Object.entries(space).map(([k, v]) => `--space-${k}: ${v}px;`),
    ...Object.entries(radius).map(([k, v]) => `--radius-${k}: ${v}px;`),
    // The drawn phone (Phone.astro) is a dark object in both themes: its body, edge and island take dark inks.
    `--device-body: ${palettes.dark.bg};`,
    `--device-edge: ${palettes.dark.surface3};`,
  ].join(" ");
  return [
    `:root { color-scheme: dark; ${paletteVars(palettes.dark)} ${scale} }`,
    `@media (prefers-color-scheme: light) { :root { color-scheme: light; ${paletteVars(palettes.light)} } }`,
  ].join("\n");
}
