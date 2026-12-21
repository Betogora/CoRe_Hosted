-- Katalog normalisiert: `card_catalog` (eine Projektion je Karte) und `note_search` (eine zweite Textkopie je Inhalt)
-- entfallen. Inhaltseigenschaften und Texte liegen nur in `notes`, Variantensummen und Lernverlauf als Spalten in
-- `cards`. Beide tragen eine `sync_change_id`; das Delta liefert Karten und Inhalte getrennt, der Client verbindet sie.

drop trigger cards_catalog_after_insert on public.cards;
drop trigger cards_catalog_after_update on public.cards;
drop trigger notes_catalog_after_update on public.notes;
drop trigger notes_search_after_insert on public.notes;
drop trigger notes_search_after_update on public.notes;
drop trigger card_variants_catalog_after_insert on public.card_variants;
drop trigger card_variants_catalog_after_update on public.card_variants;
drop trigger card_variants_catalog_after_delete on public.card_variants;

-- Inhalte werden zuerst gestempelt, damit ein Erstabgleich sie meist vor ihren Karten erhält. Ein Feldtext, der im
-- Suchtext steht, behält nur seine Stelle darin (in Zeichen). Ohne Nutzertrigger: Stempel, Medien und Eigentümer
-- setzt oder ändert nur diese Anweisung.
alter table public.notes add column sync_change_id bigint;
alter table public.notes disable trigger user;
update public.notes as note_row set
  sync_change_id = pg_catalog.nextval('public.account_sync_change_id_seq'::regclass),
  search_fields = coalesce((
    select pg_catalog.jsonb_agg(case
        when field.value->>'t' <> '' and pg_catalog.strpos(note_row.search_text, field.value->>'t') > 0 then pg_catalog.jsonb_build_object(
          'n', field.value->'n',
          's', pg_catalog.strpos(note_row.search_text, field.value->>'t') - 1,
          'l', pg_catalog.char_length(field.value->>'t'))
        else field.value
      end order by field.position)
    from pg_catalog.jsonb_array_elements(note_row.search_fields) with ordinality as field(value, position)
  ), '[]'::jsonb);
alter table public.notes enable trigger user;
alter table public.notes
  alter column sync_change_id set not null,
  alter column sync_change_id set default 0,
  add constraint notes_sync_change_id_check check (sync_change_id > 0);

-- Ein flüchtiger Vorgabewert vergibt die Kartenstempel in einer Umschreibung ohne Zeilentrigger.

alter table public.cards
  add column sync_change_id bigint not null default pg_catalog.nextval('public.account_sync_change_id_seq'::regclass)
    constraint cards_sync_change_id_check check (sync_change_id > 0),
  add column active_variant_count integer not null default 0 constraint cards_active_variant_count_check check (active_variant_count >= 0),
  add column active_variant_id text,
  add column variant_revision integer not null default 0,
  add column has_outdated_variants boolean not null default false,
  add column first_reviewed_at timestamptz,
  add column last_again_at timestamptz,
  add column last_hard_at timestamptz,
  add column last_good_at timestamptz,
  add column last_easy_at timestamptz,
  add column last_rescheduled_at timestamptz,
  add column last_buried_at timestamptz,
  add column last_unburied_at timestamptz;
alter table public.cards alter column sync_change_id set default 0;

-- Nur Karten mit Varianten oder Verlauf werden ein zweites Mal geschrieben.
update public.cards as card_row set
  active_variant_count = catalog_row.active_variant_count,
  active_variant_id = catalog_row.active_variant_id,
  variant_revision = catalog_row.dependency_revision - note_row.revision,
  has_outdated_variants = catalog_row.has_outdated_variants,
  first_reviewed_at = catalog_row.first_reviewed_at,
  last_again_at = catalog_row.last_again_at,
  last_hard_at = catalog_row.last_hard_at,
  last_good_at = catalog_row.last_good_at,
  last_easy_at = catalog_row.last_easy_at,
  last_rescheduled_at = catalog_row.last_rescheduled_at,
  last_buried_at = catalog_row.last_buried_at,
  last_unburied_at = catalog_row.last_unburied_at
