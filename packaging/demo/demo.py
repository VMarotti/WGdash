#!/usr/bin/env python3
"""wgdash con dati finti, senza WireGuard e senza toccare il sistema / wgdash with made-up data, no WireGuard, nothing touched on the system.

    python3 packaging/demo/demo.py [PORTA/PORT]        poi / then  http://127.0.0.1:8099   admin / password-di-prova-123

Serve il comando `wg` (pacchetto wireguard-tools) per generare le chiavi / needs the `wg` command (wireguard-tools) to generate keys."""
import importlib.machinery, importlib.util, json, math, os, random, signal, subprocess, sys, tempfile, time
QUI = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.abspath(os.path.join(QUI, "../../wgdash")); PORT = sys.argv[1] if len(sys.argv) > 1 else "8099"
T = tempfile.mkdtemp(prefix="wgdash-demo-"); J = lambda *a: os.path.join(T, *a); random.seed(7)
for d in ("conf", "etc", "state"): os.mkdir(J(d))
wg = lambda *a, inp=None: subprocess.run(["wg", *a], input=inp, capture_output=True, text=True, check=True).stdout.strip()
# nome, nota, indirizzo pubblico, collegato adesso, Mb/s medi, minuti fa: da, a
DEV = [("iPhone-Mario", "Telefono personale", "1.2.3.10", 1, 1.2, [(1440, 1000), (900, 0)]), ("PC-Ufficio", "Postazione fissa", "1.2.3.20", 1, 2.6, [(1440, 1300), (700, 0)]),
       ("Galaxy-Anna", "", "1.2.3.30", 1, .9, [(1200, 800), (600, 0)]), ("Notebook-Luca", "Portatile di lavoro", "1.2.3.40", 1, 1.9, [(800, 0)]),
       ("iPad-Salotto", "", "1.2.3.50", 1, .7, [(1100, 950), (300, 0)]), ("NAS-Backup", "Copie notturne", "1.2.3.20", 0, 3.5, [(1260, 1020)]),
       ("Notebook-Viaggio", "", "1.2.3.60", 0, .8, [(1000, 870)]), ("Tablet-Vecchio", "", "1.2.3.40", 0, 0, [])]
KEYS = [wg("pubkey", inp=wg("genkey") + "\n") for _ in DEV]; IP = ["10.0.0.%d" % (i + 2) for i in range(len(DEV))]; now = int(time.time()) // 60 * 60
with open(J("conf", "wg0.conf"), "w") as f:
    f.write("[Interface]\nPrivateKey = %s\nAddress = 10.0.0.1/24\nListenPort = 51820\nMTU = 1420\n" % wg("genkey"))
    for (n, note, *_), k, ip in zip(DEV, KEYS, IP): f.write("\n[Peer]\n# friendly_name = %s\n%sPublicKey = %s\nAllowedIPs = %s/32\n" % (n, "# note = %s\n" % note if note else "", k, ip))
day = lambda t: time.strftime("%Y-%m-%d", time.localtime(t)); hist = {}
for i, ((n, _, pub, on, mbps, spans), k) in enumerate(zip(DEV, KEYS)):
    b, q = [], []
    for m in range(1439, 0, -1):
        t, up = now - m * 60, any(a >= m > z for a, z in spans)
        w = max(.04, math.sin(m / 90 + i) * .7 + math.sin(m / 23 + 2 * i) * .35 + .35) * random.uniform(.7, 1.3) if up else 0; tx = int(mbps * w * 125000 * 60 * .35); rx = int(tx * (.22 + .05 * i))
        b.append([t, rx, tx, 60 if up else 0, 60, tx * 8 / 60 * 2.2, rx * 8 / 60 * 2.2])
        r = (14 + 9 * i) * random.uniform(.9, 1.2)
        if up: q.append([t, 6, 6, r * 6, r * .9, r * 1.2, r * .3])
    daily = {day(now - g * 86400): [int(mbps * 4e8 * random.uniform(.3, 1.3) * .3), int(mbps * 2e9 * random.uniform(.3, 1.3)), random.uniform(2e4, 7e4)] for g in range(1, 120) if spans and random.random() > .15}
    tot = [x for x in b if day(x[0]) == day(now)]; daily[day(now)] = [sum(x[1] for x in tot), sum(x[2] for x in tot), float(sum(x[3] for x in tot))]
    cc = "FR" if pub.endswith(".60") else "IT"; fine = 0 if on else (spans[-1][1] if spans else 86400)
    hist[k] = {"first_seen": now - 120 * 86400, "buckets": b if spans else [], "events": [{"t": now - 86000, "endpoint": pub + ":51820"}], "hs": [], "last_ep": pub + ":51820", "last_hs": now - fine * 60,
               "daily": daily if spans else {}, "cc": {cc: {"country": {"IT": "Italy", "FR": "France"}[cc], "seconds": 2e6, "first": now - 120 * 86400, "last": now}}, "q": q}
json.dump({"v": 2, "saved": now, "peers": hist, "ifaces": {}}, open(J("state", "history.json"), "w"))
cpu = lambda m: 11 + 7 * math.sin(m / 70) + random.uniform(-2, 2)
json.dump({"v": 1, "min": [[now - m * 60, cpu(m), cpu(m) + 9, 27 + math.sin(m / 200), 22.5, 46 + 3 * math.sin(m / 150), 60] for m in range(1439, 0, -1)]}, open(J("state", "system.json"), "w"))
os.environ.update(WGDASH_STATE=J("state"), WGDASH_CONF=J("conf", "wg0.conf"), WGDEMO_SRC=SRC, WGT_APP=os.path.join(QUI, "app_demo.py"))
def avvia(): return subprocess.Popen([sys.executable, os.path.join(QUI, "../test/inst.py"), SRC, PORT, "1000", T], start_new_session=True)
rx, tx, t0 = [10**9] * len(DEV), [4 * 10**9] * len(DEV), time.time()
def contatori():            # il traffico di adesso: lo legge il finto `wg` di inst.py
    s = time.time() - t0; d = {}
    for i, (n, _, pub, on, mbps, spans) in enumerate(DEV):
        if on: v = mbps * 125000 * (1 + .5 * math.sin(s / 5 + i)); tx[i] += int(v); rx[i] += int(v * (.3 + .08 * i))
        d[IP[i]] = {"rx": rx[i], "tx": tx[i], "ep": pub + ":51820", **({"hs": 5 + i * 7 + s % 60} if on else {"hs": spans[-1][1] * 60 + s} if spans else {})}
    json.dump(d, open(J("fw.tmp"), "w")); os.replace(J("fw.tmp"), J("fw.json"))
contatori(); p = avvia()
signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
try:
    while p.poll() is None: time.sleep(1); contatori()
except KeyboardInterrupt: pass
finally:
    os.killpg(p.pid, signal.SIGTERM)
