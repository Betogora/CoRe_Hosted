-- Der Client kürzt die Gliederung auf 64 KiB (docs/test-portfolio.md); die Tabelle lässt mit dem übrigen Kontext das Doppelte zu.
alter table public.erratum_reports drop constraint erratum_reports_context_check;
alter table public.erratum_reports add constraint erratum_reports_context_check
  check (pg_catalog.jsonb_typeof(context) = 'object' and pg_catalog.pg_column_size(context) <= 131072);
