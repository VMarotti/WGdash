#!/usr/bin/env python3
"""Italiano o inglese (10.1), lato server: python3 t_lingua.py CARTELLA_PROGRAMMA [PORTA [CARTELLA_DELLA_10.0.0]]
Il dizionario, le frasi del server, le pagine e le risposte nelle due lingue, i cookie strani, il ritorno alla 10.0.0.
Con LINGUA=cartella packaging/lingua (e ACORN) controlla anche che le pagine inglesi siano quelle generate dal sorgente."""
import atexit, csv, gzip, http.client, importlib.machinery, importlib.util, io, json, os, re, signal, subprocess, sys, tempfile, time
qui = os.path.dirname(os.path.abspath(__file__)); src = os.path.abspath(sys.argv[1]); PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 18481
VECCHIA = os.path.abspath(sys.argv[3]) if len(sys.argv) > 3 else None; LINGUA = os.environ.get("LINGUA")
T = tempfile.mkdtemp(prefix="tlingua-"); PW = "password-di-prova-123"; esiti = []
def prova(nome, fn):
    try: ok = fn(); nota = ""
    except Exception as e: ok, nota = False, "%s: %s" % (type(e).__name__, str(e)[:300])
    if isinstance(ok, tuple): ok, nota = ok[0], str(ok[1])[:700]
    esiti.append(bool(ok)); print("%s %s%s" % ("OK  " if ok else "FAIL", nome, "" if ok or not nota else " (%s)" % nota), flush=True)

os.environ.update(WGDASH_STATE=os.path.join(T, "u"), WGDASH_NAMES=os.path.join(T, "u", "peers.json")); os.makedirs(os.path.join(T, "u"))
c = importlib.machinery.SourceFileLoader("app_prova", os.path.join(src, "app.py")); M = importlib.util.module_from_spec(importlib.util.spec_from_loader("app_prova", c)); sys.path.insert(0, src); c.exec_module(M); sys.path.pop(0)
E = M.english; D0 = json.load(open(os.path.join(src, "lingua_en.json"), encoding="utf-8")); STATIC = os.path.join(src, "static"); EN = os.path.join(STATIC, "en")
leggi = lambda *a: open(os.path.join(*a), encoding="utf-8").read()

print("== il dizionario ==")
if LINGUA:
    def generate(): r = subprocess.run(["node", os.path.join(LINGUA, "traduci.mjs"), "controlla"], capture_output=True, text=True); return r.returncode == 0 and "0 senza traduzione" in r.stdout, r.stdout + r.stderr
    prova("pagine: nessuna frase senza traduzione, copie inglesi aggiornate", generate)
    def server(): r = subprocess.run([sys.executable, os.path.join(LINGUA, "frasi_server.py")], capture_output=True, text=True); return r.returncode == 0 and not r.stdout, r.stdout
    prova("server: nessun messaggio senza traduzione", server)
    def uguali():
        o = os.path.join(LINGUA, "../../wgdash/static"); return all(leggi(EN, f) == leggi(o, "en", f) for f in os.listdir(os.path.join(o, "en"))) and sorted(os.listdir(EN)) == sorted(os.listdir(os.path.join(o, "en"))), "file diversi"
    prova("le pagine inglesi installate sono quelle del sorgente", uguali)
prova("ogni pagina e ogni script italiano ha la sua copia inglese", lambda: sorted(os.listdir(EN)) == sorted(f for f in os.listdir(STATIC) if f.endswith((".html", ".js"))))
SL = re.compile(r"\$\{(\d+)!?\}")
def posti(): b = [k for t in ("frasi", "registro") for k, v in D0[t].items() if not set(SL.findall(v)) <= set(SL.findall(k)) or not v.strip()]; return not b, b
prova("i valori della traduzione esistono nella frase italiana", posti)
def tutte():
    b = []
    for t, tab in (("frasi", None), ("registro", E.audit)):
        for k, v in D0[t].items():
            val = {n: "VAL%sx" % n for n in SL.findall(k)}; f = lambda s: SL.sub(lambda m: val[m.group(1)], s); r = E.phrase(f(k), tab)
            if r != f(v): b.append((f(k), r))
    return not b, b
