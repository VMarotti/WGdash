#!/usr/bin/env python3
"""Anelli, Checkmk, prova di velocita', app e siti, lato server, sul programma vero e via HTTP: python3 t_velocita_checkmk.py CARTELLA_PROGRAMMA [PORTA [1|2]]  (le due parti si possono lanciare insieme, su porte diverse)
Anelli e storico, periodi insieme, Checkmk (finto), prova di velocita', app e siti. Chi parla e' deciso da X-Forwarded-For."""
import atexit, hashlib, http.client, json, os, shutil, signal, stat, subprocess, sys, tempfile, time
qui = os.path.dirname(os.path.abspath(__file__)); src = os.path.abspath(sys.argv[1]); PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 18411; CMK = PORT + 1
T = tempfile.mkdtemp(prefix="t930-"); D = os.path.join(T, "i"); MODO = os.path.join(T, "modo"); PW = "password-di-prova-123"; esiti = []
open(MODO, "w").write("ok")
PARTE, fase = (sys.argv[3] if len(sys.argv) > 3 else ""), "1"
def prova(nome, fn):
    if PARTE and PARTE != fase: return
    try: ok = fn(); nota = ""
    except Exception as e: ok, nota = False, "%s: %s" % (type(e).__name__, str(e)[:160])
    if isinstance(ok, tuple): ok, nota = ok[0], str(ok[1])[:260]
    esiti.append(bool(ok)); print("%s %s%s" % ("OK  " if ok else "FAIL", nome, "" if ok or not nota else " (%s)" % nota), flush=True)
def avvia():
    env = dict(os.environ, WGDASH_TRUSTED_PROXIES="127.0.0.1", WGDASH_CHECKMK_EVERY="1")
    p = subprocess.Popen([sys.executable, os.path.join(qui, "inst.py"), src, str(PORT), "50", D], env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, start_new_session=True)
    p.stdout.readline()
    for _ in range(60):
        try: http.client.HTTPConnection("127.0.0.1", PORT, timeout=2).request("GET", "/login.html"); return p
        except OSError: time.sleep(.2)
    raise SystemExit("il programma non parte")
def ferma(p): os.killpg(p.pid, signal.SIGTERM); p.wait(); time.sleep(.6)
@atexit.register
def pulisci():                       # anche se la prova si ferma a meta' non resta niente acceso
    finto.kill()
    if I.poll() is None: os.killpg(I.pid, signal.SIGKILL)
finto = subprocess.Popen([sys.executable, os.path.join(qui, "finto_checkmk.py"), str(CMK)], env=dict(os.environ, FINTO_MODO=MODO))
I = avvia(); CK = [""]
def rq(m, p, body=None, ip="192.168.2.9", raw=None, hdr=None, conn=None, tempo=30, sess=True):
    c = conn or http.client.HTTPConnection("127.0.0.1", PORT, timeout=tempo); h = {"X-Forwarded-For": ip, "X-Requested-With": "wgdash"}
    if sess: h["Cookie"] = "wgdash_session=" + CK[0]
    if body is not None: raw = json.dumps(body).encode(); h["Content-Type"] = "application/json"
    h.update(hdr or {}); h = {k: v for k, v in h.items() if v is not None}; c.request(m, p, raw, h); r = c.getresponse(); d = r.read()
    if not CK[0] and "Set-Cookie" in r.headers: CK[0] = r.headers["Set-Cookie"].split(";")[0].split("=", 1)[1]
    try: return r.status, json.loads(d)
    except ValueError: return r.status, d
def entra():
    CK[0] = ""; assert rq("POST", "/api/login", {"username": "admin", "password": PW})[0] == 200 and CK[0]
    for _ in range(40):                         # i dispositivi compaiono con la prima lettura di WireGuard
        v = rq("GET", "/api/state")[1]["peers"]
        if v: return v
        time.sleep(.2)