from public.card_catalog as catalog_row
join public.notes as note_row on note_row.user_id = catalog_row.user_id and note_row.id = catalog_row.note_id
where card_row.user_id = catalog_row.user_id and card_row.id = catalog_row.id
  and (catalog_row.active_variant_count, catalog_row.active_variant_id, catalog_row.dependency_revision - note_row.revision,
    catalog_row.has_outdated_variants, catalog_row.first_reviewed_at, catalog_row.last_again_at, catalog_row.last_hard_at,
    catalog_row.last_good_at, catalog_row.last_easy_at, catalog_row.last_rescheduled_at, catalog_row.last_buried_at,
    catalog_row.last_unburied_at)
  is distinct from (0, null::text, 0, false, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz,
    null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz);

drop function private.catalog_summary_contribution(public.card_catalog, integer);
drop table public.card_catalog;
drop table public.note_search;
drop function private.refresh_card_catalog_for_cards();
drop function private.refresh_card_catalog_for_notes();
drop function private.refresh_card_catalog_for_variants();
drop function private.refresh_card_catalog(uuid, text[]);
drop function private.refresh_note_search();
drop function private.refresh_deck_summaries_for_catalog_insert();
drop function private.refresh_deck_summaries_for_catalog_update();
drop function private.refresh_deck_summaries_for_catalog_delete();
drop function private.tag_search_keys(jsonb);

create index cards_user_sync_change_id_idx on public.cards (user_id, sync_change_id, id);
create index notes_user_sync_change_id_idx on public.notes (user_id, sync_change_id, id);
-- Derselbe Ausdruck wie das Sortierfeld der Kartenliste, damit ihre erste Seite den Index abläuft.
create index notes_user_sort_idx on public.notes (user_id, (pg_catalog.left(pg_catalog.lower(sort_text), 128)), id);

create trigger cards_stamp_account_sync_change
before insert or update on public.cards
for each row execute function private.stamp_account_sync_change();

create trigger notes_stamp_account_sync_change
before insert or update on public.notes
for each row execute function private.stamp_account_sync_change();

create function private.card_summary_contribution(p_row public.cards, p_sign integer)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when p_row.deleted_at is not null then null else pg_catalog.jsonb_build_object(
    'user_id', p_row.user_id,
    'deck_id', p_row.deck_id,
    'total', p_sign,
    'new', p_sign * (case when p_row.status = 'active' and p_row.state = 'new' then 1 else 0 end),
    'learning', p_sign * (case when p_row.status = 'active' and p_row.state in ('learning', 'relearning') then 1 else 0 end),
    'mature', p_sign * (case when p_row.status = 'active' and p_row.maturity_band = 'mature' then 1 else 0 end),
    'suspended', p_sign * (case when p_row.status <> 'active' then 1 else 0 end),
    'variants', p_sign * p_row.active_variant_count
  ) end
$$;

-- Übergangstabellen gibt es nur für die Operation des Triggers, deshalb nennt jeder Zweig seine eigene.
create function private.refresh_deck_summaries_for_cards()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  contributions jsonb;
begin
  if tg_op = 'INSERT' then
    select pg_catalog.jsonb_agg(private.card_summary_contribution(new_row, 1)) into contributions from new_rows as new_row;
  elsif tg_op = 'DELETE' then
    select pg_catalog.jsonb_agg(private.card_summary_contribution(old_row, -1)) into contributions from old_rows as old_row;
  else
    select pg_catalog.jsonb_agg(entry) into contributions from (
      select private.card_summary_contribution(old_row, -1) as entry from old_rows as old_row
      union all
      select private.card_summary_contribution(new_row, 1) from new_rows as new_row
    ) as changed;
  end if;
  perform private.apply_deck_study_summary_deltas(coalesce((
    select pg_catalog.jsonb_agg(grouped)
    from (
      select entry->>'user_id' as user_id, entry->>'deck_id' as deck_id,
        sum((entry->>'total')::integer) as total, sum((entry->>'new')::integer) as new,
        sum((entry->>'learning')::integer) as learning, sum((entry->>'mature')::integer) as mature,
        sum((entry->>'suspended')::integer) as suspended, sum((entry->>'variants')::integer) as variants
      from pg_catalog.jsonb_array_elements(contributions) as entry
      where pg_catalog.jsonb_typeof(entry) = 'object'
      group by 1, 2
    ) as grouped
  ), '[]'::jsonb));
  return null;
end
$$;

create trigger cards_summary_after_insert
after insert on public.cards
referencing new table as new_rows
for each statement execute function private.refresh_deck_summaries_for_cards();

