"use strict";
/* Panoramica: tutto in una schermata. In alto cosa succede e cosa è da guardare, poi dove sono e chi è collegato, sotto la curva
   nel tempo, chi usa la VPN e come sta il server. Il resto sta in Dispositivi e in Statistiche. */
const POLL_MS = 1000;      // il server misura ogni secondo (in pausa a scheda nascosta)
let lastState = null, cfgNow = {};
const rateOf = (p) => (p.down_bps || 0) + (p.up_bps || 0), hostUrl = (id) => "/host.html?id=" + encodeURIComponent(id);

/* ---------- testata ---------- */
const rolling = new Map(), still = matchMedia("(prefers-reduced-motion: reduce)");
/* il numero scorre dal valore di prima a quello nuovo */
function stat(id, value, fmt) {
  const e = $(id), put = (v) => { const text = fmt(v), i = text.lastIndexOf(" "); if (e.dataset.v === text) return; e.dataset.v = text; e.replaceChildren(document.createTextNode(text.slice(0, i)), el("small", "", " " + text.slice(i + 1))); };
  const r = rolling.get(id) || { v: 0, raf: 0 }; if (r.to === value) return;
  cancelAnimationFrame(r.raf); r.to = value; rolling.set(id, r);
  if (still.matches || document.hidden) { r.v = value; return put(value); }
  const from = r.v, t0 = performance.now(), run = (n) => { const t = Math.min(1, Math.max(0, n - t0) / 700), k = 1 - (1 - t) ** 3; r.v = from + (value - from) * k; put(r.v); if (t < 1) r.raf = requestAnimationFrame(run); };
  r.raf = requestAnimationFrame(run);
}
function headline(s) {
  if (s.vpn && s.vpn.disabled && !s.vpn.interface_up) return "La VPN è spenta.";
  if (s.error) return "WireGuard non risponde.";
  if (!s.peers.length) return "Ancora nessun dispositivo.";
  if (!s.online) return "Nessun dispositivo collegato.";
  return (s.online === 1 ? "Un dispositivo collegato" : s.online + " dispositivi collegati") + ($("watch").hidden ? ", tutto regolare." : ".");      // il resto lo dice la riga «da guardare»
}

/* riga di lettura in basso sulla mappa */
function hud(s) {
  const h = s.home; if (!h) return;
  const c = (v, a, b) => Math.abs(v).toFixed(4) + "° " + (v < 0 ? b : a), t = c(h.lat, "N", "S") + "  " + c(h.lon, "E", "O") + "  /  " + s.online + " IN LINEA";
  if ($("hudRead").textContent !== t) $("hudRead").textContent = t;
}

/* ---------- da guardare: compare solo se c'è qualcosa ---------- */
let watchSig = "", machine = [];
const RING_NAME = { cpu: "CPU", mem: "memoria", disk: "disco", temp: "temperatura" };
/* un Paese mai visto resta un giorno, o finché non si preme «Ho visto» (scelta tenuta nel browser) */
const ccKey = (c) => c.id + ":" + c.cc + ":" + c.t;
function ccSeen() { try { return JSON.parse(localStorage.getItem("wgdash-cc-seen")) || []; } catch (e) { return []; } }
function renderWatch(s) {
  if (!s) return;
  const seen = ccSeen(), cc = (s.new_countries || []).filter((c) => !seen.includes(ccKey(c))), bad = s.peers.filter(losing), it = [];
  for (const p of bad) it.push({ bad: true, k: p.id, p: p.id, t: p.name + " perde il " + String(p.q.loss).replace(".", ",") + "\u00a0% dei pacchetti", s: "il problema è sulla rete da cui si collega" });
  for (const c of cc) it.push({ k: ccKey(c), p: c.id, t: c.name + ", collegamento da un Paese mai visto: " + countryName(c.cc, c.country), s: "secondo l'indirizzo IP, " + fmtDate(c.t), ok: () => { store.set("wgdash-cc-seen", JSON.stringify([...ccSeen(), ccKey(c)].slice(-40))); watchSig = ""; renderWatch(lastState); } });
  for (const [k, l] of machine) it.push({ bad: l === "bad", k, href: "/server.html", t: "Server: " + RING_NAME[k] + (k === "temp" ? (l === "bad" ? " troppo alta" : " alta") : l === "bad" ? " quasi al limite" : " molto usata".replace("usata", k === "disk" ? "usato" : "usata")), s: "apri le Statistiche" });
  const sig = JSON.stringify(it); if (sig === watchSig) return; watchSig = sig;
  const box = $("watch"); box.hidden = !it.length; putText($("title"), headline(s));      // il titolo dice «tutto regolare» solo se qui non c'è niente
  box.replaceChildren(...it.map((x) => {
    const li = el("li", x.bad ? "bad" : ""), a = el("a"); a.href = x.href || hostUrl(x.p); a.append(el("b", "", x.t), el("span", "", x.s)); li.append(a);
    if (x.ok) { const b = el("button", "btn inline ghost sm", "Ho visto"); b.type = "button"; b.addEventListener("click", x.ok); li.append(b); }
    return li;
  }));
}

