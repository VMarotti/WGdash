"use strict";
/* Funzioni condivise da tutte le pagine */
const $ = (id) => document.getElementById(id);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/* ---------- formattazione ---------- */
function fmtBps(bps) {
  const units = ["b/s", "Kb/s", "Mb/s", "Gb/s"];
  let i = 0, v = bps || 0;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  return (v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1).replace(".", ",")) + " " + units[i];
}
function fmtBytes(n) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0, v = n || 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return (v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1).replace(".", ",")) + " " + units[i];
}
function fmtAge(sec) {
  if (sec === null || sec === undefined) return "mai";
  if (sec < 5) return "adesso";
  if (sec < 60) return sec + " s fa";
  if (sec < 3600) return Math.floor(sec / 60) + " min fa";
  if (sec < 86400) return Math.floor(sec / 3600) + " h fa";
  return Math.floor(sec / 86400) + " g fa";
}
function fmtDuration(sec) {
  if (sec < 90) return Math.round(sec) + " s";
  if (sec < 5400) return Math.round(sec / 60) + " min";
  if (sec < 172800) return (sec / 3600).toFixed(1).replace(/\.0$/, "").replace(".", ",") + " h";
  return Math.floor(sec / 86400) + " giorni";
}
function fmtDate(epoch) {
  return new Date(epoch * 1000).toLocaleString("it-IT", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}
function fmtClock(epoch, seconds) {
  const o = { hour: "2-digit", minute: "2-digit" };
  if (seconds) o.second = "2-digit";
  return new Date(epoch * 1000).toLocaleTimeString("it-IT", o);
}
/* "2 h 14 min", "3 giorni": quanto dura una sessione */
function fmtSpan(sec) {
  if (sec < 60) return "meno di un minuto";
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  return d ? d + (d === 1 ? " giorno" : " giorni") + (d < 3 && h ? " e " + h + " h" : "") : h ? h + " h" + (m ? " " + m + " min" : "") : m + " min";
}
const MONTHS_IT = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const monthLabel = (m) => MONTHS_IT[parseInt(m.slice(5), 10) - 1] + " " + m.slice(0, 4);
/* preferenze di questo browser */
const store = { get(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignora */ } } };
const press = (seg, key, v) => { for (const b of $(seg).children) { b.classList.toggle("on", b.dataset[key] === v); b.setAttribute("aria-pressed", b.dataset[key] === v ? "true" : "false"); } };
const STATUS_LABEL = { online: "Online", recent: "Inattivo", offline: "Offline", suspended: "Sospeso" };

/* Che oggetto disegnare per un dispositivo: lo suggerisce il nome (o la nota). È solo un'immagine, non un dato misurato. */
const KINDS = [["tablet", /ipad|tablet|\btab\b|kindle/], ["tv", /\btv\b|televis|fire ?stick|chromecast|shield|decoder/], ["nas", /\bnas\b|truenas|synology|qnap/],
  ["android", /android|galaxy|pixel|samsung|xiaomi|redmi|oneplus|huawei|honor|oppo|motorola/], ["phone", /phone|telefon|cellulare/],
  ["laptop", /macbook|notebook|laptop|portatile|thinkpad|surface/], ["router", /router|gateway|sede|firewall|sophos|mikrotik|\bcasa\b/],
  ["mini", /rasp|\bpi\b|server|srv|\bnuc\b|mini/], ["pc", /\bpc\b|pc[-_ ]|desktop|\bfisso|imac|ufficio|workstation|windows|\bmac\b/]];
function peerKind(p) {
  for (const t of [p.name, p.note || ""]) for (const [k, re] of KINDS) if (re.test(t.toLowerCase())) return k;
  return "phone";
}
/* Un telefono con lo schermo spento risponde tardi ai ping: senza traffico non è un guasto, quindi non si segnala. */
const asleep = (p) => ["phone", "android", "tablet"].includes(peerKind(p)) && (p.down_bps || 0) + (p.up_bps || 0) < 20000;
/* % di pacchetti persi negli ultimi 10 minuti da cui un dispositivo collegato è da guardare */
const LOSS_BAD = 3;
const losing = (p) => p.status === "online" && !!p.q && p.q.loss >= LOSS_BAD && !asleep(p);
const byName = (a, b) => a.name.localeCompare(b.name, "it", { numeric: true, sensitivity: "base" });
const IMG_V = "?v=890";              // cambia con le immagini: così il browser non usa quelle vecchie tenute in memoria
const imageOf = (kind, on) => "/img/" + kind + (on === false ? "-off" : "") + ".webp" + IMG_V;
const peerImage = (p) => imageOf(peerKind(p), p.status === "online");

