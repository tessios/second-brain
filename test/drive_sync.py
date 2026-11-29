"""Drive 자동 동기화 로컬 점검 — GIS/Drive API를 가짜로 세우고 화면·저장소를 본다.

    python3 test/drive_sync.py
"""
import asyncio, json, os, subprocess, sys, time, signal
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUNDLE = json.load(open(os.path.join("/workspace", "downloads", "second_brain_bundle.json"), encoding="utf-8"))
PORT = 8773
TS = str(int(time.time()))

GIS_STUB = """
window.google = { accounts: { oauth2: {
  initTokenClient(cfg) {
    window.__lastCfg = { client_id: cfg.client_id, scope: cfg.scope, prompt: cfg.prompt };
    return { requestAccessToken(arg) {
      window.__tokenRequests = (window.__tokenRequests || []).concat([(arg && arg.prompt) || cfg.prompt || '']);
      setTimeout(function () {
        if (window.__failAuth) return cfg.error_callback && cfg.error_callback({ type: 'silent_failed', message: 'popup blocked' });
        cfg.callback({ access_token: 'mock-token', expires_in: 3600, scope: cfg.scope });
      }, 40);
    } };
  },
  revoke(t, cb) { cb && cb(); }
} } };
"""

FILES = {"files": [{"id": "mock-file-1", "name": "second_brain_bundle.json",
                     "modifiedTime": "2026-11-29T08:43:36.000Z", "size": "41403", "parents": ["mock-folder"]}]}


