-- Lernstand-Zusatzwerte als typisierte Spalten statt `cards.study_extra` (jsonb). `difficulty`, `interval_days` und
-- `durability_days` bleiben `double precision`: Der Katalog übernimmt sie, und die Suche vergleicht sie mit
-- eingegebenen Dezimalwerten wie 6.4, die `real` nicht exakt trifft. `stability` allein als `real` spart vor der
-- 8-Byte-Ausrichtung von `difficulty` nichts.
-- `schedulerVersion` entfällt, es gab nur einen Wert. Die Bänder `variant_ready` und `mastered` älterer Clients
-- zählte die Statistik als ausgereift; sie werden zu `mature`.

create function pg_temp.extra_number(p_extra jsonb, p_key text)
returns numeric
language sql
immutable
as $$
  select case when pg_catalog.jsonb_typeof(p_extra->p_key) = 'number' then (p_extra->>p_key)::numeric end
$$;

create function pg_temp.extra_time(p_extra jsonb, p_key text)
returns timestamptz
language sql
stable
as $$
  select case when pg_catalog.pg_input_is_valid(p_extra->>p_key, 'timestamptz') then (p_extra->>p_key)::timestamptz end
$$;

alter table public.cards alter column study_extra drop default;

alter table public.cards
  add column durability_days double precision,
  add column first_learning_at timestamptz,
  add column last_learning_step_at timestamptz,
  add column graduated_at timestamptz,
  add column stability_fast real not null default 0,
  add column desired_retention real not null default 0.93,
  add column interval_minutes integer,
  add column learning_day_key date,
  add column learning_success_count smallint not null default 0,
  add column variant_stage smallint not null default 0,
  add column is_graduated boolean not null default false;

-- Eine einzige Umschreibung ohne Zeilentrigger: USING liest die alten jsonb-Werte, und `study_extra` wird selbst zu
-- `maturity_band`. Ein DROP COLUMN ließe seine Bytes bis zur nächsten Umschreibung im Heap.
alter table public.cards
  alter column durability_days type double precision using pg_temp.extra_number(study_extra, 'durabilityDays'),
  alter column first_learning_at type timestamptz using pg_temp.extra_time(study_extra, 'firstLearningAt'),
  alter column last_learning_step_at type timestamptz using pg_temp.extra_time(study_extra, 'lastLearningStepAt'),
  alter column graduated_at type timestamptz using pg_temp.extra_time(study_extra, 'graduatedAt'),
  alter column stability_fast type real using coalesce(pg_temp.extra_number(study_extra, 'stabilityFast'), 0),
  alter column desired_retention type real using coalesce(pg_temp.extra_number(study_extra, 'desiredRetention'), 0.93),
  alter column interval_minutes type integer using round(pg_temp.extra_number(study_extra, 'intervalMinutes')),
  alter column learning_day_key type date using case
    when pg_catalog.pg_input_is_valid(study_extra->>'learningDayKey', 'date') then (study_extra->>'learningDayKey')::date
  end,
  alter column learning_success_count type smallint using coalesce(round(pg_temp.extra_number(study_extra, 'learningSuccessCount')), 0),
  alter column variant_stage type smallint using coalesce(round(pg_temp.extra_number(study_extra, 'variantStage')), 0),
  alter column is_graduated type boolean using coalesce(study_extra->'isGraduated' = 'true'::jsonb, false),
  alter column study_extra type text using case
    when study_extra->>'maturityBand' in ('new', 'learning', 'young', 'mature') then study_extra->>'maturityBand'
    when study_extra->>'maturityBand' in ('variant_ready', 'mastered') then 'mature'
    else 'new'
  end;

alter table public.cards rename column study_extra to maturity_band;
alter table public.cards
  alter column maturity_band set default 'new',
  add constraint cards_maturity_band_check check (maturity_band in ('new', 'learning', 'young', 'mature'));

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
    stability_fast = (p_study->>'stability_fast')::real,
    desired_retention = (p_study->>'desired_retention')::real,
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
$$;