peers = entra()
UNO, DUE = [next(p["id"] for p in peers if p["ip"] == i) for i in ("10.0.0.2", "10.0.0.3")]
su = lambda *a: os.path.join(D, *a)

print("== periodi ==")
def periodi():
    tutti = rq("GET", "/api/pies?days=all")[1]; uno = {k: rq("GET", "/api/pies?days=" + k)[1] for k in ("1", "7", "30")}
    campi = {"devices", "orgs", "places", "when", "down", "up"}
    return set(tutti) >= {"1", "7", "30"} and all(campi <= set(tutti[k]) and campi <= set(uno[k]) for k in uno), {k: list(v) for k, v in tutti.items() if isinstance(v, dict)}
prova("i tre periodi arrivano insieme, con operatori e luoghi in tutti", periodi)
prova("periodo sconosciuto rifiutato", lambda: [rq("GET", "/api/pies?days=" + x)[0] for x in ("2", "-1", "9999", "ALL", "1%00")] == [400] * 5)
def svelti(): t = time.time(); [rq("GET", "/api/pies?days=all") for _ in range(20)]; return (time.time() - t) / 20 < .1, (time.time() - t) / 20
prova("risposta sotto i 100 ms", svelti)

print("== anelli ==")
def anelli():
    time.sleep(2.2); s = rq("GET", "/api/system")[1]; mem = {l.split(":")[0]: int(l.split()[1]) * 1024 for l in open("/proc/meminfo")}; usata = mem["MemTotal"] - mem["MemAvailable"]
    return 0 <= s["cpu"] <= 100 and s["mem"]["total"] == mem["MemTotal"] and abs(s["mem"]["used"] - usata) < .1 * mem["MemTotal"] and 0 < s["disk"]["used"] < s["disk"]["total"] and s["cores"] == os.cpu_count() and abs(s["uptime"] - float(open("/proc/uptime").read().split()[0])) < 5 and "hist" not in s, s
prova("CPU, memoria, disco e accensione corrispondono a quelli della macchina", anelli)
def lavoro():
    f = [subprocess.Popen([sys.executable, "-c", "import time\nt=time.time()+7\nwhile time.time()<t: pass"]) for _ in range(os.cpu_count())]; time.sleep(6.4); v = rq("GET", "/api/system")[1]["cpu"]; [x.wait() for x in f]; return v > 70, v
prova("l'anello della CPU sale quando la macchina lavora", lavoro)
prova("storico: 144 punti per ogni misura", lambda: (lambda h: all(len(h[k]) == 144 for k in ("cpu", "mem", "disk", "temp")) and h["step"] == 600 and abs(h["end"] - time.time()) <= 600)(rq("GET", "/api/system?storico=1")[1]["hist"]))
prova("senza accesso niente dati", lambda: [rq("GET", p, sess=False)[0] for p in ("/api/system", "/api/pies?days=all", "/api/speed/info", "/api/uso?id=" + UNO, "/api/speed?id=" + UNO, "/api/checkmk", "/api/speed/down?k=x&n=9", "/api/speed/ping?k=x")] == [401] * 8)
prova("le pagine nuove vogliono l'accesso", lambda: [rq("GET", p, sess=False)[0] in (302, 401, 404) for p in ("/speed.html", "/speed.js", "/rings.js")] == [True] * 3 and rq("GET", "/speed.html")[0] == 200)

print("== Checkmk ==")
B = {"url": "http://127.0.0.1:%d/monitoring" % CMK, "user": "dashboard", "secret": "segreto-di-prova-1", "host": "vpn-server", "password": PW}
save = lambda **k: rq("POST", "/api/checkmk/save", dict(B, **k)); F = su("etc", "checkmk.json")
def temp(vuole, quanto=20):
    for _ in range(quanto * 2):
        t = rq("GET", "/api/system")[1]["temp"]
        if vuole(t): return True, t
        time.sleep(.5)
    return False, t
