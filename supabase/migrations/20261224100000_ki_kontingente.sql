begin;

-- KI-Kontingent je Konto, Funktion und Kalendermonat (UTC). Die Tabellen liegen außerhalb der Schnittstelle; erreichbar
-- sind sie nur über die vier Funktionen darunter.
create table private.ai_plan_limits (
  plan text not null check (plan in ('free', 'plus', 'pro')),
  feature text not null check (feature in ('variants', 'card_help', 'summaries', 'quizzes', 'source_cards')),
  monthly integer not null check (monthly >= 0),
  primary key (plan, feature)
);
insert into private.ai_plan_limits (plan, feature, monthly) values
  ('free', 'variants', 300), ('free', 'card_help', 50), ('free', 'summaries', 3), ('free', 'quizzes', 0), ('free', 'source_cards', 0),
  ('plus', 'variants', 10000), ('plus', 'card_help', 1000), ('plus', 'summaries', 50), ('plus', 'quizzes', 30), ('plus', 'source_cards', 30),
  ('pro', 'variants', 100000), ('pro', 'card_help', 5000), ('pro', 'summaries', 200), ('pro', 'quizzes', 150), ('pro', 'source_cards', 150);

-- Ohne Zeile gilt Free.
create table private.account_plans (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null check (plan in ('free', 'plus', 'pro'))
);

create table private.ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  month date not null,
  feature text not null,
  used integer not null default 0 check (used >= 0),
  -- Begonnene Aufträge, auch ohne Ergebnis: Auch Fehlversuche und Vorarbeiten kosten beim Anbieter Geld.
  attempts integer not null default 0,
  primary key (user_id, month, feature)
);

-- Ein Auftrag belegt seinen Platz vom Start an, zählt aber erst mit dem ersten Ergebnis. Ein Quiz und Karten aus einer
-- Quelle bestehen aus vielen Anfragen mit derselben Auftrags-ID.
create table private.ai_jobs (
  user_id uuid not null references auth.users(id) on delete cascade,
  feature text not null,
  job_id uuid not null,
  month date not null,
  counted boolean not null default false,
  -- Ein Zwischenschritt ist gelungen; der Auftrag geht also weiter, auch wenn eine andere Anfrage scheitert.
  advanced boolean not null default false,
  running integer not null default 1,
  requests integer not null default 1,
  expires_at timestamptz not null,
  primary key (user_id, feature, job_id)
);

-- SHA-256 des Schlüssels, mit dem sich die KI-Routen ausweisen. Er allein öffnet kein Konto: Gezählt wird nur für die
-- angemeldete Person, deren Token die Route weiterreicht.
create table private.server_keys (
  key_hash bytea primary key
);

alter table private.ai_plan_limits enable row level security;
alter table private.account_plans enable row level security;
alter table private.ai_usage enable row level security;
alter table private.ai_jobs enable row level security;
alter table private.server_keys enable row level security;
revoke all on table private.ai_plan_limits, private.account_plans, private.ai_usage, private.ai_jobs, private.server_keys
  from public, anon, authenticated, service_role;

create function private.require_ai_route()
returns uuid
language plpgsql
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_key text := pg_catalog.current_setting('request.headers', true)::json ->> 'x-core-server-key';
begin
  if v_user_id is null or not exists (
    select 1 from private.server_keys where key_hash = pg_catalog.sha256(pg_catalog.convert_to(v_key, 'UTF8'))
  ) then
    raise exception using errcode = '42501', message = 'Nur die KI-Routen zählen Kontingente.';
  end if;
  -- Zuerst das Konto, wie bei seiner Löschung; in anderer Reihenfolge blockierten sich beide.
  perform 1 from auth.users where id = v_user_id for key share;
  if not found then
    raise exception using errcode = '42501', message = 'Dieses Konto gibt es nicht mehr.';
  end if;
  return v_user_id;
end
$function$;

create function private.account_plan(p_user_id uuid)
returns text
language sql stable
set search_path = ''
as $function$
  select coalesce((select plan from private.account_plans where user_id = p_user_id), 'free');
$function$;

