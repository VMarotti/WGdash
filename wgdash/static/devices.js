"use strict";
/* Dispositivi: il centro di comando. Filtri con i numeri, ricerca con le ultime ricerche, elenco, azioni su uno o più dispositivi.
   Il pannello di lato sta in panel.js, le azioni sul singolo in peer-actions.js. */
const POLL_MS = 2000;
const rows = new Map();
let peersNow = [], cfgNow = {};

/* ---------- filtri, ricerca, ordine, selezione ---------- */
const view = { q: "", st: "all", sort: "status", dir: 1, group: "none" };
const selected = new Set();
let lastState = null;
const ORDER = { online: 0, recent: 1, offline: 2, suspended: 3 }, OLD_S = 30 * 86400;
const ipNum = (a) => (a || "0.0.0.0").split(".").reduce((n, o) => n * 256 + (+o || 0), 0);
const rateOf = (p) => (p.down_bps || 0) + (p.up_bps || 0), dayOf = (p) => p.day ? p.day[0] + p.day[1] : 0, on = (p) => p.status === "online";
const SORTS = {
  name: byName,
  ip: (a, b) => ipNum(a.ip) - ipNum(b.ip),
  status: (a, b) => ((ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9)) || losing(b) - losing(a) || (on(a) ? byName(a, b) : (b.handshake || 0) - (a.handshake || 0)) || byName(a, b),
  seen: (a, b) => (b.handshake || 0) - (a.handshake || 0) || byName(a, b),
  rate: (a, b) => rateOf(b) - rateOf(a) || byName(a, b),
  traffic: (a, b) => dayOf(b) - dayOf(a) || byName(a, b),
  rtt: (a, b) => (b.q && b.q.rtt !== null ? b.q.rtt : -1) - (a.q && a.q.rtt !== null ? a.q.rtt : -1) || byName(a, b),
};
/* [chiave, nome, chi ne fa parte, si vede solo se ce n'è almeno uno] */
const CHIPS = [
  ["all", "Tutti", () => true],
  ["online", "Collegati", on],
  ["off", "Non collegati", (p) => !on(p) && p.status !== "suspended"],
  ["suspended", "Sospesi", (p) => p.status === "suspended", true],
  ["watch", "Da guardare", losing, true],
  ["old", "Fermi da 30 giorni", (p) => p.status !== "suspended" && !on(p) && (!p.handshake || lastState.now - p.handshake > OLD_S), true],
];
const inChip = (k, p) => (CHIPS.find((c) => c[0] === k) || CHIPS[0])[2](p);
function matches(p) {
  if (!inChip(view.st, p)) return false;
  if (!view.q) return true;
  const hay = [p.name, p.ip, p.note || "", p.endpoint || "", p.endpoint ? geoShort(p.geo) + " " + ((p.geo && p.geo.org) || "") : ""].join(" ").toLowerCase();
  return view.q.split(/\s+/).every((t) => hay.includes(t));
}
const listNow = () => lastState ? lastState.peers.filter(matches).sort((a, b) => view.dir * SORTS[view.sort](a, b)) : [];
function renderChips(s) {
  const n = new Map(CHIPS.map(([k, , f]) => [k, s.peers.filter(f).length])), sig = JSON.stringify([...n, view.st]); if ($("chips").dataset.sig === sig) return; $("chips").dataset.sig = sig;
  if (view.st !== "all" && !n.get(view.st)) view.st = "all";
  const had = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.k : null;
  $("chips").replaceChildren(...CHIPS.filter(([k, , , hide]) => !hide || n.get(k)).map(([k, label]) => {
    const b = el("button", "chip" + (k === "watch" ? " bad" : "") + (k === view.st ? " on" : ""), label); b.type = "button"; b.dataset.k = k; b.setAttribute("aria-pressed", k === view.st ? "true" : "false"); b.append(el("b", "num", String(n.get(k))));
    b.addEventListener("click", () => { view.st = view.st === k ? "all" : k; render(lastState); }); return b;
  }));
  if (had) { const b = $("chips").querySelector('[data-k="' + had + '"]'); if (b) b.focus(); }
}

