#!/usr/bin/env python3
"""Fuzzing dell'helper: input casuali/ostili alle operazioni, controllo dell'integrita' di wg0.conf dopo ognuna.

Va lanciato su una copia di prova (usa file temporanei, non tocca /etc). Richiede wireguard-tools per un
`wg-quick strip` reale (apt install wireguard-tools). Uso:  python3 tests/fuzz_helper.py [iterazioni] [seed]
"""
import base64
import importlib.machinery
import importlib.util
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
HELPER = os.environ.get("WGDASH_HELPER") or os.path.join(HERE, "..", "wgdash", "wgdash-helper")
N = int(sys.argv[1]) if len(sys.argv) > 1 else 3000
SEED = int(sys.argv[2]) if len(sys.argv) > 2 else random.randrange(10**6)
random.seed(SEED)
print("seed", SEED, "iterazioni", N)

tmp = tempfile.mkdtemp(prefix="wgfuzz")
conf = os.path.join(tmp, "wg0.conf")
for d in ("bk", "etc"):
    os.makedirs(os.path.join(tmp, d))
fakewg = os.path.join(tmp, "fakewg")
open(fakewg, "w").write("#!/bin/bash\ncase \"$1\" in genkey|genpsk|pubkey) exec /usr/bin/wg \"$@\";; show) [ \"$3\" = public-key ] && echo U0VSVkVSUFVCS0VZU0VSVkVSUFVCS0VZU0VSVkVSUFU= ; exit 0;; syncconf) cat >/dev/null; exit 0;; esac\n")
fakequick = os.path.join(tmp, "fakequick")
open(fakequick, "w").write("#!/bin/bash\n[ \"$1\" = strip ] && exec /usr/bin/wg-quick strip \"$2\"\nexit 0\n")
fakeip = os.path.join(tmp, "fakeip")
open(fakeip, "w").write("#!/bin/bash\nexit 0\n")
for f in (fakewg, fakequick, fakeip):
    os.chmod(f, 0o755)
wg = "/usr/bin/wg"


def genkey():
    return subprocess.run([wg, "genkey"], capture_output=True, text=True).stdout.strip()


def pubkey():
    return subprocess.run([wg, "pubkey"], input=genkey() + "\n", capture_output=True, text=True).stdout.strip()


with open(conf, "w") as f:
    f.write("[Interface]\nPrivateKey = %s\nAddress = 10.0.0.1/24\nListenPort = 51820\nMTU = 1280\n"
            "PostUp = iptables -A FORWARD -j ACCEPT\n"
            "PostUp = iptables -t mangle -A FORWARD -o %%i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss 1240\n" % genkey())
    for i in (2, 3):
        f.write("\n[Peer]\n# friendly_name = Base-%d\nPublicKey = %s\nPresharedKey = %s\nAllowedIPs = 10.0.0.%d/32\nPersistentKeepalive = 10\n"
                % (i, pubkey(), subprocess.run([wg, "genpsk"], capture_output=True, text=True).stdout.strip(), i))
os.chmod(conf, 0o600)
os.environ.update(WGDASH_CONF=conf, WGDASH_WG=fakewg, WGDASH_WGQUICK=fakequick, WGDASH_NAMES_CMD="/bin/true", WGDASH_BACKUP_DIR=os.path.join(tmp, "bk"),
                  WGDASH_AUDIT=os.path.join(tmp, "audit.log"), WGDASH_IP=fakeip, WGDASH_SETTINGS=os.path.join(tmp, "etc", "settings.json"),
                  WGDASH_VPN_STATE=os.path.join(tmp, "vpn.json"), WGDASH_WEB_USER="root", WGDASH_USERS=os.path.join(tmp, "etc", "users.json"),
                  WGDASH_LDAP=os.path.join(tmp, "etc", "ldap.json"), WGDASH_LDAP_SECRET=os.path.join(tmp, "etc", "ldap.secret"),
                  WGDASH_OFFSITE=os.path.join(tmp, "etc", "offsite.json"), WGDASH_LDAP_CA=os.path.join(tmp, "etc", "ldap-ca.pem"), WGDASH_LDAP_SEEN=os.path.join(tmp, "etc", "ldap_seen.json"),
                  WGDASH_READTOKEN=os.path.join(tmp, "etc", "readtoken.json"), WGDASH_CHECKMK=os.path.join(tmp, "etc", "checkmk.json"))
