/* DB 뷰(리스트·태그 그룹·검토 인박스) 순수 로직 단위 테스트 — node test/dbview_unit.mjs */
import assert from 'node:assert/strict';
import {
  DEFAULT_FILTER, filterItems, sortItems, groupByCluster, groupByTag, topTagsIn,
  inboxReason, inboxQueue, inboxCounts, reviewStatus, isUnclassified, isInbox,
  withReviewStatus, applyReviewEdit, clusterOptions, tagOptions,
  sanitizeFilter, addSavedView, removeSavedView, loadSavedViews, saveViews, loadHud, saveHud, SAVED_VIEWS_KEY
} from '../js/dbview.js';
import { normalizeItem } from '../js/data.js';

let pass = 0;
const t = (name, fn) => { try { fn(); pass++; } catch (e) { console.error('FAIL', name, '—', e.message); process.exitCode = 1; } };

const mk = (o) => ({
  id: 'x', source: 'doc', kind: '메모', title: '제목', date: '2026-01-01', time: '', summary: '요약', body: '',
  keywords: ['용접'], topics: ['용접'], topicScores: [{ label: '용접', score: 5 }], cluster: '용접',
  attachments: [], reviewStatus: '', manualCluster: false, ...o
});

const items = [
  mk({ id: '1', title: '용접 절차', source: 'doc', date: '2026-03-01', keywords: ['용접', 'WPS'], topics: ['용접'], cluster: '용접' }),
  mk({ id: '2', title: '품질 감사', source: 'clovanote', date: '2026-03-05', keywords: ['감사'], topics: ['품질감사'], cluster: '품질감사', topicScores: [{ label: '품질감사', score: 5 }] }),
  mk({ id: '3', title: '미분류 메모', source: 'keep', date: '2026-02-01', keywords: [], topics: [], topicScores: [], cluster: '기타·기록' }),
  mk({ id: '4', title: '검토 대기 메모', source: 'doc', date: '2026-01-15', reviewStatus: 'pending' }),
  mk({ id: '5', title: '보류 메모', source: 'doc', date: '2026-01-10', reviewStatus: 'hold' }),
  mk({ id: '6', title: '승인된 메모', source: 'doc', date: '2026-01-20', reviewStatus: 'approved', keywords: ['용접'], topics: ['용접'], cluster: '용접' }),
];

