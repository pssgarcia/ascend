import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CLOUD_KINDS, CLOUD_TABLES, cloudColumns, cloudConflict, docToRow, rowToDoc, upsertWithFallback, type CloudRecord, type DocKind, type SyncDoc, type SyncRemote } from "@ascend/storage";
import { installLocalStorage } from "./installLocalStorage";

// Supabase project settings. The anon/publishable key is meant for clients: Row Level Security on the
// per-entity tables (supabase/migrations, D53) is what keeps each user's data private.
const URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";

export const cloudConfigured = (): boolean => !!URL && !!ANON_KEY;

let client: SupabaseClient | undefined;

/** Lazily created client; the session is kept in expo-sqlite's localStorage (web: browser localStorage). */
export function supabase(): SupabaseClient {
  if (!cloudConfigured()) throw new Error("Cloud sync is not configured");
  installLocalStorage();
  client ??= createClient(URL, ANON_KEY, {
    auth: { storage: localStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
  });
  return client;
}

/** Whether the cloud project answers at all (any HTTP status): signing in or creating an account needs it. */
export async function cloudReachable(timeoutMs = 5000): Promise<boolean> {
  if (!cloudConfigured()) return false;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    await fetch(`${URL}/auth/v1/health`, { headers: { apikey: ANON_KEY }, signal: abort.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const PAGE = 1000;
const CHUNK = 500;

async function pullKind(db: SupabaseClient, kind: DocKind): Promise<SyncDoc[]> {
  const { table, keys } = CLOUD_TABLES[kind];
  const out: SyncDoc[] = [];
  for (let from = 0; ; from += PAGE) {
    let query = db.from(table).select(cloudColumns(kind));
    for (const k of keys.length ? keys : ["user_id"]) query = query.order(k);
    const { data, error } = await query.range(from, from + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    for (const row of (data ?? []) as unknown as CloudRecord[]) out.push(rowToDoc(kind, row));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

/** The signed-in user's rows, one table per entity, as a sync remote. */
export function supabaseRemote(db: SupabaseClient): SyncRemote {
  return {
    async pull() {
      return (await Promise.all(CLOUD_KINDS.map((kind) => pullKind(db, kind)))).flat();
    },
    async push(docs) {
      const byKind = new Map<DocKind, SyncDoc[]>();
      for (const d of docs) byKind.set(d.kind, [...(byKind.get(d.kind) ?? []), d]);
      const rejected: { key: string; message: string }[] = [];
      // In CLOUD_KINDS order: a routine reaches the server before its versions (0016 refuses orphan versions).
      for (const kind of CLOUD_KINDS) {
        const list = byKind.get(kind);
        if (!list) continue;
        const { table } = CLOUD_TABLES[kind];
        // A chunk the database refuses is retried row by row, so one malformed document does not stop the others.
        const failed = await upsertWithFallback(list, CHUNK, async (chunk) => {
          const { error } = await db.from(table).upsert(chunk.map(docToRow), { onConflict: cloudConflict(kind) });
          return error ? { code: error.code, message: error.message } : null;
        }).catch((e: Error) => {
          throw new Error(`${table}: ${e.message}`);
        });
        rejected.push(...failed);
      }
      return { rejected };
    },
  };
}
