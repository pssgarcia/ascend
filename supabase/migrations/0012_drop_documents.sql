-- Drop the legacy single `documents` table (D81), as planned by 0004 (D53).
--
-- Since 0004 every app version syncs into the per-entity tables; `documents` only stayed so that app versions from
-- before 2026-10-14 could keep syncing (a trigger forwarded their writes). Checked in the SQL editor on 2026-10-26:
-- no write to it since 2026-10-15, and every row in it already exists, equal or newer, in the new tables.
-- An installed app that still runs the old code gets a sync error on its first launch (its data stays on the phone)
-- and syncs into the new tables once the update applies on the next launch.
-- Run once in the Supabase SQL editor, after 0001-0011. Safe to run again.

drop trigger if exists documents_forward on public.documents;
drop trigger if exists documents_protect_history on public.documents;

drop function if exists public.documents_forward();
drop function if exists public.documents_protect_history();
drop function if exists public.forward_document(uuid, text, text, jsonb, boolean, bigint);

drop table if exists public.documents;
