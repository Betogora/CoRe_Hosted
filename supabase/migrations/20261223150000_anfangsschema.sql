begin;

-- Das Anfangsschema (ADR-032 bis ADR-034, ADR-060): Inhalte (`notes`) und ihre planbaren Abfragen (`cards`) sind getrennt,
-- der Lernstand liegt in typisierten Kartenspalten. Zählwerte und Verläufe an Karten und Stapeln pflegen Trigger je
-- Anweisung statt je Zeile.

create extension if not exists pgcrypto;
create extension if not exists pg_trgm with schema extensions;

create schema private;
revoke all on schema private from public, anon, authenticated;

alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated, service_role;

create sequence public.account_sync_change_id_seq as bigint;

-- ========
-- Tabellen
-- ========
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  timezone text not null default 'Europe/Berlin',
  onboarding_complete boolean not null default false,
  scheduler_preferences jsonb not null default '{}'::jsonb,
  ui_preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.sync_devices (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  label text not null default 'Browser',
  last_seen_at timestamptz not null default now(),
  user_agent text not null default '',
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- `sync_change_id` steigt mit jeder Änderung einer Zeile und führt den Abgleich der Geräte. `revised_change_id` ist sein
-- Stand bei der letzten Bearbeitung (`revision`); Bewertungen und Zähler ändern nur `sync_change_id`.
create table public.decks (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  parent_deck_id uuid,
  name text not null,
  description text not null default '',
  source text not null check (source in ('manual', 'anki-apkg')),
  anki_deck_id text,
  hierarchy_path text[] not null default '{}'::text[],
  deck_settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sync_change_id bigint not null default 0 check (sync_change_id > 0),
  revised_change_id bigint not null default 0 check (revised_change_id < sync_change_id),
  revision integer not null default 1 check (revision >= 1),
  deleted_at timestamptz,
  updated_by_device_id uuid,
  primary key (user_id, id)
);
create index decks_user_sync_change_id_idx on public.decks (user_id, sync_change_id, id);

create table public.note_type_sources (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  anki_notetype_id text not null,
  name text not null,
  definition jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision >= 1),
  deleted_at timestamptz,
  updated_by_device_id uuid,
  sync_change_id bigint not null default 0 check (sync_change_id > 0),
  primary key (user_id, id)
);
create index note_type_sources_user_sync_change_id_idx on public.note_type_sources (user_id, sync_change_id, id);

create table public.notes (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  content jsonb not null,
  media jsonb not null default '{}'::jsonb,
  search_text text not null default '',
  sort_text text not null default '',
  source text not null check (source in ('manual', 'anki-apkg')),
  anki_guid text,
  note_type_source_id uuid,
  translator_id text,
  translator_version integer check (translator_version >= 1),
  marked boolean not null default false,
  content_revision integer not null default 1 check (content_revision >= 1),
  imported_content_revision integer check (imported_content_revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision >= 1),
  deleted_at timestamptz,
  updated_by_device_id uuid,
  imported_tags text[],
  search_fields jsonb not null default '[]'::jsonb,
  imported_anki_modified_at timestamptz,
  sync_change_id bigint not null default 0 check (sync_change_id > 0),
  revised_change_id bigint not null default 0 check (revised_change_id < sync_change_id),
  -- Die Abfragen des Inhalts, wie das Gerät sie bestimmt; null bei Inhalten von vor dem Umzug, bis sie sich ändern.
  prompt_keys text[],
  constraint notes_translator_check check ((translator_id is null) = (translator_version is null)),
  primary key (user_id, id),
  constraint notes_note_type_source_owner_fk foreign key (user_id, note_type_source_id) references public.note_type_sources (user_id, id)
);
create index notes_retranslation_idx on public.notes (user_id, translator_id, translator_version, id) where ((source = 'anki-apkg') and (deleted_at is null));
create index notes_search_text_trgm_idx on public.notes using gin (search_text extensions.gin_trgm_ops);
create index notes_user_anki_guid_idx on public.notes (user_id, anki_guid) where (anki_guid is not null);
create index notes_user_sync_change_id_idx on public.notes (user_id, sync_change_id, id);

create table public.note_sources (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  note_type_source_id uuid not null,
  fields jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision >= 1),
  deleted_at timestamptz,
  updated_by_device_id uuid,
  primary key (user_id, id),
  constraint note_sources_note_owner_fk foreign key (user_id, id) references public.notes (user_id, id) on delete cascade,
  constraint note_sources_note_type_source_owner_fk foreign key (user_id, note_type_source_id) references public.note_type_sources (user_id, id)
);

create table public.cards (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  note_id uuid not null,
  deck_id uuid not null,
  prompt_key text not null check (prompt_key ~ '^[a-z0-9][a-z0-9:-]*$'),
  anki_card_id text,
  status text not null default 'active' check (status in ('active', 'suspended')),
  anki_flag smallint not null default 0 check (anki_flag >= 0 and anki_flag <= 7),
  state text not null default 'new' check (state in ('new', 'learning', 'review', 'relearning')),
  due_at timestamptz not null,
  stability double precision not null default 0 check (stability >= 0),
  difficulty double precision not null default 5 check (difficulty >= 0),
  reps integer not null default 0 check (reps >= 0),
  lapses integer not null default 0 check (lapses >= 0),
  interval_days double precision not null default 0 check (interval_days >= 0),
  learning_step_index integer not null default 0 check (learning_step_index >= 0),
  last_reviewed_at timestamptz,
  last_rating text check (last_rating in ('again', 'hard', 'good', 'easy')),
  maturity_band text not null default 'new' check (maturity_band in ('new', 'learning', 'young', 'mature')),
  source_scheduler jsonb,
  study_revision integer not null default 0 check (study_revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision >= 1),
  deleted_at timestamptz,
  updated_by_device_id uuid,
  leeched_at timestamptz,
  variant_refusal jsonb check ((variant_refusal is null) or (jsonb_typeof(variant_refusal) = 'object')),
  durability_days double precision,
  first_learning_at timestamptz,
  last_learning_step_at timestamptz,
  graduated_at timestamptz,
  stability_fast double precision not null default 0,
  desired_retention double precision not null default 0.93,
  interval_minutes integer,
  learning_day_key date,
  learning_success_count smallint not null default 0,
  variant_stage smallint not null default 0,
  is_graduated boolean not null default false,
  sync_change_id bigint not null default 0 check (sync_change_id > 0),
  revised_change_id bigint not null default 0 check (revised_change_id < sync_change_id),
  active_variant_count integer not null default 0 check (active_variant_count >= 0),
  active_variant_id uuid,
  variant_revision integer not null default 0,
  has_outdated_variants boolean not null default false,
  first_reviewed_at timestamptz,
  last_again_at timestamptz,
  last_hard_at timestamptz,
  last_good_at timestamptz,
  last_easy_at timestamptz,
  last_rescheduled_at timestamptz,
  last_buried_at timestamptz,
  last_unburied_at timestamptz,
  primary key (user_id, id),
  constraint cards_deck_owner_fk foreign key (user_id, deck_id) references public.decks (user_id, id) on delete cascade,
  constraint cards_note_owner_fk foreign key (user_id, note_id) references public.notes (user_id, id) on delete cascade
);
create index cards_active_deck_due_idx on public.cards (user_id, deck_id, state, due_at) where ((status = 'active') and (deleted_at is null));
create unique index cards_note_prompt_key_idx on public.cards (user_id, note_id, prompt_key) where (deleted_at is null);
create index cards_user_deck_idx on public.cards (user_id, deck_id);
create index cards_user_note_idx on public.cards (user_id, note_id);
create index cards_user_sync_change_id_idx on public.cards (user_id, sync_change_id, id);

create table public.card_variants (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  card_id uuid not null,
  front text not null default '',
  back text not null default '',
  variant_level integer not null default 2 check (variant_level >= 1 and variant_level <= 3),
  is_active boolean not null default true,
  quality_status text not null default 'active' check (quality_status in ('draft', 'active', 'rejected', 'flagged', 'disabled')),
  content_hash text,
  performance jsonb not null default '{}'::jsonb,
  feedback jsonb not null default '[]'::jsonb,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision >= 1),
  deleted_at timestamptz,
  updated_by_device_id uuid,
  revised_change_id bigint not null default 0,
  primary key (user_id, id),
  constraint card_variants_card_owner_fk foreign key (user_id, card_id) references public.cards (user_id, id) on delete cascade
);
create index card_variants_user_card_idx on public.card_variants (user_id, card_id);

create table public.review_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  card_id uuid not null,
  deck_id uuid not null,
  variant_id uuid,
  rating text not null check (rating in ('again', 'hard', 'good', 'easy', 'manual')),
  answered_at timestamptz not null,
  response_time_ms integer check (response_time_ms >= 0),
  before_state text check (before_state in ('new', 'learning', 'review', 'relearning')),
  after_state text check (after_state in ('new', 'learning', 'review', 'relearning')),
  flags jsonb not null default '{}'::jsonb,
  statistics_day date not null default current_date,
  statistics_hour smallint not null default 0 check (statistics_hour >= 0 and statistics_hour <= 23),
  statistics_category text not null default 'learning' check (statistics_category in ('learning', 'relearning', 'young', 'mature')),
  statistics_interval_days numeric not null default 0 check (statistics_interval_days >= 0),
  retention_first boolean not null default false,
  created_at timestamptz not null default now(),
  created_by_device_id uuid,
  before_due_at timestamptz,
  before_last_reviewed_at timestamptz,
  after_due_at timestamptz,
  after_last_reviewed_at timestamptz,
  before_interval_days real,
  before_interval_minutes integer,
  before_stability real,
  before_difficulty real,
  before_reps integer,
  before_lapses integer,
  after_interval_days real,
  after_interval_minutes integer,
  after_stability real,
  after_difficulty real,
  after_reps integer,
  after_lapses integer,
  before_learning_step smallint,
  after_learning_step smallint,
  primary key (user_id, id),
  constraint review_events_card_owner_fk foreign key (user_id, card_id) references public.cards (user_id, id) on delete cascade,
  constraint review_events_deck_owner_fk foreign key (user_id, deck_id) references public.decks (user_id, id) on delete cascade
);
create index review_events_user_answered_idx on public.review_events (user_id, answered_at, id);
create index review_events_user_card_answered_idx on public.review_events (user_id, card_id, answered_at, id);

