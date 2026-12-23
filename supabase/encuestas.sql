-- =====================================================================
-- Web de la ASAM · Encuestas en el Área de músicos
-- La directiva (o quien tiene el permiso «Área de músicos») crea una
-- encuesta («¿Vas en el bus?»), sola o ligada a un evento, y los músicos
-- responden desde la app. Cada uno tiene un solo voto por encuesta, que
-- puede cambiar mientras la encuesta esté abierta.
-- Ejecútalo en el SQL Editor de Supabase. Se puede volver a ejecutar.
-- =====================================================================

create table if not exists public.encuestas (
  id             uuid        primary key default gen_random_uuid(),
  pregunta       text        not null check (char_length(pregunta) between 1 and 200),
  opciones       jsonb       not null default '[]'::jsonb,       -- ["Sí, voy en el bus", "No, voy por mi cuenta"]
  multiple       boolean     not null default false,             -- se pueden marcar varias opciones
  evento_id      text,                                           -- opcional: encuesta de un evento
  destinatarios  text        not null default 'Todos',           -- Todos, Banda, Bandín, Profesorado
  cerrada        boolean     not null default false,
  autor          text,
  creado         timestamptz not null default now()
);
create table if not exists public.encuesta_votos (
  encuesta_id  uuid        not null references public.encuestas (id) on delete cascade,
  user_id      uuid        not null references auth.users (id) on delete cascade,
  opciones     jsonb       not null default '[]'::jsonb,         -- las opciones elegidas
  actualizado  timestamptz not null default now(),
  primary key (encuesta_id, user_id)
);
alter table public.encuestas enable row level security;
alter table public.encuesta_votos enable row level security;

create or replace function public.puede_encuestas()
returns boolean
language sql stable security definer set search_path = public
as $$ select public.es_directiva() or public.tiene_permiso('musica'); $$;
revoke execute on function public.puede_encuestas() from anon, public;
grant execute on function public.puede_encuestas() to authenticated;

-- Encuestas: las ve el área; las crea y cierra la directiva
drop policy if exists "Encuestas: lectura área" on public.encuestas;
create policy "Encuestas: lectura área" on public.encuestas for select to authenticated
  using (public.es_musico() or public.es_admin());
drop policy if exists "Encuestas: gestión" on public.encuestas;
create policy "Encuestas: gestión" on public.encuestas for all to authenticated
  using (public.puede_encuestas()) with check (public.puede_encuestas());

-- Votos: cada uno el suyo (y solo si la encuesta sigue abierta); se ven en el área para los resultados
drop policy if exists "Votos: lectura área" on public.encuesta_votos;
create policy "Votos: lectura área" on public.encuesta_votos for select to authenticated
  using (public.es_musico() or public.es_admin());
drop policy if exists "Votos: votar" on public.encuesta_votos;
create policy "Votos: votar" on public.encuesta_votos for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.encuestas e where e.id = encuesta_id and not e.cerrada));
drop policy if exists "Votos: cambiar el voto" on public.encuesta_votos;
create policy "Votos: cambiar el voto" on public.encuesta_votos for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.encuestas e where e.id = encuesta_id and not e.cerrada));
drop policy if exists "Votos: quitar el voto" on public.encuesta_votos;
create policy "Votos: quitar el voto" on public.encuesta_votos for delete to authenticated
  using (user_id = auth.uid() or public.puede_encuestas());