loader = importlib.machinery.SourceFileLoader("helper", HELPER)
spec = importlib.util.spec_from_loader("helper", loader)
H = importlib.util.module_from_spec(spec)
loader.exec_module(H)

PIECES = ["\n", "\r", "\r\n", " ", " ", "\x85", "\x0b", "\x0c", "\x1c", "\x1d", "\x1e", "\x00", "\t", " ", "#", "=", "[Peer]", "[Interface]",
          "PostUp = id", "\nPostUp=id", "#~ [Peer]", "PublicKey = AAAA", "%", "%eth0", "/", ",", ";", "`id`", "$(id)", "‮", "​", "﻿",
          "名前", "é", "ａ", "0", "9", "a", "Z", "-", ".", "_", "(", ")", "+", ":", "::", "10.0.0.", "255", "0.0.0.0/0", "\U0001F600", "\ud800"[:0]]


def taint(valid):
    """Un valore valido con un pezzo ostile infilato in un punto a caso (i casi piu' insidiosi)."""
    i = random.randint(0, len(valid))
    return valid[:i] + random.choice(PIECES) + valid[i:]


def rname(prefix="Fz"):
    r = random.random()
    return "%s-%d" % (prefix, random.randint(0, 40)) if r < .45 else taint("%s-%d" % (prefix, random.randint(0, 40))) if r < .8 else rs()


def rs(maxlen=24):
    return "".join(random.choice(PIECES) for _ in range(random.randint(0, maxlen)))


def rany():
    return random.choice([None, True, False, 0, -1, 1, 65535, 3600, 1280, 1.5, 10**30, [], {}, [rs()], {"a": rs()}, rs(), rs(), rs(), rs()])


def rkey():
    r = random.random()
    if r < .4:
        return pubkey()
    if r < .6:
        return random.choice(["", "A" * 44, "A" * 43 + "=", base64.b64encode(bytes(32)).decode()])
    return rs(50) if r < .8 else rany()


def existing_key():
    t = open(conf).read()
    ks = re.findall(r"^(?:#~ )?PublicKey = (\S+)$", t, re.M)
    return random.choice(ks) if ks and random.random() < .8 else rkey()


def rip():
    return random.choice(["10.0.0.%d" % random.randint(0, 260), "10.0.0.%d" % random.randint(4, 120), taint("10.0.0.%d" % random.randint(4, 120)), rs(), "10.0.0.%d%s" % (random.randint(1, 254), rs(3)), None, "", rany()])


def rroutes():
    return random.choice(["10.0.0.0/24", "0.0.0.0/0, ::/0", rs(40), "10.%d.0.0/%d" % (random.randint(0, 300), random.randint(0, 40)),
                          ", ".join("10.%d.0.0/16" % i for i in range(random.randint(0, 70))), None, rany()])


def raddr():
    return random.choice(["10.0.0.1/24", "10.0.0.1/24", "10.9.%d.1/24" % random.randint(0, 255), "10.77.0.240/28", "192.168.%d.%d/%d" % (random.randint(0, 255), random.randint(0, 255), random.randint(16, 30)),
                          taint("10.0.0.1/24"), taint("10.77.0.240/28"), rs(20), "8.8.8.8/24", "10.0.0.1/8", None, rany()])


