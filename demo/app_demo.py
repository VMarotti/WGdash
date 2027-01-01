#!/usr/bin/env python3
"""La vera app.py con posizioni, ping e temperatura inventati (la lancia demo.py) / the real app.py with made-up places, pings and temperature."""
import importlib.machinery, importlib.util, json, os, random, time
SRC = os.environ["WGDEMO_SRC"]
l = importlib.machinery.SourceFileLoader("app", os.path.join(SRC, "app.py")); A = importlib.util.module_from_spec(importlib.util.spec_from_loader("app", l)); l.exec_module(A)
IT, FR = {"iso_code": "IT", "names": {"en": "Italy"}}, {"iso_code": "FR", "names": {"en": "France"}}
CITY = {"1.2.3.10": (IT, "Milan", 45.4643, 9.1895), "1.2.3.20": (IT, "Bologna", 44.4938, 11.3387), "1.2.3.30": (IT, "Naples", 40.8522, 14.2681),
        "1.2.3.40": (IT, "Turin", 45.0705, 7.6868), "1.2.3.50": (IT, "Palermo", 38.1158, 13.3614), "1.2.3.60": (FR, "Paris", 48.8534, 2.3488)}
ORG = {"1.2.3.10": "Mobile One", "1.2.3.20": "Fibra Demo", "1.2.3.30": "Mobile Two", "1.2.3.40": "Fibra Demo", "1.2.3.50": "Mobile One", "1.2.3.60": "Hotel WiFi"}
class City:
    def get(self, ip): c = CITY.get(ip); return c and {"country": c[0], "city": {"names": {"en": c[1]}}, "location": {"latitude": c[2], "longitude": c[3], "accuracy_radius": 20}}
class Asn:
    def get(self, ip): return ip in ORG and {"autonomous_system_number": 64500, "autonomous_system_organization": ORG[ip]} or None
A.maxminddb = A.maxminddb or object(); A.geo.readers.update(city=City(), asn=Asn()); A.geo._refresh = lambda: None
RTT = {"10.0.0.2": 38, "10.0.0.3": 12, "10.0.0.4": 54, "10.0.0.5": 17, "10.0.0.6": 61}
def ping(t):
    r = RTT.get(t[1], 30) * random.uniform(.9, 1.15); return t[0], {"sent": 3, "recv": 3, "min": r * .95, "avg": r, "max": r * 1.1, "mdev": r * .04}
A.ping_once = ping; A.PING = A.PING or "ping"
def temp():
    while True: A.temp_box["v"] = {"state": "ok", "error": "", "reading": {"c": 46.0, "max": 90, "node": "pve-node1", "vm": "vpn-server", "service": "CPU Temp", "t": int(time.time())}}; time.sleep(30)
def cpu(v=[0.0, 0.0]): v[0] += random.uniform(8, 22); v[1] += 100; return tuple(v)
A.temp_reader = temp; A.read_cpu = cpu; A.read_mem = lambda: (int(1.1 * 2**30), 4 * 2**30); A.read_disk = lambda: (9 * 2**30, 40 * 2**30)
def uso(f):
    G = lambda n: int(n * f * 2**20); return {"giu": G(2600), "su": G(310), "inet": [G(2400), G(280)], "app": [["Video", G(1020), G(40)], ["Musica", G(430), G(9)], ["Posta", G(260), G(70)], ["Mappe", G(190), G(12)]], "siti": [["example.com", G(600), G(30)], ["example.org", G(300), G(20)]]}
ids = [A.peer_id(k) for k in json.load(open(os.path.join(A.STATE_DIR, "history.json")))["peers"]]
json.dump({"v": 1, "t": int(time.time()), "gen": int(time.time()), "d": {i: {"1": uso(1 - n / 10), "7": uso(6 - n / 2)} for n, i in enumerate(ids[:7])}}, open(A.USO_FILE, "w"))
if __name__ == "__main__": A.main()
