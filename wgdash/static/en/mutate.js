"use strict";
/* Parti condivise dalle pagine che modificano la configurazione (Dispositivi, Impostazioni):
   richieste con conferma password, finestra di dialogo, chiavi generate nel browser e QR. */

async function post(path, body) {
  const r = await fetch(path, {
    method: "POST", credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Requested-With": "wgdash" },
    body: JSON.stringify(body),
  });
  let j = {};
  try { j = await r.json(); } catch (e) { /* ignora */ }
  if (r.status === 401) { toLogin(); throw new Error("session expired"); }
  if (!r.ok) throw new Error(j.error || ("The operation failed (HTTP " + (r.status) + ")"));
  return j;
}

/* ---------- finestra di dialogo ---------- */
const dlg = $("dlg"), dlgBody = $("dlgBody"), dlgActions = $("dlgActions"), dlgErr = $("dlgErr");
let onDlgClose = null;
dlg.addEventListener("close", () => { const f = onDlgClose; onDlgClose = null; if (f) f(); dlgBody.replaceChildren(); });   // niente chiavi lasciate nel DOM
dlg.addEventListener("click", (ev) => { if (ev.target === dlg && !dlg.dataset.locked) dlg.close(); });
function openDlg(title, onClose, wide) {
  $("dlgTitle").textContent = title;
  dlgBody.replaceChildren(); dlgActions.replaceChildren();
  dlgErr.hidden = true; delete dlg.dataset.locked;
  dlg.classList.toggle("wide", !!wide);
  $("dlgForm").onsubmit = null;
  onDlgClose = onClose || null;
  if (!dlg.open) dlg.showModal();
}
function dlgError(msg) { dlgErr.textContent = msg; dlgErr.hidden = !msg; }
function field(label, type, opts) {
  const wrap = el("label", "field"), span = el("span", "", label);
  const input = el("input"); input.type = type;
  Object.assign(input, opts || {});
  wrap.append(span, input);
  return { wrap, input };
}
function button(text, cls, handler, type) {
  const b = el("button", "btn inline " + (cls || ""), text);
  b.type = type || "button";
  if (handler) b.addEventListener("click", handler);
  return b;
}
function busy(btn, on, text) { btn.disabled = on; if (text) btn.textContent = text; }

/* Dialogo "conferma con password": run(password) -> promise; in caso di successo chiude e chiama done(). */
function confirmDlg(o) {
  openDlg(o.title);
  const pw = field("Your password (to confirm)", "password", { required: true, autocomplete: "current-password" });
  const extra = o.build ? o.build() : {};
  if (o.text) dlgBody.append(el("p", "dlg-note", o.text));
  if (extra.nodes) dlgBody.append(...extra.nodes);
  dlgBody.append(pw.wrap);
  if (o.warn) dlgBody.append(el("p", "dlg-note warn", o.warn));
  const ok = button(o.label || "Confirm", o.danger ? "danger" : "", null, "submit");
  dlgActions.append(button("Cancel", "ghost", () => (o.back ? o.back() : dlg.close())), ok);
  $("dlgForm").onsubmit = async (ev) => {
    ev.preventDefault(); dlgError(""); busy(ok, true, "One moment…");
    try {
      const res = await o.run(pw.input.value, extra);
      if (o.after) o.after(res); else { dlg.close(); if (o.done) o.done(res); }
    } catch (e) { dlgError(e.message); busy(ok, false, o.label || "Confirm"); }
  };
  if (extra.focus) extra.focus.focus();
}

/* ---------- chiavi nel browser ---------- */
function b64(bytes) { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); }

const secret = { sk: null, psk: null, conf: null, timer: null };
function wipe() {
  if (secret.sk) secret.sk.fill(0);
  if (secret.psk) secret.psk.fill(0);
  secret.sk = secret.psk = secret.conf = null;
  if (secret.timer) { clearInterval(secret.timer); secret.timer = null; }
  const qr = $("qrBox"); if (qr) qr.replaceChildren();
  const ta = $("confText"); if (ta) { ta.value = ""; ta.remove(); }
}
window.addEventListener("pagehide", wipe);

