import pathlib

from playwright.sync_api import sync_playwright

home = pathlib.Path.home()
with sync_playwright() as p:
    b = p.chromium.connect_over_cdp("http://127.0.0.1:9222")
    ctx = b.contexts[0]
    pg = ctx.new_page()
    pg.goto("https://gemini.google.com/app", wait_until="domcontentloaded", timeout=60000)
    pg.wait_for_timeout(6000)
    print("URL", pg.url)
    print("TITLE", pg.title())

    inp = pg.query_selector('input[type=file]')
    print("FILE_INPUT", bool(inp))
    if inp:
        inp.set_input_files([str(home / "sb-review/desktop.png"), str(home / "sb-review/mobile.png")])
        pg.wait_for_timeout(6000)

    box = pg.query_selector('div[contenteditable="true"]') or pg.query_selector("rich-textarea")
    print("BOX", bool(box))
    if box:
        box.click()
        pg.keyboard.type(
            "이 두 스크린샷은 '세컨드 브레인' 웹앱(녹음·메모 지식 그래프)의 데스크톱·모바일 화면이야. "
            "한국어로 5줄 이내, 개선점 3개만, 실행 가능한 문장으로. "
            "1) 가독성 2) 정보 위계 3) 모바일. 칭찬은 생략."
        )
        pg.keyboard.press("Enter")
        pg.wait_for_timeout(50000)

    txt = pg.inner_text("body")
    print("REPLY_START")
    print(txt[-2500:])
    print("REPLY_END")
    pg.close()
    b.close()
