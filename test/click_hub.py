import asyncio, subprocess, sys, time, signal
from playwright.async_api import async_playwright

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8795
OUT = sys.argv[2] if len(sys.argv) > 2 else "shots/click.png"

async def main():
    srv = subprocess.Popen([sys.executable, "test/serve.py", str(PORT)], cwd="/workspace/second-brain",
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            pg = await b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
            await pg.goto(f"http://127.0.0.1:{PORT}/index.html")
            await pg.wait_for_timeout(4000)
            box = await pg.locator("#graph").bounding_box()
            pt = await pg.evaluate("""(()=>{const g=window.__sb.graph,v=g.view;
                const t=g.positions().filter(p=>p.id==='k:교육')[0];
                return {x:t.x*v.k+v.x,y:t.y*v.k+v.y};})()""")
            await pg.mouse.click(box["x"] + pt["x"], box["y"] + pt["y"])
            await pg.wait_for_timeout(900)
            await pg.screenshot(path="/workspace/second-brain/" + OUT)
            await b.close()
    finally:
        srv.send_signal(signal.SIGINT)

asyncio.run(main())
