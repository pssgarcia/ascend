import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";

// The migrations on a local Postgres (PGlite: Postgres compiled to WASM, no Docker), with the parts of Supabase they
// rely on stood in for: the `anon` / `authenticated` roles and their default grants, `auth.users` and `auth.uid()`
// (read from the request claims, as Supabase does), Vault, pg_net (records the requests instead of sending them) and
// the storage buckets. The test user is the superuser that owns everything, like `postgres` in the SQL editor.

const root = join(import.meta.dirname, "..");
export const migrationsDir = join(root, "migrations");
export const readCheck = (name: string) => readFileSync(join(root, "checks", name), "utf8");

const SUPABASE_STANDIN = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (
  id uuid primary key,
  email text,
  created_at timestamptz not null default now(),
  email_confirmed_at timestamptz,
  last_sign_in_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'
);
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                  nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;

create schema extensions;
create schema net;
create table net.requests (id bigint generated always as identity, url text, headers jsonb, body jsonb);
create function net.http_post(url text, headers jsonb default '{}', body jsonb default '{}') returns bigint
language sql as $$ insert into net.requests (url, headers, body) values (url, headers, body) returning id $$;

create schema vault;
create table vault.decrypted_secrets (name text primary key, decrypted_secret text);
insert into vault.decrypted_secrets values ('resend_api_key', 'test-key'), ('new_account_notify_to', 'owner@example.com');

create schema storage;
create table storage.buckets (id text primary key, public boolean not null default false);
`;

/** A fresh database with every migration applied, in order (or only those up to version `through`, e.g. "0018"). */
export async function migratedDb(through?: string): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE_STANDIN);
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql") && (!through || f.slice(0, 4) <= through)).sort()) {
    // pg_net is a real extension on Supabase; here the `net` schema above stands in for it.
    const sql = readFileSync(join(migrationsDir, file), "utf8").replace(/create extension if not exists pg_net[^;]*;/gi, "");
    try {
      await db.exec(sql);
    } catch (e) {
      throw new Error(`${file}: ${(e as Error).message}`, { cause: e });
    }
  }
  return db;
}

let next = 0;
/** Creates an account and returns its id. */
export async function newUser(db: PGlite, email = `user${++next}@example.com`): Promise<string> {
  const id = crypto.randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
  return id;
}

export type Caller = { user: string } | "anon" | "service" | "billing";

/**
 * Runs `fn` as the app does: the `authenticated` role with the user's id in the token claims, or `anon`. In a
 * transaction, so a failing statement leaves nothing behind.
 */
export function as<T>(db: PGlite, caller: Caller, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    if (caller === "anon") {
      await tx.exec("set local role anon");
    } else if (caller === "service") {
      // The coach server's service-role key: bypasses RLS, so every function predicates on the verified user id itself.
      await tx.exec("set local role service_role");
    } else if (caller === "billing") {
      await tx.exec("set local role billing_server");
    } else {
      await tx.exec("set local role authenticated");
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: caller.user, role: "authenticated" })]);
    }
    return fn(tx);
  });
}

/** The Postgres error code `fn` fails with, or null when it succeeds. */
export async function errorCode(fn: () => Promise<unknown>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "unknown";
  }
}
