import { describe, expect, it } from "vitest";
import { palettes } from "../../mobile/src/ui/theme";
import { loginHref, signupHref } from "../src/lib/links";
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
