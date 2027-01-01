#!/usr/bin/env python3
"""Finto Checkmk 2.5 per le prove: python3 finto_checkmk.py PORTA [modo]
Risponde solo a POST /monitoring/check_mk/api/1.0/domain-types/service/collections/all con l'intestazione e il corpo che vuole quello
vero (sorgente 2.5.0, cmk/gui/openapi/endpoints/service e cmk/gui/fields/utils.py), applicando davvero il filtro richiesto.
modo: ok | fermo (servizi non aggiornati) | senza (nessuna temperatura) | lento (non risponde) | matto (risposta che non e' JSON).
Il modo si cambia anche in corsa scrivendolo nel file indicato da FINTO_MODO."""
import json, os, re, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

USER, SECRET = "dashboard", "segreto-di-prova-1"


def rows(mode):
    now, stale = time.time(), 9.0 if mode == "fermo" else 0.4
    out = []

    def add(host, desc, text, perf):
        out.append({"host_name": host, "description": desc, "plugin_output": text, "perf_data": perf, "last_check": int(now - (4000 if mode == "fermo" else 25)), "staleness": stale})
    for host, vmid, node in (("vpn-server", 101, "pve-node3"), (os.uname().nodename.split(".")[0], 104, "pve-node3"), ("nas", 102, "pve-node1"), ("dns", 103, "pve-node3")):
        add(host, "Proxmox VE VM Info", "VM ID: %d, Status: running, Type: %s, Host: %s, Up since 2026-12-24 10:11:12" % (vmid, "lxc" if vmid == 103 else "qemu", node), "uptime=2300;;;;")
    if mode != "senza":
        add("pve-node3", "CPU Package Temp", "CPU Package: 47.0 C", "temperature=%.1f;80;90" % (47 + (now // 60) % 4))
        add("pve-node1", "CPU Package Temp", "CPU Package: 58.0 C", "temperature=58;80;90")
    add("pve-node3", "Temperature Zone 0", "28 °C", "temp=27.8;70;80")
    add("pve-node3", "SMART sda Temp", "61 °C", "temp=61;70;80")
    add("nas", "Disk Temp sdb", "39 °C", "temp=39;50;55")
    add("pve-node3", "CPU load", "15 min load: 0.4", "load1=0.4;;;0;4")
    return out


def match(expr, r):
    op = expr["op"]
    if op in ("and", "or"):
        return (all if op == "and" else any)(match(e, r) for e in expr["expr"])
    left, right = str(r[expr["left"]]), expr["right"]
    return {"=": left == right, "~": bool(re.search(right, left)), "~~": bool(re.search(right, left, re.I))}[op]


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def answer(self, code, obj):
        b = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        try:
            self.end_headers()
            self.wfile.write(b)
        except OSError:                 # chi chiedeva si e' stancato di aspettare
            pass

    def do_POST(self):
        mode = MODE
        try:
            mode = open(os.environ["FINTO_MODO"]).read().strip() or MODE
        except (KeyError, OSError):
            pass
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if mode == "lento":
            time.sleep(30)
        if not self.path.startswith("/monitoring/"):
            return self.answer(404, b"<html>404</html>")
        if self.path != "/monitoring/check_mk/api/1.0/domain-types/service/collections/all":
            return self.answer(404, {"title": "Not found"})
        if self.headers.get("Authorization") != "Bearer %s %s" % (USER, SECRET):
            return self.answer(401, {"title": "Unauthorized", "status": 401})
        if self.headers.get("Accept") != "application/json" or self.headers.get("Content-Type") != "application/json":
            return self.answer(415, {"title": "Content type not valid"})
        if mode == "matto":
            return self.answer(200, b"<html>una pagina qualunque</html>")
        q = json.loads(body)
        got = [r for r in rows(mode) if match(q["query"], r)]
        self.answer(200, {"id": "service", "domainType": "service", "links": [], "extensions": {"unreachable_sites": []},
                          "value": [{"domainType": "service", "id": r["host_name"] + ":" + r["description"], "title": "", "links": [], "members": {},
                                     "extensions": {c: r[c] for c in q["columns"]}} for r in got]})


MODE = sys.argv[2] if len(sys.argv) > 2 else "ok"
if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1" if len(sys.argv) < 4 else sys.argv[3], int(sys.argv[1])), H).serve_forever()
