/* dbview.js — 태그·속성 DB 뷰(리스트·태그 그룹·검토 인박스)의 순수 로직
   필터·정렬·저장된 뷰·그룹핑·검토 상태를 화면(DOM) 없이 계산한다 → node 단위 테스트 가능. */

import { FALLBACK_TOPIC, srcLabel, normalizeItem } from './data.js?v=10';
import { cleanKeywords } from './memos.js?v=10';

export const SAVED_VIEWS_KEY = 'sb.savedViews.v1';
export const HUD_KEY = 'sb.hud.v1';
export const MAX_SAVED_VIEWS = 12;
export const LIST_PAGE = 50;
export const INBOX_PAGE = 30;
export const GROUP_PAGE = 12;

export const DEFAULT_FILTER = Object.freeze({ q: '', source: 'all', cluster: 'all', tag: 'all', review: 'all' });

export const SORTS = [
  { key: 'new',   label: '최신순' },
  { key: 'old',   label: '오래된순' },
  { key: 'title', label: '제목순' },
  { key: 'source', label: '소스별' },
  { key: 'cluster', label: '성단별' }
];

export const REVIEW_FILTERS = [
  { key: 'all',          label: '검토 전체' },
  { key: 'inbox',        label: '검토 필요(인박스)' },
  { key: 'unclassified', label: '미분류' },
  { key: 'pending',      label: '검토 대기(pending)' },
  { key: 'hold',         label: '보류' },
  { key: 'approved',     label: '승인됨' }
];

export const STATUS_LABEL = { approved: '승인', hold: '보류', pending: '대기', unclassified: '미분류', '': '분류됨' };
export const REASON_LABEL = { pending: '검토 대기', hold: '보류', unclassified: '미분류', '': '' };

/* ── 검토 상태 ── */
export function reviewStatus(it) {
  const s = (it && it.reviewStatus) || '';
  return (s === 'approved' || s === 'hold' || s === 'pending') ? s : '';
}
export function isUnclassified(it) {
  if (!it) return false;
  const first = (it.topics || [])[0];
  const noTopic = !first || first === FALLBACK_TOPIC.label || it.cluster === FALLBACK_TOPIC.label;
  const noKw = !(it.keywords || []).length;
  return noTopic || noKw;
}
/* 건강 점수·인박스와 같은 기준: 사람이 승인한 항목은 '미분류'에서 빠진다 */
export function isOpenUnclassified(it) {
  return isUnclassified(it) && reviewStatus(it) !== 'approved';
}
/* 인박스에 왜 있는지 — 승인된 항목은 빈 문자열 */
export function inboxReason(it) {
  const s = reviewStatus(it);
  if (s === 'approved') return '';
  if (s === 'hold') return 'hold';
  if (s === 'pending') return 'pending';
  if (isUnclassified(it)) return 'unclassified';
  return '';
}
export const isInbox = it => !!inboxReason(it);

/* 사람이 승인/보류한 뒤의 목록 상태 */
export function withReviewStatus(it, status) {
  return { ...it, reviewStatus: status };
}

/* 태그·성단 수정 결과를 목록 항목에 반영한다.
   cluster: '' 이면 자동 분류(텍스트에서 다시 계산), 아니면 성단 고정.
   keywords: [] 이면 기존 키워드 유지. */
export function applyReviewEdit(it, { cluster = '', keywords = null } = {}) {
  // keywords: 배열이면 그대로 덮고(빈 배열 = 태그 모두 지움), null/undefined 면 기존 키워드 유지
  const kw = Array.isArray(keywords) ? cleanKeywords(keywords) : cleanKeywords(it.keywords || []);
  const base = Array.isArray(keywords) ? { ...it, keywords: kw } : { ...it };
  let next;
  if (cluster) {
    const rest = (base.topicScores || []).filter(t => t.label !== cluster);
    next = {
      ...base,
      topics: [cluster, ...(base.topics || []).filter(t => t !== cluster)].slice(0, 3),
      topicScores: [{ label: cluster, score: 9999 }, ...rest].slice(0, 3),
      cluster,
      manualCluster: true
    };
  } else {
    // 자동 분류로 되돌리기: 지금 글에서 주제를 다시 뽑는다
    const re = normalizeItem({ ...base, keywords: kw }, base.source || 'memo');
    next = {
      ...base,
      topics: re.topics,
      topicScores: re.topicScores,
      cluster: re.cluster,
      manualCluster: false
    };
  }
  next.reviewStatus = 'approved';
  return next;
}

