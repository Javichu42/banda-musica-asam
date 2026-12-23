-- =====================================================================
-- Web de la ASAM · Archivo de pines de plata
-- Permite apuntar el pin de plata de personas que ya no están en la banda
-- (o que fallecieron y su cuenta se eliminó): sin ficha de músico, solo
-- con su nombre y el año. Si se borra la ficha de alguien con pin, su pin
-- se queda guardado y pasa solo al archivo.
-- En la web pública (página Historia) sale la lista de todos los que
-- tienen el pin: nombre y año. El motivo sigue siendo privado.
-- Cada pin se puede «ocultar» para que no salga en la web pública.
-- A los del archivo se les puede poner una foto.
-- Ejecútalo después de pines.sql. Se puede volver a ejecutar.
-- =====================================================================

alter table public.pines alter column musico_id drop not null;   -- vacío = en el archivo
alter table public.pines alter column fecha drop not null;       -- si no se sabe el día, basta el año
alter table public.pines add column if not exists anio int check (anio is null or anio between 1900 and 2100);
alter table public.pines add column if not exists fallecido boolean not null default false;
alter table public.pines add column if not exists oculto boolean not null default false;      -- no sale en la web pública
alter table public.pines add column if not exists foto text;                                   -- foto (solo para los del archivo)
alter table public.pines drop constraint if exists pines_fecha_o_anio;
alter table public.pines add constraint pines_fecha_o_anio check (fecha is not null or anio is not null);

-- Para la web pública: quién tiene el pin, el año y si ha fallecido (sin el motivo)
drop function if exists public.pines_publicos();
create function public.pines_publicos()
returns table (musico_id text, nombre text, anio int, fallecido boolean, foto text)
language sql stable security definer set search_path = public
as $$
  select p.musico_id, p.nombre, coalesce(extract(year from p.fecha)::int, p.anio), p.fallecido, p.foto
    from public.pines p
   where not p.oculto
   order by 3 desc nulls last, 2;
$$;
revoke execute on function public.pines_publicos() from public;
grant execute on function public.pines_publicos() to anon, authenticated;
