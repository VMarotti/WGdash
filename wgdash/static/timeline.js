"use strict";
/* I grafici nel tempo della Panoramica e del pannello di lato: Lines (linee) e Rows (chi era collegato), senza librerie. */
function smoothLine(pts) {
  const n = pts.length, dx = [], sl = [], tg = new Array(n), f = (v) => v.toFixed(1);
  if (n < 3) return "M" + pts.map((p) => f(p[0]) + "," + f(p[1])).join("L");
  for (let i = 0; i < n - 1; i++) { dx.push(pts[i + 1][0] - pts[i][0]); sl.push(dx[i] ? (pts[i + 1][1] - pts[i][1]) / dx[i] : 0); }
  tg[0] = sl[0]; tg[n - 1] = sl[n - 2];
  for (let i = 1; i < n - 1; i++) tg[i] = sl[i - 1] * sl[i] <= 0 ? 0 : (sl[i - 1] + sl[i]) / 2;
  for (let i = 0; i < n - 1; i++) {                            // non supera mai i valori veri tra un punto e l'altro
    if (!sl[i]) { tg[i] = tg[i + 1] = 0; continue; }
    const a = tg[i] / sl[i], b = tg[i + 1] / sl[i], h = a * a + b * b;
    if (h > 9) { const k = 3 / Math.sqrt(h); tg[i] = k * a * sl[i]; tg[i + 1] = k * b * sl[i]; }
  }
  let d = "M" + f(pts[0][0]) + "," + f(pts[0][1]);
  for (let i = 0; i < n - 1; i++) { const h = dx[i] / 3; d += "C" + f(pts[i][0] + h) + "," + f(pts[i][1] + tg[i] * h) + " " + f(pts[i + 1][0] - h) + "," + f(pts[i + 1][1] - tg[i + 1] * h) + " " + f(pts[i + 1][0]) + "," + f(pts[i + 1][1]); }
  return d;
}
/* Lines(contenitore): una linea morbida per voce, con la luce che scorre.
   d = { from, step, count, lines: [{ name, color, v }], soft, mid, end, height, when(t), span(i), tick(v), scale(max), fmt(v), more(i), none, label }
   L'altezza è a radice, così un picco non schiaccia tutto il resto: le quote scritte sono quelle vere. */
