-- Lernstand vor und nach einer Bewertung als typisierte Spalten statt `scheduler_before`/`scheduler_after` (jsonb):
-- halbiert die Bytes je Bewertung. Anki-`ease` entfällt, weder Statistik noch Scheduler lesen es.
-- `review_events_retention_idx` entfällt: Die Erstbewertung des Tages sucht der Trigger je Karte, das deckt
-- `review_events_user_card_answered_idx` gleich schnell; die Statistik liest `review_statistics_daily`.

drop index public.review_events_retention_idx;

create function pg_temp.snapshot_field(p_snapshot jsonb, p_key text)
returns text
language sql
immutable
as $$
  select coalesce(p_snapshot->'card', p_snapshot)->>p_key
$$;

create function pg_temp.snapshot_number(p_snapshot jsonb, p_key text)
returns numeric
language sql
immutable
as $$
  select case when pg_catalog.jsonb_typeof(coalesce(p_snapshot->'card', p_snapshot)->p_key) = 'number'
    then pg_temp.snapshot_field(p_snapshot, p_key)::numeric end
$$;

create function pg_temp.snapshot_time(p_snapshot jsonb, p_key text)
returns timestamptz
language sql
stable
as $$
  select case when pg_catalog.pg_input_is_valid(pg_temp.snapshot_field(p_snapshot, p_key), 'timestamptz')
    then pg_temp.snapshot_field(p_snapshot, p_key)::timestamptz end
$$;

create function pg_temp.snapshot_state(p_snapshot jsonb)
returns text
language sql
immutable
as $$
  select case when pg_temp.snapshot_field(p_snapshot, 'state') in ('new', 'learning', 'review', 'relearning')
    then pg_temp.snapshot_field(p_snapshot, 'state') end
$$;

alter table public.review_events
  add column before_due_at timestamptz,
  add column before_last_reviewed_at timestamptz,
  add column after_due_at timestamptz,
  add column after_last_reviewed_at timestamptz,
  add column before_interval_days real,
  add column before_interval_minutes integer,
  add column before_stability real,
  add column before_difficulty real,
  add column before_reps integer,
  add column before_lapses integer,
  add column after_interval_days real,
  add column after_interval_minutes integer,
  add column after_stability real,
  add column after_difficulty real,
  add column after_reps integer,
  add column after_lapses integer,
  add column before_learning_step smallint,
  add column after_learning_step smallint;

-- Eine einzige Umschreibung ohne Zeilentrigger: USING liest die alten jsonb-Werte, und die jsonb-Spalten werden selbst
-- zu den Zustandsspalten. Ein DROP COLUMN ließe ihre Bytes bis zur nächsten Umschreibung im Heap.
alter table public.review_events
  alter column before_due_at type timestamptz using pg_temp.snapshot_time(scheduler_before, 'dueAt'),
  alter column before_last_reviewed_at type timestamptz using pg_temp.snapshot_time(scheduler_before, 'lastReviewedAt'),
  alter column after_due_at type timestamptz using pg_temp.snapshot_time(scheduler_after, 'dueAt'),
  alter column after_last_reviewed_at type timestamptz using pg_temp.snapshot_time(scheduler_after, 'lastReviewedAt'),
  alter column before_interval_days type real using pg_temp.snapshot_number(scheduler_before, 'intervalDays'),
  alter column before_interval_minutes type integer using round(pg_temp.snapshot_number(scheduler_before, 'intervalMinutes')),
  alter column before_stability type real using pg_temp.snapshot_number(scheduler_before, 'stability'),
  alter column before_difficulty type real using pg_temp.snapshot_number(scheduler_before, 'difficulty'),
  alter column before_reps type integer using round(pg_temp.snapshot_number(scheduler_before, 'reps')),
  alter column before_lapses type integer using round(pg_temp.snapshot_number(scheduler_before, 'lapses')),
  alter column after_interval_days type real using pg_temp.snapshot_number(scheduler_after, 'intervalDays'),
  alter column after_interval_minutes type integer using round(pg_temp.snapshot_number(scheduler_after, 'intervalMinutes')),
  alter column after_stability type real using pg_temp.snapshot_number(scheduler_after, 'stability'),
  alter column after_difficulty type real using pg_temp.snapshot_number(scheduler_after, 'difficulty'),
  alter column after_reps type integer using round(pg_temp.snapshot_number(scheduler_after, 'reps')),
  alter column after_lapses type integer using round(pg_temp.snapshot_number(scheduler_after, 'lapses')),
  alter column before_learning_step type smallint using round(pg_temp.snapshot_number(scheduler_before, 'learningStepIndex')),
  alter column after_learning_step type smallint using round(pg_temp.snapshot_number(scheduler_after, 'learningStepIndex')),
  alter column scheduler_before type text using pg_temp.snapshot_state(scheduler_before),
  alter column scheduler_after type text using pg_temp.snapshot_state(scheduler_after);