function newKeys() {
  const sk = nacl.randomBytes(32);
  sk[0] &= 248; sk[31] = (sk[31] & 127) | 64;                 // formato standard delle chiavi WireGuard
  const pub = nacl.scalarMult.base(sk);
  const psk = nacl.randomBytes(32);
  secret.sk = sk; secret.psk = psk;
  return { pub: b64(pub), psk: b64(psk) };
}

const isFull = (v) => !v || v.replace(/\s/g, "") === "0.0.0.0/0" || v.replace(/\s/g, "") === "0.0.0.0/0,::/0";

/* Campo "AllowedIPs del dispositivo" con scorciatoie full tunnel / split tunnel */
function routesField(cfg, initial) {
  const f = field("AllowedIPs of the device (networks routed into the tunnel)", "text", {
    value: initial || "", autocomplete: "off", maxLength: 600,
    placeholder: ("empty = default (" + (cfg.allowed_ips) + ")"),
  });
  const row = el("div", "preset-row");
  row.append(button("Full tunnel: all the traffic", "ghost sm", () => { f.input.value = cfg.allowed_ips; }));
  if (cfg.vpn_subnet) row.append(button(("VPN network only (" + (cfg.vpn_subnet) + ")"), "ghost sm", () => { f.input.value = cfg.vpn_subnet; }));
  row.append(button("Default", "ghost sm", () => { f.input.value = ""; }));
  const hint = el("p", "dlg-note small", "Full tunnel = all the traffic of the device goes through the VPN. Split tunnel = only the networks listed (e.g. 10.0.0.0/24, 192.168.10.0/24): the rest goes out to the Internet as usual. Separate the networks with a comma.");
  const wrap = el("div", "routes-box"); wrap.append(f.wrap, row, hint);
  return { wrap, input: f.input };
}

/* Difesa in profondità: il file .conf viene creato qui nel browser, quindi ogni valore che arriva dal server deve
   avere la forma attesa (niente a capo o direttive nascoste, che finirebbero nella configurazione del client). */
function confCheck(cfg, ip, allowed) {
  const bad = (what) => { throw new Error(("Invalid value for " + (what) + ": check the Settings.")); };
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip || "")) bad("the address of the device");
  const dns = Array.isArray(cfg.dns) ? cfg.dns : (cfg.dns ? [cfg.dns] : []);
  if (dns.length > 4 || !dns.every((d) => /^[0-9a-fA-F:.]{2,45}$/.test(d))) bad("the DNS");
  if (!Number.isInteger(cfg.mtu) || cfg.mtu < 1200 || cfg.mtu > 1500) bad("the MTU");
  if (!Number.isInteger(cfg.keepalive) || cfg.keepalive < 0 || cfg.keepalive > 600) bad("the keepalive");
  if (!/^[A-Za-z0-9+/]{43}=$/.test(cfg.server_public_key || "")) bad("the public key of the server");
  if (!/^[A-Za-z0-9.-]{1,253}:\d{1,5}$/.test(cfg.endpoint || "")) bad("the endpoint");
  if (!/^[0-9a-fA-F:./, ]{1,700}$/.test(allowed || cfg.allowed_ips || "")) bad("the AllowedIPs");
}

function buildConfig(cfg, ip, allowed) {
  try { confCheck(cfg, ip, allowed); } catch (e) { wipe(); throw e; }
  const dns = Array.isArray(cfg.dns) ? cfg.dns.join(", ") : cfg.dns;
  secret.conf = [
    "[Interface]",
    "PrivateKey = " + b64(secret.sk),
    "Address = " + ip + "/32",
    dns ? "DNS = " + dns : null,
    "MTU = " + cfg.mtu,
    "",
    "[Peer]",
    "PublicKey = " + cfg.server_public_key,
    "PresharedKey = " + b64(secret.psk),
    "AllowedIPs = " + (allowed || cfg.allowed_ips),
    "Endpoint = " + cfg.endpoint,
    "PersistentKeepalive = " + cfg.keepalive,
  ].filter((l) => l !== null).join("\n") + "\n";
}

