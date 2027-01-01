"use strict";
/* Account: cambio della propria password e gestione degli utenti della dashboard (tutti amministratori) */
let ME = "";

const MIN_PW = 12;
function checkNew(pw, pw2, user) {
  if (pw.length < MIN_PW) return "La nuova password deve avere almeno " + MIN_PW + " caratteri.";
  if (pw !== pw2) return "Le due password nuove non coincidono.";
  if (user && pw.toLowerCase() === user.toLowerCase()) return "La password non può essere uguale al nome utente.";
  return "";
}

/* ---------- la mia password ---------- */
$("pwForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const msg = $("pwMsg"), cur = $("pCur").value, n1 = $("pNew").value, n2 = $("pNew2").value;
  msg.className = "form-msg bad";
  const bad = checkNew(n1, n2, ME) || (n1 === cur ? "La nuova password deve essere diversa da quella attuale." : "");
  if (bad) { msg.textContent = bad; return; }
  const btn = $("pwBtn");
  busy(btn, true, "Un attimo…");
  try {
    await post("/api/account/password", { password: cur, new_password: n1 });
    $("pwForm").reset();
    msg.className = "form-msg"; msg.textContent = "Password cambiata. Le altre sessioni aperte con questo utente sono state chiuse.";
  } catch (e) { msg.textContent = e.message; }
  busy(btn, false, "Cambia password");
});

/* ---------- utenti ---------- */
const fmtSeen = (t) => t ? new Date(t * 1000).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" }) : "mai visto";
async function loadUsers() {
  let r, me = null;
  try { r = await api("/api/users"); me = await api("/api/me"); setLive("ok", "in diretta"); }
  catch (e) { setLive("bad", "errore"); setBanner("Impossibile leggere gli utenti: " + e.message); return; }
  setBanner("");
  ME = r.me || "";
  $("meTag").textContent = ME;
  const ldapSession = me && me.src === "ldap";
  $("secPw").hidden = ldapSession;                 // la password di un utente LDAP si cambia nella directory
  $("addUser").hidden = !!r.ldap;
  const body = $("usrBody"); body.replaceChildren();
  if (r.ldap) {
    $("usrTitle").textContent = "Utenti (accesso LDAP attivo)";
    $("usrNote").textContent = "Elenco in sola lettura: gli utenti si gestiscono nella directory (FreeIPA). Può entrare chi fa parte del gruppo autorizzato. Qui resta soltanto l'utente locale di emergenza.";
    const tr0 = el("tr"), n0 = el("td"), a0 = el("td", "r");
    n0.append(el("span", "", r.emergency_user || "(nessuno)"), el("span", "tag", "emergenza · locale"));
    if (r.emergency_user === ME) n0.append(el("span", "tag", "tu"));
    if (r.emergency_user && !ldapSession) a0.append(button("Reimposta password", "ghost sm", () => startReset(r.emergency_user)));
    tr0.append(n0, a0); body.append(tr0);
    let m = null;
    try { m = await api("/api/ldap/members"); } catch (e) { m = { members: [], seen: {}, error: e.message }; }
    if (m.error) { const tr = el("tr"), td = el("td", "", "Elenco del gruppo non disponibile: " + m.error); td.colSpan = 2; tr.append(td); body.append(tr); }
    for (const name of m.members || []) {
      const tr = el("tr"), n = el("td"), a = el("td", "r");
      n.append(el("span", "", name), el("span", "tag", "LDAP"));
      if (name === ME) n.append(el("span", "tag", "tu"));
      a.append(el("span", "map-note", "ultimo accesso: " + fmtSeen((m.seen || {})[name])));
      tr.append(n, a); body.append(tr);
    }
    return;
  }
  $("usrTitle").textContent = "Utenti della dashboard";
  for (const name of r.users) {
    const tr = el("tr"), nameTd = el("td"), act = el("td", "r");
    nameTd.append(el("span", "", name));
    if (name === ME) nameTd.append(el("span", "tag", "tu"));
    act.append(button("Reimposta password", "ghost sm", () => startReset(name)));
    if (name !== ME) act.append(button("Elimina", "ghost sm danger-text", () => startDelete(name)));
    tr.append(nameTd, act);
    body.append(tr);
  }
}

function pwPair(label) {
  const a = field(label || "Nuova password (min. 12 caratteri)", "password", { required: true, autocomplete: "new-password", minLength: MIN_PW, maxLength: 256 });
  const b = field("Ripeti la password", "password", { required: true, autocomplete: "new-password", minLength: MIN_PW, maxLength: 256 });
  return { nodes: [a.wrap, b.wrap], a, b };
}

$("addUser").addEventListener("click", () => {
  confirmDlg({
    title: "Nuovo utente", label: "Crea utente",
    text: "Avrà gli stessi permessi di tutti gli altri (amministratore).",
    build: () => {
      const n = field("Nome utente (lettere, numeri, . _ -)", "text", { required: true, maxLength: 64, autocomplete: "off", spellcheck: false });
      n.input.pattern = "[A-Za-z0-9_][A-Za-z0-9._\\-]{0,63}";
      const p = pwPair();
      return { nodes: [n.wrap, ...p.nodes], n, p, focus: n.input };
    },
    run: (password, x) => {
      const name = x.n.input.value.trim(), bad = checkNew(x.p.a.input.value, x.p.b.input.value, name);
      if (bad) throw new Error(bad);
      return post("/api/users/create", { name, new_password: x.p.a.input.value, password });
    },
    done: loadUsers,
  });
});

function startReset(name) {
  confirmDlg({
    title: "Reimposta la password di " + name, label: "Reimposta",
    text: name === ME ? "È il tuo utente: le altre tue sessioni verranno chiuse." : "Le sessioni aperte da " + name + " vengono chiuse subito; dovrà accedere con la nuova password.",
    build: () => { const p = pwPair(); return { nodes: p.nodes, p, focus: p.a.input }; },
    run: (password, x) => {
      const bad = checkNew(x.p.a.input.value, x.p.b.input.value, name);
      if (bad) throw new Error(bad);
      return post("/api/users/reset", { name, new_password: x.p.a.input.value, password });
    },
    done: loadUsers,
  });
}

function startDelete(name) {
  confirmDlg({
    title: "Eliminare l'utente " + name + "?", label: "Elimina", danger: true,
    text: "Perde subito l'accesso alla dashboard (le sue sessioni aperte si chiudono). Nel Registro restano le sue azioni passate.",
    run: (password) => post("/api/users/delete", { name, password }),
    done: loadUsers,
  });
}

initChrome();
setLive("ok", "in diretta");
loadUsers();