/* ---------- collegati adesso ---------- */
const liveRows = new Map(), putText = (e, v) => { if (e.textContent !== v) e.textContent = v; };
function liveRow() {
  const li = el("li"), a = el("a", "lv"), im = el("img"), who = el("span", "lv-who"), name = el("b"), from = el("small"), time = el("span", "lv-time"), since = el("span", "lv-since"), rate = el("span", "lv-rate num"), dn = el("span", "down"), up = el("span", "up"), ms = el("span", "lv-ms num"), lane = LaneLine();
  im.alt = ""; im.width = im.height = 46; who.append(name, from); rate.append(dn, up); time.append(ms, since); a.append(im, who, lane.box, time, rate); li.append(a);
  return { li, a, im, name, from, lane, since, dn, up, ms, src: "" };
}
function renderLive(s) {
  const l = s.peers.filter((p) => p.status === "online").sort((a, b) => losing(b) - losing(a) || byName(a, b)), box = $("liveList"), ids = new Set(l.map((p) => p.id));
  for (const [id, r] of liveRows) if (!ids.has(id)) { r.li.remove(); liveRows.delete(id); }
  l.forEach((p, i) => {
    let r = liveRows.get(p.id); if (!r) { r = liveRow(); liveRows.set(p.id, r); }
    const bad = losing(p); r.a.href = hostUrl(p.id); r.a.className = "lv" + (bad ? " bad" : "") + (drawer.id === p.id ? " open" : ""); const src = peerImage(p); if (r.src !== src) r.im.src = r.src = src;
    putText(r.name, p.name); putText(r.from, bad ? "perde il " + String(p.q.loss).replace(".", ",") + " % dei pacchetti" : peerFrom(p)); putText(r.since, p.since ? fmtSpan(Math.max(0, s.now - p.since)) : ""); r.since.title = p.since ? "Collegato dalle " + fmtDate(p.since) : "";
    putText(r.dn, "↓ " + fmtBps(p.down_bps)); putText(r.up, "↑ " + fmtBps(p.up_bps)); putText(r.ms, p.q && p.q.rtt !== null ? Math.round(p.q.rtt) + " ms" : "");
    r.lane.show(p); if (box.children[i] !== r.li) box.insertBefore(r.li, box.children[i] || null);
  });
  const off = s.peers.filter((p) => p.status !== "online" && p.status !== "suspended").sort((a, b) => (b.handshake || 0) - (a.handshake || 0)), last = off.find((p) => p.handshake), n = s.peers.filter((p) => p.status === "suspended").length;
  const none = !s.peers.length ? "Aggiungi il primo dispositivo: comparirà qui appena si collega." : !l.length ? "Nessuno in questo momento." : "";
  putText($("liveOff"), [none, off.length ? (off.length === 1 ? "Un altro non è collegato" : "Altri " + off.length + " non sono collegati") + (last ? ", l'ultimo visto è " + last.name + ", " + fmtAge(last.handshake_age) + "." : ".") : "", n ? (n === 1 ? "Uno è sospeso." : n + " sono sospesi.") : ""].filter(Boolean).join(" "));
}