create or replace function public.undo_review_atomic(
  p_event_id text,
  p_card_id text,
  p_study jsonb,
  p_card_updated_at timestamptz,
  p_variant_id text,
  p_variant_performance jsonb,
  p_variant_updated_at timestamptz,
  p_device_id text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  removed_event public.review_events%rowtype;
  persisted_card public.cards%rowtype;
  persisted_variant public.card_variants%rowtype;
begin
  if current_user_id is null then
    raise exception 'Authentifizierung erforderlich.' using errcode = '42501';
  end if;
  if p_event_id is null or p_event_id = '' or p_card_id is null or p_device_id is null or p_device_id = '' then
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
      stability_fast = (p_study->>'stability_fast')::real,
      desired_retention = (p_study->>'desired_retention')::real,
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
$$;

create or replace function public.get_account_statistics(
  p_deck_ids text[] default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_time_zone text default 'UTC',
  p_day_start_hour integer default 0
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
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
$$;

create or replace function private.refresh_card_catalog(p_user_id uuid, p_card_ids text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null or coalesce(pg_catalog.array_length(p_card_ids, 1), 0) = 0 then return; end if;
  perform private.lock_account_sync(p_user_id);
  delete from public.card_catalog as catalog_row
  where catalog_row.user_id = p_user_id
    and catalog_row.id = any(p_card_ids)
    and not exists (select 1 from public.cards as card_row where card_row.user_id = p_user_id and card_row.id = catalog_row.id);

  insert into public.card_catalog (
    user_id, id, deck_id, note_id, front_preview, sort_text, due_at, schedule_state, maturity_band,
    reviewable, marked, anki_flag, leeched, tag_keys, has_active_variants, active_variant_count, active_variant_id,
    body_revision, study_revision, dependency_revision, sync_change_id, deleted_at, created_at, updated_at,
    edited_at, content_kind, interval_days, difficulty, reps, lapses,
    first_reviewed_at, last_again_at, last_hard_at, last_good_at, last_easy_at, last_rescheduled_at,
    note_type_id, has_outdated_variants, prompt_ordinal, last_buried_at, last_unburied_at, durability_days, variant_refused
  )
  select
    card_row.user_id,
    card_row.id,
    card_row.deck_id,
    card_row.note_id,
    left(note_row.sort_text, 240),
    left(lower(note_row.sort_text), 128),
    card_row.due_at,
    card_row.state,
    card_row.maturity_band,
    card_row.deleted_at is null and card_row.status = 'active',
    note_row.marked,
    card_row.anki_flag,
    card_row.leeched_at is not null,
    private.tag_search_keys(note_row.content->'tags'),
    coalesce(variant_row.active_count, 0) > 0,
    coalesce(variant_row.active_count, 0),
    variant_row.active_id,
    card_row.revision,
    card_row.study_revision,
    note_row.revision + coalesce(variant_row.revision_total, 0),
    pg_catalog.nextval('public.account_sync_change_id_seq'::regclass),
    card_row.deleted_at,
    card_row.created_at,
    greatest(card_row.updated_at, note_row.updated_at, coalesce(variant_row.updated_at, card_row.updated_at)),
    note_row.updated_at,
    coalesce(nullif(note_row.content->'interaction'->>'kind', ''), 'reveal'),
    card_row.interval_days,
    card_row.difficulty,
    card_row.reps,
    card_row.lapses,
    history_row.first_reviewed_at,
    history_row.last_again_at,
    history_row.last_hard_at,
    history_row.last_good_at,
    history_row.last_easy_at,
    history_row.last_rescheduled_at,
    note_row.note_type_source_id,
    coalesce(variant_row.has_outdated, false),
    case
      when card_row.prompt_key in ('forward', 'choice') then 1
      when card_row.prompt_key = 'reverse' then 2
      when card_row.prompt_key ~ '^anki-[0-9]{1,6}$' then pg_catalog.substr(card_row.prompt_key, 6)::integer + 1
      when card_row.prompt_key ~ '^(cloze|io):[0-9]{1,6}$' then pg_catalog.split_part(card_row.prompt_key, ':', 2)::integer
    end,
    history_row.last_buried_at,
    history_row.last_unburied_at,
    card_row.durability_days,
    coalesce(card_row.variant_refusal->>'state' is not null and card_row.variant_refusal->>'contentRevision' = note_row.content_revision::text, false)
  from public.cards as card_row
  join public.notes as note_row on note_row.user_id = card_row.user_id and note_row.id = card_row.note_id
  left join lateral (
    select
      count(*) filter (where candidate.deleted_at is null and candidate.is_active and candidate.quality_status = 'active')::integer as active_count,
      (pg_catalog.array_agg(candidate.id order by candidate.updated_at desc, candidate.id)
        filter (where candidate.deleted_at is null and candidate.is_active and candidate.quality_status = 'active'))[1] as active_id,
      sum(candidate.revision)::integer as revision_total,
      max(candidate.updated_at) as updated_at,
      bool_or(candidate.deleted_at is null and candidate.meta->>'outdated' = 'true') as has_outdated
    from public.card_variants as candidate
    where candidate.user_id = card_row.user_id and candidate.card_id = card_row.id
  ) as variant_row on true
  left join lateral (
    select
      min(event_row.answered_at) filter (where event_row.rating <> 'manual') as first_reviewed_at,
      max(event_row.answered_at) filter (where event_row.rating = 'again') as last_again_at,
      max(event_row.answered_at) filter (where event_row.rating = 'hard') as last_hard_at,
      max(event_row.answered_at) filter (where event_row.rating = 'good') as last_good_at,
      max(event_row.answered_at) filter (where event_row.rating = 'easy') as last_easy_at,
      max(event_row.answered_at) filter (where event_row.rating = 'manual' and event_row.flags->>'kind' = 'manual_reschedule') as last_rescheduled_at,
      max(event_row.answered_at) filter (where event_row.rating = 'manual' and event_row.flags->>'kind' = 'manual_bury') as last_buried_at,
      max(event_row.answered_at) filter (where event_row.rating = 'manual' and event_row.flags->>'kind' = 'manual_unbury') as last_unburied_at
    from public.review_events as event_row
    where event_row.user_id = card_row.user_id and event_row.card_id = card_row.id
  ) as history_row on true
  where card_row.user_id = p_user_id and card_row.id = any(p_card_ids)
  on conflict (user_id, id) do update set
    deck_id = excluded.deck_id,
    note_id = excluded.note_id,
    front_preview = excluded.front_preview,
    sort_text = excluded.sort_text,
    due_at = excluded.due_at,
    schedule_state = excluded.schedule_state,
    maturity_band = excluded.maturity_band,
    reviewable = excluded.reviewable,
    marked = excluded.marked,
    anki_flag = excluded.anki_flag,
    leeched = excluded.leeched,
    tag_keys = excluded.tag_keys,
    has_active_variants = excluded.has_active_variants,
    active_variant_count = excluded.active_variant_count,
    active_variant_id = excluded.active_variant_id,
    body_revision = excluded.body_revision,
    study_revision = excluded.study_revision,
    dependency_revision = excluded.dependency_revision,
    sync_change_id = excluded.sync_change_id,
    deleted_at = excluded.deleted_at,
    created_at = excluded.created_at,
    updated_at = excluded.updated_at,
    edited_at = excluded.edited_at,
    content_kind = excluded.content_kind,
    interval_days = excluded.interval_days,
    difficulty = excluded.difficulty,
    reps = excluded.reps,
    lapses = excluded.lapses,
    first_reviewed_at = excluded.first_reviewed_at,
    last_again_at = excluded.last_again_at,
    last_hard_at = excluded.last_hard_at,
    last_good_at = excluded.last_good_at,
    last_easy_at = excluded.last_easy_at,
    last_rescheduled_at = excluded.last_rescheduled_at,
    note_type_id = excluded.note_type_id,
    has_outdated_variants = excluded.has_outdated_variants,
    prompt_ordinal = excluded.prompt_ordinal,
    last_buried_at = excluded.last_buried_at,
    last_unburied_at = excluded.last_unburied_at,
    durability_days = excluded.durability_days,
    variant_refused = excluded.variant_refused
  where (public.card_catalog.deck_id, public.card_catalog.note_id, public.card_catalog.front_preview,
    public.card_catalog.sort_text, public.card_catalog.due_at, public.card_catalog.schedule_state,
    public.card_catalog.maturity_band, public.card_catalog.reviewable, public.card_catalog.marked,
    public.card_catalog.anki_flag, public.card_catalog.leeched, public.card_catalog.tag_keys, public.card_catalog.has_active_variants,
    public.card_catalog.active_variant_count, public.card_catalog.active_variant_id,
    public.card_catalog.body_revision, public.card_catalog.study_revision, public.card_catalog.dependency_revision,
    public.card_catalog.deleted_at, public.card_catalog.created_at, public.card_catalog.updated_at,
    public.card_catalog.edited_at, public.card_catalog.content_kind, public.card_catalog.interval_days,
    public.card_catalog.difficulty, public.card_catalog.reps, public.card_catalog.lapses,
    public.card_catalog.first_reviewed_at, public.card_catalog.last_again_at, public.card_catalog.last_hard_at,
    public.card_catalog.last_good_at, public.card_catalog.last_easy_at, public.card_catalog.last_rescheduled_at,
    public.card_catalog.note_type_id, public.card_catalog.has_outdated_variants, public.card_catalog.prompt_ordinal,
    public.card_catalog.last_buried_at, public.card_catalog.last_unburied_at, public.card_catalog.durability_days,
    public.card_catalog.variant_refused)
  is distinct from
    (excluded.deck_id, excluded.note_id, excluded.front_preview, excluded.sort_text, excluded.due_at,
    excluded.schedule_state, excluded.maturity_band, excluded.reviewable, excluded.marked,
    excluded.anki_flag, excluded.leeched, excluded.tag_keys, excluded.has_active_variants,
    excluded.active_variant_count, excluded.active_variant_id, excluded.body_revision, excluded.study_revision,
    excluded.dependency_revision, excluded.deleted_at, excluded.created_at, excluded.updated_at,
    excluded.edited_at, excluded.content_kind, excluded.interval_days, excluded.difficulty, excluded.reps,
    excluded.lapses, excluded.first_reviewed_at, excluded.last_again_at, excluded.last_hard_at,
    excluded.last_good_at, excluded.last_easy_at, excluded.last_rescheduled_at,
    excluded.note_type_id, excluded.has_outdated_variants, excluded.prompt_ordinal,
    excluded.last_buried_at, excluded.last_unburied_at, excluded.durability_days, excluded.variant_refused);
end
$$;

drop function public.list_account_card_study_states(text[], text, integer);

create function public.list_account_card_study_states(
  p_deck_ids text[],
  p_after_card_id text default null,
  p_limit integer default 2000
)
returns table (
  card_id text,
  deck_id text,
  note_id text,
  status text,
  state text,
  due_at timestamptz,
  stability double precision,
  difficulty double precision,
  reps integer,
  lapses integer,
  interval_days double precision,
  learning_step_index integer,
  last_reviewed_at timestamptz,
  last_rating text,
  study_revision integer,
  active_variant_count integer,
  created_at timestamptz,
  stability_fast real
)
language plpgsql
stable
security invoker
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
      coalesce(catalog_row.active_variant_count, 0), card_row.created_at,
      card_row.stability_fast
    from public.cards as card_row
    left join public.card_catalog as catalog_row
      on catalog_row.user_id = card_row.user_id and catalog_row.id = card_row.id
    where card_row.user_id = current_user_id
      and card_row.deck_id = any(p_deck_ids)
      and card_row.deleted_at is null
      and (p_after_card_id is null or card_row.id > p_after_card_id)
    order by card_row.id
    limit least(greatest(coalesce(p_limit, 2000), 1), 5000);
end
$$;

revoke all on function public.list_account_card_study_states(text[], text, integer) from public, anon;
grant execute on function public.list_account_card_study_states(text[], text, integer) to authenticated, service_role;