create table public.deck_study_summaries (
  user_id uuid not null references auth.users(id) on delete cascade,
  deck_id uuid not null,
  total_count integer not null default 0 check (total_count >= 0),
  new_count integer not null default 0 check (new_count >= 0),
  learning_count integer not null default 0 check (learning_count >= 0),
  mature_count integer not null default 0 check (mature_count >= 0),
  suspended_count integer not null default 0 check (suspended_count >= 0),
  active_variant_count integer not null default 0 check (active_variant_count >= 0),
  sync_change_id bigint not null check (sync_change_id > 0),
  deleted_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, deck_id),
  constraint deck_study_summaries_deck_owner_fk foreign key (user_id, deck_id) references public.decks (user_id, id) on delete cascade
);
create index deck_study_summaries_user_sync_change_id_idx on public.deck_study_summaries (user_id, sync_change_id, deck_id);

create table public.review_statistics_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  deck_id uuid not null,
  day_key date not null,
  review_count integer not null default 0 check (review_count >= 0),
  learning_count integer not null default 0 check (learning_count >= 0),
  relearning_count integer not null default 0 check (relearning_count >= 0),
  young_count integer not null default 0 check (young_count >= 0),
  mature_count integer not null default 0 check (mature_count >= 0),
  successful_count integer not null default 0 check (successful_count >= 0),
  timed_count integer not null default 0 check (timed_count >= 0),
  duration_ms bigint not null default 0 check (duration_ms >= 0),
  duration_learning_ms bigint not null default 0 check (duration_learning_ms >= 0),
  duration_relearning_ms bigint not null default 0 check (duration_relearning_ms >= 0),
  duration_young_ms bigint not null default 0 check (duration_young_ms >= 0),
  duration_mature_ms bigint not null default 0 check (duration_mature_ms >= 0),
  retention_young_count integer not null default 0 check (retention_young_count >= 0),
  retention_young_remembered integer not null default 0 check (retention_young_remembered >= 0),
  retention_mature_count integer not null default 0 check (retention_mature_count >= 0),
  retention_mature_remembered integer not null default 0 check (retention_mature_remembered >= 0),
  hourly_reviews jsonb not null default '{}'::jsonb,
  hourly_successful jsonb not null default '{}'::jsonb,
  rating_counts jsonb not null default '{}'::jsonb,
  primary key (user_id, deck_id, day_key),
  constraint review_statistics_daily_deck_owner_fk foreign key (user_id, deck_id) references public.decks (user_id, id) on delete cascade
);
create index review_statistics_daily_user_day_deck_idx on public.review_statistics_daily (user_id, day_key, deck_id);

create table public.media_files (
  user_id uuid not null references auth.users(id) on delete cascade,
  sha1 text not null,
  size bigint not null check (size >= 0),
  mime_type text not null default 'application/octet-stream',
  original_name text not null,
  storage_path text not null,
  created_at timestamptz not null default now(),
  constraint media_files_sha1_check check (sha1 ~ '^[0-9a-f]{40}$'),
  primary key (user_id, sha1)
);

create table public.note_media (
  user_id uuid not null references auth.users(id) on delete cascade,
  note_id uuid not null,
  sha1 text not null,
  primary key (user_id, note_id, sha1),
  constraint note_media_note_owner_fk foreign key (user_id, note_id) references public.notes (user_id, id) on delete cascade
);
create index note_media_user_sha1_idx on public.note_media (user_id, sha1);

-- Texte, die auf zwei Geräten verschieden geändert wurden: `text` ist die Fassung, die nicht in der Cloud steht. Jede
-- Zeile ist ein Feld; eine Entscheidung löscht die Zeilen des Inhalts oder der Variante.
create table public.sync_conflicts (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  entity_table text not null check (entity_table in ('notes', 'card_variants')),
  entity_id uuid not null,
  field_key text not null,
  text text not null,
  postponed boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table public.learning_summaries (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  deck_id uuid not null,
  document jsonb not null check (jsonb_typeof(document) = 'object' and pg_column_size(document) <= 1048576),
  revision integer not null default 1 check (revision >= 1),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, id),
  constraint learning_summaries_user_id_deck_id_fkey foreign key (user_id, deck_id) references public.decks (user_id, id) on delete cascade
);
create index learning_summaries_user_deck_idx on public.learning_summaries (user_id, deck_id);

create table public.learning_mind_maps (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  deck_id uuid not null,
  document jsonb not null check (jsonb_typeof(document) = 'object' and pg_column_size(document) <= 5242880),
  revision integer not null default 1 check (revision >= 1),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint learning_mind_maps_check check (deck_id = id),
  primary key (user_id, id),
  constraint learning_mind_maps_user_id_deck_id_fkey foreign key (user_id, deck_id) references public.decks (user_id, id) on delete cascade
);

create table public.learning_quizzes (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  deck_id uuid not null,
  document jsonb not null check (jsonb_typeof(document) = 'object' and pg_column_size(document) <= 2097152),
  revision integer not null default 1 check (revision >= 1),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, id),
  constraint learning_quizzes_user_id_deck_id_fkey foreign key (user_id, deck_id) references public.decks (user_id, id) on delete cascade
);
create index learning_quizzes_user_deck_idx on public.learning_quizzes (user_id, deck_id);

create table public.erratum_reports (
  id uuid primary key,
  created_at timestamptz not null default now(),
  kind text not null check (kind = 'feedback'),
  comment text not null check (char_length(comment) >= 1 and char_length(comment) <= 4000),
  status text not null default 'open' check (status in ('open', 'done', 'rejected')),
  release text not null check (char_length(release) >= 1 and char_length(release) <= 64),
  context jsonb not null check (jsonb_typeof(context) = 'object' and pg_column_size(context) <= 131072)
);
-- Was der Katalog der Geräte über einen Inhalt und eine Karte weiß; Abgleich und Lernvorrat liefern dieselbe Zeile.
create view private.catalog_notes with (security_invoker = true) as
  select note_row.user_id, note_row.id, note_row.sync_change_id, pg_catalog.jsonb_build_object(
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
  ) as row_data
  from public.notes as note_row;

create view private.catalog_cards with (security_invoker = true) as
  select card_row.user_id, card_row.id, card_row.sync_change_id, pg_catalog.jsonb_build_object(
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
  ) as row_data
  from public.cards as card_row;

-- =================
-- Abgeleitete Werte
-- =================
create function private.lock_account_sync(p_user_id uuid)
returns void
language sql security definer
set search_path = ''
as $function$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 1129270853));
$function$;

create function private.stamp_account_sync_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'Account-Zuordnung darf nicht geändert werden.' using errcode = '23514';
  end if;
  perform private.lock_account_sync(new.user_id);
  new.sync_change_id := pg_catalog.nextval('public.account_sync_change_id_seq'::regclass);
  return new;
end
$function$;

create function private.stamp_revision()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
declare
  unedited_card_columns constant text[] := array['variant_refusal', 'revision', 'updated_at', 'updated_by_device_id', 'sync_change_id'];
begin
  -- Dass sich eine Karte nicht umformulieren lässt, merkt sich CoRe beim Lernen; das ist keine Bearbeitung.
  if tg_op = 'INSERT' or new.revision is distinct from old.revision
    and (tg_table_name <> 'cards' or pg_catalog.to_jsonb(new) - unedited_card_columns is distinct from pg_catalog.to_jsonb(old) - unedited_card_columns) then
    perform private.lock_account_sync(new.user_id);
    new.revised_change_id := pg_catalog.nextval('public.account_sync_change_id_seq'::regclass);
  end if;
  return new;
end
$function$;

-- Eine zurückgelegte Fassung zählt wie eine Bearbeitung: Ein Gerät, das sie noch nicht kennt, löscht ihren Inhalt nicht mit.
create function private.stamp_shelved_text()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
begin
  perform private.lock_account_sync(new.user_id);
  if new.entity_table = 'notes' then
    update public.notes set revised_change_id = pg_catalog.nextval('public.account_sync_change_id_seq'::regclass), updated_by_device_id = null
    where user_id = new.user_id and id = new.entity_id;
  else
    update public.card_variants set revised_change_id = pg_catalog.nextval('public.account_sync_change_id_seq'::regclass), updated_by_device_id = null
    where user_id = new.user_id and id = new.entity_id;
  end if;
  return null;
end
$function$;

create function private.guard_account_owner()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'Account-Zuordnung darf nicht geändert werden.' using errcode = '23514';
  end if;
  return new;
end
$function$;

create function private.stamp_learning_document()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id or new.id is distinct from old.id or new.deck_id is distinct from old.deck_id then
      raise exception 'Konto, ID und Stapel eines Lerndokuments dürfen nicht geändert werden.' using errcode = '23514';
    end if;
    new.revision := old.revision + 1;
  else
    new.revision := 1;
  end if;
  new.updated_at := pg_catalog.now();
  return new;
end
$function$;

create function private.sync_note_media()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
begin
  delete from public.note_media as link_row
  using new_rows as note_row
  where link_row.user_id = note_row.user_id and link_row.note_id = note_row.id
    and not exists (
      select 1 from pg_catalog.jsonb_each_text(note_row.media) as entry(name, sha1)
      where entry.sha1 = link_row.sha1
    );
  insert into public.note_media (user_id, note_id, sha1)
  select distinct note_row.user_id, note_row.id, entry.sha1
  from new_rows as note_row
  cross join lateral pg_catalog.jsonb_each_text(note_row.media) as entry(name, sha1)
  where entry.sha1 ~ '^[0-9a-f]{40}$'
  on conflict do nothing;
  return null;
end
$function$;

create function private.card_summary_contribution(p_row public.cards, p_sign integer)
returns jsonb
language sql immutable
set search_path = ''
as $function$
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
$function$;

