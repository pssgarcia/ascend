import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { palettes } from "@ascend/brand";
import { coach } from "../src/content/landing";
import { CONTACT_EMAIL, loginHref, mailtoHref, signupHref, SITE_ORIGIN } from "../src/lib/links";
import { canonicalUrl, robotsTxt, sitemapXml, structuredData } from "../src/lib/seo";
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
    expect(signupHref("landing", "https://app.example")).toBe("https://app.example/signup?from=landing");
    expect(loginHref("landing", "https://app.example")).toBe("https://app.example/login?from=landing");
  });

  it("are tagged as coming from Instagram on the page of the bio link (L11, L22)", () => {
    expect(signupHref("instagram", "https://app.example")).toBe("https://app.example/signup?from=instagram");
    expect(readFileSync(resolve(__dirname, "../src/pages/instagram.astro"), "utf8")).toContain('<Home from="instagram" />');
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

describe("search engine files (landing.md L24)", () => {
  const origin = "https://example.com";

  it("robots.txt allows crawling and points at the sitemap", () => {
    expect(robotsTxt(origin)).toBe("User-agent: *\nAllow: /\n\nSitemap: https://example.com/sitemap.xml\n");
  });

  it("the sitemap lists every public page on the site's own address, without the 404", () => {
    const locs = [...sitemapXml(origin).matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(["https://example.com/", "https://example.com/privacidade", "https://example.com/termos", "https://example.com/suporte"]);
  });

  it("structured data names the site, its logo and its Instagram, with no rating", () => {
    const data = structuredData(origin);
    expect(data["@graph"].map((n) => [n["@type"], n.name, n.url])).toEqual([
      ["WebSite", "Ascend", "https://example.com/"],
      ["Organization", "Ascend", "https://example.com/"],
    ]);
    expect(JSON.stringify(data)).toContain('"logo":"https://example.com/mark.svg"');
    expect(JSON.stringify(data)).toContain('"sameAs":["https://www.instagram.com/ascendlift.app/"]');
    expect(JSON.stringify(data)).not.toMatch(/rating|review/i);
  });

  it("canonical URLs sit on the site's address", () => {
    expect(canonicalUrl("/termos", origin)).toBe("https://example.com/termos");
    expect(canonicalUrl("/termos.html", origin)).toBe("https://example.com/termos");
    expect(canonicalUrl("/index.html", origin)).toBe("https://example.com/");
    expect(canonicalUrl("/termos.html")).toBe("https://ascendlift.app/termos");
  });
});

describe("open to search engines (landing.md L4)", () => {
  it("only the domain is indexed: every other host the project answers on is noindex", () => {
    const config = JSON.parse(readFileSync(resolve(__dirname, "../vercel.json"), "utf8")) as { headers: unknown };
    expect(config.headers).toEqual([
      { source: "/(.*)", missing: [{ type: "host", value: new URL(SITE_ORIGIN).host }], headers: [{ key: "X-Robots-Tag", value: "noindex" }] },
    ]);
    expect(readFileSync(resolve(__dirname, "../src/layouts/Base.astro"), "utf8")).not.toContain("noindex");
  });
});

describe("Vercel serves the pages at their links (landing.md L11, L24)", () => {
  it("answers /privacidade from privacidade.html, the address the footer, sitemap and canonical use", () => {
    const config = JSON.parse(readFileSync(resolve(__dirname, "../vercel.json"), "utf8")) as { cleanUrls?: boolean };
    expect(config.cleanUrls).toBe(true);
  });

  it("sends the link of a shared workout on to the app (pro.md 2.6)", () => {
    const config = JSON.parse(readFileSync(resolve(__dirname, "../vercel.json"), "utf8")) as { redirects: unknown };
    const app = readFileSync(resolve(__dirname, "../../mobile/src/core/publicBaseUrl.ts"), "utf8").match(/"(https:[^"]+)"/)![1];
    expect(config.redirects).toContainEqual({ source: "/t/:token", destination: `${app}/t/:token`, permanent: false });
  });

  it("sends Google's sign-in on to the app's callback (sync.md Y16)", () => {
    const config = JSON.parse(readFileSync(resolve(__dirname, "../vercel.json"), "utf8")) as { redirects: unknown };
    const app = readFileSync(resolve(__dirname, "../../mobile/src/core/publicBaseUrl.ts"), "utf8").match(/"(https:[^"]+)"/)![1];
    expect(config.redirects).toContainEqual({ source: "/auth-callback", destination: `${app}/auth-callback`, permanent: false });
  });

  it("sends visitors from Instagram, and nobody else, from / to /instagram (L11)", () => {
    type Redirect = { source: string; destination: string; permanent: boolean; has?: { key: string; value: string }[] };
    const { redirects } = JSON.parse(readFileSync(resolve(__dirname, "../vercel.json"), "utf8")) as { redirects: Redirect[] };
    const rules = redirects.filter((r) => r.source === "/");
    const caught = (headers: Record<string, string>) => rules.some((r) => r.has!.every((h) => new RegExp(`^${h.value}$`).test(headers[h.key] ?? "")));
    expect(rules.every((r) => r.destination === "/instagram" && !r.permanent && r.has?.length === 1)).toBe(true);
    expect(caught({ "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/23B85 Instagram 400.0.0.1 (iPhone17,1)" })).toBe(true);
    expect(caught({ "user-agent": "Mozilla/5.0 Chrome/143.0", referer: "https://l.instagram.com/?u=x" })).toBe(true);
    expect(caught({ "user-agent": "Mozilla/5.0 Chrome/143.0", referer: "https://notinstagram.com/" })).toBe(false);
    expect(caught({ "user-agent": "Mozilla/5.0 Chrome/143.0" })).toBe(false);
  });
});
