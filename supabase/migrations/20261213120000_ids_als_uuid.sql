-- IDs als UUID (ADR-056): Alle Kontoentitäten, Geräte und Lerndokumente tragen `uuid` statt Text. Neue IDs erzeugt der
-- Client als UUIDv7, feste (Anki-Revlog, Beispielstapel) als UUIDv5. Eine vorhandene Text-ID, die keine UUID ist, wird
-- zur UUIDv5 ihres Texts im Namensraum von `stableId` (src/coreModel/coreValues.ts); so stimmen auch die festen IDs,
-- die der Client aus denselben Texten ableitet. Verweise in JSON (Profil, Konflikte, Variantenleistung, Lerndokumente)
-- folgen derselben Abbildung. Medien liegen unter `<userId>/<sha1>` und bleiben unberührt. Ältere Clients scheitern an
-- den neuen Signaturen sichtbar.

drop function public.delete_account_deck_tree(text, timestamptz, text);
drop function public.get_account_statistics(text[], timestamptz, timestamptz, text, integer);
drop function public.get_deck_offline_manifest(text, text, integer, boolean);
drop function public.hydrate_account_cards(text[], text[]);
drop function public.list_account_card_catalog(text, text, text, text, jsonb, integer, boolean, jsonb, integer);
drop function public.list_account_card_study_states(text[], text, integer);
drop function public.list_similar_notes(text, integer);
drop function public.record_review_atomic(text, jsonb, timestamptz, text, jsonb, timestamptz, jsonb, text);
drop function public.search_account_card_catalog(text[], text, text, text, integer, jsonb);
drop function public.undo_review_atomic(text, text, jsonb, timestamptz, text, jsonb, timestamptz, text);
drop function private.refresh_card_history(uuid, text[]);
drop function private.refresh_card_variant_columns(uuid, text[]);

create function pg_temp.core_uuid(p_value text) returns uuid
language sql immutable as $$
  select case when p_value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_value::uuid
    else extensions.uuid_generate_v5('21dc9fa6-1b4d-4c95-98f3-9523556e3343'::uuid, p_value) end
$$;

create temporary table core_id_map (old_id text primary key, new_id uuid not null);
insert into core_id_map
select ids.id, pg_temp.core_uuid(ids.id)
from (
  select id from public.decks union select id from public.notes union select id from public.cards
  union select id from public.card_variants union select id from public.review_events union select id from public.note_type_sources
  union select id from public.learning_summaries union select id from public.learning_quizzes union select id from public.sync_devices
) as ids
where ids.id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

-- Ein Text ist entweder selbst eine bekannte ID oder enthält IDs aus `makeId` (gespeicherte Suchen mit `did:`).
create function pg_temp.remap_text(p_value text) returns text
language plpgsql stable as $$
declare
  mapped uuid;
  found text;
  remapped text := p_value;
