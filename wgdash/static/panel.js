"use strict";
/* Il pannello di lato di un dispositivo (Dispositivi e Panoramica): stato, ultime 24 ore, da dove si collega, ultime sessioni e tutte
   le azioni, senza lasciare l'elenco. Vuole lanes.js, timeline.js, mutate.js e peer-actions.js. */

/* menu "⋯" di una riga: uno solo per tutta la pagina, si apre accanto al pulsante */
const rowMenu = { box: null, from: null };
function closeRowMenu(back) { if (!rowMenu.box) return; rowMenu.box.remove(); rowMenu.box = null; if (rowMenu.from) { rowMenu.from.setAttribute("aria-expanded", "false"); if (back) rowMenu.from.focus(); } }
function openRowMenu(btn, p, extra) {
  const again = rowMenu.from === btn && rowMenu.box; closeRowMenu(); if (again) return;
  const box = el("div", "menu-box float"); box.setAttribute("role", "menu"); rowMenu.box = box; rowMenu.from = btn; btn.setAttribute("aria-expanded", "true");
  const link = (label, hint, href, out) => { const a = el("a", "menu-item"); a.href = href; if (out) { a.target = "_blank"; a.rel = "noopener noreferrer"; } a.append(el("b", "", label), el("span", "", hint)); a.addEventListener("click", () => closeRowMenu()); return a; };
  box.append(link("Scheda completa", "sessioni, qualità, configurazione", "/host.html?id=" + encodeURIComponent(p.id)));
  if (extra && extra.sonda) box.append(link("Apri Sondanet", "siti, connessioni e blocchi di " + p.ip, extra.sonda, true));
  box.append(actionItem([p.suspended ? "Riattiva" : "Sospendi", p.suspended ? "torna a collegarsi con la configurazione che ha" : "perde l'accesso, si riattiva quando vuoi", startSuspend], () => p, closeRowMenu), ...PEER_ACTIONS.map((a) => actionItem(a, () => p, closeRowMenu)));
  document.body.append(box);
  const r = btn.getBoundingClientRect(), h = box.offsetHeight, w = box.offsetWidth, top = r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, Math.min(r.top - h - 6, innerHeight - h - 8)) : r.bottom + 6;
  box.style.top = top + "px"; box.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + "px";
  box.firstChild.focus({ preventScroll: true });
}
document.addEventListener("click", (ev) => { if (rowMenu.box && !rowMenu.box.contains(ev.target) && !rowMenu.from.contains(ev.target)) closeRowMenu(); });
document.addEventListener("keydown", (ev) => {
  if (!rowMenu.box) return;
  if (ev.key === "Escape") { ev.stopImmediatePropagation(); closeRowMenu(true); }
  else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); ev.stopImmediatePropagation(); const l = [...rowMenu.box.children], i = l.indexOf(document.activeElement); l[(i + (ev.key === "ArrowDown" ? 1 : -1) + l.length) % l.length].focus(); }
}, true);
addEventListener("resize", () => closeRowMenu()); addEventListener("scroll", () => closeRowMenu(), { passive: true });

/* cosa non va, in una frase; niente se è tutto a posto */
function peerSay(p) {
  if (p.suspended) return "Sospeso: non può collegarsi. Nome, indirizzo e chiavi sono conservati.";
  if (!p.handshake) return "Non si è ancora mai collegato. Se la configurazione si è persa, crea un nuovo QR da «Gestisci».";
  if (losing(p)) return "Negli ultimi 10 minuti perde il " + String(p.q.loss).replace(".", ",") + "\u00a0% dei pacchetti: il problema è sulla rete da cui si collega.";
  return "";
}
const peerFrom = (p) => !p.endpoint ? "" : p.geo && p.geo.scope === "private" ? "Rete locale" : [geoShort(p.geo), p.geo && p.geo.org].filter((x) => x && x !== "Sconosciuta").join(", ") || p.endpoint.replace(/:\d+$/, "");
function peerSince(p, now) {
  if (p.suspended) return "sospeso";
  if (p.status === "online") return p.since ? "da " + fmtSpan(Math.max(0, now - p.since)) : "collegato";
  return p.handshake ? fmtAge(Math.max(0, now - p.handshake)) : "mai collegato";
}

