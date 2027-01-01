"use strict";
/* Mappa unica: tutti gli endpoint attuali, posizioni passate e storico per paese */
const POLL_MS = 5000;
let world = null, mapMode = "zoom", lastKey = "", lastData = null;
const map = { svg: $("map"), wrap: $("mapWrap"), vb: null, raf: 0, marks: [], home: null, pts: [] };

function project(lon, lat) {
  const l = lon * Math.PI / 180, p = lat * Math.PI / 180, p2 = p * p, p4 = p2 * p2;
  const x = l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4)));
  const y = p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)));
  return [world.tx + world.scale * x, world.ty - world.scale * y];
}
function buildBase() {
  map.svg.replaceChildren();
  map.svg.setAttribute("viewBox", "0 0 " + world.w + " " + world.h);
  map.svg.append(
    svgEl("path", { class: "map-sea", d: world.sphere }),
    svgEl("path", { class: "map-land", d: world.land }),
    svgEl("path", { class: "map-border", d: world.borders, "vector-effect": "non-scaling-stroke" }),
    svgEl("path", { class: "map-sea-edge", d: world.sphere, "vector-effect": "non-scaling-stroke" }),
  );
  map.photo = photoLayer(map.wrap); map.svg.insertBefore(map.photo.g, map.svg.querySelector(".map-border"));
  map.gPast = svgEl("g", { class: "map-past" });
  map.gHome = svgEl("g", { class: "map-home" });
  map.gMark = svgEl("g", { class: "map-mark" });
  map.svg.append(map.gPast, map.gHome, map.gMark);
  map.vb = [0, 0, world.w, world.h];
}
function pxScale() { return map.vb[2] / (map.svg.getBoundingClientRect().width || 600); }

/* Con molti dispositivi i marcatori vicini (in pixel, al livello di zoom attuale) diventano un'unica bolla col numero:
   un clic ci zooma dentro. I puntini delle posizioni passate sono ridotti a uno per cella. */
