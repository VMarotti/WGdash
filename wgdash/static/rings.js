"use strict";
/* Anelli della macchina su cui gira il server VPN: CPU, memoria, disco e temperatura (Panoramica, schermo a parete e Statistiche).
   Il server sta a sinistra e un cavo lo collega a ogni anello: più la macchina lavora, più impulsi passano. */
const RING_TURN = 270, RING_R = 78;                         // tre quarti di giro, aperto in basso
const ringPoint = (deg, r) => { const a = (deg - 90) * Math.PI / 180; return [100 + r * Math.cos(a), 100 + r * Math.sin(a)]; };
function ringArc(from, to, r) { const a = ringPoint(from, r), b = ringPoint(to, r); return "M" + a.map((v) => v.toFixed(2)).join(" ") + "A" + r + " " + r + " 0 " + (to - from > 180 ? 1 : 0) + " 1 " + b.map((v) => v.toFixed(2)).join(" "); }
const it1 = (v) => v.toFixed(1).replace(".", ",").replace(",0", "");

/* un anello: set(quota da 0 a 1, testo grande, unità, riga sotto, livello) */
function Ring(name, hint) {
  const box = el("div", "gauge"), face = el("div", "ring-face"), svg = svgEl("svg", { viewBox: "0 0 200 200", role: "img" }), mid = el("div", "ring-mid"), num = el("b", "num"), unit = el("i"), cap = el("span", "ring-name", name), sub = el("p", "ring-sub"), id = "rg" + (++Ring.n);
  const grad = svgEl("linearGradient", { id, x1: 0, y1: 1, x2: 1, y2: 0 }); grad.append(svgEl("stop", { offset: 0, class: "r-a" }), svgEl("stop", { offset: 1, class: "r-b" }));
  const defs = svgEl("defs", {}); defs.append(grad);
  const whole = ringArc(-RING_TURN / 2, RING_TURN / 2, RING_R), arc = (cls, r) => svgEl("path", { class: cls, d: r ? ringArc(-RING_TURN / 2, RING_TURN / 2, r) : whole, pathLength: 1000 });
  const glow = arc("ring-glow"), val = arc("ring-val"), tip = svgEl("g", { class: "ring-tip" }), at = ringPoint(-RING_TURN / 2, RING_R);
  val.setAttribute("stroke", "url(#" + id + ")"); tip.append(svgEl("circle", { class: "ring-halo", cx: at[0], cy: at[1], r: 13 }), svgEl("circle", { class: "ring-dot", cx: at[0], cy: at[1], r: 5 }));
  svg.append(defs, arc("ring-ticks", 95), arc("ring-base"), glow, val, svgEl("circle", { class: "ring-spin", cx: 100, cy: 100, r: 58 }), tip);
  const top = el("span", "ring-num"); top.append(num, unit); mid.append(top, cap); face.append(svg, mid); box.append(face, sub);
  let was = "";
  return { box, svg, sub, face,
    set(part, text, u, line, level) {
      const now = [part, text, u, line, level].join("|"); if (now === was) return; was = now;
      const v = part === null ? 0 : Math.max(0, Math.min(1, part));
      box.dataset.level = level || ""; box.classList.toggle("none", part === null);
      glow.style.strokeDasharray = val.style.strokeDasharray = (v * 1000).toFixed(1) + " 2000";
      tip.style.transform = "rotate(" + (v * RING_TURN).toFixed(1) + "deg)";
      num.textContent = text; unit.textContent = u;
      if (typeof line === "string") sub.textContent = line; else sub.replaceChildren(line);
      svg.setAttribute("aria-label", name + ": " + (part === null ? "nessuna misura" : text + " " + u) + (hint ? ". " + hint : ""));
    } };
}
Ring.n = 0;
const LEVELS = { cpu: [80, 95], mem: [85, 95], disk: [80, 92] }, WORD = { warn: "alto", bad: "quasi al limite" };
const levelOf = (k, v) => v >= LEVELS[k][1] ? "bad" : v >= LEVELS[k][0] ? "warn" : "";

