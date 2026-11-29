"""실데이터로 타임라인·탐색·상세 패널·성단 탭을 확인한다.

    LD_LIBRARY_PATH=/workspace/.libs/usr/lib/x86_64-linux-gnu python3 test/v2_views.py
"""
import asyncio, signal, subprocess, sys, time

from playwright.async_api import async_playwright

ROOT = "/workspace/second-brain"
PORT = 8795
OUT = "/workspace/downloads/second-brain-shots"


async def main():
    srv = subprocess.Popen([sys.executable, f"{ROOT}/test/serve.py", str(PORT)], cwd=ROOT,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            ctx = await b.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
            pg = await ctx.new_page()
            errs = []
            pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
            pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
            await pg.goto(f"http://127.0.0.1:{PORT}/index.html")
            await pg.wait_for_selector("#legend .legend-row")
            await pg.click("#btnImport")
            await pg.set_input_files("#file", "/workspace/downloads/second_brain_bundle.json")
            await pg.wait_for_timeout(3500)

            await pg.click('.tab[data-view="timeline"]')
            await pg.wait_for_timeout(500)
            print("timeline:", (await pg.inner_text("#timelineMeta")).strip())
            await pg.screenshot(path=f"{OUT}/v2-view-timeline.png")

            await pg.click('.tab[data-view="explore"]')
            await pg.wait_for_timeout(500)
            print("topics:", (await pg.inner_text("#topicCount")).strip())
            print("topic chips:", (await pg.inner_text("#topicCloud")).replace("\n", " | ")[:180])
            print("cards:", await pg.locator("#exploreList .lcard").count())
            await pg.screenshot(path=f"{OUT}/v2-view-explore.png")

            # 주제 칩 → 그래프 성단 포커스 + 패널
            await pg.click('#topicCloud [data-kw="용접"]')
            await pg.wait_for_timeout(900)
            print("panel after hub:", (await pg.inner_text("#panelBody")).replace("\n", " / ")[:160])
            await pg.screenshot(path=f"{OUT}/v2-view-hubfocus.png")

            # 메모 클릭 → 패널
            await pg.evaluate("window.__sb.graph.clear()")
            pos = await pg.evaluate("() => { const p = window.__sb.graph.positions(); return p[5]; }")
            v = await pg.evaluate("window.__sb.graph.view")
            sx = pos["x"] * v["k"] + v["x"]; sy = pos["y"] * v["k"] + v["y"]
            box = await pg.locator("#graph").bounding_box()
            await pg.mouse.click(box["x"] + sx, box["y"] + sy)
            await pg.wait_for_timeout(600)
            print("panel after memo:", (await pg.inner_text("#panelBody")).replace("\n", " / ")[:200])
            await pg.screenshot(path=f"{OUT}/v2-view-panel.png")
            print("errors:", errs[:6])
            await b.close()
    finally:
        srv.send_signal(signal.SIGINT)


asyncio.run(main())