/* quando è cominciata e finita una sessione: "oggi 08:12", "ieri 21:30", "lun 22 dic 08:12" */
function fmtDay(t) {
  const d = new Date(t * 1000), z = new Date(); z.setHours(0, 0, 0, 0); const k = Math.floor((z / 1000 - t) / 86400) + 1;
  return (t >= z / 1000 ? "oggi" : k === 1 ? "ieri" : d.toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short" })) + " " + fmtClock(t);
}
const fmtEnd = (s) => s.open ? "adesso" : new Date(s.from * 1000).toDateString() === new Date(s.to * 1000).toDateString() ? fmtClock(s.to) : fmtDay(s.to);
const netText = (n) => !n ? "Rete sconosciuta" : [n.org, n.place].filter((x, i, a) => x && a.indexOf(x) === i).join(", ") || n.ip;

/* una sessione in due righe: quando e quanto, da dove e quanto traffico (pannello di lato e scheda) */
function sessionItem(s) {
  const li = el("li", s.open ? "open" : ""), a = el("span", "ses-when"), b = el("span", "ses-net"), more = s.nets.length - 1;
  a.append(el("b", "", fmtDay(s.from) + " – " + fmtEnd(s)), el("small", "", fmtSpan(s.to - s.from)));
  b.append(document.createTextNode(netText(s.nets[0]) + (more > 0 ? " e " + (more === 1 ? "un'altra rete" : "altre " + more + " reti") : "")), el("small", "num", "↓ " + fmtBytes(s.down) + "  ↑ " + fmtBytes(s.up)));
  li.append(a, b); return li;
}

/* Testo breve della posizione: "Milano, IT" oppure un motivo se manca */
/* nome italiano del Paese dal suo codice; il database degli indirizzi li ha in inglese */
const ccNames = (() => { try { return new Intl.DisplayNames(["it"], { type: "region" }); } catch (e) { return null; } })();
function countryName(cc, other) { try { return (cc && ccNames && ccNames.of(cc)) || other || cc || ""; } catch (e) { return other || cc || ""; } }
function geoShort(g) {
  if (!g) return "—";
  if (g.scope === "private") return "Rete locale";
  if (g.scope !== "public" || (!g.city && !g.country)) return "Sconosciuta";
  return [g.city, g.cc || g.country].filter(Boolean).join(", ");
}
const ageOf = (t) => fmtAge(Math.max(0, Math.round(Date.now() / 1000 - t)));
const fromPhone = (g) => !!g && g.src === "gps";       // posizione mandata dal telefono, non stimata dall'IP

/* ---------- SVG ---------- */
const SVG_NS = "http://www.w3.org/2000/svg";
function svgEl(tag, attrs) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}

/* ---------- cavo con gli impulsi del traffico: Panoramica, scheda, anelli del server, prova di velocità ---------- */
const CABLE_PARTS = ["cable-sh", "cable", "cable-mid", "cable-hi", "pulse dn wide", "pulse dn", "pulse upl wide", "pulse upl", "pulse spark"];
function makeCable(group, cls) {
  const g = svgEl("g", { class: "wire " + (cls || "") }), parts = CABLE_PARTS.map((c) => svgEl("path", { class: c }));
  g.append(...parts); group.append(g);
  return { g, parts, w: ["", ""],
    path(d, shadow) { parts.forEach((e, i) => e.setAttribute("d", i ? d : shadow || d)); },
    /* impulsi: larghezza dal traffico di adesso (scala logaritmica), niente sotto i 500 b/s */
    traffic(down, up, k) {
      [down, up].forEach((bps, i) => {
        const w = (bps < 500 ? 0 : Math.min(6, 1.2 + Math.log10(bps / 500) * .9) * (k || 1)).toFixed(1);
        if (this.w[i] === w) return;
        this.w[i] = w;
        const a = parts[4 + i * 2], b = parts[5 + i * 2];
        a.style.strokeWidth = (w * 2.6).toFixed(1); b.style.strokeWidth = w;
        a.style.display = b.style.display = +w ? "" : "none";
        if (!i) { parts[8].style.display = +w ? "" : "none"; parts[8].style.strokeWidth = (w * .8).toFixed(1); }
      });
    } };
}