/* Rings(contenitore, { hist }): hist = anche la curva delle ultime 24 ore sotto ogni anello */
function Rings(box, o) {
  const rack = el("div", "rack" + (o && o.hist ? " deep" : "")), wires = svgEl("svg", { class: "rack-wires", "aria-hidden": "true" }), srv = el("div", "rack-srv"), im = el("img"), who = el("b", "", "Server VPN"), up = el("small");
  im.src = "/img/server.webp" + IMG_V; im.alt = ""; im.width = im.height = 190; srv.append(im, who, up);
  const R = { cpu: Ring("CPU"), mem: Ring("Memoria"), disk: Ring("Disco"), temp: Ring("Temperatura") }, keys = Object.keys(R);
  const mini = !!(o && o.mini);                                                  // nella Panoramica: solo i quattro anelli, il resto sta in Statistiche
  if (mini) { rack.classList.add("four"); rack.append(...keys.map((k) => R[k].box)); } else rack.append(wires, srv, ...keys.map((k) => R[k].box)); box.append(rack);
  const cable = {}, line = {}; for (const k of keys) cable[k] = makeCable(wires, "online");
  if (o && o.hist) for (const k of keys) { line[k] = Spark(R[k].box, k === "temp" ? "°C" : "%"); }
  let next = 0, nextHist = 0, busy = false, last = null, w = 0, h = 0;

  /* i cavi partono da dietro il server, pendono un poco ed entrano sotto ogni anello */
  function lay() {
    if (mini) return; const b = rack.getBoundingClientRect(); if (!b.width || (Math.round(b.width) === w && Math.round(b.height) === h)) return;
    w = Math.round(b.width); h = Math.round(b.height); wires.setAttribute("width", w); wires.setAttribute("height", h);
    const s = im.getBoundingClientRect(), x0 = s.left - b.left + s.width * .8, y0 = s.top - b.top + s.height * .66;
    const f = keys.map((k) => { const r = R[k].face.getBoundingClientRect(); return { x: r.left - b.left + r.width / 2, y: r.bottom - b.top - r.height * .1, low: r.bottom - b.top }; });
    const one = Math.max(...f.map((p) => p.y)) - Math.min(...f.map((p) => p.y)) < 4 && f[0].x > x0;        // tutti in fila accanto al server
    rack.classList.toggle("wired", one); if (!one) return;
    keys.forEach((k, i) => {
      const p = f[i], y1 = p.low + 3 + i * 6, c = Math.min(90, (p.x - x0) * .35);
      const d = "M" + x0.toFixed(1) + " " + y0.toFixed(1) + "C" + (x0 + c * .7).toFixed(1) + " " + y0.toFixed(1) + " " + (x0 + c * .3).toFixed(1) + " " + y1.toFixed(1) + " " + (x0 + c).toFixed(1) + " " + y1.toFixed(1)
        + "L" + (p.x - 34).toFixed(1) + " " + y1.toFixed(1) + "Q" + p.x.toFixed(1) + " " + y1.toFixed(1) + " " + p.x.toFixed(1) + " " + (p.y - 6).toFixed(1);
      cable[k].path(d);
    });
  }
  function show(d) {
    last = d;
    const cores = d.cores === 1 ? "1 processore" : d.cores + " processori", say = (k, v, t) => { const l = levelOf(k, v); return [l, l ? t + ", " + WORD[l] : t]; };
    who.textContent = "Server VPN"; up.textContent = d.uptime ? "acceso da " + fmtDuration(d.uptime) : "";
    if (d.cpu !== null) { const [l, t] = say("cpu", d.cpu, cores); R.cpu.set(d.cpu / 100, String(Math.round(d.cpu)), "%", t, l); cable.cpu.traffic(900 * 10 ** (d.cpu / 22), 900 * 10 ** (d.cpu / 34)); }
    else R.cpu.set(null, "–", "", "in misura", "");
    for (const k of ["mem", "disk"]) {
      const m = d[k]; if (!m) { R[k].set(null, "–", "", "nessuna misura", ""); continue; }
      const v = m.used / m.total * 100, [l, t] = say(k, v, fmtBytes(m.used) + " di " + fmtBytes(m.total)); R[k].set(v / 100, String(Math.round(v)), "%", t, l); cable[k].traffic(500 * 10 ** (v / 40), 0);
    }
    const t = d.temp || {};
    if (t.c !== undefined) { const l = t.c >= t.max - 8 ? "bad" : t.c >= t.max - 22 ? "warn" : ""; R.temp.set((t.c - 20) / (t.max - 20), String(Math.round(t.c)), "°C", "CPU di " + t.node + (l ? ", " + (l === "bad" ? "troppo caldo" : "caldo") : ""), l); cable.temp.traffic(0, 500 * 10 ** (Math.max(0, t.c - 20) / 28)); }
    else {
      const a = el("a", "", t.state === "off" ? "Collega Checkmk per vederla" : t.state === "error" ? "Checkmk non risponde: vedi perché" : "misura troppo vecchia"); a.href = "/settings.html#api";
      R.temp.set(null, "–", "", a, ""); cable.temp.traffic(0, 0);
    }
    if (d.hist) for (const k of keys) line[k].draw(d.hist, k);
    if (o && o.seen) o.seen(keys.filter((k) => R[k].box.dataset.level === "bad" || (R[k].box.dataset.level === "warn" && k !== "cpu")).map((k) => [k, R[k].box.dataset.level]), d);
    lay();
  }
  async function load() {
    if (busy) return; busy = true;
    const deep = o && o.hist && Date.now() >= nextHist;
    try { show(await api("/api/system" + (deep ? "?storico=1" : ""), { timeout: 5000 })); if (deep) nextHist = Date.now() + 60000; } catch (e) { /* la pagina dice già che la connessione è persa */ }
    next = Date.now() + 2000; busy = false;
  }
  setInterval(() => { if (!document.hidden && Date.now() >= next) load(); }, 500);
  if (window.ResizeObserver) new ResizeObserver(lay).observe(rack);
  im.addEventListener("load", () => { w = 0; lay(); });
  load();
  return { get last() { return last; } };
}

