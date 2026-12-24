-- =====================================================================
-- Web de la ASAM · Tareas automáticas de cada mañana
-- Cada mañana (07:00 UTC = 9:00 en verano y 8:00 en invierno, hora de
-- Asturias) llama a la función "avisos", que:
--   · recuerda los eventos de hoy que tengan «Recordatorio el mismo día»
--     (menos a quien dijo que no va);
--   · avisa a quien todavía no ha respondido a los eventos de dentro de 3 días;
--   · cierra las encuestas de los eventos que ya han pasado.
-- Cada aviso se manda una sola vez por evento.
-- Ejecútalo una vez en el SQL Editor. Se puede volver a ejecutar.
-- =====================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'asam-recordatorios';
select cron.schedule('asam-recordatorios', '0 7 * * *', $$
  select net.http_post(
    url     := 'https://zcrubsidorkdbvmzanzw.supabase.co/functions/v1/avisos',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body    := '{"action": "recordatorios"}'::jsonb
  );
$$);

-- Para comprobarlo: select * from cron.job;  ·  historial: select * from cron.job_run_details order by start_time desc limit 5;
