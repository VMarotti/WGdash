"use strict";
/* Impostazioni: nuovi dispositivi, server, monitor di qualità, backup, rotazione chiave del server */
let S = null;                        // ultima risposta di /api/settings

function copyBtn(text) {
  const b = button("Copy", "ghost sm", async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = "Copied"; } catch (e) { b.textContent = "Cannot be copied"; }
    setTimeout(() => { b.textContent = "Copy"; }, 1500);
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
  $("addrHint").textContent = n ? ("The server will take the first address: " + (n.server) + " · up to " + (n.max) + " devices") : "";
}
$("sAddr").addEventListener("input", addrHint);
let unlockTimer = null;
function fillServer() {
  const sv = S.server;
  if (unlockTimer) { clearInterval(unlockTimer); unlockTimer = null; }
  if (!sv) { $("lockBox").hidden = false; $("lockBox").textContent = "I cannot read the configuration of the server."; SRV_FIELDS.forEach((i) => { $(i).disabled = true; }); $("sSave").disabled = true; $("rotBtn").disabled = true; return; }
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
    badge.textContent = "Locked: there are devices"; badge.className = "badge lockstate offline";
    box.append(el("b", "", n === 1 ? "Settings locked: there is 1 device. " : ("Settings locked: there are " + (n) + " devices. ")),
      document.createTextNode("The endpoint, port, MTU, keepalive and key of the server cannot be changed as long as there is even a single device. To change them you need the protected unlock (password + the word UNLOCK); the VPN network can be changed only by deleting all the devices."));
    if (epOnly) box.append(el("div", "", "The public endpoint is not set yet: you can set it once without unlocking."));
  } else if (win) {
    badge.className = "badge lockstate online";
    box.append(el("b", "", "Temporarily unlocked. "),
      document.createTextNode("You can change endpoint, port, MTU, keepalive or rotate the key: after the first successful change (or when the time is up) they lock again. The devices already configured will have to be set up again (Regenerate key)."));
    const end = Date.now() + (sv.unlock_left || 0) * 1000;
    const tick = () => {
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      badge.textContent = ("Unlocked: they lock again in " + (Math.floor(left / 60)) + ":" + (String(left % 60).padStart(2, "0")));
      tm.textContent = "";
      if (left <= 0) { clearInterval(unlockTimer); unlockTimer = null; load(); }
    };
    tick(); unlockTimer = setInterval(tick, 1000);
  } else {
    badge.textContent = "Unlocked: no devices"; badge.className = "badge lockstate online";
    box.append(el("b", "", "First configuration. "),
      document.createTextNode("Until you create devices you can set and change these values. From the first device on they are locked. Set the endpoint before creating the first device."));
  }
  $("srvNote").textContent = locked ? "" : "When you change the MTU, the TCPMSS rule in wg0.conf is realigned (MTU − 40). The keepalive applies to all the devices. MTU and keepalive go automatically into the configuration of every client.";
}

$("unlockBtn").addEventListener("click", () => {
  confirmDlg({
    title: "Unlock the server settings?", label: "Unlock", danger: true,
    text: "For a few minutes you can change endpoint, port, MTU, keepalive or rotate the server key, even when there are devices. After the first successful change (or when the time is up) everything locks again. The operation is recorded in the log.",
    warn: "Changing these values cuts off the devices already configured until they are set up again (Regenerate key). The VPN network stays locked. To confirm, type UNLOCK and your password.",
    build: () => { const c = field("Type UNLOCK to confirm", "text", { required: true, autocomplete: "off" }); return { nodes: [c.wrap], c, focus: c.input }; },
    run: (password, x) => post("/api/server/unlock", { confirm: x.c.input.value.trim(), password }),
    done: load,
  });
});
$("relockBtn").addEventListener("click", () => {
  confirmDlg({ title: "Lock the settings again?", label: "Lock again", run: (password) => post("/api/server/lock", { password }), done: load });
});

