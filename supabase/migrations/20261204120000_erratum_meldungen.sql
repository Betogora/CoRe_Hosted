-- Kontoneutral und für Clients nur anlegbar (ADR-053). Zeitpunkt und Status sperren Spaltenrechte statt der Policy,
-- weil eine Insert-Policy nicht erkennt, ob `created_at` vom Client oder vom Default stammt.
create table public.erratum_reports (
  id uuid primary key,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('bug', 'improvement', 'wish')),
  comment text not null check (pg_catalog.char_length(comment) between 1 and 4000),
  status text not null default 'open' check (status in ('open', 'done', 'rejected')),
  release text not null check (pg_catalog.char_length(release) between 1 and 64),
  context jsonb not null
    check (pg_catalog.jsonb_typeof(context) = 'object' and pg_catalog.pg_column_size(context) <= 2097152)
);
comment on table public.erratum_reports is 'Kontoneutrale Meldungen aus dem Erratum-Modus; context enthält Ort, Gerät, Boxen und Ansichtsschnappschuss.';

alter table public.erratum_reports enable row level security;
create policy "erratum_reports_insert_signed_in" on public.erratum_reports for insert to authenticated
  with check ((select auth.uid()) is not null);

revoke all privileges on table public.erratum_reports from anon, authenticated;
grant insert (id, kind, comment, release, context) on table public.erratum_reports to authenticated;
grant all privileges on table public.erratum_reports to service_role;
