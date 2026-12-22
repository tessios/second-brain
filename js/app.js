import { buildGraph, createGraph } from './graph.js?v=10';
import { SOURCES, srcLabel, srcColor, normalizeItem, parseFile, parseText, parseBundle, extractKeywords, stats, sourceCounts, topicCounts, topicColor, pruneKeywords, FALLBACK_TOPIC, normReviewStatus } from './data.js?v=10';
import { store } from './store.js?v=10';
import { drive } from './drive-sync.js?v=10';
import { sanitizeMemos, emptyMemos, mergeMemos, overlayItems, memoRecord, diffPatch, stampAfter, fileKind, sizeText, tooBig, cleanKeywords, MAX_ATTACH_FILES, MAX_ATTACH_TOTAL } from './memos.js?v=10';
import { computeHealth, normalizeHealthSummary, HEALTH_RULES } from './health.js?v=10';
import {
  DEFAULT_FILTER, SORTS, REVIEW_FILTERS, STATUS_LABEL, REASON_LABEL, LIST_PAGE, INBOX_PAGE, GROUP_PAGE,
  reviewStatus, inboxReason, inboxQueue, inboxCounts, isUnclassified, withReviewStatus, applyReviewEdit,
  filterItems, sortItems, clusterOptions, tagOptions, topTagsIn, groupByCluster, groupByTag,
  sanitizeFilter, loadSavedViews, saveViews, addSavedView, removeSavedView, loadHud, saveHud
} from './dbview.js?v=10';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

let items = [];
let mode = 'sample';           // sample | local
let graph = null;
let dbFilter = { ...DEFAULT_FILTER };
let dbSort = 'new';
let savedViews = [];
let panelNode = null;
let focusLock = false;
let labelMode = 'browse';    // browse(살펴보기) | pick(골라 보기)
let view = 'graph';          // graph | list | tags | inbox | timeline | explore

/* DB 뷰 상태 */
let listPage = 1;
let tagMode = 'cluster';
let tagOpen = new Set();
let tagShow = {};
let inboxStatus = 'inbox';   // inbox | unclassified | pending | hold | approved
let inboxPage = 1;
let inboxEdit = null;        // { id, cluster, keywords }

/* 건강 점수 · HUD */
let health = null;
let bundleHealth = null;     // Drive 번들에 health 필드가 있으면 그걸 우선 사용
let lastBundleAt = '';
let hud = { left: false, right: false };   // true = 접힘
let sheetKind = '';
const HUD_INSET = 220;       // 데스크톱 HUD가 차지하는 폭(px)
const SAMPLE_READONLY = '샘플에서는 검토할 수 없습니다 · Drive를 연결하거나 내보낸 파일을 가져오세요';

/* 사용자 편집·첨부 오버레이 (second_brain_memos.json) */
let memos = emptyMemos();
let memosDirty = false;
let editTarget = null;
let editAttach = [];          // 편집 모달의 지금 첨부 목록
let editRemoved = [];         // 이번에 연결 해제한 첨부 id
let editFiles = [];           // 다시 시도할 파일
let quickFiles = [];
let busy = false;

const el = {
  canvas: $('#graph'), legend: $('#legend'), chips: $('#chips'), stage: $('#stage'),
  totalCount: $('#totalCount'), legendBtn: $('#btnLegend'), searchBtn: $('#btnSearch'), graphMode: $('#graphMode'),
  q: $('#q'), qClear: $('#qClear'), strip: $('#strip'), panel: $('#panel'), panelBody: $('#panelBody'),
  panelScrim: $('#panelScrim'), modal: $('#modal'), toast: $('#toast'),
  timeline: $('#timelineList'), timelineMeta: $('#timelineMeta'),
  exploreList: $('#exploreList'), topicCloud: $('#topicCloud'), allCount: $('#allCount'),
  dataChip: $('#dataChip'), storeInfo: $('#storeInfo'),
  driveBtn: $('#btnDrive'), driveLabel: $('#driveLabel'), driveDot: $('#driveDot'),
  driveInfo: $('#driveInfo'), driveErr: $('#driveErr'), driveSync: $('#btnDriveSync'), driveOff: $('#btnDriveOff'),
  modalTabs: $('#modalTabs'), modalTitle: $('#modalTitle')
};

/* ───────────── 데이터 ───────────── */
async function boot() {
  await store.ready();
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch {}
  const saved = await store.all();
  const savedMemos = await store.getMeta('memos');
  if (savedMemos) memos = sanitizeMemos(savedMemos);
  memosDirty = !!(await store.getMeta('memosDirty'));
  savedViews = loadSavedViews(localStorage);
  hud = loadHud(localStorage);
  if (saved.length) { items = saved; mode = 'local'; }
  else {
    try {
      const res = await fetch('data/sample.json', { cache: 'no-store' });
      const data = await res.json();
      items = data.items.map(it => normalizeItem(it, it.source));
      mode = 'sample';
    } catch { items = []; mode = 'local'; }
  }
  pruneKeywords(items);
  refreshHealth();
  build();
  wire();
  renderAll();
  const layout = await store.getMeta('layout');
  if (layout && layout.v === LAYOUT_V && graph) graph.restore(layout.pos || []);
  setTimeout(() => $('#hint')?.classList.add('gone'), 6500);
  // 시뮬레이션이 자리를 잡으면 화면에 꽉 차게
  setTimeout(() => { graph?.fit(96); }, 260);
  // 드라이브는 화면이 뜬 뒤에 조용히 확인한다
  initDrive();
}

function applyGraphInsetsOnly() {
  if (!graph) return;
  const desktop = window.innerWidth > 860;
  const l = desktop && !hud.left ? HUD_INSET : 0;
  const r = desktop && !hud.right ? HUD_INSET : 0;
  graph.setInsets(l, r);
}
function applyHudInsets() {
  applyGraphInsetsOnly();
  if (graph && graph.fitted) graph.fit(52);   // 사용자가 확대해 둔 화면은 건드리지 않는다
}

function build() {
  if (graph) { graph.destroy(); graph = null; }
  const g = buildGraph(items);
  graph = createGraph(el.canvas, g, { colorOf: n => topicColor(n.cluster) });
  applyGraphInsetsOnly();
  graph.on('select', node => {
    panelNode = node;
    if (node) openPanel(node);
    else if (!el.panel.hidden) closePanel(true);
    // 성단을 누르면 그 성단으로 살짝 들어가며 세부 라벨을 보여 준다
    if (node && node.hub && !focusLock) {
      focusLock = true;
      setTimeout(() => { if (graph) graph.focusCluster(node.cluster, 1.05); focusLock = false; }, 40);
    }
  });
  graph.on('moved', debounce(saveLayout, 500));
  graph.setLabelMode(labelMode);
  graph.settle(items.length > 220 ? 160 : 280);
  // 캔버스 크기가 잡힌 뒤에 화면에 꽉 차게 (fit을 너무 일찍 부르면 크기를 몰라 축소된다)
  if (!pendingView) setTimeout(() => { if (graph) graph.fit(52); }, 120);
  window.__sb = {
    graph, get items() { return items; }, get mode() { return mode; }, get memos() { return memos; },
    get health() { return health; }, get view() { return view; }, get filter() { return dbFilter; },
    get inbox() { return inboxCounts(items); }, get savedViews() { return savedViews; },
    get hud() { return hud; }, go, renderAll
  };
}

const LAYOUT_V = 4;
let pendingView = null;
const saveLayout = () => { if (graph) store.setMeta('layout', { v: LAYOUT_V, pos: graph.positions() }); };

/* ───────────── 렌더 ───────────── */
function renderAll() {
  refreshHealth();
  renderLegend(); renderChips(); renderMetrics();
  renderStrip(); renderTimeline(); renderExplore();
  renderSavedViews(); renderFilterBars(); renderHud();
  renderActiveView();
  el.dataChip.textContent = mode === 'sample' ? '샘플' : '내 데이터';
  el.dataChip.classList.toggle('live', mode === 'local');
  el.storeInfo.textContent = mode === 'sample'
    ? '지금은 익명 샘플입니다. 가져오면 내 데이터로 바뀝니다.'
    : `이 브라우저에 ${items.length}건 저장됨 · 서버 전송 없음`;
  applyFilter();
}

function renderActiveView() {
  if (view === 'list') renderListView();
  else if (view === 'tags') renderTagsView();
  else if (view === 'inbox') renderInboxView();
}

const counts = () => sourceCounts(items);

function renderLegend() {
  const c = counts();
  const total = items.length;
  const rows = Object.keys(SOURCES).filter(s => c.get(s))
    .sort((a, b) => c.get(b) - c.get(a))
    .map(s => `<button class="legend-row" data-src="${s}" aria-pressed="${dbFilter.source === s}">
        <i class="dot-src" data-src="${s}"></i><span>${srcLabel(s)}</span><b>${c.get(s)}</b></button>`).join('');

  const tc = [...topicCounts(items).entries()].sort((a, b) => b[1] - a[1]);
  const max = window.innerWidth < 720 ? 21 : 21;
  const keys = tc.slice(0, max).map(([t, n]) =>
    `<button class="cluster-key" data-topic="${esc(t)}" title="${esc(t)} ${n}건">
       <i style="background:${topicColor(t)}"></i><span>${esc(t)}</span></button>`).join('');
  const more = tc.length > max ? `<span class="cluster-more">+${tc.length - max}</span>` : '';

  el.legend.innerHTML = `
    <h4>소스 <span class="legend-sum">${total}</span></h4>
    ${rows || '<div class="legend-foot">데이터 없음</div>'}
    <div class="cluster-block">
      <h5>성단 <span>${tc.length}</span></h5>
      <div class="cluster-keys">${keys}${more}</div>
    </div>
    <div class="legend-stats" id="legendStats"></div>`;
  el.legend.querySelectorAll('[data-src]').forEach(b => b.onclick = () => setSource(b.dataset.src));
  el.legend.querySelectorAll('[data-topic]').forEach(b => b.onclick = () => { el.legend.hidden = true; showHub(b.dataset.topic); });
  renderMetrics();
}

function renderChips() {
  const c = counts();
  const defs = [['all', '전체', items.length], ...Object.keys(SOURCES).filter(s => c.get(s)).map(s => [s, srcLabel(s), c.get(s)])];
  el.chips.innerHTML = defs.map(([k, label, n]) =>
    `<button class="fchip ${dbFilter.source === k ? 'on' : ''}" data-src="${k}">${label} ${n}</button>`).join('');
  el.chips.querySelectorAll('[data-src]').forEach(b => b.onclick = () => setSource(b.dataset.src));
}

function renderMetrics() {
  const st = stats(items);
  const links = graph?.linkCount ?? 0;
  const hubs = graph?.hubCount ?? st.topics;
  if (el.totalCount) el.totalCount.textContent = `전체 ${st.items}개`;
  const box = document.getElementById('legendStats');
  if (box) box.innerHTML =
    `<div><b>${st.items}</b><span>메모</span></div>
     <div><b>${links}</b><span>연결</span></div>
     <div><b>${hubs}</b><span>성단</span></div>`;
}

function renderStrip() {
  const recent = [...items].sort(byDate).slice(0, 12);
  if (!recent.length) { el.strip.innerHTML = '<div class="strip-empty">아직 메모가 없습니다. 오른쪽 위 [+ 메모]로 시작하세요.</div>'; return; }
  el.strip.innerHTML = recent.map(it => `
    <button class="scard" data-id="${esc(it.id)}">
      <span class="t">${esc(it.title)}</span>
      <span class="m"><i style="background:${srcColor(it.source)}"></i>${shortDate(it.date)}${it.duration ? ' · ' + dur(it.duration) : ''}</span>
    </button>`).join('');
  el.strip.querySelectorAll('[data-id]').forEach(b => b.onclick = () => focusItem(b.dataset.id));
}

