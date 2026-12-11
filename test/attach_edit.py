"""첨부·메모 수정 로컬 점검 — GIS/Drive API를 가짜로 세우고 화면·저장소·드라이브 쓰기를 본다.

    python3 test/attach_edit.py            (맥: ~/pickle-venv/bin/python)
"""
import asyncio, base64, json, os, subprocess, sys, tempfile, time, urllib.parse
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8796
SHOTS = os.path.join(ROOT, "shots")
os.makedirs(SHOTS, exist_ok=True)
SAMPLE = json.load(open(os.path.join(ROOT, "data", "sample.json"), encoding="utf-8"))

GIS_STUB = """
window.google = { accounts: { oauth2: {
  initTokenClient(cfg) {
    window.__lastCfg = { client_id: cfg.client_id, scope: cfg.scope, prompt: cfg.prompt };
    return { requestAccessToken(arg) {
      setTimeout(function () {
        cfg.callback({ access_token: 'mock-token', expires_in: 3600, scope: cfg.scope });
      }, 30);
    } };
  },
  revoke(t, cb) { cb && cb(); }
} } };
"""

BUNDLE = {"generatedAt": "2026-12-04T08:00:00Z", "items": SAMPLE["items"]}

state = {
    "memos": None,          # dict when the memos file exists
    "memos_meta": None,
    "uploads": [],          # [{name, size, folder}]
    "memos_writes": [],     # parsed JSON bodies written to memos file
    "folders": [],
}


def file_obj(fid, name, created="2026-12-01T00:00:00Z", modified="2026-12-04T08:00:00Z", parents=None):
    return {"id": fid, "name": name, "createdTime": created, "modifiedTime": modified,
            "parents": parents or [], "size": "1000"}


def parse_multipart(body: bytes):
    """아주 단순한 multipart/related 파서 — 첫 JSON(메타), 마지막 JSON/바이트(내용)"""
    out = {"meta": None, "data": b""}
    parts = body.split(b"--")
    chunks = []
    for p in parts:
        if b"\r\n\r\n" not in p:
            continue
        head, _, data = p.partition(b"\r\n\r\n")
        if b"Content-Type" not in head:
            continue
        chunks.append((head, data.rstrip(b"\r\n")))
    if not chunks:
        return out
    try:
        out["meta"] = json.loads(chunks[0][1].decode("utf-8"))
    except Exception:
        pass
    if len(chunks) > 1:
        out["data"] = chunks[1][1]
    return out