def errore(parole, **k): s, r = save(**k); return s == 400 and parole in r["error"] and not os.path.exists(F), (s, r)
prova("spento all'inizio", lambda: rq("GET", "/api/system")[1]["temp"] == {"state": "off", "error": ""} and rq("GET", "/api/checkmk")[1]["enabled"] is False)
prova("senza la password di conferma non si cambia", lambda: save(password="sbagliata")[0] == 403 and not os.path.exists(F))
prova("segreto sbagliato: lo dice e non salva", lambda: errore("rifiuta l'utente o il segreto", secret="altro"))
prova("sito sbagliato: lo dice e non salva", lambda: errore("sito «altro» non c'è", url="http://127.0.0.1:%d/altro" % CMK))
prova("indirizzo senza sito: lo dice", lambda: errore("nome del sito", url="http://127.0.0.1:%d" % CMK))
prova("server spento: lo dice", lambda: errore("Non riesco a collegarmi", url="http://127.0.0.1:%d/monitoring" % (CMK + 7)))
prova("nome che Checkmk non conosce: elenca quelli giusti", lambda: errore("vpn-server", host="pippo"))
prova("indirizzi strani rifiutati", lambda: all(save(url=u)[0] == 400 for u in ("file:///etc/passwd", "gopher://a/b", "http://a b/c", "http://127.0.0.1:99999/x", "http://u:p@127.0.0.1/monitoring", "javascript:1", "http:///monitoring", "x" * 400)) and not os.path.exists(F))
prova("caratteri nascosti nel segreto o nell'utente rifiutati", lambda: all(save(**k)[0] == 400 for k in ({"secret": "a\r\nX: 1"}, {"user": "a b"}, {"user": "a\nb"}, {"host": "../x"}, {"secret": 5}, {"user": ["x"]})))
def senza(): open(MODO, "w").write("senza"); r = errore("non c'è un servizio con la temperatura"); open(MODO, "w").write("ok"); return r
prova("nodo senza sensore: lo dice", senza)
def matto(): open(MODO, "w").write("matto"); r = errore("non è quella di Checkmk"); open(MODO, "w").write("ok"); return r
prova("risposta che non e' di Checkmk: lo dice", matto)
def lento(): open(MODO, "w").write("lento"); t = time.time(); r = errore("non risponde"); open(MODO, "w").write("ok"); return r[0] and time.time() - t < 12, (r, time.time() - t)
prova("Checkmk che non risponde: errore entro 12 secondi, il resto continua", lento)
prova("collegamento giusto: salvato", lambda: (lambda r: (r[0] == 200 and r[1]["result"]["reading"]["node"] == "pve-node3" if "result" in r[1] else r[0] == 200, r))(save()))
prova("temperatura del nodo giusto, dal sensore della CPU", lambda: temp(lambda t: t.get("node") == "pve-node3" and 47 <= t.get("c", 0) <= 50 and t["max"] == 90))
prova("file solo di root (0600)", lambda: stat.S_IMODE(os.stat(F).st_mode) == 0o600)
prova("il segreto non esce mai: ne' dalla pagina ne' dal registro", lambda: "segreto-di" not in json.dumps(rq("GET", "/api/checkmk")[1]) and rq("GET", "/api/checkmk")[1]["has_secret"] is True and "segreto-di" not in open(su("audit.log")).read() and "checkmk_set" in open(su("audit.log")).read())
prova("segreto vuoto: resta quello salvato, ma non per un altro indirizzo", lambda: save(secret="")[0] == 200 and save(secret="", url="http://localhost:%d/monitoring" % CMK)[0] == 400)
prova("nome vuoto: trova da solo questo server", lambda: save(host="")[0] == 200 and rq("GET", "/api/checkmk")[1]["reading"]["vm"] == os.uname().nodename.split(".")[0])
def ultima(): open(MODO, "w").write("matto"); r = temp(lambda t: t["state"] == "error" and t.get("node") == "pve-node3", 25); open(MODO, "w").write("ok"); return r[0] and temp(lambda t: t["state"] == "ok", 25)[0], r
prova("Checkmk che si guasta: resta l'ultima misura, con l'errore; poi si riprende da solo", ultima)
def fermo(): open(MODO, "w").write("fermo"); r = temp(lambda t: "c" not in t, 25); open(MODO, "w").write("ok"); return r
prova("misura vecchia di un'ora: non viene mostrata come buona", fermo)

