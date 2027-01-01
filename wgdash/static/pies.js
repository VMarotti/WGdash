"use strict";
/* Grafici a torta: i sei della Panoramica (Pies) e quelli singoli di Dispositivi, Mappa, Statistiche e scheda del dispositivo
   (Pie dentro un riquadro che c'è già). */

/* ---------- torte ----------
   Le prime 5 voci e «Altri». Il colore appartiene alla voce, non alla sua posizione: resta lo stesso cambiando periodo, e le fette
   si allungano e si spostano da dove erano. */
const PIE_TOP = 5, PIE_SLOTS = 8;
const calmPies = matchMedia("(prefers-reduced-motion: reduce)");
function Pie(title, hint, inside) {
  const box = inside ? el("div", "pie inside") : el("section", "panel pie"), head = el("div", "pie-head"), body = el("div", "pie-body"), ring = el("div", "pie-ring");
  const svg = svgEl("svg", { viewBox: "0 0 200 200", role: "img" }), mid = el("div", "pie-mid"), big = el("b", "num"), small = el("small"), list = el("ul", "pie-list");
  head.append(el("h3", "", title), el("span", "pie-hint", hint || "")); mid.append(big, small); ring.append(svg, mid); body.append(ring, list); if (inside) box.append(body); else box.append(head, body);
  svg.append(svgEl("circle", { class: "pie-tick", cx: 100, cy: 100, r: 96 }), svgEl("circle", { class: "pie-base", cx: 100, cy: 100, r: 74 }));
  const g = svgEl("g", { class: "pie-arcs", transform: "rotate(-90 100 100)" });
  /* luce e ombra sopra le fette: è questo che le fa sembrare un anello vero e non una striscia piatta */
  const id = "pg" + (++Pie.n), defs = svgEl("defs", {}), rg = svgEl("radialGradient", { id, gradientUnits: "userSpaceOnUse", cx: 100, cy: 100, r: 88 });
  for (const [o, c, a] of [[.69, "#000", .34], [.755, "#000", .04], [.83, "#fff", .3], [.9, "#fff", .06], [1, "#000", .26]]) rg.append(svgEl("stop", { offset: o, "stop-color": c, "stop-opacity": a }));
  defs.append(rg); svg.append(defs, g, svgEl("circle", { class: "pie-shine", cx: 100, cy: 100, r: 74, stroke: "url(#" + id + ")" }));
  const slot = new Map(); let sig = "", total = 0, fmt = fmtBytes, rest = "", arcs = [], drawn = new Map();
  const slotOf = (k0) => {
    if (!slot.has(k0)) { const used = new Set(slot.values()); let k = 0; while (used.has(k) && k < PIE_SLOTS) k++; slot.set(k0, k < PIE_SLOTS ? k : slot.size % PIE_SLOTS); }
    return slot.get(k0);
  };
  const focus = (i) => {
    box.classList.toggle("focus", i !== null);
    arcs.forEach((a, k) => { a.c.classList.toggle("at", k === i); a.li.classList.toggle("at", k === i); });
    big.textContent = i === null ? fmt(total) : Math.round(arcs[i].v / total * 100) + " %"; big.classList.toggle("long", big.textContent.length > 7); small.textContent = i === null ? rest : arcs[i].name;
  };
  return { box, slot: slotOf, setHint(t) { const h = head.lastChild; if (h.textContent !== t) h.textContent = t; },
    /* items: [{id, name, v, href, cls, img}] ; cls = colore fisso (download e upload), img = figura accanto al nome.
       o.total: il totale vero quando le voci non lo coprono tutto; quello che manca diventa la fetta o.rest */
    draw(items, o) {
      fmt = o.fmt || fmtBytes; rest = o.label;
      const all = items.filter((x) => x.v > 0); if (!o.keepOrder) all.sort((a, b) => b.v - a.v);
      const show = all.length > PIE_TOP + 1 ? all.slice(0, PIE_TOP) : all.slice(), other = all.slice(show.length), sum = all.reduce((s, x) => s + x.v, 0);
      const more = o.total > sum * 1.002 ? o.total - sum : 0;
      if (other.length || more) show.push({ id: "", name: other.length && !more ? "Altri " + other.length : o.rest || "Altro", v: other.reduce((s, x) => s + x.v, 0) + more, cls: "rest" });
      total = show.reduce((s, x) => s + x.v, 0);
      const now = JSON.stringify([show, rest]); if (now === sig) return; sig = now;
      box.classList.toggle("none", !total);
      if (!total) { g.replaceChildren(); drawn = new Map(); list.replaceChildren(el("li", "pie-none", o.empty)); arcs = []; big.textContent = "0"; small.textContent = rest; svg.setAttribute("aria-label", title + ": " + o.empty); return; }
      // giro lungo 1000; tra una fetta e l'altra resta uno spazio, e nessuna fetta diventa invisibile
      const gap = show.length > 1 ? 5 : 0, min = 6, raw = show.map((x) => Math.max(min, x.v / total * 1000)), k = 1000 / raw.reduce((a, b) => a + b, 0), was = drawn, late = []; let at = 0;
      drawn = new Map();
      arcs = show.map((x, i) => {
        const len = raw[i] * k, cls = x.cls || "s" + (slotOf(x.id) + 1), key = cls + "|" + x.id, from = was.get(key), c = from || svgEl("circle", { cx: 100, cy: 100, r: 74, pathLength: 1000 });
        const to = Math.max(1, len - gap) + " 1000", off = String(-(at + gap / 2));
        c.setAttribute("class", "pie-arc " + cls); drawn.set(key, c); was.delete(key);
        if (from || calmPies.matches) { c.style.strokeDasharray = to; c.style.strokeDashoffset = off; }
        else { c.style.strokeDashoffset = off; c.style.strokeDasharray = "0 1000"; late.push(() => { c.style.strokeDasharray = to; }); }
        at += len;
        const li = el("li", x.img ? "pic" : ""), nm = x.href ? el("a", "pie-name", x.name) : el("span", "pie-name", x.name); if (x.href) nm.href = x.href; nm.title = x.name;
        const share = x.v / total * 100;
        if (x.img) { const im = el("img", "pie-img"); im.src = x.img; im.alt = ""; im.width = im.height = 34; li.append(im); }
        li.append(el("i", "pie-key " + cls), nm, el("span", "pie-val num", fmt(x.v)), el("b", "num", (share > 0 && share < 1 ? "<1" : Math.round(share)) + " %"));
        c.onpointerenter = li.onpointerenter = () => focus(i); c.onpointerleave = li.onpointerleave = () => focus(null);
        nm.addEventListener("focus", () => focus(i)); nm.addEventListener("blur", () => focus(null));
        return { c, li, v: x.v, name: x.name };
      });
      g.replaceChildren(...arcs.map((a) => a.c)); list.replaceChildren(...arcs.map((a) => a.li)); focus(null);
      if (late.length) { void svg.getBoundingClientRect(); for (const f of late) f(); }
      svg.setAttribute("aria-label", title + ": " + show.map((x) => x.name + " " + Math.round(x.v / total * 100) + " %").join(", "));
    } };
}
Pie.n = 0;

