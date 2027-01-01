"use strict";
/* Grafico del traffico riutilizzabile (SVG, nessuna libreria).
   TrafficChart({ wrap, svg, tip, note, legend, lines: [{key, cls, label}] })
   Dati: { live:{step,end,<key>:[..]}, h1:{...}, h24:{...} } con eventuali peak_<key> e online. */
function TrafficChart(o) {
  let lines = o.lines, range = o.range || "live", data = null, hoverI = null;
  const fmt = o.fmt || fmtBps, minMax = o.minMax || 0;
  const note = el("span", "legend-note");

  function niceMax(v) {
    if (v <= 0) return 1000;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const f = v / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }
  function pointTime(s, n, i) {
    return range === "live" ? s.end - (n - 1 - i) * s.step : s.end - (n - i) * s.step;
  }
  /* curva morbida che passa per tutti i punti e non va mai oltre i valori misurati (cubica monotona) */
  function smooth(p) {
    const n = p.length; let d = "M" + p[0][0].toFixed(1) + " " + p[0][1].toFixed(1);
    const k = [], m = []; for (let i = 0; i < n - 1; i++) k.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0] || 1));
    for (let i = 0; i < n; i++) m.push(i === 0 ? k[0] || 0 : i === n - 1 ? k[n - 2] : k[i - 1] * k[i] <= 0 ? 0 : 2 * k[i - 1] * k[i] / (k[i - 1] + k[i]));
    for (let i = 0; i < n - 1; i++) { const h = (p[i + 1][0] - p[i][0]) / 3; d += "C" + [p[i][0] + h, p[i][1] + m[i] * h, p[i + 1][0] - h, p[i + 1][1] - m[i + 1] * h, p[i + 1][0], p[i + 1][1]].map((v) => v.toFixed(1)).join(" "); }
    return d;
  }
  function segments(vals, x, y) {
    let line = "", area = "", run = [];
    const singles = [];
    const flush = () => {
      if (run.length === 1) singles.push(run[0]);
      if (run.length) {
        const d = smooth(run);
        line += d + " ";
        if (run.length > 1) area += d + " L" + run[run.length - 1][0].toFixed(1) + " " + y(0).toFixed(1) + " L" + run[0][0].toFixed(1) + " " + y(0).toFixed(1) + " Z ";
      }
      run = [];
    };
    vals.forEach((v, i) => { if (v === null || v === undefined) flush(); else run.push([x(i), y(v)]); });
    flush();
    return { line, area, singles };
  }

  /* solo per il disegno: ogni punto pesa anche i vicini, così la curva scorre invece di saltare. Passando sopra si leggono i valori veri. */
  const SOFT = { live: 5, h1: 1, h24: 2 };
  function soften(vals) {
    const k = SOFT[range] || 0;
    return vals.map((v, i) => {
      if (v === null || v === undefined) return v;
      let s = 0, n = 0; for (let j = -k; j <= k; j++) { const q = vals[i + j], w = k + 1 - Math.abs(j); if (q !== null && q !== undefined) { s += q * w; n += w; } }
      return s / n;
    });
  }

  function renderLegend() {
    if (!o.legend) return;
    o.legend.replaceChildren();
    for (const l of lines) {
      const s = el("span");
      s.append(el("i", "lg " + l.cls), document.createTextNode(l.label));
      o.legend.append(s);
    }
    o.legend.append(note);
  }

  function draw() {
    const wrap = o.wrap, svg = o.svg;
    const W = Math.max(280, wrap.clientWidth), H = W < 520 ? 220 : 270;
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("width", W); svg.setAttribute("height", H);
    svg.replaceChildren();
    if (!data || !data[range]) return;
    const s = data[range];
    const n = s[lines[0].key].length;
    const L = W < 520 ? 52 : 64, R = 14, T = 12, B = 28;
    const pw = W - L - R, ph = H - T - B;
    const all = [];
    for (const l of lines) for (const v of s[l.key]) if (v !== null && v !== undefined) all.push(v);
    const yMax = niceMax(Math.max(minMax, ...lines.flatMap((l) => soften(s[l.key]).filter((v) => v !== null && v !== undefined))) * 1.12);
    const x = (i) => L + (n > 1 ? (i * pw) / (n - 1) : pw / 2);
    // il traffico ha pochi picchi alti e molto fondo: scala a radice, così anche il fondo si vede (le quote scritte sono quelle vere)
    const root = !o.fmt, y = (v) => T + ph - (root ? Math.sqrt(v / yMax) : v / yMax) * ph;

    const defs = svgEl("defs", {});
    for (const l of lines) {
      const g = svgEl("linearGradient", { id: "cg" + l.cls, x1: 0, y1: 0, x2: 0, y2: 1 });
      g.append(svgEl("stop", { offset: "0%", "stop-color": l.cls === "d" ? "var(--down)" : "var(--up)", "stop-opacity": ".42" }),
               svgEl("stop", { offset: "100%", "stop-color": l.cls === "d" ? "var(--down)" : "var(--up)", "stop-opacity": ".03" }));
      defs.append(g);
    }
    svg.append(defs);

    for (let i = 0; i <= 4; i++) {
      const v = yMax * (root ? (i / 4) ** 2 : i / 4), yy = y(v);
      svg.append(svgEl("line", { class: "c-grid" + (i === 0 ? " base" : ""), x1: L, x2: W - R, y1: yy, y2: yy }));
      const t = svgEl("text", { class: "c-axis", x: L - 8, y: yy + 4, "text-anchor": "end" });
      t.textContent = i === 0 ? "0" : fmt(v).replace(/,0(?=\s|\u00a0|\u202f|$)/, "");
      svg.append(t);
    }
    const ticks = W < 520 ? 3 : 5;
    for (let k = 0; k < ticks; k++) {
      const i = Math.round((k * (n - 1)) / (ticks - 1));
      const t = svgEl("text", { class: "c-axis", x: x(i), y: H - 8, "text-anchor": k === 0 ? "start" : k === ticks - 1 ? "end" : "middle" });
      if (range === "live") { const ago = s.end - pointTime(s, n, i); t.textContent = k === ticks - 1 && ago < 4 ? "ora" : ago < 90 ? "-" + Math.round(ago) + " s" : "-" + Math.round(ago / 60) + " min"; }
      else t.textContent = fmtClock(pointTime(s, n, i));
      svg.append(t);
    }

    const zeroMsg = o.zeroMsg === undefined ? "Nessun traffico in questo periodo" : o.zeroMsg;
    if (!all.length || (Math.max(...all) === 0 && zeroMsg !== null) || (range !== "live" && all.length < 4)) {
      const t = svgEl("text", { class: "c-empty", x: L + pw / 2, y: T + ph / 2 - 8, "text-anchor": "middle" });
      t.textContent = !all.length ? "Ancora nessun dato in questo periodo"
        : Math.max(...all) === 0 ? zeroMsg
        : "Raccolta dati in corso: il grafico si riempie con il passare del tempo";
      svg.append(t);
    }

    const soft = {}; for (const l of lines) soft[l.key] = soften(s[l.key]);
    const segs = lines.map((l) => segments(soft[l.key], x, y));
    lines.forEach((l, i) => svg.append(svgEl("path", { d: segs[i].area, fill: "url(#cg" + l.cls + ")" })));
    lines.forEach((l, i) => svg.append(svgEl("path", { d: segs[i].line, class: "c-line " + l.cls })));
    lines.forEach((l, i) => { for (const p of segs[i].singles) svg.append(svgEl("circle", { class: "c-dot " + l.cls, cx: p[0], cy: p[1], r: 3.5 })); });

    const cur = svgEl("g", { class: "c-cursor" });
    svg.append(cur);
    const showCursor = (i) => {
      cur.replaceChildren();
      const tip = o.tip;
      if (i === null || i < 0 || i >= n) { tip.hidden = true; return; }
      const xx = x(i);
      cur.append(svgEl("line", { x1: xx, x2: xx, y1: T, y2: T + ph }));
      for (const l of lines) {
        const v = s[l.key][i];
        if (v !== null && v !== undefined) cur.append(svgEl("circle", { class: "c-dot " + l.cls, cx: xx, cy: y(soft[l.key][i]), r: 4 }));
      }
      tip.replaceChildren();
      const t = pointTime(s, n, i);
      tip.append(el("div", "tip-t", range === "live" ? fmtClock(t, true) : range === "h24" ? fmtDate(t) : fmtClock(t)));
      for (const l of lines) {
        const v = s[l.key][i], pk = s["peak_" + l.key] && s["peak_" + l.key][i];
        const r = el("div", "tip-r");
        r.append(el("i", "lg " + l.cls), el("span", "", l.label), el("b", "", v === null || v === undefined ? "—" : fmt(v)));
        if (pk !== null && pk !== undefined && range !== "live") r.append(el("small", "", "picco " + fmt(pk)));
        tip.append(r);
      }
      if (range !== "live" && s.online && s.online[i] !== null && s.online[i] !== undefined)
        tip.append(el("div", "tip-s", "Online " + Math.round(s.online[i] * 100) + "% del tempo"));
      tip.hidden = false;
      const tw = tip.offsetWidth;
      tip.style.left = Math.max(4, Math.min(W - tw - 4, xx + 14 > W - tw ? xx - tw - 14 : xx + 14)) + "px";
      tip.style.top = (T + 6) + "px";
    };
    showCursor(hoverI);

    const hit = svgEl("rect", { x: L, y: T, width: pw, height: ph, fill: "transparent" });
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      hoverI = Math.max(0, Math.min(n - 1, Math.round(((ev.clientX - r.left - L) / pw) * (n - 1))));
      showCursor(hoverI);
    };
    hit.addEventListener("pointermove", move);
    hit.addEventListener("pointerdown", move);
    hit.addEventListener("pointerleave", () => { hoverI = null; showCursor(null); });
    svg.append(hit);

    note.textContent = o.note ? o.note(range) : range === "live" ? "campione ogni " + Math.round(s.step) + " s"
      : range === "h1" ? "media al minuto, scala compressa" : "media ogni 10 min, scala compressa";
  }

  renderLegend();
  if (window.ResizeObserver) new ResizeObserver(draw).observe(o.wrap);
  return {
    setData(d) { data = d; draw(); },
    setRange(r) { range = r; hoverI = null; draw(); },
    setLines(l) { lines = l; renderLegend(); draw(); },
  };
}

