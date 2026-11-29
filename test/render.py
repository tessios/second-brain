import asyncio, subprocess, sys, time, os, signal
TS = str(int(time.time()))
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8771

async def main():
    srv = subprocess.Popen([sys.executable, os.path.join(ROOT, "test", "serve.py"), str(PORT)],
                           cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    errors = []
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            pg = await b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
            pg.on("console", lambda m: errors.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
            pg.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
            await pg.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
            await pg.wait_for_selector("#legend .legend-row", timeout=15000)
            await pg.wait_for_timeout(4500)
            await pg.screenshot(path=os.path.join(ROOT, f"shots/s-desktop-{TS}.png"))
            print("metrics:", await pg.inner_text("#metrics"))
            print("legend:", (await pg.inner_text("#legend")).replace("\n", " | "))
            # 타임라인
            await pg.click('.tab[data-view="timeline"]')
            await pg.wait_for_timeout(600)
            await pg.screenshot(path=os.path.join(ROOT, f"shots/s-timeline-{TS}.png"))
            # 탐색
            await pg.click('.tab[data-view="explore"]')
            await pg.wait_for_timeout(600)
            await pg.screenshot(path=os.path.join(ROOT, f"shots/s-explore-{TS}.png"))
            # 그래프로 돌아가 노드 클릭(중앙 부근 탐색)
            await pg.click('.tab[data-view="graph"]')
            await pg.wait_for_timeout(800)
            box = await pg.locator("#graph").bounding_box()
            clicked = False
            for dx, dy in [(0, 0), (40, 20), (-60, 30), (80, -40), (-30, -50), (120, 60), (-120, -20)]:
                await pg.mouse.click(box["x"] + box["width"] / 2 + dx, box["y"] + box["height"] / 2 + dy)
                await pg.wait_for_timeout(350)
                if await pg.locator("#panel").is_visible():
                    clicked = True
                    break
            print("panel opened:", clicked, "|", (await pg.inner_text("#panelBody"))[:160].replace("\n", " / ") if clicked else "")
            await pg.screenshot(path=os.path.join(ROOT, f"shots/s-panel-{TS}.png"))
            # 모바일
            m = await b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
            await m.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
            await m.wait_for_selector("#legend .legend-row", timeout=15000)
            await m.wait_for_timeout(4500)
            await m.screenshot(path=os.path.join(ROOT, f"shots/s-mobile-{TS}.png"))
            print("mobile metrics:", await m.inner_text("#metrics"))
            await b.close()
    finally:
        srv.send_signal(signal.SIGINT)
    print("console issues:", errors[:10])
    print("shots:", TS)

asyncio.run(main())
