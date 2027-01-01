"use strict";
const POLL_MS = 1000;      // il server misura ogni secondo (in pausa a scheda nascosta)
let data = null;
const pies = Pies($("pies"), $("pieSeg"));
let ifName = null;           // interfaccia mostrata nel grafico

const LABELS = {
  tunnel: [{ key: "out", cls: "d", label: "To the devices (downloaded)" }, { key: "in", cls: "u", label: "From the devices (uploaded)" }],
  uplink: [{ key: "out", cls: "d", label: "Outgoing" }, { key: "in", cls: "u", label: "Incoming" }],
};
const chart = TrafficChart({ wrap: $("chart"), svg: $("chartSvg"), tip: $("tip"), legend: $("legend"), lines: LABELS.tunnel });
$("rangeSeg").addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  chart.setRange(b.dataset.r);
  for (const x of $("rangeSeg").children) x.classList.toggle("on", x === b);
});

/* righe chiave/valore */
const sysRows = {};
for (const [key, label, mono] of [["wg", "WireGuard interface", true], ["port", "UDP port"], ["mtu", "wg0 MTU"],
  ["uplink", "Way out to the Internet", true], ["up", "Server up for"], ["load", "Load (1 / 5 / 15 min)"], ["mon", "Dashboard running for"]]) {
  $("sysList").append(el("dt", "", label));
  const dd = el("dd", mono ? "mono" : "num");
  $("sysList").append(dd);
  sysRows[key] = dd;
}

function fmtCount(n) { return n === null || n === undefined ? "—" : n.toLocaleString("en-GB"); }
function fmtUp(sec) {
  if (sec === null) return "—";
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return (d ? d + " g " : "") + (h || d ? h + " h " : "") + m + " min";
}

function renderSegs(ifs) {
  const box = $("ifSeg");
  const sig = ifs.map((i) => i.name).join(",") + "|" + ifName;
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.replaceChildren();
  for (const i of ifs) {
    const b = el("button", i.name === ifName ? "on" : "", i.name + (i.role === "tunnel" ? " · tunnel" : " · Internet"));
    b.type = "button";
    b.addEventListener("click", () => { ifName = i.name; renderSegs(data.ifaces); applyIface(); });
    box.append(b);
  }
}

function applyIface() {
  const i = data.ifaces.find((x) => x.name === ifName) || data.ifaces[0];
  if (!i) return;
  ifName = i.name;
  chart.setLines(LABELS[i.role] || LABELS.tunnel);
  chart.setData(i);
  $("ifNote").textContent = i.role === "tunnel"
    ? ("" + (i.name) + ": traffic already decrypted that goes through the tunnel.")
    : ("" + (i.name) + ": real traffic on the network card towards the Internet, including the encrypted WireGuard packets (UDP " + (data.listen_port || "") + "). It is a little higher than the tunnel's because encryption adds bytes.");
}

function renderTable(ifs) {
  const t = $("ifTable"), head = t.tHead, body = t.tBodies[0];
  head.replaceChildren(); body.replaceChildren();
  const tr = el("tr");
  tr.append(el("th", "", ""));
  for (const i of ifs) tr.append(el("th", "", i.name));
  head.append(tr);
  const rows = [
    ["Status", (i) => ({ up: "on", down: "off", unknown: "on" }[i.state] || i.state || "—") + (i.mtu ? " · MTU " + i.mtu : "")],
    ["Received", (i) => ("" + (fmtBytes(i.counters.rx_bytes)) + " · " + (fmtCount(i.counters.rx_packets)) + " packets")],
    ["Sent", (i) => ("" + (fmtBytes(i.counters.tx_bytes)) + " · " + (fmtCount(i.counters.tx_packets)) + " packets")],
    ["Errors in / out", (i) => fmtCount(i.counters.rx_errors) + " / " + fmtCount(i.counters.tx_errors)],
    ["Dropped in / out", (i) => fmtCount(i.counters.rx_dropped) + " / " + fmtCount(i.counters.tx_dropped)],
    ["24 h traffic", (i) => "↓ " + fmtBytes(i.day.in_bytes) + " · ↑ " + fmtBytes(i.day.out_bytes)],
    ["24 h peak", (i) => "↓ " + fmtBps(i.day.peak_in) + " · ↑ " + fmtBps(i.day.peak_out)],
    ["Dropped / errors 24 h", (i) => fmtCount(i.day.dropped) + " / " + fmtCount(i.day.errors)],
  ];
  for (const [label, fn] of rows) {
    const r = el("tr");
    r.append(el("td", "k", label));
    for (const i of ifs) r.append(el("td", "num", fn(i)));
    body.append(r);
  }
}


