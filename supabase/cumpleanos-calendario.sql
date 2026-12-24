-- =====================================================================
-- Web de la ASAM · Cumpleaños de los músicos y enlace de calendario
--  · cumpleanos: cada músico guarda su día y mes (sin año). Cada mañana la
--    función "avisos" felicita al músico y avisa a toda la banda.
--  · calendario_tokens: el enlace secreto de calendario de cada músico
--    (lo usa la función "calendario" para darle sus convocatorias).
-- Cada persona solo ve y cambia lo suyo. Ejecútalo en el SQL Editor.
-- Se puede volver a ejecutar.
-- =====================================================================
create table if not exists public.cumpleanos (
  user_id  uuid      primary key references auth.users (id) on delete cascade,
  dia      smallint  not null check (dia between 1 and 31),
  mes      smallint  not null check (mes between 1 and 12),
  avisado  smallint                                  -- año del último aviso (para no repetirlo)
);
alter table public.cumpleanos enable row level security;
drop policy if exists "Cumpleaños: el suyo" on public.cumpleanos;
create policy "Cumpleaños: el suyo" on public.cumpleanos for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.calendario_tokens (
  user_id  uuid        primary key references auth.users (id) on delete cascade,
  token    text        not null unique check (char_length(token) >= 32),
  creado   timestamptz not null default now()
);
alter table public.calendario_tokens enable row level security;
drop policy if exists "Calendario: el suyo" on public.calendario_tokens;
create policy "Calendario: el suyo" on public.calendario_tokens for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.cumpleanos, public.calendario_tokens from anon;
grant select, insert, update, delete on public.cumpleanos, public.calendario_tokens to authenticated;
