import pt from "./pt";

export type Lang = "pt" | "en";

let current: Lang = "pt";
const missing = new Set<string>();

export const setLang = (l: Lang) => void (current = l);
export const getLang = (): Lang => current;
export const locale = () => (current === "pt" ? "pt-BR" : "en-US");

/** Message keys that were looked up in Portuguese but have no translation (for tests and dev warnings). */
export const missingTranslations = () => [...missing];

function interpolate(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}

/**
 * Translate a message. The English source text is the key (gettext style), so code stays readable and
 * English is always the fallback. Placeholders use {name}.
 */
export function t(message: string, vars?: Record<string, string | number>): string {
  if (current === "pt") {
    const hit = pt[message];
    if (hit === undefined) {
      if (!missing.has(message)) {
        missing.add(message);
        if (typeof __DEV__ !== "undefined" && __DEV__) console.warn(`[i18n] missing pt translation: ${message}`);
      }
      return interpolate(message, vars);
    }
    return interpolate(hit, vars);
  }
  return interpolate(message, vars);
}

/** Plural helper: `tn(n, "{n} set", "{n} sets")`. */
export function tn(n: number, one: string, other: string, vars: Record<string, string | number> = {}): string {
  return t(n === 1 ? one : other, { n, ...vars });
}

/** Number in the app language. `grouping: false` for text the user will edit (no thousands separators). */
export function fmtNum(n: number, maxFractionDigits = 2, grouping = true): string {
  if (!Number.isFinite(n)) return "";
  try {
    return n.toLocaleString(locale(), { maximumFractionDigits: maxFractionDigits, useGrouping: grouping });
  } catch {
    return String(Math.round(n * 10 ** maxFractionDigits) / 10 ** maxFractionDigits);
  }
}

export function fmtDate(ms: number, opts: Intl.DateTimeFormatOptions): string {
  try {
    return new Date(ms).toLocaleDateString(locale(), opts);
  } catch {
    return new Date(ms).toDateString();
  }
}

export function fmtTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  } catch {
    return new Date(ms).toTimeString().slice(0, 5);
  }
}

/** Short relative date for feeds: "Today", "Yesterday", "3 days ago", then a plain date. */
export function fmtAgo(ms: number, now = Date.now()): string {
  const day = (x: number) => {
    const d = new Date(x);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  };
  const diff = day(now) - day(ms);
  if (diff <= 0) return t("Today");
  if (diff === 1) return t("Yesterday");
  if (diff < 7) return t("{n} days ago", { n: diff });
  return fmtDate(ms, { day: "numeric", month: "short", year: new Date(ms).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric" });
}