/* Prove di velocità di un dispositivo, una dopo l'altra: due curve morbide, e passando sopra i valori esatti di quella prova. */
function SpeedChart(box) {
  const wrap = el("div", "chart sp-chart"), svg = svgEl("svg", { role: "img", "aria-label": "Prove di velocità nel tempo" }), tip = el("div", "tip"), lg = el("div", "legend"); tip.hidden = true;
  for (const [c, t] of [["d", "Scaricamento"], ["u", "Caricamento"]]) { const s = el("span"); s.append(el("i", "lg " + c), document.createTextNode(t)); lg.append(s); }
  lg.append(el("span", "legend-note", "Mb/s, una prova per punto")); wrap.append(svg, tip); box.append(lg, wrap);
  const it = (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(1)).replace(".", ",");
  let rows = [], X = null;
  function draw() {
    const W = wrap.clientWidth; if (!W || rows.length < 2) return;
    const H = 210, L = 44, R = 16, T = 14, B = 28, n = rows.length, top = Math.max(1, ...rows.map((r) => Math.max(r.down, r.up) / 1e6)) * 1.15, x = (i) => L + i * (W - L - R) / (n - 1), y = (v) => H - B - v / top * (H - T - B);
    X = { x, W, y }; svg.setAttribute("viewBox", "0 0 " + W + " " + H); svg.setAttribute("width", W); svg.setAttribute("height", H); svg.replaceChildren();
    const defs = svgEl("defs", {}); svg.append(defs);
    for (let i = 0; i <= 3; i++) { const v = top * i / 3, t = svgEl("text", { class: "c-axis", x: L - 8, y: y(v) + 4, "text-anchor": "end" }); t.textContent = i ? String(Math.round(v)) : "0"; svg.append(svgEl("line", { class: "c-grid" + (i ? "" : " base"), x1: L, x2: W - R, y1: y(v), y2: y(v) }), t); }
    for (const [i, a] of [[0, "start"], [n - 1, "end"]]) { const t = svgEl("text", { class: "c-axis", x: x(i), y: H - 8, "text-anchor": a }); t.textContent = fmtDate(rows[i].t); svg.append(t); }
    for (const [k, c] of [["down", "d"], ["up", "u"]]) {
      const g = svgEl("linearGradient", { id: "sg" + c, x1: 0, y1: 0, x2: 0, y2: 1 }), col = c === "d" ? "var(--down)" : "var(--up)"; g.append(svgEl("stop", { offset: "0%", "stop-color": col, "stop-opacity": ".38" }), svgEl("stop", { offset: "100%", "stop-color": col, "stop-opacity": ".02" })); defs.append(g);
      let d = "M" + x(0).toFixed(1) + " " + y(rows[0][k] / 1e6).toFixed(1); for (let i = 1; i < n; i++) { const m = ((x(i - 1) + x(i)) / 2).toFixed(1), a = y(rows[i - 1][k] / 1e6).toFixed(1), b = y(rows[i][k] / 1e6).toFixed(1); d += "C" + m + " " + a + " " + m + " " + b + " " + x(i).toFixed(1) + " " + b; }
      svg.append(svgEl("path", { d: d + "L" + x(n - 1).toFixed(1) + " " + y(0) + "L" + x(0).toFixed(1) + " " + y(0) + "Z", fill: "url(#sg" + c + ")" }), svgEl("path", { d, class: "c-line " + c }));
      rows.forEach((r, i) => svg.append(svgEl("circle", { class: "c-dot " + c, cx: x(i), cy: y(r[k] / 1e6), r: n > 30 ? 2 : 3.5 })));
    }
  }
  wrap.addEventListener("pointermove", (ev) => {
    if (!X || rows.length < 2) return; const b = wrap.getBoundingClientRect(), i = Math.max(0, Math.min(rows.length - 1, Math.round((ev.clientX - b.left - 44) / ((X.W - 60) / (rows.length - 1))))), r = rows[i];
    const line = (c, t, v) => { const e = el("div", "tip-r"); e.append(el("i", "lg " + c), el("span", "", t), el("b", "", it(v / 1e6) + " Mb/s")); return e; };
    tip.replaceChildren(el("div", "tip-t", fmtDate(r.t)), line("d", "Scaricamento", r.down), line("u", "Caricamento", r.up), el("div", "tip-s", "ritardo " + Math.round(r.ping) + " ms" + (r.net ? ", " + r.net : ""))); tip.hidden = false;
    const w = tip.offsetWidth, x = X.x(i); tip.style.left = Math.max(4, x + 14 + w > X.W ? x - w - 14 : x + 14) + "px"; tip.style.top = "8px";
  });
  wrap.addEventListener("pointerleave", () => { tip.hidden = true; });
  if (window.ResizeObserver) new ResizeObserver(draw).observe(wrap);
  return { draw(r) { rows = r; draw(); } };
}
