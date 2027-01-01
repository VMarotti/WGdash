"use strict";
/* Azioni su un singolo dispositivo (scheda del dispositivo e pagina Dispositivi): nuova chiave, IP, PSK, nome, AllowedIPs,
   nota, sospensione, rimozione. La pagina che carica questo file definisce poll() e dropNow(ids). */

/* Campo "indirizzo IP nella VPN" con controllo in diretta (usato da Aggiungi e da Cambia IP) */
function ipPicker(plan, initial, o) {
  const ip = field(o.label, "text", { maxLength: 15, placeholder: o.placeholder || "", autocomplete: "off", spellcheck: false });
  ip.input.className = "mono"; ip.input.value = initial || "";
  const info = el("p", "dlg-note");
  const taken = new Map(plan ? plan.taken.map((t) => [t.ip, t.name]) : []);
  if (o.self) taken.delete(o.self);
  const check = () => {
    const v = ip.input.value.trim();
    let msg = plan ? ("VPN subnet: " + (plan.subnet) + (o.allowEmpty ? ". Leave empty to get a free one automatically." : ".")) : "";
    let bad = false;
    if (!v) { if (!o.allowEmpty) { msg = "Enter an address."; bad = true; } }
    else if (!isIPv4(v)) { msg = "Invalid IPv4 address."; bad = true; }
    else if (plan && !ipInNet(v, plan.subnet)) { msg = ("" + (v) + " is not in the subnet " + (plan.subnet) + "."); bad = true; }
    else if (plan && !ipAssignable(v, plan.subnet)) { msg = ("" + (v) + " is the network or broadcast address: it cannot be assigned."); bad = true; }
    else if (taken.has(v)) { msg = ("" + (v) + " is already used by " + (taken.get(v)) + "."); bad = true; }
    else msg = ("" + (v) + " is free.");
    info.textContent = msg; info.classList.toggle("warn", bad);
    return !bad;
  };
  ip.input.addEventListener("input", check); check();
  const nodes = [ip.wrap, info];
  if (plan && plan.taken.length) {
    const d = el("details", "ip-taken");
    d.append(el("summary", "", ("IPs already assigned (" + (plan.taken.length) + ")")));
    const ul = el("ul");
    for (const t of plan.taken) ul.append(el("li", "", t.ip + " · " + t.name));
    d.append(ul); nodes.push(d);
  }
  return { input: ip.input, nodes, check, message: () => info.textContent };
}

/* ======================================================================
   Rigenera la chiave di un dispositivo (nuovo QR)
   ====================================================================== */
function startRekey(p, back) {
  confirmDlg({
    title: "Regenerate the key?",
    text: ("" + (p.name) + " (" + (p.ip) + "): a new key and a new preshared key (PSK) are created, generated in this browser. Name, IP and history are kept."),
    warn: "The old configuration on the device stops working at once: keep the phone at hand to scan the new QR code, then delete the old tunnel from the app.",
    label: "Generate new key", back,
    run: async (password) => {
      const cfg = await clientConfigOrThrow();
      confCheck(cfg, p.ip, p.client_allowed_ips);                 // prima di toccare il server
      const k = newKeys();
      try {
        await post("/api/peers/rekey", { id: p.id, new_public_key: k.pub, preshared_key: k.psk, password });
      } catch (e) { wipe(); throw e; }
      buildConfig(cfg, p.ip, p.client_allowed_ips);
      return true;
    },
    after: () => { showQr(p.name, p.ip, { onDone: poll, doneText: "The private key has been deleted from this browser. On the device, delete the old tunnel and turn on the new one." , warn: "The old tunnel is already disabled. If you close without having scanned, you can regenerate the key again from the device page." }); poll(); },
  });
}

