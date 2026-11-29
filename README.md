# Second Brain — 세컨드 브레인

내 녹음·메모·회의록을 한 장의 지도로 보는 정적 웹앱입니다.
Hemory 녹음, 클로바노트/통화 전사, Google Keep, 드라이브 문서를 한 화면에서 연결해 봅니다.

🔗 https://tessios.github.io/second-brain/

## 무엇이 들어 있나

- **그래프** — 메모 노드와 자동 추출 주제(키워드) 허브의 힘 기반 지도. 끌어서 옮기고, 휠·핀치로 확대, 점을 누르면 요약과 연결된 메모가 열립니다.
- **타임라인** — 날짜별 흐름.
- **탐색** — 주제 목록, 전체 메모, 가져오기/내보내기/초기화.
- **가져오기** — 내보낸 번들 JSON, Google Keep Takeout(.json/.html), 클로바노트·텍스트(.txt/.md) 드래그앤드롭, 또는 붙여넣기.
- **Drive 자동 동기화** — 상단 `Drive 연결`을 한 번 누르면, 이후로는 열 때마다 구글 드라이브의 `second_brain_bundle.json`을 확인해 새 판이면 바로 지도에 반영합니다.
- **빠른 메모** — 그 자리에서 적고 바로 지도에 붙입니다.

## Google Drive 자동 동기화

파일을 매번 `가져오기` 하지 않아도 되도록, 드라이브에 둔 **마스터 번들**을 앱이 스스로 확인합니다.

| 항목 | 값 |
|---|---|
| 드라이브 파일 | 내 드라이브 `SecondBrain/second_brain_bundle.json` (이름 고정) |
| OAuth 클라이언트 | Hemory와 같은 `personal-mode-app` · `Hemory Web (personal)` |
| 승인된 출처 | `https://tessios.github.io` (경로 없이 출처 단위 — `/second-brain/`도 포함) |
| 요청 범위 | `https://www.googleapis.com/auth/drive.readonly` (읽기 전용) |
| 토큰 보관 | 이 브라우저 `localStorage`에만 · 서버 전송 없음 |

- **최초 1회**: 상단 `Drive 연결` → 구글 계정 선택(같은 계정만 인증되는 개인 모드 앱).
- **그 뒤로**: 앱을 열 때, 또는 `탐색 → 데이터 → 지금 동기화`를 누를 때 드라이브를 확인합니다.
  액세스 토큰은 1시간짜리라 만료되면 `prompt=none`으로 **조용히** 다시 받습니다(구글에 로그인돼 있으면 화면 없음).
- **병합 규칙**: 드라이브 번들은 id 기준으로 덮어쓰고, 이 브라우저에서 만든 `빠른 메모`는 그대로 둡니다.
  지난번에 드라이브가 준 항목이 새 번들에서 빠지면 그 항목만 정리합니다.
- **연결 해제**: `탐색 → 데이터 → 연결 해제` (브라우저에 저장된 메모는 그대로 남습니다).
- **번들 갱신**: `second_brain_bundle.json`을 새로 만들어 같은 파일에 덮어쓰면 됩니다.
  ```bash
  gog drive upload downloads/second_brain_bundle.json --replace <DRIVE_FILE_ID>
  ```
  앱은 `generatedAt`이 지난번과 다를 때만 화면을 다시 그립니다.

## 개인정보 — 데이터는 브라우저 안에만

이 저장소는 **공개 저장소**이고 GitHub Pages는 공개 호스팅입니다.
그래서 **실제 녹음·회의록 원문은 저장소에 커밋하지 않습니다.**

- 첫 화면은 익명화된 **샘플 데이터**(`data/sample.json`)입니다.
- 내 데이터를 넣으면 브라우저 **IndexedDB**(없으면 localStorage)에만 저장되고 서버로 전송되지 않습니다.
- 서버·데이터베이스가 없습니다. 순수 정적 파일입니다. Drive를 연결할 때 받는 구글 액세스 토큰도 이 브라우저의 `localStorage`에만 남고, 드라이브에서는 **읽기만** 합니다.
- `내보내기(JSON)`으로 백업하고, 다른 기기에서는 그 파일을 다시 가져오면 됩니다.
- 사생활이 있는 기기에서 쓰고, 공용 기기에서는 `모두 지우기`로 비웁니다.

## 구조

```
index.html          화면
styles.css          화이트·모노톤 UI
js/app.js           상태·화면·가져오기 흐름
js/drive-sync.js    Google Drive 자동 동기화 (OAuth 토큰·번들 내려받기)
js/graph.js         Canvas 2D force-directed 그래프 (의존성 0)
js/data.js          소스 정의, Keep/텍스트 파서, 키워드·주제 규칙
js/store.js         IndexedDB 저장소 (localStorage 폴백)
data/sample.json    익명 샘플 30건
icons/              홈 화면 아이콘 (apple-touch-icon 180 · 192 · 512 · favicon 32 · icon.svg 원본)
manifest.json       PWA 매니페스트 (standalone)
test/               로컬 렌더·상호작용 점검 스크립트 (Playwright)
```

빌드 없음. 파일을 그대로 올리면 동작합니다.

## 연결 규칙 (요약)

- 키워드가 2건 이상에서 나오고 전체의 34%를 넘지 않을 때 **주제 허브**가 됩니다. (한 단어가 전부를 묶는 것을 막습니다)
- 메모끼리는 키워드를 2개 이상 공유하고 희소성 점수(Σ log N/df)가 0.9 이상일 때, 각자 상위 4개까지 직접 연결됩니다.
- `js/data.js`의 `TOPIC_RULES`가 키워드를 대표 주제(품질보증·검사·교육·용접·자재·일정·보고서·시스템·안전·인증·협력사·자격·프로젝트·생활)로 묶습니다. 표만 고치면 됩니다.
- `NOISE_KW`는 화자·녹음·확인처럼 지도에 의미 없는 낱말을 걸러냅니다.

## 로컬에서 확인

```bash
cd second-brain && python3 -m http.server 8000
# http://127.0.0.1:8000
```

화면 점검(Playwright, Chromium):

```bash
python3 test/render.py      # 데스크톱·모바일 스크린샷 → shots/
python3 test/interact.py    # 노드 클릭·필터·검색·가져오기·메모·새로고침 유지 점검
python3 test/drive_sync.py  # Drive 연결·동기화·만료 갱신·파일 없음 점검 (GIS/Drive 가짜 응답)
```

## 만든 방식

기획·아이덴티티(IA, 엣지 규칙, 그래프 코어 구조)는 원격 클로드 '김윤찬프로 사용 프로젝트' 세션에서,
구현·검증은 이 저장소에서 진행했습니다. 디자인은 화이트 크롬 + 검정 스타맵 그래프의 모노톤입니다.
