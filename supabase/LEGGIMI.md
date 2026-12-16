# Passaggio ad Auth (email + password)

1. `01_auth_prepara.sql` — GIA' APPLICATO: tabella `utenti_autorizzati`, funzione `is_gestionale_user()`, policy per utenti autorizzati. Non toglie nulla.
2. Crea gli utenti: Supabase › Authentication › Users › Add user (Auto Confirm User attivo). Poi disattiva le registrazioni pubbliche: Authentication › Sign In / Providers › "Allow new users to sign up" OFF.
3. Aggiungi gli utenti all'allowlist:
   `insert into public.utenti_autorizzati(user_id,email) select id,email from auth.users where email in ('a@x.it','b@x.it');`
4. Merge del branch `auth-login` su main (login nell'app), prova l'accesso.
5. `02_auth_cutover.sql` — chiude l'accesso anonimo. In caso di problemi: `03_auth_rollback.sql`.
