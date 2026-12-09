-- ============================================================================
-- Parental consent records for backend-managed parent accounts.
--
-- Migration 0001 declared `parental_consents.parent_uid -> auth.users(id)`. Parent accounts
-- live in `public.users` (Supabase Auth is not used), so the backend could never insert a
-- consent row. Re-point the FK at `public.users(id)`.
--
-- NOT VALID keeps any legacy rows (that referenced auth.users ids) from blocking the
-- migration; new and updated rows are still checked.
-- ============================================================================

alter table public.parental_consents
  drop constraint if exists parental_consents_parent_uid_fkey;

alter table public.parental_consents
  drop constraint if exists parental_consents_parent_uid_users_fkey;

alter table public.parental_consents
  add constraint parental_consents_parent_uid_users_fkey
  foreign key (parent_uid) references public.users(id) on delete cascade
  not valid;

create index if not exists idx_parental_consents_family_id
  on public.parental_consents (family_id, consented_at desc);
