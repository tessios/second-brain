import asyncio, sys, json, os, threading, http.server

ROOT = "/workspace/second-brain"
OUT = "/workspace/downloads/sb3d"
os.makedirs(OUT, exist_ok=True)

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()
    def log_message(self, *a):
        pass

srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8143), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:8143/"

from playwright.async_api import async_playwright

async def fps(page, ms=2000):
    return await page.evaluate("""async (ms) => await new Promise(res=>{let n=0;const t0=performance.now();
      function f(){n++;if(performance.now()-t0<ms)requestAnimationFrame(f);else res(Math.round(n*1000/(performance.now()-t0)));}requestAnimationFrame(f);})""", ms)

async def main():
    errors = []
    async with async_playwright() as p:
        b = await p.chromium.launch()
        # ── 모바일 ──
        m = await b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
        m.on("pageerror", lambda e: errors.append(("m-pageerror", str(e))))
        m.on("console", lambda msg: errors.append(("m-console", msg.text[:200])) if msg.type == "error" else None)
        await m.goto(BASE, wait_until="load")
        await m.wait_for_timeout(2500)
        await m.screenshot(path=f"{OUT}/q1.png")
        print("mobile view:", json.dumps(await m.evaluate("() => window.__sb.graph.view"), ensure_ascii=False))
        print("mobile fps:", await fps(m, 1500))
        # 성단 배지 탭 → 포커스/확대 + 패널
        info = await m.evaluate("""() => {
          const g = window.__sb.graph;
          const h = g.node('t:' + '기타·기록') || null;
          return {has: !!h};
        }""")
        print("hub node:", info)
        await m.tap("#btnLegend")
        await m.wait_for_timeout(400)
        await m.screenshot(path="/workspace/downloads/sb3d/q2b-legend.png")
        await m.click(".cluster-key")
        await m.wait_for_timeout(1100)
        await m.screenshot(path="/workspace/downloads/sb3d/q3b-focus.png")
        print("after legend click view:", json.dumps(await m.evaluate("() => window.__sb.graph.view"), ensure_ascii=False))
        print("panel open:", await m.evaluate("() => !document.getElementById('panel').hidden"),
              await m.evaluate("() => document.querySelector('#panelBody h2')?.textContent"))

        # 화면을 끌어 회전 (터치 스와이프)
        await m.click("#panelClose")
        await m.wait_for_timeout(700)
        box = await m.evaluate("() => { const r = document.getElementById('graph').getBoundingClientRect(); return {x: r.x + r.width/2, y: r.y + r.height/2}; }")
        await m.mouse.move(box["x"], box["y"])
        await m.mouse.down()
        for i in range(8):
            await m.mouse.move(box["x"] + (i + 1) * 18, box["y"])
            await m.wait_for_timeout(30)
        await m.mouse.up()
        await m.wait_for_timeout(600)
        await m.screenshot(path="/workspace/downloads/sb3d/q5-swiped.png")
        print("after swipe view:", json.dumps(await m.evaluate("() => window.__sb.graph.view"), ensure_ascii=False))
        await b.close()
    print("errors:", json.dumps(errors, ensure_ascii=False))

asyncio.run(main())