print("== velocita' ==")
fase = "2"
if PARTE == "2": save()
inizio = lambda ip="10.0.0.2", mode="leggera", **k: rq("POST", "/api/speed/start", {"mode": mode}, ip=ip, **k)
prova("chi non e' nella VPN non puo' provare", lambda: inizio("192.168.2.9")[0] == 403 and rq("GET", "/api/speed/info")[1]["me"] is None)
prova("la pagina riconosce il dispositivo dall'indirizzo", lambda: rq("GET", "/api/speed/info", ip="10.0.0.2")[1]["me"]["id"] == UNO)
prova("serve l'accesso e l'intestazione della dashboard", lambda: inizio(sess=False)[0] == 401 and inizio(hdr={"X-Requested-With": None})[0] == 403)
prova("tipo di prova sconosciuto rifiutato", lambda: [rq("POST", "/api/speed/start", {"mode": m}, ip="10.0.0.2")[0] for m in ("x", None, 5, ["leggera"], {})] == [400] * 5)
R = {}
def intera():
    s, p = inizio(); k = p["key"]; assert s == 200, p
    if inizio("10.0.0.3")[0] != 409: return False, "due prove insieme"
    if [rq("GET", "/api/speed/down?n=9&k=" + x, ip="10.0.0.2")[0] for x in ("", "x", k[:-1])] != [409] * 3 or rq("GET", "/api/speed/ping?k=" + k, ip="10.0.0.3")[0] != 409: return False, "chiave"
    if rq("GET", "/api/speed/ping?k=" + k, ip="10.0.0.2") != (200, b"ok"): return False, "ping"
    d = rq("GET", "/api/speed/down?n=3000000&k=" + k, ip="10.0.0.2")[1]
    if len(d) != 3000000 or len(set(d[:4000])) < 200: return False, "scarico"
    if [rq("GET", "/api/speed/down?n=%s&k=%s" % (n, k), ip="10.0.0.2")[0] for n in ("0", "-5", "x", "")] != [429] * 4: return False, "quantita' non valide"
    c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=20); v = []
    for i in range(6): v.append(rq("POST", "/api/speed/up?k=" + k, raw=os.urandom(400000), ip="10.0.0.2", conn=c, hdr={"Content-Type": "application/octet-stream"})); time.sleep(.05)
    if [x[0] for x in v] != [200] * 6 or not v[-1][1]["bps"]: return False, v
    if rq("POST", "/api/speed/up?k=" + k, raw=b"x" * ((1 << 20) + 1), ip="10.0.0.2")[0] != 413: return False, "troppo grande"
    s, r = rq("POST", "/api/speed/end", {"k": k, "ping": 21.5, "jitter": 2, "down": 31e6}, ip="10.0.0.2"); R.update(r)
    return s == 200 and r["down"] == 31000000 and r["ping"] == 21.5 and 5e6 < r["up"] < 1e10 and r["used"] == 3000000 + 2400000, r
