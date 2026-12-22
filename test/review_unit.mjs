/* 검토 인박스 오버레이 단위 테스트 — node test/review_unit.mjs
   second_brain_memos.json 패치 구조와 충돌하지 않고 review(승인/보류/성단 고정)가 보존·병합되는지 본다. */
import assert from 'node:assert/strict';
import { sanitizeMemos, overlayItems, mergeMemos } from '../js/memos.js';
import { normalizeItem } from '../js/data.js';

let pass = 0;
const t = (name, fn) => { try { fn(); pass++; } catch (e) { console.error('FAIL', name, '—', e.message); process.exitCode = 1; } };

const bundleItem = (o = {}) => normalizeItem({
  id: 'b1', source: 'clovanote', kind: 'meeting', title: '현장 회의', summary: '논의', date: '2026-12-01',
  keywords: [], ...o
}, 'clovanote');

t('sanitizeMemos — review 상태·성단만 남기고 이상한 값은 버린다', () => {
  const s = sanitizeMemos({ items: [
    { id: 'a', review: { status: 'approved', cluster: '용접', updatedAt: 't1', junk: 1 } },
    { id: 'b', review: { status: 'weird', cluster: '' } },
    { id: 'c', review: { status: 'hold' } },
    { id: 'd' }
  ] });
  assert.deepEqual(s.items[0].review, { status: 'approved', cluster: '용접', updatedAt: 't1' });
  assert.equal(s.items[1].review, null);
  assert.deepEqual(s.items[2].review, { status: 'hold', cluster: '', updatedAt: '' });
  assert.equal(s.items[3].review, null);
});

t('승인하면 reviewStatus 가 approved 로 바뀐다', () => {
  const base = bundleItem();
  assert.equal(base.reviewStatus, '');
  const out = overlayItems([base], { items: [{ id: 'b1', origin: 'bundle', review: { status: 'approved', cluster: '', updatedAt: 't1' } }] });
  assert.equal(out[0].reviewStatus, 'approved');
  assert.equal(out[0].keywords.length, base.keywords.length);   // 키워드는 건드리지 않았다
  assert.equal(out[0].body, base.body);
});

t('사람이 고른 성단(review.cluster)이 자동 분류를 이긴다', () => {
  const out = overlayItems([bundleItem()], { items: [{ id: 'b1', origin: 'bundle', review: { status: 'approved', cluster: '용접', updatedAt: 't1' } }] });
  assert.equal(out[0].cluster, '용접');
  assert.equal(out[0].topics[0], '용접');
  assert.equal(out[0].manualCluster, true);
  assert.equal(out[0].topicScores[0].score, 9999);
});

t('patch.keywords(태그 수정)와 review 가 함께 적용된다', () => {
  const out = overlayItems([bundleItem()], { items: [{
    id: 'b1', origin: 'bundle', patch: { keywords: ['절차서', '용접'] },
    review: { status: 'approved', cluster: '용접', updatedAt: 't1' }
  }] });
  assert.deepEqual(out[0].keywords, ['절차서', '용접']);
  assert.equal(out[0].cluster, '용접');
  assert.equal(out[0].reviewStatus, 'approved');
});

t('번들 원문에 review_status: pending 이 있으면 읽는다', () => {
  const it = normalizeItem({ id: 'p1', source: 'doc', title: 'x', review_status: 'pending' }, 'doc');
  assert.equal(it.reviewStatus, 'pending');
  assert.equal(normalizeItem({ id: 'p2', source: 'doc', title: 'x', review_status: '???' }, 'doc').reviewStatus, '');
});

t('두 기기 병합 — review 는 더 최근 것, 상태만 바뀐 쪽이 성단을 지우지 않는다', () => {
  const r = mergeMemos(
    { items: [{ id: 'b1', origin: 'bundle', review: { status: 'approved', cluster: '용접', updatedAt: '2026-12-22T01:00:00Z' }, updatedAt: '2026-12-22T01:00:00Z' }] },
    { items: [{ id: 'b1', origin: 'bundle', review: { status: 'hold', cluster: '', updatedAt: '2026-12-22T02:00:00Z' }, updatedAt: '2026-12-22T02:00:00Z' }] }
  );
  assert.equal(r.changed, true);
  assert.equal(r.state.items[0].review.status, 'hold');
  assert.equal(r.state.items[0].review.updatedAt, '2026-12-22T02:00:00Z');
});

