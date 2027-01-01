/* Lingua dell'interfaccia (6.0). I file di static/ restano scritti in italiano; questo programma ne ricava le copie inglesi in
   static/en/ con il dizionario tools/dizionario.json. Si usa solo quando si prepara una versione: il pacchetto contiene gia' le copie.

     node tools/traduci.mjs estrai [file]     le frasi che non hanno ancora una traduzione
     node tools/traduci.mjs genera            scrive static/en/
     node tools/traduci.mjs controlla         dice se static/en/ e' aggiornata e se manca qualcosa

   Serve il modulo acorn (npm i acorn acorn-walk), cercato anche in ACORN=/cartella/node_modules.

   Una "frase" e' una stringa, un modello `...${x}...` oppure una somma "..." + x + "...": la chiave porta ${0}, ${1} al posto dei
   valori, che nella traduzione possono cambiare di posto. Le stringhe usate come codice (confronti, chiavi, classi, indirizzi) non si
   toccano: conta il posto in cui stanno, non che cosa c'e' scritto. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const QUI = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(QUI, "../../wgdash");
const req = createRequire(path.join(process.env.ACORN || path.join(QUI, "node_modules"), "x.js"));
const acorn = req("acorn");
const STATIC = path.join(ROOT, "static"), OUT = path.join(STATIC, "en"), DICT = path.join(QUI, "dizionario.json");
const SKIP = new Set([]);
const dict = fs.existsSync(DICT) ? JSON.parse(fs.readFileSync(DICT, "utf8")) : { frasi: {}, uguali: [], file: {} };
const same = new Set(dict.uguali);
/* tools/dizionario.json: "frasi" {italiano: inglese} per tutti i file; "uguali" quelle che restano come sono; "file" {nome: {it: en}} per
   le parole che altrove sono codice; "posti" [{file, nel, frasi}] per una parola che nello stesso file e' sia codice sia testo ("nel" e' il
   pezzo di sorgente in cui e' testo, e ci deve essere una volta sola) */

// ------------------------------------------------------------ dove una stringa e' codice e non testo
const CODE_PROPS = new Set(["class", "id", "type", "role", "name", "href", "for", "d", "viewBox", "fill", "stroke", "key", "k", "sort", "dir", "action", "cls", "method", "rel", "target", "autocomplete", "inputmode",
  "aria-current", "aria-live", "aria-controls", "aria-describedby", "aria-activedescendant", "aria-haspopup", "aria-expanded", "aria-pressed", "aria-hidden", "aria-modal", "aria-orientation", "pattern", "vars"]);
const CODE_CALLS = new Set(["getElementById", "querySelector", "querySelectorAll", "closest", "matches", "addEventListener", "removeEventListener", "setAttribute", "removeAttribute", "getAttribute", "getItem", "setItem", "removeItem",
  "createElement", "createElementNS", "getPropertyValue", "setProperty", "param", "api", "post", "startsWith", "endsWith", "split", "indexOf", "has", "get", "delete", "add", "remove", "toggle", "contains", "matchMedia", "getContext", "svgEl", "S",
  "localeCompare", "normalize", "adminAction_", "sectionTabs", "init", "replace", "RegExp", "exec", "test", "charAt", "Error_"]);
// chiamate senza oggetto davanti: add("Cosa fare", ...) e' una funzione della pagina, classList.add("x") no
const CODE_LOCAL = new Set(["addEventListener", "removeEventListener", "api", "post", "param", "svgEl", "S", "matchMedia", "RegExp"]);
const calleeName = n => n.type === "Identifier" ? n.name : n.type === "MemberExpression" && !n.computed ? n.property.name : "";
const isStr = n => n && (n.type === "Literal" && typeof n.value === "string" || n.type === "TemplateLiteral");

