"use strict";
/* Cronologia completa degli endpoint di un solo peer */
const pid = new URLSearchParams(location.search).get("id");
async function load() {
  if (!pid) { location.href = "/host.html"; return; }
  try {
    const d = await api("/api/endpoints?id=" + encodeURIComponent(pid));
    setLive("ok", "live"); setBanner("");
    document.title = ("Endpoints of " + (d.name) + " · WireGuard VPN");
    $("title").textContent = ("Endpoint history of " + (d.name));
    $("subtitle").textContent = ("" + (d.total) + " address changes recorded");
    $("epBack").href = "/host.html?id=" + encodeURIComponent(d.id);
    const body = $("epBody"); body.replaceChildren();
    if (!d.events.length) { const tr = el("tr"), td = el("td", "empty", "No endpoint recorded yet."); td.colSpan = 4; tr.append(td); body.append(tr); }
    d.events.forEach((e, i) => {
      const tr = el("tr", i === 0 ? "now" : "");
      const g = e.geo || "";
      tr.append(el("td", "num", new Date(e.t * 1000).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })),
        el("td", "mono", e.endpoint), el("td", "", g ? geoShort(g) : "—"), el("td", "", g && g.org ? g.org : (e.asn || "")));
      body.append(tr);
    });
    $("epNote").textContent = ("The latest " + (d.keep) + " changes per device are kept. Each row is a change of address (for example from Wi-Fi to the mobile network).");
  } catch (e) { setLive("bad", "error"); setBanner(("Cannot read the history: " + (e.message))); }
}
initChrome(); startPolling(load, 15000);