def fz_subnet():
    addr = raddr()
    try:
        pl = H.op_subnet_plan({"address": addr})
    except H.Fail:
        return H.op_set_subnet({"address": addr, "peers": rany()})
    peers = [{"public_key": p["key"], "ip": p["ip"] or "10.9.0.%d" % random.randint(2, 200)} for p in pl["peers"]]
    r = random.random()
    if r < .1 and peers:
        peers.pop(random.randrange(len(peers)))
    elif r < .2 and peers:
        peers.append(dict(random.choice(peers)))
    elif r < .35 and peers:
        random.choice(peers)["ip"] = taint(random.choice(peers)["ip"])
    elif r < .45 and len(peers) > 1:
        peers[0]["ip"] = peers[1]["ip"]
    return H.op_set_subnet({"address": addr, "peers": peers})


def ruser():
    return random.choice(["u%d" % random.randint(0, 9), "seed", taint("u1"), rs(10), "A" * random.randint(60, 70), rany()])


def rpw():
    return random.choice(["una-password-lunga-%d" % random.randint(0, 99), taint("una-password-lunga"), rs(30), "x" * random.randint(0, 20), "y" * 300, rany()])


class FakeSock:
    """Socket finto che restituisce byte scelti da noi: serve a provare il lettore BER con risposte LDAP ostili."""
    def __init__(self, data):
        self.data = data

    def settimeout(self, _t):
        pass

    def recv(self, n):
        out, self.data = self.data[:n], self.data[n:]
        return out

    def sendall(self, _d):
        pass

    def close(self):
        pass


def good_msgs():
    T, bs = H._tlv, H._bstr
    bind_ok = T(0x30, H._bint(1) + T(0x61, T(0x0a, b"\x00") + bs("") + bs("")))
    entry = T(0x30, H._bint(2) + T(0x64, bs("uid=a,dc=x") + T(0x30, T(0x30, bs("uid") + T(0x31, bs("a"))) + T(0x30, bs("memberOf") + T(0x31, bs("cn=g,dc=x") + bs("cn=h,dc=x"))))))
    done = T(0x30, H._bint(2) + T(0x65, T(0x0a, b"\x00") + bs("") + bs("")))
    return [bind_ok, entry + done]


def mutate_bytes(b):
    b = bytearray(b)
    for _ in range(random.randint(1, 6)):
        r = random.random()
        if not b:
            break
        i = random.randrange(len(b))
        if r < .35:
            b[i] = random.randrange(256)
        elif r < .5:
            del b[i:i + random.randint(1, 4)]
        elif r < .65:
            b[i:i] = bytes(random.randrange(256) for _ in range(random.randint(1, 4)))
        elif r < .8:
            b[i] = random.choice([0x80, 0x81, 0x82, 0x84, 0x88, 0xff, 0x1f, 0x00])
        else:
            b = b[:i]
    return bytes(b)


def fz_ber():
    """Il lettore LDAP deve reagire a qualsiasi byte solo con LdapError (mai altre eccezioni, mai attese infinite)."""
    base = random.choice(good_msgs())
    data = mutate_bytes(base) if random.random() < .85 else bytes(random.randrange(256) for _ in range(random.randint(0, 60)))
    c = H.LdapConn.__new__(H.LdapConn)
    c.mid, c.deadline, c.sock = 0, __import__("time").time() + 5, FakeSock(data)
    try:
        if random.random() < .5:
            c.bind("uid=a,dc=x", "pw")
        else:
            c.search("dc=x", 2, H._f_eq("uid", "a"), ["uid"])
    except H.LdapError:
        pass