function Lines(box) {
  box.classList.add("tl");
  const tip = el("div", "tip tl-tip"), uid = "tl" + (++Lines.n); tip.hidden = true;
  let last = null, over = false, wait = null, first = true, width = 0;
  function draw(d) {
    last = d; if (over) { wait = d; return; }                  // con il mouse sopra il grafico resta fermo
    const W = width = Math.max(240, box.clientWidth), H = Math.max(90, d.height || box.clientHeight || 220), n = d.count, m = { l: 64, r: 12, t: 10, b: 24 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    /* solo per il disegno: ogni punto pesa anche i due vicini. Passando sopra si leggono i valori veri */
    const shape = d.lines.map((l) => d.soft ? l.v.map((v, i) => { const a = l.v[i - 1], b = l.v[i + 1]; return ((a === undefined ? v : a) + 2 * v + (b === undefined ? v : b)) / 4; }) : l.v);
    const some = d.lines.some((l) => l.v.some((v) => v > 0)), max = Math.max(d.min || 1, ...shape.flat()) * 1.1, X = (i) => m.l + (d.mid ? (i + .5) / n : n > 1 ? i / (n - 1) : .5) * iw, Y = (v) => m.t + ih - Math.sqrt(Math.max(0, v) / max) * ih;
    const svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, width: W, height: H, role: "img", "aria-label": d.label || "Nel tempo" }), defs = svgEl("defs", {}), axis = svgEl("g", { class: "tl-axis" });
    svg.append(defs, axis);
    const text = (g, x, y, s, a) => { const t = svgEl("text", { x, y, "text-anchor": a || "start" }); t.textContent = s; g.append(t); return t; };
    const top = d.scale ? d.scale(max) : max; let prev = 2;     // righe di riferimento: valori tondi, distanziati
    for (const v of [5, 2, 1].flatMap((k) => Array.from({ length: 13 }, (_, p) => k * 10 ** p)).sort((a, b) => b - a)) {
      const f = Math.sqrt(v / top); if (v > top || prev - f < Math.max(.24, 26 / ih) || f > .97 || f < .14) continue;
      const y = m.t + ih - f * ih; prev = f; axis.append(svgEl("line", { class: "tl-grid", x1: m.l, x2: W - m.r, y1: y, y2: y })); text(axis, m.l - 10, y + 4, d.tick(v), "end");
    }
    axis.append(svgEl("line", { class: "tl-grid base", x1: m.l, x2: W - m.r, y1: Y(0), y2: Y(0) })); timeAxis(axis, text, d, W, H, m, iw, X);
    const g = svgEl("g", { class: "tl-lines" + (first ? " grow" : "") }); svg.append(g);
    if (some) d.lines.forEach((l, k) => {
      const pts = shape[k].map((v, i) => [X(i), Y(v)]), p = smoothLine(pts), gr = svgEl("linearGradient", { id: uid + k, x1: 0, x2: 0, y1: 0, y2: 1 });
      for (const [o, a] of [[0, l.fill || .3], [1, 0]]) { const st = svgEl("stop", { offset: o }); st.style.stopColor = l.color; st.style.stopOpacity = a; gr.append(st); }
      defs.append(gr); g.append(svgEl("path", { d: p + "L" + pts[n - 1][0].toFixed(1) + "," + Y(0) + "L" + pts[0][0].toFixed(1) + "," + Y(0) + "Z", fill: "url(#" + uid + k + ")" }));
      for (const c of ["tl-glow", "tl-line"]) { const e = svgEl("path", { class: c, d: p }); e.style.stroke = l.color; g.append(e); }
      const run = svgEl("path", { class: "tl-run", d: p, pathLength: 100 }); if (k) run.style.animationDelay = "-" + k * 3.1 + "s"; g.append(run);
      if (d.mid && n <= 10) for (const q of pts) { const c = svgEl("circle", { class: "tl-dot", cx: q[0], cy: q[1], r: 3.5 }); c.style.fill = l.color; g.append(c); }
    });
    else text(svg, m.l + iw / 2, m.t + ih / 2, d.none || "Nessun traffico in questo periodo.", "middle").setAttribute("class", "c-empty");
    const cur = svgEl("g", { class: "tl-cur", visibility: "hidden" }), cross = svgEl("line", { y1: m.t - 4, y2: Y(0) }), dots = d.lines.map((l) => { const c = svgEl("circle", { class: "tl-dot", r: 4.5 }); c.style.fill = l.color; return c; }); cur.append(cross, ...dots); svg.append(cur);
    let at = -1;
    const move = (ev) => {
      if (!some) return; over = true;
      const r = svg.getBoundingClientRect(), f = ((ev.clientX - r.left) * W / r.width - m.l) / iw, i = Math.max(0, Math.min(n - 1, d.mid ? Math.floor(f * n) : Math.round(f * (n - 1))));
      if (at !== i) {
        at = i; cur.setAttribute("visibility", "visible"); cross.setAttribute("x1", X(i)); cross.setAttribute("x2", X(i)); dots.forEach((c, k) => { c.setAttribute("cx", X(i)); c.setAttribute("cy", Y(shape[k][i])); });
        tip.replaceChildren(el("div", "tip-t", d.span(i)), ...d.lines.map((l) => tipRow(l.color, l.name, d.fmt(l.v[i])))); const more = d.more ? d.more(i) : [];
        if (more.length) tip.append(el("div", "tip-s", "Totale per dispositivo"), ...more.map((x) => tipRow(x.color, x.name, x.text)));
        tip.hidden = false;
      }
      placeTip(box, tip, X(i) / W * box.clientWidth);
    };
    const leave = () => { over = false; at = -1; tip.hidden = true; cur.setAttribute("visibility", "hidden"); if (wait) { const w = wait; wait = null; draw(w); } };
    svg.addEventListener("pointermove", move); svg.addEventListener("pointerdown", move); svg.addEventListener("pointerleave", leave);
    first = false; box.replaceChildren(svg, tip);
  }
  onSize(box, () => width, () => last && !last.height, () => { if (last) { over = false; draw(last); } });
  return { draw, reset() { first = true; over = false; wait = null; } };
}
Lines.n = 0;

