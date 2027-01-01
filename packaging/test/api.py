#!/usr/bin/env python3
"""api.py BASE USER PASS azione [arg]  - chiamate di prova alla dashboard (gira nel container)
azioni: login | token-create | token-read TOKEN | add-peer NOME PUBKEY | peers | users-create NOME PW | state"""
import http.client, json, os, socket, subprocess, sys, time
from urllib.parse import urlsplit
base, user, pw, act = sys.argv[1:5]; arg = sys.argv[5:]
u = urlsplit(base)
def rq(m, p, body=None, ck=None, hdr=None):
    c = http.client.HTTPConnection(u.hostname, u.port, timeout=20)
    h = {"Content-Type": "application/json", "X-Requested-With": "wgdash"}
    if ck: h["Cookie"] = "wgdash_session=" + ck
    if hdr: h.update(hdr)
    c.request(m, p, json.dumps(body) if body is not None else None, h)
    r = c.getresponse(); d = r.read(); sc = r.getheader("Set-Cookie") or ""
    try: j = json.loads(d)
    except ValueError: j = d.decode(errors="replace")[:200]
    return r.status, j, (sc.split(";")[0].split("=", 1)[1] if sc.startswith("wgdash_session=") else None)
if act == "token-read":
    st, j, _ = rq("GET", "/api/v1/peer-names", hdr={"Authorization": "Bearer " + arg[0]}); print(st, json.dumps(j)); sys.exit(0 if st == 200 else 1)
if act == "uso":             # come sondanet: app e siti del dispositivo 10.0.0.2
    P = lambda n: {"giu": 9000 * n, "su": 700 * n, "inet": [8000 * n, 600 * n], "app": [["YouTube", 6000 * n, 100 * n]], "siti": [["googlevideo.com", 6000 * n, 100 * n]]}
    st, j, _ = rq("POST", "/api/v1/uso", {"v": 1, "generato": int(time.time()), "dispositivi": {"10.0.0.2": {"1": P(1), "7": P(7)}}}, hdr={"Authorization": "Bearer " + arg[0]}); print(st, j); sys.exit(0 if st == 200 else 1)
if act == "speed":           # speed INTERFACCIA: la prova di velocita' come la fa il browser, passando da quell'interfaccia
    class Conn(http.client.HTTPConnection):
        def connect(self): self.sock = socket.socket(); self.sock.settimeout(20); self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, arg[0].encode()); self.sock.connect((self.host, self.port))
    http.client.HTTPConnection = Conn
st, j, ck = rq("POST", "/api/login", {"username": user, "password": pw})
if st != 200: print("login", st, j); sys.exit(1)
if act == "login": print("login 200"); sys.exit(0)
if act == "token-create":
    st, j, _ = rq("POST", "/api/readtoken/create", {"password": pw, "label": "sondanet", "allowed": ""}, ck); print(st, json.dumps(j)); sys.exit(0 if st == 200 else 1)
if act == "add-peer":
    st, j, _ = rq("POST", "/api/peers/add", {"password": pw, "name": arg[0], "public_key": arg[1], "preshared_key": subprocess.run(["wg","genpsk"],capture_output=True,text=True).stdout.strip(), "client_allowed_ips": "0.0.0.0/0"}, ck); print(st, json.dumps(j)[:300]); sys.exit(0 if st == 200 else 1)
if act == "users-create":
    st, j, _ = rq("POST", "/api/users/create", {"password": pw, "name": arg[0], "new_password": arg[1]}, ck); print(st, json.dumps(j)[:200]); sys.exit(0 if st == 200 else 1)
if act == "post":            # post PERCORSO JSON  (la password di conferma si aggiunge da sola)
    st, j, _ = rq("POST", arg[0], dict(json.loads(arg[1]), password=pw), ck); print(st, json.dumps(j)[:300]); sys.exit(0 if st == 200 else 1)
if act == "speed":
    st, j, _ = rq("POST", "/api/speed/start", {"mode": "leggera"}, ck)
    if st != 200: print(st, j); sys.exit(1)
    k = j["key"]; H = {"Cookie": "wgdash_session=" + ck, "X-Requested-With": "wgdash"}; c = http.client.HTTPConnection(u.hostname, u.port)
    def one(m, p, b=None): c.request(m, p, b, H); r = c.getresponse(); d = r.read(); assert r.status == 200, (p, r.status, d[:200]); return d
    t = time.time(); [one("GET", "/api/speed/ping?k=" + k) for _ in range(10)]; ping = (time.time() - t) * 100; t = time.time(); n = len(one("GET", "/api/speed/down?n=8000000&k=" + k)); down = n * 8 / (time.time() - t)
    for _ in range(8): one("POST", "/api/speed/up?k=" + k, os.urandom(1 << 19))
    st, j, _ = rq("POST", "/api/speed/end", {"k": k, "ping": ping, "jitter": 1, "down": down}, ck); print(st, json.dumps(j)); sys.exit(0 if st == 200 else 1)
if act == "novita":          # cio' che la 9.3.0 aggiunge, in una riga da confrontare prima e dopo
    st, s, _ = rq("GET", "/api/state", ck=ck); i = next(p["id"] for p in s["peers"] if p["ip"] == "10.0.0.2")
    c, o, v = (rq("GET", a, ck=ck)[1] for a in ("/api/checkmk", "/api/uso?id=" + i, "/api/speed?id=" + i)); r = c.get("reading") or {}
    print(c.get("url"), c.get("user"), c.get("state"), r.get("node"), json.dumps(o.get("per"), sort_keys=True), "prove", len(v["tests"]), json.dumps(v["tests"][-1:], sort_keys=True)); sys.exit(0)
if act in ("get", "peer-id"):
    st, j, _ = rq("GET", "/api/state" if act == "peer-id" else arg[0], ck=ck)
    print(next(p["id"] for p in j["peers"] if p["name"] == arg[0]) if act == "peer-id" else json.dumps(j, sort_keys=True)); sys.exit(0 if st == 200 else 1)
if act in ("peers", "state"):
    st, j, _ = rq("GET", "/api/state", ck=ck)
    if act == "peers": print(st, sorted((p.get("name"), p.get("ip") or p.get("address")) for p in (j.get("peers") or [])) if isinstance(j, dict) else j)
    else: print(st, list(j)[:20] if isinstance(j, dict) else j)
    sys.exit(0 if st == 200 else 1)
print("azione sconosciuta"); sys.exit(2)