/* ---------- QR code (vuole /vendor/qrcode.js nella pagina) ---------- */
function drawQr(box, text) {
  const qr = qrcode(0, "M");
  qr.addData(text); qr.make();
  const n = qr.getModuleCount(), quiet = 4, size = n + quiet * 2;
  const svg = svgEl("svg", { viewBox: "0 0 " + size + " " + size, class: "qr", role: "img", "aria-label": "QR code della configurazione" });
  svg.append(svgEl("rect", { width: size, height: size, fill: "#ffffff" }));
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += "M" + (c + quiet) + " " + (r + quiet) + "h1v1h-1z";
  svg.append(svgEl("path", { d, fill: "#000000", "shape-rendering": "crispEdges" }));
  box.replaceChildren(svg);
}

/* ---------- foto satellitari sotto le mappe piatte (Mappa e scheda del dispositivo) ----------
   Riquadri [immagine, x, y, larghezza, altezza, fino a quale larghezza di vista serve] nelle unità di world.json, calcolati da
   packaging/grafica/mappa/ritaglia.py. Si scarica solo quella che serve alla zona inquadrata; finché non arriva si vede il disegno. */
const PHOTOS = [["carta-mondo", 0, 0, 1000, 520, 1e9], ["carta-europa", 470.537, 79.446, 128.566, 91.922, 420], ["carta-italia", 514.79, 106.201, 36.158, 40.257, 130]];
function photoLayer(wrap) {
  const g = svgEl("g", { class: "map-photo" }), had = new Set();
  const inside = ([, x, y, w, h], [vx, vy, vw, vh]) => vx > x + w * .07 && vy > y + h * .1 && vx + vw < x + w * .93 && vy + vh < y + h * .9;
  return { g, see(vb) {
    for (const f of PHOTOS) {
      const [name, x, y, w, h, max] = f;
      if (had.has(name) || vb[2] > max || vb[0] > x + w || vb[0] + vb[2] < x || vb[1] > y + h || vb[1] + vb[3] < y) continue;
      if (name === "carta-mondo" && inside(PHOTOS[1], vb)) continue;                 // basta l'Europa
      had.add(name);
      const im = svgEl("image", { x, y, width: w, height: h, preserveAspectRatio: "none", href: "/img/" + name + ".webp" + IMG_V });
      im.addEventListener("load", () => { im.classList.add("in"); wrap.classList.add("photo"); });
      const at = PHOTOS.indexOf(f); im.dataset.at = at;                              // la più dettagliata sta sopra
      g.insertBefore(im, [...g.children].find((e) => +e.dataset.at > at) || null);
    }
  } };
}
/* dispositivi in piedi sulla mappa, uno accanto all'altro; [x, y] è il punto a terra, k le unità per pixel */
function mapFigures(list, x, y, size, k) {
  const g = svgEl("g", { class: "map-fig" }), s = size * k, step = s * .62, x0 = x - step * (list.length - 1) / 2;
  list.forEach((p, i) => g.append(svgEl("image", { x: x0 + i * step - s / 2, y: y - s * .93, width: s, height: s, href: p.server ? "/img/server.webp" + IMG_V : peerImage(p) })));
  return g;
}
/* proporzioni del disegno sullo schermo (sul telefono è più alto) e riquadro largo w centrato in [cx, cy], senza uscire dal mondo */
const mapAspect = (svg, W) => { const r = svg.getBoundingClientRect(); return r.width ? r.height / r.width : W.h / W.w; };
function mapBox(svg, W, cx, cy, w) {
  w = Math.min(w, W.w); const h = w * mapAspect(svg, W);
  return [Math.min(Math.max(cx - w / 2, 0), W.w - w), h >= W.h ? (W.h - h) / 2 : Math.min(Math.max(cy - h / 2, 0), W.h - h), w, h];
}
const figScale = (svg) => { const w = svg.getBoundingClientRect().width; return w && w < 520 ? .72 : 1; };       // sul telefono figure più piccole
/* un dispositivo nello stesso punto del server gli sta accanto, a sinistra, con la scritta di lato: dietro non si vedrebbe */
const besideServer = (pt, home, s, k, n) => pt[0] - home[0] + (47 + (n - 1) * 18) * s * k;
function mapCaption(x, y, k, title, sub, left) {
  const g = svgEl("g", { class: "map-cap" });
  const line = (t, dy, size, cls) => { const e = svgEl("text", { class: "map-label " + cls, x, y: y + dy * k, "font-size": size * k, "stroke-width": 3.4 * k, "text-anchor": left ? "end" : "middle" }); e.textContent = t; g.append(e); };
  line(title, left ? -20 : 15, 13, ""); if (sub) line(sub, left ? -5 : 30, 11.5, "sub");
  return g;
}

