"use strict";
/* Prova di velocità dentro la VPN: ritardo, scaricamento e caricamento tra questo dispositivo e il server.
   Ritardo e scaricamento li misura questa pagina, il caricamento lo misura il server mentre riceve. */
const POSTH = { "X-Requested-With": "wgdash" }, LINES = 3;
const mbps = (bps) => { const m = bps / 1e6; return (m >= 100 ? m.toFixed(0) : m >= 10 ? m.toFixed(1) : m.toFixed(2)).replace(".", ","); };
const ms = (v) => (v >= 10 ? String(Math.round(v)) : it1(v)) + " ms";
const MODE = { leggera: "Leggera", completa: "Completa" };
let info = null, mode = "leggera", run = null, rest = false;

/* ---------- quadrante ----------
   Scala a passi disuguali: così 5 Mb/s e 500 Mb/s si leggono tutti e due. */
const STEPS = [0, 1, 5, 10, 25, 50, 100, 250, 500, 1000];
function onScale(m) { for (let i = 1; i < STEPS.length; i++) if (m <= STEPS[i]) return (i - 1 + (m - STEPS[i - 1]) / (STEPS[i] - STEPS[i - 1])) / (STEPS.length - 1); return 1; }
const dial = (() => {
  const box = $("spDial"), svg = svgEl("svg", { viewBox: "0 8 320 272", role: "img" }), at = (deg, r) => { const a = (deg - 90) * Math.PI / 180; return [160 + r * Math.cos(a), 160 + r * Math.sin(a)]; };
  const arc = (r, cls) => { const a = at(-135, r), b = at(135, r); return svgEl("path", { class: cls, d: "M" + a.map((v) => v.toFixed(2)).join(" ") + "A" + r + " " + r + " 0 1 1 " + b.map((v) => v.toFixed(2)).join(" "), pathLength: 1000 }); };
  const grad = svgEl("linearGradient", { id: "dialg", x1: 0, y1: 1, x2: 1, y2: 0 }), defs = svgEl("defs", {}); grad.append(svgEl("stop", { offset: 0, class: "d-a" }), svgEl("stop", { offset: 1, class: "d-b" })); defs.append(grad);
  const glow = arc(118, "dial-glow"), val = arc(118, "dial-val"), needle = svgEl("g", { class: "dial-needle" }), ticks = svgEl("g", { class: "dial-ticks" });
  val.setAttribute("stroke", "url(#dialg)"); needle.append(svgEl("path", { d: "M160 36 L165 96 L155 96 Z" }), svgEl("circle", { cx: 160, cy: 42, r: 7 }));
  for (let i = 0; i <= (STEPS.length - 1) * 5; i++) {
    const deg = -135 + i / ((STEPS.length - 1) * 5) * 270, big = i % 5 === 0, a = at(deg, 97), b = at(deg, big ? 86 : 92);
    ticks.append(svgEl("line", { x1: a[0].toFixed(1), y1: a[1].toFixed(1), x2: b[0].toFixed(1), y2: b[1].toFixed(1), class: big ? "big" : "" }));
    if (big) { const p = at(deg, 143), t = svgEl("text", { x: p[0].toFixed(1), y: (p[1] + 5).toFixed(1), "text-anchor": "middle" }); t.textContent = STEPS[i / 5]; ticks.append(t); }
  }
  svg.append(defs, arc(118, "dial-base"), glow, val, svgEl("circle", { class: "dial-spin", cx: 160, cy: 160, r: 78 }), ticks, needle);
  const mid = el("div", "dial-mid"), what = el("span", "dial-what", "pronto"), num = el("b", "num", "0"), unit = el("small", "", "Mb/s"); mid.append(what, num, unit); box.append(svg, mid);
  let want = 0, now = 0, raf = 0;
  const paint = () => { const p = onScale(now); glow.style.strokeDasharray = val.style.strokeDasharray = (p * 1000).toFixed(1) + " 2000"; needle.style.transform = "rotate(" + (p * 270 - 135).toFixed(2) + "deg)"; };
  const step = () => { now += (want - now) * .12; if (Math.abs(want - now) < .01) now = want; paint(); raf = now === want ? 0 : requestAnimationFrame(step); };
  paint();
  return { box, set(label, text, u, m, cls) {
    what.textContent = label; num.textContent = text; unit.textContent = u; box.className = "sp-dial " + (cls || ""); want = m; if (!raf) raf = requestAnimationFrame(step);
    svg.setAttribute("aria-label", label + ": " + text + " " + u);
  } };
})();