/* ---------- nel tempo e chi usa la VPN ----------
   Traffico: due linee, download e upload di tutta la VPN; passando sopra si legge chi l'ha fatto. Collegati: una riga per dispositivo.
   Ogni dispositivo ha il suo colore, lo stesso della torta, e lo tiene quando cambia il periodo. */
const use = { days: store.get("wgdash-ov-days", "1"), kind: store.get("wgdash-ov-kind", "traffic"), pies: null, next: 0, busy: false, bad: 0 };
if (!["1", "7", "30"].includes(use.days)) use.days = "1"; if (!["traffic", "there"].includes(use.kind)) use.kind = "traffic";
const flow = Lines($("flow")), there = Rows($("there")), whoPie = Pie("Chi usa la VPN", "", false);
$("who").replaceChildren(...whoPie.box.childNodes); const whoBox = $("who");
const slotColor = (id) => "var(--c" + (whoPie.slot(id) + 1) + ")";
function drawUse() {
  if (!use.pies) return;
  const d = use.pies[use.days], day = use.days === "1", per = day ? "ultime 24 ore" : "ultimi " + use.days + " giorni", L = d.line, traffic = use.kind === "traffic";
  whoPie.draw(d.devices.map((x) => ({ id: x.id, name: x.name, v: x.down + x.up, href: hostUrl(x.id) })), { label: "traffico", empty: "Nessun traffico in questo periodo." }); whoPie.setHint(per); whoBox.classList.toggle("none", !(d.down + d.up));
  $("flow").hidden = $("flowLeg").hidden = !traffic; $("there").hidden = traffic; if (day && !lanes.data) return;
  const b = day ? laneBins(lanes.data, traffic ? 30 : 5) : { n: L.days.length, step: 86400, from: new Date(L.days[0] + "T00:00").getTime() / 1000 }, of = (id) => lanes.data.peers[id];
  const at = (i) => b.from + i * b.step, dayName = (t, o) => new Date(t * 1000 + 43200e3).toLocaleDateString("it-IT", o);
  const base = { from: b.from, step: b.step, count: b.n, mid: !day, end: day ? "adesso" : "", label: (traffic ? "Traffico, " : "Chi era collegato, ") + per,
    when: day ? DAY_WHEN : (t) => dayName(t, use.days === "7" ? { weekday: "short", day: "numeric" } : { day: "numeric", month: "short" }),
    span: (i) => day ? DAY_WHEN(at(i)) + " – " + DAY_WHEN(at(i + 1)) : dayName(at(i), { weekday: "long", day: "numeric", month: "long" }) };
  if (!traffic) {
    const rows = d.devices.filter((x) => x.on > 0).sort((x, y) => y.on - x.on).map((x) => { const s = day ? (of(x.id) ? of(x.id).on : []) : L.on[x.id] || []; return { name: x.name, color: slotColor(x.id), on: day ? b.top(s) : s.map((v) => Math.min(1, v / 86400)), say: day ? null : (i) => fmtSpan(s[i]) }; });
    return there.draw({ ...base, rows, none: "Nessuno si è collegato." });
  }
  const add = (l) => l.reduce((o, v) => v.map((x, i) => x + (o[i] || 0)), new Array(b.n).fill(0)), each = new Map(d.devices.map((x) => [x.id, day ? (of(x.id) ? [b.sum(of(x.id).down), b.sum(of(x.id).up)] : null) : L.dev[x.id] ? [L.dev[x.id]] : null]).filter((x) => x[1]).map(([id, v]) => [id, add(v)]));
  const sum = (k) => day ? add(d.devices.map((x) => of(x.id)).filter(Boolean).map((l) => b.sum(l[k]))) : L[k], rate = (v) => fmtBps(v * 8 / b.step);
  flow.draw({ ...base, soft: day, min: 1 << 16, lines: [{ name: "Download", color: "var(--down)", v: sum("down") }, { name: "Upload", color: "var(--up)", v: sum("up"), fill: .22 }],
    tick: (v) => (day ? fmtBps(v) : fmtBytes(v * 1.073741824)).replace(",0 ", " "), scale: day ? (m) => m * 8 / b.step : (m) => m / 1.073741824, fmt: day ? rate : fmtBytes,
    more: (i) => d.devices.filter((x) => each.has(x.id) && each.get(x.id)[i] > 0).sort((x, y) => each.get(y.id)[i] - each.get(x.id)[i]).slice(0, 4).map((x) => ({ name: x.name, color: slotColor(x.id), text: day ? rate(each.get(x.id)[i]) : fmtBytes(each.get(x.id)[i]) })), none: "Nessun traffico in questo periodo." });
}
async function loadUse() {
  if (use.busy) return; use.busy = true;
  try { use.pies = await api("/api/pies?days=all", { timeout: 6000 }); use.bad = 0; use.next = Date.now() + 60000; } catch (e) { use.next = Date.now() + Math.min(30000, 500 * 2 ** use.bad++); }
  use.busy = false; drawUse();
}
lanes.on.push(drawUse); setInterval(() => { if (!document.hidden && Date.now() >= use.next) loadUse(); }, 500);
$("kindSeg").addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (!b) return; use.kind = b.dataset.k; store.set("wgdash-ov-kind", use.kind); press("kindSeg", "k", use.kind); flow.reset(); drawUse(); });
$("pieSeg").addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (!b) return; use.days = b.dataset.d; store.set("wgdash-ov-days", use.days); press("pieSeg", "d", use.days); flow.reset(); drawUse(); });
press("kindSeg", "k", use.kind); press("pieSeg", "d", use.days);

