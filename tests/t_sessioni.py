#!/usr/bin/env python3
"""Sessioni dei dispositivi, lato server: python3 t_sessioni.py CARTELLA_PROGRAMMA [PORTA [CARTELLA_DI_UNA_9.3.0]]
Sessioni dei dispositivi: il conto (con l'orologio finto), il disco, le pagine via HTTP, il ritorno alla 9.3.0 e il nuovo aggiornamento."""
import atexit, csv, hashlib, http.client, importlib.machinery, importlib.util, io, json, os, shutil, signal, subprocess, sys, tempfile, time
qui = os.path.dirname(os.path.abspath(__file__)); src = os.path.abspath(sys.argv[1]); PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 18431
VECCHIA = os.path.abspath(sys.argv[3]) if len(sys.argv) > 3 else None
T = tempfile.mkdtemp(prefix="t1000-"); PW = "password-di-prova-123"; esiti = []; pid = lambda k: hashlib.sha256(k.encode()).hexdigest()[:10]
def prova(nome, fn):
    try: ok = fn(); nota = ""
    except Exception as e: ok, nota = False, "%s: %s" % (type(e).__name__, str(e)[:200])
    if isinstance(ok, tuple): ok, nota = ok[0], str(ok[1])[:400]
    esiti.append(bool(ok)); print("%s %s%s" % ("OK  " if ok else "FAIL", nome, "" if ok or not nota else " (%s)" % nota), flush=True)

print("== il conto delle sessioni, con l'orologio finto ==")
def programma(cartella):          # il programma vero, caricato come modulo
    os.makedirs(cartella, exist_ok=True); os.environ.update(WGDASH_STATE=cartella, WGDASH_NAMES=os.path.join(cartella, "peers.json"))
    c = importlib.machinery.SourceFileLoader("app_prova", os.path.join(src, "app.py")); m = importlib.util.module_from_spec(importlib.util.spec_from_loader("app_prova", c)); sys.path.insert(0, src); c.exec_module(m); sys.path.pop(0); return m
M = programma(os.path.join(T, "u")); H0 = int(time.time()) // 60 * 60 - 40000
def giro(passi):                  # passi: (secondi da H0, handshake da H0 o None, ip, ricevuti, inviati)
    M.visits.clear()
    for t, hs, ip, rx, tx in passi: M.ses_sample("aaaa", H0 + t, H0 + hs if hs is not None else 0, ip, rx, tx)
    return M.visits.get("aaaa", [])
prova("un dispositivo mai collegato non ha sessioni", lambda: giro([(0, None, None, 0, 0), (60, None, None, 0, 5)]) == [])
prova("si apre all'handshake, somma i byte, resta aperta", lambda: (lambda r: (r == [[H0 - 5, H0 + 120, 300, 30, ["1.2.3.1"], 0, 1]], r))(giro([(0, -5, "1.2.3.1", 100, 10), (60, -5, "1.2.3.1", 100, 10), (120, 115, "1.2.3.1", 100, 10)])))
prova("finisce all'ultimo contatto vero, non quando ce ne si accorge", lambda: (lambda r: (r == [[H0, H0 + 60, 9, 0, ["1.2.3.1"], 0, 0]], r))(giro([(0, 0, "1.2.3.1", 0, 0), (60, 0, "1.2.3.1", 9, 0)] + [(t, 0, "1.2.3.1", 0, 0) for t in range(120, 2000, 60)])))
prova("una pausa sotto i 15 minuti non spezza la sessione, una piu' lunga si'", lambda: [len(giro([(0, 0, "a", 1, 1), (v, v, "a", 1, 1)])) for v in (600, 899, 901, 5000)] == [1, 1, 2, 2])
prova("la dashboard ferma per un'ora: due sessioni, quell'ora non viene contata", lambda: (lambda r: (len(r) == 2 and r[0][1] - r[0][0] == 60 and r[1][0] == H0 + 3700, r))(giro([(0, 0, "a", 1, 1), (60, 0, "a", 1, 1), (3700, 3700, "a", 1, 1)])))
prova("cambio di rete: stessa sessione, indirizzi in ordine, cambi contati", lambda: (lambda r: (len(r) == 1 and r[0][4] == ["b", "a"] and r[0][5] == 2, r))(giro([(0, 0, "a", 1, 1), (60, 60, "b", 1, 1), (120, 120, "a", 1, 1), (180, 180, "a", 1, 1)])))
prova("al massimo 8 indirizzi per sessione e 500 sessioni per dispositivo", lambda: len(giro([(i, i, "ip%d" % i, 1, 1) for i in range(30)])[0][4]) == 8 and len(giro([(i * 1000 - 600000, i * 1000 - 600000, "a", 1, 1) for i in range(620)])) == 500)
def spenta(): r = giro([(0, 0, "a", 1, 1)]); M.ses_close("aaaa"); chiusa = r[0][6] == 0; M.ses_sample("aaaa", H0 + 30, H0 + 20, "a", 1, 1); return chiusa and len(M.visits["aaaa"]) == 2, M.visits["aaaa"]
prova("interfaccia spenta: la sessione si chiude, alla riaccensione ne parte una nuova", spenta)

