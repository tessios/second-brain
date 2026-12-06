import asyncio, threading, http.server, json, os

ROOT = "/workspace/second-brain"
OUT = "/workspace/second-brain/shots"

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()
    def log_message(self, *a):
        pass

srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8145), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:8145/"

from playwright.async_api import async_playwright

async def fps(pg, ms=2000):
    return await pg.evaluate("""async (ms) => await new Promise(res=>{let n=0;const t0=performance.now();
      function f(){n++;if(performance.now()-t0<ms)requestAnimationFrame(f);else res(Math.round(n*1000/(performance.now()-t0)));}requestAnimationFrame(f);})""", ms)

async def main():
    errs = []
    async with async_playwright() as p:
        b = await p.chromium.launch()
        d = await b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        d.on("pageerror", lambda e: errs.append(("pageerror", str(e))))
        d.on("console", lambda m: errs.append(("console", m.text[:200])) if m.type == "error" else None)
        await d.goto(BASE, wait_until="load")
        await d.wait_for_timeout(2600)
        await d.screenshot(path=f"{OUT}/v6-3d-desktop.png")
        print("view:", json.dumps(await d.evaluate("() => window.__sb.graph.view")))
        print("fps desktop dpr2:", await fps(d))
        await d.click("#graphMode button[data-mode='pick']")
        await d.wait_for_timeout(500)
        await d.screenshot(path=f"{OUT}/v6-3d-pick.png")
        await d.click("#graphMode button[data-mode='browse']")
        await d.evaluate("() => window.__sb.graph.focusCluster('용접')")
        await d.wait_for_timeout(1100)
        await d.screenshot(path=f"{OUT}/v6-3d-focus.png")
        await d.evaluate("() => { document.getElementById('panelClose').click(); }")
        await d.wait_for_timeout(900)

        m = await b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
        m.on("pageerror", lambda e: errs.append(("m-pageerror", str(e))))
        m.on("console", lambda msg: errs.append(("m-console", msg.text[:200])) if msg.type == "error" else None)
        await m.goto(BASE, wait_until="load")
        await m.wait_for_timeout(2600)
        await m.screenshot(path=f"{OUT}/v6-3d-mobile.png")
        print("mobile fps:", await fps(m, 1500))
        print("errors:", json.dumps(errs, ensure_ascii=False))
        await b.close()

asyncio.run(main())
