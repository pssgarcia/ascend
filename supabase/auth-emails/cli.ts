// Pushes the auth e-mail templates (templates.ts, #135) to the Supabase project through the Management API.
// Usage: SUPABASE_ACCESS_TOKEN=sbp_... SUPABASE_PROJECT_REF=<ref> npx tsx supabase/auth-emails/cli.ts
//        npx tsx supabase/auth-emails/cli.ts --preview <dir>   (writes each e-mail in both languages; sends nothing)
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AUTH_EMAIL_KINDS, authEmailConfig, emailBody, subjectText } from "./templates";

const SAMPLE: Record<string, string> = {
  "{{ .ConfirmationURL }}": "https://example.com/confirm",
  "{{ .Token }}": "123456",
  "{{ .Email }}": "ana@example.com",
  "{{ .NewEmail }}": "ana.nova@example.com",
};

const previewAt = process.argv.indexOf("--preview");
if (previewAt >= 0) {
  const dir = process.argv[previewAt + 1];
  if (!dir) throw new Error("--preview needs a directory");
  mkdirSync(dir, { recursive: true });
  for (const kind of AUTH_EMAIL_KINDS) {
    for (const language of ["pt", "en"] as const) {
      const html = Object.entries(SAMPLE).reduce((out, [k, v]) => out.split(k).join(v), emailBody(kind, language));
      writeFileSync(join(dir, `${kind}.${language}.html`), html);
      console.log(`${kind}.${language}.html  ${subjectText(kind, language)}`);
    }
  }
  process.exit(0);
}

const token = process.env.SUPABASE_ACCESS_TOKEN;
const ref = process.env.SUPABASE_PROJECT_REF;
if (!token || !ref) throw new Error("Set SUPABASE_ACCESS_TOKEN (a personal access token) and SUPABASE_PROJECT_REF");

const url = `https://api.supabase.com/v1/projects/${ref}/config/auth`;
const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

const current = await fetch(url, { headers });
if (!current.ok) throw new Error(`GET auth config: ${current.status} ${await current.text()}`);
const live = (await current.json()) as Record<string, unknown>;

const wanted = authEmailConfig();
// A field name the API does not know would be ignored silently: refuse instead.
const unknown = Object.keys(wanted).filter((field) => !(field in live));
if (unknown.length) throw new Error(`The auth config has no field ${unknown.join(", ")}: check the Management API names`);

const changed = Object.fromEntries(Object.entries(wanted).filter(([field, value]) => live[field] !== value));
if (Object.keys(changed).length === 0) {
  console.log("Auth e-mails already up to date");
  process.exit(0);
}
const updated = await fetch(url, { method: "PATCH", headers, body: JSON.stringify(changed) });
if (!updated.ok) throw new Error(`PATCH auth config: ${updated.status} ${await updated.text()}`);
console.log(`Updated: ${Object.keys(changed).join(", ")}`);