async def main():
    srv = subprocess.Popen([sys.executable, os.path.join(ROOT, "test", "serve.py"), str(PORT)],
                           cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    errors = []
    out = {}

    async def route(r):
        u = r.request.url
        if "accounts.google.com/gsi/client" in u:
            return await r.fulfill(status=200, content_type="application/javascript; charset=utf-8", body=GIS_STUB)
        if "www.googleapis.com" in u:
            if "/about" in u:
                return await r.fulfill(status=200, content_type="application/json",
                                       body=json.dumps({"user": {"emailAddress": "korea.yoonchan.kim@gmail.com", "displayName": "David"}}))
            if "/files/mock-file-1" in u:
                return await r.fulfill(status=200, content_type="application/json", body=json.dumps(BUNDLE, ensure_ascii=False))
            if "/files?" in u:
                return await r.fulfill(status=200, content_type="application/json", body=json.dumps(FILES if not out.get("no_file") else {"files": []}))
            return await r.fulfill(status=404, content_type="application/json", body='{"error":{"message":"unmocked"}}')
        return await r.continue_()

    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            ctx = await b.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
            await ctx.route("https://accounts.google.com/**", route)
            await ctx.route("https://www.googleapis.com/**", route)
            pg = await ctx.new_page()
            pg.on("console", lambda m: errors.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
            pg.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
            await pg.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
            await pg.wait_for_selector("#legend .legend-row", timeout=15000)
            await pg.wait_for_timeout(2200)

            out["initial_badge"] = (await pg.inner_text("#btnDrive")).strip()
            out["initial_state"] = await pg.get_attribute("#btnDrive", "data-state")
            out["initial_chip"] = (await pg.inner_text("#dataChip")).strip()
            await pg.screenshot(path=os.path.join(ROOT, f"shots/drive-off-{TS}.png"))

            # 최초 연결
            await pg.click("#btnDrive")
            await pg.wait_for_function("document.querySelector('#btnDrive').dataset.state === 'on'", timeout=15000)
            await pg.wait_for_timeout(1500)
            out["after_connect_badge"] = (await pg.inner_text("#btnDrive")).strip()
            out["after_connect_chip"] = (await pg.inner_text("#dataChip")).strip()
            out["items"] = await pg.evaluate("window.__sb.items.length")
            out["bundle_items"] = len(BUNDLE["items"])
            out["cfg"] = await pg.evaluate("window.__lastCfg")
            out["stored"] = await pg.evaluate("""(async () => {
                const { store } = await import('./js/store.js');
                return (await store.all()).length;
            })()""")
            await pg.screenshot(path=os.path.join(ROOT, f"shots/drive-on-{TS}.png"))

            # 탐색 카드 모습
            await pg.click('.tab[data-view="explore"]')
            await pg.wait_for_timeout(700)
            out["card_info"] = (await pg.inner_text("#driveInfo")).replace("\n", " / ")
            await pg.screenshot(path=os.path.join(ROOT, f"shots/drive-card-{TS}.png"))

            # 로컬 추가 메모가 동기화 뒤에도 남는지 → 새로고침 뒤 자동 확인까지
            await pg.evaluate("""(async () => {
                const { store } = await import('./js/store.js');
                await store.put([{ id: 'memo-local-1', source: 'memo', kind: 'memo', title: '내가 쓴 메모',
                                   summary: '로컬에서 추가한 메모', date: '2026-11-29', time: '17:50',
                                   keywords: [], bullets: [] }]);
            })()""")
            tokens_before = await pg.evaluate("window.__tokenRequests.length")
            await pg.reload(wait_until="load")
            await pg.wait_for_selector("#legend .legend-row", timeout=15000)
            await pg.wait_for_timeout(2500)
            out["reload_badge"] = (await pg.inner_text("#btnDrive")).strip()
            out["reload_state"] = await pg.get_attribute("#btnDrive", "data-state")
            out["reload_items"] = await pg.evaluate("window.__sb.items.length")
            out["local_kept"] = await pg.evaluate("window.__sb.items.some(i => i.id === 'memo-local-1')")
            out["reload_prompt"] = await pg.evaluate("(window.__tokenRequests || []).slice(-3)")
            await pg.screenshot(path=os.path.join(ROOT, f"shots/drive-reload-{TS}.png"))

            # 토큰이 만료된 상태에서 다시 열면 → prompt=none 조용한 갱신으로 이어지는지
            await pg.evaluate("""(() => { const t = JSON.parse(localStorage.getItem('sb.drive.token') || '{}');
                t.expiresAt = Date.now() - 1000; localStorage.setItem('sb.drive.token', JSON.stringify(t)); })()""")
            await pg.reload(wait_until="load")
            await pg.wait_for_selector("#legend .legend-row", timeout=15000)
            await pg.wait_for_timeout(2500)
            out["expired_badge"] = (await pg.inner_text("#btnDrive")).strip()
            out["expired_state"] = await pg.get_attribute("#btnDrive", "data-state")
            out["expired_prompts"] = await pg.evaluate("window.__tokenRequests || []")

            # 모바일 배지
            mctx = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
            await mctx.route("https://accounts.google.com/**", route)
            await mctx.route("https://www.googleapis.com/**", route)
            m = await mctx.new_page()
            m.on("pageerror", lambda e: errors.append("mobile pageerror: " + str(e)))
            await m.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
            await m.wait_for_selector("#legend .legend-row", timeout=15000)
            await m.wait_for_timeout(2600)
            out["mobile_badge"] = (await m.inner_text("#btnDrive")).strip()
            await m.screenshot(path=os.path.join(ROOT, f"shots/drive-mobile-{TS}.png"))

            # 파일이 없을 때
            out["no_file"] = True
            pg2 = await b.new_page(viewport={"width": 1440, "height": 900})
            await pg2.route("https://accounts.google.com/**", route)
            await pg2.route("https://www.googleapis.com/**", route)
            await pg2.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
            await pg2.wait_for_selector("#legend .legend-row", timeout=15000)
            await pg2.evaluate("localStorage.clear()")
            await pg2.reload(wait_until="load")
            await pg2.wait_for_selector("#legend .legend-row", timeout=15000)
            await pg2.wait_for_timeout(1200)
            await pg2.click("#btnDrive")
            await pg2.wait_for_function("document.querySelector('#btnDrive').dataset.state === 'err'", timeout=15000)
            out["missing_badge"] = (await pg2.inner_text("#btnDrive")).strip()
            out["missing_err"] = (await pg2.inner_text("#driveErr")).strip()
            await b.close()
    finally:
        srv.send_signal(signal.SIGINT)

    print(json.dumps(out, ensure_ascii=False, indent=1))
    print("console issues:", errors[:12])


asyncio.run(main())
