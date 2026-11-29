import asyncio, sys
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        m = await b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
        m.on("pageerror", lambda e: print("ERR", e))
        await m.goto("https://tessios.github.io/second-brain/", wait_until="load")
        await m.wait_for_selector("#legend .legend-row", timeout=20000)
        await m.wait_for_timeout(4500)
        await m.screenshot(path="/workspace/downloads/second-brain-shots/live-mobile.png")
        print("mobile metrics:", (await m.inner_text("#metrics")).replace("\n", " "))
        d = await b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        await d.goto("https://tessios.github.io/second-brain/", wait_until="load")
        await d.wait_for_selector("#legend .legend-row", timeout=20000)
        await d.wait_for_timeout(4500)
        await d.screenshot(path="/workspace/downloads/second-brain-shots/live-desktop.png")
        print("desktop metrics:", (await d.inner_text("#metrics")).replace("\n", " "))
        await b.close()

asyncio.run(main())
