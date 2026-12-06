import asyncio, json, threading, http.server, socketserver, functools
from playwright.async_api import async_playwright
ROOT='/workspace/second-brain'; PORT=8794
BUNDLE='/workspace/downloads/second_brain_bundle.json'
def serve():
    h=functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    socketserver.TCPServer.allow_reuse_address=True
    with socketserver.TCPServer(('127.0.0.1',PORT),h) as s: s.serve_forever()
threading.Thread(target=serve,daemon=True).start()

async def main():
    real=json.load(open(BUNDLE))
    out='/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/'
    async with async_playwright() as p:
        b=await p.chromium.launch()
        ctx=await b.new_context(viewport={'width':1440,'height':900})
        page=await ctx.new_page()
        errs=[]
        page.on('pageerror', lambda e: errs.append('PAGEERROR:'+str(e)))
        page.on('console', lambda m: errs.append(m.text) if m.type=='error' else None)
        await page.route('**/data/sample.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(real)))
        await page.goto(f'http://127.0.0.1:{PORT}/', wait_until='networkidle')
        await page.wait_for_timeout(2000)
        # click the 용접 pill (~592,453 in 1440x900)
        await page.mouse.click(592, 453)
        await page.wait_for_timeout(900)
        await page.screenshot(path=out+'f1-cluster-click.png')
        print('panel open:', await page.is_visible('#panel'))
        st = await page.evaluate("() => ({view: window.__sb.graph.view, k: window.__sb.graph.view.k})")
        print('view', st)
        # close panel, back to fit
        await page.click('#panelClose')
        await page.wait_for_timeout(300)
        await page.click('#zFit')
        await page.wait_for_timeout(600)
        # memo
        await page.click('#btnMemo')
        await page.wait_for_timeout(300)
        await page.screenshot(path=out+'f2-memo-modal.png')
        await page.fill('#mTitle', '테스트 메모 — 디자인 확인')
        await page.fill('#mBody', '은하수 그래프 개편 확인용 메모입니다. #디자인')
        await page.click('#btnSaveMemo')
        await page.wait_for_timeout(1200)
        await page.screenshot(path=out+'f3-after-memo.png')
        cnt = await page.evaluate("() => document.querySelector('#totalCount').textContent")
        print('count after memo', cnt)
        # source chip filter
        await page.click('.fchip:nth-child(2)')
        await page.wait_for_timeout(500)
        await page.screenshot(path=out+'f4-filter.png')
        print('errors', errs)
        await b.close()
asyncio.run(main())
