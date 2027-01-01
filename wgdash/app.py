#!/usr/bin/env python3
"""wgdash - dashboard per un server WireGuard.

Legge lo stato con `wg show <iface> <sottocomando>` (solo sottocomandi che NON
stampano chiavi private o PSK) e i nomi dei peer da un file JSON generato da
wgdash-names. Non scrive mai da solo nella configurazione: ogni modifica passa dall'helper
(wgdash-helper, root) con sessione, header anti-CSRF e password di conferma.

Funzioni:
  - login (utenti in /etc/wgdash/users.json, password con scrypt)
  - panoramica di tutti i peer e pagina di dettaglio per ogni host
  - geolocalizzazione offline degli endpoint (database DB-IP, opzionale)
  - storico 24 h e cronologia degli endpoint, salvati su disco
  - traffico giornaliero per dispositivo (report mensile, CSV), storico per paese
  - monitor di qualità (ping attraverso il tunnel: perdita, latenza, jitter)

Dipendenze: solo libreria standard; per la geolocalizzazione serve anche il
modulo `maxminddb` (apt install python3-maxminddb).
"""
import base64
import collections
import csv
import io
import itertools
import re
import shutil
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import hmac
import http.cookies
import ipaddress
import json
import math
import os
import secrets
import signal
import socket
import stat
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

try:
    import maxminddb  # type: ignore
except ImportError:   # la geolocalizzazione è opzionale
    maxminddb = None

BASE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(BASE, "static")

IFACE = os.environ.get("WGDASH_IFACE", "wg0")
WG_BIN = os.environ.get("WGDASH_WG", "wg")
NAMES_FILE = os.environ.get("WGDASH_NAMES", "/etc/wgdash/peers.json")
USERS_FILE = os.environ.get("WGDASH_USERS", "/etc/wgdash/users.json")
STATE_DIR = os.environ.get("WGDASH_STATE") or os.environ.get("STATE_DIRECTORY") or "/var/lib/wgdash"
GEO_CITY = os.environ.get("WGDASH_GEO_CITY", os.path.join(STATE_DIR, "dbip-city-lite.mmdb"))
GEO_ASN = os.environ.get("WGDASH_GEO_ASN", os.path.join(STATE_DIR, "dbip-asn-lite.mmdb"))
SETTINGS_FILE = os.environ.get("WGDASH_SETTINGS", "/etc/wgdash/settings.json")
READTOKEN_FILE = os.environ.get("WGDASH_READTOKEN", "/etc/wgdash/readtoken.json")    # 8.5.2: token di sola lettura (solo impronta)
HELPER_SOCK = os.environ.get("WGDASH_SOCK", "/run/wgdash/helper.sock")
UPLINK = os.environ.get("WGDASH_UPLINK", "")     # interfaccia verso internet (vuoto = rilevata dalla rotta di default)
HOST = os.environ.get("WGDASH_HOST", "127.0.0.1")
PORT = int(os.environ.get("WGDASH_PORT", "8099"))
SECURE_COOKIE = os.environ.get("WGDASH_SECURE_COOKIE", "0") == "1"      # 1 = dietro HTTPS
TRUSTED_PROXIES = {p.strip() for p in os.environ.get("WGDASH_TRUSTED_PROXIES", "").split(",") if p.strip()}
SESSION_HOURS = float(os.environ.get("WGDASH_SESSION_HOURS", "12"))

# Dove si trova il server VPN: le mappe lo disegnano li' e collegano i dispositivi a quel punto
HOME_LAT = os.environ.get("WGDASH_HOME_LAT") or "41.9028"      # Roma
HOME_LON = os.environ.get("WGDASH_HOME_LON") or "12.4964"
HOME_NAME = os.environ.get("WGDASH_HOME_NAME") or "Roma"

INTERVAL = float(os.environ.get("WGDASH_INTERVAL", "1"))   # secondi tra un campionamento e l'altro
HISTORY = 300         # campioni conservati per peer (~5 minuti a 1 campione al secondo)
POINTS = 180          # punti restituiti per il grafico live (~3 minuti)
ONLINE_S = 180        # handshake più recente di 3 min  -> online
RECENT_S = 900        # handshake più recente di 15 min -> recente
BUCKETS = 1440        # bucket da 1 minuto = 24 ore
# dove si puo' tornare dopo l'accesso: solo pagine di questa dashboard (la stessa regola sta in static/login.js)
BACK_RE = re.compile(r"/[a-z0-9-]*(\.html)?(\?[A-Za-z0-9_.~%=&+:,-]*)?(#[a-z]{1,20})?", re.ASCII)
SAVE_EVERY = 300      # salvataggio dello storico su disco ogni 5 min

# Sottocomandi consentiti. Nessuno di questi stampa chiavi private o PSK.
ALLOWED = ("transfer", "latest-handshakes", "endpoints", "allowed-ips",
           "persistent-keepalive", "listen-port", "public-key")

PING = shutil.which("ping")
DAILY_KEEP = 800        # giorni di totali giornalieri conservati
MISSING_SAMPLES = 30    # campioni consecutivi senza il peer prima di dimenticarne lo storico

EVENTS_KEEP = 1000      # cambi di endpoint conservati per dispositivo

# Client WireGuard ospitati in locale (scaricabili dalla pagina di login, senza accesso).
CLIENTS_DIR = os.environ.get("WGDASH_CLIENTS") or os.path.join(STATE_DIR, "clients")
CLIENT_PLATFORMS = {".msi": "Windows", ".exe": "Windows", ".apk": "Android", ".dmg": "macOS", ".pkg": "macOS",
                    ".deb": "Linux", ".zip": "Altro"}
CLIENT_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$")
CLIENT_MAX_BYTES = 200 * 1024 * 1024
client_hashes = {}      # (nome, mtime_ns, dimensione) -> sha256


def _client_ext(name):
    return os.path.splitext(name)[1].lower()


def client_files():
    """Elenco dei file nella cartella dei client: solo file regolari (mai collegamenti), nome sicuro, estensione nota."""
    out = []
    try:
        entries = list(os.scandir(CLIENTS_DIR))
    except OSError:
        return out
    for e in entries:
        try:
            if (not CLIENT_NAME_RE.match(e.name) or _client_ext(e.name) not in CLIENT_PLATFORMS
                    or not e.is_file(follow_symlinks=False)):
                continue
            st = e.stat(follow_symlinks=False)
            if not 0 < st.st_size <= CLIENT_MAX_BYTES:
                continue
            key = (e.name, st.st_mtime_ns, st.st_size)
            if key not in client_hashes:
                h = hashlib.sha256()
                fd = os.open(e.path, os.O_RDONLY | os.O_NOFOLLOW)
                with os.fdopen(fd, "rb") as f:
                    for chunk in iter(lambda: f.read(1 << 20), b""):
                        h.update(chunk)
                if len(client_hashes) > 64:
                    client_hashes.clear()
                client_hashes[key] = h.hexdigest()
            out.append({"name": e.name, "platform": CLIENT_PLATFORMS[_client_ext(e.name)],
                        "size": st.st_size, "sha256": client_hashes[key]})
        except OSError:
            continue
    out.sort(key=lambda x: (x["platform"], x["name"]))
    return out


def client_open(name):
    """Apre un client da scaricare. Restituisce (file, dimensione) oppure None."""
    if not CLIENT_NAME_RE.match(name or "") or _client_ext(name) not in CLIENT_PLATFORMS:
        return None
    try:
        fd = os.open(os.path.join(CLIENTS_DIR, name), os.O_RDONLY | os.O_NOFOLLOW)
    except OSError:
        return None
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or not 0 < st.st_size <= CLIENT_MAX_BYTES:
            os.close(fd)
            return None
    except OSError:
        os.close(fd)
        return None
    return os.fdopen(fd, "rb"), st.st_size


