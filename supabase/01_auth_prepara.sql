-- FASE 1 (additiva, non rompe nulla): allowlist utenti + policy per utenti autorizzati.
-- Le policy anon esistenti restano finche' non si esegue 02_auth_cutover.sql

create table if not exists public.utenti_autorizzati (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text,
  created_at timestamptz not null default now()
);
alter table public.utenti_autorizzati enable row level security;
revoke all on public.utenti_autorizzati from anon, authenticated;

create or replace function public.is_gestionale_user()
returns boolean
language sql stable security definer
set search_path = public
as $$ select exists (select 1 from public.utenti_autorizzati where user_id = auth.uid()) $$;
revoke all on function public.is_gestionale_user() from public, anon;
grant execute on function public.is_gestionale_user() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['agibilita','c1_eventi','c1_titoli','contratti','fatture','rubrica','spettacoli','teatri'] loop
    execute format('drop policy if exists %I on public.%I', 'gest_all_'||t, t);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.is_gestionale_user())) with check ((select public.is_gestionale_user()))', 'gest_all_'||t, t);
  end loop;
end $$;

drop policy if exists gest_c1_pdf_all on storage.objects;
create policy gest_c1_pdf_all on storage.objects for all to authenticated
  using (bucket_id = 'c1-pdf' and (select public.is_gestionale_user()))
  with check (bucket_id = 'c1-pdf' and (select public.is_gestionale_user()));
