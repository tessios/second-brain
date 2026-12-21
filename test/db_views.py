"""DB 뷰·인박스·HUD·건강 점수 로컬 브라우저 검증 — python3 test/db_views.py

  python3 test/db_views.py [--port 8146] [--shots /workspace/work/second_brain/shots]
                           [--bundle /workspace/downloads/second_brain_bundle.json]

1) 익명 샘플(data/sample.json)로 데스크톱 1280×800 · 모바일 390×844 화면을 오가며 스크린샷·오버플로·오류 확인
2) (--bundle 이 있으면) 실제 번들 1,160건을 브라우저 IndexedDB에 넣고 같은 화면들을 확인 —
   건강 점수 배지·인박스 97건·리스트 페이지네이션·승인→보류 흐름·저장된 뷰까지 실제 데이터로 점검
"""
import argparse
import asyncio
import http.server
import json
import os
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from playwright.async_api import async_playwright  # noqa: E402


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()

    def log_message(self, *a):
        pass


def serve(port):
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


async def metrics(pg):
    return await pg.evaluate("""() => ({
      sw: document.documentElement.scrollWidth, iw: window.innerWidth,
      tabsOverflow: (() => { const t = document.querySelector('.tabs'); return t ? Math.max(0, t.scrollWidth - t.clientWidth) : 0; })(),
      errors: window.__errs || []
    })""")


async def new_page(browser, w, h, mobile=False):
    ctx = await browser.new_context(viewport={"width": w, "height": h},
                                    device_scale_factor=2 if not mobile else 3,
                                    is_mobile=mobile, has_touch=mobile)
    pg = await ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
    pg.on("console", lambda m: errs.append("console: " + m.text[:200]) if m.type == "error" else None)
    found = []

    def on_response(resp):
        if resp.status >= 400 and "127.0.0.1" in resp.url:
            found.append(f"{resp.status} {resp.url}")
    pg.on("response", on_response)
    return ctx, pg, errs, found


INJECT_JS = """async (bundle) => {
  const m = await import('./js/data.js?v=10');
  const items = (bundle.items || []).map(it => m.normalizeItem(it, it.source));
  m.pruneKeywords(items);
  await new Promise((res, rej) => {
    const req = indexedDB.open('second-brain', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('items', 'readwrite');
      const s = tx.objectStore('items');
      items.forEach(it => s.put(it));
      tx.oncomplete = () => { db.close(); res(); };
      tx.onerror = () => rej(tx.error);
    };
    req.onerror = () => rej(req.error);
  });
  return items.length;
}"""