async function startIp(p, back) {
  let plan = null;
  try { const r = await api("/api/ip-plan"); plan = r.result || r; } catch (e) { /* il server controlla comunque */ }
  confirmDlg({
    title: ("Change the IP of " + (p.name)), label: "Change IP", back,
    text: ("Current address: " + (p.ip) + ". The change is applied live, without touching the other devices."),
    warn: "The device keeps using the old address until you update it: in the WireGuard app edit the tunnel (Address line), or regenerate the key to get a new QR code.",
    build: () => { const x = ipPicker(plan, p.ip, { label: "New IP address", self: p.ip }); return { nodes: x.nodes, x, focus: x.input }; },
    run: (password, e) => { if (!e.x.check()) throw new Error(e.x.message()); return post("/api/peers/ip", { id: p.id, ip: e.x.input.value.trim(), password }); },
    after: (res) => {
      const upd = Object.assign({}, p, { ip: res.ip });
      openDlg("Address changed");
      dlgBody.append(
        el("p", "dlg-note", ("" + (p.name) + ": " + (res.old_ip || p.ip) + " → " + (res.ip) + ". Saved on the server.")),
        el("p", "dlg-note", ("On the device, in the [Interface] block, set the line Address = " + (res.ip) + "/32 (or regenerate the key to get a new QR code that is already right).")),
      );
      dlgActions.append(button("Close", "ghost", () => { dlg.close(); poll(); }), button("Regenerate key (new QR code)", "", () => startRekey(upd, back)));
      poll();
    },
  });
}

function startPsk(p, back) {
  confirmDlg({
    title: ("Rotate the PSK of " + (p.name) + "?"), label: "Rotate the PSK", back,
    text: "A new preshared key (PSK) is generated in this browser and replaced on the server. The public and private keys of the device do not change.",
    warn: "The device cannot connect until it gets the new PSK: keep it at hand. At the end you will see the new PresharedKey line to paste into the tunnel.",
    run: async (password) => {
      const psk = b64(nacl.randomBytes(32));
      await post("/api/peers/psk", { id: p.id, preshared_key: psk, password });
      return psk;
    },
    after: (psk) => {
      let held = psk;
      openDlg("New PSK", () => { held = null; });
      const line = "PresharedKey = " + held;
      dlgBody.append(
        el("p", "dlg-note", "It is already active on the server. On the device (WireGuard app → edit the tunnel → [Peer] block) replace the PresharedKey line with this one:"),
      );
      const k = el("p", "mono key-line left"); k.append(el("span", "", line));
      const cp = button("Copy", "ghost sm", async () => { try { await navigator.clipboard.writeText(line); cp.textContent = "Copied"; } catch (e) { cp.textContent = "Cannot be copied"; } });
      k.append(cp); dlgBody.append(k);
      dlgBody.append(el("p", "dlg-note warn", "This screen cannot be opened again: the server keeps the PSK but no longer shows it. Copy it now. If you lose it, rotate it again."));
      dlgActions.append(button("Close", "", () => { dlg.close(); poll(); }));
      poll();
    },
  });
}

