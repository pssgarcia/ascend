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

/**
 * The link this page was opened with (web only), then removed from the address bar: the fragment holds a session
 * token that must not stay in the history or be copied along with the URL.
 */
export function takeRecoveryLink(): RecoveryLink {
  const location = (globalThis as { location?: { search: string; hash: string; pathname: string } }).location;
  if (!location || typeof location.hash !== "string") return { kind: "none" };
  const link = parseRecoveryLink(location.search, location.hash);
  if (location.hash || location.search) (globalThis as { history?: History }).history?.replaceState(null, "", location.pathname);
  return link;
}

export function parseRecoveryLink(search: string, hash: string): RecoveryLink {
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  const query = new URLSearchParams(search.replace(/^\?/, ""));
  if (fragment.has("error") || fragment.has("error_code") || query.has("error") || query.has("error_code")) return { kind: "expired" };
  const accessToken = fragment.get("access_token");
  const refreshToken = fragment.get("refresh_token");
  if (accessToken && refreshToken && fragment.get("type") === "recovery") return { kind: "session", accessToken, refreshToken };
  return { kind: "none" };
}