/* ======================================================================
   Aggiungi dispositivo
   ====================================================================== */
async function startAdd() {
  let cfg;
  try { cfg = await clientConfigOrThrow(); }
  catch (e) { openDlg("Aggiungi dispositivo"); dlgError(e.message); dlgActions.append(button("Chiudi", "", () => dlg.close())); return; }
  openDlg("Aggiungi dispositivo");
  const name = field("Nome del dispositivo", "text", { required: true, maxLength: 40, placeholder: "es. Iphone-Mario", autocomplete: "off" });
  const pw = field("La tua password (conferma)", "password", { required: true, autocomplete: "current-password" });
  const routes = routesField(cfg, "");
  let plan = null;
  try { const r = await api("/api/ip-plan"); plan = r.result || r; } catch (e) { /* senza piano: l'IP viene scelto dal server */ }
  const ip = ipPicker(plan, plan && plan.suggested ? plan.suggested : "", { label: "Indirizzo IP del dispositivo nella VPN", placeholder: plan && plan.suggested ? plan.suggested : "automatico", allowEmpty: true });
  const full = !!(plan && plan.max_peers !== undefined && plan.peer_count >= plan.max_peers);
  const cap = plan && plan.max_peers !== undefined ? el("p", "dlg-note" + (full ? " err" : ""), full
    ? "Hai raggiunto il numero massimo di dispositivi (" + plan.max_peers + ") consentito dalla rete " + plan.subnet + ": non se ne possono creare altri."
    : "Dispositivi: " + plan.peer_count + " / " + plan.max_peers + " (limite della rete " + plan.subnet + ").") : el("span");
  dlgBody.append(
    cap, name.wrap, ...ip.nodes, routes.wrap, pw.wrap,
    el("p", "dlg-note", "La chiave privata viene generata in questo browser e non viene mai inviata né salvata: al server arriva solo la chiave pubblica. Dopo la creazione vedrai un QR da scansionare con l'app WireGuard; alla chiusura la chiave viene distrutta."),
  );
  const create = button("Crea dispositivo", "", null, "submit");
  create.disabled = full;
  dlgActions.append(button("Annulla", "ghost", () => dlg.close()), create);
  $("dlgForm").onsubmit = async (ev) => {
    ev.preventDefault();
    dlgError("");
    if (!ip.check()) { dlgError(ip.message()); return; }
    busy(create, true, "Creazione…");
    try {
      confCheck(cfg, "10.0.0.1", routes.input.value.trim());      // prima di toccare il server
      const k = newKeys();
      let res;
      try {
        res = await post("/api/peers/add", { name: name.input.value.trim(), public_key: k.pub, preshared_key: k.psk,
          client_allowed_ips: routes.input.value.trim(), ip: ip.input.value.trim() || undefined, password: pw.input.value });
      } catch (e) { wipe(); throw e; }
      pw.input.value = "";
      buildConfig(cfg, res.ip, res.client_allowed_ips);
      showQr(res.name, res.ip, { onDone: poll });
      poll();
    } catch (e) {
      dlgError(e.message);
      busy(create, false, "Crea dispositivo");
    }
  };
}

/* ======================================================================
   Azioni su più dispositivi
   ====================================================================== */