async def run_desktop(browser, base, shots, prefix, real=False):
    out = {}
    ctx, pg, errs, bad = await new_page(browser, 1280, 800)
    await pg.goto(base, wait_until="load")
    await pg.wait_for_timeout(2200)
    st = await pg.evaluate("""() => ({
      health: window.__sb.health && { score: window.__sb.health.score, grade: window.__sb.health.grade },
      inbox: window.__sb.inbox, items: window.__sb.items.length, mode: window.__sb.mode,
      hudLeft: !!document.querySelector('#hudLeftBody .hscore'),
      hudRight: !!document.querySelector('#hudRightBody .hp-inbox-link'),
      badgeHealth: document.querySelector('#badgeHealth')?.textContent.trim(),
      tabN: document.querySelector('#tabInboxN')?.textContent || ''
    })""")
    out["boot"] = st
    await pg.screenshot(path=os.path.join(shots, f"{prefix}-desktop-3d.png"))
    m = await metrics(pg)
    out["desktop_3d_overflow"] = m["sw"] > m["iw"]

    # 리스트
    await pg.click('.tab[data-view="list"]')
    await pg.wait_for_timeout(400)
    out["list_rows"] = await pg.locator("#listRows .db-row").count()
    out["list_meta"] = await pg.locator("#listMeta").inner_text()
    await pg.screenshot(path=os.path.join(shots, f"{prefix}-desktop-list.png"))
    m = await metrics(pg)
    out["list_overflow"] = m["sw"] > m["iw"]

    # 필터 + 저장된 뷰
    await pg.select_option("#listFilters .fl-src", "doc")
    await pg.wait_for_timeout(250)
    out["list_doc_rows"] = await pg.locator("#listRows .db-row").count()
    await pg.fill("#listSaved .sv-name", "문서만 보기")
    await pg.click('#listSaved [data-svadd="1"]')
    await pg.wait_for_timeout(200)
    out["saved_views"] = await pg.locator("#listSaved .sv-chip").count()
    await pg.click('#listFilters [data-flact="clear"]')
    await pg.wait_for_timeout(250)

    # 태그 그룹
    await pg.click('.tab[data-view="tags"]')
    await pg.wait_for_timeout(400)
    out["tag_groups"] = await pg.locator("#tagGroups .tgcard").count()
    if out["tag_groups"]:
        await pg.click("#tagGroups .tgcard .tghead")
        await pg.wait_for_timeout(300)
    out["tag_open_items"] = await pg.locator("#tagGroups .tgitems .db-row").count()
    await pg.screenshot(path=os.path.join(shots, f"{prefix}-desktop-tags.png"))
    m = await metrics(pg)
    out["tags_overflow"] = m["sw"] > m["iw"]

    # 인박스
    await pg.click('.tab[data-view="inbox"]')
    await pg.wait_for_timeout(500)
    out["inbox_chips"] = await pg.locator("#inboxStatusChips .ib-chip").count()
    out["inbox_cards"] = await pg.locator("#inboxList .ib-card").count()
    out["inbox_meta"] = await pg.locator("#inboxMeta").inner_text()
    await pg.screenshot(path=os.path.join(shots, f"{prefix}-desktop-inbox.png"))
    m = await metrics(pg)
    out["inbox_overflow"] = m["sw"] > m["iw"]

    if real:
        # 승인 → 인박스 감소 → 새로고침해도 유지(오버레이 저장)
        before = (await pg.evaluate("() => window.__sb.inbox.inbox"))
        await pg.click('#inboxList .ib-card [data-act="approve"]')
        await pg.wait_for_timeout(600)
        after = (await pg.evaluate("() => window.__sb.inbox.inbox"))
        await pg.reload(wait_until="load")
        await pg.wait_for_timeout(1800)
        reloaded = await pg.evaluate("() => window.__sb.inbox.inbox")
        out["approve_flow"] = {"before": before, "after": after, "after_reload": reloaded}
        # 태그·성단 수정 흐름
        await pg.click('.tab[data-view="inbox"]')
        await pg.wait_for_timeout(500)
        await pg.click('#inboxList .ib-card [data-act="edit"]')
        await pg.wait_for_timeout(250)
        out["editor_open"] = await pg.locator("#inboxList .ib-edit").count()
        await pg.select_option("#inboxList .ib-ecluster", "용접")
        await pg.fill("#inboxList .ib-ekw", "용접, 절차서")
        await pg.screenshot(path=os.path.join(shots, f"{prefix}-desktop-inbox-edit.png"))
        await pg.click('#inboxList [data-act="save-edit"]')
        await pg.wait_for_timeout(900)
        out["after_edit_inbox"] = await pg.evaluate("() => window.__sb.inbox.inbox")
        await pg.click('.tab[data-view="list"]')
        await pg.wait_for_timeout(400)
        # 저장된 뷰 적용
        await pg.click("#listSaved .sv-apply")
        await pg.wait_for_timeout(400)
        out["saved_view_applied_source"] = await pg.evaluate("() => window.__sb.filter.source")
        out["saved_view_rows"] = await pg.locator("#listRows .db-row").count()

    # HUD 접기/펴기
    await pg.click('.tab[data-view="graph"]')
    await pg.wait_for_timeout(500)
    await pg.click("#hudLeftToggle")
    await pg.wait_for_timeout(400)
    out["hud_collapsed_left"] = await pg.evaluate("() => window.__sb.hud.left")
    await pg.screenshot(path=os.path.join(shots, f"{prefix}-desktop-hud-collapsed.png"))
    await pg.click("#hudLeftToggle")
    await pg.wait_for_timeout(300)

    out["errors"] = errs[:8]
    out["bad_responses"] = bad[:8]
    await ctx.close()
    return out


