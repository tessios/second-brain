import asyncio, sys, json, os, threading, http.server

ROOT = "/workspace/second-brain"
OUT = "/workspace/downloads/sb3d"
BUNDLE = "/workspace/downloads/second_brain_bundle.json"

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()
    def log_message(self, *a):
        pass

srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8144), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:8144/"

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
      t.objectStore('items').clear(); t.objectStore('meta').clear();
      items.forEach(it => t.objectStore('items').put(it));
      t.oncomplete = () => res(items.length); t.onerror = () => rej(t.error);
    };
    req.onerror = () => rej(req.error);
  });
  return items.length;
}"""

async def fps(page, ms=2000):
    return await page.evaluate("""async (ms) => await new Promise(res=>{let n=0;const t0=performance.now();
      function f(){n++;if(performance.now()-t0<ms)requestAnimationFrame(f);else res(Math.round(n*1000/(performance.now()-t0)));}requestAnimationFrame(f);})""", ms)

async def main():
    errors = []
    raw = json.load(open(BUNDLE))
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
        pg.on("pageerror", lambda e: errors.append(("pageerror", str(e))))
        pg.on("console", lambda m: errors.append(("console", m.text[:180])) if m.type == "error" else None)
        await pg.goto(BASE + "index.html?inject=1", wait_until="load")
        await pg.evaluate(INJECT, raw)
        await pg.goto(BASE + "index.html?it=1", wait_until="load")
        await pg.wait_for_timeout(2200)
        await pg.evaluate("() => window.__sb.graph.setAuto(false)")
        await pg.wait_for_timeout(200)
        await pg.screenshot(path=f"{OUT}/j1.png")

        # 성단 포커스 (드래그 없이 앱 API 경로)
        await pg.evaluate("() => window.__sb.graph.focusCluster('용접')")
        await pg.wait_for_timeout(350)
        await pg.screenshot(path=f"{OUT}/j2.png")
        await pg.wait_for_timeout(900)
        await pg.screenshot(path=f"{OUT}/j3.png")
        print("focused view:", json.dumps(await pg.evaluate("() => window.__sb.graph.view"), ensure_ascii=False))
        print("panel:", await pg.evaluate("() => !document.getElementById('panel').hidden"),
              await pg.evaluate("() => document.querySelector('#panelBody h2')?.textContent"))

        # 골라 보기
        await pg.evaluate("() => window.__sb.graph.clear()")
        await pg.wait_for_timeout(800)
        await pg.click("#graphMode button[data-mode='pick']")
        await pg.wait_for_timeout(600)
        await pg.screenshot(path=f"{OUT}/j4.png")
        await pg.click("#graphMode button[data-mode='browse']")

        # 회전 (드래그)
        await pg.wait_for_timeout(200)
        await pg.mouse.move(720, 420); await pg.mouse.down()
        for i in range(12): await pg.mouse.move(720 + i * 26, 420 + i * 2); await pg.wait_for_timeout(25)
        await pg.mouse.up()
        await pg.wait_for_timeout(700)
        await pg.screenshot(path=f"{OUT}/j5.png")

        # 검색 필터
        await pg.click("#btnSearch") if await pg.is_visible("#btnSearch") else None
        await pg.fill("#q", "용접")
        await pg.wait_for_timeout(700)
        await pg.screenshot(path=f"{OUT}/i6-search.png")
        print("match count:", await pg.evaluate("() => window.__sb.graph ? 'ok' : 'no'"))
        await pg.fill("#q", "")
        await pg.wait_for_timeout(300)

        # 타임라인 / 탐색 탭
        await pg.click(".tab[data-view='timeline']")
        await pg.wait_for_timeout(400)
        await pg.screenshot(path=f"{OUT}/i7-timeline.png")
        await pg.click(".tab[data-view='explore']")
        await pg.wait_for_timeout(400)
        await pg.screenshot(path=f"{OUT}/i8-explore.png")
        await pg.click(".tab[data-view='graph']")
        await pg.wait_for_timeout(500)

        # 자동 회전 토글
        await pg.click("#zSpin")
        auto1 = await pg.evaluate("() => window.__sb.graph.auto")
        await pg.click("#zSpin")
        auto2 = await pg.evaluate("() => window.__sb.graph.auto")
        print("auto toggle:", auto1, auto2)
        print("fps:", await fps(pg))
        await b.close()
    print("errors:", json.dumps(errors, ensure_ascii=False))

asyncio.run(main())