prova("ogni frase con dei valori dentro diventa la sua traduzione, non quella di un'altra", tutte)
def annidate(): r = E.phrase("L'interfaccia VPN è disattivata fino al 30/12 alle 18:00: nessun dispositivo può collegarsi. Riattivala da Impostazioni."); return r.startswith("The VPN interface is turned off until 30/12"), r
prova("frase dentro la frase", annidate)
prova("luoghi: citta', regioni e parole del programma; operatori e sigle restano", lambda: (lambda r: (r == ["TIM, Milan, IT", "Tuscany", "Home network", "Others", "Vodafone Italia, Rome, IT", "", "Boh, XX"], r))([E.place(x) for x in ("TIM, Milano, IT", "Toscana", "Rete di casa", "Altri", "Vodafone Italia, Roma, IT", "", "Boh, XX")]))
def testo_utente():
    x = {"peers": [{"name": "Altri", "note": "errore", "id": "1"}, {"name": "da Mario", "note": "non trovato"}], "taken": [{"ip": "10.0.0.1", "name": "indirizzo del server"}, {"ip": "10.0.0.2", "name": "indirizzo del server"}], "server": "10.0.0.1", "error": "errore"}
    prima = json.dumps(x); r = E.obj(x); return json.dumps(x) == prima and r["peers"] == x["peers"] and [t["name"] for t in r["taken"]] == ["server address", "indirizzo del server"] and r["error"] == "error", r
prova("nomi e note dei dispositivi non si traducono mai, l'originale in memoria non cambia", testo_utente)
def registro():
    R = lambda a, d, w="admin": {"action": a, "detail": d, "actor": w, "time": "x"}
    r = E.audit_rows({"matches": 9, "rows": [R("add_peer", "da Mario 10.0.0.9/32 key=abc... routes=predefinito"), R("suspend_peer", "utente Rossi (azione multipla)"), R("rename_peer", "per 5 s -> da casa key=abc..."), R("client_routes", "Altro -> predefinito"), R("login_ok", "da 10.0.0.2"), R("login_fail", "da 1.2.3.4", "(utente sconosciuto)"), R("offsite_copy", "COPIA FALLITA: errore", "sistema"), R("vpn_disable", "per 3600 s"), R("add_peer", "sistema", "sistema")]})["rows"]
    v = [(x["detail"], x["actor"]) for x in r]
    return v == [("da Mario 10.0.0.9/32 key=abc... routes=default", "admin"), ("utente Rossi (bulk action)", "admin"), ("per 5 s -> da casa key=abc...", "admin"), ("Altro -> default", "admin"), ("from 10.0.0.2", "admin"), ("from 1.2.3.4", "(unknown user)"), ("COPY FAILED: error", "system"), ("for 3600 s", "admin"), ("sistema", "sistema")], v
prova("registro: si traducono le parole del programma, non un dispositivo che si chiama «da Mario»", registro)
def lenta():
    peggio = ["a" * 1500, "${0}" * 300, " " * 1500, "da " * 500, "copie=SI cartella=" * 80, "L'indirizzo " * 120, "x" * 200000, " (azione multipla)" * 80, " -> " * 370, ": " * 740]; t = time.time()
    for s in peggio: E.phrase(s); E.phrase(s, E.audit); E.place(s); E.place(s.replace(" ", ", "))
    t = (time.time() - t) * 1000 / len(peggio); return t < 25, "%.1f ms l'uno" % t