function renderTimeline() {
  const list = [...items].sort(byDate);
  el.timelineMeta.textContent = list.length
    ? `${list.length}건 · ${(list[0].date || '').replace(/-/g, '.')} – ${(list[list.length - 1].date || '').replace(/-/g, '.')}`
    : '';
  let html = '', cur = '';
  list.forEach(it => {
    const ym = (it.date || '').slice(0, 7);
    if (ym !== cur) { cur = ym; html += `<div class="month">${ym ? ym.replace('-', '년 ') + '월' : '날짜 없음'}</div>`; }
    html += `<button class="trow" data-id="${esc(it.id)}">
      <span class="day">${(it.date || '').slice(5).replace('-', '.')} ${it.time || ''}</span>
      <span class="trow-body">
        <span class="trow-main"><i style="background:${srcColor(it.source)}"></i><span class="tt">${esc(it.title)}</span></span>
        <span class="ts">${esc(it.summary || '')}</span>
      </span>
      <span class="tag">${esc(srcLabel(it.source))}</span>
    </button>`;
  });
  el.timeline.innerHTML = html || '<p class="muted" style="padding:30px 0">표시할 메모가 없습니다.</p>';
  el.timeline.querySelectorAll('[data-id]').forEach(b => b.onclick = () => focusItem(b.dataset.id));
}

function renderExplore() {
  const tc = [...topicCounts(items).entries()].sort((a, b) => b[1] - a[1]);
  $('#topicCount').textContent = `${tc.length}개 성단`;
  el.topicCloud.innerHTML = tc.map(([t, n]) =>
    `<button class="topic" data-kw="${esc(t)}"><i style="background:${topicColor(t)}"></i>${esc(t)}<b>${n}</b></button>`).join('')
    || '<span class="muted small">아직 주제가 없습니다.</span>';
  el.topicCloud.querySelectorAll('[data-kw]').forEach(b => b.onclick = () => showHub(b.dataset.kw));

  const list = [...items].sort(byDate).reverse();
  el.allCount.textContent = list.length ? `(${list.length})` : '';
  el.exploreList.innerHTML = list.map(it => `
    <button class="lcard" data-id="${esc(it.id)}">
      <span class="lcard-top"><i style="background:${srcColor(it.source)}"></i>${esc(srcLabel(it.source))} · ${shortDate(it.date)}</span>
      <h4>${esc(it.title)}</h4>
      <p>${esc(it.summary || '')}</p>
      <span class="kw">${(it.keywords || []).slice(0, 5).map(k => `<span>${esc(k)}</span>`).join('')}</span>
    </button>`).join('') || '<p class="muted" style="padding:20px 0">가져온 메모가 없습니다.</p>';
  el.exploreList.querySelectorAll('[data-id]').forEach(b => b.onclick = () => focusItem(b.dataset.id));
}

/* ───────────── 건강 점수 · HUD ───────────── */
/* 오버레이(승인·수정·삭제·빠른 메모)가 점수에 영향을 줄 수 있으면 번들 health 대신 즉석 계산한다 */
function overlayAffectsHealth() {
  return memos.items.some(r => r.deleted || r.origin === 'quick'
    || (r.review && (r.review.status || r.review.cluster))
    || (r.patch && (r.patch.title !== undefined || r.patch.summary !== undefined
      || r.patch.body !== undefined || r.patch.keywords !== undefined)));
}
function refreshHealth() {
  let h = null;
  if (bundleHealth && !overlayAffectsHealth() && Number.isFinite(Number(bundleHealth.score)) && bundleHealth.score !== null && bundleHealth.score !== '') {
    h = normalizeHealthSummary(bundleHealth, items.length);
  }
  health = h || computeHealth(items);
  return health;
}

function statusOf(it) {
  const r = inboxReason(it);
  if (r) return { key: r, label: REASON_LABEL[r] || r };
  const s = reviewStatus(it);
  if (s) return { key: s, label: STATUS_LABEL[s] || s };
  return { key: '', label: '—' };
}