create trigger cards_summary_after_update
after update on public.cards
referencing old table as old_rows new table as new_rows
for each statement execute function private.refresh_deck_summaries_for_cards();

create trigger cards_summary_after_delete
after delete on public.cards
referencing old table as old_rows
for each statement execute function private.refresh_deck_summaries_for_cards();

create function private.refresh_card_variant_columns(p_user_id uuid, p_card_ids text[])
returns void
language sql
security definer
set search_path = ''
as $$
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
$$;

create function private.refresh_cards_for_variants()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected record;
begin
  if tg_op = 'DELETE' then
    for affected in select user_id, pg_catalog.array_agg(distinct card_id) as card_ids from old_rows group by user_id loop
      perform private.refresh_card_variant_columns(affected.user_id, affected.card_ids);
    end loop;
  else
    for affected in select user_id, pg_catalog.array_agg(distinct card_id) as card_ids from new_rows group by user_id loop
      perform private.refresh_card_variant_columns(affected.user_id, affected.card_ids);
    end loop;
  end if;
  return null;
end
$$;

create trigger card_variants_cards_after_insert
after insert on public.card_variants
referencing new table as new_rows
for each statement execute function private.refresh_cards_for_variants();

create trigger card_variants_cards_after_update
after update on public.card_variants
referencing new table as new_rows
for each statement execute function private.refresh_cards_for_variants();

create trigger card_variants_cards_after_delete
after delete on public.card_variants
referencing old table as old_rows
for each statement execute function private.refresh_cards_for_variants();

create function private.refresh_card_history(p_user_id uuid, p_card_ids text[])
returns void
language sql
security definer
set search_path = ''
as $$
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
$$;

-- Neue Ereignisse schieben den Verlauf nur vor; ein entferntes oder geändertes Ereignis braucht den ganzen Verlauf
-- seiner Karte neu.
create function private.refresh_card_history_for_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected record;
begin
  if tg_op = 'INSERT' then
    update public.cards as card_row set
      first_reviewed_at = least(card_row.first_reviewed_at, added.first_reviewed_at),
      last_again_at = greatest(card_row.last_again_at, added.last_again_at),
      last_hard_at = greatest(card_row.last_hard_at, added.last_hard_at),
      last_good_at = greatest(card_row.last_good_at, added.last_good_at),
      last_easy_at = greatest(card_row.last_easy_at, added.last_easy_at),
      last_rescheduled_at = greatest(card_row.last_rescheduled_at, added.last_rescheduled_at),
      last_buried_at = greatest(card_row.last_buried_at, added.last_buried_at),
      last_unburied_at = greatest(card_row.last_unburied_at, added.last_unburied_at)
    from (
      select new_row.user_id, new_row.card_id,
        min(new_row.answered_at) filter (where new_row.rating <> 'manual') as first_reviewed_at,
        max(new_row.answered_at) filter (where new_row.rating = 'again') as last_again_at,
        max(new_row.answered_at) filter (where new_row.rating = 'hard') as last_hard_at,
        max(new_row.answered_at) filter (where new_row.rating = 'good') as last_good_at,
        max(new_row.answered_at) filter (where new_row.rating = 'easy') as last_easy_at,
        max(new_row.answered_at) filter (where new_row.rating = 'manual' and new_row.flags->>'kind' = 'manual_reschedule') as last_rescheduled_at,
        max(new_row.answered_at) filter (where new_row.rating = 'manual' and new_row.flags->>'kind' = 'manual_bury') as last_buried_at,
        max(new_row.answered_at) filter (where new_row.rating = 'manual' and new_row.flags->>'kind' = 'manual_unbury') as last_unburied_at
      from new_rows as new_row
      group by new_row.user_id, new_row.card_id
    ) as added
    where card_row.user_id = added.user_id and card_row.id = added.card_id
      and (card_row.first_reviewed_at, card_row.last_again_at, card_row.last_hard_at, card_row.last_good_at,
        card_row.last_easy_at, card_row.last_rescheduled_at, card_row.last_buried_at, card_row.last_unburied_at)
      is distinct from (least(card_row.first_reviewed_at, added.first_reviewed_at),
        greatest(card_row.last_again_at, added.last_again_at), greatest(card_row.last_hard_at, added.last_hard_at),
        greatest(card_row.last_good_at, added.last_good_at), greatest(card_row.last_easy_at, added.last_easy_at),
        greatest(card_row.last_rescheduled_at, added.last_rescheduled_at),
        greatest(card_row.last_buried_at, added.last_buried_at), greatest(card_row.last_unburied_at, added.last_unburied_at));
  elsif tg_op = 'DELETE' then
    for affected in select user_id, pg_catalog.array_agg(distinct card_id) as card_ids from old_rows group by user_id loop
      perform private.refresh_card_history(affected.user_id, affected.card_ids);
    end loop;
  else
    for affected in
      select changed.user_id, pg_catalog.array_agg(distinct changed.card_id) as card_ids
      from (
        select new_row.user_id, new_row.card_id
        from new_rows as new_row
        join old_rows as old_row on old_row.user_id = new_row.user_id and old_row.id = new_row.id
        where (old_row.card_id, old_row.rating, old_row.answered_at, old_row.flags->>'kind')
          is distinct from (new_row.card_id, new_row.rating, new_row.answered_at, new_row.flags->>'kind')
        union all
        select old_row.user_id, old_row.card_id
        from old_rows as old_row
        join new_rows as new_row on new_row.user_id = old_row.user_id and new_row.id = old_row.id
        where old_row.card_id is distinct from new_row.card_id
      ) as changed
      group by changed.user_id
    loop
      perform private.refresh_card_history(affected.user_id, affected.card_ids);
    end loop;
  end if;
  return null;
