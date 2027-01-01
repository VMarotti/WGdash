"""ui_lingua.py BASE UTENTE PASSWORD [filtro,filtro] - italiano o inglese (10.1) nel browser vero: interruttore in ogni posto, pagine gia' in memoria,
tasto Indietro, due schede, niente italiano rimasto, niente testo tagliato o fuori schermo, conferme ed errori."""
import os, json, re, sys, time
from concurrent.futures import ThreadPoolExecutor
from playwright.sync_api import sync_playwright
B, USER, PW = sys.argv[1:4]; SOLO = sys.argv[4].split(",") if len(sys.argv) > 4 else [""]; RES = []; ERR = []
def prova(n, fn):
    if not any(x in n for x in SOLO): return
    try: r = fn()
    except Exception as e: r = (False, "%s: %s" % (type(e).__name__, str(e).split("\n")[0]))
    ok, det = r if isinstance(r, tuple) else (r, ""); RES.append(bool(ok)); print(("PASS  " if ok else "FAIL  ") + n + ("" if ok else "  -> " + str(det)[:900]), flush=True)
PAROLE = r"\b(il|lo|la|gli|le|un|una|del|della|dei|delle|degli|nel|nella|sul|sulla|con|che|non|piu|più|sono|questo|questa|ogni|tutti|tutte|anche|dopo|prima|oggi|ieri|minuti|giorni|adesso|collegat[oiae]|dispositiv[oi]|chiudi|annulla|salva|togli|aggiungi|sospes[oi]|sessioni|operatore|luogo|chiave|nessun[oa]?|quando|dalla|alla|dal|altro|altri|fa|di|ed|ma|da|scaricat[oi]|inviat[oi]|ricevut[oi]|rete|errore|impostazioni|mostra|ultim[oiae]|scegli|dove|gennaio|dicembre|lun|mar|gio|ven|dom)\b"
RESTI = """nomi => { const it = new RegExp(%s, 'i'), out = new Set(), w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
 const via = t => { for (const x of nomi) t = t.split(x).join(' '); return t.trim(); };
 while (n = w.nextNode()) { const p = n.parentElement; if (!p || /SCRIPT|STYLE/.test(p.tagName) || p.closest('.seg.lang')) continue; const t = via(n.data); if (t && it.test(t)) out.add(t.slice(0, 120)); }
 for (const e of document.querySelectorAll('[title],[aria-label],[placeholder],[aria-valuetext]')) for (const a of ['title', 'aria-label', 'placeholder', 'aria-valuetext']) { const t = via(e.getAttribute(a) || ''); if (t && it.test(t)) out.add('@' + t.slice(0, 120)); }
 if (it.test(document.title.replace('Log', ''))) out.add('titolo: ' + document.title); return [...out]; }""" % json.dumps(PAROLE)