async def run_mobile(browser, base, shots, prefix):
    out = {}
    ctx, pg, errs, bad = await new_page(browser, 390, 844, mobile=True)
    await pg.goto(base, wait_until="load")
    await pg.wait_for_timeout(2200)
    out["badges"] = await pg.evaluate("""() => ({
      health: document.querySelector('#badgeHealth')?.textContent.trim(),
      inbox: document.querySelector('#badgeInbox')?.textContent.trim(),
      healthShown: getComputedStyle(document.querySelector('#badgeHealth')).display !== 'none',
      hudPanelShown: getComputedStyle(document.querySelector('#hudLeft')).display !== 'none'
    })""")
    m = await metrics(pg)
    out["tabs_overflow_px"] = m["tabsOverflow"]
    out["mobile_3d_overflow"] = m["sw"] > m["iw"]
    await pg.screenshot(path=os.path.join(shots, f"{prefix}-mobile-3d.png"))

    await pg.click("#badgeHealth")
    await pg.wait_for_timeout(350)
    out["sheet_health"] = await pg.locator("#sheetBody .hscore").count()
    await pg.screenshot(path=os.path.join(shots, f"{prefix}-mobile-sheet-health.png"))
    await pg.click("#sheetClose")
    await pg.wait_for_timeout(200)

    await pg.click("#badgeInbox")
    await pg.wait_for_timeout(350)
    out["sheet_inbox"] = await pg.locator("#sheetBody .hp-inbox-link").count()
    await pg.screenshot(path=os.path.join(shots, f"{prefix}-mobile-sheet-inbox.png"))
    await pg.click("#sheetClose")
    await pg.wait_for_timeout(200)

    for view in ("list", "tags", "inbox"):
        await pg.click(f'.tab[data-view="{view}"]')
        await pg.wait_for_timeout(500)
        m = await metrics(pg)
        out[f"mobile_{view}_overflow"] = m["sw"] > m["iw"]
        if view == "tags" and await pg.locator("#tagGroups .tghead").count():
            await pg.click("#tagGroups .tghead")
            await pg.wait_for_timeout(300)
        if view == "inbox":
            out["mobile_inbox_cards"] = await pg.locator("#inboxList .ib-card").count()
        await pg.screenshot(path=os.path.join(shots, f"{prefix}-mobile-{view}.png"))

    out["errors"] = errs[:8]
    out["bad_responses"] = bad[:8]
    await ctx.close()
    return out