alter table public.review_events rename column scheduler_before to before_state;
alter table public.review_events rename column scheduler_after to after_state;
alter table public.review_events
  add constraint review_events_before_state_check check (before_state in ('new', 'learning', 'review', 'relearning')),
  add constraint review_events_after_state_check check (after_state in ('new', 'learning', 'review', 'relearning'));

create or replace function private.prepare_review_statistics()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_time_zone text := 'UTC';
  profile_day_start integer := 0;
  previous_first public.review_events%rowtype;
begin
  if new.rating = 'manual' then
    new.retention_first := false;
    return new;
  end if;
  perform private.lock_account_sync(new.user_id);
  select
    coalesce(profile_row.timezone, 'UTC'),
    least(greatest(case
      when profile_row.scheduler_preferences->>'dayStartHour' ~ '^\d{1,2}$'
        then (profile_row.scheduler_preferences->>'dayStartHour')::integer
      else 0
    end, 0), 23)
  into profile_time_zone, profile_day_start
  from (select 1) as singleton
  left join public.profiles as profile_row on profile_row.id = new.user_id;

  new.statistics_day := ((new.answered_at at time zone profile_time_zone)
    - pg_catalog.make_interval(hours => profile_day_start))::date;
  new.statistics_hour := extract(hour from new.answered_at at time zone profile_time_zone)::integer;
  new.statistics_interval_days := greatest(coalesce(new.before_interval_days, 0), 0);
  new.statistics_category := case
    when coalesce(new.before_state, 'new') in ('new', 'learning') then 'learning'
    when new.before_state = 'relearning' then 'relearning'
    when new.statistics_interval_days >= 21 then 'mature'
    else 'young'
  end;
  new.retention_first := false;

  if new.statistics_interval_days >= 1 then
    select * into previous_first
    from public.review_events as review_row
    where review_row.user_id = new.user_id
      and review_row.card_id = new.card_id
      and review_row.statistics_day = new.statistics_day
      and review_row.retention_first
    order by review_row.answered_at, review_row.id
    limit 1
    for update;

    if previous_first.id is null then
      new.retention_first := true;
    elsif (new.answered_at, new.id) < (previous_first.answered_at, previous_first.id) then
      update public.review_events
      set retention_first = false
      where user_id = previous_first.user_id and id = previous_first.id;
      new.retention_first := true;
    end if;
  end if;
  return new;
end
$$;

create or replace function public.record_review_atomic(
  p_card_id text,
  p_study jsonb,
  p_card_updated_at timestamptz,
  p_variant_id text,
  p_variant_performance jsonb,
  p_variant_updated_at timestamptz,
  p_event jsonb,
  p_device_id text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  event_id text := p_event->>'id';
  event_answered_at timestamptz := (p_event->>'answered_at')::timestamptz;
  persisted_card public.cards%rowtype;
  persisted_variant public.card_variants%rowtype;
  persisted_event public.review_events%rowtype;
begin
  if current_user_id is null then
    raise exception 'Authentifizierung erforderlich.' using errcode = '42501';
  end if;
  if event_id is null or event_id = '' or p_device_id is null or p_device_id = '' or p_card_id is null
    or p_event->>'card_id' is distinct from p_card_id then
    raise exception 'Review-Mutation ist unvollständig.' using errcode = '22023';
  end if;
  -- Ein vor der Migration geladener Client sendet noch jsonb; ohne Abbruch landete die Bewertung ohne Lernstand und
  -- verließe seine Outbox. So wartet sie dort bis zum Neuladen.
  if p_event ? 'scheduler_before' or p_event ? 'scheduler_after' then
    raise exception 'Veraltetes Bewertungsformat; die App muss neu geladen werden.' using errcode = '22023';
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
    current_user_id, event_id, p_card_id, p_event->>'deck_id', p_variant_id, p_event->>'rating',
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
    study_extra = coalesce(p_study->'study_extra', '{}'::jsonb),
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
$$;

create or replace function public.get_account_bootstrap(
  p_cursor text default '',
  p_limit integer default 200,
  p_max_bytes integer default 204800
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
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
      coalesce((select max(sync_change_id) from public.card_catalog where user_id = (select auth.uid())), 0),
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
$$;