begin
  select new_id into mapped from core_id_map where old_id = p_value;
  if mapped is not null then return mapped::text; end if;
  for found in
    select distinct match[1] from pg_catalog.regexp_matches(p_value,
      '((?:deck|note|card|variant|review|note_type_source|device)_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'g') as match
  loop
    remapped := pg_catalog.replace(remapped, found, pg_temp.core_uuid(found)::text);
  end loop;
  for found in select distinct match[1] from pg_catalog.regexp_matches(remapped, '(?:did|mid):([^\s()"]+)', 'g') as match loop
    select new_id into mapped from core_id_map where old_id = found;
    if mapped is not null then remapped := pg_catalog.replace(remapped, ':' || found, ':' || mapped::text); end if;
  end loop;
  return remapped;
end
$$;

create function pg_temp.remap_json(p_value jsonb) returns jsonb
language plpgsql stable as $$
begin
  case pg_catalog.jsonb_typeof(p_value)
    when 'object' then
      return (select coalesce(pg_catalog.jsonb_object_agg(entry.key, pg_temp.remap_json(entry.value)), '{}'::jsonb) from pg_catalog.jsonb_each(p_value) as entry);
    when 'array' then
      return (select coalesce(pg_catalog.jsonb_agg(pg_temp.remap_json(entry.value) order by entry.position), '[]'::jsonb)
        from pg_catalog.jsonb_array_elements(p_value) with ordinality as entry(value, position));
    when 'string' then
      return pg_catalog.to_jsonb(pg_temp.remap_text(p_value #>> '{}'));
    else
      return p_value;
  end case;
end
$$;

-- `planningKey` hashes the old deck IDs; without it the day's open exam tasks stay valid and the client keys them anew.
create function pg_temp.remap_scheduler_preferences(p_value jsonb) returns jsonb
language sql stable as $$
  select case when pg_catalog.jsonb_typeof(remapped #> '{examPlanning,dailyTasks}') = 'array' then pg_catalog.jsonb_set(remapped, '{examPlanning,dailyTasks}',
      (select coalesce(pg_catalog.jsonb_agg(case when pg_catalog.jsonb_typeof(task) = 'object' then task - 'planningKey' else task end order by position), '[]'::jsonb)
        from pg_catalog.jsonb_array_elements(remapped #> '{examPlanning,dailyTasks}') with ordinality as tasks(task, position)))
    else remapped end
  from (select pg_temp.remap_json(p_value) as remapped) as source
$$;

alter table public.notes drop constraint notes_note_type_source_owner_fk;
alter table public.note_sources drop constraint note_sources_note_owner_fk, drop constraint note_sources_note_type_source_owner_fk;
alter table public.cards drop constraint cards_note_owner_fk, drop constraint cards_deck_owner_fk;
alter table public.card_variants drop constraint card_variants_card_owner_fk;
alter table public.review_events drop constraint review_events_deck_owner_fk, drop constraint review_events_card_owner_fk;
alter table public.review_statistics_daily drop constraint review_statistics_daily_deck_owner_fk;
alter table public.note_media drop constraint note_media_note_owner_fk;
alter table public.deck_study_summaries drop constraint deck_study_summaries_deck_owner_fk;
alter table public.learning_summaries drop constraint learning_summaries_user_id_deck_id_fkey, drop constraint learning_summaries_id_check;
alter table public.learning_mind_maps drop constraint learning_mind_maps_user_id_deck_id_fkey, drop constraint learning_mind_maps_id_check,
  drop constraint learning_mind_maps_check;
alter table public.learning_quizzes drop constraint learning_quizzes_user_id_deck_id_fkey, drop constraint learning_quizzes_id_check;

-- Eine Typänderung schreibt jede Tabelle einmal um, ohne Zeilentrigger; die JSON-Abbildungen danach laufen ebenfalls
-- ohne sie, damit Stempel, Statistik und Varianten-Spalten unverändert bleiben.
alter table public.decks
  alter column id type uuid using pg_temp.core_uuid(id),
  alter column parent_deck_id type uuid using pg_temp.core_uuid(parent_deck_id),
  alter column updated_by_device_id type uuid using pg_temp.core_uuid(updated_by_device_id);
alter table public.note_type_sources
  alter column id type uuid using pg_temp.core_uuid(id),
  alter column updated_by_device_id type uuid using pg_temp.core_uuid(updated_by_device_id);
alter table public.notes
  alter column id type uuid using pg_temp.core_uuid(id),
  alter column note_type_source_id type uuid using pg_temp.core_uuid(note_type_source_id),
  alter column updated_by_device_id type uuid using pg_temp.core_uuid(updated_by_device_id);
alter table public.note_sources
  alter column id type uuid using pg_temp.core_uuid(id),
  alter column note_type_source_id type uuid using pg_temp.core_uuid(note_type_source_id),
  alter column updated_by_device_id type uuid using pg_temp.core_uuid(updated_by_device_id);
alter table public.cards
  alter column id type uuid using pg_temp.core_uuid(id),
  alter column note_id type uuid using pg_temp.core_uuid(note_id),
  alter column deck_id type uuid using pg_temp.core_uuid(deck_id),
  alter column active_variant_id type uuid using pg_temp.core_uuid(active_variant_id),
  alter column updated_by_device_id type uuid using pg_temp.core_uuid(updated_by_device_id);
alter table public.card_variants
  alter column id type uuid using pg_temp.core_uuid(id),
  alter column card_id type uuid using pg_temp.core_uuid(card_id),
  alter column updated_by_device_id type uuid using pg_temp.core_uuid(updated_by_device_id);
alter table public.review_events
  alter column id type uuid using pg_temp.core_uuid(id),
  alter column card_id type uuid using pg_temp.core_uuid(card_id),
  alter column deck_id type uuid using pg_temp.core_uuid(deck_id),
  alter column variant_id type uuid using pg_temp.core_uuid(variant_id),
  alter column created_by_device_id type uuid using pg_temp.core_uuid(created_by_device_id);
alter table public.deck_study_summaries alter column deck_id type uuid using pg_temp.core_uuid(deck_id);
alter table public.review_statistics_daily alter column deck_id type uuid using pg_temp.core_uuid(deck_id);
alter table public.note_media alter column note_id type uuid using pg_temp.core_uuid(note_id);
alter table public.learning_summaries
  alter column id type uuid using pg_temp.core_uuid(id),
  alter column deck_id type uuid using pg_temp.core_uuid(deck_id);
alter table public.learning_mind_maps
  alter column id type uuid using pg_temp.core_uuid(id),
  alter column deck_id type uuid using pg_temp.core_uuid(deck_id);
alter table public.learning_quizzes
  alter column id type uuid using pg_temp.core_uuid(id),
  alter column deck_id type uuid using pg_temp.core_uuid(deck_id);
alter table public.sync_conflicts
  alter column entity_id type uuid using pg_temp.core_uuid(entity_id),
  alter column updated_by_device_id type uuid using pg_temp.core_uuid(updated_by_device_id);
alter table public.sync_devices alter column id type uuid using pg_temp.core_uuid(id);

alter table public.profiles disable trigger user;
update public.profiles set
  scheduler_preferences = pg_temp.remap_scheduler_preferences(scheduler_preferences),
  ui_preferences = pg_temp.remap_json(ui_preferences);
alter table public.profiles enable trigger user;
alter table public.sync_conflicts disable trigger user;
update public.sync_conflicts set
  local_value = pg_temp.remap_json(local_value),
  remote_value = pg_temp.remap_json(remote_value);
alter table public.sync_conflicts enable trigger user;
alter table public.card_variants disable trigger user;
update public.card_variants set performance = pg_temp.remap_json(performance) where performance <> '{}'::jsonb;
alter table public.card_variants enable trigger user;
alter table public.learning_summaries disable trigger user;
update public.learning_summaries set document = pg_temp.remap_json(document);
alter table public.learning_summaries enable trigger user;
alter table public.learning_mind_maps disable trigger user;
update public.learning_mind_maps set document = pg_temp.remap_json(document);
alter table public.learning_mind_maps enable trigger user;
alter table public.learning_quizzes disable trigger user;
update public.learning_quizzes set document = pg_temp.remap_json(document);
alter table public.learning_quizzes enable trigger user;

alter table public.notes add constraint notes_note_type_source_owner_fk
  foreign key (user_id, note_type_source_id) references public.note_type_sources(user_id, id);
alter table public.note_sources
  add constraint note_sources_note_owner_fk foreign key (user_id, id) references public.notes(user_id, id) on delete cascade,
  add constraint note_sources_note_type_source_owner_fk foreign key (user_id, note_type_source_id) references public.note_type_sources(user_id, id);
alter table public.cards
  add constraint cards_note_owner_fk foreign key (user_id, note_id) references public.notes(user_id, id) on delete cascade,
  add constraint cards_deck_owner_fk foreign key (user_id, deck_id) references public.decks(user_id, id) on delete cascade;
alter table public.card_variants add constraint card_variants_card_owner_fk
  foreign key (user_id, card_id) references public.cards(user_id, id) on delete cascade;
alter table public.review_events
  add constraint review_events_deck_owner_fk foreign key (user_id, deck_id) references public.decks(user_id, id) on delete cascade,
  add constraint review_events_card_owner_fk foreign key (user_id, card_id) references public.cards(user_id, id) on delete cascade;
alter table public.review_statistics_daily add constraint review_statistics_daily_deck_owner_fk
  foreign key (user_id, deck_id) references public.decks(user_id, id) on delete cascade;
alter table public.note_media add constraint note_media_note_owner_fk
  foreign key (user_id, note_id) references public.notes(user_id, id) on delete cascade;
alter table public.deck_study_summaries add constraint deck_study_summaries_deck_owner_fk
  foreign key (user_id, deck_id) references public.decks(user_id, id) on delete cascade;
alter table public.learning_summaries add constraint learning_summaries_user_id_deck_id_fkey
  foreign key (user_id, deck_id) references public.decks(user_id, id) on delete cascade;
alter table public.learning_mind_maps
  add constraint learning_mind_maps_user_id_deck_id_fkey foreign key (user_id, deck_id) references public.decks(user_id, id) on delete cascade,
  add constraint learning_mind_maps_check check (deck_id = id);
alter table public.learning_quizzes add constraint learning_quizzes_user_id_deck_id_fkey
  foreign key (user_id, deck_id) references public.decks(user_id, id) on delete cascade;

drop table core_id_map;

create or replace function private.apply_deck_study_summary_deltas(p_deltas jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  delta record;
begin
  for delta in
    select (entry->>'user_id')::uuid as user_id, (entry->>'deck_id')::uuid as deck_id,
      (entry->>'total')::integer as total, (entry->>'new')::integer as new_count,
      (entry->>'learning')::integer as learning, (entry->>'mature')::integer as mature,
      (entry->>'suspended')::integer as suspended, (entry->>'variants')::integer as variants
    from pg_catalog.jsonb_array_elements(p_deltas) as entry
    order by 1, 2
  loop
    if delta.total = 0 and delta.new_count = 0 and delta.learning = 0 and delta.mature = 0
      and delta.suspended = 0 and delta.variants = 0 then
      continue;
    end if;
    perform private.lock_account_sync(delta.user_id);
    insert into public.deck_study_summaries (
      user_id, deck_id, total_count, new_count, learning_count, mature_count,
      suspended_count, active_variant_count, sync_change_id, deleted_at, updated_at
    )
    select deck_row.user_id, deck_row.id,
      greatest(delta.total, 0), greatest(delta.new_count, 0), greatest(delta.learning, 0),
      greatest(delta.mature, 0), greatest(delta.suspended, 0), greatest(delta.variants, 0),
      pg_catalog.nextval('public.account_sync_change_id_seq'::regclass), deck_row.deleted_at, now()
    from public.decks as deck_row
    where deck_row.user_id = delta.user_id and deck_row.id = delta.deck_id
    on conflict (user_id, deck_id) do update set
      total_count = greatest(public.deck_study_summaries.total_count + delta.total, 0),
      new_count = greatest(public.deck_study_summaries.new_count + delta.new_count, 0),
      learning_count = greatest(public.deck_study_summaries.learning_count + delta.learning, 0),
      mature_count = greatest(public.deck_study_summaries.mature_count + delta.mature, 0),
      suspended_count = greatest(public.deck_study_summaries.suspended_count + delta.suspended, 0),
      active_variant_count = greatest(public.deck_study_summaries.active_variant_count + delta.variants, 0),
      sync_change_id = excluded.sync_change_id,
      deleted_at = excluded.deleted_at,
      updated_at = excluded.updated_at;
  end loop;
end
$function$
;

create or replace function private.apply_review_statistics(p_events jsonb, p_sign integer, p_retention_only boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rollup record;
begin
  for rollup in
    with events as (
      select (entry->>'user_id')::uuid as user_id, (entry->>'deck_id')::uuid as deck_id,
        (entry->>'statistics_day')::date as day_key, (entry->>'statistics_hour')::integer as hour,
        entry->>'statistics_category' as category, entry->>'rating' as rating,
        (entry->>'response_time_ms')::integer as response_time_ms,
        (entry->>'retention_first')::boolean as retention_first
      from pg_catalog.jsonb_array_elements(p_events) as entry
      where entry->>'rating' <> 'manual'
    ), hourly as (
      select user_id, deck_id, day_key,
        pg_catalog.jsonb_object_agg(hour::text, review_total) as hourly_reviews,
        pg_catalog.jsonb_object_agg(hour::text, success_total) as hourly_successful
      from (
        select user_id, deck_id, day_key, hour, count(*)::integer as review_total,
          count(*) filter (where rating <> 'again')::integer as success_total
        from events group by 1, 2, 3, 4
      ) as per_hour
      group by 1, 2, 3
    ), ratings as (
      select user_id, deck_id, day_key, pg_catalog.jsonb_object_agg(rating_key, rating_total) as rating_counts
      from (
        select user_id, deck_id, day_key, category || ':' || rating as rating_key, count(*)::integer as rating_total
        from events group by 1, 2, 3, 4
      ) as per_rating
      group by 1, 2, 3
    )
    select events.user_id, events.deck_id, events.day_key,
      count(*)::integer as review_count,
      count(*) filter (where category = 'learning')::integer as learning_count,
      count(*) filter (where category = 'relearning')::integer as relearning_count,
      count(*) filter (where category = 'young')::integer as young_count,
      count(*) filter (where category = 'mature')::integer as mature_count,
      count(*) filter (where rating <> 'again')::integer as successful_count,
      count(*) filter (where response_time_ms is not null)::integer as timed_count,
      coalesce(sum(least(greatest(response_time_ms, 0), 60000)), 0)::bigint as duration_ms,
      coalesce(sum(least(greatest(response_time_ms, 0), 60000)) filter (where category = 'learning'), 0)::bigint as duration_learning_ms,
      coalesce(sum(least(greatest(response_time_ms, 0), 60000)) filter (where category = 'relearning'), 0)::bigint as duration_relearning_ms,
      coalesce(sum(least(greatest(response_time_ms, 0), 60000)) filter (where category = 'young'), 0)::bigint as duration_young_ms,
      coalesce(sum(least(greatest(response_time_ms, 0), 60000)) filter (where category = 'mature'), 0)::bigint as duration_mature_ms,
      count(*) filter (where retention_first and category = 'young')::integer as retention_young_count,
      count(*) filter (where retention_first and category = 'young' and rating <> 'again')::integer as retention_young_remembered,
      count(*) filter (where retention_first and category = 'mature')::integer as retention_mature_count,
      count(*) filter (where retention_first and category = 'mature' and rating <> 'again')::integer as retention_mature_remembered,
      min(hourly.hourly_reviews::text)::jsonb as hourly_reviews,
      min(hourly.hourly_successful::text)::jsonb as hourly_successful,
      min(ratings.rating_counts::text)::jsonb as rating_counts
    from events
    join hourly using (user_id, deck_id, day_key)
    join ratings using (user_id, deck_id, day_key)
    group by events.user_id, events.deck_id, events.day_key
    order by 1, 2, 3
  loop
    insert into public.review_statistics_daily (user_id, deck_id, day_key)
    values (rollup.user_id, rollup.deck_id, rollup.day_key)
    on conflict (user_id, deck_id, day_key) do nothing;

    if p_retention_only then
      update public.review_statistics_daily set
        retention_young_count = greatest(retention_young_count + p_sign * rollup.retention_young_count, 0),
        retention_young_remembered = greatest(retention_young_remembered + p_sign * rollup.retention_young_remembered, 0),
        retention_mature_count = greatest(retention_mature_count + p_sign * rollup.retention_mature_count, 0),
        retention_mature_remembered = greatest(retention_mature_remembered + p_sign * rollup.retention_mature_remembered, 0)
      where user_id = rollup.user_id and deck_id = rollup.deck_id and day_key = rollup.day_key;
    else
      update public.review_statistics_daily set
        review_count = greatest(review_count + p_sign * rollup.review_count, 0),
        learning_count = greatest(learning_count + p_sign * rollup.learning_count, 0),
        relearning_count = greatest(relearning_count + p_sign * rollup.relearning_count, 0),
        young_count = greatest(young_count + p_sign * rollup.young_count, 0),
        mature_count = greatest(mature_count + p_sign * rollup.mature_count, 0),
        successful_count = greatest(successful_count + p_sign * rollup.successful_count, 0),
        timed_count = greatest(timed_count + p_sign * rollup.timed_count, 0),
        duration_ms = greatest(duration_ms + p_sign * rollup.duration_ms, 0),
        duration_learning_ms = greatest(duration_learning_ms + p_sign * rollup.duration_learning_ms, 0),
        duration_relearning_ms = greatest(duration_relearning_ms + p_sign * rollup.duration_relearning_ms, 0),
        duration_young_ms = greatest(duration_young_ms + p_sign * rollup.duration_young_ms, 0),
        duration_mature_ms = greatest(duration_mature_ms + p_sign * rollup.duration_mature_ms, 0),
        retention_young_count = greatest(retention_young_count + p_sign * rollup.retention_young_count, 0),
        retention_young_remembered = greatest(retention_young_remembered + p_sign * rollup.retention_young_remembered, 0),
        retention_mature_count = greatest(retention_mature_count + p_sign * rollup.retention_mature_count, 0),
        retention_mature_remembered = greatest(retention_mature_remembered + p_sign * rollup.retention_mature_remembered, 0),
        hourly_reviews = case when p_sign > 0 then private.jsonb_add_counts(hourly_reviews, rollup.hourly_reviews)
          else private.jsonb_add_counts(hourly_reviews, (select pg_catalog.jsonb_object_agg(key, -value::integer) from pg_catalog.jsonb_each_text(rollup.hourly_reviews))) end,
        hourly_successful = case when p_sign > 0 then private.jsonb_add_counts(hourly_successful, rollup.hourly_successful)
          else private.jsonb_add_counts(hourly_successful, (select pg_catalog.jsonb_object_agg(key, -value::integer) from pg_catalog.jsonb_each_text(rollup.hourly_successful))) end,
        rating_counts = case when p_sign > 0 then private.jsonb_add_counts(rating_counts, rollup.rating_counts)
          else private.jsonb_add_counts(rating_counts, (select pg_catalog.jsonb_object_agg(key, -value::integer) from pg_catalog.jsonb_each_text(rollup.rating_counts))) end
      where user_id = rollup.user_id and deck_id = rollup.deck_id and day_key = rollup.day_key;
    end if;

    delete from public.review_statistics_daily
    where user_id = rollup.user_id and deck_id = rollup.deck_id and day_key = rollup.day_key
      and review_count = 0 and retention_young_count = 0 and retention_mature_count = 0;
  end loop;
end
$function$
;

create or replace function private.refresh_card_history(p_user_id uuid, p_card_ids uuid[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update public.cards as card_row set
    first_reviewed_at = history.first_reviewed_at,
    last_again_at = history.last_again_at,
    last_hard_at = history.last_hard_at,
    last_good_at = history.last_good_at,
    last_easy_at = history.last_easy_at,
    last_rescheduled_at = history.last_rescheduled_at,
    last_buried_at = history.last_buried_at,
    last_unburied_at = history.last_unburied_at
  from (
    select requested.card_id,
      min(event_row.answered_at) filter (where event_row.rating <> 'manual') as first_reviewed_at,
      max(event_row.answered_at) filter (where event_row.rating = 'again') as last_again_at,
      max(event_row.answered_at) filter (where event_row.rating = 'hard') as last_hard_at,
      max(event_row.answered_at) filter (where event_row.rating = 'good') as last_good_at,
      max(event_row.answered_at) filter (where event_row.rating = 'easy') as last_easy_at,
      max(event_row.answered_at) filter (where event_row.rating = 'manual' and event_row.flags->>'kind' = 'manual_reschedule') as last_rescheduled_at,
      max(event_row.answered_at) filter (where event_row.rating = 'manual' and event_row.flags->>'kind' = 'manual_bury') as last_buried_at,
      max(event_row.answered_at) filter (where event_row.rating = 'manual' and event_row.flags->>'kind' = 'manual_unbury') as last_unburied_at
    from pg_catalog.unnest(p_card_ids) as requested(card_id)
    left join public.review_events as event_row on event_row.user_id = p_user_id and event_row.card_id = requested.card_id
    group by requested.card_id
  ) as history
  where card_row.user_id = p_user_id and card_row.id = history.card_id
    and (card_row.first_reviewed_at, card_row.last_again_at, card_row.last_hard_at, card_row.last_good_at,
      card_row.last_easy_at, card_row.last_rescheduled_at, card_row.last_buried_at, card_row.last_unburied_at)
    is distinct from (history.first_reviewed_at, history.last_again_at, history.last_hard_at, history.last_good_at,
      history.last_easy_at, history.last_rescheduled_at, history.last_buried_at, history.last_unburied_at)
$function$
;

create or replace function private.refresh_card_variant_columns(p_user_id uuid, p_card_ids uuid[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update public.cards as card_row set
    active_variant_count = summary.active_count,
    active_variant_id = summary.active_id,
    variant_revision = summary.revision_total,
    has_outdated_variants = summary.has_outdated
  from (
    select requested.card_id,
      count(*) filter (where candidate.deleted_at is null and candidate.is_active and candidate.quality_status = 'active')::integer as active_count,
      (pg_catalog.array_agg(candidate.id order by candidate.updated_at desc, candidate.id)
        filter (where candidate.deleted_at is null and candidate.is_active and candidate.quality_status = 'active'))[1] as active_id,
      coalesce(sum(candidate.revision), 0)::integer as revision_total,
      coalesce(bool_or(candidate.deleted_at is null and candidate.meta->>'outdated' = 'true'), false) as has_outdated
    from pg_catalog.unnest(p_card_ids) as requested(card_id)
    left join public.card_variants as candidate on candidate.user_id = p_user_id and candidate.card_id = requested.card_id
    group by requested.card_id
  ) as summary
  where card_row.user_id = p_user_id and card_row.id = summary.card_id
    and (card_row.active_variant_count, card_row.active_variant_id, card_row.variant_revision, card_row.has_outdated_variants)
      is distinct from (summary.active_count, summary.active_id, summary.revision_total, summary.has_outdated)
$function$
;

create or replace function public.delete_account_deck_tree(p_deck_id uuid, p_deleted_at timestamp with time zone DEFAULT now(), p_device_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  deleted_deck_ids uuid[] := '{}'::uuid[];
  affected_note_ids uuid[] := '{}'::uuid[];
  deleted_card_count integer := 0;
  deleted_note_count integer := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'Anmeldung erforderlich.' using errcode = '42501';
  end if;

  with recursive owned_decks as (
    select deck_row.id
    from public.decks as deck_row
    where deck_row.user_id = (select auth.uid()) and deck_row.id = p_deck_id and deck_row.deleted_at is null
    union all
    select child_row.id
    from public.decks as child_row
    join owned_decks as parent_row on child_row.parent_deck_id = parent_row.id
    where child_row.user_id = (select auth.uid()) and child_row.deleted_at is null
  )
  select coalesce(pg_catalog.array_agg(id order by id), '{}'::uuid[]) into deleted_deck_ids from owned_decks;

  if coalesce(pg_catalog.array_length(deleted_deck_ids, 1), 0) = 0 then
    return pg_catalog.jsonb_build_object('deletedDeckIds', '[]'::jsonb, 'deletedCardCount', 0, 'deletedNoteCount', 0);
  end if;

  select coalesce(pg_catalog.array_agg(distinct card_row.note_id), '{}'::uuid[]) into affected_note_ids
  from public.cards as card_row
  where card_row.user_id = (select auth.uid()) and card_row.deck_id = any(deleted_deck_ids) and card_row.deleted_at is null;

  update public.card_variants as variant_row
  set deleted_at = p_deleted_at, updated_at = p_deleted_at, updated_by_device_id = p_device_id, revision = variant_row.revision + 1
  from public.cards as card_row
  where variant_row.user_id = (select auth.uid())
    and card_row.user_id = variant_row.user_id and card_row.id = variant_row.card_id
    and card_row.deck_id = any(deleted_deck_ids) and variant_row.deleted_at is null;

  update public.cards as card_row
  set deleted_at = p_deleted_at, updated_at = p_deleted_at, updated_by_device_id = p_device_id, revision = card_row.revision + 1
  where card_row.user_id = (select auth.uid()) and card_row.deck_id = any(deleted_deck_ids) and card_row.deleted_at is null;
  get diagnostics deleted_card_count = row_count;

  update public.notes as note_row
  set deleted_at = p_deleted_at, updated_at = p_deleted_at, updated_by_device_id = p_device_id, revision = note_row.revision + 1
  where note_row.user_id = (select auth.uid())
    and note_row.id = any(affected_note_ids)
    and note_row.deleted_at is null
    and not exists (
      select 1 from public.cards as remaining
      where remaining.user_id = note_row.user_id and remaining.note_id = note_row.id and remaining.deleted_at is null
    );
  get diagnostics deleted_note_count = row_count;

  update public.decks as deck_row
  set deleted_at = p_deleted_at, updated_at = p_deleted_at, updated_by_device_id = p_device_id, revision = deck_row.revision + 1
  where deck_row.user_id = (select auth.uid()) and deck_row.id = any(deleted_deck_ids) and deck_row.deleted_at is null;

  return pg_catalog.jsonb_build_object(
    'deletedDeckIds', pg_catalog.to_jsonb(deleted_deck_ids),
    'deletedCardCount', deleted_card_count,
    'deletedNoteCount', deleted_note_count
  );
end
$function$
;

create or replace function public.get_account_bootstrap(p_cursor text DEFAULT ''::text, p_limit integer DEFAULT 200, p_max_bytes integer DEFAULT 204800)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with learning_context as materialized (
    select
      coalesce(profile_row.timezone, 'UTC') as time_zone,
      least(greatest(case
        when profile_row.scheduler_preferences->>'dayStartHour' ~ '^\d{1,2}$'
          then (profile_row.scheduler_preferences->>'dayStartHour')::integer
        else 0
      end, 0), 23) as day_start_hour
    from (select 1) as singleton
    left join public.profiles as profile_row on profile_row.id = (select auth.uid())
  ), learning_range as materialized (
    select time_zone, day_start_hour, day_key,
      (day_key::timestamp + pg_catalog.make_interval(hours => day_start_hour)) at time zone time_zone as starts_at,
      ((day_key + 1)::timestamp + pg_catalog.make_interval(hours => day_start_hour)) at time zone time_zone as ends_at
    from (
      select learning_context.*,
        ((now() at time zone time_zone) - pg_catalog.make_interval(hours => day_start_hour))::date as day_key
      from learning_context
    ) as dated
  ), deck_candidates as materialized (
    select
      deck_row.id,
      pg_catalog.jsonb_build_object(
        'deck', pg_catalog.to_jsonb(deck_row),
        'summary', pg_catalog.jsonb_build_object(
          'deckId', deck_row.id,
          'totalCount', coalesce(summary_row.total_count, 0),
          'newCount', coalesce(summary_row.new_count, 0),
          'learningCount', coalesce(summary_row.learning_count, 0),
          'matureCount', coalesce(summary_row.mature_count, 0),
          'suspendedCount', coalesce(summary_row.suspended_count, 0),
          'activeVariantCount', coalesce(summary_row.active_variant_count, 0),
          'syncChangeId', coalesce(summary_row.sync_change_id, 0),
          'updatedAt', summary_row.updated_at
        )
      ) as entry
    from public.decks as deck_row
    left join public.deck_study_summaries as summary_row
      on summary_row.user_id = deck_row.user_id and summary_row.deck_id = deck_row.id
    where deck_row.user_id = (select auth.uid())
      and deck_row.id > coalesce(nullif(p_cursor, '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
    order by deck_row.id
    limit least(greatest(p_limit, 1), 500) + 1
  ), ranked as materialized (
    select deck_candidates.*,
      pg_catalog.row_number() over (order by id) as position,
      pg_catalog.sum(pg_catalog.octet_length(entry::text)) over (order by id) as cumulative_bytes
    from deck_candidates
  ), page as materialized (
    select * from ranked
    where position <= least(greatest(p_limit, 1), 500)
      and (cumulative_bytes <= least(greatest(p_max_bytes, 65536), 204800) or position = 1)
    order by id
  ), today_events as materialized (
    select review_row.deck_id, review_row.card_id,
      bool_or(coalesce(review_row.before_state, 'new') = 'new' and review_row.flags->>'kind' is distinct from 'hit_review') as introduced,
      bool_or(review_row.flags->>'kind' is distinct from 'hit_review') as counted
    from public.review_events as review_row, learning_range
    where coalesce(p_cursor, '') = ''
      and review_row.user_id = (select auth.uid())
      and review_row.rating <> 'manual'
      and review_row.answered_at >= learning_range.starts_at
      and review_row.answered_at < learning_range.ends_at
    group by review_row.deck_id, review_row.card_id
  ), bury_modes as materialized (
    select answered_card.note_id,
      bool_or(answered_deck.deck_settings->>'buryNewSiblings' = 'true') as bury_new,
      bool_or(answered_deck.deck_settings->>'buryReviewSiblings' = 'true') as bury_review,
      bool_or(answered_deck.deck_settings->>'buryInterdayLearningSiblings' = 'true') as bury_interday
    from today_events
    join public.cards as answered_card
      on answered_card.user_id = (select auth.uid()) and answered_card.id = today_events.card_id
    join public.decks as answered_deck
      on answered_deck.user_id = answered_card.user_id and answered_deck.id = answered_card.deck_id
    group by answered_card.note_id
  ), manually_buried as materialized (
    select latest.card_id as id
    from (
      select distinct on (review_row.card_id) review_row.card_id, review_row.flags->>'kind' as kind
      from public.review_events as review_row, learning_range
      where coalesce(p_cursor, '') = ''
        and review_row.user_id = (select auth.uid())
        and review_row.rating = 'manual'
        and review_row.flags->>'kind' in ('manual_bury', 'manual_unbury')
        and review_row.answered_at >= learning_range.starts_at
        and review_row.answered_at < learning_range.ends_at
      order by review_row.card_id, review_row.answered_at desc, review_row.id desc
    ) as latest
    where latest.kind = 'manual_bury'
  ), buried as materialized (
    select sibling.id
    from bury_modes
    join public.cards as sibling
      on sibling.user_id = (select auth.uid()) and sibling.note_id = bury_modes.note_id
    where not exists (select 1 from today_events where today_events.card_id = sibling.id)
      and ((sibling.state = 'new' and bury_modes.bury_new)
        or (sibling.state = 'review' and bury_modes.bury_review)
        or (sibling.state in ('learning', 'relearning') and bury_modes.bury_interday))
    union
    select id from manually_buried
  ), available as materialized (
    select card_row.deck_id,
      count(*) filter (where card_row.state = 'new')::integer as new_count,
      count(*) filter (where card_row.state in ('learning', 'relearning'))::integer as learning_count,
      count(*) filter (where card_row.state = 'review')::integer as due_count
    from public.cards as card_row, learning_range
    where coalesce(p_cursor, '') = ''
      and card_row.user_id = (select auth.uid())
      and card_row.status = 'active'
      and card_row.deleted_at is null
      and card_row.due_at < learning_range.ends_at
      and not exists (select 1 from buried where buried.id = card_row.id)
    group by card_row.deck_id
  )
  select pg_catalog.jsonb_build_object(
    'profile', (
      select pg_catalog.to_jsonb(profile_row) from public.profiles as profile_row
      where profile_row.id = (select auth.uid()) limit 1
    ),
    'decks', coalesce((select pg_catalog.jsonb_agg(entry order by id) from page), '[]'::jsonb),
    'nextCursor', coalesce((select id::text from page order by id desc limit 1), coalesce(p_cursor, '')),
    'hasMore', (select count(*) from ranked) > (select count(*) from page),
    'confirmedEmpty', not exists (
      select 1 from public.decks as active_deck
      where active_deck.user_id = (select auth.uid()) and active_deck.deleted_at is null
    ),
    'conflictCount', (
      select count(*) from public.sync_conflicts as conflict_row
      where conflict_row.user_id = (select auth.uid()) and conflict_row.status in ('open', 'ignored')
    ),
    'serverCatalogCursor', greatest(
      coalesce((select max(sync_change_id) from public.decks where user_id = (select auth.uid())), 0),
      coalesce((select max(sync_change_id) from public.cards where user_id = (select auth.uid())), 0),
      coalesce((select max(sync_change_id) from public.notes where user_id = (select auth.uid())), 0),
      coalesce((select max(sync_change_id) from public.deck_study_summaries where user_id = (select auth.uid())), 0),
      coalesce((select max(sync_change_id) from public.note_type_sources where user_id = (select auth.uid())), 0)
    ),
    'studyOverview', case when coalesce(p_cursor, '') = '' then pg_catalog.jsonb_build_object(
      'contextKey', (select time_zone || ':' || day_start_hour::text from learning_range),
      'dayKey', (select day_key::text from learning_range),
      'introducedTodayByDeck', coalesce((
        select pg_catalog.jsonb_object_agg(deck_id, total order by deck_id)
        from (select deck_id, count(*)::integer as total from today_events where counted and introduced group by deck_id) as introduced
      ), '{}'::jsonb),
      'reviewedTodayByDeck', coalesce((
        select pg_catalog.jsonb_object_agg(deck_id, total order by deck_id)
        from (select deck_id, count(*)::integer as total from today_events where counted and not introduced group by deck_id) as reviewed
      ), '{}'::jsonb),
      'availableNewByDeck', coalesce((
        select pg_catalog.jsonb_object_agg(deck_id, new_count order by deck_id) from available where new_count > 0
      ), '{}'::jsonb),
      'availableLearningByDeck', coalesce((
        select pg_catalog.jsonb_object_agg(deck_id, learning_count order by deck_id) from available where learning_count > 0
      ), '{}'::jsonb),
      'dueByDeck', coalesce((
        select pg_catalog.jsonb_object_agg(deck_id, due_count order by deck_id) from available where due_count > 0
      ), '{}'::jsonb),
      'forecastByDay', '{}'::jsonb,
      'generatedAt', now()
    ) else null end
  );
$function$
;

create or replace function public.get_account_statistics(p_deck_ids uuid[] DEFAULT NULL::uuid[], p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_time_zone text DEFAULT 'UTC'::text, p_day_start_hour integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with active_variant_counts as materialized (
    select variant_row.card_id, count(*)::integer as variant_count
    from public.card_variants as variant_row
    where variant_row.user_id = (select auth.uid())
      and variant_row.deleted_at is null and variant_row.is_active and variant_row.quality_status = 'active'
    group by variant_row.card_id
  ), card_rows as not materialized (
    select card_row.id, card_row.deck_id, card_row.state, card_row.status, card_row.due_at,
      card_row.interval_days, card_row.difficulty, card_row.stability, card_row.last_reviewed_at, card_row.created_at,
      card_row.stability_fast,
      card_row.deleted_at is null as is_live,
      card_row.deleted_at is null and card_row.status = 'active' as is_current,
      card_row.maturity_band = 'mature' as is_mature
    from public.cards as card_row
    where card_row.user_id = (select auth.uid())
      and (p_deck_ids is null or card_row.deck_id = any(p_deck_ids))
  ), card_overview as materialized (
    select grouping(card_row.deck_id) = 0 as per_deck, card_row.deck_id,
      count(*) filter (where card_row.is_live)::integer as total,
      count(*) filter (where card_row.is_live and card_row.state = 'new')::integer as new_count,
      count(*) filter (where card_row.is_live and card_row.state in ('learning', 'relearning'))::integer as learning_count,
      count(*) filter (where card_row.is_live and card_row.is_mature)::integer as mature_count,
      count(*) filter (where card_row.is_live and card_row.status <> 'active')::integer as suspended_count,
      count(*) filter (where card_row.is_current and card_row.state <> 'new' and card_row.due_at < now())::integer as overdue_count,
      coalesce(sum(1 + coalesce(variant_count.variant_count, 0)) filter (where card_row.is_current), 0)::integer as active_variants,
      count(*) filter (where not card_row.is_live)::integer as deleted_items,
      sum(card_row.interval_days) filter (where card_row.is_current) as interval_total,
      count(*) filter (where card_row.is_current and card_row.interval_days > 0)::integer as interval_count,
      min(card_row.due_at) filter (where card_row.is_current) as next_due_at
    from card_rows as card_row
    left join active_variant_counts as variant_count on variant_count.card_id = card_row.id
    group by grouping sets ((), (card_row.deck_id))
  ), card_counts as materialized (
    select added_day, forecast_day, forecast_kind, interval_value, stability_value, difficulty_value,
      retrievability_value, count(*)::integer as card_count
    from (
      select
        case when (p_from is null or card_row.created_at >= p_from) and (p_to is null or card_row.created_at < p_to)
          then ((card_row.created_at at time zone p_time_zone) - pg_catalog.make_interval(hours => least(greatest(p_day_start_hour, 0), 23)))::date end as added_day,
        case when card_row.is_current and card_row.due_at >= now() and card_row.due_at < now() + interval '365 days'
          then ((card_row.due_at at time zone p_time_zone) - pg_catalog.make_interval(hours => least(greatest(p_day_start_hour, 0), 23)))::date end as forecast_day,
        case when card_row.state in ('new', 'learning') then 'learning'
          when card_row.state = 'relearning' then 'relearning'
          when card_row.is_mature then 'mature'
          else 'young' end as forecast_kind,
        case when card_row.is_current and card_row.interval_days > 0
          then floor(card_row.interval_days)::integer end as interval_value,
        case when card_row.is_current and card_row.state <> 'new' and card_row.stability > 0
          then floor(card_row.stability)::integer end as stability_value,
        case when card_row.is_current and card_row.state <> 'new' and card_row.difficulty > 0 and card_row.difficulty <= 10
          then greatest(0, floor((card_row.difficulty - 1) / 9 * 100))::integer end as difficulty_value,
        case when card_row.is_current and card_row.state <> 'new' and card_row.stability > 0 and card_row.last_reviewed_at is not null
          then floor(round(((curve.weight_fast * power(1 + curve.fast_scale * memory.elapsed_days, curve.fast_decay)
            + curve.weight_slow * power(1 + curve.slow_scale * memory.elapsed_days, -0.0801::double precision))
            / (curve.weight_fast + curve.weight_slow) * 0.99998 + 0.00001)::numeric, 4) * 100)::integer end as retrievability_value
      from card_rows as card_row
      -- FSRS-7 dual-trace curve with the default weights w23-w33 the client schedules with (ts-fsrs 6.0.0,
      -- `calculateRetrievability`): bounds, fractional elapsed days and the rounding to four decimals match it.
      cross join lateral (
        select
          least(greatest(card_row.stability::double precision, 0.0001), 36500) as stability,
          least(greatest(coalesce(nullif(card_row.stability_fast, 0), card_row.stability::double precision), 0.0001), 36500) as stability_fast,
          least(greatest(card_row.difficulty::double precision, 1), 10) as difficulty,
          greatest(0, extract(epoch from (now() - card_row.last_reviewed_at))::double precision / 86400) as elapsed_days
      ) as memory
      cross join lateral (
        select -least(greatest(0.1567 * power(memory.stability_fast, 0.3048 - 0.3), 0.01), 0.95) as fast_decay
      ) as fast
      cross join lateral (
        select
          fast.fast_decay,
          (exp(least(ln(0.2421::double precision) / fast.fast_decay, 60)) - 1) / memory.stability_fast as fast_scale,
          (power(0.9464::double precision, 1 / -0.0801::double precision) - 1) * exp((memory.difficulty - 5) * (0.5333 - 0.3))
            / memory.stability as slow_scale,
          0.1433::double precision as weight_fast,
          0.7145 * power(memory.stability, 0.5667) * exp((memory.difficulty - 5) * (0.3734 - 0.5)) as weight_slow
      ) as curve
    ) as card_key
    group by grouping sets ((added_day), (forecast_day, forecast_kind), (interval_value), (stability_value),
      (difficulty_value), (retrievability_value))
  ), card_totals as materialized (
    select total, new_count, learning_count, mature_count, suspended_count, overdue_count, active_variants, deleted_items
    from card_overview where not per_deck
  ), statistics_bounds as materialized (
    select
      case when p_from is null then null else ((p_from at time zone p_time_zone)
        - pg_catalog.make_interval(hours => least(greatest(p_day_start_hour, 0), 23)))::date end as from_day,
      case when p_to is null then null else ((p_to at time zone p_time_zone)
        - pg_catalog.make_interval(hours => least(greatest(p_day_start_hour, 0), 23)))::date end as to_day
  ), scoped_rollups as materialized (
    select rollup_row.*
    from public.review_statistics_daily as rollup_row, statistics_bounds
    where rollup_row.user_id = (select auth.uid())
      and (p_deck_ids is null or rollup_row.deck_id = any(p_deck_ids))
      and (statistics_bounds.to_day is null or rollup_row.day_key < statistics_bounds.to_day)
  ), categorized_rollups as materialized (
    select rollup_row.*
    from scoped_rollups as rollup_row, statistics_bounds
    where statistics_bounds.from_day is null or rollup_row.day_key >= statistics_bounds.from_day
  ), daily as materialized (
    select
      day_key::text,
      sum(review_count)::integer as total,
      sum(learning_count)::integer as learning,
      sum(relearning_count)::integer as relearning,
      sum(young_count)::integer as young,
      sum(mature_count)::integer as mature,
      sum(successful_count)::integer as successful,
      sum(timed_count)::integer as timed_count,
      sum(duration_ms)::bigint as duration_ms,
      sum(duration_learning_ms)::bigint as duration_learning_ms,
      sum(duration_relearning_ms)::bigint as duration_relearning_ms,
      sum(duration_young_ms)::bigint as duration_young_ms,
      sum(duration_mature_ms)::bigint as duration_mature_ms
    from categorized_rollups
    group by day_key
  ), heatmap_daily as materialized (
    select day_key::text, sum(review_count)::integer as review_count
    from scoped_rollups group by day_key
  ), hourly as materialized (
    select hour_entry.key::integer as local_hour,
      sum(hour_entry.value::integer)::integer as reviews,
      sum(coalesce((rollup_row.hourly_successful ->> hour_entry.key)::integer, 0))::integer as successful
    from categorized_rollups as rollup_row
    cross join lateral pg_catalog.jsonb_each_text(rollup_row.hourly_reviews) as hour_entry
    group by hour_entry.key
  ), rating_counts as materialized (
    select pg_catalog.split_part(rating_entry.key, ':', 1) as category,
      pg_catalog.split_part(rating_entry.key, ':', 2) as rating,
      sum(rating_entry.value::integer)::integer as rating_count
    from categorized_rollups as rollup_row
    cross join lateral pg_catalog.jsonb_each_text(rollup_row.rating_counts) as rating_entry
    group by rating_entry.key
  ), deck_reviews as materialized (
    select deck_id, sum(review_count)::integer as reviews,
      sum(successful_count)::integer as successful,
      sum(coalesce((rating_counts ->> 'learning:again')::integer, 0)
        + coalesce((rating_counts ->> 'relearning:again')::integer, 0)
        + coalesce((rating_counts ->> 'young:again')::integer, 0)
        + coalesce((rating_counts ->> 'mature:again')::integer, 0))::integer as again
    from categorized_rollups group by deck_id
  ), added_cards_daily as materialized (
    select added_day::text as day_key, card_count
    from card_counts where added_day is not null
  ), forecast_daily as materialized (
    select forecast_day::text as day_key,
      coalesce(sum(card_count) filter (where forecast_kind = 'learning'), 0)::integer as learning,
      coalesce(sum(card_count) filter (where forecast_kind = 'relearning'), 0)::integer as relearning,
      coalesce(sum(card_count) filter (where forecast_kind = 'young'), 0)::integer as young,
      coalesce(sum(card_count) filter (where forecast_kind = 'mature'), 0)::integer as mature,
      sum(card_count)::integer as total
    from card_counts where forecast_day is not null
    group by forecast_day
  ), retention_periods as materialized (
    select * from statistics_bounds, lateral (values
      ('selected'::text, from_day, to_day),
      ('previous'::text, case when from_day is not null and to_day is not null then from_day - (to_day - from_day) else null end, from_day),
      ('all'::text, null::date, to_day)
    ) as period(key, starts_on, ends_before)
  ), retention_rows as materialized (
    select period.key,
      coalesce(sum(review.retention_young_remembered), 0)::integer as young_remembered,
      coalesce(sum(review.retention_young_count), 0)::integer as young_total,
      coalesce(sum(review.retention_mature_remembered), 0)::integer as mature_remembered,
      coalesce(sum(review.retention_mature_count), 0)::integer as mature_total
    from retention_periods as period
    left join scoped_rollups as review
      on (period.starts_on is null or review.day_key >= period.starts_on)
      and (period.ends_before is null or review.day_key < period.ends_before)
      and (period.key <> 'previous' or period.ends_before is not null)
    group by period.key
  ), deck_retention as materialized (
    select deck_id,
      sum(retention_young_remembered + retention_mature_remembered)::integer as remembered,
      sum(retention_young_count + retention_mature_count)::integer as retention_total
    from categorized_rollups
    group by deck_id
  ), deck_state as materialized (
    select deck_id, interval_total, interval_count, next_due_at
    from card_overview where per_deck
  ), deck_aggregates as materialized (
    select deck_row.id as deck_id,
      coalesce(deck_reviews.reviews, 0) as reviews,
      coalesce(deck_reviews.successful, 0) as successful,
      coalesce(deck_reviews.again, 0) as again,
      coalesce(deck_retention.remembered, 0) as remembered,
      coalesce(deck_retention.retention_total, 0) as retention_total,
      coalesce(deck_state.interval_total, 0) as interval_total,
      coalesce(deck_state.interval_count, 0) as interval_count,
      deck_state.next_due_at
    from public.decks as deck_row
    left join deck_reviews on deck_reviews.deck_id = deck_row.id
    left join deck_retention on deck_retention.deck_id = deck_row.id
    left join deck_state on deck_state.deck_id = deck_row.id
    where deck_row.user_id = (select auth.uid())
      and deck_row.deleted_at is null
      and (p_deck_ids is null or deck_row.id = any(p_deck_ids))
  ), interval_statistics as materialized (
    select round(avg(interval_days)::numeric, 1) as average_days,
      percentile_cont(0.5) within group (order by interval_days) as median_days,
      percentile_cont(0.95) within group (order by interval_days) as percentile_95_days,
      round(sum(1 / greatest(interval_days, 1))::numeric, 1) as daily_workload
    from card_rows where is_current and interval_days > 0
  )
  select pg_catalog.jsonb_build_object(
    'cards', pg_catalog.jsonb_build_object(
      'total', (select total from card_totals),
      'new', (select new_count from card_totals),
      'learning', (select learning_count from card_totals),
      'mature', (select mature_count from card_totals),
      'suspended', (select suspended_count from card_totals)
    ),
    'reviewsByDay', coalesce((
      select pg_catalog.jsonb_object_agg(day_key, pg_catalog.jsonb_build_object(
        'total', total, 'learning', learning, 'relearning', relearning, 'young', young, 'mature', mature,
        'successful', successful, 'timedCount', timed_count, 'durationMs', coalesce(duration_ms, 0),
        'durationLearningMs', coalesce(duration_learning_ms, 0), 'durationRelearningMs', coalesce(duration_relearning_ms, 0),
        'durationYoungMs', coalesce(duration_young_ms, 0), 'durationMatureMs', coalesce(duration_mature_ms, 0)
      ) order by day_key) from daily
    ), '{}'::jsonb),
    'heatmapByDay', coalesce((select pg_catalog.jsonb_object_agg(day_key, review_count order by day_key) from heatmap_daily), '{}'::jsonb),
    'addedCardsByDay', coalesce((select pg_catalog.jsonb_object_agg(day_key, card_count order by day_key) from added_cards_daily), '{}'::jsonb),
    'forecastByDay', coalesce((select pg_catalog.jsonb_object_agg(day_key, pg_catalog.jsonb_build_object(
      'learning', learning, 'relearning', relearning, 'young', young, 'mature', mature, 'total', total
    ) order by day_key) from forecast_daily), '{}'::jsonb),
    'overdue', (select overdue_count from card_totals),
    'dueTomorrow', coalesce((select sum(total) from forecast_daily where day_key = (
      (((now() at time zone p_time_zone) - pg_catalog.make_interval(hours => least(greatest(p_day_start_hour, 0), 23)))::date + 1)::text
    )), 0),
    'dailyWorkload', coalesce((select daily_workload from interval_statistics), 0),
    'status', pg_catalog.jsonb_build_object(
      'activeVariants', (select active_variants from card_totals),
      'deletedItems', (select deleted_items from card_totals)
    ),
    'intervals', pg_catalog.jsonb_build_object(
      'histogram', coalesce((select pg_catalog.jsonb_object_agg(interval_value::text, card_count order by interval_value)
        from card_counts where interval_value is not null), '{}'::jsonb),
      'averageDays', coalesce((select average_days from interval_statistics), 0),
      'medianDays', coalesce((select median_days from interval_statistics), 0),
      'percentile95Days', coalesce((select percentile_95_days from interval_statistics), 0)
    ),
    'fsrs', pg_catalog.jsonb_build_object(
      'difficulty', coalesce((select pg_catalog.jsonb_object_agg(difficulty_value::text, card_count order by difficulty_value)
        from card_counts where difficulty_value is not null), '{}'::jsonb),
      'stability', coalesce((select pg_catalog.jsonb_object_agg(stability_value::text, card_count order by stability_value)
        from card_counts where stability_value is not null), '{}'::jsonb),
      'retrievability', coalesce((select pg_catalog.jsonb_object_agg(retrievability_value::text, card_count order by retrievability_value)
        from card_counts where retrievability_value is not null), '{}'::jsonb)
    ),
    'retention', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'key', key, 'youngRemembered', young_remembered, 'youngTotal', young_total,
      'matureRemembered', mature_remembered, 'matureTotal', mature_total
    ) order by case key when 'selected' then 1 when 'previous' then 2 else 3 end) from retention_rows), '[]'::jsonb),
    'hourly', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'hour', local_hour, 'reviews', reviews, 'successful', successful
    ) order by local_hour) from hourly), '[]'::jsonb),
    'ratings', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'category', category, 'rating', rating, 'count', rating_count
    ) order by category, rating) from rating_counts), '[]'::jsonb),
    'deckReviews', coalesce((select pg_catalog.jsonb_object_agg(deck_id, pg_catalog.jsonb_build_object(
      'reviews', reviews, 'successful', successful, 'again', again,
      'remembered', remembered, 'retentionTotal', retention_total,
      'intervalTotal', interval_total, 'intervalCount', interval_count, 'nextDueAt', next_due_at
    ) order by deck_id) from deck_aggregates), '{}'::jsonb),
    'generatedAt', now()
  );
$function$
;

create or replace function public.get_deck_offline_manifest(p_deck_id uuid, p_cursor text DEFAULT ''::text, p_limit integer DEFAULT 50, p_include_total boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with candidates as materialized (
    select card_row.user_id, card_row.id, card_row.note_id, card_row.revision, card_row.study_revision, card_row.variant_revision, card_row.updated_at
    from public.cards as card_row
    where card_row.user_id = (select auth.uid()) and card_row.deck_id = p_deck_id
      and card_row.deleted_at is null and card_row.id > coalesce(nullif(p_cursor, '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
    order by card_row.id
    limit least(greatest(p_limit, 1), 50) + 1
  ), page as materialized (
    select * from candidates order by id limit least(greatest(p_limit, 1), 50)
  )
  select pg_catalog.jsonb_build_object(
    'cards', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', page.id,
        'bodyRevision', page.revision,
        'studyRevision', page.study_revision,
        'dependencyRevision', note_row.revision + page.variant_revision,
        'bodyBytes', coalesce((
          select pg_catalog.octet_length(pg_catalog.to_jsonb(card_row)::text)
            + pg_catalog.octet_length(pg_catalog.to_jsonb(note_row)::text)
            + coalesce((
              select sum(pg_catalog.octet_length(pg_catalog.to_jsonb(variant_row)::text))
              from public.card_variants as variant_row
              where variant_row.user_id = card_row.user_id and variant_row.card_id = card_row.id
            ), 0)
          from public.cards as card_row
          where card_row.user_id = page.user_id and card_row.id = page.id
        ), 0),
        'updatedAt', greatest(page.updated_at, note_row.updated_at)
      ) order by page.id)
      from page
      join public.notes as note_row on note_row.user_id = page.user_id and note_row.id = page.note_id
    ), '[]'::jsonb),
    'media', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'sha1', media_row.sha1, 'size', media_row.size, 'mimeType', media_row.mime_type,
        'originalName', media_row.original_name, 'storagePath', media_row.storage_path,
        'createdAt', media_row.created_at
      ) order by media_row.sha1)
      from public.media_files as media_row
      where media_row.user_id = (select auth.uid())
        and media_row.sha1 in (
          select link_row.sha1 from public.note_media as link_row
          where link_row.user_id = (select auth.uid()) and link_row.note_id in (select note_id from page)
        )
    ), '[]'::jsonb),
    'nextCursor', coalesce((select id::text from page order by id desc limit 1), coalesce(p_cursor, '')),
    'hasMore', (select count(*) from candidates) > (select count(*) from page),
    'totalCount', case when p_include_total then (
      select count(*) from public.cards as total_row
      where total_row.user_id = (select auth.uid()) and total_row.deck_id = p_deck_id and total_row.deleted_at is null
    ) else null end
  );