def fz_ldap_cfg():
    d = {"uri": random.choice(["ldaps://127.0.0.1:1", "ldap://127.0.0.1:1", taint("ldaps://127.0.0.1:1"), rs(20), rany()]),
         "base_dn": random.choice(["cn=users,dc=x", taint("dc=x"), rs(20), rany()]), "group_dn": random.choice(["cn=g,dc=x", taint("cn=g"), rs(20), rany()]),
         "bind_dn": random.choice(["uid=s,dc=x", rs(20), rany()]), "bind_password": random.choice(["pw-di-ricerca-1", rs(10), "z" * 300, rany()]),
         "user_attr": random.choice(["uid", "cn", taint("uid"), rs(8), rany()]), "emergency_user": random.choice(["seed", "u1", rs(6), "", rany()]),
         "ca_pem": random.choice([None, "", rs(40), "-----BEGIN CERTIFICATE-----\n" + rs(30) + "\n-----END CERTIFICATE-----", rany()]),
         "enabled": random.choice([False, False, True, rany()]), "test_user": random.choice(["alice", rs(8), rany()]), "test_password": random.choice(["password-di-prova-1", "", rs(8), rany()]),
         "actor": "fz"}
    for k in random.sample(list(d), random.randint(0, 4)):
        d.pop(k, None)
    return random.choice([H.op_ldap_set, H.op_ldap_test, H.op_ldap_login, H.op_ldap_get])(d)


def fz_offsite():
    """Copie su NAS e syslog: cartelle e host ostili. Nessuna cartella ammessa deve essere raggiungibile da qui."""
    d = {"copy_enabled": random.choice([False, True, rany()]),
         "copy_dir": random.choice(["/etc", "/", "relativo", "//etc", "/var/lib/x", "/proc/1", "/dev/shm", "/tmp/..", taint("/nas"), rs(20), "a" * 500, rany()]),
         "copy_keep": random.choice([5, 30, 365, 0, -1, True, "30", rany()]),
         "syslog_enabled": random.choice([False, True, rany()]),
         "syslog_host": random.choice(["", "127.0.0.1", "::1", "a b", "host;ls", "$(id)", "x" * 300, taint("127.0.0.1"), rs(12), rany()]),
         "syslog_port": random.choice([514, 0, 70000, "514", True, rany()]), "syslog_proto": random.choice(["udp", "tcp", "x", rany()]),
         "what": random.choice(["copy", "syslog", "x", rany()]), "actor": "fz"}
    for k in random.sample(list(d), random.randint(0, 4)):
        d.pop(k, None)
    fn = random.choice([H.op_offsite_set, H.op_offsite_test, H.op_offsite_get, H.op_offsite_copy_now])
    if fn is H.op_offsite_test and d.get("what") == "syslog" and d.get("syslog_host") not in ("127.0.0.1", "::1", None):
        d["syslog_host"] = "127.0.0.1"                 # niente risoluzioni DNS in rete durante il fuzz
    return fn(d)


def fz_readtoken():
    """Token di sola lettura. Reti e etichette ostili; il file deve restare valido e senza il token in chiaro."""
    d = {"allowed": random.choice(["", "192.168.1.20", "192.168.1.0/24, 10.0.0.0/8", "0.0.0.0/0", "::/0", "1.2.3.4/33", "a,b", ",,,", " " * 50,
                                   ["10.0.0.1"] * 20, ["10.0.0.1", 5], taint("10.0.0.1"), rs(30), "x" * 600, rany()]),
         "label": random.choice(["sondanet", "", "x" * 200, taint("sonda"), rs(20), rany()]), "actor": random.choice(["fz", rany()])}
    for k in random.sample(list(d), random.randint(0, 2)):
        d.pop(k, None)
    fn = random.choice([H.op_readtoken_create, H.op_readtoken_get, H.op_readtoken_revoke])
    res = fn(d)
    if fn is H.op_readtoken_create:
        raw = open(os.environ["WGDASH_READTOKEN"], encoding="utf-8").read()
        if res["token"] in raw or not re.fullmatch(r"wgro_[A-Za-z0-9_\-]{43}", res["token"]):
            raise AssertionError("token in chiaro nel file o formato inatteso")
        if any(unicodedata.category(ch) in ("Cc", "Cf", "Zl", "Zp") and ch != "\n" for ch in raw):
            raise AssertionError("caratteri nascosti in readtoken.json")
    return res