t('한쪽에만 review 가 있어도 병합에서 남는다', () => {
  const r = mergeMemos(
    { items: [{ id: 'b1', origin: 'bundle', updatedAt: '2026-12-22T03:00:00Z', patch: { title: '원격 제목' } }] },
    { items: [{ id: 'b1', origin: 'bundle', review: { status: 'approved', cluster: '', updatedAt: '2026-12-22T01:00:00Z' }, updatedAt: '2026-12-22T01:00:00Z' }] }
  );
  assert.equal(r.state.items[0].review.status, 'approved');
  assert.equal(r.state.items[0].patch.title, '원격 제목');
});

t('검토 초기화(cleared)가 다른 기기의 옛 approved 를 이긴다', () => {
  const r = mergeMemos(
    { items: [{ id: 'b1', origin: 'bundle', review: { status: 'approved', cluster: '', updatedAt: '2026-12-22T01:00:00Z' }, updatedAt: '2026-12-22T01:00:00Z' }] },
    { items: [{ id: 'b1', origin: 'bundle', review: { status: '', cluster: '', updatedAt: '2026-12-22T03:00:00Z', cleared: true }, updatedAt: '2026-12-22T03:00:00Z' }] }
  );
  const rec = r.state.items[0];
  assert.equal(rec.review.status, '');
  assert.equal(rec.review.cleared, true);
  const out = overlayItems([bundleItem()], r.state);
  assert.equal(out[0].reviewStatus, '');
});
t('상태 변경이 다른 기기의 성단 고정을 지우지 않는다', () => {
  const r = mergeMemos(
    { items: [{ id: 'b1', origin: 'bundle', review: { status: 'approved', cluster: '용접', updatedAt: '2026-12-22T01:00:00Z' }, updatedAt: '2026-12-22T01:00:00Z' }] },
    { items: [{ id: 'b1', origin: 'bundle', review: { status: 'hold', cluster: '', updatedAt: '2026-12-22T02:00:00Z' }, updatedAt: '2026-12-22T02:00:00Z' }] }
  );
  const rec = r.state.items[0];
  assert.equal(rec.review.status, 'hold');
  assert.equal(rec.review.cluster, '용접');
});
t('승인만 한 기기의 낡은 patch 가 다른 기기의 최신 patch 를 덮지 않는다 (patchUpdatedAt)', () => {
  const r = mergeMemos(
    // 기기 A: T1 에 본문 패치(patchUpdatedAt=T1)
    { items: [{ id: 'b1', origin: 'bundle', patch: { body: '최신 본문' }, patchUpdatedAt: '2026-12-22T01:00:00Z', updatedAt: '2026-12-22T01:00:00Z' }] },
    // 기기 B: 오프라인에서 T2 에 승인만 함(낡은 patch 를 그대로 들고 있음)
    { items: [{ id: 'b1', origin: 'bundle', patch: { body: '낡은 본문' }, review: { status: 'approved', cluster: '', updatedAt: '2026-12-22T02:00:00Z' }, updatedAt: '2026-12-22T02:00:00Z' }] }
  );
  const rec = r.state.items[0];
  assert.equal(rec.patch.body, '최신 본문');
  assert.equal(rec.review.status, 'approved');
});
t('review 가 null 인 기존 레코드도 그대로 읽는다', () => {
  const s = sanitizeMemos({ items: [{ id: 'b1', origin: 'bundle', patch: { title: 'x' }, review: null }] });
  assert.equal(s.items[0].review, null);
  assert.equal(s.items[0].patch.title, 'x');
});

console.log(`review_unit: ${pass} 통과${process.exitCode ? ' · 실패 있음' : ''}`);
