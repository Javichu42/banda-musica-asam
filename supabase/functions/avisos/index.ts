// Notificaciones al móvil de los músicos (Web Push).
// Acciones:
//   "clave"   → devuelve la clave pública VAPID (sin sesión: no es secreta)
//   "prueba"  → manda una notificación de prueba a los móviles de quien llama
//   "evento"  → avisa a los convocados de uno o varios eventos nuevos (permiso «Área de músicos»)
//   "anuncio" → avisa de un anuncio nuevo a sus destinatarios (cualquier miembro de la directiva)
//   "sancion" → avisa a la persona sancionada (permiso «Reglamento y sanciones»)
//   "cambio"  → avisa a todos los músicos de que ha cambiado la fecha, la hora o el lugar de un evento
//   "encuesta" → avisa de una encuesta nueva a sus destinatarios o a los convocados de su evento
//   "recordatorio" → recuerda un evento a los convocados que aún no han respondido (permiso «Área de músicos»)
//   "recordatorios" → (sin sesión; lo lanza la tarea diaria de Supabase) recordatorio del mismo día
//                     de los eventos de hoy que lo tengan activado, aviso a quien no ha respondido
//                     a los eventos de dentro de 3 días, cierre de las encuestas de eventos pasados
//                     y felicitación de los cumpleaños del día (al músico y aviso a toda la banda).
// Secretos: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY y, opcional, VAPID_CONTACT (mailto:…).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { enviarPush, Suscripcion } from "./webpush.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
type Musico = { user_id?: string; formacion?: string; nombre?: string; profesor?: boolean };
const FORMACIONES = ["Banda", "Bandín", "Banda y Bandín"];
type Evento = { id: string; titulo?: string; fecha?: string; hora?: string; lugar?: string; tipo?: string; formacion?: string };

function convocado(e: Evento, m: Musico) {
  const f = e.formacion || "Banda";
  if (f === "Asociación" || f === "Escuela") return true;
  if (f === "Profesorado") return !!m.profesor;
  if (!FORMACIONES.includes(String(m.formacion))) return false; // profesor que no toca en la banda
  if (m.formacion === "Banda y Bandín" || f === "Banda y Bandín") return true;
  return f === m.formacion;
}
function paraAnuncio(dest: string, m: Musico) {
  const d = dest || "Todos";
  if (d === "Todos") return true;
  if (d === "Profesorado") return !!m.profesor;
  if (!FORMACIONES.includes(String(m.formacion))) return false;
  return m.formacion === "Banda y Bandín" || m.formacion === d;
}
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
function fechaLarga(iso?: string) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return DIAS[dt.getUTCDay()] + " " + d + " de " + MESES[m - 1];
}

