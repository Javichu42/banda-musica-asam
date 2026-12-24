// Uso: node tools/faltan-ast.js  (añade --check para que falle si queda algo sin traducir)
// Lista los textos en castellano de js/app.js que no tienen traducción en js/ast.js
const fs = require("fs"), vm = require("vm");
const root = process.argv.slice(2).find(function (a) { return a[0] !== "-"; }) || require("path").join(__dirname, "..");
const src = fs.readFileSync(root + "/js/app.js", "utf8");
const ctx = { window: {} }; vm.createContext(ctx); vm.runInContext(fs.readFileSync(root + "/js/ast.js", "utf8"), ctx);
const AST = ctx.window.ASAM_AST;
const IGUAL = new Set(AST.igual || []);
function trOk(s) {
  const D = AST.exacto, t = s.trim();
  if (IGUAL.has(s) || IGUAL.has(t)) return true;
  if (D[s] !== undefined || D[t] !== undefined) return true;
  for (const r of AST.reglas) if (r[0].test(t)) return true;
  for (const p of AST.prefijos) if (s.indexOf(p[0]) === 0) return trOk(s.slice(p[0].length)) || true;
  let m = /^([^A-Za-zÀ-ÿ¡¿«0-9]+)(.+)$/.exec(s); if (m && D[m[2].trim()] !== undefined) return true;
  m = /^(.+?)(\s*[→↓↗]+)$/.exec(s); if (m && D[m[1].trim()] !== undefined) return true;
  return false;
}
const out = new Set();
// textos de interfaz: text: "...", placeholder/title/aria-label: "...", y cadenas sueltas como hijos de h(...)
const re = /(?:text|placeholder|title|"aria-label"|alt|label|l|help|ph)\s*:\s*"((?:[^"\\]|\\.)*)"|(?:,|\?|:|\[)\s*"((?:[^"\\]|\\.)*)"\s*(?=[,):])/g;
let m;
while ((m = re.exec(src))) {
  let s = (m[1] !== undefined ? m[1] : m[2]);
  if (!s) continue;
  s = s.replace(/\\"/g, '"').replace(/\\n/g, "\n");
  if (!/[a-záéíóúñ]{2}/i.test(s)) continue;            // sin palabras
  if (!/[A-ZÁÉÍÓÚÑ¿¡]/.test(s[0]) && !/\s/.test(s)) continue; // probablemente código
  if (/^[#.\/]|^(https?|mailto):|[{}<>=;]|\.(js|css|png|jpg|pdf)$/i.test(s) || /^[a-z_-]+$/.test(s)) continue;
  if (/^(btn|ico|aform|field|muted|small|status|role|pill)\b/.test(s)) continue;
  if (/^\s/.test(s) || /^[a-z][a-z0-9 -]*$/.test(s)) continue;  // trozos de frases o clases CSS
  if (!trOk(s)) out.add(s);
}
console.log(JSON.stringify([...out], null, 0));
console.error(out.size + " textos sin traducir");
if (process.argv.includes("--check") && out.size) process.exit(1);
