"use strict";
/* Scheda di un dispositivo: cosa succede, grafici, qualità, mappa, configurazione e menu «Gestisci» */
const POLL_MS = 1000;      // il server misura ogni secondo (in pausa a scheda nascosta)
let currentId = new URLSearchParams(location.search).get("id");
const direct = !!currentId || new URLSearchParams(location.search).has("ip");     // la pagina è stata chiesta per un dispositivo preciso
let wantIp = currentId ? null : new URLSearchParams(location.search).get("ip");   // Si arriva da sondanet con l'indirizzo VPN
let data = null;               // ultima risposta di /api/peer
let world = null;              // dati della mappa (world.json)
let mapMode = "zoom";
let lastEvents = "";
let lastMapKey = "";

/* ======================================================================
   Liste chiave/valore con aggiornamento "sul posto" (non perdono la selezione)
   ====================================================================== */
function makeRows(dl, defs) {
  const rows = {};
  for (const [key, label, mono] of defs) {
    dl.append(el("dt", "", label));
    const dd = el("dd", mono ? "mono" : "num");
    dl.append(dd);
    rows[key] = dd;
  }
  return rows;
}
const locRows = makeRows($("locList"), [
  ["ep", "Endpoint", true], ["src", "Posizione ricavata"], ["city", "Città"], ["region", "Regione"], ["country", "Paese"],
  ["coords", "Coordinate", true], ["org", "Provider"], ["acc", "Precisione"], ["net", "Rete"], ["epn", "Cambi di indirizzo in 24 h"],
]);
const connRows = makeRows($("connList"), [
  ["allowedC", "Reti instradate dal dispositivo (AllowedIPs)", true], ["allowed", "IP consentiti sul server", true], ["key", "Chiave pubblica", true],
  ["hs", "Ultimo handshake"], ["hsn", "Handshake in 1 h / 24 h"], ["ka", "Keepalive"],
]);
const statRows = makeRows($("statList"), [
  ["t24", "Traffico 24 h"], ["peak", "Picco 24 h"], ["tot", "Traffico totale"], ["mon", "Monitorato da"],
]);

/* AllowedIPs con etichetta full/split e chiave con «Copia»: nodi fissi, si aggiorna solo il testo */
const routeTxt = el("span"), routeTag = el("span", "tag"), keyTxt = el("span");
connRows.allowedC.classList.add("key-line"); connRows.allowedC.append(routeTxt, routeTag);
connRows.key.classList.add("key-line");
const keyCopy = button("Copia", "ghost sm", async () => {
  try { await navigator.clipboard.writeText(keyTxt.textContent); keyCopy.textContent = "Copiata"; } catch (e) { keyCopy.textContent = "Non copiabile"; }
  setTimeout(() => { keyCopy.textContent = "Copia"; }, 1500);
});
connRows.key.append(keyTxt, keyCopy);
let cfg = { allowed_ips: "0.0.0.0/0", vpn_subnet: null };

/* ======================================================================
   Mappa (proiezione Natural Earth, dati offline in /world.json)
   ====================================================================== */
const map = {
  svg: $("map"), wrap: $("mapWrap"), vb: null, target: null, raf: 0,
  marker: null, home: null, arcD: "",
};

function project(lon, lat) {
  const l = lon * Math.PI / 180, p = lat * Math.PI / 180, p2 = p * p, p4 = p2 * p2;
  const x = l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4)));
  const y = p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)));
  return [world.tx + world.scale * x, world.ty - world.scale * y];
}

function greatCircle(a, b, n) {
  const rad = Math.PI / 180;
  const v = (lon, lat) => [Math.cos(lat * rad) * Math.cos(lon * rad), Math.cos(lat * rad) * Math.sin(lon * rad), Math.sin(lat * rad)];
  const A = v(a[0], a[1]), B = v(b[0], b[1]);
  const dot = Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2]));
  const om = Math.acos(dot);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    let k1 = 1 - t, k2 = t;
    if (om > 1e-6) { k1 = Math.sin((1 - t) * om) / Math.sin(om); k2 = Math.sin(t * om) / Math.sin(om); }
    const x = k1 * A[0] + k2 * B[0], y = k1 * A[1] + k2 * B[1], z = k1 * A[2] + k2 * B[2];
    out.push([Math.atan2(y, x) / rad, Math.atan2(z, Math.hypot(x, y)) / rad]);
  }
  return out;
}

function buildMapBase() {
  map.svg.replaceChildren();
  map.svg.setAttribute("viewBox", "0 0 " + world.w + " " + world.h);
  map.svg.append(
    svgEl("path", { class: "map-sea", d: world.sphere }),
    svgEl("path", { class: "map-land", d: world.land }),
    svgEl("path", { class: "map-border", d: world.borders, "vector-effect": "non-scaling-stroke" }),
    svgEl("path", { class: "map-sea-edge", d: world.sphere, "vector-effect": "non-scaling-stroke" }),
  );
  map.photo = photoLayer(map.wrap); map.svg.insertBefore(map.photo.g, map.svg.querySelector(".map-border"));
  map.arc = svgEl("path", { class: "map-cable", "vector-effect": "non-scaling-stroke" });
  map.run = svgEl("path", { class: "map-run", pathLength: 100, "vector-effect": "non-scaling-stroke" });
  map.gHome = svgEl("g", { class: "map-home" });
  map.gMark = svgEl("g", { class: "map-mark" });
  map.svg.append(map.arc, map.run, map.gHome, map.gMark);
  map.vb = [0, 0, world.w, world.h];
  map.target = map.vb.slice();
  applyViewBox();
}

function pxScale() {            // unita' SVG per pixel schermo
  const w = map.svg.getBoundingClientRect().width || 600;
  return map.vb[2] / w;
}

