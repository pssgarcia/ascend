import { Platform } from "react-native";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { SyncDoc, SyncRemote } from "@ascend/storage";

// Supabase project settings. The anon/publishable key is meant for clients: Row Level Security on the
// `documents` table (supabase/migrations) is what keeps each user's data private.
const URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";

export const cloudConfigured = (): boolean => !!URL && !!ANON_KEY;

let client: SupabaseClient | undefined;

/** Lazily created client; the session is kept in expo-sqlite's localStorage (web: browser localStorage). */
export function supabase(): SupabaseClient {
  if (!cloudConfigured()) throw new Error("Cloud sync is not configured");
  // Native has no localStorage; expo-sqlite provides a synchronous one backed by SQLite.
  if (Platform.OS !== "web" && typeof localStorage === "undefined") require("expo-sqlite/localStorage/install");
  client ??= createClient(URL, ANON_KEY, {
    auth: { storage: localStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
  });
  return client;
}

const PAGE = 1000;
const CHUNK = 500;

interface Row {
  key: string;
  kind: SyncDoc["kind"];
  data: unknown;
  deleted: boolean;
  updated_at: number;
}

/** The signed-in user's `documents` rows as a sync remote. */
export function supabaseRemote(db: SupabaseClient): SyncRemote {
  return {
    async pull() {
      const out: SyncDoc[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db.from("documents").select("key, kind, data, deleted, updated_at").order("key").range(from, from + PAGE - 1);
        if (error) throw new Error(error.message);
        for (const r of (data ?? []) as Row[]) out.push({ key: r.key, kind: r.kind, data: r.data, deleted: r.deleted, updatedAt: Number(r.updated_at) });
        if (!data || data.length < PAGE) break;
      }
      return out;
    },
    async push(docs) {
      for (let i = 0; i < docs.length; i += CHUNK) {
        const rows: Row[] = docs.slice(i, i + CHUNK).map((d) => ({ key: d.key, kind: d.kind, data: d.data, deleted: d.deleted, updated_at: d.updatedAt }));
        const { error } = await db.from("documents").upsert(rows, { onConflict: "user_id,key" });
        if (error) throw new Error(error.message);
      }
    },
  };
}