function units(src, file) {
  const ast = acorn.parse(src, { ecmaVersion: 2023, sourceType: "script", allowAwaitOutsideFunction: true }), out = [];
  /* i nodi non comprendono le parentesi che li racchiudono: qui si riprendono quelle rimaste fuori */
  function whole(s, e) {
    let d = 0, min = 0;
    for (const t of acorn.tokenizer(src.slice(s, e), { ecmaVersion: 2023 })) { if (t.type.label === "(") d++; else if (t.type.label === ")") min = Math.min(min, --d); }
    for (let i = min; i < 0; i++) s = src.lastIndexOf("(", s - 1);
    for (let i = d - min; i > 0; i--) e = src.indexOf(")", e) + 1;
    return [s, e];
  }
  /* somma con almeno una stringa -> pezzi, null se non e' una frase */
  function chain(n) {
    const ops = []; let x = n;
    while (x.type === "BinaryExpression" && x.operator === "+") { ops.unshift(x.right); x = x.left; }
    ops.unshift(x);
    if (!ops.some(isStr)) return null;
    // prima della prima stringa la somma puo' essere fra numeri: resta un valore solo
    const first = ops.findIndex(isStr), parts = [];
    if (first > 0) { const [s, e] = whole(ops[0].start, ops[first - 1].end); parts.push({ s, e, nodes: ops.slice(0, first) }); }
    for (const o of ops.slice(first)) {
      if (o.type === "Literal" && typeof o.value === "string") parts.push(o.value);
      else if (o.type === "TemplateLiteral") tpl(o).forEach(p => parts.push(p));
      else parts.push({ s: o.start, e: o.end, nodes: [o] });
    }
    return parts;
  }
  const tpl = n => n.quasis.flatMap((q, i) => [q.value.cooked, ...(n.expressions[i] ? [{ s: n.expressions[i].start, e: n.expressions[i].end, nodes: [n.expressions[i]] }] : [])]).filter(p => p !== "");
  function unit(n, parts, ctx) {
    const key = []; let i = 0; const vals = [];
    for (const p of parts) { if (typeof p === "string") key.push(p); else { key.push("${" + i++ + "}"); vals.push(p); } }
    out.push({ key: key.join(""), s: n.start, e: n.end, vals, ctx, tpl: n.type !== "Literal" });
    for (const v of vals) for (const m of v.nodes) visit(m, null, ctx);
  }
  function visit(n, parent, ctx) {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const x of n) visit(x, parent, ctx); return; }
    if (typeof n.type !== "string") return;
    if (n.type === "Literal") { if (typeof n.value === "string") unit(n, [n.value], ctx); return; }
    if (n.type === "TemplateLiteral") { unit(n, tpl(n), ctx); return; }
    if (n.type === "TaggedTemplateExpression") return;
    if (n.type === "BinaryExpression") {
      if (n.operator === "+") { const p = chain(n); if (p) { unit(n, p, ctx); return; } }
      const c = ["==", "===", "!=", "!==", "in", "<", ">"].includes(n.operator) ? "codice" : ctx;
      visit(n.left, n, c); visit(n.right, n, c); return;
    }
    if (n.type === "SwitchCase") { visit(n.test, n, "codice"); visit(n.consequent, n, ctx); return; }
    if (n.type === "Property") { if (n.computed) visit(n.key, n, "codice"); const k = n.key.name || n.key.value; visit(n.value, n, CODE_PROPS.has(k) ? "codice:" + k : "prop:" + k); return; }
    if (n.type === "MemberExpression") { visit(n.object, n, ctx); if (n.computed) visit(n.property, n, "codice"); return; }
    if (n.type === "CallExpression" || n.type === "NewExpression") {
      visit(n.callee, n, ctx); const f = calleeName(n.callee), fn = n.callee.type !== "Identifier" || CODE_LOCAL.has(f);
      n.arguments.forEach((a, i) => visit(a, n, fn && CODE_CALLS.has(f) && !(f === "setAttribute" && i === 1) || (f === "el" && i === 0) || (f === "includes" && i === 0) ? "codice:" + f : "arg:" + f)); return;
    }
    if (n.type === "ConditionalExpression") { visit(n.test, n, "test"); visit(n.consequent, n, ctx); visit(n.alternate, n, ctx); return; }
    if (n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression") { visit(n.params, n, "param"); visit(n.body, n, "corpo"); return; }
    if (n.type === "ExpressionStatement" && n.directive) return;
    for (const k of Object.keys(n)) if (k !== "type" && k !== "start" && k !== "end" && k !== "raw" && k !== "key") visit(n[k], n, ctx);
  }
  visit(ast.body, null, "");
  return out;
}
const letters = k => /[a-zà-ù]{2,}|(^|\s)[eoaè](\s|$)/i.test(k.replace(/\$\{\d+\}/g, " "));
const looksCode = k => /^(\/|#|\.\S|var\(|https?:|translate|M-?\d)/.test(k) || /^[a-z0-9_.:|=&?\-\/]*$/i.test(k.replace(/\$\{\d+\}/g, "")) && /[=&?\/_|]|^[a-z]+-[a-z-]+$/.test(k);

// ------------------------------------------------------------ file HTML
const HTML_RE = /((?:aria-label|placeholder|title|content|alt)=")([^"]*)(")|(>)([^<]+)(?=<)/g;
/* una frase spezzata da <b>, <span>, <kbd>... si traduce intera: la chiave e' tutto quello che c'e' dentro il blocco, etichette comprese */
const HTML_BLOCK = /(<(p|footer|li|label|div)\b[^>]*>)((?:(?!<\/?(?:p|footer|li|label|div|input|button|select)\b)[^])*)(<\/\2>)/g;
const mixed = s => /<\w/.test(s) && letters(s.replace(/<(\w+)\b[^>]*>[^<]*<\/\1>/g, " ").replace(/<[^>]*>/g, " ").trim()) && !/<(table|h\d|dt|svg)\b/.test(s);
const tags = s => (s.match(/<[^>]*>/g) || []).sort().join("");
const files = ext => fs.readdirSync(STATIC).filter(f => f.endsWith(ext) && !SKIP.has(f)).sort();

function tr(key, file) { const f = dict.file[file]; if (f && key in f) return f[key]; return Object.hasOwn(dict.frasi, key) ? dict.frasi[key] : null; }
const quote = s => JSON.stringify(s).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

const isCode = u => (u.ctx || "").startsWith("codice") && !(u.ctx === "codice:d" && /[a-zà-ù]{3}/.test(u.key));   // d: disegno di un path, o descrizione

function translateJs(src, file, missing) {
  const all = units(src, file).filter(u => letters(u.key));
  const places = (dict.posti || []).filter(p => p.file === file).map(p => {
    const at = src.indexOf(p.nel); if (at < 0 || src.indexOf(p.nel, at + 1) >= 0) throw new Error(`${file}: "${p.nel}" ci deve essere una volta sola`);
    return { s: at, e: at + p.nel.length, frasi: p.frasi };
  });
  const word = (u) => { const p = places.find(p => u.s >= p.s && u.e <= p.e && Object.hasOwn(p.frasi, u.key)); return p ? p.frasi[u.key] : isCode(u) ? (Object.hasOwn(dict.file[file] || {}, u.key) && u.ctx === "codice:name" ? dict.file[file][u.key] : null) : tr(u.key, file); };   // name: del grafico e' un testo
  const inPlaces = new Set((dict.posti || []).flatMap(p => Object.keys(p.frasi)));
  const byStart = all.slice().sort((a, b) => a.s - b.s || b.e - a.e);
  /* sostituzione dall'esterno verso l'interno: i valori dentro una frase si traducono a loro volta */
  function render(s, e) {
    let out = "", at = s;
    for (const u of byStart) {
      if (u.s < at || u.e > e || (u.s === s && u.e === e && u.done)) continue;
      const code = isCode(u), t = word(u);
      if (t === null && u.ctx === "codice" && missing && (Object.hasOwn(dict.frasi, u.key) || file in dict.file && Object.hasOwn(dict.file[file], u.key))) missing.push([u.key, file, "confronto con una parola tradotta"]);
      if (t === null) { if (!code && missing && !same.has(u.key) && !inPlaces.has(u.key) && !looksCode(u.key)) missing.push([u.key, file, u.ctx]); if (!u.vals.length) { out += src.slice(at, u.e); at = u.e; } continue; }
      out += src.slice(at, u.s); at = u.e;
      if (!u.vals.length) { out += quote(t); continue; }
      const parts = t.split(/(\$\{\d+\})/).filter(p => p !== ""), bits = [];
      if (!parts.length || /^\$\{/.test(parts[0])) bits.push('""');
      for (const p of parts) { const m = /^\$\{(\d+)\}$/.exec(p); if (!m) bits.push(quote(p)); else { const v = u.vals[Number(m[1])]; if (!v) throw new Error(`${file}: "${u.key}" -> valore ${p} che non c'e'`); bits.push("(" + render(v.s, v.e) + ")"); } }
      out += "(" + bits.join(" + ") + ")";
    }
    return out + src.slice(at, e);
  }
  return render(0, src.length).replace(/"it-IT"/g, '"en-GB"').replace(/\.replace\("\.", ","\)/g, "").replace(/" %/g, '"%').replace(/\} %(?=[`")])/g, "}%").replace(/<0,1/g, "<0.1")
    .replace('DisplayNames(["it"]', 'DisplayNames(["en"]').replace(/(localeCompare\([^;]*?), "it"\)/g, '$1, "en")');
}
function translateHtml(src, file, missing) {
  const t = s => { const k = s.trim(); if (!letters(k)) return s; const x = tr(k, file); if (x === null) { if (!same.has(k) && missing) missing.push([k, file, "html"]); return s; } return s.replace(k, () => x.replace(/&(?!\w+;)/g, "&amp;")); };
  const done = [];
  const out = src.replace('<html lang="it">', '<html lang="en">').replace(HTML_BLOCK, (m, open, _n, inner, close) => {
    if (!mixed(inner)) return m;
    const k = inner.trim().replace(/\s+/g, " "), x = tr(k, file); if (x === null) return m;          // senza traduzione intera si va a pezzi
    if (tags(k) !== tags(x)) throw new Error(`${file}: etichette diverse in "${k.slice(0, 80)}"`);
    done.push(x); return open + "\u0001" + (done.length - 1) + "\u0001" + close;
  }).replace(HTML_RE, (m, a, b, c, d, e) => d ? d + (e.includes("\u0001") ? e : t(e)) : a.startsWith("content") ? m : a + t(b) + c);
  return out.replace(/\u0001(\d+)\u0001/g, (_m, n) => done[Number(n)]).replace(/(src=")\/([\w-]+\.js")/g, "$1/en/$2");
}
function blocks() { const b = []; for (const f of files(".html")) for (const m of fs.readFileSync(path.join(STATIC, f), "utf8").matchAll(HTML_BLOCK)) if (mixed(m[3])) b.push([m[3].trim().replace(/\s+/g, " "), f]); return b; }
function build(missing) {
  const out = new Map();
  for (const f of files(".js")) out.set(f, translateJs(fs.readFileSync(path.join(STATIC, f), "utf8"), f, missing));
  for (const f of files(".html")) out.set(f, translateHtml(fs.readFileSync(path.join(STATIC, f), "utf8"), f, missing));
  return out;
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "estrai") {
  const missing = []; build(missing);
  const seen = new Map();
  for (const [k, f, c] of missing) if (!arg || f === arg) { const e = seen.get(k) || { f: new Set(), c: new Set(), n: 0 }; e.f.add(f); e.c.add(c); e.n++; seen.set(k, e); }
  for (const [k, e] of seen) console.log(JSON.stringify([k, [...e.f].join(","), [...e.c].join(",")]));
} else if (cmd === "blocchi") {
  for (const [k, f] of blocks()) if (tr(k, f) === null) console.log(JSON.stringify([k, f]));
} else if (cmd === "codice") {                    // le stringhe prese per codice che hanno l'aria di un testo: da guardare a mano
  for (const f of files(".js")) for (const u of units(fs.readFileSync(path.join(STATIC, f), "utf8"), f)) if (isCode(u) && !Object.hasOwn(dict.file[f] || {}, u.key) && letters(u.key) && /^[A-ZÀ-Ù]|[a-zà-ù]{2} |[à-ù]/.test(u.key)) console.log(JSON.stringify([u.key, f, u.ctx]));
} else if (cmd === "genera" || cmd === "controlla") {
  const missing = [], out = build(missing); let bad = 0;
  if (cmd === "genera") { fs.mkdirSync(OUT, { recursive: true }); for (const f of fs.readdirSync(OUT)) if (!out.has(f)) fs.unlinkSync(path.join(OUT, f)); }
  for (const [f, text] of out) {
    const p = path.join(OUT, f);
    if (f.endsWith(".js")) try { acorn.parse(text, { ecmaVersion: 2023, sourceType: "script", allowAwaitOutsideFunction: true }); } catch (e) { throw new Error(`${f}: ${e.message}\n${text.split("\n")[e.loc.line - 1].slice(Math.max(0, e.loc.column - 160), e.loc.column + 40)}`); }
    if (cmd === "genera") fs.writeFileSync(p, text); else if (!fs.existsSync(p) || fs.readFileSync(p, "utf8") !== text) { console.log("da rigenerare: static/en/" + f); bad++; }
  }
  const u = new Set(missing.map(m => m[0]));
  console.log(`${out.size} file, ${Object.keys(dict.frasi).length} frasi nel dizionario, ${u.size} senza traduzione`);
  if (cmd === "controlla") process.exit(bad || u.size ? 1 : 0);
}
