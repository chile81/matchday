-- MatchDay v0.15 write guards — APPLIED to "Picture Day Cal" 2026-12-15 (migration md_v0_15_write_guards).
-- Safe to re-run. Adds no columns; every app version works unchanged with these in place.
-- A deliberate repair can bypass both for one transaction with:  set local md.repair = 'on';

-- 1. md_subjects: the server applies the same "newest wins" rule the phones use.
--    a) A write whose updated_at is OLDER than the stored row is a stale copy: its name and
--       field values are ignored (flag / handled / deleted still apply; they have their own rules).
--    b) Otherwise `extra` is merged key by key: a writer that does not know a field can no
--       longer drop it. Consequence: a key can be blanked ('') but never removed.
create or replace function public.md_subjects_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('md.repair', true), '') = 'on' then return new; end if;
  if new.updated_at is not null and old.updated_at is not null and new.updated_at < old.updated_at then
    new.first_name := old.first_name;
    new.last_name  := old.last_name;
    new.extra      := old.extra;
    new.updated_at := old.updated_at;
  elsif new.extra is not null and old.extra is not null
        and jsonb_typeof(new.extra) = 'object' and jsonb_typeof(old.extra) = 'object' then
    new.extra := old.extra || new.extra;
  end if;
  return new;
end $$;

drop trigger if exists md_subjects_guard on public.md_subjects;
create trigger md_subjects_guard before update on public.md_subjects
  for each row execute function public.md_subjects_guard();

-- 2. md_captures: a photo never changes job or person once filed (the 2026-12-10/11 re-filing).
create or replace function public.md_captures_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('md.repair', true), '') = 'on' then return new; end if;
  if old.shoot_key  is not null then new.shoot_key  := old.shoot_key;  end if;
  if old.subject_id is not null then new.subject_id := old.subject_id; end if;
  return new;
end $$;

drop trigger if exists md_captures_guard on public.md_captures;
create trigger md_captures_guard before update on public.md_captures
  for each row execute function public.md_captures_guard();

-- To remove both:
--   drop trigger if exists md_subjects_guard on public.md_subjects;
--   drop trigger if exists md_captures_guard on public.md_captures;