create function private.apply_deck_study_summary_deltas(p_deltas jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $function$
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
    if (delta.total = 0 and delta.new_count = 0 and delta.learning = 0 and delta.mature = 0
      and delta.suspended = 0 and delta.variants = 0)
      -- Beim Löschen des Kontos verschwinden die Karten nach ihm; eine Zusammenfassung ohne Konto ließe es nicht löschen.
      or not exists (select 1 from auth.users as account where account.id = delta.user_id) then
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
$function$;

create function private.refresh_deck_summaries_for_cards()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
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
$function$;

create function private.refresh_deck_summary_for_deck()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
begin
  perform private.lock_account_sync(new.user_id);
  insert into public.deck_study_summaries (user_id, deck_id, sync_change_id, deleted_at, updated_at)
  values (new.user_id, new.id, pg_catalog.nextval('public.account_sync_change_id_seq'::regclass), new.deleted_at, now())
  on conflict (user_id, deck_id) do update set
    sync_change_id = excluded.sync_change_id,
    deleted_at = excluded.deleted_at,
    updated_at = excluded.updated_at
  where public.deck_study_summaries.deleted_at is distinct from excluded.deleted_at;
  return null;
end
$function$;

create function private.refresh_card_variant_columns(p_user_id uuid, p_card_ids uuid[])
returns void
language sql security definer
set search_path = ''
as $function$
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
$function$;

create function private.refresh_cards_for_variants()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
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
$function$;

create function private.refresh_card_history(p_user_id uuid, p_card_ids uuid[])
returns void
language sql security definer
set search_path = ''
as $function$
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
$function$;

create function private.refresh_card_history_for_events()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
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
$function$;

create function private.jsonb_add_counts(p_left jsonb, p_right jsonb)
returns jsonb
language sql immutable
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_object_agg(entry_key, entry_value) filter (where entry_value > 0), '{}'::jsonb)
  from (
    select entry.key as entry_key, sum(entry.value::integer)::integer as entry_value
    from (
      select * from pg_catalog.jsonb_each_text(coalesce(p_left, '{}'::jsonb))
      union all
      select * from pg_catalog.jsonb_each_text(coalesce(p_right, '{}'::jsonb))
    ) as entry
    group by entry.key
  ) as summed;
$function$;

create function private.prepare_review_statistics()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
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
$function$;

create function private.apply_review_statistics(p_events jsonb, p_sign integer, p_retention_only boolean)
returns void
language plpgsql security definer
set search_path = ''
as $function$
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
        and exists (select 1 from auth.users as account where account.id = (entry->>'user_id')::uuid)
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
$function$;

create function private.review_statistics_after_insert()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
begin
  perform private.apply_review_statistics(
    coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(new_row)) from new_rows as new_row), '[]'::jsonb), 1, false);
  return null;
end
$function$;

create function private.review_statistics_after_update()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
begin
  perform private.apply_review_statistics(coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(old_row))
    from old_rows as old_row join new_rows as new_row using (user_id, id)
    where old_row.retention_first and not new_row.retention_first
  ), '[]'::jsonb), -1, true);
  perform private.apply_review_statistics(coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(new_row))
    from old_rows as old_row join new_rows as new_row using (user_id, id)
    where new_row.retention_first and not old_row.retention_first
  ), '[]'::jsonb), 1, true);
  return null;
end
$function$;

create function private.review_statistics_after_delete()
returns trigger
language plpgsql security definer
set search_path = ''
as $function$
begin
  -- Mit dem Konto verschwinden auch seine Tageswerte; sie vorher herunterzuzählen dauert bei großen Konten zu lange.
  if not exists (select 1 from old_rows as old_row join auth.users as account on account.id = old_row.user_id) then
    return null;
  end if;
  perform private.apply_review_statistics(
    coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(old_row)) from old_rows as old_row), '[]'::jsonb), -1, false);
  update public.review_events as review_row
  set retention_first = true
  from (
    select distinct on (candidate.user_id, candidate.card_id, candidate.statistics_day) candidate.user_id, candidate.id
    from old_rows as removed
    join public.review_events as candidate
      on candidate.user_id = removed.user_id and candidate.card_id = removed.card_id
     and candidate.statistics_day = removed.statistics_day
    where removed.retention_first and candidate.statistics_interval_days >= 1 and candidate.rating <> 'manual'
      and not exists (
        select 1 from public.review_events as kept
        where kept.user_id = candidate.user_id and kept.card_id = candidate.card_id
          and kept.statistics_day = candidate.statistics_day and kept.retention_first
      )
    order by candidate.user_id, candidate.card_id, candidate.statistics_day, candidate.answered_at, candidate.id
  ) as promoted
  where review_row.user_id = promoted.user_id and review_row.id = promoted.id;
  return null;
end
$function$;

create trigger sync_conflicts_stamp_text after insert on public.sync_conflicts for each row execute function private.stamp_shelved_text();
create trigger decks_revision before insert or update of revision on public.decks
  for each row execute function private.stamp_revision();
create trigger notes_revision before insert or update of revision on public.notes
  for each row execute function private.stamp_revision();
create trigger cards_revision before insert or update of revision on public.cards
  for each row execute function private.stamp_revision();
create trigger card_variants_revision before insert or update of revision on public.card_variants
  for each row execute function private.stamp_revision();
create trigger decks_stamp_account_sync_change before insert or update on public.decks
  for each row execute function private.stamp_account_sync_change();
create trigger decks_summary_after_delete_mark after update of deleted_at on public.decks
  for each row execute function private.refresh_deck_summary_for_deck();
create trigger decks_summary_after_insert after insert on public.decks
  for each row execute function private.refresh_deck_summary_for_deck();
create trigger note_type_sources_stamp_account_sync_change before insert or update on public.note_type_sources
  for each row execute function private.stamp_account_sync_change();
create trigger notes_media_after_insert after insert on public.notes
  referencing new table as new_rows
  for each statement execute function private.sync_note_media();
create trigger notes_media_after_update after update on public.notes
  referencing new table as new_rows
  for each statement execute function private.sync_note_media();
create trigger notes_stamp_account_sync_change before insert or update on public.notes
  for each row execute function private.stamp_account_sync_change();
create trigger note_sources_guard_account_owner before update on public.note_sources
  for each row execute function private.guard_account_owner();
create trigger cards_stamp_account_sync_change before insert or update on public.cards
  for each row execute function private.stamp_account_sync_change();
create trigger cards_summary_after_delete after delete on public.cards
  referencing old table as old_rows
  for each statement execute function private.refresh_deck_summaries_for_cards();
create trigger cards_summary_after_insert after insert on public.cards
  referencing new table as new_rows
  for each statement execute function private.refresh_deck_summaries_for_cards();
create trigger cards_summary_after_update after update on public.cards
  referencing old table as old_rows new table as new_rows
  for each statement execute function private.refresh_deck_summaries_for_cards();
create trigger card_variants_cards_after_delete after delete on public.card_variants
  referencing old table as old_rows
  for each statement execute function private.refresh_cards_for_variants();
create trigger card_variants_cards_after_insert after insert on public.card_variants
  referencing new table as new_rows
  for each statement execute function private.refresh_cards_for_variants();
create trigger card_variants_cards_after_update after update on public.card_variants
  referencing new table as new_rows
  for each statement execute function private.refresh_cards_for_variants();
create trigger card_variants_guard_account_owner before update on public.card_variants
  for each row execute function private.guard_account_owner();
create trigger review_events_card_history_after_delete after delete on public.review_events
  referencing old table as old_rows
  for each statement execute function private.refresh_card_history_for_events();
create trigger review_events_card_history_after_insert after insert on public.review_events
  referencing new table as new_rows
  for each statement execute function private.refresh_card_history_for_events();
create trigger review_events_card_history_after_update after update on public.review_events
  referencing old table as old_rows new table as new_rows
  for each statement execute function private.refresh_card_history_for_events();
create trigger review_events_guard_account_owner before update on public.review_events
  for each row execute function private.guard_account_owner();
create trigger review_events_prepare_statistics before insert on public.review_events
  for each row execute function private.prepare_review_statistics();
create trigger review_events_statistics_after_delete after delete on public.review_events
  referencing old table as old_rows
  for each statement execute function private.review_statistics_after_delete();
create trigger review_events_statistics_after_insert after insert on public.review_events
  referencing new table as new_rows
  for each statement execute function private.review_statistics_after_insert();
create trigger review_events_statistics_after_update after update on public.review_events
  referencing old table as old_rows new table as new_rows
  for each statement execute function private.review_statistics_after_update();
create trigger learning_summaries_stamp before insert or update on public.learning_summaries
  for each row execute function private.stamp_learning_document();
create trigger learning_mind_maps_stamp before insert or update on public.learning_mind_maps
  for each row execute function private.stamp_learning_document();
create trigger learning_quizzes_stamp before insert or update on public.learning_quizzes
  for each row execute function private.stamp_learning_document();

-- =====================
-- Schnittstelle der App
-- =====================
-- Eine bearbeitete Karte bleibt, auch wenn ein anderes Gerät sie gelöscht hat: Zu geschriebenen Zeilen kehrt zurück, was
-- in derselben Löschung verschwand, dazu die Stapel, in denen es liegt. p_written: [{id, was_deleted_at}].
create function private.restore_edited_graph(p_table text, p_written jsonb)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  current_user_id uuid := auth.uid();
  row_ids uuid[];
  row_times timestamptz[];
  card_ids uuid[] := array[]::uuid[];
  card_times timestamptz[] := array[]::timestamptz[];
  note_ids uuid[] := array[]::uuid[];
  note_times timestamptz[] := array[]::timestamptz[];