/* ---------- cavi tra dispositivo, quadrante e server ---------- */
const wires = [makeCable($("spWires"), "online"), makeCable($("spWires"), "online")];
function layWires() {
  const b = $("speed").getBoundingClientRect(), r = (e) => { const x = e.getBoundingClientRect(); return { l: x.left - b.left, r: x.right - b.left, t: x.top - b.top, h: x.height, w: x.width }; };
  if (!b.width) return;
  $("spWires").setAttribute("width", b.width); $("spWires").setAttribute("height", b.height);
  const me = r($("spImg")), sv = r($("spSrv")), d = r(dial.box), path = (x0, y0, x1, y1) => { const s = Math.min(34, Math.abs(x1 - x0) * .16); return "M" + x0.toFixed(1) + " " + y0.toFixed(1) + "C" + (x0 + (x1 - x0) * .35).toFixed(1) + " " + (y0 + s).toFixed(1) + " " + (x0 + (x1 - x0) * .65).toFixed(1) + " " + (y1 + s).toFixed(1) + " " + x1.toFixed(1) + " " + y1.toFixed(1); };
  if (d.t > me.t + me.h) { wires[0].path(path(me.l + me.w * .7, me.t + me.h * .7, sv.l + sv.w * .3, sv.t + sv.h * .7)); wires[1].path(""); return; }      // telefono: il quadrante sta sotto
  const y = d.t + d.h * .8, in_ = d.w * .145;                                   // tra il primo e il secondo numero del quadrante
  wires[0].path(path(me.l + me.w * .72, me.t + me.h * .7, d.l + in_, y)); wires[1].path(path(d.r - in_, y, sv.l + sv.w * .26, sv.t + sv.h * .7));
}
const flow = (down, up) => { for (const w of wires) w.traffic(down, up, 1.35); };
if (window.ResizeObserver) new ResizeObserver(layWires).observe($("speed"));
for (const i of ["spImg", "spSrv"]) $(i).addEventListener("load", layWires);
$("spSrv").src = imageOf("server"); $("spImg").src = imageOf("phone", false);

/* ---------- le tre misure ---------- */
class Stopped extends Error {}
async function call(path, opt) {
  let r;
  try { r = await fetch(path, Object.assign({ cache: "no-store", credentials: "same-origin", signal: run.ctl.signal }, opt)); }
  catch (e) { throw run && run.stop ? new Stopped() : new Error("La connessione si è interrotta durante la prova."); }
  if (r.status === 401) { toLogin(); throw new Stopped(); }
  return r;
}
const why = async (r) => { try { return (await r.json()).error; } catch (e) { return ""; } };

async function pings(key) {
  const got = [];
  for (let i = 0; i < 14; i++) {
    const t = performance.now(), r = await call("/api/speed/ping?k=" + key); await r.text(); if (!r.ok) throw new Error(await why(r) || "La prova è finita prima del tempo.");
    const v = performance.now() - t; if (i > 1) got.push(v);                  // le prime due aprono la connessione
    if (got.length) dial.set("ritardo", got[got.length - 1] >= 10 ? String(Math.round(got[got.length - 1])) : it1(got[got.length - 1]), "ms", 0, "busy");
  }
  const s = got.slice().sort((a, b) => a - b); let j = 0; for (let i = 1; i < got.length; i++) j += Math.abs(got[i] - got[i - 1]);
  return { ping: s[s.length >> 1], jitter: j / (got.length - 1) };
}
/* velocità media da [[quando, byte]...]: il primo quinto non conta, la connessione sta ancora prendendo velocità */
function rate(got) {
  if (got.length < 2) return 0;
  const a = got[0][0], b = got[got.length - 1][0], cut = a + (b - a) * .2; let s = 0; for (const [t, n] of got) if (t > cut) s += n;
  return s * 8000 / Math.max(b - cut, 2);
}
async function download(key, plan) {
  const got = [], end = performance.now() + plan.secs * 1000, part = Math.min(32 << 20, Math.max(2 << 20, Math.ceil(plan.down / LINES / 2))), ctl = new AbortController(); let last = 0;
  run.ctl.signal.addEventListener("abort", () => ctl.abort());
  const line = async () => {
    while (performance.now() < end) {
      let r; try { r = await fetch("/api/speed/down?k=" + key + "&n=" + part, { cache: "no-store", credentials: "same-origin", signal: ctl.signal }); } catch (e) { if (ctl.signal.aborted) return; throw new Error("La connessione si è interrotta durante la prova."); }
      if (r.status === 429) return; if (!r.ok) throw new Error(await why(r) || "La prova è finita prima del tempo.");
      const rd = r.body.getReader();
      for (;;) {
        let x; try { x = await rd.read(); } catch (e) { if (ctl.signal.aborted) return; throw new Error("La connessione si è interrotta durante la prova."); }
        if (x.done) break;
        const t = performance.now(); got.push([t, x.value.length]);
        if (t - last > 120) { last = t; const v = rate(got.filter((g) => g[0] > t - 1500)); dial.set("scaricamento", mbps(v), "Mb/s", v / 1e6, "busy down"); flow(v, 0); }
      }
    }
  };
  const timer = setTimeout(() => ctl.abort(), plan.secs * 1000);                    // allo scadere si chiude: quello che è arrivato basta per la misura
  try { await Promise.all(Array.from({ length: LINES }, line)); } finally { clearTimeout(timer); ctl.abort(); }
  if (run.stop) throw new Stopped();
  return rate(got);
}
async function upload(key, plan) {
  const noise = new Uint8Array(plan.post), end = performance.now() + plan.secs * 1000; for (let i = 0; i < noise.length; i += 65536) crypto.getRandomValues(noise.subarray(i, Math.min(noise.length, i + 65536)));
  let bps = 0, size = 131072;
  const line = async () => {
    while (performance.now() < end) {
      const r = await call("/api/speed/up?k=" + key, { method: "POST", headers: Object.assign({ "Content-Type": "application/octet-stream" }, POSTH), body: noise.subarray(0, size) });
      if (r.status === 429) { await r.text(); return; } if (!r.ok) throw new Error(await why(r) || "La prova è finita prima del tempo.");
      bps = (await r.json()).bps || bps; dial.set("caricamento", mbps(bps), "Mb/s", bps / 1e6, "busy up"); flow(0, bps);
      size = Math.max(65536, Math.min(plan.post, Math.round(bps / 8 * .35 / LINES)));      // pezzi da circa un terzo di secondo
    }
  };
  await Promise.all(Array.from({ length: LINES }, line));
}