/* curva morbida delle ultime 24 ore, piccola: passando sopra dice il valore esatto e l'ora */
function Spark(box, unit) {
  const W = 220, H = 58, wrap = el("div", "spark"), svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, preserveAspectRatio: "none", "aria-hidden": "true" }), area = svgEl("path", { class: "sp-area" }), ln = svgEl("path", { class: "sp-line" }), cur = el("i", "sp-cur"), note = el("small", "sp-note");
  svg.append(area, ln); wrap.append(svg, cur, note); box.append(wrap);
  let v = [], h = null, idle = "";
  const text = (x) => (unit === "°C" ? it1(x) + " °C" : it1(x) + " %");
  wrap.addEventListener("pointermove", (ev) => {
    const r = wrap.getBoundingClientRect(), i = Math.max(0, Math.min(v.length - 1, Math.round((ev.clientX - r.left) / r.width * (v.length - 1)))); if (!h || !v.length) return;
    cur.style.left = (i / (v.length - 1) * 100).toFixed(2) + "%"; wrap.classList.add("at");
    note.textContent = fmtClock(h.end - (v.length - i) * h.step) + ": " + (v[i] === null ? "non misurato" : text(v[i]));
  });
  wrap.addEventListener("pointerleave", () => { wrap.classList.remove("at"); note.textContent = idle; });
  return { draw(hist, key) {
    h = hist; v = hist[key]; const seen = v.filter((x) => x !== null);
    if (seen.length < 2) { ln.setAttribute("d", ""); area.setAttribute("d", ""); idle = seen.length ? "la curva si riempie col tempo" : "nessuna misura nelle 24 ore"; if (!wrap.classList.contains("at")) note.textContent = idle; return; }
    const lo = key === "temp" ? Math.min(...seen) - 4 : 0, hi = Math.max(...seen, key === "temp" ? lo + 12 : 12) * 1.08, y = (x) => H - 3 - (x - lo) / (hi - lo) * (H - 10);
    const sm = v.map((x, i) => { if (x === null) return null; let s = 0, n = 0; for (let k = -6; k <= 6; k++) { const q = v[i + k]; if (q !== null && q !== undefined) { const w = 7 - Math.abs(k); s += q * w; n += w; } } return s / n; });
    let d = "", a = "", run = [];
    const flush = () => { if (run.length > 1) { let p = "M" + run[0]; for (let i = 1; i < run.length; i++) { const c = run[i - 1].split(" "), e = run[i].split(" "), m = ((+c[0] + +e[0]) / 2).toFixed(1); p += "C" + m + " " + c[1] + " " + m + " " + e[1] + " " + run[i]; } d += p; a += p + "L" + run[run.length - 1].split(" ")[0] + " " + H + "L" + run[0].split(" ")[0] + " " + H + "Z"; } run = []; };
    sm.forEach((x, i) => { if (x === null) flush(); else run.push((i / (v.length - 1) * W).toFixed(1) + " " + y(x).toFixed(1)); }); flush();
    ln.setAttribute("d", d); area.setAttribute("d", a);
    const top = Math.max(...seen), when = v.lastIndexOf(top); idle = "massimo " + text(top) + " alle " + fmtClock(h.end - (v.length - when) * h.step); if (!wrap.classList.contains("at")) note.textContent = idle;
  } };
}
