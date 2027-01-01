"use strict";
/* Account: cambio della propria password e gestione degli utenti della dashboard (tutti amministratori) */
let ME = "";

const MIN_PW = 12;
function checkNew(pw, pw2, user) {
  if (pw.length < MIN_PW) return ("The new password must have at least " + (MIN_PW) + " characters.");
  if (pw !== pw2) return "The two new passwords do not match.";
  if (user && pw.toLowerCase() === user.toLowerCase()) return "The password cannot be the same as the user name.";
  return "";
}

/* ---------- la mia password ---------- */
$("pwForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const msg = $("pwMsg"), cur = $("pCur").value, n1 = $("pNew").value, n2 = $("pNew2").value;
  msg.className = "form-msg bad";
  const bad = checkNew(n1, n2, ME) || (n1 === cur ? "The new password must be different from the current one." : "");
  if (bad) { msg.textContent = bad; return; }
  const btn = $("pwBtn");
  busy(btn, true, "One moment…");
  try {
    await post("/api/account/password", { password: cur, new_password: n1 });
    $("pwForm").reset();
    msg.className = "form-msg"; msg.textContent = "Password changed. The other sessions open with this user have been closed.";
  } catch (e) { msg.textContent = e.message; }
  busy(btn, false, "Change password");
});

/* ---------- utenti ---------- */
const fmtSeen = (t) => t ? new Date(t * 1000).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "never seen";
async function loadUsers() {
  let r, me = null;
  try { r = await api("/api/users"); me = await api("/api/me"); setLive("ok", "live"); }
  catch (e) { setLive("bad", "error"); setBanner(("Cannot read the users: " + (e.message))); return; }
  setBanner("");
  ME = r.me || "";
  $("meTag").textContent = ME;
  const ldapSession = me && me.src === "ldap";
  $("secPw").hidden = ldapSession;                 // la password di un utente LDAP si cambia nella directory
  $("addUser").hidden = !!r.ldap;
  const body = $("usrBody"); body.replaceChildren();
  if (r.ldap) {
    $("usrTitle").textContent = "Users (LDAP sign-in on)";
    $("usrNote").textContent = "Read-only list: the users are managed in the directory (FreeIPA). Whoever belongs to the authorised group can enter. Only the local emergency user stays here.";
    const tr0 = el("tr"), n0 = el("td"), a0 = el("td", "r");
    n0.append(el("span", "", r.emergency_user || "(none)"), el("span", "tag", "emergency · local"));
    if (r.emergency_user === ME) n0.append(el("span", "tag", "you"));
    if (r.emergency_user && !ldapSession) a0.append(button("Reset password", "ghost sm", () => startReset(r.emergency_user)));
    tr0.append(n0, a0); body.append(tr0);
    let m = null;
    try { m = await api("/api/ldap/members"); } catch (e) { m = { members: [], seen: {}, error: e.message }; }
    if (m.error) { const tr = el("tr"), td = el("td", "", ("Group list not available: " + (m.error))); td.colSpan = 2; tr.append(td); body.append(tr); }
    for (const name of m.members || []) {
      const tr = el("tr"), n = el("td"), a = el("td", "r");
      n.append(el("span", "", name), el("span", "tag", "LDAP"));
      if (name === ME) n.append(el("span", "tag", "you"));
      a.append(el("span", "map-note", ("last sign-in: " + (fmtSeen((m.seen || {})[name])))));
      tr.append(n, a); body.append(tr);
    }
    return;
  }
  $("usrTitle").textContent = "Dashboard users";
  for (const name of r.users) {
    const tr = el("tr"), nameTd = el("td"), act = el("td", "r");
    nameTd.append(el("span", "", name));
    if (name === ME) nameTd.append(el("span", "tag", "you"));
    act.append(button("Reset password", "ghost sm", () => startReset(name)));
    if (name !== ME) act.append(button("Delete", "ghost sm danger-text", () => startDelete(name)));
    tr.append(nameTd, act);
    body.append(tr);
  }
}

function pwPair(label) {
  const a = field(label || "New password (min. 12 characters)", "password", { required: true, autocomplete: "new-password", minLength: MIN_PW, maxLength: 256 });
  const b = field("Repeat the password", "password", { required: true, autocomplete: "new-password", minLength: MIN_PW, maxLength: 256 });
  return { nodes: [a.wrap, b.wrap], a, b };
}

$("addUser").addEventListener("click", () => {
  confirmDlg({
    title: "New user", label: "Create user",
    text: "They will have the same permissions as everyone else (administrator).",
    build: () => {
      const n = field("User name (letters, numbers, . _ -)", "text", { required: true, maxLength: 64, autocomplete: "off", spellcheck: false });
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
    title: ("Reset the password of " + (name)), label: "Reset",
    text: name === ME ? "It is your user: your other sessions will be closed." : ("The sessions opened by " + (name) + " are closed at once; they will have to sign in with the new password."),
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
    title: ("Delete the user " + (name) + "?"), label: "Delete", danger: true,
    text: "They lose access to the dashboard at once (their open sessions are closed). Their past actions stay in the Log.",
    run: (password) => post("/api/users/delete", { name, password }),
    done: loadUsers,
  });
}

initChrome();
setLive("ok", "live");
loadUsers();