/* ---------- API ---------- */
/* accesso scaduto: si va alla pagina di accesso ricordando dove si era, così dopo si torna lì (anche sullo schermo a parete) */
function toLogin() {
  const here = location.pathname + location.search + location.hash;
  location.href = "/login.html?expired=1" + (here === "/" ? "" : "&torna=" + encodeURIComponent(here));
}
/* Lettura automatica (non conta come uso). Ha sempre un tempo massimo: senza, una risposta che non arriva mai (Wi-Fi caduto per un
   attimo, tunnel appena ripartito) lasciava la pagina ferma per sempre. o = { timeout: ms, signal } */
async function api(path, o) {
  const c = new AbortController(), timer = setTimeout(() => c.abort(), (o && o.timeout) || 45000);
  if (o && o.signal) o.signal.addEventListener("abort", () => c.abort(), { once: true });
  try {
    const r = await fetch(path, { cache: "no-store", credentials: "same-origin", headers: { "X-Background": "1" }, signal: c.signal });
    if (r.status === 401) { toLogin(); throw new Error("non autenticato"); }
    if (!r.ok) {
      let msg = "HTTP " + r.status;
      try { msg = (await r.json()).error || msg; } catch (e) { /* ignora */ }
      const err = new Error(msg); err.status = r.status; throw err;
    }
    return await r.json();
  } catch (e) {
    if (c.signal.aborted && !(o && o.signal && o.signal.aborted)) throw new Error("il server non risponde");
    throw e;
  } finally { clearTimeout(timer); }
}
const POLL_WAIT = { timeout: 8000 };                                 // letture che si ripetono da sole
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
/* una lettura chiesta con un clic: se la rete inciampa riprova subito, tre volte, invece di aspettare il giro dopo */
async function apiAgain(path, o) {
  for (let i = 0; ; i++) {
    try { return await api(path, Object.assign({ timeout: 6000 }, o)); }
    catch (e) { if (i > 2 || (e.status && e.status < 500) || (o && o.signal && o.signal.aborted)) throw e; await pause(300 * (i + 1)); }
  }
}

/* impostazioni che servono alle pagine (indirizzo di sondanet, reti predefinite): si leggono una volta sola */
const clientCfg = () => clientCfg.p || (clientCfg.p = api("/api/client-config").catch(() => { clientCfg.p = null; return {}; }));
/* La Ricerca di sondanet già filtrata su uno o più dispositivi: WGDASH dice chi è collegato, il traffico nel dettaglio lo fa vedere sondanet */
const sondaLink = (url, ips) => url && ips.length ? url + "/ricerca.html?q=" + encodeURIComponent(ips.map((ip) => "host " + ip).join(" or ")) + "&range=24h" : "";

/* Stato della VPN a delta: il server manda solo i peer cambiati; qui si ricostruisce lo stesso oggetto di prima.
   Se la revisione non e' piu' nota al server, riceve lo stato completo. */
const stateCache = { rev: 0, top: null, peers: new Map(), order: [] };
async function apiState() {
  const j = await api("/api/state" + (stateCache.rev ? "?since=" + stateCache.rev : ""), POLL_WAIT);
  if (j.same && stateCache.top) {
    stateCache.top.now = j.now;
  } else if (j.full) {
    const { peers, rev, full, ...top } = j;
    stateCache.top = top;
    stateCache.peers = new Map(peers.map((p) => [p.id, p]));
    stateCache.order = peers.map((p) => p.id);
    stateCache.rev = rev;
  } else if (j.delta && stateCache.top) {
    const { upd, order, rev, delta, ...top } = j;
    stateCache.top = top;
    for (const p of upd) stateCache.peers.set(p.id, p);
    if (order) stateCache.order = order;
    stateCache.rev = rev;
    for (const id of [...stateCache.peers.keys()]) if (!stateCache.order.includes(id)) stateCache.peers.delete(id);
  } else {
    stateCache.rev = 0;                       // risposta inattesa: riparti dallo stato completo
    return apiState();
  }
  // l'età dell'ultimo contatto si calcola qui: così il server spedisce solo i dispositivi in cui è cambiato qualcosa
  const now = stateCache.top.now, age = (p) => Object.assign({}, p, { handshake_age: p.handshake ? Math.max(0, now - p.handshake) : null });
  return Object.assign({}, stateCache.top, { peers: stateCache.order.map((id) => age(stateCache.peers.get(id))) });
}