begin
  select pg_catalog.array_agg((entry.value->>'id')::uuid), pg_catalog.array_agg((entry.value->>'was_deleted_at')::timestamptz)
  into row_ids, row_times
  from pg_catalog.jsonb_array_elements(p_written) as entry
  where p_table in ('decks', 'cards') or entry.value->>'was_deleted_at' is not null;
  if row_ids is null then
    return;
  end if;

  if p_table = 'decks' then
    with recursive restored as (
      select written.id, written.removed_at from unnest(row_ids, row_times) as written(id, removed_at) where written.removed_at is not null
      union
      select child_row.id, restored.removed_at
      from restored
      join public.decks as child_row on child_row.user_id = current_user_id and child_row.parent_deck_id = restored.id and child_row.deleted_at = restored.removed_at
    )
    select coalesce(pg_catalog.array_agg(removed.note_id), '{}'), coalesce(pg_catalog.array_agg(removed.removed_at), '{}') into note_ids, note_times
    from (
      select distinct card_row.note_id, restored.removed_at
      from restored
      join public.cards as card_row on card_row.user_id = current_user_id and card_row.deck_id = restored.id and card_row.deleted_at = restored.removed_at
    ) as removed;
  elsif p_table = 'notes' then
    note_ids := row_ids;
    note_times := row_times;
  else
    if p_table = 'cards' then
      card_ids := row_ids;
      card_times := row_times;
    else
      select coalesce(pg_catalog.array_agg(card_row.id), '{}'), coalesce(pg_catalog.array_agg(card_row.deleted_at), '{}') into card_ids, card_times
      from public.cards as card_row
      where card_row.user_id = current_user_id
        and card_row.id in (select variant_row.card_id from public.card_variants as variant_row where variant_row.user_id = current_user_id and variant_row.id = any(row_ids));
    end if;
    select coalesce(pg_catalog.array_agg(note_row.id), '{}'), coalesce(pg_catalog.array_agg(note_row.deleted_at), '{}') into note_ids, note_times
    from public.notes as note_row
    where note_row.user_id = current_user_id and note_row.deleted_at is not null
      and note_row.id in (select card_row.note_id from public.cards as card_row where card_row.user_id = current_user_id and card_row.id = any(card_ids));
  end if;

  -- Ohne Gerät: Die Rückkehr ist keine Bearbeitung, auf der eine Änderung dieses Geräts aufbauen dürfte.
  update public.notes as note_row
  set deleted_at = null, revision = note_row.revision + 1, updated_by_device_id = null
  where note_row.user_id = current_user_id and note_row.id = any(note_ids) and note_row.deleted_at is not null;

  select card_ids || coalesce(pg_catalog.array_agg(card_row.id), '{}'), card_times || coalesce(pg_catalog.array_agg(card_row.deleted_at), '{}')
  into card_ids, card_times
  from unnest(note_ids, note_times) as removed(note_id, removed_at)
  join public.cards as card_row on card_row.user_id = current_user_id and card_row.note_id = removed.note_id and card_row.deleted_at = removed.removed_at;

  update public.cards as card_row
  set deleted_at = null, revision = card_row.revision + 1, updated_by_device_id = null
  where card_row.user_id = current_user_id and card_row.id = any(card_ids) and card_row.deleted_at is not null
    and not exists (
      select 1 from public.cards as sibling
      where sibling.user_id = card_row.user_id and sibling.note_id = card_row.note_id and sibling.prompt_key = card_row.prompt_key
        and sibling.id <> card_row.id and sibling.deleted_at is null
    );

  update public.card_variants as variant_row
  set deleted_at = null, revision = variant_row.revision + 1, updated_by_device_id = null
  from unnest(card_ids, card_times) as removed(card_id, removed_at)
  where variant_row.user_id = current_user_id and variant_row.card_id = removed.card_id and variant_row.deleted_at = removed.removed_at;

  with recursive holding as (
    select deck_row.id, deck_row.parent_deck_id
    from public.decks as deck_row
    where deck_row.user_id = current_user_id
      and (p_table = 'decks' and deck_row.id = any(row_ids)
        or deck_row.id in (select card_row.deck_id from public.cards as card_row where card_row.user_id = current_user_id and card_row.id = any(card_ids)))
    union
    select parent_row.id, parent_row.parent_deck_id
    from holding
    join public.decks as parent_row on parent_row.user_id = current_user_id and parent_row.id = holding.parent_deck_id
  )
  update public.decks as deck_row
  set deleted_at = null, revision = deck_row.revision + 1, updated_by_device_id = null
  from holding
  where deck_row.user_id = current_user_id and deck_row.id = holding.id and deck_row.deleted_at is not null;
end
$function$;

create function public.get_account_bootstrap(p_cursor text default '', p_limit integer default 200, p_max_bytes integer default 204800)
returns jsonb
language sql stable
set search_path = ''
as $function$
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
      select count(distinct conflict_row.entity_id) from public.sync_conflicts as conflict_row
      where conflict_row.user_id = (select auth.uid()) and (
        exists (select 1 from public.notes as note_row
          where note_row.user_id = conflict_row.user_id and note_row.id = conflict_row.entity_id and note_row.deleted_at is null)
        or exists (select 1 from public.card_variants as variant_row
          where variant_row.user_id = conflict_row.user_id and variant_row.id = conflict_row.entity_id and variant_row.deleted_at is null)
      )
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
$function$;

create function public.get_account_due_forecast()
returns jsonb
language sql stable
set search_path = ''
as $function$
  with learning_range as materialized (
    select time_zone, day_start_hour,
      (((now() at time zone time_zone) - pg_catalog.make_interval(hours => day_start_hour))::date + 1)::timestamp
        + pg_catalog.make_interval(hours => day_start_hour) as local_ends_at
    from (
      select
        coalesce(profile_row.timezone, 'UTC') as time_zone,
        least(greatest(case
          when profile_row.scheduler_preferences->>'dayStartHour' ~ '^\d{1,2}$'
            then (profile_row.scheduler_preferences->>'dayStartHour')::integer
          else 0
        end, 0), 23) as day_start_hour
      from (select 1) as singleton
      left join public.profiles as profile_row on profile_row.id = (select auth.uid())
    ) as context
  ), bounds as materialized (
    select time_zone, day_start_hour, local_ends_at at time zone time_zone as ends_at from learning_range
  )
  select pg_catalog.jsonb_build_object(
    'contextKey', (select time_zone || ':' || day_start_hour::text from bounds),
    'forecastByDay', coalesce((
      select pg_catalog.jsonb_object_agg(day_key, due_count order by day_key)
      from (
        select ((card_row.due_at at time zone bounds.time_zone)
                  - pg_catalog.make_interval(hours => bounds.day_start_hour))::date::text as day_key,
               count(*)::integer as due_count
        from public.cards as card_row, bounds
        where card_row.user_id = (select auth.uid())
          and card_row.status = 'active'
          and card_row.deleted_at is null
          and card_row.state <> 'new'
          and card_row.due_at >= bounds.ends_at
          and card_row.due_at < bounds.ends_at + interval '365 days'
        group by 1
      ) as forecast
    ), '{}'::jsonb),
    'generatedAt', now()
  );
$function$;