print("== il disco ==")
K = ["chiave-uno", "chiave-due", "chiave-tre"]; A, B2, C = [pid(k) for k in K]; F = os.path.join(T, "u", "sessions.json"); ora = int(time.time()) // 60 * 60
def storico(tratti, primo=30):        # tratti: (minuti fa: da, a); 100 e 1000 byte al minuto quando e' collegato
    tr = M.new_track(ora - primo * 86400); tr["events"].append({"t": ora - 86000, "endpoint": "1.2.3.20:4000"})
    for m in range(1400, 0, -1): on = any(a >= m > b for a, b in tratti); tr["buckets"].append([ora - m * 60, 100 if on else 0, 1000 if on else 0, 60 if on else 0, 60, 0, 0])
    tr["daily"] = {time.strftime("%Y-%m-%d", time.localtime(ora - n * 86400)): [1, 1, 60.0] for n in range(primo)}; return tr
def leggi(contenuto, tracce, nomi=None):
    M.visits.clear(); M.ses_names.clear(); M.track.clear(); M.track.update(tracce); M.names_cache.update(mtime=None, data={})
    json.dump({k: {"name": n, "ip": "10.0.0.9"} for k, n in (nomi or {}).items()}, open(os.environ["WGDASH_NAMES"], "w")); os.utime(os.environ["WGDASH_NAMES"], (time.time() - 5 * len(esiti),) * 2)
    if os.path.exists(F): os.unlink(F)
    if contenuto is not None: open(F, "w").write(contenuto if isinstance(contenuto, str) else json.dumps(contenuto))
    M.ses_load(); return M.visits