/* o = { step(id, verso): il dispositivo prima o dopo nell'elenco, change(id): è cambiato quello aperto (null = chiuso) } */
function Drawer(o) {
  const box = el("aside", "drawer"); box.setAttribute("role", "dialog"); box.setAttribute("aria-labelledby", "drName"); box.hidden = true; document.body.append(box);
  const pic = el("img", "dr-pic"), name = el("h2"), badge = el("span", "badge"), since = el("span", "dr-since"), say = el("p", "dr-say"); name.id = "drName"; pic.alt = ""; pic.width = pic.height = 76;
  const ico = (d, label, run) => { const b = el("button", "icon-btn"); b.type = "button"; b.title = label; b.setAttribute("aria-label", label); const s = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }); s.append(svgEl("path", { d, fill: "none", stroke: "currentColor", "stroke-width": 1.9, "stroke-linecap": "round", "stroke-linejoin": "round" })); b.append(s); b.addEventListener("click", run); return b; };
  const prev = ico("M6 15l6-6 6 6", "Dispositivo precedente (freccia su)", () => go(-1)), next = ico("M6 9l6 6 6-6", "Dispositivo successivo (freccia giù)", () => go(1)), shut = ico("M6 6l12 12M18 6L6 18", "Chiudi (Esc)", () => close());
  const head = el("div", "dr-head"), who = el("div", "dr-who"), sub = el("p", "dr-sub"), tools = el("div", "dr-tools"); sub.append(badge, since); who.append(name, sub); tools.append(prev, next, shut); head.append(pic, who, tools);
  const full = el("a", "btn inline sm", "Scheda completa"), sonda = el("a", "btn inline ghost sm", "Apri Sondanet"), susp = button("Sospendi", "ghost sm", () => peer && startSuspend(peer)), more = button("Gestisci", "ghost sm", () => peer && openRowMenu(more, peer, { sonda: sonda.hidden ? "" : sonda.href })); sonda.target = "_blank"; sonda.rel = "noopener noreferrer"; sonda.title = "Apre la Ricerca di sondanet già filtrata su questo dispositivo";
  const acts = el("div", "dr-acts"); acts.append(full, sonda, susp, more); more.setAttribute("aria-haspopup", "menu");
  const nums = el("dl", "nums dr-nums"), N = {}; for (const [k, t, c] of [["down", "Download ora", "down"], ["up", "Upload ora", "up"], ["rtt", "Latenza"], ["loss", "Pacchetti persi"]]) { const d = el("div"); N[k] = el("dd", c || ""); d.append(el("dt", "", t), N[k]); nums.append(d); }
  const part = (title, side) => { const s = el("section", "dr-part"), h = el("div", "dr-h"); h.append(el("h3", "", title)); if (side) h.append(side); s.append(h); return s; };
  const day = el("span", "dr-side num"), flow = el("div"), chart = Lines(flow), pFlow = part("Ultime 24 ore", day); pFlow.append(flow);
  const list = el("ul", "ses"), all = el("a", "dr-side", "Tutte"), pSes = part("Ultime sessioni", all); pSes.append(list);
  const meta = el("dl", "meta"), M = {}; for (const [k, t, mono] of [["from", "Da dove"], ["pub", "Indirizzo pubblico", 1], ["ip", "Indirizzo nella VPN", 1], ["routes", "Reti nel tunnel", 1], ["note", "Nota"]]) { M[k] = el("dd", mono ? "mono" : ""); const t1 = el("dt", "", t); meta.append(t1, M[k]); M[k].label = t1; }
  const pMeta = part("Collegamento"); pMeta.append(meta);
  const body = el("div", "dr-body"); body.append(say, acts, nums, pFlow, pSes, pMeta); box.append(head, body);

  let id = null, peer = null, now = 0, sesT = 0, drawn = 0, cfg = {}, back = null; clientCfg().then((c) => { cfg = c; if (peer) show(peer); });
  function drawDay() {
    const l = peer && lanes.data && lanes.data.peers[peer.id]; if (!l || drawn === lanes.t + peer.id) return; drawn = lanes.t + peer.id;
    const b = laneBins(lanes.data, 30);
    chart.draw({ from: b.from, step: b.step, count: b.n, height: 148, soft: true, end: "adesso", when: DAY_WHEN, span: (i) => DAY_WHEN(b.from + i * b.step) + " – " + DAY_WHEN(b.from + (i + 1) * b.step), tick: (v) => fmtBps(v).replace(",0 ", " "), scale: (m) => m * 8 / b.step, fmt: (v) => fmtBps(v * 8 / b.step), min: 1 << 16, none: "Mai collegato nelle ultime 24 ore.",
      lines: [{ name: "Download", color: "var(--down)", v: b.sum(l.down) }, { name: "Upload", color: "var(--up)", v: b.sum(l.up), fill: .22 }], label: "Traffico delle ultime 24 ore" });
  }
  async function loadSes() {
    const want = id; sesT = Date.now(); let r; try { r = await apiAgain("/api/sessions?n=5&id=" + encodeURIComponent(want)); } catch (e) { return; }
    if (want !== id) return;
    list.replaceChildren(...r.items.slice(0, 5).map(sessionItem));
    if (!r.items.length) list.append(el("li", "none", "Nessuna sessione registrata."));
    all.textContent = r.total > 5 ? "Tutte (" + r.total + ")" : "Tutte"; all.hidden = !r.items.length;
  }
  function show(p) {
    const say1 = peerSay(p), on = p.status === "online" || p.status === "recent";
    if (name.textContent !== p.name) name.textContent = p.name; { const src = peerImage(p); if (pic.getAttribute("src") !== src) pic.src = src; }
    badge.className = "badge " + p.status + (losing(p) ? " bad" : ""); badge.textContent = STATUS_LABEL[p.status] || p.status; since.textContent = p.suspended ? "" : peerSince(p, now);
    say.hidden = !say1; say.textContent = say1; say.classList.toggle("bad", losing(p));
    full.href = "/host.html?id=" + encodeURIComponent(p.id); all.href = full.href + "#sessioni"; const s = sondaLink(cfg.sondanet_url, [p.ip]); sonda.hidden = !s; if (s) sonda.href = s;
    susp.textContent = p.suspended ? "Riattiva" : "Sospendi";
    N.down.textContent = on ? fmtBps(p.down_bps) : "–"; N.up.textContent = on ? fmtBps(p.up_bps) : "–"; N.rtt.textContent = on && p.q && p.q.rtt !== null ? Math.round(p.q.rtt) + " ms" : "–"; N.loss.textContent = on && p.q ? String(p.q.loss).replace(".", ",") + " %" : "–"; N.loss.classList.toggle("warn", losing(p));
    day.textContent = p.day ? "↓ " + fmtBytes(p.day[0]) + "  ↑ " + fmtBytes(p.day[1]) : "";
    const put = (k, v) => { if (M[k].textContent !== v) M[k].textContent = v; M[k].hidden = M[k].label.hidden = !v; };
    put("from", peerFrom(p)); put("pub", p.endpoint ? p.endpoint.replace(/:\d+$/, "") : ""); put("ip", p.ip); put("routes", p.client_allowed_ips || cfg.allowed_ips || ""); put("note", p.note || "");
    drawDay();
  }
  function open(want, from) {
    if (want === id) return; const was = id; id = want; if (from) back = from;
    box.hidden = false; document.body.classList.add("with-drawer"); if (!was) box.classList.add("in"); list.replaceChildren(el("li", "none", "…")); drawn = 0; chart.reset(); body.scrollTop = 0;
    history.replaceState(null, "", location.pathname + location.search + "#p=" + encodeURIComponent(id)); closeRowMenu(); o.change(id); loadSes();
  }
  function close() {
    if (!id) return; id = peer = null; box.hidden = true; box.classList.remove("in"); document.body.classList.remove("with-drawer"); closeRowMenu();
    history.replaceState(null, "", location.pathname + location.search); o.change(null); if (back && back.isConnected) back.focus({ preventScroll: true }); back = null;
  }
  function go(dir) { const n = o.step(id, dir); if (n) open(n); }
  document.addEventListener("keydown", (ev) => {
    if (!id || ev.ctrlKey || ev.metaKey || ev.altKey || document.querySelector("dialog[open]")) return;
    if (ev.key === "Escape") { ev.preventDefault(); return close(); }              // preventDefault: Esc svuoterebbe anche il campo di ricerca
    if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && !ev.target.closest("input,select,textarea,[role=group]")) { ev.preventDefault(); go(ev.key === "ArrowDown" ? 1 : -1); }
  });
  lanes.on.push(() => { if (peer) drawDay(); });
  return { open, close, get id() { return id; },
    /* a ogni lettura dello stato; se il dispositivo non c'è più il pannello si chiude */
    update(s) {
      now = s.now; if (!id) return; const p = s.peers.find((x) => x.id === id); if (!p) return close();
      const changed = peer && peer.id === p.id && (peer.status !== p.status || peer.since !== p.since); peer = p; show(p);
      if (changed || Date.now() - sesT > 60000) loadSes();
    } };
}
/* pannello chiesto nell'indirizzo: #p=... */
const drawerAsked = () => { const m = /^#p=([\w-]+)$/.exec(location.hash); return m ? m[1] : null; };