function applyViewBox() {
  map.svg.setAttribute("viewBox", map.vb.map((v) => v.toFixed(2)).join(" "));
  layoutMarkers();
}

function layoutMarkers() {
  const k = pxScale();
  const s = figScale(map.svg), m = map.marker, h = map.home, st = data ? data.status : "offline", near = m && h && Math.hypot(m.pt[0] - h.pt[0], m.pt[1] - h.pt[1]) < 60 * s * k;
  map.gHome.replaceChildren(); map.gMark.replaceChildren();
  if (h) {
    const [x, y] = h.pt;
    map.gHome.append(svgEl("ellipse", { class: "ping home", cx: x, cy: y, rx: 24 * k, ry: 11 * k }), mapFigures([{ server: true }], x, y, 66 * s, k));
    map.gHome.append(mapCaption(x, y, k, h.label, "server VPN"));
  }
  if (m && data) {
    const [x, y] = m.pt, side = near ? besideServer(m.pt, h.pt, s, k, 1) : 0;
    map.gMark.append(svgEl("ellipse", { class: "ping " + st, cx: x, cy: y, rx: 20 * k, ry: 9 * k }), svgEl("circle", { class: "pin " + st, cx: x, cy: y, r: 4 * k }),
      mapFigures([data], x - side, y, 62 * s, k), mapCaption(near ? x - side - 17 * s * k : x, y, k, data.name, m.label, near));
  }
}

function tweenTo(vb) {
  map.target = vb;
  cancelAnimationFrame(map.raf); map.photo.see(vb);
  const from = map.vb.slice(), t0 = performance.now(), dur = 520;
  const step = (now) => {
    const t = Math.min(1, Math.max(0, now - t0) / dur), e = 1 - Math.pow(1 - t, 3);
    map.vb = from.map((v, i) => v + (vb[i] - v) * e);
    applyViewBox();
    if (t < 1) map.raf = requestAnimationFrame(step);
  };
  map.raf = requestAnimationFrame(step);
}

function targetViewBox() {
  const full = mapBox(map.svg, world, world.w / 2, world.h / 2, world.w);
  if (mapMode !== "zoom" || !map.marker) return full;
  const pts = [map.marker.pt];
  if (map.home) pts.push(map.home.pt);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return mapBox(map.svg, world, cx, cy, Math.max((Math.max(...xs) - Math.min(...xs)) * 1.7, (Math.max(...ys) - Math.min(...ys)) * 1.9 / mapAspect(map.svg, world), 62 * figScale(map.svg)));
}

function updateMap(d) {
  if (!world) return;
  const g = d.geo;
  const hasPos = g && g.scope === "public" && g.lat !== null && g.lon !== null;
  const home = d.home;
  const key = JSON.stringify([d.id, hasPos && [g.lat, g.lon], home, d.status, d.endpoint_ip]);
  const empty = $("mapEmpty"), note = $("mapNote");

  if (!hasPos) {
    let msg;
    if (!d.endpoint) msg = "Nessun endpoint: il dispositivo non si è ancora collegato.";
    else if (g && g.scope === "private") msg = "L'endpoint " + d.endpoint_ip + " è su una rete privata: nessuna posizione da mostrare.";
    else if (!d.geo_status.available) msg = "Database di geolocalizzazione non installato (" + d.geo_status.reason + ").";
    else msg = "L'indirizzo " + d.endpoint_ip + " non è presente nel database di geolocalizzazione.";
    empty.textContent = msg; empty.hidden = false;
    note.textContent = "";
  } else {
    empty.hidden = true;
    note.textContent = fromPhone(g) ? "Posizione mandata dal telefono " + ageOf(g.gps_t) + "." : "Posizione stimata dall'indirizzo IP. Sulle reti mobili può essere a centinaia di chilometri dal vero: per quella esatta il telefono deve mandare la propria: si attiva da Configurazione.";
  }
  if (key === lastMapKey) { return; }
  lastMapKey = key;

  map.marker = hasPos ? { pt: project(g.lon, g.lat), label: (fromPhone(g) ? "" : "zona di ") + (g.city || countryName(g.cc, g.country)) } : null;
  map.home = home ? { pt: project(home.lon, home.lat), label: home.name } : null;

  // arco tra server e endpoint (cerchio massimo, spezzato dove attraversa il bordo della mappa)
  let dpath = "";
  if (hasPos && home) {
    const pts = greatCircle([home.lon, home.lat], [g.lon, g.lat], 64).map((p) => project(p[0], p[1]));
    let seg = "";
    pts.forEach((p, i) => {
      const jump = i > 0 && Math.abs(p[0] - pts[i - 1][0]) > world.w / 2;
      seg += (i === 0 || jump ? "M" : "L") + p[0].toFixed(1) + " " + p[1].toFixed(1) + " ";
    });
    dpath = seg;
  }
  map.arc.setAttribute("d", dpath); map.run.setAttribute("d", d.status === "online" ? dpath : "");
  tweenTo(targetViewBox());
}

function setMapMode(m) {
  mapMode = m;
  for (const b of $("mapMode").children) b.classList.toggle("on", b.dataset.m === m);
  if (world) tweenTo(targetViewBox());
}
$("mapMode").addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (b) setMapMode(b.dataset.m); });

/* ======================================================================
   Grafico del traffico (componente condiviso in chart.js)
   ====================================================================== */
const chart = TrafficChart({
  wrap: $("chart"), svg: $("chartSvg"), tip: $("tip"), legend: $("trLegend"), range: "h24",
  lines: [{ key: "down", cls: "d", label: "Download" }, { key: "up", cls: "u", label: "Upload" }],
});
$("rangeSeg").addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  chart.setRange(b.dataset.r);
  for (const x of $("rangeSeg").children) x.classList.toggle("on", x === b);
});
if (window.ResizeObserver) new ResizeObserver(() => { if (map.vb) layoutMarkers(); }).observe($("mapWrap"));

