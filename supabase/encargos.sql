-- =====================================================================
-- Web de la ASAM · Encargos y permiso «Galería y noticias»
--
-- 1) ENCARGOS: cargos para personas que NO son de la directiva pero se
--    encargan de algo (la web, las fotos, las partituras…). Tienen los
--    permisos de su cargo, pero no ven lo propio de la directiva (tareas,
--    reuniones, altas de socio y sugerencias) ni salen en la Junta
--    Directiva de la web pública.
-- 2) Permiso nuevo «prensa» (Galería y noticias): subir fotos a la
--    galería y publicar noticias, sin tocar el resto de la web.
-- 3) Cargo nuevo «Encargado/a de galería y noticias» (un encargo) con ese
--    permiso. Se asigna en Personas y accesos.
--
-- Ejecútalo en el SQL Editor de Supabase. Se puede volver a ejecutar.
-- =====================================================================

-- 1. Encargos ----------------------------------------------------------
alter table public.cargos add column if not exists encargo boolean not null default false;

-- ¿Es de la directiva de verdad? (tiene cargo y ese cargo no es un encargo)
create or replace function public.es_directiva()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.administradores a join public.cargos c on c.id = a.cargo_id
                  where a.user_id = auth.uid() and not c.encargo);
$$;
revoke execute on function public.es_directiva() from anon, public;
grant execute on function public.es_directiva() to authenticated;

-- Lo propio de la directiva: solo la directiva (no los encargos)
drop policy if exists "Tareas: administradores" on public.tareas;
create policy "Tareas: administradores" on public.tareas for all to authenticated
  using (public.es_directiva()) with check (public.es_directiva());

drop policy if exists "Reuniones: directiva" on public.reuniones;
create policy "Reuniones: directiva" on public.reuniones for all to authenticated
  using (public.es_directiva()) with check (public.es_directiva());

drop policy if exists "Asistencia a reuniones: la directiva la ve" on public.reunion_asistencias;
create policy "Asistencia a reuniones: la directiva la ve" on public.reunion_asistencias for select to authenticated
  using (public.es_directiva());
drop policy if exists "Asistencia a reuniones: cada uno la suya" on public.reunion_asistencias;
create policy "Asistencia a reuniones: cada uno la suya" on public.reunion_asistencias for insert to authenticated
  with check (user_id = auth.uid() and public.es_directiva());
drop policy if exists "Asistencia a reuniones: cambiar la propia" on public.reunion_asistencias;
create policy "Asistencia a reuniones: cambiar la propia" on public.reunion_asistencias for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.es_directiva());

drop policy if exists "Socios: la directiva las ve" on public.socios_solicitudes;
create policy "Socios: la directiva las ve" on public.socios_solicitudes for select to authenticated
  using (public.es_directiva());
drop policy if exists "Socios: la directiva las tramita" on public.socios_solicitudes;
create policy "Socios: la directiva las tramita" on public.socios_solicitudes for update to authenticated
  using (public.es_directiva()) with check (public.es_directiva());
drop policy if exists "Socios: la directiva las borra" on public.socios_solicitudes;
create policy "Socios: la directiva las borra" on public.socios_solicitudes for delete to authenticated
  using (public.es_directiva());

drop policy if exists "Socios: la directiva lee las hojas" on storage.objects;
create policy "Socios: la directiva lee las hojas" on storage.objects for select to authenticated
  using (bucket_id = 'socios' and public.es_directiva());
drop policy if exists "Socios: la directiva borra las hojas" on storage.objects;
create policy "Socios: la directiva borra las hojas" on storage.objects for delete to authenticated
  using (bucket_id = 'socios' and public.es_directiva());

drop policy if exists "Sugerencias: ver las propias o todas si eres admin" on public.sugerencias;
create policy "Sugerencias: ver las propias o todas si eres admin" on public.sugerencias for select to authenticated
  using (user_id = auth.uid() or public.es_directiva());
drop policy if exists "Sugerencias: marcar leída (admin)" on public.sugerencias;
create policy "Sugerencias: marcar leída (admin)" on public.sugerencias for update to authenticated
  using (public.es_directiva()) with check (public.es_directiva());
drop policy if exists "Sugerencias: borrar la propia o admin" on public.sugerencias;
create policy "Sugerencias: borrar la propia o admin" on public.sugerencias for delete to authenticated
  using (user_id = auth.uid() or public.es_directiva());

-- Los encargos no salen en la Junta Directiva de la web pública
create or replace function public.directiva_publica()
returns table (user_id uuid, nombre text, cargo text, orden int, foto text)
language sql stable security definer set search_path = public
as $$
  select a.user_id,
         coalesce(nullif(m.datos->>'nombre', ''), nullif(a.nombre, ''), 'Sin nombre') as nombre,
         c.nombre as cargo,
         c.orden,
         (select f.foto from public.fotos_perfil f where f.user_id = a.user_id and f.publica and not f.oculta) as foto
  from public.administradores a
  join public.cargos c on c.id = a.cargo_id
  left join lateral (
    select x.datos from public.contenido x
    where x.coleccion = 'musicos' and x.datos->>'user_id' = a.user_id::text
    limit 1
  ) m on true
  where c.id <> 'admin-general' and not c.encargo
  order by c.orden, 2;
