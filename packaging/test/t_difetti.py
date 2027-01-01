#!/usr/bin/env python3
"""Difetti corretti nella 9.2.0, uno per uno, sul codice vero: python3 t_difetti.py CARTELLA_PROGRAMMA
Sulla 9.1.0 devono fallire (cosi' si sa che la prova li vede davvero), sulla 9.2.0 devono passare tutti."""
import gzip, importlib.machinery, importlib.util, json, os, shutil, socket, sys, tempfile, threading, time
src = os.path.abspath(sys.argv[1]); T = tempfile.mkdtemp(prefix="difetti-"); J = lambda *a: os.path.join(T, *a)
os.environ["TZ"] = "Europe/Rome"; time.tzset()
for d in ("state", "etc", "bk", "wg", "nas"): os.mkdir(J(d))
def script(name, body): open(J(name), "w").write("#!/bin/bash\n" + body); os.chmod(J(name), 0o755); return J(name)
KEYS = {"Uno": "A" * 43 + "=", "Due": "B" * 43 + "="}
open(J("wg", "wg0.conf"), "w").write("[Interface]\nPrivateKey = " + "C" * 43 + "=\nAddress = 10.0.0.1/24\n" + "".join(
    "\n[Peer]\n# friendly_name = %s\nPublicKey = %s\nAllowedIPs = 10.0.0.%d/32\n" % (n, k, i + 2) for i, (n, k) in enumerate(KEYS.items())))
json.dump({k: n for n, k in KEYS.items()}, open(J("names.json"), "w"))
os.environ.update(WGDASH_STATE=J("state"), WGDASH_NAMES=J("names.json"), WGDASH_SOCK=J("s.sock"), WGDASH_CONF=J("wg", "wg0.conf"), WGDASH_AUDIT=J("audit.log"), WGDASH_BACKUP_DIR=J("bk"),
    WGDASH_VPN_STATE=J("vpn.json"), WGDASH_OFFSITE=J("etc", "offsite.json"), WGDASH_OFFSITE_NOMOUNTCHECK="1", WGDASH_WEB_USER="root", WGDASH_SETTINGS=J("etc", "settings.json"), WGDASH_USERS=J("etc", "users.json"),
    WGDASH_WG=script("wgcmd", '[ -e "%s" ]\n' % J("acceso")), WGDASH_WGQUICK=script("wg-quick", 'if [ "$1" = up ]; then [ -e "%s" ] || { echo "rete non pronta" >&2; exit 1; }; touch "%s"; fi\n[ "$1" = down ] && rm -f "%s"\nexit 0\n' % (J("pronta"), J("acceso"), J("acceso"))),
    WGDASH_NAMES_CMD=script("nc", "exit 0\n"))
def load(name, f):
    l = importlib.machinery.SourceFileLoader(name, os.path.join(src, f)); m = importlib.util.module_from_spec(importlib.util.spec_from_loader(name, l)); l.exec_module(m); return m
A, H = load("app", "app.py"), load("helper", "wgdash-helper"); esiti = []
def prova(nome, fn):
    try: ok, nota = fn(), ""
    except Exception as e: ok, nota = False, "%s: %s" % (type(e).__name__, str(e)[:90])
    esiti.append(bool(ok)); print("%s %s%s" % ("OK  " if ok else "FAIL", nome, " (%s)" % nota if nota else ""), flush=True)
pid = {n: A.peer_id(k) for n, k in KEYS.items()}

def posizioni():
    now = int(time.time()); P = lambda t: {"lat": 41.9, "lon": 12.5, "acc": 10, "t": t, "city": "Roma", "cc": "IT"}
    json.dump({pid["Uno"]: P(now - 60), pid["Due"]: P(now - 13 * 3600), "0123456789": P(now - 60)}, open(A.POSITIONS_FILE, "w")); A.positions.clear(); A.pos_load()
    return list(json.load(open(A.POSITIONS_FILE))) == [pid["Uno"]] and list(A.positions) == [pid["Uno"]]
prova("posizioni scadute o di dispositivi eliminati cancellate dal disco", posizioni)

class Orologio:                      # come il modulo time, ma l'ora la decide la prova
    def __init__(self, t): self.t = t
    def time(self): return self.t
    def __getattr__(self, n): return getattr(time, n)
def giorni(*quando):                 # un byte al giorno e dieci ieri: in 7 e in 30 giorni fanno 16 e 39
    vero = A.time; t = time.mktime(quando + (0, 0, 0, -1)); A.time = Orologio(t); A.totals_cache["t"] = 0; giorno = time.mktime(quando[:3] + (12, 0, 0, 0, 0, -1))
    try:
        A.peers[KEYS["Uno"]] = {"id": pid["Uno"], "name": "Uno", "ip": "10.0.0.2"}
        A.track[KEYS["Uno"]] = dict(A.new_track(0), daily={time.strftime("%Y-%m-%d", time.localtime(giorno - n * 86400)): [10 if n == 1 else 1, 0, 9.0] for n in range(60)})
        return [A.build_pies(n)["up"] + A.build_pies(n)["down"] for n in (7, 30)] == [16, 39] and A.totals(t)[1] == 16
    finally: A.time = vero; A.peers.clear(); A.track.clear()
