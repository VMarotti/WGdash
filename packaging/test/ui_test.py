import os, asyncio, sys, json, time
NAME = "Portatile-UI-%d" % (int(time.time()) % 100000)
from playwright.async_api import async_playwright
B, USER, PW, OUT = sys.argv[1:5]
PAGES = ["index.html", "host.html", "devices.html", "map.html", "endpoints.html", "audit.html", "server.html", "settings.html", "account.html", "speed.html"]
RES = []
def check(name, ok, det=""):
    RES.append(bool(ok)); print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else "  -> " + str(det)[:300]), flush=True)
async def login(pg):
    await pg.goto(B + "/login.html"); await pg.fill("#user, input[autocomplete=username]", USER)
    await pg.fill("input[type=password]", PW); await pg.keyboard.press("Enter"); await pg.wait_for_url(lambda u: "login.html" not in u, timeout=8000)
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path=os.environ.get("CHROME"), args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        async def giro(theme):                 # i due temi insieme: sono pagine diverse, ognuna col suo accesso
            for dev, vp, mob in (("desktop", {"width": 1280, "height": 900}, False), ("telefono", {"width": 390, "height": 844}, True), ("tablet", {"width": 820, "height": 1180}, True)):
                ctx = await br.new_context(viewport=vp, color_scheme=theme, is_mobile=mob, has_touch=mob)
                pg = await ctx.new_page(); errs = []; bad = []
                pg.on("console", lambda m: errs.append(m.text) if m.type == "error" and "Cross-Origin-Opener-Policy header has been ignored" not in m.text else None)
                pg.on("pageerror", lambda e: errs.append(str(e)))
                pg.on("response", lambda r: bad.append("%s %s" % (r.status, r.url)) if r.status >= 400 and r.url.startswith(B) else None)
                try:
                    await login(pg); check(f"{theme}/{dev}: login dal browser", True)
                except Exception as e:
                    check(f"{theme}/{dev}: login dal browser", False, e); await ctx.close(); continue
                for P in PAGES:
                    errs.clear(); bad.clear()
                    await pg.goto(B + "/" + P); await pg.wait_for_timeout(1300)
                    ov = await pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
                    check(f"{theme}/{dev}: {P} senza errori JS", not errs, errs[:3])
                    check(f"{theme}/{dev}: {P} senza risposte di errore", not bad, bad[:3])
                    check(f"{theme}/{dev}: {P} non sborda in orizzontale", ov <= 1, ov)
                    await pg.screenshot(path=f"{OUT}/{theme}-{dev}-{P.replace('.html','')}.jpg", type="jpeg", quality=70, full_page=False)
                await ctx.close()
        await asyncio.gather(giro("light"), giro("dark"))
        # azioni vere: aggiunta dispositivo con QR, token di sola lettura, logout
        ctx = await br.new_context(viewport={"width": 1280, "height": 900}); pg = await ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        await login(pg)
        await pg.goto(B + "/devices.html"); await pg.wait_for_timeout(1200)
        n0 = await pg.evaluate("document.body.innerText.split('Portatile-UI').length")
        await pg.click("#addBtn"); await pg.wait_for_timeout(800)
        await pg.fill("#dlgBody input[type=text] >> nth=0", NAME)
        await pg.fill("#dlgBody input[type=password]", PW)
        await pg.click("#dlgActions button[type=submit]"); await pg.wait_for_timeout(2000)
        qr = await pg.locator("#dlgBody canvas, #dlgBody img, #dlgBody svg").count()
        await pg.screenshot(path=f"{OUT}/azione-qr.jpg", type="jpeg", quality=70)
        check("aggiunta dispositivo dal browser: QR mostrato", qr > 0, await pg.inner_text("#dlgBody"))
        btns = pg.locator("#dlgActions button"); await btns.last.click(); await pg.wait_for_timeout(1500)
        if await pg.locator("dialog[open]").count():
            await pg.locator("#dlgActions button").last.click(); await pg.wait_for_timeout(1000)
        txt = await pg.inner_text("body")
        check("il nuovo dispositivo compare nell'elenco", NAME in txt, txt[:200])
        # scheda unica del dispositivo: apertura dall'elenco, nota, sospensione, Ctrl K, orbita e corsie, rimozione
        await pg.click(f"#devBody a:has-text('{NAME}')"); await pg.wait_for_selector(".drawer:not([hidden])"); await pg.wait_for_timeout(500)
        check("clic sull'elenco: il pannello di lato con quel dispositivo", NAME == await pg.inner_text("#drName"), await pg.inner_text("#drName"))
        await pg.click(".drawer a:has-text('Scheda completa')"); await pg.wait_for_url("**/host.html?id=*"); await pg.wait_for_timeout(1200)
        check("«Scheda completa»: scheda del dispositivo", NAME in await pg.inner_text("#hName"))
        async def confirm():
            await pg.fill("#dlgBody input[type=password]", PW); await pg.click("#dlgActions button[type=submit]"); await pg.wait_for_timeout(1500)
        async def menu(t):
            await pg.click("#actMenu summary"); await pg.click(f"#actBox button:has-text('{t}')"); await pg.wait_for_timeout(400)
        await menu("Modifica nota"); await pg.fill("#dlgBody input[type=text]", "nota <b>x</b>"); await confirm(); await pg.wait_for_timeout(1500)
        cal = await pg.evaluate("(() => { const w = document.querySelector('#calWrap').getBoundingClientRect(), d = [...document.querySelectorAll('#cal .cal-d')].map(e => e.getBoundingClientRect()); return [d.length, d.every(r => r.left >= w.left - 1 && r.right <= w.right + 1)]; })()")
        check("scheda: il calendario mostra almeno tre mesi, solo settimane intere che ci stanno", cal[0] >= 84 and cal[1], cal)
        check("scheda: percorso fino al server di Roma", await pg.locator("#route .stop").count() == 3 and "Roma" in await pg.inner_text("#route"))
        check("nota salvata e mostrata come testo", await pg.inner_text("#hNote") == "nota <b>x</b>")
        await pg.click("#actSuspend"); await pg.wait_for_timeout(300); await confirm(); await pg.wait_for_timeout(1500)
        check("sospensione dalla scheda", "Sospeso" in await pg.inner_text("#vTitle") and await pg.inner_text("#actSuspend") == "Riattiva")
        await menu("Nuovo QR"); await confirm()
        check("rigenera chiave: QR mostrato", await pg.locator("#qrBox > *").count() > 0)
        await pg.click("#dlgActions button:has-text('Fatto')"); await pg.wait_for_timeout(400); await pg.click("#dlgActions button:has-text('Chiudi')")
        check("la chiave privata non resta nella pagina", "PrivateKey" not in await pg.content())
        await pg.goto(B + "/"); await pg.wait_for_timeout(1800)
        check("panoramica: chi non e' collegato e' contato sotto l'elenco", "sospeso" in await pg.inner_text("#liveOff"), await pg.inner_text("#liveOff"))
        check("panoramica: una torta, quattro anelli, grafico nel tempo", await pg.locator("#who").count() == 1 and await pg.locator("#rings .gauge").count() == 4 and await pg.locator("#flow svg").count() == 1)
        vp = pg.viewport_size; await pg.set_viewport_size({"width": 1600, "height": 900}); await pg.wait_for_timeout(700)
        check("panoramica: tutto in una schermata, senza scorrere", await pg.evaluate("document.querySelector('#low').getBoundingClientRect().bottom <= innerHeight"), await pg.evaluate("[document.querySelector('#low').getBoundingClientRect().bottom, innerHeight]")); await pg.set_viewport_size(vp)
        check("panoramica: Italia in 3D con il server a Roma", await pg.locator("#sceneBox.ready canvas").count() == 1 and "Roma" in (await pg.locator(".scene-svg").text_content()))
        await pg.click("#placeSeg button[data-p=world]"); await pg.wait_for_timeout(2500)
        check("panoramica: mondo in 3D", await pg.locator("#sceneBox.world").count() == 1)
        await pg.click("#placeSeg button[data-p=auto]")
        await pg.goto(B + "/?parete"); await pg.wait_for_timeout(1500)
        check("schermo a parete: niente menu", await pg.locator("body.wall").count() == 1 and not await pg.locator(".side, nav").first.is_visible())
        await pg.click("#wallExit"); await pg.wait_for_timeout(500); check("schermo a parete: uscita", await pg.locator("body.wall").count() == 0)
        await pg.click("#viewSeg button[data-v=orbit]"); await pg.wait_for_timeout(500)
        check("panoramica: orbita disegnata", await pg.locator(".orbit-svg .orb").count() > 0)
        await pg.reload(); await pg.wait_for_timeout(1200)
        check("la scelta «Orbita» resta", await pg.locator("#mapPanel").is_hidden() and await pg.locator("#orbitPanel").is_visible())
        await pg.click("#viewSeg button[data-v=map]")
        await pg.keyboard.press("Control+k"); await pg.keyboard.type(NAME.lower()); await pg.wait_for_timeout(900); await pg.keyboard.press("Enter")
        await pg.wait_for_url("**/host.html?id=*"); await pg.wait_for_timeout(900)
        check("Ctrl K apre il dispositivo", NAME in await pg.inner_text("#hName"))
        await pg.goto(B + "/settings.html#api"); await pg.wait_for_timeout(1200)
        if await pg.locator("#rtRevoke").count() and await pg.locator("#rtRevoke").is_visible():
            pass
        await pg.fill("#rtLabel", "sondanet"); await pg.fill("#rtNets", "")
        await pg.click("#rtCreate"); await pg.wait_for_timeout(500)
        await pg.fill("#dlgBody input[type=password]", PW); await pg.keyboard.press("Enter"); await pg.wait_for_timeout(1500)
        tok = await pg.input_value("#dlgBody textarea")
        r = await pg.request.get(B + "/api/v1/peer-names", headers={"Authorization": "Bearer " + tok})
        body = await r.text()
        check("token creato dal browser e letto come sondanet", r.status == 200 and NAME in body, (r.status, body[:150]))
        await pg.click("#dlgActions button:has-text('Chiudi')"); await pg.wait_for_timeout(600)
        await pg.goto(B + "/devices.html"); await pg.wait_for_timeout(1000)
        await pg.click(f"#devBody a:has-text('{NAME}')"); await pg.click(".drawer a:has-text('Scheda completa')"); await pg.wait_for_url("**/host.html?id=*"); await pg.wait_for_timeout(900)
        await menu("Rimuovi"); await confirm(); await pg.wait_for_timeout(1200)
        check("rimozione dalla scheda: torna all'elenco senza il dispositivo", "devices.html" in pg.url and NAME not in await pg.inner_text("#devBody"))
        check("nessun errore JS nelle azioni", not errs, errs[:3])
        await ctx.close(); await br.close()
    print("==== %d/%d controlli superati ====" % (sum(RES), len(RES)))
    sys.exit(0 if all(RES) else 1)
asyncio.run(main())
