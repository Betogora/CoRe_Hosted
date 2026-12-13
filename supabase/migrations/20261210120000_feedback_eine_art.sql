alter table public.erratum_reports drop constraint erratum_reports_kind_check;
update public.erratum_reports set kind = 'feedback' where kind <> 'feedback';
alter table public.erratum_reports add constraint erratum_reports_kind_check check (kind = 'feedback');