function startBulk(action) {
  const items = peersNow.filter((p) => selected.has(p.id));
  const target = action === "suspend" ? items.filter((p) => !p.suspended) : action === "resume" ? items.filter((p) => p.suspended) : items;
  if (!target.length) return;
  const names = target.slice(0, 8).map((p) => p.name).join(", ") + (target.length > 8 ? " e altri " + (target.length - 8) : "");
  const T = {
    suspend: ["Sospendere " + target.length + (target.length === 1 ? " dispositivo?" : " dispositivi?"), "Sospendi", true,
      "Perdono subito l'accesso alla VPN ma restano in elenco con nome, IP e chiavi: li riattivi quando vuoi senza rifare il QR."],
    resume: ["Riattivare " + target.length + (target.length === 1 ? " dispositivo?" : " dispositivi?"), "Riattiva", false,
      "Tornano a connettersi con la configurazione che hanno già."],
    remove: ["Rimuovere " + target.length + (target.length === 1 ? " dispositivo?" : " dispositivi?"), "Rimuovi", true,
      "Perdono subito l'accesso e vengono cancellati da wg0.conf con il loro storico. Prima della modifica viene salvato un backup (Impostazioni → Backup)."],
  }[action];
  confirmDlg({
    title: T[0], label: T[1], danger: T[2],
    text: names + ". " + T[3],
    run: (password) => post("/api/peers/bulk", { action, ids: target.map((p) => p.id), password }),
    done: () => { selected.clear(); if (action === "remove") dropNow(target.map((p) => p.id)); else poll(); },
  });
}

/* ======================================================================
   Elenco
   ====================================================================== */
function buildRow() {
  const tr = el("tr", "clickable");
  const chkTd = el("td", "chk"), chk = el("input"); chk.type = "checkbox"; chkTd.append(chk);
  const name = el("td", "dev-name"), link = el("a"), note = el("div", "dev-note"), pic = el("img", "dev-pic"), txt = el("div", "dev-txt"); pic.alt = ""; pic.width = pic.height = 54;
  const line = el("div", "dev-line"), warn = el("span", "dev-warn"), top = el("div", "dev-top"); top.append(link, warn); txt.append(top, note); line.append(pic, txt); name.append(line);
  const two = (cls) => { const td = el("td", cls), a = el("div", "c-a"), b = el("div", "c-b"); td.append(a, b); return { td, a, b }; };
  const st = two("c-st"), ip = el("td", "mono c-ip"), loc = two("c-loc"), day = el("td", "c-day"), now = two("num c-now"), tot = two("num c-tot"), qual = two("num c-qual"), act = el("td", "r"), lane = LaneLine();
  const badge = el("span", "badge"); st.a.append(badge); day.append(lane.box); now.a.classList.add("down"); now.b.classList.add("up");
  const more = el("button", "icon-btn more"); more.type = "button"; more.setAttribute("aria-haspopup", "menu"); more.setAttribute("aria-expanded", "false");
  { const s = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }); s.append(svgEl("path", { d: "M5 12h.01M12 12h.01M19 12h.01", fill: "none", stroke: "currentColor", "stroke-width": 2.8, "stroke-linecap": "round" })); more.append(s); }
  act.append(more); tr.append(chkTd, name, st.td, ip, loc.td, day, now.td, tot.td, qual.td, act);
  const r = { tr, chk, pic, link, note, warn, ip, badge, st, loc, now, tot, qual, lane, more, p: null };
  let shift = false;
  chkTd.addEventListener("click", (ev) => { ev.stopPropagation(); shift = ev.shiftKey; if (ev.target !== chk) { chk.checked = !chk.checked; pick(r, shift); } });
  chk.addEventListener("click", (ev) => { shift = ev.shiftKey; }); chk.addEventListener("change", () => pick(r, shift));
  more.addEventListener("click", (ev) => { ev.stopPropagation(); openRowMenu(more, r.p, { sonda: sondaLink(cfgNow.sondanet_url, [r.p.ip]) }); });
  // clic normale: pannello di lato. Ctrl, Maiusc o tasto centrale sul nome: la scheda completa in un'altra pagina, come ogni collegamento
  tr.addEventListener("click", (ev) => { if (ev.ctrlKey || ev.metaKey || ev.shiftKey) return; if (ev.target.closest("a")) ev.preventDefault(); if (String(getSelection())) return; if (drawer.id === r.p.id) drawer.close(); else { drawer.open(r.p.id, r.link); drawer.update(lastState); } });
  return r;
}
/* con Maiusc si selezionano tutte le righe tra l'ultima casella toccata e questa */
let lastPick = null;
function pick(r, range) {
  const list = listNow().map((p) => p.id), v = r.chk.checked, a = list.indexOf(lastPick), b = list.indexOf(r.p.id);
  for (const id of range && a >= 0 && b >= 0 ? list.slice(Math.min(a, b), Math.max(a, b) + 1) : [r.p.id]) if (v) selected.add(id); else selected.delete(id);
  lastPick = r.p.id; render(lastState);
}
const put = (e, v) => { if (e.textContent !== v) e.textContent = v; };