# testo tagliato (non dove i puntini sono voluti) e pagina piu' larga dello schermo
TAGLI = """() => { const o = []; if (document.documentElement.scrollWidth > innerWidth + 1) o.push('pagina larga ' + document.documentElement.scrollWidth);
 for (const e of document.querySelectorAll('button, .btn, th, .subtab, .chip, label, h1, h2, h3, summary, .badge, .tabbar a, nav a, .nums dt, .nums dd')) { if (!e.offsetParent || !e.textContent.trim()) continue; const s = getComputedStyle(e);
   if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth && s.display !== 'inline' && s.overflowX !== 'visible' && s.textOverflow !== 'ellipsis') o.push(e.tagName + '.' + e.className + ': ' + e.textContent.trim().slice(0, 40)); } return o; }"""
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME"), args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    def nuovo(w=1440, h=860, lang=None, dentro=True, tema="dark"):
        c = b.new_context(viewport={"width": w, "height": h}, color_scheme=tema, locale="it-IT", timezone_id="Europe/Rome", has_touch=w < 500)
        if dentro: c.add_cookies(CK)
        if lang: c.add_cookies([{"name": "wgdash-lang", "value": lang, "url": B}])
        g = c.new_page(); g.set_default_timeout(9000)
        g.on("pageerror", lambda e: ERR.append("ECC " + str(e)[:200])); g.on("console", lambda m: m.type == "error" and "Permissions-Policy" not in m.text and "Failed to load resource" not in m.text and ERR.append(m.text[:200])); return g
    def entra(g): g.fill("#username", USER); g.fill("#password", PW); g.keyboard.press("Enter"); g.wait_for_url(lambda u: "login.html" not in u); g.wait_for_selector(".side-foot .seg.lang, #navMore .seg.lang", state="attached")
    lingua = lambda g: g.evaluate("document.documentElement.lang"); biscotto = lambda g: next((c for c in g.context.cookies() if c["name"] == "wgdash-lang"), None)
    def cambia(g, a, dove=".side-foot"):
        with g.expect_navigation(): g.click("%s .seg.lang button[lang=%s]" % (dove, a))
        g.wait_for_selector(".seg.lang", state="attached")
    g0 = nuovo(dentro=False) if False else b.new_context(locale="it-IT").new_page(); g0.goto(B + "/login.html"); entra(g0); CK = [c for c in g0.context.cookies() if c["name"] == "wgdash_session"]
    S = g0.evaluate("fetch('/api/state', {headers: {'X-Requested-With': 'wgdash'}}).then(r => r.json())"); UNO = next(x for x in S["peers"] if x["ip"] == "10.0.0.2")
    NOMI = sorted({t for x in S["peers"] for t in (x["name"], x.get("note") or "") if t}, key=len, reverse=True)

    def ingresso():
        g = nuovo(dentro=False); g.goto(B + "/login.html?torna=%2Fdevices.html%3Fq%3Dtelefono"); a = g.inner_text("h1"), lingua(g)
        with g.expect_navigation(): g.click(".seg.lang button[lang=en]")
        g.wait_for_selector(".seg.lang"); d = g.inner_text("h1"), lingua(g), g.url.split("?")[-1]; r = g.evaluate(RESTI, []); g.fill("#username", USER); g.fill("#password", "sbagliata"); g.keyboard.press("Enter"); g.wait_for_selector("text=Wrong user"); g.fill("#password", PW); g.keyboard.press("Enter"); g.wait_for_url("**/devices.html?q=telefono"); g.wait_for_selector(".side-foot .seg.lang", state="attached")
        k = biscotto(g); return a[1] == "it" and d[1] == "en" and "torna=" in d[2] and not r and lingua(g) == "en" and g.inner_text("h1") == "Devices" and k["expires"] - time.time() > 360 * 86400 and k["sameSite"] == "Lax", (a, d, r, k)
    prova("pagina di accesso: English, messaggi in inglese, si entra dove si voleva andare e resta inglese", ingresso)

    PAGINE = [("Panoramica", "/"), ("Dispositivi", "/devices.html"), ("Mappa", "/map.html"), ("Statistiche", "/server.html"), ("Velocita'", "/speed.html"), ("Registro", "/audit.html"), ("Impostazioni", "/settings.html"), ("Imp. dispositivi", "/settings.html#peer"), ("Imp. accesso", "/settings.html#ldap"), ("Imp. copie", "/settings.html#off"), ("Imp. altri", "/settings.html#api"),
              ("Account", "/account.html"), ("Connessioni", "/endpoints.html?id=" + UNO["id"])] + [("Scheda " + t, "/host.html?id=" + UNO["id"] + "#" + t) for t in ("riepilogo", "sessioni", "qualita", "configurazione")]
    def giro(w, h, tema):
        def f():
            g = nuovo(w, h, "en", tema=tema); m = []
            for n, u in PAGINE:
                g.goto("about:blank"); g.goto(B + u); g.wait_for_timeout(1300); r = g.evaluate(RESTI, NOMI); t = g.evaluate(TAGLI)
                if lingua(g) != "en" or r or t: m.append((n, r, t))
            g.context.close(); return not m, m
        return f
    prova("computer, scuro: nessuna parola italiana in nessuna pagina, niente tagliato", giro(1440, 860, "dark"))
    prova("telefono, chiaro: nessuna parola italiana in nessuna pagina, niente fuori schermo", giro(390, 844, "light"))
    def stretto():
        m = []; g = nuovo(320, 640, "en")
        for n, u in PAGINE[:9]:
            g.goto(B + u); g.wait_for_timeout(700); t = g.evaluate(TAGLI)
            if t: m.append((n, t))
        for n, u in PAGINE[:9]:
            g.set_viewport_size({"width": 1280, "height": 700}); g.goto(B + u); g.wait_for_timeout(700)
            for w in (861, 1024, 1280):
                g.set_viewport_size({"width": w, "height": 700}); g.wait_for_timeout(150); t = g.evaluate(TAGLI)
                if t: m.append((n, w, t))
        g.context.close(); return not m, m
    prova("schermi da 320, 861, 1024 e 1280: niente fuori schermo", stretto)
    def colonne():
        m = []
        for l in ("it", "en"):
            g = nuovo(1280, 700, l); g.goto(B + "/devices.html"); g.wait_for_selector("#devBody tr")
            for w in range(861, 1500, 40):
                g.set_viewport_size({"width": w, "height": 700}); g.wait_for_timeout(70); r = g.evaluate("() => { const t = document.querySelector('.tablewrap'), b = document.querySelector('#devBody tr .more').getBoundingClientRect(); return [document.documentElement.scrollWidth - innerWidth, t.scrollWidth - t.clientWidth, b.right <= innerWidth] }")
                if r[0] > 0 or r[1] > 1 or not r[2]: m.append((l, w, r))
            g.context.close()
        return not m, m
    prova("elenco dei dispositivi a ogni larghezza: entra tutto, il menu della riga si vede sempre", colonne)

    def finestre():
        g = nuovo(lang="en"); m = []
        def apri(u, *passi):
            g.goto("about:blank"); g.goto(B + u); g.wait_for_timeout(900)
            try:
                for x in passi: x() if callable(x) else g.click(x, timeout=4000); g.wait_for_timeout(450)
            except Exception as e: m.append((u, [str(x)[:50] for x in passi], str(e).split("\n")[0])); return
            r = g.evaluate(RESTI, NOMI) + g.evaluate(TAGLI)
            if r: m.append((u, [str(x)[:50] for x in passi], r))
        H = "/host.html?id=" + UNO["id"]
        apri("/devices.html", "#addBtn"); apri("/devices.html", "#devBody tr:first-child td:nth-child(3)"); apri("/devices.html", "#colMenu summary"); apri("/devices.html", "#devBody tr:first-child .more")
        g.goto(B + H); g.wait_for_selector("#actMenu"); g.click("#actMenu summary"); voci = g.locator("#actBox button").count()
        for i in range(voci): apri(H, "#actMenu summary", lambda: g.locator("#actBox button").nth(i).click())
        apri(H, "#actSuspend"); apri("/settings.html", "#pwSwitch"); apri("/settings.html", "button:has-text('Unlock the settings')"); apri("/settings.html", "#bkNow"); apri("/", lambda: g.keyboard.press("Control+k")); apri("/", lambda: g.keyboard.press("Control+k"), lambda: g.keyboard.type("sett")); apri("/", lambda: g.click("#wallBtn, button:has-text('Wall mode')")); apri("/", "#placeSeg button[data-p=world]"); apri("/", "#viewSeg button[data-v=orbit]")
        for t in ("30 days", "Connected"): apri("/", lambda: g.locator("button:visible", has_text=t).first.click())
        g.context.close(); return not m and voci >= 6, (voci, m)
    prova("finestre, menu, pannello di lato, ricerca veloce, a parete: tutto in inglese", finestre)

    def barra():
        g = nuovo(); u = B + "/host.html?id=" + UNO["id"] + "#sessioni"; g.goto(u); g.wait_for_selector(".side-foot .seg.lang"); prima = g.inner_text("nav, .side") if False else g.inner_text(".side"); p0 = g.locator(".side-foot .seg.lang button[aria-pressed=true]").inner_text(); cambia(g, "en"); g.wait_for_timeout(600)
        x = lingua(g), g.url == u, g.locator("#t-sessioni").get_attribute("aria-selected"), g.locator(".side-foot .seg.lang button[aria-pressed=true]").inner_text(), "Overview" in g.inner_text(".side"); cambia(g, "it"); return p0 == "Italiano" and x == ("en", True, "true", "English", True) and lingua(g) == "it" and g.inner_text(".side").split("Ctrl")[1][:60] == prima.split("Ctrl")[1][:60] and biscotto(g)["value"] == "it", (p0, x)
    prova("in fondo al menu: cambia la pagina aperta, stesso indirizzo e stessa parte; si torna all'italiano", barra)
    def tastiera():
        g = nuovo(); g.goto(B + "/"); g.wait_for_selector(".side-foot .seg.lang"); g.keyboard.press("Control+k"); g.wait_for_timeout(300); g.keyboard.type("engl"); g.wait_for_timeout(300)
        with g.expect_navigation(): g.keyboard.press("Enter")
        a = lingua(g); g.wait_for_selector(".side-foot .seg.lang"); g.keyboard.press("Control+k"); g.wait_for_timeout(300); g.keyboard.type("ital"); g.wait_for_timeout(300)
        with g.expect_navigation(): g.keyboard.press("Enter")
        return a == "en" and lingua(g) == "it", (a, lingua(g))
    prova("Ctrl K: English e Italiano", tastiera)
    def telefono():
        g = nuovo(390, 844); g.goto(B + "/"); g.wait_for_selector("#navMoreBtn"); g.click("#navMoreBtn"); g.wait_for_timeout(300); r = g.locator("#navMore .seg.lang").bounding_box(); bt = [x.bounding_box()["height"] for x in g.locator("#navMore .seg.lang button").all()]; cambia(g, "en", "#navMore"); return lingua(g) == "en" and r["x"] >= 0 and r["x"] + r["width"] <= 390 and min(bt) >= 36, (lingua(g), r, bt)
    prova("telefono: menu Altro, pulsanti grandi abbastanza", telefono)
    def memoria():
        g = nuovo(); g.goto(B + "/"); g.wait_for_selector(".side-foot .seg.lang"); r = []
        for h in ("/devices.html", "/server.html", "/audit.html"): g.hover(".side a[href='%s']" % h); g.wait_for_timeout(350)
        cambia(g, "en")
        for h in ("/devices.html", "/server.html", "/audit.html"): g.click(".side a[href='%s']" % h); g.wait_for_url("**" + h); g.wait_for_timeout(500); r.append((h, lingua(g), g.inner_text("h1")))
        cambia(g, "it")
        for h in ("/devices.html", "/server.html"): g.click(".side a[href='%s']" % h); g.wait_for_url("**" + h); g.wait_for_timeout(500); r.append((h, lingua(g), g.inner_text("h1")))
        return [x[1] for x in r] == ["en"] * 3 + ["it"] * 2, r
    prova("pagine gia' scaricate passando sul menu: dopo il cambio arrivano nella lingua nuova", memoria)
    def indietro():
        g = nuovo(); g.goto(B + "/devices.html"); g.wait_for_timeout(600); g.click(".side a[href='/server.html']"); g.wait_for_url("**/server.html"); g.wait_for_timeout(500); cambia(g, "en"); g.wait_for_timeout(300); g.go_back(); g.wait_for_timeout(1500); a = g.url.split("/")[-1], lingua(g); g.go_forward(); g.wait_for_timeout(1500); return a == ("devices.html", "en") and (g.url.split("/")[-1], lingua(g)) == ("server.html", "en"), (a, g.url, lingua(g))
    prova("Indietro e Avanti dopo il cambio: le pagine di prima si allineano", indietro)
    def schede():
        g = nuovo(); g.goto(B + "/devices.html"); h = g.context.new_page(); h.goto(B + "/"); h.wait_for_selector(".side-foot .seg.lang"); cambia(h, "en"); a = lingua(g); torna = "Object.defineProperty(document, 'hidden', {get: () => false, configurable: true}); document.dispatchEvent(new Event('visibilitychange'))"
        g.wait_for_timeout(300)
        g.evaluate("document.querySelector('#addBtn').click()"); g.wait_for_selector("dialog[open]"); g.evaluate(torna); g.wait_for_timeout(700); c = lingua(g), g.locator("dialog[open]").count(); g.keyboard.press("Escape"); g.wait_for_timeout(300)
        with g.expect_navigation(timeout=6000): g.evaluate("setTimeout(() => { %s })" % torna)
        return a == "it" and c == ("it", 1) and lingua(g) == "en", (a, c, lingua(g))
    prova("altra scheda aperta: si allinea quando ci si torna, mai mentre c'e' una finestra aperta", schede)
    def ferma():          # se il server desse sempre la stessa lingua la pagina non deve ricaricarsi senza fine
        g = nuovo(lang="en"); n = [0]; g.on("framenavigated", lambda f: n.__setitem__(0, n[0] + 1)); g.route("**/*", lambda r: r.continue_(headers=dict(r.request.headers, cookie=re.sub(r"; ?wgdash-lang=en", "", r.request.headers.get("cookie", "")))) if r.request.resource_type == "document" else r.continue_())
        g.goto(B + "/audit.html"); g.wait_for_timeout(3000); return n[0] <= 3, n
    prova("niente ricariche a catena se pagina e scelta non vanno d'accordo", ferma)
    def errori():
        g = nuovo(lang="en"); g.goto(B + "/host.html?id=" + UNO["id"]); g.wait_for_selector("#actSuspend"); g.click("#actSuspend"); g.wait_for_selector("dialog[open]"); g.fill("dialog[open] input[type=password]", "sbagliata"); g.keyboard.press("Enter"); g.wait_for_selector("#dlgErr:visible"); t = g.inner_text("#dlgErr"); return "password" in t.lower() and not re.search(PAROLE, t, re.I), t
    prova("errore del server dentro una finestra: in inglese", errori)
    def sblocco():
        g = nuovo(lang="en"); g.goto(B + "/settings.html"); g.click("button:has-text('Unlock the settings')"); g.wait_for_selector("dialog[open]"); g.locator("dialog[open] input").first.fill("UNLOCK"); g.fill("dialog[open] input[type=password]", PW); g.keyboard.press("Enter"); g.wait_for_selector("#relockBtn:visible"); r = g.evaluate(RESTI, NOMI); g.click("#relockBtn"); g.wait_for_timeout(500)
        if g.locator("dialog[open]").count(): g.fill("dialog[open] input[type=password]", PW); g.keyboard.press("Enter")
        g.wait_for_selector("button:has-text('Unlock the settings')"); return not r, r
    prova("sblocco del server con la parola UNLOCK, e di nuovo bloccato", sblocco)
    def registro():
        def dati(l):
            g = nuovo(lang=l); g.goto(B + "/audit.html"); g.wait_for_selector("#auBody tr.au-day"); g.wait_for_timeout(500); return g
        R = [{"time": "2026-12-29 10:00:0%d" % i, "actor": "sistema", "action": a, "detail": d} for i, (a, d) in enumerate((("offsite_copy", "COPY FAILED: x"), ("offsite_copy", "copy of wg0.conf: y"), ("RIPRISTINO FALLITO", "check a and b"), ("vpn_enable", "FAILED, trying again every few seconds: z"), ("login_fail", "from 1.2.3.4"), ("login_ok", "from 1.2.3.4")))]
        g = nuovo(lang="en"); g.route("**/api/audit?*", lambda r: r.fulfill(json={"rows": R, "matches": 6, "total": 6, "actions": ["login_ok", "RIPRISTINO FALLITO"]})); g.goto(B + "/audit.html"); g.wait_for_selector("#auBody tr.au-day"); rossi = [("bad" in (x.get_attribute("class") or "")) for x in g.locator("#auBody tr:not(.au-day)").all()]; t = g.inner_text("#auBody"); o = g.locator("#auAction option").all_inner_texts()
        g2 = dati("en")
        with g2.expect_download() as d: g2.click("#auCsv")
        x = open(d.value.path(), encoding="utf-8-sig").read(); return rossi == [True, False, True, True, True, False] and "Restore failed" in t and o[0] == "All actions" and "Restore failed" in o and x.startswith("date;user;action;details") and "registro" not in d.value.suggested_filename, (rossi, t[:200], o, x[:80], d.value.suggested_filename)
    prova("registro: righe rosse anche in inglese, filtro e CSV in inglese", registro)
    def scarichi():
        g = nuovo(lang="en"); g.goto(B + "/server.html"); r = []
        for s in ("#csvAll", "a[href='/api/sessions.csv']"):
            with g.expect_download() as d: g.locator(s).first.click()
            r.append((d.value.suggested_filename, open(d.value.path(), encoding="utf-8-sig").readline().strip()[:60]))
        g.goto(B + "/settings.html")
        with g.expect_download() as d: g.click("text=Download the README")
        r.append((d.value.suggested_filename, open(d.value.path(), encoding="utf-8").readline().strip())); return "traffic" in r[0][0] and "device" in r[0][1] and "sessions" in r[1][0] and "start" in r[1][1] and "dashboard" in r[2][1].lower(), r
    prova("file scaricati dal computer: CSV e README in inglese", scarichi)
    def numeri():
        g = nuovo(lang="en"); h = nuovo(); r = []
        for x in (g, h): x.goto(B + "/"); x.wait_for_timeout(1500); r.append(x.inner_text("main, .main, body"))
        return re.search(r"\d\.\d (GB|MB|Mb/s|Kb/s)", r[0]) and not re.search(r"\d,\d (GB|MB|Mb/s|Kb/s)", r[0]) and re.search(r"\d,\d (GB|MB|Mb/s|Kb/s)", r[1]) and not re.search(r"\d\.\d (GB|MB|Mb/s|Kb/s)", r[1]), (r[0][:300], r[1][:300])
    prova("numeri: punto in inglese, virgola in italiano", numeri)
    prova("nessun errore nel browser", lambda: (not ERR, ERR[:6]))
    b.close()
print("=== %d ok, %d falliti ===" % (sum(RES), len(RES) - sum(RES))); sys.exit(0 if all(RES) else 1)