function startRename(p, back) {
  confirmDlg({
    title: "Rename device", label: "Save", back,
    build: () => { const n = field("New name", "text", { required: true, maxLength: 40, value: p.name }); return { nodes: [n.wrap], n, focus: n.input }; },
    run: (password, x) => post("/api/peers/rename", { id: p.id, name: x.n.input.value.trim(), password }),
    done: poll,
  });
}
function startRoutes(p, cfg, back) {
  confirmDlg({
    title: ("AllowedIPs of " + (p.name)), label: "Save", back,
    text: "Decides which networks the device routes into the tunnel: all the traffic (full tunnel) or only some networks (split tunnel).",
    build: () => { const r = routesField(cfg, p.client_allowed_ips || ""); return { nodes: [r.wrap], r, focus: r.input }; },
    run: (password, x) => post("/api/peers/routes", { id: p.id, client_allowed_ips: x.r.input.value.trim(), password }),
    after: (res) => {
      const value = res.client_allowed_ips || cfg.allowed_ips;
      const upd = Object.assign({}, p, { client_allowed_ips: res.client_allowed_ips });
      openDlg("AllowedIPs saved");
      dlgBody.append(
        el("p", "dlg-note", "Saved on the server. WireGuard cannot change them remotely: the device uses them only if its configuration contains them."),
        el("p", "dlg-note", "Two ways to apply them:"),
        el("p", "dlg-note", "1) Regenerate key: creates a new QR code with these AllowedIPs (the old configuration stops working)."),
        el("p", "dlg-note", "2) By hand: in the WireGuard app edit the tunnel and set this line in the [Peer] block:"),
      );
      const line = el("p", "mono key-line"); line.append(el("span", "", "AllowedIPs = " + value));
      const cp = button("Copy", "ghost sm", async () => { try { await navigator.clipboard.writeText("AllowedIPs = " + value); cp.textContent = "Copied"; } catch (e) { cp.textContent = "Cannot be copied"; } });
      line.append(cp); dlgBody.append(line);
      dlgActions.append(button("Close", "ghost", () => { dlg.close(); poll(); }), button("Regenerate key (new QR code)", "", () => startRekey(upd, back)));
      poll();
    },
  });
}
function startNote(p, back) {
  confirmDlg({
    title: "Note on the device", label: "Save", back,
    build: () => { const n = field("Note (optional, max 120 characters)", "text", { maxLength: 120, value: p.note || "", placeholder: "e.g. Mario's iPhone, given away in 2026" }); return { nodes: [n.wrap], n, focus: n.input }; },
    run: (password, x) => post("/api/peers/note", { id: p.id, note: x.n.input.value.trim(), password }),
    done: poll,
  });
}
function startSuspend(p, back) {
  const sus = !p.suspended;
  confirmDlg({
    title: sus ? "Suspend the device?" : "Resume the device?", label: sus ? "Suspend" : "Resume", danger: sus, back,
    text: sus
      ? ("" + (p.name) + " (" + (p.ip) + ") loses access to the VPN at once, but stays in the list with its name, IP and keys: you can resume it whenever you want without a new QR code. Ideal if you lost the phone.")
      : ("" + (p.name) + " (" + (p.ip) + ") can connect again with the configuration it already has on the device."),
    run: (password) => post(sus ? "/api/peers/suspend" : "/api/peers/resume", { id: p.id, password }),
    done: poll,
  });
}
function startRemove(p, back) {
  confirmDlg({
    title: "Remove the device?", label: "Remove", danger: true, back,
    text: ("" + (p.name) + " (" + (p.ip) + ") will lose access to the VPN at once and will be deleted from wg0.conf (together with its history). A backup is saved before the change. If you only want to block it for a while, use “Suspend”."),
    run: (password) => post("/api/peers/remove", { id: p.id, password }),
    done: () => dropNow([p.id]),
  });
}

/* Tutte le azioni sul singolo dispositivo, una volta sola: menu della riga, pannello di lato e scheda usano questo elenco.
   [nome, spiegazione, azione, pericolosa] */
const PEER_ACTIONS = [
  ["New QR code", "regenerates the key, the old one stops working", (p) => startRekey(p)],
  ["Rename", "changes the name you see here", (p) => startRename(p)],
  ["Edit note", "a reminder for you", (p) => startNote(p)],
  ["Change IP", "new address in the VPN", (p) => startIp(p)],
  ["AllowedIPs / split tunnel", "which networks go through the tunnel", async (p) => startRoutes(p, await clientCfg())],
  ["Rotate PSK", "new preshared key", (p) => startPsk(p)],
  ["Remove", "deletes the device and its history", (p) => startRemove(p), true],
];
function actionItem([label, hint, run, danger], get, done) {
  const b = el("button", "menu-item" + (danger ? " danger-text" : "")); b.type = "button"; b.append(el("b", "", label), el("span", "", hint));
  b.addEventListener("click", () => { if (done) done(); const p = get(); if (p) run(p); });
  return b;
}
