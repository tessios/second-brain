import asyncio, json, sys, threading, http.server, socketserver, functools
from playwright.async_api import async_playwright

ROOT = '/workspace/second-brain'
PORT = 8792
BUNDLE = '/workspace/downloads/second_brain_bundle.json'

def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(('127.0.0.1', PORT), handler) as httpd:
        httpd.serve_forever()

threading.Thread(target=serve, daemon=True).start()

async def main():
    tag = sys.argv[1] if len(sys.argv) > 1 else 'i'
    real = json.load(open(BUNDLE))
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width':1440,'height':900})
        page = await ctx.new_page()
        errs=[]
        page.on('console', lambda m: errs.append(m.text) if m.type=='error' else None)
        page.on('pageerror', lambda e: errs.append('PAGEERROR: '+str(e)))
        await page.route('**/data/sample.json', lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps(real)))
        await page.goto(f'http://127.0.0.1:{PORT}/', wait_until='networkidle')
        await page.wait_for_timeout(2200)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-1-graph.png')
        # legend
        await page.click('#btnLegend')
        await page.wait_for_timeout(300)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-2-legend.png')
        await page.click('#btnLegend')
        # pick mode
        await page.click('#graphMode button[data-mode="pick"]')
        await page.wait_for_timeout(500)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-3-pick.png')
        await page.click('#graphMode button[data-mode="browse"]')
        await page.wait_for_timeout(300)
        # click a cluster label by screen box: get labelBoxes? use canvas click at first pill position from app state not exposed; click a bright node via search instead
        await page.fill('#q', '용접')
        await page.wait_for_timeout(700)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-4-search.png')
        await page.fill('#q', '')
        await page.wait_for_timeout(300)
        # timeline
        await page.click('.tab[data-view="timeline"]')
        await page.wait_for_timeout(400)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-5-timeline.png')
        # explore
        await page.click('.tab[data-view="explore"]')
        await page.wait_for_timeout(400)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-6-explore.png')
        # open detail from list
        await page.click('.lcard')
        await page.wait_for_timeout(500)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-7-panel.png')
        print('desktop errors:', errs)
        await ctx.close()

        # mobile
        ctx = await b.new_context(viewport={'width':390,'height':844}, device_scale_factor=3, is_mobile=True, has_touch=True)
        page = await ctx.new_page()
        errs=[]
        page.on('console', lambda m: errs.append(m.text) if m.type=='error' else None)
        page.on('pageerror', lambda e: errs.append('PAGEERROR: '+str(e)))
        await page.route('**/data/sample.json', lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps(real)))
        await page.goto(f'http://127.0.0.1:{PORT}/', wait_until='networkidle')
        await page.wait_for_timeout(2000)
        await page.click('#btnSearch')
        await page.wait_for_timeout(300)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-8-m-search.png')
        await page.click('#btnSearch')
        await page.click('#btnLegend')
        await page.wait_for_timeout(300)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-9-m-legend.png')
        await page.click('#btnLegend')
        await page.click('#graphMode button[data-mode="pick"]')
        await page.wait_for_timeout(500)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-10-m-pick.png')
        await page.click('.tab[data-view="timeline"]')
        await page.wait_for_timeout(400)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-11-m-timeline.png')
        await page.click('.tab[data-view="explore"]')
        await page.wait_for_timeout(400)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-12-m-explore.png')
        await page.click('.lcard')
        await page.wait_for_timeout(500)
        await page.screenshot(path=f'/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/{tag}-13-m-panel.png')
        print('mobile errors:', errs)
        await ctx.close()
        await b.close()

asyncio.run(main())