prova("prova intera: chiave, scarico, invio, risultato, una alla volta", intera)
prova("la velocita' di invio misurata e' quella vera", lambda: (20e6 < R["up"] < 80e6, R["up"]))
prova("risultato nella scheda e nell'elenco", lambda: rq("GET", "/api/speed?id=" + UNO)[1]["tests"][-1]["t"] == R["t"] and rq("GET", "/api/speed/info")[1]["last"][0]["id"] == UNO)
prova("subito dopo bisogna aspettare", lambda: inizio()[0] == 429)
def tetto():
    time.sleep(5.2); k = inizio()[1]["key"]; n = 0
    while True:
        s, d = rq("GET", "/api/speed/down?n=9000000&k=" + k, ip="10.0.0.2")
        if s != 200: break
        n += len(d)
    m = 0
    while rq("POST", "/api/speed/up?k=" + k, raw=b"z" * (1 << 20), ip="10.0.0.2")[0] == 200: m += 1
    s = rq("POST", "/api/speed/end", {"k": k, "stop": True}, ip="10.0.0.2")[0]; return n == 20 << 20 and m == 10 and s == 200 and len(rq("GET", "/api/speed?id=" + UNO)[1]["tests"]) == 1, (n, m, s)
prova("tetto di traffico rispettato; una prova fermata non si salva", tetto)
def misure():
    time.sleep(5.2); r = []
    for v in ({"ping": -1}, {"down": 1e20}, {"jitter": "x"}, {"ping": True}, {"down": None}): k = inizio()[1].get("key"); r.append(rq("POST", "/api/speed/end", dict({"k": k, "ping": 1, "jitter": 1, "down": 1e6}, **v), ip="10.0.0.2")[0]); time.sleep(5.2)
    return r == [400] * 5 and len(rq("GET", "/api/speed?id=" + UNO)[1]["tests"]) == 1, r
prova("misure inventate o impossibili rifiutate", misure)
def meta():
    k = inizio("10.0.0.3")[1]["key"]; c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=9); c.request("GET", "/api/speed/down?n=20000000&k=" + k, headers={"X-Forwarded-For": "10.0.0.3", "Cookie": "wgdash_session=" + CK[0]}); r = c.getresponse(); r.read(100000); c.close()
    s = socket_meta(k); time.sleep(.4); return rq("POST", "/api/speed/end", {"k": k, "stop": True}, ip="10.0.0.3")[0] == 200 and rq("GET", "/api/state")[0] == 200, s
def socket_meta(k):
    import socket; s = socket.create_connection(("127.0.0.1", PORT)); s.sendall(("POST /api/speed/up?k=%s HTTP/1.1\r\nHost: x\r\nX-Requested-With: wgdash\r\nX-Forwarded-For: 10.0.0.3\r\nCookie: wgdash_session=%s\r\nContent-Length: 500000\r\n\r\nabc" % (k, CK[0])).encode()); time.sleep(.2); s.close()
prova("connessioni chiuse a meta': il programma continua", meta)
def abbandonata():
    time.sleep(5.2); k = inizio("10.0.0.3")[1]["key"]; prima = inizio("10.0.0.2")[0]; t = time.time()
    while rq("GET", "/api/speed/info")[1]["busy"] and time.time() - t < 30: time.sleep(.3)
    t = time.time() - t; r = rq("GET", "/api/speed/ping?k=" + k, ip="10.0.0.3")[0]; return prima == 409 and 10 < t < 14 and r == 409, (prima, t, r)
prova("prova abbandonata (telefono spento): il posto si libera da solo in 12 secondi", abbandonata)