end
$$;

create trigger review_events_card_history_after_insert
after insert on public.review_events
referencing new table as new_rows
for each statement execute function private.refresh_card_history_for_events();

create trigger review_events_card_history_after_update
after update on public.review_events
referencing old table as old_rows new table as new_rows
for each statement execute function private.refresh_card_history_for_events();

create trigger review_events_card_history_after_delete
after delete on public.review_events
referencing old table as old_rows
for each statement execute function private.refresh_card_history_for_events();

revoke all on function private.card_summary_contribution(public.cards, integer) from public, anon, authenticated, service_role;
revoke all on function private.refresh_deck_summaries_for_cards() from public, anon, authenticated, service_role;
revoke all on function private.refresh_card_variant_columns(uuid, text[]) from public, anon, authenticated, service_role;
revoke all on function private.refresh_cards_for_variants() from public, anon, authenticated, service_role;
revoke all on function private.refresh_card_history(uuid, text[]) from public, anon, authenticated, service_role;
revoke all on function private.refresh_card_history_for_events() from public, anon, authenticated, service_role;

-- Wertzeilen; jede Tabelle nennt ihre Spalten einmal je Seite, Karten und Inhalte ohne `user_id`.
create or replace function public.pull_account_catalog_delta(p_cursor bigint default 0, p_limit integer default 500, p_max_bytes integer default 1048576)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with account_changes as materialized (
    (select deck_row.sync_change_id, 'decks'::text as table_name, deck_row.id, pg_catalog.to_jsonb(deck_row) as row_data
      from public.decks as deck_row
      where deck_row.user_id = (select auth.uid()) and deck_row.sync_change_id > greatest(p_cursor, 0)
      order by deck_row.sync_change_id, deck_row.id limit least(greatest(p_limit, 1), 1000) + 1)
    union all
    (select note_row.sync_change_id, 'notes', note_row.id, pg_catalog.jsonb_build_object(
        'id', note_row.id,
        'revision', note_row.revision,
        'content_revision', note_row.content_revision,
        'preview', pg_catalog.left(note_row.sort_text, 240),
        'tags', case when pg_catalog.jsonb_typeof(note_row.content->'tags') = 'array' then note_row.content->'tags' else '[]'::jsonb end,
        'content_kind', coalesce(nullif(note_row.content->'interaction'->>'kind', ''), 'reveal'),
        'marked', note_row.marked,
        'note_type_source_id', note_row.note_type_source_id,
        'search_text', pg_catalog.left(note_row.search_text, 4000),
        'search_fields', note_row.search_fields,
        'updated_at', note_row.updated_at,
        'deleted_at', note_row.deleted_at
      )
      from public.notes as note_row
      where note_row.user_id = (select auth.uid()) and note_row.sync_change_id > greatest(p_cursor, 0)
      order by note_row.sync_change_id, note_row.id limit least(greatest(p_limit, 1), 1000) + 1)
    union all
    (select card_row.sync_change_id, 'cards', card_row.id, pg_catalog.jsonb_build_object(
        'id', card_row.id,
        'deck_id', card_row.deck_id,
        'note_id', card_row.note_id,
        'prompt_key', card_row.prompt_key,
        'status', card_row.status,
        'state', card_row.state,
        'maturity_band', card_row.maturity_band,
        'due_at', card_row.due_at,
        'anki_flag', card_row.anki_flag,
        'leeched', card_row.leeched_at is not null,
        'interval_days', card_row.interval_days,
        'difficulty', card_row.difficulty,
        'reps', card_row.reps,
        'lapses', card_row.lapses,
        'durability_days', card_row.durability_days,
        'active_variant_count', card_row.active_variant_count,
        'active_variant_id', card_row.active_variant_id,
        'variant_revision', card_row.variant_revision,
        'has_outdated_variants', card_row.has_outdated_variants,
        'variant_refusal_revision', case when card_row.variant_refusal->>'state' is not null then card_row.variant_refusal->>'contentRevision' end,
        'revision', card_row.revision,
        'study_revision', card_row.study_revision,
        'first_reviewed_at', card_row.first_reviewed_at,
        'last_again_at', card_row.last_again_at,
        'last_hard_at', card_row.last_hard_at,
        'last_good_at', card_row.last_good_at,
        'last_easy_at', card_row.last_easy_at,
        'last_rescheduled_at', card_row.last_rescheduled_at,
        'last_buried_at', card_row.last_buried_at,
        'last_unburied_at', card_row.last_unburied_at,
        'created_at', card_row.created_at,
        'deleted_at', card_row.deleted_at
      )
      from public.cards as card_row
      where card_row.user_id = (select auth.uid()) and card_row.sync_change_id > greatest(p_cursor, 0)
      order by card_row.sync_change_id, card_row.id limit least(greatest(p_limit, 1), 1000) + 1)
    union all
    (select summary_row.sync_change_id, 'deck_study_summaries', summary_row.deck_id, pg_catalog.to_jsonb(summary_row)
      from public.deck_study_summaries as summary_row
      where summary_row.user_id = (select auth.uid()) and summary_row.sync_change_id > greatest(p_cursor, 0)
      order by summary_row.sync_change_id, summary_row.deck_id limit least(greatest(p_limit, 1), 1000) + 1)
    union all
    (select type_row.sync_change_id, 'note_type_sources', type_row.id, pg_catalog.to_jsonb(type_row)
      from public.note_type_sources as type_row
      where type_row.user_id = (select auth.uid()) and type_row.sync_change_id > greatest(p_cursor, 0)
      order by type_row.sync_change_id, type_row.id limit least(greatest(p_limit, 1), 1000) + 1)
  ), candidates as materialized (
    select change_row.sync_change_id, change_row.table_name, change_row.id, change_row.row_data
    from account_changes as change_row
    order by change_row.sync_change_id, change_row.table_name, change_row.id
    limit least(greatest(p_limit, 1), 1000) + 1
  ), ranked as materialized (
    select candidates.*,
      pg_catalog.row_number() over (order by sync_change_id, table_name, id) as position,
      pg_catalog.sum(pg_catalog.octet_length(row_data::text)) over (order by sync_change_id, table_name, id) as cumulative_bytes
    from candidates
  ), page as materialized (
    select * from ranked
    where position <= least(greatest(p_limit, 1), 1000)
      and (cumulative_bytes <= least(greatest(p_max_bytes, 65536), 2097152) or position = 1)
  )
  select pg_catalog.jsonb_build_object(
    'tables', coalesce((
      select pg_catalog.jsonb_object_agg(table_page.table_name, pg_catalog.jsonb_build_object(
        'columns', (select pg_catalog.jsonb_agg(field.key order by field.position)
          from pg_catalog.jsonb_each(table_page.sample) with ordinality as field(key, value, position)),
        'rows', table_page.rows
      ))
      from (
        select page.table_name, (pg_catalog.array_agg(page.row_data))[1] as sample,
          pg_catalog.jsonb_agg((
            select pg_catalog.jsonb_agg(field.value order by field.position)
            from pg_catalog.jsonb_each(page.row_data) with ordinality as field(key, value, position)
          ) order by page.sync_change_id, page.id) as rows
        from page
        group by page.table_name
      ) as table_page
    ), '{}'::jsonb),
    'nextCursor', coalesce((select max(sync_change_id) from page), greatest(p_cursor, 0)),
    'hasMore', (select count(*) from ranked) > (select count(*) from page)
  );