/* Errore di lettura di WireGuard: aggiunge in una riga cosa controllare */
function wgErrorText(err) {
  return "Impossibile leggere WireGuard: " + err + " Cosa fare: controlla che l'interfaccia sia attiva (systemctl status wg-quick@wg0) e che wgdash-helper sia in esecuzione.";
}

/* ---------- intestazione: stato, tema, utente ---------- */
function setLive(state, text) {
  const live = $("live");
  if (!live) return;
  live.className = "live " + state;
  $("liveText").textContent = text;
}
function setBanner(msg) {
  const b = $("banner");
  if (!b) return;
  if (msg) { b.textContent = msg; b.hidden = false; } else { b.hidden = true; }
}
function applyTheme(t) {
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
}
try { applyTheme(localStorage.getItem("wgdash-theme")); } catch (e) { /* ignora */ }

/* ---------- lingua (10.1) ----------
   La pagina inglese è un altro file, scelto dal server con questo cookie. Vale per questo browser: gli altri non cambiano. */
const LANG = document.documentElement.lang === "en" ? "en" : "it";
const langWanted = () => /(?:^|;) ?wgdash-lang=en(?:;|$)/.test(document.cookie) ? "en" : "it";
function setLang(v) {
  document.cookie = "wgdash-lang=" + v + ";path=/;max-age=31536000;samesite=lax" + (location.protocol === "https:" ? ";secure" : "");
  if (v !== LANG) location.reload();
}
function langSeg() {
  const s = el("div", "seg lang"); s.setAttribute("role", "group"); s.setAttribute("aria-label", "Lingua / Language");
  for (const [v, t] of [["it", "Italiano"], ["en", "English"]]) {
    const b = el("button", v === LANG ? "on" : "", t); b.type = "button"; b.lang = v; b.setAttribute("aria-pressed", v === LANG ? "true" : "false");
    b.addEventListener("click", () => setLang(v)); s.append(b);
  }
  return s;
}
/* una pagina presa dalla memoria del browser, o rimasta aperta in un'altra scheda, si allinea alla lingua scelta dopo */
function langFollow() {
  if (document.hidden || langWanted() === LANG || document.querySelector("dialog[open]")) return;
  let last = 0; try { last = Number(sessionStorage.getItem("wgdash-lang-at")); sessionStorage.setItem("wgdash-lang-at", Date.now()); } catch (e) { return; }
  if (Date.now() - last > 4000) location.reload();
}
langFollow(); addEventListener("pageshow", (ev) => { if (ev.persisted) langFollow(); }); document.addEventListener("visibilitychange", langFollow);

function initChrome() {
  const foot = document.querySelector(".side-foot"), nm = $("navMore"); if (foot) foot.append(langSeg()); if (nm) nm.append(langSeg());
  const th = $("theme");
  if (th) th.addEventListener("click", () => {
    const root = document.documentElement;
    const dark = root.dataset.theme
      ? root.dataset.theme === "dark"
      : !window.matchMedia("(prefers-color-scheme: light)").matches;
    const next = dark ? "light" : "dark";
    applyTheme(next);
    try { localStorage.setItem("wgdash-theme", next); } catch (e) { /* ignora */ }
    document.dispatchEvent(new Event("themechange"));
  });
  const lo = $("logout");
  if (lo) lo.addEventListener("click", async () => {
    try { await fetch("/api/logout", { method: "POST", headers: { "X-Requested-With": "wgdash" }, credentials: "same-origin" }); } catch (e) { /* ignora */ }
    location.href = "/login.html";
  });
  initNav();
  const who = $("user");
  fetch("/api/me", { credentials: "same-origin", cache: "no-store" })
    .then((r) => r.ok ? r.json() : null).then((j) => {
      if (!j) return;
      if (who) {
        const a = el("a", "user-link", j.user); a.href = "/account.html"; a.title = "Account e utenti";
        who.replaceChildren(a);
      }
      idleStart(j);
    }).catch(() => {});
}

