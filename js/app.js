import { buildGraph, createGraph } from './graph.js';
import { SOURCES, srcLabel, srcColor, normalizeItem, parseFile, parseText, extractKeywords, stats } from './data.js';
import { store } from './store.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

let items = [];
let mode = 'sample';           // sample | local
let graph = null;
let filterSource = 'all';
let query = '';
let panelNode = null;

const el = {
  canvas: $('#graph'), legend: $('#legend'), metrics: $('#metrics'), chips: $('#chips'),
  q: $('#q'), qClear: $('#qClear'), strip: $('#strip'), panel: $('#panel'), panelBody: $('#panelBody'),
  panelScrim: $('#panelScrim'), modal: $('#modal'), toast: $('#toast'),
  timeline: $('#timelineList'), timelineMeta: $('#timelineMeta'),
  exploreList: $('#exploreList'), topicCloud: $('#topicCloud'), allCount: $('#allCount'),
  dataChip: $('#dataChip'), storeInfo: $('#storeInfo')
};

/* ───────────── 데이터 ───────────── */
async function boot() {
  await store.ready();
  const saved = await store.all();
  if (saved.length) { items = saved; mode = 'local'; }
  else {
    try {
      const res = await fetch('data/sample.json', { cache: 'no-store' });
      const data = await res.json();
      items = data.items.map(it => normalizeItem(it, it.source));
      mode = 'sample';
    } catch { items = []; mode = 'local'; }
  }
  build();
  wire();
  renderAll();
  const layout = await store.getMeta('layout');
  if (layout && graph) graph.restore(layout);
  setTimeout(() => $('#hint')?.classList.add('gone'), 6500);
  // 시뮬레이션이 자리를 잡으면 화면에 꽉 차게
  setTimeout(() => { graph?.fit(96); }, 260);
}

function build() {
  if (graph) { graph.destroy(); graph = null; }
  const g = buildGraph(items);
  graph = createGraph(el.canvas, g, { colorOf: n => (n.hub ? '#8b93a1' : srcColor(n.source)) });
  graph.on('select', node => {
    panelNode = node;
    if (node) openPanel(node);
    else if (!el.panel.hidden) closePanel(true);
  });
  graph.on('moved', debounce(saveLayout, 500));
  graph.settle(items.length > 220 ? 160 : 280);
  window.__sb = { graph, get items() { return items; }, get mode() { return mode; } };
}

const saveLayout = () => { if (graph) store.setMeta('layout', graph.positions()); };

/* ───────────── 렌더 ───────────── */
function renderAll() {
  renderLegend(); renderChips(); renderMetrics();
  renderStrip(); renderTimeline(); renderExplore();
  el.dataChip.textContent = mode === 'sample' ? '샘플' : '내 데이터';
  el.dataChip.classList.toggle('live', mode === 'local');
  el.storeInfo.textContent = mode === 'sample'
    ? '지금은 익명 샘플입니다. 가져오면 내 데이터로 바뀝니다.'
    : `이 브라우저에 ${items.length}건 저장됨 · 서버 전송 없음`;
  applyFilter();
}

function counts() {
  const m = new Map();
  items.forEach(i => m.set(i.source, (m.get(i.source) || 0) + 1));
  return m;
}

function renderLegend() {
  const c = counts();
  const rows = Object.keys(SOURCES).filter(s => c.get(s))
    .sort((a, b) => c.get(b) - c.get(a))
    .map(s => `<button class="legend-row" data-src="${s}" aria-pressed="${filterSource === s}">
        <i style="background:${srcColor(s)}"></i><span>${srcLabel(s)}</span><b>${c.get(s)}</b></button>`).join('');
  el.legend.innerHTML = `<h4>소스</h4>${rows || '<div class="legend-foot">데이터 없음</div>'}
    <div class="legend-foot">누르면 연결이 열립니다</div>`;
  el.legend.querySelectorAll('[data-src]').forEach(b => b.onclick = () => setSource(b.dataset.src));
}

function renderChips() {
  const c = counts();
  const defs = [['all', '전체', items.length], ...Object.keys(SOURCES).filter(s => c.get(s)).map(s => [s, srcLabel(s), c.get(s)])];
  el.chips.innerHTML = defs.map(([k, label, n]) =>
    `<button class="fchip ${filterSource === k ? 'on' : ''}" data-src="${k}">${label} ${n}</button>`).join('');
  el.chips.querySelectorAll('[data-src]').forEach(b => b.onclick = () => setSource(b.dataset.src));
}

