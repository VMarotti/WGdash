"use strict";
/* Impostazioni: nuovi dispositivi, server, monitor di qualità, backup, rotazione chiave del server */
let S = null;                        // ultima risposta di /api/settings

function copyBtn(text) {
  const b = button("Copia", "ghost sm", async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = "Copiata"; } catch (e) { b.textContent = "Non copiabile"; }
    setTimeout(() => { b.textContent = "Copia"; }, 1500);
  });
  return b;
}

/* ---------- schede Server / Peer / Accesso LDAP ---------- */
const TABS = { server: ["tabServer", "paneServer"], peer: ["tabPeer", "panePeer"], ldap: ["tabLdap", "paneLdap"], off: ["tabOff", "paneOff"], api: ["tabApi", "paneApi"] };
function showTab(name) {
  if (!TABS[name]) name = "server";
  for (const k of Object.keys(TABS)) {
    const on = k === name, [t, p] = TABS[k];
    $(p).hidden = !on; $(t).classList.toggle("active", on); $(t).setAttribute("aria-selected", on ? "true" : "false");
  }
  try { history.replaceState(null, "", "#" + name); } catch (e) { /* ignora */ }
  if (name === "ldap" && !ldapLoaded) loadLdap();
  if (name === "off") loadOff();
  if (name === "api") { loadToken(); loadSonda(); loadCheckmk(true); }
}
const tabFromHash = () => location.hash.slice(1);
$("tabServer").addEventListener("click", () => showTab("server"));
$("tabPeer").addEventListener("click", () => showTab("peer"));
$("tabLdap").addEventListener("click", () => showTab("ldap"));
$("tabOff").addEventListener("click", () => showTab("off"));
$("tabApi").addEventListener("click", () => showTab("api"));
$("goServer").addEventListener("click", (ev) => { ev.preventDefault(); showTab("server"); });
let ldapLoaded = false;

/* ---------- caricamento ---------- */
const SRV_FIELDS = ["sHost", "sPort", "sMtu", "sKeep", "sAddr"];
/* rete scritta dall'utente -> { net: "10.0.0.0/24", server: "10.0.0.1", max: 253 } oppure null; il server prende il primo indirizzo utile */
function parseNet(v) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec((v || "").trim());
  if (!m) return null;
  const o = m.slice(1, 5).map(Number), p = Number(m[5]);
  if (o.some((x) => x > 255) || p < 16 || p > 30) return null;
  const ip = ((o[0] * 16777216) + (o[1] << 16) + (o[2] << 8) + o[3]) >>> 0;
  const size = 2 ** (32 - p), base = ip - (ip % size);
  const dot = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
  return { net: dot(base) + "/" + p, server: dot(base + 1), max: size - 3 };
}
function addrHint() {
  const n = parseNet($("sAddr").value);
  $("addrHint").textContent = n ? "Il server prenderà il primo indirizzo: " + n.server + " · fino a " + n.max + " dispositivi" : "";
}
$("sAddr").addEventListener("input", addrHint);
let unlockTimer = null;
function fillServer() {
  const sv = S.server;
  if (unlockTimer) { clearInterval(unlockTimer); unlockTimer = null; }
  if (!sv) { $("lockBox").hidden = false; $("lockBox").textContent = "Non riesco a leggere la configurazione del server."; SRV_FIELDS.forEach((i) => { $(i).disabled = true; }); $("sSave").disabled = true; $("rotBtn").disabled = true; return; }
  $("sHost").value = sv.endpoint_host || "";
  $("sPort").value = sv.listen_port || "";
  $("sMtu").value = sv.mtu || "";
  $("sKeep").value = sv.keepalive === null || sv.keepalive === undefined ? "" : sv.keepalive;
  $("sAddr").value = sv.subnet || "";
  addrHint();
  const n = sv.peer_count || 0, locked = !!sv.locked, win = n > 0 && !locked;
  // eccezione: endpoint ancora vuoto → si può indicare una volta anche con dei dispositivi
  const epOnly = locked && !sv.endpoint;
  for (const id of SRV_FIELDS) {
    const free = id === "sAddr" ? n === 0 : (!locked || (epOnly && id === "sHost"));
    $(id).disabled = !free;
    $(id).closest(".field").classList.toggle("locked", !free);
  }
  $("sSave").disabled = locked && !epOnly;
  $("rotBtn").disabled = locked;
  $("unlockBtn").hidden = !(n > 0 && locked);
  $("relockBtn").hidden = !win;
  const badge = $("lockBadge"), box = $("lockBox"), tm = $("unlockTimer");
  box.hidden = false; box.replaceChildren(); tm.textContent = "";
  box.classList.toggle("locked", locked); box.classList.toggle("unlocked", !locked);
  if (locked) {
    badge.textContent = "Bloccate: esistono dispositivi"; badge.className = "badge lockstate offline";
    box.append(el("b", "", n === 1 ? "Impostazioni bloccate: esiste 1 dispositivo. " : "Impostazioni bloccate: esistono " + n + " dispositivi. "),
      document.createTextNode("Endpoint, porta, MTU, keepalive e chiave del server non si possono modificare finché esiste anche un solo dispositivo. Per cambiarli serve lo sblocco protetto (password + parola SBLOCCO); la rete della VPN si cambia solo eliminando tutti i dispositivi."));
    if (epOnly) box.append(el("div", "", "L'endpoint pubblico non è ancora indicato: puoi impostarlo una volta senza sblocco."));
  } else if (win) {
    badge.className = "badge lockstate online";
    box.append(el("b", "", "Sbloccate temporaneamente. "),
      document.createTextNode("Puoi modificare endpoint, porta, MTU, keepalive o ruotare la chiave: dopo la prima modifica riuscita (o allo scadere del tempo) si richiudono. I dispositivi già configurati dovranno essere riconfigurati (Rigenera chiave)."));
    const end = Date.now() + (sv.unlock_left || 0) * 1000;
    const tick = () => {
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      badge.textContent = "Sbloccate: si richiudono tra " + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
      tm.textContent = "";
      if (left <= 0) { clearInterval(unlockTimer); unlockTimer = null; load(); }
    };
    tick(); unlockTimer = setInterval(tick, 1000);
  } else {
    badge.textContent = "Sbloccate: nessun dispositivo"; badge.className = "badge lockstate online";
    box.append(el("b", "", "Prima configurazione. "),
      document.createTextNode("Finché non crei dispositivi puoi impostare e cambiare questi valori. Dal primo dispositivo creato in poi si bloccano. Imposta l'endpoint prima di creare il primo dispositivo."));
  }
  $("srvNote").textContent = locked ? "" : "Cambiando l'MTU, la regola TCPMSS in wg0.conf viene riallineata (MTU − 40). Il keepalive vale per tutti i dispositivi. MTU e keepalive finiscono automaticamente nella configurazione di ogni client.";
}

