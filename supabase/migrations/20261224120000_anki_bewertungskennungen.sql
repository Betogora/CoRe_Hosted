-- Die Kennung einer importierten Anki-Bewertung entstand aus 32 Bit und traf vereinzelt eine andere; diese ging dabei verloren.
-- Neu: UUIDv5 aus Anki-Karte und Anki-Bewertung wie `ankiReviewId` in packages/core/src/ids.ts. Sonst ändert sich nichts,
-- deshalb ruhen Verlauf, Statistik und Eigentümerprüfung.
alter table public.review_events disable trigger user;

update public.review_events
set id = extensions.uuid_generate_v5(
  '21dc9fa6-1b4d-4c95-98f3-9523556e3343'::uuid,
  'review_anki:' || (flags ->> 'ankiCardId') || ':' || (flags ->> 'ankiReviewId'))
where flags ->> 'source' = 'anki_revlog';

alter table public.review_events enable trigger user;
