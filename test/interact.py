import asyncio, subprocess, sys, time, os, signal
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8790
TS = str(int(time.time()))

async def main():
    srv = subprocess.Popen([sys.executable, os.path.join(ROOT, "test", "serve.py"), str(PORT)],
                           cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    errs = []
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            pg = await b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
            pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
            pg.on("console", lambda m: errs.append(m.type + ": " + m.text) if m.type == "error" else None)
            await pg.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
            await pg.wait_for_selector("#legend .legend-row", timeout=15000)
            await pg.wait_for_timeout(3500)

            # 1) 허브 노드 클릭 → 패널
            gbox = await pg.locator("#graph").bounding_box()
            pt = await pg.evaluate("""(() => { const g = window.__sb.graph, v = g.view;
                const hub = g.positions().map(p => p.id).filter(id => id.startsWith('k:'));
                const target = hub.map(id => g.node(id)).sort((a,b)=> (b.weight||0)-(a.weight||0))[0];
                return { id: target.id, x: target.x * v.k + v.x, y: target.y * v.k + v.y }; })()""")
            await pg.mouse.click(gbox["x"] + pt["x"], gbox["y"] + pt["y"])
            await pg.wait_for_timeout(600)
            print("hub click:", pt["id"], "panel:", await pg.locator("#panel").is_visible(),
                  "|", (await pg.inner_text("#panelBody")).replace("\n", " / ")[:90])
            await pg.screenshot(path=os.path.join(ROOT, f"shots/s-panel-{TS}.png"))

            # 2) 소스 필터
            await pg.click('#chips .fchip[data-src="hemory"]')
            await pg.wait_for_timeout(700)
            await pg.screenshot(path=os.path.join(ROOT, f"shots/s-filter-{TS}.png"))
            print("filter on:", await pg.get_attribute('#chips .fchip[data-src="hemory"]', "class"))
            await pg.keyboard.press("Escape")
            await pg.click('#chips .fchip[data-src="all"]')
            await pg.wait_for_timeout(400)

            # 3) 검색
            await pg.fill("#q", "용접")
            await pg.wait_for_timeout(800)
            await pg.screenshot(path=os.path.join(ROOT, f"shots/s-search-{TS}.png"))
            print("search value:", await pg.input_value("#q"))
            await pg.fill("#q", "")
            await pg.wait_for_timeout(300)

            # 4) 로컬 번들 가져오기
            await pg.click("#btnImport")
            await pg.set_input_files("#file", os.path.join(ROOT, "..", "downloads", "second_brain_bundle.json"))
            await pg.wait_for_timeout(1800)
            print("after import metrics:", (await pg.inner_text("#metrics")).replace("\n", " "))
            print("legend:", (await pg.inner_text("#legend")).replace("\n", " | ")[:160])
            print("mode chip:", await pg.inner_text("#dataChip"))
            await pg.wait_for_timeout(1500)
            await pg.screenshot(path=os.path.join(ROOT, f"shots/s-imported-{TS}.png"))

            # 5) 빠른 메모
            await pg.click("#btnMemo")
            await pg.fill("#mTitle", "테스트 메모 · 세컨드 브레인 점검")
            await pg.fill("#mBody", "가져오기와 그래프 연결을 확인하는 메모입니다. #점검 #그래프")
            await pg.click("#btnSaveMemo")
            await pg.wait_for_timeout(1200)
            print("after memo metrics:", (await pg.inner_text("#metrics")).replace("\n", " "))
            await pg.screenshot(path=os.path.join(ROOT, f"shots/s-memo-{TS}.png"))

            # 6) 새로고침 후 유지(IndexedDB)
            await pg.reload(wait_until="load")
            await pg.wait_for_selector("#legend .legend-row", timeout=15000)
            await pg.wait_for_timeout(2500)
            print("after reload metrics:", (await pg.inner_text("#metrics")).replace("\n", " "),
                  "| mode:", await pg.inner_text("#dataChip"))

            # 7) 모바일: 하단 시트
            m = await b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
            m.on("pageerror", lambda e: errs.append("mobile pageerror: " + str(e)))
            await m.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
            await m.wait_for_selector("#legend .legend-row", timeout=15000)
            await m.wait_for_timeout(3000)
            await m.screenshot(path=os.path.join(ROOT, f"shots/s-mobile2-{TS}.png"))
            box = await m.locator("#graph").bounding_box()
            pt2 = await m.evaluate("""(() => { const g = window.__sb.graph, v = g.view;
                const its = g.positions().map(p => p.id).filter(id => !id.startsWith('k:'));
                const target = its.map(id => g.node(id)).sort((a,b)=> (b.r||0)-(a.r||0))[0];
                return { x: target.x * v.k + v.x, y: target.y * v.k + v.y }; })()""")
            await m.touchscreen.tap(box["x"] + pt2["x"], box["y"] + pt2["y"])
            await m.wait_for_timeout(700)
            print("mobile panel:", await m.locator("#panel").is_visible())
            await m.screenshot(path=os.path.join(ROOT, f"shots/s-mobile-sheet-{TS}.png"))
            await b.close()
    finally:
        srv.send_signal(signal.SIGINT)
    print("errors:", errs[:8])
    print("TS:", TS)

asyncio.run(main())
