"use strict";
/* Registro delle modifiche: ricerca, filtro per azione, paginazione */
const PAGE = 50;
let offset = 0, last = null;
/* azione: [testo, gruppo]. Il gruppo decide icona e colore. */
const ACTIONS = {
  add_peer: ["Dispositivo aggiunto", "dev"], remove_peer: ["Dispositivo rimosso", "dev"], rename_peer: ["Dispositivo rinominato", "dev"], suspend_peer: ["Dispositivo sospeso", "dev"],
  resume_peer: ["Dispositivo riattivato", "dev"], set_peer_ip: ["Indirizzo IP del dispositivo cambiato", "dev"], client_routes: ["Reti del dispositivo (AllowedIPs)", "dev"], set_note: ["Nota del dispositivo", "dev"],
  rekey_peer: ["Nuova chiave del dispositivo", "key"], rotate_psk: ["Nuova chiave condivisa (PSK)", "key"], rotate_server: ["Nuova chiave del server", "key"],
  readtoken_create: ["Token di sola lettura creato", "key"], readtoken_revoke: ["Token di sola lettura revocato", "key"], readtoken_fail: ["Token di sola lettura rifiutato", "key"],
  login_ok: ["Accesso", "user"], login_fail: ["Accesso fallito", "user"], logout: ["Uscita", "user"], idle_logout: ["Uscita per inattività", "user"], confirm_fail: ["Conferma fallita", "user"], limite: ["Troppi eventi di accesso", "user"],
  user_create: ["Utente creato", "user"], user_delete: ["Utente eliminato", "user"], password_change: ["Password cambiata", "user"], password_reset: ["Password di un utente reimpostata", "user"],
  ldap_set: ["Accesso con FreeIPA configurato", "user"], ldap_test: ["Prova di collegamento a FreeIPA", "user"], ldap_fail: ["FreeIPA non risponde", "user"],
  vpn_disable: ["VPN spenta", "vpn"], vpn_enable: ["VPN riattivata", "vpn"], set_subnet: ["Rete della VPN cambiata", "vpn"], set_server: ["Dati del server", "set"], set_settings: ["Impostazioni", "set"], checkmk_set: ["Collegamento a Checkmk", "set"],
  lock_server: ["Modifiche al server bloccate", "set"], unlock_server: ["Modifiche al server sbloccate", "set"],
  backup_create: ["Backup creato", "bak"], delete_backup: ["Backup eliminato", "bak"], restore_backup: ["Backup ripristinato", "bak"], offsite_set: ["Copia sul NAS configurata", "bak"], offsite_copy: ["Copia sul NAS", "bak"],
  "RIPRISTINO FALLITO": ["Ripristino fallito", "vpn"],
};
const labelOf = (a) => (ACTIONS[a] || [a])[0];
const ICONS = {
  dev: "M8 3h8v18H8zM11 18h2", key: "M14 10a4 4 0 1 0-3 3.9L13 16h2v2h2v2h3v-3l-6.1-6.1M8.5 8.5h.01", user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M5 20c.6-3.6 3.4-5.5 7-5.5s6.4 1.9 7 5.5",
  vpn: "M12 3 5 6v5c0 4.6 3 8 7 10 4-2 7-5.4 7-10V6z", set: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4", bak: "M4 8h16v12H4zM4 8l2-4h12l2 4M12 11v6M9.5 14.5 12 17l2.5-2.5",
};
const BAD = new Set(["login_fail", "confirm_fail", "readtoken_fail", "ldap_fail", "RIPRISTINO FALLITO"]);
const failed = (r) => BAD.has(r.action) || /^(COPIA FALLITA|COPY FAILED|NON riuscita|FAILED)/.test(r.detail);
function iconOf(r) {
  const kind = (ACTIONS[r.action] || ["", "set"])[1], box = el("span", "au-ico k-" + kind), svg = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
  svg.append(svgEl("path", { d: ICONS[kind], fill: "none", stroke: "currentColor", "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round" })); box.append(svg); return box;
}
/* "2026-12-24 19:06:05": giorno per l'intestazione, ora per la riga */
function dayName(day) {
  const d = new Date(day + "T12:00:00"), today = new Date(); today.setHours(12, 0, 0, 0);
  if (isNaN(d)) return day;
  const back = Math.round((today - d) / 86400000), long = d.toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return back === 0 ? "Oggi, " + long : back === 1 ? "Ieri, " + long : long[0].toUpperCase() + long.slice(1);
}

