// Who may use the AI coach while it is an owner-only test (Contract A). Client-safe: the app imports this to decide
// whether to show the Coach, and the server imports the same list to enforce it. A hidden button is not
// authorization: the server checks the verified Supabase user id against this list and answers 403 to anyone else.
//
// This is temporary gating for one person, not a subscription entitlement. A user id is an identifier, not a secret.

/** Supabase auth user ids allowed to use the coach. */
export const COACH_OWNER_IDS: readonly string[] = ["d41da888-43c0-481c-ad30-9eacd9388724"];

/** True for an allowlisted owner. Anything else (undefined, malformed, another user) is false. */
export function isCoachOwner(userId: string | null | undefined): boolean {
  return typeof userId === "string" && COACH_OWNER_IDS.includes(userId.trim().toLowerCase());
}