def fz_checkmk():
    """Collegamento a Checkmk. Indirizzi e segreti ostili; il file resta 0600, valido e senza caratteri nascosti."""
    d = {"url": random.choice(["", "http://127.0.0.1:9/monitoring", "http://127.0.0.1:9/m/../x", "http://u:p@127.0.0.1:9/m", "https://[::1]:9/m", "http://127.0.0.1:99999/m", "file:///etc/passwd",
                               taint("http://127.0.0.1:9/m"), rs(40), "http://" + "a" * 500, rany()]),
         "user": random.choice(["dashboard", "", "a b", taint("dash"), "x" * 80, rany()]), "secret": random.choice(["segreto", "", taint("seg"), "x" * 300, "a\r\nX: 1", rany()]),
         "host": random.choice(["", "vpn-server", taint("vpn"), "x" * 200, rany()]), "actor": random.choice(["fz", rany()])}
    for k in random.sample(list(d), random.randint(0, 2)):
        d.pop(k, None)
    fn = random.choice([H.op_checkmk_set, H.op_checkmk_get, H.op_checkmk_state])
    if random.random() < 0.2:                          # file rovinato a mano
        with open(H.CHECKMK_FILE, "w", encoding="utf-8") as f:
            f.write(random.choice(["", "{", "[]", "5", '{"url":5}', '{"url":"http://127.0.0.1:9/m","user":"u","secret":"s","host":[1]}', rs(50)]))
    res = fn(d)
    if "secret" in res or (isinstance(d.get("secret"), str) and len(d["secret"]) > 6 and d["secret"] in str(res)):
        raise AssertionError("segreto di Checkmk nella risposta")
    return res


def fz_checkmk_answer():
    """Cio' che risponde Checkmk e' testo di altri: qualunque cosa dica, si legge o si rifiuta con una frase."""
    row = lambda: {"host_name": random.choice(["vpn", "nodo", rs(10), taint("vpn")]), "description": random.choice(["Proxmox VE VM Info", "CPU Package Temp", "SMART Temp", taint("CPU temp"), rs(12)]),
                   "plugin_output": random.choice(["Type: qemu, Host: nodo", "Host: " + rs(20), taint("Host: x"), ""]), "last_check": random.choice([0, 1, int(time.time()), 10 ** 12, -5]), "staleness": random.choice([0, 0.5, 9e9]),
                   "perf_data": random.choice(["temperature=51;;100", "temp=1e999", "temperature=-5;80;90", "'a b'=5 temperature=60;;x", "=" * 50, rs(30), taint("temperature=5")])}
    answer = random.choice([lambda: json.dumps({"value": [{"extensions": row()} for _ in range(random.randint(0, 6))]}), lambda: json.dumps({"value": [rany(), {"extensions": rany()}]}), lambda: rs(60)])()

    class Reply:                                       # al posto della connessione: la risposta passa da checkmk_ask, com'e' davvero
        status = 200

        def __init__(self, *a, **k):
            pass

        def request(self, *a):
            pass

        def getresponse(self):
            return self

        def read(self, n):
            return answer.encode("utf-8", "replace")

        def close(self):
            pass
    keep = H.http.client.HTTPConnection
    H.http.client.HTTPConnection = Reply
    try:
        got = H.checkmk_read({"url": "http://127.0.0.1:9/m", "user": "u", "secret": "s", "host": random.choice(["", "vpn", "nodo"])})
    finally:
        H.http.client.HTTPConnection = keep
    if not 0 < got["c"] < 130 or any(unicodedata.category(ch) in ("Cc", "Cf", "Zl", "Zp") for v in got.values() if isinstance(v, str) for ch in v):
        raise AssertionError("lettura impossibile o con caratteri nascosti: %r" % got)
    return got