PUBLIC_STATIC = {
    "/logo.svg": ("logo.svg", "image/svg+xml"),      # accessibili senza login (nessun dato: solo grafica)
    "/login.html": ("login.html", "text/html; charset=utf-8"),
    "/login.js": ("login.js", "application/javascript; charset=utf-8"),
    "/common.js": ("common.js", "application/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/favicon.svg": ("favicon.svg", "image/svg+xml"),
    "/world.json": ("world.json", "application/json"),
    "/chart.js": ("chart.js", "application/javascript; charset=utf-8"),
    "/vendor/nacl.min.js": ("vendor/nacl.min.js", "application/javascript; charset=utf-8"),
    "/vendor/qrcode.js": ("vendor/qrcode.js", "application/javascript; charset=utf-8"),
    "/fonts/instrument-sans-latin-wght-normal.woff2": ("fonts/instrument-sans-latin-wght-normal.woff2", "font/woff2"),
    "/fonts/instrument-sans-latin-ext-wght-normal.woff2": ("fonts/instrument-sans-latin-ext-wght-normal.woff2", "font/woff2"),
    "/fonts/jetbrains-mono-latin-400-normal.woff2": ("fonts/jetbrains-mono-latin-400-normal.woff2", "font/woff2"),
    "/fonts/jetbrains-mono-latin-500-normal.woff2": ("fonts/jetbrains-mono-latin-500-normal.woff2", "font/woff2"),
}
PROTECTED_STATIC = {   # solo dopo il login
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/host.html": ("host.html", "text/html; charset=utf-8"),
    "/overview.js": ("overview.js", "application/javascript; charset=utf-8"),
    "/host.js": ("host.js", "application/javascript; charset=utf-8"),
    "/server.html": ("server.html", "text/html; charset=utf-8"),
    "/server.js": ("server.js", "application/javascript; charset=utf-8"),
    "/devices.html": ("devices.html", "text/html; charset=utf-8"),
    "/speed.html": ("speed.html", "text/html; charset=utf-8"),
    "/speed.js": ("speed.js", "application/javascript; charset=utf-8"),
    "/timeline.js": ("timeline.js", "application/javascript; charset=utf-8"),
    "/lanes.js": ("lanes.js", "application/javascript; charset=utf-8"),
    "/panel.js": ("panel.js", "application/javascript; charset=utf-8"),
    "/rings.js": ("rings.js", "application/javascript; charset=utf-8"),
    "/orbit.js": ("orbit.js", "application/javascript; charset=utf-8"),
    "/pies.js": ("pies.js", "application/javascript; charset=utf-8"),
    "/scene.js": ("scene.js", "application/javascript; charset=utf-8"),
    "/devices.js": ("devices.js", "application/javascript; charset=utf-8"),
    "/peer-actions.js": ("peer-actions.js", "application/javascript; charset=utf-8"),
    "/mutate.js": ("mutate.js", "application/javascript; charset=utf-8"),
    "/endpoints.html": ("endpoints.html", "text/html; charset=utf-8"),
    "/endpoints.js": ("endpoints.js", "application/javascript; charset=utf-8"),
    "/map.html": ("map.html", "text/html; charset=utf-8"),
    "/map.js": ("map.js", "application/javascript; charset=utf-8"),
    "/audit.html": ("audit.html", "text/html; charset=utf-8"),
    "/audit.js": ("audit.js", "application/javascript; charset=utf-8"),
    "/settings.html": ("settings.html", "text/html; charset=utf-8"),
    "/settings.js": ("settings.js", "application/javascript; charset=utf-8"),
    "/account.html": ("account.html", "text/html; charset=utf-8"),
    "/account.js": ("account.js", "application/javascript; charset=utf-8"),
}
for _n in ("server", "italia", "italia-rilievo", "europa", "europa-rilievo", "mondo", "mondo-notte", "carta-mondo", "carta-europa", "carta-italia") + tuple(
        k + s for k in ("phone", "android", "tablet", "laptop", "pc", "mini", "router", "nas", "tv", "tower") for s in ("", "-off")):
    (PUBLIC_STATIC if _n in ("phone", "server") else PROTECTED_STATIC)["/img/%s.webp" % _n] = ("img/%s.webp" % _n, "image/webp")   # quelle due anche nella pagina di accesso
for _t in (PUBLIC_STATIC, PROTECTED_STATIC):        # 10.1: le copie inglesi dei programmi delle pagine, /en/x.js (le pagine le sceglie _static)
    _t.update({"/en" + _n: ("en/" + _f, _c) for _n, (_f, _c) in list(_t.items()) if _f.endswith(".js") and "/" not in _f})


lock = threading.Lock()
peers = {}            # chiave pubblica -> dati correnti
history = {}          # chiave pubblica -> deque di (t, rx, tx)
track = {}            # chiave pubblica -> storico lungo (bucket, endpoint, handshake)
iface_info = {"listen_port": None, "mtu": None, "error": None, "updated": 0}
ifs = {}              # nome interfaccia -> contatori e storico (wg0 e uplink)
START = time.time()
IF_FIELDS = ("rx_bytes", "tx_bytes", "rx_packets", "tx_packets",
             "rx_errors", "tx_errors", "rx_dropped", "tx_dropped")
names_cache = {"mtime": None, "data": {}}
missing = {}          # chiave -> campioni consecutivi in cui il peer non c'era
quality_info = {"available": bool(PING), "error": None, "last": 0, "enabled": True}
httpd = None


# --------------------------------------------------------------------------
# WireGuard
# --------------------------------------------------------------------------
wg_snap = {"t": 0.0, "data": {}}
wg_snap_lock = threading.Lock()


_spk = {"t": 0.0, "v": None}


def server_pubkey():
    """Chiave pubblica del server, in cache per qualche secondo (evita uno snapshot completo a ogni richiesta)."""
    now = time.time()
    if _spk["v"] and now - _spk["t"] < 5.0:
        return _spk["v"]
    v = run_wg("public-key").strip()
    if v:
        _spk.update(t=now, v=v)
    return v


def run_wg(sub):
    """Legge `wg show <iface> <sub>`. Di norma passa dall'helper (la dashboard non ha CAP_NET_ADMIN); se l'helper
    non risponde prova direttamente, così continua a funzionare anche con la vecchia unità systemd."""
    if sub not in ALLOWED:
        raise ValueError("sottocomando non consentito")
    if os.environ.get("WGDASH_DIRECT_WG") != "1":
        with wg_snap_lock:
            if time.time() - wg_snap["t"] > 0.4 or sub not in wg_snap["data"]:
                try:
                    res = helper_call({"op": "wg_state", "actor": "-"})
                except (OSError, ValueError):
                    res = None
                if res is not None and res.get("ok"):
                    wg_snap.update(t=time.time(), data=res["result"])
            if sub in wg_snap["data"] and time.time() - wg_snap["t"] <= 0.4:
                return wg_snap["data"][sub]
    out = subprocess.run([WG_BIN, "show", IFACE, sub], capture_output=True,
                         text=True, timeout=5, check=True)
    return out.stdout


def table(text, ncols):
    rows = {}
    for line in text.splitlines():
        parts = line.split("\t")
        if len(parts) >= ncols and parts[0]:
            rows[parts[0]] = parts[1:]
    return rows


def load_names():
    try:
        mtime = os.stat(NAMES_FILE).st_mtime
    except OSError:
        return {}
    if names_cache["mtime"] != mtime:
        try:
            with open(NAMES_FILE, encoding="utf-8") as f:
                names_cache["data"] = json.load(f)
            names_cache["mtime"] = mtime
        except (OSError, ValueError):
            return names_cache["data"]
    return names_cache["data"]


def read_mtu():
    try:
        with open("/sys/class/net/%s/mtu" % IFACE) as f:
            return int(f.read().strip())
    except (OSError, ValueError):
        return None


IDLE_CHOICES = (5, 15, 30, 60, 120, 240, 480, 720)          # minuti di inattivita' dopo i quali la sessione si chiude
IDLE_DEFAULT = 60
IDLE_UNIT = float(os.environ.get("WGDASH_IDLE_UNIT_S", "60"))    # secondi per "minuto": cambia solo nei test
DEFAULT_SETTINGS = {"endpoint": "", "dns": [], "mtu": 1280, "keepalive": 25, "allowed_ips": "0.0.0.0/0",
                    "quality_probe": True, "quality_interval": 30, "server_key_rotated": None, "idle_minutes": IDLE_DEFAULT,
                    "sondanet_url": ""}
# 9.1: indirizzo di sondanet, solo http(s)://nome[:porta] (finisce in un collegamento della pagina: niente altri schemi)
SONDA_URL_RE = re.compile(r"https?://(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|\[[0-9A-Fa-f:]{2,45}\])(?::[0-9]{1,5})?")


settings_cache = {"sig": None, "data": None}


def load_settings():
    """Valori usati per generare la configurazione dei nuovi dispositivi (/etc/wgdash/settings.json). Il file si rilegge
    solo quando cambia: prima veniva aperto a ogni richiesta, anche tre volte."""
    try:
        st = os.stat(SETTINGS_FILE)
        sig = (st.st_ino, st.st_mtime_ns, st.st_size)
    except OSError:
        sig = None
    if sig is not None and settings_cache["sig"] == sig:
        return dict(settings_cache["data"])
    out = _read_settings()
    settings_cache.update(data=dict(out), sig=sig)
    return out


def _read_settings():
    out = dict(DEFAULT_SETTINGS)
    try:
        with open(SETTINGS_FILE, encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict):
            for k in out:
                if k in data:
                    out[k] = data[k]
    except (OSError, ValueError):
        pass
    if type(out["idle_minutes"]) is not int or out["idle_minutes"] not in IDLE_CHOICES:
        out["idle_minutes"] = IDLE_DEFAULT
    if not isinstance(out["sondanet_url"], str) or not SONDA_URL_RE.fullmatch(out["sondanet_url"]):
        out["sondanet_url"] = ""
    return out


vpn_cache = {"t": 0, "data": {"disabled": False, "until": None, "since": None, "interface_up": True}}


def vpn_state():
    """Stato acceso/spento dell'interfaccia (chiesto all'helper, in cache per 3 s)."""
    now = time.time()
    if now - vpn_cache["t"] > 3:
        vpn_cache["t"] = now
        try:
            res = helper_call({"op": "vpn_status", "actor": "-"})
            if res.get("ok"):
                vpn_cache["data"] = res["result"]
        except (OSError, ValueError):
            pass
    return vpn_cache["data"]


def vpn_error():
    v = vpn_state()
    if v.get("disabled") and not v.get("interface_up"):
        return "L'interfaccia VPN è disattivata " + (
            "fino al " + time.strftime("%d/%m/%Y %H:%M", time.localtime(v["until"])) if v.get("until") else "fino a nuovo ordine")\
            + ": nessun dispositivo può collegarsi. Riattivala da Impostazioni."
    return None


helper_gate = threading.BoundedSemaphore(4)      # al massimo 4 richieste contemporanee verso l'helper


def helper_call(payload):
    """Chiede all'helper (root) una modifica. Solleva OSError se l'helper non risponde."""
    if not helper_gate.acquire(timeout=45):
        raise OSError("helper occupato")
    try:
        return _helper_call(payload)
    finally:
        helper_gate.release()


HELPER_MAX = 16 * 1024 * 1024       # risposta piu' lunga accettata: con molti dispositivi lo stato di WireGuard supera i 64 KB


def _helper_call(payload):
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
        s.settimeout(40)
        s.connect(HELPER_SOCK)
        s.sendall(json.dumps(payload).encode() + b"\n")
        parts, size = [], 0
        while size < HELPER_MAX:
            chunk = s.recv(65536)
            if not chunk:
                break
            parts.append(chunk)
            size += len(chunk)
            if b"\n" in chunk:
                break
    return json.loads(b"".join(parts).split(b"\n", 1)[0])


def key_for_id(pid):
    with lock:
        return next((k for k, p in peers.items() if p["id"] == pid), None)


def peer_id(key):
    """Identificativo sicuro per gli URL (le chiavi base64 contengono / e +)."""
    return hashlib.sha256(key.encode()).hexdigest()[:10]


# --------------------------------------------------------------------------
# Geolocalizzazione (database DB-IP Lite in formato MMDB, tutto offline)
# --------------------------------------------------------------------------
def split_endpoint(ep):
    if not ep:
        return None, None
    if ep.startswith("["):
        host, _, port = ep[1:].partition("]:")
    else:
        host, _, port = ep.rpartition(":")
    return host or None, port or None


def _name(d):
    if not isinstance(d, dict):
        return None
    names = d.get("names") or {}
    return names.get("it") or names.get("en") or next(iter(names.values()), None)


class Geo:
    def __init__(self):
        self.readers = {"city": None, "asn": None}
        self.mtimes = {"city": None, "asn": None}
        self.checked = 0
        self.cache = {}
        self.glock = threading.Lock()

    def _refresh(self):
        now = time.time()
        if now - self.checked < 60:
            return
        self.checked = now
        for kind, path in (("city", GEO_CITY), ("asn", GEO_ASN)):
            try:
                mtime = os.stat(path).st_mtime
            except OSError:
                if self.readers[kind] is not None:
                    self.readers[kind], self.mtimes[kind] = None, None
                    self.cache.clear()
                continue
            if mtime != self.mtimes[kind] and maxminddb is not None:
                try:
                    self.readers[kind] = maxminddb.open_database(path)
                    self.mtimes[kind] = mtime
                    self.cache.clear()
                except Exception:   # noqa: BLE001 - file in scrittura o corrotto
                    pass

    def status(self):
        with self.glock:
            self._refresh()
            if maxminddb is None:
                return {"available": False, "reason": "modulo maxminddb non installato"}
            if self.readers["city"] is None:
                return {"available": False, "reason": "database non trovato (esegui wgdash-geoip-update)"}
            return {"available": True, "reason": None, "asn": self.readers["asn"] is not None}

    def lookup(self, ip):
        empty = {"scope": "none", "cc": None, "country": None, "region": None, "city": None,
                 "lat": None, "lon": None, "asn": None, "org": None, "accuracy": None}
        if not ip:
            return empty
        try:
            addr = ipaddress.ip_address(ip)
        except ValueError:
            return empty
        if not addr.is_global:
            return dict(empty, scope="private")
        with self.glock:
            self._refresh()
            if ip in self.cache:
                return self.cache[ip]
            res = dict(empty, scope="public")
            city, asn = self.readers["city"], self.readers["asn"]
            try:
                rec = city.get(ip) if city else None
            except Exception:   # noqa: BLE001
                rec = None
            if rec:
                subs = rec.get("subdivisions") or []
                loc = rec.get("location") or {}
                country = rec.get("country") or {}
                res.update(
                    cc=country.get("iso_code"), country=_name(country),
                    region=_name(subs[0]) if subs else None, city=_name(rec.get("city")),
                    lat=loc.get("latitude"), lon=loc.get("longitude"),
                    accuracy=loc.get("accuracy_radius"))
            try:
                arec = asn.get(ip) if asn else None
            except Exception:   # noqa: BLE001
                arec = None
            if arec:
                res.update(asn=arec.get("autonomous_system_number"),
                           org=arec.get("autonomous_system_organization"))
            if len(self.cache) > 2000:
                self.cache.clear()
            self.cache[ip] = res
            return res


geo = Geo()


# --------------------------------------------------------------------------
# Posizione vera, mandata dal telefono (9.0). L'IP di un operatore mobile non dice dove si trova il dispositivo: qui il
# dispositivo la comunica da solo, passando dal tunnel. Si tiene solo l'ultima, mai lo storico.
# --------------------------------------------------------------------------
GPS_VALID_S = 12 * 3600     # dopo 12 ore senza aggiornamenti si torna alla stima dall'indirizzo IP
GPS_EVERY_S = 5             # non piu' di un invio ogni 5 secondi per dispositivo
POSITIONS_FILE = os.path.join(STATE_DIR, "positions.json")
positions = {}              # id del dispositivo -> {"lat", "lon", "acc", "t", "city", "cc"}
pos_lock = threading.Lock()


class Places:
    """Il centro abitato piu' vicino a una coordinata (GeoNames, offline). L'elenco si legge solo alla prima richiesta."""
    def __init__(self):
        self.cells, self.it, self.plock = None, None, threading.Lock()

    def _load(self):
        with self.plock:
            if self.cells is not None:
                return
            cells, it = {}, {}
            try:
                with open(os.path.join(BASE, "places.json"), encoding="utf-8") as f:
                    data = json.load(f)
                it = data["it"]
                for name, cc, lat, lon in data["p"]:
                    cells.setdefault((math.floor(lat), math.floor(lon)), []).append((name, cc, lat, lon))
            except (OSError, ValueError, KeyError, TypeError):
                pass
            self.it, self.cells = it, cells

    def italian(self, name):
        self._load()
        return self.it.get(name, name)

    def near(self, lat, lon):
        self._load()
        kx, best, bd = math.cos(math.radians(lat)), None, 0.5       # oltre ~50 km nessun nome
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for c in self.cells.get((math.floor(lat) + i, (math.floor(lon) + j + 180) % 360 - 180), ()):
                    d = math.hypot(c[2] - lat, ((c[3] - lon + 180) % 360 - 180) * kx)
                    if d < bd:
                        best, bd = c, d
        return (best[0], best[1]) if best else (None, None)


places = Places()


def write_safe(path, text):
    """Scrive il file per intero o per niente, anche se la macchina si spegne di colpo: senza fsync, su XFS, dopo un
    arresto brusco il file nuovo puo' ritrovarsi vuoto. OSError la gestisce chi chiama."""
    fd = os.open(path + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(path + ".tmp", path)


def pos_prune():
    """Toglie le posizioni scadute e quelle di dispositivi che non esistono piu'. Va chiamata con `pos_lock` preso.
    Ritorna True se ha tolto qualcosa."""
    limit = time.time() - GPS_VALID_S
    known = {peer_id(k) for k in load_names()}
    old = [pid for pid, v in positions.items() if v["t"] < limit or (known and pid not in known)]
    for pid in old:
        positions.pop(pid, None)
    return bool(old)


def pos_load():
    try:
        with open(POSITIONS_FILE, encoding="utf-8") as f:
            data = json.load(f)
        for pid, v in data.items():
            if isinstance(pid, str) and isinstance(v, dict) and pos_parse(v) and isinstance(v.get("t"), int):
                positions[pid] = {k: v.get(k) for k in ("lat", "lon", "acc", "t", "city", "cc")}
    except (OSError, ValueError, AttributeError, RecursionError):
        pass
    with pos_lock:
        if pos_prune():
            pos_save()


def pos_save():
    """Va chiamata con `pos_lock` preso."""
    try:
        write_safe(POSITIONS_FILE, json.dumps(positions))
    except OSError:
        pass


def pos_parse(body):
    """(lat, lon, precisione in metri o None) da {"lat", "lon"} o {"pos": "lat,lon"}; accetta numeri o testo, anche con la
    virgola decimale come li scrive un telefono in italiano. None se non e' una coordinata valida."""
    def num(v):
        if isinstance(v, bool) or not isinstance(v, (int, float, str)) or (isinstance(v, str) and len(v) > 40):
            return None
        try:
            f = float(v.strip().replace(",", ".") if isinstance(v, str) else v)
        except (ValueError, OverflowError):
            return None
        return f if math.isfinite(f) else None
    lat, lon = body.get("lat"), body.get("lon")
    if isinstance(body.get("pos"), str) and len(body["pos"]) <= 80:
        m = re.fullmatch(r"\s*(-?\d{1,3}\.\d+)\s*[,; ]\s*(-?\d{1,3}\.\d+)\s*", body["pos"], re.ASCII)
        if m:
            lat, lon = m.groups()
    lat, lon, acc = num(lat), num(lon), num(body.get("acc"))
    if lat is None or lon is None or abs(lat) > 90 or abs(lon) > 180 or (lat == 0 and lon == 0):
        return None
    return round(lat, 5), round(lon, 5), round(acc) if acc is not None and 0 < acc < 100000 else None


REGIONI = {"Abruzzi": "Abruzzo", "Aosta Valley": "Valle d'Aosta", "Apulia": "Puglia", "Friuli Venezia Giulia": "Friuli-Venezia Giulia", "Latium": "Lazio",
           "Lombardy": "Lombardia", "Piedmont": "Piemonte", "Sardinia": "Sardegna", "Sicily": "Sicilia", "The Marches": "Marche",
           "Trentino-Alto Adige": "Trentino-Alto Adige", "Trentino-Alto Adige/South Tyrol": "Trentino-Alto Adige", "Tuscany": "Toscana"}


def located(pid, ep_ip, moved):
    """Dove si trova un dispositivo: la posizione mandata dal telefono se e' recente, altrimenti la stima dall'IP.
    `moved` = quando e' cambiato l'indirizzo: se dopo l'invio e' tornato in casa o ha cambiato Paese, vale l'indirizzo."""
    g = geo.lookup(ep_ip) if ep_ip else None
    pos = positions.get(pid)
    if g and g["city"]:
        g = dict(g, city=places.italian(g["city"]), region=REGIONI.get(g["region"], g["region"]))
    if not pos or time.time() - pos["t"] > GPS_VALID_S:
        return g
    if g and moved > pos["t"] and (g["scope"] == "private" or (g["cc"] and pos["cc"] and g["cc"] != pos["cc"])):
        return g
    base = g or geo.lookup(None)
    same = base["cc"] == pos["cc"]
    return dict(base, scope="public", src="gps", gps_t=pos["t"], lat=pos["lat"], lon=pos["lon"], accuracy=pos["acc"], region=None,
                city=pos["city"], cc=pos["cc"], country=base["country"] if same else pos["cc"])


def last_move(key):
    tr = track.get(key)
    return tr["events"][-1]["t"] if tr and tr["events"] else 0


# --------------------------------------------------------------------------
# Campionamento e storico
# --------------------------------------------------------------------------
def new_track(now):
    return {"first_seen": now, "buckets": collections.deque(maxlen=BUCKETS),
            "events": collections.deque(maxlen=EVENTS_KEEP), "hs": collections.deque(maxlen=600),
            "daily": {}, "cc": {}, "q": collections.deque(maxlen=BUCKETS),
            "last_ep": None, "last_hs": None, "last_rx": None, "last_tx": None, "last_t": None}


NETS_FILE = os.path.join(STATE_DIR, "nets.json")
NET_DAYS = 31               # giorni conservati
NET_NAMES = 24              # nomi diversi per dispositivo e per giorno: gli altri finiscono in "Altri"
netdays = {}                # giorno -> {id del dispositivo -> ({operatore: byte}, {luogo: byte})}. Va usato con `lock` preso


def net_labels(ip):
    """(operatore, luogo) con cui si conta il traffico di un indirizzo."""
    g = geo.lookup(ip)
    if g["scope"] == "private":
        return "Rete di casa", "Rete di casa"
    return (g["org"] or "Operatore sconosciuto",
            ", ".join(v for v in (g["city"] and places.italian(g["city"]), g["cc"]) if v) or "Posizione sconosciuta")


def net_add(day, pid, ip, n):
    per = netdays.setdefault(day, {}).setdefault(pid, ({}, {}))
    for d, name in zip(per, net_labels(ip)):
        if name not in d and len(d) >= NET_NAMES:
            name = "Altri"
        d[name] = d.get(name, 0) + n
    while len(netdays) > NET_DAYS:
        netdays.pop(min(netdays))


def nets_save():
    with lock:
        data = {d: {p: [dict(v[0]), dict(v[1])] for p, v in per.items()} for d, per in netdays.items()}
    try:
        write_safe(NETS_FILE, json.dumps({"v": 1, "days": data}, separators=(",", ":")))
    except OSError:
        pass


def nets_load():
    """Rilegge i totali. La prima volta (aggiornamento da una versione piu' vecchia) li ricava dai minuti delle ultime 24 ore."""
    def good(d):
        return isinstance(d, dict) and all(isinstance(k, str) and type(v) in (int, float) and v >= 0 for k, v in d.items())
    try:
        with open(NETS_FILE, encoding="utf-8") as f:
            raw = json.load(f)["days"]
        with lock:
            for day, per in raw.items():
                if re.fullmatch(r"\d{4}-\d\d-\d\d", day) and isinstance(per, dict):
                    netdays[day] = {p: (v[0], v[1]) for p, v in per.items() if isinstance(v, list) and len(v) == 2 and good(v[0]) and good(v[1])}
        return
    except FileNotFoundError:
        pass
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        return
    with lock:
        for key, tr in track.items():
            events, i, ip = list(tr["events"]), 0, None
            for b in tr["buckets"]:
                while i < len(events) and events[i]["t"] < b[0] + 60:
                    ip, i = split_endpoint(events[i]["endpoint"])[0], i + 1
                if b[1] + b[2]:
                    net_add(time.strftime("%Y-%m-%d", time.localtime(b[0])), peer_id(key), ip, b[1] + b[2])


# ---- sessioni (dalla 10.0) ----
# WireGuard non ha un accesso e un'uscita: qui una sessione e' un periodo in cui il dispositivo si fa sentire. Finisce quando
# tace da RECENT_S, e la sua fine e' l'ultimo contatto vero, non il momento in cui ce ne si accorge.
SES_FILE = os.path.join(STATE_DIR, "sessions.json")
SES_KEEP, SES_IPS = 500, 8      # sessioni conservate per dispositivo; indirizzi diversi ricordati per sessione
visits = {}                   # id del dispositivo -> [[inizio, ultimo contatto, byte ricevuti, byte inviati, [indirizzi], cambi, aperta], ...]. Con `lock` preso
ses_names = {}                # id -> nome: serve se la chiave viene cambiata mentre c'e' una versione piu' vecchia, che le sessioni non le conosce


def ses_last(pid):
    """La sessione aperta, oppure None. Va chiamata con `lock` preso."""
    rows = visits.get(pid)
    return rows[-1] if rows and rows[-1][6] else None


def ses_close(pid):
    s = ses_last(pid)
    if s:
        s[6] = 0


def ses_sample(pid, now, hs, ip, drx, dtx):
    """Un campione: apre, allunga o chiude la sessione. Va chiamata con `lock` preso."""
    s = ses_last(pid)
    seen = max(hs, now if drx else 0) if hs and now - hs <= RECENT_S else 0
    if s and (seen or now) - s[1] > RECENT_S:       # anche dopo una pausa della dashboard: di quel tempo non si sa niente
        s[6], s = 0, None
    if not seen:
        return
    if s is None:
        s = [int(min(hs, now)), int(min(hs, now)), 0, 0, [], 0, 1]
        rows = visits.setdefault(pid, [])
        rows.append(s)
        del rows[:-SES_KEEP]
    s[1] = max(s[1], int(min(seen, now)))
    s[2] += drx
    s[3] += dtx
    if ip and (not s[4] or s[4][-1] != ip):
        s[5] += 1 if s[4] else 0
        s[4] = [x for x in s[4] if x != ip][-(SES_IPS - 1):] + [ip]


def ses_save():
    with lock:
        ses_names.update({p["id"]: p["name"] for p in peers.values()})
        for i in [i for i in ses_names if i not in visits]:
            del ses_names[i]
        body = json.dumps({"v": 1, "d": visits, "n": ses_names}, separators=(",", ":"))
    try:
        write_safe(SES_FILE, body)
    except OSError:
        pass


def ses_load():
    """Rilegge le sessioni e aggiunge quello che manca dai minuti delle ultime 24 ore: tutto al primo avvio della 10.0, il pezzo
    in mezzo se nel frattempo ha girato una versione piu' vecchia (ritorno e nuovo aggiornamento)."""
    limit = time.time() + 3600
    def good(r):
        return (isinstance(r, list) and len(r) == 7 and all(type(x) is int and 0 <= x < 1 << 60 for x in r[:4] + r[5:]) and r[0] <= r[1] <= limit
                and isinstance(r[4], list) and len(r[4]) <= SES_IPS and all(isinstance(x, str) and len(x) < 64 for x in r[4]))
    try:
        with open(SES_FILE, encoding="utf-8") as f:
            raw = json.load(f)
        rows_by, names = raw["d"], raw.get("n")
        with lock:
            for pid, rows in rows_by.items():
                if re.fullmatch(r"[0-9a-f]{4,64}", pid) and isinstance(rows, list):
                    visits[pid] = [r for r in rows if good(r)][-SES_KEEP:]
                    for r in visits[pid][:-1]:
                        r[6] = 0
            for pid, name in (names.items() if isinstance(names, dict) else ()):
                if pid in visits and isinstance(name, str):
                    ses_names[pid] = name[:200]
    except FileNotFoundError:
        pass
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        pass
    with lock:
        ses_adopt()
        for key, tr in track.items():
            ses_fill(peer_id(key), tr)


def ses_fill(pid, tr):
    """Aggiunge le sessioni che si ricavano dai minuti successivi all'ultima conosciuta. Va chiamata con `lock` preso."""
    rows = visits.get(pid, [])
    s, events, i, ip, n = (rows[-1] if rows else None), list(tr["events"]), 0, None, 0
    after = s[1] if s else 0
    for b in tr["buckets"]:
        while i < len(events) and events[i]["t"] < b[0] + 60:
            ip, i = split_endpoint(events[i]["endpoint"])[0], i + 1
        if not b[3] or b[0] < after:
            continue
        n += 1
        if s is None or b[0] - s[1] > RECENT_S:
            if s:
                s[6] = 0
            s = [int(b[0]), int(b[0]) + 60, 0, 0, [], 0, 0]
            rows.append(s)
        s[1], s[2], s[3] = int(b[0]) + 60, s[2] + int(b[1]), s[3] + int(b[2])
        if ip and (not s[4] or s[4][-1] != ip):
            s[5] += 1 if s[4] else 0
            s[4] = [x for x in s[4] if x != ip][-(SES_IPS - 1):] + [ip]
    if n:
        rows[-1][6] = 1             # se e' ancora collegato continua, altrimenti si chiude al primo campione
        visits[pid] = rows[-SES_KEEP:]


def ses_adopt():
    """Sessioni rimaste con un identificativo che non c'e' piu': se la chiave e' stata cambiata mentre girava una versione piu' vecchia,
    lo stesso nome ha una chiave nuova e uno storico che comincia prima. Va chiamata con `lock` preso."""
    known = {peer_id(k): (track.get(k), v.get("name") if isinstance(v, dict) else v) for k, v in load_names().items()}
    for old in [i for i in visits if known and i not in known and visits[i] and i in ses_names]:
        end = time.strftime("%Y-%m-%d", time.localtime(visits[old][-1][1]))
        for new, (tr, name) in known.items():
            if name == ses_names[old] and new not in visits and tr and tr["daily"] and min(tr["daily"]) <= end:
                visits[new], ses_names[new] = visits.pop(old), name
                break


def ses_move(ids):
    """Va chiamata con `lock` preso. {vecchio id: nuovo id, oppure None per dimenticare}"""
    for old, new in ids.items():
        rows = visits.pop(old, None)
        if rows and new:
            visits[new] = rows


def ses_view(rows, now, n):
    """Le ultime `n` sessioni, dalla piu' recente, con operatore e luogo ricavati dagli indirizzi."""
    out = []
    for a, b, rx, tx, ips, moves, is_open in rows[::-1][:n]:
        nets = [{"ip": ip, "org": lab[0], "place": lab[1]} for ip in ips[::-1] for lab in (net_labels(ip),)]
        out.append({"from": a, "to": b, "open": bool(is_open and now - b <= RECENT_S), "down": tx, "up": rx, "moves": moves, "nets": nets})
    return out


def build_sessions(pid, limit=200):
    """Le sessioni di un dispositivo, dalla piu' recente, con il riassunto degli ultimi 30 giorni."""
    now = time.time()
    with lock:
        p = next((p for p in peers.values() if p["id"] == pid), None)
        if p is None:
            return None
        rows = [list(r[:4]) + [list(r[4])] + r[5:] for r in visits.get(pid, [])]
    items = ses_view(rows, now, limit)
    month = [r for r in rows if r[1] > now - 30 * 86400]
    return {"id": pid, "name": p["name"], "total": len(rows), "keep": SES_KEEP, "items": items,
            "m": {"n": len(month), "s": sum(r[1] - r[0] for r in month), "longest": max((r[1] - r[0] for r in month), default=0)}}


def sessions_csv(pid=None, en=False):
    now = time.time()
    tr = (lambda c: english.columns.get(c, c)) if en else (lambda c: c)
    where = english.place if en else (lambda c: c)
    with lock:
        snap = [(p["name"], p["ip"], [list(r) for r in visits.get(p["id"], [])]) for p in peers.values() if not pid or p["id"] == pid]
    out = io.StringIO()
    out.write("\ufeff")
    w = csv.writer(out, delimiter=";", lineterminator="\r\n")
    w.writerow([tr(c) for c in ("dispositivo", "ip", "inizio", "fine", "in_corso", "minuti", "byte_scaricati", "byte_inviati", "indirizzo", "operatore", "luogo", "cambi_di_rete")])
    at = lambda t: time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(t))        # noqa: E731
    for name, ip, rows in snap:
        for s in ses_view(rows, now, SES_KEEP):
            n = s["nets"][0] if s["nets"] else {"ip": "", "org": "", "place": ""}
            w.writerow([csv_safe(c) for c in (name, ip, at(s["from"]), at(s["to"]), tr("si" if s["open"] else "no"), round((s["to"] - s["from"]) / 60),
                                             s["down"], s["up"], n["ip"], where(n["org"]), where(n["place"]), s["moves"])])
    one = re.sub(r"[^A-Za-z0-9._-]+", "_", snap[0][0]).strip("_") if pid and snap else "all" if en else "tutti"
    return "wgdash-%s-%s.csv" % ("sessions" if en else "sessioni", one or tr("dispositivo")), out.getvalue().encode("utf-8")


def csv_safe(v):
    """Excel e Calc eseguono come formula le celle che iniziano con = + - @"""
    return "'" + v if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r") else v


def bucket_for(tr, now):
    minute = int(now // 60) * 60
    if not tr["buckets"] or tr["buckets"][-1][0] != minute:
        # [minuto, byte_rx, byte_tx, secondi_online, secondi_coperti, picco_down_bps, picco_up_bps]
        tr["buckets"].append([minute, 0, 0, 0, 0, 0.0, 0.0])
    return tr["buckets"][-1]


def sample(light=False):
    """Legge lo stato di WireGuard. Con light=True aggiorna solo l'elenco dei dispositivi (nuovi, nomi, sospesi) senza
    toccare storico e contatori: serve a mostrare subito il risultato di una modifica."""
    now = time.time()
    transfer = table(run_wg("transfer"), 3)
    hand = table(run_wg("latest-handshakes"), 2)
    endp = table(run_wg("endpoints"), 2)
    allowed = table(run_wg("allowed-ips"), 2)
    keep = table(run_wg("persistent-keepalive"), 2)
    try:
        port = int(run_wg("listen-port").strip())
    except ValueError:
        port = None
    names = load_names()
    day = time.strftime("%Y-%m-%d", time.localtime(now))

    with lock:
        seen = set()
        for key, v in transfer.items():
            seen.add(key)
            rx, tx = int(v[0]), int(v[1])
            hs = int(hand.get(key, ["0"])[0])
            ep = endp.get(key, ["(none)"])[0]
            ep = None if ep in ("(none)", "") else ep
            ips = allowed.get(key, [""])[0].replace(",", " ").split()
            ka = keep.get(key, ["off"])[0].strip()
            meta = names.get(key, {})
            peers[key] = {
                "id": peer_id(key),
                "name": meta.get("name") or ("peer " + key[:8]),
                "ip": (meta.get("ip") or (ips[0].split("/")[0] if ips else "")),
                "allowed": ",".join(ips),
                "handshake": hs, "endpoint": ep, "rx": rx, "tx": tx, "keepalive": ka,
                "suspended": False, "note": meta.get("note") or "",
                "client_allowed_ips": meta.get("client_allowed_ips") or "",
            }
            missing.pop(key, None)
            if light:
                continue
            history.setdefault(key, collections.deque(maxlen=HISTORY)).append((now, rx, tx))

            tr = track.setdefault(key, new_track(now))
            online = bool(hs) and (now - hs) <= ONLINE_S
            drx = dtx = 0
            if tr["last_rx"] is not None and tr["last_t"] is not None:
                drx = rx - tr["last_rx"] if rx >= tr["last_rx"] else rx   # contatore azzerato
                dtx = tx - tr["last_tx"] if tx >= tr["last_tx"] else tx
                dt = max(now - tr["last_t"], 0.001)
                if not online and hs_noise(drx, dtx, dt):      # tentativi di handshake verso un dispositivo spento: non e' traffico
                    dtx = 0
                b = bucket_for(tr, now)
                b[1] += drx
                b[2] += dtx
                b[3] += dt if online else 0
                b[4] += dt
                b[5] = max(b[5], dtx * 8 / dt)
                b[6] = max(b[6], drx * 8 / dt)
                dd = tr["daily"].setdefault(day, [0, 0, 0.0])      # [byte rx, byte tx, secondi online]
                dd[0] += drx
                dd[1] += dtx
                dd[2] += dt if online else 0
                if drx + dtx:
                    net_add(day, peer_id(key), split_endpoint(ep)[0], drx + dtx)
                if len(tr["daily"]) > DAILY_KEEP:
                    for old in sorted(tr["daily"])[:len(tr["daily"]) - DAILY_KEEP]:
                        tr["daily"].pop(old, None)
                if online and ep:
                    eip = split_endpoint(ep)[0]
                    g = geo.lookup(eip) if eip else None
                    if g and g["cc"]:
                        c = tr["cc"].setdefault(g["cc"], {"country": g["country"], "seconds": 0.0, "first": now, "last": now})
                        c["seconds"] += dt
                        c["last"] = now
            tr["last_rx"], tr["last_tx"], tr["last_t"] = rx, tx, now
            ses_sample(peer_id(key), now, hs, split_endpoint(ep)[0], drx, dtx)
            if hs and hs != tr["last_hs"]:
                if tr["last_hs"] is not None:
                    tr["hs"].append(hs)
                tr["last_hs"] = hs
            if ep and ep != tr["last_ep"]:
                tr["events"].append({"t": int(now), "endpoint": ep})
                tr["last_ep"] = ep
        for key, meta in names.items():     # dispositivi sospesi: non sono in `wg show`, ma restano in elenco
            if meta.get("suspended") and key not in transfer:
                seen.add(key)
                peers[key] = {"id": peer_id(key), "name": meta.get("name") or ("peer " + key[:8]),
                              "ip": meta.get("ip") or "", "allowed": (meta.get("ip") or "") + "/32",
                              "handshake": 0, "endpoint": None, "rx": 0, "tx": 0, "keepalive": "off",
                              "suspended": True, "note": meta.get("note") or "",
                              "client_allowed_ips": meta.get("client_allowed_ips") or ""}
                missing.pop(key, None)
                tr = track.get(key)
                if tr and not light:
                    tr["last_rx"] = tr["last_tx"] = tr["last_t"] = None
                ses_close(peer_id(key))
        for key in list(peers):
            if light:
                break
            if key not in seen:        # peer sparito: lo si dimentica solo dopo qualche campione
                missing[key] = missing.get(key, 0) + 1
                if missing[key] >= MISSING_SAMPLES:
                    for d in (peers, history, track, missing):
                        d.pop(key, None)
        if not light:
            iface_info.update(listen_port=port, mtu=read_mtu(), error=None, updated=now)


def default_uplink():
    try:
        with open("/proc/net/route") as f:
            next(f)
            for line in f:
                p = line.split()
                if len(p) >= 8 and p[1] == "00000000" and p[7] == "00000000":
                    return p[0]
    except (OSError, StopIteration):
        pass
    return None


def read_if(name):
    base = "/sys/class/net/%s/" % name
    try:
        cur = {}
        for k in IF_FIELDS:
            with open(base + "statistics/" + k) as f:
                cur[k] = int(f.read().strip())
        try:
            with open(base + "operstate") as f:
                cur["state"] = f.read().strip()
            with open(base + "mtu") as f:
                cur["mtu"] = int(f.read().strip())
        except (OSError, ValueError):
            pass
        return cur
    except (OSError, ValueError):
        return None


def sample_ifaces():
    now = time.time()
    names = [(IFACE, "tunnel")]
    up = UPLINK or default_uplink()
    if up and up != IFACE:
        names.append((up, "uplink"))
    with lock:
        for name, role in names:
            cur = read_if(name)
            if cur is None:
                continue
            st = ifs.setdefault(name, {"last": None, "last_t": None, "role": role,
                                       "hist": collections.deque(maxlen=HISTORY),
                                       "buckets": collections.deque(maxlen=BUCKETS)})
            st["role"] = role
            st["cur"] = cur
            st["hist"].append((now, cur["rx_bytes"], cur["tx_bytes"]))
            if st["last"] is not None and st["last_t"] is not None:
                d = {k: (cur[k] - st["last"][k] if cur[k] >= st["last"][k] else cur[k]) for k in IF_FIELDS}
                dt = max(now - st["last_t"], 0.001)
                minute = int(now // 60) * 60
                if not st["buckets"] or st["buckets"][-1][0] != minute:
                    # [minuto, rxB, txB, rxPkt, txPkt, errori, scartati, secondi, picco_rx_bps, picco_tx_bps]
                    st["buckets"].append([minute, 0, 0, 0, 0, 0, 0, 0.0, 0.0, 0.0])
                b = st["buckets"][-1]
                b[1] += d["rx_bytes"]; b[2] += d["tx_bytes"]
                b[3] += d["rx_packets"]; b[4] += d["tx_packets"]
                b[5] += d["rx_errors"] + d["tx_errors"]
                b[6] += d["rx_dropped"] + d["tx_dropped"]
                b[7] += dt
                b[8] = max(b[8], d["rx_bytes"] * 8 / dt)
                b[9] = max(b[9], d["tx_bytes"] * 8 / dt)
            st["last"] = {k: cur[k] for k in IF_FIELDS}
            st["last_t"] = now


def save_state():
    if not os.path.isdir(STATE_DIR):
        return
    with lock:
        data = {"v": 2, "saved": int(time.time()), "peers": {},
                "ifaces": {n: {"role": st["role"], "buckets": list(st["buckets"])} for n, st in ifs.items()}}
        for key, tr in track.items():
            data["peers"][key] = {
                "first_seen": tr["first_seen"], "buckets": list(tr["buckets"]),
                "events": list(tr["events"]), "hs": list(tr["hs"]),
                "last_ep": tr["last_ep"], "last_hs": tr["last_hs"],
                "daily": tr["daily"], "cc": tr["cc"], "q": list(tr["q"])}
    path = os.path.join(STATE_DIR, "history.json")
    try:
        # una copia al giorno, da cui ripartire se un giorno il file principale fosse illeggibile
        if os.path.exists(path) and (not os.path.exists(path + ".ieri") or time.time() - os.path.getmtime(path + ".ieri") > 86400):
            shutil.copy2(path, path + ".ieri.tmp")
            os.utime(path + ".ieri.tmp")
            os.replace(path + ".ieri.tmp", path + ".ieri")
    except OSError:
        pass
    try:
        write_safe(path, json.dumps(data))       # tutto in una volta: json.dump su file usa la versione lenta, ~10 volte tanto
    except OSError:
        pass


def load_state():
    """Rilegge lo storico. Se il file e' rovinato lo mette da parte (non lo sovrascrive) e riparte dalla copia di ieri."""
    path, data = os.path.join(STATE_DIR, "history.json"), None
    for name in (path, path + ".ieri"):
        try:
            with open(name, encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                break
            raise ValueError("storico non valido")
        except FileNotFoundError:
            data = None
        except (OSError, ValueError, RecursionError) as exc:
            data = None
            print("storico illeggibile (%s): %s" % (name, exc), file=sys.stderr, flush=True)
            if name == path:
                try:
                    os.replace(path, path + ".rovinato")
                except OSError:
                    pass
    if data is None:
        return
    now = time.time()
    limit = int(now // 60) * 60 - BUCKETS * 60
    if not isinstance(data.get("ifaces"), dict):
        data["ifaces"] = {}
    if not isinstance(data.get("peers"), dict):
        data["peers"] = {}
    with lock:
        for name, d in (data.get("ifaces") or {}).items():
            try:
                st = {"last": None, "last_t": None, "role": d.get("role", "tunnel"),
                      "hist": collections.deque(maxlen=HISTORY), "buckets": collections.deque(maxlen=BUCKETS)}
                st["buckets"].extend(b for b in d.get("buckets", []) if len(b) == 10 and b[0] > limit)
                ifs[name] = st
            except (TypeError, ValueError, AttributeError, KeyError):
                continue
        for key, d in (data.get("peers") or {}).items():
            try:
                tr = new_track(d.get("first_seen", now))
                for b in d.get("buckets", []):
                    if len(b) == 7 and b[0] > limit:
                        tr["buckets"].append(b)
                tr["events"].extend(d.get("events", [])[-EVENTS_KEEP:])
                tr["hs"].extend(d.get("hs", [])[-600:])
                tr["last_ep"], tr["last_hs"] = d.get("last_ep"), d.get("last_hs")
                if isinstance(d.get("daily"), dict):
                    tr["daily"] = {k: v for k, v in d["daily"].items() if isinstance(v, list) and len(v) == 3}
                if isinstance(d.get("cc"), dict):
                    tr["cc"] = d["cc"]
                tr["q"].extend(b for b in d.get("q", []) if len(b) == 7 and b[0] > limit)
                track[key] = tr
            except (TypeError, ValueError, AttributeError, KeyError):
                continue


sample_gate = threading.Lock()


def refresh_now():
    """Dopo una modifica riuscita: rilegge subito lo stato (nuovi dispositivi, nomi, sospesi) senza aspettare il
    prossimo giro di campionamento."""
    wg_snap["t"] = 0.0
    _spk["t"] = 0.0
    vpn_cache["t"] = 0
    try:
        with sample_gate:
            sample(light=True)
    except Exception:  # noqa: BLE001 - e' solo un'anticipazione: ci pensa il campionamento normale
        pass
    with _sc_lock:
        _sc["ts"] = 0.0             # la prossima lettura vede gia' la modifica, non lo stato tenuto pronto un attimo prima


def forget_peers(keys):
    """Dispositivo eliminato: sparisce subito dall'elenco e dalla memoria (senza aspettare i campioni 'mancanti')."""
    with sample_gate:           # aspetta un eventuale campionamento in corso, che altrimenti li rimetterebbe in elenco
        with lock:
            for k in keys:
                for d in (peers, history, track, missing):
                    d.pop(k, None)
                for per in netdays.values():
                    per.pop(peer_id(k), None)
            ses_move({peer_id(k): None for k in keys})
    with pos_lock:              # con il dispositivo se ne va anche la sua posizione
        if [1 for k in keys if positions.pop(peer_id(k), None)]:
            pos_save()
    speed_move({peer_id(k): None for k in keys})
    uso_move({peer_id(k): None for k in keys})


def sampler():
    last_save = time.time()
    first = True
    places.italian("")                  # i nomi delle citta' si leggono adesso, non al primo campione con il blocco preso
    while True:
        try:
            with sample_gate:
                sample()
            if first:      # una volta sola: dimentica lo storico di peer che non esistono più
                first = False
                known = load_names()      # elenco dei peer scritto dalla config: vale anche se wg0 è spenta
                if known:
                    with lock:
                        for k in [k for k in track if k not in peers and k not in known]:
                            track.pop(k, None)
                        ids = {peer_id(k) for k in list(peers) + list(known)}
                        ses_move({i: None for i in list(visits) if i not in ids})
        except Exception as exc:  # noqa: BLE001 - il thread non deve morire
            with lock:
                iface_info["error"] = "%s: %s" % (type(exc).__name__, exc)
        try:
            sample_ifaces()
        except Exception:  # noqa: BLE001
            pass
        try:
            sample_sys()
        except Exception:  # noqa: BLE001
            pass
        if time.time() - last_save > SAVE_EVERY:
            save_state()
            nets_save()
            ses_save()
            sys_save()
            with pos_lock:
                if pos_prune():
                    pos_save()
            last_save = time.time()
        time.sleep(INTERVAL)


# --------------------------------------------------------------------------
# Costruzione delle risposte JSON
# --------------------------------------------------------------------------
HANDSHAKE_BYTES = 148   # messaggio di inizio handshake WireGuard (tentativi ripetuti verso un dispositivo spento)


def hs_noise(drx, dtx, dt):
    """True se i byte di un campione sono solo tentativi di handshake senza risposta: nessun byte ricevuto e al massimo
    un messaggio da 148 byte ogni ~5 s (piu' un paio di margine) inviati. Vale solo per un dispositivo NON online."""
    return drx == 0 and dtx <= HANDSHAKE_BYTES * (2 + int(max(dt, 0) // 5))


def rates(key, offline=None, points=None):
    """Velocità in bit/s calcolata tra campioni consecutivi.
    Dal punto di vista del dispositivo: down = server->peer (tx), up = peer->server (rx).
    Se il dispositivo non e' online i campioni composti SOLO da tentativi di handshake senza risposta (WireGuard li
    ripete verso un dispositivo spento: un messaggio ogni ~5 s per ~90 s) non sono traffico: nei grafici
    comparirebbero come una "sega" a tutta altezza. Qualsiasi altro traffico (anche un singolo ping) resta visibile.
    offline=None: lo stato si ricava dal dispositivo stesso (cosi' ogni pagina applica la stessa regola)."""
    if offline is None:
        p = peers.get(key)
        offline = p is None or peer_status(p, int(time.time()))[0] != "online"
    h = history.get(key, ())
    h = list(itertools.islice(h, max(0, len(h) - (points or POINTS) - 1), None))      # solo i campioni che servono
    down, up = [], []
    for (t1, rx1, tx1), (t2, rx2, tx2) in zip(h, h[1:]):
        dt = max(t2 - t1, 0.001)
        dtx, drx = max(tx2 - tx1, 0), max(rx2 - rx1, 0)
        if offline and hs_noise(drx, dtx, dt):
            dtx = 0
        down.append(dtx * 8 / dt)
        up.append(drx * 8 / dt)
    return down, up


def ip_sort_key(p):
    try:
        return tuple(int(x) for x in p["ip"].split("."))
    except ValueError:
        return (999, 999, 999, 999)


def status_of(hs, now):
    age = now - hs if hs else None
    if age is None:
        return "offline", None
    if age <= ONLINE_S:
        return "online", age
    if age <= RECENT_S:
        return "recent", age
    return "offline", age


def peer_status(p, now):
    if p.get("suspended"):
        return "suspended", None
    v = vpn_cache["data"]
    if v.get("disabled") and not v.get("interface_up"):
        return "offline", (now - p["handshake"]) if p["handshake"] else None
    return status_of(p["handshake"], now)


def quality_recent(tr, now, minutes=10):
    """Perdita (%) e latenza media (ms) degli ultimi minuti, oppure None."""
    limit = int(now // 60) * 60 - minutes * 60
    sent = recv = 0
    rsum = 0.0
    for b in tr["q"]:
        if b[0] > limit:
            sent += b[1]; recv += b[2]; rsum += b[3]
    if not sent:
        return None
    return {"loss": round(100.0 * (sent - recv) / sent, 1), "rtt": round(rsum / recv, 1) if recv else None}


def series_q(buckets, now, step, count):
    end_slot = int(now // step) * step
    slots = {}
    for b in buckets:
        s_ = int(b[0] // step) * step
        a = slots.setdefault(s_, [0, 0, 0.0, None, 0.0, 0.0])
        a[0] += b[1]; a[1] += b[2]; a[2] += b[3]
        a[3] = b[4] if a[3] is None else min(a[3], b[4])
        a[4] = max(a[4], b[5]); a[5] += b[6]
    loss, rtt, jit, rmax = [], [], [], []
    for i in range(count):
        a = slots.get(end_slot - (count - 1 - i) * step)
        if not a or a[0] < 1:
            loss.append(None); rtt.append(None); jit.append(None); rmax.append(None)
            continue
        loss.append(round(100.0 * (a[0] - a[1]) / a[0], 2))
        rtt.append(round(a[2] / a[1], 2) if a[1] else None)
        jit.append(round(a[5] / a[1], 2) if a[1] else None)
        rmax.append(round(a[4], 2) if a[1] else None)
    return {"step": step, "end": end_slot + step, "loss": loss, "rtt": rtt, "jitter": jit, "rtt_max": rmax}


def geo_short(g):
    out = {"scope": g["scope"], "cc": g["cc"], "country": g["country"], "city": g["city"] and places.italian(g["city"]), "org": g["org"],
           "lat": g["lat"], "lon": g["lon"]}
    if g.get("src") == "gps":       # mandata dal telefono; senza questa voce e' una stima dall'indirizzo IP
        out.update(src="gps", gps_t=g["gps_t"], acc=g["accuracy"])
    return out


def home_info():
    try:
        return {"lat": float(HOME_LAT), "lon": float(HOME_LON), "name": HOME_NAME}
    except (TypeError, ValueError):
        return None


totals_cache = {"t": 0.0, "v": (0, 0), "dev": {}}


def last_days(now, n):
    """Gli ultimi `n` giorni di calendario, dal piu' recente. Si conta da mezzogiorno: togliendo 24 ore alla volta dall'ora
    attuale, dopo il cambio dell'ora un giorno verrebbe saltato o contato due volte."""
    noon = time.mktime(time.localtime(now)[:3] + (12, 0, 0, 0, 0, -1))
    return [time.localtime(noon - i * 86400) for i in range(n)]


def totals(now):
    """Traffico di tutti i dispositivi nelle ultime 24 ore e negli ultimi 7 giorni. Somma 1440 minuti per dispositivo:
    si rifa' ogni 5 secondi, non a ogni richiesta. Va chiamata con `lock` preso."""
    if 0 <= now - totals_cache["t"] < 5:
        return totals_cache["v"]
    day_cut = int(now // 60) * 60 - BUCKETS * 60
    week_days = {time.strftime("%Y-%m-%d", d) for d in last_days(now, 7)}
    t24 = t7d = 0
    dev = totals_cache["dev"] = {}
    for key in peers:
        tr = track.get(key)
        if tr:
            up = down = 0
            for b in tr["buckets"]:
                if b[0] > day_cut:
                    up += b[1]
                    down += b[2]
            dev[key] = [down, up]
            t24 += down + up
            t7d += sum(tr["daily"][d][0] + tr["daily"][d][1] for d in week_days if d in tr["daily"])
    totals_cache.update(t=now, v=(t24, t7d))
    return t24, t7d


def build_state():
    """Stato di tutti i dispositivi. Contiene solo cio' che cambia davvero: l'eta' dell'ultimo contatto la calcola il
    browser da `handshake` e `now`, altrimenti ogni dispositivo risulterebbe cambiato a ogni secondo."""
    now = int(time.time())
    out = []
    with lock:
        snapshot = list(peers.items())
        t24, t7d = totals(now)
        rate_map = {key: rates(key, peer_status(p, now)[0] != "online", 1) for key, p in snapshot}
        qmap = {key: quality_recent(track[key], now) for key, _ in snapshot if key in track}
        moved = {key: last_move(key) for key, _ in snapshot}
        fresh = [{"id": p["id"], "name": p["name"], "cc": cc, "country": c.get("country") or cc, "t": int(c["first"])}
                 for key, p in snapshot if key in track for cc, c in track[key]["cc"].items()
                 if now - 86400 < c.get("first", 0) > min(v.get("first", 0) for v in track[key]["cc"].values())]
        info = dict(iface_info)
        day = dict(totals_cache["dev"])
        since = {key: s[0] for key, p in snapshot for s in (ses_last(p["id"]),) if s and now - s[1] <= RECENT_S}
    for key, p in snapshot:
        down, up = rate_map[key]
        status = peer_status(p, now)[0]
        ep_ip, _ = split_endpoint(p["endpoint"])
        out.append({
            "id": p["id"], "name": p["name"], "ip": p["ip"], "allowed": p["allowed"],
            "note": p.get("note") or "", "suspended": bool(p.get("suspended")), "handshake": p["handshake"] or None,
            "client_allowed_ips": p.get("client_allowed_ips") or "",
            "q": qmap.get(key), "since": since.get(key) if status in ("online", "recent") else None, "day": day.get(key, [0, 0]),
            "status": status, "endpoint": p["endpoint"],
            "rx": p["rx"], "tx": p["tx"], "keepalive": p["keepalive"],
            "down_bps": round(down[-1]) if down else 0, "up_bps": round(up[-1]) if up else 0,
            "geo": geo_short(located(p["id"], ep_ip, moved[key])) if ep_ip else None,
        })
    out.sort(key=ip_sort_key)
    return {
        "iface": IFACE, "listen_port": info["listen_port"], "mtu": info["mtu"],
        "error": vpn_error() or info["error"], "vpn": vpn_state(), "now": now,
        "online": sum(1 for p in out if p["status"] == "online"), "total": len(out),
        "suspended": sum(1 for p in out if p["status"] == "suspended"),
        "server_key_rotated": load_settings().get("server_key_rotated"),
        "down_bps": sum(p["down_bps"] for p in out),
        "up_bps": sum(p["up_bps"] for p in out),
        "rx": sum(p["rx"] for p in out), "tx": sum(p["tx"] for p in out),
        "traffic_24h": t24, "traffic_7d": t7d, "home": home_info(), "new_countries": fresh,
        "endpoint": (load_settings().get("endpoint") or "").strip(),
        "geo_available": geo.status()["available"],
        "peers": out,
    }


# ---- stato a delta: la build viene riusata per 0,45 s (carico indipendente dal numero di schede aperte) ----
_sc_lock = threading.Lock()
_sc = {"rev": 0, "boot": secrets.randbelow(10**8), "ts": 0.0, "now": 0, "top": "", "order": [], "peers": {}, "hist": collections.deque(maxlen=12)}


def state_cached():
    """Ritorna (rev, now, top_dict, order, {id: json_str}); il numero di revisione cambia solo se i dati cambiano."""
    with _sc_lock:
        t = time.monotonic()
        if _sc["rev"] and t - _sc["ts"] < 0.45:
            return _sc["rev"], _sc["now"], _sc["top_obj"], _sc["order"], _sc["peers"]
        st = build_state()
        plist = st.pop("peers")
        now = st["now"]
        top_obj = dict(st)
        top = json.dumps({k: v for k, v in st.items() if k != "now"}, sort_keys=True)
        order = [q["id"] for q in plist]
        pm = {q["id"]: json.dumps(q, separators=(",", ":")) for q in plist}
        if _sc["rev"] == 0:
            _sc["rev"] = _sc["boot"]       # base casuale: dopo un riavvio i client ripartono dallo stato completo
        if top != _sc["top"] or order != _sc["order"] or pm != _sc["peers"]:
            _sc["rev"] += 1
            _sc["hist"].append((_sc["rev"], order, pm))
        _sc.update(ts=t, now=now, top=top, top_obj=top_obj, order=order, peers=pm)
        return _sc["rev"], now, top_obj, order, pm


def state_payload(since):
    """Corpo JSON di /api/state: stato completo, 'same' o delta rispetto alla revisione `since`."""
    rev, now, top, order, pm = state_cached()
    if since == rev:
        return json.dumps({"rev": rev, "same": True, "now": now}).encode()
    base = None
    if since:
        with _sc_lock:
            for r, o, m in _sc["hist"]:
                if r == since:
                    base = (o, m)
                    break
    if base is None:
        body = dict(top, rev=rev, full=True)
        raw = json.dumps(body)[:-1] + ',"peers":[' + ",".join(pm[i] for i in order) + "]}"
        return raw.encode()
    bo, bm = base
    upd = [pm[i] for i in order if bm.get(i) != pm[i]]
    body = dict(top, rev=rev, delta=True)
    raw = json.dumps(body)[:-1] + ',"upd":[' + ",".join(upd) + "]"
    if order != bo:
        raw += ',"order":' + json.dumps(order)
    return (raw + "}").encode()


# ---- torte della Panoramica ----
FASCE = (("Notte, 0-6", 0, 6), ("Mattina, 6-12", 6, 12), ("Pomeriggio, 12-18", 12, 18), ("Sera, 18-24", 18, 24))
GIORNI = ("Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica")
pies_cache = {}
pies_lock = threading.Lock()


def build_pies(days):
    """Traffico e tempo collegato divisi per dispositivo, direzione, momento, operatore e luogo. Nelle ultime 24 ore
    operatore e luogo si ricavano minuto per minuto dall'indirizzo di allora; per 7 e 30 giorni si sommano i totali
    giornalieri di nets.json (dalla 9.3), quindi `net_from` dice da quale giorno ci sono."""
    now = time.time()
    cut = int(now // 60) * 60 - BUCKETS * 60
    keep = {time.strftime("%Y-%m-%d", d): d.tm_wday for d in last_days(now, days)}
    with lock:
        snap = [(p["id"], p["name"], p["ip"], [tuple(b[:4]) for b in track[k]["buckets"] if b[0] > cut] if k in track and days == 1 else [],
                 [(e["t"], e["endpoint"]) for e in track[k]["events"]] if k in track and days == 1 else [],
                 {d: tuple(v) for d, v in track[k]["daily"].items() if d in keep} if k in track and days > 1 else {}) for k, p in peers.items()]
    dev, tot = [], [0, 0]
    when, orgs, where, net_from = {}, {}, {}, None
    line, there = {}, {}
    for pid, name, _ip, buckets, events, daily in snap:
        down = up = on = i = 0
        lab = None
        for t, rx, tx, secs in buckets:
            moved = lab is None
            while i < len(events) and events[i][0] < t + 60:
                i, moved = i + 1, True
            if moved:
                lab = net_labels(split_endpoint(events[i - 1][1])[0] if i else None)
            down, up, on = down + tx, up + rx, on + secs
            h = time.localtime(t).tm_hour // 6
            when[h] = when.get(h, 0) + rx + tx
            if rx + tx:
                orgs[lab[0]] = orgs.get(lab[0], 0) + rx + tx
                where[lab[1]] = where.get(lab[1], 0) + rx + tx
        for d, v in daily.items():
            down, up, on = down + v[1], up + v[0], on + v[2]
            when[keep[d]] = when.get(keep[d], 0) + v[0] + v[1]
        dev.append({"id": pid, "name": name, "down": down, "up": up, "on": int(on)})
        if days > 1:            # la curva dei 7 e 30 giorni: byte al giorno di ogni dispositivo
            line[pid] = [sum(daily[d][:2]) if d in daily else 0 for d in sorted(keep)]
            there[pid] = [int(daily[d][2]) if d in daily else 0 for d in sorted(keep)]
        tot[0] += down
        tot[1] += up
    if days > 1:
        with lock:
            have = [d for d in netdays if d in keep]
            for d in have:
                for per in netdays[d].values():
                    for src, dst in ((per[0], orgs), (per[1], where)):
                        for n, v in src.items():
                            dst[n] = dst.get(n, 0) + v
            if have and min(netdays) > min(keep):
                net_from = min(netdays)
    flow = [[sum(s[5][d][k] for s in snap if d in s[5]) for d in sorted(keep)] for k in (1, 0)]      # al giorno, di tutti: scaricati e inviati
    labels = [f[0] for f in FASCE] if days == 1 else GIORNI

    def items(d):
        return [{"name": k, "v": v} for k, v in sorted(d.items(), key=lambda kv: -kv[1]) if v]
    return {"days": days, "down": tot[0], "up": tot[1], "devices": dev, "when": [{"name": n, "v": when.get(i, 0)} for i, n in enumerate(labels)],
            "orgs": items(orgs), "places": items(where), "net_from": net_from,
            "line": {"days": sorted(keep), "dev": line, "on": there, "down": flow[0], "up": flow[1]} if days > 1 else None}


PIES_DAYS = {"1": 1, "7": 7, "30": 30}


def pies_payload(which):
    """Un periodo, oppure "all": tutti e tre insieme, cosi' nella pagina il cambio di periodo non aspetta la rete."""
    with pies_lock:
        now = time.time()
        c = pies_cache.get(which)
        if not c or not 0 <= now - c[0] < 20:
            data = {k: build_pies(n) for k, n in PIES_DAYS.items()} if which == "all" else build_pies(PIES_DAYS[which])
            c = pies_cache[which] = (now, json.dumps(data, separators=(",", ":")).encode())
        return c[1]


def series(buckets, now, step, count):
    """Aggrega i bucket da 1 minuto in `count` punti da `step` secondi (l'ultimo termina adesso)."""
    end_slot = int(now // step) * step
    slots = {}
    for b in buckets:
        s = int(b[0] // step) * step
        a = slots.setdefault(s, [0, 0, 0, 0, 0.0, 0.0])
        a[0] += b[1]; a[1] += b[2]; a[2] += b[3]; a[3] += b[4]
        a[4] = max(a[4], b[5]); a[5] = max(a[5], b[6])
    down, up, pdown, pup, online = [], [], [], [], []
    for i in range(count):
        s = end_slot - (count - 1 - i) * step
        a = slots.get(s)
        if not a or a[3] < 1:
            down.append(None); up.append(None); pdown.append(None); pup.append(None); online.append(None)
            continue
        span = max(a[3], 1.0)      # secondi realmente coperti dai campioni
        down.append(a[1] * 8 / span)
        up.append(a[0] * 8 / span)
        pdown.append(a[4]); pup.append(a[5])
        online.append(a[2] / a[3])
    return {"step": step, "end": end_slot + step, "down": down, "up": up,
            "peak_down": pdown, "peak_up": pup, "online": online}


LANE_STEP, LANE_POINTS, LANES_TTL = 300, 288, 30
lanes_cache = {"t": 0.0, "body": b""}
lanes_lock = threading.Lock()


def lanes_payload():
    """Le ultime 24 ore di ogni dispositivo (un punto ogni 5 minuti) per la Panoramica: gia' in JSON, in cache per 30 s.
    down/up in bit/s, on = percentuale di tempo collegato; None dove la dashboard non misurava."""
    with lanes_lock:                                 # un solo calcolo per volta, anche con molte schede aperte
        now = time.time()
        if lanes_cache["body"] and 0 <= now - lanes_cache["t"] < LANES_TTL:
            return lanes_cache["body"]
        day_start = int(now // 60) * 60 - BUCKETS * 60
        with lock:
            raw = [(p["id"], [tuple(b[:7]) for b in track[k]["buckets"] if b[0] > day_start] if k in track else [])
                   for k, p in peers.items()]
        out, end = {}, 0

        def whole(vals, mul=1):
            return [None if v is None else round(v * mul) for v in vals]
        for pid, buckets in raw:
            s = series(buckets, now, LANE_STEP, LANE_POINTS)
            end = s["end"]
            out[pid] = {"down": whole(s["down"]), "up": whole(s["up"]), "on": whole(s["online"], 100)}
        lanes_cache["body"] = json.dumps({"step": LANE_STEP, "end": end or int(now // LANE_STEP + 1) * LANE_STEP,
                                          "now": int(now), "peers": out}, separators=(",", ":")).encode()
        lanes_cache["t"] = now
        return lanes_cache["body"]


PEER_HEAVY = ("stats", "events", "events_total", "months", "q1", "q24", "h1", "h24", "peers", "home", "geo_status")


def peer_payload(pid, have):
    """La scheda si aggiorna ogni secondo, ma grafici e statistiche delle 24 ore cambiano molto piu' piano: si mandano
    al primo caricamento e poi ogni 10 secondi (o a un cambio di indirizzo). `have` e' la versione che il browser ha gia'."""
    with lock:
        key = next((k for k, p in peers.items() if p["id"] == pid), None)
        if key is None:
            return None
        n = len(track[key]["events"]) if key in track else 0
        cur = "%d-%d-%s" % (time.time() // 10, n, (track[key]["last_ep"] or "") if key in track else "")
    cur = hashlib.sha256(cur.encode()).hexdigest()[:12]
    data = build_peer(pid, heavy=have != cur)
    if data is None:
        return None
    data["heavy"] = cur
    return json.dumps(data, separators=(",", ":")).encode()


def build_peer(pid, heavy=True):
    now = time.time()
    with lock:
        key = next((k for k, p in peers.items() if p["id"] == pid), None)
        if key is None:
            return None
        p = dict(peers[key])
        down, up = rates(key)
        down, up = [round(v) for v in down], [round(v) for v in up]
        tr = track.get(key)
        if not heavy:
            tr_q = quality_recent(tr, now) if tr else None
            return peer_live(p, key, down, up, tr_q, now)
        buckets = list(tr["buckets"]) if tr else []
        events = list(tr["events"]) if tr else []
        hs_list = list(tr["hs"]) if tr else []
        first_seen = tr["first_seen"] if tr else now
        siblings = sorted(({"id": q["id"], "name": q["name"], "ip": q["ip"],
                            "status": peer_status(q, int(now))[0]} for q in peers.values()),
                          key=lambda s: ip_sort_key(s))
        qb = list(tr["q"]) if tr else []
        months = sorted({d[:7] for d in tr["daily"]}) if tr else []
    day_start = int(now // 60) * 60 - BUCKETS * 60
    day = [b for b in buckets if b[0] > day_start]
    tot_samples = sum(b[4] for b in day)
    stats = {
        "online_pct_24h": (100.0 * sum(b[3] for b in day) / tot_samples) if tot_samples else None,
        "down_bytes_24h": sum(b[2] for b in day), "up_bytes_24h": sum(b[1] for b in day),
        "peak_down_24h": max((b[5] for b in day), default=0), "peak_up_24h": max((b[6] for b in day), default=0),
        "handshakes_1h": sum(1 for h in hs_list if h > now - 3600),
        "handshakes_24h": sum(1 for h in hs_list if h > now - 86400),
        "endpoint_changes_24h": max(0, sum(1 for e in events if e["t"] > now - 86400)
                                    - (1 if events and events[0]["t"] > now - 86400 else 0)),
        "first_seen": int(first_seen),
        "monitored_s": int(now - first_seen),
    }
    ev = []
    for e in reversed(events[-5:]):
        eip, _ = split_endpoint(e["endpoint"])
        ev.append({"t": e["t"], "endpoint": e["endpoint"], "geo": geo_short(geo.lookup(eip)) if eip else None})

    return dict(peer_live(p, key, down, up, quality_recent(tr, now) if tr else None, now), **{
        "stats": stats, "events": ev, "events_total": len(events), "months": months,
        "q1": series_q([b for b in qb if b[0] > day_start], now, 60, 60),
        "q24": series_q([b for b in qb if b[0] > day_start], now, 600, 144),
        "h1": series(day, now, 60, 60),
        "h24": series(day, now, 600, 144),
        "peers": siblings, "home": home_info(), "geo_status": geo.status()})


def peer_live(p, key, down, up, q_recent, now):
    """La parte della scheda che cambia di continuo."""
    status, age = peer_status(p, int(now))
    ep_ip, ep_port = split_endpoint(p["endpoint"])
    return {
        "id": p["id"], "name": p["name"], "ip": p["ip"], "allowed": p["allowed"],
        "status": status, "handshake_age": age, "handshake": p["handshake"] or None,
        "endpoint": p["endpoint"], "endpoint_ip": ep_ip, "endpoint_port": ep_port,
        "rx": p["rx"], "tx": p["tx"], "keepalive": p["keepalive"],
        "down_bps": down[-1] if down else 0, "up_bps": up[-1] if up else 0,
        "public_key": key, "geo": located(p["id"], ep_ip, last_move(key)) if ep_ip else None,
        "note": p.get("note") or "", "suspended": bool(p.get("suspended")),
        "client_allowed_ips": p.get("client_allowed_ips") or "", "q_recent": q_recent,
        "quality": dict(quality_info, probe=load_settings().get("quality_probe", True), paused=(not p.get("suspended")) and not (status == "online" and p["handshake"] and now - p["handshake"] <= PROBE_FRESH_S)),
        "live": {"step": INTERVAL, "end": int(now), "down": down, "up": up},
        "now": int(now),
    }


PRESENCE_DAYS = 182


def build_presence(pid):
    """Secondi collegato per ciascun giorno delle ultime 26 settimane: [[giorno, secondi o null], ...]. null = la
    dashboard non misurava ancora quel dispositivo."""
    now = time.time()
    with lock:
        key = next((k for k, p in peers.items() if p["id"] == pid), None)
        if key is None:
            return None
        tr = track.get(key)
        daily = {d: v[2] for d, v in tr["daily"].items()} if tr else {}
    first = min(daily) if daily else None
    days = []
    for day in reversed(last_days(now, PRESENCE_DAYS)):
        d = time.strftime("%Y-%m-%d", day)
        days.append([d, None if first is None or d < first else int(daily.get(d, 0))])
    lt = time.localtime(now)
    return {"id": pid, "days": days, "today_s": lt.tm_hour * 3600 + lt.tm_min * 60 + lt.tm_sec}


def series_if(buckets, now, step, count):
    end_slot = int(now // step) * step
    slots = {}
    for b in buckets:
        s = int(b[0] // step) * step
        a = slots.setdefault(s, [0, 0, 0, 0, 0.0, 0.0])
        a[0] += b[1]; a[1] += b[2]; a[2] += b[7]
        a[3] += b[5] + b[6]
        a[4] = max(a[4], b[8]); a[5] = max(a[5], b[9])
    inn, out, pin, pout = [], [], [], []
    for i in range(count):
        a = slots.get(end_slot - (count - 1 - i) * step)
        if not a or a[2] < 1:
            inn.append(None); out.append(None); pin.append(None); pout.append(None)
            continue
        span = max(a[2], 1.0)
        inn.append(a[0] * 8 / span); out.append(a[1] * 8 / span)
        pin.append(a[4]); pout.append(a[5])
    return {"step": step, "end": end_slot + step, "in": inn, "out": out, "peak_in": pin, "peak_out": pout}


def build_server():
    now = time.time()
    day_start = int(now // 60) * 60 - BUCKETS * 60
    result = []
    with lock:
        for name, st in ifs.items():
            h = list(st["hist"])
            lin, lout = [], []
            for (t1, rx1, tx1), (t2, rx2, tx2) in zip(h, h[1:]):
                dt = max(t2 - t1, 0.001)
                lin.append(max(rx2 - rx1, 0) * 8 / dt)
                lout.append(max(tx2 - tx1, 0) * 8 / dt)
            lin, lout = lin[-POINTS:], lout[-POINTS:]
            day = [b for b in st["buckets"] if b[0] > day_start]
            cur = st.get("cur") or {}
            result.append({
                "name": name, "role": st["role"], "state": cur.get("state"), "mtu": cur.get("mtu"),
                "counters": {k: cur.get(k) for k in IF_FIELDS},
                "in_bps": lin[-1] if lin else 0, "out_bps": lout[-1] if lout else 0,
                "live": {"step": INTERVAL, "end": int(now), "in": lin, "out": lout},
                "h1": series_if(day, now, 60, 60),
                "h24": series_if(day, now, 600, 144),
                "day": {
                    "in_bytes": sum(b[1] for b in day), "out_bytes": sum(b[2] for b in day),
                    "in_packets": sum(b[3] for b in day), "out_packets": sum(b[4] for b in day),
                    "errors": sum(b[5] for b in day), "dropped": sum(b[6] for b in day),
                    "peak_in": max((b[8] for b in day), default=0), "peak_out": max((b[9] for b in day), default=0),
                },
            })
        top = []
        for key, p in peers.items():
            tr = track.get(key)
            day_b = [b for b in tr["buckets"] if b[0] > day_start] if tr else []
            dwn, up = rates(key)
            top.append({"id": p["id"], "name": p["name"], "ip": p["ip"],
                        "status": peer_status(p, int(now))[0],
                        "down_bytes": sum(b[2] for b in day_b), "up_bytes": sum(b[1] for b in day_b),
                        "down_bps": dwn[-1] if dwn else 0, "up_bps": up[-1] if up else 0})
        info = dict(iface_info)
    top.sort(key=lambda t: t["down_bytes"] + t["up_bytes"], reverse=True)
    result.sort(key=lambda i: 0 if i["role"] == "tunnel" else 1)
    try:
        with open("/proc/uptime") as f:
            uptime = float(f.read().split()[0])
        with open("/proc/loadavg") as f:
            load = [float(x) for x in f.read().split()[:3]]
    except (OSError, ValueError):
        uptime, load = None, None
    try:
        server_key = server_pubkey()
    except (OSError, subprocess.SubprocessError):
        server_key = None
    return {
        "iface": IFACE, "listen_port": info["listen_port"], "mtu": info["mtu"], "error": vpn_error() or info["error"],
        "vpn": vpn_state(), "public_key": server_key, "server_key_rotated": load_settings().get("server_key_rotated"),
        "ifaces": result, "top": top, "uptime": uptime, "load": load,
        "monitored_s": int(now - START), "online": sum(1 for t in top if t["status"] == "online"),
        "suspended": sum(1 for t in top if t["status"] == "suspended"),
        "total": len(top), "now": int(now),
    }


# --------------------------------------------------------------------------
# 9.3: come sta la macchina del server VPN (gli anelli di Panoramica e Statistiche)
# --------------------------------------------------------------------------
PROC = os.environ.get("WGDASH_PROC", "/proc")               # cambia solo nelle prove
SYS_FILE = os.path.join(STATE_DIR, "system.json")
TEMP_OLD_S = 420            # Checkmk misura una volta al minuto: oltre 7 minuti la temperatura non e' piu' quella di adesso
TEMP_EVERY = min(15.0, float(os.environ.get("WGDASH_CHECKMK_EVERY", "60")))     # secondi tra due domande all'helper (cambia solo nei test)
sysd = {"cpu": collections.deque(maxlen=5), "last": None, "now": {}, "min": collections.deque(maxlen=BUCKETS)}
sys_lock = threading.Lock()
temp_box = {"v": {"state": "off"}}  # ultima risposta dell'helper su Checkmk (senza il segreto)
temp_now = threading.Event()        # impostazioni appena cambiate: si rilegge subito


def read_cpu():
    """(tempo di lavoro, tempo totale) della CPU da quando la macchina e' accesa."""
    with open(PROC + "/stat") as f:
        v = [int(x) for x in f.readline().split()[1:9]]     # user nice system idle iowait irq softirq steal
    return sum(v) - v[3] - v[4], sum(v)


def read_mem():
    d = {}
    with open(PROC + "/meminfo") as f:
        for line in f:
            k, _, v = line.partition(":")
            if k in ("MemTotal", "MemAvailable"):
                d[k] = int(v.split()[0]) * 1024
    return d["MemTotal"] - d["MemAvailable"], d["MemTotal"]


def read_disk():
    """Il disco piu' pieno tra quello di sistema e quello dove la dashboard salva i dati (di solito e' lo stesso)."""
    best = None
    for path in ("/", STATE_DIR):
        try:
            v = os.statvfs(path)
        except OSError:
            continue
        used, avail = (v.f_blocks - v.f_bfree) * v.f_frsize, v.f_bavail * v.f_frsize
        if used + avail and (best is None or used / (used + avail) > best[0] / best[1]):
            best = (used, used + avail)                     # come `df`: lo spazio riservato a root non si conta
    return best


def temp_read():
    """(gradi, soglia, nome del nodo) se Checkmk ha una misura recente, altrimenti None."""
    t = temp_box["v"].get("reading") or {}
    if type(t.get("c")) not in (int, float) or time.time() - t.get("t", 0) > TEMP_OLD_S:
        return None
    return t["c"], t.get("max") or 100, t.get("node") or ""


def sample_sys():
    """Un campione al secondo; ogni minuto resta una riga di storico [minuto, cpu media, cpu massima, memoria, disco, temperatura]."""
    now = time.time()
    busy, total = read_cpu()
    last, sysd["last"] = sysd["last"], (busy, total)
    if last is None or total <= last[1]:
        return
    cpu = min(100.0, max(0.0, 100.0 * (busy - last[0]) / (total - last[1])))
    mem, disk, temp = read_mem(), read_disk(), temp_read()
    with sys_lock:
        sysd["cpu"].append(cpu)
        sysd["now"] = {"cpu": sum(sysd["cpu"]) / len(sysd["cpu"]), "mem": mem, "disk": disk}
        minute = int(now // 60) * 60
        m = sysd["min"]
        if not m or m[-1][0] != minute:
            m.append([minute, 0.0, 0.0, 0.0, 0.0, None, 0])
        b = m[-1]
        b[6] += 1                                           # quanti campioni ha gia' la riga
        b[1] += (cpu - b[1]) / b[6]
        b[2] = max(b[2], cpu)
        b[3] = 100.0 * mem[0] / mem[1]
        b[4] = 100.0 * disk[0] / disk[1] if disk else 0.0
        b[5] = temp[0] if temp else b[5]


def sys_save():
    with sys_lock:
        rows = [[b[0]] + [None if v is None else round(v, 1) for v in b[1:6]] + [b[6]] for b in sysd["min"]]
    try:
        write_safe(SYS_FILE, json.dumps({"v": 1, "min": rows}, separators=(",", ":")))
    except OSError:
        pass


def sys_load():
    try:
        with open(SYS_FILE, encoding="utf-8") as f:
            rows = json.load(f)["min"]
        cut = time.time() - BUCKETS * 60
        with sys_lock:
            sysd["min"].extend(list(b) for b in rows if isinstance(b, list) and len(b) == 7 and cut < b[0] <= time.time()
                               and all(type(v) in (int, float) for v in b[:5]) and type(b[6]) is int and b[6] > 0 and (b[5] is None or type(b[5]) in (int, float)))
    except (OSError, ValueError, KeyError, TypeError, RecursionError):
        pass


def temp_reader():
    """Chiede all'helper l'ultima temperatura letta da Checkmk (la password dell'utente di Checkmk resta all'helper)."""
    while True:
        try:
            res = helper_call({"op": "checkmk_state", "actor": "-"})
            if res.get("ok") and isinstance(res.get("result"), dict):
                temp_box["v"] = res["result"]
        except (OSError, ValueError):
            pass
        temp_now.wait(TEMP_EVERY)
        temp_now.clear()


def build_system(hist=False):
    now = time.time()
    with sys_lock:
        cur = dict(sysd["now"])
        rows = [list(b) for b in sysd["min"]] if hist else []
    out = {"now": int(now), "cores": os.cpu_count() or 1, "cpu": None, "mem": None, "disk": None}
    if cur:
        out["cpu"] = round(cur["cpu"], 1)
        out["mem"] = {"used": cur["mem"][0], "total": cur["mem"][1]}
        out["disk"] = {"used": cur["disk"][0], "total": cur["disk"][1]} if cur["disk"] else None
    try:
        with open(PROC + "/loadavg") as f:
            out["load"] = [float(x) for x in f.read().split()[:3]]
        with open(PROC + "/uptime") as f:
            out["uptime"] = float(f.read().split()[0])
    except (OSError, ValueError):
        out["load"], out["uptime"] = None, None
    t = temp_read()
    out["temp"] = {"state": temp_box["v"].get("state", "off"), "error": temp_box["v"].get("error") or ""}
    if t:
        out["temp"].update(c=t[0], max=t[1], node=t[2])
    if hist:            # un punto ogni 10 minuti, 24 ore
        step, end, slots = 600, int(now // 600) * 600, {}
        for b in rows:
            slots.setdefault(int(b[0] // step) * step, []).append(b)
        h = {"step": step, "end": end + step, "cpu": [], "mem": [], "disk": [], "temp": []}
        for i in range(144):
            g = slots.get(end - (143 - i) * step, [])
            for k, col in (("cpu", 1), ("mem", 3), ("disk", 4), ("temp", 5)):
                v = [b[col] for b in g if b[col] is not None]
                h[k].append(round(sum(v) / len(v), 1) if v else None)
        out["hist"] = h
    return out


# --------------------------------------------------------------------------
# 9.3: prova di velocita' dentro la VPN
# --------------------------------------------------------------------------
# Misura il tunnel tra un dispositivo e questo server: i dati sono byte a caso (non si comprimono), fatti e buttati via qui.
# Una prova per volta, solo da un dispositivo collegato alla VPN, con un tetto ai byte deciso dal server.
SPEED_FILE = os.path.join(STATE_DIR, "speed.json")
SPEED_KEEP = 60                                 # prove conservate per dispositivo
SPEED_MODES = {"leggera": {"down": 20 << 20, "up": 10 << 20, "secs": 4}, "completa": {"down": 200 << 20, "up": 100 << 20, "secs": 10}}
SPEED_LIFE = 60                                 # durata massima di una prova
SPEED_IDLE = 12                                 # secondi di silenzio dopo i quali una prova abbandonata lascia il posto
SPEED_PAUSE = 5                                 # secondi tra una prova e l'altra dello stesso dispositivo
SPEED_POST = 1 << 20                            # invio piu' grande accettato in una volta
SPEED_CHUNK = 128 << 10
speed_lock = threading.Lock()
speed_run = {}                                  # la prova in corso, vuoto = nessuna
speed_tests = {}                                # id del dispositivo -> elenco di prove, la piu' recente in fondo
speed_last = {}                                 # id del dispositivo -> quando ha finito l'ultima prova
speed_noise = memoryview(os.urandom(4 << 20))   # riserva di byte a caso: farne di nuovi a ogni invio occuperebbe la CPU che serve al tunnel


def speed_good(r):
    return (isinstance(r, dict) and type(r.get("t")) is int and r.get("mode") in SPEED_MODES and isinstance(r.get("net"), str)
            and all(type(r.get(k)) in (int, float) and math.isfinite(r[k]) and r[k] >= 0 for k in ("down", "up", "ping", "jitter", "used")))


def speed_load():
    try:
        with open(SPEED_FILE, encoding="utf-8") as f:
            data = json.load(f)
        with speed_lock:
            for pid, rows in data["peers"].items():
                rows = [r for r in rows if speed_good(r)][-SPEED_KEEP:]
                if rows:
                    speed_tests[pid] = rows
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        pass


def speed_save():
    """Va chiamata con `speed_lock` preso."""
    try:
        write_safe(SPEED_FILE, json.dumps({"v": 1, "peers": speed_tests}, separators=(",", ":")))
    except OSError:
        pass


def speed_move(ids):
    """{id vecchio: id nuovo}, oppure None come nuovo per un dispositivo tolto."""
    with speed_lock:
        hit = False
        for old, new in ids.items():
            rows = speed_tests.pop(old, None)
            hit = hit or bool(rows)
            if rows and new:
                speed_tests[new] = rows
        if hit:
            speed_save()


def speed_of(pid):
    with speed_lock:
        return [dict(r) for r in speed_tests.get(pid, [])]


def speed_busy(now):
    """La prova in corso, se non e' stata abbandonata. Va chiamata con `speed_lock` preso."""
    if speed_run and (now > speed_run["until"] or now > speed_run["seen"] + SPEED_IDLE):
        speed_run.clear()
    return speed_run


def speed_alive(key):
    """Passano dati: la prova e' viva anche se una richiesta dura molti secondi su una linea lenta."""
    with speed_lock:
        if speed_run.get("key") == key:
            speed_run["seen"] = time.time()


def speed_rate(got):
    """Velocita' in bit/s da [(quando, byte), ...]. Il primo quinto non conta: la connessione sta ancora prendendo velocita'."""
    if len(got) < 2:
        return 0.0
    start, end = got[0][0], got[-1][0]
    cut = start + (end - start) * .2
    return sum(n for t, n in got if t > cut) * 8 / max(end - cut, .002)


def device_at(ip):
    """Il dispositivo che sta parlando, riconosciuto dall'indirizzo VPN: lo garantisce WireGuard."""
    with lock:
        return next((dict(p) for p in peers.values() if p["ip"] == ip and not p.get("suspended")), None)


# --------------------------------------------------------------------------
# 9.3: applicazioni e siti piu' usati, mandati da sondanet
# --------------------------------------------------------------------------
USO_FILE = os.path.join(STATE_DIR, "uso.json")
USO_MAX = 256 << 10
USO_LATE_S, USO_GONE_S = 3600, 48 * 3600        # dopo un'ora si scrive che i dati sono vecchi, dopo due giorni non si mostrano piu'
uso = {"t": 0, "gen": 0, "d": {}}               # d: id del dispositivo -> {"1": periodo, "7": periodo}
uso_lock = threading.Lock()


def uso_num(v):
    return type(v) is int and 0 <= v < 1 << 60


def uso_period(p):
    """Controlla e ripulisce un periodo di un dispositivo; ValueError se non rispetta il formato."""
    if not isinstance(p, dict) or not uso_num(p.get("giu")) or not uso_num(p.get("su")):
        raise ValueError("totali")
    out = {"giu": p["giu"], "su": p["su"]}
    inet = p.get("inet", [p["giu"], p["su"]])
    if not isinstance(inet, list) or len(inet) != 2 or not all(uso_num(x) for x in inet):
        raise ValueError("inet")
    out["inet"] = inet
    for k in ("app", "siti"):
        rows = p.get(k, [])
        if not isinstance(rows, list) or len(rows) > 10:
            raise ValueError(k)
        out[k] = []
        for r in rows:
            if not isinstance(r, list) or len(r) != 3 or not isinstance(r[0], str) or not uso_num(r[1]) or not uso_num(r[2]):
                raise ValueError(k)
            # i nomi arrivano dal traffico di rete: li puo' scegliere chiunque, quindi via i caratteri invisibili
            name = "".join(c for c in r[0] if c.isprintable()).strip()[:80]
            if name:
                out[k].append([name, r[1], r[2]])
    return out


def uso_parse(body):
    """{id del dispositivo: {"1": periodo, "7": periodo}} dal messaggio di sondanet. Indirizzi che non sono nella VPN: ignorati."""
    now = time.time()
    if body.get("v") != 1 or type(body.get("generato")) is not int or not now - USO_GONE_S < body["generato"] < now + 600:
        raise ValueError("generato")
    devs = body.get("dispositivi")
    if not isinstance(devs, dict) or len(devs) > 100:
        raise ValueError("dispositivi")
    ids = {v.get("ip"): peer_id(k) for k, v in load_names().items() if isinstance(v, dict) and v.get("ip")}
    out = {}
    for ip, per in devs.items():
        if not isinstance(per, dict) or not set(per) <= {"1", "7"}:
            raise ValueError("periodi")
        clean = {k: uso_period(p) for k, p in per.items()}
        if ip in ids:
            out[ids[ip]] = clean
    return out


def uso_save():
    """Va chiamata con `uso_lock` preso."""
    try:
        write_safe(USO_FILE, json.dumps(dict(uso, v=1), separators=(",", ":"), ensure_ascii=False))
    except OSError:
        pass


def uso_load():
    try:
        with open(USO_FILE, encoding="utf-8") as f:
            raw = json.load(f)
        d = {pid: {k: uso_period(p) for k, p in per.items() if k in ("1", "7")} for pid, per in raw["d"].items()}
        with uso_lock:
            uso.update(t=int(raw["t"]), gen=int(raw["gen"]), d=d)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        pass


def uso_move(ids):
    with uso_lock:
        hit = False
        for old, new in ids.items():
            v = uso["d"].pop(old, None)
            hit = hit or v is not None
            if v is not None and new:
                uso["d"][new] = v
        if hit:
            uso_save()


def build_uso(pid):
    if key_for_id(pid) is None:
        return None
    now = time.time()
    with uso_lock:
        gen, data = uso["gen"], uso["d"].get(pid)
    linked = readtoken_load() is not None
    if not gen or now - gen > USO_GONE_S:
        return {"id": pid, "state": "none", "token": linked}
    return {"id": pid, "state": "late" if now - gen > USO_LATE_S else "ok", "token": linked, "age": max(0, int(now - gen)), "per": data or {}}


# --------------------------------------------------------------------------
# Monitor di qualità: ping attraverso il tunnel
# --------------------------------------------------------------------------
PING_RE = re.compile(r"(\d+) packets transmitted, (\d+) (?:packets )?received")
RTT_RE = re.compile(r"= ([\d.]+)/([\d.]+)/([\d.]+)/([\d.]+) ms")


def ping_once(target):
    key, ip = target
    try:
        ipaddress.ip_address(ip)
    except ValueError:
        return key, None
    try:
        r = subprocess.run([PING, "-n", "-q", "-c", "3", "-i", "0.3", "-W", "1", ip],
                           capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return key, None
    m = PING_RE.search(r.stdout)
    if not m:
        err = (r.stderr.strip().splitlines() or ["ping non riuscito"])[-1][:120]
        return key, {"error": err}
    sent, recv = int(m.group(1)), int(m.group(2))
    rt = RTT_RE.search(r.stdout)
    res = {"sent": sent, "recv": recv}
    if rt and recv:
        res.update(min=float(rt.group(1)), avg=float(rt.group(2)), max=float(rt.group(3)), mdev=float(rt.group(4)))
    return key, res


def record_quality(key, res, now):
    with lock:
        tr = track.get(key)
        if tr is None:
            return
        minute = int(now // 60) * 60
        if not tr["q"] or tr["q"][-1][0] != minute:
            # [minuto, inviati, ricevuti, somma_rtt_ms, rtt_min, rtt_max, somma_jitter_ms]
            tr["q"].append([minute, 0, 0, 0.0, 9e9, 0.0, 0.0])
        b = tr["q"][-1]
        b[1] += res["sent"]
        b[2] += res["recv"]
        if res["recv"] and "avg" in res:
            b[3] += res["avg"] * res["recv"]
            b[4] = min(b[4], res["min"])
            b[5] = max(b[5], res["max"])
            b[6] += res["mdev"] * res["recv"]


PROBE_FRESH_S = 150     # un tunnel vivo rinnova l'handshake ogni ~2 min: oltre, il peer non risponde più
probe_paused = {}       # chiave peer -> handshake al momento dello stop (si riprende quando cambia)


def prober():
    while True:
        st = load_settings()
        interval = st.get("quality_interval") if st.get("quality_interval") in (15, 30, 60, 120) else 30
        quality_info["enabled"] = bool(st.get("quality_probe", True))
        targets = []
        if quality_info["enabled"] and PING:
            now = time.time()
            with lock:
                targets = []
                for k, p in peers.items():
                    hs = p["handshake"]
                    if probe_paused.get(k) is not None and probe_paused[k] != hs:
                        probe_paused.pop(k, None)            # nuovo handshake: il dispositivo è tornato
                    if (p["ip"] and not p.get("suspended") and k not in probe_paused
                            and peer_status(p, int(now))[0] == "online" and hs and now - hs <= PROBE_FRESH_S):
                        targets.append((k, p["ip"]))
                for k in [k for k in probe_paused if k not in peers]:
                    probe_paused.pop(k, None)
            if targets:
                try:
                    with ThreadPoolExecutor(max_workers=8) as ex:
                        results = list(ex.map(ping_once, targets))
                except Exception:  # noqa: BLE001
                    results = []
                errors = []
                for key, res in results:
                    if res is None:
                        continue
                    if "error" in res:
                        errors.append(res["error"])
                    else:
                        # nessuna risposta = perdita reale (un dispositivo in stand-by o che scarta i ping): si registra.
                        # Il monitor si ferma da solo solo quando l'handshake non e' piu' recente (vedi PROBE_FRESH_S).
                        record_quality(key, res, time.time())
                quality_info["error"] = errors[0] if errors and len(errors) == len(results) else None
                quality_info["last"] = int(time.time())
        time.sleep(interval if targets else 5)


# --------------------------------------------------------------------------
# Traffico mensile e mappa
# --------------------------------------------------------------------------
MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def month_days(month):
    y, m = int(month[:4]), int(month[5:])
    nxt = (y + (m // 12), m % 12 + 1)
    t = time.mktime((y, m, 1, 12, 0, 0, 0, 0, -1))
    end = time.mktime((nxt[0], nxt[1], 1, 12, 0, 0, 0, 0, -1))
    days = []
    while t < end:
        days.append(time.strftime("%Y-%m-%d", time.localtime(t)))
        t += 86400
    return days


def build_traffic(month, pid=None):
    if not isinstance(month, str) or not MONTH_RE.fullmatch(month):
        month = time.strftime("%Y-%m")
    days = month_days(month)
    with lock:
        months = sorted({d[:7] for tr in track.values() for d in tr["daily"]} | {time.strftime("%Y-%m")})
        items = []
        for key, p in peers.items():
            if pid and p["id"] != pid:
                continue
            tr = track.get(key)
            daily = tr["daily"] if tr else {}
            rows = []
            for d in days:
                v = daily.get(d, [0, 0, 0.0])
                rows.append({"date": d, "down": v[1], "up": v[0], "online_s": int(v[2])})
            items.append({"id": p["id"], "name": p["name"], "ip": p["ip"], "suspended": bool(p.get("suspended")),
                          "days": rows, "down": sum(r["down"] for r in rows), "up": sum(r["up"] for r in rows),
                          "online_s": sum(r["online_s"] for r in rows)})
    items.sort(key=lambda i: ip_sort_key(i))
    return {"month": month, "months": months, "devices": items,
            "down": sum(i["down"] for i in items), "up": sum(i["up"] for i in items)}


def traffic_csv(month, pid=None, en=False):
    data = build_traffic(month, pid)
    tr = (lambda c: english.columns.get(c, c)) if en else (lambda c: c)
    out = io.StringIO()
    out.write("\ufeff")          # BOM: Excel riconosce l'UTF-8
    w = csv.writer(out, delimiter=";", lineterminator="\r\n")
    _w = w.writerow

    def wr(row):
        _w([csv_safe(c) for c in row])
    wr([tr(c) for c in ("data", "dispositivo", "ip", "byte_scaricati", "byte_inviati", "byte_totali", "minuti_online")])
    for dev in data["devices"]:
        for r in dev["days"]:
            if r["down"] or r["up"] or r["online_s"]:
                wr([r["date"], dev["name"], dev["ip"], r["down"], r["up"], r["down"] + r["up"],
                            round(r["online_s"] / 60)])
        wr([data["month"] + (" TOTAL" if en else " TOTALE"), dev["name"], dev["ip"], dev["down"], dev["up"],
                    dev["down"] + dev["up"], round(dev["online_s"] / 60)])
    name = "all" if en else "tutti"
    if pid and data["devices"]:
        name = re.sub(r"[^A-Za-z0-9._-]+", "_", data["devices"][0]["name"]).strip("_") or tr("dispositivo")
    return "wgdash-%s-%s-%s.csv" % ("traffic" if en else "traffico", data["month"], name), out.getvalue().encode("utf-8")


def build_map():
    now = int(time.time())
    current, countries, points = [], {}, {}
    with lock:
        snap = []
        for key, p in peers.items():
            tr = track.get(key)
            snap.append((p, dict(tr["cc"]) if tr else {}, list(tr["events"]) if tr else [], last_move(key)))
    for p, cc, events, moved in snap:
        status, age = peer_status(p, now)
        ep_ip, _ = split_endpoint(p["endpoint"])
        if ep_ip and not p.get("suspended"):
            g = located(p["id"], ep_ip, moved)
            current.append({"id": p["id"], "name": p["name"], "ip": p["ip"], "status": status, "handshake_age": age,
                            "endpoint": p["endpoint"], "geo": g})
        for code, v in cc.items():
            c = countries.setdefault(code, {"cc": code, "country": v.get("country"), "seconds": 0.0, "last": 0, "devices": []})
            c["seconds"] += v.get("seconds", 0)
            c["last"] = max(c["last"], int(v.get("last", 0)))
            c["devices"].append({"name": p["name"], "seconds": int(v.get("seconds", 0)), "last": int(v.get("last", 0))})
        for e in events:
            eip, _ = split_endpoint(e["endpoint"])
            g = geo.lookup(eip) if eip else None
            if not g or g["lat"] is None:
                continue
            k = (p["id"], round(g["lat"], 1), round(g["lon"], 1))
            pt = points.get(k)
            if pt is None or e["t"] > pt["t"]:
                points[k] = {"name": p["name"], "lat": g["lat"], "lon": g["lon"], "city": g["city"],
                             "country": g["country"], "cc": g["cc"], "t": e["t"]}
    clist = sorted(countries.values(), key=lambda c: c["seconds"], reverse=True)
    for c in clist:
        c["seconds"] = int(c["seconds"])
        c["devices"].sort(key=lambda d: d["seconds"], reverse=True)
    return {"now": now, "current": current, "countries": clist, "points": list(points.values()),
            "home": home_info(), "geo_status": geo.status()}


def build_endpoints(pid):
    with lock:
        key = next((k for k, p in peers.items() if p["id"] == pid), None)
        if key is None:
            return None
        name = peers[key]["name"]
        events = list(track[key]["events"]) if key in track else []
    out = []
    for e in reversed(events):
        eip, _ = split_endpoint(e["endpoint"])
        g = geo.lookup(eip) if eip else None
        out.append({"t": e["t"], "endpoint": e["endpoint"], "geo": geo_short(g) if g else None,
                    "asn": g.get("asn") if g else None})
    return {"id": pid, "name": name, "total": len(out), "keep": EVENTS_KEEP, "events": out}


def migrate_key(old, new):
    """Dopo la rotazione della chiave di un dispositivo lo storico passa alla nuova chiave."""
    with lock:
        for d in (track, history):
            if old in d:
                d[new] = d.pop(old)
        peers.pop(old, None)
        missing.pop(old, None)
        with pos_lock:
            if peer_id(old) in positions:
                positions[peer_id(new)] = positions.pop(peer_id(old))
                pos_save()
        for per in netdays.values():
            if peer_id(old) in per:
                per[peer_id(new)] = per.pop(peer_id(old))
        ses_move({peer_id(old): peer_id(new)})
        tr = track.get(new)
        if tr:
            tr["last_rx"] = tr["last_tx"] = tr["last_t"] = None
    speed_move({peer_id(old): peer_id(new)})
    uso_move({peer_id(old): peer_id(new)})


# --------------------------------------------------------------------------
# Autenticazione
# --------------------------------------------------------------------------
sessions = {}               # sha256(token) -> {"user", "exp"}
sess_lock = threading.Lock()
fails = {}                  # ip -> [numero_fallimenti, inizio_finestra, bloccato_fino_a]
MAX_FAILS = int(os.environ.get("WGDASH_MAX_FAILS", "5"))     # tentativi errati prima del blocco (per IP)
FAIL_WINDOW = 900
LOCK_SECONDS = 900


def load_users():
    try:
        with open(USERS_FILE, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def hash_password(password, n=2 ** 14, r=8, p=1):
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, dklen=32, maxmem=128 * 1024 * 1024)
    return "scrypt$%d$%d$%d$%s$%s" % (n, r, p, base64.b64encode(salt).decode(), base64.b64encode(dk).decode())


_DUMMY = None
_scrypt_gate = threading.BoundedSemaphore(3)     # scrypt usa ~16 MB e molta CPU: al massimo 3 calcoli insieme


class Busy(Exception):
    """Troppe verifiche password in corso."""


def verify_password(password, stored):
    if not _scrypt_gate.acquire(timeout=10):
        raise Busy()
    try:
        return _verify_password(password, stored)
    finally:
        _scrypt_gate.release()


def _verify_password(password, stored):
    try:
        scheme, n, r, p, salt, dk = stored.split("$")
        if scheme != "scrypt":
            return False
        salt, dk = base64.b64decode(salt), base64.b64decode(dk)
        calc = hashlib.scrypt(password.encode(), salt=salt, n=int(n), r=int(r), p=int(p),
                              dklen=len(dk), maxmem=128 * 1024 * 1024)
        return hmac.compare_digest(calc, dk)
    except (ValueError, TypeError):
        return False


LDAP_FILE = os.environ.get("WGDASH_LDAP", "/etc/wgdash/ldap.json")
LDAP_SESSION_HOURS = min(SESSION_HOURS, 4.0)       # le sessioni LDAP durano di meno: l'appartenenza al gruppo viene riletta spesso
_ldap_cache = {"mtime": None, "size": None, "enabled": False, "emergency": ""}
_ldap_cache_lock = threading.Lock()


def ldap_state():
    """(attivo, utente_di_emergenza) letti da ldap.json (root:wgdash 0640). File assente = spento.
    Se il file esiste ma è illeggibile o rotto si resta in modalità LDAP (la più restrittiva): niente utenti locali tranne l'emergenza."""
    try:
        st = os.stat(LDAP_FILE)
    except FileNotFoundError:
        return False, ""
    except OSError:
        return True, ""
    with _ldap_cache_lock:
        if _ldap_cache["mtime"] == st.st_mtime_ns and _ldap_cache["size"] == st.st_size:
            return _ldap_cache["enabled"], _ldap_cache["emergency"]
        try:
            with open(LDAP_FILE, encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict):
                raise ValueError("formato")
            enabled = data.get("enabled") is True
            emerg = data.get("emergency_user") if isinstance(data.get("emergency_user"), str) else ""
        except (OSError, ValueError, RecursionError):
            return True, ""
        _ldap_cache.update(mtime=st.st_mtime_ns, size=st.st_size, enabled=enabled, emergency=emerg)
        return enabled, emerg


class LoginProblem(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


def ldap_check(username, password):
    """Login LDAP tramite l'helper. Restituisce il nome canonico oppure None; solleva LoginProblem se la directory non è utilizzabile."""
    try:
        res = helper_call({"op": "ldap_login", "actor": "-", "name": username, "password": password})
    except (OSError, ValueError):
        raise LoginProblem(503, "Helper non raggiungibile: controlla systemctl status wgdash-helper.")
    r = res.get("result") if res.get("ok") else None
    if not isinstance(r, dict):
        raise LoginProblem(503, "Accesso LDAP non disponibile. Usa l'utente locale di emergenza.")
    if r.get("valid") is True and isinstance(r.get("user"), str):
        return r["user"]
    why = r.get("reason")
    if why in ("unreachable", "config"):
        raise LoginProblem(503, "Directory LDAP non raggiungibile o non configurata bene. Usa l'utente locale di emergenza.")
    if why == "locked":
        raise LoginProblem(429, "Troppi tentativi per questo utente. Riprova tra qualche minuto.")
    if why == "busy":
        raise LoginProblem(503, "Server occupato, riprova tra qualche secondo.")
    return None


def check_login(username, password, src=None):
    """Restituisce {"user", "src"} se le credenziali sono valide, altrimenti None.
    Con LDAP spento valgono gli utenti locali. Con LDAP attivo: il solo utente locale di emergenza (src "local") oppure
    la directory LDAP (src "ldap"). Se `src` è indicato (conferma password di una sessione già aperta) si verifica solo quella sorgente."""
    enabled, emerg = ldap_state()
    if not enabled:
        return {"user": username, "src": "local"} if (src in (None, "local") and check_local(username, password)) else None
    is_emerg = isinstance(username, str) and bool(emerg) and username.lower() == emerg.lower()
    if is_emerg and src in (None, "local"):
        return {"user": emerg, "src": "local"} if check_local(emerg, password) else None
    if is_emerg or src == "local" or not isinstance(username, str):
        check_local(None, password)                        # stesso costo: niente indizi su chi esiste
        return None
    name = ldap_check(username, password)
    return {"user": name, "src": "ldap"} if name else None


def check_local(username, password):
    """True/False. Esegue sempre un calcolo scrypt, così i tempi non rivelano se l'utente esiste."""
    global _DUMMY
    users = load_users()
    stored = users.get(username) if isinstance(username, str) else None
    if not isinstance(stored, str):
        if _DUMMY is None:
            _DUMMY = hash_password("dummy-password-non-valida")
        verify_password(password, _DUMMY)          # stesso costo di un utente reale
        return False
    return verify_password(password, stored)


_idle_cache = {"mtime": None, "size": None, "sec": IDLE_DEFAULT * IDLE_UNIT}
_idle_tl = threading.local()


def idle_seconds():
    """Secondi di inattivita' dopo i quali la sessione si chiude (impostazione della GUI, riletta quando il file cambia)."""
    try:
        st = os.stat(SETTINGS_FILE)
        key = (st.st_mtime_ns, st.st_size)
    except OSError:
        key = (None, None)
    if _idle_cache["mtime"] != key[0] or _idle_cache["size"] != key[1]:
        _idle_cache.update(mtime=key[0], size=key[1], sec=load_settings()["idle_minutes"] * IDLE_UNIT)
    return _idle_cache["sec"]


def idle_info(s):
    total = idle_seconds()
    return {"idle_total": total, "idle_left": max(0.0, round(s["act"] + total - time.time(), 1))}


def new_session(user, src="local"):
    token = secrets.token_urlsafe(32)
    hours = LDAP_SESSION_HOURS if src == "ldap" else SESSION_HOURS
    with sess_lock:
        now = time.time()
        for k in [k for k, v in sessions.items() if v["exp"] < now]:
            sessions.pop(k, None)
        sessions[hashlib.sha256(token.encode()).hexdigest()] = {"user": user, "src": src, "exp": now + hours * 3600, "act": now}
    return token


def get_session(token, touch=True):
    """Sessione valida o None. touch=False: la richiesta e' un aggiornamento automatico della pagina e NON conta come uso
    (l'inattivita' si misura solo sulle azioni dell'utente)."""
    if not token:
        return None
    h = hashlib.sha256(token.encode()).hexdigest()
    with sess_lock:
        s = sessions.get(h)
        now = time.time()
        if s and s["exp"] >= now and now - s["act"] > idle_seconds():
            _idle_tl.user = s["user"]            # chiusa per inattivita': il chiamante la scrive nel registro
            sessions.pop(h, None)
            return None
        if s and s["exp"] >= now:
            enabled, emerg = ldap_state()
            # le sessioni seguono la modalità attuale: con LDAP attivo restano solo quelle LDAP e quella dell'utente di emergenza;
            # con LDAP spento decadono quelle LDAP
            if s["src"] == "ldap":
                valid = enabled
            else:
                valid = (not enabled) or (bool(emerg) and s["user"].lower() == emerg.lower())
            if valid:
                if touch:
                    s["act"] = now
                return s
        sessions.pop(h, None)
    return None


def drop_session(token):
    if token:
        with sess_lock:
            sessions.pop(hashlib.sha256(token.encode()).hexdigest(), None)


def drop_user_sessions(user, keep_token=None):
    """Chiude tutte le sessioni di un utente (tranne, se indicata, quella corrente)."""
    keep = hashlib.sha256(keep_token.encode()).hexdigest() if keep_token else None
    with sess_lock:
        for h in [h for h, v in sessions.items() if v["user"] == user and h != keep]:
            sessions.pop(h, None)


def audit_event(event, user, ip):
    """Segnala all'helper un evento di accesso (registro delle modifiche). Mai bloccante, mai fatale."""
    def go():
        try:
            helper_call({"op": "audit_event", "actor": "-", "event": event, "user": user or "", "ip": ip})
        except (OSError, ValueError):
            pass
    threading.Thread(target=go, daemon=True).start()


def blocked_for(ip):
    with sess_lock:
        f = fails.get(ip)
        if f and f[2] > time.time():
            return int(f[2] - time.time()) + 1
    return 0


def register_fail(ip):
    now = time.time()
    with sess_lock:
        f = fails.get(ip)
        if not f or now - f[1] > FAIL_WINDOW:
            f = [0, now, 0]
        f[0] += 1
        if f[0] >= MAX_FAILS:
            f[2] = now + LOCK_SECONDS
            f[0], f[1] = 0, now
        fails[ip] = f
        if len(fails) > 5000:
            for k in [k for k, v in fails.items() if v[2] < now and now - v[1] > FAIL_WINDOW]:
                fails.pop(k, None)


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------
SECURITY_HEADERS = {
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; "
                               "form-action 'self'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
}
if SECURE_COOKIE:
    SECURITY_HEADERS["Strict-Transport-Security"] = "max-age=31536000"
ALLOWED_HOSTS = {h.strip().lower() for h in os.environ.get("WGDASH_ALLOWED_HOSTS", "").split(",") if h.strip()}
static_cache = {}           # nome -> (firma del file, contenuto, versione gzip o None, etag)


# ---------------------------- 10.1: italiano o inglese ----------------------------
# Il programma ragiona, salva e scrive nel registro sempre in italiano: cambiare lingua non cambia nessun dato. A un browser che ha
# scelto l'inglese (cookie wgdash-lang=en) si mandano le pagine di static/en e, mentre la risposta parte, si traducono le frasi del
# programma, solo nei campi elencati qui. Nomi, note e indirizzi scritti da chi usa la dashboard non si toccano mai.
LANG_RX = re.compile(r"(?:^|;)[ ]?wgdash-lang=en(?:;|$)")
LANG_ACTORS = {"sistema": "system", "(utente sconosciuto)": "(unknown user)"}
LANG_NAMED = frozenset(("add_peer", "rename_peer", "client_routes", "set_note", "remove_peer", "suspend_peer", "resume_peer", "rekey_peer", "set_peer_ip", "rotate_psk"))
LANG_WORDS = {"UNLOCK": "SBLOCCO", "ROTATE": "RUOTA"}       # le parole di conferma, come le chiede la pagina inglese
LANG_TEXT = frozenset(("error", "detail", "step", "reason", "blockers", "warnings", "platform"))
LANG_PLACE = frozenset(("net", "org", "place", "city", "region"))
LANG_ROWS = {"orgs": "place", "places": "place", "when": "text"}      # elenchi di {"name": ...} dove il nome e' del programma
LANG_SLOT = re.compile(r"\$\{(\d+)(!?)\}")


class English:
    """Le frasi di lingua_en.json. Quelle con dei valori (${0}) si riconoscono cercando i pezzi fissi uno dopo l'altro: niente
    espressioni regolari, quindi il tempo cresce solo con la lunghezza del testo. Una frase che manca resta in italiano."""
    MAX = 1500                  # oltre non e' una frase del programma

    def __init__(self, path):
        try:
            with open(path, encoding="utf-8") as f:
                d = json.load(f)
            self.text, self.audit = self.table(d["frasi"]), self.table(d["registro"])
            self.ends = self.table({k: v for k, v in d["registro"].items() if k.startswith("${0}")})
            self.places, self.columns = dict(d["luoghi"]), dict(d["colonne"])
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
            print("inglese: messaggi del server non disponibili (%s)" % exc, file=sys.stderr, flush=True)
            self.text = self.audit = self.ends = ({}, {}, [])
            self.places, self.columns = {}, {}
        self.cities = None

    @staticmethod
    def table(rows):
        exact, by, free = {}, {}, []
        for it, en in rows.items():
            if "${" not in it:
                exact[it] = en
                continue
            parts, order = [], []
            at = 0
            for m in LANG_SLOT.finditer(it):
                parts.append(it[at:m.start()])
                order.append(int(m.group(1)))
                at = m.end()
            parts.append(it[at:])
            row = (parts, order, en)
            (by.setdefault(parts[0][:4], []) if len(parts[0]) >= 4 else free).append(row)
        for v in list(by.values()) + [free]:
            v.sort(key=lambda r: -sum(map(len, r[0])))          # prima le frasi piu' precise
        return exact, by, free

    @staticmethod
    def values(parts, s):
        first, last = parts[0], parts[-1]
        if len(s) < len(first) + len(last) or not s.startswith(first) or not s.endswith(last):
            return None
        at, end, out = len(first), len(s) - len(last), []
        for p in parts[1:-1]:
            i = s.find(p, at, end)
            if i < 0:
                return None
            out.append(s[at:i])
            at = i + len(p)
        out.append(s[at:end])
        return out

    def phrase(self, s, table=None, depth=0, only=False):
        if not s or len(s) > self.MAX:
            return s
        for exact, by, free in ((table,) if only else (table, self.text) if table else (self.text,)):
            if s in exact:
                return exact[s]
            for rows in (by.get(s[:4], ()), free):
                for parts, order, en in rows:
                    got = self.values(parts, s)
                    if got is not None:
                        val = dict(zip(order, got))
                        return LANG_SLOT.sub(lambda m: self.phrase(val[int(m.group(1))], None, depth + 1) if m.group(2) and depth < 4 else val[int(m.group(1))], en)
        return s

    def place(self, s):
        """"TIM, Milano, IT" -> "TIM, Milan, IT": ogni pezzo e' un operatore, una citta', una regione o un'etichetta del programma."""
        if self.cities is None:
            places.italian("")
            self.cities = {}
            for en, it in (places.it or {}).items():
                if it not in en:
                    self.cities.setdefault(it, en)
        return ", ".join(self.places.get(p) or self.cities.get(p, p) for p in s.split(", ")) if len(s) <= self.MAX else s

    def obj(self, x, key=None):
        """Copia di una risposta con le frasi in inglese. L'originale non si tocca: puo' stare in una memoria condivisa."""
        if isinstance(x, str):
            return self.phrase(x) if key in LANG_TEXT else self.place(x) if key in LANG_PLACE else x
        if isinstance(x, list):
            if key in LANG_ROWS and all(isinstance(r, dict) for r in x):
                f = self.phrase if LANG_ROWS[key] == "text" else self.place
                return [dict(r, name=f(r["name"])) if isinstance(r.get("name"), str) else r for r in x]
            return [self.obj(v, key) for v in x]
        if isinstance(x, dict):
            out = {k: self.obj(v, k) if isinstance(v, (str, list, dict)) else v for k, v in x.items()}
            if "step" in x:
                out["key"] = x["step"]          # la pagina riconosce il passaggio da questo, non dal testo
            if isinstance(x.get("taken"), list):     # indirizzi occupati: i nomi sono dei dispositivi, tranne quello del server
                out["taken"] = [dict(r, name=self.phrase(r["name"])) if r["ip"] == x.get("server") or r["name"] == "un altro dispositivo" else r for r in x["taken"]]
            return out
        return x

    def audit_rows(self, res):
        """Le righe del registro: si traducono le parole fisse dei dettagli, il file sul server resta com'e'. Dove il dettaglio comincia
        con il nome di un dispositivo si guardano solo le parole in fondo: un dispositivo puo' chiamarsi "da Mario"."""
        def one(r):
            named = r["action"] in LANG_NAMED
            return dict(r, detail=self.phrase(r["detail"], self.ends if named else self.audit, only=named),
                        actor=LANG_ACTORS.get(r["actor"], r["actor"]) if r["action"] in ("offsite_copy", "login_fail") else r["actor"])
        return dict(res, rows=[one(r) for r in res["rows"]])

    @staticmethod
    def diff(res):
        """Il confronto tra backup: le uniche parole del programma sono il nome della versione attuale e il segno delle chiavi."""
        return dict(res, diff=["+++ current" if ln == "+++ attuale" else re.sub(r"\[nascosta ([0-9a-f]{6})\]$", r"[hidden \1]", ln) for ln in res["diff"]])


english = English(os.path.join(BASE, "lingua_en.json"))


def version_links(data, ctype):
    """Aggiunge ?v=<impronta> ai file richiamati da pagine e fogli di stile: il browser puo' tenerli senza richiederli a ogni
    pagina, e dopo un aggiornamento (o un ritorno indietro) l'indirizzo cambia e prende subito quelli giusti."""
    if ctype.startswith("text/html"):
        rx = rb'((?:src|href)=")(/[\w./-]+\.(?:js|css|svg))(")'
    elif ctype.startswith("text/css"):
        rx = rb'(url\(")(/fonts/[\w./-]+)("\))'
    else:
        return data

    def add(m):
        path = m.group(2).decode()
        entry = PUBLIC_STATIC.get(path) or PROTECTED_STATIC.get(path)
        got = static_file(*entry) if entry else None
        return m.group(1) + m.group(2) + (b"?v=" + got[2][1:13].encode() if got else b"") + m.group(3)
    return re.sub(rx, add, data)


def static_file(fname, ctype):
    """Contenuto di un file della pagina, tenuto in memoria e riletto solo se cambia sul disco."""
    path = os.path.join(STATIC, fname)
    try:
        st = os.stat(path)
        sig = (st.st_ino, st.st_mtime_ns, st.st_size)
        hit = static_cache.get(fname)
        if hit is None or hit[0] != sig:
            with open(path, "rb") as f:
                data = f.read()
            data = version_links(data, ctype)
            gz = gzip.compress(data, 9, mtime=0) if ctype not in ("font/woff2", "image/webp") and len(data) > 512 else None
            hit = (sig, data, gz, '"%s"' % hashlib.sha256(data).hexdigest()[:20])
            static_cache[fname] = hit
    except OSError:
        return None
    return hit[1:]


# azione -> (operazione dell'helper, [(campo della richiesta, campo per l'helper)], richiede un dispositivo)

# ---------------------------- 8.5.2: token di sola lettura ----------------------------
readtoken_cache = {"key": None, "data": None}
readtoken_use = {"at": 0, "ip": ""}


def readtoken_load():
    """Impronta e reti ammesse del token (readtoken.json, scritto dall'helper). None = nessun token."""
    try:
        st = os.stat(READTOKEN_FILE)
    except OSError:
        readtoken_cache.update(key=None, data=None)
        return None
    key = (st.st_mtime_ns, st.st_size, st.st_ino)
    if readtoken_cache["key"] != key:
        data = None
        try:
            with open(READTOKEN_FILE, encoding="utf-8") as f:
                raw = json.load(f)
            if isinstance(raw, dict) and isinstance(raw.get("sha256"), str) and re.fullmatch(r"[0-9a-f]{64}", raw["sha256"]):
                nets = []
                for x in raw.get("allowed") or []:
                    try:
                        nets.append(ipaddress.ip_network(x, strict=False))
                    except (TypeError, ValueError):
                        pass
                data = {"sha256": raw["sha256"], "nets": nets}
        except (OSError, ValueError):
            data = None
        readtoken_cache.update(key=key, data=data)
    return readtoken_cache["data"]


def readtoken_ip_ok(nets, ip):
    if not nets:
        return True
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    if getattr(addr, "ipv4_mapped", None):
        addr = addr.ipv4_mapped
    return any(addr.version == n.version and addr in n for n in nets)


def peer_names_public():
    """Solo nome, IP e stato sospeso: niente chiavi, note o rotte."""
    out = []
    for v in load_names().values():
        if not isinstance(v, dict):
            continue
        ip = v.get("ip") if isinstance(v.get("ip"), str) else ""
        if not ip:
            continue
        out.append({"name": v.get("name") if isinstance(v.get("name"), str) else "", "ip": ip, "suspended": bool(v.get("suspended"))})
    out.sort(key=lambda x: tuple(int(p) if p.isdigit() else 0 for p in x["ip"].split(".")))
    return out

MUTATIONS = {
    "peers/add": ("add_peer", [("name", "name"), ("public_key", "public_key"), ("preshared_key", "preshared_key"),
                               ("client_allowed_ips", "client_allowed_ips"), ("ip", "ip")], False),
    "peers/routes": ("set_client_routes", [("client_allowed_ips", "client_allowed_ips")], True),
    "peers/rename": ("rename_peer", [("name", "name")], True),
    "peers/remove": ("remove_peer", [], True),
    "peers/suspend": ("suspend_peer", [], True),
    "peers/resume": ("resume_peer", [], True),
    "peers/note": ("set_note", [("note", "note")], True),
    "peers/ip": ("set_peer_ip", [("ip", "ip")], True),
    "peers/psk": ("rotate_psk", [("preshared_key", "preshared_key")], True),
    "peers/bulk": ("bulk_peers", [("action", "action")], False),
    "server/subnet": ("set_subnet", [("address", "address")], False),
    "account/password": ("user_password", [("new_password", "new_password")], False),
    "users/create": ("user_create", [("name", "name"), ("new_password", "new_password")], False),
    "users/reset": ("user_password", [("name", "name"), ("new_password", "new_password")], False),
    "users/delete": ("user_delete", [("name", "name")], False),
    "ldap/save": ("ldap_set", [(k, k) for k in ("enabled", "uri", "base_dn", "user_attr", "bind_dn", "bind_password", "group_dn",
                                                 "emergency_user", "ca_pem", "test_user", "test_password")], False),
    "ldap/test": ("ldap_test", [(k, k) for k in ("uri", "base_dn", "user_attr", "bind_dn", "bind_password", "group_dn",
                                                 "ca_pem", "test_user", "test_password")], False),
    "peers/rekey": ("rekey_peer", [("new_public_key", "new_public_key"), ("preshared_key", "preshared_key")], True),
    "settings/save": ("set_settings", [(k, k) for k in ("dns", "allowed_ips", "quality_probe", "quality_interval", "idle_minutes", "sondanet_url")], False),
    "server/set": ("set_server", [("mtu", "mtu"), ("keepalive", "keepalive"), ("listen_port", "listen_port"),
                                  ("endpoint_host", "endpoint_host"), ("public_port", "public_port")], False),
    "vpn/disable": ("vpn_disable", [("seconds", "seconds")], False),
    "vpn/enable": ("vpn_enable", [], False),
    "server/rotate-key": ("rotate_server_key", [], False),
    "server/unlock": ("unlock_server", [("confirm", "confirm")], False),
    "server/lock": ("lock_server", [], False),
    "offsite/save": ("offsite_set", [(k, k) for k in ("copy_enabled", "copy_dir", "copy_keep", "syslog_enabled", "syslog_host",
                                                       "syslog_port", "syslog_proto")], False),
    "offsite/test": ("offsite_test", [(k, k) for k in ("what", "copy_dir", "syslog_host", "syslog_port", "syslog_proto")], False),
    "offsite/copy-now": ("offsite_copy_now", [], False),
    "backups/create": ("backup_create", [], False),
    "backups/restore": ("backup_restore", [("name", "name")], False),
    "backups/delete": ("backup_delete", [("name", "name")], False),
    "readtoken/create": ("readtoken_create", [("allowed", "allowed"), ("label", "label")], False),
    "readtoken/revoke": ("readtoken_revoke", [], False),
    "checkmk/save": ("checkmk_set", [(k, k) for k in ("url", "user", "secret", "host")], False),
}


class Handler(BaseHTTPRequestHandler):
    server_version = "wgdash"
    protocol_version = "HTTP/1.1"       # la connessione resta aperta tra una lettura e l'altra, ma solo per chi ha fatto l'accesso
    disable_nagle_algorithm = True
    wbufsize = 65536                    # intestazioni e contenuto partono insieme
    keep = False                        # deciso a ogni richiesta da do_GET
    sys_version = ""
    timeout = 15            # una richiesta che non arriva intera in 15 s viene chiusa (slowloris)

    def handle(self):
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError):
            pass            # il browser ha chiuso la connessione a risposta in corso: non e' un errore

    # ---- utilità ----
    def may_keep(self):
        """Solo letture senza corpo e non troppe connessioni dallo stesso indirizzo: tutto il resto chiude come prima."""
        h = self.headers
        return (self.command in ("GET", "HEAD") and "Transfer-Encoding" not in h and (h.get("Content-Length") or "0").strip() == "0"
                and self.server.busy(self.client_address[0]) <= 12)

    def _connection(self):
        keep, self.keep = self.keep, False
        if not keep:
            self.send_header("Connection", "close")
            self.close_connection = True

    def _send(self, code, body, ctype, cache="no-store", extra=None):
        self.send_response(code)
        self._connection()
        self.send_header("Content-Type", ctype)
        if code != 304:
            self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        for k, v in SECURITY_HEADERS.items():
            self.send_header(k, v)
        for k, v in (extra or {}).items():
            for one in v if isinstance(v, list) else (v,):
                self.send_header(k, one)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _client_download(self, name):
        opened = client_open(name)
        if opened is None:
            return self._send(404, b"non trovato\n", "text/plain")
        f, size = opened
        try:
            self.send_response(200)
            self._connection()
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Disposition", 'attachment; filename="%s"' % name)
            self.send_header("Cache-Control", "no-cache")
            for k, v in SECURITY_HEADERS.items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                left = size
                while left > 0:
                    chunk = f.read(min(65536, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
        finally:
            f.close()

    def in_english(self):
        """Questo browser ha scelto l'inglese? Agli altri programmi (/api/v1/) si risponde sempre allo stesso modo."""
        return bool(LANG_RX.search(self.headers.get("Cookie") or "")) and not self.path.startswith("/api/v1/")

    def _send_api(self, body, done=False):
        """JSON gia' pronto, compresso se ne vale la pena. `done` = gia' nella lingua giusta."""
        if not done and self.in_english():
            body = json.dumps(english.obj(json.loads(body)), separators=(",", ":")).encode()
        if len(body) > 1024 and "gzip" in (self.headers.get("Accept-Encoding") or ""):
            return self._send(200, gzip.compress(body, 3), "application/json",
                              extra={"Content-Encoding": "gzip", "Vary": "Accept-Encoding"})
        return self._send(200, body, "application/json")

    def _json(self, code, obj, extra=None):
        body = json.dumps(english.obj(obj) if self.in_english() else obj, separators=(",", ":")).encode()
        if code == 200 and not extra and self.command == "GET":
            return self._send_api(body, done=True)
        self._send(code, body, "application/json", extra=extra)

    def _redirect(self, where):
        self._send(302, b"", "text/plain", extra={"Location": where})

    def client_ip(self):
        ip = self.client_address[0]
        if ip in TRUSTED_PROXIES:
            xff = (self.headers.get("X-Forwarded-For") or "").split(",")[-1].strip()
            if xff:
                return xff
        return ip

    def token(self):
        raw = self.headers.get("Cookie")
        if not raw:
            return None
        try:
            c = http.cookies.SimpleCookie(raw)
        except http.cookies.CookieError:
            return None
        m = c.get("wgdash_session")
        return m.value if m else None

    def session(self):
        _idle_tl.user = None
        background = self.command == "GET" and self.headers.get("X-Background") == "1"
        s = get_session(self.token(), touch=not background)
        if s is None and _idle_tl.user:
            audit_event("idle_logout", _idle_tl.user, self.client_ip())
            _idle_tl.user = None
        return s

    def _cookie(self, value, max_age):
        parts = ["wgdash_session=%s" % value, "Path=/", "HttpOnly", "SameSite=Strict", "Max-Age=%d" % max_age]
        if SECURE_COOKIE:
            parts.append("Secure")
        return "; ".join(parts)

    def _static(self, table_, path):
        fname, ctype = table_[path]
        page = fname.endswith(".html")
        got = (static_file("en/" + fname, ctype) if page and self.in_english() else None) or static_file(fname, ctype)
        if got is None:
            return self._send(404, b"not found\n", "text/plain")
        data, gz, etag = got
        # con l'impronta giusta nell'indirizzo (?v=) il browser tiene il file e non lo richiede piu'. Il resto si ricontrolla
        # sempre, ma se non e' cambiato la risposta e' un 304 vuoto invece del file intero.
        v = (parse_qs(urlsplit(self.path).query).get("v") or [""])[0]
        if v and (etag[1:13] == v or ctype == "image/webp"):
            cache = "private, max-age=31536000, immutable"
        elif ctype.startswith("text/html") and fname != "login.html":
            # pagina vuota, senza dati: pochi secondi bastano per usare quella gia' scaricata quando il mouse passa sul menu
            cache = "private, max-age=20"
        else:
            cache = "private, max-age=86400" if ctype in ("font/woff2", "image/webp") else "no-cache"
        extra = {"ETag": etag, "Vary": "Accept-Encoding, Cookie" if page else "Accept-Encoding"}
        if etag in (self.headers.get("If-None-Match") or ""):
            return self._send(304, b"", ctype, cache=cache, extra=extra)
        if gz is not None and "gzip" in (self.headers.get("Accept-Encoding") or ""):
            data, extra["Content-Encoding"] = gz, "gzip"
        return self._send(200, data, ctype, cache=cache, extra=extra)

    # ---- GET ----
    def host_ok(self):
        """Se WGDASH_ALLOWED_HOSTS è impostata, accetta solo quei nomi nell'header Host (anti DNS-rebinding)."""
        if not ALLOWED_HOSTS:
            return True
        host = (self.headers.get("Host") or "").lower()
        host = host[1:host.find("]")] if host.startswith("[") else host.rsplit(":", 1)[0] if host.count(":") == 1 else host
        return host in ALLOWED_HOSTS

    def do_GET(self):  # noqa: N802
        url = urlsplit(self.path)
        path = url.path
        if not self.host_ok():
            return self._send(421, b"misdirected request\n", "text/plain")
        if path == "/healthz":
            return self._send(200, b"ok\n", "text/plain")
        if path == "/api/v1/peer-names":
            return self._peer_names()
        sess = self.session()
        self.keep = bool(sess) and self.may_keep()
        if path == "/login.html" and sess:
            back = (parse_qs(url.query).get("torna") or [""])[0]
            return self._redirect(back if BACK_RE.fullmatch(back) and not back.startswith("/login.html") else "/")
        if path in PUBLIC_STATIC:
            return self._static(PUBLIC_STATIC, path)
        if path == "/api/public/clients":
            return self._json(200, {"files": client_files()})
        if path.startswith("/clients/"):
            return self._client_download(path[len("/clients/"):])
        if path == "/api/me":
            if not sess:
                return self._json(401, {"error": "non autenticato"})
            return self._json(200, dict({"user": sess["user"], "src": sess["src"], "ldap": ldap_state()[0]}, **idle_info(sess)))
        if not sess:
            if path.startswith("/api/"):
                return self._json(401, {"error": "non autenticato"})
            # 9.1: chi arriva da un collegamento (per esempio da sondanet) dopo l'accesso torna alla pagina chiesta. Serve anche a chi
            # l'accesso l'ha gia' fatto: con SameSite=Strict il browser non manda il cookie quando si arriva da un altro sito.
            back = "?" + urlencode({"torna": path + "?" + url.query}) if url.query and len(url.query) <= 300 and path.endswith(".html") and path in PROTECTED_STATIC else ""
            return self._redirect("/login.html" + back)
        if path == "/api/readme":
            try:
                with open(os.path.join(BASE, "README.en.md" if self.in_english() else "README.md"), "rb") as f:
                    body = f.read(1 << 20)
            except OSError:
                return self._send(404, b"not found\n", "text/plain")
            return self._send(200, body, "text/markdown; charset=utf-8",
                              extra={"Content-Disposition": 'attachment; filename="README.md"'})
        if path == "/api/state":
            sv = (parse_qs(url.query).get("since") or ["0"])[0]
            return self._send_api(state_payload(int(sv) if sv.isdigit() and len(sv) < 10 else 0))
        if path == "/api/lanes":
            return self._send_api(lanes_payload())
        if path == "/api/pies":
            d = (parse_qs(url.query).get("days") or ["1"])[0]
            return self._send_api(pies_payload(d)) if d in PIES_DAYS or d == "all" else self._json(400, {"error": "periodo non valido"})
        if path == "/api/system":
            return self._json(200, build_system((parse_qs(url.query).get("storico") or [""])[0] == "1"))
        if path == "/api/uso":
            data = build_uso((parse_qs(url.query).get("id") or [""])[0])
            return self._json(200, data) if data else self._json(404, {"error": "host non trovato"})
        if path == "/api/speed":
            pid = (parse_qs(url.query).get("id") or [""])[0]
            return self._json(200, {"id": pid, "tests": speed_of(pid)}) if key_for_id(pid) else self._json(404, {"error": "host non trovato"})
        if path == "/api/speed/info":
            return self._speed_info()
        if path in ("/api/speed/ping", "/api/speed/down"):
            return self._speed_read(path[11:], parse_qs(url.query))
        if path == "/api/client-config":
            cfg = load_settings()
            try:
                cfg["server_public_key"] = server_pubkey()
            except (OSError, subprocess.SubprocessError):
                cfg["server_public_key"] = None
            srv = self._server_info()
            cfg["vpn_subnet"] = srv.get("subnet") if srv else None
            # MTU e keepalive dei client NON si impostano a parte: sono quelli del server (devono coincidere)
            cfg["mtu"] = (srv or {}).get("mtu_conf") or read_mtu() or 1420
            ka = (srv or {}).get("peer_keepalive")
            cfg["keepalive"] = int(ka) if isinstance(ka, str) and ka.isdigit() else 25
            return self._json(200, cfg)
        if path == "/api/server":
            return self._json(200, build_server())
        if path == "/api/map":
            return self._json(200, build_map())
        if path == "/api/users":
            return self._helper_read({"op": "user_list"})
        if path == "/api/offsite":
            return self._helper_read({"op": "offsite_get"})
        if path == "/api/readtoken":
            return self._readtoken_info()
        if path == "/api/checkmk":
            return self._helper_read({"op": "checkmk_get"})
        if path == "/api/ldap":
            return self._helper_read({"op": "ldap_get"})
        if path == "/api/ldap/members":
            return self._helper_read({"op": "ldap_members"})
        if path == "/api/subnet-plan":
            return self._subnet_plan((parse_qs(url.query).get("address") or [""])[0][:32])
        if path == "/api/ip-plan":
            return self._helper_read({"op": "ip_plan"})
        if path == "/api/vpn":
            return self._json(200, vpn_state())
        if path == "/api/endpoints":
            data = build_endpoints((parse_qs(url.query).get("id") or [""])[0])
            return self._json(200, data) if data else self._json(404, {"error": "host non trovato"})
        q = parse_qs(url.query)
        if path == "/api/traffic":
            return self._json(200, build_traffic((q.get("month") or [""])[0], (q.get("id") or [None])[0]))
        if path == "/api/traffic.csv":
            fname, data = traffic_csv((q.get("month") or [""])[0], (q.get("id") or [None])[0], self.in_english())
            return self._send(200, data, "text/csv; charset=utf-8",
                              extra={"Content-Disposition": 'attachment; filename="%s"' % fname})
        if path == "/api/settings":
            return self._settings_view()
        if path == "/api/audit":
            return self._helper_read({"op": "audit_search", "q": (q.get("q") or [""])[0][:100],
                                      "action": (q.get("action") or [""])[0][:32],
                                      "limit": (q.get("limit") or ["50"])[0][:4], "offset": (q.get("offset") or ["0"])[0][:8]}, english.audit_rows)
        if path == "/api/backups":
            return self._helper_read({"op": "backup_list"})
        if path == "/api/backups/diff":
            return self._helper_read({"op": "backup_diff", "name": (q.get("name") or [""])[0]}, english.diff)
        if path == "/api/peer":
            pid = (parse_qs(url.query).get("id") or [""])[0]
            data = peer_payload(pid, (parse_qs(url.query).get("have") or [""])[0][:16])
            if data is None:
                return self._json(404, {"error": "host non trovato"})
            return self._send_api(data)
        if path == "/api/sessions":
            n = (q.get("n") or [""])[0]
            data = build_sessions((q.get("id") or [""])[0], max(1, min(SES_KEEP, int(n))) if n.isascii() and n.isdigit() and len(n) < 6 else 200)
            return self._json(200, data) if data else self._json(404, {"error": "host non trovato"})
        if path == "/api/sessions.csv":
            pid = (q.get("id") or [""])[0]
            if pid and key_for_id(pid) is None:
                return self._json(404, {"error": "host non trovato"})
            name, body = sessions_csv(pid, self.in_english())
            return self._send(200, body, "text/csv; charset=utf-8", extra={"Content-Disposition": 'attachment; filename="%s"' % name})
        if path == "/api/presence":
            data = build_presence((q.get("id") or [""])[0])
            return self._json(200, data) if data else self._json(404, {"error": "host non trovato"})
        if path in PROTECTED_STATIC:
            return self._static(PROTECTED_STATIC, path)
        self._send(404, b"not found\n", "text/plain")

    do_HEAD = do_GET

    # ---- POST (solo login/logout) ----
    def do_POST(self):  # noqa: N802
        path = urlsplit(self.path).path
        if not self.host_ok():
            return self._send(421, b"misdirected request\n", "text/plain")
        if path == "/api/login":
            return self._login()
        if path.startswith("/api/") and path[5:] in MUTATIONS:
            return self._mutate(path[5:])
        if path == "/api/v1/posizione":
            return self._position()
        if path == "/api/v1/uso":
            return self._usage_in()
        if path in ("/api/speed/start", "/api/speed/up", "/api/speed/end"):
            return self._speed_post(path[11:])
        if path == "/api/position/forget":           # dalla scheda del dispositivo: cancella l'ultima posizione ricevuta
            if self.headers.get("X-Requested-With") != "wgdash":
                return self._json(403, {"error": "richiesta non valida"})
            s = self.session()
            if not s:
                return self._json(401, {"error": "non autenticato"})
            pid = (self._read_json() or {}).get("id")
            with pos_lock:
                if isinstance(pid, str) and positions.pop(pid, None):
                    pos_save()
            return self._json(200, {"ok": True})
        if path == "/api/activity":                  # l'utente sta usando la pagina: rinnova il tempo di inattivita'
            if self.headers.get("X-Requested-With") != "wgdash":
                return self._json(403, {"error": "richiesta non valida"})
            s = self.session()
            if not s:
                return self._json(401, {"error": "non autenticato"})
            return self._json(200, idle_info(s))
        if path == "/api/logout":
            if self.headers.get("X-Requested-With") != "wgdash":
                return self._json(403, {"error": "richiesta non valida"})
            s = self.session()
            drop_session(self.token())
            if s:
                audit_event("logout", s["user"], self.client_ip())
            return self._json(200, {"ok": True}, extra={"Set-Cookie": self._cookie("", 0)})
        self._send(405, b"method not allowed\n", "text/plain")

    do_PUT = do_DELETE = do_PATCH = lambda self: self._send(405, b"method not allowed\n", "text/plain")

    def _read_json(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None
        if length <= 0 or length > 24576:
            return None
        try:
            body = json.loads(self.rfile.read(length))
        except (ValueError, RecursionError, OSError):
            return None
        return body if isinstance(body, dict) else None

    def _helper_read(self, payload, in_en=None):
        """`in_en` = come tradurre quello che non sta nei campi di LANG_TEXT, se il browser ha scelto l'inglese."""
        try:
            res = helper_call(dict(payload, actor=(self.session() or {}).get("user", "?")))
        except (OSError, ValueError):
            return self._json(503, {"error": "Helper non raggiungibile: controlla systemctl status wgdash-helper."})
        if not res.get("ok"):
            return self._json(400, {"error": res.get("error") or "Operazione non riuscita."})
        out = res.get("result") or {}
        self._json(200, in_en(out) if in_en and out and self.in_english() else out)

    def _subnet_plan(self, address):
        """Anteprima del cambio di rete: come _helper_read, ma sostituisce le chiavi pubbliche con gli id dei dispositivi."""
        try:
            res = helper_call({"op": "subnet_plan", "address": address, "bind_host": HOST,
                               "actor": (self.session() or {}).get("user", "?")})
        except (OSError, ValueError):
            return self._json(503, {"error": "Helper non raggiungibile: controlla systemctl status wgdash-helper."})
        if not res.get("ok"):
            return self._json(400, {"error": res.get("error") or "Operazione non riuscita."})
        plan = res.get("result") or {}
        for p in plan.get("peers", []):
            k = p.pop("key", None)
            p["id"] = peer_id(k) if isinstance(k, str) else None
        self._json(200, plan)

    def _server_info(self):
        try:
            res = helper_call({"op": "get_server", "actor": "-"})
            return res.get("result") if res.get("ok") else None
        except (OSError, ValueError):
            return None

    def _settings_view(self):
        cfg = load_settings()
        out = {"client": cfg, "mtu_live": read_mtu(), "quality": dict(quality_info), "ping_available": bool(PING)}
        out["peer_defaults"] = {k: cfg.get(k) for k in ("dns", "allowed_ips", "quality_probe", "quality_interval")}
        vpn_cache["t"] = 0
        out["vpn"] = vpn_state()
        srv = self._server_info()
        if srv:
            ep = (cfg.get("endpoint") or "").strip()
            host, _, port = ep.rpartition(":")
            srv = dict(srv, endpoint=ep, endpoint_host=host if ep else "",
                       endpoint_port=int(port) if ep and port.isdigit() else None,
                       mtu=srv.get("mtu_conf") or read_mtu(),
                       keepalive=int(srv["peer_keepalive"]) if str(srv.get("peer_keepalive")).isdigit() else None)
        out["server"] = srv
        try:
            out["server_public_key"] = server_pubkey()
        except (OSError, subprocess.SubprocessError):
            out["server_public_key"] = None
        self._json(200, out)

    def _position(self):
        """Il telefono dice dove si trova. Chi parla lo garantisce WireGuard: vale solo per l'indirizzo VPN da cui arriva la
        richiesta, quindi ogni dispositivo puo' dichiarare solo la propria posizione. Il tipo JSON obbligatorio impedisce a una
        pagina web aperta sul telefono di farlo al posto suo."""
        ip = self.client_ip()
        with lock:
            pid = next((p["id"] for p in peers.values() if p["ip"] == ip and not p.get("suspended")), None)
        if pid is None:
            return self._json(403, {"error": "La posizione si puo' mandare solo da un dispositivo collegato alla VPN."})
        if (self.headers.get("Content-Type") or "").split(";")[0].strip().lower() != "application/json":
            return self._json(415, {"error": "Serve un contenuto JSON."})
        body = self._read_json()
        if body is None:
            return self._json(400, {"error": "richiesta non valida"})
        if body.get("dimentica") is True:
            with pos_lock:
                if positions.pop(pid, None):
                    pos_save()
            return self._json(200, {"ok": True})
        # l'app OwnTracks manda da sola la posizione in sottofondo: vuole un elenco come risposta e, se era senza rete, spedisce
        # dopo anche i punti vecchi, che qui non servono
        own = "_type" in body
        if own and body["_type"] != "location":
            return self._json(200, [])
        val = pos_parse(body)
        if val is None:
            return self._json(400, {"error": "Coordinate non valide: servono lat e lon."})
        now = when = int(time.time())
        if own and type(body.get("tst")) is int:
            when = min(now, body["tst"])
        city, cc = places.near(val[0], val[1])
        with pos_lock:
            last = positions.get(pid, {"t": 0})["t"]
            if own and (when <= last or now - when > GPS_VALID_S):
                return self._json(200, [])
            if not own and now - last < GPS_EVERY_S:
                return self._json(429, {"error": "Troppi invii: riprova tra qualche secondo."}, extra={"Retry-After": str(GPS_EVERY_S)})
            positions[pid] = {"lat": val[0], "lon": val[1], "acc": val[2], "t": when, "city": city, "cc": cc}
            pos_save()
        return self._json(200, [] if own else {"ok": True, "luogo": city or "%.3f, %.3f" % val[:2]})

    # ---- 9.3: prova di velocita' ----
    def _speed_info(self):
        """Chi sta guardando la pagina, se puo' fare la prova e gli ultimi risultati di tutti."""
        me = device_at(self.client_ip())
        host, port = self.connection.getsockname()[:2]
        now = time.time()
        with lock:
            names = {p["id"]: (p["name"], p["ip"]) for p in peers.values()}
        with speed_lock:
            run = dict(speed_busy(now))
            last = [dict(rows[-1], id=pid, name=names[pid][0], ip=names[pid][1], n=len(rows)) for pid, rows in speed_tests.items() if pid in names]
            mine = [dict(r) for r in speed_tests.get(me["id"], [])] if me else []
        last.sort(key=lambda r: -r["t"])
        self._json(200, {"me": {k: me[k] for k in ("id", "name", "ip")} if me else None, "ip": self.client_ip(), "now": int(now),
                         # l'indirizzo da aprire dalla VPN senza passare da un proxy, che falserebbe la misura
                         "direct": None if SECURE_COOKIE or host in ("127.0.0.1", "0.0.0.0") else "http://%s:%d" % (host, port),
                         "modes": {k: {"down": v["down"], "up": v["up"], "secs": v["secs"]} for k, v in SPEED_MODES.items()},
                         "busy": run["name"] if run else None, "mine": mine, "last": last})

    def _speed_who(self, key, now):
        """La prova in corso, se `key` e' la sua e chi scrive e' lo stesso dispositivo che l'ha iniziata. Con `speed_lock` preso."""
        run = speed_busy(now)
        if run and isinstance(key, str) and hmac.compare_digest(key.encode("utf-8", "replace"), run["key"].encode()) and run["ip"] == self.client_ip():
            run["seen"] = now
            return run
        return None

    def _speed_read(self, what, q):
        now = time.time()
        with speed_lock:
            run = self._speed_who((q.get("k") or [""])[0][:64], now)
            if run and what == "down":
                n = (q.get("n") or [""])[0]
                n = min(int(n) if n.isascii() and n.isdigit() and len(n) < 10 else 0, run["down_left"], 32 << 20)
                run["down_left"] -= n
            until, key = (run["until"], run["key"]) if run else (0, "")
        if not run:
            return self._json(409, {"error": "La prova è finita o è di un altro dispositivo."})
        if what == "ping":
            return self._send(200, b"ok", "text/plain")
        if n <= 0:
            return self._json(429, {"error": "Tetto della prova raggiunto."})
        self.send_response(200)
        self._connection()
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(n))
        self.send_header("Cache-Control", "no-store, no-transform")
        for k, v in SECURITY_HEADERS.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command == "HEAD":
            return
        sent, room = 0, len(speed_noise) - SPEED_CHUNK
        while sent < n and time.time() < until:
            at, size = secrets.randbelow(room), min(SPEED_CHUNK, n - sent)
            self.wfile.write(speed_noise[at:at + size])
            sent += size
            speed_alive(key)
        if sent < n:                                        # tempo scaduto: la risposta resta a meta', la connessione si chiude
            self.close_connection = True

    def _speed_post(self, what):
        if self.headers.get("X-Requested-With") != "wgdash":
            return self._json(403, {"error": "richiesta non valida"})
        s = self.session()
        if not s:
            return self._json(401, {"error": "non autenticato"})
        now = time.time()
        if what == "up":
            return self._speed_up(now)
        body = self._read_json()
        if body is None:
            return self._json(400, {"error": "richiesta non valida"})
        if what == "start":
            ip = self.client_ip()
            me = device_at(ip)
            if me is None:
                return self._json(403, {"error": "La prova si fa da un dispositivo collegato alla VPN."})
            mode = SPEED_MODES.get(body.get("mode")) if isinstance(body.get("mode"), str) else None
            if mode is None:
                return self._json(400, {"error": "Tipo di prova non valido."})
            with speed_lock:
                run = speed_busy(now)
                if run and run["id"] != me["id"]:
                    return self._json(409, {"error": "Sta già provando %s: riprova tra un minuto." % run["name"]})
                wait = SPEED_PAUSE - (now - speed_last.get(me["id"], 0))
                if 0 < wait <= SPEED_PAUSE:
                    return self._json(429, {"error": "Aspetta qualche secondo prima di rifare la prova."}, extra={"Retry-After": str(math.ceil(wait))})
                speed_run.clear()
                speed_run.update(key=secrets.token_urlsafe(18), id=me["id"], ip=ip, name=me["name"], endpoint=me["endpoint"], mode=body["mode"], t=now, seen=now,
                                 until=now + SPEED_LIFE, down_left=mode["down"], up_left=mode["up"], up=[])
                return self._json(200, dict(mode, key=speed_run["key"], post=SPEED_POST))
        # fine della prova: ritardo e scaricamento li misura il dispositivo, il caricamento lo misura il server
        with speed_lock:
            run = self._speed_who(body.get("k"), now)
            if not run:
                return self._json(409, {"error": "La prova è finita o è di un altro dispositivo."})
            run = dict(run)
            speed_run.clear()
            speed_last[run["id"]] = now
            if body.get("stop") is True:
                return self._json(200, {"ok": True})
            sent, got = SPEED_MODES[run["mode"]]["down"] - run["down_left"], sum(n for _t, n in run["up"])
            vals = {}
            for k, top in (("ping", 60000), ("jitter", 60000), ("down", 1e11)):
                v = body.get(k)
                if type(v) not in (int, float) or not math.isfinite(v) or not 0 <= v <= top:
                    return self._json(400, {"error": "Misure non valide."})
                vals[k] = round(v, 1)
            up = speed_rate(run["up"])
            if not sent or not vals["down"] or not up:
                return self._json(400, {"error": "Prova troppo corta: la connessione è caduta o è troppo lenta."})
            org, place = net_labels(split_endpoint(run["endpoint"])[0])
            res = {"t": int(now), "mode": run["mode"], "down": round(vals["down"]), "up": round(up), "ping": vals["ping"], "jitter": vals["jitter"],
                   "used": sent + got, "net": org if org == place else "%s, %s" % (org, place)}
            rows = speed_tests.setdefault(run["id"], [])
            rows.append(res)
            del rows[:-SPEED_KEEP]
            speed_save()
        self._json(200, res)

    def _speed_up(self, now):
        """Riceve un pezzo del caricamento e lo butta. La connessione resta aperta solo se il corpo e' stato letto per intero."""
        n = self.headers.get("Content-Length") or ""
        n = int(n) if n.isascii() and n.isdigit() and len(n) < 9 else 0
        if self.headers.get("Transfer-Encoding") or not 0 < n <= SPEED_POST:
            return self._json(413, {"error": "Invio non valido."})
        with speed_lock:
            run = self._speed_who(parse_qs(urlsplit(self.path).query).get("k", [""])[0][:64], now)
            if run is None:
                return self._json(409, {"error": "La prova è finita o è di un altro dispositivo."})
            if run["up_left"] < n:
                return self._json(429, {"error": "Tetto della prova raggiunto."})
            run["up_left"] -= n
            got, key = run["up"], run["key"]                # l'elenco di questa prova: resta suo anche se intanto ne parte un'altra
        left = n
        while left:
            chunk = self.rfile.read(min(65536, left))
            if not chunk:
                self.close_connection = True
                return None
            left -= len(chunk)
            got.append((time.time(), len(chunk)))
            speed_alive(key)
        self.keep = self.server.busy(self.client_address[0]) <= 12
        return self._json(200, {"bps": round(speed_rate(got))})

    # ---- token di sola lettura (sondanet) ----
    def _token_ok(self):
        """Controlla il token di sola lettura. Se non va bene ha gia' risposto e ritorna False."""
        ip = self.client_ip()
        wait = blocked_for(ip)
        if wait:
            self._json(429, {"error": "troppi tentativi"}, extra={"Retry-After": str(wait)})
            return False
        auth = self.headers.get("Authorization") or ""
        tok = auth[7:].strip() if auth[:7].lower() == "bearer " else ""
        cfg = readtoken_load()
        good = bool(cfg and tok and len(tok) <= 128
                    and hmac.compare_digest(hashlib.sha256(tok.encode("utf-8", "replace")).hexdigest(), cfg["sha256"]))
        if good and not readtoken_ip_ok(cfg["nets"], ip):
            good = False
        if not good:
            register_fail(ip)
            audit_event("readtoken_fail", "", ip)
            time.sleep(0.3)
            self._json(401, {"error": "token non valido"}, extra={"WWW-Authenticate": 'Bearer realm="wgdash"'})
            return False
        readtoken_use.update(at=int(time.time()), ip=ip)
        return True

    def _peer_names(self):
        """8.5.2: nomi dei dispositivi per un altro programma, con il token di sola lettura (Authorization: Bearer)."""
        if self._token_ok():
            self._json(200, {"peers": peer_names_public(), "generated": int(time.time())})

    def _usage_in(self):
        """9.3: sondanet manda applicazioni e siti piu' usati di ogni dispositivo VPN, con lo stesso token con cui legge i nomi.
        Ogni invio sostituisce tutto quello di prima."""
        if not self._token_ok():
            return None
        if (self.headers.get("Content-Type") or "").split(";")[0].strip().lower() != "application/json":
            return self._json(415, {"error": "Serve un contenuto JSON."})
        n = self.headers.get("Content-Length") or ""
        n = int(n) if n.isascii() and n.isdigit() and len(n) < 12 else 0
        if n > USO_MAX:
            return self._json(413, {"error": "Messaggio troppo grande."})
        try:
            body = json.loads(self.rfile.read(n)) if n else None
            if not isinstance(body, dict):
                raise ValueError("corpo")
            data = uso_parse(body)
        except (ValueError, RecursionError, OSError):
            return self._json(400, {"error": "Dati non validi."})
        with uso_lock:
            uso.update(t=int(time.time()), gen=min(body["generato"], int(time.time())), d=data)
            uso_save()
        self._json(200, {"ok": True})

    def _readtoken_info(self):
        try:
            res = helper_call({"op": "readtoken_get", "actor": (self.session() or {}).get("user", "?")})
        except (OSError, ValueError):
            return self._json(503, {"error": "Helper non raggiungibile: controlla systemctl status wgdash-helper."})
        if not res.get("ok"):
            return self._json(400, {"error": res.get("error") or "Operazione non riuscita."})
        out = dict(res.get("result") or {})
        out["last_used"] = readtoken_use["at"] if out.get("enabled") else 0
        out["last_ip"] = readtoken_use["ip"] if out.get("enabled") else ""
        out["now"] = int(time.time())
        self._json(200, out)

    def _mutate(self, action):
        """Ogni modifica: sessione + header anti-CSRF + password di conferma (con blocco dopo troppi errori), poi helper."""
        sess = self.session()
        if not sess:
            return self._json(401, {"error": "non autenticato"})
        if self.headers.get("X-Requested-With") != "wgdash":
            return self._json(403, {"error": "richiesta non valida"})
        ip = self.client_ip()
        wait = blocked_for(ip)
        if wait:
            return self._json(429, {"error": "Troppi tentativi. Riprova tra %d minuti." % ((wait + 59) // 60)},
                              extra={"Retry-After": str(wait)})
        body = self._read_json()
        if body is None:
            return self._json(400, {"error": "richiesta non valida"})
        pw = body.get("password")
        try:
            pw_ok = isinstance(pw, str) and len(pw) <= 256 and bool(check_login(sess["user"], pw, sess["src"]))
        except Busy:
            return self._json(503, {"error": "Server occupato, riprova tra qualche secondo."})
        except LoginProblem as exc:
            return self._json(exc.status, {"error": exc.msg})
        if not pw_ok:
            register_fail(ip)
            print("conferma password fallita da %s" % ip, flush=True)
            audit_event("confirm_fail", sess["user"], ip)
            time.sleep(0.5)
            return self._json(403, {"error": "Password di conferma errata."})
        if action in ("server/unlock", "server/rotate-key") and isinstance(body.get("confirm"), str):
            body["confirm"] = LANG_WORDS.get(body["confirm"], body["confirm"])
        op, fields, needs_peer = MUTATIONS[action]
        payload = {"actor": sess["user"], "op": op}
        old_key = None
        if needs_peer:
            old_key = key_for_id(body.get("id")) if isinstance(body.get("id"), str) else None
            if not old_key:
                return self._json(404, {"error": "Dispositivo non trovato."})
            payload["public_key"] = old_key
        for src, dst in fields:
            if src in body:
                payload[dst] = body[src]
        if action == "settings/save" and any(k in body for k in ("endpoint", "mtu", "keepalive")):
            return self._json(400, {"error": "Endpoint, MTU e keepalive si impostano nella scheda Server."})
        if action == "server/unlock" and body.get("confirm") != "SBLOCCO":
            return self._json(400, {"error": "Per sbloccare scrivi esattamente SBLOCCO."})
        if action == "server/rotate-key" and body.get("confirm") != "RUOTA":
            return self._json(400, {"error": "Per confermare scrivi RUOTA."})
        if action == "account/password":
            if sess["src"] == "ldap":
                return self._json(400, {"error": "La password di un utente LDAP si cambia nella directory (FreeIPA), non qui."})
            payload["name"] = sess["user"]                      # si cambia solo la propria password
        elif action == "peers/bulk":
            ids = body.get("ids")
            if not isinstance(ids, list) or not 1 <= len(ids) <= 200 or not all(isinstance(i, str) for i in ids):
                return self._json(400, {"error": "Seleziona da 1 a 200 dispositivi."})
            keys = [key_for_id(i) for i in ids]
            if not all(keys):
                return self._json(404, {"error": "Dispositivo non trovato: ricarica la pagina."})
            payload["keys"] = keys
        elif action == "server/subnet":
            items = body.get("peers")
            if not isinstance(items, list) or len(items) > 300 or not all(isinstance(x, dict) for x in items):
                return self._json(400, {"error": "Elenco dispositivi non valido."})
            plist = []
            for x in items:
                k = key_for_id(x.get("id")) if isinstance(x.get("id"), str) else None
                if not k:
                    return self._json(404, {"error": "Dispositivo non trovato: rifai l'anteprima."})
                plist.append({"public_key": k, "ip": x.get("ip")})
            payload["peers"] = plist
            payload["bind_host"] = HOST
        try:
            res = helper_call(payload)
        except (OSError, ValueError):
            return self._json(503, {"error": "Helper non raggiungibile: controlla systemctl status wgdash-helper."})
        if not res.get("ok"):
            return self._json(400, {"error": res.get("error") or "Operazione non riuscita."})
        out = {"ok": True}
        out.update(res.get("result") or {})
        if action == "account/password":
            drop_user_sessions(sess["user"], self.token())          # le altre sessioni dello stesso utente decadono
        elif action == "users/reset" and isinstance(body.get("name"), str):
            drop_user_sessions(body["name"], self.token() if body["name"] == sess["user"] else None)
        elif action == "users/delete" and isinstance(body.get("name"), str):
            drop_user_sessions(body["name"])
        if action == "peers/rekey" and old_key:
            new_key = payload.get("new_public_key")
            if isinstance(new_key, str):
                with sample_gate:           # mai a meta' di un campione: quello in corso ha letto wg prima della modifica e rimetterebbe la chiave vecchia
                    wg_snap["t"] = 0.0
                    migrate_key(old_key, new_key)
                out["id"] = peer_id(new_key)
        elif action == "peers/remove" and old_key:
            forget_peers([old_key])
        elif action == "peers/bulk" and payload.get("action") == "remove":
            forget_peers(payload.get("keys") or [])
        if action.startswith(("peers/", "server/", "backups/", "vpn/")):
            refresh_now()
        if action == "checkmk/save":
            temp_now.set()
        self._json(200, out)

    def _login(self):
        if self.headers.get("X-Requested-With") != "wgdash":      # niente login CSRF da altri siti
            return self._json(403, {"error": "richiesta non valida"})
        ip = self.client_ip()
        wait = blocked_for(ip)
        if wait:
            return self._json(429, {"error": "Troppi tentativi. Riprova tra %d minuti." % ((wait + 59) // 60)},
                              extra={"Retry-After": str(wait)})
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > 4096:
            return self._json(400, {"error": "richiesta non valida"})
        try:
            body = json.loads(self.rfile.read(length))
            user, pw = body.get("username"), body.get("password")
        except (ValueError, AttributeError):
            return self._json(400, {"error": "richiesta non valida"})
        if not isinstance(user, str) or not isinstance(pw, str) or len(pw) > 256 or len(user) > 64:
            return self._json(400, {"error": "richiesta non valida"})
        if not load_users():
            return self._json(503, {"error": "Nessun utente configurato: esegui wgdash-passwd sul server."})
        try:
            good = check_login(user, pw)
        except Busy:
            return self._json(503, {"error": "Server occupato, riprova tra qualche secondo."})
        except LoginProblem as exc:
            return self._json(exc.status, {"error": exc.msg})
        if good:
            token = new_session(good["user"], good["src"])
            audit_event("login_ok", good["user"], ip)
            cookies = [self._cookie(token, int(SESSION_HOURS * 3600))]
            if self.in_english():       # la scelta della lingua dura un anno dall'ultimo accesso: Safari tiene solo 7 giorni i cookie scritti dalla pagina
                cookies.append("wgdash-lang=en; Path=/; SameSite=Lax; Max-Age=31536000" + ("; Secure" if SECURE_COOKIE else ""))
            return self._json(200, {"ok": True}, extra={"Set-Cookie": cookies})
        register_fail(ip)
        on, emerg = ldap_state()
        known = (user.lower() == emerg.lower()) if on else (user in load_users())
        audit_event("login_fail", user if known else "(utente sconosciuto)", ip)
        print("login fallito da %s" % ip, flush=True)     # per journalctl / fail2ban; niente nomi o password
        time.sleep(0.5)
        self._json(401, {"error": "Utente o password non corretti."})

    def log_message(self, fmt, *args):  # niente log per ogni richiesta
        pass


class LimitedServer(ThreadingHTTPServer):
    """Un thread per connessione, ma al massimo 128 insieme: oltre, la connessione viene chiusa subito."""
    daemon_threads = True
    request_queue_size = 128
    _slots = threading.BoundedSemaphore(128)
    _per_ip = collections.Counter()
    _per_ip_lock = threading.Lock()
    PER_IP_MAX = 32             # connessioni contemporanee da uno stesso indirizzo

    def process_request(self, request, client_address):
        ip = client_address[0]
        with self._per_ip_lock:
            if self._per_ip[ip] >= self.PER_IP_MAX:
                self.shutdown_request(request)
                return
            self._per_ip[ip] += 1
        if not self._slots.acquire(blocking=False):
            self._done_ip(ip)
            self.shutdown_request(request)
            return
        super().process_request(request, client_address)

    def busy(self, ip):
        return self._per_ip.get(ip, 0)

    def _done_ip(self, ip):
        with self._per_ip_lock:
            self._per_ip[ip] -= 1
            if self._per_ip[ip] <= 0:
                del self._per_ip[ip]

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._slots.release()
            self._done_ip(client_address[0])


def main():
    global httpd
    load_state()
    pos_load()
    nets_load()
    ses_load()
    sys_load()
    speed_load()
    uso_load()
    threading.Thread(target=sampler, daemon=True).start()
    threading.Thread(target=temp_reader, daemon=True).start()
    threading.Thread(target=prober, daemon=True).start()
    httpd = LimitedServer((HOST, PORT), Handler)

    def stop(signum, frame):  # noqa: ARG001
        threading.Thread(target=httpd.shutdown, daemon=True).start()
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)

    st = geo.status()
    print("wgdash in ascolto su http://%s:%d (interfaccia %s) - geolocalizzazione: %s"
          % (HOST, PORT, IFACE, "attiva" if st["available"] else "non attiva (%s)" % st["reason"]), flush=True)
    if not load_users():
        print("ATTENZIONE: nessun utente in %s - esegui wgdash-passwd" % USERS_FILE, flush=True)
    try:
        httpd.serve_forever()
    finally:
        save_state()
        nets_save()
        ses_save()
        sys_save()


if __name__ == "__main__":
    main()