create function public.pull_account_catalog_delta(p_cursor bigint default 0, p_limit integer default 500, p_max_bytes integer default 1048576)
returns jsonb
language sql stable
set search_path = ''
as $function$
  with account_changes as materialized (
    (select deck_row.sync_change_id, 'decks'::text as table_name, deck_row.id, pg_catalog.to_jsonb(deck_row) as row_data
      from public.decks as deck_row
      where deck_row.user_id = (select auth.uid()) and deck_row.sync_change_id > greatest(p_cursor, 0)
      order by deck_row.sync_change_id, deck_row.id limit least(greatest(p_limit, 1), 5000) + 1)
    union all
    (select note_row.sync_change_id, 'notes', note_row.id, note_row.row_data
      from private.catalog_notes as note_row
      where note_row.user_id = (select auth.uid()) and note_row.sync_change_id > greatest(p_cursor, 0)
      order by note_row.sync_change_id, note_row.id limit least(greatest(p_limit, 1), 5000) + 1)
    union all
    (select card_row.sync_change_id, 'cards', card_row.id, card_row.row_data
      from private.catalog_cards as card_row
      where card_row.user_id = (select auth.uid()) and card_row.sync_change_id > greatest(p_cursor, 0)
      order by card_row.sync_change_id, card_row.id limit least(greatest(p_limit, 1), 5000) + 1)
    union all
    (select summary_row.sync_change_id, 'deck_study_summaries', summary_row.deck_id, pg_catalog.to_jsonb(summary_row)
      from public.deck_study_summaries as summary_row
      where summary_row.user_id = (select auth.uid()) and summary_row.sync_change_id > greatest(p_cursor, 0)
      order by summary_row.sync_change_id, summary_row.deck_id limit least(greatest(p_limit, 1), 5000) + 1)
    union all
    (select type_row.sync_change_id, 'note_type_sources', type_row.id, pg_catalog.to_jsonb(type_row)
      from public.note_type_sources as type_row
      where type_row.user_id = (select auth.uid()) and type_row.sync_change_id > greatest(p_cursor, 0)
      order by type_row.sync_change_id, type_row.id limit least(greatest(p_limit, 1), 5000) + 1)
  ), candidates as materialized (
    select change_row.sync_change_id, change_row.table_name, change_row.id, change_row.row_data
    from account_changes as change_row
    order by change_row.sync_change_id, change_row.table_name, change_row.id
    limit least(greatest(p_limit, 1), 5000) + 1
  ), ranked as materialized (
    select candidates.*,
      pg_catalog.row_number() over (order by sync_change_id, table_name, id) as position,
      pg_catalog.sum(pg_catalog.octet_length(row_data::text)) over (order by sync_change_id, table_name, id) as cumulative_bytes
    from candidates
  ), page as materialized (
    select * from ranked
    where position <= least(greatest(p_limit, 1), 5000)
      and (cumulative_bytes <= least(greatest(p_max_bytes, 65536), 4194304) or position = 1)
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
$function$;

-- Die nächsten Karten einer Lernrunde über diese Stapel als Katalogzeilen, damit ein Gerät schon lernt, während sein
-- Katalog noch lädt: erst Fälliges, dann neue Karten, dann später Fälliges.
create function public.list_study_catalog(p_deck_ids uuid[])
returns jsonb
language sql stable
set search_path = ''
as $function$
  with next_cards as materialized (
    select candidate.id, candidate.note_id
    from pg_catalog.unnest(p_deck_ids) as requested(deck_id)
    cross join pg_catalog.unnest(array['new', 'learning', 'review', 'relearning']) as phase(state)
    cross join lateral (
      select card_row.id, card_row.note_id, card_row.due_at
      from public.cards as card_row
      where card_row.user_id = (select auth.uid()) and card_row.deck_id = requested.deck_id and card_row.state = phase.state
        and card_row.status = 'active' and card_row.deleted_at is null
      order by card_row.due_at, card_row.id
      limit 50
    ) as candidate
    order by case when phase.state = 'new' then 1 when candidate.due_at <= pg_catalog.now() then 0 else 2 end, candidate.due_at, candidate.id
    limit 200
  )
  select pg_catalog.jsonb_build_object(
    'notes', coalesce((
      select pg_catalog.jsonb_agg(note_row.row_data order by note_row.id) from private.catalog_notes as note_row
      where note_row.user_id = (select auth.uid()) and note_row.id in (select next_cards.note_id from next_cards)
    ), '[]'::jsonb),
    'cards', coalesce((
      select pg_catalog.jsonb_agg(card_row.row_data order by card_row.id) from private.catalog_cards as card_row
      where card_row.user_id = (select auth.uid()) and card_row.id in (select next_cards.id from next_cards)
    ), '[]'::jsonb)
  )
$function$;

create function public.hydrate_account_cards(p_card_ids uuid[], p_note_ids uuid[] default '{}'::uuid[])
returns jsonb
language plpgsql stable
set search_path = ''
as $function$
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
$function$;

create function public.apply_entity_mutations(p_table text, p_rows jsonb, p_device_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  current_user_id uuid := auth.uid();
  identity_columns constant text[] := array['id', 'user_id', 'created_at', 'updated_at', 'sync_change_id', 'revised_change_id', 'revision', 'updated_by_device_id'];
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
    when 'notes' then array['search_text', 'search_fields', 'sort_text', 'prompt_keys']
    when 'cards' then card_study_columns || card_summary_columns
    when 'card_variants' then array['performance', 'content_hash']
    else '{}'::text[] end;
  sent_columns text[];
  unsent_columns text[];
  assignments text;
  insert_columns text;
  insert_values text;
  written_ids uuid[];
  result jsonb;
begin
  if current_user_id is null then
    raise exception 'Authentifizierung erforderlich.' using errcode = '42501';
  end if;
  if p_table is null or p_table <> all (array['decks', 'notes', 'cards', 'card_variants']) then
    raise exception 'Tabelle % ist nicht revisioniert.', p_table using errcode = '22023';
  end if;
  if p_device_id is null or pg_catalog.jsonb_typeof(p_rows) is distinct from 'array' then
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

  -- Erst das Konto, dann seine Zeilen: So warten zwei Geräte aufeinander, statt sich gegenseitig zu sperren.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(current_user_id::text, 1129270853));

  execute pg_catalog.format($statement$
    with input as (
      select entry.ordinality as position,
        (entry.value->'row'->>'id')::uuid as id,
        (entry.value->>'base_revision')::integer as base_revision,
        least(coalesce((entry.value->>'changed_at')::timestamptz, now()), now()) as changed_at,
        pg_catalog.jsonb_populate_record(null::public.%1$I, coalesce(entry.value->'row', '{}'::jsonb) || pg_catalog.jsonb_build_object('user_id', $1)) as desired
      from pg_catalog.jsonb_array_elements($2) with ordinality as entry
    ),
    remote as materialized (
      select stored.* from public.%1$I as stored
      where stored.user_id = $1 and stored.id in (select input.id from input)
      for update
    ),
    decided as (
      select input.*, case when remote.id is not null then pg_catalog.to_jsonb(remote.*) end as remote_row,
        case
          -- Dieselbe Karte gab es schon, von einem anderen Gerät oder vor ihrer Löschung; ihr Anlagedatum und Lernstand gelten.
          when remote.id is not null and (input.desired).created_at is distinct from remote.created_at then 'changed'
          when remote.id is not null and (pg_catalog.to_jsonb(input.desired) - $4) = (pg_catalog.to_jsonb(remote.*) - $4)
            -- Auch eine Bewertung, die das Gerät wegen seiner wartenden Änderung übergangen hat, kommt so noch an.
            and %7$s then 'idempotent'
          when remote.id is not null and remote.revision is distinct from input.base_revision
            -- Schrieb zuletzt dieses Gerät, ging nur die Antwort an es verloren; seine Änderung baut darauf auf.
            and remote.updated_by_device_id is distinct from $3 then 'changed'
          when %5$s then 'superseded'
          when remote.id is null then 'insert'
          else 'update' end as action
      from input left join remote on remote.id = input.id
    ),
    inserted as (
      insert into public.%1$I as stored (user_id, %2$s, revision, updated_by_device_id, updated_at)
      select $1, %3$s, 1, $3, changed_at from decided where decided.action = 'insert'
      on conflict (user_id, id) do nothing
      returning stored.id, stored.revision, stored.updated_at, stored.deleted_at, stored.updated_by_device_id
    ),
    updated as (
      update public.%1$I as stored set %4$s, revision = stored.revision + 1, updated_by_device_id = $3, updated_at = decided.changed_at
      from decided
      where decided.action = 'update' and stored.user_id = $1 and stored.id = decided.id
      returning stored.id, stored.revision, stored.updated_at, stored.deleted_at, stored.updated_by_device_id
    ),
    written as (
      select inserted.* from inserted union all select updated.* from updated
    )
    select coalesce(pg_catalog.jsonb_agg(
      case
        when decided.action in ('changed', 'superseded') then pg_catalog.jsonb_build_object('id', decided.id, 'status', decided.action, 'row',
          case decided.action when 'changed' then decided.remote_row else (%6$s) end)
        when decided.action = 'idempotent' then pg_catalog.jsonb_build_object('id', decided.id, 'status', 'idempotent', 'row',
          pg_catalog.jsonb_build_object('id', decided.id, 'revision', decided.remote_row->'revision', 'updated_at', decided.remote_row->'updated_at',
            'deleted_at', decided.remote_row->'deleted_at', 'updated_by_device_id', decided.remote_row->'updated_by_device_id'))
        when written.id is null then pg_catalog.jsonb_build_object('id', decided.id, 'status', 'retry')
        else pg_catalog.jsonb_build_object('id', decided.id, 'status', 'applied', 'row', pg_catalog.to_jsonb(written.*), 'was_deleted_at', decided.remote_row->'deleted_at')
      end order by decided.position), '[]'::jsonb)
    from decided left join written on written.id = decided.id
  $statement$, p_table, insert_columns, insert_values, coalesce(assignments, 'id = stored.id'),
    -- Je Inhalt gibt es zu einer Abfrage nur eine Karte; hat ein anderes Gerät sie schon angelegt, bleibt dessen Karte.
    case when p_table = 'cards' then $superseded$(remote.id is null or remote.deleted_at is not null) and exists (
      select 1 from public.cards as sibling
      where sibling.user_id = $1 and sibling.note_id = (input.desired).note_id and sibling.prompt_key = (input.desired).prompt_key
        and sibling.id <> input.id and sibling.deleted_at is null)$superseded$ else 'false' end,
    case when p_table = 'cards' then $sibling$select pg_catalog.to_jsonb(sibling.*) from public.cards as sibling
      where sibling.user_id = $1 and sibling.note_id = (decided.desired).note_id and sibling.prompt_key = (decided.desired).prompt_key
        and sibling.id <> decided.id and sibling.deleted_at is null$sibling$ else 'null::jsonb' end,
    case p_table when 'cards' then '(input.desired).study_revision >= remote.study_revision'
      when 'card_variants' then '(input.desired).performance = remote.performance' else 'true' end)
  into result
  using current_user_id, p_rows, p_device_id, derived_columns || coalesce(unsent_columns, '{}'::text[]);

  -- Zwei Geräte haben zwei Stapel ineinander verschoben: Der Kreis öffnet sich beim zuletzt gesendeten.
  while p_table = 'decks' loop
    update public.decks as deck_row
    set parent_deck_id = null, revision = deck_row.revision + 1, updated_by_device_id = null
    where deck_row.user_id = current_user_id and deck_row.parent_deck_id is not null
      and deck_row.id = (
        select closing.id
        from pg_catalog.jsonb_array_elements(result) with ordinality as entry(value, position)
        cross join lateral (select (entry.value->>'id')::uuid as id) as closing
        where exists (
          with recursive above as (
            select start_row.parent_deck_id as id from public.decks as start_row where start_row.user_id = current_user_id and start_row.id = closing.id
            union
            select parent_row.parent_deck_id
            from above
            join public.decks as parent_row on parent_row.user_id = current_user_id and parent_row.id = above.id
          )
          select 1 from above where above.id = closing.id
        )
        order by entry.position desc
        limit 1
      );
    exit when not found;
  end loop;

  perform private.restore_edited_graph(p_table, (
    select pg_catalog.jsonb_agg(entry.value) from pg_catalog.jsonb_array_elements(result) as entry
    where entry.value->>'status' = 'applied' and entry.value->'row'->>'deleted_at' is null
  ));

  -- Mit einer Abfrage geht ihre Karte: beim Schreiben des Inhalts, der nicht mehr nach ihr fragt, und beim Schreiben der
  -- Karte, deren Abfrage ein anderes Gerät inzwischen entfernt hat.
  if p_table in ('notes', 'cards') then
    select pg_catalog.array_agg((outcome.value->>'id')::uuid) into written_ids
    from pg_catalog.jsonb_array_elements(result) as outcome where outcome.value->>'status' in ('applied', 'idempotent');
    if p_table = 'notes' then
      select pg_catalog.array_agg(card_row.id) into written_ids
      from public.cards as card_row
      where card_row.user_id = current_user_id and card_row.note_id = any(written_ids) and card_row.deleted_at is null;
    end if;
    with removed as (
      update public.cards as card_row
      set deleted_at = now(), updated_at = now(), updated_by_device_id = p_device_id, revision = card_row.revision + 1
      from public.notes as note_row
      where card_row.user_id = current_user_id and card_row.id = any(written_ids) and card_row.deleted_at is null
        and note_row.user_id = current_user_id and note_row.id = card_row.note_id
        and pg_catalog.cardinality(note_row.prompt_keys) > 0 and card_row.prompt_key <> all(note_row.prompt_keys)
      returning card_row.id
    )
    update public.card_variants as variant_row
    set deleted_at = now(), updated_at = now(), updated_by_device_id = p_device_id, revision = variant_row.revision + 1
    from removed
    where variant_row.user_id = current_user_id and variant_row.card_id = removed.id and variant_row.deleted_at is null;
  end if;
  return result;
end
$function$;

-- Löscht Stapel samt Unterstapeln und Karten, Inhalte samt Karten, einzelne Karten und Varianten. p_rows:
-- [{table, id, deleted_at, seen, deck_ids}]. `seen` ist der Katalogstand, den das Gerät beim Löschen kannte: Was ein
-- anderes Gerät danach angelegt oder bearbeitet hat, bleibt mit seinen Stapeln stehen; ohne `seen` gilt die Löschung
-- unbedingt. `deck_ids` nennt die Stapel, die im gelöschten Stapel lagen.
create function public.delete_account_entities(p_rows jsonb, p_device_id uuid)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  current_user_id uuid := auth.uid();
  request record;
  removed_at timestamptz;
  doomed_decks uuid[];
  scope_cards uuid[];
  scope_notes uuid[];
  kept_notes uuid[];
  doomed_cards uuid[];
  added_cards jsonb;
  kept_decks uuid[];
begin
  if current_user_id is null then
    raise exception 'Authentifizierung erforderlich.' using errcode = '42501';
  end if;
  if p_device_id is null or pg_catalog.jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Löschung ist unvollständig.' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_rows) as entry
    where entry.value->>'id' is null or entry.value->>'deleted_at' is null
      or coalesce(entry.value->>'table', '') <> all (array['decks', 'notes', 'cards', 'card_variants'])
  ) then
    raise exception 'Löschung ist unvollständig.' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(current_user_id::text, 1129270853));

  for request in
    select entry.deleted_at, entry.seen,
      coalesce(pg_catalog.array_agg(entry.id) filter (where entry."table" = 'decks'), '{}') as root_ids,
      coalesce((
        select pg_catalog.array_agg(known.id::uuid)
        from pg_catalog.jsonb_array_elements(p_rows) as deck_entry
        cross join lateral pg_catalog.jsonb_array_elements_text(deck_entry.value->'deck_ids') as known(id)
        where deck_entry.value->>'table' = 'decks' and (deck_entry.value->>'deleted_at')::timestamptz = entry.deleted_at
      ), '{}') as known_deck_ids,
      coalesce(pg_catalog.array_agg(entry.id) filter (where entry."table" = 'notes'), '{}') as note_ids,
      coalesce(pg_catalog.array_agg(entry.id) filter (where entry."table" = 'cards'), '{}') as card_ids,
      coalesce(pg_catalog.array_agg(entry.id) filter (where entry."table" = 'card_variants'), '{}') as variant_ids
    from pg_catalog.jsonb_to_recordset(p_rows) as entry("table" text, id uuid, deleted_at timestamptz, seen bigint)
    group by entry.deleted_at, entry.seen
    order by entry.deleted_at
  loop
    removed_at := least(request.deleted_at, now());

    with recursive tree as (
      select deck_row.id from public.decks as deck_row
      where deck_row.user_id = current_user_id and deck_row.id = any(request.root_ids) and deck_row.deleted_at is null
      union
      select child_row.id
      from tree
      join public.decks as child_row on child_row.user_id = current_user_id and child_row.parent_deck_id = tree.id
      where child_row.id = any(request.known_deck_ids) and child_row.deleted_at is null
    )
    select coalesce(pg_catalog.array_agg(tree.id), '{}') into doomed_decks from tree;

    select coalesce(pg_catalog.array_agg(card_row.id), '{}'), coalesce(pg_catalog.array_agg(distinct card_row.note_id), '{}') || request.note_ids
    into scope_cards, scope_notes
    from public.cards as card_row
    where card_row.user_id = current_user_id and card_row.deleted_at is null
      and (card_row.deck_id = any(doomed_decks) or card_row.note_id = any(request.note_ids) or card_row.id = any(request.card_ids));

    kept_notes := '{}';
    if request.seen is not null then
      select coalesce(pg_catalog.array_agg(edited.note_id), '{}') into kept_notes
      from (
        select note_row.id as note_id
        from public.notes as note_row
        where note_row.user_id = current_user_id and note_row.id = any(scope_notes) and note_row.deleted_at is null
          and note_row.revised_change_id > request.seen and note_row.updated_by_device_id is distinct from p_device_id
        union
        select card_row.note_id
        from public.cards as card_row
        where card_row.user_id = current_user_id and card_row.id = any(scope_cards)
          and card_row.revised_change_id > request.seen and card_row.updated_by_device_id is distinct from p_device_id
        union
        select card_row.note_id
        from public.card_variants as variant_row
        join public.cards as card_row on card_row.user_id = variant_row.user_id and card_row.id = variant_row.card_id
        where variant_row.user_id = current_user_id and variant_row.card_id = any(scope_cards) and variant_row.deleted_at is null
          and variant_row.revised_change_id > request.seen and variant_row.updated_by_device_id is distinct from p_device_id
          -- KI-Varianten entstehen beim Lernen; erst wer eine ändert, hat bearbeitet.
          and (variant_row.revision > 1 or variant_row.meta->>'generationSource' is distinct from 'ai_generated' or variant_row.meta ? 'editedAt')
      ) as edited;
    end if;

    select coalesce(pg_catalog.array_agg(card_row.id), '{}') into doomed_cards
    from public.cards as card_row
    where card_row.user_id = current_user_id and card_row.id = any(scope_cards) and card_row.note_id <> all(kept_notes);

    update public.card_variants as variant_row
    set deleted_at = removed_at, updated_at = removed_at, updated_by_device_id = p_device_id, revision = variant_row.revision + 1
    where variant_row.user_id = current_user_id and variant_row.deleted_at is null
      and (variant_row.card_id = any(doomed_cards)
        or variant_row.id = any(request.variant_ids)
          and (request.seen is null or variant_row.revised_change_id <= request.seen or variant_row.updated_by_device_id = p_device_id));

    update public.cards as card_row
    set deleted_at = removed_at, updated_at = removed_at, updated_by_device_id = p_device_id, revision = card_row.revision + 1
    where card_row.user_id = current_user_id and card_row.id = any(doomed_cards) and card_row.deleted_at is null;

    -- Die übrigen Karten eines Inhalts hat inzwischen ein anderes Gerät gelöscht, ohne die spätere Bearbeitung zu kennen;
    -- mit der letzten Karte ginge sie verloren.
    perform private.restore_edited_graph('cards', (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', card_row.id, 'was_deleted_at', card_row.deleted_at))
      from public.cards as card_row
      join public.notes as note_row on note_row.user_id = card_row.user_id and note_row.id = card_row.note_id
      where card_row.user_id = current_user_id and card_row.note_id = any(scope_notes) and card_row.note_id <> all(request.note_ids)
        and card_row.deleted_at is not null and card_row.updated_by_device_id is distinct from p_device_id
        and card_row.revised_change_id > request.seen
        and note_row.deleted_at is null and note_row.revised_change_id > card_row.revised_change_id
        and not exists (
          select 1 from public.cards as remaining
          where remaining.user_id = card_row.user_id and remaining.note_id = card_row.note_id and remaining.deleted_at is null
        )
    ));

    -- Das löschende Gerät kann eine Abfrage ergänzt haben, ohne ihre Karte noch zu senden.
    with added as (
      insert into public.cards (user_id, id, note_id, deck_id, prompt_key, due_at)
      select current_user_id, gen_random_uuid(), note_row.id, place.deck_id, asked.prompt_key, now()
      from public.notes as note_row
      cross join lateral unnest(note_row.prompt_keys) as asked(prompt_key)
      cross join lateral (
        select card_row.deck_id from public.cards as card_row
        where card_row.user_id = current_user_id and card_row.note_id = note_row.id
        order by card_row.deleted_at desc nulls first, card_row.id
        limit 1
      ) as place
      where note_row.user_id = current_user_id and note_row.id = any(kept_notes) and note_row.id = any(request.note_ids)
        and not exists (
          select 1 from public.cards as present
          where present.user_id = current_user_id and present.note_id = note_row.id and present.prompt_key = asked.prompt_key and present.deleted_at is null
        )
      returning id
    )
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', added.id)) into added_cards from added;
    perform private.restore_edited_graph('cards', added_cards);

    update public.notes as note_row
    set deleted_at = removed_at, updated_at = removed_at, updated_by_device_id = p_device_id, revision = note_row.revision + 1
    where note_row.user_id = current_user_id and note_row.id = any(scope_notes) and note_row.id <> all(kept_notes) and note_row.deleted_at is null
      and not exists (
        select 1 from public.cards as remaining
        where remaining.user_id = note_row.user_id and remaining.note_id = note_row.id and remaining.deleted_at is null
      );

    with recursive holding as (
      select deck_row.id, deck_row.parent_deck_id
      from public.decks as deck_row
      where deck_row.user_id = current_user_id and deck_row.deleted_at is null and deck_row.id = any(doomed_decks)
        and (
          exists (select 1 from public.cards as card_row where card_row.user_id = current_user_id and card_row.deck_id = deck_row.id and card_row.deleted_at is null)
          or exists (
            select 1 from public.decks as child_row
            where child_row.user_id = current_user_id and child_row.parent_deck_id = deck_row.id and child_row.deleted_at is null and child_row.id <> all(doomed_decks)
          )
        )
      union
      select parent_row.id, parent_row.parent_deck_id
      from holding
      join public.decks as parent_row on parent_row.user_id = current_user_id and parent_row.id = holding.parent_deck_id
      where parent_row.id = any(doomed_decks)
    )
    select coalesce(pg_catalog.array_agg(holding.id), '{}') into kept_decks from holding;

    update public.decks as deck_row
    set deleted_at = removed_at, updated_at = removed_at, updated_by_device_id = p_device_id, revision = deck_row.revision + 1
    where deck_row.user_id = current_user_id and deck_row.id = any(doomed_decks) and deck_row.id <> all(kept_decks);

    -- Der neue Änderungsstand bringt, was stehen bleibt, auf das löschende Gerät zurück.
    update public.decks as deck_row set updated_at = deck_row.updated_at where deck_row.user_id = current_user_id and deck_row.id = any(kept_decks);
    update public.notes as note_row set updated_at = note_row.updated_at where note_row.user_id = current_user_id and note_row.id = any(kept_notes);
    update public.cards as card_row set updated_at = card_row.updated_at
    where card_row.user_id = current_user_id and card_row.id = any(scope_cards) and card_row.note_id = any(kept_notes);
  end loop;