$("unlockBtn").addEventListener("click", () => {
  confirmDlg({
    title: "Sbloccare le impostazioni del server?", label: "Sblocca", danger: true,
    text: "Per qualche minuto potrai modificare endpoint, porta, MTU, keepalive o ruotare la chiave del server, anche con dei dispositivi presenti. Dopo la prima modifica riuscita (o allo scadere del tempo) tutto si richiude. L'operazione è registrata nel registro.",
    warn: "Cambiare questi valori interrompe i dispositivi già configurati finché non vengono riconfigurati (Rigenera chiave). La rete della VPN resta bloccata. Per confermare scrivi SBLOCCO e la tua password.",
    build: () => { const c = field("Scrivi SBLOCCO per confermare", "text", { required: true, autocomplete: "off" }); return { nodes: [c.wrap], c, focus: c.input }; },
    run: (password, x) => post("/api/server/unlock", { confirm: x.c.input.value.trim(), password }),
    done: load,
  });
});
$("relockBtn").addEventListener("click", () => {
  confirmDlg({ title: "Richiudere le impostazioni?", label: "Blocca di nuovo", run: (password) => post("/api/server/lock", { password }), done: load });
});

async function load() {
  try {
    S = await api("/api/settings");
    setLive("ok", "in diretta");
  } catch (e) { setLive("bad", "errore"); setBanner("Impossibile leggere le impostazioni: " + e.message); return; }
  setBanner("");
  const c = S.client;
  $("fDns").value = (c.dns || []).join(", ");
  $("fAllowed").value = c.allowed_ips;
  $("idleSel").value = String(c.idle_minutes || 60);
  renderPower();
  fillServer();

  const kv = (dl, k, v, node) => { dl.append(el("dt", "", k)); const dd = el("dd", node ? "mono key-line" : ""); if (node) { dd.append(el("span", "", v), copyBtn(v)); } else dd.textContent = v; dl.append(dd); };
  const km = $("keyMeta"); km.replaceChildren();
  kv(km, "Chiave pubblica del server", S.server_public_key || "—", !!S.server_public_key);
  const sv = S.server || {};
  const im = $("inhMeta"); im.replaceChildren();
  kv(im, "Endpoint", sv.endpoint || "non ancora impostato");
  kv(im, "MTU", sv.mtu ? String(sv.mtu) : "—");
  kv(im, "Keepalive", sv.keepalive === null || sv.keepalive === undefined ? "—" : sv.keepalive + " s");
  kv(im, "Rete della VPN", sv.subnet ? sv.subnet + " (server " + (sv.address || "").split("/")[0] + ")" : "—");
  kv(im, "Dispositivi", sv.max_peers !== undefined ? (sv.peer_count || 0) + " / " + sv.max_peers : String(sv.peer_count || 0));
  const sm = $("srvMeta"); sm.replaceChildren();
  kv(sm, "MTU attuale (interfaccia)", S.mtu_live ? String(S.mtu_live) : "—");
  kv(sm, "MSS clamp in wg0.conf", sv.clamp && sv.clamp.length ? sv.clamp.join(", ") : "non trovato");
  setSwitch($("qSwitch"), !!c.quality_probe);
  $("qInt").value = String(c.quality_interval || 30);
  const q = S.quality;
  $("qNote").textContent = !S.ping_available ? "Il comando ping non è installato sul server (pacchetto iputils)."
    : q.error ? "Ultimo errore del ping: " + q.error + " (serve il permesso CAP_NET_RAW nell'unità del servizio)."
    : q.last ? "Ultimo giro di misure: " + fmtAge(Math.floor(Date.now() / 1000) - q.last) + "." : "In attesa della prima misura.";

  $("rotInfo").textContent = c.server_key_rotated ? "Ultima rotazione: " + fmtDate(c.server_key_rotated) + "." : "Chiave mai ruotata da questa dashboard.";
  loadBackups();
}

