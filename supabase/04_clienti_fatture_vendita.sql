-- Applicata il 17/12/2026 (migration "clienti_fatture_vendita"): tabelle clienti e fatture_vendita, RLS solo utenti autorizzati.
-- Vedere la migration su Supabase per il testo completo (colonne: ragione_sociale, piva, cf, codice_sdi, pec, ... / numero, data_fattura, imponibile, iva, totale, stato, data_incasso, file_id ...).

-- Migration "fatture_vendita_bozza" (17/12/2026):
-- alter table public.fatture_vendita add column bozza boolean not null default false, add column file_origine text;

-- Migration "clienti_fornitore_id" (17/12/2026): alter table public.clienti add column fornitore_id text;