$function$
;

create or replace function public.hydrate_account_cards(p_card_ids uuid[], p_note_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if coalesce(pg_catalog.array_length(p_card_ids, 1), 0) > 50 or coalesce(pg_catalog.array_length(p_note_ids, 1), 0) > 50 then
    raise exception 'Höchstens 50 Karten oder Inhalte können gleichzeitig geladen werden.' using errcode = '22023';
  end if;
  return (
    with selected_cards as materialized (
      select card_row.*
      from public.cards as card_row
      where card_row.user_id = (select auth.uid())
        and (card_row.id = any(coalesce(p_card_ids, '{}'::uuid[])) or card_row.note_id = any(coalesce(p_note_ids, '{}'::uuid[])))
    )
    select pg_catalog.jsonb_build_object(
      'cards', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(card_row) order by card_row.id) from selected_cards as card_row), '[]'::jsonb),
      'variants', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(variant_row) order by variant_row.card_id, variant_row.id)
        from public.card_variants as variant_row
        where variant_row.user_id = (select auth.uid()) and variant_row.card_id in (select id from selected_cards)
      ), '[]'::jsonb),
      'notes', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(note_row) order by note_row.id)
        from public.notes as note_row
        where note_row.user_id = (select auth.uid())
          and (note_row.id in (select note_id from selected_cards) or note_row.id = any(coalesce(p_note_ids, '{}'::uuid[])))
      ), '[]'::jsonb)
    )
  );