function render(s) {
  if (!s) return; lastState = s;
  setBanner(s.error ? wgErrorText(s.error) : "");
  peersNow = s.peers; renderChips(s);
  const body = $("devBody"), alive = new Set(s.peers.map((p) => p.id));
  for (const id of [...selected]) if (!alive.has(id)) selected.delete(id);
  const list = listNow(), shown = new Set(), seq = [], used = new Set();         // seq: le righe nell'ordine finale, intestazioni di gruppo comprese
  for (const g of groupPeers(list)) {
    if (g.key !== null) { const gh = groupRow(g); used.add(g.key); seq.push(gh.tr); if (collapsed.has(g.key)) continue; }
    for (const p of g.items) seq.push(p);
  }
  for (const [k, gh] of groupRows) if (!used.has(k)) { gh.tr.remove(); groupRows.delete(k); }
  seq.forEach((item, idx) => {
    if (item instanceof HTMLElement) { if (body.children[idx] !== item) body.insertBefore(item, body.children[idx] || null); return; }
    const p = item, live = p.status === "online" || p.status === "recent"; shown.add(p.id);
    let r = rows.get(p.id); if (!r) { r = buildRow(); rows.set(p.id, r); }
    r.p = p; const cls = "clickable " + p.status + (selected.has(p.id) ? " sel" : "") + (drawer.id === p.id ? " open" : "") + (losing(p) ? " bad" : ""); if (r.tr.className !== cls) r.tr.className = cls;
    r.chk.checked = selected.has(p.id); r.chk.setAttribute("aria-label", "Seleziona " + p.name); r.more.setAttribute("aria-label", "Azioni su " + p.name); r.more.title = "Azioni";
    put(r.link, p.name); r.link.href = "/host.html?id=" + encodeURIComponent(p.id);
    { const src = peerImage(p); if (r.src !== src) r.pic.src = r.src = src; }
    r.note.hidden = !p.note; put(r.note, p.note || ""); r.warn.hidden = !losing(p); if (losing(p)) { put(r.warn, "perde pacchetti"); r.warn.title = peerSay(p); }
    r.badge.className = "badge " + p.status; put(r.badge, STATUS_LABEL[p.status] || p.status);
    put(r.st.b, p.suspended ? "" : peerSince(p, s.now)); r.st.b.title = on(p) && p.since ? "Collegato dalle " + fmtDate(p.since) : p.handshake ? "Ultimo contatto " + fmtDate(p.handshake) : "";
    put(r.ip, p.ip);
    const g = p.geo || {}; put(r.loc.a, p.endpoint ? geoShort(g) : "–"); put(r.loc.b, p.endpoint && g.scope === "public" ? g.org || "" : ""); r.loc.td.title = p.endpoint ? p.endpoint.replace(/:\d+$/, "") : "";
    r.lane.show(p);
    put(r.now.a, live ? "↓ " + fmtBps(p.down_bps) : "–"); put(r.now.b, live ? "↑ " + fmtBps(p.up_bps) : "");
    put(r.tot.a, dayOf(p) ? "↓ " + fmtBytes(p.day[0]) : "–"); put(r.tot.b, dayOf(p) ? "↑ " + fmtBytes(p.day[1]) : "");
    put(r.qual.a, live && p.q && p.q.rtt !== null ? Math.round(p.q.rtt) + " ms" : "–"); put(r.qual.b, live && p.q ? String(p.q.loss).replace(".", ",") + " % persi" : "");
    if (body.children[idx] !== r.tr) body.insertBefore(r.tr, body.children[idx] || null);
  });
  for (const [id, r] of rows) { if (!shown.has(id)) r.tr.remove(); if (!alive.has(id)) rows.delete(id); }
  while (body.children.length > seq.length) body.lastElementChild.remove();
  const empty = $("devEmpty"); empty.hidden = list.length > 0;
  empty.textContent = s.peers.length ? "Nessun dispositivo corrisponde alla ricerca." : "Nessun dispositivo: aggiungine uno con il pulsante in alto.";
  put($("devCount"), list.length === s.peers.length ? "" : list.length + " di " + s.peers.length + ".");
  put($("subtitle"), s.peers.length + (s.peers.length === 1 ? " dispositivo, " : " dispositivi, ") + s.online + (s.online === 1 ? " collegato" : " collegati") + (s.suspended ? ", " + s.suspended + (s.suspended === 1 ? " sospeso" : " sospesi") : "") + ".");
  for (const th of $("devTable").tHead.rows[0].cells) if (th.dataset.s) th.setAttribute("aria-sort", th.dataset.s !== view.sort ? "none" : view.dir > 0 === ["name", "ip", "status"].includes(view.sort) ? "ascending" : "descending");
  updateBulk(list); drawer.update(s); lanesTick(s.peers);
}

