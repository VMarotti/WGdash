"use strict";
/* Orbita: il server al centro e i dispositivi intorno, su un piano visto in prospettiva.
   Distanza = latenza misurata; impulsi sul cavo = traffico di adesso (più larghi = più veloce). Le immagini sono in /img. */
function Orbit(box, moreText) {
  const svg = svgEl("svg", { class: "orbit-svg", role: "group" });
  box.append(svg);
  const maxNodes = () => (box.clientWidth < 640 ? 6 : 12);                                        // oltre, il disegno non si legge: gli altri restano nell'elenco
  let W = 0, H = 0, sig = "", nodes = new Map(), last = null;
  // 20 ms, 50 ms e 100 ms cadono a distanze regolari; chi è scollegato sta sul bordo
  const dist = (ms) => Math.max(.5, Math.min(.95, .5 + .12 * Math.log2(Math.max(ms, 10) / 10)));
  const RINGS = [20, 50, 100];

  function geometry() {
    W = box.clientWidth || 900;
    const small = W < 640;
    H = box.dataset.fit || document.body.classList.contains("wall") ? Math.max(300, box.clientHeight) : small ? 400 : Math.max(430, Math.min(610, W * .5));
    return { small, cx: W / 2, cy: H * (small ? .47 : .53), rx: (W / 2 - (small ? 44 : 80)) / 1.1, ry: H * (small ? .33 : .325) };
  }
  function pick(peers) {
    const rank = { online: 0, recent: 1, offline: 2, suspended: 3 };
    const sorted = peers.slice().sort((a, b) => (rank[a.status] - rank[b.status]) || ((b.down_bps + b.up_bps) - (a.down_bps + a.up_bps)) || (a.name < b.name ? -1 : 1));
    // se non ci stanno tutti: prima i collegati; la scelta resta stabile per nome, non balla con il traffico
    const on = sorted.filter((p) => p.status === "online");
    const MAX = maxNodes(), keep = peers.length <= MAX ? sorted : on.length >= MAX ? on.sort((a, b) => (a.name < b.name ? -1 : 1)).slice(0, MAX) : sorted.slice(0, MAX);
    return keep.sort((a, b) => (a.id < b.id ? -1 : 1));
  }
  const step = (p) => p.status !== "online" ? "out" : p.q && p.q.rtt !== null ? Math.round(Math.log2(Math.max(p.q.rtt, 10)) * 3) : "?";

  function build(list) {
    const g = geometry(), n = list.length, before = new Map([...nodes].map(([id, it]) => [id, it.p ? it.p.status : ""]));
    svg.setAttribute("viewBox", "0 0 " + W + " " + H.toFixed(0)); svg.setAttribute("height", H.toFixed(0)); svg.setAttribute("width", W);
    svg.replaceChildren(); nodes = new Map();
    const defs = svgEl("defs", {}), pool = svgEl("radialGradient", { id: "pool" });
    pool.append(svgEl("stop", { offset: "0", class: "pool-a" }), svgEl("stop", { offset: "1", class: "pool-b" }));
    defs.append(pool); svg.append(defs);
    svg.append(svgEl("ellipse", { cx: g.cx, cy: g.cy, rx: g.rx * 1.2, ry: g.ry * 1.35, fill: "url(#pool)" }));
    for (const ms of RINGS) svg.append(svgEl("ellipse", { class: "ring", cx: g.cx, cy: g.cy, rx: g.rx * dist(ms), ry: g.ry * dist(ms) }));
    const cables = svgEl("g", {}), objs = svgEl("g", {}), tags = svgEl("g", {});
    svg.append(cables, objs, tags);
    const base = (g.small ? 76 : Math.min(150, W * .125)) * (n > 10 ? .7 : n > 8 ? .85 : 1);
    const items = [];
    list.forEach((p, i) => {
      // un arco di 300 gradi: dietro il server non si mette nessuno
      const k = p.status !== "online" ? 1.1 : p.q && p.q.rtt !== null ? dist(p.q.rtt) : .75;
      items.push({ p, k: g.small ? Math.max(k, .82) : k, a: (-52 + (i + .5) * 284 / n) * Math.PI / 180 });
    });
    const place = (it) => {
      it.x = g.cx + g.rx * it.k * Math.cos(it.a); it.y = g.cy + g.ry * it.k * Math.sin(it.a);
      it.size = base * (.86 + .28 * (it.y - (g.cy - g.ry)) / (2 * g.ry));   // più vicino a chi guarda = più grande
    };
    items.forEach(place);
    // se due si coprono si spostano lungo il loro cerchio: la distanza dal server resta quella della latenza
    const LO = -58 * Math.PI / 180, HI = 238 * Math.PI / 180;
    for (let round = 0; round < 240; round++) {
      let moved = false;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const A = items[i], B = items[j];
        if (Math.abs(A.x - B.x) >= base * (g.small ? 1.05 : .86) || Math.abs(A.y - B.y) >= base * .6 + 46) continue;
        const s = A.a <= B.a ? 1 : -1;
        A.a = Math.max(LO, Math.min(HI, A.a - s * .02)); B.a = Math.max(LO, Math.min(HI, B.a + s * .02));
        place(A); place(B); moved = true;
      }
      if (!moved) break;
    }
    const srv = g.small ? 124 : Math.min(270, W * .24);
    items.push({ server: true, x: g.cx, y: g.cy, size: srv });
    items.sort((a, b) => a.y - b.y);
    for (const it of items) {
      if (it.server) { objs.append(svgEl("image", { href: imageOf("server"), x: it.x - srv / 2, y: it.y - srv * .8, width: srv, height: srv })); continue; }
      const { p, x, y, size } = it;
      if (p.status === "online") {
        // il cavo parte dalla base del server e si appoggia sul piano con una leggera curva
        const dx = x - g.cx, dy = y - g.cy, bend = dx > 0 ? 1 : -1;
        const path = "M" + (g.cx + dx * .16).toFixed(1) + " " + (g.cy + dy * .16 + 6).toFixed(1) + " Q" + (g.cx + dx * .55 - dy * .16 * bend).toFixed(1) + " " + (g.cy + dy * .55 + Math.abs(dx) * .09 + 8).toFixed(1) + " " + x.toFixed(1) + " " + y.toFixed(1);
        const was = before.get(p.id);
        it.wire = makeCable(cables, was && was !== "online" ? was : "online"); it.wire.path(path);
        if (was && was !== "online") setTimeout(() => it.wire.g.setAttribute("class", "wire online"), 60);
      }
      it.obj = makeObject(p, before.get(p.id)); it.obj.place(x, y, size); it.obj.show(Object.assign({}, p, { status: before.get(p.id) || p.status }));
      setTimeout(() => it.obj.show(it.p || p), 60);
      const link = it.obj.link;
      const mk = (cls, dy) => svgEl("text", { class: cls, x, y: y + size * .22 + dy, "text-anchor": x < 70 ? "start" : x > W - 70 ? "end" : "middle" });
      it.t1 = mk("orb-name", 0); it.t2 = mk("orb-sub", g.small ? 14 : 17);
      if (x < 70) { it.t1.setAttribute("x", 4); it.t2.setAttribute("x", 4); }
      if (x > W - 70) { it.t1.setAttribute("x", W - 4); it.t2.setAttribute("x", W - 4); }
      const cap = svgEl("g", { class: "orb-cap " + p.status }); cap.append(it.t1, it.t2); tags.append(cap);
      it.cap = cap; objs.append(link); nodes.set(p.id, it);
    }
    // la scritta di ogni anello va nel punto più libero, lontano da dispositivi, nomi e server
    const busy = items.map((it) => it.server ? [it.x - srv * .36, it.y - srv * .8, it.x + srv * .36, it.y + srv * .2]
      : [it.x - Math.max(it.size / 2, 74), it.y - it.size * .78, it.x + Math.max(it.size / 2, 74), it.y + it.size * .22 + 24]);
    if (!g.small) for (const ms of RINGS) {
      let best = null;
      for (let deg = 90; deg < 450; deg += 6) {
        const a = deg * Math.PI / 180, x = g.cx + g.rx * dist(ms) * Math.cos(a), y = g.cy + g.ry * dist(ms) * Math.sin(a);
        const room = Math.min(40, ...busy.map((b) => Math.max(b[0] - x - 22, x - 22 - b[2], b[1] - y - 8, y - 8 - b[3])));
        if (!best || room > best.room + .5) best = { room, x, y };
      }
      if (best.room < 0) continue;
      const t = svgEl("text", { class: "ring-t", x: best.x, y: best.y + 4, "text-anchor": "middle" });
      t.textContent = ms + " ms"; svg.insertBefore(t, cables); busy.push([best.x - 22, best.y - 8, best.x + 22, best.y + 8]);
    }
  }
  function update(peers, losing) {
    last = [peers, losing];
    if (!box.clientWidth) return;
    const list = pick(peers), s = JSON.stringify([box.clientWidth, box.clientHeight * (box.dataset.fit || document.body.classList.contains("wall") ? 1 : 0), list.map((p) => [p.id, p.status, step(p)])]);
    if (s !== sig) { sig = s; build(list); }
    svg.setAttribute("aria-label", ("" + (peers.filter((p) => p.status === "online").length) + " devices connected to the server"));
    for (const p of list) {
      const it = nodes.get(p.id); if (!it) continue;
      const bad = losing(p), max = W < 640 ? 14 : 22;
      if (it.p) it.obj.show(p);
      it.p = p;
      it.t1.textContent = p.name.length > max ? p.name.slice(0, max - 1) + "…" : p.name;
      it.t2.textContent = bad ? ("losing " + (String(p.q.loss)) + "%")
        : p.status !== "online" ? STATUS_LABEL[p.status].toLowerCase() : p.q && p.q.rtt !== null ? Math.round(p.q.rtt) + " ms" : "connected";
      it.cap.classList.toggle("bad", !!bad);
      const lab = orbLabel(p, it.t2.textContent); if (it.lab !== lab) { it.lab = lab; it.obj.link.setAttribute("aria-label", lab); }
      if (it.wire) { it.wire.traffic(p.down_bps, p.up_bps); it.wire.g.classList.toggle("bad", !!bad); }
    }
    const rest = peers.length - list.length;
    moreText.textContent = rest > 0 ? ("You see " + (list.length) + " of them here, " + (rest === 1 ? "the other one is" : ("the other " + (rest) + " are")) + " in the list.") : "";
  }
  if (window.ResizeObserver) new ResizeObserver(() => { if (last) update(last[0], last[1]); }).observe(box);
  return { update };
}