end
$function$
;

create or replace function public.list_account_card_catalog(p_deck_id uuid, p_query text DEFAULT ''::text, p_sort_field text DEFAULT 'sortField'::text, p_sort_direction text DEFAULT 'asc'::text, p_cursor jsonb DEFAULT NULL::jsonb, p_limit integer DEFAULT 50, p_include_total boolean DEFAULT false, p_terms jsonb DEFAULT '[]'::jsonb, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  current_user_id uuid := auth.uid();
  query_text text := lower(trim(coalesce(p_query, '')));
  query_pattern text;
  page_limit integer := least(greatest(p_limit, 1), 50);
  sort_expression text;
  cursor_expression text;
  cursor_output_expression text;
  sort_direction text;
  cursor_operator text;
  search_condition text := '';
  terms jsonb := coalesce(p_terms, '[]'::jsonb);
  total_count bigint := null;
  response jsonb;
  deck_scope uuid[];
  scope_position bigint;
begin
  if current_user_id is null then
    raise exception 'Anmeldung erforderlich.' using errcode = '42501';
  end if;

  case p_sort_field
    when 'sortField' then
      sort_expression := 'catalog_row.sort_text';
      cursor_expression := 'coalesce($4->>''sortValue'', '''')';
      cursor_output_expression := 'catalog_row.sort_text';
    when 'nextStudyDate' then
      sort_expression := 'coalesce(catalog_row.due_at, ''infinity''::timestamptz)';
      cursor_expression := 'coalesce(nullif($4->>''sortValue'', '''')::timestamptz, ''infinity''::timestamptz)';
      cursor_output_expression := 'case when catalog_row.due_at is null then ''infinity'' else pg_catalog.to_char(catalog_row.due_at at time zone ''UTC'', ''YYYY-MM-DD"T"HH24:MI:SS.US'') || ''Z'' end';
    when 'variants' then
      sort_expression := 'catalog_row.has_active_variants';
      cursor_expression := 'coalesce(($4->>''sortValue'')::boolean, false)';
      cursor_output_expression := 'catalog_row.has_active_variants::text';
    else
      raise exception 'Unbekannte Katalogsortierung.' using errcode = '22023';
  end case;

  if p_sort_direction = 'desc' then
    sort_direction := 'desc';
    cursor_operator := '<';
  elsif p_sort_direction = 'asc' then
    sort_direction := 'asc';
    cursor_operator := '>';
  else
    raise exception 'Unbekannte Sortierrichtung.' using errcode = '22023';
  end if;

  if query_text <> '' then
    query_pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(query_text, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    search_condition := 'and catalog_row.note_id in (select note_row.id from public.notes as note_row where note_row.user_id = $1 and note_row.search_text like $3)';
  end if;
  -- The first plain deck term of the top level filters by index instead of row by row.
  select scope.position into scope_position
  from pg_catalog.jsonb_array_elements(terms) with ordinality as scope(term, position)
  where scope.term->>'kind' = 'deck' and not coalesce((scope.term->>'negated')::boolean, false)
  order by scope.position
  limit 1;
  if scope_position is not null then
    select pg_catalog.array_agg(scope_id::uuid) into deck_scope
    from pg_catalog.jsonb_array_elements_text(terms->(scope_position::integer - 1)->'ids') as scope_id
    where scope_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    deck_scope := coalesce(deck_scope, '{}'::uuid[]);
    terms := terms - (scope_position::integer - 1);
  end if;
  if pg_catalog.jsonb_array_length(terms) > 0 then
    search_condition := search_condition || $terms$
        and (
          select coalesce(pg_catalog.bool_and((
            select coalesce(pg_catalog.bool_or(
              case leaf->>'kind'
                when 'flag' then catalog_row.anki_flag = (leaf->>'value')::smallint
                when 'tag' then exists (
                  select 1 from pg_catalog.jsonb_array_elements_text(catalog_row.tags) as tag
                  where pg_catalog.lower(tag) = leaf->>'value' or pg_catalog.starts_with(pg_catalog.lower(tag), (leaf->>'value') || '::')
                )
                when 'tag-none' then pg_catalog.jsonb_array_length(catalog_row.tags) = 0
                when 'leech' then catalog_row.leeched
                when 'marked' then catalog_row.marked
                when 'suspended' then not catalog_row.reviewable
                when 'state' then case leaf->>'value'
                  when 'learn' then catalog_row.schedule_state in ('learning', 'relearning')
                  else catalog_row.schedule_state = leaf->>'value'
                end
                when 'maturity' then catalog_row.maturity_band = leaf->>'value'
                when 'variant' then catalog_row.has_active_variants
                when 'deck' then catalog_row.deck_id::text in (select pg_catalog.jsonb_array_elements_text(leaf->'ids'))
                when 'due' then catalog_row.schedule_state <> 'new' and catalog_row.due_at is not null
                  and (not coalesce((leaf->>'reviewableOnly')::boolean, false) or catalog_row.reviewable)
                  and (leaf->>'from' is null or catalog_row.due_at >= (leaf->>'from')::timestamptz)
                  and (leaf->>'to' is null or catalog_row.due_at < (leaf->>'to')::timestamptz)
                when 'since' then coalesce(case leaf->>'field'
                    when 'added' then catalog_row.created_at
                    when 'edited' then catalog_row.edited_at
                    when 'introduced' then catalog_row.first_reviewed_at
                  when 'rescheduled' then catalog_row.last_rescheduled_at
                    when 'rated' then case leaf->>'rating'
                      when 'again' then catalog_row.last_again_at
                      when 'hard' then catalog_row.last_hard_at
                      when 'good' then catalog_row.last_good_at
                      when 'easy' then catalog_row.last_easy_at
                      else greatest(catalog_row.last_again_at, catalog_row.last_hard_at, catalog_row.last_good_at, catalog_row.last_easy_at)
                    end
                  end >= (leaf->>'from')::timestamptz, false)
                when 'prop' then coalesce((
                    select case leaf->>'operator'
                      when '<' then compared.value < compared.target
                      when '<=' then compared.value <= compared.target
                      when '=' then compared.value = compared.target
                      when '!=' then compared.value <> compared.target
                      when '>=' then compared.value >= compared.target
                      when '>' then compared.value > compared.target
                    end
                    from (select case leaf->>'field'
                        when 'ivl' then case when catalog_row.schedule_state <> 'new' then catalog_row.interval_days end
                        when 'd' then case when catalog_row.schedule_state <> 'new' then catalog_row.difficulty end
                        when 's' then case when catalog_row.schedule_state <> 'new' then catalog_row.durability_days end
                        when 'reps' then catalog_row.reps::double precision
                        when 'lapses' then catalog_row.lapses::double precision
                      end as value, (leaf->>'value')::double precision as target) as compared
                  ), false)
                when 'form' then catalog_row.content_kind = leaf->>'value'
                when 'outdated' then catalog_row.has_outdated_variants
                when 'unrephrasable' then catalog_row.variant_refused
                when 'card' then coalesce(catalog_row.prompt_ordinal = (leaf->>'value')::integer, false)
                when 'buried' then coalesce(catalog_row.last_buried_at >= (leaf->>'from')::timestamptz
                  and (catalog_row.last_unburied_at is null or catalog_row.last_unburied_at < catalog_row.last_buried_at), false)
                when 'notetype' then coalesce(catalog_row.note_type_id::text in (select pg_catalog.jsonb_array_elements_text(leaf->'ids')), false)
                when 'field' then exists (
                  select 1 from pg_catalog.jsonb_array_elements(catalog_row.search_fields) as field_entry
                  where field_entry->>'n' = leaf->>'name' and pg_catalog.strpos(coalesce(field_entry->>'t', pg_catalog.substr(catalog_row.search_text,
                    (field_entry->>'s')::integer + 1, (field_entry->>'l')::integer)), leaf->>'value') > 0
                )
                when 'text' then pg_catalog.strpos(catalog_row.search_text, leaf->>'value') > 0
                else false
              end is distinct from coalesce((leaf->>'negated')::boolean, false)
            ), false)
            from pg_catalog.jsonb_array_elements(case when term->>'kind' = 'any' then term->'terms' else pg_catalog.jsonb_build_array(term) end) as leaf
          )), true)
          from pg_catalog.jsonb_array_elements($7) as term
        )$terms$;
  end if;

  if p_include_total then
    execute pg_catalog.format($count$
      select count(*) from (
        select card_row.user_id, card_row.id, card_row.deck_id, card_row.note_id,
          pg_catalog.left(note_row.sort_text, 240) as front_preview,
          pg_catalog.left(pg_catalog.lower(note_row.sort_text), 128) as sort_text,
          card_row.due_at, card_row.state as schedule_state, card_row.maturity_band,
          card_row.deleted_at is null and card_row.status = 'active' as reviewable, note_row.marked, card_row.anki_flag,
          card_row.leeched_at is not null as leeched,
          case when pg_catalog.jsonb_typeof(note_row.content->'tags') = 'array' then note_row.content->'tags' else '[]'::jsonb end as tags,
          card_row.active_variant_count > 0 as has_active_variants, card_row.active_variant_count, card_row.active_variant_id,
          card_row.revision as body_revision, card_row.study_revision,
          note_row.revision + card_row.variant_revision as dependency_revision,
          card_row.sync_change_id, card_row.deleted_at, card_row.created_at,
          greatest(card_row.updated_at, note_row.updated_at) as updated_at, note_row.updated_at as edited_at,
          coalesce(nullif(note_row.content->'interaction'->>'kind', ''), 'reveal') as content_kind,
          card_row.interval_days, card_row.difficulty, card_row.reps, card_row.lapses, card_row.durability_days,
          card_row.first_reviewed_at, card_row.last_again_at, card_row.last_hard_at, card_row.last_good_at,
          card_row.last_easy_at, card_row.last_rescheduled_at, card_row.last_buried_at, card_row.last_unburied_at,
          note_row.note_type_source_id as note_type_id, card_row.has_outdated_variants,
          case
            when card_row.prompt_key in ('forward', 'choice') then 1
            when card_row.prompt_key = 'reverse' then 2
            when card_row.prompt_key ~ '^anki-[0-9]{1,6}$' then pg_catalog.substr(card_row.prompt_key, 6)::integer + 1
            when card_row.prompt_key ~ '^(cloze|io):[0-9]{1,6}$' then pg_catalog.split_part(card_row.prompt_key, ':', 2)::integer
          end as prompt_ordinal,
          coalesce(card_row.variant_refusal->>'state' is not null
            and card_row.variant_refusal->>'contentRevision' = note_row.content_revision::text, false) as variant_refused,
          note_row.revision as note_revision, note_row.content_revision as note_content_revision, card_row.variant_revision,
          case when card_row.variant_refusal->>'state' is not null then card_row.variant_refusal->>'contentRevision' end as variant_refusal_revision,
          note_row.search_text, note_row.search_fields
        from public.cards as card_row
        join public.notes as note_row on note_row.user_id = card_row.user_id and note_row.id = card_row.note_id
      ) as catalog_row
      where catalog_row.user_id = $1 and ($2 is null or catalog_row.deck_id = $2) and ($9 is null or catalog_row.deck_id = any($9))
        and catalog_row.deleted_at is null %s
    $count$, search_condition)
    into total_count
    using current_user_id, p_deck_id, query_pattern, null::jsonb, null::integer, null::bigint, terms, null::integer, deck_scope;
  end if;

  execute pg_catalog.format($query$
    with page_candidates as materialized (
      select catalog_row.*, %3$s as sort_value
      from (
        select card_row.user_id, card_row.id, card_row.deck_id, card_row.note_id,
          pg_catalog.left(note_row.sort_text, 240) as front_preview,
          pg_catalog.left(pg_catalog.lower(note_row.sort_text), 128) as sort_text,
          card_row.due_at, card_row.state as schedule_state, card_row.maturity_band,
          card_row.deleted_at is null and card_row.status = 'active' as reviewable, note_row.marked, card_row.anki_flag,
          card_row.leeched_at is not null as leeched,
          case when pg_catalog.jsonb_typeof(note_row.content->'tags') = 'array' then note_row.content->'tags' else '[]'::jsonb end as tags,
          card_row.active_variant_count > 0 as has_active_variants, card_row.active_variant_count, card_row.active_variant_id,
          card_row.revision as body_revision, card_row.study_revision,
          note_row.revision + card_row.variant_revision as dependency_revision,
          card_row.sync_change_id, card_row.deleted_at, card_row.created_at,
          greatest(card_row.updated_at, note_row.updated_at) as updated_at, note_row.updated_at as edited_at,
          coalesce(nullif(note_row.content->'interaction'->>'kind', ''), 'reveal') as content_kind,
          card_row.interval_days, card_row.difficulty, card_row.reps, card_row.lapses, card_row.durability_days,
          card_row.first_reviewed_at, card_row.last_again_at, card_row.last_hard_at, card_row.last_good_at,
          card_row.last_easy_at, card_row.last_rescheduled_at, card_row.last_buried_at, card_row.last_unburied_at,
          note_row.note_type_source_id as note_type_id, card_row.has_outdated_variants,
          case
            when card_row.prompt_key in ('forward', 'choice') then 1
            when card_row.prompt_key = 'reverse' then 2
            when card_row.prompt_key ~ '^anki-[0-9]{1,6}$' then pg_catalog.substr(card_row.prompt_key, 6)::integer + 1
            when card_row.prompt_key ~ '^(cloze|io):[0-9]{1,6}$' then pg_catalog.split_part(card_row.prompt_key, ':', 2)::integer
          end as prompt_ordinal,
          coalesce(card_row.variant_refusal->>'state' is not null
            and card_row.variant_refusal->>'contentRevision' = note_row.content_revision::text, false) as variant_refused,
          note_row.revision as note_revision, note_row.content_revision as note_content_revision, card_row.variant_revision,
          case when card_row.variant_refusal->>'state' is not null then card_row.variant_refusal->>'contentRevision' end as variant_refusal_revision,
          note_row.search_text, note_row.search_fields
        from public.cards as card_row
        join public.notes as note_row on note_row.user_id = card_row.user_id and note_row.id = card_row.note_id
      ) as catalog_row
      where catalog_row.user_id = $1
        and ($2 is null or catalog_row.deck_id = $2)
        and ($9 is null or catalog_row.deck_id = any($9))
        and catalog_row.deleted_at is null
        %6$s
        and ($4 is null or (%1$s, catalog_row.id) %2$s (%4$s, coalesce(nullif($4->>'id', '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid)))
      order by %1$s %5$s, catalog_row.id %5$s
      limit $5 + 1
      offset case when $4 is null then $8 else 0 end
    ), page as materialized (
      select page_candidates.*,
        pg_catalog.row_number() over (order by sort_value %5$s, id %5$s) as page_position
      from page_candidates
      order by sort_value %5$s, id %5$s
      limit $5
    )
    select pg_catalog.jsonb_build_object(
      'items', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(page) - 'sort_value' - 'page_position' - 'user_id' - 'search_text' - 'search_fields' order by page_position)
        from page
      ), '[]'::jsonb),
      'totalCount', $6,
      'hasMore', (select count(*) from page_candidates) > (select count(*) from page),
      'nextCursor', (
        select pg_catalog.jsonb_build_object('sortValue', sort_value, 'id', id)
        from page order by page_position desc limit 1
      )
    )
  $query$, sort_expression, cursor_operator, cursor_output_expression, cursor_expression, sort_direction, search_condition)
  into response
  using current_user_id, p_deck_id, query_pattern, p_cursor, page_limit, total_count, terms, greatest(coalesce(p_offset, 0), 0), deck_scope;

  return response;
end
$function$
;

create or replace function public.list_account_card_study_states(p_deck_ids uuid[], p_after_card_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 2000)
 RETURNS TABLE(card_id uuid, deck_id uuid, note_id uuid, status text, state text, due_at timestamp with time zone, stability double precision, difficulty double precision, reps integer, lapses integer, interval_days double precision, learning_step_index integer, last_reviewed_at timestamp with time zone, last_rating text, study_revision integer, active_variant_count integer, created_at timestamp with time zone, stability_fast double precision)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception 'Anmeldung erforderlich.' using errcode = '42501';
  end if;
  if coalesce(pg_catalog.array_length(p_deck_ids, 1), 0) > 5000 then
    raise exception 'Höchstens 5000 Stapel können gleichzeitig geladen werden.' using errcode = '22023';
  end if;

  return query
    select card_row.id, card_row.deck_id, card_row.note_id, card_row.status, card_row.state, card_row.due_at,
      card_row.stability, card_row.difficulty, card_row.reps, card_row.lapses, card_row.interval_days,
      card_row.learning_step_index, card_row.last_reviewed_at, card_row.last_rating, card_row.study_revision,
      card_row.active_variant_count, card_row.created_at, card_row.stability_fast
    from public.cards as card_row
    where card_row.user_id = current_user_id
      and card_row.deck_id = any(p_deck_ids)
      and card_row.deleted_at is null
      and (p_after_card_id is null or card_row.id > p_after_card_id)
    order by card_row.id
    limit least(greatest(coalesce(p_limit, 2000), 1), 5000);
end
$function$
;

create or replace function public.list_retranslation_candidates(p_current_versions jsonb, p_cursor text DEFAULT ''::text, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with candidates as materialized (
    select note_row.*
    from public.notes as note_row
    where note_row.user_id = (select auth.uid())
      and note_row.source = 'anki-apkg'
      and note_row.deleted_at is null
      and note_row.translator_id is not null
      and note_row.content_revision = note_row.imported_content_revision
      and p_current_versions ? note_row.translator_id
      and note_row.translator_version < (p_current_versions->>note_row.translator_id)::integer
      and note_row.id > coalesce(nullif(p_cursor, '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
    order by note_row.id
    limit least(greatest(p_limit, 1), 200) + 1
  ), page as materialized (
    select * from candidates order by id limit least(greatest(p_limit, 1), 200)
  )
  select pg_catalog.jsonb_build_object(
    'notes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(page) order by page.id) from page), '[]'::jsonb),
    'noteSources', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(source_row) order by source_row.id)
      from public.note_sources as source_row
      where source_row.user_id = (select auth.uid()) and source_row.id in (select id from page)
    ), '[]'::jsonb),
    'noteTypeSources', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(type_row) order by type_row.id)
      from public.note_type_sources as type_row
      where type_row.user_id = (select auth.uid()) and type_row.id in (select note_type_source_id from page)
    ), '[]'::jsonb),
    'cards', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(card_row) order by card_row.id)
      from public.cards as card_row
      where card_row.user_id = (select auth.uid()) and card_row.note_id in (select id from page) and card_row.deleted_at is null
    ), '[]'::jsonb),
    'nextCursor', coalesce((select id::text from page order by id desc limit 1), coalesce(p_cursor, '')),
    'hasMore', (select count(*) from candidates) > (select count(*) from page)
  );