prova("traffico di 7 e 30 giorni giusto dopo il ritorno all'ora solare", lambda: giorni(2026, 10, 25, 23, 30))
prova("traffico di 7 e 30 giorni giusto dopo il passaggio all'ora legale", lambda: giorni(2027, 3, 29, 0, 30))

def storico():
    f = os.path.join(A.STATE_DIR, "history.json"); A.track[KEYS["Uno"]] = dict(A.new_track(5), daily={"2026-12-01": [7, 7, 9.0]}); A.save_state(); A.save_state()
    open(f, "w").write('{"v": 2, "peers": {"trunc'); A.track.clear(); A.load_state(); tenuto = KEYS["Uno"] in A.track
    A.save_state(); return tenuto and any("trunc" in open(os.path.join(A.STATE_DIR, n), errors="replace").read() for n in os.listdir(A.STATE_DIR) if n != "history.json")
prova("storico illeggibile: si riparte dalla copia del giorno prima e il file resta da parte", storico)

def lunga():
    s = socket.socket(socket.AF_UNIX); s.bind(J("s.sock")); s.listen(1); testo = "x" * 900000
    def servi():
        c, _ = s.accept(); c.recv(9999); 
        try: c.sendall(json.dumps({"ok": True, "result": testo}).encode() + b"\n")
        except OSError: pass
        c.close()
    threading.Thread(target=servi, daemon=True).start(); r = A.helper_call({"op": "x"}); return r.get("result") == testo or r == testo
prova("risposte lunghe (centinaia di dispositivi) lette per intero", lunga)

def disco():
    n = []; vero = os.fsync; os.fsync = lambda fd: (n.append(fd), vero(fd))
    try: H.write_conf("[Interface]\n"); a = len(n); H.vpn_save({}); b = len(n); A.save_state(); return a >= 1 and b > a and len(n) > b
    finally: os.fsync = vero
prova("configurazione, stato della VPN e storico portati davvero sul disco (corrente che manca)", disco)

def timer():
    H.vpn_save({"disabled": True, "since": 1, "until": int(time.time()) - 5})
    for _ in range(2):
        try: H.vpn_enforce()
        except Exception: pass
    prima = os.path.exists(J("acceso")); open(J("pronta"), "w").close(); H.vpn_enforce()
    return not prima and os.path.exists(J("acceso")) and not H.vpn_load().get("disabled")
prova("VPN spenta a tempo: se la riaccensione non riesce al primo colpo, riprova", timer)

def registro():
    riga = lambda g: "%s 10:00:00  %-12s %-14s %s\n" % (g, "admin", "login_ok", "da 10.0.0.2")
    open(H.AUDIT, "w").write(riga("2027-01-01")); open(H.AUDIT + ".1", "w").write(riga("2026-12-31"))
    with gzip.open(H.AUDIT + ".2.gz", "wt") as f: f.write(riga("2026-11-30") * 3)
    r = H.op_audit_search({"limit": 50}); return r["matches"] == 5 and [x["time"][:4] for x in r["rows"]][:2] == ["2027", "2026"]
prova("registro: si vedono anche i mesi gia' messi da parte da logrotate", registro)
prova("registro: il CSV puo' chiedere tutte le voci", lambda: (open(H.AUDIT, "a").write("2027-01-02 10:00:00  admin        login_ok       da 10.0.0.2\n" * 900), len(H.op_audit_search({"limit": 2000})["rows"]) >= 900)[1])

class Fine(Exception): pass
def nas():
    json.dump({"copy_enabled": True, "copy_dir": J("nas")}, open(H.OFFSITE_FILE, "w")); vero, giri, visti = H.time, [0], []
    class Svelto:
        def sleep(self, s):
            giri[0] += 1; visti.append(H.off_status["copy"]["error"])
            if giri[0] == 6: shutil.move(J("nas"), J("nas-via"))
            if giri[0] == 14: shutil.move(J("nas-via"), J("nas"))
            if giri[0] > 60: raise Fine
        def __getattr__(self, n): return getattr(time, n)
    H.time = Svelto()
    try: H.offsite_loop()
    except Fine: pass
    finally: H.time = vero
    return any(visti) and not visti[-1]
prova("NAS tornato raggiungibile: l'errore della copia sparisce da solo", nas)

def fili():
    ev = threading.Event(); n = threading.active_count()
    for _ in range(4):
        try: H._with_timeout(ev.wait, .1)
        except H.Fail: pass
    m = threading.active_count(); ev.set(); return m - n <= 1
prova("NAS bloccato: i tentativi non si accumulano in memoria", fili)

shutil.rmtree(T); print("%d/%d" % (sum(esiti), len(esiti))); sys.exit(0 if all(esiti) else 1)
