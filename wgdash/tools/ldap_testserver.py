#!/usr/bin/env python3
"""Server LDAP finto per provare l'accesso LDAP di wgdash SENZA una vera directory (solo libreria standard).

NON e' un server LDAP vero: capisce solo bind semplice, ricerca (uguaglianza / presenza / AND / OR / NOT), StartTLS e
unbind, e conosce gli utenti e i gruppi del file JSON. Serve a provare la configurazione e ai test di sicurezza.

  python3 tools/ldap_testserver.py --data dati.json --cert server.pem --key server.key --port 6360            (LDAPS)
  python3 tools/ldap_testserver.py --data dati.json --cert server.pem --key server.key --port 3890 --starttls   (ldap:// + StartTLS)
  opzioni di prova ostili:  --evil huge|garbage|hang|anonok|slow

Formato di dati.json:
  {"svc": {"dn": "uid=svc,cn=sysaccounts,cn=etc,dc=ex,dc=lan", "password": "..."},
   "users": [{"dn": "uid=alice,cn=users,cn=accounts,dc=ex,dc=lan", "uid": "alice", "password": "...", "memberOf": ["cn=admins,cn=groups,cn=accounts,dc=ex,dc=lan"]}],
   "groups": [{"dn": "cn=admins,cn=groups,cn=accounts,dc=ex,dc=lan", "cn": "admins", "member": ["uid=alice,cn=users,cn=accounts,dc=ex,dc=lan"]}]}
"""
import argparse
import json
import socket
import socketserver
import ssl
import sys
import threading
import time


def blen(n):
    if n < 0x80:
        return bytes([n])
    b = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(b)]) + b


def tlv(tag, c):
    return bytes([tag]) + blen(len(c)) + c


