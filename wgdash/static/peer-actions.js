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
    let msg = plan ? "Subnet della VPN: " + plan.subnet + (o.allowEmpty ? ". Lascia vuoto per assegnarne uno libero in automatico." : ".") : "";
    let bad = false;
    if (!v) { if (!o.allowEmpty) { msg = "Inserisci un indirizzo."; bad = true; } }
    else if (!isIPv4(v)) { msg = "Indirizzo IPv4 non valido."; bad = true; }
    else if (plan && !ipInNet(v, plan.subnet)) { msg = v + " non è nella subnet " + plan.subnet + "."; bad = true; }
    else if (plan && !ipAssignable(v, plan.subnet)) { msg = v + " è l'indirizzo di rete o di broadcast: non si può assegnare."; bad = true; }
    else if (taken.has(v)) { msg = v + " è già usato da " + taken.get(v) + "."; bad = true; }
    else msg = v + " è libero.";
    info.textContent = msg; info.classList.toggle("warn", bad);
    return !bad;
  };
  ip.input.addEventListener("input", check); check();
  const nodes = [ip.wrap, info];
  if (plan && plan.taken.length) {
    const d = el("details", "ip-taken");
    d.append(el("summary", "", "IP già assegnati (" + plan.taken.length + ")"));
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
    title: "Rigenerare la chiave?",
    text: p.name + " (" + p.ip + "): vengono create una nuova chiave e una nuova chiave condivisa (PSK), generate in questo browser. Mantiene nome, IP e storico.",
    warn: "La vecchia configurazione sul dispositivo smette di funzionare subito: tieni il telefono a portata di mano per scansionare il nuovo QR e poi elimina il vecchio tunnel dall'app.",
    label: "Genera nuova chiave", back,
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
    after: () => { showQr(p.name, p.ip, { onDone: poll, doneText: "La chiave privata è stata cancellata da questo browser. Sul dispositivo elimina il vecchio tunnel e attiva quello nuovo." , warn: "Il vecchio tunnel è già stato disattivato. Se chiudi senza aver scansionato, puoi rigenerare di nuovo la chiave dalla scheda del dispositivo." }); poll(); },
  });
}

async function startIp(p, back) {
  let plan = null;
  try { const r = await api("/api/ip-plan"); plan = r.result || r; } catch (e) { /* il server controlla comunque */ }
  confirmDlg({
    title: "Cambia IP di " + p.name, label: "Cambia IP", back,
    text: "Indirizzo attuale: " + p.ip + ". Il cambio è applicato a caldo, senza toccare gli altri dispositivi.",
    warn: "Il dispositivo continua a usare il vecchio indirizzo finché non lo aggiorni: nell'app WireGuard modifica il tunnel (riga Address) oppure rigenera la chiave per avere un QR nuovo.",
    build: () => { const x = ipPicker(plan, p.ip, { label: "Nuovo indirizzo IP", self: p.ip }); return { nodes: x.nodes, x, focus: x.input }; },
    run: (password, e) => { if (!e.x.check()) throw new Error(e.x.message()); return post("/api/peers/ip", { id: p.id, ip: e.x.input.value.trim(), password }); },
    after: (res) => {
      const upd = Object.assign({}, p, { ip: res.ip });
      openDlg("Indirizzo cambiato");
      dlgBody.append(
        el("p", "dlg-note", p.name + ": " + (res.old_ip || p.ip) + " → " + res.ip + ". Salvato sul server."),
        el("p", "dlg-note", "Sul dispositivo imposta nel blocco [Interface] la riga Address = " + res.ip + "/32 (oppure rigenera la chiave per un nuovo QR già corretto)."),
      );
      dlgActions.append(button("Chiudi", "ghost", () => { dlg.close(); poll(); }), button("Rigenera chiave (nuovo QR)", "", () => startRekey(upd, back)));
      poll();
    },
  });
}

function startPsk(p, back) {
  confirmDlg({
    title: "Ruotare la PSK di " + p.name + "?", label: "Ruota la PSK", back,
    text: "Viene generata in questo browser una nuova chiave condivisa (PSK) e sostituita sul server. La chiave pubblica e privata del dispositivo non cambiano.",
    warn: "Il dispositivo smette di collegarsi finché non riceve la nuova PSK: tienilo a portata di mano. Alla fine vedrai la nuova riga PresharedKey da incollare nel tunnel.",
    run: async (password) => {
      const psk = b64(nacl.randomBytes(32));
      await post("/api/peers/psk", { id: p.id, preshared_key: psk, password });
      return psk;
    },
    after: (psk) => {
      let held = psk;
      openDlg("Nuova PSK", () => { held = null; });
      const line = "PresharedKey = " + held;
      dlgBody.append(
        el("p", "dlg-note", "Sul server è già attiva. Sul dispositivo (app WireGuard → modifica il tunnel → blocco [Peer]) sostituisci la riga PresharedKey con questa:"),
      );
      const k = el("p", "mono key-line left"); k.append(el("span", "", line));
      const cp = button("Copia", "ghost sm", async () => { try { await navigator.clipboard.writeText(line); cp.textContent = "Copiata"; } catch (e) { cp.textContent = "Non copiabile"; } });
      k.append(cp); dlgBody.append(k);
      dlgBody.append(el("p", "dlg-note warn", "Questa schermata non si può riaprire: il server conserva la PSK ma non la mostra più. Copiala ora. Se la perdi, ruotala di nuovo."));
      dlgActions.append(button("Chiudi", "", () => { dlg.close(); poll(); }));
      poll();
    },
  });
}

