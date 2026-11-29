/**
 * Coming back from "Continue with Google" (#128). Supabase redirects to `/auth-callback` with the session in the URL
 * fragment (`#access_token=…&refresh_token=…`, the client's implicit flow), or with `error` / `error_description` (in the
 * fragment or the query) when the person cancelled or the provider refused.
 */
export type OAuthReturn =
  | { kind: "session"; accessToken: string; refreshToken: string }
  | { kind: "error"; message: string }
  | { kind: "none" };

export const OAUTH_CALLBACK_PATH = "auth-callback";

export function parseOAuthReturn(url: string | null | undefined): OAuthReturn {
  if (!url) return { kind: "none" };
  const hashAt = url.indexOf("#");
  const queryAt = url.indexOf("?");
  const fragment = new URLSearchParams(hashAt >= 0 ? url.slice(hashAt + 1) : "");
  const query = new URLSearchParams(queryAt >= 0 ? url.slice(queryAt + 1, hashAt > queryAt ? hashAt : undefined) : "");
  const error = fragment.get("error_description") ?? query.get("error_description") ?? fragment.get("error") ?? query.get("error");
  if (error) return { kind: "error", message: error };
  const accessToken = fragment.get("access_token");
  const refreshToken = fragment.get("refresh_token");
  if (accessToken && refreshToken) return { kind: "session", accessToken, refreshToken };
  return { kind: "none" };
}
