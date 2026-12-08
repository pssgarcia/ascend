/**
 * Where the app answers. Becomes `https://app.<domain>` when the domain is live (#154, D131); until then the preview
 * opens the current app host. The site never prints this address (landing.md L5).
 */
export const APP_ORIGIN = "https://ascend-one-amber.vercel.app";

/** Where this site answers, for absolute URLs in link previews. Becomes the domain in #154. */
export const SITE_ORIGIN = "https://ascend-treino.vercel.app";

/** Public contact until an address on the domain exists (landing.md L15). */
export const CONTACT_EMAIL = "ascend.the.app@gmail.com";

/** "Criar conta" and "Entrar" open the account gate on the matching form (landing.md L17, sync.md Y12). */
export const signupHref = (origin: string = APP_ORIGIN) => `${origin}/signup?from=landing`;
export const loginHref = (origin: string = APP_ORIGIN) => `${origin}/login?from=landing`;
export const mailtoHref = (subject: string, body: string) =>
  `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
export const deleteAccountHref = (origin: string = APP_ORIGIN) => `${origin}/delete-account`;

/** The site's own pages (landing.md L11). */
export const PAGES = { privacy: "/privacidade", terms: "/termos", support: "/suporte" } as const;