// Envía a una lista de usuarios y limpia los móviles que ya no existen
let VAPID = { publicKey: "", privateKey: "", contacto: "" };
// deno-lint-ignore no-explicit-any
async function enviarATodos(admin: any, userIds: string[], datos: Record<string, unknown>) {
  if (!userIds.length) return { personas: 0, moviles: 0, enviados: 0 };
  const { data: subs, error } = await admin.from("push_suscripciones").select("id, user_id, endpoint, p256dh, auth").in("user_id", userIds);
  if (error) throw error;
  let enviados = 0;
  const muertas: string[] = [];
  const errores: { servicio: string; estado: number; detalle: string }[] = [];
  const lista = (subs || []) as (Suscripcion & { id: string; user_id: string })[];
  await Promise.all(lista.map(async (s) => {
    const servicio = new URL(s.endpoint).host;
    try {
      const r = await enviarPush(s, datos, VAPID);
      if (r.status >= 200 && r.status < 300) enviados++;
      else if (r.status === 404 || r.status === 410) muertas.push(s.id);
      else { console.error("push", r.status, servicio, r.texto); errores.push({ servicio, estado: r.status, detalle: r.texto }); }
    } catch (e) { console.error("push", servicio, e); errores.push({ servicio, estado: 0, detalle: String(e) }); }
  }));
  if (muertas.length) await admin.from("push_suscripciones").delete().in("id", muertas);
  const conEnvio = new Set(lista.filter((s) => !muertas.includes(s.id)).map((s) => s.user_id));
  return { personas: conEnvio.size, moviles: lista.length - muertas.length, enviados, caducados: muertas.length, errores };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const vapid = { publicKey: Deno.env.get("VAPID_PUBLIC_KEY") || "", privateKey: Deno.env.get("VAPID_PRIVATE_KEY") || "", contacto: Deno.env.get("VAPID_CONTACT") || "mailto:administracion@bandadesiero.es" };
    VAPID = vapid;
    const body = await req.json().catch(() => ({}));
    // La clave pública no es secreta: se da sin sesión
    if (body.action === "clave") return json({ publicKey: vapid.publicKey || null });

    // ---------- Recordatorios del día (tarea programada, sin sesión) ----------
    if (body.action === "recordatorios") {
      if (!vapid.publicKey || !vapid.privateKey) return json({ error: "Faltan las claves VAPID." }, 503);
      const adm = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
      const hoy = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
      const { data: evRows, error: ee } = await adm.from("contenido").select("id, datos").eq("coleccion", "eventos").filter("datos->>fecha", "eq", hoy).filter("datos->>recordatorio", "eq", "si");
      if (ee) throw ee;
      const pendientes = (evRows || []).filter((r) => (r.datos as Record<string, unknown>).recordatorio_enviado !== hoy);
      // Dentro de 3 días: se avisa a los convocados que todavía no han respondido (una sola vez por evento)
      const [hy, hm, hd] = hoy.split("-").map(Number);
      const en3 = new Date(Date.UTC(hy, hm - 1, hd + 3)).toISOString().slice(0, 10);
      const { data: ev3Rows, error: e3 } = await adm.from("contenido").select("id, datos").eq("coleccion", "eventos").filter("datos->>fecha", "eq", en3);
      if (e3) throw e3;
      const pendientes3 = (ev3Rows || []).filter((r) => !(r.datos as Record<string, unknown>).aviso3_enviado);
      // Las encuestas de eventos ya pasados se cierran solas
      let encCerradas = 0;
      const { data: encAbiertas } = await adm.from("encuestas").select("id, evento_id").eq("cerrada", false).not("evento_id", "is", null);
      if (encAbiertas && encAbiertas.length) {
        const evIds = [...new Set(encAbiertas.map((x) => String(x.evento_id)))];
        const { data: evE } = await adm.from("contenido").select("id, datos").eq("coleccion", "eventos").in("id", evIds);
        const pasados = new Set((evE || []).filter((r) => {
          const d = r.datos as Record<string, unknown>;
          return String(d.fecha_fin || d.fecha || "9999") < hoy;
        }).map((r) => String(r.id)));
        const cerrar = encAbiertas.filter((x) => pasados.has(String(x.evento_id))).map((x) => x.id);
        if (cerrar.length) { await adm.from("encuestas").update({ cerrada: true }).in("id", cerrar); encCerradas = cerrar.length; }
      }
      const { data: musRows } = await adm.from("contenido").select("datos").eq("coleccion", "musicos");
      const mus: Musico[] = (musRows || []).map((r) => r.datos as Musico).filter((m) => m && m.user_id);
      // Cumpleaños de hoy: felicitación al músico y aviso a toda la banda (una vez al año)
      const cumples: string[] = [];
      const bisiesto = (hy % 4 === 0 && hy % 100 !== 0) || hy % 400 === 0;
      const dias = [hd].concat(hm === 2 && hd === 28 && !bisiesto ? [29] : []);
      const { data: cuRows, error: ce } = await adm.from("cumpleanos").select("user_id, dia, avisado").eq("mes", hm).in("dia", dias);
      if (!ce) {
        const todos = mus.filter((m) => FORMACIONES.includes(String(m.formacion))).map((m) => String(m.user_id));
        for (const c of (cuRows || []).filter((x) => x.avisado !== hy)) {
          const m = mus.find((x) => String(x.user_id) === String(c.user_id));
          if (!m || !FORMACIONES.includes(String(m.formacion))) continue;
          await adm.from("cumpleanos").update({ avisado: hy }).eq("user_id", c.user_id);
          const nombre = String(m.nombre || "un músico");
          const primero = nombre.split(" ")[0];
          await enviarATodos(adm, [String(c.user_id)], { title: "🎂 ¡Feliz cumpleaños, " + primero + "!", body: "Toda la banda te felicita. ¡Que lo pases genial!", url: "/#musicos-inicio", tag: "cumple-" + c.user_id + "-" + hy });
          await enviarATodos(adm, todos.filter((u) => u !== String(c.user_id)), { title: "🎂 Hoy es el cumpleaños de " + nombre, body: "¡No te olvides de felicitarle!", url: "/#musicos-inicio", tag: "cumple-" + c.user_id + "-" + hy });
          cumples.push(nombre);
        }
      }
      if (!pendientes.length && !pendientes3.length) return json({ ok: true, eventos: 0, encuestasCerradas: encCerradas, cumpleanos: cumples.length });
      const resumen = [];
      for (const row of pendientes) {
        const e = { id: row.id, ...(row.datos as Evento) } as Evento;
        // Se marca antes de enviar: si la tarea se lanza dos veces, no se repite el aviso
        await adm.from("contenido").update({ datos: { ...(row.datos as Record<string, unknown>), recordatorio_enviado: hoy } }).eq("coleccion", "eventos").eq("id", row.id);
        const { data: as } = await adm.from("asistencias").select("user_id, estado").eq("evento_id", row.id);
        const noVan = new Set((as || []).filter((a) => a.estado === "no").map((a) => String(a.user_id)));
        const quien = mus.filter((m) => convocado(e, m) && !noVan.has(String(m.user_id))).map((m) => String(m.user_id));
        const r = await enviarATodos(adm, quien, { title: "⏰ Hoy: " + (e.titulo || "convocatoria").slice(0, 100), body: ((e.hora ? "A las " + e.hora : "Hoy") + (e.lugar ? " · " + e.lugar : "") + ". Toca para ver los detalles.").slice(0, 240), url: "/#musicos-evento~" + e.id, tag: "recordatorio-" + e.id });
        resumen.push({ id: e.id, ...r });
      }
      for (const row of pendientes3) {
        const e = { id: row.id, ...(row.datos as Evento) } as Evento;
        await adm.from("contenido").update({ datos: { ...(row.datos as Record<string, unknown>), aviso3_enviado: hoy } }).eq("coleccion", "eventos").eq("id", row.id);
        const { data: as } = await adm.from("asistencias").select("user_id").eq("evento_id", row.id);
        const respondido = new Set((as || []).map((a) => String(a.user_id)));
        const quien = mus.filter((m) => convocado(e, m) && !respondido.has(String(m.user_id))).map((m) => String(m.user_id));
        const cuando = fechaLarga(e.fecha) + (e.hora ? " a las " + e.hora : "");
        const r = await enviarATodos(adm, quien, { title: ("⏰ ¿Vas a ir? " + (e.titulo || "")).slice(0, 120), body: ("Todavía no has respondido. " + cuando + (e.lugar ? " · " + e.lugar : "") + ". Toca para responder.").slice(0, 240), url: "/#musicos-evento~" + e.id, tag: "pregunta-" + e.id });
        resumen.push({ id: e.id, a3dias: true, ...r });
      }
      return json({ ok: true, eventos: resumen.length, encuestasCerradas: encCerradas, cumpleanos: cumples.length, resumen });
    }

    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Tienes que iniciar sesión." }, 401);
    const userClient = createClient(url, anon, { global: { headers: { Authorization: "Bearer " + token } }, auth: { persistSession: false } });
    const { data: ud, error: uerr } = await userClient.auth.getUser(token);
    if (uerr || !ud?.user) return json({ error: "Tu sesión ha caducado. Vuelve a iniciar sesión." }, 401);

    if (!vapid.publicKey || !vapid.privateKey) return json({ error: "Las notificaciones no están configuradas (faltan las claves VAPID)." }, 503);

    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

    const enviarA = (userIds: string[], datos: Record<string, unknown>) => enviarATodos(admin, userIds, datos);

    if (body.action === "prueba") {
      const r = await enviarA([ud.user.id], { title: "🔔 Avisos activados", body: "Así te llegarán las convocatorias de la Banda de Música de Siero.", url: "/#musicos-agenda", tag: "prueba" });
      return json({ ok: true, ...r });
    }

    // ---------- Sanciones: quien tiene el permiso avisa a la persona sancionada ----------
    if (body.action === "sancion") {
      const { data: puede } = await userClient.rpc("tiene_permiso", { p: "sanciones" });
      if (puede !== true) return json({ error: "Tu cargo no puede gestionar sanciones." }, 403);
      const { data: sr, error: se } = await admin.from("sanciones").select("id, user_id, gravedad").eq("id", String(body.id || "")).limit(1);
      if (se) throw se;
      const s = sr && sr[0];
      if (!s) return json({ error: "No se encuentra la sanción." }, 404);
      const enlace = "/#musicos-rri~sanciones~" + s.id;
      // En la pantalla bloqueada no se muestra el motivo: solo que hay algo que mirar
      const datos = String(body.motivo) === "cambio"
        ? { title: "⚖️ Se ha modificado una sanción tuya", body: "Toca para verla.", url: enlace, tag: "sancion-" + s.id }
        : { title: "⚖️ Tienes una sanción nueva", body: "Gravedad: " + String(s.gravedad).toLowerCase() + ". Toca para ver el motivo.", url: enlace, tag: "sancion-" + s.id };
      const r = await enviarA([s.user_id], datos);
      return json({ ok: true, ...r });
    }

    const { data: musRows, error: me } = await admin.from("contenido").select("datos").eq("coleccion", "musicos");
    if (me) throw me;
    const musicos: Musico[] = (musRows || []).map((r) => r.datos as Musico).filter((m) => m && m.user_id);

    if (body.action === "evento") {
      const { data: puede } = await userClient.rpc("tiene_permiso", { p: "musica" });
      if (puede !== true) return json({ error: "Tu cargo no puede avisar de eventos." }, 403);
      const ids: string[] = (Array.isArray(body.ids) ? body.ids : [body.id]).filter(Boolean).map(String).slice(0, 200);
      if (!ids.length) return json({ error: "Falta el evento." }, 400);
      const { data: evRows, error: ee } = await admin.from("contenido").select("id, datos").eq("coleccion", "eventos").in("id", ids);
      if (ee) throw ee;
      const evs: Evento[] = (evRows || []).map((r) => ({ id: r.id, ...(r.datos as Evento) })).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
      if (!evs.length) return json({ error: "No se encuentra el evento." }, 404);
      const e = evs[0];
      const quien = musicos.filter((m) => convocado(e, m) && m.user_id !== ud.user.id).map((m) => String(m.user_id));
      const tipo = e.tipo ? e.tipo.toLowerCase() : "convocatoria";
      const title = evs.length > 1 ? "📅 " + evs.length + " " + (e.tipo === "Ensayo" ? "ensayos" : "convocatorias") + " nuevas: " + (e.titulo || "") : "📅 Nueva " + (["ensayo", "concierto", "pasacalles", "desfile"].includes(tipo) ? "convocatoria" : tipo) + ": " + (e.titulo || "");
      const cuando = fechaLarga(e.fecha) + (e.hora ? " a las " + e.hora : "");
      const text = evs.length > 1 ? "Desde el " + cuando + (e.lugar ? " · " + e.lugar : "") + ". ¿Vas a ir? Responde en la agenda." : cuando + (e.lugar ? " · " + e.lugar : "") + ". ¿Vas a ir? Toca para responder.";
      const r = await enviarA(quien, { title: title.slice(0, 120), body: text.slice(0, 240), url: evs.length > 1 ? "/#musicos-agenda" : "/#musicos-evento~" + e.id, tag: "evento-" + e.id });
      return json({ ok: true, ...r });
    }

    if (body.action === "recordatorio") {
      const { data: puede } = await userClient.rpc("tiene_permiso", { p: "musica" });
      if (puede !== true) return json({ error: "Tu cargo no puede mandar recordatorios." }, 403);
      const { data: evRows, error: ee } = await admin.from("contenido").select("id, datos").eq("coleccion", "eventos").eq("id", String(body.id || "")).limit(1);
      if (ee) throw ee;
      const row = evRows && evRows[0];
      if (!row) return json({ error: "No se encuentra el evento." }, 404);
      const e = { id: row.id, ...(row.datos as Evento) } as Evento;
      const { data: as, error: ae } = await admin.from("asistencias").select("user_id").eq("evento_id", row.id);
      if (ae) throw ae;
      const respondido = new Set((as || []).map((a) => String(a.user_id)));
      const quien = musicos.filter((m) => convocado(e, m) && !respondido.has(String(m.user_id)) && m.user_id !== ud.user.id).map((m) => String(m.user_id));
      const cuando = fechaLarga(e.fecha) + (e.hora ? " a las " + e.hora : "");
      const r = await enviarA(quien, { title: ("⏰ ¿Vas a ir? " + (e.titulo || "")).slice(0, 120), body: ("Todavía no has respondido. " + cuando + (e.lugar ? " · " + e.lugar : "") + ". Toca para responder.").slice(0, 240), url: "/#musicos-evento~" + e.id, tag: "pregunta-" + e.id });
      return json({ ok: true, pendientes: quien.length, sinMovil: quien.length - r.personas, ...r });
    }

    if (body.action === "anuncio") {
      const { data: esAdmin } = await userClient.rpc("es_admin");
      if (esAdmin !== true) return json({ error: "Solo la directiva puede avisar de anuncios." }, 403);
      const { data: an, error: ae } = await admin.from("interno").select("id, datos").eq("coleccion", "anuncios").eq("id", String(body.id || "")).limit(1);
      if (ae) throw ae;
      const a = an && an[0];
      if (!a) return json({ error: "No se encuentra el anuncio." }, 404);
      const d = a.datos as { titulo?: string; texto?: string; destinatarios?: string };
      const quien = musicos.filter((m) => paraAnuncio(d.destinatarios || "Todos", m) && m.user_id !== ud.user.id).map((m) => String(m.user_id));
      const r = await enviarA(quien, { title: "📣 " + (d.titulo || "Nuevo aviso").slice(0, 110), body: (d.texto || "Toca para leerlo.").slice(0, 240), url: "/#musicos-avisos", tag: "anuncio-" + a.id });
      return json({ ok: true, ...r });
    }

    // ---------- Cambio de fecha, hora o lugar de un evento: aviso a todos los músicos ----------
    if (body.action === "cambio") {
      const { data: m1 } = await userClient.rpc("tiene_permiso", { p: "musica" });
      const { data: m2 } = await userClient.rpc("es_admin");
      if (m1 !== true && m2 !== true) return json({ error: "Tu cargo no puede cambiar eventos." }, 403);
      const { data: evRows, error: ee } = await admin.from("contenido").select("id, datos").eq("coleccion", "eventos").eq("id", String(body.id || "")).limit(1);
      if (ee) throw ee;
      const row = evRows && evRows[0];
      if (!row) return json({ error: "No se encuentra el evento." }, 404);
      const e = { id: row.id, ...(row.datos as Evento) } as Evento;
      const quien = musicos.filter((m) => FORMACIONES.includes(String(m.formacion)) && m.user_id !== ud.user.id).map((m) => String(m.user_id));
      const cambios: string[] = (Array.isArray(body.cambios) ? body.cambios : []).map(String).slice(0, 4);
      const que = cambios.length ? "Cambia " + (cambios.length > 1 ? cambios.slice(0, -1).join(", ") + " y " + cambios[cambios.length - 1] : cambios[0]) + ". " : "";
      const cuando = fechaLarga(e.fecha) + (e.hora ? " a las " + e.hora : "");
      const r = await enviarA(quien, { title: ("✏️ Cambio: " + (e.titulo || "evento")).slice(0, 120), body: (que + "Ahora: " + cuando + (e.lugar ? " · " + e.lugar : "") + ".").slice(0, 240), url: "/#musicos-evento~" + e.id, tag: "cambio-" + e.id });
      return json({ ok: true, ...r });
    }

    // ---------- Encuesta nueva: a sus destinatarios (o a los convocados del evento) ----------
    if (body.action === "encuesta") {
      const { data: puede } = await userClient.rpc("puede_encuestas");
      if (puede !== true) return json({ error: "Tu cargo no puede crear encuestas." }, 403);
      const { data: er, error: ee } = await admin.from("encuestas").select("id, pregunta, evento_id, destinatarios").eq("id", String(body.id || "")).limit(1);
      if (ee) throw ee;
      const enc = er && er[0];
      if (!enc) return json({ error: "No se encuentra la encuesta." }, 404);
      let quien: string[];
      let donde = "";
      if (enc.evento_id) {
        const { data: evRows } = await admin.from("contenido").select("id, datos").eq("coleccion", "eventos").eq("id", String(enc.evento_id)).limit(1);
        const row = evRows && evRows[0];
        const e = row ? { id: row.id, ...(row.datos as Evento) } as Evento : { id: String(enc.evento_id) } as Evento;
        donde = e.titulo ? " (" + e.titulo + ")" : "";
        quien = musicos.filter((m) => convocado(e, m) && m.user_id !== ud.user.id).map((m) => String(m.user_id));
      } else {
        quien = musicos.filter((m) => paraAnuncio(enc.destinatarios || "Todos", m) && m.user_id !== ud.user.id).map((m) => String(m.user_id));
      }
      const r = await enviarA(quien, { title: ("📊 Encuesta nueva" + donde).slice(0, 120), body: (String(enc.pregunta || "") + " Toca para responder.").slice(0, 240), url: enc.evento_id ? "/#musicos-evento~" + enc.evento_id : "/#musicos-avisos", tag: "encuesta-" + enc.id });
      return json({ ok: true, ...r });
    }

    return json({ error: "Acción desconocida." }, 400);
  } catch (e) {
    console.error(e);
    const msg = e instanceof Error ? e.message : (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e));
    return json({ error: "Error interno: " + msg }, 500);
  }
});