async function clientConfigOrThrow() {
  const cfg = await api("/api/client-config");
  if (!cfg.endpoint) throw new Error("Endpoint not configured: set it in Settings → Server (before creating the first device).");
  if (!cfg.server_public_key) throw new Error("Cannot read the public key of the server.");
  return cfg;
}

/* Mostra il QR; alla chiusura (o dopo 3 minuti) la chiave privata viene distrutta. */
function showQr(name, ip, o) {
  o = o || {};
  openDlg("Scan with the WireGuard app", () => {
    const was = !!secret.conf; wipe();
    if (was) toastDone(o);
  });
  dlg.dataset.locked = "1";                           // niente chiusura accidentale cliccando fuori
  const box = el("div", "qr-box"); box.id = "qrBox";
  dlgBody.append(
    el("p", "dlg-note", ("" + (name) + " · " + (ip) + " — phone: in the app “+” → “Create from QR code”. PC: download the .conf file and in WireGuard use “Import tunnel(s) from file”.")),
    box,
  );
  try { drawQr(box, secret.conf); } catch (e) { dlgError(("The QR code cannot be generated: " + (e.message))); }
  const count = el("p", "dlg-count");
  dlgBody.append(count);
  const toggle = button("Show as text (for PC)", "ghost", () => {
    let ta = $("confText");
    if (ta) { ta.value = ""; ta.remove(); toggle.textContent = "Show as text (for PC)"; return; }
    ta = el("textarea", "conf"); ta.id = "confText"; ta.readOnly = true; ta.rows = 14; ta.spellcheck = false;
    ta.value = secret.conf || "";
    dlgBody.append(ta); toggle.textContent = "Hide text";
  });
  const dl = button("Download .conf file (for PC)", "", () => {
    if (!secret.conf) return;
    // il nome del file diventa il nome del tunnel: WireGuard accetta max 15 caratteri [A-Za-z0-9_=+.-]
    const base = (name || "vpn").replace(/[^A-Za-z0-9_=+.-]/g, "-").replace(/^-+|-+$/g, "").slice(0, 15) || "vpn";
    const url = URL.createObjectURL(new Blob([secret.conf], { type: "text/plain" }));
    const a = el("a"); a.href = url; a.download = base + ".conf"; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    dl.textContent = ("Downloaded: " + (base) + ".conf");
  });
  const done = button("Done: destroy the key", "", () => dlg.close());
  dlgActions.append(dl, toggle, done);
  dlgBody.append(el("p", "dlg-note warn", o.warn || "While this window is open the private key exists only in this page (the .conf file is created in the browser, it does not go through the server). If you close it without having scanned or downloaded, remove the device from the list and add it again."));

  let left = 180;
  const tick = () => {
    count.textContent = ("The key will be destroyed automatically in " + (Math.floor(left / 60)) + ":" + (String(left % 60).padStart(2, "0")));
    if (left-- <= 0) dlg.close();
  };
  tick();
  secret.timer = setInterval(tick, 1000);
}

function toastDone(o) {
  openDlg("Key destroyed", o && o.onDone);
  dlgBody.append(el("p", "dlg-note", (o && o.doneText) || "The private key has been deleted from this browser. On the device, turn on the tunnel you just imported."));
  dlgActions.append(button("Close", "", () => dlg.close()));
}

/* ---------- indirizzi IPv4 (controlli in diretta nei moduli; il server ricontrolla sempre) ---------- */
const isIPv4 = (a) => /^\d{1,3}(\.\d{1,3}){3}$/.test(a) && a.split(".").every((o) => +o <= 255);
const ip4num = (a) => a.split(".").reduce((n, o) => n * 256 + (+o), 0);
function netRange(cidr) {
  const [base, bits] = cidr.split("/"), b = +bits;
  const mask = b === 0 ? 0 : (0xffffffff << (32 - b)) >>> 0;
  const lo = (ip4num(base) & mask) >>> 0;
  return { lo, hi: (lo | (~mask >>> 0)) >>> 0, bits: b };
}
const ipInNet = (a, cidr) => { const r = netRange(cidr), n = ip4num(a); return n >= r.lo && n <= r.hi; };
const ipAssignable = (a, cidr) => { const r = netRange(cidr), n = ip4num(a); return r.bits >= 31 || (n > r.lo && n < r.hi); };
