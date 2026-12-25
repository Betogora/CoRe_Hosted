-- Nur lokal: Eine neue Datenbank, `db reset` und die lokalen Testläufe lesen diese Datei, `db push` nicht. Der Schlüssel dazu ist
-- `LOCAL_SERVER_KEY` in scripts/localE2EEnvironment.ts.
insert into private.server_keys (key_hash) values (sha256('core-local-server-key')) on conflict do nothing;