/* ---------- la prova ---------- */
const HOME_NET = "Rete di casa";
function say(r) {
  const d = r.down / 1e6, u = r.up / 1e6, use = d >= 25 ? "Basta per film in 4K" : d >= 8 ? "Basta per film in alta definizione" : d >= 3 ? "Basta per navigare, musica e video a definizione normale" : "È lenta: pagine e foto si aprono con fatica";
  return use + (u >= 4 && r.ping < 150 ? ", videochiamate comprese." : r.ping >= 150 ? ", ma il ritardo è alto: chiamate e giochi ne risentono." : ".") + " Usati " + fmtBytes(r.used).replace(".", ",") + (!r.net ? "" : r.net === HOME_NET ? ", dalla rete di casa" : ", con " + r.net) + ".";
}
function fill(r) { $("rPing").textContent = r ? ms(r.ping) : "–"; $("rJit").textContent = r ? ms(r.jitter) : "–"; $("rDown").textContent = r ? mbps(r.down) + " Mb/s" : "–"; $("rUp").textContent = r ? mbps(r.up) + " Mb/s" : "–"; }
const finish = (body, more) => fetch("/api/speed/end", Object.assign({ method: "POST", credentials: "same-origin", headers: Object.assign({ "Content-Type": "application/json" }, POSTH), body: JSON.stringify(body) }, more));
async function go() {
  run = { ctl: new AbortController(), stop: false, key: "" }; fill(null); buttons(); $("spSay").textContent = "Prova in corso: tieni questa pagina aperta."; $("spSay").className = "sp-say";
  let done = null;
  try {
    let r = await call("/api/speed/start", { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, POSTH), body: JSON.stringify({ mode }) });
    const plan = await r.json(); if (!r.ok) throw new Error(plan.error);
    run.key = plan.key; const key = encodeURIComponent(plan.key), p = await pings(key); $("rPing").textContent = ms(p.ping); $("rJit").textContent = ms(p.jitter);
    const down = await download(key, plan); $("rDown").textContent = mbps(down) + " Mb/s"; flow(0, 0);
    await upload(key, plan);
    r = await finish({ k: plan.key, ping: p.ping, jitter: p.jitter, down }); done = await r.json(); run.key = ""; if (!r.ok) { const e = done.error; done = null; throw new Error(e); }
    fill(done); $("spSay").textContent = say(done); dial.set("scaricamento", mbps(done.down), "Mb/s", done.down / 1e6, "done down");
  } catch (e) {
    const off = e instanceof Stopped || run.stop; run.ctl.abort(); dial.set(off ? "fermata" : "non riuscita", "0", "Mb/s", 0, "");
    $("spSay").textContent = off ? "Prova fermata: non è stato salvato niente." : e.message || "La prova non è riuscita."; $("spSay").className = "sp-say" + (off ? "" : " bad");
    if (run.key) await finish({ k: run.key, stop: true }).catch(() => { /* scade da sola */ });
  }
  flow(0, 0); run = null; rest = true; buttons(); load(); setTimeout(() => { rest = false; buttons(); }, 5200);        // il server vuole cinque secondi tra una prova e l'altra
}
function buttons() {
  const b = $("spStart"); b.textContent = run ? "Ferma" : "Avvia la prova"; b.classList.toggle("danger", !!run); b.disabled = !run && (rest || !(info && info.me));
  for (const x of $("spMode").children) { x.disabled = !!run; x.classList.toggle("on", x.dataset.m === mode); x.setAttribute("aria-pressed", x.dataset.m === mode); }
}
$("spStart").addEventListener("click", () => { if (run) { run.stop = true; run.ctl.abort(); } else go(); });
window.addEventListener("pagehide", () => { if (run && run.key) finish({ k: run.key, stop: true }, { keepalive: true }).catch(() => { /* scade da sola */ }); });