-- Belegt vor der Anfrage an den Anbieter einen Platz. `limit` nennt das Kontingent, an dem der Auftrag scheitert.
create function public.reserve_ai_use(p_feature text, p_job_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := private.require_ai_route();
  v_month date := pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC')::date;
  v_limit integer;
  v_used integer;
  v_attempts integer;
begin
  select monthly into strict v_limit from private.ai_plan_limits where plan = private.account_plan(v_user_id) and feature = p_feature;
  -- Gleichzeitige Anfragen eines Kontos zählen nacheinander.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text || p_feature, 0));
  delete from private.ai_jobs where user_id = v_user_id and feature = p_feature and expires_at < pg_catalog.now();
  -- Eine Million Zeichen Text ergeben rund 200 Anfragen, Tabellen mit langem Kopf einige Hundert mehr.
  update private.ai_jobs set running = running + 1, requests = requests + 1, expires_at = greatest(expires_at, pg_catalog.now() + interval '5 minutes')
  where user_id = v_user_id and feature = p_feature and job_id = p_job_id and requests < 1000;
  if found then
    return pg_catalog.jsonb_build_object('allowed', true, 'limit', v_limit);
  end if;
  select used, attempts into v_used, v_attempts from private.ai_usage where user_id = v_user_id and month = v_month and feature = p_feature;
  if coalesce(v_used, 0) + (
    select pg_catalog.count(*) from private.ai_jobs where user_id = v_user_id and month = v_month and feature = p_feature and not counted
  ) < v_limit and coalesce(v_attempts, 0) < 5 * v_limit then
    -- Länger als vier Minuten läuft keine Route; danach ist sie ohne Meldung gestorben.
    insert into private.ai_jobs (user_id, feature, job_id, month, expires_at)
    values (v_user_id, p_feature, p_job_id, v_month, pg_catalog.now() + interval '5 minutes')
    on conflict do nothing;
    if found then
      insert into private.ai_usage (user_id, month, feature, attempts) values (v_user_id, v_month, p_feature, 1)
      on conflict (user_id, month, feature) do update set attempts = private.ai_usage.attempts + 1;
      return pg_catalog.jsonb_build_object('allowed', true, 'limit', v_limit);
    end if;
  end if;
  return pg_catalog.jsonb_build_object('allowed', false, 'limit', v_limit);
end
$function$;

-- Meldet das Ende einer Anfrage. `result` zählt den Auftrag beim ersten Mal, `step` ist ein Zwischenschritt ohne
-- Ergebnis, `failed` gibt den Platz zurück, wenn der Auftrag noch nichts erreicht hat und nichts mehr läuft.
create function public.settle_ai_use(p_feature text, p_job_id uuid, p_outcome text)
returns void
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := private.require_ai_route();
  v_month date;
begin
  if p_outcome is null or p_outcome not in ('result', 'step', 'failed') then
    raise exception using errcode = '22023', message = 'Unbekanntes Ergebnis.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text || p_feature, 0));
  -- Zwischen zwei Anfragen eines Auftrags liegen Sekunden. Ein abgebrochener gibt seinen Platz deshalb bald frei; ein
  -- gezählter bleibt länger, damit seine übrigen Anfragen nicht als neuer Auftrag gelten.
  update private.ai_jobs set
    running = running - 1,
    advanced = advanced or p_outcome = 'step',
    expires_at = case when p_outcome = 'result' or counted then pg_catalog.now() + interval '30 minutes'
      when running <= 1 then pg_catalog.now() + interval '1 minute' else expires_at end
  where user_id = v_user_id and feature = p_feature and job_id = p_job_id;
  if p_outcome = 'result' then
    update private.ai_jobs set counted = true where user_id = v_user_id and feature = p_feature and job_id = p_job_id and not counted
    returning month into v_month;
    if found then
      insert into private.ai_usage (user_id, month, feature, used) values (v_user_id, v_month, p_feature, 1)
      on conflict (user_id, month, feature) do update set used = private.ai_usage.used + 1;
    end if;
  elsif p_outcome = 'failed' then
    delete from private.ai_jobs where user_id = v_user_id and feature = p_feature and job_id = p_job_id and not counted and not advanced and running <= 0;
  end if;
end
$function$;

create function public.get_ai_quota()
returns jsonb
language sql stable security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'plan', private.account_plan((select auth.uid())),
    'resetsAt', (pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC') + interval '1 month') at time zone 'UTC',
    'used', (
      select pg_catalog.jsonb_object_agg(plan_limit.feature, coalesce(usage.used, 0))
      from private.ai_plan_limits as plan_limit
      left join private.ai_usage as usage on usage.user_id = (select auth.uid()) and usage.feature = plan_limit.feature
        and usage.month = pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC')::date
      where plan_limit.plan = 'free'
    ),
    'limits', (
      select pg_catalog.jsonb_object_agg(plan_limits.plan, plan_limits.features)
      from (select plan, pg_catalog.jsonb_object_agg(feature, monthly) as features from private.ai_plan_limits group by plan) as plan_limits
    )
  );
$function$;

-- Testbetrieb: Jedes Konto wählt seinen Tarif selbst. Mit echter Bezahlung entfällt diese Funktion.
create function public.choose_ai_plan(p_plan text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
begin
  insert into private.account_plans (user_id, plan) values (auth.uid(), p_plan)
  on conflict (user_id) do update set plan = excluded.plan;
  return public.get_ai_quota();
end
$function$;

revoke all on function private.require_ai_route(), private.account_plan(uuid) from public, anon, authenticated, service_role;
revoke all on function public.reserve_ai_use(text, uuid), public.settle_ai_use(text, uuid, text), public.get_ai_quota(), public.choose_ai_plan(text)
  from public, anon, authenticated, service_role;
grant execute on function public.reserve_ai_use(text, uuid), public.settle_ai_use(text, uuid, text), public.get_ai_quota(), public.choose_ai_plan(text)
  to authenticated;

commit;