/* Le sei torte della Panoramica. I tre periodi arrivano insieme e restano in memoria: premendo un periodo si ridisegna subito, senza
   chiedere niente alla rete. Se una lettura non riesce si riprova dopo 1, 2, 4... secondi. */
function Pies(grid, seg) {
  const P = { dev: Pie("Dispositivi"), org: Pie("Operatori"), place: Pie("Luoghi di rete"), on: Pie("Tempo collegato"), dir: Pie("Download e upload"), when: Pie("Momento") };
  grid.append(...Object.values(P).map((p) => p.box));
  let days = "1", data = null, next = 0, busy = false, bad = 0, seen = [];
  const day = (d) => new Date(d + "T12:00").toLocaleDateString("it-IT", { day: "numeric", month: "long" });
  function draw() {
    const per = days === "1" ? "ultime 24 ore" : "ultimi " + days + " giorni";
    if (!data) { for (const p of Object.values(P)) p.setHint(bad ? "riprovo…" : "carico…"); return; }
    const d = data[days], none = "Nessun traffico in questo periodo.", host = (id) => "/host.html?id=" + encodeURIComponent(id), kind = new Map(seen.map((p) => [p.id, peerImage(p)])), img = (x) => kind.get(x.id) || imageOf(peerKind(x), true);
    P.dev.draw(d.devices.map((x) => ({ id: x.id, name: x.name, v: x.down + x.up, href: host(x.id), img: img(x) })), { label: "traffico", empty: none });
    P.on.draw(d.devices.map((x) => ({ id: x.id, name: x.name, v: x.on, href: host(x.id), img: img(x) })), { label: "in tutto", fmt: fmtDuration, empty: "Nessun dispositivo collegato in questo periodo." });
    P.dir.draw([{ id: "d", name: "Download", v: d.down, cls: "d" }, { id: "u", name: "Upload", v: d.up, cls: "u" }], { label: "traffico", empty: none, keepOrder: true });
    P.when.draw(d.when.map((x) => ({ id: x.name, name: x.name, v: x.v })), { label: "traffico", empty: none, keepOrder: true });
    P.org.draw(d.orgs.map((x) => ({ id: x.name, name: x.name, v: x.v })), { label: "traffico", empty: none });
    P.place.draw(d.places.map((x) => ({ id: x.name, name: x.name, v: x.v })), { label: "traffico", empty: none });
    for (const k of ["dev", "on", "dir", "when"]) P[k].setHint(per);
    const net = d.net_from ? "dal " + day(d.net_from) : per;                       // questi due totali partono dal primo giorno contato
    P.org.setHint(net); P.place.setHint("dall'IP, " + net);
  }
  async function load() {
    if (busy) return; busy = true;
    try { data = await api("/api/pies?days=all", { timeout: 6000 }); bad = 0; next = Date.now() + 60000; }
    catch (e) { const wait = Math.min(30000, 500 * 2 ** bad++); next = Date.now() + wait; if (bad < 4) setTimeout(() => { if (Date.now() >= next) load(); }, wait + 5); }
    busy = false; draw();
  }
  seg.addEventListener("click", (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    days = b.dataset.d; for (const x of seg.children) { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }
    draw(); if (!data) { next = 0; load(); }
  });
  setInterval(() => { if (!document.hidden && Date.now() >= next) load(); }, 1000);
  draw(); load();
  return { peers(l) { seen = l; } };
}
