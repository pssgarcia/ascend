/**
 * Coming back from "Continue with Google" (#128). Supabase redirects to `/auth-callback` with the session in the URL
 * fragment (`#access_token=…&refresh_token=…`, the client's implicit flow), or with `error` / `error_description` (in the
 * fragment or the query) when the person cancelled or the provider refused. The production web app goes to Google itself
 * ({@link googleSignInUrl}) and gets Google's ID token instead (`#id_token=…`).
 */
export type OAuthReturn =
  | { kind: "session"; accessToken: string; refreshToken: string }
  | { kind: "google"; idToken: string }
  | { kind: "error"; message: string }
  | { kind: "none" };

export const OAUTH_CALLBACK_PATH = "auth-callback";

/** The "Ascend" web client in Google Cloud, the same one Supabase uses (public: it is in every sign-in address). */
const GOOGLE_CLIENT_ID = "725398011188-m2e1dp3v3r1bhr3tr66ulc3psq3815p7.apps.googleusercontent.com";

/** On our own domain, because Google's screen names the domain it goes back to (#141). It redirects to the app's callback. */
export const GOOGLE_RETURN_URL = `https://ascendlift.app/${OAUTH_CALLBACK_PATH}`;

/** Google's sign-in, coming back with an ID token. `hashedNonce` ties the token to this browser. */
export function googleSignInUrl(hashedNonce: string): string {
  const query = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: GOOGLE_RETURN_URL,
    response_type: "id_token",
    scope: "openid email profile",
    nonce: hashedNonce,
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${query}`;
}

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
  const idToken = fragment.get("id_token");
  if (idToken) return { kind: "google", idToken };
  return { kind: "none" };
}