/* ---------- qualità: perdita pacchetti, latenza, jitter ---------- */
const qLoss = TrafficChart({
  wrap: $("qLoss"), svg: $("qLossSvg"), tip: $("qLossTip"), legend: $("qLossLg"), range: "h1",
  lines: [{ key: "loss", cls: "u", label: "Perdita pacchetti" }],
  fmt: (v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1).replace(".", ",")) + "\u00a0%", minMax: 5, zeroMsg: null,
  note: (r) => r === "h1" ? "media al minuto" : "media ogni 10 min",
});
const qRtt = TrafficChart({
  wrap: $("qRtt"), svg: $("qRttSvg"), tip: $("qRttTip"), legend: $("qRttLg"), range: "h1",
  lines: [{ key: "rtt", cls: "d", label: "Latenza" }, { key: "jitter", cls: "u", label: "Jitter" }],
  fmt: (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(1).replace(".", ",")) + " ms", minMax: 20, zeroMsg: null,
  note: (r) => r === "h1" ? "media al minuto" : "media ogni 10 min",
});
$("qSeg").addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  qLoss.setRange(b.dataset.r); qRtt.setRange(b.dataset.r);
  for (const x of $("qSeg").children) x.classList.toggle("on", x === b);
});
function qualityVerdict(d) {
  const q = d.quality || {};
  if (d.suspended) return "Dispositivo sospeso: nessuna misura.";
  if (!q.available) return "Il comando ping non è installato sul server (pacchetto iputils).";
  if (!q.probe) return "Il monitor di qualità è spento (Impostazioni).";
  if (q.paused) return d.status === "online" ? "In attesa del prossimo handshake: il monitor misura solo i dispositivi con il tunnel appena rinnovato e riprende da solo."
    : d.status === "recent" ? "Dispositivo inattivo (nessun handshake recente): il monitor è in pausa per questo host e riprende da solo appena si ricollega."
    : "Dispositivo offline: il monitor è in pausa per questo host e riprende da solo appena si ricollega.";
  if (q.error) return "Il ping non riesce a partire: " + q.error;
  const vals = (a) => a.filter((v) => v !== null && v !== undefined);
  const loss = vals(d.q1.loss), rtt = vals(d.q1.rtt);
  if (!loss.length) return d.status === "online" ? "Raccolta dati in corso: le prime misure arrivano entro un minuto." : "Il dispositivo non è online: nessuna misura nell'ultima ora.";
  const avgLoss = loss.reduce((a, b) => a + b, 0) / loss.length, avgRtt = rtt.length ? rtt.reduce((a, b) => a + b, 0) / rtt.length : null;
  const txt = "Ultima ora: " + avgLoss.toFixed(1).replace(".", ",") + "\u00a0% di pacchetti persi" + (avgRtt !== null ? ", latenza media " + avgRtt.toFixed(0) + " ms" : "") + ". ";
  if (avgLoss < 1) return txt + "Il tunnel verso questo dispositivo è sano.";
  if (avgLoss < 5) return txt + "Perdita moderata: può rendere lente le app sensibili (chat, caricamenti). Confronta con una connessione Wi-Fi.";
  return txt + "Perdita alta: il problema è sul percorso tra server e dispositivo (rete mobile o Wi-Fi), non nel server. Prova con un'altra rete.";
}

/* ======================================================================
   Testo, statistiche, cronologia
   ====================================================================== */
function locLine(d) {
  const g = d.geo;
  if (!d.endpoint) return "Nessun endpoint";
  if (!g) return "—";
  if (g.scope === "private") return "Rete locale (" + d.endpoint_ip + ")";
  if (!g.city && !g.country) return d.geo_status.available ? "Posizione sconosciuta" : "Geolocalizzazione non attiva";
  const where = [g.city, g.region && g.region !== g.city ? g.region : null, countryName(g.cc, g.country)].filter(Boolean).join(", ");
  return (fromPhone(g) ? "" : "zona di ") + where + (g.org ? " · " + g.org : "");
}

/* Cosa sta succedendo, in una frase e una spiegazione. Usa solo ciò che il server misura davvero. */
function story(d) {
  const q = d.q_recent, g = d.geo, st = d.stats;
  const where = d.endpoint ? (g && g.scope === "private" ? "da una rete locale" : g && (g.city || g.country) ? (fromPhone(g) ? "da " : "dalla zona di ") + (g.city || countryName(g.cc, g.country)) + (g.org ? " con " + g.org : "") : "da " + d.endpoint_ip) : "";
  const avail = st.online_pct_24h === null ? "" : " Nelle ultime 24 ore è stato collegato per il " + Math.round(st.online_pct_24h) + "\u00a0% del tempo.";
  if (d.suspended) return ["", "Sospeso: non può collegarsi.", "Nome, indirizzo e chiavi sono conservati. Con «Riattiva» torna a funzionare con la configurazione che ha già."];
  if (!d.handshake) return ["", "Non si è ancora mai collegato.", "Se la configurazione è già sul dispositivo, attiva il tunnel nell'app WireGuard. Se non l'hai più, da «Gestisci» rigenera la chiave per avere un nuovo QR."];
  if (d.status === "offline") return ["", "Non è collegato. Ultimo contatto " + fmtAge(d.handshake_age) + ".", (where ? "L'ultima volta si è collegato " + where + "." : "") + avail];
  if (d.status === "recent") return ["", "Inattivo: ultimo contatto " + fmtAge(d.handshake_age) + ".", "Il tunnel è fermo ma si riprende da solo appena il dispositivo manda traffico." + avail];
  if (q && q.loss >= 3 && asleep(d)) return ["ok", "Collegato, a riposo.", "Si collega " + (where || "alla VPN") + ". Con lo schermo spento un telefono risponde tardi ai controlli: i pacchetti che risultano persi adesso non sono un guasto." + avail];
  if (q && q.loss >= 3) return ["bad", "Collegato, ma perde pacchetti.", "Negli ultimi 10 minuti si è perso il " + String(q.loss).replace(".", ",") + "\u00a0% dei pacchetti" + (q.rtt !== null ? ", con " + Math.round(q.rtt) + " ms di latenza" : "") + ". " + (where ? "Si collega " + where + ". " : "") + "Il problema è sul percorso tra il server e il dispositivo: prova con un'altra rete per capire dove."];
  return ["ok", "Collegato" + (q && q.loss < 1 ? " e in salute." : "."), "Si collega " + (where || "alla VPN") + "." + (q && q.rtt !== null ? " Il server lo raggiunge in " + Math.round(q.rtt) + " ms." : "") + avail];
}