/* Rows(contenitore): una riga per dispositivo, accesa quando era collegato. on[i] va da 0 a 1: su 7 e 30 giorni più ore, più luce.
   d = { from, step, count, rows: [{ name, color, on: [...], say(i) }], mid, end, when(t), span(i), none, label } */
function Rows(box) {
  box.classList.add("tl"); const tip = el("div", "tip tl-tip"); tip.hidden = true; let last = null, width = 0, over = false, wait = null;
  function draw(d) {
    last = d; if (over) { wait = d; return; }
    const W = width = Math.max(240, box.clientWidth), H = Math.max(90, box.clientHeight || 220), n = d.count, m = { l: Math.min(150, Math.max(96, W * .24)), r: 12, t: 4, b: 24 }, iw = W - m.l - m.r, ih = H - m.t - m.b, fit = Math.max(2, Math.floor(ih / 21));
    const rows = d.rows.length > fit ? d.rows.slice(0, fit - 1) : d.rows, rest = d.rows.length - rows.length, gap = Math.min(34, ih / Math.max(1, rows.length + (rest ? 1 : 0))), y0 = m.t + (ih - gap * (rows.length + (rest ? 1 : 0))) / 2, X = (i) => m.l + (i + .5) / n * iw;
    const svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, width: W, height: H, role: "img", "aria-label": d.label }), axis = svgEl("g", { class: "tl-axis" }); svg.append(axis);
    const text = (g, x, y, s, a) => { const t = svgEl("text", { x, y, "text-anchor": a || "start" }); t.textContent = s; g.append(t); return t; };
    axis.append(svgEl("line", { class: "tl-grid base", x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b })); timeAxis(axis, text, d, W, H, m, iw, X);
    rows.forEach((r, k) => {
      const y = y0 + gap * (k + .5), t = text(svg, 0, y + 4, r.name); t.setAttribute("class", "tl-name"); const room = Math.floor((m.l - 14) / 7.2); if (r.name.length > room) t.textContent = r.name.slice(0, room - 1) + "…";
      svg.append(svgEl("line", { class: "tl-off", x1: m.l, x2: W - m.r, y1: y, y2: y }));
      for (let i = 0; i < n; i++) {                             // tratti vicini con la stessa luce diventano una linea sola
        const v = r.on[i]; if (!(v > 0)) continue; let e = i; while (!d.mid && e + 1 < n && r.on[e + 1] > 0) e++;
        const a = m.l + i / n * iw + (d.mid ? 3 : 0), b = Math.max(a + 1, m.l + (e + 1) / n * iw - (d.mid ? 3 : 0)), s = svgEl("line", { class: "tl-on", x1: a, x2: b, y1: y, y2: y }); s.style.stroke = r.color; if (d.mid) { const bed = s.cloneNode(); bed.removeAttribute("style"); bed.setAttribute("class", "tl-on bed"); svg.append(bed); s.style.opacity = (.25 + .75 * v).toFixed(2); } svg.append(s);
        if (!d.mid && e === n - 1) { const c = svgEl("circle", { class: "tl-now", cx: b, cy: y, r: 4.5 }); c.style.fill = r.color; svg.append(c); } i = e;
      }
    });
    if (rest) text(svg, 0, y0 + gap * (rows.length + .5) + 4, "e altri " + rest).setAttribute("class", "tl-name rest");
    if (!rows.length) text(svg, W / 2, m.t + ih / 2, d.none, "middle").setAttribute("class", "c-empty");
    const cross = svgEl("line", { class: "tl-cross", y1: m.t, y2: H - m.b, visibility: "hidden" }); svg.append(cross); let at = -1;
    const move = (ev) => {
      if (!rows.length) return; const r = svg.getBoundingClientRect(), i = Math.floor(((ev.clientX - r.left) * W / r.width - m.l) / iw * n); if (i < 0 || i >= n) return leave(); over = true;
      if (at !== i) { at = i; for (const [a, v] of [["x1", X(i)], ["x2", X(i)], ["visibility", "visible"]]) cross.setAttribute(a, v); const on = d.rows.filter((q) => q.on[i] > 0); tip.replaceChildren(el("div", "tip-t", d.span(i)), ...on.map((q) => tipRow(q.color, q.name, q.say ? q.say(i) : ""))); if (!on.length) tip.append(el("div", "tip-s", "Nessuno collegato")); tip.hidden = false; }
      placeTip(box, tip, X(i) / W * box.clientWidth);
    };
    const leave = () => { over = false; at = -1; tip.hidden = true; cross.setAttribute("visibility", "hidden"); if (wait) { const w = wait; wait = null; draw(w); } };
    svg.addEventListener("pointermove", move); svg.addEventListener("pointerdown", move); svg.addEventListener("pointerleave", leave); box.replaceChildren(svg, tip);
  }
  onSize(box, () => width, () => true, () => { if (last) { over = false; draw(last); } });
  return { draw, reset() { over = false; wait = null; } };
}
/* etichette del tempo a passo fisso, quante ne stanno senza toccarsi: giorni sotto il loro punto, oppure ore tonde (le tre, le sei...) */
function timeAxis(g, text, d, W, H, m, iw, X) {
  const n = d.count, lw = String(d.when(d.from)).length * 6.6 + 16, endAt = d.end ? W - m.r - 8 - d.end.length * 6.6 : W, put = (t, x) => { const s = String(d.when(t)), h = s.length * 3.3; if (x - h >= m.l - 8 && x + h < endAt) text(g, x, H - 5, s, "middle"); };
  if (d.mid) { const every = [1, 2, 3, 4, 5, 6, 8, 10, 15].find((k) => k / n * iw >= lw) || n; for (let i = 0; i < n; i += every) put(d.from + i * d.step, X(i)); }
  else {
    const span = n * d.step, every = [1, 2, 3, 4, 6, 8, 12].find((k) => k * 3600 / span * iw >= lw) || 12, c = new Date(d.from * 1000); c.setMinutes(0, 0, 0);
    for (let t = c.getTime() / 1000; t <= d.from + span; t += 3600) if (t >= d.from && new Date(t * 1000).getHours() % every === 0) put(t, m.l + (t - d.from) / span * iw);
  }
  if (d.end) text(g, W - m.r, H - 5, d.end, "end");
}
function tipRow(color, name, val) { const e = el("div", "tip-r"), c = el("i", "lg"); c.style.background = color; e.append(c, el("span", "", name)); if (val) e.append(el("b", "", val)); return e; }
function placeTip(box, tip, px) { const tw = tip.offsetWidth, W = box.clientWidth; tip.style.left = Math.max(4, px + 16 + tw > W ? px - tw - 16 : px + 16) + "px"; tip.style.top = "4px"; }
function onSize(box, width, fluid, run) { if (window.ResizeObserver) new ResizeObserver(() => { const s = box.querySelector("svg"); if (s && box.clientWidth && (Math.abs(box.clientWidth - width()) > 2 || (fluid() && Math.abs(box.clientHeight - s.clientHeight) > 3))) run(); }).observe(box); }

/* la curva delle 24 ore da /api/lanes: punti di mezz'ora allineati all'orologio, da 288 misure ogni 5 minuti */
function laneBins(lanes, minutes) {
  const k = (minutes || 30) * 60 / lanes.step, n = Math.round(288 / k), end = lanes.end;
  return { n, step: k * lanes.step, from: end - n * k * lanes.step, sum: (a) => Array.from({ length: n }, (_, i) => { let s = 0; for (let j = 0; j < k; j++) s += (a[i * k + j] || 0) * lanes.step / 8; return s; }),
    top: (a) => Array.from({ length: n }, (_, i) => { let s = 0; for (let j = 0; j < k; j++) s = Math.max(s, a[i * k + j] || 0); return s; }) };
}
const DAY_WHEN = (t) => new Date(t * 1000).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
