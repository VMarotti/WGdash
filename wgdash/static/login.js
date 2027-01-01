"use strict";
const form = $("form"), err = $("err"), btn = $("submit");
form.prepend(langSeg());
function showError(msg) { err.textContent = msg; err.hidden = !msg; }
if (/[?&]expired=1/.test(location.search)) $("note").textContent = "Sei stato disconnesso (inattività o sessione scaduta). Accedi di nuovo.";
/* 9.1: dopo l'accesso si torna alla pagina chiesta (solo pagine di questa dashboard, niente indirizzi esterni). Se l'accesso c'è già,
   e il browser non l'aveva detto perché si arriva da un altro sito, ci si va subito. */
const back = new URLSearchParams(location.search).get("torna") || "";
const dest = /^\/[a-z0-9-]*(\.html)?(\?[A-Za-z0-9_.~%=&+:,-]*)?(#[a-z]{1,20})?$/.test(back) && !back.startsWith("/login.html") ? back : "/";
if (dest !== "/") fetch("/api/me", { credentials: "same-origin" }).then((r) => { if (r.ok) location.replace(dest); }).catch(() => { /* resta la pagina di accesso */ });
form.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  showError("");
  btn.disabled = true; btn.textContent = "Verifica…";
  try {
    const r = await fetch("/api/login", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Requested-With": "wgdash" },
      body: JSON.stringify({ username: $("username").value.trim(), password: $("password").value }),
    });
    if (r.ok) { location.href = dest; return; }
    let msg = "Accesso non riuscito.";
    try { msg = (await r.json()).error || msg; } catch (e) { /* ignora */ }
    showError(msg);
    $("password").value = "";
    $("password").focus();
  } catch (e) {
    showError("Server non raggiungibile.");
  }
  btn.disabled = false; btn.textContent = "Accedi";
});

/* il telefono, il tunnel e il server: il cavo passa dietro lo scudo */
{
  const art = $("art"), svg = art.querySelector("svg"), wire = makeCable(svg, "online"); wire.traffic(4e6, 6e5);
  const lay = () => { const w = art.clientWidth, h = art.clientHeight; if (!w) return; svg.setAttribute("width", w); svg.setAttribute("height", h); wire.path("M" + 74 + " " + (h * .7) + "Q" + w / 2 + " " + (h * .98) + " " + (w - 78) + " " + (h * .68)); };
  if (window.ResizeObserver) new ResizeObserver(lay).observe(art); else lay();
}

/* client WireGuard scaricabili (ospitati su questo server) */
(async () => {
  try {
    const r = await fetch("/api/public/clients", { credentials: "same-origin" });
    if (!r.ok) return;
    const files = (await r.json()).files || [];
    if (!files.length) return;
    const ul = $("clientList");
    for (const f of files) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = "/clients/" + encodeURIComponent(f.name);
      a.textContent = f.platform + " - " + f.name;
      a.setAttribute("download", f.name);
      const meta = document.createElement("span");
      meta.className = "muted";
      const mb = f.size / 1048576;
      meta.textContent = (mb >= 1 ? mb.toFixed(1) + " MB" : Math.max(1, Math.round(f.size / 1024)) + " KB") +
        " - SHA-256 " + f.sha256.slice(0, 12) + "…";
      meta.title = "SHA-256 completo: " + f.sha256;
      li.append(a, meta);
      ul.append(li);
    }
    $("clients").hidden = false;
  } catch (e) { /* senza elenco la pagina di accesso funziona comunque */ }
})();
