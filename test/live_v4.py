import asyncio, json, sys
from playwright.async_api import async_playwright
URL='https://tessios.github.io/second-brain/?v=20261206'
BUNDLE='/workspace/downloads/second_brain_bundle.json'
OUT='/workspace/handoffs/🧠-세컨-브레인-은하수-그래프-디자인-개편/'

async def main():
    real=json.load(open(BUNDLE))
    tag=sys.argv[1] if len(sys.argv)>1 else 'live'
    async with async_playwright() as p:
        b=await p.chromium.launch()
        for name, vp, scale, mobile in [('desktop',{'width':1440,'height':900},1,False),('mobile',{'width':390,'height':844},3,True)]:
            ctx=await b.new_context(viewport=vp, device_scale_factor=scale, is_mobile=mobile, has_touch=mobile)
            page=await ctx.new_page()
            bad=[]; errs=[]
            page.on('response', lambda r: bad.append(f'{r.status} {r.url}') if r.status>=400 else None)
            page.on('pageerror', lambda e: errs.append('PAGEERROR:'+str(e)))
            page.on('console', lambda m: errs.append(m.text) if m.type=='error' else None)
            await page.route('**/data/sample.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(real)))
            await page.goto(URL, wait_until='networkidle')
            await page.wait_for_timeout(2800)
            await page.screenshot(path=OUT+f'{tag}-{name}.png')
            js = await page.evaluate("() => ({v: document.querySelector('#totalCount').textContent, app: !!window.__sb, k: window.__sb?.graph.view.k, css: getComputedStyle(document.body).backgroundColor})")
            print(name, js, 'bad:', bad, 'errs:', errs)
            await ctx.close()
        await b.close()
asyncio.run(main())
