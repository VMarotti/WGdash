"""Corpi ostili e casi limite di POST /api/v1/posizione: lancia il programma installato con un wg0.conf finto e un proxy fidato in locale."""
import http.client, json, os, subprocess, sys, tempfile, time
D = tempfile.mkdtemp(); PORT = 8093
os.makedirs(D + "/state")
json.dump({}, open(D + "/users.json", "w"))
KEYS = [subprocess.run(["wg", "pubkey"], input=subprocess.run(["wg", "genkey"], capture_output=True, text=True).stdout, capture_output=True, text=True).stdout.strip() for _ in range(3)]
open(D + "/names.json", "w").write(json.dumps({"peers": {}}))
fake = D + "/wg"
open(fake, "w").write("#!/usr/bin/env python3\nimport sys\nK=%r\ns=sys.argv[3] if len(sys.argv)>3 else ''\nif s=='dump':\n  print('x\\tx\\t51820\\toff')\n  for i,k in enumerate(K): print('\\t'.join([k,'(none)','203.0.113.%%d:1'%%(i+1),'10.0.0.%%d/32'%%(i+2),'0','0','0','off']))\nfor i,k in enumerate(K):\n  v={'peers':k,'allowed-ips':k+'\\t10.0.0.%%d/32'%%(i+2),'transfer':k+'\\t0\\t0','latest-handshakes':k+'\\t0','endpoints':k+'\\t203.0.113.%%d:1'%%(i+1),'persistent-keepalive':k+'\\toff'}.get(s)\n  if v: print(v)\n" % KEYS)
os.chmod(fake, 0o755)
env = dict(os.environ, WGDASH_WG=fake, WGDASH_STATE=D + "/state", WGDASH_USERS=D + "/users.json", WGDASH_NAMES=D + "/names.json", WGDASH_PORT=str(PORT), WGDASH_HOST="127.0.0.1", WGDASH_DIRECT_WG="1",
           WGDASH_TRUSTED_PROXIES="127.0.0.1", WGDASH_SOCK=D + "/no.sock")
app = subprocess.Popen(["python3", "-I", os.path.join(sys.argv[1] if len(sys.argv) > 1 else "/usr/share/wgdash", "app.py")], env=env, stdout=open(D + "/log", "w"), stderr=subprocess.STDOUT)
ok = bad = 0
def chk(n, c, d=""):
    global ok, bad
    print(("PASS  " if c else "FAIL  ") + n + ("" if c else "  -> %r" % (d,))); ok += bool(c); bad += not c
def post(body, ip="10.0.0.2", ct="application/json", raw=False):
    c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=8)
    h = {"X-Forwarded-For": ip}
    if ct: h["Content-Type"] = ct
    c.request("POST", "/api/v1/posizione", body if raw else json.dumps(body), h); r = c.getresponse(); d = r.read()
    return r.status, d.decode(errors="replace"), r.getheader("Access-Control-Allow-Origin")
try:
    for _ in range(40):
        time.sleep(.25)
        try:
            if post({"x": 1})[0] == 400: break
        except OSError: pass
    chk("dispositivo riconosciuto dall'indirizzo VPN", post({"x": 1})[0] == 400, post({"x": 1}))
    chk("indirizzo VPN non assegnato -> 403", post({"lat": 41, "lon": 12}, "10.0.0.99")[0] == 403)
    chk("indirizzo del server -> 403", post({"lat": 41, "lon": 12}, "10.0.0.1")[0] == 403)
    for ct in ("text/plain", "application/x-www-form-urlencoded", "multipart/form-data", None):
        s = post({"lat": 41, "lon": 12}, ct=ct); chk("tipo %s -> 415, senza consenso CORS" % ct, s[0] == 415 and not s[2], s)
    for b in ({}, [], "x", None, 5, {"lat": 91, "lon": 1}, {"lat": 1, "lon": 181}, {"lat": 0, "lon": 0}, {"lat": True, "lon": 1}, {"lat": [1], "lon": {}}, {"lat": "nan", "lon": "inf"}, {"lat": "<script>", "lon": 1},
              {"lat": "1" * 500, "lon": 1}, {"pos": "x"}, {"pos": "9" * 5000}, {"lat": 10 ** 400, "lon": 1}, {"_type": "location"}, {"_type": "location", "lat": "a", "lon": 3}):
        s = post(b); chk("rifiutato " + json.dumps(b)[:60], s[0] == 400, s)
    chk("NaN e Infinity -> 400", post('{"lat": NaN, "lon": Infinity}', raw=True)[0] == 400)
    chk("annidamento profondo -> 400", post("[" * 9000, raw=True)[0] == 400)
    chk("corpo oltre 24 KB -> 400", post({"lat": 1, "lon": 1, "x": "a" * 30000})[0] == 400)
    for b in ({"_type": ["location"]}, {"_type": "cmd", "action": "dump"}, {"_type": "waypoint", "lat": 1, "lon": 2}, {"_type": {"a": 1}}):
        s = post(b); chk("altri messaggi OwnTracks ignorati " + json.dumps(b)[:40], s[:2] == (200, "[]"), s)
    s = post({"lat": "41,9028", "lon": "12,4964", "acc": "15"}); chk("coordinate con la virgola -> Roma", s[0] == 200 and "Roma" in s[1], s)
    chk("secondo invio subito -> 429", post({"lat": 41.7, "lon": 12.6})[0] == 429)
    s = post({"pos": "45.4642, 9.19"}, "10.0.0.3"); chk("altro dispositivo, testo unico -> Milano", "Milano" in s[1], s)
    P = json.load(open(D + "/state/positions.json")); chk("ognuno solo la propria", len(P) == 2 and sorted(round(v["lat"]) for v in P.values()) == [42, 45], P)
    now = int(time.time())
    for t in (-5, 0, "x", 10 ** 30, True, now - 90000, 1.5): post({"_type": "location", "lat": 10, "lon": 10, "tst": t}, "10.0.0.4")
    P = json.load(open(D + "/state/positions.json")); chk("orari assurdi mai nel futuro", all(v["t"] <= time.time() for v in P.values()), P)
    s = post({"dimentica": True}); P = json.load(open(D + "/state/positions.json")); chk("dimentica: solo la propria", s[0] == 200 and all(round(v["lat"]) != 42 for v in P.values()), P)
    chk("file 0600", os.stat(D + "/state/positions.json").st_mode & 0o777 == 0o600)
    chk("nessun traceback", "Traceback" not in open(D + "/log").read(), open(D + "/log").read()[-600:])
finally:
    app.terminate()
print("%d superati, %d falliti" % (ok, bad)); sys.exit(bool(bad))
