"""배포된 페이지 확인 — 콘솔 에러 0, Drive 배지 상태, 스크린샷."""
import asyncio, json, os
from playwright.async_api import async_playwright

URL = "https://tessios.github.io/second-brain/"
OUT = "/workspace/downloads/second-brain-shots"

async def main():
    errors = []
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        pg = await ctx.new_page()
        pg.on("console", lambda m: errors.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
        pg.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
        await pg.goto(URL, wait_until="load")
        await pg.wait_for_selector("#legend .legend-row", timeout=20000)
        await pg.wait_for_timeout(3000)
        print("badge:", (await pg.inner_text("#btnDrive")).strip(),
              "| state:", await pg.get_attribute("#btnDrive", "data-state"),
              "| gis:", await pg.evaluate("!!(window.google && google.accounts && google.accounts.oauth2)"))
        await pg.screenshot(path=f"{OUT}/live-drive-desktop.png")
        await pg.click('.tab[data-view="explore"]')
        await pg.wait_for_timeout(600)
        print("card:", (await pg.inner_text("#driveInfo")).replace("\n", " / "))
        await pg.screenshot(path=f"{OUT}/live-drive-card.png")

        m = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
        mp = await m.new_page()
        mp.on("pageerror", lambda e: errors.append("mobile pageerror: " + str(e)))
        await mp.goto(URL, wait_until="load")
        await mp.wait_for_selector("#legend .legend-row", timeout=20000)
        await mp.wait_for_timeout(2500)
        ov = await mp.evaluate("({sw:document.documentElement.scrollWidth, cw:document.documentElement.clientWidth})")
        print("mobile:", (await mp.inner_text("#btnDrive")).strip(), ov)
        await mp.screenshot(path=f"{OUT}/live-drive-mobile.png")
        await b.close()
    print("console issues:", errors[:10])

asyncio.run(main())
