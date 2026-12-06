import asyncio, json, sys, threading, http.server, socketserver, functools, os
from playwright.async_api import async_playwright

ROOT = '/workspace/second-brain'
PORT = 8791
BUNDLE = '/workspace/downloads/second_brain_bundle.json'

def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(('127.0.0.1', PORT), handler) as httpd:
        httpd.serve_forever()

threading.Thread(target=serve, daemon=True).start()

async def main():
    out = sys.argv[1] if len(sys.argv) > 1 else 'v4'
    real = json.load(open(BUNDLE))
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for name, vp, scale in [('desktop', {'width':1440,'height':900}, 1), ('mobile', {'width':390,'height':844}, 3)]:
            ctx = await b.new_context(viewport=vp, device_scale_factor=scale, is_mobile=(name=='mobile'), has_touch=(name=='mobile'))
            page = await ctx.new_page()
            if '--sample' not in sys.argv:
                await page.route('**/data/sample.json', lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps(real)))
            errs=[]
            page.on('console', lambda m: errs.append(m.text) if m.type=='error' else None)
            page.on('pageerror', lambda e: errs.append('PAGEERROR: '+str(e)))
            await page.goto(f'http://127.0.0.1:{PORT}/', wait_until='networkidle')
            await page.wait_for_timeout(2600)
            await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{out}-{name}.png')
            print(name, 'errors:', errs)
            await ctx.close()
        await b.close()

asyncio.run(main())