/* ---------- menu «Gestisci» ed elenco delle azioni in Configurazione ---------- */
const peerOf = (d) => ({ id: d.id, name: d.name, ip: d.ip, note: d.note, suspended: d.suspended, handshake: d.handshake, client_allowed_ips: d.client_allowed_ips || "" });
const nowPeer = () => data && peerOf(data);
$("actBox").append(...PEER_ACTIONS.map((a) => actionItem(a, nowPeer, () => { $("actMenu").open = false; })));
$("actList").append(...PEER_ACTIONS.map((a) => actionItem(a, nowPeer)));
$("actSuspend").addEventListener("click", () => { if (data) startSuspend(peerOf(data)); });
$("actMenu").addEventListener("keydown", (ev) => { if (ev.key === "Escape") { $("actMenu").open = false; $("actMenu").firstElementChild.focus(); } });
/* dopo una rimozione (usata da peer-actions.js) si torna all'elenco */
function dropNow() { try { localStorage.removeItem("wgdash-host"); } catch (e) { /* ignora */ } location.href = "/devices.html"; }

/* ---------- posizione vera, mandata dal telefono ----------
   L'app OwnTracks si configura da sola aprendo questo collegamento: qui se ne fa un QR. Vale per qualunque dispositivo, perché il
   server riconosce chi scrive dall'indirizzo VPN. */
function gpsLink(url) {
  const conf = JSON.stringify({ _type: "configuration", mode: 3, url, auth: false, monitoring: 1, tid: "WG" });
  for (const pad of ["", " ", "  "]) { const b = btoa(pad + conf); if (!/[+/=]/.test(b)) return "owntracks:///config?inline=" + b; }
  return "owntracks:///config?inline=" + encodeURIComponent(btoa(conf));
}
{
  const url = location.origin + "/api/v1/posizione", link = gpsLink(url);
  $("gpsUrl").textContent = url; $("gpsLink").href = link;
  drawQr($("gpsQr"), link);
  $("gpsForget").addEventListener("click", async () => {
    try { const r = await fetch("/api/position/forget", { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "wgdash" }, body: JSON.stringify({ id: currentId }) }); if (!r.ok) throw new Error(r.status); $("gpsForget").hidden = true; }
    catch (e) { setBanner("Non sono riuscito a cancellare la posizione: riprova."); }
  });
}

/* ---------- traffico mensile ---------- */
let repFor = "";
function renderMonths(d) {
  const months = d.months.length ? d.months.slice().reverse() : [new Date().toLocaleDateString("sv-SE").slice(0, 7)], sig = d.id + "|" + months.join();
  if (sig === repFor) return;
  const keep = repFor.startsWith(d.id + "|") ? $("repMonth").value : "";
  repFor = sig;
  $("repMonth").replaceChildren(...months.map((m) => { const o = el("option", "", monthLabel(m)); o.value = m; return o; }));
  if (months.includes(keep)) $("repMonth").value = keep;
  loadMonth();
}
async function loadMonth() {
  const id = currentId, m = $("repMonth").value;
  $("repCsv").href = "/api/traffic.csv?id=" + encodeURIComponent(id) + (m ? "&month=" + m : "");
  let dev = null;
  try { dev = m ? (await apiAgain("/api/traffic?id=" + encodeURIComponent(id) + "&month=" + m)).devices[0] : null; } catch (e) { /* restano i trattini */ }
  if (id !== currentId || m !== $("repMonth").value) return;
  $("repDown").textContent = dev ? fmtBytes(dev.down) : "—"; $("repUp").textContent = dev ? fmtBytes(dev.up) : "—";
  $("repOn").textContent = dev ? fmtDuration(dev.online_s) : "—";
}
$("repMonth").addEventListener("change", loadMonth);
setInterval(() => { if (!document.hidden && currentId) loadMonth(); }, 60000);