def primo():
    v = leggi(None, {K[0]: storico([(1300, 1000), (995, 900), (500, 400), (5, 0)]), K[1]: storico([])}); r = v[A]
    return set(v) == {A} and [(x[1] - x[0]) // 60 for x in r] == [400, 100, 5] and [x[2:4] for x in r] == [[39500, 395000], [10000, 100000], [500, 5000]] and r[-1][6] == 1 and r[0][4] == ["1.2.3.20"], r
prova("primo avvio della 10.0: le sessioni delle ultime 24 ore si ricavano dai minuti, byte compresi", primo)
def andata():
    M.visits.clear(); M.visits.update({A: [[1, 50, 3, 4, ["a"], 0, 0], [ora - 200, ora - 100, 5, 6, ["b", "c"], 1, 1]]}); prima = json.dumps(M.visits); M.ses_save(); st = os.stat(F).st_mode & 0o777; c = json.load(open(F)); return json.dumps(leggi(c, {})) == prima and st == 0o600, (st, c)
prova("salvate e rilette identiche, file leggibile solo dalla dashboard", andata)
def mezzo():
    fine = ora - 1000 * 60; vecchie = [[ora - 90000, ora - 88000, 7, 7, ["x"], 0, 0], [fine - 5000, fine, 9, 9, ["y"], 0, 1]]
    v = leggi({"v": 1, "d": {A: vecchie}}, {K[0]: storico([(1300, 990), (500, 400)])})[A]; return v[0] == vecchie[0] and v[1][:2] == [fine - 5000, ora - 990 * 60] and v[1][2:4] == [9 + 1000, 9 + 10000] and [(x[1] - x[0]) // 60 for x in v[2:]] == [100] and v[1][6] == 0, v
prova("tempo passato con una versione piu' vecchia: il pezzo mancante si aggiunge, niente contato due volte", mezzo)
def chiave():
    v = leggi({"v": 1, "d": {A: [[ora - 3 * 86400, ora - 2 * 86400, 7, 7, ["x"], 0, 1]]}, "n": {A: "Telefono"}}, {K[1]: storico([(500, 400)])}, {K[1]: "Telefono"}); return set(v) == {B2} and len(v[B2]) == 2 and v[B2][0][2] == 7, dict(v)
prova("chiave cambiata mentre girava la versione vecchia: le sessioni seguono il dispositivo", chiave)
def omonimo():
    v = leggi({"v": 1, "d": {A: [[ora - 3 * 86400, ora - 2 * 86400, 7, 7, ["x"], 0, 0]]}, "n": {A: "Telefono"}}, {K[1]: storico([(500, 400)], 1)}, {K[1]: "Telefono"}); return len(v[B2]) == 1 and v[B2][0][2] != 7, dict(v)
prova("dispositivo nuovo con lo stesso nome di uno tolto: non eredita le sue sessioni", omonimo)
def rovinato():
    buona = [ora - 200, ora - 100, 5, 6, ["b"], 0, 0]; brutte = [None, 5, [], [1, 2], [9, 1, 0, 0, [], 0, 0], [1, 2, -1, 0, [], 0, 0], [1, 2, 0, 0, "x", 0, 0], [1, 2, 0, 0, [5], 0, 0], [1, 2, 1.5, 0, [], 0, 0], [True, 2, 0, 0, [], 0, 0], [1, 1 << 40, 0, 0, [], 0, 1], [1, 2, 0, 0, ["x" * 99], 0, 0], [1, 2, 0, 0, ["i"] * 9, 0, 0]]
    v = json.loads(json.dumps(leggi({"v": 1, "d": {A: brutte + [buona], "../x": [buona], B2: "x"}, "n": [1]}, {}))); r = [v]
    for c in ("", "{", "[]", "null", '{"d":[]}', '{"d":5}', '{"v":1}', "[" * 5000, '{"d":{"%s":[[' % A): r.append(len(leggi(c, {K[0]: storico([(500, 400)])}).get(A, [])))
    return v == {A: [buona]} and r[1:] == [1] * 9, r
prova("file rovinato: le righe impossibili si scartano, il resto si ricava dai minuti", rovinato)

print("== nel programma acceso ==")
D = os.path.join(T, "i"); CK = [""]; P = [None]
def avvia(cartella=src):
    p = subprocess.Popen([sys.executable, os.path.join(qui, "inst.py"), cartella, str(PORT), "50", D], env=dict({k: v for k, v in os.environ.items() if k not in ("WGDASH_STATE", "WGDASH_NAMES")}, WGDASH_TRUSTED_PROXIES="127.0.0.1"), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, start_new_session=True); P[0] = p
    p.stdout.readline()
    for _ in range(80):
        try: http.client.HTTPConnection("127.0.0.1", PORT, timeout=2).request("GET", "/login.html"); break
        except OSError: time.sleep(.2)
    CK[0] = ""; s, d = rq("POST", "/api/login", {"username": "admin", "password": PW}); assert s == 200, (s, d)
    for _ in range(50):
        if stato()["peers"]: return
        time.sleep(.2)
def ferma(): os.killpg(P[0].pid, signal.SIGTERM); P[0].wait(); time.sleep(.6)
@atexit.register
def pulisci():
    if P[0] and P[0].poll() is None: os.killpg(P[0].pid, signal.SIGKILL)
def rq(m, p, body=None, sess=True, hdr=None):
    c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=30); h = {"X-Forwarded-For": "192.168.2.9", "X-Requested-With": "wgdash"}; raw = None
    if sess: h["Cookie"] = "wgdash_session=" + CK[0]
    if body is not None: raw = json.dumps(body).encode(); h["Content-Type"] = "application/json"
    h.update(hdr or {}); c.request(m, p, raw, h); r = c.getresponse(); d = r.read(); rq.h = r.headers
    if not CK[0] and "Set-Cookie" in r.headers: CK[0] = r.headers["Set-Cookie"].split(";")[0].split("=", 1)[1]
    try: return r.status, json.loads(d)
    except ValueError: return r.status, d
stato = lambda: rq("GET", "/api/state")[1]; su = lambda *a: os.path.join(D, *a); dev = lambda ip: next(p for p in stato()["peers"] if p["ip"] == ip); ses = lambda i: rq("GET", "/api/sessions?id=" + i)[1]
def filo(**k): json.dump({"10.0.0.2": dict({"rx": 5000, "tx": 9000, "hs": 20, "ep": "1.2.3.20:4000"}, **k)}, open(su("fw.json.tmp"), "w")); os.replace(su("fw.json.tmp"), su("fw.json"))
os.makedirs(D); filo(); avvia(); UNO, DUE = dev("10.0.0.2")["id"], dev("10.0.0.3")["id"]
def viva():
    time.sleep(1.3); filo(rx=6000, tx=19000); time.sleep(1.5); s = ses(UNO); i = s["items"][0]; p = dev("10.0.0.2"); return s["total"] == 1 and i["open"] and i["down"] == 10000 and i["up"] == 1000 and i["nets"][0]["ip"] == "1.2.3.20" and p["since"] == i["from"] and abs(time.time() - 20 - i["from"]) < 9, (s, p["since"])
prova("sessione aperta appena il dispositivo parla, con byte, indirizzo e inizio", viva)
prova("chi non si e' mai collegato: nessuna sessione, nessun inizio", lambda: ses(DUE)["items"] == [] and ses(DUE)["m"] == {"n": 0, "s": 0, "longest": 0} and dev("10.0.0.3")["since"] is None)
def rete(): filo(rx=6000, tx=19000, ep="9.8.7.6:9"); time.sleep(1.6); i = ses(UNO)["items"][0]; return [n["ip"] for n in i["nets"]] == ["9.8.7.6", "1.2.3.20"] and i["moves"] == 1, i
prova("passa da una rete all'altra: la sessione continua", rete)
prova("dispositivo sconosciuto 404, quantita' strane senza errori", lambda: rq("GET", "/api/sessions?id=ffffffffff")[0] == rq("GET", "/api/sessions")[0] == rq("GET", "/api/sessions.csv?id=ffffffffff")[0] == 404 and [rq("GET", "/api/sessions?id=%s&n=%s" % (UNO, n))[0] for n in ("0", "-1", "x", "99999999", "%C2%B2", "1e3")] == [200] * 6)
prova("senza accesso niente (401)", lambda: [rq("GET", p, sess=False)[0] for p in ("/api/sessions?id=" + UNO, "/api/sessions.csv", "/api/sessions.csv?id=" + UNO)] == [401] * 3 and [rq("GET", p, sess=False)[0] != 200 for p in ("/timeline.js", "/lanes.js", "/panel.js")] == [True] * 3)
def gettone():
    r = rq("POST", "/api/readtoken/create", {"password": PW, "label": "sondanet", "allowed": ""})[1]; t = (r.get("result") or r)["token"]; h = {"Authorization": "Bearer " + t}
    return rq("GET", "/api/v1/peer-names", sess=False, hdr=h)[0] == 200 and [rq("GET", p, sess=False, hdr=h)[0] for p in ("/api/sessions?id=" + UNO, "/api/sessions.csv")] == [401] * 2
prova("il token di sola lettura di sondanet non apre le sessioni", gettone)
def foglio():
    s, _ = rq("POST", "/api/peers/rename", {"id": DUE, "name": "=1+1", "password": PW}); t = rq("GET", "/api/sessions.csv")[1]; h = rq.h; r = list(csv.reader(io.StringIO(t.decode("utf-8-sig")), delimiter=";")); u = rq("GET", "/api/sessions.csv?id=" + UNO)
    return t[:3] == b"\xef\xbb\xbf" and "text/csv" in h["Content-Type"] and "wgdash-sessioni-tutti.csv" in h["Content-Disposition"] and len(r) == 2 and len(r[1]) == len(r[0]) == 12 and r[1][4] == "si" and r[1][6:9] == ["10000", "1000", "9.8.7.6"] and u[0] == 200 and "Telefono_Mario" in rq.h["Content-Disposition"], (s, r)
prova("CSV: intestazioni, valori, nome del file", foglio)
def formula(): M.peers.clear(); M.peers["k"] = {"id": "aaaa", "name": "=1+1", "ip": "10.0.0.9"}; M.visits["aaaa"] = [[1, 2, 3, 4, [], 0, 0]]; t = M.sessions_csv()[1].decode("utf-8-sig"); return "'=1+1" in t and "\n=" not in t and M.sessions_csv("aaaa")[0] == "wgdash-sessioni-1_1.csv", t
prova("CSV: un nome che comincia per = non diventa una formula", formula)
def curva():
    u = {d: rq("GET", "/api/pies?days=" + d)[1] for d in ("1", "7", "30")}; ok = u["1"]["line"] is None
    for d in ("7", "30"): l = u[d]["line"]; ok = ok and len(l["days"]) == int(d) == len(l["down"]) == len(l["up"]) and sum(l["down"]) == u[d]["down"] and sum(l["up"]) == u[d]["up"] and all(sum(l["dev"][x["id"]]) == x["down"] + x["up"] for x in u[d]["devices"])
    return ok, u["7"]["line"]
prova("curva dei 7 e 30 giorni: la somma dei giorni e' il totale, anche per dispositivo", curva)
prova("traffico delle 24 ore di ogni dispositivo uguale al totale", lambda: (lambda s: (sum(sum(p["day"]) for p in s["peers"]) == s["t24"] if "t24" in s else True, {k: s[k] for k in s if k != "peers"}))(stato()))
def riavvio(): prima = ses(UNO)["items"][0]["from"]; ferma(); m = os.stat(su("state", "sessions.json")).st_mode & 0o777; avvia(); time.sleep(1.5); s = ses(UNO); return m == 0o600 and s["total"] == 1 and s["items"][0]["from"] == prima and s["items"][0]["open"] and s["items"][0]["down"] == 10000, (oct(m), s)
prova("riavvio (aggiornamento): la sessione aperta continua, niente perso", riavvio)
def nuova(i):
    k = lambda a, inp=None: subprocess.run(["wg", a], input=inp, capture_output=True, text=True).stdout.strip(); nk = k("pubkey", k("genkey") + "\n"); s, r = rq("POST", "/api/peers/rekey", {"id": i, "new_public_key": nk, "preshared_key": k("genpsk"), "password": PW}); assert s == 200, r; return pid(nk)
def cambia(): n = nuova(UNO); globals()["UNO"], v = n, UNO; time.sleep(1.3); c = rq("GET", "/api/sessions?id=" + v)[0]; return ses(n)["items"][-1]["down"] == 10000 and c == 404, (c, v, n, [(p["id"], p["ip"]) for p in stato()["peers"]])
prova("chiave nuova: le sessioni seguono il dispositivo", cambia)
if VECCHIA:
    print("== ritorno alla 9.3.0 e nuovo aggiornamento, sugli stessi dati ==")
    def ritorno():
        ferma(); f = su("state", "sessions.json"); v = json.load(open(f)); v["d"][UNO].insert(0, [ora - 5 * 86400, ora - 5 * 86400 + 3600, 11, 22, ["1.2.3.20"], 0, 0]); json.dump(v, open(f, "w")); h = json.load(open(su("state", "history.json")))
        for t in h["peers"].values(): t["daily"][time.strftime("%Y-%m-%d", time.localtime(ora - 6 * 86400))] = [1, 1, 60.0]
        json.dump(h, open(su("state", "history.json"), "w")); prima = open(f, "rb").read(); avvia(VECCHIA); r = rq("GET", "/api/sessions?id=" + UNO)[0]; nomi = [p["name"] for p in stato()["peers"]]; n = nuova(UNO); time.sleep(1.5); ferma(); uguale = open(f, "rb").read() == prima
        avvia(); time.sleep(1.5); s = ses(n); return r == 404 and uguale and s["items"][-1]["down"] == 22 and s["total"] >= 2 and [p["name"] for p in stato()["peers"]] == nomi, (r, uguale, s)
    prova("la 9.3.0 parte e non tocca le sessioni; tornati alla 10.0 ci sono tutte, anche con la chiave cambiata nel frattempo", ritorno)
def tolto(): v = dev("10.0.0.2")["id"]; s, r = rq("POST", "/api/peers/remove", {"id": v, "password": PW}); time.sleep(.6); ferma(); return s == 200 and v not in open(su("state", "sessions.json")).read(), (s, r)
prova("dispositivo rimosso: le sue sessioni spariscono anche dal disco", tolto)
log = open(su("inst.log")).read(); prova("nessun errore di programma nei registri", lambda: ("Traceback" not in log, log[log.find("Traceback"):][:1500]))
shutil.rmtree(T); print("%d/%d" % (sum(esiti), len(esiti))); sys.exit(0 if all(esiti) else 1)