/* ---------- menu «Altro» (telefono) e ricerca rapida (Ctrl K) ---------- */
function initNav() {
  const more = $("navMore"), mb = $("navMoreBtn");
  if (more && mb) {
    const set = (on) => { more.classList.toggle("open", on); mb.setAttribute("aria-expanded", on ? "true" : "false"); };
    mb.addEventListener("click", (ev) => { ev.stopPropagation(); set(!more.classList.contains("open")); });
    document.addEventListener("click", (ev) => { if (!more.contains(ev.target)) set(false); });
    document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") set(false); });
  }
  // un menu a tendina aperto si chiude cliccando fuori
  document.addEventListener("click", (ev) => { for (const d of document.querySelectorAll("details.menu[open]")) if (!d.contains(ev.target)) d.open = false; });
  // la pagina si scarica già quando il mouse passa sulla voce (o il dito la tocca): al clic è pronta
  const warm = new Set([location.pathname]);
  const ahead = (ev) => {
    const a = ev.target.closest && ev.target.closest('a[href^="/"]'); if (!a) return;
    const u = new URL(a.href); if (warm.has(u.pathname) || !/^\/([\w-]+\.html)?$/.test(u.pathname)) return;
    warm.add(u.pathname); setTimeout(() => warm.delete(u.pathname), 60000);
    const l = el("link"); l.rel = "prefetch"; l.href = u.pathname + u.search; document.head.append(l);
  };
  document.addEventListener("pointerover", ahead); document.addEventListener("touchstart", ahead, { passive: true });
  const cb = $("cmdBtn");
  if (cb) cb.addEventListener("click", openPalette);
  document.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "k") { ev.preventDefault(); openPalette(); }
  });
}

const PAL_PAGES = [["Panoramica", "/", "inizio home"], ["Dispositivi", "/devices.html", "peer elenco"], ["Mappa", "/map.html", "posizione paesi"],
  ["Statistiche", "/server.html", "server traffico interfacce cpu memoria disco temperatura"], ["Velocità", "/speed.html", "prova speed test banda ping"], ["Registro", "/audit.html", "modifiche accessi audit log"],
  ["Impostazioni del server", "/settings.html#server", "porta mtu endpoint backup chiave spegni"], ["Valori dei nuovi dispositivi", "/settings.html#peer", "dns allowedips qualità"],
  ["Accesso e LDAP", "/settings.html#ldap", "freeipa disconnessione inattività"], ["Copie sul NAS e syslog", "/settings.html#off", "backup registro"],
  ["Altri programmi", "/settings.html#api", "sondanet checkmk token nomi temperatura collegamento"], ["Account e utenti", "/account.html", "password"]];
