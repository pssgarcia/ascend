-- Diet tab (D51): two new document kinds in the sync table, the diet protocol and the per-day adherence log.
-- Run once in the Supabase SQL editor (or with `supabase db push`) BEFORE shipping an app version with the diet tab:
-- until then the check constraint rejects the new kinds and every push from that version fails.

alter table public.documents drop constraint if exists documents_kind_check;
alter table public.documents add constraint documents_kind_check
  check (kind in ('profile','exercise','folder','routine','routine_version','program','workout','revision','recommendation','diet_protocol','diet_day'));