/* barra delle azioni multiple e casella "seleziona tutti": ogni pulsante c'è solo quando ha qualcosa da fare */
function updateBulk(list) {
  const items = peersNow.filter((p) => selected.has(p.id)), n = items.length, susp = items.filter((p) => p.suspended).length;
  $("bulkBar").hidden = !n; put($("bulkCount"), n + (n === 1 ? " selezionato" : " selezionati"));
  $("bulkSuspend").hidden = susp === n; $("bulkResume").hidden = !susp;
  const url = sondaLink(cfgNow.sondanet_url, items.slice(0, 12).map((p) => p.ip)); $("bulkSonda").hidden = !url; if (url) $("bulkSonda").href = url;
  const vis = list.filter((p) => selected.has(p.id)).length, all = $("selAll");
  all.checked = list.length > 0 && vis === list.length; all.indeterminate = vis > 0 && vis < list.length;
}

/* dopo una rimozione il dispositivo sparisce subito dall'elenco, senza aspettare il prossimo giro */
function dropNow(ids) {
  if (lastState && lastState.peers) {
    const gone = new Set(ids);
    for (const id of ids) selected.delete(id);
    render(Object.assign({}, lastState, { peers: lastState.peers.filter((p) => !gone.has(p.id)) }));
  }
  poll();
}

let failures = 0;
async function poll() {
  try { render(await apiState()); failures = 0; setLive("ok", "in diretta"); }
  catch (e) { failures++; setLive("bad", failures > 1 ? "connessione persa" : "riconnessione…"); }
}

