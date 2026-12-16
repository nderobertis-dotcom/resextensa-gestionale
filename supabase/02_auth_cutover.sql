-- FASE 2 (CUTOVER): chiude l'accesso anonimo. Eseguire SOLO dopo aver verificato il login dall'app.
-- Rollback: vedi 03_auth_rollback.sql

do $$
declare r record;
begin
  for r in
    select schemaname, tablename, policyname from pg_policies
    where (schemaname='public' and tablename in ('agibilita','c1_eventi','c1_titoli','contratti','fatture','rubrica','spettacoli','teatri'))
       or (schemaname='storage' and tablename='objects' and policyname like 'c1_pdf_%')
  loop
    -- tiene solo le policy "gest_*" (utenti autorizzati)
    if r.policyname not like 'gest\_%' then
      execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
    end if;
  end loop;
end $$;