$function$
;

create or replace function public.list_similar_notes(p_note_id uuid, p_limit integer DEFAULT 3)
 RETURNS TABLE(note_id uuid, card_id uuid, deck_id uuid, preview text, similarity real)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select other.id, first_card.id, first_card.deck_id, left(other.sort_text, 240),
    extensions.similarity(other.search_text, source.search_text)
  from public.notes as source
  join public.notes as other
    on other.user_id = source.user_id and other.id <> source.id and other.deleted_at is null
    and other.search_text operator(extensions.%) source.search_text
  cross join lateral (
    select card_row.id, card_row.deck_id from public.cards as card_row
    where card_row.user_id = other.user_id and card_row.note_id = other.id and card_row.deleted_at is null
    order by card_row.id limit 1
  ) as first_card
  where source.user_id = (select auth.uid()) and source.id = p_note_id and pg_catalog.length(source.search_text) >= 12
    and extensions.similarity(other.search_text, source.search_text) >= 0.5
  order by 5 desc, other.id
  limit least(greatest(coalesce(p_limit, 3), 1), 3)
$function$
;

create or replace function public.record_review_atomic(p_card_id uuid, p_study jsonb, p_card_updated_at timestamp with time zone, p_variant_id uuid, p_variant_performance jsonb, p_variant_updated_at timestamp with time zone, p_event jsonb, p_device_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  current_user_id uuid := auth.uid();
  event_id uuid := (p_event->>'id')::uuid;
  event_answered_at timestamptz := (p_event->>'answered_at')::timestamptz;
  persisted_card public.cards%rowtype;
  persisted_variant public.card_variants%rowtype;
  persisted_event public.review_events%rowtype;
begin
  if current_user_id is null then
    raise exception 'Authentifizierung erforderlich.' using errcode = '42501';
  end if;
  if event_id is null or p_device_id is null or p_card_id is null
    or (p_event->>'card_id')::uuid is distinct from p_card_id then
    raise exception 'Review-Mutation ist unvollständig.' using errcode = '22023';
  end if;
  -- Ein vor der Migration geladener Client sendet noch jsonb; ohne Abbruch landete die Bewertung ohne Lernstand und
  -- verließe seine Outbox. So wartet sie dort bis zum Neuladen.
  if p_event ? 'scheduler_before' or p_event ? 'scheduler_after' then
    raise exception 'Veraltetes Bewertungsformat; die App muss neu geladen werden.' using errcode = '22023';
  end if;
  if p_study ? 'study_extra' then
    raise exception 'Veraltetes Lernstandsformat; die App muss neu geladen werden.' using errcode = '22023';
  end if;

  select * into persisted_card from public.cards
  where user_id = current_user_id and id = p_card_id and deleted_at is null
  for update;
  if persisted_card.id is null then
    raise exception 'Karte wurde nicht gefunden.' using errcode = 'P0002';
  end if;
  if p_variant_id is not null then
    select * into persisted_variant from public.card_variants
    where user_id = current_user_id and id = p_variant_id and card_id = p_card_id and deleted_at is null
    for update;
    if persisted_variant.id is null then
      raise exception 'Variante wurde nicht gefunden.' using errcode = 'P0002';
    end if;
  end if;

  insert into public.review_events (
    user_id, id, card_id, deck_id, variant_id, rating, answered_at, response_time_ms,
    before_state, before_due_at, before_interval_days, before_interval_minutes, before_stability, before_difficulty,
    before_reps, before_lapses, before_learning_step, before_last_reviewed_at,
    after_state, after_due_at, after_interval_days, after_interval_minutes, after_stability, after_difficulty,
    after_reps, after_lapses, after_learning_step, after_last_reviewed_at,
    flags, created_at, created_by_device_id
  )
  select
    current_user_id, event_id, p_card_id, snapshot.deck_id, p_variant_id, p_event->>'rating',
    event_answered_at, nullif(p_event->>'response_time_ms', '')::integer,
    snapshot.before_state, snapshot.before_due_at, snapshot.before_interval_days, snapshot.before_interval_minutes,
    snapshot.before_stability, snapshot.before_difficulty, snapshot.before_reps, snapshot.before_lapses,
    snapshot.before_learning_step, snapshot.before_last_reviewed_at,
    snapshot.after_state, snapshot.after_due_at, snapshot.after_interval_days, snapshot.after_interval_minutes,
    snapshot.after_stability, snapshot.after_difficulty, snapshot.after_reps, snapshot.after_lapses,
    snapshot.after_learning_step, snapshot.after_last_reviewed_at,
    coalesce(p_event->'flags', '{}'::jsonb), coalesce((p_event->>'created_at')::timestamptz, event_answered_at), p_device_id
  from pg_catalog.jsonb_populate_record(null::public.review_events, p_event) as snapshot
  on conflict (user_id, id) do nothing
  returning * into persisted_event;

  if persisted_event.id is null then
    select * into persisted_event from public.review_events where user_id = current_user_id and id = event_id;
    if persisted_event.card_id is distinct from p_card_id
      or persisted_event.rating is distinct from p_event->>'rating'
      or persisted_event.answered_at is distinct from event_answered_at then
      raise exception 'Review-Event-ID kollidiert mit einer anderen Mutation.' using errcode = '23505';
    end if;
    return pg_catalog.jsonb_build_object(
      'card', pg_catalog.to_jsonb(persisted_card),
      'variant', case when p_variant_id is null then null else pg_catalog.to_jsonb(persisted_variant) end,
      'event', pg_catalog.to_jsonb(persisted_event),
      'idempotent', true
    );
  end if;

  update public.cards set
    state = p_study->>'state',
    due_at = (p_study->>'due_at')::timestamptz,
    stability = (p_study->>'stability')::double precision,
    difficulty = (p_study->>'difficulty')::double precision,
    reps = (p_study->>'reps')::integer,
    lapses = (p_study->>'lapses')::integer,
    interval_days = (p_study->>'interval_days')::double precision,
    learning_step_index = (p_study->>'learning_step_index')::integer,
    last_reviewed_at = nullif(p_study->>'last_reviewed_at', '')::timestamptz,
    last_rating = nullif(p_study->>'last_rating', ''),
    leeched_at = nullif(p_study->>'leeched_at', '')::timestamptz,
    stability_fast = (p_study->>'stability_fast')::double precision,
    desired_retention = (p_study->>'desired_retention')::double precision,
    maturity_band = p_study->>'maturity_band',
    durability_days = (p_study->>'durability_days')::double precision,
    interval_minutes = (p_study->>'interval_minutes')::integer,
    learning_success_count = (p_study->>'learning_success_count')::smallint,
    first_learning_at = (p_study->>'first_learning_at')::timestamptz,
    last_learning_step_at = (p_study->>'last_learning_step_at')::timestamptz,
    graduated_at = (p_study->>'graduated_at')::timestamptz,
    is_graduated = (p_study->>'is_graduated')::boolean,
    learning_day_key = (p_study->>'learning_day_key')::date,
    variant_stage = (p_study->>'variant_stage')::smallint,
    study_revision = study_revision + 1,
    updated_at = coalesce(p_card_updated_at, now()),
    updated_by_device_id = p_device_id
  where user_id = current_user_id
    and id = p_card_id
    and deleted_at is null
    and not exists (
      select 1 from public.review_events as candidate
      where candidate.user_id = current_user_id
        and candidate.card_id = p_card_id
        and candidate.id <> event_id
        and (candidate.answered_at, candidate.id) > (event_answered_at, event_id)
    )
  returning * into persisted_card;
  if persisted_card.id is null then
    select * into persisted_card from public.cards where user_id = current_user_id and id = p_card_id;
  end if;

  if p_variant_id is not null then
    update public.card_variants set
      performance = coalesce(p_variant_performance, '{}'::jsonb),
      updated_at = coalesce(p_variant_updated_at, p_card_updated_at, now()),
      updated_by_device_id = p_device_id
    where user_id = current_user_id
      and id = p_variant_id
      and card_id = p_card_id
      and deleted_at is null
      and not exists (
        select 1 from public.review_events as candidate
        where candidate.user_id = current_user_id
          and candidate.card_id = p_card_id
          and candidate.variant_id = p_variant_id
          and candidate.id <> event_id
          and (candidate.answered_at, candidate.id) > (event_answered_at, event_id)
      )
    returning * into persisted_variant;
    if persisted_variant.id is null then
      select * into persisted_variant from public.card_variants where user_id = current_user_id and id = p_variant_id;
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'card', pg_catalog.to_jsonb(persisted_card),
    'variant', case when p_variant_id is null then null else pg_catalog.to_jsonb(persisted_variant) end,
    'event', pg_catalog.to_jsonb(persisted_event),
    'idempotent', false
  );
