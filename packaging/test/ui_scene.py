"""ui_scene.py BASE UTENTE PASSWORD CARTELLA - Panoramica sul programma installato, con dispositivi di esempio messi al posto di /api/state:
eventi dal vivo, collegamento dall'estero, molti dispositivi, nome ostile, browser senza WebGL, scadenza della sessione."""
import os, copy, sys, time
from playwright.sync_api import sync_playwright
B, USER, PW, OUT = sys.argv[1:5]
RES = []; now = int(time.time())
HOME = {"lat": 41.9028, "lon": 12.4964, "name": "Roma"}
def check(n, ok, det=""): RES.append(bool(ok)); print(("PASS  " if ok else "FAIL  ") + n + ("" if ok else "  -> " + str(det)[:300]), flush=True)
def dev(i, name, status, city="Roma", cc="IT", lat=41.9, lon=12.5, rtt=20):
    return {"id": "p%d" % i, "name": name, "ip": "10.0.0.%d" % (i + 2), "allowed": "10.0.0.%d/32" % (i + 2), "note": "", "suspended": False, "handshake": now, "client_allowed_ips": "", "q": {"loss": 0, "rtt": rtt},
            "status": status, "endpoint": "203.0.113.9:1", "rx": 1, "tx": 1, "keepalive": "25", "down_bps": 1e6, "up_bps": 1e5, "geo": {"scope": "public", "cc": cc, "country": "", "city": city, "org": "X", "lat": lat, "lon": lon}}
GL = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
with sync_playwright() as p:
    def run(args, peers, vp=(1440, 900), url="/"):
        b = p.chromium.launch(executable_path=os.environ.get("CHROME"), args=["--no-sandbox"] + args); g = b.new_page(viewport={"width": vp[0], "height": vp[1]}); errs = []
        g.on("pageerror", lambda e: errs.append(str(e))); g.on("console", lambda m: errs.append(m.text) if m.type == "error" and "Cross-Origin-Opener" not in m.text else None)
        g.goto(B + "/login.html"); g.fill("#username", USER); g.fill("#password", PW); g.keyboard.press("Enter"); g.wait_for_url(lambda u: "login" not in u)
        base = g.evaluate("fetch('/api/state',{headers:{'X-Requested-With':'wgdash'}}).then(r=>r.json())"); cur = {"l": peers}
        def state(r): r.fulfill(json=dict(base, peers=cur["l"], total=len(cur["l"]), online=sum(x["status"] == "online" for x in cur["l"]), home=HOME, now=int(time.time()), rev=1, full=True, new_countries=cur.get("nc", [])))
        g.route("**/api/state*", state); errs.clear(); g.goto(B + url); g.wait_for_timeout(3000); return b, g, errs, cur
    A = [dev(0, "iPhone Mario", "online", "Milano", lat=45.46, lon=9.19), dev(1, "PC ufficio", "online"), dev(2, "Notebook viaggio", "offline", "New York", "US", 40.7, -74.0), dev(3, "<img src=x onerror=alert(1)>", "online", "<b>Bari</b>", lat=41.1, lon=16.9)]
    b, g, errs, cur = run(GL, A)
    check("Italia con i 3 collegati", g.locator("#sceneBox.ready:not(.world) .orb.online").count() == 3, g.locator(".scene-svg .orb").count())
    check("nome e citta' ostili restano testo", g.locator("#sceneBox b, #sceneBox img").count() == 0 and "<img src=x" in g.locator(".scene-svg").text_content())
    g.screenshot(path=OUT + "/scena-italia.jpg", type="jpeg")
    check("posizione dall'IP: zona stimata, non un punto", g.locator(".geo-pin.ip.online").count() == 3 and "Milano" in g.locator(".scene-svg").text_content(), g.locator(".scene-svg").text_content())
    n = copy.deepcopy(A); n[0]["geo"].update(src="gps", gps_t=int(time.time()) - 120, lat=40.85, lon=14.27, city="Napoli"); cur["l"] = n; g.wait_for_timeout(2500)
    check("posizione dal telefono: mirino e ora", g.locator(".geo-pin.gps").count() == 1 and "Napoli, 2 min fa" in g.locator(".scene-svg").text_content(), g.locator(".scene-svg").text_content())
    cur["l"] = A; g.wait_for_timeout(1500)
    n = copy.deepcopy(A); n[1]["status"] = "offline"; n[2]["status"] = "online"; cur["l"] = n; g.wait_for_timeout(2200)
    t = g.locator(".toast").all_inner_texts(); check("avviso di chi si collega", any("Notebook viaggio si è collegato" in x for x in t), t); check("avviso di chi cade", any("PC ufficio si è scollegato" in x for x in t), t)
    g.wait_for_timeout(2500); check("collegamento dall'estero: compare il mondo", g.locator("#sceneBox.world").count() == 1 and "New York" in g.locator(".scene-svg").text_content()); g.screenshot(path=OUT + "/scena-mondo.jpg", type="jpeg")
    cur["l"] = A; g.wait_for_timeout(3000); check("finito il viaggio torna l'Italia", g.locator("#sceneBox.world").count() == 0)
    g.wait_for_timeout(7000); check("gli avvisi spariscono da soli", g.locator(".toast").count() == 0)
    cur["l"] = [dev(i, "iPhone %d" % i, "online", rtt=10 + i) for i in range(60)]; g.wait_for_timeout(2500)
    check("60 dispositivi insieme: disegno limitato e avviso", 0 < g.locator(".scene-svg .orb").count() < 30 and "nell'elenco" in g.inner_text("#sceneMore"), g.inner_text("#sceneMore"))
    cur["nc"] = [{"id": "p1", "name": "<i>PC</i>", "cc": "FR", "country": "France", "t": now}]; g.wait_for_timeout(1800)
    r = g.locator("#watch li", has_text="Paese mai visto"); t = r.inner_text(); r.locator("button").click(); g.wait_for_timeout(1500)
    check("Paese mai visto: avviso in italiano, chiuso con «Ho visto»", "<i>PC</i>" in t and "Francia" in t and r.count() == 0, t)
    cur["l"] = []; g.wait_for_timeout(2500); check("nessun dispositivo: nessun errore", g.locator(".scene-svg .orb").count() == 0)
    check("nessun errore JS nella mappa 3D", not errs, errs[:3]); b.close()
    b, g, errs, cur = run(["--disable-gpu", "--disable-3d-apis"], A)
    check("browser senza WebGL: si apre l'Orbita", g.locator("#mapPanel").is_hidden() and g.locator(".orbit-svg .orb").count() == 3, g.locator(".orbit-svg .orb").count()); check("senza WebGL: nessun errore JS", not errs, errs[:3]); b.close()
    b, g, errs, cur = run(GL, A, (1920, 1080), "/?parete")
    check("parete: scena a tutto schermo", g.evaluate("document.querySelector('#sceneBox').getBoundingClientRect().height") >= 1000 and g.evaluate("document.documentElement.scrollHeight <= innerHeight + 1")); g.screenshot(path=OUT + "/scena-parete.jpg", type="jpeg")
    check("mappa grande: la posizione dall'IP e' scritta come zona", "zona di Milano" in g.locator(".scene-svg").text_content(), g.locator(".scene-svg").text_content())
    check("parete: nessun errore JS", not errs, errs[:3]); b.close()
print("==== %d/%d controlli superati ====" % (sum(RES), len(RES))); sys.exit(0 if all(RES) else 1)
