-- =====================================================================
-- Web de la ASAM · Pasar lista: cualquier miembro de la directiva
-- Hasta ahora solo podía pasar lista quien tenía el permiso «Área de
-- músicos». Con esto puede hacerlo cualquier miembro de la directiva
-- (los encargos no).
-- Ejecútalo en el SQL Editor de Supabase. Se puede volver a ejecutar.
-- =====================================================================
drop policy if exists "Pase de lista: la directiva" on public.pase_lista;
create policy "Pase de lista: la directiva" on public.pase_lista for all to authenticated
  using (public.es_directiva()) with check (public.es_directiva());
