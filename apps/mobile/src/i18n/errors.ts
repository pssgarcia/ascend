import pt from "./pt";
import { DomainError } from "@ascend/domain";
import { GatewayError } from "@ascend/tutor";
import { getLang, t } from "./index";

/** Messages that carry parameters, translated by pattern. Fixed messages are looked up in the dictionary. */
const PATTERNS: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/^Invalid (.+) index$/, () => t("Something went wrong with that item. Please try again.")],
  [/^(.+) limit of (\d+) exceeded$/, (m) => t("Limit of {max} reached for {what}.", { what: ({ Exercises: t("exercises"), Sets: t("sets") } as Record<string, string>)[m[1]!] ?? m[1]!, max: m[2]! })],
  [/^(.+) not found$/, () => t("That item no longer exists.")],
  [/^Routine "(.+)" changed after this proposal was made \(v(\d+) -> v(\d+)\)$/, (m) => t('Your routine "{name}" changed after this suggestion was made. Refresh the suggestions.', { name: m[1]! })],
  [/^A (\w+) recommendation cannot be (applied|rejected)$/, () => t("This suggestion was already handled.")],
  [/^(\w+) must be a non-negative number$/, () => t("Values must be zero or more.")],
  [/^Exercise name is limited to (\d+) characters$/, (m) => t("The name is limited to {max} characters.", { max: m[1]! })],
  [/^Routine name is limited to (\d+) characters$/, (m) => t("The name is limited to {max} characters.", { max: m[1]! })],
  [/^Exercise notes are limited to (\d+) characters$/, (m) => t("Notes are limited to {max} characters.", { max: m[1]! })],
  [/^This swap is not compatible/, () => t("This swap is no longer compatible with your routine or equipment.")],
  [/^The coach may only propose exercise swaps/, () => t("The coach can only propose exercise swaps.")],
  [/^Model request failed/, () => t("The coach could not be reached. Try again in a moment.")],
  [/^Coach service error/, () => t("The coach could not be reached. Try again in a moment.")],
];

/** User-facing text for any error: Portuguese when the app language is Portuguese. */
export function errorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : "";
  if (getLang() === "en") return raw || "Something went wrong";
  if (e instanceof DomainError || e instanceof GatewayError || e instanceof Error) {
    for (const [re, fn] of PATTERNS) {
      const m = raw.match(re);
      if (m) return fn(m);
    }
    // Known sentences are translated; anything else (platform/library errors) is shown as is.
    return raw ? (pt[raw] ?? raw) : t("Something went wrong");
  }
  return t("Something went wrong");
}
