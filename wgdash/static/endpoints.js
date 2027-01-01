"use strict";
/* Cronologia completa degli endpoint di un solo peer */
const pid = new URLSearchParams(location.search).get("id");
async function load() {
  if (!pid) { location.href = "/host.html"; return; }
  try {
    const d = await api("/api/endpoints?id=" + encodeURIComponent(pid));
    setLive("ok", "in diretta"); setBanner("");
    document.title = "Endpoint di " + d.name + " · VPN WireGuard";
    $("title").textContent = "Cronologia endpoint di " + d.name;
    $("subtitle").textContent = d.total + " cambi di indirizzo registrati";
    $("epBack").href = "/host.html?id=" + encodeURIComponent(d.id);
    const body = $("epBody"); body.replaceChildren();
    if (!d.events.length) { const tr = el("tr"), td = el("td", "empty", "Nessun endpoint registrato ancora."); td.colSpan = 4; tr.append(td); body.append(tr); }
    d.events.forEach((e, i) => {
      const tr = el("tr", i === 0 ? "now" : "");
      const g = e.geo || "";
      tr.append(el("td", "num", new Date(e.t * 1000).toLocaleString("it-IT", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })),
        el("td", "mono", e.endpoint), el("td", "", g ? geoShort(g) : "—"), el("td", "", g && g.org ? g.org : (e.asn || "")));
      body.append(tr);
    });
    $("epNote").textContent = "Vengono conservati gli ultimi " + d.keep + " cambi per dispositivo. Ogni riga è un cambio di indirizzo (per esempio da Wi-Fi a rete mobile).";
  } catch (e) { setLive("bad", "errore"); setBanner("Impossibile leggere la cronologia: " + e.message); }
}
initChrome(); startPolling(load, 15000);