const pal = { dlg: null, input: null, list: null, items: [], at: 0, peers: [] };
function buildPalette() {
  const d = el("dialog", "palette"); d.setAttribute("aria-label", "Cerca o fai");
  const inp = el("input", "pal-input"); inp.type = "text"; inp.placeholder = "Un dispositivo, un IP, una pagina, un'azione"; inp.autocomplete = "off"; inp.spellcheck = false;
  inp.setAttribute("role", "combobox"); inp.setAttribute("aria-expanded", "true"); inp.setAttribute("aria-controls", "palList"); inp.setAttribute("aria-label", "Cerca");
  const ul = el("ul", "pal-list"); ul.id = "palList"; ul.setAttribute("role", "listbox"); ul.setAttribute("aria-label", "Risultati");
  d.append(inp, ul); document.body.append(d);
  Object.assign(pal, { dlg: d, input: inp, list: ul });
  inp.addEventListener("input", () => { pal.at = 0; fillPalette(); });
  inp.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      if (pal.items.length) { pal.at = (pal.at + (ev.key === "ArrowDown" ? 1 : -1) + pal.items.length) % pal.items.length; markPalette(); }
    } else if (ev.key === "Enter") { ev.preventDefault(); if (pal.items[pal.at]) pal.items[pal.at].run(); }
  });
  d.addEventListener("click", (ev) => { if (ev.target === d) d.close(); });
}
function markPalette() {
  [...pal.list.children].forEach((li, i) => {
    li.setAttribute("aria-selected", i === pal.at ? "true" : "false");
    if (i === pal.at) { li.scrollIntoView({ block: "nearest" }); pal.input.setAttribute("aria-activedescendant", li.id); }
  });
}
function fillPalette() {
  const words = pal.input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const go = (href) => () => {
    const same = new URL(href, location.href);
    pal.dlg.close();
    if (same.pathname === location.pathname && same.search === location.search && same.hash) { location.hash = same.hash; location.reload(); } else location.href = href;
  };
  const click = (id) => () => { pal.dlg.close(); $(id).click(); };
  const all = [
    ...pal.peers.map((p) => ({ label: p.name, side: p.ip, dot: p.status, hay: [p.name, p.ip, p.note || "", p.endpoint ? geoShort(p.geo) : ""].join(" "), run: go("/host.html?id=" + encodeURIComponent(p.id)) })),
    { label: "Aggiungi dispositivo", side: "azione", hay: "aggiungi dispositivo nuovo peer crea qr", run: go("/devices.html#aggiungi") },
    ...PAL_PAGES.map(([label, href, extra]) => ({ label, side: "pagina", hay: label + " " + extra, run: go(href) })),
    { label: "Cambia tema", side: "azione", hay: "cambia tema chiaro scuro", run: click("theme") },
    { label: LANG === "en" ? "Italiano" : "English", side: "lingua", hay: "lingua language italiano english inglese", run: () => { pal.dlg.close(); setLang(LANG === "en" ? "it" : "en"); } },
    { label: "Esci", side: "azione", hay: "esci logout", run: click("logout") },
  ];
  // senza testo: prima le azioni e le pagine se i dispositivi sono molti
  const found = all.filter((x) => words.every((w) => x.hay.toLowerCase().includes(w)));
  pal.items = words.length ? found.slice(0, 30) : [...found.filter((x) => x.dot).slice(0, 6), ...found.filter((x) => !x.dot)];
  pal.at = Math.min(pal.at, Math.max(0, pal.items.length - 1));
  pal.list.replaceChildren(...pal.items.map((x, i) => {
    const li = el("li", "pal-item"); li.id = "pal" + i; li.setAttribute("role", "option");
    if (x.dot) li.append(el("i", "dot " + x.dot));
    li.append(el("span", "pal-label", x.label), el("span", "pal-side" + (x.dot ? " mono" : ""), x.side));
    li.addEventListener("click", x.run);
    li.addEventListener("pointermove", () => { if (pal.at !== i) { pal.at = i; markPalette(); } });
    return li;
  }));
  if (!pal.items.length) pal.list.append(el("li", "pal-empty", "Nessun risultato."));
  else markPalette();
}
async function openPalette() {
  if (document.querySelector("dialog[open]")) return;        // un'altra finestra è aperta (per esempio un QR): non coprirla
  if (!pal.dlg) buildPalette();
  pal.input.value = ""; pal.at = 0;
  pal.dlg.showModal(); fillPalette(); pal.input.focus();
  try { pal.peers = (await apiState()).peers.slice().sort((a, b) => a.name.localeCompare(b.name, "it", { numeric: true })); if (pal.dlg.open) fillPalette(); } catch (e) { /* restano pagine e azioni */ }
}

/* ---------- disconnessione automatica per inattività ----------
   Conta solo l'uso vero (clic, tasti, tocchi, movimento del mouse): gli aggiornamenti automatici delle pagine no.
   Il server decide: qui si avvisa un minuto prima e si esce allo scadere. */
