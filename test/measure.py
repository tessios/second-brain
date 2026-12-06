import asyncio, json, threading, http.server, socketserver, functools
from playwright.async_api import async_playwright
ROOT='/workspace/second-brain'; PORT=8793
BUNDLE='/workspace/downloads/second_brain_bundle.json'
def serve():
    h=functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    socketserver.TCPServer.allow_reuse_address=True
    with socketserver.TCPServer(('127.0.0.1',PORT),h) as s: s.serve_forever()
threading.Thread(target=serve,daemon=True).start()
async def main():
    real=json.load(open(BUNDLE))
    async with async_playwright() as p:
        b=await p.chromium.launch()
        ctx=await b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        page=await ctx.new_page()
        await page.route('**/data/sample.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(real)))
        await page.goto(f'http://127.0.0.1:{PORT}/', wait_until='networkidle')
        await page.wait_for_timeout(1500)
        print(await page.evaluate("""() => {
          const q=s=>document.querySelector(s).getBoundingClientRect();
          return {inner:[innerWidth,innerHeight], vv:[visualViewport.width,visualViewport.height],
                  stage:q('#stage'), strip:q('#strip'), topbar:q('.topbar'), main:q('main'),
                  dvh: getComputedStyle(document.documentElement).getPropertyValue('--topbar')};
        }"""))
        await page.click('.tab[data-view="explore"]')
        await page.click('.lcard')
        await page.wait_for_timeout(500)
        print(await page.evaluate("""() => {
          const r=document.querySelector('#panel').getBoundingClientRect();
          return {panel:{top:r.top,bottom:r.bottom,height:r.height}, innerH:innerHeight, maxh:getComputedStyle(document.querySelector('#panel')).maxHeight, bottom:getComputedStyle(document.querySelector('#panel')).bottom};
        }"""))
        await b.close()
asyncio.run(main())