prova("testi fatti apposta per rallentarla: pochi millesimi l'uno", lenta)
def grande():
    p = {"id": "p", "name": "Dispositivo", "note": "n", "ip": "10.0.0.2", "geo": {"city": "Milano", "org": "TIM", "country": "Italy", "region": "Lombardia"}, "q": {"loss": 0}, "a": [1] * 20}; x = {"peers": [dict(p) for _ in range(250)]}
    t = time.time(); E.obj(x); a = time.time() - t; righe = {"rows": [{"action": "login_ok", "actor": "admin", "detail": "da 10.0.%d.%d" % (i // 250, i % 250)} for i in range(2000)]}; t = time.time(); E.audit_rows(righe); g = time.time() - t
    return a < .05 and g < .4, "stato %.0f ms, registro %.0f ms" % (a * 1000, g * 1000)
prova("250 dispositivi e 2000 righe di registro si traducono in un attimo", grande)
def rotto():
    r = []
    for t in (None, "", "{", "[]", '{"frasi":[]}', '{"frasi":{},"registro":{},"luoghi":5,"colonne":{}}'):
        f = os.path.join(T, "rotto.json")
        if t is None: f += "x"
        else: open(f, "w").write(t)
        e = M.English(f); r.append(e.phrase("errore") == "errore" and e.obj({"error": "da 5"}) == {"error": "da 5"} and e.audit_rows({"rows": [{"action": "login_ok", "detail": "da 5", "actor": "x"}]})["rows"][0]["detail"] == "da 5")
    return all(r), r
prova("dizionario mancante o rovinato: i messaggi restano in italiano e il programma va", rotto)

print("== nel programma acceso ==")
D = os.path.join(T, "i"); CK = [""]; P = [None]
def avvia(cartella=src):
    p = subprocess.Popen([sys.executable, os.path.join(qui, "inst.py"), cartella, str(PORT), "50", D], env=dict({k: v for k, v in os.environ.items() if k not in ("WGDASH_STATE", "WGDASH_NAMES")}, WGDASH_TRUSTED_PROXIES="127.0.0.1"), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, start_new_session=True); P[0] = p; p.stdout.readline()
    for _ in range(80):
        try: http.client.HTTPConnection("127.0.0.1", PORT, timeout=2).request("GET", "/login.html"); break
        except OSError: time.sleep(.2)
    CK[0] = ""; s, d = rq("POST", "/api/login", {"username": "admin", "password": PW}, lang=None); assert s == 200, (s, d); CK[0] = rq.set[0].split(";")[0].split("=", 1)[1]
    for _ in range(50):
        if rq("GET", "/api/state")[1]["peers"]: return
        time.sleep(.2)
def ferma(): os.killpg(P[0].pid, signal.SIGTERM); P[0].wait(); time.sleep(.6)
@atexit.register
def pulisci():
    if P[0] and P[0].poll() is None: os.killpg(P[0].pid, signal.SIGKILL)
def rq(m, p, body=None, lang=None, sess=True, hdr=None, cookie=None):
    """lang: None = nessun cookie della lingua; cookie: testo grezzo da aggiungere"""
    c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=30); h = {"X-Forwarded-For": "192.168.2.9", "X-Requested-With": "wgdash"}; raw = None
    v = (["wgdash_session=" + CK[0]] if sess and CK[0] else []) + (["wgdash-lang=" + lang] if lang is not None else []) + ([cookie] if cookie is not None else [])
    if v: h["Cookie"] = "; ".join(v)
    if body is not None: raw = json.dumps(body).encode(); h["Content-Type"] = "application/json"
    h.update(hdr or {}); c.request(m, p, raw, h); r = c.getresponse(); d = r.read(); rq.h = r.headers; rq.set = r.headers.get_all("Set-Cookie") or []
    if r.headers.get("Content-Encoding") == "gzip": d = gzip.decompress(d)
    try: return r.status, json.loads(d)
    except ValueError: return r.status, d
it = lambda p, **k: rq("GET", p, **k); en = lambda p, **k: rq("GET", p, lang="en", **k); post = lambda p, b, lang=None: rq("POST", p, dict({"password": PW}, **b), lang=lang)
os.makedirs(D); json.dump({"10.0.0.2": {"rx": 5000, "tx": 9000, "hs": 20, "ep": "1.2.3.20:4000"}}, open(os.path.join(D, "fw.json"), "w")); avvia()
PAG = sorted(f for f in os.listdir(EN) if f.endswith(".html"))
def lingua_di(b): b = b.decode(); return ("en" if '<html lang="en"' in b else "it" if '<html lang="it"' in b else "?") + ("/en" if '"/en/' in b else "")
prova("senza scelta: ogni pagina in italiano, con gli script italiani", lambda: (lambda r: (set(r) == {(200, "it")}, r))([(lambda s, b: (s, lingua_di(b)))(*it("/" + f, sess=f != "login.html")) for f in PAG]))
prova("con l'inglese: stesso indirizzo, ogni pagina e i suoi script in inglese", lambda: (lambda r: (set(r) == {(200, "en/en")}, r))([(lambda s, b: (s, lingua_di(b)))(*en("/" + f, sess=f != "login.html")) for f in PAG]))
def script():
    r = {}
    for f in PAG:
        for u in re.findall(r'(?:src|href)="(/[^"]+)"', en("/" + f, sess=f != "login.html")[1].decode()):
            if u.endswith(".html") or "?" not in u and not re.search(r"\.(js|css|svg|webp|woff2)$", u): continue
            s, b = en(u); r[u] = s, rq.h["Content-Type"].split(";")[0], "immutable" in rq.h["Cache-Control"], u.split("?")[0].endswith(".js") and not u.startswith(("/en/", "/vendor/"))
    b = {u: v for u, v in r.items() if v[0] != 200 or not v[2] or v[3]}; return not b and len(r) > 20, b or r
prova("gli script inglesi arrivano tutti, con l'impronta della versione e tenuti dal browser", script)
STRANI = ["EN", "En", "en ", " en", "en-GB", "it", "", "fr", "enn", "../../etc/passwd", "en%0d%0aX-Y: 1", '"en"', "en,it", "e" * 3000, "en\x00", "\xe8n", "en/..", "${0}", "<script>"]
def strani(): r = [(x[:20], (lambda s, b: (s, lingua_di(b)))(*it("/login.html", lang=x, sess=False))) for x in STRANI]; r = [x for x in r if x[1] != (200, "it")]; return r in ([], [("en ", (200, "en/en"))]), r
prova("valori strani del cookie: vale l'italiano", strani)
prova("cookie con un nome che contiene quello giusto: non conta", lambda: [lingua_di(it("/index.html", cookie=x)[1]) for x in ("xwgdash-lang=en", "wgdash-lang2=en", "a=wgdash-lang=en", "wgdash-lang-en=en")] == ["it"] * 4)
prova("cookie rovinati intorno: la scelta vale lo stesso", lambda: lingua_di(it("/login.html", cookie="{bad; wgdash-lang=en; x=", sess=False)[1]) == "en/en")
def cache():
    s, b = it("/index.html"); e1, v1 = rq.h["ETag"], rq.h["Vary"]; en("/index.html"); e2 = rq.h["ETag"]
    r = [it("/index.html", hdr={"If-None-Match": e1})[0], en("/index.html", hdr={"If-None-Match": e2})[0], en("/index.html", hdr={"If-None-Match": e1})[0], it("/index.html", hdr={"If-None-Match": e2})[0]]
    return e1 != e2 and "Cookie" in v1 and r == [304, 304, 200, 200], (e1, e2, v1, r)
prova("memoria del browser: una pagina italiana non viene mai riusata per l'inglese, ne' il contrario", cache)
def chiuse():
    a = [(u, en(u, sess=False)[0], it(u.replace("/en/", "/"), sess=False)[0]) for u in ("/en/overview.js", "/en/devices.js", "/en/common.js", "/en/login.js", "/en/settings.js", "/en/host.js")]; h = [en("/" + f, sess=False)[0] for f in PAG]; h2 = [it("/" + f, sess=False)[0] for f in PAG]
    return all(x[1] == x[2] for x in a) and h == h2 and any(x[1] != 200 for x in a), (a, h, h2)
prova("senza accesso: gli stessi file aperti e chiusi nelle due lingue", chiuse)
prova("nessun'altra strada verso i file: /en/, pagine dirette, risalite", lambda: (lambda r: (all(x[1] in (302, 303, 404) for x in r), r))([(u, en(u)[0]) for u in ("/en/", "/en", "/en/index.html", "/en/login.html", "/en/../app.py", "/en/%2e%2e/app.py", "/en//common.js", "/en/style.css", "/lingua_en.json", "/en/lingua_en.json", "/static/en/common.js", "/EN/common.js")]))
testa = lambda: {k: v for k, v in rq.h.items() if k.lower() not in ("date", "etag", "content-length", "content-encoding", "vary", "set-cookie")}
def intesta(): it("/index.html"); a = testa(); en("/index.html"); return a == testa(), (a, testa())
prova("stesse protezioni nelle intestazioni", intesta)

UNO = next(p["id"] for p in it("/api/state")[1]["peers"] if p["ip"] == "10.0.0.2"); NOMI = ["Telefono Mario", "Portatile <b>lavoro</b>"]
LETTURE = ["/api/me", "/api/state", "/api/lanes", "/api/pies", "/api/system", "/api/uso?id=" + UNO, "/api/speed?id=" + UNO, "/api/speed/info", "/api/client-config", "/api/server", "/api/map", "/api/users", "/api/offsite", "/api/readtoken", "/api/checkmk", "/api/ldap", "/api/subnet-plan?address=10.0.0.0/24", "/api/ip-plan", "/api/vpn", "/api/endpoints?id=" + UNO, "/api/traffic", "/api/settings", "/api/audit", "/api/backups", "/api/peer?id=" + UNO, "/api/sessions?id=" + UNO, "/api/presence?id=" + UNO]
def forma(x): return {k: forma(v) for k, v in x.items() if k != "key"} if isinstance(x, dict) else [forma(v) for v in x[:3]] if isinstance(x, list) else type(x).__name__ if not isinstance(x, (int, float)) else "n"
def letture():
    b = []
    for u in LETTURE:
        a, c = it(u), en(u)
        if a[0] != 200 or c[0] != 200 or forma(a[1]) != forma(c[1]): b.append((u, a[0], c[0], str(a[1])[:80]))
    return not b, b
prova("tutte le letture: stessi campi e stessi tipi nelle due lingue", letture)
def resti():
    b = []
    def gira(x, dove):
        if isinstance(x, dict): [gira(v, dove + "." + k) for k, v in x.items()]
        elif isinstance(x, list): [gira(v, dove) for v in x]
        elif isinstance(x, str) and x and x not in NOMI and (E.phrase(x) != x or x in D0["luoghi"] or re.search(r"\b(il|della|del|dei|con|per|non|è|sono|dispositiv[oi]|nessun[oa]?|sistema)\b", x)): b.append((dove, x[:90]))
    for u in LETTURE: gira(en(u)[1], u)
    return not b, b
prova("nelle risposte inglesi non resta una frase italiana del programma", resti)
ERR = [("peers/add", {"name": "", "public_key": "x"}), ("peers/add", {"name": "Nuovo", "public_key": "x"}), ("peers/rename", {"id": "zzz", "name": "a"}), ("peers/ip", {"id": UNO, "ip": "10.0.0.3"}), ("peers/ip", {"id": UNO, "ip": "10.0.0.1"}), ("peers/ip", {"id": UNO, "ip": "9.9.9.9"}), ("peers/note", {"id": UNO, "note": "x" * 5000}), ("peers/routes", {"id": UNO, "client_allowed_ips": "boh"}),
       ("settings/save", {"dns": "x"}), ("settings/save", {"idle_minutes": 1}), ("settings/save", {"sondanet_url": "ftp://x"}), ("server/set", {"mtu": 1, "keepalive": 0, "listen_port": 1, "endpoint_host": "", "public_port": 0}), ("server/unlock", {"confirm": "NO"}), ("server/rotate-key", {"confirm": "NO"}), ("users/create", {"name": "a b", "new_password": "corta"}), ("users/create", {"name": "tizio", "new_password": "corta"}),
       ("users/delete", {"name": "admin"}), ("backups/restore", {"name": "../x"}), ("vpn/disable", {"seconds": -4}), ("ldap/save", {"enabled": True, "uri": "x"}), ("ldap/test", {"uri": "ldaps://127.0.0.1:1", "base_dn": "dc=x", "user_attr": "uid", "group_dn": "cn=a,dc=x"}), ("offsite/save", {"copy_enabled": True, "copy_dir": "/etc"}), ("offsite/test", {"what": "copy", "copy_dir": "/nonesiste"}), ("checkmk/save", {"url": "x"}),
       ("readtoken/create", {"allowed": "boh", "label": "x"}), ("peers/bulk", {"action": "suspend", "ids": []}), ("server/subnet", {"address": "10.0.0.1/33"}), ("account/password", {"new_password": "x"}), ("peers/suspend", {}), ("non/esiste", {})]
def errori():
    b, n = [], 0
    for a, x in ERR:
        p = post("/api/" + a, x); e = post("/api/" + a, x, "en"); t = lambda r: r[1].get("error") or json.dumps(r[1].get("steps") or r[1]) if isinstance(r[1], dict) else str(r[1])
        if p[0] != e[0]: b.append((a, p[0], e[0]))
        elif isinstance(e[1], dict) and "error" in e[1]:
            n += 1
            if t(p) == t(e) or E.phrase(t(p)) != t(e): b.append((a, t(p), t(e)))
    return not b and n > 22, b or n
prova("gli stessi errori, con lo stesso codice, detti in inglese", errori)
def parole():
    r = []
    for a, giusta, altra in (("server/unlock", "UNLOCK", "SBLOCCO"), ("server/unlock", "SBLOCCO", "UNLOCK")):
        for l in ("it", "en"): r.append(post("/api/" + a, {"confirm": giusta}, l)[0]); post("/api/server/lock", {})
    r += [post("/api/server/unlock", {"confirm": x}, "en")[0] for x in ("unlock", " UNLOCK", "ROTATE", "RUOTA", "", None, 5, ["UNLOCK"])]; return r == [200] * 4 + [400] * 8, r
prova("conferme: UNLOCK e SBLOCCO valgono in tutte e due le lingue, il resto no", parole)
def ruota():
    k = lambda: it("/api/server")[1].get("public_key") or it("/api/client-config")[1].get("server_public_key"); post("/api/server/unlock", {"confirm": "UNLOCK"}, "en"); a = post("/api/server/rotate-key", {"confirm": "ruota"}, "en")[0]; c = post("/api/server/rotate-key", {"confirm": "ROTATE"}, "en"); post("/api/server/lock", {}); return a == 400 and c[0] == 200, (a, c)
prova("chiave del server: ROTATE basta", ruota)
def nomi():
    k = subprocess.run("wg genkey | wg pubkey", shell=True, capture_output=True, text=True).stdout.strip(); n = "errore"; s, r = post("/api/peers/add", {"name": n, "public_key": k, "preshared_key": subprocess.run(["wg", "genpsk"], capture_output=True, text=True).stdout.strip(), "ip": "10.0.0.7"}, "en"); assert s == 200, (s, r, k); time.sleep(1.2)
    p = next(x for x in en("/api/state")[1]["peers"] if x["ip"] == "10.0.0.7"); post("/api/peers/note", {"id": p["id"], "note": "non trovato"}, "en"); time.sleep(1.2); p = next(x for x in en("/api/state")[1]["peers"] if x["ip"] == "10.0.0.7")
    c = leggi(D, "conf", "wg0.conf"); t = next(x for x in en("/api/ip-plan")[1]["taken"] if x["ip"] == "10.0.0.7"); return s == 200 and (p["name"], p["note"], t["name"]) == (n, "non trovato", n) and "# friendly_name = errore\n" in c and "# note = non trovato\n" in c, (s, r, p["name"], p["note"], t)
prova("un dispositivo che si chiama «errore» con nota «non trovato» resta cosi', a schermo e in wg0.conf", nomi)
def disco():
    a = leggi(D, "audit.log"); e = en("/api/audit?limit=200")[1]["rows"]; i = it("/api/audit?limit=200")[1]["rows"]; return " da 192.168.2.9" in a and "from " not in a and "routes=predefinito" in a and [x["time"] for x in e] == [x["time"] for x in i] and any(x["detail"] == "from 192.168.2.9" for x in e) and any("routes=default" in x["detail"] for x in e) and [x["action"] for x in e] == [x["action"] for x in i], (len(e), len(i), a[-300:])
prova("il registro sul disco resta in italiano, a schermo segue la lingua", disco)
def fogli():
    r = []
    for u in ("/api/traffic.csv?month=" + time.strftime("%Y-%m"), "/api/sessions.csv", "/api/sessions.csv?id=" + UNO):
        a = it(u); fa = rq.h["Content-Disposition"]; b = en(u); fb = rq.h["Content-Disposition"]; la, lb = [list(csv.reader(io.StringIO(x[1].decode("utf-8-sig")), delimiter=";")) for x in (a, b)]
        r.append(a[0] == b[0] == 200 and len(la) == len(lb) >= 1 and [D0["colonne"].get(x, x) for x in la[0]] == lb[0] and la[0] != lb[0] and fa != fb and all(len(x) == len(y) for x, y in zip(la, lb)))
    return all(r), (r, la[:2], lb[:2], fa, fb)
prova("CSV: stesse righe, intestazioni e nome del file nella lingua scelta", fogli)
def leggimi(): a = it("/api/readme")[1].decode(); b = en("/api/readme")[1].decode(); return a == leggi(src, "README.md") and b == leggi(src, "README.en.md") and "## Language" in b and b.count("\n## ") >= a.count("\n## ") - 3, (a.count("\n## "), b.count("\n## "))
prova("il README scaricato e' nella lingua scelta, con le stesse parti", leggimi)
def diverso():
    b = it("/api/backups")[1]["backups"][0]["name"]; a = it("/api/backups/diff?name=" + b)[1]["diff"]; c = en("/api/backups/diff?name=" + b)[1]["diff"]; x = [(p, q) for p, q in zip(a, c) if p != q]; return len(a) == len(c) and x and all(("attuale" in p and "current" in q) or ("[nascosta " in p and "[hidden " in q) for p, q in x), x
prova("confronto dei backup: cambiano solo le parole del programma", diverso)
def altri():
    tk = post("/api/readtoken/create", {"allowed": "", "label": "prova"})[1]; tk = tk.get("token") or tk; h = {"Authorization": "Bearer " + str(tk)}; r = []
    for m, u, b, hd in (("GET", "/api/v1/peer-names", None, h), ("GET", "/api/v1/peer-names", None, {}), ("POST", "/api/v1/uso", {"v": 9}, h), ("POST", "/api/v1/uso", {"v": 1}, {}), ("POST", "/api/v1/posizione", {"lat": "x"}, {}), ("GET", "/api/v1/altro", None, h)):
        a = rq(m, u, b, sess=False, hdr=hd); e = rq(m, u, b, sess=False, hdr=hd, lang="en"); r.append((u, a[0], a == e))
    return all(x[2] for x in r) and r[0][1] == 200, r
prova("sondanet e gli altri programmi (/api/v1/): risposta uguale anche con il cookie inglese", altri)
def entra():
    r = []
    for l in (None, "it", "en", "EN"): s = rq("POST", "/api/login", {"username": "admin", "password": PW}, sess=False, lang=l)[0]; r.append((s, len(rq.set), rq.set[-1] if len(rq.set) > 1 else ""))
    s0 = rq.set[0]; e = [rq("POST", "/api/login", {"username": "admin", "password": "sbagliata"}, sess=False, lang=l)[1]["error"] for l in ("it", "en")]
    return [x[:2] for x in r] == [(200, 1), (200, 1), (200, 2), (200, 1)] and r[2][2] == "wgdash-lang=en; Path=/; SameSite=Lax; Max-Age=31536000" and "HttpOnly" in s0 and "SameSite=Strict" in s0 and e[0] != e[1], (r, e)
prova("accesso: la scelta dell'inglese si rinnova per un anno, il cookie della sessione non cambia", entra)
def alternate():
    import threading; b = []
    def giro(l):
        for _ in range(40):
            x = rq("GET", "/api/ip-plan", lang=l)[1]["taken"][0]["name"]
            if x != ("server address" if l == "en" else "indirizzo del server"): b.append((l, x))
    t = [threading.Thread(target=giro, args=(l,)) for l in ("it", "en") * 4]; [x.start() for x in t]; [x.join() for x in t]; return not b, b[:3]
prova("due persone insieme, una per lingua: nessuna riceve quella dell'altra", alternate)
if VECCHIA:
    foto = lambda: (leggi(D, "conf", "wg0.conf"), sorted((p["id"], p["name"], p["note"], p["ip"]) for p in en("/api/state")[1]["peers"] if p["name"]))
    def ritorno():
        a = foto(); ferma(); n = sorted(os.listdir(os.path.join(D, "state"))); avvia(VECCHIA); b = foto(); s = lingua_di(en("/index.html")[1]); e = en("/api/ip-plan")[1]["taken"][0]["name"]; g = en("/en/common.js")[0]; ferma(); m = sorted(os.listdir(os.path.join(D, "state"))); avvia(); c = foto()
        return a == b == c and s == "it" and e == "indirizzo del server" and g == 404 and lingua_di(en("/index.html")[1]) == "en/en" and set(n) <= set(m), (a == b, a == c, s, e, g, n, m)
    prova("ritorno alla versione di prima con il cookie inglese: pagine italiane, dati identici; di nuovo avanti: di nuovo inglese", ritorno)
    def italiano():
        ammessi = {"common.js", "host.js", "login.js", "settings.js", "speed.js", "style.css", "audit.js", "overview.js"}; d = {f for f in os.listdir(os.path.join(VECCHIA, "static")) if os.path.isfile(os.path.join(VECCHIA, "static", f)) and open(os.path.join(VECCHIA, "static", f), "rb").read() != open(os.path.join(STATIC, f), "rb").read()}; return d <= ammessi and set(os.listdir(STATIC)) - set(os.listdir(os.path.join(VECCHIA, "static"))) == {"en"}, d
    prova("pagine italiane: cambiati solo i file dell'interruttore e delle correzioni", italiano)
ferma(); print("=== %d ok, %d falliti ===" % (sum(esiti), len(esiti) - sum(esiti))); sys.exit(0 if all(esiti) else 1)
