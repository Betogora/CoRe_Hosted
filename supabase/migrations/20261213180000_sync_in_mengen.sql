-- Beide Funktionen laufen als aufrufender Nutzer unter RLS.

create or replace function public.apply_entity_mutations(p_table text, p_rows jsonb, p_device_id uuid, p_flushed_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  current_user_id uuid := auth.uid();
  identity_columns constant text[] := array['id', 'user_id', 'created_at', 'updated_at', 'sync_change_id', 'revision', 'updated_by_device_id'];
  card_study_columns constant text[] := array[
    'state', 'due_at', 'stability', 'difficulty', 'reps', 'lapses', 'interval_days', 'learning_step_index',
    'last_reviewed_at', 'last_rating', 'leeched_at', 'stability_fast', 'desired_retention', 'maturity_band', 'durability_days',
    'interval_minutes', 'learning_success_count', 'first_learning_at', 'last_learning_step_at', 'graduated_at', 'is_graduated',
    'learning_day_key', 'variant_stage', 'source_scheduler', 'study_revision'
  ];
  card_summary_columns constant text[] := array[
    'active_variant_count', 'active_variant_id', 'variant_revision', 'has_outdated_variants', 'first_reviewed_at', 'last_again_at',
    'last_hard_at', 'last_good_at', 'last_easy_at', 'last_rescheduled_at', 'last_buried_at', 'last_unburied_at'
  ];
  -- Ein Kartenwrite behält den Lernstand der Cloud, ein Variantenwrite ihre Leistung; beide gehören den Bewertungen.
  kept_columns text[] := case p_table when 'cards' then card_study_columns || card_summary_columns when 'card_variants' then array['performance'] else '{}'::text[] end;
  -- Was Trigger oder der Server ableiten, macht zwei Zeilen nicht verschieden.
  derived_columns text[] := identity_columns || case p_table
    when 'decks' then array['hierarchy_path']
    when 'notes' then array['search_text', 'search_fields', 'sort_text']
    when 'cards' then card_study_columns || card_summary_columns
    when 'card_variants' then array['performance', 'content_hash']
    else '{}'::text[] end;
  sent_columns text[];
  unsent_columns text[];
  assignments text;
  insert_columns text;
  insert_values text;
  result jsonb;
begin
  if current_user_id is null then
    raise exception 'Authentifizierung erforderlich.' using errcode = '42501';
  end if;
  if p_table is null or p_table <> all (array['decks', 'notes', 'cards', 'card_variants']) then
    raise exception 'Tabelle % ist nicht revisioniert.', p_table using errcode = '22023';
  end if;
  if p_device_id is null or p_flushed_at is null or pg_catalog.jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Mengenmutation ist unvollständig.' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_rows) as entry
    group by entry.value->'row'->>'id' having entry.value->'row'->>'id' is null or pg_catalog.count(*) > 1
  ) then
    raise exception 'Jede Zeile braucht eine eigene ID.' using errcode = '22023';
  end if;

  -- Alle Zeilen einer Seite kommen aus derselben Abbildung; Spalten, die sie nicht sendet, behalten ihren Wert.
  select
    pg_catalog.array_agg(attribute.attname::text order by attribute.attnum) filter (where sent.present),
    pg_catalog.array_agg(attribute.attname::text) filter (where not sent.present)
  into sent_columns, unsent_columns
  from pg_catalog.pg_attribute as attribute
  cross join lateral (
    select exists (select 1 from pg_catalog.jsonb_array_elements(p_rows) as entry where entry.value->'row' ? attribute.attname::text) as present
  ) as sent
  where attribute.attrelid = pg_catalog.to_regclass('public.' || p_table)
    and attribute.attnum > 0 and not attribute.attisdropped;
  select
    pg_catalog.string_agg(pg_catalog.format('%1$I = (decided.desired).%1$I', name), ', ') filter (where name <> all (identity_columns || kept_columns)),
    pg_catalog.string_agg(pg_catalog.format('%I', name), ', ') filter (where name <> all (identity_columns) or name in ('id', 'created_at')),
    pg_catalog.string_agg(pg_catalog.format('(decided.desired).%I', name), ', ') filter (where name <> all (identity_columns) or name in ('id', 'created_at'))
  into assignments, insert_columns, insert_values
  from pg_catalog.unnest(coalesce(sent_columns, '{}'::text[])) as name;
  if insert_columns is null then
    return '[]'::jsonb;
  end if;

  execute pg_catalog.format($statement$
    with input as (
      select entry.ordinality as position,
        (entry.value->'row'->>'id')::uuid as id,
        (entry.value->>'base_revision')::integer as base_revision,
        entry.value ? 'deleted_at' as removes,
        (entry.value->>'deleted_at')::timestamptz as removed_at,
        pg_catalog.jsonb_populate_record(null::public.%1$I, coalesce(entry.value->'row', '{}'::jsonb) || pg_catalog.jsonb_build_object('user_id', $1)) as desired
      from pg_catalog.jsonb_array_elements($2) with ordinality as entry
    ),
    remote as materialized (
      select stored.* from public.%1$I as stored
      where stored.user_id = $1 and stored.id in (select input.id from input)
      for update
    ),
    decided as (
      select input.*, case when remote.id is not null then pg_catalog.to_jsonb(remote.*) - 'user_id' end as remote_row,
        -- Schrieb zuletzt dieses Gerät, war die Antwort auf seinen Insert verloren; die ausstehende Änderung baut darauf auf.
        -- Nur dann: Bewertungen setzen das Gerät, ohne die Revision zu erhöhen.
        coalesce(input.base_revision, case when remote.updated_by_device_id = $3 and remote.deleted_at is null then remote.revision end) as effective_base,
        case
          when remote.id is null then case when input.removes then 'idempotent' when input.base_revision is null then 'insert' else 'conflict' end
          when input.removes then case
            when remote.deleted_at is not null then 'idempotent'
            when coalesce(input.base_revision, case when remote.updated_by_device_id = $3 then remote.revision end) is distinct from remote.revision then 'conflict'
            else 'delete' end
          when (pg_catalog.to_jsonb(input.desired) - $5) = (pg_catalog.to_jsonb(remote.*) - $5) then 'idempotent'
          when coalesce(input.base_revision, case when remote.updated_by_device_id = $3 and remote.deleted_at is null then remote.revision end) is distinct from remote.revision
            or (remote.deleted_at is not null and (input.desired).deleted_at is not null) then 'conflict'
          else 'update' end as action
      from input left join remote on remote.id = input.id
    ),
    inserted as (
      insert into public.%1$I as stored (user_id, %2$s, revision, updated_by_device_id, updated_at)
      select $1, %3$s, 1, $3, $4 from decided where decided.action = 'insert'
      on conflict (user_id, id) do nothing
      returning stored.id, stored.revision, stored.updated_at, stored.deleted_at, stored.updated_by_device_id
    ),
    updated as (
      update public.%1$I as stored set %4$s, revision = decided.effective_base + 1, updated_by_device_id = $3, updated_at = $4
      from decided
      where decided.action = 'update' and stored.user_id = $1 and stored.id = decided.id
      returning stored.id, stored.revision, stored.updated_at, stored.deleted_at, stored.updated_by_device_id
    ),
    removed as (
      update public.%1$I as stored set deleted_at = coalesce(decided.removed_at, $4), revision = stored.revision + 1, updated_by_device_id = $3,
        updated_at = coalesce(decided.removed_at, $4)
      from decided
      where decided.action = 'delete' and stored.user_id = $1 and stored.id = decided.id
      returning stored.id, stored.revision, stored.updated_at, stored.deleted_at, stored.updated_by_device_id
    ),
    written as (
      select inserted.* from inserted union all select updated.* from updated union all select removed.* from removed
    )
    select coalesce(pg_catalog.jsonb_agg(
      case
        when decided.action = 'conflict' then pg_catalog.jsonb_build_object('id', decided.id, 'status', 'conflict', 'row', decided.remote_row)
        when decided.action = 'idempotent' then pg_catalog.jsonb_build_object('id', decided.id, 'status', 'idempotent', 'row',
          case when decided.remote_row is null then pg_catalog.jsonb_build_object('id', decided.id)
            else pg_catalog.jsonb_build_object('id', decided.id, 'revision', decided.remote_row->'revision', 'updated_at', decided.remote_row->'updated_at',
              'deleted_at', decided.remote_row->'deleted_at', 'updated_by_device_id', decided.remote_row->'updated_by_device_id') end)
        when written.id is null then pg_catalog.jsonb_build_object('id', decided.id, 'status', 'retry')
        else pg_catalog.jsonb_build_object('id', decided.id, 'status', 'applied', 'row', pg_catalog.to_jsonb(written.*))
      end order by decided.position), '[]'::jsonb)
    from decided left join written on written.id = decided.id
  $statement$, p_table, insert_columns, insert_values, coalesce(assignments, 'id = stored.id'))
  into result
  using current_user_id, p_rows, p_device_id, p_flushed_at, derived_columns || coalesce(unsent_columns, '{}'::text[]);
  return result;
end
$function$
;

create or replace function public.record_reviews_atomic(p_reviews jsonb, p_device_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  review jsonb;
  results jsonb[] := '{}';
begin
  if pg_catalog.jsonb_typeof(p_reviews) is distinct from 'array' then
    raise exception 'Bewertungen fehlen.' using errcode = '22023';
  end if;
  for review in select entry.value from pg_catalog.jsonb_array_elements(p_reviews) as entry loop
    results := pg_catalog.array_append(results, public.record_review_atomic(
      (review->>'card_id')::uuid, review->'study', (review->>'card_updated_at')::timestamptz, (review->>'variant_id')::uuid,
      review->'variant_performance', (review->>'variant_updated_at')::timestamptz, review->'event', p_device_id
    ));
  end loop;
  return pg_catalog.to_jsonb(results);
end
$function$
;

revoke all on function public.apply_entity_mutations(text, jsonb, uuid, timestamptz) from public, anon;
revoke all on function public.record_reviews_atomic(jsonb, uuid) from public, anon;
grant execute on function public.apply_entity_mutations(text, jsonb, uuid, timestamptz) to authenticated, service_role;
grant execute on function public.record_reviews_atomic(jsonb, uuid) to authenticated, service_role;
