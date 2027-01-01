"""ui_regressioni.py BASE UTENTE PASSWORD - difetti dell'interfaccia gia' corretti, uno per uno, nel browser vero: non devono tornare.
Serve un programma con almeno due dispositivi."""
import os, json, re, sys, time
from playwright.sync_api import sync_playwright
B, USER, PW = sys.argv[1:4]; SOLO = sys.argv[4] if len(sys.argv) > 4 else ""; RES = []
def check(n, ok, det=""): RES.append(bool(ok)); print(("PASS  " if ok else "FAIL  ") + n + ("" if ok else "  -> " + str(det)[:220]), flush=True)
def prova(n, fn):
    if SOLO not in n: return
    try: r = fn()
    except Exception as e: r = (False, "%s: %s" % (type(e).__name__, str(e).split("\n")[0]))
    check(n, *(r if isinstance(r, tuple) else (r,)))
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME"), args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    def enter(g): g.fill("#username", USER); g.fill("#password", PW); g.keyboard.press("Enter"); g.wait_for_url(lambda u: "login.html" not in u, timeout=9000)
    c0 = b.new_context(); g0 = c0.new_page(); g0.goto(B + "/login.html"); enter(g0); ck = c0.cookies()
    def page(w=1366, h=900, dentro=True, **k):
        c = b.new_context(viewport={"width": w, "height": h}, locale="it-IT", **k); c.set_default_timeout(12000)
        if dentro: c.add_cookies(ck)
        return c.new_page()
    api = lambda path: g0.evaluate("u => fetch(u, {headers: {'X-Requested-With': 'wgdash'}}).then(r => r.json())", path)
    S = api("/api/state"); primo, altro = S["peers"][0], S["peers"][1]

    def torna(url):
        def go():
            g = page(dentro=False); g.goto(B + "/login.html"); enter(g); g.goto(B + url); g.wait_for_timeout(800); g.context.clear_cookies(); g.wait_for_url("**/login.html*", timeout=15000)      # solo questa sessione, le altre restano
            enter(g); g.wait_for_timeout(700); u = g.url[len(B):]; g.context.close(); return u == url, u
        return go
    prova("accesso scaduto: dopo l'accesso si torna alla stessa pagina", torna("/devices.html?q=10.0"))
    prova("accesso scaduto: lo schermo a parete resta a parete", torna("/?parete"))

    def sconosciuto(): g = page(); g.goto(B + "/host.html?id=ffffffffff"); g.wait_for_timeout(2500); u = g.url[len(B):]; g.context.close(); return u.startswith("/devices.html"), u
    prova("scheda di un dispositivo eliminato: porta all'elenco, non a un altro dispositivo", sconosciuto)

    def chiave():
        g = page(); g.goto(B + "/host.html?id=" + altro["id"]); g.wait_for_timeout(1500); nome = g.inner_text("#hName")
        g.click("#actMenu summary"); g.click("#actBox button:has-text('Nuovo QR')"); g.wait_for_timeout(500); t = g.inner_text("#dlgTitle"); g.fill("#dlgBody input[type=password]", PW); g.click("#dlgActions button[type=submit]"); g.wait_for_timeout(4500)
        if g.locator("dialog[open]").count(): g.locator("#dlgActions button").last.click()
        g.wait_for_timeout(2500); r = g.inner_text("#hName"), g.url[len(B):]; vecchio = altro["id"]; g.goto(B + "/host.html?id=" + api("/api/state")["peers"][1]["id"]); g.context.close()
        return r[0] == nome and r[1].startswith("/host.html") and vecchio not in r[1], (nome, t, r)
    prova("nuova chiave dalla scheda: la scheda resta su quel dispositivo", chiave)

    def doppia():       # due letture insieme ricevono "non c'e'" subito dopo il cambio di chiave
        g = page(); g.goto(B + "/host.html?id=" + primo["id"]); g.wait_for_timeout(1500); nome = g.inner_text("#hName"); n = []
        def r(route): n.append(1); route.fulfill(status=404, json={"error": "x"}) if len(n) < 3 else route.continue_()
        g.route("**/api/peer?*", r); g.evaluate("() => { poll(); poll(); }"); g.wait_for_timeout(4500); u = g.url[len(B):]
        ora = g.inner_text("#hName") if u.startswith("/host.html") else ""; g.context.close(); return ora == nome, (u, ora, nome)
    prova("nuova chiave, due letture insieme: la scheda non torna all'elenco", doppia)

    riga = lambda i: {"time": "2026-12-%02d 10:%02d:00" % (24 - i // 400, i % 60), "actor": "admin", "action": ["login_ok", "set_peer_ip", "idle_logout", "offsite_copy"][i % 4], "detail": "riga %d" % i}
    def registro(g):
        def r(route):
            q = dict(x.split("=") for x in route.request.url.split("?")[1].split("&")); lim, off = int(q["limit"]), int(q["offset"]); tutte = [riga(i) for i in range(4500)]
            route.fulfill(json={"rows": tutte[off:off + min(lim, 2000)], "matches": 4500, "total": 4500, "actions": ["idle_logout", "login_ok", "offsite_copy", "set_peer_ip"]})
        g.route("**/api/audit?*", r); g.goto(B + "/audit.html"); g.wait_for_timeout(1500)
    def csv():
        g = page(); registro(g)
        with g.expect_download() as d: g.click("#auCsv")
        n = len(open(d.value.path(), encoding="utf-8-sig").read().strip().split("\n")) - 1; g.context.close(); return n == 4500, n
    prova("registro: il CSV contiene tutte le voci", csv)
    def nomi(): g = page(); registro(g); t = g.inner_text("#auBody") + " ".join(g.locator("#auAction option").all_inner_texts()); g.context.close(); return not re.search(r"[a-z]_[a-z]", t), re.findall(r"\w+_\w+", t)[:4]
    prova("registro: ogni azione ha il nome in italiano", nomi)

    now = int(time.time())
    def fermi():
        g = page(); peers = json.loads(json.dumps(S["peers"][:2])); [x.update(status="offline", handshake=now - 7200, down_bps=0, up_bps=0) for x in peers]
        g.route("**/api/state*", lambda r: r.fulfill(json=dict(S, peers=peers, total=2, online=0, now=now, rev=1, full=True)))
        g.route("**/api/lanes", lambda r: r.fulfill(json={"step": 300, "end": now, "now": now, "peers": {x["id"]: {"down": [0] * 288, "up": [0] * 288, "on": [0] * 288} for x in peers}}))
        g.goto(B + "/"); g.wait_for_timeout(3500); n = g.locator("#liveList li").count(), g.inner_text("#liveOff"); g.context.close(); return n[0] == 0 and "Altri 2 non sono collegati" in n[1] and "2 h" in n[1], n
    prova("visto due ore fa: la Panoramica dice chi era l'ultimo e quando", fermi)

    def scena(ritardo):
        g = page(); geo = lambda cc, city, lat, lon: {"scope": "public", "cc": cc, "country": "", "city": city, "org": "X", "lat": lat, "lon": lon}
        peers = json.loads(json.dumps(S["peers"][:2])); [x.update(status="online", handshake=now, endpoint="203.0.113.9:1", down_bps=1e6, up_bps=1e5, geo=y) for x, y in zip(peers, (geo("IT", "Milano", 45.46, 9.19), geo("US", "New York", 40.7, -74.0)))]
        g.route("**/api/state*", lambda r: r.fulfill(json=dict(S, peers=peers, total=2, online=2, now=now, rev=1, full=True, home={"lat": 41.9028, "lon": 12.4964, "name": "Roma"})))
        lente = []
        if ritardo: g.route(re.compile(r"/img/.*\.(webp|jpg|png)"), lambda r: lente.append(r))
        g.goto(B + "/", wait_until="commit"); g.wait_for_timeout(2000)
        for m in ("italy", "world") if not ritardo else ("italy", "world", "italy", "world"): g.click("[data-p=%s]" % m); g.wait_for_timeout(120 if ritardo else 3500)
        while lente: lente.pop(0).continue_(); g.wait_for_timeout(60)
        g.wait_for_timeout(9000 if ritardo else 5000)
        while lente: lente.pop(0).continue_(); g.wait_for_timeout(400)
        r = g.evaluate("[...document.querySelectorAll('.scene-svg .orb')].map(o => { const r = o.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })"); mondo = g.locator("#sceneBox.world").count(); g.context.close(); return mondo, sorted(r)
    def camera():
        a, z = scena(False), scena(True); return a[0] == z[0] == 1 and len(a[1]) == len(z[1]) > 0 and all(abs(u - v) < 14 for i, j in zip(a[1], z[1]) for u, v in zip(i, j)), (a, z)
    prova("mappa 3D: cambiare vista mentre le immagini arrivano non sposta la telecamera nel posto sbagliato", camera)

    def su_mappa(g): g.goto(B + "/map.html"); g.wait_for_selector("#map .map-fig"); g.wait_for_timeout(1800); g.evaluate("document.getElementById('map').scrollIntoView({block: 'center'})"); g.wait_for_timeout(200)
    vista = lambda g: [float(v) for v in g.get_attribute("#map", "viewBox").split()]
    centro = lambda g, sel: g.evaluate("s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }", sel)
    def dita(sel):
        g = page(390, 844, is_mobile=True, has_touch=True); su_mappa(g); a = vista(g)[2]; x, y = centro(g, sel); cdp = g.context.new_cdp_session(g)
        t = lambda tipo, d: cdp.send("Input.dispatchTouchEvent", {"type": tipo, "touchPoints": [] if tipo == "touchEnd" else [{"x": x - (2 if sel != "#map" else d), "y": y, "id": 1}, {"x": x + d, "y": y, "id": 2}]})
        t("touchStart", 30)
        for d in range(34, 120, 6): t("touchMove", d); g.wait_for_timeout(16)
        t("touchEnd", 0); g.wait_for_timeout(400); z = vista(g)[2]; u = g.url; g.context.close(); return z < a * .6 and u.endswith("/map.html"), (a, z, u)
    prova("mappa sul telefono: due dita ingrandiscono", lambda: dita("#map"))
    prova("mappa sul telefono: due dita ingrandiscono anche partendo da un disegno", lambda: dita("#map .map-fig"))
    def mano():
        g = page(); su_mappa(g); x, y = centro(g, "#map .map-fig"); a = vista(g); g.mouse.move(x, y); g.mouse.down(); g.mouse.move(x - 60, y - 20, steps=6); g.mouse.up(); g.wait_for_timeout(300); z = vista(g); u = g.url; g.context.close()
        return z[0] > a[0] and z[1] > a[1] and u.endswith("/map.html"), (a, z, u)
    prova("mappa: trascinando da un disegno la mappa si sposta e non si apre niente", mano)
    def clic():
        g = page(); su_mappa(g)
        if not g.locator("#map .map-fig.go").count(): return True
        sel = "#map .map-fig.go"; n = g.locator(sel).first.get_attribute("aria-label"); x, y = centro(g, sel + " image"); g.mouse.click(x, y); g.wait_for_timeout(1500); u, q = g.url, g.locator("#curSearch").count() and g.input_value("#curSearch"); g.context.close(); return "/host.html?id=" in u or bool(q), (n, u, q)
    prova("mappa: il clic su un dispositivo apre la sua scheda", clic)
    def sfondo():
        g = page(); g.goto(B + "/map.html"); g.wait_for_timeout(1200); g.evaluate("Object.defineProperty(document, 'hidden', {get: () => true}); document.dispatchEvent(new Event('visibilitychange'))"); g.wait_for_timeout(300)
        n = []; g.on("request", lambda q: n.append(q.url) if "/api/" in q.url and "idle" not in q.url else None); g.wait_for_timeout(11500); g.context.close(); return not n, n[:3]
    prova("mappa: con la scheda nascosta non continua a chiedere dati", sfondo)
    r = g0.evaluate("fetch('/api/traffic', {headers: {'X-Requested-With': 'wgdash'}}).then(r => r.headers.get('content-encoding'))"); check("dati delle pagine compressi", r == "gzip", r)
    b.close()
print("==== %d/%d controlli superati ====" % (sum(RES), len(RES))); sys.exit(0 if all(RES) else 1)