OPS = [
    fz_checkmk, fz_checkmk_answer,
    fz_readtoken,
    fz_offsite,
    fz_ber, fz_ber, fz_ldap_cfg,
    lambda: H.op_add({"name": rname(), "public_key": rkey(), "preshared_key": rkey(), "client_allowed_ips": rroutes(), "ip": rip()}),
    lambda: H.op_rename({"public_key": existing_key(), "name": rname("Rn")}),
    lambda: H.op_note({"public_key": existing_key(), "note": random.choice([rs(60), "n" * random.randint(0, 130), taint("nota di prova"), "nota ok", rany()])}),
    lambda: H.op_client_routes({"public_key": existing_key(), "client_allowed_ips": rroutes()}),
    lambda: H.op_suspend({"public_key": existing_key()}),
    lambda: H.op_resume({"public_key": existing_key()}),
    lambda: H.op_rekey({"public_key": existing_key(), "new_public_key": rkey(), "preshared_key": rkey()}),
    lambda: H.op_remove({"public_key": existing_key()}) if random.random() < .35 else H.op_note({"public_key": existing_key(), "note": "x"}),
    lambda: H.op_set_server({"mtu": random.choice([1280, 1400, rany()]), "keepalive": random.choice([10, 25, rany(), None]), "listen_port": random.choice([33123, 40000, rany(), None])}),
    lambda: H.op_set_server({"endpoint_host": random.choice(["5.5.5.5", "host.example.org", rs(12), taint("5.5.5.5"), rany(), None]), "public_port": random.choice([None, 51000, rany()]),
                              "mtu": random.choice([None, 1300, rany()]), "keepalive": random.choice([None, 20, rany()]), "listen_port": random.choice([None, 41000, rany()])}),
    lambda: H.op_rotate_server({}),
    lambda: H.op_unlock_server({"confirm": random.choice(["SBLOCCO", "SBLOCCO", "sblocco", rs(8), rany(), None]), "actor": "fz"}),
    lambda: H.op_lock_server({"actor": "fz"}),
    lambda: H.op_set_settings({"endpoint": random.choice(["a.example:1234", taint("a.example:1234"), rs(30), rany()]), "dns": random.choice([["1.1.1.1"], [taint("1.1.1.1")], [taint("fe80::1")], [rs(12)], rany()]),
                               "mtu": random.choice([1280, rany()]), "keepalive": random.choice([25, rany()]), "allowed_ips": random.choice(["0.0.0.0/0", rs(30), rany()]),
                               "quality_probe": random.choice([True, rany()]), "quality_interval": random.choice([30, rany()])}),
    lambda: H.op_set_settings({"sondanet_url": random.choice(["https://192.168.1.20:8443", "http://sonda", "", taint("https://h"), "javascript:x", rs(30), rany()])}),
    lambda: H.op_backup_diff({"name": random.choice(["wg0.conf.20260101-000000", rs(30), rany()])}),
    lambda: H.op_audit_search({"q": rs(20), "action": rs(5), "limit": rany(), "offset": rany()}),
    lambda: H.op_set_peer_ip({"public_key": existing_key(), "ip": rip()}),
    lambda: H.op_rotate_psk({"public_key": existing_key(), "preshared_key": rkey()}),
    lambda: H.op_bulk({"action": random.choice(["suspend", "resume", "remove" if random.random() < .15 else "resume", rany()]),
                       "keys": random.choice([[existing_key() for _ in range(random.randint(0, 4))], [rkey()], rany(), [existing_key()] * 3])}),
    fz_subnet,
    lambda: H.op_user_create({"name": ruser(), "new_password": rpw(), "actor": "seed"}),
    lambda: H.op_user_password({"name": ruser(), "new_password": rpw(), "actor": "seed"}),
    lambda: H.op_user_delete({"name": ruser(), "actor": random.choice(["seed", "u1", rany()])}),
    lambda: H.op_audit_event({"event": random.choice(["login_ok", "login_fail", rs(5), rany()]), "ip": random.choice(["1.2.3.4", rs(10), rany()]), "user": random.choice([rs(10), rany()])}),
]