end
$function$;

create function private.is_bury_event(p_event public.review_events)
returns boolean
language sql immutable
set search_path = ''
as $function$
  select p_event.rating = 'manual' and coalesce(p_event.flags->>'kind', '') in ('manual_bury', 'manual_unbury');
$function$;

create function public.record_review_atomic(p_card_id uuid, p_study jsonb, p_variant_id uuid, p_variant_performance jsonb, p_variant_updated_at timestamptz, p_event jsonb, p_device_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $function$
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
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(current_user_id::text, 1129270853));

  -- Eine Bewertung zählt auch, wenn ein anderes Gerät die Karte inzwischen gelöscht hat: Kehrt sie zurück, ist ihr Lernstand vollständig.
  select * into persisted_card from public.cards
  where user_id = current_user_id and id = p_card_id
  for update;
  if persisted_card.id is null then
    raise exception 'Karte wurde nicht gefunden.' using errcode = 'P0002';
  end if;
  if p_variant_id is not null then
    select * into persisted_variant from public.card_variants
    where user_id = current_user_id and id = p_variant_id and card_id = p_card_id
    for update;
    -- Eine Variante, die es nicht mehr gibt, kostet die Bewertung nicht.
    p_variant_id := persisted_variant.id;
  end if;
  -- Ein anderes Gerät hat die Karte dieser Abfrage inzwischen neu angelegt: Eine Bewertung, von deren Ankunft das Gerät
  -- nichts weiß, zieht zu ihr um.
  delete from public.review_events as event_row
  using public.cards as replaced
  where event_row.user_id = current_user_id and event_row.id = event_id and event_row.card_id <> p_card_id
    and replaced.user_id = current_user_id and replaced.id = event_row.card_id
    and replaced.note_id = persisted_card.note_id and replaced.prompt_key = persisted_card.prompt_key;

  insert into public.review_events (
    user_id, id, card_id, deck_id, variant_id, rating, answered_at, response_time_ms,
    before_state, before_due_at, before_interval_days, before_interval_minutes, before_stability, before_difficulty,
    before_reps, before_lapses, before_learning_step, before_last_reviewed_at,
    after_state, after_due_at, after_interval_days, after_interval_minutes, after_stability, after_difficulty,
    after_reps, after_lapses, after_learning_step, after_last_reviewed_at,
    flags, created_at, created_by_device_id
  )
  select
    current_user_id, event_id, p_card_id,
    -- Ein Stapel, der vor dem Abgleich wieder verschwand, hat die Cloud nie erreicht.
    coalesce((select deck_row.id from public.decks as deck_row where deck_row.user_id = current_user_id and deck_row.id = snapshot.deck_id), persisted_card.deck_id),
    p_variant_id, p_event->>'rating',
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

  -- Zurückstellen steht nur im Verlauf; der Lernstand gehört den Bewertungen.
  update public.cards set study_revision = study_revision + 1
  where user_id = current_user_id and id = p_card_id and private.is_bury_event(persisted_event)
  returning * into persisted_card;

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
    study_revision = study_revision + 1
  where user_id = current_user_id
    and id = p_card_id
    and not private.is_bury_event(persisted_event)
    and not exists (
      select 1 from public.review_events as candidate
      where candidate.user_id = current_user_id
        and candidate.card_id = p_card_id
        and candidate.id <> event_id
        and not private.is_bury_event(candidate)
        and (candidate.answered_at, candidate.id) > (event_answered_at, event_id)
    )
  returning * into persisted_card;
  if persisted_card.id is null then
    select * into persisted_card from public.cards where user_id = current_user_id and id = p_card_id;
  end if;

  if p_variant_id is not null then
    update public.card_variants set
      performance = coalesce(p_variant_performance, '{}'::jsonb),
      updated_at = coalesce(p_variant_updated_at, now())
    where user_id = current_user_id
      and id = p_variant_id
      and card_id = p_card_id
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
$function$;