/* ---------- l'oggetto grande e il percorso dispositivo, operatore, server ---------- */
let bigObj = null, routeUi = null;
function renderObject(d) {
  if (!bigObj || bigObj.id !== d.id) {
    const svg = $("hSvg"); svg.replaceChildren(); bigObj = { id: d.id, o: makeObject(d) };
    bigObj.o.link.removeAttribute("href"); bigObj.o.place(160, 232, 300); svg.append(bigObj.o.link);
  }
  bigObj.o.show(d);
}
function buildRoute() {
  const box = $("route"), svg = svgEl("svg", { class: "route-svg", "aria-hidden": "true" }), stops = [0, 1, 2].map(() => {
    const e = el("div", "stop"), im = el("img"), b = el("b"), s = el("small"); im.alt = ""; im.width = im.height = 120; e.append(im, b, s); return { e, im, b, s };
  });
  const lab = el("div", "route-ms"), ms = el("b", "num"), ls = el("small"); lab.append(ms, ls);
  box.replaceChildren(svg, ...stops.map((s) => s.e), lab);
  routeUi = { box, svg, stops, ms, ls, lab, wire: makeCable(svg, "online"), w: 0 };
  const draw = () => {
    const w = box.clientWidth; if (!w || w === routeUi.w) return;
    routeUi.w = w; const y = stops[0].e.offsetTop + stops[0].im.offsetTop + stops[0].im.offsetHeight * .72, x = stops.map((s) => s.e.offsetLeft + s.e.offsetWidth / 2), sag = Math.min(26, w * .03);
    svg.setAttribute("width", w); svg.setAttribute("height", box.clientHeight);
    const d = "M" + x[0] + " " + y + "Q" + (x[0] + x[1]) / 2 + " " + (y + sag) + " " + x[1] + " " + y + "Q" + (x[1] + x[2]) / 2 + " " + (y + sag) + " " + x[2] + " " + y;
    routeUi.wire.path(d, d.replace(/(Q[\d.]+) ([\d.]+)/g, (m, a, b) => a + " " + (+b + 9)));
  };
  if (window.ResizeObserver) new ResizeObserver(draw).observe(box); else draw();
}
function setStop(s, img, title, sub) { if (s.im.getAttribute("src") !== img) s.im.src = img; if (s.b.textContent !== title) s.b.textContent = title; if (s.s.textContent !== sub) s.s.textContent = sub; }
function renderRoute(d) {
  if (!routeUi) buildRoute();
  const g = d.geo || {}, q = d.q_recent, on = d.status === "online", lan = g.scope === "private", home = d.home || { name: "Server" }, st = routeUi.stops;
  setStop(st[0], peerImage(d), d.name, d.ip);
  setStop(st[1], imageOf(lan ? "router" : "tower", on), !d.endpoint ? "Rete sconosciuta" : lan ? "Rete locale" : g.org || "Operatore sconosciuto", !d.endpoint ? "non si è ancora collegato" : [lan ? "" : g.city || countryName(g.cc, g.country), d.endpoint_ip].filter(Boolean).join(", "));
  setStop(st[2], imageOf("server"), "Server VPN", home.name);
  const bad = on && q && q.loss >= 3 && !asleep(d);
  routeUi.wire.g.setAttribute("class", "wire " + d.status + (bad ? " bad" : "")); routeUi.wire.traffic(on ? d.down_bps : 0, on ? d.up_bps : 0);
  routeUi.ms.textContent = on && q && q.rtt !== null ? Math.round(q.rtt) + " ms" : on ? "in misura" : STATUS_LABEL[d.status];
  routeUi.ls.textContent = on && q && q.rtt !== null ? "andata e ritorno, " + String(q.loss).replace(".", ",") + "\u00a0% persi" : on ? "" : "nessun percorso attivo";
  routeUi.lab.classList.toggle("warn", !!bad);
  $("route").setAttribute("aria-label", "Percorso: " + d.name + ", " + st[1].b.textContent + ", server di " + home.name + ". " + routeUi.ms.textContent + " " + routeUi.ls.textContent);
}

/* ---------- calendario delle presenze: un quadratino al giorno, 26 settimane ---------- */
async function loadPresence() {
  const id = currentId; let r = null;
  try { r = await apiAgain("/api/presence?id=" + encodeURIComponent(id)); } catch (e) { return; }
  if (id !== currentId) return;
  /* solo le settimane che ci stanno intere, le più recenti: niente da scorrere di lato. Il conto dei giorni resta su tutti */
  const wide = $("calWrap").clientWidth, room = Math.max(8, Math.floor((wide - 32) / 21)), lastDay = (new Date(r.days[r.days.length - 1][0] + "T12:00").getDay() + 6) % 7, days = r.days.slice(-(room * 7 - 6 + lastDay));
  const first = new Date(days[0][0] + "T12:00"), lead = (first.getDay() + 6) % 7, G = 4, L = 32, T = 20, svg = $("cal"), kids = [];
  const C = Math.max(17, Math.min(26, Math.floor((wide - L) / Math.ceil((days.length + lead) / 7)) - G));   // riempie il pannello
  const txt = (x, y, s, a) => { const t = svgEl("text", { x, y, class: "cal-t", "text-anchor": a || "start" }); t.textContent = s; kids.push(t); };
  ["lun", "", "mer", "", "ven", "", "dom"].forEach((s, i) => { if (s) txt(0, T + i * (C + G) + C / 2 + 4, s); });
  let month = -1, sum = 0, n = 0, there = 0, lastX = -99;
  for (const [, sec] of r.days) if (sec !== null) { n++; sum += sec; if (sec > 0) there++; }
  days.forEach(([day, sec], i) => {
    const k = i + lead, x = L + Math.floor(k / 7) * (C + G), y = T + (k % 7) * (C + G), dt = new Date(day + "T12:00"), len = i === days.length - 1 ? Math.max(1, r.today_s) : 86400, f = sec === null ? 0 : Math.min(1, sec / len);
    if (dt.getMonth() !== month) { month = dt.getMonth(); if (x - lastX > 34) { txt(x, 12, dt.toLocaleDateString("it-IT", { month: "short" })); lastX = x; } }
    const c = svgEl("rect", { x, y, width: C, height: C, rx: 4, class: "cal-d " + (sec === null ? "na" : sec === 0 ? "l0" : f < .15 ? "l1" : f < .45 ? "l2" : f < .85 ? "l3" : "l4") }), tt = svgEl("title", {});
    tt.textContent = dt.toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" }) + ": " + (sec === null ? "non ancora misurato" : sec === 0 ? "mai collegato" : "collegato per " + fmtDuration(sec));
    c.append(tt); kids.push(c);
  });
  const w = L + Math.ceil((days.length + lead) / 7) * (C + G) - G, h = T + 7 * (C + G);
  svg.setAttribute("viewBox", "0 0 " + w + " " + h); svg.setAttribute("width", w); svg.setAttribute("height", h); svg.replaceChildren(...kids);
  $("calText").textContent = !n ? "Ancora nessun giorno misurato." : "Collegato in " + there + (n === 1 ? " giorno su 1" : " giorni su " + n) + (there ? ", in media " + fmtDuration(sum / there) + " nei giorni in cui c'era." : ".");
}
setInterval(() => { if (!document.hidden && currentId) loadPresence(); }, 600000);