/* ── 필터 ── */
export function haystack(it) {
  return [
    it.title, it.summary, it.body, it.cluster,
    (it.keywords || []).join(' '),
    (it.topics || []).join(' '),
    it.path, it.link,
    srcLabel(it.source),
    (it.attachments || []).map(a => a.name || '').join(' ')
  ].join(' ').toLowerCase();
}

export function filterItems(items, f = DEFAULT_FILTER) {
  const q = String(f.q || '').trim().toLowerCase();
  const out = [];
  for (const it of items || []) {
    if (f.source && f.source !== 'all' && it.source !== f.source) continue;
    if (f.cluster && f.cluster !== 'all') {
      if ((it.topics || [])[0] !== f.cluster && it.cluster !== f.cluster) continue;
    }
    if (f.tag && f.tag !== 'all' && !(it.keywords || []).includes(f.tag)) continue;
    if (f.review && f.review !== 'all') {
      const rv = f.review;
      if (rv === 'inbox') { if (!inboxReason(it)) continue; }
      else if (rv === 'approved') { if (reviewStatus(it) !== 'approved') continue; }
      else if (rv === 'hold') { if (inboxReason(it) !== 'hold') continue; }
      else if (rv === 'pending') { if (inboxReason(it) !== 'pending') continue; }
      else if (rv === 'unclassified') { if (!isOpenUnclassified(it)) continue; }
    }
    if (q && !haystack(it).includes(q)) continue;
    out.push(it);
  }
  return out;
}

/* ── 정렬 ── */
const normTitle = s => String(s ?? '').trim().toLowerCase();
export function sortItems(items, sort = 'new') {
  const arr = [...(items || [])];
  const dt = it => `${it.date || ''} ${it.time || ''}`;
  if (sort === 'old') return arr.sort((a, b) => dt(a).localeCompare(dt(b)));
  if (sort === 'title') return arr.sort((a, b) => normTitle(a.title).localeCompare(normTitle(b.title), 'ko'));
  if (sort === 'source') return arr.sort((a, b) => String(a.source).localeCompare(String(b.source)) || dt(b).localeCompare(dt(a)));
  if (sort === 'cluster') return arr.sort((a, b) => String(a.cluster || '').localeCompare(String(b.cluster || ''), 'ko') || dt(b).localeCompare(dt(a)));
  return arr.sort((a, b) => dt(b).localeCompare(dt(a)));
}

/* ── 선택지(소스·성단·태그) ── */
export function countBy(items, fn) {
  const m = new Map();
  (items || []).forEach(it => { const k = fn(it); if (k != null && k !== '') m.set(k, (m.get(k) || 0) + 1); });
  return m;
}
export function clusterOptions(items) {
  return [...countBy(items, it => it.cluster || FALLBACK_TOPIC.label).entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
export function tagOptions(items, limit = 80) {
  const m = new Map();
  (items || []).forEach(it => (it.keywords || []).forEach(k => m.set(k, (m.get(k) || 0) + 1)));
  return [...m.entries()].map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, limit);
}
export function topTagsIn(items, limit = 8) {
  const m = new Map();
  (items || []).forEach(it => (it.keywords || []).forEach(k => m.set(k, (m.get(k) || 0) + 1)));
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([tag]) => tag);
}

