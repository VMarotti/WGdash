"use strict";
/* ---------- corsie: 24 ore per dispositivo ----------
   Download sopra la linea, upload sotto, un punto ogni 5 minuti. L'altezza segue una scala logaritmica che arriva al picco di
   quel dispositivo e una media sui punti vicini: il traffico di fondo si vede come un'onda, non come una riga piatta. */
const N = 288, FW = 1000, FH = 64, MID = 40;                  // punti e riquadro del disegno
const KERNEL = [.06, .12, .2, .24, .2, .12, .06];
const peakOf = (l) => { let m = 0; for (let k = 0; k < N; k++) m = Math.max(m, l.down[k] || 0, l.up[k] || 0); return m; };
function waves(l) {
  const top = Math.log1p(Math.max(peakOf(l), 30000) / 1500), h = (v) => Math.log1p((v || 0) / 1500) / top;
  const smooth = (a) => a.map((_, i) => KERNEL.reduce((s, w, k) => s + w * h(a[Math.max(0, Math.min(N - 1, i + k - 3))]), 0));
  const runs = []; let r = null;                               // tratti in cui era collegato
  for (let i = 0; i <= N; i++) { const on = i < N && l.on[i] > 0; if (on && !r) r = [i, i]; else if (on) r[1] = i; else if (r) { runs.push(r); r = null; } }
  const x = (i) => (i + .5) / N * FW, dn = smooth(l.down), up = smooth(l.up), Y = { d: (v) => MID - 1.5 - v * (MID - 5), u: (v) => MID + 1.5 + v * (FH - MID - 4) };
  const line = (a, y) => runs.map(([s, e]) => {
    const pts = []; for (let i = s; i <= e; i++) pts.push([x(i), y(a[i])]);
    if (s === e) pts.push([x(s) + 2, pts[0][1]]);
    let d = "M" + pts[0][0].toFixed(1) + " " + pts[0][1].toFixed(1);
    for (let i = 1; i < pts.length - 1; i++) d += "Q" + pts[i][0].toFixed(1) + " " + pts[i][1].toFixed(1) + " " + ((pts[i][0] + pts[i + 1][0]) / 2).toFixed(1) + " " + ((pts[i][1] + pts[i + 1][1]) / 2).toFixed(1);
    const z = pts[pts.length - 1]; return { d: d + "L" + z[0].toFixed(1) + " " + z[1].toFixed(1), a: pts[0][0], b: z[0] };
  });
  const D = line(dn, Y.d), U = line(up, Y.u), join = (L) => L.map((q) => q.d).join(""), area = (L) => L.map((q) => q.d + "L" + q.b.toFixed(1) + " " + MID + "L" + q.a.toFixed(1) + " " + MID + "Z").join("");
  return { dl: join(D), da: area(D), ul: join(U), ua: area(U), on: runs.map(([s, e]) => "M" + (s / N * FW).toFixed(1) + " " + MID + "H" + ((e + 1) / N * FW).toFixed(1)).join(""), last: runs.length && runs[runs.length - 1][1] >= N - 2 ? D[D.length - 1].d : "", dn, up, Y };
}

/* Le 24 ore di tutti i dispositivi: una lettura al minuto, condivisa da elenco, Panoramica e pannello di lato. */
const lanes = { data: null, t: 0, busy: false, on: [] };
async function loadLanes() {
  if (lanes.busy) return;
  lanes.busy = true;
  try { lanes.data = await api("/api/lanes", POLL_WAIT); lanes.t = Date.now(); for (const f of lanes.on) f(lanes.data); } catch (e) { lanes.t = Date.now() - 57000; /* riprova tra tre secondi */ }
  lanes.busy = false;
}
/* ogni minuto, e prima se compare un dispositivo nuovo */
function lanesTick(list) { const age = Date.now() - lanes.t; if (age > 60000 || (age > 15000 && lanes.data && list.some((p) => !lanes.data.peers[p.id]))) loadLanes(); }
const daySeconds = (l) => l.on.reduce((a, b) => a + (b || 0), 0) / 100 * lanes.data.step;

/* la linea piccola di una riga dell'elenco: verde dove era collegato, download sopra e upload sotto */
function LaneLine() {
  const box = el("span", "flow mini"), svg = svgEl("svg", { viewBox: "0 0 " + FW + " " + FH, preserveAspectRatio: "none", "aria-hidden": "true" }), P = {}; let sig = 0;
  for (const [k, c] of [["off", "f-off"], ["from", "f-da"], ["ua", "f-ua"], ["on", "f-on"], ["ul", "f-ul"], ["dl", "f-dl"], ["run", "f-run"]]) { P[k] = svgEl("path", { class: c }); svg.append(P[k]); }
  P.off.setAttribute("d", "M0 " + MID + "H" + FW); P.run.setAttribute("pathLength", 100); box.append(svg);
  return { box, show(p) {
    const l = lanes.data && lanes.data.peers[p.id], now = l ? lanes.t : 0; if (now === sig) return; sig = now;
    if (!l) return;
    const w = waves(l); for (const [k, d] of [["from", w.da], ["ua", w.ua], ["dl", w.dl], ["ul", w.ul], ["on", w.on], ["run", w.last]]) P[k].setAttribute("d", d);
    const s = daySeconds(l), top = peakOf(l); box.title = s ? ("Connected for " + (fmtDuration(s)) + " in the last 24 hours, peak " + (fmtBps(top))) : "Never connected in the last 24 hours";
  } };
}