$$;
revoke execute on function public.directiva_publica() from public;
grant execute on function public.directiva_publica() to anon, authenticated;

-- Mis permisos: también si mi cargo es un encargo
create or replace function public.mis_permisos()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'admin', exists (select 1 from public.administradores where user_id = auth.uid()),
    'cargo', (select c.nombre from public.administradores a join public.cargos c on c.id = a.cargo_id where a.user_id = auth.uid()),
    'cargo_id', (select a.cargo_id from public.administradores a where a.user_id = auth.uid()),
    'encargo', coalesce((select c.encargo from public.administradores a join public.cargos c on c.id = a.cargo_id where a.user_id = auth.uid()), false),
    'permisos', to_jsonb(public.mis_permisos_lista()),
    'foto', (select f.foto from public.fotos_perfil f where f.user_id = auth.uid()),
    'foto_publica', coalesce((select f.publica from public.fotos_perfil f where f.user_id = auth.uid()), false),
    'foto_oculta', coalesce((select f.oculta from public.fotos_perfil f where f.user_id = auth.uid()), false)
  );
$$;
revoke execute on function public.mis_permisos() from anon, public;
grant execute on function public.mis_permisos() to authenticated;

-- 2. Permiso «prensa»: galería (colección fotos) y noticias ------------
drop policy if exists "Contenido: alta según permisos" on public.contenido;
create policy "Contenido: alta según permisos" on public.contenido for insert to authenticated
  with check (
    public.tiene_permiso('web')
    or (coleccion = 'eventos' and public.tiene_permiso('musica'))
    or (coleccion in ('fotos', 'noticias') and public.tiene_permiso('prensa'))
    or (coleccion = 'musicos' and (public.tiene_permiso('cuentas') or (public.es_admin() and datos->>'user_id' = auth.uid()::text)))
  );
drop policy if exists "Contenido: edición según permisos" on public.contenido;
create policy "Contenido: edición según permisos" on public.contenido for update to authenticated
  using (
    public.tiene_permiso('web')
    or (coleccion = 'eventos' and public.tiene_permiso('musica'))
    or (coleccion in ('fotos', 'noticias') and public.tiene_permiso('prensa'))
    or (coleccion = 'musicos' and (public.tiene_permiso('cuentas') or (public.es_admin() and datos->>'user_id' = auth.uid()::text)))
  )
  with check (
    public.tiene_permiso('web')
    or (coleccion = 'eventos' and public.tiene_permiso('musica'))
    or (coleccion in ('fotos', 'noticias') and public.tiene_permiso('prensa'))
    or (coleccion = 'musicos' and (public.tiene_permiso('cuentas') or (public.es_admin() and datos->>'user_id' = auth.uid()::text)))
  );
drop policy if exists "Contenido: borrado según permisos" on public.contenido;
create policy "Contenido: borrado según permisos" on public.contenido for delete to authenticated
  using (
    public.tiene_permiso('web')
    or (coleccion = 'eventos' and public.tiene_permiso('musica'))
    or (coleccion in ('fotos', 'noticias') and public.tiene_permiso('prensa'))
    or (coleccion = 'musicos' and public.tiene_permiso('cuentas'))
  );

-- Subir y borrar fotos de la galería y de las noticias (no las de perfil de otros)
drop policy if exists "Fotos: subida permiso prensa" on storage.objects;
create policy "Fotos: subida permiso prensa" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and name not like 'perfiles/%' and public.tiene_permiso('prensa'));
drop policy if exists "Fotos: cambio permiso prensa" on storage.objects;
create policy "Fotos: cambio permiso prensa" on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and name not like 'perfiles/%' and public.tiene_permiso('prensa'));
drop policy if exists "Fotos: borrado permiso prensa" on storage.objects;
create policy "Fotos: borrado permiso prensa" on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and name not like 'perfiles/%' and public.tiene_permiso('prensa'));

-- 3. Cargo nuevo: Encargado/a de galería y noticias ---------------------
-- (antes hay que admitir el permiso nuevo en la lista de permisos válidos)
alter table public.cargos drop constraint if exists cargos_permisos_validos;
alter table public.cargos add constraint cargos_permisos_validos
  check (permisos <@ array['web', 'musica', 'cuentas', 'sanciones', 'prensa']);
insert into public.cargos (id, nombre, descripcion, orden, permisos, encargo)
values ('galeria-noticias', 'Encargado/a de galería y noticias', 'Sube fotos a la galería y publica noticias. No es de la directiva.', 80, array['prensa'], true)
on conflict (id) do update set permisos = excluded.permisos, encargo = true;