create function public.record_reviews_atomic(p_reviews jsonb, p_device_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  review jsonb;
  results jsonb[] := array[]::jsonb[];
begin
  if pg_catalog.jsonb_typeof(p_reviews) is distinct from 'array' then
    raise exception 'Bewertungen fehlen.' using errcode = '22023';
  end if;
  for review in select entry.value from pg_catalog.jsonb_array_elements(p_reviews) as entry loop
    results := pg_catalog.array_append(results, public.record_review_atomic(
      (review->>'card_id')::uuid, review->'study', (review->>'variant_id')::uuid,
      review->'variant_performance', (review->>'variant_updated_at')::timestamptz, review->'event', p_device_id
    ));
  end loop;
  return pg_catalog.to_jsonb(results);
end
$function$;

create function public.undo_review_atomic(p_event_id uuid, p_card_id uuid, p_study jsonb, p_variant_id uuid, p_variant_performance jsonb, p_variant_updated_at timestamptz)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  current_user_id uuid := auth.uid();
  removed_event public.review_events%rowtype;
  persisted_card public.cards%rowtype;
  persisted_variant public.card_variants%rowtype;
begin
  if current_user_id is null then
    raise exception 'Authentifizierung erforderlich.' using errcode = '42501';
  end if;
  if p_event_id is null or p_card_id is null then
    raise exception 'Rücknahme ist unvollständig.' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(current_user_id::text, 1129270853));

  select * into persisted_card from public.cards
  where user_id = current_user_id and id = p_card_id
  for update;
  if persisted_card.id is null then
    raise exception 'Karte wurde nicht gefunden.' using errcode = 'P0002';
  end if;

  delete from public.review_events
  where user_id = current_user_id and id = p_event_id and rating <> 'manual'
    -- Auch unter der Karte, die ein anderes Gerät inzwischen durch diese ersetzt hat.
    and card_id in (
      select same_prompt.id from public.cards as same_prompt
      where same_prompt.user_id = current_user_id and same_prompt.note_id = persisted_card.note_id and same_prompt.prompt_key = persisted_card.prompt_key
    )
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
      study_revision = study_revision + 1
    where user_id = current_user_id
      and id = p_card_id
      and not exists (
        select 1 from public.review_events as candidate
        where candidate.user_id = current_user_id
          and candidate.card_id = p_card_id
          and not private.is_bury_event(candidate)
          and (candidate.answered_at, candidate.id) > (removed_event.answered_at, removed_event.id)
      )
    returning * into persisted_card;
    -- Eine spätere Antwort behält ihren Lernstand; der neue Änderungsstand bringt den Verlauf ohne das Ereignis auf alle Geräte.
    if persisted_card.id is null then
      update public.cards set updated_at = updated_at
      where user_id = current_user_id and id = p_card_id
      returning * into persisted_card;
    end if;

    if p_variant_id is not null then
      update public.card_variants set
        performance = coalesce(p_variant_performance, '{}'::jsonb),
        updated_at = coalesce(p_variant_updated_at, now())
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
end
$function$;

create function public.patch_account_profile(p_patch jsonb, p_insert jsonb default '{}'::jsonb)
returns public.profiles
language plpgsql
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_scheduler jsonb := coalesce(p_patch -> 'scheduler_preferences', '{}'::jsonb);
  v_ui jsonb := coalesce(p_patch -> 'ui_preferences', '{}'::jsonb);
  v_email text := coalesce(p_insert ->> 'email', (select auth.jwt() ->> 'email'), '');
  v_current jsonb;
  v_entry jsonb;
  v_day date;
  v_keys text[] := array[]::text[];
  v_row public.profiles;
begin
  if v_user_id is null then raise exception 'Nicht angemeldet.' using errcode = '42501'; end if;
  if pg_catalog.jsonb_typeof(p_patch) <> 'object' or pg_catalog.jsonb_typeof(p_insert) <> 'object'
    or pg_catalog.jsonb_typeof(v_scheduler) <> 'object' or pg_catalog.jsonb_typeof(v_ui) <> 'object' then
    raise exception 'Ungültiger Profilpatch.' using errcode = '22023';
  end if;

  if v_ui ? 'dashboardStudyDays' then
    -- The row lock keeps a concurrent patch from merging against the same old list.
    select profile.ui_preferences -> 'dashboardStudyDays' into v_current
    from public.profiles as profile where profile.id = v_user_id for update;
    for v_entry in
      select entry from pg_catalog.jsonb_array_elements(
        (case when pg_catalog.jsonb_typeof(v_current) = 'array' then v_current else '[]'::jsonb end)
        || (case when pg_catalog.jsonb_typeof(v_ui -> 'dashboardStudyDays') = 'array' then v_ui -> 'dashboardStudyDays' else '[]'::jsonb end)
      ) as entries(entry)
    loop
      continue when pg_catalog.jsonb_typeof(v_entry) <> 'object' or coalesce(v_entry ->> 'deckId', '') = '' or coalesce(v_entry ->> 'day', '') !~ '^\d{4}-\d{2}-\d{2}$';
      begin
        v_day := (v_entry ->> 'day')::date;
      exception when others then
        continue;
      end;
      continue when v_day <= current_date - 14 or v_day > current_date + 1;
      v_keys := v_keys || (pg_catalog.to_char(v_day, 'YYYY-MM-DD') || ' ' || (v_entry ->> 'deckId'));
    end loop;
    v_ui := v_ui || pg_catalog.jsonb_build_object('dashboardStudyDays', (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('deckId', pg_catalog.substr(keys.key, 12), 'day', pg_catalog.left(keys.key, 10)) order by keys.key), '[]'::jsonb)
      from (select distinct pg_catalog.unnest(v_keys) as key) as keys
    ));
  end if;

  insert into public.profiles as profile (id, email, display_name, timezone, onboarding_complete, scheduler_preferences, ui_preferences, updated_at)
  values (
    v_user_id,
    v_email,
    coalesce(p_patch ->> 'display_name', p_insert ->> 'display_name', pg_catalog.split_part(v_email, '@', 1)),
    coalesce(p_patch ->> 'timezone', p_insert ->> 'timezone', 'Europe/Berlin'),
    coalesce((p_patch ->> 'onboarding_complete')::boolean, (p_insert ->> 'onboarding_complete')::boolean, true),
    case when pg_catalog.jsonb_typeof(p_insert -> 'scheduler_preferences') = 'object' then p_insert -> 'scheduler_preferences' else '{}'::jsonb end || v_scheduler,
    case when pg_catalog.jsonb_typeof(p_insert -> 'ui_preferences') = 'object' then p_insert -> 'ui_preferences' else '{}'::jsonb end || v_ui,
    pg_catalog.clock_timestamp()
  )
  on conflict (id) do update set
    display_name = case when p_patch ? 'display_name' then excluded.display_name else profile.display_name end,
    timezone = case when p_patch ? 'timezone' then excluded.timezone else profile.timezone end,
    onboarding_complete = case when p_patch ? 'onboarding_complete' then excluded.onboarding_complete else profile.onboarding_complete end,
    scheduler_preferences = profile.scheduler_preferences || v_scheduler,
    ui_preferences = profile.ui_preferences || v_ui,
    -- Strictly increasing, so a reader comparing `updated_at` never misses a write that committed after its read.
    updated_at = greatest(pg_catalog.clock_timestamp(), profile.updated_at + interval '1 millisecond')
  returning * into v_row;
  return v_row;
end;
$function$;

create function public.get_deck_offline_manifest(p_deck_id uuid, p_cursor text default '', p_limit integer default 50, p_include_total boolean default false)
returns jsonb
language sql stable
set search_path = ''
as $function$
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
$function$;

create function public.list_account_card_study_states(p_deck_ids uuid[], p_after_card_id uuid default NULL::uuid, p_limit integer default 2000)
returns table (card_id uuid, deck_id uuid, note_id uuid, status text, state text, due_at timestamptz, stability double precision, difficulty double precision, reps integer, lapses integer, interval_days double precision, learning_step_index integer, last_reviewed_at timestamptz, last_rating text, study_revision integer, active_variant_count integer, created_at timestamptz, stability_fast double precision)
language plpgsql stable
set search_path = ''
as $function$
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
$function$;

create function public.get_account_statistics(p_deck_ids uuid[] default NULL::uuid[], p_from timestamptz default NULL::timestamptz, p_to timestamptz default NULL::timestamptz, p_time_zone text default 'UTC', p_day_start_hour integer default 0)
returns jsonb
language sql stable
set search_path = ''
as $function$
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
$function$;

