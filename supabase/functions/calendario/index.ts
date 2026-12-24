// Calendario de cada músico para suscribirse desde el móvil (iPhone, Google Calendar…).
// GET /functions/v1/calendario?t=<enlace secreto>  →  fichero .ics con sus convocatorias.
// El enlace secreto lo crea cada músico en su Perfil (tabla calendario_tokens).
// Se despliega sin verificar JWT: los calendarios no pueden mandar la sesión.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

type Musico = { user_id?: string; formacion?: string; profesor?: boolean };
type Evento = { titulo?: string; fecha?: string; hora?: string; hora_fin?: string; lugar?: string; direccion?: string; tipo?: string; formacion?: string; notas?: string; indumentaria?: string };
const FORMACIONES = ["Banda", "Bandín", "Banda y Bandín"];

function convocado(e: Evento, m: Musico) {
  const f = e.formacion || "Banda";
  if (f === "Asociación" || f === "Escuela") return true;
  if (f === "Profesorado") return !!m.profesor;
  if (!FORMACIONES.includes(String(m.formacion))) return false;
  if (m.formacion === "Banda y Bandín" || f === "Banda y Bandín") return true;
  return f === m.formacion;
}
function esc(s: string) { return String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n"); }
function fold(l: string) {
  const out: string[] = []; let cur = "";
  for (const ch of l) { if (new TextEncoder().encode(cur + ch).length > 73) { out.push(cur); cur = " " + ch; } else cur += ch; }
  out.push(cur); return out.join("\r\n");
}
const d8 = (f: string) => f.replace(/-/g, "");
const t6 = (h: string) => { const [a, b] = h.split(":"); return a.padStart(2, "0") + (b || "00").padStart(2, "0") + "00"; };
function sumarDia(f: string) { const [y, m, d] = f.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10); }
function finPorDefecto(f: string, h: string) {
  const [hh, mm] = h.split(":").map(Number); const t = hh * 60 + (mm || 0) + 120;
  if (t >= 24 * 60) return { f: sumarDia(f), h: "23:59" };
  return { f, h: String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0") };
}
const VTZ = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Madrid",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "TZNAME:CEST", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "TZNAME:CET", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "END:VTIMEZONE",
];

Deno.serve(async (req: Request) => {
  const token = new URL(req.url).searchParams.get("t") || "";
  if (!/^[a-f0-9]{32,128}$/.test(token)) return new Response("Enlace no válido.", { status: 404 });
  const adm = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: tk } = await adm.from("calendario_tokens").select("user_id").eq("token", token).limit(1);
  const uid = tk && tk[0] && String(tk[0].user_id);
  if (!uid) return new Response("Enlace no válido.", { status: 404 });
  const { data: mr } = await adm.from("contenido").select("datos").eq("coleccion", "musicos").filter("datos->>user_id", "eq", uid).limit(1);
  const m = (mr && mr[0] ? mr[0].datos : null) as Musico | null;
  if (!m) return new Response("Enlace no válido.", { status: 404 });

  const hoy = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
  const [y, mo, d] = hoy.split("-").map(Number);
  const desde = new Date(Date.UTC(y, mo - 1, d - 90)).toISOString().slice(0, 10);
  const { data: evRows, error } = await adm.from("contenido").select("id, datos").eq("coleccion", "eventos").filter("datos->>fecha", "gte", desde);
  if (error) return new Response("Error al leer la agenda.", { status: 500 });

  const base = (Deno.env.get("WEB_URL") || "https://bandadesiero.es").replace(/\/$/, "");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const L: string[] = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ASAM//Agenda de músicos//ES", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:Banda de Siero", "X-WR-TIMEZONE:Europe/Madrid", "REFRESH-INTERVAL;VALUE=DURATION:PT6H", "X-PUBLISHED-TTL:PT6H", ...VTZ];
  for (const r of evRows || []) {
    const e = r.datos as Evento;
    if (!e || !e.fecha || !/^\d{4}-\d{2}-\d{2}$/.test(e.fecha) || !convocado(e, m)) continue;
    L.push("BEGIN:VEVENT", "UID:" + r.id + "@bandadesiero.es", "DTSTAMP:" + stamp);
    if (e.hora && /^\d{1,2}:\d{2}$/.test(e.hora)) {
      const fin = e.hora_fin && /^\d{1,2}:\d{2}$/.test(e.hora_fin) && e.hora_fin > e.hora ? { f: e.fecha, h: e.hora_fin } : finPorDefecto(e.fecha, e.hora);
      L.push("DTSTART;TZID=Europe/Madrid:" + d8(e.fecha) + "T" + t6(e.hora), "DTEND;TZID=Europe/Madrid:" + d8(fin.f) + "T" + t6(fin.h));
    } else {
      L.push("DTSTART;VALUE=DATE:" + d8(e.fecha), "DTEND;VALUE=DATE:" + d8(sumarDia(e.fecha)));
    }
    L.push(fold("SUMMARY:" + esc((e.tipo && e.tipo !== "Concierto" && !String(e.titulo || "").toLowerCase().includes(e.tipo.toLowerCase()) ? e.tipo + ": " : "") + (e.titulo || "Convocatoria"))));
    const lugar = [e.lugar, e.direccion].filter(Boolean).join(", ");
    if (lugar) L.push(fold("LOCATION:" + esc(lugar)));
    const desc = [e.notas, e.indumentaria ? "Indumentaria: " + e.indumentaria : "", "Responde en la app: " + base + "/#musicos-evento~" + r.id].filter(Boolean).join("\n\n");
    L.push(fold("DESCRIPTION:" + esc(desc)), "URL:" + base + "/#musicos-evento~" + r.id, "END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return new Response(L.join("\r\n") + "\r\n", { headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-store", "Content-Disposition": 'inline; filename="banda-siero.ics"' } });
});
