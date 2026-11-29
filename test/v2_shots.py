"""실데이터(295건)로 v2 그래프를 렌더하고 스크린샷을 남긴다.

    LD_LIBRARY_PATH=/workspace/.libs/usr/lib/x86_64-linux-gnu python3 test/v2_shots.py [tag]
"""
import asyncio, os, signal, subprocess, sys, time

from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = "/workspace/downloads/second-brain-shots"
PORT = 8796
TAG = sys.argv[1] if len(sys.argv) > 1 else "v2"
BUNDLE = "/workspace/downloads/second_brain_bundle.json"


async def main():
    os.makedirs(OUT, exist_ok=True)
    srv = subprocess.Popen([sys.executable, os.path.join(ROOT, "test", "serve.py"), str(PORT)],
                           cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    errors = []
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            ctx = await b.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
            pg = await ctx.new_page()
            pg.on("console", lambda m: errors.append(f"{m.type}: {m.text}") if m.type == "error" else None)
            pg.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
            await pg.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
            await pg.wait_for_selector("#legend .legend-row", timeout=20000)
            await pg.evaluate("indexedDB.deleteDatabase('second-brain')")
            await pg.reload(wait_until="load")
            await pg.wait_for_selector("#legend .legend-row", timeout=20000)
            await pg.click("#btnImport")
            await pg.set_input_files("#file", BUNDLE)
            await pg.wait_for_timeout(4200)
            print("metrics:", (await pg.inner_text("#metrics")).replace("\n", " "))
            print("legend:", (await pg.inner_text("#legend")).replace("\n", " | "))
            print("chips:", (await pg.inner_text("#chips")).replace("\n", " | "))
            print("labels@0:", await pg.evaluate("window.__sb.graph.view"))
            await pg.screenshot(path=f"{OUT}/{TAG}-real-desktop.png")

            m = await ctx.new_page()
            await m.set_viewport_size({"width": 390, "height": 844})
            m.on("pageerror", lambda e: errors.append("mobile pageerror: " + str(e)))
            await m.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
            await m.wait_for_selector("#legend .legend-row", timeout=20000)
            await m.wait_for_timeout(3800)
            print("mobile metrics:", (await m.inner_text("#metrics")).replace("\n", " "))
            print("mobile legend:", (await m.inner_text("#legend")).replace("\n", " | "))
            ov = await m.evaluate("({sw:document.documentElement.scrollWidth, cw:document.documentElement.clientWidth})")
            print("mobile overflow:", ov)
            await m.screenshot(path=f"{OUT}/{TAG}-real-mobile.png")
            # 확대 상태(라벨 LOD 확인)
            await m.evaluate("window.__sb.graph.zoomBy(2.1)")
            await m.wait_for_timeout(700)
            await m.screenshot(path=f"{OUT}/{TAG}-mobile-zoom.png")
            await pg.evaluate("window.__sb.graph.zoomBy(2.0)")
            await pg.wait_for_timeout(700)
            await pg.screenshot(path=f"{OUT}/{TAG}-desktop-zoom.png")
            await b.close()
    finally:
        srv.send_signal(signal.SIGINT)
    print("console errors:", errors[:8])


asyncio.run(main())