const idle = { total: 0, deadline: 0, lastPing: 0, bar: null, secs: null, started: false };
function idleApply(j) {
  if (!j || !(j.idle_total > 0)) return;
  idle.total = j.idle_total * 1000;
  idle.deadline = Date.now() + j.idle_left * 1000;
}
async function idleExpired() {
  try { await fetch("/api/logout", { method: "POST", headers: { "X-Requested-With": "wgdash" }, credentials: "same-origin" }); } catch (e) { /* ignora */ }
  toLogin();
}
async function idlePing(force) {
  const now = Date.now();
  if (now - idle.lastPing < (force ? 1500 : 10000)) return;
  idle.lastPing = now;
  try {
    const r = await fetch("/api/activity", { method: "POST", credentials: "same-origin", headers: { "X-Requested-With": "wgdash" } });
    if (r.status === 401) { toLogin(); return; }
    if (r.ok) { idleApply(await r.json()); idleTick(); }
  } catch (e) { /* ignora: ritenta al prossimo input */ }
}
function idleBar(show, secs) {
  if (!show) { if (idle.bar) idle.bar.hidden = true; return; }
  if (!idle.bar) {
    const bar = el("div", "idle-bar"); bar.setAttribute("role", "status");
    const txt = el("span", "", "Disconnessione automatica per inattività tra ");
    idle.secs = el("b", "num"); idle.secs.setAttribute("aria-hidden", "true");
    const b = el("button", "btn inline ghost sm", "Resta collegato"); b.type = "button";
    b.addEventListener("click", () => idlePing(true));
    bar.append(txt, idle.secs, b); document.body.prepend(bar); idle.bar = bar;
  }
  idle.bar.hidden = false;
  idle.secs.textContent = secs + " s";
}
function idleTick() {
  if (!idle.total) return;
  const left = idle.deadline - Date.now();
  if (left <= 0) { idleExpired(); return; }
  idleBar(left <= 60000, Math.ceil(left / 1000));
}
function idleStart(j) {
  idleApply(j);
  if (idle.started || !idle.total) return;
  idle.started = true;
  const onInput = () => idlePing(idle.deadline - Date.now() <= 60000);
  for (const ev of ["pointerdown", "keydown", "wheel", "touchstart", "mousemove"]) document.addEventListener(ev, onInput, { passive: true });
  setInterval(idleTick, 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) idleTick(); });
}

/* Aggiornamento periodico: la richiesta successiva parte `ms` dopo la fine della precedente (mai richieste sovrapposte)
   e si ferma del tutto quando la scheda è nascosta; al ritorno aggiorna subito. */
function startPolling(fn, ms) {
  let timer = null, running = false;
  const tick = async () => {
    timer = null;
    if (document.hidden) return;
    running = true;
    try { await fn(); } finally { running = false; }
    if (!document.hidden && timer === null) timer = setTimeout(tick, ms);
  };
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !running && timer === null) tick(); });
  tick();
}

/* ---------- eventi dal vivo: un avviso discreto quando un dispositivo si collega o si scollega ---------- */
const liveEv = { seen: null, box: null };
function liveEvents(peers) {
  const now = new Map(peers.map((p) => [p.id, p.status === "online"])), was = liveEv.seen;
  liveEv.seen = now;
  if (!was) return;
  const ch = peers.filter((p) => was.has(p.id) && was.get(p.id) !== now.get(p.id));
  for (const on of [true, false]) {
    const l = ch.filter((p) => (p.status === "online") === on); if (!l.length) continue;
    if (l.length > 3) { toast(l.length + (on ? " dispositivi si sono collegati" : " dispositivi si sono scollegati"), "", l[0], on); continue; }
    for (const p of l) {
      const g = p.geo && p.geo.scope === "public" ? [p.geo.city || countryName(p.geo.cc, p.geo.country), p.geo.org].filter(Boolean).join(", ") + (fromPhone(p.geo) ? "" : ", secondo l'IP") : "";
      toast(p.name + (on ? " si è collegato" : " si è scollegato"), on ? (g ? "da " + g : "") : p.status === "suspended" ? "sospeso" : "ultimo contatto " + fmtAge(p.handshake_age), p, on);
    }
  }
}
function toast(title, sub, p, on) {
  if (!liveEv.box) { liveEv.box = el("div", "toasts"); liveEv.box.setAttribute("role", "status"); document.body.append(liveEv.box); }
  const t = el("a", "toast " + (on ? "on" : "off")); t.href = "/host.html?id=" + encodeURIComponent(p.id);
  const im = el("img"); im.src = imageOf(peerKind(p), on); im.alt = ""; im.width = im.height = 52;
  const tx = el("span"); tx.append(el("b", "", title)); if (sub) tx.append(el("small", "", sub));
  t.append(im, tx); liveEv.box.append(t);
  while (liveEv.box.children.length > 4) liveEv.box.firstChild.remove();
  setTimeout(() => t.classList.add("bye"), 7000); setTimeout(() => t.remove(), 7600);
}
