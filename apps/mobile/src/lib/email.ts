/** E-mail checks for the forms (sign-up, sign-in, feedback contact). The server stays the authority (D71). */

const MAX_LENGTH = 254;
// local@domain.tld: no spaces, one "@", labels of letters/digits/hyphens, a letter-only TLD of 2+ characters.
const SHAPE = /^[^\s@]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;

/** Providers most people here use; a domain one or two typos away from one of them is probably that one. */
const COMMON_DOMAINS = [
  "gmail.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "yahoo.com",
  "yahoo.com.br",
  "icloud.com",
  "uol.com.br",
  "bol.com.br",
  "terra.com.br",
  "proton.me",
];

export function isEmail(raw: string): boolean {
  const email = raw.trim();
  return email.length <= MAX_LENGTH && SHAPE.test(email);
}

/** "pedro@gmail.ckm" → "pedro@gmail.com"; undefined when the domain looks fine or is not close to a common one. */
export function suggestEmail(raw: string): string | undefined {
  const email = raw.trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at < 1) return undefined;
  const domain = email.slice(at + 1);
  if (!domain || COMMON_DOMAINS.includes(domain)) return undefined;
  let best: { domain: string; d: number } | undefined;
  for (const known of COMMON_DOMAINS) {
    const d = distance(domain, known);
    if (d <= 2 && (!best || d < best.d)) best = { domain: known, d };
  }
  return best ? `${email.slice(0, at)}@${best.domain}` : undefined;
}

/** Levenshtein distance, small inputs only. */
function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}