async function load() {
  try {
    S = await api("/api/settings");
    setLive("ok", "live");
  } catch (e) { setLive("bad", "error"); setBanner(("Cannot read the settings: " + (e.message))); return; }
  setBanner("");
  const c = S.client;
  $("fDns").value = (c.dns || []).join(", ");
  $("fAllowed").value = c.allowed_ips;
  $("idleSel").value = String(c.idle_minutes || 60);
  renderPower();
  fillServer();

  const kv = (dl, k, v, node) => { dl.append(el("dt", "", k)); const dd = el("dd", node ? "mono key-line" : ""); if (node) { dd.append(el("span", "", v), copyBtn(v)); } else dd.textContent = v; dl.append(dd); };
  const km = $("keyMeta"); km.replaceChildren();
  kv(km, "Public key of the server", S.server_public_key || "—", !!S.server_public_key);
  const sv = S.server || {};
  const im = $("inhMeta"); im.replaceChildren();
  kv(im, "Endpoint", sv.endpoint || "not set yet");
  kv(im, "MTU", sv.mtu ? String(sv.mtu) : "—");
  kv(im, "Keepalive", sv.keepalive === null || sv.keepalive === undefined ? "—" : sv.keepalive + " s");
  kv(im, "VPN network", sv.subnet ? sv.subnet + " (server " + (sv.address || "").split("/")[0] + ")" : "—");
  kv(im, "Devices", sv.max_peers !== undefined ? (sv.peer_count || 0) + " / " + sv.max_peers : String(sv.peer_count || 0));
  const sm = $("srvMeta"); sm.replaceChildren();
  kv(sm, "Current MTU (interface)", S.mtu_live ? String(S.mtu_live) : "—");
  kv(sm, "MSS clamp in wg0.conf", sv.clamp && sv.clamp.length ? sv.clamp.join(", ") : "not found");
  setSwitch($("qSwitch"), !!c.quality_probe);
  $("qInt").value = String(c.quality_interval || 30);
  const q = S.quality;
  $("qNote").textContent = !S.ping_available ? "The ping command is not installed on the server (iputils package)."
    : q.error ? ("Last ping error: " + (q.error) + " (the CAP_NET_RAW permission is needed in the service unit).")
    : q.last ? ("Last round of readings: " + (fmtAge(Math.floor(Date.now() / 1000) - q.last)) + ".") : "Waiting for the first reading.";

  $("rotInfo").textContent = c.server_key_rotated ? ("Last rotation: " + (fmtDate(c.server_key_rotated)) + ".") : "Key never rotated from this dashboard.";
  loadBackups();
}