create function public.list_account_tags()
returns table (tag text, note_count integer, imported_count integer)
language sql stable
set search_path = ''
as $function$
  select
    (pg_catalog.array_agg(entry.tag order by note_row.created_at, note_row.id))[1],
    count(*)::integer,
    (count(*) filter (where entry.imported))::integer
  from public.notes as note_row
  cross join lateral (
    select tag, pg_catalog.lower(tag) = any(
      select pg_catalog.lower(imported) from pg_catalog.unnest(coalesce(note_row.imported_tags, '{}'::text[])) as imported
    ) as imported
    from pg_catalog.jsonb_array_elements_text(note_row.content->'tags') as tag
  ) as entry
  where note_row.user_id = (select auth.uid()) and note_row.deleted_at is null
  group by pg_catalog.lower(entry.tag)
  order by 1
$function$;

create function public.list_similar_notes(p_note_id uuid, p_limit integer default 3)
returns table (note_id uuid, card_id uuid, deck_id uuid, preview text, similarity real)
language sql stable
set search_path = ''
as $function$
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
$function$;

create function public.load_reimport_targets(p_guids text[])
returns jsonb
language plpgsql stable
set search_path = ''
as $function$
begin
  if coalesce(pg_catalog.array_length(p_guids, 1), 0) > 2000 then
    raise exception 'Höchstens 2.000 Anki-GUIDs können gleichzeitig zugeordnet werden.' using errcode = '22023';
  end if;
  return (
    with target_notes as materialized (
      select note_row.*
      from public.notes as note_row
      where note_row.user_id = (select auth.uid())
        and note_row.anki_guid = any(coalesce(p_guids, '{}'::text[]))
        and note_row.deleted_at is null
    )
    select pg_catalog.jsonb_build_object(
      'notes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(note_row) order by note_row.id) from target_notes as note_row), '[]'::jsonb),
      'noteTypeSources', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', type_row.id, 'ankiNotetypeId', type_row.anki_notetype_id) order by type_row.id)
        from public.note_type_sources as type_row
        where type_row.user_id = (select auth.uid())
          and type_row.id in (select note_type_source_id from target_notes)
      ), '[]'::jsonb),
      'cards', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', card_row.id, 'noteId', card_row.note_id, 'deckId', card_row.deck_id,
          'promptKey', card_row.prompt_key, 'ankiCardId', card_row.anki_card_id
        ) order by card_row.id)
        from public.cards as card_row
        where card_row.user_id = (select auth.uid())
          and card_row.note_id in (select id from target_notes)
          and card_row.deleted_at is null
      ), '[]'::jsonb)
    )
  );
end
$function$;

create function public.list_retranslation_candidates(p_current_versions jsonb, p_cursor text default '', p_limit integer default 100)
returns jsonb
language sql stable
set search_path = ''
as $function$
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
$function$;

create function public.list_releasable_media(p_limit integer default 100)
returns jsonb
language sql stable
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'sha1', releasable.sha1, 'storagePath', releasable.storage_path
  ) order by releasable.sha1), '[]'::jsonb)
  from (
    select media_row.sha1, media_row.storage_path
    from public.media_files as media_row
    where media_row.user_id = (select auth.uid())
      and media_row.created_at < now() - interval '1 day'
      and not exists (
        select 1
        from public.note_media as link_row
        join public.notes as note_row on note_row.user_id = link_row.user_id and note_row.id = link_row.note_id
        where link_row.user_id = media_row.user_id and link_row.sha1 = media_row.sha1
          and (note_row.deleted_at is null or note_row.deleted_at > now() - interval '7 days')
      )
    order by media_row.sha1
    limit least(greatest(p_limit, 1), 500)
  ) as releasable;
$function$;

-- ======
-- Rechte
-- ======
-- Jede Zeile gehört genau einem Konto; `(select auth.uid())` wertet Postgres je Anweisung einmal aus.
alter table public.profiles enable row level security;
alter table public.decks enable row level security;
alter table public.note_type_sources enable row level security;
alter table public.notes enable row level security;
alter table public.note_sources enable row level security;
alter table public.cards enable row level security;
alter table public.card_variants enable row level security;
alter table public.review_events enable row level security;
alter table public.media_files enable row level security;
alter table public.sync_devices enable row level security;
alter table public.sync_conflicts enable row level security;
alter table public.learning_summaries enable row level security;
alter table public.learning_mind_maps enable row level security;
alter table public.learning_quizzes enable row level security;
alter table public.deck_study_summaries enable row level security;
alter table public.review_statistics_daily enable row level security;
alter table public.note_media enable row level security;
alter table public.erratum_reports enable row level security;

create policy profiles_select_own on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy profiles_insert_own on public.profiles for insert to authenticated with check ((select auth.uid()) = id);
create policy profiles_update_own on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy decks_owner_all on public.decks for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy note_type_sources_owner_all on public.note_type_sources for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy notes_owner_all on public.notes for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy note_sources_owner_all on public.note_sources for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy cards_owner_all on public.cards for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy card_variants_owner_all on public.card_variants for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy review_events_owner_all on public.review_events for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy media_files_owner_all on public.media_files for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy sync_devices_owner_all on public.sync_devices for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy sync_conflicts_owner_all on public.sync_conflicts for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy learning_summaries_owner_all on public.learning_summaries for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy learning_mind_maps_owner_all on public.learning_mind_maps for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy learning_quizzes_owner_all on public.learning_quizzes for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy deck_study_summaries_owner_select on public.deck_study_summaries for select to authenticated using ((select auth.uid()) = user_id);
create policy review_statistics_daily_owner_select on public.review_statistics_daily for select to authenticated using ((select auth.uid()) = user_id);
create policy note_media_owner_select on public.note_media for select to authenticated using ((select auth.uid()) = user_id);
create policy erratum_reports_insert_signed_in on public.erratum_reports for insert to authenticated with check ((select auth.uid()) is not null);

revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all sequences in schema public from anon, authenticated, service_role;
grant select, insert, update on table public.profiles to authenticated;
grant select, insert, update, delete on table
  public.decks, public.note_type_sources, public.notes, public.note_sources, public.cards, public.card_variants,
  public.review_events, public.media_files, public.sync_devices, public.sync_conflicts, public.learning_summaries,
  public.learning_mind_maps, public.learning_quizzes
to authenticated;
grant select on table
  public.deck_study_summaries, public.review_statistics_daily, public.note_media
to authenticated;
-- Meldungen sind kontoneutral: anlegen ja, lesen nein.
grant insert (id, kind, comment, release, context) on table public.erratum_reports to authenticated;
grant select, insert, update, delete on table
  public.profiles, public.decks, public.note_type_sources, public.notes, public.note_sources, public.cards,
  public.card_variants, public.review_events, public.media_files, public.sync_devices, public.sync_conflicts,
  public.learning_summaries, public.learning_mind_maps, public.learning_quizzes, public.deck_study_summaries,
  public.review_statistics_daily, public.note_media, public.erratum_reports
to service_role;

revoke all on all functions in schema public from public, anon, authenticated, service_role;
grant execute on function
  public.get_account_bootstrap(text, integer, integer),
  public.get_account_due_forecast(),
  public.pull_account_catalog_delta(bigint, integer, integer),
  public.list_study_catalog(uuid[]),
  public.hydrate_account_cards(uuid[], uuid[]),
  public.apply_entity_mutations(text, jsonb, uuid),
  public.delete_account_entities(jsonb, uuid),
  public.record_review_atomic(uuid, jsonb, uuid, jsonb, timestamptz, jsonb, uuid),
  public.record_reviews_atomic(jsonb, uuid),
  public.undo_review_atomic(uuid, uuid, jsonb, uuid, jsonb, timestamptz),
  public.patch_account_profile(jsonb, jsonb),
  public.get_deck_offline_manifest(uuid, text, integer, boolean),
  public.list_account_card_study_states(uuid[], uuid, integer),
  public.get_account_statistics(uuid[], timestamptz, timestamptz, text, integer),
  public.list_account_tags(),
  public.list_similar_notes(uuid, integer),
  public.load_reimport_targets(text[]),
  public.list_retranslation_candidates(jsonb, text, integer),
  public.list_releasable_media(integer)
to authenticated;

revoke all on all functions in schema private from public, anon, authenticated, service_role;
-- Beides läuft mit den Rechten der angemeldeten Person; das Schema selbst ist über die Schnittstelle nicht erreichbar.
grant usage on schema private to authenticated;
grant select on private.catalog_notes, private.catalog_cards to authenticated;
grant execute on function private.restore_edited_graph(text, jsonb), private.is_bury_event(public.review_events) to authenticated;

-- =============
-- Stand der App
-- =============
-- PostgREST ruft sie vor jeder Anfrage auf. Eine App, die diese Schnittstelle nicht kennt, erfährt so, was zu tun ist,
-- statt Daten in einem alten Format zu schreiben.
create function private.require_current_app()
returns void
language plpgsql stable
set search_path = ''
as $function$
declare
  minimum_version constant integer := 1;
  sent_version text := pg_catalog.current_setting('request.headers', true)::json->>'x-core-api';
begin
  if current_user = 'authenticated' and coalesce(sent_version !~ '^[0-9]{1,6}$' or sent_version::integer < minimum_version, true) then
    raise sqlstate 'PT426' using message = 'Diese Version von CoRe ist zu alt für die Cloud. Lade die App neu oder aktualisiere sie; nicht übertragene Änderungen bleiben auf diesem Gerät gespeichert.';
  end if;
end
$function$;

grant usage on schema private to anon, service_role;
grant execute on function private.require_current_app() to anon, authenticated, service_role;
alter role authenticator set pgrst.db_pre_request = 'private.require_current_app';
notify pgrst, 'reload config';

-- =======
-- Dateien
-- =======
-- Jedes Konto liest und schreibt nur den Ordner mit seiner ID.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('core-media', 'core-media', false, 524288000, null)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
create policy core_media_select_own on storage.objects for select to authenticated
  using (bucket_id = 'core-media' and (select auth.uid())::text = (storage.foldername(name))[1]);
create policy core_media_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'core-media' and (select auth.uid())::text = (storage.foldername(name))[1]);
create policy core_media_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'core-media' and (select auth.uid())::text = (storage.foldername(name))[1]);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('learning-mind-map-images', 'learning-mind-map-images', false, 2000000, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
create policy learning_mind_map_images_select_own on storage.objects for select to authenticated
  using (bucket_id = 'learning-mind-map-images' and (select auth.uid())::text = (storage.foldername(name))[1]);
create policy learning_mind_map_images_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'learning-mind-map-images' and (select auth.uid())::text = (storage.foldername(name))[1]);
create policy learning_mind_map_images_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'learning-mind-map-images' and (select auth.uid())::text = (storage.foldername(name))[1]);

commit;
