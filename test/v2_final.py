"""배포본에서 실데이터(295건)로 최종 확인 스크린샷을 남긴다.

    LD_LIBRARY_PATH=/workspace/.libs/usr/lib/x86_64-linux-gnu python3 test/v2_final.py
"""
import asyncio, sys

from playwright.async_api import async_playwright

URL = "https://tessios.github.io/second-brain/"
OUT = "/workspace/downloads/second-brain-shots"
BUNDLE = "/workspace/downloads/second_brain_bundle.json"


async def main():
    errs = []
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        pg = await ctx.new_page()
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
        await pg.goto(URL, wait_until="load")
        await pg.wait_for_selector("#legend .legend-row", timeout=25000)
        await pg.wait_for_timeout(1500)
        await pg.click("#btnImport")
        await pg.set_input_files("#file", BUNDLE)
        await pg.wait_for_timeout(4500)
        print("metrics:", (await pg.inner_text("#metrics")).replace("\n", " "))
        print("legend:", (await pg.inner_text("#legend")).replace("\n", " | ")[:260])
        print("chips:", (await pg.inner_text("#chips")).replace("\n", " | "))
        await pg.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        await pg.screenshot(path=f"{OUT}/v2-real-desktop.png")

        # 성단 탭 → 확대 + 주변 라벨
        box = await pg.locator("#graph").bounding_box()
        v = await pg.evaluate("window.__sb.graph.view")
        hub = await pg.evaluate("() => { const g = window.__sb.graph; const n = g.node('t:용접'); return n ? {x:n.x,y:n.y} : null; }")
        if hub:
            await pg.mouse.click(box["x"] + hub["x"] * v["k"] + v["x"], box["y"] + hub["y"] * v["k"] + v["y"])
            await pg.wait_for_timeout(1200)
            await pg.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
            await pg.wait_for_timeout(200)
            print("hub panel:", (await pg.inner_text("#panelBody")).replace("\n", " / ")[:110])
            await pg.screenshot(path=f"{OUT}/v2-real-hub.png")
        await pg.evaluate("window.__sb.graph.clear()")
        await pg.wait_for_timeout(400)

        m = await ctx.new_page()
        await m.set_viewport_size({"width": 390, "height": 844})
        m.on("pageerror", lambda e: errs.append("mobile pageerror: " + str(e)))
        await m.goto(URL, wait_until="load")
        await m.wait_for_selector("#legend .legend-row", timeout=25000)
        await m.wait_for_timeout(4000)
        print("mobile metrics:", (await m.inner_text("#metrics")).replace("\n", " "))
        print("mobile overflow:", await m.evaluate("({sw:document.documentElement.scrollWidth, cw:document.documentElement.clientWidth})"))
        await m.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        await m.screenshot(path=f"{OUT}/v2-real-mobile.png")
        await m.evaluate("window.__sb.graph.zoomBy(2.4)")
        await m.wait_for_timeout(900)
        await m.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        await m.screenshot(path=f"{OUT}/v2-real-mobile-zoom.png")
        await b.close()
    print("errors:", errs[:6])


asyncio.run(main())