/* ---------- gruppi e colonne ---------- */
const collapsed = new Set(), groupRows = new Map(), NOWHERE = "Rete sconosciuta";
const GROUP_NAMES = { online: "Online", recent: "Inattivi", offline: "Offline", suspended: "Sospesi" };
function groupKeyOf(p) {
  const g = p.endpoint && p.geo || {};
  return view.group === "status" ? p.status : view.group === "country" ? (g.country ? countryName(g.cc, g.country) : g.scope === "private" ? "Rete locale" : NOWHERE) : g.scope === "private" ? "Rete locale" : g.org || NOWHERE;
}
function groupPeers(list) {
  if (view.group === "none") return [{ key: null, items: list }];
  const m = new Map(); for (const p of list) { const k = groupKeyOf(p); if (!m.has(k)) m.set(k, []); m.get(k).push(p); }
  const keys = [...m.keys()];
  if (view.group === "status") keys.sort((a, b) => (ORDER[a] ?? 9) - (ORDER[b] ?? 9)); else keys.sort((a, b) => (a === NOWHERE) - (b === NOWHERE) || a.localeCompare(b, "it"));
  return keys.map((k) => ({ key: k, items: m.get(k) }));
}
function groupRow(g) {
  let gh = groupRows.get(g.key);
  if (!gh) {
    const tr = el("tr", "group-head"), td = el("td"), lab = el("button", "group-btn"); lab.type = "button"; td.colSpan = 10; td.append(lab); tr.append(td);
    tr.addEventListener("click", () => { if (collapsed.has(gh.key)) collapsed.delete(gh.key); else collapsed.add(gh.key); render(lastState); });
    gh = { tr, lab, key: g.key }; groupRows.set(g.key, gh);
  }
  const off = collapsed.has(g.key), up = g.items.filter(on).length; gh.lab.setAttribute("aria-expanded", off ? "false" : "true");
  put(gh.lab, (off ? "▸ " : "▾ ") + (view.group === "status" ? GROUP_NAMES[g.key] || g.key : g.key) + ": " + g.items.length + (g.items.length === 1 ? " dispositivo" : " dispositivi") + (view.group === "status" || !up ? "" : ", " + up + (up === 1 ? " collegato" : " collegati")));
  return gh;
}

const COLS = [["ip", "IP VPN"], ["st", "Stato"], ["loc", "Da dove"], ["day", "Ultime 24 ore"], ["now", "Adesso"], ["tot", "Traffico 24 ore"], ["qual", "Latenza"]];
let hiddenCols = new Set();
try { hiddenCols = new Set(JSON.parse(localStorage.getItem("wgdash-cols2") || localStorage.getItem("wgdash-cols") || "[]").filter((c) => COLS.some((x) => x[0] === c))); } catch (e) { /* tutte */ }
const applyCols = () => { $("devTable").dataset.hide = [...hiddenCols].join(" "); };
function buildColMenu() {
  for (const [k, label] of COLS) {
    const l = el("label", "col-opt"), c = el("input"); c.type = "checkbox"; c.checked = !hiddenCols.has(k);
    c.addEventListener("change", () => { if (c.checked) hiddenCols.delete(k); else hiddenCols.add(k); applyCols(); store.set("wgdash-cols2", JSON.stringify([...hiddenCols])); });
    l.append(c, document.createTextNode(" " + label)); $("colBox").append(l);
  }
  $("colMenu").addEventListener("keydown", (ev) => { if (ev.key === "Escape" && $("colMenu").open) { ev.stopPropagation(); $("colMenu").open = false; $("colMenu").firstElementChild.focus(); } });
}
function setSort(k, dir) { view.sort = SORTS[k] ? k : "status"; view.dir = dir === -1 ? -1 : 1; $("devSort").value = view.sort; store.set("wgdash-sort2", view.sort + ":" + view.dir); render(lastState); }

/* ---------- ultime ricerche: restano in questo browser ---------- */
const RECENT = 8;
let recent = [];
try { recent = JSON.parse(localStorage.getItem("wgdash-recent") || "[]").filter((x) => typeof x === "string" && x).slice(0, RECENT); } catch (e) { recent = []; }
function remember() {
  const q = $("devSearch").value.trim().slice(0, 60); if (q.length < 2 || !lastState || !lastState.peers.some(matches)) return;
  recent = [q, ...recent.filter((x) => x.toLowerCase() !== q.toLowerCase() && !q.toLowerCase().startsWith(x.toLowerCase()))].slice(0, RECENT); store.set("wgdash-recent", JSON.stringify(recent));
}
function setSearch(q) { $("devSearch").value = q; view.q = q.trim().toLowerCase(); render(lastState); }
function showRecent(open) {
  const box = $("recent"), l = open ? recent.filter((x) => x.toLowerCase() !== view.q) : []; box.hidden = !l.length; $("devSearch").setAttribute("aria-expanded", l.length ? "true" : "false"); if (!l.length) return;
  const wipe = el("button", "menu-item small", "Cancella le ultime ricerche"); wipe.type = "button"; wipe.addEventListener("click", () => { recent = []; store.set("wgdash-recent", "[]"); showRecent(false); $("devSearch").focus(); });
  box.replaceChildren(el("p", "vw-t", "Ultime ricerche"), ...l.map((q) => { const b = el("button", "menu-item one", q); b.type = "button"; b.addEventListener("click", () => { setSearch(q); remember(); showRecent(false); }); return b; }), wipe);
}