function cluster(items, cell) {
  const cells = new Map();
  for (const m of items) {
    const key = Math.floor(m.pt[0] / cell) + ":" + Math.floor(m.pt[1] / cell);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(m);
  }
  return [...cells.values()];
}
function boundsOf(list) {
  const xs = list.map((m) => m.pt[0]), ys = list.map((m) => m.pt[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
function zoomToBounds(bb) {
  const pad = 1.8;
  const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
  tween(mapBox(map.svg, world, cx, cy, Math.max((bb[2] - bb[0]) * pad, (bb[3] - bb[1]) * pad / mapAspect(map.svg, world), world.w / 40)));
}
function layout() {
  const k = pxScale();
  map.svg.setAttribute("viewBox", map.vb.map((v) => v.toFixed(2)).join(" "));
  if (!map.moving) map.photo.see(map.vb);
  map.gPast.replaceChildren(); map.gMark.replaceChildren(); map.gHome.replaceChildren();
  const seen = new Set();
  for (const p of map.pts) {
    const key = Math.round(p.pt[0] / (5 * k)) + ":" + Math.round(p.pt[1] / (5 * k));
    if (seen.has(key)) continue;
    seen.add(key);
    const c = svgEl("circle", { class: "pin past", cx: p.pt[0], cy: p.pt[1], r: 3.6 * k });
    const t = svgEl("title", {}); t.textContent = p.label; c.append(t);
    map.gPast.append(c);
  }
  const groups = cluster(map.marks, 30 * k), figs = [], caps = [], s = figScale(map.svg);
  const showLabels = groups.length <= 14;
  // cavi: da ogni dispositivo collegato al server
  if (map.home) for (const g of groups) {
    const st = g.some((m) => m.status === "online"); if (!st) continue;
    const bb = boundsOf(g), x = (bb[0] + bb[2]) / 2, y = (bb[1] + bb[3]) / 2, [hx, hy] = map.home.pt, len = Math.hypot(x - hx, y - hy); if (len < 4 * k) continue;
    const d = "M" + x.toFixed(2) + " " + y.toFixed(2) + "Q" + ((x + hx) / 2).toFixed(2) + " " + ((y + hy) / 2 - len * .22).toFixed(2) + " " + hx.toFixed(2) + " " + hy.toFixed(2);
    map.gHome.append(svgEl("path", { class: "map-cable", d, "vector-effect": "non-scaling-stroke" }), svgEl("path", { class: "map-run", d, pathLength: 100, "vector-effect": "non-scaling-stroke" }));
  }
  for (const g of groups) {
    if (g.length === 1) {
      const m = g[0], [x, y] = m.pt, fig = m.items.slice(0, 3);
      map.gMark.append(svgEl("ellipse", { class: "ping " + m.status, cx: x, cy: y, rx: 20 * k, ry: 9 * k }), svgEl("circle", { class: "pin " + m.status, cx: x, cy: y, r: 4 * k }));
      const near = !!map.home && Math.hypot(x - map.home.pt[0], y - map.home.pt[1]) < 60 * s * k, side = near ? besideServer(m.pt, map.home.pt, s, k, fig.length) : 0;
      const f = mapFigures(fig, x - side, y, (showLabels ? 58 : 40) * s, k), tt = svgEl("title", {}); tt.textContent = m.names.join(", "); f.append(tt);
      f.classList.add("go"); f.setAttribute("role", "link"); f.setAttribute("tabindex", "0"); f.setAttribute("aria-label", "Apri " + m.names[0]);
      const go = () => { if (m.items.length === 1) location.href = "/host.html?id=" + encodeURIComponent(m.items[0].id); else { $("curSearch").value = m.items[0].geo.city || ""; renderCurrent(); $("curSearch").scrollIntoView({ behavior: "smooth", block: "center" }); } };
      f.addEventListener("click", go); f.addEventListener("keydown", (ev) => { if (ev.key === "Enter") go(); });
      figs.push([y, f]); if (showLabels) caps.push(mapCaption(near ? x - side - (17 + (fig.length - 1) * 18) * s * k : x, y, k, m.label, m.where, near));
      continue;
    }
    const bb = boundsOf(g), n = g.reduce((s, m) => s + (m.count || 1), 0);
    let cx = (bb[0] + bb[2]) / 2; const cy = (bb[1] + bb[3]) / 2;
    if (map.home && Math.hypot(cx - map.home.pt[0], cy - map.home.pt[1]) < 60 * s * k) cx = map.home.pt[0] - 62 * s * k;       // accanto al server, non dietro
    const status = g.some((m) => m.status === "online") ? "online" : g.some((m) => m.status === "recent") ? "recent" : "offline";
    const gr = svgEl("g", { class: "cluster", tabindex: 0, role: "button", "aria-label": n + " dispositivi: clic per ingrandire" });
    const r = (11 + Math.min(9, String(n).length * 2 + Math.log2(n))) * k;
    gr.append(svgEl("circle", { class: "pin " + status, cx, cy, r, opacity: .92 }));
    const t = svgEl("text", { class: "cluster-n", x: cx, y: cy + 4 * k, "font-size": 12 * k, "text-anchor": "middle", "stroke-width": 2.4 * k });
    t.textContent = n; gr.append(t);
    if (showLabels && s === 1) { const nm = g.flatMap((m) => m.names), l = svgEl("text", { class: "map-label", x: cx - r - 5 * k, y: cy + 4 * k, "text-anchor": "end", "font-size": 12 * k, "stroke-width": 3.2 * k }); l.textContent = nm.slice(0, 2).join(", ") + (nm.length > 2 ? " +" + (nm.length - 2) : ""); gr.append(l); }
    const tt = svgEl("title", {}); tt.textContent = g.map((m) => m.label).slice(0, 8).join("\n") + (g.length > 8 ? "\n…" : ""); gr.append(tt);
    const go = () => zoomToBounds(bb);
    gr.addEventListener("click", (ev) => { ev.stopPropagation(); go(); });
    gr.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); go(); } });
    map.gMark.append(gr);
  }
  if (map.home) {
    const [x, y] = map.home.pt;
    map.gMark.prepend(svgEl("ellipse", { class: "ping home", cx: x, cy: y, rx: 24 * k, ry: 11 * k }));
    figs.push([y, mapFigures([{ server: true }], x, y, 66 * s, k)]); caps.push(mapCaption(x, y, k, map.home.name, "server VPN"));
  }
  map.gMark.append(...figs.sort((a, b) => a[0] - b[0]).map((f) => f[1]), ...caps);        // chi sta più a sud è davanti; le scritte sopra a tutto
}
function tween(vb) {
  cancelAnimationFrame(map.raf);
  const from = map.vb.slice(), t0 = performance.now();
  map.photo.see(vb);
  const step = (now) => {
    const t = Math.min(1, Math.max(0, now - t0) / 520), e = 1 - Math.pow(1 - t, 3);
    map.vb = from.map((v, i) => v + (vb[i] - v) * e);
    map.moving = t < 1; layout();                         // durante il volo non si scaricano le foto delle zone attraversate
    if (t < 1) map.raf = requestAnimationFrame(step);
  };
  map.raf = requestAnimationFrame(step);
}
function targetVb() {
  const full = mapBox(map.svg, world, world.w / 2, world.h / 2, world.w);
  const pts = map.marks.map((m) => m.pt).concat(map.home ? [map.home.pt] : []);
  if (mapMode !== "zoom" || !pts.length) return full;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return mapBox(map.svg, world, cx, cy, Math.max((Math.max(...xs) - Math.min(...xs)) * 1.6, (Math.max(...ys) - Math.min(...ys)) * 1.6 / mapAspect(map.svg, world), 70 * figScale(map.svg) ** 2));
}
$("mapMode").addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  mapMode = b.dataset.m; map.touched = false;
  for (const x of $("mapMode").children) x.classList.toggle("on", x === b);
  if (world) tween(targetVb());
});

