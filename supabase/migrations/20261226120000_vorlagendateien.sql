-- Die Dateien einer Anki-Vorlage (Schriften, Bilder, Scripts) stehen einmal am Notiztyp statt an jeder Notiz:
-- `note_type_sources.definition->'media'` nennt je Dateiname die SHA-1. Notizen aus früheren Importen behalten ihre Einträge.

-- Ein Import ersetzt die Zeile. Notizen, die nicht in seinem Paket stehen, brauchen womöglich noch eine Datei des vorigen.
create function private.keep_note_type_media()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.definition := pg_catalog.jsonb_set(new.definition, '{media}', (old.definition -> 'media') || coalesce(new.definition -> 'media', '{}'::jsonb));
  return new;
end
$function$;
create trigger note_type_sources_keep_media before update of definition on public.note_type_sources
  for each row when (old.definition ? 'media') execute function private.keep_note_type_media();

create or replace function public.list_releasable_media(p_limit integer default 100)
returns jsonb
language sql stable
set search_path = ''
as $function$
  with kept_notes as materialized (
    select note_row.id, note_row.note_type_source_id
    from public.notes as note_row
    where note_row.user_id = (select auth.uid())
      and (note_row.deleted_at is null or note_row.deleted_at > now() - interval '7 days')
  )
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
      and not exists (
        select 1
        from public.note_type_sources as type_row
        cross join lateral pg_catalog.jsonb_each_text(type_row.definition -> 'media') as entry(name, sha1)
        where type_row.user_id = media_row.user_id and entry.sha1 = media_row.sha1
          and type_row.id in (select note_type_source_id from kept_notes)
      )
    order by media_row.sha1
    limit least(greatest(p_limit, 1), 500)
  ) as releasable;
$function$;

create or replace function public.get_deck_offline_manifest(p_deck_id uuid, p_cursor text default '', p_limit integer default 50, p_include_total boolean default false)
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
          union
          select entry.sha1
          from public.note_type_sources as type_row
          cross join lateral pg_catalog.jsonb_each_text(type_row.definition -> 'media') as entry(name, sha1)
          where type_row.user_id = (select auth.uid()) and type_row.id in (
            select note_row.note_type_source_id from public.notes as note_row
            where note_row.user_id = (select auth.uid()) and note_row.id in (select note_id from page)
          )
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

revoke all on function private.keep_note_type_media() from public, anon, authenticated, service_role;