function qs() {
  return "q=" + encodeURIComponent($("auQ").value.trim()) + "&action=" + encodeURIComponent($("auAction").value) + "&limit=" + PAGE + "&offset=" + offset;
}
async function load() {
  try {
    const d = await api("/api/audit?" + qs());
    last = d; setLive("ok", "in diretta"); setBanner("");
    const sel = $("auAction"), cur = sel.value;
    if (sel.options.length - 1 !== d.actions.length) {
      sel.replaceChildren(new Option("Tutte le azioni", ""));
      for (const a of d.actions) sel.append(new Option(labelOf(a), a));
      sel.value = cur;
    }
    $("subtitle").textContent = d.matches + " voci" + ($("auQ").value || $("auAction").value ? " trovate su " + d.total : "");
    const body = $("auBody"); body.replaceChildren();
    if (!d.rows.length) { const tr = el("tr"), td = el("td", "empty", "Nessuna voce."); td.colSpan = 4; tr.append(td); body.append(tr); }
    let day = "";
    for (const r of d.rows) {
      const [on, at] = [r.time.slice(0, 10), r.time.slice(11) || r.time];
      if (on !== day) { day = on; const tr = el("tr", "au-day"), td = el("td", "", dayName(on)); td.colSpan = 4; tr.append(td); body.append(tr); }
      const tr = el("tr", failed(r) ? "bad" : ""), what = el("td", "au-what"), in_ = el("div"); in_.append(iconOf(r), el("span", "", labelOf(r.action))); what.append(in_);
      const when = el("td", "num au-at", at); when.title = r.time;
      tr.append(when, what, el("td", "au-who", r.actor), el("td", "mono", r.detail));
      body.append(tr);
    }
    const from = d.matches ? offset + 1 : 0, to = Math.min(offset + PAGE, d.matches);
    $("auPage").textContent = from + "–" + to + " di " + d.matches;
    $("auPrev").disabled = offset === 0; $("auNext").disabled = offset + PAGE >= d.matches;
    $("auCsv").setAttribute("aria-label", "Scarica in CSV le voci trovate: " + d.matches);
  } catch (e) { setLive("bad", "errore"); setBanner("Impossibile leggere il registro: " + e.message); }
}
$("auForm").addEventListener("submit", (ev) => { ev.preventDefault(); offset = 0; load(); });
$("auAction").addEventListener("change", () => { offset = 0; load(); });
$("auPrev").addEventListener("click", () => { offset = Math.max(0, offset - PAGE); load(); });
$("auNext").addEventListener("click", () => { offset += PAGE; load(); });
$("auCsv").addEventListener("click", async (ev) => {
  ev.preventDefault();
  try {
    const rows = [], base = "/api/audit?q=" + encodeURIComponent($("auQ").value.trim()) + "&action=" + encodeURIComponent($("auAction").value) + "&limit=2000&offset=";
    for (let d; rows.length < 100000;) { d = await api(base + rows.length); rows.push(...d.rows); if (!d.rows.length || rows.length >= d.matches) break; }       // tutte le voci, non solo la prima pagina
    const q = (v) => { v = String(v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    const csv = "\ufeffdata;utente;azione;dettagli\r\n" + rows.map((r) => [r.time, r.actor, r.action, r.detail].map(q).join(";")).join("\r\n") + "\r\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = el("a"); a.href = url; a.download = "wgdash-registro.csv"; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (e) { setBanner("Download non riuscito: " + e.message); }
});
initChrome(); load(); setInterval(() => { if (!document.hidden && offset === 0 && !$("auQ").value) load(); }, 10000);