/* ---------- app e siti più usati (li manda sondanet ogni 10 minuti) ---------- */
const usoPie = Pie("App", "", true); $("usoPies").append(usoPie.box);           // solo il riassunto: siti e connessioni si guardano in sondanet
let usoDays = "1", usoData = null;
function drawUso() {
  const u = usoData, per = usoDays === "1" ? "ultime 24 ore" : "ultimi 7 giorni"; if (!u) return;
  const has = u.state === "ok" || u.state === "late"; $("usoPies").hidden = $("usoSeg").hidden = !has; $("usoPanel").hidden = false;
  $("usoNote").textContent = !has ? (u.token ? "Appena sondanet manda i dati, qui compaiono le app più usate da questo dispositivo. Serve sondanet 5.6.0 o più nuova, con questo programma già collegato."
    : "Qui compaiono le app più usate da questo dispositivo, prese da sondanet 5.6.0 o più nuova. Per collegarle crea il token in Impostazioni, Altri programmi.")
    : u.state === "late" ? "Dati di " + fmtAge(u.age) + ": sondanet non ne manda di nuovi. Controlla che sia accesa e collegata." : "Riassunto misurato da sondanet, " + per + ", aggiornato " + fmtAge(u.age) + ". Siti, connessioni e blocchi: Apri Sondanet.";
  if (!has) return;
  const P = u.per[usoDays] || { giu: 0, su: 0, inet: [0, 0], app: [], siti: [] }, rows = (l) => l.map(([n, a, b]) => ({ id: n, name: n, v: a + b })), none = "Nessun traffico visto da sondanet in questo periodo.";
  usoPie.draw(rows(P.app), { label: "traffico", empty: none, total: P.giu + P.su, rest: "Altre app" });
}
$("usoSeg").addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (!b) return; usoDays = b.dataset.d; for (const x of $("usoSeg").children) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); } drawUso(); });
async function loadUso() {
  const id = currentId; let u; try { u = await apiAgain("/api/uso?id=" + encodeURIComponent(id)); } catch (e) { return; }
  if (id === currentId) { usoData = u; drawUso(); }
}

/* ---------- prove di velocità ---------- */
const svChart = SpeedChart($("svChart"));
async function loadSpeed() {
  const id = currentId; let r; try { r = (await apiAgain("/api/speed?id=" + encodeURIComponent(id))).tests; } catch (e) { return; }
  if (id !== currentId) return;
  const last = r[r.length - 1], mb = (v) => (v / 1e6).toFixed(1).replace(".", ",") + " Mb/s"; $("svNums").hidden = !last; $("svChart").hidden = r.length < 2; $("svBox").classList.toggle("one", r.length < 2);
  $("svNote").textContent = last ? "Ultima prova " + fmtDate(last.t) + (last.net ? ", " + last.net : "") + "." : "Nessuna prova ancora. Apri la pagina Velocità da questo dispositivo, con la VPN accesa.";
  if (last) { $("svDown").textContent = mb(last.down); $("svUp").textContent = mb(last.up); $("svPing").textContent = Math.round(last.ping) + " ms"; }
  if (r.length > 1) svChart.draw(r);
}
setInterval(() => { if (!document.hidden && currentId) { loadUso(); loadSpeed(); loadSes(); } }, 60000);

/* ---------- sessioni ---------- */
let sesAll = false;
async function loadSes() {
  const id = currentId; let r; try { r = await apiAgain("/api/sessions?id=" + encodeURIComponent(id) + "&n=" + (sesAll ? 500 : 15)); } catch (e) { return; }
  if (id !== currentId) return;
  const m = r.m; $("sesN").textContent = m.n ? String(m.n) : "nessuna"; $("sesS").textContent = m.n ? fmtDuration(m.s) : "–"; $("sesM").textContent = m.n ? fmtDuration(m.s / m.n) : "–"; $("sesL").textContent = m.n ? fmtDuration(m.longest) : "–";
  $("sesCsv").href = "/api/sessions.csv?id=" + encodeURIComponent(id); $("sesCsv").hidden = !r.total; $("sesKeep").textContent = r.total >= r.keep ? "le ultime " + r.keep : "";
  $("sesBody").replaceChildren(...r.items.map((s) => {
    const tr = el("tr", s.open ? "now" : ""), from = el("td"), ip = el("td", "mono"), list = (td, a) => td.append(...a.map((x) => el("div", "", x)));
    list(from, [...new Set(s.nets.map(netText))].slice(0, 3)); list(ip, s.nets.map((n) => n.ip).slice(0, 3)); if (s.moves) from.append(el("small", "c-b", s.moves === 1 ? "ha cambiato rete una volta" : "ha cambiato rete " + s.moves + " volte"));
    tr.append(el("td", "num", fmtDay(s.from)), el("td", "num", fmtEnd(s)), el("td", "num", fmtSpan(s.to - s.from)), from, ip, el("td", "num r", fmtBytes(s.down)), el("td", "num r", fmtBytes(s.up))); return tr;
  }));
  $("sesTop").replaceChildren(...r.items.slice(0, 3).map(sessionItem)); if (!r.items.length) $("sesTop").append(el("li", "none", "Nessuna sessione registrata."));
  if (!r.items.length) { const tr = el("tr"), td = el("td", "empty", "Nessuna sessione ancora: la prima compare appena si collega."); td.colSpan = 7; tr.append(td); $("sesBody").append(tr); }
  $("sesMore").hidden = r.total <= r.items.length; $("sesMore").textContent = "Mostra tutte e " + r.total;
}
$("sesMore").addEventListener("click", () => { sesAll = true; loadSes(); });

