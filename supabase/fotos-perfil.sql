-- =====================================================================
-- Web de la ASAM · Fotos de perfil y quién las ve
-- Cada persona elige en su Perfil si su foto sale en la web pública
-- (plantilla de Banda y Bandín, Junta Directiva y Profesorado).
-- Por defecto NO sale: hay que activarlo. Dentro del Área de músicos y
-- de la directiva la foto se sigue viendo.
-- Quien tiene el permiso «Editar la web» puede ocultar una foto que no
-- sea adecuada; queda oculta hasta que la vuelva a mostrar.
-- Ejecútalo después de perfil.sql y junta-publica.sql. Se puede volver a ejecutar.
-- =====================================================================

create table if not exists public.fotos_perfil (
  user_id      uuid        primary key references auth.users (id) on delete cascade,
  foto         text        check (foto is null or foto like 'perfiles/%'),
  publica      boolean     not null default false,
  oculta       boolean     not null default false,
  oculta_por   text,
  oculta_fecha timestamptz,
  actualizado  timestamptz not null default now()
);
alter table public.fotos_perfil enable row level security;

-- Las ven (con sus datos) los músicos, profesores y la directiva; nadie escribe directamente
drop policy if exists "Fotos de perfil: lectura área privada" on public.fotos_perfil;
create policy "Fotos de perfil: lectura área privada" on public.fotos_perfil for select to authenticated
  using (public.es_musico() or public.es_admin());

-- Pasar las fotos que ya había (estaban en la ficha pública del músico y en la directiva)
insert into public.fotos_perfil (user_id, foto)
select (c.datos->>'user_id')::uuid, c.datos->>'foto'
  from public.contenido c
 where c.coleccion = 'musicos' and coalesce(c.datos->>'user_id', '') <> '' and coalesce(c.datos->>'foto', '') like 'perfiles/%'
   and exists (select 1 from auth.users u where u.id = (c.datos->>'user_id')::uuid)
on conflict (user_id) do nothing;
insert into public.fotos_perfil (user_id, foto)
select a.user_id, a.foto from public.administradores a where coalesce(a.foto, '') like 'perfiles/%'
on conflict (user_id) do nothing;
-- …y se quitan de los datos públicos (las fotos de músicos sin cuenta, subidas a mano, se quedan)
update public.contenido set datos = datos - 'foto'
 where coleccion = 'musicos' and coalesce(datos->>'user_id', '') <> '' and datos ? 'foto';
update public.administradores set foto = null where foto is not null;

-- Cambiar la foto propia
create or replace function public.cambiar_mi_foto(p_path text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Tienes que iniciar sesión.'; end if;
  if p_path is not null and p_path not like 'perfiles/' || auth.uid()::text || '/%' then
    raise exception 'Esa foto no es tuya.';
  end if;
  insert into public.fotos_perfil (user_id, foto) values (auth.uid(), p_path)
  on conflict (user_id) do update set foto = excluded.foto, actualizado = now();
end;
$$;
revoke execute on function public.cambiar_mi_foto(text) from anon, public;
grant execute on function public.cambiar_mi_foto(text) to authenticated;

-- Elegir si la foto propia sale en la web pública
create or replace function public.mi_foto_publica(p_publica boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Tienes que iniciar sesión.'; end if;
  insert into public.fotos_perfil (user_id, publica) values (auth.uid(), coalesce(p_publica, false))
  on conflict (user_id) do update set publica = coalesce(p_publica, false), actualizado = now();
end;
$$;
revoke execute on function public.mi_foto_publica(boolean) from anon, public;
grant execute on function public.mi_foto_publica(boolean) to authenticated;

-- La directiva (permiso «Editar la web») oculta o vuelve a mostrar la foto de alguien
create or replace function public.ocultar_foto(p_user uuid, p_oculta boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.tiene_permiso('web') then raise exception 'Tu cargo no puede ocultar fotos.'; end if;
  update public.fotos_perfil
     set oculta = coalesce(p_oculta, false),
         oculta_por = case when p_oculta then (select coalesce(nullif(a.nombre, ''), a.usuario) from public.administradores a where a.user_id = auth.uid()) end,
         oculta_fecha = case when p_oculta then now() end,
         actualizado = now()
   where user_id = p_user;
end;
$$;
revoke execute on function public.ocultar_foto(uuid, boolean) from anon, public;
grant execute on function public.ocultar_foto(uuid, boolean) to authenticated;

-- Fotos que se pueden enseñar en la web pública (cualquiera, también sin sesión)
create or replace function public.fotos_publicas()
returns table (user_id uuid, foto text)
language sql stable security definer set search_path = public
as $$
  select f.user_id, f.foto from public.fotos_perfil f
   where f.publica and not f.oculta and f.foto is not null;
$$;
revoke execute on function public.fotos_publicas() from public;
grant execute on function public.fotos_publicas() to anon, authenticated;

-- La Junta pública ya solo enseña la foto si la persona lo ha elegido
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
  where c.id <> 'admin-general'
  order by c.orden, 2;
$$;
revoke execute on function public.directiva_publica() from public;
grant execute on function public.directiva_publica() to anon, authenticated;

-- Mis permisos (con mi foto, si es pública y si la directiva la ha ocultado)
create or replace function public.mis_permisos()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'admin', exists (select 1 from public.administradores where user_id = auth.uid()),
    'cargo', (select c.nombre from public.administradores a join public.cargos c on c.id = a.cargo_id where a.user_id = auth.uid()),
    'cargo_id', (select a.cargo_id from public.administradores a where a.user_id = auth.uid()),
    'permisos', to_jsonb(public.mis_permisos_lista()),
    'foto', (select f.foto from public.fotos_perfil f where f.user_id = auth.uid()),
    'foto_publica', coalesce((select f.publica from public.fotos_perfil f where f.user_id = auth.uid()), false),
    'foto_oculta', coalesce((select f.oculta from public.fotos_perfil f where f.user_id = auth.uid()), false)
  );
$$;
revoke execute on function public.mis_permisos() from anon, public;
grant execute on function public.mis_permisos() to authenticated;
