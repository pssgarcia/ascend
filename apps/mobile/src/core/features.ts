import { isCoachOwner } from "@ascend/tutor";

// Switches for features that are built but not ready to ship in the installed app.
export const FEATURES = {
  /** The server is published at `/api/tutor` on the PWA host (D93). The flag stays false for everyone: the Coach tab shows "coming soon" and Settings hides the server address, except for the owner allowlist below (Contract A, owner-only test). */
  coach: false,
};

/**
 * Whether the AI coach is on for this account. Global availability is FEATURES.coach (off). While the coach is an
 * owner-only test, the allowlisted Supabase user also gets it. This only decides what the app shows: the server
 * checks the verified user id itself and answers 403 to anyone else, so a client that fakes it gets nothing.
 */
export function isCoachUnlocked(userId: string | null | undefined, flags: { coach: boolean } = FEATURES): boolean {
  return flags.coach || isCoachOwner(userId);
}