/* ---------- le quattro schede: quella aperta sta nell'indirizzo ---------- */
const TABS = ["riepilogo", "sessioni", "qualita", "configurazione"];
function showTab(t, focus) {
  if (!TABS.includes(t)) t = "riepilogo"; document.body.dataset.tab = t;
  for (const k of TABS) { const b = $("t-" + k), on = k === t; b.classList.toggle("active", on); b.setAttribute("aria-selected", on ? "true" : "false"); b.tabIndex = on ? 0 : -1; $("p-" + k).hidden = !on; if (on && focus) b.focus(); }
  history.replaceState(null, "", location.pathname + location.search + (t === "riepilogo" ? "" : "#" + t));
  if (t === "riepilogo" && data) { loadPresence(); if (world && map.vb) tweenTo(targetViewBox()); }      // da nascosti non hanno una misura
}
$("tabs").addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (b) showTab(b.id.slice(2)); });
$("tabs").addEventListener("keydown", (ev) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key]; if (d) { ev.preventDefault(); showTab(TABS[(TABS.indexOf(document.body.dataset.tab) + d + TABS.length) % TABS.length], true); } });
addEventListener("hashchange", () => showTab(location.hash.slice(1)));
showTab(location.hash.slice(1));

function renderHost(d) {
  document.title = d.name + " · VPN WireGuard";
  $("hName").textContent = d.name;
  const badge = $("hBadge");
  badge.textContent = STATUS_LABEL[d.status] || d.status; badge.className = "badge " + d.status + (d.status === "online" && d.q_recent && d.q_recent.loss >= LOSS_BAD && !asleep(d) ? " bad" : "");
  renderObject(d); renderRoute(d);
  $("hIp").textContent = d.ip;
  $("hLoc").textContent = locLine(d);
  $("hNote").textContent = d.note || ""; $("hNote").hidden = !d.note;
  $("actSuspend").textContent = d.suspended ? "Riattiva" : "Sospendi";
  { const url = sondaLink(cfg.sondanet_url, d.ip ? [d.ip] : []); $("actSonda").hidden = !url; if (url) $("actSonda").href = url; }
  const s = story(d);
  $("story").className = "scene host-scene story " + s[0]; $("vTitle").textContent = s[1]; $("vText").textContent = s[2];

  const active = d.status === "online" || d.status === "recent", q = d.q_recent;
  $("kDown").textContent = fmtBps(d.down_bps);
  $("kUp").textContent = fmtBps(d.up_bps);
  $("kRtt").textContent = active && q && q.rtt !== null ? Math.round(q.rtt) + " ms" : "—";
  $("kLoss").textContent = active && q ? String(q.loss).replace(".", ",") + "\u00a0%" : "—";
  $("kLoss").classList.toggle("warn", !!(active && q && q.loss >= 3 && !asleep(d)));
  $("kHs").textContent = fmtAge(d.handshake_age);
  const av = d.stats.online_pct_24h;
  $("kAvail").textContent = av === null ? "—" : av.toFixed(av >= 99.95 ? 0 : 1).replace(".", ",") + "\u00a0%";
  renderMonths(d);

  const g = d.geo || {};
  const pub = g.scope === "public";
  locRows.ep.textContent = d.endpoint || "—";
  locRows.city.textContent = pub && g.city ? g.city : "—";
  locRows.region.textContent = pub && g.region ? g.region : "—";
  locRows.country.textContent = pub && g.country ? countryName(g.cc, g.country) + (g.cc ? " (" + g.cc + ")" : "") : "—";
  locRows.coords.textContent = pub && g.lat !== null && g.lat !== undefined ? g.lat.toFixed(4) + ", " + g.lon.toFixed(4) : "—";
  locRows.org.textContent = pub && g.org ? g.org + (g.asn ? " (AS" + g.asn + ")" : "") : (pub && g.asn ? "AS" + g.asn : "—");
  locRows.acc.textContent = pub && g.accuracy ? (fromPhone(g) ? "entro " + g.accuracy + " m" : "entro ~" + g.accuracy + " km") : "—";
  locRows.src.textContent = !pub ? "—" : fromPhone(g) ? "dal telefono, " + ageOf(g.gps_t) : "dall'indirizzo IP";
  $("gpsForget").hidden = !fromPhone(g);
  locRows.net.textContent = !d.endpoint ? "—" : g.scope === "private" ? "Privata / non instradabile" : g.scope === "public" ? "Internet pubblica" : "—";

  const st = d.stats;
  connRows.hs.textContent = d.handshake ? fmtDate(d.handshake) + " (" + fmtAge(d.handshake_age) + ")" : "mai";
  statRows.t24.textContent = "↓ " + fmtBytes(st.down_bytes_24h) + "  ·  ↑ " + fmtBytes(st.up_bytes_24h);
  statRows.peak.textContent = "↓ " + fmtBps(st.peak_down_24h) + "  ·  ↑ " + fmtBps(st.peak_up_24h);
  statRows.tot.textContent = "↓ " + fmtBytes(d.tx) + "  ·  ↑ " + fmtBytes(d.rx);
  connRows.hsn.textContent = st.handshakes_1h + " / " + st.handshakes_24h;
  locRows.epn.textContent = String(st.endpoint_changes_24h);
  connRows.ka.textContent = d.keepalive === "off" ? "off" : d.keepalive + " s";
  connRows.allowed.textContent = d.allowed || "—";
  keyTxt.textContent = d.public_key;
  const routes = d.client_allowed_ips || "", split = !isFull(routes || cfg.allowed_ips);
  routeTxt.textContent = routes || cfg.allowed_ips + " (predefinito)";
  routeTag.textContent = split ? "Split tunnel" : "Full tunnel";
  statRows.mon.textContent = fmtDuration(st.monitored_s);

  // cronologia endpoint
  const sig = JSON.stringify(d.events);
  if (sig !== lastEvents) {
    lastEvents = sig;
    const body = $("evBody");
    body.replaceChildren();
    if (!d.events.length) {
      const tr = el("tr"); const td = el("td", "empty", "Nessun endpoint registrato ancora."); td.colSpan = 3; tr.append(td); body.append(tr);
    }
    d.events.forEach((e, idx) => {
      const tr = el("tr", idx === 0 ? "now" : "");
      tr.append(el("td", "num", fmtDate(e.t)), el("td", "mono", e.endpoint), el("td", "", geoShort(e.geo) + (e.geo && e.geo.org && e.geo.scope === "public" ? " · " + e.geo.org : "")));
      body.append(tr);
    });
  }

  const more = $("evMore");
  more.hidden = !(d.events_total > 5);
  more.href = "/endpoints.html?id=" + encodeURIComponent(d.id);
  more.textContent = "Mostra tutti i " + d.events_total + " cambi di indirizzo";
  updateMap(d);
  chart.setData(d);
  qLoss.setData({ h1: d.q1, h24: d.q24 });
  qRtt.setData({ h1: d.q1, h24: d.q24 });
  $("qVerdict").textContent = qualityVerdict(d);
}

