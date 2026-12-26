/** Where the app answers until the store listings exist (D137). The site never prints this address (landing.md L5). */
export const APP_ORIGIN = "https://ascend-one-amber.vercel.app";

/** Where this site answers, for the canonical URL, the sitemap and link previews. */
export const SITE_ORIGIN = "https://ascendlift.app";

/** Public contact until an address on the domain exists (landing.md L15). */
export const CONTACT_EMAIL = "ascend.the.app@gmail.com";

/** Ascend's own profile, for search engines (landing.md L24). */
export const ASCEND_INSTAGRAM = "https://www.instagram.com/ascendlift.app/";

/** The person who makes Ascend, credited in the footer. */
export const MAKER = { handle: "@pitringym", href: "https://www.instagram.com/pitringym/" } as const;

/** Where the visitor came from, recorded on the account they create (landing.md L22). */
export type Source = "landing" | "instagram";

/** "Criar conta" and "Entrar" open the account gate on the matching form (landing.md L17, sync.md Y12). */
export const signupHref = (from: Source = "landing", origin: string = APP_ORIGIN) => `${origin}/signup?from=${from}`;
export const loginHref = (from: Source = "landing", origin: string = APP_ORIGIN) => `${origin}/login?from=${from}`;
export const mailtoHref = (subject: string, body: string) =>
  `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
export const deleteAccountHref = (origin: string = APP_ORIGIN) => `${origin}/delete-account`;

/** The site's own pages (landing.md L11). */
export const PAGES = { privacy: "/privacidade", terms: "/termos", support: "/suporte" } as const;
