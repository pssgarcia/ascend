// Applies the pending migrations to the Supabase database (#122). Run by CI on the push to main, before the EAS Update.
// Usage: SUPABASE_DB_URL=postgres://... [SUPABASE_DB_CA="$(cat prod-ca-2021.crt)"] npx tsx supabase/migrate/cli.ts
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { applyMigrations, readMigrations, type Db } from "./runner";

const url = process.env.SUPABASE_DB_URL;
if (!url) throw new Error("SUPABASE_DB_URL is not set");

// node-postgres lets sslmode in the URL override the ssl option, so the URL's TLS parameters are dropped here.
const connectionString = new URL(url);
if (/^db\.[a-z0-9]+\.supabase\.co$/.test(connectionString.hostname)) {
  // The direct connection resolves to IPv6 only, and GitHub runners have no IPv6 (ENETUNREACH).
  throw new Error("SUPABASE_DB_URL is the direct connection (db.<ref>.supabase.co): use the Session pooler string (Supabase → Connect → Session pooler, host *.pooler.supabase.com, user postgres.<ref>)");
}
for (const p of ["sslmode", "sslrootcert", "sslcert", "sslkey"]) connectionString.searchParams.delete(p);
const ca = process.env.SUPABASE_DB_CA;
if (!ca) console.log("::warning title=Migrations::SUPABASE_DB_CA not set: TLS is encrypted but the server certificate is not verified");

const client = new pg.Client({ connectionString: connectionString.toString(), ssl: ca ? { ca } : { rejectUnauthorized: false } });
await client.connect();
const db: Db = { exec: (sql) => client.query(sql), query: <T,>(sql: string, params?: unknown[]) => client.query<T & pg.QueryResultRow>(sql, params) };
try {
  const applied = await applyMigrations(db, readMigrations(fileURLToPath(new URL("../migrations", import.meta.url))));
  const summary = applied.length ? `Applied: ${applied.join(", ")}` : "No pending migrations";
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Database migrations\n${summary}\n`);
} finally {
  await client.end();
}