function renderMetrics() {
  const st = stats(items);
  const links = graph?.linkCount ?? 0;
  el.metrics.innerHTML = `
    <div class="metric"><b>${st.items}</b><span>메모</span></div>
    <div class="metric"><b>${links}</b><span>연결</span></div>
    <div class="metric"><b>${st.topics}</b><span>주제</span></div>
    <div class="metric"><b>${st.sources}</b><span>소스</span></div>`;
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
  const df = new Map();
  items.forEach(i => (i.keywords || []).forEach(k => df.set(k, (df.get(k) || 0) + 1)));
  const topics = [...df.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 30);
  $('#topicCount').textContent = `${df.size}개`;
  el.topicCloud.innerHTML = topics.map(([k, n]) =>
    `<button class="topic" data-kw="${esc(k)}">${esc(k)}<b>${n}</b></button>`).join('') || '<span class="muted small">아직 주제가 없습니다.</span>';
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

/* ───────────── 필터 ───────────── */
function setSource(s) {
  filterSource = (filterSource === s && s !== 'all') ? 'all' : s;
  renderChips(); renderLegend();
  applyFilter();
}

function applyFilter() {
  const q = query.trim().toLowerCase();
  const none = filterSource === 'all' && !q;
  if (none) { graph?.setMatch(null); return; }
  const ids = new Set();
  items.forEach(it => {
    if (filterSource !== 'all' && it.source !== filterSource) return;
    if (q && !hay(it).includes(q)) return;
    ids.add(it.id);
  });
  // 매칭된 메모에 연결된 허브도 함께 살린다
  ids.forEach(id => graph.neighbors(id).forEach(n => { if (n.hub) ids.add(n.id); }));
  graph?.setMatch([...ids]);
}

const hay = it => [it.title, it.summary, (it.keywords || []).join(' '), it.path].join(' ').toLowerCase();

/* ───────────── 패널 ───────────── */
function openPanel(node) {
  if (!node) return closePanel();
  if (node.hub) {
    const k = node.label;
    const rel = graph.neighbors(node.id).filter(n => !n.hub);
    el.panelBody.innerHTML = `
      <div class="p-src"><i style="background:#8b93a1"></i>주제</div>
      <h2>#${esc(k)}</h2>
      <div class="p-meta"><span>메모 ${rel.length}건 연결</span></div>
      <div class="p-sec"><h4>연결된 메모</h4><div class="p-rel">
        ${rel.map(n => `<button data-id="${esc(n.id)}">${esc(n.label)}<span>${esc(srcLabel(n.source))} · ${shortDate(n.data?.date)}</span></button>`).join('') || '<span class="muted small">연결이 없습니다.</span>'}
      </div></div>`;
  } else {
    const it = node.data || items.find(i => i.id === node.id) || {};
    const rel = graph.neighbors(node.id).filter(n => !n.hub);
    const meta = [fmtDateTime(it), it.duration ? dur(it.duration) : '', it.speakers ? `화자 ${it.speakers}` : '',
      it.decisions ? `결정 ${it.decisions}` : '', it.actions ? `액션 ${it.actions}` : ''].filter(Boolean);
    el.panelBody.innerHTML = `
      <div class="p-src"><i style="background:${srcColor(it.source)}"></i>${esc(srcLabel(it.source))} · ${esc(it.kind || 'memo')}</div>
      <h2>${esc(it.title || '제목 없음')}</h2>
      <div class="p-meta">${meta.map(m => `<span>${esc(m)}</span>`).join('')}</div>
      ${it.summary ? `<p class="p-sum">${esc(it.summary)}</p>` : ''}
      ${(it.bullets || []).length ? `<ul class="p-bullets">${it.bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
      ${(it.keywords || []).length ? `<div class="p-sec"><h4>주제</h4><div class="p-kw">${it.keywords.map(k => `<button data-kw="${esc(k)}">${esc(k)}</button>`).join('')}</div></div>` : ''}
      <div class="p-sec"><h4>연결된 메모 ${rel.length}</h4><div class="p-rel">
        ${rel.slice(0, 8).map(n => `<button data-id="${esc(n.id)}">${esc(n.label)}<span>${esc(srcLabel(n.source))} · ${shortDate(n.data?.date)}</span></button>`).join('') || '<span class="muted small">아직 연결이 없습니다.</span>'}
      </div></div>
      <div class="p-foot">
        <button class="btn" data-act="focus">그래프에서 보기</button>
        ${it.body ? '<button class="btn" data-act="body">본문 보기</button>' : ''}
        <button class="btn danger" data-act="del">삭제</button>
      </div>`;
  }
  el.panelBody.querySelectorAll('[data-id]').forEach(b => b.onclick = () => focusItem(b.dataset.id));
  el.panelBody.querySelectorAll('[data-kw]').forEach(b => b.onclick = () => showHub(b.dataset.kw));
  const f = el.panelBody.querySelector('[data-act="focus"]');
  if (f) f.onclick = () => { go('graph'); graph.focus(node.id); };
  const bd = el.panelBody.querySelector('[data-act="body"]');
  if (bd) bd.onclick = () => alert(items.find(i => i.id === node.id)?.body || '');
  const del = el.panelBody.querySelector('[data-act="del"]');
  if (del) del.onclick = () => removeItem(node.id);
  el.panel.hidden = false;
  el.panelScrim.hidden = window.innerWidth > 860;
}
function closePanel(fromGraph = false) {
  el.panel.hidden = true; el.panelScrim.hidden = true; panelNode = null;
  if (!fromGraph) graph?.clear();
}

function focusItem(id) {
  go('graph');
  const n = graph.node(id);
  if (n) setTimeout(() => graph.focus(id), 40);
}
function showHub(k) {
  go('graph');
  const n = graph.node('k:' + k);
  if (n) graph.focus(n.id, 1.2); else toast('이 주제는 아직 그래프에 없습니다');
}

async function removeItem(id) {
  if (!confirm('이 메모를 이 브라우저에서 삭제할까요?')) return;
  if (mode === 'sample') { toast('샘플에서는 삭제할 수 없습니다'); return; }
  await store.remove(id);
  items = items.filter(i => i.id !== id);
  closePanel(); build(); renderAll();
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
function closeModal() { el.modal.hidden = true; }
function setModalPane(pane) {
  $$('#modalTabs button').forEach(b => b.classList.toggle('on', b.dataset.m === pane));
  $$('.modal-pane').forEach(p => p.classList.toggle('on', p.id === 'pane-' + pane));
  $('#modalTitle').textContent = pane === 'memo' ? '빠른 메모' : '가져오기';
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
  $('#btnImport').onclick = () => openModal('import');
  $('#btnImport2').onclick = () => openModal('import');
  $('#btnMemo').onclick = () => openModal('memo');
  $('#panelClose').onclick = closePanel;
  el.panelScrim.onclick = closePanel;
  $('#modalClose').onclick = closeModal;
  el.modal.onclick = e => { if (e.target === el.modal) closeModal(); };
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
    const title = $('#mTitle').value.trim();
    const body = $('#mBody').value.trim();
    const tags = $('#mTags').value.split(',').map(s => s.trim()).filter(Boolean);
    if (!title && !body) return toast('제목이나 내용을 적어 주세요');
    const now = new Date();
    const it = normalizeItem({
      id: 'memo-' + now.getTime().toString(36),
      source: 'memo', kind: 'memo',
      title: title || body.slice(0, 40),
      summary: body.slice(0, 400), body,
      date: now.toISOString().slice(0, 10),
      time: now.toTimeString().slice(0, 5),
      keywords: [...new Set([...tags, ...extractKeywords(body)])].slice(0, 8)
    }, 'memo');
    await addItems([it]);
    $('#mTitle').value = ''; $('#mBody').value = ''; $('#mTags').value = '';
    closeModal();
    graph?.focus(it.id, 1.4);
  };

  $('#btnExport').onclick = () => {
    if (!items.length) return toast('내보낼 데이터가 없습니다');
    download(`second-brain-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), items }, null, 1));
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
    query = el.q.value;
    el.qClear.hidden = !query;
    applyFilter();
    if (query.trim().length >= 2) {
      const hits = items.filter(it => hay(it).includes(query.trim().toLowerCase()));
      if (hits.length === 1) graph?.focus(hits[0].id, 1.3);
    }
  };
  el.qClear.onclick = () => { el.q.value = ''; query = ''; el.qClear.hidden = true; applyFilter(); };

  $('#zIn').onclick = () => graph?.zoomBy(1.25);
  $('#zOut').onclick = () => graph?.zoomBy(0.8);
  $('#zFit').onclick = () => graph?.fit();

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (!el.modal.hidden) closeModal();
      else if (!el.panel.hidden) closePanel();
      else if (query) { el.q.value = ''; query = ''; el.qClear.hidden = true; applyFilter(); }
    }
  });

  // 창 폭이 바뀌면 패널 스크림 상태 정리
  window.addEventListener('resize', () => {
    if (!el.panel.hidden) el.panelScrim.hidden = window.innerWidth > 860;
  });
}

function go(view) {
  $$('.tab').forEach(t => {
    const on = t.dataset.view === view;
    t.classList.toggle('on', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $$('.view').forEach(v => v.classList.toggle('on', v.id === 'view-' + view));
  if (view === 'graph') setTimeout(() => { graph?.reheat(0.1); }, 60);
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