/* ---------- peer: valori predefiniti dei nuovi dispositivi ---------- */
$("clientForm").addEventListener("submit", (ev) => {
  ev.preventDefault();
  confirmDlg({
    title: "Salvare i valori predefiniti dei nuovi dispositivi?", label: "Salva",
    text: "I dispositivi già configurati non cambiano.",
    run: (password) => post("/api/settings/save", {
      dns: $("fDns").value.split(",").map((x) => x.trim()).filter(Boolean),
      allowed_ips: $("fAllowed").value.trim(), password,
    }),
    done: load,
  });
});

/* ---------- server: valori dell'interfaccia (solo se non esistono dispositivi) ---------- */
const num = (id) => { const v = $(id).value.trim(); return v === "" ? NaN : Number(v); };
$("serverForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const sv = S && S.server;
  if (!sv) return;
  const epOnly = sv.locked && !sv.endpoint;
  if (sv.locked && !epOnly) { setBanner("Impostazioni bloccate: usa «Sblocca le impostazioni»."); return; }
  const body = {}, lines = [];
  const host = $("sHost").value.trim(), port = num("sPort"), mtu = num("sMtu"), ka = num("sKeep"), addr = $("sAddr").value.trim();
  const portChanged = !sv.locked && !Number.isNaN(port) && port !== sv.listen_port;
  if (host !== (sv.endpoint_host || "") || (portChanged && sv.endpoint)) {
    if (!host) { setBanner("Indica l'endpoint pubblico."); setTimeout(() => setBanner(""), 3500); return; }
    body.endpoint_host = host;
    lines.push("Endpoint → " + host + ":" + (!sv.locked && !Number.isNaN(port) ? port : sv.listen_port));
  }
  if (!sv.locked) {
    if (!Number.isNaN(port) && port !== sv.listen_port) { body.listen_port = port; lines.push("Porta UDP → " + port); }
    if (!Number.isNaN(mtu) && mtu !== sv.mtu) { body.mtu = mtu; lines.push("MTU → " + mtu); }
    if (!Number.isNaN(ka) && ka !== sv.keepalive) { body.keepalive = ka; lines.push("Keepalive → " + ka + " s"); }
  }
  const parsed = parseNet(addr);
  if ((sv.peer_count || 0) === 0 && addr && !parsed) { setBanner("Rete non valida: usa il formato 10.0.0.0/24 (prefisso da /16 a /30)."); setTimeout(() => setBanner(""), 5000); return; }
  const addrChanged = (sv.peer_count || 0) === 0 && !!parsed && parsed.net !== sv.subnet;
  if (addrChanged) {
    try { const plan = await api("/api/subnet-plan?address=" + encodeURIComponent(parsed.net)); if (plan.blockers.length) { setBanner(plan.blockers.join(" ")); setTimeout(() => setBanner(""), 7000); return; } }
    catch (e) { setBanner(e.message); setTimeout(() => setBanner(""), 7000); return; }
    setBanner("");
    lines.push("Rete della VPN → " + parsed.net + " (server " + parsed.server + ")");
  }
  if (!lines.length) { setBanner("Nessuna modifica da applicare."); setTimeout(() => setBanner(""), 2500); return; }
  confirmDlg({
    title: "Applicare al server?", label: "Applica",
    text: lines.join(" · ") + ". Viene salvato un backup e la modifica è applicata a caldo.",
    warn: "Dal primo dispositivo creato questi valori si bloccano e non potranno più essere cambiati senza eliminare tutti i dispositivi." + (body.listen_port ? " Apri la nuova porta UDP sul firewall/NAT." : ""),
    run: async (password) => {
      let res = {};
      if (addrChanged) res = await post("/api/server/subnet", { address: parsed.net, password, peers: [] });
      if (Object.keys(body).length) res = await post("/api/server/set", Object.assign(body, { password }));
      return res;
    },
    after: () => {
      openDlg("Fatto");
      dlgBody.append(el("p", "dlg-note", "Impostazioni del server applicate."));
      dlgActions.append(button("Chiudi", "", () => dlg.close()));
      load();
    },
  });
});

/* ---------- interruttori ---------- */
function setSwitch(sw, on) { sw.setAttribute("aria-checked", on ? "true" : "false"); }
const isOn = (sw) => sw.getAttribute("aria-checked") === "true";

