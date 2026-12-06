import asyncio, json, os
from playwright.async_api import async_playwright
from PIL import Image, ImageChops
import numpy as np

OUT = "/workspace/downloads/sb3d/live"
os.makedirs(OUT, exist_ok=True)
URL = "https://tessios.github.io/second-brain/"

def diff(a, b):
    ia = Image.open(a).convert("RGB"); ib = Image.open(b).convert("RGB")
    arr = np.asarray(ImageChops.difference(ia, ib)).astype(int).sum(axis=2)
    return {"changed_px": int((arr > 18).sum()), "mean": round(float(arr.mean()), 2)}

async def fps(pg, ms=2000):
    return await pg.evaluate("""async (ms) => await new Promise(res=>{let n=0;const t0=performance.now();
      function f(){n++;if(performance.now()-t0<ms)requestAnimationFrame(f);else res(Math.round(n*1000/(performance.now()-t0)));}requestAnimationFrame(f);})""", ms)

async def main():
    errs = []
    async with async_playwright() as p:
        b = await p.chromium.launch()
        d = await b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        d.on("pageerror", lambda e: errs.append(("desktop-pageerror", str(e))))
        d.on("console", lambda m: errs.append(("desktop-console", m.text[:200])) if m.type == "error" else None)
        await d.goto(URL, wait_until="load")
        await d.wait_for_timeout(3000)
        await d.screenshot(path=f"{OUT}/live-desktop-1.png")
        print("desktop view:", json.dumps(await d.evaluate("() => ({...window.__sb.graph.view, hubs: window.__sb.graph.hubCount, links: window.__sb.graph.linkCount})")))
        await d.wait_for_timeout(1200)
        await d.screenshot(path=f"{OUT}/live-desktop-2.png")
        print("rotation diff:", diff(f"{OUT}/live-desktop-1.png", f"{OUT}/live-desktop-2.png"))
        print("desktop fps:", await fps(d))

        # 범례로 성단 포커스
        await d.click("#btnLegend")
        await d.wait_for_timeout(300)
        await d.screenshot(path=f"{OUT}/live-desktop-legend.png")
        await d.click(".cluster-key")
        await d.wait_for_timeout(1200)
        await d.screenshot(path=f"{OUT}/live-desktop-focus.png")
        print("after legend click:", json.dumps(await d.evaluate("() => window.__sb.graph.view")))
        print("panel:", await d.evaluate("() => !document.getElementById('panel').hidden"),
              await d.evaluate("() => document.querySelector('#panelBody h2')?.textContent"))

        # 빈 곳 클릭 → 선택 해제
        await d.click("#panelClose")
        await d.wait_for_timeout(900)
        print("panel after close:", await d.evaluate("() => !document.getElementById('panel').hidden"))
        print("view after close:", json.dumps(await d.evaluate("() => window.__sb.graph.view")))

        # 모바일
        m = await b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
        m.on("pageerror", lambda e: errs.append(("mobile-pageerror", str(e))))
        m.on("console", lambda msg: errs.append(("mobile-console", msg.text[:200])) if msg.type == "error" else None)
        await m.goto(URL, wait_until="load")
        await m.wait_for_timeout(3000)
        await m.screenshot(path=f"{OUT}/live-mobile-1.png")
        await m.wait_for_timeout(1200)
        await m.screenshot(path=f"{OUT}/live-mobile-2.png")
        print("mobile rotation diff:", diff(f"{OUT}/live-mobile-1.png", f"{OUT}/live-mobile-2.png"))
        print("mobile fps:", await fps(m, 1500))
        print("mobile safe area:", await m.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--safe-t')"))
        print("errors:", json.dumps(errs, ensure_ascii=False))
        await b.close()

asyncio.run(main())
