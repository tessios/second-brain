import asyncio, sys, json, os, threading, http.server

ROOT = "/workspace/second-brain"
OUT = "/workspace/downloads/sb3d"
os.makedirs(OUT, exist_ok=True)
BUNDLE = "/workspace/downloads/second_brain_bundle.json"

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()
    def log_message(self, *a):
        pass

srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8138), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:8138/"

from playwright.async_api import async_playwright

INJECT = """async (raw) => {
  const mod = await import('/js/data.js?inject=1');
  const items = mod.parseBundle(raw);
  await new Promise((res, rej) => {
    const req = indexedDB.open('second-brain', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => {
      const db = req.result;
      const t = db.transaction(['items', 'meta'], 'readwrite');
      t.objectStore('items').clear();
      t.objectStore('meta').clear();
      items.forEach(it => t.objectStore('items').put(it));
      t.oncomplete = () => res(items.length);
      t.onerror = () => rej(t.error);
    };
    req.onerror = () => rej(req.error);
  });
  return items.length;
}"""

async def fps(page, ms=2000):
    return await page.evaluate("""async (ms) => await new Promise(res => {
      let n = 0; const t0 = performance.now();
      function f() { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(Math.round(n * 1000 / (performance.now() - t0))); }
      requestAnimationFrame(f);
    })""", ms)

async def main():
    errors = []
    raw = json.load(open(BUNDLE))
    async with async_playwright() as p:
        b = await p.chromium.launch()
        d = await b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        d.on("pageerror", lambda e: errors.append(("pageerror", str(e))))
        d.on("console", lambda m: errors.append(("console-" + m.type, m.text[:200])) if m.type in ("error",) else None)
        await d.goto(BASE + "index.html?inject=1", wait_until="load")
        n = await d.evaluate(INJECT, raw)
        print("injected:", n)
        await d.goto(BASE + "index.html?real=1", wait_until="load")
        await d.wait_for_timeout(2500)
        info = await d.evaluate("() => ({view: window.__sb.graph.view, hubs: window.__sb.graph.hubCount, links: window.__sb.graph.linkCount, items: window.__sb.items.length})")
        print("info:", json.dumps(info, ensure_ascii=False))
        await d.screenshot(path=f"{OUT}/r-d1c.png")
        print("fps:", await fps(d))
        await d.wait_for_timeout(1800)
        await d.screenshot(path=f"{OUT}/r-d2c.png")
        # 성단 클릭
        box = await d.evaluate("() => { const h = window.__sb.graph; return null; }")
        await b.close()
    print("errors:", json.dumps(errors, ensure_ascii=False))

asyncio.run(main())