async def run_real(browser, base, shots, bundle_path):
    bundle = json.load(open(bundle_path, encoding="utf-8"))
    out = {}
    ctx, pg, errs, bad = await new_page(browser, 1280, 800)
    await pg.goto(base, wait_until="load")
    await pg.wait_for_timeout(1200)
    t0 = time.time()
    n = await pg.evaluate(INJECT_JS, bundle)
    out["injected"] = n
    await pg.reload(wait_until="load")
    await pg.wait_for_timeout(2600)
    out["boot_after_inject_ms"] = round((time.time() - t0) * 1000)
    out["state"] = await pg.evaluate("""() => ({
      items: window.__sb.items.length, mode: window.__sb.mode,
      health: window.__sb.health && { score: window.__sb.health.score, grade: window.__sb.health.grade,
        counts: window.__sb.health.counts, totalDeduct: window.__sb.health.totalDeduct },
      inbox: window.__sb.inbox,
      hudHealth: document.querySelector('#hudLeftBody .hscore-num b')?.textContent,
      hudInbox: document.querySelector('#hudRightBody .hp-inbox-link b')?.textContent,
      sources: [...document.querySelectorAll('#hudLeftBody .hp-row')].map(b => b.textContent.replace(/\\s+/g, ' ').trim())
    })""")
    await pg.screenshot(path=os.path.join(shots, "real-desktop-3d.png"))

    # 리스트 성능/페이지네이션
    t1 = time.time()
    await pg.click('.tab[data-view="list"]')
    await pg.wait_for_selector("#listRows .db-row", timeout=8000)
    out["list_first_render_ms"] = round((time.time() - t1) * 1000)
    out["list_rows_page1"] = await pg.locator("#listRows .db-row").count()
    out["list_pager"] = await pg.locator("#listPager .pg-info").inner_text()
    await pg.screenshot(path=os.path.join(shots, "real-desktop-list.png"))
    # 다음 페이지
    await pg.click('#listPager [data-page="2"]')
    await pg.wait_for_timeout(300)
    out["list_pager_page2"] = await pg.locator("#listPager .pg-info").inner_text()
    # 검색 필터
    t2 = time.time()
    await pg.fill("#listFilters .fl-q", "용접")
    await pg.wait_for_timeout(350)
    out["search_rows"] = await pg.locator("#listRows .db-row").count()
    out["search_ms"] = round((time.time() - t2) * 1000)
    await pg.fill("#listFilters .fl-q", "")

    # 태그 그룹
    await pg.click('.tab[data-view="tags"]')
    await pg.wait_for_timeout(500)
    out["tag_groups"] = await pg.locator("#tagGroups .tgcard").count()
    await pg.click("#tagGroups .tghead")
    await pg.wait_for_timeout(400)
    out["tag_open_items"] = await pg.locator("#tagGroups .tgitems .db-row").count()
    await pg.screenshot(path=os.path.join(shots, "real-desktop-tags.png"))

    # 인박스
    await pg.click('.tab[data-view="inbox"]')
    await pg.wait_for_timeout(600)
    out["inbox_meta"] = await pg.locator("#inboxMeta").inner_text()
    out["inbox_cards_page1"] = await pg.locator("#inboxList .ib-card").count()
    await pg.screenshot(path=os.path.join(shots, "real-desktop-inbox.png"))

    # 승인 흐름 → 새로고침 유지
    before = await pg.evaluate("() => window.__sb.inbox.inbox")
    await pg.click('#inboxList .ib-card [data-act="approve"]')
    await pg.wait_for_timeout(700)
    after = await pg.evaluate("() => window.__sb.inbox.inbox")
    health_after = await pg.evaluate("() => window.__sb.health.score")
    await pg.reload(wait_until="load")
    await pg.wait_for_timeout(2400)
    reloaded = await pg.evaluate("() => window.__sb.inbox.inbox")
    out["approve_flow"] = {"before": before, "after": after, "after_reload": reloaded, "health_after": health_after}
    out["memos_after"] = await pg.evaluate("() => window.__sb.memos.items.map(m => ({ id: m.id, review: m.review }))")

    # 태그·성단 수정
    await pg.click('.tab[data-view="inbox"]')
    await pg.wait_for_timeout(500)
    await pg.click('#inboxList .ib-card [data-act="edit"]')
    await pg.wait_for_timeout(250)
    out["editor_open"] = await pg.locator("#inboxList .ib-edit").count()
    await pg.select_option("#inboxList .ib-ecluster", "용접")
    await pg.fill("#inboxList .ib-ekw", "용접, 절차서")
    await pg.screenshot(path=os.path.join(shots, "real-desktop-inbox-edit.png"))
    await pg.click('#inboxList [data-act="save-edit"]')
    await pg.wait_for_timeout(1200)
    out["after_edit"] = await pg.evaluate("""() => ({
      inbox: window.__sb.inbox.inbox,
      manual: window.__sb.items.filter(i => i.manualCluster).length,
      manualSample: window.__sb.items.filter(i => i.manualCluster).slice(0, 1).map(i => ({ cluster: i.cluster, reviewStatus: i.reviewStatus, kw: i.keywords }))
    })""")

    out["errors"] = errs[:8]
    out["bad_responses"] = bad[:8]
    await ctx.close()

    # 실제 데이터 모바일 3D + 시트
    ctx, pg, errs, bad = await new_page(browser, 390, 844, mobile=True)
    await pg.goto(base, wait_until="load")
    await pg.wait_for_timeout(1000)
    await pg.evaluate(INJECT_JS, bundle)
    await pg.wait_for_timeout(300)
    await pg.reload(wait_until="load")
    await pg.wait_for_timeout(2600)
    out["mobile_badges"] = await pg.evaluate("""() => ({
      health: document.querySelector('#badgeHealth')?.textContent.trim(),
      inbox: document.querySelector('#badgeInbox')?.textContent.trim()
    })""")
    await pg.screenshot(path=os.path.join(shots, "real-mobile-3d.png"))
    await pg.click("#badgeInbox")
    await pg.wait_for_timeout(350)
    await pg.screenshot(path=os.path.join(shots, "real-mobile-sheet-inbox.png"))
    await pg.click("#sheetClose")
    await pg.click('.tab[data-view="list"]')
    await pg.wait_for_timeout(500)
    m = await metrics(pg)
    out["real_mobile_list_overflow"] = m["sw"] > m["iw"]
    await pg.screenshot(path=os.path.join(shots, "real-mobile-list.png"))
    out["mobile_errors"] = errs[:8]
    await ctx.close()
    return out


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8146)
    ap.add_argument("--shots", default="/workspace/work/second_brain/shots")
    ap.add_argument("--bundle", default="/workspace/downloads/second_brain_bundle.json")
    ap.add_argument("--no-real", action="store_true")
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    os.makedirs(a.shots, exist_ok=True)
    os.makedirs(os.path.join(ROOT, "shots"), exist_ok=True)
    serve(a.port)
    base = f"http://127.0.0.1:{a.port}/"
    res = {}
    async with async_playwright() as p:
        b = await p.chromium.launch()
        res["sample_desktop"] = await run_desktop(b, base, a.shots, "sample")
        res["sample_mobile"] = await run_mobile(b, base, a.shots, "sample")
        if a.bundle and os.path.exists(a.bundle) and not a.no_real:
            # 앞선 테스트가 남긴 IndexedDB 를 비우기 위해 새 컨텍스트(새 저장공간)를 쓴다 — run_real 이 직접 주입
            res["real"] = await run_real(b, base, a.shots, a.bundle)
        await b.close()
    txt = json.dumps(res, ensure_ascii=False, indent=1)
    print(txt)
    if a.out:
        open(a.out, "w", encoding="utf-8").write(txt)


if __name__ == "__main__":
    asyncio.run(main())
