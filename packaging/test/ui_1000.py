"""ui_1000.py BASE UTENTE PASSWORD [filtro,filtro] - novita' della 10.0.0 nel browser vero: Panoramica, grafico nel tempo, Dispositivi (filtri, ultime
ricerche, gruppi, colonne, selezione, pannello di lato), sessioni, colori. Le risposte che contano sono date dalla prova, dentro il programma vero."""
import os, json, re, sys, time
from playwright.sync_api import sync_playwright
B, USER, PW = sys.argv[1:4]; SOLO = sys.argv[4].split(",") if len(sys.argv) > 4 else [""]; RES = []; ERR = []; G = 1 << 30
def prova(n, fn):
    if not any(x in n for x in SOLO): return
    try: r = fn()
    except Exception as e: r = (False, "%s: %s" % (type(e).__name__, str(e).split("\n")[0]))
    ok, det = r if isinstance(r, tuple) else (r, ""); RES.append(bool(ok)); print(("PASS  " if ok else "FAIL  ") + n + ("" if ok else "  -> " + str(det)[:400]), flush=True)
now = int(time.time()); T0 = now // 300 * 300
def dev(i, name, status="online", loss=0, hs=20, org="Vodafone", cc="IT", **k):
    return dict({"id": "p%09d" % i, "name": name, "ip": "10.0.0.%d" % (i + 2), "allowed": "10.0.0.%d/32" % (i + 2), "note": "", "suspended": status == "suspended", "handshake": now - hs if hs else None, "handshake_age": hs, "client_allowed_ips": "", "q": {"loss": loss, "rtt": 20.0 + i} if status == "online" else None,
        "status": status, "endpoint": "1.2.3.%d:9" % (i + 1) if hs else None, "rx": 1, "tx": 1, "keepalive": "25", "down_bps": 1e6 * (i + 1) if status == "online" else 0, "up_bps": 1e5 if status == "online" else 0, "since": now - 4000 if status == "online" else None, "day": [G * (i + 1), G // 8],
        "geo": {"scope": "public", "cc": cc, "country": {"IT": "Italy", "FR": "France"}[cc], "city": "Roma", "org": org, "lat": 41.9, "lon": 12.5} if hs else None}, **k)
CASA = [dev(0, "Telefono"), dev(1, "PC ufficio", loss=4, org="Fastweb"), dev(2, "Tablet", "offline", hs=7200), dev(3, "<img src=x onerror=alert(1)>", "offline", hs=40 * 86400, org="TIM", cc="FR"), dev(4, "Vecchio PC", "suspended", hs=9 * 86400), dev(5, "Mai visto", "offline", hs=0)]
SYS = {"now": now, "cores": 2, "cpu": 20.0, "mem": {"used": G, "total": 4 * G}, "disk": {"used": G, "total": 9 * G}, "load": [0, 0, 0], "uptime": 90000, "temp": {"state": "ok", "error": "", "c": 47.0, "max": 90, "node": "n"}}
def corsia(v, acceso): return {"down": [v if a else 0 for a in acceso], "up": [v / 10 if a else 0 for a in acceso], "on": [100 if a else 0 for a in acceso]}
S1, S2 = [True] * 288, [i >= 144 for i in range(288)]
LANES = {"step": 300, "end": T0, "now": now, "peers": {x["id"]: corsia(*{0: (1e6, S1), 1: (3e6, S2)}.get(i, (0, [False] * 288))) for i, x in enumerate(CASA)}}
giorni = lambda n: [time.strftime("%Y-%m-%d", time.localtime(now - (n - 1 - i) * 86400)) for i in range(n)]
def torta(n):
    d = [{"id": CASA[i]["id"], "name": CASA[i]["name"], "down": v * G, "up": v * G // 10, "on": o * 3600} for i, v, o in ((0, 2 * n, 9), (1, n, 5), (2, 0, 0))]
    linea = None if n == 1 else {"days": giorni(n), "dev": {x["id"]: [(x["down"] + x["up"]) // n] * n for x in d}, "on": {x["id"]: [x["on"] // n] * n for x in d}, "down": [3 * G] * n, "up": [3 * G // 10] * n}
    return {"days": n, "devices": d, "orgs": [], "places": [], "when": [], "down": 3 * n * G, "up": 3 * n * G // 10, "net_from": None, "line": linea}
TUTTE = {str(n): torta(n) for n in (1, 7, 30)}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME"), args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    c0 = b.new_context(); g0 = c0.new_page(); g0.goto(B + "/login.html"); g0.fill("#username", USER); g0.fill("#password", PW); g0.keyboard.press("Enter"); g0.wait_for_url(lambda u: "login.html" not in u, timeout=9000); ck = c0.cookies()
    api = lambda path: g0.evaluate("u => fetch(u, {headers: {'X-Requested-With': 'wgdash'}}).then(r => r.json())", path)
    VERO = api("/api/state"); CFG = api("/api/client-config")
    def page(url=None, l=None, w=1600, h=900, tema="dark", ricordi=None, pies=None, lanes=None, sis=None, **st):
        c = b.new_context(viewport={"width": w, "height": h}, locale="it-IT", timezone_id="Europe/Rome", color_scheme=tema, accept_downloads=True); c.set_default_timeout(9000); c.add_cookies(ck)
        if ricordi: c.add_init_script("if (!sessionStorage.fatto) { sessionStorage.fatto = 1; for (const [k, v] of Object.entries(%s)) localStorage.setItem(k, v); }" % json.dumps(ricordi))
        g = c.new_page(); g.cur = {"l": CASA if l is None else l}; g.on("pageerror", lambda e: ERR.append(str(e)[:200])); g.on("console", lambda m: m.type == "error" and "Failed to load resource" not in m.text and "Cross-Origin-Opener" not in m.text and ERR.append(m.text[:200]))
        def state(r): l = g.cur["l"]; r.fulfill(json=dict(VERO, peers=l, total=len(l), online=sum(x["status"] == "online" for x in l), suspended=sum(x["suspended"] for x in l), home={"lat": 41.9028, "lon": 12.4964, "name": "Roma"}, now=int(time.time()), rev=1, full=True, new_countries=[], error=None, **st))
        g.route("**/api/state*", state); g.route("**/api/lanes", lambda r: r.fulfill(json=lanes or LANES)); g.route("**/api/pies*", lambda r: r.fulfill(json=pies or TUTTE)); g.route("**/api/system*", lambda r: r.fulfill(json=sis or SYS))
        g.route("**/api/client-config", lambda r: r.fulfill(json=dict(CFG, sondanet_url="https://192.168.1.20:8443"))); g.route("**/api/sessions?*", lambda r: r.fulfill(json=SES(r.request.url)))
        if url: g.goto(B + url)
        return g
    def SES(url, n=20):
        i = re.search(r"id=(\w+)", url).group(1); m = int(re.search(r"n=(\d+)", url).group(1)); rete = lambda k: {"ip": "1.2.3.%d" % k, "org": "<b>Vodafone</b>", "place": "Roma, IT"}
        return {"id": i, "name": "x", "total": n, "keep": 500, "items": [{"from": now - 7000 - k * 20000, "to": now - k * 20000, "open": k == 0, "down": G, "up": G // 8, "moves": k % 2, "nets": [rete(k)] + ([rete(99)] if k % 2 else [])} for k in range(n)][:m], "m": {"n": n, "s": n * 7000, "longest": 7000}}
    def sopra(g, box, quota):       # puntatore sul grafico, a una quota della larghezza utile
        r = g.evaluate("s => { const r = document.querySelector(s + ' svg .tl-grid.base').getBoundingClientRect(), q = document.querySelector(s).getBoundingClientRect(); return [r.left, r.width, q.top + q.height / 2]; }", box); g.mouse.move(r[0] + r[1] * quota, r[2]); g.wait_for_timeout(150); return g.inner_text(box + " .tl-tip, " + box + " .tip")

    # ---- Panoramica: grafico nel tempo
    def linee():
        g = page("/"); g.wait_for_selector("#flow .tl-line", state="attached"); n = g.locator("#flow .tl-line").count(); leg = g.inner_text("#flowLeg"); prima, dopo = sopra(g, "#flow", .2).split("\n"), sopra(g, "#flow", .8).split("\n"); g.context.close()
        return n == 2 and "Download" in leg and "Upload" in leg and "1,0 Mb/s" in prima and "100 Kb/s" in prima and "PC ufficio" not in prima and "4,0 Mb/s" in dopo and "400 Kb/s" in dopo and dopo.index("PC ufficio") < dopo.index("Telefono") and "3,3 Mb/s" in dopo and "1,1 Mb/s" in dopo, (n, leg, prima, dopo)
    prova("nel tempo, 24 ore: due linee, la somma di tutti e chi l'ha fatto sotto il puntatore", linee)
    def giorno():
        g = page("/"); g.wait_for_selector("#flow .tl-line", state="attached"); g.click('#pieSeg [data-d="7"]'); g.wait_for_timeout(200); t = sopra(g, "#flow", .5); d = g.locator("#flow .tl-dot").count(); assi = g.inner_text("#flow") if False else g.evaluate("[...document.querySelectorAll('#flow svg text')].map(t => t.textContent)")
        atteso = time.strftime("%d", time.localtime(now - 3 * 86400)).lstrip("0"); g.context.close(); return "3,0 GB" in t and "2,2 GB" in t and "1,1 GB" in t and atteso in t.split("\n")[0] and d >= 14 and len([x for x in assi if re.search(r"^\w{3} \d+$", x)]) == 7, (t, d, assi)
    prova("nel tempo, 7 giorni: un punto al giorno, valori e data giusti", giorno)
    def scelta():
        g = page("/"); n = [0]; g.unroute("**/api/pies*"); g.route("**/api/pies*", lambda r: (n.__setitem__(0, n[0] + 1), r.fulfill(json=TUTTE))); g.reload(); g.wait_for_selector("#flow .tl-line", state="attached"); n[0] = 0
        for d in ("30", "7", "1", "30"): g.click('#pieSeg [data-d="%s"]' % d); g.wait_for_timeout(60)
        g.click("#kindSeg [data-k=there]"); g.wait_for_timeout(200); m = n[0]; g.reload(); g.wait_for_selector("#there .tl-on", state="attached"); r = g.is_hidden("#flow"), g.is_visible("#there"), g.get_attribute('#pieSeg [data-d="30"]', "aria-pressed"), g.inner_text("#who"); g.context.close(); return m == 0 and r[:3] == (True, True, "true") and "30 giorni" in r[3], (m, r)
    prova("nel tempo: cambiare periodo non chiede niente al server, la scelta resta dopo un ricarico", scelta)
    def presenti():
        g = page("/", ricordi={"wgdash-ov-kind": "there"}); g.wait_for_selector("#there .tl-on", state="attached"); nomi = [t for t in g.evaluate("[...document.querySelectorAll('#there .tl-name')].map(t => t.textContent)")]; meta = g.evaluate("(() => { const a = [...document.querySelectorAll('#there .tl-on')].map(e => e.getBoundingClientRect().width); return Math.min(...a) / Math.max(...a); })()")
        t1, t2 = sopra(g, "#there", .2), sopra(g, "#there", .8); g.context.close(); return len(nomi) == 2 and nomi[0] == "Telefono" and .45 < meta < .55 and "Telefono" in t1 and "PC" not in t1 and "PC ufficio" in t2, (nomi, meta, t1, t2)
    prova("collegati: una linea per chi si e' collegato, accesa solo quando c'era", presenti)
    def vuota():
        z = {k: dict(torta(int(k)), devices=[], down=0, up=0, line=None if k == "1" else {"days": giorni(int(k)), "dev": {}, "on": {}, "down": [0] * int(k), "up": [0] * int(k)}) for k in ("1", "7", "30")}; g = page("/", l=[], pies=z, lanes={"step": 300, "end": T0, "now": now, "peers": {}}); g.wait_for_selector("#flow .c-empty", state="attached"); r = [g.evaluate("document.querySelector('#flow').textContent")]
        for d in ("7", "30"): g.click('#pieSeg [data-d="%s"]' % d); g.wait_for_timeout(100); r.append(g.evaluate("document.querySelector('#flow').textContent"))
        g.click("#kindSeg [data-k=there]"); g.wait_for_timeout(100); r.append(g.evaluate("document.querySelector('#there').textContent")); t = g.inner_text("#title"), g.inner_text("#liveOff"); g.context.close(); return all("Nessun traffico" in x for x in r[:3]) and "Nessuno si è collegato" in r[3] and "nessun dispositivo" in t[0].lower() and "Aggiungi il primo" in t[1], (r, t)
    prova("VPN appena nata, senza dispositivi: pagina pulita, nessun errore", vuota)
    def tanti():
        l = [dev(i % 200, "Dispositivo numero %d" % i, loss=5 if i < 3 else 0, id="q%09d" % i) for i in range(60)]; z = {k: dict(TUTTE[k], devices=[{"id": x["id"], "name": x["name"], "down": G, "up": G, "on": 3600} for x in l]) for k in TUTTE}; z["1"]["line"] = None
        g = page("/", l=l, pies=z, lanes={"step": 300, "end": T0, "now": now, "peers": {x["id"]: corsia(1e6, S1) for x in l}}, ricordi={"wgdash-ov-kind": "there"}); g.wait_for_selector("#there .tl-on", state="attached"); g.wait_for_timeout(500); r = g.evaluate("[document.querySelectorAll('#liveList li').length, document.documentElement.scrollWidth - innerWidth, document.querySelector('#low').getBoundingClientRect().bottom <= innerHeight + 90, document.querySelector('#there').textContent.match(/e altri \\d+/)?.[0]]"); g.context.close(); return r[0] == 60 and r[1] <= 0 and r[2] and r[3], r
    prova("60 dispositivi: la pagina non si allunga, il resto e' contato", tanti)

    # ---- Panoramica: da guardare, collegati adesso
    def avvisi():
        g = page("/", sis=dict(SYS, cpu=97.0)); g.wait_for_selector("#watch li >> nth=1"); t = g.inner_text("#watch"), g.inner_text("#title"); h = g.locator("#watch a").evaluate_all("l => l.map(a => a.getAttribute('href'))"); g.cur["l"] = [CASA[0]]; g.unroute("**/api/system*"); g.route("**/api/system*", lambda r: r.fulfill(json=SYS)); g.wait_for_selector("#watch", state="hidden", timeout=20000); z = g.inner_text("#title"); g.context.close()
        return "PC ufficio perde il 4" in t[0] and "CPU quasi al limite" in t[0] and h == ["/host.html?id=" + CASA[1]["id"], "/server.html"] and z == "Un dispositivo collegato, tutto regolare.", (t, h, z)
    prova("da guardare: compare solo se serve, porta al posto giusto, poi sparisce", avvisi)
    def titolo():
        g = page("/", l=[CASA[0]]); leggi = "() => { const w = document.querySelector('#watch'), t = document.querySelector('#title').textContent; return [w.hidden, t]; }"; g.wait_for_selector("#liveList li"); g.wait_for_timeout(1500); r = [g.evaluate(leggi)]
        g.evaluate("window.__t = []; new MutationObserver(() => window.__t.push([document.querySelector('#watch').hidden, document.querySelector('#title').textContent])).observe(document.querySelector('#watch'), { attributes: true, childList: true })")
        for cpu, stato in ((97.0, "visible"), (SYS["cpu"], "hidden")):
            g.unroute("**/api/system*"); g.route("**/api/system*", (lambda c: lambda q: q.fulfill(json=dict(SYS, cpu=c)))(cpu)); g.wait_for_selector("#watch", state=stato, timeout=20000)
        r += g.evaluate("window.__t"); g.context.close(); return len(r) >= 3 and all(t == ("Un dispositivo collegato, tutto regolare." if h else "Un dispositivo collegato.") for h, t in r) and [h for h, t in r][-1] and not all(h for h, t in r), r
    prova("il titolo dice «tutto regolare» solo se non c'e' niente da guardare, senza ritardo", titolo)
    def adesso():
        g = page("/"); g.wait_for_selector("#liveList li >> nth=1"); a = g.locator("#liveList li").all_inner_texts(); off = g.inner_text("#liveOff"); g.click("#liveList li >> nth=0"); g.wait_for_selector(".drawer:not([hidden])"); n = g.inner_text("#drName"); u = g.url; g.keyboard.press("Escape"); g.wait_for_selector(".drawer", state="hidden"); g.context.close()
        return len(a) == 2 and "PC ufficio" in a[0] and "perde il 4" in a[0] and "Telefono" in a[1] and "20 ms" in a[1] and "1 h" in a[1] and "Altri 3 non sono collegati" in off and "Tablet" in off and "Uno è sospeso" in off and n == "PC ufficio" and "#p=" in u, (a, off, n, u)
    prova("collegati adesso: prima chi ha problemi, un clic apre il pannello di lato", adesso)

    # ---- Dispositivi
    righe = lambda g: g.locator("#devBody tr:not(.group-head) .dev-top a").all_inner_texts()
    def filtri():
        g = page("/devices.html"); g.wait_for_selector("#chips .chip"); c = [x.replace("\n", " ") for x in g.locator("#chips .chip").all_inner_texts()]; r = {}
        for k in ("online", "off", "suspended", "watch", "old"): g.click('#chips [data-k="%s"]' % k); r[k] = righe(g)
        g.click('#chips [data-k="old"]'); r["all"] = len(righe(g)); h = page("/devices.html?f=watch"); h.wait_for_selector("#chips .chip.on >> text=Da guardare"); r["f"] = righe(h); h.context.close(); g.context.close()
        ok = [re.sub(r"\s+", " ", x) for x in c] == ["Tutti 6", "Collegati 2", "Non collegati 3", "Sospesi 1", "Da guardare 1", "Fermi da 30 giorni 2"]; return ok and sorted(r["online"]) == ["PC ufficio", "Telefono"] and len(r["off"]) == 3 and r["suspended"] == ["Vecchio PC"] and r["watch"] == r["f"] == ["PC ufficio"] and r["old"][-1] == "Mai visto" and r["all"] == 6, (c, r)
    prova("filtri: i conti sono giusti e ogni filtro mostra i suoi", filtri)
    def ricerche():
        g = page("/devices.html", ricordi={"wgdash-sort": "name", "wgdash-cols": "[\"ip\"]", "wgdash-views": "[{\"n\":\"vista\"}]"}); g.wait_for_selector("#devBody tr >> nth=5"); s = "#devSearch"
        for q in ("tele", "PC", "fastweb", "10.0.0.4", "roma tablet", "non esiste", "vecchio", "mai", "ufficio", "tablet", "tim"): g.fill(s, q); g.keyboard.press("Enter"); g.wait_for_timeout(40); g.locator(".drawer:not([hidden])").count() and g.keyboard.press("Escape")
        n1 = righe(g); g.fill(s, ""); g.click(s); g.wait_for_selector("#recent:not([hidden])"); v = g.locator("#recent .menu-item.one").all_inner_texts(); g.click("#recent .menu-item:has-text('fastweb')"); n2 = righe(g); g.reload(); g.wait_for_selector("#devBody tr"); g.click(s); g.wait_for_selector("#recent:not([hidden])"); v2 = g.locator("#recent .menu-item.one").count(); g.click("#recent .menu-item.small"); z = g.is_hidden("#recent")
        st = g.evaluate("[localStorage['wgdash-sort'], localStorage['wgdash-cols'], localStorage['wgdash-views'], localStorage['wgdash-recent']]"); g.context.close(); return len(n1) == 1 and "onerror" in n1[0] and len(v) == 8 and v[0] == "tim" and "non esiste" not in v and n2 == ["PC ufficio"] and v2 == 8 and z and st == ["name", "[\"ip\"]", "[{\"n\":\"vista\"}]", "[]"], (n1, v, n2, v2, z, st)
    prova("ultime ricerche: le otto piu' recenti, si riusano e si cancellano; le scelte della 9.3 restano intatte", ricerche)
    def gruppi():
        g = page("/devices.html"); g.wait_for_selector("#devBody tr"); g.click("#colMenu summary"); g.select_option("#devGroup", "org"); g.wait_for_timeout(100); t = g.locator("#devBody .group-btn").all_inner_texts(); g.keyboard.press("Escape"); g.click("#devBody .group-btn >> nth=0"); g.wait_for_timeout(100); n = len(righe(g)); g.reload(); g.wait_for_selector("#devBody .group-btn"); m = g.locator("#devBody .group-btn").count(); g.context.close()
        return any("Fastweb: 1 dispositivo, 1 collegato" in x for x in t) and any("Vodafone: 3 dispositivi, 1 collegato" in x for x in t) and "Rete sconosciuta" in t[-1] and n == 5 and m == len(t) == 4, (t, n, m)
    prova("gruppi per operatore: titoli, chiusura, scelta ricordata", gruppi)
    def colonne():
        g = page("/devices.html", ricordi={"wgdash-cols": "[\"ip\"]"}); g.wait_for_selector("#devBody tr"); a = g.locator("#devBody .c-ip").first.is_visible(); g.click("#colMenu summary"); g.locator("#colBox label:has-text('IP VPN') input").check(); g.locator("#colBox label:has-text('Latenza') input").uncheck(); r = g.locator("#devBody .c-ip").first.is_visible(), g.locator("#devBody .c-qual").first.is_visible(); g.reload(); g.wait_for_selector("#devBody tr"); r2 = g.locator("#devBody .c-ip").first.is_visible(), g.locator("#devBody .c-qual").first.is_visible(); o = g.evaluate("localStorage['wgdash-cols']"); g.context.close(); return not a and r == r2 == (True, False) and o == '["ip"]', (a, r, r2, o)
    prova("colonne: quelle nascoste nella 9.3 restano nascoste, le nuove scelte non toccano le vecchie", colonne)
    def ordine():
        g = page("/devices.html"); g.wait_for_selector("#devBody tr"); a = righe(g); g.click("#devTable th[data-s=name] button"); g.wait_for_timeout(80); n = righe(g); g.click("#devTable th[data-s=name] button"); g.wait_for_timeout(80); z = righe(g); s = g.get_attribute("#devTable th[data-s=name]", "aria-sort"); g.context.close(); return a[:2] == ["PC ufficio", "Telefono"] and a[-1] == "Vecchio PC" and n == z[::-1] and s == "descending", (a, n, z, s)
    prova("ordine: collegati in alto, chi ha problemi per primo; clic sulla colonna", ordine)
    def pannello():
        g = page("/devices.html"); g.wait_for_selector("#devBody tr >> nth=5"); g.click("#devBody tr:has-text('Telefono') .c-loc"); g.wait_for_selector(".drawer:not([hidden])"); g.wait_for_selector(".drawer li b, .drawer .ses, .drawer li >> nth=1"); t = g.inner_text(".drawer"); so = g.get_attribute(".drawer a:has-text('Apri Sondanet')", "href"); full = g.get_attribute(".drawer a:has-text('Scheda completa')", "href"); g.evaluate("document.activeElement.blur()"); g.keyboard.press("ArrowDown"); g.wait_for_timeout(80); n = g.inner_text("#drName"); g.keyboard.press("ArrowUp"); g.keyboard.press("ArrowUp"); g.wait_for_timeout(80); n2 = g.inner_text("#drName"); u = g.url; h = page(u[len(B):]); h.wait_for_selector(".drawer:not([hidden])"); n3 = h.inner_text("#drName"); html = h.locator(".drawer li b").all_inner_texts(); h.context.close()
        g.keyboard.press("Escape"); z = g.is_hidden(".drawer"), "#" in g.url; g.click("#devBody tr:has-text('Telefono') .c-loc"); g.cur["l"] = CASA[1:]; g.wait_for_selector(".drawer", state="hidden", timeout=6000); g.context.close()
        return "Tutte (20)" in t and "<b>Vodafone</b>" in t and "1.2.3.1" in t and so == "https://192.168.1.20:8443/ricerca.html?q=host%2010.0.0.2&range=24h" and full.endswith(CASA[0]["id"]) and n == "Tablet" and n2 == n3 == "PC ufficio" and z == (True, False), (t[:300], so, n, n2, n3, z)
    prova("pannello di lato: dati, sessioni, frecce, indirizzo da condividere, Esc; se il dispositivo sparisce si chiude", pannello)
    def scheda_a_parte():
        g = page("/devices.html"); g.wait_for_selector("#devBody tr")
        with g.context.expect_page() as pi: g.click("#devBody a:has-text('Telefono')", modifiers=["Control"])
        u = pi.value.url; pi.value.wait_for_load_state(); u = pi.value.url; z = g.is_hidden(".drawer") if g.locator(".drawer").count() else True; g.context.close(); return "/host.html?id=" + CASA[0]["id"] in u or "/devices.html" in u, (u, z)
    prova("Ctrl e clic sul nome: la scheda completa si apre in un'altra pagina", scheda_a_parte)
    def molti():
        g = page("/devices.html"); inviati = []; g.route("**/api/peers/bulk", lambda r: (inviati.append(json.loads(r.request.post_data)), r.fulfill(json={"ok": True}))); g.wait_for_selector("#devBody tr >> nth=5"); c = g.locator("#devBody tr input[type=checkbox]"); c.nth(0).click(); c.nth(2).click(modifiers=["Shift"]); n = g.inner_text("#bulkCount"); so = g.get_attribute("#bulkSonda", "href"); v = g.is_visible("#bulkSuspend"), g.is_visible("#bulkResume"); p1 = g.locator(".drawer:not([hidden])").count()
        g.click("#bulkSuspend"); t = g.inner_text("#dlgBody"); g.fill("#dlgBody input[type=password]", PW); g.click("#dlgActions button[type=submit]"); g.wait_for_timeout(600); z = g.is_hidden("#bulkBar"); g.check("#selAll"); m = g.inner_text("#bulkCount"), g.is_visible("#bulkResume"); g.context.close()
        return n == "3 selezionati" and so.count("host%2010.0.0.") == 3 and "%20or%20" in so and v == (True, False) and p1 == 0 and "PC ufficio" in t and inviati and inviati[0]["action"] == "suspend" and len(inviati[0]["ids"]) == 3 and z and m == ("6 selezionati", True), (n, so, v, p1, inviati, z, m)
    prova("piu' dispositivi insieme: Maiusc, sospensione, ricerca di tutti in sondanet, seleziona tutti", molti)
    def tasti():
        g = page("/devices.html"); g.wait_for_selector("#devBody tr"); g.focus("#devBody tr .more"); g.keyboard.press("Enter"); g.wait_for_selector(".menu-box.float"); v = g.locator(".menu-box.float .menu-item b").all_inner_texts(); g.keyboard.press("ArrowDown"); a = g.evaluate("document.activeElement.innerText"); g.keyboard.press("Escape"); z = g.locator(".menu-box.float").count(), g.evaluate("document.activeElement.className"); g.context.close(); return v[:3] == ["Scheda completa", "Apri Sondanet", "Sospendi"] and "Rimuovi" in v[-1] and "Apri Sondanet" in a and z[0] == 0 and "more" in z[1], (v, a, z)
    prova("menu della riga usabile solo con la tastiera", tasti)
    def telefono():
        r = []
        for u in ("/", "/devices.html", "/devices.html#p=" + CASA[1]["id"], "/server.html"):
            g = page(u, w=390, h=844, tema="light"); g.wait_for_timeout(1500); r.append(g.evaluate("[document.documentElement.scrollWidth - innerWidth, [...document.querySelectorAll('.drawer:not([hidden])')].every(e => { const q = e.getBoundingClientRect(); return q.left >= 0 && q.right <= innerWidth; })]")); g.context.close()
        return all(x[0] <= 0 and x[1] for x in r), r
    prova("telefono: Panoramica, Dispositivi, pannello e Statistiche dentro lo schermo", telefono)
    def etichette():
        l = [dev(0, "Galaxy-Anna", geo=dict(CASA[0]["geo"], lat=45.7, lon=9.6)), dev(1, "PC-Ufficio", geo=dict(CASA[0]["geo"], lat=45.46, lon=9.19)), dev(2, "iPhone-Mario", geo=dict(CASA[0]["geo"], lat=45, lon=10.5)), dev(3, "Galaxy-Luca")]; g = page("/", l=l, w=390, h=844); g.wait_for_selector("#sceneBox.ready"); g.wait_for_timeout(2500)
        r = g.evaluate("[...document.querySelectorAll('.scene-svg .orb-cap .orb-name')].map(e => { const q = e.getBoundingClientRect(); return [e.textContent, q.left, q.top, q.right, q.bottom]; })"); g.context.close(); s = [(a[0], c[0]) for i, a in enumerate(r) for c in r[i + 1:] if a[1] < c[3] - 2 and c[1] < a[3] - 2 and a[2] < c[4] - 2 and c[2] < a[4] - 2]; return len(r) >= 4 and not s, (s, r)
    prova("telefono: sulla mappa 3D i nomi non si sovrappongono", etichette)

    # ---- scheda: parti e sessioni
    UNO = next(x for x in VERO["peers"] if x["ip"] == "10.0.0.2")
    def scheda(h=""):
        g = page(); g.unroute("**/api/state*"); g.goto(B + "/host.html?id=" + UNO["id"] + h); g.wait_for_selector("#hName:has-text('Telefono')"); return g
    def parti():
        g = scheda(); r = []
        for t in ("sessioni", "qualita", "configurazione", "riepilogo"): g.click("#t-" + t if g.locator("#t-" + t).count() else "#tabs button:has-text('%s')" % {"qualita": "Qualità"}.get(t, t.capitalize())); g.wait_for_timeout(120); r.append((g.url.split("#")[-1], g.locator("#tabs [aria-selected=true]").count()))
        g.context.close(); g = scheda("#qualita"); q = g.is_visible("#qPanel"), g.is_hidden("#route"); g.context.close(); return [x[0] for x in r[:3]] == ["sessioni", "qualita", "configurazione"] and "#" not in r[3][0] and all(x[1] == 1 for x in r) and q == (True, True), (r, q)
    prova("scheda in quattro parti, ognuna con il suo indirizzo", parti)
    def tabella():
        g = scheda("#sessioni"); g.wait_for_selector("#sesBody tr >> nth=14"); a = g.locator("#sesBody tr").count(), g.inner_text("#sesNums"), g.inner_text("#sesBody tr >> nth=0"), g.locator("#sesBody tr >> nth=1").inner_text(), g.get_attribute("#sesCsv", "href"), g.locator("#sesBody b").evaluate_all("l => l.some(e => e.textContent === 'Vodafone')"); g.click("#sesMore"); g.wait_for_selector("#sesBody tr >> nth=19"); z = g.is_hidden("#sesMore"); g.context.close()
        return a[0] == 15 and "20" in a[1] and "adesso" in a[2] and "1,0 GB" in a[2] and "<b>Vodafone</b>" in a[2] and "cambiato rete" in a[3] and a[4].endswith("/api/sessions.csv?id=" + UNO["id"]) and not a[5] and z, (a, z)
    prova("sessioni: elenco, sessione aperta, cambi di rete, tutte con un clic, nomi pericolosi come testo", tabella)
    def scarica():
        g = scheda("#sessioni"); g.wait_for_selector("#sesBody tr >> nth=1")
        with g.expect_download() as d: g.click("#sesCsv")
        t = open(d.value.path(), encoding="utf-8-sig").read(); n = d.value.suggested_filename; g.context.close(); return n.startswith("wgdash-sessioni-Telefono") and t.startswith("dispositivo;ip;inizio;fine"), (n, t[:80])
    prova("sessioni: il CSV si scarica dal browser", scarica)
    def collegamento(): g = scheda(); g.wait_for_selector("#actSonda:visible"); r = g.get_attribute("#actSonda", "href"), g.inner_text("#actSonda"), g.get_attribute("#actSonda", "rel"); g.context.close(); return r[0] == "https://192.168.1.20:8443/ricerca.html?q=host%2010.0.0.2&range=24h" and r[1] == "Apri Sondanet" and "noopener" in r[2] and "noreferrer" in r[2], r
    prova("«Apri Sondanet» apre la Ricerca gia' filtrata su quel dispositivo", collegamento)

    # ---- colori
    def colori(tema):
        g = page("/devices.html", tema=tema); g.wait_for_selector("#devBody tr"); v = g.evaluate("""() => { const c = document.createElement('canvas').getContext('2d', {willReadFrequently: true}), s = getComputedStyle(document.documentElement), rgb = n => { c.fillStyle = '#000'; c.fillStyle = s.getPropertyValue(n).trim(); c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
            const L = r => { const f = r.map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; }, K = (a, b) => { const x = L(a), y = L(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); }, o = {basso: [], fondo: {}};
            for (const t of ['--text', '--muted', '--accent', '--down', '--up', '--danger', '--online']) for (const f of ['--bg', '--surface', '--surface-2']) { const k = K(rgb(t), rgb(f)); if (k < 4.5) o.basso.push(t + ' su ' + f + ' ' + k.toFixed(2)); }
            const k = K(rgb('--btn-ink'), rgb('--btn')); if (k < 4.5) o.basso.push('pulsante ' + k.toFixed(2)); for (const f of ['--bg', '--surface', '--surface-2', '--border', '--accent', '--btn']) o.fondo[f] = rgb(f); return o; }"""); g.context.close(); return not v["basso"] and all(x[2] >= x[1] for x in v["fondo"].values()), v
    for t in ("dark", "light"): prova("colori (%s): nessun fondo verde, ogni scritta si legge (contrasto 4,5 a 1)" % t, lambda: colori(t))
    prova("nessun errore JavaScript o di sicurezza (CSP) nelle pagine", lambda: (not ERR, ERR[:4]))
    b.close()
print("%d/%d" % (sum(RES), len(RES))); sys.exit(0 if all(RES) else 1)