function render(d) {
  data = d;
  const wg = d.ifaces.find((i) => i.role === "tunnel");
  const upl = d.ifaces.find((i) => i.role === "uplink");
  document.title = "Statistics · WireGuard VPN";
  $("subtitle").textContent = [d.iface, d.listen_port ? ("UDP port " + (d.listen_port)) : "", d.mtu ? "MTU " + d.mtu : ""].filter(Boolean).join(", ");
  setBanner(d.error ? wgErrorText(d.error) : "");

  $("sIn").textContent = wg ? fmtBps(wg.in_bps) : "—";
  $("sOut").textContent = wg ? fmtBps(wg.out_bps) : "—";
  $("sPeers").textContent = d.online + " / " + d.total + (d.suspended ? (" (" + (d.suspended) + " susp.)") : "");
  const drops = d.ifaces.reduce((a, i) => a + i.day.dropped + i.day.errors, 0);
  $("sDrops").textContent = fmtCount(drops);

  $("srvKey").textContent = d.public_key || "not available";
  sysRows.wg.textContent = d.iface;
  sysRows.port.textContent = d.listen_port ? "UDP " + d.listen_port : "—";
  sysRows.mtu.textContent = d.mtu || "—";
  sysRows.uplink.textContent = upl ? upl.name : "not detected";
  sysRows.up.textContent = fmtUp(d.uptime);
  sysRows.load.textContent = d.load ? d.load.map((x) => x.toFixed(2)).join(" / ") : "—";
  sysRows.mon.textContent = fmtDuration(d.monitored_s);

  if (!ifName && d.ifaces.length) ifName = d.ifaces[0].name;
  renderSegs(d.ifaces);
  applyIface();
  renderTable(d.ifaces);
  pies.peers(d.top);
}

let failures = 0;
async function poll() {
  try {
    render(await api("/api/server", POLL_WAIT));
    failures = 0;
    setLive("ok", "live");
  } catch (e) {
    failures++;
    setLive("bad", failures > 1 ? "connection lost" : "reconnecting…");
  }
}
initChrome(); Rings($("rings"), { hist: true });
startPolling(poll, POLL_MS);

$("copyKey").addEventListener("click", async () => {
  const b = $("copyKey");
  try { await navigator.clipboard.writeText($("srvKey").textContent); b.textContent = "Copied"; } catch (e) { b.textContent = "Cannot be copied"; }
  setTimeout(() => { b.textContent = "Copy"; }, 1500);
});

/* ---------- traffico mensile di tutti i dispositivi (fino alla 9.3 stava in Dispositivi) ---------- */
const monPie = Pie("Traffic of the month", "", true); $("monPie").append(monPie.box);
async function loadMonthly(first) {
  const sel = $("monthSel");
  try {
    const want = sel.value, t = await apiAgain("/api/traffic" + (want ? "?month=" + want : ""));
    if (sel.value !== want) return;                                  // intanto ne è stato scelto un altro
    if (first || sel.options.length !== t.months.length) {
      sel.replaceChildren();
      for (const m of t.months.slice().reverse()) { const o = el("option", "", monthLabel(m)); o.value = m; sel.append(o); }
      sel.value = t.month;
    }
    $("csvAll").href = "/api/traffic.csv?month=" + t.month;
    const body = $("monBody"); body.replaceChildren();
    monPie.draw(t.devices.map((d) => ({ id: d.id, name: d.name, v: d.down + d.up, href: "/host.html?id=" + encodeURIComponent(d.id), img: imageOf(peerKind(d), true) })), { label: "traffic", empty: "No traffic this month." });
    const idle = t.devices.filter((d) => !d.down && !d.up && !d.online_s), busyDevs = t.devices.filter((d) => !idle.includes(d)).sort((a, b) => b.down + b.up - a.down - a.up);
    for (const d of busyDevs) {
      const tr = el("tr");
      tr.append(el("td", "", d.name + (d.suspended ? " (suspended)" : "")), el("td", "num r", fmtBytes(d.down)), el("td", "num r", fmtBytes(d.up)),
        el("td", "num r", fmtBytes(d.down + d.up)), el("td", "num r", fmtDuration(d.online_s)));
      body.append(tr);
    }
    if (idle.length) { const tr = el("tr"), td = el("td", "empty", (idle.length === 1 ? "Never connected this month: " : "Never connected this month: ") + idle.map((d) => d.name).join(", ") + "."); td.colSpan = 5; tr.append(td); body.append(tr); }
    const tot = el("tr", "total");
    tot.append(el("td", "", "Total"), el("td", "num r", fmtBytes(t.down)), el("td", "num r", fmtBytes(t.up)), el("td", "num r", fmtBytes(t.down + t.up)), el("td", "", ""));
    body.append(tot);
  } catch (e) { /* ignora: riprova al prossimo giro */ }
}
$("monthSel").addEventListener("change", () => loadMonthly(false));
loadMonthly(true);
setInterval(() => loadMonthly(false), 60000);
