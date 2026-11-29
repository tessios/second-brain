import asyncio, subprocess, sys, time, signal
from playwright.async_api import async_playwright

async def main():
    srv = subprocess.Popen([sys.executable, "test/serve.py", "8798"], cwd="/workspace/second-brain",
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            pg = await b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
            await pg.goto("http://127.0.0.1:8798/index.html")
            await pg.wait_for_selector("#legend .legend-row", timeout=15000)
            await pg.wait_for_timeout(2500)
            await pg.click("#btnImport")
            await pg.set_input_files("#file", "/workspace/downloads/second_brain_bundle.json")
            await pg.wait_for_timeout(2600)
            print("metrics:", (await pg.inner_text("#metrics")).replace("\n", " "))
            await pg.screenshot(path="/workspace/second-brain/shots/real-desktop.png")
            b2 = await b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
            await b2.goto("http://127.0.0.1:8798/index.html")
            await b2.wait_for_selector("#legend .legend-row", timeout=15000)
            await b2.wait_for_timeout(3000)
            await b2.screenshot(path="/workspace/second-brain/shots/real-mobile.png")
            await b.close()
    finally:
        srv.send_signal(signal.SIGINT)

asyncio.run(main())
