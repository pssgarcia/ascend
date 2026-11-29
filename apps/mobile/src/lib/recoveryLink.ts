/**
 * What the "reset your password" e-mail link brought (#126). Supabase's verify endpoint redirects to the app with the
 * recovery session in the URL fragment (`#access_token=…&refresh_token=…&type=recovery`), or with an error
 * (`error_code=otp_expired`, in the fragment or the query) when the link was used, expired or is invalid.
 */
export type RecoveryLink =
  | { kind: "session"; accessToken: string; refreshToken: string }
  | { kind: "expired" }
  | { kind: "none" };

/** Where the e-mail link lands: the PWA that is open (any deployment), or the production PWA from the phone app. */
export function passwordResetRedirect(origin: string | undefined, publicBaseUrl: string): string {
  return `${origin ?? publicBaseUrl}/reset-password`;
}

/** Query the page reloads with after an expired link, so the screen still says so (see `reloadWithoutRecoveryLink`). */
const EXPIRED_QUERY = "expired=1";

type WebLocation = { search: string; hash: string; pathname: string; replace(url: string): void };
const webLocation = (): WebLocation | undefined => {
  const location = (globalThis as { location?: WebLocation }).location;
  return location && typeof location.hash === "string" ? location : undefined;
};

/** The link this page was opened with (web only). */
export function readRecoveryLink(): RecoveryLink {
  const location = webLocation();
  return location ? parseRecoveryLink(location.search, location.hash) : { kind: "none" };
}

/**
 * Reloads the page without the link (web only), so its session token leaves the address bar and the history entry.
 * A reload, because expo-router keeps the URL a screen was opened with on its route and writes it back on every
 * navigation: neither `history.replaceState` nor `setParams` sticks. Returns false when there is nothing to remove.
 */
export function reloadWithoutRecoveryLink(outcome: "choose" | "expired"): boolean {
  const location = webLocation();
  if (!location) return false;
  const query = new URLSearchParams(location.search.replace(/^\?/, ""));
  if (!location.hash && !query.has("error") && !query.has("error_code")) return false;
  location.replace(outcome === "expired" ? `${location.pathname}?${EXPIRED_QUERY}` : location.pathname);
  return true;
}

export function parseRecoveryLink(search: string, hash: string): RecoveryLink {
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  const query = new URLSearchParams(search.replace(/^\?/, ""));
  if (fragment.has("error") || fragment.has("error_code") || query.has("error") || query.has("error_code") || query.has("expired")) return { kind: "expired" };
  const accessToken = fragment.get("access_token");
  const refreshToken = fragment.get("refresh_token");
  if (accessToken && refreshToken && fragment.get("type") === "recovery") return { kind: "session", accessToken, refreshToken };
  return { kind: "none" };
}