/* 태그 그룹: 성단별 묶음 (건수 많은 순) */
export function groupByCluster(items) {
  const m = new Map();
  (items || []).forEach(it => {
    const c = it.cluster || FALLBACK_TOPIC.label;
    if (!m.has(c)) m.set(c, []);
    m.get(c).push(it);
  });
  return [...m.entries()].map(([label, list]) => ({ key: 'c:' + label, label, items: list }))
    .sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label));
}
/* 태그 그룹: 키워드별 묶음 (상위 limit개 태그) */
export function groupByTag(items, limit = 30) {
  const m = new Map();
  (items || []).forEach(it => (it.keywords || []).forEach(k => {
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(it);
  }));
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, limit).map(([tag, list]) => ({ key: 't:' + tag, label: tag, items: list }));
}

/* 인박스 큐 — 대기 → 보류 → 미분류 순, 같은 이유면 최신순 */
export function inboxQueue(items) {
  const rank = { pending: 0, hold: 1, unclassified: 2 };
  return (items || []).map(it => ({ it, reason: inboxReason(it) })).filter(x => x.reason)
    .sort((a, b) => (rank[a.reason] - rank[b.reason])
      || `${b.it.date || ''} ${b.it.time || ''}`.localeCompare(`${a.it.date || ''} ${a.it.time || ''}`));
}
export function inboxCounts(items) {
  const c = { inbox: 0, unclassified: 0, pending: 0, hold: 0, approved: 0 };
  (items || []).forEach(it => {
    const r = inboxReason(it);
    if (r) { c.inbox += 1; c[r] += 1; }
    if (reviewStatus(it) === 'approved') c.approved += 1;
  });
  return c;
}

/* ── 저장된 뷰 (localStorage) ── */
export function sanitizeFilter(f) {
  const o = { ...DEFAULT_FILTER };
  if (!f || typeof f !== 'object') return o;
  o.q = String(f.q || '').slice(0, 120);
  o.source = String(f.source || 'all');
  o.cluster = String(f.cluster || 'all');
  o.tag = String(f.tag || 'all');
  o.review = REVIEW_FILTERS.some(x => x.key === f.review) ? f.review : 'all';
  return o;
}
export function loadSavedViews(storage) {
  try {
    const raw = JSON.parse((storage && storage.getItem(SAVED_VIEWS_KEY)) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(v => v && v.id && v.name).slice(0, MAX_SAVED_VIEWS).map(v => ({
      id: String(v.id), name: String(v.name).slice(0, 40),
      view: (v.view === 'tags' || v.view === 'inbox' || v.view === 'list') ? v.view : 'list',
      sort: SORTS.some(s => s.key === v.sort) ? v.sort : 'new',
      filter: sanitizeFilter(v.filter),
      createdAt: String(v.createdAt || '')
    }));
  } catch { return []; }
}
export function saveViews(storage, views) {
  try { storage.setItem(SAVED_VIEWS_KEY, JSON.stringify(views.slice(0, MAX_SAVED_VIEWS))); } catch {}
  return views;
}
export function addSavedView(views, name, { view = 'list', sort = 'new', filter = DEFAULT_FILTER } = {}) {
  const clean = String(name || '').trim().slice(0, 40);
  if (!clean) return views;
  const id = 'v-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  const next = [...views.filter(v => v.name !== clean), {
    id, name: clean, view, sort, filter: sanitizeFilter(filter), createdAt: new Date().toISOString()
  }];
  return next.slice(-MAX_SAVED_VIEWS);
}
export function removeSavedView(views, id) { return views.filter(v => v.id !== id); }

export function loadHud(storage) {
  try {
    const h = JSON.parse((storage && storage.getItem(HUD_KEY)) || '{}');
    return { left: !!h.left, right: !!h.right };
  } catch { return { left: false, right: false }; }
}
export function saveHud(storage, h) {
  try { storage.setItem(HUD_KEY, JSON.stringify({ left: !!h.left, right: !!h.right })); } catch {}
  return h;
}

export { FALLBACK_TOPIC };