BASE_DANG = None


def dang(t):
    t = re.sub(r"(--set-mss\s+)\d+", r"\1N", t)           # il valore MSS cambia legittimamente con l'MTU
    return sorted(l.strip() for l in t.split("\n") if re.match(r"^\s*(PostUp|PostDown|PreUp|PreDown|SaveConfig|Table|FwMark|DNS)\b", l, re.I))


def check_invariants(label):
    t = open(conf, encoding="utf-8").read()
    probs = []
    if len(t.split("\n")) != len(t.splitlines()) + (0 if t.endswith("\n") else 1) - (0) and len(t.split("\n")) - 1 != len(t.splitlines()):
        probs.append("a capo Unicode nascosti: split=%d splitlines=%d" % (len(t.split("\n")), len(t.splitlines())))
    bad = [ch for ch in t if unicodedata.category(ch) in ("Cc", "Cf", "Zl", "Zp") and ch not in "\n\t"]
    if bad:
        probs.append("caratteri nascosti nel file: %r" % bad[:3])
    if dang(t) != BASE_DANG:
        probs.append("direttive pericolose cambiate: %s" % dang(t))
    ok = re.compile(r"^(#.*|\s*|\[(Interface|Peer)\]|#~ .*|(PrivateKey|PublicKey|PresharedKey|AllowedIPs|PersistentKeepalive|Address|ListenPort|MTU|PostUp|PostDown) *= *\S.*)$")
    stray = [l for l in t.split("\n") if not ok.match(l)]
    if stray:
        probs.append("righe estranee: %r" % stray[:2])
    r = subprocess.run(["/usr/bin/wg-quick", "strip", conf], capture_output=True, text=True)
    if r.returncode != 0:
        probs.append("wg-quick strip fallisce: %s" % r.stderr.strip()[-100:])
    keys = re.findall(r"^PublicKey = (\S+)$", t, re.M)
    if len(keys) != len(set(keys)):
        probs.append("chiavi pubbliche duplicate")
    ips = re.findall(r"^AllowedIPs = (\S+)$", t, re.M)
    if len(ips) != len(set(ips)):
        probs.append("AllowedIPs duplicati: %s" % ips)
    try:
        import ipaddress
        text_, sections_ = H.load()
        iface_ = H.interface_network(sections_)
        n_peers = len(H.all_peers(sections_))
        if n_peers > H.max_peers(iface_):
            probs.append("troppi dispositivi: %d > limite %d della rete %s" % (n_peers, H.max_peers(iface_), iface_.network))
        for a in re.findall(r"^#?~? ?AllowedIPs = (\S+?)(?:/32)?(?:,|$)", t, re.M):
            ipa = ipaddress.ip_address(a)
            if ipa in iface_.network and (ipa == iface_.network.network_address or ipa == iface_.network.broadcast_address or ipa == iface_.ip):
                probs.append("un dispositivo ha un indirizzo riservato (rete/broadcast/server): %s" % a)
    except Exception as exc:  # noqa: BLE001
        probs.append("controllo del limite non riuscito: %s" % exc)
    if oct(os.stat(conf).st_mode & 0o777) != "0o600":
        probs.append("permessi di wg0.conf non 600")
    try:
        import json
        lf = os.path.join(tmp, "etc", "ldap.json")
        if os.path.exists(lf):
            ld = json.load(open(lf))
            if not isinstance(ld, dict):
                probs.append("ldap.json non valido")
            elif "pw-di-ricerca-1" in open(lf).read():
                probs.append("la password dell'account di ricerca e' finita in ldap.json")
            elif ld.get("enabled") is True:
                probs.append("LDAP attivato senza una directory reale (la prova non puo' riuscire)")
        sf = os.path.join(tmp, "etc", "ldap.secret")
        if os.path.exists(sf) and oct(os.stat(sf).st_mode & 0o777) != "0o600":
            probs.append("permessi di ldap.secret non 600")
    except Exception as exc:  # noqa: BLE001
        probs.append("file LDAP illeggibile: %s" % exc)
    try:
        import json
        uf = os.path.join(tmp, "etc", "users.json")
        u = json.load(open(uf))
        if not isinstance(u, dict) or not u:
            probs.append("users.json vuoto o non valido")
        elif any(not (isinstance(v, str) and v.startswith("scrypt$")) for v in u.values()):
            probs.append("users.json: hash non valido")
        elif len({k.lower() for k in u}) != len(u):
            probs.append("users.json: nomi duplicati (maiuscole)")
        if oct(os.stat(uf).st_mode & 0o777) != "0o640":
            probs.append("permessi di users.json non 640")
    except Exception as exc:  # noqa: BLE001
        probs.append("users.json illeggibile: %s" % exc)
    return probs


