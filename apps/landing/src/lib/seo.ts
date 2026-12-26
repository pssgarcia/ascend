import { ASCEND_INSTAGRAM, PAGES, SITE_ORIGIN } from "./links";

/** Pages listed in the sitemap: every public page except the 404 (landing.md L24). */
export const SITEMAP_PATHS = ["/", PAGES.privacy, PAGES.terms, PAGES.support] as const;

/** The page's public address: the static build names pages by file (`/termos.html`, `/index.html`), Vercel serves them without it. */
export const canonicalUrl = (pathname: string, origin: string = SITE_ORIGIN) => new URL(pathname.replace(/(index)?\.html$/, ""), origin).href;

export const robotsTxt = (origin: string = SITE_ORIGIN) => `User-agent: *\nAllow: /\n\nSitemap: ${canonicalUrl("/sitemap.xml", origin)}\n`;

export const sitemapXml = (origin: string = SITE_ORIGIN) =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...SITEMAP_PATHS.map((path) => `  <url><loc>${canonicalUrl(path, origin)}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n");

/** The site's name, logo and Instagram for search engines; never a rating (landing.md L24). */
export const structuredData = (origin: string = SITE_ORIGIN) => {
  const url = canonicalUrl("/", origin);
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", name: "Ascend", url, inLanguage: "pt-BR" },
      { "@type": "Organization", name: "Ascend", url, logo: canonicalUrl("/mark.svg", origin), sameAs: [ASCEND_INSTAGRAM] },
    ],
  };
};
