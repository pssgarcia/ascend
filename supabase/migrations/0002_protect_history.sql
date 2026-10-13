-- Protect recorded history at the database level.
-- Clients may update workout rows (a user revision changes the stored snapshot) but may not turn a workout or
-- revision into a tombstone (deleted = true or data = null), except for workouts that came from a CSV import
-- (ids start with "csv-") and their revisions: that is the user-requested "undo import".
-- Run once in the Supabase SQL editor after 0001.

create or replace function public.documents_protect_history() returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.kind in ('workout', 'revision') and (new.deleted or new.data is null) then
    if new.kind = 'workout' and new.key like 'workout:csv-%' then
      return new;
    end if;
    -- A revision may only be removed when it belongs to an imported workout. The stored row says which
    -- workout it belongs to; on an upsert the BEFORE INSERT trigger runs before the conflict is resolved,
    -- so look the existing row up instead of relying on OLD.
    if new.kind = 'revision' and exists (
      select 1 from public.documents d
      where d.user_id = new.user_id and d.key = new.key and coalesce(d.data ->> 'workoutId', '') like 'csv-%'
    ) then
      return new;
    end if;
    raise exception 'recorded workouts cannot be deleted (key %)', new.key using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists documents_protect_history on public.documents;
create trigger documents_protect_history
  before insert or update on public.documents
  for each row execute function public.documents_protect_history();
