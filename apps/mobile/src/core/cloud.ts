import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CLOUD_KINDS, CLOUD_TABLES, cloudColumns, cloudConflict, docToRow, rowToDoc, type CloudRecord, type DocKind, type SyncDoc, type SyncRemote } from "@ascend/storage";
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
      for (const [kind, list] of byKind) {
        for (let i = 0; i < list.length; i += CHUNK) {
          const rows = list.slice(i, i + CHUNK).map(docToRow);
          const { error } = await db.from(CLOUD_TABLES[kind].table).upsert(rows, { onConflict: cloudConflict(kind) });
          if (error) throw new Error(`${CLOUD_TABLES[kind].table}: ${error.message}`);
        }
      }
    },
  };
}