async def main():
    srv = subprocess.Popen([sys.executable, os.path.join(ROOT, "test", "serve.py"), str(PORT)],
                           cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.2)
    errors = []
    checks = {}
    tmp = tempfile.mkdtemp()
    pdf = os.path.join(tmp, "점검기록.pdf")
    open(pdf, "wb").write(b"%PDF-1.4\n" + b"x" * 2400 + b"\n%%EOF\n")
    txt = os.path.join(tmp, "메모.txt")
    open(txt, "w", encoding="utf-8").write("첨부 파일 내용")

    async def route(r):
        url = r.request.url
        meth = r.request.method
        u = urllib.parse.urlparse(url)
        path = u.path
        q = urllib.parse.parse_qs(u.query)
        if "accounts.google.com/gsi/client" in url:
            return await r.fulfill(status=200, content_type="application/javascript", body=GIS_STUB)
        if path.startswith("/resumable/"):
            fid = path.split("/")[-1]
            return await r.fulfill(status=200, content_type="application/json", body=json.dumps({
                "id": fid, "name": "big.pdf", "mimeType": "application/pdf", "size": "9000000",
                "webViewLink": "https://drive.google.com/file/d/%s/view" % fid}))
        if "www.googleapis.com" not in url:
            return await r.continue_()

        # ── 업로드 엔드포인트(/upload/drive/v3/files…) ──
        if path.startswith("/upload/drive/v3/files"):
            if "uploadType=resumable" in url and meth == "POST":
                meta = json.loads(r.request.post_data or "{}")
                state["uploads"].append({"name": meta.get("name"), "size": -1, "parents": meta.get("parents")})
                return await r.fulfill(status=200, headers={"Location": "http://127.0.0.1:%d/resumable/f9" % PORT}, body="")
            if "uploadType=multipart" in url and meth == "POST":
                mp = parse_multipart(r.request.post_data_buffer or b"")
                meta = mp["meta"] or {}
                if meta.get("name") == "second_brain_memos.json":
                    state["memos"] = json.loads(mp["data"].decode("utf-8"))
                    state["memos_writes"].append(state["memos"])
                    state["memos_meta"] = file_obj("m1", "second_brain_memos.json", modified="2026-12-11T05:00:00Z")
                    return await r.fulfill(status=200, content_type="application/json",
                                           body=json.dumps({"id": "m1", "name": "second_brain_memos.json",
                                                            "modifiedTime": state["memos_meta"]["modifiedTime"]}))
                state["uploads"].append({"name": meta.get("name"), "size": len(mp["data"]),
                                         "parents": meta.get("parents")})
                fid = "f%d" % (len(state["uploads"]) + 10)
                return await r.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "id": fid, "name": meta.get("name"),
                    "mimeType": "application/pdf" if str(meta.get("name", "")).endswith(".pdf") else "text/plain",
                    "size": str(len(mp["data"])),
                    "webViewLink": "https://drive.google.com/file/d/%s/view" % fid}))
            if meth == "PATCH":
                body = json.loads(r.request.post_data or "{}")
                state["memos"] = body
                state["memos_writes"].append(body)
                state["memos_meta"] = file_obj("m1", "second_brain_memos.json", modified="2026-12-11T05:00:00Z")
                return await r.fulfill(status=200, content_type="application/json",
                                       body=json.dumps({"id": "m1", "name": "second_brain_memos.json",
                                                        "modifiedTime": state["memos_meta"]["modifiedTime"]}))
            return await r.fulfill(status=404, body="{}")

        # ── REST ──
        if path.endswith("/about"):
            return await r.fulfill(status=200, content_type="application/json",
                                   body=json.dumps({"user": {"displayName": "테스트", "emailAddress": "user@example.com"}}))
        if path.startswith("/drive/v3/files/") and "alt=media" in url and meth == "GET":
            fid = path.split("/files/")[1]
            if fid == "b1":
                return await r.fulfill(status=200, content_type="application/json", body=json.dumps(BUNDLE))
            if fid == "m1" and state["memos"] is not None:
                return await r.fulfill(status=200, content_type="application/json", body=json.dumps(state["memos"]))
            return await r.fulfill(status=404, body="{}")
        if path == "/drive/v3/files" and meth == "GET":
            query = (q.get("q") or [""])[0]
            files = []
            if "second_brain_bundle.json" in query:
                files = [file_obj("b1", "second_brain_bundle.json")]
            elif "second_brain_memos.json" in query:
                if state["memos_meta"]:
                    files = [state["memos_meta"]]
            elif "application/vnd.google-apps.folder" in query:
                files = state["folders"]
            return await r.fulfill(status=200, content_type="application/json", body=json.dumps({"files": files}))
        if path == "/drive/v3/files" and meth == "POST":
            try:
                body = json.loads(r.request.post_data or "{}")
            except Exception:
                body = {}
            if body.get("mimeType") == "application/vnd.google-apps.folder":
                f = file_obj("folder1", body.get("name", "folder"), parents=[])
                state["folders"].append(f)
                return await r.fulfill(status=200, content_type="application/json", body=json.dumps(f))
            return await r.fulfill(status=400, body="{}")
        return await r.fulfill(status=404, body="{}")

    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 1440, "height": 900})
        page = await ctx.new_page()
        page.on("pageerror", lambda e: errors.append("PAGEERROR: " + str(e)))
        page.on("console", lambda m: errors.append("CONSOLE: " + m.text) if m.type == "error" else None)
        await page.route("**/*", route)
        await page.goto(f"http://127.0.0.1:{PORT}/", wait_until="load")
        await page.wait_for_timeout(1500)
        checks["sample_items"] = await page.evaluate("() => window.__sb.items.length")

        # ── 단위: 오버레이·병합·패치 ──
        unit = await page.evaluate("""async () => {
          const m = await import('./js/memos.js?v=8');
          const base = [{ id: 'b1', source: 'doc', title: '원본 제목', summary: '원본 요약', body: '원본 본문',
                          date: '2026-12-01', time: '09:00', keywords: ['가', '나'], topics: [], cluster: '기타·기록' }];
          const state = { version: 2, updatedAt: '2026-12-11T00:00:00Z', items: [
            { id: 'b1', origin: 'bundle', patch: { title: '고친 제목' }, attachments: [
              { id: 'f1', name: 'a.pdf', mimeType: 'application/pdf', size: 2048, webViewLink: 'x' }],
              removedIds: [], updatedAt: '2026-12-11T00:00:00Z' },
            { id: 'memo-1', origin: 'quick', patch: { title: '빠른 메모', body: '본문', keywords: ['용접'] },
              attachments: [], removedIds: [], date: '2026-12-11', time: '10:00', updatedAt: '2026-12-11T00:00:00Z' },
            { id: 'gone', origin: 'bundle', patch: {}, attachments: [], removedIds: [], deleted: true, updatedAt: '2026-12-11T00:00:00Z' }
          ]};
          const merged = m.overlayItems(base, state);
          const b1 = merged.find(x => x.id === 'b1');
          const quick = merged.find(x => x.id === 'memo-1');
          const left = m.mergeMemos(
            { items: [{ id: 'b1', origin: 'bundle', patch: { body: 'A본문' }, attachments: [
                 { id: 'f1', name: 'a.pdf' }, { id: 'f2', name: 'b.pdf' }], removedIds: [], updatedAt: '2026-12-11T01:00:00Z' }] },
            { items: [{ id: 'b1', origin: 'bundle', patch: { title: 'B제목' }, attachments: [
                 { id: 'f3', name: 'c.pdf' }], removedIds: ['f2'], updatedAt: '2026-12-11T02:00:00Z' }] });
          const rec = left.state.items[0];
          const patch = m.diffPatch({ title: 'a', body: 'b', keywords: ['x', 'y'] }, { title: 'a', body: 'B', keywords: ['x'] });
          return {
            title: b1.title, body: b1.body, summary: b1.summary, att: b1.attachments.length,
            quickTitle: quick.title, quickKeywords: quick.keywords, quickOrigin: quick.origin,
            gone: merged.some(x => x.id === 'gone'),
            mergePatch: rec.patch, mergeAtt: rec.attachments.map(a => a.id), removed: rec.removedIds,
            diff: patch, size: m.sizeText(1536), kind: m.fileKind({ name: 'a.hwp' }),
            version: m.MEMOS_VERSION
          };
        }""")
        checks["unit"] = unit

        # ── 빠른 메모 파일 입력 존재 ──
        await page.click("#btnMemo")
        await page.wait_for_timeout(300)
        checks["quick_file_input"] = await page.evaluate("() => !!document.querySelector('#mFiles') && document.querySelector('#mFiles').type === 'file'")
        await page.keyboard.press("Escape")
        await page.wait_for_timeout(200)

        # ── Drive 연결 (가짜) ──
        await page.click("#btnDrive")
        await page.wait_for_timeout(1500)
        checks["drive_items"] = await page.evaluate("() => window.__sb.items.length")
        checks["drive_scope"] = await page.evaluate("() => window.__lastCfg && window.__lastCfg.scope")
        checks["drive_state"] = await page.get_attribute("#btnDrive", "data-state")

        # ── 메모 하나 열어 수정 + 파일 첨부 ──
        first = await page.evaluate("() => { const it = window.__sb.items[0]; return {id: it.id, title: it.title}; }")
        checks["target"] = first
        await page.evaluate("(id) => window.__sb.graph.focus(id)", first["id"])
        await page.wait_for_timeout(600)
        checks["panel_open"] = await page.is_visible("#panel")
        checks["edit_btn"] = await page.is_visible('[data-act="edit"]')
        await page.click('[data-act="edit"]')
        await page.wait_for_timeout(300)
        checks["edit_pane"] = await page.is_visible("#pane-edit")
        await page.fill("#eTitle", "수정된 제목 QA")
        await page.fill("#eKeywords", "용접, 품질")
        await page.set_input_files("#eFiles", pdf)
        await page.wait_for_timeout(400)
        checks["edit_files_listed"] = await page.evaluate("() => document.querySelectorAll('#eAttachList .file-item').length")
        await page.click("#btnEditSave")
        await page.wait_for_timeout(1800)
        checks["panel_title_after"] = (await page.inner_text("#panel h2")).strip() if await page.is_visible("#panel") else ""
        checks["panel_files_after"] = await page.evaluate("() => document.querySelectorAll('#panel .p-file').length")
        checks["node_label_after"] = await page.evaluate("(id) => window.__sb.graph.node(id) && window.__sb.graph.node(id).label", first["id"])
        checks["uploads"] = state["uploads"]
        checks["memos_writes"] = len(state["memos_writes"])
        checks["memos_record"] = (state["memos_writes"][-1]["items"][0] if state["memos_writes"] else None)
        await page.screenshot(path=os.path.join(SHOTS, "qa-desktop-edit.png"))

        # ── 빠른 메모 + 파일 ──
        await page.click("#btnMemo")
        await page.wait_for_timeout(300)
        await page.fill("#mTitle", "빠른 메모 QA")
        await page.fill("#mBody", "첨부가 있는 빠른 메모입니다.")
        await page.fill("#mTags", "점검, 첨부")
        await page.set_input_files("#mFiles", txt)
        await page.wait_for_timeout(300)
        checks["quick_files_listed"] = await page.evaluate("() => document.querySelectorAll('#mFileList .file-item').length")
        await page.click("#btnSaveMemo")
        await page.wait_for_timeout(1800)
        checks["quick_item"] = await page.evaluate("""() => {
          const it = window.__sb.items.find(x => x.title === '빠른 메모 QA');
          return it ? { id: it.id, att: (it.attachments || []).length, kw: it.keywords } : null;
        }""")
        checks["quick_record"] = await page.evaluate("""() => {
          const rec = window.__sb.memos.items.find(x => x.patch && x.patch.title === '빠른 메모 QA');
          return rec ? { origin: rec.origin, att: rec.attachments.length } : null;
        }""")
        await page.screenshot(path=os.path.join(SHOTS, "qa-desktop-quick.png"))

        # ── 새로고침 + 주간 번들이 새 판으로 덮어써진 상황 (수정·첨부가 살아남는가) ──
        writes_before = len(state["memos_writes"])
        BUNDLE["generatedAt"] = "2026-12-11T09:00:00Z"
        await page.reload(wait_until="load")
        await page.wait_for_timeout(3000)
        checks["after_reload_edit"] = await page.evaluate("""(id) => {
          const it = window.__sb.items.find(x => x.id === id);
          return it ? { title: it.title, att: (it.attachments || []).length, kw: it.keywords } : null;
        }""", first["id"])
        checks["after_reload_quick"] = await page.evaluate("""() => {
          const it = window.__sb.items.find(x => x.title === '빠른 메모 QA');
          return it ? { att: (it.attachments || []).length } : null;
        }""")
        checks["memos_writes_after_reload"] = len(state["memos_writes"]) - writes_before

        # ── 모바일 390px ──
        mobile = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1)
        mp = await mobile.new_page()
        mp.on("pageerror", lambda e: errors.append("MOBILE PAGEERROR: " + str(e)))
        await mp.route("**/*", route)
        await mp.goto(f"http://127.0.0.1:{PORT}/", wait_until="load")
        await mp.wait_for_timeout(2400)
        await mp.click("#btnMemo")
        await mp.wait_for_timeout(400)
        checks["mobile_modal"] = await mp.is_visible("#pane-memo")
        checks["mobile_scroll_w"] = await mp.evaluate("() => [document.documentElement.scrollWidth, window.innerWidth]")
        await mp.screenshot(path=os.path.join(SHOTS, "qa-mobile-memo.png"))
        await mp.fill("#mTitle", "모바일 점검 메모")
        await mp.fill("#mBody", "390px 에서 수정 화면을 확인합니다.")
        await mp.click("#btnSaveMemo")
        await mp.wait_for_timeout(1400)
        await mp.keyboard.press("Escape")
        await mp.wait_for_timeout(300)
        # 상세 → 수정 화면
        mid = await mp.evaluate("() => (window.__sb.items.find(x => x.title === '모바일 점검 메모') || {}).id")
        await mp.evaluate("(id) => window.__sb.graph.focus(id)", mid)
        await mp.wait_for_timeout(900)
        if await mp.is_visible('[data-act="edit"]'):
            await mp.click('[data-act="edit"]')
            await mp.wait_for_timeout(500)
            checks["mobile_edit"] = await mp.is_visible("#pane-edit")
            checks["mobile_edit_scroll"] = await mp.evaluate("() => [document.documentElement.scrollWidth, window.innerWidth]")
            await mp.screenshot(path=os.path.join(SHOTS, "qa-mobile-edit.png"))
        await mobile.close()

        checks["errors"] = errors[:12]
        print(json.dumps(checks, ensure_ascii=False, indent=1))
        print("JSON_RESULT " + json.dumps({"ok": not errors and checks.get("panel_title_after") == "수정된 제목 QA",
                                           "checks": checks, "artifacts": [], "needs_user": []}, ensure_ascii=False))
        for name in ("qa-mobile-edit.png", "qa-desktop-edit.png"):
            path = os.path.join(SHOTS, name)
            if os.environ.get("SHOTS_B64") and os.path.exists(path):
                data = base64.b64encode(open(path, "rb").read()).decode()
                print(f"SHOT:{name}:{len(data)}")
                for i in range(0, len(data), 4000):
                    print(f"B64:{name}:{i}:{data[i:i+4000]}")
        await b.close()
    srv.terminate()


asyncio.run(main())