$$;

create or replace function public.get_deck_offline_manifest(p_deck_id text, p_cursor text default ''::text, p_limit integer default 50, p_include_total boolean default false)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with candidates as materialized (
    select card_row.user_id, card_row.id, card_row.note_id, card_row.revision, card_row.study_revision, card_row.variant_revision, card_row.updated_at
    from public.cards as card_row
    where card_row.user_id = (select auth.uid()) and card_row.deck_id = p_deck_id
      and card_row.deleted_at is null and card_row.id > coalesce(p_cursor, '')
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
    'nextCursor', coalesce((select max(id) from page), coalesce(p_cursor, '')),
    'hasMore', (select count(*) from candidates) > (select count(*) from page),
    'totalCount', case when p_include_total then (
      select count(*) from public.cards as total_row
      where total_row.user_id = (select auth.uid()) and total_row.deck_id = p_deck_id and total_row.deleted_at is null
    ) else null end
  );
$$;

create or replace function public.list_account_card_study_states(p_deck_ids text[], p_after_card_id text default null::text, p_limit integer default 2000)
returns table(card_id text, deck_id text, note_id text, status text, state text, due_at timestamptz, stability double precision,
  difficulty double precision, reps integer, lapses integer, interval_days double precision, learning_step_index integer,
  last_reviewed_at timestamptz, last_rating text, study_revision integer, active_variant_count integer, created_at timestamptz,
  stability_fast double precision)
