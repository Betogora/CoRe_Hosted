begin;

-- Löscht das eigene Konto mit allen Zeilen, sobald keine Datei mehr im Storage liegt. Nur diese Funktion braucht dafür
-- erhöhte Rechte; sie nimmt keine Kennung entgegen und verlangt eine Anmeldung aus den letzten Minuten.
create function public.delete_own_account()
returns void
language plpgsql security definer
set search_path = ''
set statement_timeout = '60s'
as $function$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null or not exists (
    -- Ein erneuertes Token behält den Zeitpunkt der Anmeldung.
    select 1 from pg_catalog.jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) as sign_in
    where (sign_in ->> 'timestamp')::bigint > extract(epoch from pg_catalog.now()) - 300
  ) then
    raise exception using errcode = '42501', message = 'Bitte gib dein Passwort noch einmal ein.';
  end if;
  if exists (select 1 from storage.objects where (storage.foldername(name))[1] = v_user_id::text) then
    raise exception using errcode = '55006', message = 'Es sind noch Dateien des Kontos gespeichert.';
  end if;
  delete from auth.users where id = v_user_id;
end
$function$;
revoke all on function public.delete_own_account() from public, anon, authenticated, service_role;
grant execute on function public.delete_own_account() to authenticated;

-- Die nächsten Dateien des eigenen Kontos über alle Buckets; die Storage-API listet sonst nur je Bucket und Ordner.
create function public.list_stored_files()
returns table (bucket_id text, name text)
language sql stable
set search_path = ''
as $function$
  select stored.bucket_id, stored.name from storage.objects as stored
  where (storage.foldername(stored.name))[1] = (select auth.uid())::text
  order by stored.bucket_id, stored.name
  limit 500;
$function$;
revoke all on function public.list_stored_files() from public, anon, authenticated, service_role;
grant execute on function public.list_stored_files() to authenticated;

-- Woran ein anderes Gerät ohne gültige Sitzung erkennt, dass es seine Kopie löschen muss. Verrät nur, ob eine zufällige ID vergeben ist.
create function public.account_exists(p_user_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $function$
  select exists (select 1 from auth.users where id = p_user_id);
$function$;
revoke all on function public.account_exists(uuid) from public, anon, authenticated, service_role;
grant execute on function public.account_exists(uuid) to anon, authenticated;

-- Ein Token gilt nach der Löschung noch bis zu einer Stunde; ein anderes Gerät legt damit keine Datei mehr ab.
drop policy core_media_insert_own on storage.objects;
create policy core_media_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'core-media' and (select auth.uid())::text = (storage.foldername(name))[1] and (select public.account_exists(auth.uid())));
drop policy learning_mind_map_images_insert_own on storage.objects;
create policy learning_mind_map_images_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'learning-mind-map-images' and (select auth.uid())::text = (storage.foldername(name))[1] and (select public.account_exists(auth.uid())));

commit;
