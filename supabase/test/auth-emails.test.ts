import { describe, expect, it } from "vitest";
import { AUTH_EMAIL_KINDS, authEmailConfig, emailBody, emailSubject, emailTemplate, subjectText } from "../auth-emails/templates";

const GUARD = '{{ if and .Data.language (eq .Data.language "en") }}';
/** Splits a template into its English and Portuguese branches, as Supabase's Go template would choose them. */
function branches(template: string): { en: string; pt: string } {
  expect(template.startsWith(GUARD)).toBe(true);
  expect(template.endsWith("{{ end }}")).toBe(true);
  const inner = template.slice(GUARD.length, -"{{ end }}".length);
  const parts = inner.split("{{ else }}");
  expect(parts).toHaveLength(2);
  return { en: parts[0]!, pt: parts[1]! };
}

describe("auth e-mail templates (#135)", () => {
  it.each(AUTH_EMAIL_KINDS)("%s: English for accounts in English, Portuguese otherwise", (kind) => {
    expect(branches(emailTemplate(kind))).toEqual({ en: emailBody(kind, "en"), pt: emailBody(kind, "pt") });
    expect(branches(emailSubject(kind))).toEqual({ en: subjectText(kind, "en"), pt: subjectText(kind, "pt") });
    expect(emailBody(kind, "pt")).toContain('lang="pt-BR"');
    expect(subjectText(kind, "pt")).not.toBe(subjectText(kind, "en"));
  });

  it.each(AUTH_EMAIL_KINDS)("%s: uses only variables Supabase provides", (kind) => {
    for (const language of ["pt", "en"] as const) {
      const actions = emailBody(kind, language).match(/\{\{[^}]*\}\}/g) ?? [];
      for (const action of actions) expect(["{{ .ConfirmationURL }}", "{{ .Token }}", "{{ .Email }}", "{{ .NewEmail }}"]).toContain(action);
    }
  });

  it("each e-mail carries what the person needs to act", () => {
    for (const kind of ["confirmation", "recovery", "magic_link", "email_change", "invite"] as const) {
      expect(emailBody(kind, "pt")).toContain('href="{{ .ConfirmationURL }}"');
    }
    expect(emailBody("reauthentication", "pt")).toContain("{{ .Token }}");
    expect(emailBody("email_change", "en")).toContain("{{ .NewEmail }}");
  });

  it("sets the subject and the body of all six e-mails", () => {
    expect(Object.keys(authEmailConfig()).sort()).toEqual(
      AUTH_EMAIL_KINDS.flatMap((k) => [`mailer_subjects_${k}`, `mailer_templates_${k}_content`]).sort(),
    );
  });
});
