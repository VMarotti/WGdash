"""ui_930.py BASE UTENTE PASSWORD [filtro,filtro] - novita' della 9.3.0 nel browser vero: periodi immediati, anelli, velocita', app e siti, Checkmk.
Serve un programma che accetta X-Forwarded-For (WGDASH_TRUSTED_PROXIES) con almeno due dispositivi. Le risposte che contano sono date dalla prova."""
import os, json, sys, time
from playwright.sync_api import sync_playwright
B, USER, PW = sys.argv[1:4]; SOLO = sys.argv[4].split(",") if len(sys.argv) > 4 else [""]; RES = []; ERR = []; G = 1 << 27
def prova(n, fn):
    if not any(x in n for x in SOLO): return
    try: r = fn()
    except Exception as e: r = (False, "%s: %s" % (type(e).__name__, str(e).split("\n")[0]))
    ok, det = r if isinstance(r, tuple) else (r, ""); RES.append(bool(ok)); print(("PASS  " if ok else "FAIL  ") + n + ("" if ok else "  -> " + str(det)[:260]), flush=True)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME"), args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    c0 = b.new_context(); g0 = c0.new_page(); g0.goto(B + "/login.html"); g0.wait_for_timeout(300)
    def arte(): return g0.evaluate("[...document.querySelectorAll('#art img')].every(i => i.naturalWidth > 0) && !!document.querySelector('#art .cable').getAttribute('d')")
    prova("accesso: il disegno con telefono, scudo e server si vede anche senza essere entrati", arte)
    g0.fill("#username", USER); g0.fill("#password", PW); g0.keyboard.press("Enter"); g0.wait_for_url(lambda u: "login.html" not in u, timeout=9000); ck = c0.cookies()
    api = lambda path: g0.evaluate("u => fetch(u).then(r => r.json())", path)
    S = api("/api/state")["peers"]; UNO = next(x for x in S if x["ip"] == "10.0.0.2")
    def page(w=1400, h=900, ip=None, tema="dark", **k):
        c = b.new_context(viewport={"width": w, "height": h}, locale="it-IT", color_scheme=tema, extra_http_headers={"X-Forwarded-For": ip} if ip else {}, **k); c.set_default_timeout(12000); c.add_cookies(ck); g = c.new_page()
        g.on("pageerror", lambda e: ERR.append(str(e)[:200])); g.on("console", lambda m: m.type == "error" and "Failed to load resource" not in m.text and ERR.append(m.text[:200])); return g

    # ---- periodi: ogni periodo ha numeri diversi, cosi' si vede se i grafici cambiano davvero
    def torta(n): return {"devices": [{"id": UNO["id"], "name": "Uno", "down": n << 30, "up": 0, "on": n * 3600}], "orgs": [{"name": "Op%d" % n, "v": n << 30}], "places": [{"name": "Citta%d" % n, "v": n << 30}], "when": [{"name": "Notte", "v": n << 30}], "down": n << 30, "up": 0, "net_from": None}
    TUTTE = {"1": torta(1), "7": torta(7), "30": torta(30)}
    QUANDO = """([d, w]) => new Promise(ok => { const t = performance.now(), box = () => [...document.querySelectorAll('#pies .pie')].map(e => e.innerText);
        document.querySelector('#pieSeg [data-d="' + d + '"]').click();
        const f = () => { const x = box(); if (x.length === 6 && x.every((s, i) => i === 3 || s.includes(w + ',0 GB') || s.includes(w + ' GB')) && x[1].includes('Op' + d) && x[2].includes('Citta' + d)) ok(performance.now() - t); else if (performance.now() - t > 9000) ok([-1, x]); else setTimeout(f, 4); }; f(); })"""
    def apri(g, regola): g.route("**/api/pies*", regola); g.goto(B + "/server.html"); g.wait_for_selector("#pies .pie")
    def subito():
        g = page(); apri(g, lambda r: r.fulfill(json=TUTTE)); g.wait_for_selector("text=Op1"); v = [g.evaluate(QUANDO, [d, d]) for d in ("7", "30", "1", "30", "7", "1")]; g.context.close(); return all(isinstance(x, (int, float)) and 0 <= x < 150 for x in v), v
    prova("periodo: tutte e sei le torte cambiano entro 150 ms, sei volte di fila", subito)
    def senza_rete():
        g = page(); apri(g, lambda r: r.fulfill(json=TUTTE)); g.wait_for_selector("text=Op1"); g.unroute("**/api/pies*"); g.route("**/api/pies*", lambda r: r.abort()); v = [g.evaluate(QUANDO, [d, d]) for d in ("30", "7")]; g.context.close(); return all(isinstance(x, (int, float)) and 0 <= x < 150 for x in v), v
    prova("periodo: cambia subito anche se il server in quel momento non risponde", senza_rete)
    def fallita():
        g = page(); n = [0]
        def r(x): n.append(time.time()); x.abort() if len(n) == 2 else x.fulfill(json=TUTTE)
        apri(g, r); g.wait_for_selector("text=Op1", timeout=6000); g.context.close(); return n[2] - n[1] < 3, n[2] - n[1]
    prova("periodo: prima lettura fallita, riprova da solo entro 3 secondi (prima erano 11)", fallita)
    def appesa():
        g = page(); n = [0]; fermi = []
        def r(x): n[0] += 1; fermi.append(x) if n[0] == 1 else x.fulfill(json=TUTTE)
        apri(g, r); t = time.time(); g.wait_for_timeout(300); g.click('#pieSeg [data-d="7"]'); g.wait_for_selector("text=Op7", timeout=11000); t = time.time() - t; g.context.close(); return t < 9, t
    prova("periodo: una risposta che non arriva mai non blocca piu' il pulsante", appesa)
    def fermo():
        g = page(); n = [0]
        def r(x): n[0] += 1; x.fulfill(json=TUTTE)
        apri(g, r); g.wait_for_selector("text=Op1"); [g.click('#pieSeg [data-d="%s"]' % d) for d in ("7", "30", "1", "7")]; g.wait_for_timeout(600); g.context.close(); return n[0] == 1, n
    prova("periodo: cambiare non chiede niente di nuovo al server", fermo)

    # ---- anelli
    SYS = lambda **k: dict({"now": int(time.time()), "cores": 2, "cpu": 37.4, "mem": {"used": 3 << 30, "total": 4 << 30}, "disk": {"used": 97 << 30, "total": 100 << 30}, "load": [0, 0, 0], "uptime": 90000, "temp": {"state": "ok", "error": "", "c": 83.0, "max": 90, "node": "pve-node3"}}, **k)
    def anelli(url="/server.html", w=1400, dati=None, tema="dark"):
        g = page(w=w, tema=tema); g.route("**/api/system*", lambda r: r.fulfill(json=dati or SYS())); g.goto(B + url); g.wait_for_selector(".gauge .ring-num b:has-text('37')"); g.wait_for_timeout(1500); return g
    def giusti():
        g = anelli(); t = g.inner_text("#rings").replace("\n", " "); lv = g.evaluate("[...document.querySelectorAll('.gauge')].map(e => e.dataset.level)"); arco = g.evaluate("parseFloat(document.querySelector('.gauge .ring-val').style.strokeDasharray)"); g.context.close()
        return all(x in t for x in ("37 %", "75 %", "97 %", "83 °C", "2 processori", "3,0 GB di 4,0 GB", "pve-node3", "quasi al limite", "troppo caldo", "acceso da")) or (False, t), (t, lv, arco)
    def giusti2(): r = giusti(); t, lv, arco = r[1]; return r[0] is True and lv == ["", "", "bad", "bad"] and abs(arco - 374) < 2, r[1]
    prova("anelli: valori, avvisi e lunghezza dell'arco giusti", giusti2)
    def cavi():
        g = anelli(); r = g.evaluate("""() => { const b = document.querySelector('.rack').getBoundingClientRect(), p = [...document.querySelectorAll('.rack-wires .wire .cable')].map(e => e.getBoundingClientRect()), s = [...document.querySelectorAll('.gauge .ring-sub')].map(e => e.getBoundingClientRect()), f = [...document.querySelectorAll('.gauge .ring-face')].map(e => e.getBoundingClientRect());
            return { quanti: p.filter(x => x.width > 40).length, sopra: s.some(x => p.some(q => q.bottom > x.top + 1 && q.width > 40 && x.left < q.right && x.right > q.left)), arriva: p.every((x, i) => Math.abs(x.right - (f[i].left + f[i].width / 2)) < 12) }; }"""); g.context.close(); return r["quanti"] == 4 and not r["sopra"] and r["arriva"], r
    prova("anelli: un cavo per ogni anello, senza coprire le scritte", cavi)
    def spenta():
        g = anelli(dati=SYS(temp={"state": "off", "error": ""})); a = g.locator("#rings a"); r = a.inner_text(), a.get_attribute("href"); g.context.close(); return r == ("Collega Checkmk per vederla", "/settings.html#api"), r
    prova("anelli: senza Checkmk la temperatura spiega come averla", spenta)
    def misure(w, url, tema):
        g = anelli(url, w, tema=tema); r = g.evaluate("[document.documentElement.scrollWidth - innerWidth, [...document.querySelectorAll('.gauge')].every(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > (location.pathname === '/' ? 60 : 100); })]"); g.context.close(); return r == [0, True], r
    for w, url, tema in ((390, "/", "light"), (820, "/", "dark"), (390, "/server.html", "dark"), (1920, "/server.html", "light")): prova("anelli: tutto dentro lo schermo a %d punti (%s)" % (w, url), lambda: misure(w, url, tema))
    def parete():
        g = anelli("/?parete", 1920); r = g.evaluate("(() => { const r = document.querySelector('#rings').getBoundingClientRect(); return [r.width > 200, r.right <= innerWidth, r.bottom <= innerHeight, r.left >= 0]; })()"); g.context.close(); return all(r), r
    prova("anelli: visibili anche sullo schermo a parete", parete)
    def storia():
        h = {"step": 600, "end": int(time.time()) // 600 * 600, **{k: [None] * 100 + [10 + (i % 7) for i in range(44)] for k in ("cpu", "mem", "disk", "temp")}}; g = page(); g.route("**/api/system*", lambda r: r.fulfill(json=SYS(hist=h))); g.goto(B + "/server.html"); g.wait_for_selector(".sp-line[d^='M']", state="attached"); q = g.locator(".spark").first; bb = q.bounding_box(); q.scroll_into_view_if_needed(); bb = q.bounding_box(); g.mouse.move(bb["x"] + bb["width"] * .9, bb["y"] + 10); t = g.locator(".sp-note").first.inner_text(); n = g.locator(".sp-line").count(); g.context.close(); return n == 4 and "%" in t and ":" in t, (n, t)
    prova("anelli: nelle Statistiche la curva delle 24 ore, con il valore sotto il puntatore", storia)

    # ---- velocita'
    def lancia(g): g.goto(B + "/speed.html"); g.wait_for_selector("#spStart:not([disabled])"); g.click("#spStart"); g.locator("#spStart.danger").wait_for()
    def lenta(g): s = g.context.new_cdp_session(g); s.send("Network.enable"); s.send("Network.emulateNetworkConditions", {"offline": False, "latency": 30, "downloadThroughput": 2e6, "uploadThroughput": 2e6})
    def corsa():
        time.sleep(5); g = page(ip="10.0.0.2"); s = g.context.new_cdp_session(g); s.send("Network.enable"); s.send("Network.emulateNetworkConditions", {"offline": False, "latency": 30, "downloadThroughput": 40e6 / 8, "uploadThroughput": 15e6 / 8})
        lancia(g); g.locator("#spStart:not(.danger)").wait_for(timeout=40000); t = g.inner_text(".sp-nums").split("\n"); say = g.inner_text("#spSay"); num = lambda x: float(x.split()[0].replace(",", ".")); d, u, pi = num(t[t.index("Scaricamento") + 1]), num(t[t.index("Caricamento") + 1]), num(t[t.index("Ritardo") + 1])
        lista = g.inner_text("#spList"); g.context.close(); return 32 < d < 44 and 11 < u < 18 and 28 < pi < 60 and "Usati" in say and UNO["name"] in lista, (d, u, pi, say)
    prova("velocita': su una linea da 40 e 15 Mb/s misura 40 e 15 Mb/s", corsa)
    def scheda():
        g = page(); g.goto(B + "/host.html?id=" + UNO["id"] + "#qualita"); g.wait_for_selector("#svDown:has-text('Mb/s')"); t = g.inner_text("#prova"); g.context.close(); return "Ultima prova" in t, t
    prova("velocita': il risultato compare nella scheda del dispositivo", scheda)
    def ferma():
        time.sleep(5); n = len(api("/api/speed?id=" + UNO["id"])["tests"]); g = page(ip="10.0.0.2"); lenta(g); lancia(g); g.wait_for_timeout(1500); g.click("#spStart"); g.locator("#spStart:not(.danger)").wait_for(); g.wait_for_timeout(300); t = g.inner_text("#spSay"), api("/api/speed/info")["busy"], len(api("/api/speed?id=" + UNO["id"])["tests"]) - n; g.context.close(); return "fermata" in t[0] and t[1:] == (None, 0), t
    prova("velocita': fermandola non resta occupata e non salva niente", ferma)
    def chiusa():
        time.sleep(5); g = page(ip="10.0.0.2"); lenta(g); lancia(g); g.wait_for_timeout(2500); prima = api("/api/speed/info")["busy"]; g.goto(B + "/account.html"); t = time.time()
        while api("/api/speed/info")["busy"] and time.time() - t < 20: time.sleep(.3)
        t = time.time() - t; g.context.close(); return prima == UNO["name"] and t < 14, (prima, t)
    prova("velocita': cambiando pagina a meta' prova il posto si libera", chiusa)
    def fuori():
        g = page(ip="192.168.2.5"); g.goto(B + "/speed.html"); g.wait_for_selector("#spQr svg"); r = g.is_hidden("#spGo"), g.inner_text("#spOut"); g.context.close(); return r[0] and "192.168.2.5" in r[1] and "/speed.html" in r[1], r
    prova("velocita': fuori dalla VPN spiega come fare, con il QR per il telefono", fuori)
    def tel():
        g = page(390, 844, ip="10.0.0.2", tema="light"); g.goto(B + "/speed.html"); g.wait_for_selector("#spStart:not([disabled])"); r = g.evaluate("[document.documentElement.scrollWidth - innerWidth, document.querySelector('#spStart').getBoundingClientRect().height >= 44]"); g.context.close(); return r == [0, True], r
    prova("velocita': pagina comoda sul telefono", tel)

    # ---- app e siti
    PER = lambda n: {"giu": 7 * n * G, "su": n * G, "inet": [8 * n * G, 0], "app": [["YouTube", 4 * n * G, 0], ["<img src=x onerror=document.title='BUCATO'>", 2 * n * G, 0]], "siti": [["googlevideo.com", 4 * n * G, 0]]}
    def scheda_uso(dati, w=1400):
        g = page(w); g.route("**/api/uso?*", lambda r: r.fulfill(json=dict({"id": UNO["id"], "state": "ok", "token": True, "age": 200, "per": {"1": PER(1), "7": PER(7)}}, **dati))); g.goto(B + "/host.html?id=" + UNO["id"]); g.wait_for_selector("#usoPanel:not([hidden])"); g.wait_for_timeout(300); return g
    def uso():
        g = scheda_uso({}); a = g.inner_text("#usoPies"); g.click('#usoSeg [data-d="7"]'); z = g.inner_text("#usoPies"); g_uso = g.inner_text("#usoPanel"); tit = g.title(); img = g.locator("#usoPies .pie-list img").count(); g.context.close()
        return all(x in a for x in ("YouTube", "50 %", "Altre app", "1,0 GB", "<img src=x")) and "googlevideo" not in g_uso and "7,0 GB" in z and "BUCATO" not in tit and img == 0, (a, z)
    prova("app: torta giusta, sette giorni al volo, nomi pericolosi mostrati come testo, i siti restano in sondanet", uso)
    def vecchi(): g = scheda_uso({"state": "late", "age": 7300}); t = g.inner_text("#usoNote"); g.context.close(); return "non ne manda di nuovi" in t and "2" in t, t
    prova("app e siti: se sondanet non manda piu' niente la pagina lo dice", vecchi)
    def niente(): g = scheda_uso({"state": "none", "per": {}, "token": False}); r = g.inner_text("#usoNote"), g.is_hidden("#usoPies"), g.is_hidden("#usoSeg"); g.context.close(); return "Altri programmi" in r[0] and r[1] and r[2], r
    prova("app e siti: senza sondanet spiega come collegarla", niente)
    def vuoto(): g = scheda_uso({"per": {}}); t = g.inner_text("#usoPies"); g.context.close(); return t.count("Nessun traffico") == 1, t
    prova("app e siti: dispositivo senza traffico", vuoto)

    # ---- Impostazioni: Checkmk
    def checkmk():
        g = page(); inviati = []
        g.route("**/api/checkmk", lambda r: r.fulfill(json={"state": "ok", "error": "", "reading": {"c": 47.0, "max": 90, "node": "pve-node3", "service": "CPU Package Temp", "t": int(time.time()) - 20}, "enabled": True, "url": "http://192.168.1.30/monitoring", "user": "dashboard", "host": "", "has_secret": True, "now": int(time.time())}))
        g.route("**/api/checkmk/save", lambda r: (inviati.append(json.loads(r.request.post_data)), r.fulfill(json={"ok": True, "result": {"enabled": True}}))); g.goto(B + "/settings.html#api"); g.wait_for_selector("#cmState:has-text('47,0')"); seg = g.input_value("#cmSecret")
        g.click("#cmSave"); g.fill("#dlgBody input[type=password]", PW); g.click("#dlgActions button[type=submit]"); g.wait_for_timeout(600); g.context.close(); return seg == "" and inviati and inviati[0]["user"] == "dashboard" and inviati[0]["secret"] == "", (seg, inviati)
    prova("Impostazioni: collegamento a Checkmk letto e salvato, il segreto non compare", checkmk)
    def menu():
        r = []
        for u in ("/", "/devices.html", "/map.html", "/server.html", "/audit.html", "/settings.html", "/account.html", "/host.html?id=" + UNO["id"], "/speed.html", "/endpoints.html?id=" + UNO["id"]):
            g = page(); g.goto(B + u); r.append((u, g.locator('.nav a[href="/speed.html"]').count())); g.context.close()
        return all(n == 1 for _u, n in r), r
    prova("la voce Velocita' c'e' in tutte le pagine", menu)
    prova("nessun errore JavaScript o di sicurezza (CSP) nelle pagine", lambda: (not ERR, ERR[:4]))
    b.close()
print("%d/%d" % (sum(RES), len(RES))); sys.exit(0 if all(RES) else 1)
