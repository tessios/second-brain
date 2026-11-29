import asyncio, subprocess, sys, time, signal
from playwright.async_api import async_playwright
async def main():
    srv = subprocess.Popen([sys.executable,"test/serve.py","8796"],cwd="/workspace/second-brain",stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        async with async_playwright() as p:
            b=await p.chromium.launch(); pg=await b.new_page(viewport={"width":1440,"height":900})
            msgs=[]
            pg.on("console",lambda m: msgs.append(m.type+":"+m.text))
            await pg.goto("http://127.0.0.1:8796/index.html"); await pg.wait_for_timeout(4000)
            print("instances:", await pg.evaluate("document.querySelector('#graph').__inst"))
            print("rafsched?", await pg.evaluate("window.__sb.graph.view.alpha"))
            await b.close()
    finally: srv.send_signal(signal.SIGINT)
asyncio.run(main())