const fmtNum = n => {
  const x = Number(n);
  if (n == null || n === '' || !Number.isFinite(x)) return '—';
  const v = Math.round(x * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
};
const gradeColor = g => ({ A: '#5BE49B', B: '#68C7F2', C: '#E9A23B', D: '#F08A8A' }[g] || '#9aa4b2');

function healthPanelHtml() {
  const h = health;
  if (!h) return '';
  const rows = [...h.rules].filter(r => r.penalty > 0).sort((a, b) => b.penalty - a.penalty)
    .map(r => `<div class="hd-row"><span>${esc(r.label)} <em>${r.count}건</em></span><b>−${fmtNum(r.penalty)}</b></div>`).join('');
  const rules = h.rules.map(r =>
    `<li><span>${esc(r.label)}</span><em>건당 −${fmtNum(r.per)} · 최대 −${fmtNum(r.cap)}</em></li>`).join('');
  return `<div class="hp-sec hp-health">
    <div class="hscore" data-grade="${esc(h.grade)}" style="--gc:${gradeColor(h.grade)}">
      <span class="hscore-num"><b>${fmtNum(h.score)}</b><small>/100</small></span>
      <span class="hscore-meta"><b>${esc(h.gradeLabel)}</b><small>${h.grade === '?' ? '메모를 가져오면 점검이 시작됩니다' : `건강 점수 ${esc(h.grade)}${h.source === 'bundle' ? ' · 번들' : ''}`}</small></span>
    </div>
    <div class="hdeduct">
      ${rows || '<div class="hd-row ok"><span>감점 없음</span><b>0</b></div>'}
      <div class="hd-total"><span>총 감점</span><b>−${fmtNum(h.totalDeduct)} · ${h.total}건</b></div>
      ${(h.sharedLinks || []).length ? `<div class="hd-shared">공용 참조 링크 ${h.sharedLinks.length}개(감점 제외 · 최대 ${h.sharedLinks[0].count}건이 같은 문서)</div>` : ''}
    </div>
    <details class="hrules"><summary>감점 기준 보기</summary><ul>${rules}</ul></details>
  </div>`;
}

function sourcesPanelHtml() {
  const c = counts();
  const rows = Object.keys(SOURCES).filter(s => c.get(s)).sort((a, b) => c.get(b) - c.get(a))
    .map(s => `<button class="hp-row" data-hsrc="${s}" aria-pressed="${dbFilter.source === s}">
        <i style="background:${srcColor(s)}"></i><span>${esc(srcLabel(s))}</span><b>${c.get(s)}</b></button>`).join('');
  return `<div class="hp-sec"><h5>소스별 <span>${items.length}</span></h5>${rows || '<div class="hp-empty">데이터 없음</div>'}</div>`;
}

function updatedPanelHtml() {
  const stamp = lastBundleAt ? fmtStamp(lastBundleAt) : '';
  return `<div class="hp-sec hp-updated"><h5>최근 갱신</h5>
    <div class="hp-up"><b>${esc(stamp || (mode === 'sample' ? '샘플 데이터' : '—'))}</b>
      <span>${mode === 'sample' ? '익명 샘플' : '내 데이터'} · 전체 ${items.length}건</span></div>
  </div>`;
}

function inboxMiniHtml(ic) {
  const q = inboxQueue(items).slice(0, 4);
  return `<div class="hp-sec hp-inbox">
    <button class="hp-inbox-link" data-hact="open-inbox"><span>검토 인박스</span><b>${ic.inbox}</b></button>
    ${q.length ? q.map(({ it }) => `<div class="hp-ib-row">
        <button class="hp-ib-title" data-hopen="${esc(it.id)}" title="${esc(it.title || '')}">${esc(it.title || '제목 없음')}</button>
        <button class="hp-ib-ok" data-happrove="${esc(it.id)}" title="승인" aria-label="승인">✓</button>
      </div>`).join('') : '<div class="hp-empty">검토할 메모가 없습니다</div>'}
    <div class="hp-ib-counts"><span>미분류 ${ic.unclassified}</span><span>대기 ${ic.pending}</span><span>보류 ${ic.hold}</span></div>
  </div>`;
}

function topicsPanelHtml() {
  const tc = [...topicCounts(items).entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const max = Math.max(1, ...tc.map(x => x[1]));
  const rows = tc.map(([t, n]) => `<button class="hp-topic" data-htopic="${esc(t)}">
      <i style="background:${topicColor(t)}"></i><span>${esc(t)}</span><b>${n}</b>
      <em style="width:${Math.max(6, Math.round(n / max * 100))}%;background:${topicColor(t)}"></em>
    </button>`).join('');
  return `<div class="hp-sec"><h5>자주 찾는 주제</h5>${rows || '<div class="hp-empty">주제가 없습니다</div>'}</div>`;
}

function renderHud() {
  const h = health;
  const ic = inboxCounts(items);
  const bHealth = $('#badgeHealth');
  if (bHealth) { bHealth.innerHTML = `건강 <b>${h ? fmtNum(h.score) : '—'}</b>`; bHealth.dataset.grade = (h && h.grade) || ''; }
  const bInbox = $('#badgeInbox');
  if (bInbox) { bInbox.innerHTML = `인박스 <b>${ic.inbox}</b>`; bInbox.classList.toggle('zero', ic.inbox === 0); }
  const tabN = $('#tabInboxN');
  if (tabN) { tabN.textContent = ic.inbox ? String(ic.inbox) : ''; tabN.hidden = !ic.inbox; }

  const leftBody = $('#hudLeftBody');
  if (leftBody) leftBody.innerHTML = healthPanelHtml() + sourcesPanelHtml() + updatedPanelHtml();
  const rightBody = $('#hudRightBody');
  if (rightBody) rightBody.innerHTML = inboxMiniHtml(ic) + topicsPanelHtml();

  const hl = $('#hudLeft'), hr = $('#hudRight');
  if (hl) { hl.classList.toggle('collapsed', !!hud.left); hl.dataset.side = 'left'; }
  if (hr) { hr.classList.toggle('collapsed', !!hud.right); }
  const lt = $('#hudLeftToggle'); if (lt) { lt.textContent = hud.left ? '›' : '‹'; lt.setAttribute('aria-expanded', String(!hud.left)); lt.title = hud.left ? '지표 펼치기' : '지표 접기'; }
  const rt = $('#hudRightToggle'); if (rt) { rt.textContent = hud.right ? '‹' : '›'; rt.setAttribute('aria-expanded', String(!hud.right)); rt.title = hud.right ? '인박스 펼치기' : '인박스 접기'; }
  document.body.classList.toggle('hud-right-open', !hud.right);
  document.body.classList.toggle('hud-left-open', !hud.left);
  if (sheetKind) renderSheet();
}

function toggleHud(side) {
  hud[side] = !hud[side];
  saveHud(localStorage, hud);
  renderHud();
  applyHudInsets();
}

function openSheet(kind) {
  sheetKind = kind;
  const t = $('#sheetTitle');
  if (t) t.textContent = kind === 'health' ? '건강 지표' : '검토 인박스';
  renderSheet();
  const sh = $('#sheet'), sc = $('#sheetScrim');
  if (sh) sh.hidden = false;
  if (sc) sc.hidden = false;
}
function closeSheet() {
  sheetKind = '';
  const sh = $('#sheet'), sc = $('#sheetScrim');
  if (sh) sh.hidden = true;
  if (sc) sc.hidden = true;
}
function renderSheet() {
  const body = $('#sheetBody');
  if (!body || !sheetKind) return;
  body.innerHTML = sheetKind === 'health'
    ? healthPanelHtml() + sourcesPanelHtml() + updatedPanelHtml()
    : inboxMiniHtml(inboxCounts(items)) + topicsPanelHtml();
}

/* ───────────── 필터 바 · 저장된 뷰 ───────────── */
let filterSigCache = '';
function filterSignature() {
  const c = counts();
  const cs = [...c.entries()].map(([k, v]) => k + v).join(',');
  return `${items.length}|${cs}|${clusterOptions(items).map(x => x.label + x.count).join(',')}|${tagOptions(items).length}`;
}
function filterBarHtml(kind) {
  const c = counts();
  const clusters = clusterOptions(items);
  const tags = tagOptions(items);
  const srcs = ['all', ...Object.keys(SOURCES).filter(s => c.get(s))];
  return `
    <div class="fl-search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.6-3.6"></path></svg>
      <input class="fl-q" type="search" placeholder="검색어" value="${esc(dbFilter.q)}" aria-label="검색어" autocomplete="off">
    </div>
    <select class="fl-sel fl-src" aria-label="소스">
      ${srcs.map(s => `<option value="${s}" ${dbFilter.source === s ? 'selected' : ''}>${s === 'all' ? '소스 전체' : srcLabel(s)} (${s === 'all' ? items.length : c.get(s) || 0})</option>`).join('')}
    </select>
    <select class="fl-sel fl-cluster" aria-label="성단">
      <option value="all" ${dbFilter.cluster === 'all' ? 'selected' : ''}>성단 전체 (${clusters.length})</option>
      ${clusters.map(x => `<option value="${esc(x.label)}" ${dbFilter.cluster === x.label ? 'selected' : ''}>${esc(x.label)} (${x.count})</option>`).join('')}
    </select>
    <select class="fl-sel fl-tag" aria-label="태그">
      <option value="all" ${dbFilter.tag === 'all' ? 'selected' : ''}>태그 전체</option>
      ${tags.map(x => `<option value="${esc(x.tag)}" ${dbFilter.tag === x.tag ? 'selected' : ''}>${esc(x.tag)} (${x.count})</option>`).join('')}
    </select>
    ${kind === 'inbox' ? '' : `<select class="fl-sel fl-review" aria-label="검토 상태">
      ${REVIEW_FILTERS.map(x => `<option value="${x.key}" ${dbFilter.review === x.key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}
    </select>`}
    ${kind === 'list' ? `<select class="fl-sel fl-sort" aria-label="정렬">
      ${SORTS.map(x => `<option value="${x.key}" ${dbSort === x.key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}
    </select>` : ''}
    <button class="btn fl-clear" type="button" data-flact="clear">초기화</button>`;
}

function renderFilterBars(force = false) {
  const sig = filterSignature();
  const targets = [['#listFilters', 'list'], ['#tagFilters', 'tags'], ['#inboxFilters', 'inbox']];
  targets.forEach(([sel, kind]) => {
    const root = $(sel);
    if (!root) return;
    if (force || root.dataset.sig !== sig) {
      root.dataset.sig = sig;
      root.innerHTML = filterBarHtml(kind);
      bindFilterBar(root);
    }
    syncFilterBar(root);
  });
  filterSigCache = sig;
}

function syncFilterBar(root) {
  const q = root.querySelector('.fl-q');
  if (q && document.activeElement !== q && q.value !== dbFilter.q) q.value = dbFilter.q;
  const ensureOpt = (sel, val) => {
    const s = root.querySelector(sel);
    if (!s) return;
    if (val && val !== 'all' && ![...s.options].some(o => o.value === val)) {
      const o = document.createElement('option');
      o.value = val; o.textContent = val;
      s.appendChild(o);
    }
    if (s.value !== val) s.value = val;
  };
  ensureOpt('.fl-src', dbFilter.source);
  ensureOpt('.fl-cluster', dbFilter.cluster);
  ensureOpt('.fl-tag', dbFilter.tag);
  if (root.querySelector('.fl-review')) ensureOpt('.fl-review', dbFilter.review);
  if (root.querySelector('.fl-sort')) ensureOpt('.fl-sort', dbSort);
}

function bindFilterBar(root) {
  root.querySelector('.fl-q').oninput = e => { dbFilter.q = e.target.value; onFilterChange(); };
  root.querySelector('.fl-src').onchange = e => { dbFilter.source = e.target.value; onFilterChange(); };
  root.querySelector('.fl-cluster').onchange = e => { dbFilter.cluster = e.target.value; onFilterChange(); };
  root.querySelector('.fl-tag').onchange = e => { dbFilter.tag = e.target.value; onFilterChange(); };
  const rv = root.querySelector('.fl-review');
  if (rv) rv.onchange = e => { dbFilter.review = e.target.value; onFilterChange(); };
  const so = root.querySelector('.fl-sort');
  if (so) so.onchange = e => { dbSort = e.target.value; listPage = 1; renderListView(); };
  root.querySelector('[data-flact="clear"]').onclick = () => {
    dbFilter = { ...DEFAULT_FILTER };
    dbSort = 'new';
    onFilterChange(true);
  };
}

function onFilterChange() {
  listPage = 1; inboxPage = 1; tagShow = {};
  syncSearchBox();
  renderFilterBars();
  renderChips(); renderLegend();
  applyFilter();
  renderActiveView();
}

function syncSearchBox() {
  if (el.q && el.q.value !== dbFilter.q) el.q.value = dbFilter.q;
  if (el.qClear) el.qClear.hidden = !dbFilter.q;
}

function savedViewSummary(v) {
  const parts = [];
  const viewName = { list: '리스트', tags: '태그 그룹', inbox: '인박스' }[v.view] || '리스트';
  parts.push(viewName);
  const f = v.filter || {};
  if (f.source && f.source !== 'all') parts.push(srcLabel(f.source));
  if (f.cluster && f.cluster !== 'all') parts.push(f.cluster);
  if (f.tag && f.tag !== 'all') parts.push('#' + f.tag);
  if (f.review && f.review !== 'all') parts.push((REVIEW_FILTERS.find(x => x.key === f.review) || {}).label || f.review);
  if (f.q) parts.push(`"${f.q}"`);
  if (v.sort && v.sort !== 'new') parts.push((SORTS.find(x => x.key === v.sort) || {}).label || v.sort);
  return parts.join(' · ');
}

function renderSavedViews() {
  ['#listSaved', '#tagSaved'].forEach(sel => {
    const root = $(sel);
    if (!root) return;
    root.innerHTML = `<span class="sv-label">저장된 뷰</span>`
      + (savedViews.map(v => `<span class="sv-chip">
          <button type="button" class="sv-apply" data-sv="${esc(v.id)}" title="${esc(savedViewSummary(v))}">${esc(v.name)}<em>${esc(savedViewSummary(v))}</em></button>
          <button type="button" class="sv-del" data-svdel="${esc(v.id)}" aria-label="${esc(v.name)} 삭제" title="삭제">✕</button>
        </span>`).join('') || '<span class="sv-empty muted small">아직 저장한 뷰가 없습니다</span>')
      + `<span class="sv-new"><input class="sv-name" placeholder="뷰 이름 (예: 용접 미검토)" maxlength="40" aria-label="저장할 뷰 이름">`
      + `<button class="btn" type="button" data-svadd="1">지금 필터 저장</button></span>`;
    root.querySelectorAll('[data-sv]').forEach(b => b.onclick = () => applySavedView(b.dataset.sv));
    root.querySelectorAll('[data-svdel]').forEach(b => b.onclick = () => {
      savedViews = saveViews(localStorage, removeSavedView(savedViews, b.dataset.svdel));
      renderSavedViews();
    });
    const add = root.querySelector('[data-svadd]');
    const nameInput = root.querySelector('.sv-name');
    if (add) add.onclick = () => {
      const name = (nameInput.value || '').trim();
      if (!name) { toast('뷰 이름을 적어 주세요'); nameInput.focus(); return; }
      const viewName = (view === 'tags' || view === 'inbox') ? view : 'list';
      const flt = view === 'inbox' ? { ...dbFilter, review: inboxStatus } : { ...dbFilter };
      savedViews = saveViews(localStorage, addSavedView(savedViews, name, { view: viewName, sort: dbSort, filter: sanitizeFilter(flt) }));
      renderSavedViews();
      toast(`'${name}' 뷰를 저장했습니다`);
    };
  });
}

function applySavedView(id) {
  const v = savedViews.find(x => x.id === id);
  if (!v) return;
  dbFilter = sanitizeFilter(v.filter);
  dbSort = v.sort || 'new';
  if (v.view === 'inbox') {
    inboxStatus = ['inbox', 'unclassified', 'pending', 'hold', 'approved'].includes(dbFilter.review) ? dbFilter.review : 'inbox';
  }
  syncSearchBox();
  go(v.view);
  toast(`저장된 뷰 '${v.name}' 적용`);
}

/* ───────────── 리스트 뷰 (DB 테이블) ───────────── */
function pagerHtml(page, pages, total, start, count) {
  if (!total) return '';
  return `<button class="btn" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''} aria-label="이전 페이지">‹ 이전</button>
    <span class="pg-info">${start + 1}–${start + count} / ${total}건 · ${page} / ${pages}쪽</span>
    <button class="btn" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''} aria-label="다음 페이지">다음 ›</button>`;
}
function bindPager(root, cb) {
  if (!root) return;
  root.querySelectorAll('[data-page]').forEach(b => b.onclick = () => { if (b.disabled) return; cb(Number(b.dataset.page)); });
}

function dbRowHtml(it) {
  const st = statusOf(it);
  const kw = it.keywords || [];
  return `<div class="db-row" role="button" tabindex="0" data-id="${esc(it.id)}">
    <span class="db-title" title="${esc(it.title || '')}">${esc(it.title || '제목 없음')}</span>
    <span class="db-src"><i style="background:${srcColor(it.source)}"></i>${esc(srcLabel(it.source))}</span>
    <span class="db-date">${shortDate(it.date)}</span>
    <span class="db-cluster"><i style="background:${topicColor(it.cluster)}"></i><span>${esc(it.cluster || '')}</span></span>
    <span class="db-tags">${kw.slice(0, 3).map(k => `<em>${esc(k)}</em>`).join('')}${kw.length > 3 ? `<em>+${kw.length - 3}</em>` : ''}</span>
    <span class="db-status" data-st="${esc(st.key)}">${esc(st.label)}</span>
  </div>`;
}
function bindRowOpen(root) {
  root.querySelectorAll('.db-row[data-id]').forEach(r => {
    r.onclick = () => openDetailFor(r.dataset.id);
    r.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetailFor(r.dataset.id); } };
  });
}

function renderListView() {
  const filtered = sortItems(filterItems(items, dbFilter), dbSort);
  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / LIST_PAGE));
  if (listPage > pages) listPage = pages;
  if (listPage < 1) listPage = 1;
  const start = (listPage - 1) * LIST_PAGE;
  const rows = filtered.slice(start, start + LIST_PAGE);
  const meta = $('#listMeta');
  if (meta) meta.textContent = total ? `${total}건 중 ${start + 1}–${start + rows.length} · 전체 ${items.length}건` : '조건에 맞는 메모가 없습니다';
  const box = $('#listRows');
  box.innerHTML = rows.map(dbRowHtml).join('')
    || '<div class="db-empty">조건에 맞는 메모가 없습니다. 필터를 바꾸거나 [초기화]를 눌러 보세요.</div>';
  bindRowOpen(box);
  const pg = $('#listPager');
  pg.innerHTML = pagerHtml(listPage, pages, total, start, rows.length);
  bindPager(pg, p => { listPage = p; renderListView(); window.scrollTo?.(0, 0); });
}