/* ---------- avvio ---------- */
const drawer = Drawer({
  step(id, dir) { const l = listNow(), i = l.findIndex((p) => p.id === id); return l.length ? l[(i + dir + l.length) % l.length].id : null; },
  change(id) { for (const [k, r] of rows) r.tr.classList.toggle("open", k === id); if (id && rows.get(id)) rows.get(id).tr.scrollIntoView({ block: "nearest" }); if (lastState && id) drawer.update(lastState); },
});
initChrome(); clientCfg().then((c) => { cfgNow = c; render(lastState); });
$("addBtn").addEventListener("click", startAdd);
{ const u = new URLSearchParams(location.search), q = (u.get("q") || "").trim().slice(0, 100), f = u.get("f"); if (q) { $("devSearch").value = q; view.q = q.toLowerCase(); } if (CHIPS.some((c) => c[0] === f)) view.st = f; }   // ricerca e filtro già scritti nell'indirizzo
{ const [k, d] = store.get("wgdash-sort2", "status:1").split(":"); setSort(k, +d); }
$("devSearch").addEventListener("input", (ev) => { view.q = ev.target.value.trim().toLowerCase(); render(lastState); showRecent(!view.q); });
$("devSearch").addEventListener("focus", () => showRecent(true));
$("devSearch").addEventListener("change", remember);
$("find").addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && !$("recent").hidden) { ev.stopPropagation(); showRecent(false); }
  else if (ev.key === "Enter" && ev.target === $("devSearch")) { remember(); showRecent(false); const l = listNow(); if (l.length === 1) drawer.open(l[0].id, $("devSearch")); }
  else if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && !$("recent").hidden) { ev.preventDefault(); ev.stopPropagation(); const l = [...$("recent").querySelectorAll("button")], i = l.indexOf(document.activeElement); l[(i + (ev.key === "ArrowDown" ? 1 : -1) + l.length) % l.length].focus(); }
});
document.addEventListener("click", (ev) => { if (!$("find").contains(ev.target)) showRecent(false); });
$("devSort").addEventListener("change", (ev) => setSort(ev.target.value));
$("devGroup").value = view.group = ["none", "status", "org", "country"].includes(store.get("wgdash-group", "none")) ? store.get("wgdash-group", "none") : "none";
$("devGroup").addEventListener("change", (ev) => { view.group = ev.target.value; store.set("wgdash-group", view.group); collapsed.clear(); render(lastState); });
for (const th of document.querySelectorAll("#devTable th[data-s]")) { const b = el("button", "th-btn", th.textContent); b.type = "button"; th.replaceChildren(b); b.addEventListener("click", () => setSort(th.dataset.s, view.sort === th.dataset.s ? -view.dir : 1)); }
buildColMenu(); applyCols();
lanes.on.push(() => render(lastState));
$("selAll").addEventListener("change", (ev) => { for (const p of listNow()) if (ev.target.checked) selected.add(p.id); else selected.delete(p.id); render(lastState); });
$("bulkClear").addEventListener("click", () => { selected.clear(); render(lastState); });
$("bulkSuspend").addEventListener("click", () => startBulk("suspend"));
$("bulkResume").addEventListener("click", () => startBulk("resume"));
$("bulkRemove").addEventListener("click", () => startBulk("remove"));
startPolling(poll, POLL_MS);
if (drawerAsked()) drawer.open(drawerAsked());
if (location.hash === "#aggiungi") { history.replaceState(null, "", location.pathname); startAdd(); }                 // arrivo da «Cerca o fai» o dalla Panoramica vuota
