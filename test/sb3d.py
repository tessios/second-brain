import asyncio, sys, json, os, threading, functools, http.server

ROOT = "/workspace/second-brain"
os.makedirs("/workspace/downloads/sb3d", exist_ok=True)
OUT = "/workspace/downloads/sb3d"

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()
    def log_message(self, *a):
        pass

srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8137), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:8137/"

from playwright.async_api import async_playwright


async def fps(page, ms=2000):
    return await page.evaluate("""async (ms) => {
      return await new Promise(res => {
        let n = 0; const t0 = performance.now();
        function f() { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(Math.round(n * 1000 / (performance.now() - t0))); }
        requestAnimationFrame(f);
      });
    }""", ms)


async def main():
    errors = []
    async with async_playwright() as p:
        b = await p.chromium.launch()
        d = await b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        d.on("pageerror", lambda e: errors.append(("pageerror", str(e))))
        d.on("console", lambda m: errors.append(("console-" + m.type, m.text)) if m.type in ("error", "warning") else None)
        await d.goto(BASE, wait_until="load")
        await d.wait_for_timeout(2500)
        await d.screenshot(path=f"{OUT}/s1.png")
        await d.wait_for_timeout(1500)
        await d.screenshot(path=f"{OUT}/s2.png")
        info = await d.evaluate("() => window.__sb && window.__sb.graph ? ({...window.__sb.graph.view, hubs: window.__sb.graph.hubCount, links: window.__sb.graph.linkCount, size: window.__sb.graph.size}) : null")
        print("desktop:", json.dumps(info, ensure_ascii=False))
        print("desktop fps:", await fps(d))
        await b.close()
    print("errors:", json.dumps(errors, ensure_ascii=False))


asyncio.run(main())