/* ---------- pagina ---------- */
/* sulla mappa chi è collegato, e chi lo era fino a un quarto d'ora fa mentre si spegne; se non c'è nessuno, gli ultimi posti conosciuti */
const near = (p) => p.status === "online" || p.status === "recent" || !lastState.online;
function render(s) {
  const first = !lastState; lastState = s; renderWatch(s); putText($("title"), headline(s)); $("title").classList.toggle("warn", !!s.error || s.peers.some(losing));
  const ep = s.endpoint ? (/:\d+$/.test(s.endpoint) || !s.listen_port ? s.endpoint : s.endpoint + ":" + s.listen_port) : "";
  putText($("subtitle"), [ep || (s.listen_port ? "endpoint non impostato (porta " + s.listen_port + ")" : ""), s.iface, s.mtu ? "MTU " + s.mtu : ""].filter(Boolean).join(", "));
  $("sOn").replaceChildren(document.createTextNode(String(s.online)), el("small", "", " di " + s.total));
  stat("sDown", s.down_bps || 0, fmtBps); stat("sUp", s.up_bps || 0, fmtBps); stat("sT24", s.traffic_24h || 0, fmtBytes); stat("sT7", s.traffic_7d || 0, fmtBytes);
  setBanner(s.error ? wgErrorText(s.error) : ""); 
  renderLive(s); drawer.update(s); if (first) drawUse();
  if (!$("orbitPanel").hidden) orbit.update(s.peers.filter(near), losing);
  if (!$("mapPanel").hidden) scene.update(s.peers.filter(near), losing, s.home);
  hud(s); liveEvents(s.peers); lanesTick(s.peers);
}

