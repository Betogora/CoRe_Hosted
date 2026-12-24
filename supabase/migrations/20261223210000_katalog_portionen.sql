-- Wo jede 1.000. Änderung nach dem Cursor endet, und die letzte: So lädt ein neues Gerät mehrere Katalogseiten nebeneinander.
create function public.list_catalog_steps(p_cursor bigint)
returns bigint[]
language sql stable
set search_path = ''
as $function$
  select coalesce(pg_catalog.array_agg(change_row.sync_change_id order by change_row.position), '{}'::bigint[])
  from (
    select sync_change_id, pg_catalog.row_number() over (order by sync_change_id) as position, pg_catalog.count(*) over () as total
    from (
      select sync_change_id from public.decks where user_id = (select auth.uid()) and sync_change_id > p_cursor
      union all
      select sync_change_id from public.notes where user_id = (select auth.uid()) and sync_change_id > p_cursor
      union all
      select sync_change_id from public.cards where user_id = (select auth.uid()) and sync_change_id > p_cursor
      union all
      select sync_change_id from public.deck_study_summaries where user_id = (select auth.uid()) and sync_change_id > p_cursor
      union all
      select sync_change_id from public.note_type_sources where user_id = (select auth.uid()) and sync_change_id > p_cursor
    ) as account_change
  ) as change_row
  where change_row.position % 1000 = 0 or change_row.position = change_row.total;
$function$;

revoke all on function public.list_catalog_steps(bigint) from public, anon, authenticated, service_role;
grant execute on function public.list_catalog_steps(bigint) to authenticated;