t('소스 필터', () => {
  assert.deepEqual(filterItems(items, { ...DEFAULT_FILTER, source: 'doc' }).map(i => i.id).sort(), ['1', '4', '5', '6']);
});
t('성단 필터', () => {
  assert.deepEqual(filterItems(items, { ...DEFAULT_FILTER, cluster: '품질감사' }).map(i => i.id), ['2']);
});
t('태그 필터', () => {
  assert.deepEqual(filterItems(items, { ...DEFAULT_FILTER, tag: 'WPS' }).map(i => i.id), ['1']);
});
t('검색어 필터(제목·요약·키워드)', () => {
  assert.deepEqual(filterItems(items, { ...DEFAULT_FILTER, q: '감사' }).map(i => i.id), ['2']);
  assert.deepEqual(filterItems(items, { ...DEFAULT_FILTER, q: 'wps' }).map(i => i.id), ['1']);
});
t('검토 필터: inbox / unclassified / pending / hold / approved', () => {
  assert.deepEqual(filterItems(items, { ...DEFAULT_FILTER, review: 'inbox' }).map(i => i.id).sort(), ['3', '4', '5']);
  assert.deepEqual(filterItems(items, { ...DEFAULT_FILTER, review: 'unclassified' }).map(i => i.id), ['3']);
  assert.deepEqual(filterItems(items, { ...DEFAULT_FILTER, review: 'pending' }).map(i => i.id), ['4']);
  assert.deepEqual(filterItems(items, { ...DEFAULT_FILTER, review: 'hold' }).map(i => i.id), ['5']);
  assert.deepEqual(filterItems(items, { ...DEFAULT_FILTER, review: 'approved' }).map(i => i.id), ['6']);
});
t('미분류 필터도 승인된 항목은 뺀다', () => {
  const arr = [mk({ id: 'q1', keywords: [], topics: [], cluster: '기타·기록' }),
    mk({ id: 'q2', keywords: [], topics: [], cluster: '기타·기록', reviewStatus: 'approved' })];
  assert.deepEqual(filterItems(arr, { ...DEFAULT_FILTER, review: 'unclassified' }).map(i => i.id), ['q1']);
});
t('인박스 이유·건수 — 승인된 항목은 빠진다', () => {
  assert.equal(inboxReason(items[0]), '');
  assert.equal(inboxReason(items[2]), 'unclassified');
  assert.equal(inboxReason(items[3]), 'pending');
  assert.equal(inboxReason(items[4]), 'hold');
  assert.equal(inboxReason(items[5]), '');
  assert.equal(isInbox(items[5]), false);
  const c = inboxCounts(items);
  assert.deepEqual(c, { inbox: 3, unclassified: 1, pending: 1, hold: 1, approved: 1 });
});
t('인박스 큐 순서: 대기 → 보류 → 미분류, 같은 이유면 최신순', () => {
  const q = inboxQueue(items);
  assert.deepEqual(q.map(x => x.it.id), ['4', '5', '3']);
  assert.deepEqual(q.map(x => x.reason), ['pending', 'hold', 'unclassified']);
});
t('정렬: 최신순 / 오래된순 / 제목순 / 소스별', () => {
  const ids = s => sortItems(items, s).map(i => i.id);
  assert.equal(ids('new')[0], '2');
  assert.equal(ids('old')[0], '5');
  assert.equal(ids('title')[0], '4');   // '검토 대기 메모' < '미분류' < '보류' < '승인' < '용접' < '품질' (ko)
  assert.equal(ids('source')[0], '2');  // clovanote 먼저
});
t('성단별·태그별 묶음과 상위 태그', () => {
  const gc = groupByCluster(items);
  assert.equal(gc[0].label, '용접');
  assert.equal(gc[0].items.length, 4);   // 1 + 기본값이 용접인 4·5·6
  const gt = groupByTag(items);
  assert.deepEqual(gt.map(g => g.label).sort(), ['WPS', '감사', '용접']);
  assert.deepEqual(topTagsIn(items, 2), ['용접', 'WPS']);
  assert.equal(clusterOptions(items)[0].label, '용접');
  assert.ok(tagOptions(items).some(x => x.tag === '감사' && x.count === 1));
});
t('검토 상태 변경과 태그·성단 수정(고정)', () => {
  const a = withReviewStatus(items[2], 'approved');
  assert.equal(reviewStatus(a), 'approved');
  const fixed = applyReviewEdit(items[2], { cluster: '용접', keywords: ['용접', '자재'] });
  assert.equal(fixed.cluster, '용접');
  assert.equal(fixed.manualCluster, true);
  assert.equal(fixed.topics[0], '용접');
  assert.equal(fixed.topicScores[0].score, 9999);
  assert.deepEqual(fixed.keywords, ['용접', '자재']);
  assert.equal(fixed.reviewStatus, 'approved');
  assert.equal(isUnclassified(fixed), false);
});
t('태그를 모두 지우기(keywords: [])와 유지(null) 구분', () => {
  const cleared = applyReviewEdit(items[0], { cluster: '', keywords: [] });
  assert.deepEqual(cleared.keywords, []);
  assert.equal(cleared.reviewStatus, 'approved');
  const kept = applyReviewEdit(items[0], { cluster: '', keywords: null });
  assert.deepEqual(kept.keywords, ['용접', 'WPS']);
});
t('자동 분류로 되돌리기 — 글에서 주제를 다시 뽑는다', () => {
  const raw = normalizeItem({ id: 'z', source: 'doc', title: '배관 용접 절차', summary: '용접 WPS 검토', keywords: ['용접'] }, 'doc');
  const fixed = applyReviewEdit(raw, { cluster: '품질검사', keywords: ['용접'] });
  assert.equal(fixed.cluster, '품질검사');
  const back = applyReviewEdit(fixed, { cluster: '', keywords: ['용접'] });
  assert.equal(back.manualCluster, false);
  assert.equal(back.cluster, '용접');     // 원래 텍스트 분류(용접)로 복귀
});
t('저장된 뷰 — 추가·중복 이름 대체·삭제·저장/불러오기', () => {
  const store = new Map();
  const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  let vs = loadSavedViews(storage);
  assert.deepEqual(vs, []);
  vs = addSavedView(vs, '용접 미검토', { view: 'list', sort: 'new', filter: { ...DEFAULT_FILTER, source: 'doc', tag: '용접' } });
  vs = addSavedView(vs, '태그 그룹 인박스', { view: 'tags', sort: 'title', filter: { ...DEFAULT_FILTER, review: 'inbox' } });
  assert.equal(vs.length, 2);
  saveViews(storage, vs);
  const again = loadSavedViews(storage);
  assert.equal(again.length, 2);
  assert.equal(again[0].name, '용접 미검토');
  assert.equal(again[0].filter.tag, '용접');
  assert.equal(again[1].view, 'tags');
  vs = addSavedView(vs, '용접 미검토', { view: 'list', sort: 'old', filter: DEFAULT_FILTER });
  assert.equal(vs.length, 2);
  assert.equal(vs.find(v => v.name === '용접 미검토').sort, 'old');
  vs = removeSavedView(vs, vs[0].id);
  assert.equal(vs.length, 1);
  assert.ok(store.has(SAVED_VIEWS_KEY));
  assert.deepEqual(loadSavedViews({ getItem: () => '{broken' }), []);
});
t('필터 정리 — 알 수 없는 값은 기본값', () => {
  const f = sanitizeFilter({ q: 'x'.repeat(200), source: 'keep', review: 'weird' });
  assert.equal(f.source, 'keep');
  assert.equal(f.review, 'all');
  assert.equal(f.q.length, 120);
  assert.equal(f.cluster, 'all');
});
t('HUD 접힘 상태 저장', () => {
  const store = new Map();
  const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  assert.deepEqual(loadHud(storage), { left: false, right: false });
  saveHud(storage, { left: true, right: false });
  assert.deepEqual(loadHud(storage), { left: true, right: false });
});

console.log(`dbview_unit: ${pass} 통과${process.exitCode ? ' · 실패 있음' : ''}`);