/* ---- zoom con la rotella, trascinamento e pulsanti +/- ---- */
function clampVb(vb) {
  const w = Math.min(Math.max(vb[2], world.w / 60), world.w), h = w * mapAspect(map.svg, world);
  return mapBox(map.svg, world, vb[0] + w / 2, vb[1] + h / 2, w);
}
function zoomAt(factor, cx, cy) {            // cx, cy: frazione 0..1 dentro il riquadro
  cancelAnimationFrame(map.raf); map.moving = false; map.touched = true;
  const [x, y, w, h] = map.vb;
  const nw = w * factor, nh = h * factor;
  map.vb = clampVb([x + (w - nw) * cx, y + (h - nh) * cy, nw, nh]);
  layout();
}
map.svg.addEventListener("wheel", (ev) => {
  if (!world || !map.vb) return;
  ev.preventDefault();
  const r = map.svg.getBoundingClientRect();
  const f = Math.exp(Math.max(-300, Math.min(300, ev.deltaY)) * 0.0022);
  zoomAt(f, (ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height);
}, { passive: false });
/* un dito (o il mouse) sposta, due dita ingrandiscono e spostano insieme, anche partendo da un dispositivo. Il puntatore si cattura
   solo quando ci si muove davvero: prima, il clic su un dispositivo deve arrivare al dispositivo. */
const fingers = new Map(); let hold = null, moving = false;
const grip = () => {
  const p = [...fingers.values()].slice(0, 2), n = p.length; if (!n) return hold = null;
  hold = { vb: map.vb.slice(), x: p.reduce((s, q) => s + q[0], 0) / n, y: p.reduce((s, q) => s + q[1], 0) / n, d: n > 1 ? Math.max(20, Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1])) : 0 };
};
map.svg.addEventListener("pointerdown", (ev) => {
  if (!world || ev.button !== 0) return;
  cancelAnimationFrame(map.raf); map.moving = false;
  fingers.set(ev.pointerId, [ev.clientX, ev.clientY]); grip();
  if (fingers.size > 1) seize();
});
function seize() { moving = true; for (const id of fingers.keys()) try { map.svg.setPointerCapture(id); } catch (e) { /* dito già alzato */ } map.svg.classList.add("grab"); }
map.svg.addEventListener("pointermove", (ev) => {
  if (!hold || !fingers.has(ev.pointerId)) return;
  if (!moving) { if (Math.hypot(ev.clientX - hold.x, ev.clientY - hold.y) < 5) return; seize(); }
  fingers.set(ev.pointerId, [ev.clientX, ev.clientY]); map.touched = true;
  const r = map.svg.getBoundingClientRect(), p = [...fingers.values()].slice(0, 2), n = p.length, k = hold.vb[2] / r.width;
  const x = p.reduce((s, q) => s + q[0], 0) / n, y = p.reduce((s, q) => s + q[1], 0) / n, z = n > 1 && hold.d ? hold.d / Math.max(20, Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1])) : 1;
  const w = Math.min(Math.max(hold.vb[2] * z, world.w / 60), world.w), q = w / r.width;
  // il punto della mappa che era sotto le dita resta sotto le dita
  map.vb = clampVb([hold.vb[0] + (hold.x - r.left) * k - (x - r.left) * q, hold.vb[1] + (hold.y - r.top) * k - (y - r.top) * q, w, 0]);
  layout();
});
const endDrag = (ev) => { fingers.delete(ev.pointerId); grip(); if (!hold) { moving = false; map.svg.classList.remove("grab"); } };
map.svg.addEventListener("pointerup", endDrag); map.svg.addEventListener("pointercancel", endDrag);
map.svg.addEventListener("dblclick", (ev) => {
  const r = map.svg.getBoundingClientRect();
  zoomAt(0.5, (ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height);
});
$("zIn").addEventListener("click", () => zoomAt(0.6, 0.5, 0.5));
$("zOut").addEventListener("click", () => zoomAt(1 / 0.6, 0.5, 0.5));
$("zReset").addEventListener("click", () => { if (world) { mapMode = "world"; map.touched = false; for (const x of $("mapMode").children) x.classList.toggle("on", x.dataset.m === "world"); tween(targetVb()); } });
if (window.ResizeObserver) new ResizeObserver(() => { if (map.vb) layout(); }).observe($("mapWrap"));

function fmtHours(sec) { return sec < 3600 ? Math.max(1, Math.round(sec / 60)) + " min" : (sec / 3600).toFixed(sec < 36000 ? 1 : 0).replace(/\.0$/, "").replace(".", ",") + " h"; }

const CUR_SHOW = 10, CC_SHOW = 8;
let curAll = false, ccAll = false, curData = [], ccData = [];
function renderCurrent() {
  const q = ($("curSearch").value || "").trim().toLowerCase();
  const rank = { online: 0, recent: 1, suspended: 2, offline: 3 };
  let rows = curData.filter((c) => !q || c.name.toLowerCase().includes(q) || geoShort(c.geo).toLowerCase().includes(q) || ((c.geo && c.geo.org) || "").toLowerCase().includes(q));
  rows = rows.slice().sort((a, b) => (rank[a.status] - rank[b.status]) || a.name.localeCompare(b.name));
  const cur = $("curBody"); cur.replaceChildren();
  if (!rows.length) { const tr = el("tr"); const td = el("td", "empty", curData.length ? "Nessun dispositivo corrisponde alla ricerca." : "Nessun dispositivo con un endpoint noto."); td.colSpan = 3; tr.append(td); cur.append(tr); }
  const shown = curAll || q ? rows : rows.slice(0, CUR_SHOW);
  for (const c of shown) {
    const tr = el("tr", c.status), n = el("td"), a = el("a", "name-link", c.name); a.href = "/host.html?id=" + encodeURIComponent(c.id); n.append(a);
    const b = el("span", "badge", STATUS_LABEL[c.status] || c.status); const sb = el("span", c.status); sb.append(b);
    const org = c.geo && c.geo.scope === "public" && c.geo.org ? " · " + c.geo.org : "";
    tr.append(n, el("td", "", geoShort(c.geo) + (fromPhone(c.geo) ? " (dal telefono, " + ageOf(c.geo.gps_t) + ")" : "") + org), (() => { const td = el("td"); td.append(sb); return td; })());
    cur.append(tr);
  }
  const more = $("curMore");
  more.hidden = q || rows.length <= CUR_SHOW;
  more.textContent = curAll ? "Mostra meno" : "Mostra tutti i " + rows.length;
}
const ccPie = Pie("Paesi", "", true); $("ccPie").append(ccPie.box);
function renderCountries() {
  ccPie.draw(ccData.map((c) => ({ id: c.cc || c.country, name: countryName(c.cc, c.country), v: c.seconds })), { label: "collegati", fmt: fmtDuration, empty: "Ancora nessun dato." });
  $("ccPie").hidden = ccData.length < 2;            // con un solo paese la torta non direbbe niente
  const cc = $("ccBody"); cc.replaceChildren();
  if (!ccData.length) { const tr = el("tr"); const td = el("td", "empty", "Ancora nessun dato: lo storico si costruisce mentre i dispositivi sono collegati."); td.colSpan = 4; tr.append(td); cc.append(tr); }
  for (const c of (ccAll ? ccData : ccData.slice(0, CC_SHOW))) {
    const tr = el("tr");
    tr.append(el("td", "", countryName(c.cc, c.country) + " (" + c.cc + ")"), el("td", "num r", fmtHours(c.seconds)), el("td", "num", fmtDate(c.last)),
      el("td", "", c.devices.slice(0, 4).map((x) => x.name).join(", ") + (c.devices.length > 4 ? " +" + (c.devices.length - 4) : "")));
    cc.append(tr);
  }
  const more = $("ccMore");
  more.hidden = ccData.length <= CC_SHOW;
  more.textContent = ccAll ? "Mostra meno" : "Mostra tutti i " + ccData.length + " paesi";
}
$("curSearch").addEventListener("input", renderCurrent);
$("curMore").addEventListener("click", () => { curAll = !curAll; renderCurrent(); });
$("ccMore").addEventListener("click", () => { ccAll = !ccAll; renderCountries(); });

function render(d) {
  lastData = d;
  curData = d.current; ccData = d.countries;
  const on = d.current.filter((c) => c.status === "online"), cc = new Set(on.map((c) => c.geo && c.geo.cc).filter(Boolean));
  $("subtitle").textContent = !on.length ? "Adesso non c'è nessuno collegato."
    : (on.length === 1 ? "Un dispositivo collegato" : on.length + " dispositivi collegati") + (cc.size === 1 ? " da un solo paese." : cc.size ? " da " + cc.size + " paesi." : ".");
  renderCurrent(); renderCountries();
  if (!world) return;
  // marcatori: i dispositivi nello stesso punto condividono un'etichetta
  const groups = new Map();
  for (const c of d.current) {
    const g = c.geo;
    if (!g || g.scope !== "public" || g.lat === null || g.lon === null) continue;
    const k = g.lat.toFixed(1) + "," + g.lon.toFixed(1);
    if (!groups.has(k)) groups.set(k, { pt: project(g.lon, g.lat), items: [], status: "offline", where: (fromPhone(g) ? "" : "zona di ") + (g.city || countryName(g.cc, g.country) || "?") });
    const grp = groups.get(k); grp.items.push(c);
    if (c.status === "online" || (c.status === "recent" && grp.status !== "online")) grp.status = c.status;
  }
  const rank = { online: 0, recent: 1, offline: 2 };
  for (const g of groups.values()) { g.items.sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name)); g.names = g.items.map((c) => c.name); }
  const key = JSON.stringify([[...groups.values()].map((g) => [g.pt, g.items.map((c) => [c.name, c.status]), g.where]), d.points.map((p) => [p.lat, p.lon, p.t]), d.home]);
  const none = !groups.size;
  const empty = $("mapEmpty");
  empty.hidden = !none;
  empty.textContent = none ? (d.geo_status.available ? "Nessun dispositivo con un endpoint pubblico al momento." : "Database di geolocalizzazione non installato (" + d.geo_status.reason + ").") : "";
  $("mapNote").textContent = "Senza altre indicazioni la posizione è stimata dall'indirizzo IP, che sulle reti mobili può essere lontana dal vero. È esatta per i telefoni che mandano la propria: si attiva dalla scheda del dispositivo. I puntini vuoti sono le posizioni in cui i dispositivi sono stati visti di recente.";
  if (key === lastKey) return;
  lastKey = key;
  map.marks = [...groups.values()].map((g) => ({ pt: g.pt, status: g.status, count: g.names.length, names: g.names, items: g.items, where: g.where, label: g.names.length > 2 ? g.names.slice(0, 2).join(", ") + " +" + (g.names.length - 2) : g.names.join(", ") }));
  map.pts = d.points.map((p) => ({ pt: project(p.lon, p.lat), label: p.name + " · " + [p.city, countryName(p.cc)].filter(Boolean).join(", ") + " · " + fmtDate(p.t) }));
  map.home = d.home ? { pt: project(d.home.lon, d.home.lat), name: d.home.name || "Server" } : null;
  // chi sta guardando un punto della mappa non viene riportato all'inquadratura iniziale a ogni novità
  if (map.touched) layout(); else tween(targetVb());
}

let failures = 0;
async function poll() {
  try {
    render(await api("/api/map", POLL_WAIT));
    failures = 0; setLive("ok", "in diretta"); setBanner("");
  } catch (e) { failures++; setLive("bad", failures > 1 ? "connessione persa" : "riconnessione…"); }
}
async function start() {
  initChrome();
  try { world = await (await fetch("/world.json", { cache: "force-cache" })).json(); buildBase(); }
  catch (e) { $("mapEmpty").textContent = "Impossibile caricare la mappa."; $("mapEmpty").hidden = false; }
  startPolling(poll, POLL_MS);
}
start();