/* ---------- mappa 3D oppure orbita (la scelta resta in questo browser) ---------- */
let no3d = false;
const drawer = Drawer({ step(id, dir) { const l = lastState ? lastState.peers.slice().sort((a, b) => (b.status === "online") - (a.status === "online") || byName(a, b)) : [], i = l.findIndex((p) => p.id === id); return l.length ? l[(i + dir + l.length) % l.length].id : null; }, change() { if (lastState) { renderLive(lastState); drawer.update(lastState); } } });
const orbit = Orbit($("orbitBox"), $("orbitMore"));
const scene = Scene3D($("sceneBox"), $("sceneMore"), () => {                 // senza grafica 3D nel browser resta l'orbita
  no3d = true; $("viewSeg").firstElementChild.disabled = true; $("viewSeg").firstElementChild.title = "Questo browser non ha la grafica 3D (WebGL 2) attiva";
  if (!$("mapPanel").hidden) setOvView("orbit");
});
function setOvView(v) {
  if (v !== "orbit" || no3d) v = no3d ? "orbit" : "map";
  $("mapPanel").hidden = $("placeSeg").hidden = v !== "map"; $("orbitPanel").hidden = v !== "orbit"; press("viewSeg", "v", v); if (lastState) render(lastState);
}
$("viewSeg").addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (b) { store.set("wgdash-ov-scene", b.dataset.v); setOvView(b.dataset.v); } });
setOvView(store.get("wgdash-ov-scene", "map"));
function setPlace(v) { if (!["auto", "italy", "world"].includes(v)) v = "auto"; press("placeSeg", "p", v); scene.view(v); }
$("placeSeg").addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (b) { store.set("wgdash-ov-place", b.dataset.p); setPlace(b.dataset.p); } });
setPlace(store.get("wgdash-ov-place", "auto"));
$("sIn").addEventListener("click", () => scene.zoom(.75)); $("sOut").addEventListener("click", () => scene.zoom(1 / .75)); $("sReset").addEventListener("click", () => scene.reset());
Rings($("rings"), { mini: true, seen(l) { machine = l; if (lastState) renderWatch(lastState); } });

/* un clic su un dispositivo, ovunque sia nella pagina, lo apre di lato; con Ctrl si apre la scheda completa in un'altra pagina */
document.addEventListener("click", (ev) => {
  const a = ev.target.closest && ev.target.closest('a[href^="/host.html?id="]'); if (!a || ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button || wall.on || a.closest(".drawer,.float,.palette")) return;
  ev.preventDefault(); const id = new URL(a.href.baseVal || a.href, location.href).searchParams.get("id"); if (drawer.id === id) drawer.close(); else drawer.open(id, a);
});
/* dopo una rimozione dal pannello: sparisce subito */
function dropNow() { drawer.close(); poll(); }

/* ---------- schermo a parete: solo la scena, a tutto schermo ----------
   Finché è acceso la sessione non scade per inattività: vale comunque la durata massima decisa dal server. */
const wall = { on: false, timer: 0 };
function setWall(on) {
  if (wall.on === on) return;
  wall.on = on; document.body.classList.toggle("wall", on);
  history.replaceState(null, "", on ? "/?parete" : "/");
  clearInterval(wall.timer);
  if (on) {
    drawer.close();
    const tick = () => { $("wallClock").textContent = new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }); if (Date.now() - idle.lastPing > 60000) idlePing(true); };
    tick(); wall.timer = setInterval(tick, 5000);
    if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => { /* aperta da indirizzo: serve un tocco, resta comunque senza menu */ });
  } else if (document.fullscreenElement) document.exitFullscreen().catch(() => { /* ignora */ });
  if (lastState) render(lastState);
}
$("wallBtn").addEventListener("click", () => setWall(true));
$("wallExit").addEventListener("click", () => setWall(false));
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) setWall(false); });
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && !document.fullscreenElement) setWall(false); });

let failures = 0;
async function poll() {
  try { render(await apiState()); failures = 0; setLive("ok", "in diretta"); }
  catch (e) { failures++; setLive("bad", failures > 1 ? "connessione persa" : "riconnessione…"); }
}

initChrome(); clientCfg().then((c) => { cfgNow = c; });
if (location.search === "?parete") setWall(true);
startPolling(poll, POLL_MS);
if (drawerAsked()) drawer.open(drawerAsked());