/* ───────────── 태그 그룹 뷰 ───────────── */
function renderTagsView() {
  const base = filterItems(items, dbFilter);
  const groups = tagMode === 'cluster' ? groupByCluster(base) : groupByTag(base, 30);
  const meta = $('#tagsMeta');
  if (meta) meta.textContent = `${base.length}건 · ${groups.length}개 ${tagMode === 'cluster' ? '성단' : '태그'} 묶음`;
  $$('#tagModeSeg button').forEach(b => {
    const on = b.dataset.tmode === tagMode;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const box = $('#tagGroups');
  if (!groups.length) { box.innerHTML = '<div class="db-empty">조건에 맞는 묶음이 없습니다.</div>'; return; }
  box.innerHTML = groups.map(g => {
    const open = tagOpen.has(g.key);
    const color = tagMode === 'cluster' ? topicColor(g.label) : '#9aa7c0';
    const shown = tagShow[g.key] || GROUP_PAGE;
    const slice = open ? g.items.slice(0, shown) : [];
    const top = topTagsIn(g.items, 6);
    return `<section class="tgcard${open ? ' open' : ''}" data-key="${esc(g.key)}">
      <button class="tghead" type="button" data-gtoggle="${esc(g.key)}" aria-expanded="${open}">
        <i style="background:${color}"></i>
        <span class="tgname">${esc(g.label)}</span>
        <b class="tgcount">${g.items.length}</b>
        <span class="tgchev">${open ? '접기' : '펼치기'}</span>
      </button>
      ${top.length ? `<div class="tgtags">${top.map(t => `<button class="tgchip" type="button" data-gtag="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}
      ${open ? `<div class="tgitems">${slice.map(dbRowHtml).join('')}
        ${g.items.length > slice.length ? `<button class="btn tgmore" type="button" data-gmore="${esc(g.key)}">더 보기 (${slice.length} / ${g.items.length})</button>` : ''}
      </div>` : ''}
    </section>`;
  }).join('');
  bindRowOpen(box);
}

/* ───────────── 검토 인박스 ───────────── */
const INBOX_TABS = [['inbox', '검토 필요'], ['unclassified', '미분류'], ['pending', '검토 대기'], ['hold', '보류'], ['approved', '승인됨']];

function inboxCardHtml(it, reason) {
  const st = reviewStatus(it);
  const editing = inboxEdit && inboxEdit.id === it.id;
  const kw = it.keywords || [];
  const clusters = clusterOptions(items).map(c => c.label);
  if (editing && inboxEdit.cluster && !clusters.includes(inboxEdit.cluster)) clusters.push(inboxEdit.cluster);
  return `<article class="ib-card" data-id="${esc(it.id)}" data-reason="${esc(reason)}">
    <div class="ib-top">
      <i style="background:${srcColor(it.source)}"></i><span>${esc(srcLabel(it.source))}</span>
      <span class="ib-sep">·</span><span>${shortDate(it.date)}</span>
      <span class="ib-reason" data-r="${esc(reason)}">${esc(reason === 'approved' ? '승인됨' : (REASON_LABEL[reason] || reason))}</span>
    </div>
    <button class="ib-title" type="button" data-open="${esc(it.id)}">${esc(it.title || '제목 없음')}</button>
    <p class="ib-sum">${esc(it.summary || '(요약 없음)')}</p>
    <div class="ib-meta">
      <button class="ib-cluster" type="button" data-setcluster="${esc(it.cluster || '')}" style="--c:${topicColor(it.cluster)}"><i></i>${esc(it.cluster || '')}</button>
      ${kw.map(k => `<span class="ib-kw">${esc(k)}</span>`).join('') || '<span class="ib-nokw">태그 없음</span>'}
    </div>
    ${editing ? `<div class="ib-edit">
        <label class="ib-field"><span>성단</span>
          <select class="input ib-ecluster" aria-label="성단 선택">
            <option value="">자동 분류 (${esc(it.cluster || '')})</option>
            ${clusters.map(c => `<option value="${esc(c)}" ${inboxEdit.cluster === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
        </label>
        <label class="ib-field"><span>태그 (쉼표로 구분)</span>
          <input class="input ib-ekw" value="${esc(inboxEdit.keywords || '')}" placeholder="예: 용접, 절차서" aria-label="태그">
        </label>
        <div class="ib-edit-row">
          <button class="btn solid" type="button" data-act="save-edit">저장하고 승인</button>
          <button class="btn" type="button" data-act="cancel-edit">취소</button>
        </div>
      </div>` : `<div class="ib-actions">
        ${st !== 'approved' ? '<button class="btn solid" type="button" data-act="approve">승인</button>' : ''}
        <button class="btn" type="button" data-act="edit">태그·성단 수정</button>
        ${st !== 'hold' ? '<button class="btn" type="button" data-act="hold">보류</button>' : '<button class="btn" type="button" data-act="unhold">보류 해제</button>'}
        ${st === 'approved' ? '<button class="btn" type="button" data-act="unapprove">승인 취소</button>' : ''}
      </div>`}
  </article>`;
}

function renderInboxView() {
  const c = inboxCounts(items);
  const chips = $('#inboxStatusChips');
  if (chips) {
    chips.innerHTML = INBOX_TABS.map(([k, label]) =>
      `<button class="ib-chip${inboxStatus === k ? ' on' : ''}" type="button" role="tab" aria-selected="${inboxStatus === k}" data-inbox="${k}">${label} <b>${c[k]}</b></button>`).join('');
  }
  const base = filterItems(items, { ...dbFilter, review: 'all' });
  let list;
  if (inboxStatus === 'approved') list = sortItems(base.filter(it => reviewStatus(it) === 'approved'), 'new').map(it => ({ it, reason: 'approved' }));
  else if (inboxStatus === 'inbox') list = inboxQueue(base);
  else list = inboxQueue(base).filter(x => x.reason === inboxStatus);

  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / INBOX_PAGE));
  if (inboxPage > pages) inboxPage = pages;
  if (inboxPage < 1) inboxPage = 1;
  const start = (inboxPage - 1) * INBOX_PAGE;
  const slice = list.slice(start, start + INBOX_PAGE);
  const label = (INBOX_TABS.find(x => x[0] === inboxStatus) || [])[1] || '검토 필요';
  const meta = $('#inboxMeta');
  if (meta) meta.textContent = `${label} ${total}건 · 전체 ${items.length}건 중 검토 필요 ${c.inbox}건`;
  const box = $('#inboxList');
  box.innerHTML = slice.map(({ it, reason }) => inboxCardHtml(it, reason)).join('')
    || `<div class="db-empty">${inboxStatus === 'inbox' ? '검토할 메모가 없습니다. 모두 분류됐습니다.' : '조건에 맞는 메모가 없습니다.'}</div>`;
  const pg = $('#inboxPager');
  pg.innerHTML = pagerHtml(inboxPage, pages, total, start, slice.length);
  bindPager(pg, p => { inboxPage = p; renderInboxView(); });
}

function onInboxClick(e) {
  const card = e.target.closest('.ib-card');
  if (!card) return;
  const id = card.dataset.id;
  const actBtn = e.target.closest('[data-act]');
  if (actBtn) {
    const act = actBtn.dataset.act;
    if (act === 'approve') return setReview(id, 'approved');
    if (act === 'hold') return setReview(id, 'hold');
    if (act === 'unhold' || act === 'unapprove') return setReview(id, '');
    if (act === 'edit') {
      const it = items.find(i => i.id === id);
      if (!it) return;
      inboxEdit = { id, cluster: it.manualCluster ? it.cluster : '', keywords: (it.keywords || []).join(', ') };
      renderInboxView();
      return;
    }
    if (act === 'cancel-edit') { inboxEdit = null; renderInboxView(); return; }
    if (act === 'save-edit') {
      const cl = card.querySelector('.ib-ecluster');
      const kw = card.querySelector('.ib-ekw');
      return saveReviewEdit(id, cl ? cl.value : '', kw ? kw.value : '');
    }
  }
  const openBtn = e.target.closest('[data-open]');
  if (openBtn) return openDetailFor(id);
  const clBtn = e.target.closest('[data-setcluster]');
  if (clBtn && clBtn.dataset.setcluster) { dbFilter.cluster = clBtn.dataset.setcluster; onFilterChange(); }
}

/* 오버레이 한 건 갱신 */
function upsertMemo(rec) {
  const i = memos.items.findIndex(x => x.id === rec.id);
  if (i >= 0) memos.items[i] = rec; else memos.items.push(rec);
  memos.updatedAt = stampAfter(memos.updatedAt);
}

/* 승인 / 보류 / 대기 되돌리기 */
async function setReview(id, status) {
  if (mode === 'sample') return toast(SAMPLE_READONLY);
  const it = items.find(i => i.id === id);
  if (!it) return;
  const st = normReviewStatus(status);
  const prev = memoRecord(memos, id);
  const now = stampAfter((prev && prev.updatedAt) || '');
  const oldRv = (prev && prev.review) || null;
  const cluster = oldRv ? (oldRv.cluster || '') : '';
  // '검토 대기'로 되돌리면 cleared 표시를 남긴다 — 다른 기기의 옛 approved/hold 가 병합에서 되살아나지 않게.
  // (patch·patchUpdatedAt 은 건드리지 않는다 — 승인이 다른 기기의 최신 편집을 덮지 않게)
  const review = st ? { status: st, cluster, updatedAt: now } : { status: '', cluster, updatedAt: now, cleared: true };
  upsertMemo({
    ...(prev || {}),
    id,
    origin: prev ? prev.origin : (String(id).startsWith('memo-') ? 'quick' : 'bundle'),
    review,
    source: it.source, kind: it.kind, date: it.date, time: it.time,
    deleted: false,
    createdAt: (prev && prev.createdAt) || it.importedAt || new Date().toISOString(),
    updatedAt: now
  });
  const next = withReviewStatus(it, st);
  await store.put([next]);
  items = items.map(x => (x.id === id ? next : x));
  await persistMemos();
  afterReviewChange(id, false);
  toast(st === 'approved' ? '승인했습니다' : st === 'hold' ? '보류로 표시했습니다' : '검토 대기로 되돌렸습니다');
}

/* 태그·성단을 고치고 승인 */
async function saveReviewEdit(id, clusterVal, kwText) {
  if (mode === 'sample') return toast(SAMPLE_READONLY);
  const it = items.find(x => x.id === id);
  if (!it) return;
  const kw = cleanKeywords(String(kwText || '').split(',').map(s => s.trim()).filter(Boolean));
  const cluster = String(clusterVal || '').trim();
  const curKw = cleanKeywords(it.keywords || []);
  const kwChanged = JSON.stringify(kw) !== JSON.stringify(curKw);
  // 태그 입력을 실제로 고쳤을 때만 덮는다(빈 배열 = 모두 지움). 그대로면 기존 키워드 유지
  const next = applyReviewEdit(it, { cluster, keywords: kwChanged ? kw : null });
  const prev = memoRecord(memos, id);
  const now = stampAfter((prev && prev.updatedAt) || '');
  const patch = { ...((prev && prev.patch) || {}) };
  if (kwChanged) patch.keywords = cleanKeywords(next.keywords);
  upsertMemo({
    ...(prev || {}),
    id,
    origin: prev ? prev.origin : (String(id).startsWith('memo-') ? 'quick' : 'bundle'),
    patch,
    ...(kwChanged ? { patchUpdatedAt: stampAfter((prev && prev.patchUpdatedAt) || now) } : {}),
    review: { status: 'approved', cluster, updatedAt: now },
    source: next.source, kind: next.kind, date: next.date, time: next.time,
    deleted: false,
    createdAt: (prev && prev.createdAt) || it.importedAt || new Date().toISOString(),
    updatedAt: now
  });
  await store.put([next]);
  items = items.map(x => (x.id === id ? next : x));
  await persistMemos();
  inboxEdit = null;
  rebuild();
  toast(cluster ? `성단을 '${cluster}'(으)로 고정하고 승인했습니다` : '태그를 고치고 승인했습니다');
}

function afterReviewChange(id, needsRebuild) {
  if (needsRebuild) { rebuild(); return; }
  const it = items.find(x => x.id === id);
  const n = graph && graph.node(id);
  if (n && it) { n.data = it; n.label = it.title || '제목 없음'; }
  renderAll();
}

/* ───────────── Google Drive 자동 동기화 ───────────── */
const driveUI = { state: 'off', note: '', error: '' };
let driveSyncing = false;
const AUTO_SYNC_MS = 5 * 60 * 1000;
function initDrive() {
  drive.init();
  renderDrive();
  if (!drive.connected) return;
  if (drive.scopeStale) {
    // 자동 동기화에서 동의 팝업을 띄우면 차단된다 — 사용자가 배지를 눌렀을 때 한 번만
    driveUI.state = 'err';
    driveUI.error = '파일 첨부·메모 수정을 위해 Drive 권한을 한 번 더 승인해 주세요.';
    renderDrive();
    return;
  }
  syncDrive({ silent: true });
}

function renderDrive() {
  const st = driveUI.state;
  const label = st === 'busy' ? 'Drive 확인 중' : st === 'on' ? 'Drive 최신' : st === 'err' ? 'Drive 다시 연결' : 'Drive 연결';
  el.driveBtn.dataset.state = st;
  el.driveLabel.textContent = label;
  el.driveDot.dataset.state = st;
  el.driveBtn.title = st === 'on'
    ? `Google Drive 최신 · ${relTime(drive.lastSyncAt)} 확인${drive.email ? ' · ' + drive.email : ''}`
    : st === 'err' ? (driveUI.error || 'Google Drive 연결을 확인해 주세요')
      : 'Google Drive의 second_brain_bundle.json을 자동으로 가져옵니다';

  el.driveSync.textContent = st === 'on' ? '지금 동기화' : st === 'err' ? '다시 연결' : drive.connected ? '지금 동기화' : 'Drive 연결';
  el.driveOff.hidden = !drive.connected;

  el.driveErr.hidden = !(st === 'err' && driveUI.error);
  el.driveErr.textContent = driveUI.error || '';

  if (st === 'on') {
    const when = relTime(drive.lastSyncAt);
    const gen = drive.generatedAt ? fmtStamp(drive.generatedAt) : '';
    el.driveInfo.innerHTML = `Google Drive 연결됨${drive.email ? ` · ${esc(drive.email)}` : ''}`
      + `<br>${when} 확인 · 드라이브 번들 ${gen}${driveUI.note ? ' · ' + esc(driveUI.note) : ''}`;
  } else if (st === 'err') {
    el.driveInfo.innerHTML = drive.scopeStale
      ? '파일 첨부·메모 수정을 위해 <b>Drive 연결</b>을 한 번 더 눌러 권한을 승인해 주세요.'
      : '드라이브를 확인하지 못했습니다. 아래 버튼으로 다시 연결하면 이어집니다.';
  } else if (st === 'busy') {
    el.driveInfo.innerHTML = driveUI.note ? esc(driveUI.note) : 'Google Drive에서 새 번들을 확인하는 중입니다.';
  } else {
    el.driveInfo.innerHTML = '드라이브의 <b>second_brain_bundle.json</b>을 열 때마다 확인해, 새 판이면 바로 반영합니다.';
  }
}

async function syncDrive({ silent = false, manual = false } = {}) {
  if (!drive.connected) { if (manual) return connectDrive(); return; }
  if (driveSyncing) return;
  driveSyncing = true;
  driveUI.state = 'busy'; driveUI.error = ''; driveUI.note = ''; renderDrive();
  try {
    const r = await drive.sync();
    // 건강 점수: 번들에 health 필드가 있으면 그걸 쓰고, 없으면 앱이 즉석 계산한다
    bundleHealth = r.health ? normalizeHealthSummary(r.health, (r.items || []).length) : null;
    lastBundleAt = r.generatedAt || lastBundleAt;
    // 기기 두 대의 오버레이를 합치고, 로컬이 더 새로우면 드라이브에도 올린다
    const merged = mergeMemos(r.memos, memos);
    const localNewer = merged.changed || memosDirty;
    if (r.updated || localNewer) {
      const added = await applyDriveBundle(r, merged.state);
      drive.commit(r, r.items.map(it => String(it.id || '')).filter(Boolean));
      driveUI.state = 'on'; driveUI.note = '';
      renderDrive();
      if (localNewer) await pushMemos({ quiet: true });
      if (!silent || added) toast(added ? `Drive에서 ${added}건 반영했습니다` : 'Drive 번들을 최신으로 맞췄습니다');
    } else {
      drive.commit(r, r.prevIds);
      driveUI.state = 'on';
      renderDrive();
      refreshHealth(); renderHud();
      if (manual) toast('이미 최신입니다');
    }
    if (r.memosError) driveUI.note = '메모 파일을 읽지 못했습니다';
  } catch (e) {
    handleDriveError(e, { silent, manual });
  } finally {
    driveSyncing = false;
  }
}

async function applyDriveBundle(r, memoState) {
  memos = sanitizeMemos(memoState || memos);
  await store.setMeta('memos', memos);
  const incoming = overlayItems(parseBundle(r.items), memos);
  if (!incoming.length) return 0;
  if (mode === 'sample') { await store.clear(); mode = 'local'; items = []; }
  const before = new Set(items.map(i => i.id));
  const current = new Set(r.items.map(it => String(it.id)));
  const prev = new Set((r.prevIds || []).map(String));
  const dead = new Set(memos.items.filter(x => x.deleted).map(x => x.id));

  // 번들이 관리하는 항목(지난번·이번 번들·삭제 표시)은 로컬 사본을 버리고 들어오는 것으로 다시 만든다
  const map = new Map();
  items.forEach(it => {
    const id = String(it.id);
    if (current.has(id) || prev.has(id) || dead.has(id)) return;
    map.set(it.id, it);
  });
  await store.put(incoming);
  let added = 0;
  incoming.forEach(it => { if (!before.has(it.id)) added++; map.set(it.id, it); });

  // 지난번에 드라이브가 준 항목 중 이번 번들에서 빠진 것은 정리한다(내가 만든 메모는 그대로)
  const keep = new Set(incoming.map(i => String(i.id)));
  for (const id of prev) {
    if (current.has(id)) continue;
    if (keep.has(id)) continue;
    await store.remove(id); map.delete(id);
  }
  // 사용자가 삭제한 메모는 이 브라우저 저장소에서도 지운다
  for (const id of dead) { await store.remove(id); map.delete(id); }

  items = [...map.values()];
  pruneKeywords(items);
  closePanel(); rebuild();
  return added;
}

/* ── 사용자 편집 오버레이 저장 ── */
async function persistMemos() {
  memos.updatedAt = stampAfter(memos.updatedAt);
  await store.setMeta('memos', memos);
  memosDirty = true;
  await store.setMeta('memosDirty', true);
  if (!drive.connected || drive.scopeStale) return { pushed: false, reason: 'drive' };
  try {
    await pushMemos({ quiet: true });
    return { pushed: true };
  } catch (e) {
    return { pushed: false, reason: 'error', error: e };
  }
}

async function pushMemos({ quiet = true } = {}) {
  if (!drive.connected || drive.scopeStale) return;
  if (!memos.items.length && !memosDirty) return;
  try {
    const r = await drive.writeMemos(memos);
    if (r && r.state) memos = sanitizeMemos(r.state);
    memosDirty = false;
    await store.setMeta('memos', memos);
    await store.setMeta('memosDirty', false);
    if (!quiet) toast('드라이브에 저장했습니다');
  } catch (e) {
    memosDirty = true;
    await store.setMeta('memosDirty', true);
    if (!quiet) toast('드라이브에 저장하지 못했습니다 · 로컬에 남겼습니다');
    throw e;
  }
}

async function connectDrive() {
  const wasConnected = drive.connected;
  driveUI.state = 'busy'; driveUI.error = ''; driveUI.note = 'Google 로그인 창에서 계정을 선택하세요'; renderDrive();
  try {
    await drive.connect();
  } catch (e) {
    if (e && e.code === 'cancelled') {
      driveUI.state = wasConnected ? 'err' : 'off';
      driveUI.error = '로그인을 취소했습니다.';
      renderDrive();
      return;
    }
    handleDriveError(e, { manual: true });
    return;
  }
  await syncDrive({ manual: true });
}

function handleDriveError(e, { silent = false, manual = false } = {}) {
  const code = e && (e.code || (e.status === 401 ? 'unauthorized' : ''));
  if (code === 'not_connected') driveUI.state = 'off';
  else if (code === 'cancelled') driveUI.state = drive.connected ? 'err' : 'off';
  else driveUI.state = 'err';
  driveUI.error = (e && e.message) || '연결을 확인하지 못했습니다';
  if (code === 'file_missing') driveUI.error = `드라이브에 ${'second_brain_bundle.json'} 파일이 없습니다.`;
  if (code === 'needs_reconnect' || code === 'unauthorized') {
    driveUI.error = 'Google 연결이 만료됐습니다. 다시 연결해 주세요.';
  } else if (code === 'timeout' || code === 'popup_failed' || code === 'popup_closed') {
    driveUI.error = 'Google 로그인 창이 열리지 않았습니다. 팝업 차단을 풀고 다시 눌러 주세요.';
  } else if (code === 'gis_missing') {
    driveUI.error = 'Google 로그인 스크립트를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  }
  renderDrive();
  if (manual) toast(driveUI.error);
}

function disconnectDrive() {
  if (!confirm('Google Drive 연결을 끊을까요? 이 브라우저에 저장된 메모는 그대로 남습니다.')) return;
  drive.disconnect();
  driveUI.state = 'off'; driveUI.error = ''; driveUI.note = '';
  renderDrive();
  toast('Drive 연결을 끊었습니다');
}

const onDriveClick = () => {
  if (!drive.connected || driveUI.state === 'err') return connectDrive();
  return syncDrive({ manual: true });
};

function relTime(ts) {
  if (!ts) return '아직';
  const diff = Date.now() - Number(ts);
  if (diff < 60e3) return '방금';
  if (diff < 3600e3) return `${Math.floor(diff / 60e3)}분 전`;
  if (diff < 86400e3) return `${Math.floor(diff / 3600e3)}시간 전`;
  return `${Math.floor(diff / 86400e3)}일 전`;
}
function fmtStamp(s) {
  const t = String(s || '');
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (m) return `${m[1].slice(2)}.${m[2]}.${m[3]} ${m[4]}:${m[5]}`;
  const d = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return d ? `${d[1].slice(2)}.${d[2]}.${d[3]}` : '시각 미상';
}

/* ───────────── 필터 ───────────── */
function setSource(s) {
  dbFilter.source = (dbFilter.source === s && s !== 'all') ? 'all' : s;
  onFilterChange();
}

function applyFilter() {
  const f = dbFilter;
  const q = String(f.q || '').trim();
  const none = f.source === 'all' && f.cluster === 'all' && f.tag === 'all' && f.review === 'all' && !q;
  if (none) { graph?.setMatch(null); return; }
  const ids = new Set(filterItems(items, f).map(it => it.id));
  // 매칭된 메모에 연결된 허브도 함께 살린다
  ids.forEach(id => (graph?.neighbors(id) || []).forEach(n => { if (n.hub) ids.add(n.id); }));
  graph?.setMatch([...ids]);
}

/* ───────────── 첨부 파일 표시 ───────────── */
const ICON_TEXT = { pdf: 'PDF', image: 'IMG', doc: 'DOC', sheet: 'XLS', text: 'TXT', file: 'FILE' };
function attachmentsHtml(atts) {
  const list = Array.isArray(atts) ? atts : [];
  if (!list.length) return '';
  const rows = list.map(a => {
    const kind = fileKind(a);
    const size = sizeText(a.size);
    return `<button class="p-file" data-url="${esc(a.webViewLink || '')}" data-name="${esc(a.name)}" ${a.webViewLink ? '' : 'disabled'}>
        <span class="file-ico" data-kind="${kind}">${ICON_TEXT[kind] || 'FILE'}</span>
        <span class="file-name">${esc(a.name)}</span>
        <span class="file-size">${esc(size)}</span>
      </button>`;
  }).join('');
  return `<div class="p-sec"><h4>첨부 파일 <span class="p-count">${list.length}</span></h4><div class="p-files">${rows}</div></div>`;
}
function bindAttachmentLinks(root) {
  root.querySelectorAll('[data-url]').forEach(b => {
    b.onclick = () => {
      const url = b.dataset.url;
      if (!url) return toast('열 수 있는 링크가 없습니다');
      if (!/^https?:\/\//i.test(url)) return toast('열 수 없는 링크입니다');
      if (!navigator.onLine) return toast('오프라인에서는 Drive 첨부를 열 수 없습니다');
      window.open(url, '_blank', 'noopener,noreferrer');
    };
  });
}

const httpUrl = u => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '');
/* 원문 링크: 붙은 파일이 있으면 그 파일, 없으면 블로그 글 URL(path·link) */
function itemLink(it) {
  const att = (it.attachments || []).find(a => httpUrl(a.webViewLink));
  return att ? att.webViewLink : (httpUrl(it.link) || httpUrl(it.path));
}
const fileLinkCount = it => (it.attachments || []).filter(a => httpUrl(a.webViewLink)).length;

/* 그래프를 다시 만들되 보던 회전·줌과 열린 메모를 되돌린다 */
function rebuild({ openId = null } = {}) {
  const v = graph ? graph.view : null;
  el.panel.hidden = true; el.panelScrim.hidden = true; el.stage.classList.remove('panel-open'); panelNode = null;
  pendingView = v;
  build();
  if (v && graph) graph.setView(v);
  pendingView = null;
  renderAll();
  if (openId) {
    const n = graph && graph.node(openId);
    if (n) { panelNode = n; openPanel(n); }
  }
}

/* ───────────── 첨부 업로드 ───────────── */
/* 선택한 파일을 검사해 쓸 수 있는 것만 남긴다 (0바이트·50MB 초과·개수·합계 초과) */
function pickFiles(list, current, { max = MAX_ATTACH_FILES } = {}) {
  const out = [...current];
  const dropped = [];
  for (const f of list) {
    if (!f) continue;
    if (!f.size) { dropped.push(`${f.name} (빈 파일)`); continue; }
    if (tooBig(f)) { dropped.push(`${f.name} (50MB 초과)`); continue; }
    if (out.some(x => x.name === f.name && x.size === f.size)) { dropped.push(`${f.name} (이미 선택됨)`); continue; }
    if (out.length >= max) { dropped.push(`${f.name} (${max}개 초과)`); continue; }
    const total = out.reduce((n, x) => n + (Number(x.size) || 0), 0) + f.size;
    if (total > MAX_ATTACH_TOTAL) { dropped.push(`${f.name} (합계 120MB 초과)`); continue; }
    out.push(f);
  }
  if (dropped.length) toast(`제외: ${dropped.slice(0, 3).join(', ')}${dropped.length > 3 ? ' 외' : ''}`);
  return out;
}

/* 올리는 중 상태를 모달 안 한 줄로 보여 준다 (aria-live) */
function uploadReporter(elId, total) {
  const box = document.getElementById(elId);
  let done = 0;
  return (f, st, n, t) => {
    if (!box) return;
    if (st === 'done') done++;
    const pct = st === 'progress' ? ` ${Math.round((Number(n) / Math.max(Number(t) || 0, 1)) * 100)}%` : '';
    box.hidden = false;
    box.textContent = st === 'uploading' ? `올리는 중 ${Math.min(done + 1, total)}/${total} · ${f.name}`
      : st === 'progress' ? `올리는 중 ${Math.min(done + 1, total)}/${total} · ${f.name}${pct}`
        : st === 'failed' ? `올리지 못했습니다 · ${f.name}`
          : `올렸습니다 ${done}/${total}`;
  };
}
function clearStatus(elId) { const b = document.getElementById(elId); if (b) { b.hidden = true; b.textContent = ''; } }

function renderQuickFiles() {
  const box = $('#mFileList');
  if (!box) return;
  box.innerHTML = quickFiles.map(f => `
      <div class="file-item">
        <span class="file-ico" data-kind="${fileKind(f)}">${ICON_TEXT[fileKind(f)] || 'FILE'}</span>
        <span class="file-name">${esc(f.name)}</span>
        <span class="file-size">${esc(sizeText(f.size))}</span>
        <button class="file-x" data-qdrop="${esc(f.name)}" aria-label="${esc(f.name)} 빼기">✕</button>
      </div>`).join('');
  box.querySelectorAll('[data-qdrop]').forEach(b => b.onclick = () => {
    quickFiles = quickFiles.filter(f => f.name !== b.dataset.qdrop);
    renderQuickFiles();
  });
  const meta = $('#mFileCount');
  if (meta) meta.textContent = quickFiles.length ? `${quickFiles.length}개 선택됨` : '';
}

/* 파일들을 차례로 올린다. 하나가 실패해도 나머지는 계속. */
async function uploadBatch(files, onStatus) {
  const ok = [], failed = [];
  for (const f of files) {
    if (onStatus) onStatus(f, 'uploading', 0, f.size);
    try {
      const meta = await drive.uploadFile(f, {
        onProgress: (n, t) => onStatus && onStatus(f, 'progress', n, t)
      });
      ok.push(meta);
      if (onStatus) onStatus(f, 'done', f.size, f.size);
    } catch (e) {
      failed.push({ file: f, error: e });
      if (onStatus) onStatus(f, 'failed');
    }
  }
  return { ok, failed };
}

/* ───────────── 메모 수정 ───────────── */
function editDirty() {
  if (editTarget == null) return false;
  const it = items.find(i => i.id === editTarget);
  if (!it) return false;
  const now = JSON.stringify([$('#eTitle').value, $('#eSummary').value, $('#eBody').value, $('#eKeywords').value, editAttach.map(a => a.id)]);
  return now !== editSnapshot;
}
let editSnapshot = '';

function openEdit(id) {
  const it = items.find(i => i.id === id);
  if (!it) return toast('메모를 찾지 못했습니다');
  if (mode === 'sample') return toast('샘플에서는 수정할 수 없습니다 · Drive를 연결하거나 내보낸 파일을 가져오세요');
  editTarget = id;
  editAttach = [...(it.attachments || [])];
  editRemoved = [];
  editFiles = [];
  $('#eTitle').value = it.title || '';
  $('#eSummary').value = it.summary || '';
  $('#eBody').value = it.body || '';
  $('#eKeywords').value = (it.keywords || []).join(', ');
  renderEditFiles();
  clearStatus('eStatus');
  editSnapshot = JSON.stringify([$('#eTitle').value, $('#eSummary').value, $('#eBody').value, $('#eKeywords').value, editAttach.map(a => a.id)]);
  el.modal.hidden = false;
  setModalPane('edit');
  setTimeout(() => $('#eTitle').focus(), 40);
}

function renderEditFiles() {
  const box = $('#eAttachList');
  const rows = editAttach.map(a => `
      <div class="file-item" data-att="${esc(a.id)}">
        <span class="file-ico" data-kind="${fileKind(a)}">${ICON_TEXT[fileKind(a)] || 'FILE'}</span>
        <span class="file-name">${esc(a.name)}</span>
        <span class="file-size">${esc(sizeText(a.size))}</span>
        <button class="file-x" data-drop="${esc(a.id)}" aria-label="${esc(a.name)} 연결 해제" title="메모에서만 해제 · Drive 원본은 그대로">✕</button>
      </div>`).join('');
  const tries = editFiles.map(f => `
      <div class="file-item" data-try="1">
        <span class="file-ico" data-kind="${fileKind(f)}">${ICON_TEXT[fileKind(f)] || 'FILE'}</span>
        <span class="file-name">${esc(f.name)}</span>
        <span class="file-size">${esc(sizeText(f.size))} · 다시 시도</span>
        <button class="file-x" data-untry="${esc(f.name)}" aria-label="${esc(f.name)} 빼기">✕</button>
      </div>`).join('');
  box.innerHTML = rows + tries || '<span class="muted small">아직 첨부한 파일이 없습니다.</span>';
  box.querySelectorAll('[data-drop]').forEach(b => b.onclick = () => {
    const id = b.dataset.drop;
    editAttach = editAttach.filter(a => a.id !== id);
    editRemoved.push(id);
    renderEditFiles();
  });
  box.querySelectorAll('[data-untry]').forEach(b => b.onclick = () => {
    editFiles = editFiles.filter(f => f.name !== b.dataset.untry);
    renderEditFiles();
  });
  $('#eAttachMeta').textContent = editAttach.length ? `${editAttach.length}개` : '';
  const hint = $('#eDriveHint');
  if (!drive.connected) {
    hint.textContent = 'Drive를 연결하면 파일을 첨부할 수 있습니다. 지금 저장하면 글자만 이 브라우저에 저장됩니다.';
    hint.hidden = false;
  } else if (drive.scopeStale) {
    hint.textContent = '파일 첨부는 Drive 권한을 한 번 더 승인한 뒤에 됩니다.';
    hint.hidden = false;
  } else hint.hidden = true;
}

async function saveEdit() {
  const it = items.find(i => i.id === editTarget);
  if (!it || busy) return;
  const form = {
    title: $('#eTitle').value.trim(),
    summary: $('#eSummary').value.trim(),
    body: $('#eBody').value.trim(),
    keywords: $('#eKeywords').value.split(',').map(s => s.trim()).filter(Boolean)
  };
  if (!form.title && !form.body && !form.summary) return toast('제목이나 내용을 적어 주세요');

  let failed = [];
  let attach = [...editAttach];
  if (editFiles.length) {
    if (!drive.connected || drive.scopeStale) return toast('파일 첨부는 Drive 연결 후 가능합니다');
    busy = true; setEditBusy(true, '파일 올리는 중');
    const r = await uploadBatch(editFiles, uploadReporter('eStatus', editFiles.length));
    attach = [...attach, ...r.ok];
    failed = r.failed.map(x => x.file);
    busy = false;
    editAttach = attach;
    editFiles = failed;
    renderEditFiles();
    if (failed.length) {
      toast(`${failed.length}개 파일을 올리지 못했습니다 · 다시 시도해 주세요`);
      setEditBusy(false);
      return;
    }
    setEditBusy(false);
  }
  clearStatus('eStatus');

  const patch = diffPatch(it, form);
  const attChanged = JSON.stringify(attach.map(a => a.id)) !== JSON.stringify((it.attachments || []).map(a => a.id));
  if (!Object.keys(patch).length && !attChanged) { toast('바뀐 내용이 없습니다'); closeModal(); return; }

  const next = normalizeItem({ ...it, title: form.title, summary: form.summary, body: form.body }, it.source);
  next.keywords = cleanKeywords(form.keywords.length ? form.keywords : (it.keywords || []));
  if (!next.keywords.length) next.keywords = it.keywords || [];
  next.date = it.date; next.time = it.time;
  next.attachments = attach;
  next.edited = true;
  // 검토 상태·수동 성단은 normalizeItem 이 지우므로 보존한다
  next.reviewStatus = it.reviewStatus || '';
  if (it.manualCluster && it.cluster) {
    next.topics = it.topics; next.topicScores = it.topicScores; next.cluster = it.cluster; next.manualCluster = true;
  }

  const prev = memoRecord(memos, it.id);
  upsertMemo({
    ...(prev || {}),
    id: it.id,
    origin: prev ? prev.origin : (String(it.id).startsWith('memo-') ? 'quick' : 'bundle'),
    patch: { ...((prev && prev.patch) || {}), ...patch },
    attachments: attach,
    removedIds: [...new Set([...((prev && prev.removedIds) || []), ...editRemoved])],
    source: it.source,
    kind: it.kind,
    date: it.date,
    time: it.time,
    deleted: false,
    createdAt: (prev && prev.createdAt) || it.importedAt || new Date().toISOString(),
    updatedAt: stampAfter((prev && prev.updatedAt) || ''),
    ...(Object.keys(patch).length ? { patchUpdatedAt: stampAfter((prev && (prev.patchUpdatedAt || prev.updatedAt)) || '') } : {})
  });

  await store.put([next]);
  items = items.map(i => (i.id === it.id ? next : i));
  const saved = await persistMemos();
  closeModal({ force: true });
  // 제목·첨부만 고쳤고 성단이 그대로면 그래프를 다시 만들지 않고 그 별만 갱신한다
  const node = graph && graph.node(it.id);
  const light = node && node.cluster === next.cluster && !patch.body && !patch.summary && !patch.keywords;
  if (light) {
    node.data = next; node.label = next.title;
    renderAll();
    panelNode = node; openPanel(node);
  } else {
    rebuild({ openId: it.id });
  }
  toast(saved.pushed ? '수정해서 드라이브에 저장했습니다'
    : drive.connected && !drive.scopeStale ? '수정했습니다 · 드라이브 저장은 나중에 다시 시도합니다'
      : '수정했습니다 · 이 브라우저에 저장됨');
}

function setEditBusy(on, label) {
  $('#btnEditSave').disabled = on;
  $('#btnEditSave').textContent = on ? (label || '저장 중') : '저장';
}

/* ───────────── 패널 ───────────── */
function openPanel(node) {
  if (!node) return closePanel();
  if (node.hub) {
    const k = node.label;
    const rel = graph.neighbors(node.id).filter(n => !n.hub);
    el.panelBody.innerHTML = `
      <div class="p-src"><i style="background:${topicColor(k)}"></i>성단</div>
      <h2>${esc(k)}</h2>
      <div class="p-meta"><span>메모 ${rel.length}건 연결</span></div>
      <div class="p-sec"><h4>연결된 메모</h4><div class="p-rel">
        ${rel.map(n => `<button data-id="${esc(n.id)}">${esc(n.label)}<span>${esc(srcLabel(n.source))} · ${shortDate(n.data?.date)}</span></button>`).join('') || '<span class="muted small">연결이 없습니다.</span>'}
      </div></div>`;
  } else {
    const it = node.data || items.find(i => i.id === node.id) || {};
    const rel = graph.neighbors(node.id).filter(n => !n.hub);
    const st = reviewStatus(it);
    const meta = [fmtDateTime(it), it.duration ? dur(it.duration) : '', it.speakers ? `화자 ${it.speakers}` : '',
      it.decisions ? `결정 ${it.decisions}` : '', it.actions ? `액션 ${it.actions}` : '',
      st ? `검토 ${STATUS_LABEL[st] || st}` : '', it.manualCluster ? '성단 고정' : ''].filter(Boolean);
    el.panelBody.innerHTML = `
      <div class="p-src"><i style="background:${srcColor(it.source)}"></i>${esc(srcLabel(it.source))} · ${esc(it.kind || 'memo')}${it.edited ? ' · 수정됨' : ''}</div>
      <h2>${esc(it.title || '제목 없음')}</h2>
      <div class="p-meta">${meta.map(m => `<span>${esc(m)}</span>`).join('')}</div>
      ${it.summary ? `<p class="p-sum">${esc(it.summary)}</p>` : ''}
      ${(it.bullets || []).length ? `<ul class="p-bullets">${it.bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
      ${attachmentsHtml(it.attachments)}
      ${((it.topics || []).length || (it.keywords || []).length) ? `<div class="p-sec"><h4>주제</h4><div class="p-kw">
        ${(it.topics || []).map(t => `<button class="t" data-kw="${esc(t)}" style="border-color:${topicColor(t)}66">${esc(t)}</button>`).join('')}
        ${(it.keywords || []).map(k => `<button data-kw="${esc(k)}">${esc(k)}</button>`).join('')}</div></div>` : ''}
      <div class="p-sec"><h4>연결된 메모 ${rel.length}</h4><div class="p-rel">
        ${rel.slice(0, 8).map(n => `<button data-id="${esc(n.id)}">${esc(n.label)}<span>${esc(srcLabel(n.source))} · ${shortDate(n.data?.date)}</span></button>`).join('') || '<span class="muted small">아직 연결이 없습니다.</span>'}
      </div></div>
      <div class="p-foot">
        <button class="btn" data-act="edit">수정 · 파일 첨부</button>
        ${itemLink(it) && !fileLinkCount(it) ? '<button class="btn" data-act="open">원문 열기</button>' : ''}
        <button class="btn" data-act="focus">그래프에서 보기</button>
        ${it.body ? '<button class="btn" data-act="body">본문 보기</button>' : ''}
        <button class="btn danger" data-act="del">삭제</button>
      </div>`;
  }
  el.panelBody.querySelectorAll('[data-id]').forEach(b => b.onclick = () => focusItem(b.dataset.id));
  el.panelBody.querySelectorAll('[data-kw]').forEach(b => b.onclick = () => showHub(b.dataset.kw));
  bindAttachmentLinks(el.panelBody);
  const f = el.panelBody.querySelector('[data-act="focus"]');
  if (f) f.onclick = () => { go('graph'); graph.focus(node.id); };
  const bd = el.panelBody.querySelector('[data-act="body"]');
  if (bd) bd.onclick = () => alert(items.find(i => i.id === node.id)?.body || '');
  const del = el.panelBody.querySelector('[data-act="del"]');
  if (del) del.onclick = () => removeItem(node.id);
  const ed = el.panelBody.querySelector('[data-act="edit"]');
  if (ed) ed.onclick = () => openEdit(node.id);
  const op = el.panelBody.querySelector('[data-act="open"]');
  if (op) op.onclick = () => {
    const u = itemLink(items.find(i => i.id === node.id) || it);
    if (!u) return toast('열 수 있는 원문 링크가 없습니다');
    if (!navigator.onLine) return toast('오프라인에서는 원문을 열 수 없습니다');
    window.open(u, '_blank', 'noopener,noreferrer');
  };
  el.panel.hidden = false;
  el.panelScrim.hidden = window.innerWidth > 860;
  el.stage.classList.add('panel-open');
}
function closePanel(fromGraph = false) {
  el.panel.hidden = true; el.panelScrim.hidden = true; panelNode = null;
  el.stage.classList.remove('panel-open');
  if (!fromGraph) graph?.clear();
}

function openDetailFor(id) {
  const it = items.find(i => i.id === id);
  if (!it) return;
  let node = graph && graph.node(id);
  if (!node) node = { id, label: it.title || '제목 없음', hub: false, source: it.source, cluster: it.cluster, data: it };
  else node.data = it;
  panelNode = node;
  openPanel(node);
}

function focusItem(id) {
  go('graph');
  const n = graph.node(id);
  if (n) setTimeout(() => graph.focus(id), 40);
  else { openDetailFor(id); }
}
function showHub(k) {
  go('graph');
  if (graph.node('t:' + k)) { setTimeout(() => graph.focusCluster(k, 1.1), 30); return; }
  // 성단이 아닌 키워드는 검색으로 넘긴다
  dbFilter.q = k; syncSearchBox();
  onFilterChange();
  toast(`‘${k}’ 검색`);
}

async function removeItem(id) {
  if (!confirm('이 메모를 이 브라우저에서 삭제할까요?')) return;
  if (mode === 'sample') { toast('샘플에서는 삭제할 수 없습니다'); return; }
  await store.remove(id);
  items = items.filter(i => i.id !== id);
  const prev = memoRecord(memos, id);
  upsertMemo({
    ...(prev || {}),
    id,
    origin: prev ? prev.origin : (String(id).startsWith('memo-') ? 'quick' : 'bundle'),
    deleted: true,
    updatedAt: stampAfter((prev && prev.updatedAt) || '')
  });
  await persistMemos();
  closePanel(); rebuild();
  toast('삭제했습니다');
}

/* ───────────── 가져오기 / 메모 ───────────── */
async function addItems(newItems, { announce = true } = {}) {
  if (!newItems.length) return 0;
  const list = newItems.map(normalizeItem);
  if (mode === 'sample') { await store.clear(); mode = 'local'; items = []; }
  await store.put(list);
  const map = new Map(items.map(i => [i.id, i]));
  list.forEach(i => map.set(i.id, i));
  items = [...map.values()];
  pruneKeywords(items);
  closePanel(); build(); renderAll();
  if (announce) toast(`${list.length}건을 가져왔습니다 · 이 브라우저에만 저장됨`);
  return list.length;
}

async function handleFiles(files) {
  const all = [];
  for (const f of files) {
    try { all.push(...await parseFile(f)); }
    catch (e) { console.warn(f.name, e); toast(`${f.name} 파일을 읽지 못했습니다`); }
  }
  if (all.length) { await addItems(all); closeModal(); }
}

function openModal(pane = 'import') { el.modal.hidden = false; setModalPane(pane); }
function closeModal({ force = false } = {}) {
  if (!force && !el.modal.hidden && editTarget && editDirty()) {
    if (!confirm('저장하지 않은 변경이 있습니다. 닫을까요?')) return;
  }
  el.modal.hidden = true;
  if (editTarget) { editTarget = null; editFiles = []; editAttach = []; editRemoved = []; }
}
function setModalPane(pane) {
  $$('#modalTabs button').forEach(b => b.classList.toggle('on', b.dataset.m === pane));
  $$('.modal-pane').forEach(p => p.classList.toggle('on', p.id === 'pane-' + pane));
  el.modalTabs.hidden = pane === 'edit';
  el.modalTitle.textContent = pane === 'memo' ? '빠른 메모' : pane === 'edit' ? '메모 수정' : '가져오기';
}

function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ───────────── 이벤트 ───────────── */
function wire() {
  $$('.tab').forEach(t => t.onclick = () => go(t.dataset.view));

  // 살펴보기 / 골라 보기
  $$('#graphMode button').forEach(b => b.onclick = () => {
    labelMode = b.dataset.mode === 'pick' ? 'pick' : 'browse';
    $$('#graphMode button').forEach(x => {
      const on = x === b;
      x.classList.toggle('on', on);
      x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    graph?.setLabelMode(labelMode);
    if (labelMode === 'pick') toast('메모 이름까지 보여 줍니다');
  });

  // 태그 그룹: 성단별 / 태그별
  $$('#tagModeSeg button').forEach(b => b.onclick = () => {
    tagMode = b.dataset.tmode === 'tag' ? 'tag' : 'cluster';
    tagOpen.clear(); tagShow = {};
    renderTagsView();
  });
  // 태그 그룹 카드 이벤트 위임
  $('#tagGroups').addEventListener('click', e => {
    const tg = e.target.closest('[data-gtoggle]');
    if (tg) {
      const k = tg.dataset.gtoggle;
      if (tagOpen.has(k)) tagOpen.delete(k); else tagOpen.add(k);
      renderTagsView();
      return;
    }
    const gm = e.target.closest('[data-gmore]');
    if (gm) { const k = gm.dataset.gmore; tagShow[k] = (tagShow[k] || GROUP_PAGE) + GROUP_PAGE; renderTagsView(); return; }
    const gt = e.target.closest('[data-gtag]');
    if (gt) { dbFilter.tag = gt.dataset.gtag; onFilterChange(); return; }
    const row = e.target.closest('.db-row[data-id]');
    if (row) openDetailFor(row.dataset.id);
  });

  // 인박스 상태 칩 · 카드 이벤트 위임
  $('#inboxStatusChips').addEventListener('click', e => {
    const b = e.target.closest('[data-inbox]');
    if (!b) return;
    inboxStatus = b.dataset.inbox;
    inboxPage = 1; inboxEdit = null;
    renderInboxView();
  });
  $('#inboxList').addEventListener('click', onInboxClick);

  // HUD · 시트 · 모바일 배지
  $('#hudLeftToggle').onclick = () => toggleHud('left');
  $('#hudRightToggle').onclick = () => toggleHud('right');
  const bh = $('#badgeHealth'); if (bh) bh.onclick = () => openSheet('health');
  const bi = $('#badgeInbox'); if (bi) bi.onclick = () => openSheet('inbox');
  const sc = $('#sheetClose'); if (sc) sc.onclick = () => closeSheet();
  const ss = $('#sheetScrim'); if (ss) ss.onclick = () => closeSheet();
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-hact],[data-hsrc],[data-htopic],[data-hopen],[data-happrove]');
    if (!t) return;
    if (t.dataset.hact === 'open-inbox') { closeSheet(); go('inbox'); return; }
    if (t.dataset.hsrc) { closeSheet(); if (view !== 'graph') go('graph'); setSource(t.dataset.hsrc); return; }
    if (t.dataset.htopic) { closeSheet(); showHub(t.dataset.htopic); return; }
    if (t.dataset.hopen) { closeSheet(); openDetailFor(t.dataset.hopen); return; }
    if (t.dataset.happrove) { closeSheet(); setReview(t.dataset.happrove, 'approved'); return; }
  });

  // 범례 팝오버
  el.legendBtn.onclick = () => {
    el.legend.hidden = !el.legend.hidden;
    el.legendBtn.setAttribute('aria-expanded', String(!el.legend.hidden));
  };
  document.addEventListener('pointerdown', e => {
    if (el.legend.hidden) return;
    if (el.legend.contains(e.target) || el.legendBtn.contains(e.target)) return;
    el.legend.hidden = true;
  });

  // 모으면 검색은 동그란 버튼으로
  el.searchBtn.onclick = () => {
    const open = el.stage.classList.toggle('search-open');
    if (open) setTimeout(() => el.q.focus(), 30);
  };
  $('#btnImport').onclick = () => openModal('import');
  $('#btnImport2').onclick = () => openModal('import');
  el.driveBtn.onclick = onDriveClick;
  el.driveSync.onclick = onDriveClick;
  el.driveOff.onclick = disconnectDrive;
  // 다른 탭/앱에 다녀오면 5분 이상 지난 경우에만 조용히 다시 확인
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!drive.connected || driveSyncing) return;
    if (Date.now() - drive.lastSyncAt < AUTO_SYNC_MS) return;
    syncDrive({ silent: true });
  });
  $('#btnMemo').onclick = () => {
    quickFiles = []; renderQuickFiles(); clearStatus('mStatus');
    openModal('memo');
    setTimeout(() => $('#mTitle').focus(), 40);
  };
  $('#panelClose').onclick = () => closePanel();
  el.panelScrim.onclick = () => closePanel();
  $('#modalClose').onclick = () => closeModal();
  el.modal.onclick = e => { if (e.target === el.modal) closeModal(); };
  $('#btnEditSave').onclick = () => saveEdit();
  $('#btnEditCancel').onclick = () => closeModal();
  $('#mFiles').onchange = e => {
    quickFiles = pickFiles([...e.target.files], quickFiles);
    renderQuickFiles();
    e.target.value = '';
  };
  $('#eFiles').onchange = e => {
    editFiles = pickFiles([...e.target.files], editFiles);
    renderEditFiles();
    e.target.value = '';
  };
  $$('#modalTabs button').forEach(b => b.onclick = () => setModalPane(b.dataset.m));

  $('#file').onchange = e => handleFiles([...e.target.files]);
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => handleFiles([...(e.dataTransfer?.files || [])]));
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => {
    if (el.modal.hidden && e.dataTransfer?.files?.length) { e.preventDefault(); handleFiles([...e.dataTransfer.files]); }
  });

  $('#btnPaste').onclick = async () => {
    const t = $('#pasteText').value.trim();
    if (!t) return toast('붙여넣을 내용이 없습니다');
    const name = $('#pasteName').value.trim() || '붙여넣은 메모.txt';
    await addItems(parseText(t, name));
    $('#pasteText').value = ''; $('#pasteName').value = '';
    closeModal();
  };

  $('#btnSaveMemo').onclick = async () => {
    if (busy) return;
    const title = $('#mTitle').value.trim();
    const body = $('#mBody').value.trim();
    const tags = $('#mTags').value.split(',').map(s => s.trim()).filter(Boolean);
    if (!title && !body) return toast('제목이나 내용을 적어 주세요');

    let atts = [];
    if (quickFiles.length) {
      if (!drive.connected || drive.scopeStale) {
        if (!confirm(`Drive가 연결되어 있지 않습니다.\n선택한 파일 ${quickFiles.length}개는 첨부하지 않고 글자만 저장할까요?`)) return;
        quickFiles = [];
        renderQuickFiles();
      } else {
        busy = true;
        const btn = $('#btnSaveMemo'); btn.disabled = true; btn.textContent = '올리는 중';
        const r = await uploadBatch(quickFiles, uploadReporter('mStatus', quickFiles.length));
        busy = false; btn.disabled = false; btn.textContent = '저장';
        atts = r.ok;
        if (r.failed.length) {
          quickFiles = r.failed.map(x => x.file);
          renderQuickFiles();
          toast(`${r.failed.length}개 파일을 올리지 못했습니다 · 다시 시도해 주세요`);
          return;
        }
        quickFiles = [];
      }
    }
    clearStatus('mStatus');

    const now = new Date();
    const id = 'memo-' + now.getTime().toString(36);
    const keywords = [...new Set([...tags, ...extractKeywords(body)])].slice(0, 8);
    const it = normalizeItem({
      id, source: 'memo', kind: 'memo',
      title: title || body.slice(0, 40),
      summary: body.slice(0, 400), body,
      date: now.toISOString().slice(0, 10),
      time: now.toTimeString().slice(0, 5),
      keywords
    }, 'memo');
    it.keywords = keywords;
    it.attachments = atts;
    it.edited = true;

    if (mode === 'sample') { await store.clear(); mode = 'local'; items = []; }
    await store.put([it]);
    const map = new Map(items.map(i => [i.id, i]));
    map.set(it.id, it);
    items = [...map.values()];
    pruneKeywords(items);
    upsertMemo({
      id, origin: 'quick',
      patch: { title: it.title, summary: it.summary, body, keywords },
      attachments: atts, removedIds: [],
      source: 'memo', kind: 'memo', date: it.date, time: it.time,
      deleted: false, createdAt: now.toISOString(), updatedAt: stampAfter(''), patchUpdatedAt: now.toISOString()
    });
    const saved = await persistMemos();
    $('#mTitle').value = ''; $('#mBody').value = ''; $('#mTags').value = '';
    renderQuickFiles();
    closeModal({ force: true });
    rebuild({ openId: it.id });
    setTimeout(() => graph?.focus(it.id, 1.4), 80);
    toast(saved.pushed
      ? (atts.length ? `첨부 ${atts.length}개와 함께 드라이브에 저장했습니다` : '메모를 드라이브에 저장했습니다')
      : (drive.connected && !drive.scopeStale ? '저장했습니다 · 드라이브 저장은 나중에 다시 시도합니다' : '이 브라우저에 저장했습니다'));
  };

  $('#btnExport').onclick = () => {
    if (!items.length) return toast('내보낼 데이터가 없습니다');
    download(`second-brain-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), health: health || undefined, items }, null, 1));
    toast('JSON으로 내보냈습니다');
  };

  $('#btnReset').onclick = async () => {
    if (!confirm('이 브라우저에 저장된 메모를 모두 지울까요? 되돌릴 수 없습니다.')) return;
    await store.clear();
    mode = 'sample';
    try {
      const data = await (await fetch('data/sample.json', { cache: 'no-store' })).json();
      items = data.items.map(it => normalizeItem(it, it.source));
    } catch { items = []; }
    closePanel(); build(); renderAll(); toast('초기화했습니다');
  };

  el.q.oninput = () => {
    dbFilter.q = el.q.value;
    if (el.qClear) el.qClear.hidden = !dbFilter.q;
    syncFilterBarMaybe();
    applyFilter();
    renderActiveView();
    if (dbFilter.q.trim().length >= 2) {
      const hits = filterItems(items, { ...dbFilter, review: 'all' });
      if (hits.length === 1) graph?.focus(hits[0].id, 1.3);
    }
  };
  el.qClear.onclick = () => { el.q.value = ''; dbFilter.q = ''; el.qClear.hidden = true; syncFilterBarMaybe(); applyFilter(); renderActiveView(); };

  $('#zIn').onclick = () => graph?.zoomBy(1.25);
  $('#zOut').onclick = () => graph?.zoomBy(0.8);
  $('#zFit').onclick = () => graph?.fit();

  // 자동 회전 켜기/끄기
  const spinBtn = $('#zSpin');
  if (spinBtn) spinBtn.onclick = () => {
    const v = !graph?.auto;
    graph?.setAuto(v);
    spinBtn.classList.toggle('on', v);
    spinBtn.setAttribute('aria-pressed', String(v));
  };

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (!$('#sheet')?.hidden) closeSheet();
      else if (!el.modal.hidden) closeModal();
      else if (!el.panel.hidden) closePanel();
      else if (dbFilter.q) { el.q.value = ''; dbFilter.q = ''; el.qClear.hidden = true; onFilterChange(); }
    }
  });

  // 창 폭이 바뀌면 패널 스크림 상태 정리 + HUD 여백 재계산
  let rzT = 0;
  window.addEventListener('resize', () => {
    if (!el.panel.hidden) el.panelScrim.hidden = window.innerWidth > 860;
    clearTimeout(rzT);
    rzT = setTimeout(() => { applyGraphInsetsOnly(); if (graph && view === 'graph' && graph.fitted) graph.fit(52); }, 180);
  });
}

function syncFilterBarMaybe() {
  const sig = filterSignature();
  if (sig === filterSigCache) {
    ['#listFilters', '#tagFilters', '#inboxFilters'].forEach(sel => { const r = $(sel); if (r) syncFilterBar(r); });
  } else renderFilterBars();
}

function go(v) {
  const known = ['graph', 'list', 'tags', 'inbox', 'timeline', 'explore'];
  view = known.includes(v) ? v : 'graph';
  $$('.tab').forEach(t => {
    const on = t.dataset.view === view;
    t.classList.toggle('on', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $$('.view').forEach(x => x.classList.toggle('on', x.id === 'view-' + view));
  if (view === 'explore') renderDrive();
  if (view === 'graph') setTimeout(() => { graph?.reheat(0.1); }, 60);
  if (view === 'list' || view === 'tags' || view === 'inbox') {
    renderSavedViews(); renderFilterBars(); renderActiveView();
  }
  if (sheetKind) closeSheet();
}

/* ───────────── 도우미 ───────────── */
function byDate(a, b) { return ((a.date || '') + (a.time || '')).localeCompare((b.date || '') + (b.time || '')); }
function fmtDateTime(it) {
  if (!it.date) return '날짜 없음';
  return it.date.replace(/-/g, '.') + (it.time ? ' ' + it.time : '');
}
function shortDate(d) { return d ? d.slice(2).replace(/-/g, '.') : '날짜 없음'; }
function dur(s) {
  const m = Math.floor(s / 60), sec = s % 60;
  return m ? `${m}분${sec ? ' ' + sec + '초' : ''}` : `${sec}초`;
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let toastT = 0;
function toast(msg) {
  el.toast.textContent = msg; el.toast.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { el.toast.hidden = true; }, 2600);
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

boot();
