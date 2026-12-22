-- Einmalige Umstellung der Haltbarkeitsschwelle für Varianten vom früheren Standard 21 auf 7 Tage, je Stapel und in der
-- Kontovorgabe für neue Stapel. Andere Werte bleiben. Revision und Änderungszeit der Stapel bleiben; der
-- Sync-Stempel-Trigger vergibt eine neue `sync_change_id`, sodass jedes Gerät den Wert übernimmt.

update public.decks
set deck_settings = jsonb_set(deck_settings, '{variantThresholdDays}', '7')
where deleted_at is null
  and deck_settings -> 'variantThresholdDays' = '21';

update public.profiles
set scheduler_preferences = jsonb_set(scheduler_preferences, '{defaultLearningSettings,variantThresholdDays}', '7')
where scheduler_preferences #> '{defaultLearningSettings,variantThresholdDays}' = '21';
