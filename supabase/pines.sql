-- =====================================================================
-- Web de la ASAM · Pin de plata
-- El presidente/a entrega el pin de plata a algunos músicos (en el
-- concierto de Santa Cecilia). Se apunta la fecha y el motivo.
-- En la web pública solo se ve QUIÉN lo tiene (un arpa gris junto a su
-- nombre); la fecha y el motivo solo los ve el área privada.
-- Ejecútalo en el SQL Editor de Supabase. Se puede volver a ejecutar.
-- =====================================================================

create table if not exists public.pines (
  id           uuid        primary key default gen_random_uuid(),
  musico_id    text        not null unique,          -- id de la ficha del músico (contenido, colección musicos)
  nombre       text        not null default '',
  fecha        date        not null default current_date,
  motivo       text        not null default '' check (length(motivo) <= 1000),
  otorgado_por text,
  creado       timestamptz not null default now()
);
alter table public.pines enable row level security;

-- ¿Es el presidente/a (o el administrador general)?
create or replace function public.es_presidencia()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.administradores a
                  where a.user_id = auth.uid() and a.cargo_id in ('presidencia', 'admin-general'));
$$;
revoke execute on function public.es_presidencia() from anon, public;
grant execute on function public.es_presidencia() to authenticated;

-- Lectura completa (fecha y motivo): músicos, profesores y directiva
drop policy if exists "Pines: lectura área privada" on public.pines;
create policy "Pines: lectura área privada" on public.pines for select to authenticated
  using (public.es_musico() or public.es_admin());

-- Dar, cambiar o quitar el pin: solo presidencia
drop policy if exists "Pines: alta presidencia" on public.pines;
create policy "Pines: alta presidencia" on public.pines for insert to authenticated
  with check (public.es_presidencia());
drop policy if exists "Pines: cambios presidencia" on public.pines;
create policy "Pines: cambios presidencia" on public.pines for update to authenticated
  using (public.es_presidencia()) with check (public.es_presidencia());
drop policy if exists "Pines: borrar presidencia" on public.pines;
create policy "Pines: borrar presidencia" on public.pines for delete to authenticated
  using (public.es_presidencia());

-- Para la web pública: solo quién tiene el pin (sin fecha ni motivo)
create or replace function public.pines_publicos()
returns table (musico_id text)
language sql stable security definer set search_path = public
as $$ select p.musico_id from public.pines p; $$;
revoke execute on function public.pines_publicos() from public;
grant execute on function public.pines_publicos() to anon, authenticated;

-- Prueba: pin para Carlos Presa
insert into public.pines (musico_id, nombre, fecha, motivo, otorgado_por)
select c.id, c.datos->>'nombre', date '2026-11-22', 'Prueba: pin de plata de ejemplo (se puede quitar desde la web).', 'Prueba'
  from public.contenido c
 where c.coleccion = 'musicos' and c.datos->>'nombre' = 'Carlos Presa'
on conflict (musico_id) do nothing;