end
$function$
;

create or replace function public.search_account_card_catalog(p_deck_ids uuid[], p_query text, p_sort_field text DEFAULT 'sortField'::text, p_sort_direction text DEFAULT 'asc'::text, p_limit integer DEFAULT 50, p_terms jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  current_user_id uuid := auth.uid();
  query_text text := lower(trim(coalesce(p_query, '')));
  query_pattern text := null;
  terms jsonb := coalesce(p_terms, '[]'::jsonb);
  page_limit integer := least(greatest(p_limit, 1), 50);
  sort_expression text;
  cursor_output_expression text;
  sort_direction text;
  response jsonb;
begin
  if current_user_id is null then
    raise exception 'Anmeldung erforderlich.' using errcode = '42501';
  end if;
  if query_text = '' and pg_catalog.jsonb_array_length(terms) = 0 then
    raise exception 'Die Kartensuche braucht einen Suchbegriff.' using errcode = '22023';
  end if;
  if coalesce(pg_catalog.array_length(p_deck_ids, 1), 0) > 5000 then
    raise exception 'Höchstens 5000 Stapel können gleichzeitig durchsucht werden.' using errcode = '22023';
  end if;

  case p_sort_field
    when 'sortField' then
      sort_expression := 'catalog_row.sort_text';
      cursor_output_expression := 'catalog_row.sort_text';
    when 'nextStudyDate' then
      sort_expression := 'coalesce(catalog_row.due_at, ''infinity''::timestamptz)';
      cursor_output_expression := 'case when catalog_row.due_at is null then ''infinity'' else pg_catalog.to_char(catalog_row.due_at at time zone ''UTC'', ''YYYY-MM-DD"T"HH24:MI:SS.US'') || ''Z'' end';
    when 'variants' then
      sort_expression := 'catalog_row.has_active_variants';
      cursor_output_expression := 'catalog_row.has_active_variants::text';
    else
      raise exception 'Unbekannte Katalogsortierung.' using errcode = '22023';
  end case;

  if p_sort_direction in ('asc', 'desc') then
    sort_direction := p_sort_direction;
  else
    raise exception 'Unbekannte Sortierrichtung.' using errcode = '22023';
  end if;

  if query_text <> '' then
    query_pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(query_text, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  execute pg_catalog.format($query$
    with ranked as materialized (
      select catalog_row.*,
        %2$s as sort_value,
        pg_catalog.row_number() over (partition by catalog_row.deck_id order by %1$s %3$s, catalog_row.id %3$s) as deck_position,
        pg_catalog.count(*) over (partition by catalog_row.deck_id) as deck_total
      from (
        select card_row.user_id, card_row.id, card_row.deck_id, card_row.note_id,
          pg_catalog.left(note_row.sort_text, 240) as front_preview,
          pg_catalog.left(pg_catalog.lower(note_row.sort_text), 128) as sort_text,
          card_row.due_at, card_row.state as schedule_state, card_row.maturity_band,
          card_row.deleted_at is null and card_row.status = 'active' as reviewable, note_row.marked, card_row.anki_flag,
          card_row.leeched_at is not null as leeched,
          case when pg_catalog.jsonb_typeof(note_row.content->'tags') = 'array' then note_row.content->'tags' else '[]'::jsonb end as tags,
          card_row.active_variant_count > 0 as has_active_variants, card_row.active_variant_count, card_row.active_variant_id,
          card_row.revision as body_revision, card_row.study_revision,
          note_row.revision + card_row.variant_revision as dependency_revision,
          card_row.sync_change_id, card_row.deleted_at, card_row.created_at,
          greatest(card_row.updated_at, note_row.updated_at) as updated_at, note_row.updated_at as edited_at,
          coalesce(nullif(note_row.content->'interaction'->>'kind', ''), 'reveal') as content_kind,
          card_row.interval_days, card_row.difficulty, card_row.reps, card_row.lapses, card_row.durability_days,
          card_row.first_reviewed_at, card_row.last_again_at, card_row.last_hard_at, card_row.last_good_at,
          card_row.last_easy_at, card_row.last_rescheduled_at, card_row.last_buried_at, card_row.last_unburied_at,
          note_row.note_type_source_id as note_type_id, card_row.has_outdated_variants,
          case
            when card_row.prompt_key in ('forward', 'choice') then 1
            when card_row.prompt_key = 'reverse' then 2
            when card_row.prompt_key ~ '^anki-[0-9]{1,6}$' then pg_catalog.substr(card_row.prompt_key, 6)::integer + 1
            when card_row.prompt_key ~ '^(cloze|io):[0-9]{1,6}$' then pg_catalog.split_part(card_row.prompt_key, ':', 2)::integer
          end as prompt_ordinal,
          coalesce(card_row.variant_refusal->>'state' is not null
            and card_row.variant_refusal->>'contentRevision' = note_row.content_revision::text, false) as variant_refused,
          note_row.revision as note_revision, note_row.content_revision as note_content_revision, card_row.variant_revision,
          case when card_row.variant_refusal->>'state' is not null then card_row.variant_refusal->>'contentRevision' end as variant_refusal_revision,
          note_row.search_text, note_row.search_fields
        from public.cards as card_row
        join public.notes as note_row on note_row.user_id = card_row.user_id and note_row.id = card_row.note_id
      ) as catalog_row
      where catalog_row.user_id = $1
        and catalog_row.deck_id = any($2)
        and catalog_row.deleted_at is null
        and ($3 is null or catalog_row.search_text like $3)
        and (
          select coalesce(pg_catalog.bool_and((
            select coalesce(pg_catalog.bool_or(
              case leaf->>'kind'
                when 'flag' then catalog_row.anki_flag = (leaf->>'value')::smallint
                when 'tag' then exists (
                  select 1 from pg_catalog.jsonb_array_elements_text(catalog_row.tags) as tag
                  where pg_catalog.lower(tag) = leaf->>'value' or pg_catalog.starts_with(pg_catalog.lower(tag), (leaf->>'value') || '::')
                )
                when 'tag-none' then pg_catalog.jsonb_array_length(catalog_row.tags) = 0
                when 'leech' then catalog_row.leeched
                when 'marked' then catalog_row.marked
                when 'suspended' then not catalog_row.reviewable
                when 'state' then case leaf->>'value'
                  when 'learn' then catalog_row.schedule_state in ('learning', 'relearning')
                  else catalog_row.schedule_state = leaf->>'value'
                end
                when 'maturity' then catalog_row.maturity_band = leaf->>'value'
                when 'variant' then catalog_row.has_active_variants
                when 'deck' then catalog_row.deck_id::text in (select pg_catalog.jsonb_array_elements_text(leaf->'ids'))
                when 'due' then catalog_row.schedule_state <> 'new' and catalog_row.due_at is not null
                  and (not coalesce((leaf->>'reviewableOnly')::boolean, false) or catalog_row.reviewable)
                  and (leaf->>'from' is null or catalog_row.due_at >= (leaf->>'from')::timestamptz)
                  and (leaf->>'to' is null or catalog_row.due_at < (leaf->>'to')::timestamptz)
                when 'since' then coalesce(case leaf->>'field'
                    when 'added' then catalog_row.created_at
                    when 'edited' then catalog_row.edited_at
                    when 'introduced' then catalog_row.first_reviewed_at
                  when 'rescheduled' then catalog_row.last_rescheduled_at
                    when 'rated' then case leaf->>'rating'
                      when 'again' then catalog_row.last_again_at
                      when 'hard' then catalog_row.last_hard_at
                      when 'good' then catalog_row.last_good_at
                      when 'easy' then catalog_row.last_easy_at
                      else greatest(catalog_row.last_again_at, catalog_row.last_hard_at, catalog_row.last_good_at, catalog_row.last_easy_at)
                    end
                  end >= (leaf->>'from')::timestamptz, false)
                when 'prop' then coalesce((
                    select case leaf->>'operator'
                      when '<' then compared.value < compared.target
                      when '<=' then compared.value <= compared.target
                      when '=' then compared.value = compared.target
                      when '!=' then compared.value <> compared.target
                      when '>=' then compared.value >= compared.target
                      when '>' then compared.value > compared.target
                    end
                    from (select case leaf->>'field'
                        when 'ivl' then case when catalog_row.schedule_state <> 'new' then catalog_row.interval_days end
                        when 'd' then case when catalog_row.schedule_state <> 'new' then catalog_row.difficulty end
                        when 's' then case when catalog_row.schedule_state <> 'new' then catalog_row.durability_days end
                        when 'reps' then catalog_row.reps::double precision
                        when 'lapses' then catalog_row.lapses::double precision
                      end as value, (leaf->>'value')::double precision as target) as compared
                  ), false)
                when 'form' then catalog_row.content_kind = leaf->>'value'
                when 'outdated' then catalog_row.has_outdated_variants
                when 'unrephrasable' then catalog_row.variant_refused
                when 'card' then coalesce(catalog_row.prompt_ordinal = (leaf->>'value')::integer, false)
                when 'buried' then coalesce(catalog_row.last_buried_at >= (leaf->>'from')::timestamptz
                  and (catalog_row.last_unburied_at is null or catalog_row.last_unburied_at < catalog_row.last_buried_at), false)
                when 'notetype' then coalesce(catalog_row.note_type_id::text in (select pg_catalog.jsonb_array_elements_text(leaf->'ids')), false)
                when 'field' then exists (
                  select 1 from pg_catalog.jsonb_array_elements(catalog_row.search_fields) as field_entry
                  where field_entry->>'n' = leaf->>'name' and pg_catalog.strpos(coalesce(field_entry->>'t', pg_catalog.substr(catalog_row.search_text,
                    (field_entry->>'s')::integer + 1, (field_entry->>'l')::integer)), leaf->>'value') > 0
                )
                when 'text' then pg_catalog.strpos(catalog_row.search_text, leaf->>'value') > 0
                else false
              end is distinct from coalesce((leaf->>'negated')::boolean, false)
            ), false)
            from pg_catalog.jsonb_array_elements(case when term->>'kind' = 'any' then term->'terms' else pg_catalog.jsonb_build_array(term) end) as leaf
          )), true)
          from pg_catalog.jsonb_array_elements($5) as term
        )
    ), page as materialized (
      select * from ranked where deck_position <= $4
    )
    select coalesce(pg_catalog.jsonb_object_agg(deck_page.deck_id, deck_page.result), '{}'::jsonb)
    from (
      select page.deck_id, pg_catalog.jsonb_build_object(
        'items', pg_catalog.jsonb_agg(pg_catalog.to_jsonb(page) - 'sort_value' - 'deck_position' - 'deck_total' - 'user_id' - 'search_text' - 'search_fields' order by page.deck_position),
        'totalCount', max(page.deck_total),
        'hasMore', max(page.deck_total) > $4,
        'nextCursor', case when max(page.deck_total) > $4 then
          (pg_catalog.array_agg(pg_catalog.jsonb_build_object('sortValue', page.sort_value, 'id', page.id) order by page.deck_position desc))[1]
        end
      ) as result
      from page
      group by page.deck_id
    ) as deck_page
  $query$, sort_expression, cursor_output_expression, sort_direction)
  into response
  using current_user_id, p_deck_ids, query_pattern, page_limit, terms;

  return pg_catalog.jsonb_build_object('groups', response);
end
$function$
;

create or replace function public.undo_review_atomic(p_event_id uuid, p_card_id uuid, p_study jsonb, p_card_updated_at timestamp with time zone, p_variant_id uuid, p_variant_performance jsonb, p_variant_updated_at timestamp with time zone, p_device_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  current_user_id uuid := auth.uid();
  removed_event public.review_events%rowtype;
  persisted_card public.cards%rowtype;
  persisted_variant public.card_variants%rowtype;
begin
  if current_user_id is null then
    raise exception 'Authentifizierung erforderlich.' using errcode = '42501';
  end if;
  if p_event_id is null or p_card_id is null or p_device_id is null then
    raise exception 'Rücknahme ist unvollständig.' using errcode = '22023';
  end if;
  if p_study ? 'study_extra' then
    raise exception 'Veraltetes Lernstandsformat; die App muss neu geladen werden.' using errcode = '22023';
  end if;

  select * into persisted_card from public.cards
  where user_id = current_user_id and id = p_card_id
  for update;
  if persisted_card.id is null then
    raise exception 'Karte wurde nicht gefunden.' using errcode = 'P0002';
  end if;

  delete from public.review_events
  where user_id = current_user_id and id = p_event_id and card_id = p_card_id and rating <> 'manual'
  returning * into removed_event;

  if removed_event.id is not null then
    update public.cards set
      state = p_study->>'state',
      due_at = (p_study->>'due_at')::timestamptz,
      stability = (p_study->>'stability')::double precision,
      difficulty = (p_study->>'difficulty')::double precision,
      reps = (p_study->>'reps')::integer,
      lapses = (p_study->>'lapses')::integer,
      interval_days = (p_study->>'interval_days')::double precision,
      learning_step_index = (p_study->>'learning_step_index')::integer,
      last_reviewed_at = nullif(p_study->>'last_reviewed_at', '')::timestamptz,
      last_rating = nullif(p_study->>'last_rating', ''),
      leeched_at = nullif(p_study->>'leeched_at', '')::timestamptz,
      stability_fast = (p_study->>'stability_fast')::double precision,
      desired_retention = (p_study->>'desired_retention')::double precision,
      maturity_band = p_study->>'maturity_band',
      durability_days = (p_study->>'durability_days')::double precision,
      interval_minutes = (p_study->>'interval_minutes')::integer,
      learning_success_count = (p_study->>'learning_success_count')::smallint,
      first_learning_at = (p_study->>'first_learning_at')::timestamptz,
      last_learning_step_at = (p_study->>'last_learning_step_at')::timestamptz,
      graduated_at = (p_study->>'graduated_at')::timestamptz,
      is_graduated = (p_study->>'is_graduated')::boolean,
      learning_day_key = (p_study->>'learning_day_key')::date,
      variant_stage = (p_study->>'variant_stage')::smallint,
      study_revision = study_revision + 1,
      updated_at = coalesce(p_card_updated_at, now()),
      updated_by_device_id = p_device_id
    where user_id = current_user_id
      and id = p_card_id
      and not exists (
        select 1 from public.review_events as candidate
        where candidate.user_id = current_user_id
          and candidate.card_id = p_card_id
          and (candidate.answered_at, candidate.id) > (removed_event.answered_at, removed_event.id)
      )
    returning * into persisted_card;
    -- A later answer keeps its study state; the touch still lets the catalog recompute the history without the event.
    if persisted_card.id is null then
      update public.cards set updated_by_device_id = p_device_id
      where user_id = current_user_id and id = p_card_id
      returning * into persisted_card;
    end if;

    if p_variant_id is not null then
      update public.card_variants set
        performance = coalesce(p_variant_performance, '{}'::jsonb),
        updated_at = coalesce(p_variant_updated_at, p_card_updated_at, now()),
        updated_by_device_id = p_device_id
      where user_id = current_user_id
        and id = p_variant_id
        and card_id = p_card_id
        and not exists (
          select 1 from public.review_events as candidate
          where candidate.user_id = current_user_id
            and candidate.card_id = p_card_id
            and candidate.variant_id = p_variant_id
            and (candidate.answered_at, candidate.id) > (removed_event.answered_at, removed_event.id)
        );
    end if;
  end if;

  if p_variant_id is not null then
    select * into persisted_variant from public.card_variants
    where user_id = current_user_id and id = p_variant_id and card_id = p_card_id;
  end if;

  return pg_catalog.jsonb_build_object(
    'card', pg_catalog.to_jsonb(persisted_card),
    'variant', case when persisted_variant.id is null then null else pg_catalog.to_jsonb(persisted_variant) end,
    'idempotent', removed_event.id is null
  );
end;
$function$
;

revoke all on function private.refresh_card_history(uuid, uuid[]) from public, anon, authenticated, service_role;
revoke all on function private.refresh_card_variant_columns(uuid, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.delete_account_deck_tree(uuid, timestamptz, uuid) from public, anon;
revoke all on function public.get_account_statistics(uuid[], timestamptz, timestamptz, text, integer) from public, anon;
revoke all on function public.get_deck_offline_manifest(uuid, text, integer, boolean) from public, anon;
revoke all on function public.hydrate_account_cards(uuid[], uuid[]) from public, anon;
revoke all on function public.list_account_card_catalog(uuid, text, text, text, jsonb, integer, boolean, jsonb, integer) from public, anon;
revoke all on function public.list_account_card_study_states(uuid[], uuid, integer) from public, anon;
revoke all on function public.list_similar_notes(uuid, integer) from public, anon;
revoke all on function public.record_review_atomic(uuid, jsonb, timestamptz, uuid, jsonb, timestamptz, jsonb, uuid) from public, anon;
revoke all on function public.search_account_card_catalog(uuid[], text, text, text, integer, jsonb) from public, anon;
revoke all on function public.undo_review_atomic(uuid, uuid, jsonb, timestamptz, uuid, jsonb, timestamptz, uuid) from public, anon;
grant execute on function public.delete_account_deck_tree(uuid, timestamptz, uuid) to authenticated, service_role;
grant execute on function public.get_account_statistics(uuid[], timestamptz, timestamptz, text, integer) to authenticated, service_role;
grant execute on function public.get_deck_offline_manifest(uuid, text, integer, boolean) to authenticated, service_role;
grant execute on function public.hydrate_account_cards(uuid[], uuid[]) to authenticated, service_role;
grant execute on function public.list_account_card_catalog(uuid, text, text, text, jsonb, integer, boolean, jsonb, integer) to authenticated, service_role;
grant execute on function public.list_account_card_study_states(uuid[], uuid, integer) to authenticated, service_role;
grant execute on function public.list_similar_notes(uuid, integer) to authenticated, service_role;
grant execute on function public.record_review_atomic(uuid, jsonb, timestamptz, uuid, jsonb, timestamptz, jsonb, uuid) to authenticated, service_role;
grant execute on function public.search_account_card_catalog(uuid[], text, text, text, integer, jsonb) to authenticated, service_role;
grant execute on function public.undo_review_atomic(uuid, uuid, jsonb, timestamptz, uuid, jsonb, timestamptz, uuid) to authenticated, service_role;

analyze public.decks, public.note_type_sources, public.notes, public.note_sources, public.cards, public.card_variants,
  public.review_events, public.deck_study_summaries, public.review_statistics_daily, public.note_media;