print("== app e siti ==")
tok = rq("POST", "/api/readtoken/create", {"password": PW, "label": "sondanet", "allowed": ""})[1]; tok = (tok.get("result") or tok)["token"]
P = lambda a=5: {"giu": 9000 * a, "su": 700 * a, "inet": [8000 * a, 600 * a], "app": [["YouTube", 6000 * a, 100 * a], ["<img src=x onerror=alert(1)>", 50, 5]], "siti": [["googlevideo.com", 6000 * a, 100 * a]]}
M = lambda **k: dict({"v": 1, "generato": int(time.time()), "dispositivi": {"10.0.0.2": {"1": P(), "7": P(9)}, "10.0.0.77": {"1": P()}}}, **k)
manda = lambda b=None, t=None, **k: rq("POST", "/api/v1/uso", b if b is not None else M(), hdr=dict({"Authorization": "Bearer " + (t or tok), "X-Requested-With": None}, **k.pop("h", {})), sess=False, **k)
uso = lambda i=UNO: rq("GET", "/api/uso?id=" + i)[1]
prova("prima di tutto: nessun dato, collegamento presente", lambda: (lambda u: (u["state"] == "none" and u["token"] is True, u))(uso()))
prova("senza token, o con uno sbagliato, rifiutato", lambda: manda(t="x" * 40)[0] == 401 and rq("POST", "/api/v1/uso", M(), sess=False)[0] == 401 and rq("POST", "/api/v1/uso", M())[0] == 401)
prova("invio accettato e visibile nella scheda", lambda: (lambda r, u: (r[0] == 200 and u["state"] == "ok" and u["per"]["1"]["giu"] == 45000 and u["per"]["7"]["app"][0] == ["YouTube", 54000, 900], (r, u)))(manda(), uso()))
prova("dispositivo che sondanet non ha visto: scheda vuota, senza errori", lambda: uso(DUE)["per"] == {} and rq("GET", "/api/uso?id=0000000000")[0] == 404)
def brutti():
    b = [M(v=2), M(generato="ieri"), M(generato=1), M(generato=int(time.time()) + 90000), M(dispositivi=[]), M(dispositivi={"10.0.0.2": {"30": P()}}), M(dispositivi={"10.0.0.2": {"1": dict(P(), giu=-1)}}), M(dispositivi={"10.0.0.2": {"1": dict(P(), giu=1.5)}}),
         M(dispositivi={"10.0.0.2": {"1": dict(P(), app=[["a", 1]])}}), M(dispositivi={"10.0.0.2": {"1": dict(P(), app=[["a", 1, 1]] * 11)}}), M(dispositivi={"10.0.0.2": {"1": dict(P(), siti="x")}}), M(dispositivi={str(i): {} for i in range(101)}), [], 5, "x", M(dispositivi={"10.0.0.2": {"1": dict(P(), su=True)}})]
    r = [manda(x)[0] for x in b] + [manda(raw=x, b=None, h={"Content-Type": "application/json"})[0] if False else rq("POST", "/api/v1/uso", raw=x, sess=False, hdr={"Authorization": "Bearer " + tok, "Content-Type": "application/json"})[0] for x in (b"{", b"\xff\xfe", b"[" * 9000, b"")]
    return r == [400] * len(r) and uso()["per"]["1"]["giu"] == 45000, r
prova("messaggi malformati: rifiutati, i dati buoni restano", brutti)
prova("troppo grande 413, tipo sbagliato 415", lambda: rq("POST", "/api/v1/uso", raw=b" " * (300 << 10), sess=False, hdr={"Authorization": "Bearer " + tok, "Content-Type": "application/json"})[0] == 413 and rq("POST", "/api/v1/uso", raw=b"{}", sess=False, hdr={"Authorization": "Bearer " + tok, "Content-Type": "text/plain"})[0] == 415)
def nomi(): manda(M(dispositivi={"10.0.0.2": {"1": dict(P(), app=[["A\u202eB\x00C\nD" + "x" * 200, 5, 5], ["\u200b\n", 1, 1]])}})); a = uso()["per"]["1"]["app"]; return len(a) == 1 and a[0][0] == ("ABCD" + "x" * 200)[:80], a
prova("nomi con caratteri invisibili o lunghissimi ripuliti", nomi)
prova("il token continua a leggere solo i nomi", lambda: rq("GET", "/api/v1/peer-names", sess=False, hdr={"Authorization": "Bearer " + tok})[0] == 200 and rq("GET", "/api/uso?id=" + UNO, sess=False, hdr={"Authorization": "Bearer " + tok})[0] == 401)