/* ---------- chi sono, ultime prove ---------- */
function show(d) {
  const first = !info; info = d;
  if (first) {
    for (const [k, v] of Object.entries(d.modes)) { const b = el("button", "", MODE[k] || k); b.type = "button"; b.dataset.m = k; b.title = "Al massimo " + fmtBytes(v.down + v.up) + " in " + v.secs * 2 + " secondi"; b.addEventListener("click", () => { mode = k; buttons(); hint(); }); $("spMode").append(b); }
  }
  const me = d.me; $("spMe").classList.toggle("gone", !me); $("spGo").hidden = !me; $("spOut").hidden = !!me;
  $("spName").textContent = me ? me.name : "Nessun dispositivo"; $("spIp").textContent = me ? me.ip : "fuori dalla VPN"; const im = imageOf(me ? peerKind(me) : "phone", !!me); if ($("spImg").getAttribute("src") !== im) $("spImg").src = im;
  if (!me) {
    const url = (d.direct || location.origin) + "/speed.html?prova"; $("spUrl").textContent = url.replace("?prova", ""); if ($("spQr").dataset.u !== url) { $("spQr").dataset.u = url; drawQr($("spQr"), url); }
    $("spWhy").textContent = "La prova misura il tunnel, quindi deve partire da dentro. Adesso stai guardando questa pagina dall'indirizzo " + d.ip + ", che non è di un dispositivo della VPN.";
  }
  if (!run && d.busy) $("spSay").textContent = "In questo momento sta provando " + d.busy + ".";
  if (!run) buttons();
  $("spMine").hidden = d.mine.length < 2; if (d.mine.length > 1) chart.draw(d.mine);
  if (first && me && d.mine.length) { const r = d.mine[d.mine.length - 1]; fill(r); dial.set("ultima prova", mbps(r.down), "Mb/s", r.down / 1e6, "down"); }
  if (first) hint();
  const ul = $("spList"), sig = JSON.stringify(d.last); if (!d.last.length || ul.dataset.sig === sig) return; ul.dataset.sig = sig;
  ul.replaceChildren(...d.last.map((r) => {
    const li = el("li"), i = el("img"), who = el("a", "sp-who"), a = el("span", "sp-net", (r.net || "rete sconosciuta") + ", " + fmtDate(r.t)); i.src = imageOf(peerKind(r), true); i.alt = ""; i.width = i.height = 56; who.href = "/host.html?id=" + encodeURIComponent(r.id) + "#prova"; who.append(el("b", "", r.name));
    const bar = (cls, v, t) => { const e = el("div", "sp-bar " + cls), f = el("i"); f.style.width = (onScale(v / 1e6) * 100).toFixed(1) + "%"; const tr = el("span", "sp-track"); tr.append(f); e.append(el("span", "sp-lab", t), tr, el("b", "num", mbps(v) + " Mb/s")); return e; };
    const w = el("div", "sp-info"); w.append(who, a); const bars = el("div", "sp-bars"); bars.append(bar("down", r.down, "scarica"), bar("up", r.up, "invia")); li.append(i, w, bars, el("span", "sp-ping num", ms(r.ping))); return li;
  }));
}
function hint() { if (run || !info.me) { if (!info.me) $("spSay").textContent = ""; return; } const v = info.modes[mode]; $("spSay").className = "sp-say"; $("spSay").textContent = MODE[mode] + ": usa al massimo " + fmtBytes(v.down + v.up).replace(".", ",") + " di traffico" + (mode === "leggera" ? ", va bene anche sulla rete mobile." : ", meglio dal Wi-Fi. È la più precisa sulle linee veloci."); }
const chart = SpeedChart($("spChart"));
async function load() {
  try { show(await apiAgain("/api/speed/info")); setBanner(""); setLive("ok", "in diretta"); } catch (e) { setLive("bad", "connessione persa"); if (!info) setBanner("Non riesco a leggere i dati della prova: riprovo tra poco."); }
}
initChrome(); load();
setInterval(() => { if (!document.hidden && !run) load(); }, 10000);