language plpgsql
stable
set search_path = ''
as $$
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
$$;

create or replace function public.get_account_bootstrap(p_cursor text DEFAULT ''::text, p_limit integer DEFAULT 200, p_max_bytes integer DEFAULT 204800) RETURNS jsonb
language sql
stable
set search_path = ''
as $_$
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
      and deck_row.id > coalesce(p_cursor, '')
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
    'nextCursor', coalesce((select max(id) from page), coalesce(p_cursor, '')),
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
$_$;

create or replace function public.list_account_card_catalog(p_deck_id text, p_query text DEFAULT ''::text, p_sort_field text DEFAULT 'sortField'::text, p_sort_direction text DEFAULT 'asc'::text, p_cursor jsonb DEFAULT NULL::jsonb, p_limit integer DEFAULT 50, p_include_total boolean DEFAULT false, p_terms jsonb DEFAULT '[]'::jsonb, p_offset integer DEFAULT 0) RETURNS jsonb
language plpgsql
stable
set search_path = ''
as $_$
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
  deck_scope text[];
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
  -- Der erste unverneinte Stapelbegriff der obersten Ebene filtert über den Index statt Zeile für Zeile.
  select scope.position into scope_position
  from pg_catalog.jsonb_array_elements(terms) with ordinality as scope(term, position)
  where scope.term->>'kind' = 'deck' and not coalesce((scope.term->>'negated')::boolean, false)
  order by scope.position
  limit 1;
  if scope_position is not null then
    select pg_catalog.array_agg(scope_id) into deck_scope
    from pg_catalog.jsonb_array_elements_text(terms->(scope_position::integer - 1)->'ids') as scope_id;
    deck_scope := coalesce(deck_scope, '{}'::text[]);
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
                when 'deck' then catalog_row.deck_id in (select pg_catalog.jsonb_array_elements_text(leaf->'ids'))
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
                when 'notetype' then coalesce(catalog_row.note_type_id in (select pg_catalog.jsonb_array_elements_text(leaf->'ids')), false)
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
        and ($4 is null or (%1$s, catalog_row.id) %2$s (%4$s, coalesce($4->>'id', '')))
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
$_$;

create or replace function public.search_account_card_catalog(p_deck_ids text[], p_query text, p_sort_field text DEFAULT 'sortField'::text, p_sort_direction text DEFAULT 'asc'::text, p_limit integer DEFAULT 50, p_terms jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
language plpgsql
stable
set search_path = ''
as $_$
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
                when 'deck' then catalog_row.deck_id in (select pg_catalog.jsonb_array_elements_text(leaf->'ids'))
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
                when 'notetype' then coalesce(catalog_row.note_type_id in (select pg_catalog.jsonb_array_elements_text(leaf->'ids')), false)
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
$_$;