def bint(n, tag=0x02):
    return tlv(tag, n.to_bytes((n.bit_length() + 8) // 8, "big", signed=True))


def bstr(v, tag=0x04):
    return tlv(tag, v if isinstance(v, bytes) else v.encode())


def read_tlv(buf, pos):
    tag, ln = buf[pos], buf[pos + 1]
    pos += 2
    if ln & 0x80:
        k = ln & 0x7f
        ln = int.from_bytes(buf[pos:pos + k], "big")
        pos += k
    return tag, buf[pos:pos + ln], pos + ln


def kids(c):
    out, p = [], 0
    while p < len(c):
        t, v, p = read_tlv(c, p)
        out.append((t, v))
    return out


def norm(dn):
    import re
    return re.sub(r"\s*([,+=])\s*", r"\1", dn.strip()).lower()


class Data:
    def __init__(self, path):
        d = json.load(open(path))
        self.svc = d["svc"]
        self.entries = {}
        self.pw = {norm(self.svc["dn"]): self.svc["password"]}
        for u in d.get("users", []):
            at = {"uid": [u["uid"]], "objectclass": ["person"], "memberof": u.get("memberOf", [])}
            self.entries[u["dn"]] = at
            self.pw[norm(u["dn"])] = u["password"]
        for g in d.get("groups", []):
            self.entries[g["dn"]] = {"cn": [g.get("cn", "g")], "objectclass": ["groupOfNames"], "member": g.get("member", [])}

    def match(self, flt, at):
        t, v = flt
        if t == 0xa3:
            k = kids(v)
            a, val = k[0][1].decode().lower(), k[1][1].decode()
            return any(x.lower() == val.lower() for x in at.get(a, []))
        if t == 0xa0:
            return all(self.match(x, at) for x in kids(v))
        if t == 0xa1:
            return any(self.match(x, at) for x in kids(v))
        if t == 0xa2:
            return not self.match(kids(v)[0], at)
        if t == 0x87:
            return v.decode().lower() in at
        return False


class H(socketserver.BaseRequestHandler):
    def setup(self):
        self.s = self.request
        self.bound = None
        self.buf = b""

    def recv_msg(self):
        while True:
            if len(self.buf) >= 2:
                ln, hl = self.buf[1], 2
                if ln & 0x80:
                    k = ln & 0x7f
                    if len(self.buf) < 2 + k:
                        pass
                    else:
                        ln, hl = int.from_bytes(self.buf[2:2 + k], "big"), 2 + k
                if hl > 2 or not (self.buf[1] & 0x80):
                    if len(self.buf) >= hl + ln:
                        m, self.buf = self.buf[:hl + ln], self.buf[hl + ln:]
                        return m
            chunk = self.s.recv(4096)
            if not chunk:
                return None
            self.buf += chunk

    def send(self, mid, op):
        self.s.sendall(tlv(0x30, bint(mid) + op))

    def result(self, tag, code, msg=""):
        return tlv(tag, tlv(0x0a, bytes([code])) + bstr("") + bstr(msg))

    def handle(self):
        ev = EVIL
        if ev == "hang":
            time.sleep(60)
            return
        if ev == "huge":
            self.s.sendall(b"\x30\x84\x7f\xff\xff\xff")
            time.sleep(1)
            return
        if ev == "garbage":
            self.s.sendall(b"\xde\xad\xbe\xef" * 8)
            return
        if STARTTLS:
            pass
        while True:
            try:
                m = self.recv_msg()
            except (OSError, ssl.SSLError):
                return
            if m is None:
                return
            try:
                _t, body, _p = read_tlv(m, 0)
                k = kids(body)
                mid = int.from_bytes(k[0][1], "big", signed=True)
                tag, val = k[1]
            except Exception:  # noqa: BLE001
                return
            if tag == 0x42:
                return
            if tag == 0x77 and STARTTLS and not isinstance(self.s, ssl.SSLSocket):
                self.send(mid, self.result(0x78, 0))
                self.s = CTX.wrap_socket(self.s, server_side=True)
                continue
            if tag == 0x60:
                kk = kids(val)
                dn, pw = kk[1][1].decode(), kk[2][1].decode()
                if ev == "anonok" and not pw:
                    self.bound = norm(dn)
                    self.send(mid, self.result(0x61, 0))
                    continue
                ok = pw != "" and DATA.pw.get(norm(dn)) == pw
                self.bound = norm(dn) if ok else None
                self.send(mid, self.result(0x61, 0 if ok else 49, "" if ok else "Invalid credentials"))
                if ev == "slow":
                    time.sleep(0.2)
                continue
            if tag == 0x63:
                if not self.bound:
                    self.send(mid, self.result(0x65, 50, "anonymous denied"))
                    continue
                kk = kids(val)
                base, scope = kk[0][1].decode(), kk[1][1][0]
                flt = kk[6]
                want = [a.decode().lower() for _t2, a in kids(kk[7][1])]
                n = 0
                for dn, at in DATA.entries.items():
                    inb = norm(dn) == norm(base) if scope == 0 else norm(dn).endswith(norm(base)) if scope == 2 else False
                    if inb and DATA.match(flt, at):
                        attrs = b"".join(tlv(0x30, bstr(a) + tlv(0x31, b"".join(bstr(x) for x in vals))) for a, vals in at.items() if (not want or a in want))
                        self.send(mid, tlv(0x64, bstr(dn) + tlv(0x30, attrs)))
                        n += 1
                self.send(mid, self.result(0x65, 0))
                continue
            self.send(mid, self.result(0x65, 2, "unsupported"))


class T(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def get_request(self):
        sock, addr = super().get_request()
        if not STARTTLS:
            sock = CTX.wrap_socket(sock, server_side=True, do_handshake_on_connect=False)
            sock.settimeout(10)
            try:
                sock.do_handshake()
            except (OSError, ssl.SSLError):
                sock.close()
                raise OSError("handshake")
        return sock, addr


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--cert", required=True)
    ap.add_argument("--key", required=True)
    ap.add_argument("--port", type=int, default=6360)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--starttls", action="store_true")
    ap.add_argument("--evil", default="")
    a = ap.parse_args()
    DATA, STARTTLS, EVIL = Data(a.data), a.starttls, a.evil
    CTX = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    CTX.load_cert_chain(a.cert, a.key)
    print("ldap_testserver su %s:%d (%s)" % (a.host, a.port, "StartTLS" if STARTTLS else "LDAPS"), flush=True)
    T((a.host, a.port), H).serve_forever()
