-- ROLLBACK di emergenza: riapre l'accesso anon (come prima) sulle tabelle e sul bucket C1.
do $$
declare t text;
begin
  foreach t in array array['agibilita','c1_eventi','c1_titoli','contratti','fatture','rubrica','spettacoli','teatri'] loop
    execute format('drop policy if exists %I on public.%I', 'rollback_anon_'||t, t);
    execute format('create policy %I on public.%I for all to anon using (true) with check (true)', 'rollback_anon_'||t, t);
  end loop;
end $$;
drop policy if exists rollback_anon_c1_pdf on storage.objects;
create policy rollback_anon_c1_pdf on storage.objects for all to anon
  using (bucket_id='c1-pdf') with check (bucket_id='c1-pdf');