print("== dopo un riavvio, chiavi nuove, dispositivi tolti ==")
manda(); time.sleep(1); ferma(I)
f = json.load(open(su("state", "uso.json"))); f["gen"] = int(time.time()) - 7200; json.dump(f, open(su("state", "uso.json"), "w"))
adesso = int(time.time()) // 60 * 60; json.dump({"v": 1, "min": [[adesso - 60 * i, 12.5, 40.0, 33.0, 21.0, 51.0, 60] for i in range(300, 0, -1)]}, open(su("state", "system.json"), "w"))
I = avvia(); entra()
prova("prove di velocita' e storico degli anelli conservati", lambda: len(rq("GET", "/api/speed?id=" + UNO)[1]["tests"]) == 1 and [v for v in rq("GET", "/api/system?storico=1")[1]["hist"]["cpu"][-20:-2] if v] == [12.5] * 18)
prova("dati di sondanet vecchi di due ore: la scheda lo dice", lambda: (lambda u: u["state"] == "late" and 7100 < u["age"] < 7400)(uso()))
prova("Checkmk riparte da solo", lambda: temp(lambda t: t["state"] == "ok" and "c" in t))
def chiave():
    manda(); nk = subprocess.run(["wg", "pubkey"], input=subprocess.run(["wg", "genkey"], capture_output=True, text=True).stdout, capture_output=True, text=True).stdout.strip(); psk = subprocess.run(["wg", "genpsk"], capture_output=True, text=True).stdout.strip()
    s, r = rq("POST", "/api/peers/rekey", {"id": UNO, "new_public_key": nk, "preshared_key": psk, "password": PW}); nuovo = hashlib.sha256(nk.encode()).hexdigest()[:10]
    return s == 200 and len(rq("GET", "/api/speed?id=" + nuovo)[1]["tests"]) == 1 and uso(nuovo)["per"]["1"]["giu"] == 45000 and rq("GET", "/api/speed?id=" + UNO)[0] == 404, (s, r, nuovo)
prova("chiave nuova: prove di velocita', app e siti seguono il dispositivo", chiave)
def tolto():
    v = next(p["id"] for p in rq("GET", "/api/state")[1]["peers"] if p["ip"] == "10.0.0.2"); s, r = rq("POST", "/api/peers/remove", {"id": v, "password": PW}); time.sleep(.5); return s == 200 and all(v not in open(su("state", n)).read() for n in ("speed.json", "uso.json")), (s, r)
prova("dispositivo rimosso: spariscono anche dal disco", tolto)
def via(): s, r = rq("POST", "/api/checkmk/save", {"url": "", "password": PW}); return s == 200 and not os.path.exists(F) and temp(lambda t: t["state"] == "off" and "c" not in t)[0], (s, r)
prova("collegamento a Checkmk tolto: segreto cancellato, anello vuoto", via)
def guasti():
    ferma(I)
    for n in ("speed.json", "uso.json", "system.json", "nets.json"): open(su("state", n), "w").write('{"v":1,"d":{"x":[[[' if n != "speed.json" else '{"v":1,"peers":{"a":[1,{"t":"x"}],"b":5}}')
    open(F, "w").write("{rotto"); globals()["I"] = avvia(); entra()
    return [rq("GET", p)[0] for p in ("/api/system?storico=1", "/api/speed/info", "/api/uso?id=" + DUE, "/api/pies?days=all", "/api/checkmk", "/api/state")] == [200] * 6
prova("file rovinati sul disco: il programma parte lo stesso", guasti)
log = open(su("inst.log")).read(); prova("nessun errore di programma nei registri", lambda: ("Traceback" not in log, log[log.find("Traceback"):][:1500]))
ferma(I); finto.terminate(); shutil.rmtree(T); print("%d/%d" % (sum(esiti), len(esiti))); sys.exit(0 if all(esiti) else 1)
