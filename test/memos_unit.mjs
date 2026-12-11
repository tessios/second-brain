/* 메모 오버레이 단위 테스트 — node test/memos_unit.mjs
   브라우저 없이 순수 로직만 확인한다(주간 번들 덮어쓰기 보호, 기기 간 병합, 패치). */
import assert from 'node:assert/strict';
import {
  sanitizeMemos, emptyMemos, overlayItems, mergeMemos, diffPatch, stampAfter,
  cleanKeywords, sizeText, fileKind, sanitizeAttachments
} from '../js/memos.js';

let pass = 0;
const t = (name, fn) => { try { fn(); pass++; } catch (e) { console.error('FAIL', name, '—', e.message); process.exitCode = 1; } };

const base = () => ([{
  id: 'b1', source: 'doc', kind: 'memo', title: '원본 제목', summary: '원본 요약', body: '원본 본문',
  date: '2026-12-01', time: '09:00', keywords: ['가', '나'], topics: ['문서·보고서'], cluster: '문서·보고서'
}]);

t('빈 값도 읽는다', () => {
  assert.deepEqual(sanitizeMemos(null).items, []);
  assert.deepEqual(sanitizeMemos({ items: [] }).items, []);
  assert.equal(emptyMemos().version, 2);
});

t('첨부 메타는 필요한 필드만 남긴다', () => {
  const a = sanitizeAttachments([{ id: 'f1', name: 'a.pdf', size: '2048', junk: 1 }, { name: 'x' }, null]);
  assert.equal(a.length, 1);
  assert.equal(a[0].size, 2048);
});

t('패치한 필드만 덮고 나머지는 번들 값을 쓴다', () => {
  const out = overlayItems(base(), { items: [{ id: 'b1', origin: 'bundle', patch: { title: '고친 제목' }, updatedAt: 'x' }] });
  assert.equal(out[0].title, '고친 제목');
  assert.equal(out[0].body, '원본 본문');
  assert.equal(out[0].summary, '원본 요약');
  assert.equal(out[0].date, '2026-12-01');
  assert.equal(out[0].source, 'doc');
  assert.equal(out[0].edited, true);
});

t('첨부만 붙인 기록은 본문을 건드리지 않는다', () => {
  const out = overlayItems(base(), { items: [{ id: 'b1', origin: 'bundle', attachments: [{ id: 'f1', name: 'a.pdf' }] }] });
  assert.equal(out[0].title, '원본 제목');
  assert.equal(out[0].attachments.length, 1);
});

t('빠른 메모는 새 항목으로 들어간다', () => {
  const out = overlayItems(base(), { items: [{ id: 'memo-1', origin: 'quick', patch: { title: '빠른', body: '본문', keywords: ['용접'] }, date: '2026-12-11', time: '10:00' }] });
  const q = out.find(x => x.id === 'memo-1');
  assert.ok(q);
  assert.equal(q.source, 'memo');
  assert.deepEqual(q.keywords, ['용접']);
  assert.equal(q.origin, 'quick');
});

t('삭제 표시는 목록에서 뺀다', () => {
  const out = overlayItems(base(), { items: [{ id: 'b1', origin: 'bundle', deleted: true }] });
  assert.equal(out.some(x => x.id === 'b1'), false);
});

t('번들에서 사라진 id 는 새 메모로 되살리지 않는다', () => {
  const out = overlayItems([], { items: [{ id: 'old-bundle', origin: 'bundle', patch: { title: '유령' } }] });
  assert.equal(out.length, 0);
});

t('두 기기 병합 — 본문 패치와 첨부 합집합, 해제는 존중', () => {
  const r = mergeMemos(
    { items: [{ id: 'b1', origin: 'bundle', patch: { body: 'A본문' }, attachments: [{ id: 'f1' }, { id: 'f2' }], updatedAt: '2026-12-11T01:00:00Z' }] },
    { items: [{ id: 'b1', origin: 'bundle', patch: { title: 'B제목' }, attachments: [{ id: 'f3' }], removedIds: ['f2'], updatedAt: '2026-12-11T02:00:00Z' }] }
  );
  const rec = r.state.items[0];
  assert.equal(rec.patch.body, 'A본문');
  assert.equal(rec.patch.title, 'B제목');
  assert.deepEqual(rec.attachments.map(a => a.id).sort(), ['f1', 'f3']);
  assert.deepEqual(rec.removedIds, ['f2']);
  assert.equal(r.changed, true);
});

t('같은 내용이면 changed=false', () => {
  const s = { items: [{ id: 'x', origin: 'quick', patch: { title: 't' }, updatedAt: '2026-01-01T00:00:00Z' }] };
  assert.equal(mergeMemos(s, s).changed, false);
});

t('diffPatch — 바뀐 키만', () => {
  const p = diffPatch({ title: 'a', body: 'b', keywords: ['x', 'y'] }, { title: 'a', body: 'B', keywords: ['x'] });
  assert.deepEqual(p, { body: 'B', keywords: ['x'] });
  assert.deepEqual(diffPatch({ title: 'a' }, { title: 'a' }), {});
});

t('stampAfter 는 항상 앞으로', () => {
  const now = new Date().toISOString();
  assert.ok(Date.parse(stampAfter(now)) > Date.parse(now));
  assert.ok(Date.parse(stampAfter('')) >= Date.now() - 5);
});

t('표시 도우미', () => {
  assert.equal(cleanKeywords(['#용접', '용접', ' 품질 ']).join(','), '용접,품질');
  assert.equal(sizeText(2048), '2KB');
  assert.equal(sizeText(3 * 1024 * 1024), '3.0MB');
  assert.equal(fileKind({ name: 'a.pdf' }), 'pdf');
  assert.equal(fileKind({ name: 'a.hwp', mimeType: '' }), 'doc');
  assert.equal(fileKind({ name: 'a.csv' }), 'sheet');
  assert.equal(fileKind({ name: 'IMG_1.HEIC' }), 'image');
});

console.log(`memos_unit: ${pass} 통과${process.exitCode ? ' · 실패 있음' : ''}`);
