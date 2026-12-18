-- Raccolta dati anagrafici con link personale (modulo pubblico raccolta.html + edge function "raccolta")
-- Applicata su Supabase come migration "raccolta_dati".
create table if not exists public.raccolta_dati (
  id uuid primary key default gen_random_uuid(),
  rubrica_id uuid references public.rubrica(id) on delete set null,
  nominativo text not null,
  token_hash text not null unique,          -- SHA-256 del token: il token in chiaro non e' mai salvato
  stato text not null default 'INVIATO' check (stato in ('INVIATO','RICEVUTO','APPLICATO','ANNULLATO')),
  scade_il timestamptz not null,             -- validita' del link (14 giorni)
  conserva_fino_al date,                     -- conservazione copie documento (24 mesi dalla ricezione)
  dati jsonb,
  allegati jsonb not null default '[]'::jsonb,
  firma_path text,
  consenso_privacy boolean not null default false,
  ricevuto_il timestamptz,
  creato_da text,
  created_at timestamptz not null default now()
);
create index if not exists raccolta_dati_rubrica_idx on public.raccolta_dati (rubrica_id);
alter table public.raccolta_dati enable row level security;
create policy gest_all_raccolta_dati on public.raccolta_dati for all to authenticated
  using ((select public.is_gestionale_user())) with check ((select public.is_gestionale_user()));

-- Bucket privato per documenti e firme (accesso solo utenti gestionale; i caricamenti pubblici passano dalla edge function)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('raccolta-dati','raccolta-dati', false, 10485760, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;
create policy gest_raccolta_dati_all on storage.objects for all to authenticated
  using (bucket_id = 'raccolta-dati' and (select public.is_gestionale_user()))
  with check (bucket_id = 'raccolta-dati' and (select public.is_gestionale_user()));

-- Campi documento in Rubrica (migration "rubrica_doc_scadenza_rilasciato")
alter table public.rubrica add column if not exists doc_scadenza text not null default '', add column if not exists doc_rilasciato_da text not null default '';

-- PDF firmato salvato su Drive (migration "raccolta_dati_pdf_drive")
alter table public.raccolta_dati add column if not exists pdf_drive_id text, add column if not exists pdf_drive_cartella text;