function startRename(p, back) {
  confirmDlg({
    title: "Rinomina dispositivo", label: "Salva", back,
    build: () => { const n = field("Nuovo nome", "text", { required: true, maxLength: 40, value: p.name }); return { nodes: [n.wrap], n, focus: n.input }; },
    run: (password, x) => post("/api/peers/rename", { id: p.id, name: x.n.input.value.trim(), password }),
    done: poll,
  });
}
function startRoutes(p, cfg, back) {
  confirmDlg({
    title: "AllowedIPs di " + p.name, label: "Salva", back,
    text: "Decide quali reti il dispositivo instrada nel tunnel: tutto il traffico (full tunnel) oppure solo alcune reti (split tunnel).",
    build: () => { const r = routesField(cfg, p.client_allowed_ips || ""); return { nodes: [r.wrap], r, focus: r.input }; },
    run: (password, x) => post("/api/peers/routes", { id: p.id, client_allowed_ips: x.r.input.value.trim(), password }),
    after: (res) => {
      const value = res.client_allowed_ips || cfg.allowed_ips;
      const upd = Object.assign({}, p, { client_allowed_ips: res.client_allowed_ips });
      openDlg("AllowedIPs salvati");
      dlgBody.append(
        el("p", "dlg-note", "Salvati sul server. WireGuard non può cambiarli a distanza: il dispositivo li usa solo se ha una configurazione che li contiene."),
        el("p", "dlg-note", "Due modi per applicarli:"),
        el("p", "dlg-note", "1) Rigenera chiave: crea un nuovo QR con questi AllowedIPs (la vecchia configurazione smette di funzionare)."),
        el("p", "dlg-note", "2) A mano: nell'app WireGuard modifica il tunnel e imposta questa riga nel blocco [Peer]:"),
      );
      const line = el("p", "mono key-line"); line.append(el("span", "", "AllowedIPs = " + value));
      const cp = button("Copia", "ghost sm", async () => { try { await navigator.clipboard.writeText("AllowedIPs = " + value); cp.textContent = "Copiata"; } catch (e) { cp.textContent = "Non copiabile"; } });
      line.append(cp); dlgBody.append(line);
      dlgActions.append(button("Chiudi", "ghost", () => { dlg.close(); poll(); }), button("Rigenera chiave (nuovo QR)", "", () => startRekey(upd, back)));
      poll();
    },
  });
}
function startNote(p, back) {
  confirmDlg({
    title: "Nota sul dispositivo", label: "Salva", back,
    build: () => { const n = field("Nota (facoltativa, max 120 caratteri)", "text", { maxLength: 120, value: p.note || "", placeholder: "es. iPhone di Mario, regalato nel 2026" }); return { nodes: [n.wrap], n, focus: n.input }; },
    run: (password, x) => post("/api/peers/note", { id: p.id, note: x.n.input.value.trim(), password }),
    done: poll,
  });
}
function startSuspend(p, back) {
  const sus = !p.suspended;
  confirmDlg({
    title: sus ? "Sospendere il dispositivo?" : "Riattivare il dispositivo?", label: sus ? "Sospendi" : "Riattiva", danger: sus, back,
    text: sus
      ? p.name + " (" + p.ip + ") perde subito l'accesso alla VPN, ma resta in elenco con nome, IP e chiavi: puoi riattivarlo quando vuoi senza rifare il QR. Ideale se hai perso il telefono."
      : p.name + " (" + p.ip + ") torna a connettersi con la configurazione che ha già sul dispositivo.",
    run: (password) => post(sus ? "/api/peers/suspend" : "/api/peers/resume", { id: p.id, password }),
    done: poll,
  });
}
function startRemove(p, back) {
  confirmDlg({
    title: "Rimuovere il dispositivo?", label: "Rimuovi", danger: true, back,
    text: p.name + " (" + p.ip + ") perderà subito l'accesso alla VPN e verrà cancellato da wg0.conf (con il suo storico). Prima della modifica viene salvato un backup. Se vuoi solo bloccarlo temporaneamente usa «Sospendi».",
    run: (password) => post("/api/peers/remove", { id: p.id, password }),
    done: () => dropNow([p.id]),
  });
}

/* Tutte le azioni sul singolo dispositivo, una volta sola: menu della riga, pannello di lato e scheda usano questo elenco.
   [nome, spiegazione, azione, pericolosa] */
const PEER_ACTIONS = [
  ["Nuovo QR", "rigenera la chiave, la vecchia smette di funzionare", (p) => startRekey(p)],
  ["Rinomina", "cambia il nome che vedi qui", (p) => startRename(p)],
  ["Modifica nota", "un promemoria per te", (p) => startNote(p)],
  ["Cambia IP", "nuovo indirizzo nella VPN", (p) => startIp(p)],
  ["AllowedIPs / split tunnel", "quali reti passano dal tunnel", async (p) => startRoutes(p, await clientCfg())],
  ["Ruota PSK", "nuova chiave condivisa", (p) => startPsk(p)],
  ["Rimuovi", "cancella dispositivo e storico", (p) => startRemove(p), true],
];
function actionItem([label, hint, run, danger], get, done) {
  const b = el("button", "menu-item" + (danger ? " danger-text" : "")); b.type = "button"; b.append(el("b", "", label), el("span", "", hint));
  b.addEventListener("click", () => { if (done) done(); const p = get(); if (p) run(p); });
  return b;
}