/* ---------- peer: valori predefiniti dei nuovi dispositivi ---------- */
$("clientForm").addEventListener("submit", (ev) => {
  ev.preventDefault();
  confirmDlg({
    title: "Save the defaults for new devices?", label: "Save",
    text: "The devices already configured do not change.",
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
  if (sv.locked && !epOnly) { setBanner("Settings locked: use “Unlock the settings”."); return; }
  const body = {}, lines = [];
  const host = $("sHost").value.trim(), port = num("sPort"), mtu = num("sMtu"), ka = num("sKeep"), addr = $("sAddr").value.trim();
  const portChanged = !sv.locked && !Number.isNaN(port) && port !== sv.listen_port;
  if (host !== (sv.endpoint_host || "") || (portChanged && sv.endpoint)) {
    if (!host) { setBanner("Enter the public endpoint."); setTimeout(() => setBanner(""), 3500); return; }
    body.endpoint_host = host;
    lines.push("Endpoint → " + host + ":" + (!sv.locked && !Number.isNaN(port) ? port : sv.listen_port));
  }
  if (!sv.locked) {
    if (!Number.isNaN(port) && port !== sv.listen_port) { body.listen_port = port; lines.push(("UDP port → " + (port))); }
    if (!Number.isNaN(mtu) && mtu !== sv.mtu) { body.mtu = mtu; lines.push("MTU → " + mtu); }
    if (!Number.isNaN(ka) && ka !== sv.keepalive) { body.keepalive = ka; lines.push("Keepalive → " + ka + " s"); }
  }
  const parsed = parseNet(addr);
  if ((sv.peer_count || 0) === 0 && addr && !parsed) { setBanner("Invalid network: use the format 10.0.0.0/24 (prefix from /16 to /30)."); setTimeout(() => setBanner(""), 5000); return; }
  const addrChanged = (sv.peer_count || 0) === 0 && !!parsed && parsed.net !== sv.subnet;
  if (addrChanged) {
    try { const plan = await api("/api/subnet-plan?address=" + encodeURIComponent(parsed.net)); if (plan.blockers.length) { setBanner(plan.blockers.join(" ")); setTimeout(() => setBanner(""), 7000); return; } }
    catch (e) { setBanner(e.message); setTimeout(() => setBanner(""), 7000); return; }
    setBanner("");
    lines.push(("VPN network → " + (parsed.net) + " (server " + (parsed.server) + ")"));
  }
  if (!lines.length) { setBanner("Nothing to change."); setTimeout(() => setBanner(""), 2500); return; }
  confirmDlg({
    title: "Apply to the server?", label: "Apply",
    text: ("" + (lines.join(" · ")) + ". A backup is saved and the change is applied live."),
    warn: ("From the first device on, these values are locked and can no longer be changed without deleting all the devices." + (body.listen_port ? " Open the new UDP port on the firewall/NAT." : "")),
    run: async (password) => {
      let res = {};
      if (addrChanged) res = await post("/api/server/subnet", { address: parsed.net, password, peers: [] });
      if (Object.keys(body).length) res = await post("/api/server/set", Object.assign(body, { password }));
      return res;
    },
    after: () => {
      openDlg("Done");
      dlgBody.append(el("p", "dlg-note", "Server settings applied."));
      dlgActions.append(button("Close", "", () => dlg.close()));
      load();
    },
  });
});

/* ---------- interruttori ---------- */
function setSwitch(sw, on) { sw.setAttribute("aria-checked", on ? "true" : "false"); }
const isOn = (sw) => sw.getAttribute("aria-checked") === "true";

/* ---------- interfaccia VPN: spegni chiedendo per quanto ---------- */
const DURATIONS = [[3600, "1 hour"], [10800, "3 hours"], [43200, "12 hours"], [86400, "1 day"], [259200, "3 days"], [604800, "7 days"], [1296000, "15 days"], [0, "Until further notice"]];
function renderPower() {
  const v = S.vpn || {}, off = !!v.disabled;
  const badge = $("pwBadge");
  badge.textContent = off ? "Off" : (v.interface_up ? "On" : "Off");
  badge.className = "badge " + (off || !v.interface_up ? "offline" : "online");
  $("pwText").textContent = off
    ? ("Turned off " + (v.until ? ("until " + (new Date(v.until * 1000).toLocaleString("en-GB", { day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" })) + ", then it comes back on by itself.") : "until further notice."))
    : "On: the devices can connect.";
  setSwitch($("pwSwitch"), !off);
}
$("pwSwitch").addEventListener("click", () => {
  if (!S) return;
  if (isOn($("pwSwitch"))) {
    confirmDlg({
      title: "Turn off the VPN interface?", label: "Turn off", danger: true,
      text: "How long should it stay off? When the time is up it comes back on by itself.",
      warn: "All the connected devices will lose the connection.",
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
      title: "Turn the VPN interface back on?", label: "Resume",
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
    title: next ? "Turn on the quality monitor?" : "Turn off the quality monitor?", label: next ? "Turn on" : "Turn off",
    run: (password) => post("/api/settings/save", { quality_probe: next, password }),
    done: load,
  });
});
$("qualityForm").addEventListener("submit", (ev) => {
  ev.preventDefault();
  confirmDlg({
    title: "Save the interval?", label: "Save",
    run: (password) => post("/api/settings/save", { quality_interval: parseInt($("qInt").value, 10), password }),
    done: load,
  });
});

$("idleForm").addEventListener("submit", (ev) => {
  ev.preventDefault();
  confirmDlg({
    title: "Save the sign-out time?", label: "Save",
    text: "It applies at once to all open sessions: whoever has been inactive for longer than the new limit is signed out.",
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
    if (!r.backups.length) { const tr = el("tr"); const td = el("td", "empty", "No backups yet."); td.colSpan = 4; tr.append(td); body.append(tr); }
    for (const b of r.backups) {
      const tr = el("tr");
      const act = el("td", "r");
      act.append(
        button("Differences", "ghost sm", () => showDiff(b)),
        button("Restore", "ghost sm", () => startRestore(b)),
        button("Delete", "ghost sm danger-text", () => startDelete(b)),
      );
      tr.append(el("td", "num", fmtBk(b.name)), el("td", "num r", b.peers + (b.suspended ? (" (" + (b.suspended) + " suspended)") : "")), el("td", "num r", fmtBytes(b.size)), act);
      body.append(tr);
    }
  } catch (e) { body.replaceChildren(); const tr = el("tr"); const td = el("td", "empty", ("Cannot read the backups: " + (e.message))); td.colSpan = 4; tr.append(td); body.append(tr); }
}

async function showDiff(b, then) {
  openDlg("Differences from the current configuration", null, true);
  let d;
  try { d = await api("/api/backups/diff?name=" + encodeURIComponent(b.name)); }
  catch (e) { dlgError(e.message); dlgActions.append(button("Close", "", () => dlg.close())); return; }
  dlgBody.append(el("p", "dlg-note", ("Backup of " + (fmtBk(b.name)) + " compared with the current configuration. Lines with “−” = present in the backup, “+” = present now. Private keys and PSKs are hidden (you only see a fingerprint, to tell whether they changed).")));
  if (d.identical) dlgBody.append(el("p", "dlg-note", "The backup is identical to the current configuration."));
  else {
    if (d.restore_adds.length) dlgBody.append(el("p", "dlg-note", ("Restoring it would add back: " + (d.restore_adds.join(", ")) + ".")));
    if (d.restore_removes.length) dlgBody.append(el("p", "dlg-note warn", ("Restoring it would remove: " + (d.restore_removes.join(", ")) + ".")));
    const pre = el("pre", "diff");
    for (const line of d.diff) {
      const cls = line.startsWith("+++") || line.startsWith("---") ? "meta" : line.startsWith("@@") ? "hunk" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "";
      pre.append(el("span", cls, line + "\n"));
    }
    if (d.truncated) pre.append(el("span", "hunk", "… (differences cut short)\n"));
    dlgBody.append(pre);
  }
  dlgActions.append(button("Close", "ghost", () => dlg.close()), button("Restore this backup…", "", () => startRestore(b)));
}
function startRestore(b) {
  confirmDlg({
    title: "Restore this backup?", label: "Restore", danger: true,
    text: ("Backup of " + (fmtBk(b.name)) + " (" + (b.peers) + " devices). The current configuration is saved as a new backup and the restore is applied live."),
    warn: "Devices added after that backup will disappear; the ones removed come back. Check the “Differences” first.",
    back: () => showDiff(b),
    run: (password) => post("/api/backups/restore", { name: b.name, password }),
    done: () => { loadBackups(); load(); },
  });
}
function startDelete(b) {
  confirmDlg({
    title: "Delete the backup?", label: "Delete", danger: true,
    text: ("The backup of " + (fmtBk(b.name)) + " will be permanently deleted from the server."),
    run: (password) => post("/api/backups/delete", { name: b.name, password }),
    done: loadBackups,
  });
}
$("bkNow").addEventListener("click", () => {
  confirmDlg({ title: "Create a backup now?", label: "Create backup", run: (password) => post("/api/backups/create", { password }), done: loadBackups });
});

/* ---------- rotazione della chiave del server ---------- */
$("rotBtn").addEventListener("click", () => {
  confirmDlg({
    title: "Rotate the server key?", label: "Rotate the key", danger: true,
    text: "A new private key for the server will be generated and applied at once. All the devices will lose the connection until they have a new configuration.",
    warn: "Before you go on make sure you have the devices at hand (or can reach them): one at a time you will have to use “Regenerate key” in the Devices page. To confirm, type ROTATE and your password.",
    build: () => { const c = field("Type ROTATE to confirm", "text", { required: true, autocomplete: "off" }); return { nodes: [c.wrap], c, focus: c.input }; },
    run: (password, x) => post("/api/server/rotate-key", { confirm: x.c.input.value.trim(), password }),
    after: (res) => {
      openDlg("Server key rotated");
      dlgBody.append(el("p", "dlg-note", "New public key of the server:"));
      const k = el("p", "mono key-line"); k.append(el("span", "", res.public_key), copyBtn(res.public_key));
      dlgBody.append(k, el("p", "dlg-note", "Now go to Devices and regenerate the key of each device: the QR codes will already contain the new server key."));
      dlgActions.append(button("Close", "ghost", () => dlg.close()), button("Go to the devices", "", () => { location.href = "/devices.html"; }));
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
  catch (e) { setBanner(("Cannot read the LDAP settings: " + (e.message))); return; }
  ldapLoaded = true;
  setBanner("");
  $("ldUri").value = L.uri || ""; $("ldBase").value = L.base_dn || ""; $("ldAttr").value = L.user_attr || "uid";
  $("ldGroup").value = L.group_dn || ""; $("ldBind").value = L.bind_dn || ""; $("ldBindPw").value = ""; $("ldCa").value = "";
  $("ldPwHint").textContent = L.has_secret ? "Already saved: leave it empty to keep it." : "Not set yet.";
  $("ldCaHint").textContent = L.has_ca ? ("CA saved (SHA-256 " + ((L.ca_fingerprint || "").slice(0, 16)) + "…). Paste another one only to replace it.") :
    "No CA saved: only the system certificate store is used. With FreeIPA paste /etc/ipa/ca.crt.";
  const sel = $("ldEmerg"); sel.replaceChildren();
  const local = (users.users || []).slice();
  for (const u of local) { const o = el("option", "", u); o.value = u; sel.append(o); }
  if (L.emergency_user && local.includes(L.emergency_user)) sel.value = L.emergency_user;
  setLdapSwitch(!!L.enabled);
  const b = $("ldBadge");
  b.textContent = L.enabled ? "On" : "Off"; b.className = "badge " + (L.enabled ? "online" : "offline");
  $("ldHint").textContent = ldapHint(L);
}
/* una riga sullo stato: cosa manca o cosa fare adesso */
function ldapHint(c) {
  if (c.enabled) return ("On: the users of the given group can enter. If the directory does not respond you sign in with the emergency user (" + (c.emergency_user || "not chosen") + ").");
  const missing = [];
  if (!c.uri) missing.push("server"); if (!c.base_dn) missing.push("Base DN"); if (!c.group_dn) missing.push("group");
  if (!c.bind_dn) missing.push("search account"); if (!c.has_secret) missing.push("password of the search account");
  if (missing.length) return ("Still missing: " + (missing.join(", ")) + ".");
  return "The configuration is complete but LDAP sign-in is off. To use it, turn on the switch and press Save with a user of the group.";
}
const STEP_ADVICE = {
  "Connessione e TLS": "What to do: check address and port (636 with ldaps://, 389 with ldap://), that the firewall lets TCP through (not only UDP) and that the CA field holds the certificate of your CA (with FreeIPA: /etc/ipa/ca.crt). The name in the address must match the one in the certificate.",
  "Accesso con l'account di ricerca": "What to do: check the DN and password of the search account again (with FreeIPA: uid=…,cn=sysaccounts,cn=etc,…).",
  "Ricerca dell'utente": "What to do: use the user name of the directory (with FreeIPA the uid, not the e-mail) and check the Base DN and the user name attribute.",
  "Appartenenza al gruppo": "What to do: add the user to the given group or correct the DN of the group.",
  "Gruppo autorizzato": "What to do: check that the DN of the group is written exactly as in the directory.",
  "Verifica della password": "What to do: the password is wrong, or the account is expired or locked in the directory.",
};
function ldapFields() {
  const o = { uri: $("ldUri").value.trim(), base_dn: $("ldBase").value.trim(), user_attr: $("ldAttr").value.trim() || "uid",
    group_dn: $("ldGroup").value.trim(), bind_dn: $("ldBind").value.trim(), emergency_user: $("ldEmerg").value };
  if ($("ldBindPw").value) o.bind_password = $("ldBindPw").value;
  if ($("ldCa").value.trim()) o.ca_pem = $("ldCa").value.trim();
  return o;
}
function testUserFields(required) {
  const u = field("LDAP test user (must belong to the group)", "text", { required, autocomplete: "off", maxLength: 64, spellcheck: false });
  const p = field("Password of that user", "password", { required, autocomplete: "new-password", maxLength: 256 });
  return { nodes: [u.wrap, p.wrap], u, p, focus: u.input };
}
function showSteps(res) {
  openDlg(res.ok ? "Test passed" : "Test failed");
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
  dlgActions.append(button("Close", "", () => dlg.close()));
}
$("ldTest").addEventListener("click", () => {
  confirmDlg({
    title: "Test the LDAP configuration", label: "Test",
    text: "Checks the encrypted connection, the search account and the group. If you also enter a user it checks search, group membership and password. It does not save anything.",
    build: () => testUserFields(false),
    run: (password, x) => post("/api/ldap/test", Object.assign(ldapFields(), { test_user: x.u.input.value.trim(), test_password: x.p.input.value, password })),
    after: showSteps,
  });
});
$("ldSave").addEventListener("click", () => {
  const on = ldapOn, wasOn = !!(L && L.enabled);
  confirmDlg({
    title: on ? "Save and turn on LDAP sign-in" : "Save the LDAP settings", label: "Save",
    text: on ? "To turn on LDAP sign-in enter a directory user who belongs to the group: the test must pass, otherwise nothing is saved." : (wasOn ? "LDAP sign-in will be turned off: the local users are valid again." : "LDAP sign-in stays off."),
    warn: on ? "Warning: as soon as you save, all the sessions of the local users (except the emergency user) are closed and you will have to sign in again with the LDAP credentials." : "",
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
  catch (e) { setBanner(("Cannot read the copy settings: " + (e.message))); return; }
  setBanner("");
  const c = OF.config, st = OF.status;
  $("ofDir").value = c.copy_dir || ""; $("ofKeep").value = c.copy_keep;
  $("ofSlHost").value = c.syslog_host || ""; $("ofSlPort").value = c.syslog_port; $("ofSlProto").value = c.syslog_proto;
  ofCopyOn = !!c.copy_enabled; ofSlOn = !!c.syslog_enabled;
  setOfSwitch("ofCopySwitch", ofCopyOn); setOfSwitch("ofSlSwitch", ofSlOn);
  badgeSet("ofCopyBadge", ofCopyOn && !st.copy.error, "On", ofCopyOn ? "Problem" : "Off");
  badgeSet("ofSlBadge", ofSlOn && !st.syslog.error, "On", ofSlOn ? "Problem" : "Off");
  const ago = (t) => fmtAge(Math.max(0, OF.now - t));
  let cs = "";
  if (!ofCopyOn) cs = "Off. When you turn it on, the first copy starts within a few seconds.";
  else if (st.copy.error) cs = ("Last attempt failed: " + (st.copy.error) + " What to do: check that the NAS is mounted (mount | grep nas) and that the folder is writable by root; it tries again by itself every 2 minutes.");
  else if (st.copy.name) cs = ("Last copy: " + (ago(st.copy.ok_at)) + " · " + (st.copy.name) + ".");
  else if (st.copy.ok_at) cs = "The folder responds; nothing new to copy since the last copy.";
  else cs = "Waiting for the first copy…";
  $("ofCopyState").textContent = cs;
  let ss = "";
  if (!ofSlOn) ss = "Off.";
  else if (st.syslog.error) ss = ("" + (st.syslog.error) + ". What to do: check address, port and firewall towards the syslog server (with TCP the server must be listening).");
  else if (st.syslog.sent) ss = ("" + (st.syslog.sent) + " lines sent since the service started; last one: " + (ago(st.syslog.ok_at)) + ".");
  else ss = "On: it will send the next line of the log. With UDP there is no confirmation of receipt.";
  $("ofSlState").textContent = ss;
}
function offFields() {
  return { copy_enabled: ofCopyOn, copy_dir: $("ofDir").value.trim(), copy_keep: parseInt($("ofKeep").value, 10) || 0,
    syslog_enabled: ofSlOn, syslog_host: $("ofSlHost").value.trim(), syslog_port: parseInt($("ofSlPort").value, 10) || 0,
    syslog_proto: $("ofSlProto").value };
}
$("ofSave").addEventListener("click", () => confirmDlg({
  title: "Save copies and log", label: "Save",
  text: "If the automatic copy is on, the folder is checked at once and must be a writable network mount.",
  run: (password) => post("/api/offsite/save", Object.assign(offFields(), { password })),
  after: () => { dlg.close(); loadOff(); },
}));
function testRun(what) {
  const f = offFields();
  return (password) => post("/api/offsite/test", { what, copy_dir: f.copy_dir, syslog_host: f.syslog_host, syslog_port: f.syslog_port, syslog_proto: f.syslog_proto, password });
}
$("ofCopyTest").addEventListener("click", () => confirmDlg({
  title: "Test the folder", label: "Test", text: "Writes and immediately deletes a small test file in the given folder. It does not save anything.",
  run: testRun("copy"), after: showSteps,
}));
$("ofSlTest").addEventListener("click", () => confirmDlg({
  title: "Test message", label: "Send", text: "Sends a test line to the given syslog server. It does not save anything.",
  run: testRun("syslog"), after: showSteps,
}));
$("ofCopyNow").addEventListener("click", () => confirmDlg({
  title: "Copy now", label: "Copy", text: "Copies wg0.conf to the saved folder right away (even if it has not changed).",
  run: (password) => post("/api/offsite/copy-now", { password }),
  after: () => { dlg.close(); loadOff(); },
}));

/* ---------- 8.5.2: token di sola lettura per altri programmi ---------- */
let RT = null;
async function loadToken() {
  try { RT = await api("/api/readtoken"); }
  catch (e) { setBanner(("Cannot read the state of the token: " + (e.message))); return; }
  setBanner("");
  $("rtUrl").textContent = location.origin + "/api/v1/peer-names";
  badgeSet("rtBadge", RT.enabled, "On", "No token");
  $("rtRevoke").hidden = !RT.enabled;
  $("rtCreate").textContent = RT.enabled ? "Create a new token…" : "Create the token…";
  if (RT.enabled) {
    $("rtLabel").value = RT.label || ""; $("rtNets").value = (RT.allowed || []).join(", ");
    let t = ("Created " + (fmtAge(Math.max(0, RT.now - RT.created))) + (RT.by ? (" by " + (RT.by)) : "") + " · starts with " + (RT.hint || "?") + " · accepted from " + ((RT.allowed || []).length ? RT.allowed.join(", ") : "any address") + ". ");
    t += RT.last_used ? ("Last read: " + (fmtAge(Math.max(0, RT.now - RT.last_used))) + " from " + (RT.last_ip) + ".") : "Not read since the dashboard restarted.";
    $("rtState").textContent = t;
  } else {
    $("rtState").textContent = "No token: no program can read the names.";
  }
}
function showToken(res) {
  dlgBody.replaceChildren(); dlgActions.replaceChildren(); dlgError("");
  $("dlgTitle").textContent = "Token created";
  dlgBody.append(el("p", "dlg-note", "Copy it now into the program that has to read the names: it will not be shown again. When you close this window it disappears from the page too."));
  const ta = el("textarea", "conf mono"); ta.readOnly = true; ta.rows = 2; ta.value = res.token; ta.setAttribute("aria-label", "Token");
  dlgBody.append(ta);
  const copy = button("Copy", "ghost", async () => {
    try { await navigator.clipboard.writeText(res.token); copy.textContent = "Copied"; }
    catch (e) { ta.select(); copy.textContent = "Selected: press Ctrl+C"; }
  });
  dlgActions.append(copy, button("Close", "", () => { ta.value = ""; dlg.close(); loadToken(); }));
  dlg.addEventListener("close", () => { ta.value = ""; }, { once: true });
  ta.focus(); ta.select();
}
$("rtCreate").addEventListener("click", () => confirmDlg({
  title: RT && RT.enabled ? "Create a new token" : "Create the read-only token", label: "Create",
  text: "The token only allows reading the name, VPN address and suspended state of the devices.",
  warn: RT && RT.enabled ? "The current token stops working at once: you will have to enter the new one in the program." : "",
  run: (password) => post("/api/readtoken/create", { label: $("rtLabel").value.trim(), allowed: $("rtNets").value.trim(), password }),
  after: showToken,
}));
$("rtRevoke").addEventListener("click", () => confirmDlg({
  title: "Revoke the token", label: "Revoke", danger: true,
  text: "The program that uses the token will no longer be able to read the names of the devices.",
  run: (password) => post("/api/readtoken/revoke", { password }),
  after: () => { dlg.close(); loadToken(); },
}));

/* ---------- 9.1: collegamento a sondanet ---------- */
async function loadSonda() {
  let url;
  try { url = (await api("/api/client-config")).sondanet_url || ""; } catch (e) { setBanner(("Cannot read the address of Sondanet: " + (e.message))); return; }
  $("snUrl").value = url;
  badgeSet("snBadge", !!url, "On", "Not set");
}
$("snForm").addEventListener("submit", (ev) => { ev.preventDefault(); $("snSave").click(); });
$("snSave").addEventListener("click", () => confirmDlg({
  title: "Save the link", label: "Save", text: $("snUrl").value.trim() ? "The device page will show “Open Sondanet”." : "The link disappears from the device page.",
  run: (password) => post("/api/settings/save", { sondanet_url: $("snUrl").value.trim(), password }),
  after: () => { dlg.close(); loadSonda(); },
}));

/* ---------- 9.3: temperatura del nodo letta da Checkmk ---------- */
async function loadCheckmk(fill) {
  let c;
  try { c = await api("/api/checkmk"); } catch (e) { setBanner(("Cannot read the connection to Checkmk: " + (e.message))); return; }
  if (fill) { $("cmUrl").value = c.url; $("cmUser").value = c.user; $("cmHost").value = c.host; $("cmSecret").value = ""; }
  $("cmSecret").placeholder = c.has_secret ? "saved: leave empty to keep it" : "";
  $("cmOff").hidden = !c.enabled;
  badgeSet("cmBadge", c.enabled && c.state === "ok", "On", c.enabled ? "Cannot read it" : "Not set");
  const r = c.reading;
  $("cmState").textContent = !c.enabled ? "" : (c.error ? c.error + " " : "") + (r ? ("Last reading: " + (r.c.toFixed(1)) + " °C on the node " + (r.node) + " (service “" + (r.service) + "”), " + (fmtAge(Math.max(0, c.now - r.t))) + ".") : "");
}
$("cmForm").addEventListener("submit", (ev) => { ev.preventDefault(); $("cmSave").click(); });
$("cmSave").addEventListener("click", () => confirmDlg({
  title: "Test and save the connection", label: "Test and save", text: "wgdash asks Checkmk for the temperature right away. If something is wrong it saves nothing and tells you what is missing.",
  run: (password) => post("/api/checkmk/save", { url: $("cmUrl").value.trim(), user: $("cmUser").value.trim(), secret: $("cmSecret").value, host: $("cmHost").value.trim(), password }),
  after: () => { dlg.close(); loadCheckmk(true); },
}));
$("cmOff").addEventListener("click", () => confirmDlg({
  title: "Remove the connection to Checkmk", label: "Remove", danger: true, text: "The temperature ring stays empty and the secret is deleted from the server.",
  run: (password) => post("/api/checkmk/save", { url: "", password }),
  after: () => { dlg.close(); loadCheckmk(true); },
}));

initChrome();
showTab(tabFromHash());
window.addEventListener("hashchange", () => showTab(tabFromHash()));
load();