/* ======================================================================
   Selezione host e polling
   ====================================================================== */
function renderPick(list) {
  const sel = $("hostPick"), sig = JSON.stringify(list.map((p) => [p.id, p.name, p.status]));
  if (sel.dataset.sig !== sig) {
    sel.dataset.sig = sig;
    sel.replaceChildren(...list.slice().sort((a, b) => a.name.localeCompare(b.name, "it", { numeric: true })).map((p) => {
      const o = el("option", "", p.name + (p.status === "online" ? "" : " (" + (STATUS_LABEL[p.status] || p.status).toLowerCase() + ")")); o.value = p.id; return o;
    }));
  }
  if (sel.value !== currentId && document.activeElement !== sel) sel.value = currentId;
}
$("hostPick").addEventListener("change", (ev) => select(ev.target.value));

function select(id) {
  if (id === currentId) return;
  currentId = id; data = usoData = null; lastEvents = ""; lastMapKey = ""; $("usoPanel").hidden = true;
  try { localStorage.setItem("wgdash-host", id); } catch (e) { /* ignora */ }
  sesAll = false; history.replaceState(null, "", "?id=" + encodeURIComponent(id) + location.hash);
  map.marker = null; map.home = null; if (map.arc) { map.arc.setAttribute("d", ""); map.run.setAttribute("d", ""); }
  poll();
}

let failures = 0;
async function poll() {
  let asked = currentId;
  try {
    if (!currentId) {
      const s = await apiState();
      if (!s.peers.length) { location.href = "/devices.html"; return; }
      if (wantIp) {
        const w = s.peers.find((p) => p.ip === wantIp);
        if (!w) { location.replace("/devices.html?q=" + encodeURIComponent(wantIp)); return; }    // rimosso o con un altro indirizzo: mai un dispositivo diverso
        currentId = w.id; wantIp = null;
        history.replaceState(null, "", "?id=" + encodeURIComponent(currentId) + location.hash);
        return poll();
      }
      let saved = null;
      try { saved = localStorage.getItem("wgdash-host"); } catch (e) { /* ignora */ }
      const pick = s.peers.find((p) => p.id === saved) || s.peers.find((p) => p.status === "online") || s.peers[0];
      currentId = pick.id;
      history.replaceState(null, "", "?id=" + encodeURIComponent(currentId) + location.hash);
    }
    asked = currentId;
    // grafici e statistiche arrivano solo quando sono cambiati (`heavy`): il resto della scheda è piccolo
    const have = data && data.id === asked ? data.heavy : "";
    let d = await api("/api/peer?id=" + encodeURIComponent(asked) + (have ? "&have=" + have : ""), POLL_WAIT);
    if (asked !== currentId) return;          // nel frattempo e' stato scelto un altro host
    if (have) d = Object.assign({}, data, d);
    if (!have && (!data || data.id !== asked)) { loadPresence(); loadUso(); loadSpeed(); loadSes(); }
    data = d;
    d.geo_status = d.geo_status || { available: false, reason: "" };
    setBanner("");
    renderPick(d.peers);
    renderHost(d);
    failures = 0;
    setLive("ok", "in diretta");
  } catch (e) {
    if (e.status === 404) {
      if (asked !== currentId) return;        // due letture insieme: la prima lo sta già ritrovando
      // dispositivo rimosso, oppure con una chiave nuova (l'id cambia con la chiave): in quel caso si ritrova dall'indirizzo VPN
      if (data && data.ip) wantIp = data.ip; else if (direct) { location.replace("/devices.html"); return; }      // mai un dispositivo diverso da quello chiesto
      currentId = null; data = null; lastEvents = ""; lastMapKey = "";
      return;
    }
    failures++;
    setLive("bad", failures > 1 ? "connessione persa" : "riconnessione…");
  }
}

async function start() {
  initChrome();
  clientCfg().then((c) => { cfg = Object.assign(cfg, c); if (data) renderHost(data); });
  try {
    const r = await fetch("/world.json", { cache: "force-cache" });
    world = await r.json();
    buildMapBase();
  } catch (e) {
    $("mapEmpty").textContent = "Impossibile caricare la mappa."; $("mapEmpty").hidden = false;
  }
  startPolling(poll, POLL_MS);
}
start();