def srv_snapshot():
    """Parametri del server (chiave privata, indirizzo, porta, MTU, keepalive) + numero di dispositivi + endpoint salvato."""
    text, sections = H.load()
    try:
        ep = H.settings_read().get("endpoint")
    except Exception:  # noqa: BLE001
        ep = None
    return H.server_params(sections), H.peer_count(text, sections), ep, H.unlock_left()


BASE_DANG = dang(open(conf).read())
H.users_save({"seed": H.make_hash("una-password-lunga-0")})
fails = internal = ok_ops = 0
seen = set()
for i in range(N):
    idx = random.randrange(len(OPS))
    before = srv_snapshot()
    try:
        OPS[idx]()
        ok_ops += 1
    except H.Fail:
        pass
    except Exception as exc:  # noqa: BLE001
        internal += 1
        sig = (idx, type(exc).__name__, str(exc)[:60])
        if sig not in seen:
            seen.add(sig)
            print("ERRORE INTERNO op#%d: %s: %s" % (idx, type(exc).__name__, exc))
    probs = check_invariants(idx)
    after = srv_snapshot()
    # VINCOLO: con almeno un dispositivo presente e SENZA una finestra di sblocco aperta prima dell'operazione i
    # parametri del server non cambiano mai (unica eccezione: l'endpoint pubblico, solo se era vuoto)
    if before[1] > 0 and not before[3] and before[0] != after[0]:
        probs.append("PARAMETRI DEL SERVER CAMBIATI con %d dispositivi presenti e server bloccato" % before[1])
    if before[1] > 0 and not before[3] and before[2] and before[2] != after[2]:
        probs.append("ENDPOINT CAMBIATO con dispositivi presenti e server bloccato")
    # la rete (Address) non cambia MAI con dispositivi presenti, nemmeno con lo sblocco
    if before[1] > 0 and before[0].get("address") != after[0].get("address") and after[1] > 0:
        probs.append("RETE DELLA VPN CAMBIATA con dispositivi presenti")
    # la finestra non sopravvive a zero dispositivi
    if after[1] == 0 and after[3]:
        probs.append("finestra di sblocco aperta senza dispositivi")
    if probs:
        fails += 1
        print("VIOLAZIONE dopo op#%d (iterazione %d): %s" % (idx, i, "; ".join(probs)))
        shutil.copy(conf, os.path.join(tmp, "violazione-%d.conf" % i))
        if fails > 5:
            break
        # ripristina uno stato sano per proseguire
        shutil.copy(sorted(os.path.join(tmp, "bk", f) for f in os.listdir(os.path.join(tmp, "bk")))[-1], conf)
print("operazioni riuscite: %d, errori interni: %d, violazioni: %d" % (ok_ops, internal, fails))
shutil.rmtree(tmp, ignore_errors=True) if fails == 0 else print("file di prova in", tmp)
sys.exit(1 if (fails or internal) else 0)