/* ---------- interfaccia VPN: spegni chiedendo per quanto ---------- */
const DURATIONS = [[3600, "1 ora"], [10800, "3 ore"], [43200, "12 ore"], [86400, "1 giorno"], [259200, "3 giorni"], [604800, "7 giorni"], [1296000, "15 giorni"], [0, "Fino a nuovo ordine"]];
function renderPower() {
  const v = S.vpn || {}, off = !!v.disabled;
  const badge = $("pwBadge");
  badge.textContent = off ? "Disattivata" : (v.interface_up ? "Attiva" : "Non attiva");
  badge.className = "badge " + (off || !v.interface_up ? "offline" : "online");
  $("pwText").textContent = off
    ? "Disattivata " + (v.until ? "fino al " + new Date(v.until * 1000).toLocaleString("it-IT", { day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" }) + ", poi torna su da sola." : "fino a nuovo ordine.")
    : "Attiva: i dispositivi possono collegarsi.";
  setSwitch($("pwSwitch"), !off);
}
$("pwSwitch").addEventListener("click", () => {
  if (!S) return;
  if (isOn($("pwSwitch"))) {
    confirmDlg({
      title: "Disattivare l'interfaccia VPN?", label: "Disattiva", danger: true,
      text: "Per quanto tempo deve restare spenta? Alla scadenza si riattiva da sola.",
      warn: "Tutti i dispositivi collegati perderanno la connessione.",
      build: () => {
        const grid = el("div", "dur-grid");
        DURATIONS.forEach(([sec, label], i) => {
          const l = el("label"), r = el("input"); r.type = "radio"; r.name = "dur"; r.value = String(sec); r.checked = i === 0;
          l.append(r, el("span", "", label)); grid.append(l);
        });
        return { nodes: [grid], get: () => parseInt((grid.querySelector("input:checked") || {}).value || "3600", 10) };
      },
      run: (password, extra) => post("/api/vpn/disable", { seconds: extra.get(), password }),
      done: load,
    });
  } else {
    confirmDlg({
      title: "Riattivare l'interfaccia VPN?", label: "Riattiva",
      run: (password) => post("/api/vpn/enable", { password }),
      done: load,
    });
  }
});

/* ---------- monitor di qualità ---------- */
$("qSwitch").addEventListener("click", () => {
  if (!S) return;
  const next = !isOn($("qSwitch"));
  confirmDlg({
    title: next ? "Attivare il monitor di qualità?" : "Spegnere il monitor di qualità?", label: next ? "Attiva" : "Spegni",
    run: (password) => post("/api/settings/save", { quality_probe: next, password }),
    done: load,
  });
});
$("qualityForm").addEventListener("submit", (ev) => {
  ev.preventDefault();
  confirmDlg({
    title: "Salvare l'intervallo?", label: "Salva",
    run: (password) => post("/api/settings/save", { quality_interval: parseInt($("qInt").value, 10), password }),
    done: load,
  });
});

$("idleForm").addEventListener("submit", (ev) => {
  ev.preventDefault();
  confirmDlg({
    title: "Salvare il tempo di disconnessione?", label: "Salva",
    text: "Vale subito per tutte le sessioni aperte: chi è inattivo da più del nuovo limite viene disconnesso.",
    run: (password) => post("/api/settings/save", { idle_minutes: parseInt($("idleSel").value, 10), password }),
    done: load,
  });
});

/* ---------- backup ---------- */
function fmtBk(name) {
  const m = /^wg0\.conf\.(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(name);
  return m ? m[3] + "/" + m[2] + "/" + m[1] + " " + m[4] + ":" + m[5] + ":" + m[6] : name;
}
async function loadBackups() {
  const body = $("bkBody");
  try {
    const r = await api("/api/backups");
    body.replaceChildren();
    if (!r.backups.length) { const tr = el("tr"); const td = el("td", "empty", "Nessun backup ancora."); td.colSpan = 4; tr.append(td); body.append(tr); }
    for (const b of r.backups) {
      const tr = el("tr");
      const act = el("td", "r");
      act.append(
        button("Differenze", "ghost sm", () => showDiff(b)),
        button("Ripristina", "ghost sm", () => startRestore(b)),
        button("Elimina", "ghost sm danger-text", () => startDelete(b)),
      );
      tr.append(el("td", "num", fmtBk(b.name)), el("td", "num r", b.peers + (b.suspended ? " (" + b.suspended + " sospesi)" : "")), el("td", "num r", fmtBytes(b.size)), act);
      body.append(tr);
    }
  } catch (e) { body.replaceChildren(); const tr = el("tr"); const td = el("td", "empty", "Impossibile leggere i backup: " + e.message); td.colSpan = 4; tr.append(td); body.append(tr); }
}

async function showDiff(b, then) {
  openDlg("Differenze con la configurazione attuale", null, true);
  let d;
  try { d = await api("/api/backups/diff?name=" + encodeURIComponent(b.name)); }
  catch (e) { dlgError(e.message); dlgActions.append(button("Chiudi", "", () => dlg.close())); return; }
  dlgBody.append(el("p", "dlg-note", "Backup del " + fmtBk(b.name) + " confrontato con la configurazione attuale. Righe con «−» = presenti nel backup, «+» = presenti ora. Le chiavi private e le PSK sono nascoste (si vede solo un'impronta per capire se sono cambiate)."));
  if (d.identical) dlgBody.append(el("p", "dlg-note", "Il backup è identico alla configurazione attuale."));
  else {
    if (d.restore_adds.length) dlgBody.append(el("p", "dlg-note", "Ripristinando verrebbero ri-aggiunti: " + d.restore_adds.join(", ") + "."));
    if (d.restore_removes.length) dlgBody.append(el("p", "dlg-note warn", "Ripristinando verrebbero rimossi: " + d.restore_removes.join(", ") + "."));
    const pre = el("pre", "diff");
    for (const line of d.diff) {
      const cls = line.startsWith("+++") || line.startsWith("---") ? "meta" : line.startsWith("@@") ? "hunk" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "";
      pre.append(el("span", cls, line + "\n"));
    }
    if (d.truncated) pre.append(el("span", "hunk", "… (differenze troncate)\n"));
    dlgBody.append(pre);
  }
  dlgActions.append(button("Chiudi", "ghost", () => dlg.close()), button("Ripristina questo backup…", "", () => startRestore(b)));
}
function startRestore(b) {
  confirmDlg({
    title: "Ripristinare questo backup?", label: "Ripristina", danger: true,
    text: "Backup del " + fmtBk(b.name) + " (" + b.peers + " dispositivi). La configurazione attuale viene salvata come nuovo backup e il ripristino è applicato a caldo.",
    warn: "Dispositivi aggiunti dopo quel backup spariranno; quelli rimossi tornano. Controlla prima le «Differenze».",
    back: () => showDiff(b),
    run: (password) => post("/api/backups/restore", { name: b.name, password }),
    done: () => { loadBackups(); load(); },
  });
}
function startDelete(b) {
  confirmDlg({
    title: "Eliminare il backup?", label: "Elimina", danger: true,
    text: "Il backup del " + fmtBk(b.name) + " verrà cancellato definitivamente dal server.",
    run: (password) => post("/api/backups/delete", { name: b.name, password }),
    done: loadBackups,
  });
}
$("bkNow").addEventListener("click", () => {
  confirmDlg({ title: "Creare un backup ora?", label: "Crea backup", run: (password) => post("/api/backups/create", { password }), done: loadBackups });
});

/* ---------- rotazione della chiave del server ---------- */
$("rotBtn").addEventListener("click", () => {
  confirmDlg({
    title: "Ruotare la chiave del server?", label: "Ruota la chiave", danger: true,
    text: "Verrà generata una nuova chiave privata del server e applicata subito. Tutti i dispositivi perderanno la connessione finché non avranno una nuova configurazione.",
    warn: "Prima di procedere assicurati di avere in mano i dispositivi (o di poterli raggiungere): uno alla volta dovrai usare «Rigenera chiave» nella pagina Dispositivi. Per confermare scrivi RUOTA e la tua password.",
    build: () => { const c = field("Scrivi RUOTA per confermare", "text", { required: true, autocomplete: "off" }); return { nodes: [c.wrap], c, focus: c.input }; },
    run: (password, x) => post("/api/server/rotate-key", { confirm: x.c.input.value.trim(), password }),
    after: (res) => {
      openDlg("Chiave del server ruotata");
      dlgBody.append(el("p", "dlg-note", "Nuova chiave pubblica del server:"));
      const k = el("p", "mono key-line"); k.append(el("span", "", res.public_key), copyBtn(res.public_key));
      dlgBody.append(k, el("p", "dlg-note", "Ora vai su Dispositivi e rigenera la chiave di ciascun dispositivo: i QR conterranno già la nuova chiave del server."));
      dlgActions.append(button("Chiudi", "ghost", () => dlg.close()), button("Vai ai dispositivi", "", () => { location.href = "/devices.html"; }));
      load();
    },
  });
});

/* ---------- accesso LDAP ---------- */
let L = null, ldapOn = false;
function setLdapSwitch(on) {
  ldapOn = on;
  $("ldSwitch").setAttribute("aria-checked", on ? "true" : "false");
}
$("ldSwitch").addEventListener("click", () => setLdapSwitch(!ldapOn));
async function loadLdap() {
  let users;
  try { L = await api("/api/ldap"); users = await api("/api/users"); }
  catch (e) { setBanner("Impossibile leggere le impostazioni LDAP: " + e.message); return; }
  ldapLoaded = true;
  setBanner("");
  $("ldUri").value = L.uri || ""; $("ldBase").value = L.base_dn || ""; $("ldAttr").value = L.user_attr || "uid";
  $("ldGroup").value = L.group_dn || ""; $("ldBind").value = L.bind_dn || ""; $("ldBindPw").value = ""; $("ldCa").value = "";
  $("ldPwHint").textContent = L.has_secret ? "Già salvata: lasciala vuota per non cambiarla." : "Non ancora impostata.";
  $("ldCaHint").textContent = L.has_ca ? "CA salvata (SHA-256 " + (L.ca_fingerprint || "").slice(0, 16) + "…). Incollane un'altra solo per sostituirla." :
    "Nessuna CA salvata: vale solo il deposito certificati del sistema. Con FreeIPA incolla /etc/ipa/ca.crt.";
  const sel = $("ldEmerg"); sel.replaceChildren();
  const local = (users.users || []).slice();
  for (const u of local) { const o = el("option", "", u); o.value = u; sel.append(o); }
  if (L.emergency_user && local.includes(L.emergency_user)) sel.value = L.emergency_user;
  setLdapSwitch(!!L.enabled);
  const b = $("ldBadge");
  b.textContent = L.enabled ? "Attivo" : "Spento"; b.className = "badge " + (L.enabled ? "online" : "offline");
  $("ldHint").textContent = ldapHint(L);
}
/* una riga sullo stato: cosa manca o cosa fare adesso */
function ldapHint(c) {
  if (c.enabled) return "Attivo: entrano gli utenti del gruppo indicato. Se la directory non risponde si entra con l'utente di emergenza (" + (c.emergency_user || "non scelto") + ").";
  const missing = [];
  if (!c.uri) missing.push("server"); if (!c.base_dn) missing.push("Base DN"); if (!c.group_dn) missing.push("gruppo");
  if (!c.bind_dn) missing.push("account di ricerca"); if (!c.has_secret) missing.push("password dell'account di ricerca");
  if (missing.length) return "Mancano ancora: " + missing.join(", ") + ".";
  return "La configurazione è completa ma l'accesso LDAP è spento. Per usarla accendi l'interruttore e premi Salva con un utente del gruppo.";
}
const STEP_ADVICE = {
  "Connessione e TLS": "Cosa fare: controlla indirizzo e porta (636 con ldaps://, 389 con ldap://), che il firewall lasci passare il TCP (non solo UDP) e che nel campo CA ci sia il certificato della tua CA (con FreeIPA: /etc/ipa/ca.crt). Il nome nell'indirizzo deve coincidere con quello del certificato.",
  "Accesso con l'account di ricerca": "Cosa fare: ricontrolla DN e password dell'account di ricerca (con FreeIPA: uid=…,cn=sysaccounts,cn=etc,…).",
  "Ricerca dell'utente": "Cosa fare: usa il nome utente della directory (con FreeIPA l'uid, non l'e-mail) e controlla Base DN e attributo del nome utente.",
  "Appartenenza al gruppo": "Cosa fare: aggiungi l'utente al gruppo indicato oppure correggi il DN del gruppo.",
  "Gruppo autorizzato": "Cosa fare: controlla che il DN del gruppo sia scritto esattamente come nella directory.",
  "Verifica della password": "Cosa fare: la password è errata oppure l'account è scaduto o bloccato nella directory.",
};
function ldapFields() {
  const o = { uri: $("ldUri").value.trim(), base_dn: $("ldBase").value.trim(), user_attr: $("ldAttr").value.trim() || "uid",
    group_dn: $("ldGroup").value.trim(), bind_dn: $("ldBind").value.trim(), emergency_user: $("ldEmerg").value };
  if ($("ldBindPw").value) o.bind_password = $("ldBindPw").value;
  if ($("ldCa").value.trim()) o.ca_pem = $("ldCa").value.trim();
  return o;
}
function testUserFields(required) {
  const u = field("Utente LDAP di prova (deve far parte del gruppo)", "text", { required, autocomplete: "off", maxLength: 64, spellcheck: false });
  const p = field("Password di quell'utente", "password", { required, autocomplete: "new-password", maxLength: 256 });
  return { nodes: [u.wrap, p.wrap], u, p, focus: u.input };
}
function showSteps(res) {
  openDlg(res.ok ? "Prova riuscita" : "Prova non riuscita");
  const ul = el("ul", "steps");
  for (const s of res.steps || []) {
    const li = el("li", s.ok ? "ok" : "ko");
    li.append(el("b", "", (s.ok ? "✔ " : "✘ ") + s.step));
    if (s.detail) li.append(el("span", "", " - " + s.detail));
    ul.append(li);
  }
  dlgBody.append(ul);
  const bad = (res.steps || []).find((s) => !s.ok);
  const advice = bad && STEP_ADVICE[bad.key || bad.step]; if (advice) dlgBody.append(el("p", "dlg-note", advice));
  dlgActions.append(button("Chiudi", "", () => dlg.close()));
}
$("ldTest").addEventListener("click", () => {
  confirmDlg({
    title: "Prova la configurazione LDAP", label: "Prova",
    text: "Controlla connessione cifrata, account di ricerca e gruppo. Se indichi anche un utente verifica ricerca, appartenenza al gruppo e password. Non salva nulla.",
    build: () => testUserFields(false),
    run: (password, x) => post("/api/ldap/test", Object.assign(ldapFields(), { test_user: x.u.input.value.trim(), test_password: x.p.input.value, password })),
    after: showSteps,
  });
});
$("ldSave").addEventListener("click", () => {
  const on = ldapOn, wasOn = !!(L && L.enabled);
  confirmDlg({
    title: on ? "Salva e attiva l'accesso LDAP" : "Salva le impostazioni LDAP", label: "Salva",
    text: on ? "Per attivare l'accesso LDAP indica un utente della directory che fa parte del gruppo: la prova deve riuscire, altrimenti non viene salvato nulla." : (wasOn ? "L'accesso LDAP verrà spento: tornano validi gli utenti locali." : "L'accesso LDAP resta spento."),
    warn: on ? "Attenzione: appena salvi, tutte le sessioni degli utenti locali (tranne l'utente di emergenza) si chiudono e dovrai rientrare con le credenziali LDAP." : "",
    build: () => testUserFields(on),
    run: (password, x) => post("/api/ldap/save", Object.assign(ldapFields(), { enabled: on, test_user: x.u.input.value.trim(), test_password: x.p.input.value, password })),
    after: async () => {
      let alive = true;
      try { await api("/api/me"); } catch (e) { alive = false; }
      if (!alive) return;
      dlg.close(); loadLdap();
    },
  });
});


/* ---------- copie e registro fuori dal server ---------- */
let OF = null, ofCopyOn = false, ofSlOn = false;
function setOfSwitch(id, on) { $(id).setAttribute("aria-checked", on ? "true" : "false"); }
$("ofCopySwitch").addEventListener("click", () => { ofCopyOn = !ofCopyOn; setOfSwitch("ofCopySwitch", ofCopyOn); });
$("ofSlSwitch").addEventListener("click", () => { ofSlOn = !ofSlOn; setOfSwitch("ofSlSwitch", ofSlOn); });
function badgeSet(id, on, okText, offText) { const b = $(id); b.textContent = on ? okText : offText; b.className = "badge " + (on ? "online" : "offline"); }
async function loadOff() {
  try { OF = await api("/api/offsite"); }
  catch (e) { setBanner("Impossibile leggere le impostazioni delle copie: " + e.message); return; }
  setBanner("");
  const c = OF.config, st = OF.status;
  $("ofDir").value = c.copy_dir || ""; $("ofKeep").value = c.copy_keep;
  $("ofSlHost").value = c.syslog_host || ""; $("ofSlPort").value = c.syslog_port; $("ofSlProto").value = c.syslog_proto;
  ofCopyOn = !!c.copy_enabled; ofSlOn = !!c.syslog_enabled;
  setOfSwitch("ofCopySwitch", ofCopyOn); setOfSwitch("ofSlSwitch", ofSlOn);
  badgeSet("ofCopyBadge", ofCopyOn && !st.copy.error, "Attiva", ofCopyOn ? "Problema" : "Spenta");
  badgeSet("ofSlBadge", ofSlOn && !st.syslog.error, "Attivo", ofSlOn ? "Problema" : "Spento");
  const ago = (t) => fmtAge(Math.max(0, OF.now - t));
  let cs = "";
  if (!ofCopyOn) cs = "Spenta. Quando la attivi, la prima copia parte entro pochi secondi.";
  else if (st.copy.error) cs = "Ultimo tentativo non riuscito: " + st.copy.error + " Cosa fare: controlla che il NAS sia montato (mount | grep nas) e che la cartella sia scrivibile da root; riproverà da solo ogni 2 minuti.";
  else if (st.copy.name) cs = "Ultima copia: " + ago(st.copy.ok_at) + " · " + st.copy.name + ".";
  else if (st.copy.ok_at) cs = "La cartella risponde; nessuna novità da copiare dall'ultima copia.";
  else cs = "In attesa della prima copia…";
  $("ofCopyState").textContent = cs;
  let ss = "";
  if (!ofSlOn) ss = "Spento.";
  else if (st.syslog.error) ss = st.syslog.error + ". Cosa fare: controlla indirizzo, porta e firewall verso il server syslog (con TCP il server deve essere in ascolto).";
  else if (st.syslog.sent) ss = st.syslog.sent + " righe inviate da quando il servizio è partito; ultima: " + ago(st.syslog.ok_at) + ".";
  else ss = "Attivo: invierà la prossima riga di registro. Con UDP non c'è conferma di ricezione.";
  $("ofSlState").textContent = ss;
}
function offFields() {
  return { copy_enabled: ofCopyOn, copy_dir: $("ofDir").value.trim(), copy_keep: parseInt($("ofKeep").value, 10) || 0,
    syslog_enabled: ofSlOn, syslog_host: $("ofSlHost").value.trim(), syslog_port: parseInt($("ofSlPort").value, 10) || 0,
    syslog_proto: $("ofSlProto").value };
}
$("ofSave").addEventListener("click", () => confirmDlg({
  title: "Salva copie e registro", label: "Salva",
  text: "Se la copia automatica è attiva, la cartella viene controllata subito e deve essere un montaggio di rete scrivibile.",
  run: (password) => post("/api/offsite/save", Object.assign(offFields(), { password })),
  after: () => { dlg.close(); loadOff(); },
}));
function testRun(what) {
  const f = offFields();
  return (password) => post("/api/offsite/test", { what, copy_dir: f.copy_dir, syslog_host: f.syslog_host, syslog_port: f.syslog_port, syslog_proto: f.syslog_proto, password });
}
$("ofCopyTest").addEventListener("click", () => confirmDlg({
  title: "Prova la cartella", label: "Prova", text: "Scrive e subito cancella un piccolo file di prova nella cartella indicata. Non salva nulla.",
  run: testRun("copy"), after: showSteps,
}));
$("ofSlTest").addEventListener("click", () => confirmDlg({
  title: "Messaggio di prova", label: "Invia", text: "Invia una riga di prova al server syslog indicato. Non salva nulla.",
  run: testRun("syslog"), after: showSteps,
}));
$("ofCopyNow").addEventListener("click", () => confirmDlg({
  title: "Copia adesso", label: "Copia", text: "Copia subito wg0.conf nella cartella salvata (anche se non è cambiato).",
  run: (password) => post("/api/offsite/copy-now", { password }),
  after: () => { dlg.close(); loadOff(); },
}));

/* ---------- 8.5.2: token di sola lettura per altri programmi ---------- */
let RT = null;
async function loadToken() {
  try { RT = await api("/api/readtoken"); }
  catch (e) { setBanner("Impossibile leggere lo stato del token: " + e.message); return; }
  setBanner("");
  $("rtUrl").textContent = location.origin + "/api/v1/peer-names";
  badgeSet("rtBadge", RT.enabled, "Attivo", "Nessun token");
  $("rtRevoke").hidden = !RT.enabled;
  $("rtCreate").textContent = RT.enabled ? "Crea un token nuovo…" : "Crea il token…";
  if (RT.enabled) {
    $("rtLabel").value = RT.label || ""; $("rtNets").value = (RT.allowed || []).join(", ");
    let t = "Creato " + fmtAge(Math.max(0, RT.now - RT.created)) + (RT.by ? " da " + RT.by : "") + " · inizia con " + (RT.hint || "?") +
      " · accettato da " + ((RT.allowed || []).length ? RT.allowed.join(", ") : "qualsiasi indirizzo") + ". ";
    t += RT.last_used ? "Ultima lettura: " + fmtAge(Math.max(0, RT.now - RT.last_used)) + " da " + RT.last_ip + "." : "Nessuna lettura da quando la dashboard è ripartita.";
    $("rtState").textContent = t;
  } else {
    $("rtState").textContent = "Nessun token: nessun programma può leggere i nomi.";
  }
}
function showToken(res) {
  dlgBody.replaceChildren(); dlgActions.replaceChildren(); dlgError("");
  $("dlgTitle").textContent = "Token creato";
  dlgBody.append(el("p", "dlg-note", "Copialo adesso nel programma che deve leggere i nomi: non verrà più mostrato. Chiudendo questa finestra sparisce anche dalla pagina."));
  const ta = el("textarea", "conf mono"); ta.readOnly = true; ta.rows = 2; ta.value = res.token; ta.setAttribute("aria-label", "Token");
  dlgBody.append(ta);
  const copy = button("Copia", "ghost", async () => {
    try { await navigator.clipboard.writeText(res.token); copy.textContent = "Copiato"; }
    catch (e) { ta.select(); copy.textContent = "Selezionato: premi Ctrl+C"; }
  });
  dlgActions.append(copy, button("Chiudi", "", () => { ta.value = ""; dlg.close(); loadToken(); }));
  dlg.addEventListener("close", () => { ta.value = ""; }, { once: true });
  ta.focus(); ta.select();
}
$("rtCreate").addEventListener("click", () => confirmDlg({
  title: RT && RT.enabled ? "Crea un token nuovo" : "Crea il token di sola lettura", label: "Crea",
  text: "Il token permette di leggere solo nome, indirizzo VPN e stato sospeso dei dispositivi.",
  warn: RT && RT.enabled ? "Il token attuale smette subito di funzionare: dovrai inserire quello nuovo nel programma." : "",
  run: (password) => post("/api/readtoken/create", { label: $("rtLabel").value.trim(), allowed: $("rtNets").value.trim(), password }),
  after: showToken,
}));
$("rtRevoke").addEventListener("click", () => confirmDlg({
  title: "Revoca il token", label: "Revoca", danger: true,
  text: "Il programma che usa il token non potrà più leggere i nomi dei dispositivi.",
  run: (password) => post("/api/readtoken/revoke", { password }),
  after: () => { dlg.close(); loadToken(); },
}));

/* ---------- 9.1: collegamento a sondanet ---------- */
async function loadSonda() {
  let url;
  try { url = (await api("/api/client-config")).sondanet_url || ""; } catch (e) { setBanner("Impossibile leggere l'indirizzo di sondanet: " + e.message); return; }
  $("snUrl").value = url;
  badgeSet("snBadge", !!url, "Attivo", "Non impostato");
}
$("snForm").addEventListener("submit", (ev) => { ev.preventDefault(); $("snSave").click(); });
$("snSave").addEventListener("click", () => confirmDlg({
  title: "Salva il collegamento", label: "Salva", text: $("snUrl").value.trim() ? "Nella scheda dei dispositivi comparirà «Apri Sondanet»." : "Il collegamento sparisce dalla scheda dei dispositivi.",
  run: (password) => post("/api/settings/save", { sondanet_url: $("snUrl").value.trim(), password }),
  after: () => { dlg.close(); loadSonda(); },
}));

/* ---------- 9.3: temperatura del nodo letta da Checkmk ---------- */
async function loadCheckmk(fill) {
  let c;
  try { c = await api("/api/checkmk"); } catch (e) { setBanner("Impossibile leggere il collegamento a Checkmk: " + e.message); return; }
  if (fill) { $("cmUrl").value = c.url; $("cmUser").value = c.user; $("cmHost").value = c.host; $("cmSecret").value = ""; }
  $("cmSecret").placeholder = c.has_secret ? "salvato: lascia vuoto per non cambiarlo" : "";
  $("cmOff").hidden = !c.enabled;
  badgeSet("cmBadge", c.enabled && c.state === "ok", "Attivo", c.enabled ? "Non riesce a leggere" : "Non impostato");
  const r = c.reading;
  $("cmState").textContent = !c.enabled ? "" : (c.error ? c.error + " " : "") + (r ? "Ultima misura: " + r.c.toFixed(1).replace(".", ",") + " °C sul nodo " + r.node + " (servizio «" + r.service + "»), " + fmtAge(Math.max(0, c.now - r.t)) + "." : "");
}
$("cmForm").addEventListener("submit", (ev) => { ev.preventDefault(); $("cmSave").click(); });
$("cmSave").addEventListener("click", () => confirmDlg({
  title: "Prova e salva il collegamento", label: "Prova e salva", text: "wgdash chiede subito la temperatura a Checkmk. Se qualcosa non va non salva nulla e ti dice che cosa manca.",
  run: (password) => post("/api/checkmk/save", { url: $("cmUrl").value.trim(), user: $("cmUser").value.trim(), secret: $("cmSecret").value, host: $("cmHost").value.trim(), password }),
  after: () => { dlg.close(); loadCheckmk(true); },
}));
$("cmOff").addEventListener("click", () => confirmDlg({
  title: "Togli il collegamento a Checkmk", label: "Togli", danger: true, text: "L'anello della temperatura resta vuoto e il segreto viene cancellato dal server.",
  run: (password) => post("/api/checkmk/save", { url: "", password }),
  after: () => { dlg.close(); loadCheckmk(true); },
}));

initChrome();
showTab(tabFromHash());
window.addEventListener("hashchange", () => showTab(tabFromHash()));
load();
