-- =====================================================================
-- Web de la ASAM · Foto de banner en los eventos
-- Quien tiene el permiso «Área de músicos» (crea y edita eventos) puede
-- subir la foto de banner de un evento a la carpeta eventos/ del almacén
-- de fotos. Quien tiene «Editar la web» ya podía subir fotos.
-- Ejecútalo en el SQL Editor de Supabase. Se puede volver a ejecutar.
-- =====================================================================
drop policy if exists "Fotos: banner de eventos (subir)" on storage.objects;
create policy "Fotos: banner de eventos (subir)" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and name like 'eventos/%' and public.tiene_permiso('musica'));
drop policy if exists "Fotos: banner de eventos (cambiar)" on storage.objects;
create policy "Fotos: banner de eventos (cambiar)" on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and name like 'eventos/%' and public.tiene_permiso('musica'));
drop policy if exists "Fotos: banner de eventos (borrar)" on storage.objects;
create policy "Fotos: banner de eventos (borrar)" on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and name like 'eventos/%' and public.tiene_permiso('musica'));
