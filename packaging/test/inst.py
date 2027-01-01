#!/usr/bin/env python3
"""Istanza di prova di wgdash: python3 inst.py SRC PORT MAX_FAILS DIR  (resta in primo piano; uccidere il gruppo per fermarla)"""
import importlib.machinery, importlib.util, os, subprocess, sys, time
src, port, maxf, tmp = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
os.makedirs(tmp, exist_ok=True)
for d in ("bk", "etc", "state", "run", "conf"):
    os.makedirs(os.path.join(tmp, d), exist_ok=True)
wg = "/usr/bin/wg"
FAKEWG = r"""#!/usr/bin/env python3
import os, re, subprocess, sys
a = sys.argv[1:]
if a and a[0] in ("genkey", "genpsk", "pubkey"):
    os.execv("/usr/bin/wg", ["wg"] + a)
if a and a[0] == "syncconf":
    sys.stdin.read() if not sys.stdin.isatty() else None; sys.exit(0)
if a and a[0] == "show":
    sub = a[2] if len(a) > 2 else ""
    if sub == "public-key":
        print("U0VSVkVSUFVCS0VZU0VSVkVSUFVCS0VZU0VSVkVSUFU="); sys.exit(0)
    if sub == "listen-port":
        print("51820"); sys.exit(0)
    peers = []
    try:
        cur = None
        for line in open(os.environ["WGDASH_CONF"], encoding="utf-8"):
            l = line.strip()
            if l == "[Peer]":
                cur = {}; peers.append(cur)
            elif l.startswith("[") or l.startswith("#~"):
                cur = None
            elif cur is not None and "=" in l and not l.startswith("#"):
                k, v = (x.strip() for x in l.split("=", 1))
                if k == "PublicKey": cur["key"] = v
                elif k == "AllowedIPs": cur["ips"] = v.replace(" ", "")
                elif k == "PersistentKeepalive": cur["ka"] = v
    except OSError:
        pass
    import json, time                       # fw.json (facoltativo): {"10.0.0.2": {"rx": n, "tx": n, "hs": secondi fa, "ep": "ip:porta"}}
    try: FW = json.load(open(os.path.join(os.path.dirname(os.environ["WGDASH_CONF"]), "..", "fw.json")))
    except (OSError, ValueError): FW = {}
    st = lambda p: FW.get(p.get("ips", "").split("/")[0], {})
    for p in peers:
        if not p.get("key"): continue
        k = p["key"]
        if sub == "peers": print(k)
        elif sub == "transfer": print("%s\t%d\t%d" % (k, st(p).get("rx", 1000), st(p).get("tx", 2000)))
        elif sub == "latest-handshakes": print("%s\t%d" % (k, time.time() - st(p)["hs"] if "hs" in st(p) else 0))
        elif sub == "endpoints": print("%s\t%s" % (k, st(p).get("ep", "(none)")))
        elif sub == "allowed-ips": print("%s\t%s" % (k, p.get("ips", "").replace(",", " ")))
        elif sub == "persistent-keepalive": print("%s\t%s" % (k, p.get("ka", "off")))
    sys.exit(0)
sys.exit(0)
"""
def run(*a, inp=None): return subprocess.run(a, input=inp, capture_output=True, text=True).stdout.strip()
fakewg = os.path.join(tmp, "fakewg")
open(fakewg, "w").write(FAKEWG)
fq = os.path.join(tmp, "fakequick"); open(fq, "w").write("#!/bin/bash\n[ \"$1\" = strip ] && exec /usr/bin/wg-quick strip \"$2\"\nexit 0\n")
fip = os.path.join(tmp, "fakeip"); open(fip, "w").write("#!/bin/bash\nexit 0\n")
conf = os.path.join(tmp, "conf", "wg0.conf"); names = os.path.join(tmp, "etc", "peers.json")
nc = os.path.join(tmp, "names"); open(nc, "w").write("#!/bin/bash\nexec python3 %s/wgdash-names %s %s >/dev/null\n" % (src, conf, names))
for f in (fakewg, fq, fip, nc): os.chmod(f, 0o755)
if not os.path.exists(conf):
  with open(conf, "w") as f:
      f.write("[Interface]\nPrivateKey = %s\nAddress = 10.0.0.1/24\nListenPort = 51820\nMTU = 1280\n" % run(wg, "genkey"))
      for i, n in ((2, "Telefono Mario"), (3, "Portatile <b>lavoro</b>")):
          f.write("\n[Peer]\n# friendly_name = %s\n# note = segreta-%d\nPublicKey = %s\nAllowedIPs = 10.0.0.%d/32\n" % (n, i, run(wg, "pubkey", inp=run(wg, "genkey") + "\n"), i))
os.chmod(conf, 0o600)
env = dict(os.environ, WGDASH_CONF=conf, WGDASH_WG=fakewg, WGDASH_WGQUICK=fq, WGDASH_NAMES_CMD=nc, WGDASH_NAMES=names,
           WGDASH_BACKUP_DIR=os.path.join(tmp, "bk"), WGDASH_AUDIT=os.path.join(tmp, "audit.log"), WGDASH_IP=fip,
           WGDASH_SETTINGS=os.path.join(tmp, "etc", "settings.json"), WGDASH_VPN_STATE=os.path.join(tmp, "vpn.json"), WGDASH_WEB_USER="root",
           WGDASH_USERS=os.path.join(tmp, "etc", "users.json"), WGDASH_LDAP=os.path.join(tmp, "etc", "ldap.json"),
           WGDASH_LDAP_SECRET=os.path.join(tmp, "etc", "ldap.secret"), WGDASH_OFFSITE=os.path.join(tmp, "etc", "offsite.json"),
           WGDASH_LDAP_CA=os.path.join(tmp, "etc", "ldap-ca.pem"), WGDASH_LDAP_SEEN=os.path.join(tmp, "etc", "ldap_seen.json"),
           WGDASH_CHECKMK=os.path.join(tmp, "etc", "checkmk.json"), WGDASH_READTOKEN=os.path.join(tmp, "etc", "readtoken.json"), WGDASH_SOCK=os.path.join(tmp, "run", "helper.sock"),
           WGDASH_STATE=os.path.join(tmp, "state"), WGDASH_PORT=port, WGDASH_HOST="127.0.0.1", WGDASH_MAX_FAILS=maxf, WGDASH_DIRECT_WG="1",
           WGDASH_CLIENTS=os.path.join(tmp, "clients"))
os.environ.update(env)
loader = importlib.machinery.SourceFileLoader("helper", os.path.join(src, "wgdash-helper"))
spec = importlib.util.spec_from_loader("helper", loader); H = importlib.util.module_from_spec(spec); loader.exec_module(H)
open(os.path.join(tmp, "etc", "settings.json"), "w").write('{"endpoint": "vpn.example.it:51820"}\n')
U = {"admin": H.make_hash("password-di-prova-123")}
if os.environ.get("WGT_LDAP") == "1":
    U["locale2"] = H.make_hash("altra-password-locale-9")
H.users_save(U)
subprocess.run([nc])
log = open(os.path.join(tmp, "inst.log"), "a")
h = subprocess.Popen(["python3", os.path.join(src, "wgdash-helper")], env=env, stdout=log, stderr=subprocess.STDOUT)
time.sleep(1)
a = subprocess.Popen(["python3", "-I", os.environ.get("WGT_APP") or os.path.join(src, "app.py")], env=env, stdout=log, stderr=subprocess.STDOUT)
print("pronta", h.pid, a.pid, flush=True)
a.wait(); h.kill()
