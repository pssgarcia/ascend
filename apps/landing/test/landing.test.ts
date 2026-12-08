import { describe, expect, it } from "vitest";
import { palettes } from "@ascend/brand";
import { coach } from "../src/content/landing";
import { CONTACT_EMAIL, loginHref, mailtoHref, signupHref } from "../src/lib/links";
import { themeCss } from "../src/lib/tokens";

describe("landing tokens (landing.md L18)", () => {
  it("are the app's palettes: dark by default, light when the system prefers it", () => {
    const css = themeCss();
    const [dark, light] = css.split("@media (prefers-color-scheme: light)");
    expect(dark).toContain(`--color-bg: ${palettes.dark.bg};`);
    expect(dark).toContain(`--color-accent: ${palettes.dark.accent};`);
    expect(dark).toContain(`--color-accent-soft: ${palettes.dark.accentSoft};`);
    expect(light).toContain(`--color-bg: ${palettes.light.bg};`);
    expect(light).toContain(`--color-accent: ${palettes.light.accent};`);
    expect(dark.match(/--color-/g)).toHaveLength(Object.keys(palettes.dark).length);
  });
});

describe("account buttons (landing.md L17)", () => {
  it("open the account gate on the matching form, tagged as coming from the landing", () => {
    expect(signupHref("https://app.example")).toBe("https://app.example/signup?from=landing");
    expect(loginHref("https://app.example")).toBe("https://app.example/login?from=landing");
  });
});

describe("Coach notify link (landing.md L10)", () => {
  it("is an e-mail to the public contact with the subject and body filled in", () => {
    const href = mailtoHref(coach.notify.subject, coach.notify.body);
    const url = new URL(href);
    expect(url.protocol).toBe("mailto:");
    expect(url.pathname).toBe(CONTACT_EMAIL);
    expect(url.searchParams.get("subject")).toBe("Me avise quando o Coach chegar");
    expect(url.searchParams.get("body")).toBe(coach.notify.body);
  });
});

describe("small accent text (landing.md L25, WCAG 2.2 AA)", () => {
  const rgb = (c: string) => {
    const m = c.match(/^#(..)(..)(..)$/) ?? c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!m) throw new Error(c);
    return m.slice(1, 4).map((v) => (c.startsWith("#") ? parseInt(v, 16) : Number(v)));
  };
  const alpha = (c: string) => Number(c.match(/,\s*([\d.]+)\)$/)?.[1] ?? 1);
  const lum = (c: number[]) =>
    c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0);
  const ratio = (a: number[], b: number[]) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
    return (x + 0.05) / (y + 0.05);
  };

  it("reads at 4.5:1 on the accent wash in both themes (badge, step numbers)", () => {
    for (const p of [palettes.dark, palettes.light]) {
      const a = alpha(p.accentSoft);
      const wash = rgb(p.accentSoft).map((v, i) => v * a + rgb(p.bg)[i]! * (1 - a));
      expect(ratio(rgb(p.accentStrong), wash)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
