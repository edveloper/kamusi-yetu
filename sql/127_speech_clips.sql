-- 127: saved clips of machine translations read aloud.
--
-- The Listen button on Translate asks the voice Space (services/voice-space/)
-- for a clip once, then plays the saved one, so the free GPU allowance is not
-- spent twice on the same sentence.
--
-- The voices (Meta MMS and OmniVoice) are CC BY-NC 4.0. Clips are free and
-- labelled, and are kept apart from 'recordings', which holds real speakers
-- who gave consent. Written and read only by the server (service role).
-- Safe to run more than once.

begin;

create table if not exists public.speech_clips (
  id             uuid primary key default gen_random_uuid(),
  language_code  text not null,
  voice          text not null,
  text_key       text not null,
  storage_path   text not null,
  created_at     timestamptz not null default now(),
  constraint speech_clips_unique unique (language_code, voice, text_key)
);
create index if not exists idx_speech_clips_created on public.speech_clips (created_at);
alter table public.speech_clips enable row level security;
-- No policies: browsers cannot read or write it.

-- Private bucket, 2 MB a file. Played through links the server signs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('speech', 'speech', false, 2097152, array['audio/mpeg'])
on conflict (id) do nothing;

commit;
