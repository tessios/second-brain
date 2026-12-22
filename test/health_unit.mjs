/* 건강 점검 점수 단위 테스트 — node test/health_unit.mjs
   감점 규칙(중복 제목·중복 링크·공용 참조 링크 제외·깨진 링크·필수 항목·미분류·공백·첨부 링크·구버전)을 확인한다. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeHealth, normalizeHealthSummary, healthGrade, HEALTH_RULES, validHttpUrl, urlKey } from '../js/health.js';

let pass = 0;
const t = (name, fn) => { try { fn(); pass++; } catch (e) { console.error('FAIL', name, '—', e.message); process.exitCode = 1; } };

const mk = (o) => ({
  id: 'x', source: 'doc', kind: '메모', title: '제목', date: '2026-01-01', summary: '요약', body: '',
  keywords: ['용접'], topics: ['용접'], cluster: '용접', attachments: [], reviewStatus: '', ...o
});

const items = [
  // 중복 제목 3건(01-01 ~ 01-03) → 중복 +2, 구버전 +2
  mk({ id: 'a1', title: '중복 제목', date: '2026-01-01' }),
  mk({ id: 'a2', title: '중복 제목', date: '2026-01-02' }),
  mk({ id: 'a3', title: ' 중복   제목 ', date: '2026-01-03' }),
  // 같은 URL 2건 → 중복 링크 +1
  mk({ id: 'b1', title: '링크 가', path: 'https://example.com/x' }),
  mk({ id: 'b2', title: '링크 나', link: 'https://example.com/x' }),
  // 같은 URL 5건 → 공용 참조 링크(감점 제외)
  mk({ id: 'c1', title: '공용 1', path: 'https://example.com/shared' }),
  mk({ id: 'c2', title: '공용 2', path: 'https://example.com/shared' }),
  mk({ id: 'c3', title: '공용 3', path: 'https://example.com/shared' }),
  mk({ id: 'c4', title: '공용 4', path: 'https://example.com/shared' }),
  mk({ id: 'c5', title: '공용 5', path: 'https://example.com/shared' }),
  // 깨진 링크 +1
  mk({ id: 'd1', title: '깨진 링크', link: 'https:// bad url' }),
  // 필수 항목 누락(제목·날짜) +1
  mk({ id: 'e1', title: '', date: '' }),
  // 미분류 2건 (성단 없음 / 키워드 없음), 승인된 1건은 제외
  mk({ id: 'f1', title: '미분류 성단', topics: [], topicScores: [], cluster: '기타·기록' }),
  mk({ id: 'f2', title: '미분류 태그', keywords: [] }),
  mk({ id: 'f3', title: '승인됨 미분류', keywords: [], reviewStatus: 'approved' }),
  // 요약·본문 공백 +1
  mk({ id: 'g1', title: '공백 메모', summary: '', body: '' }),
  // 첨부 링크 누락 +0.5
  mk({ id: 'h1', title: '첨부 누락', attachments: [{ id: 'f1', name: 'a.pdf', webViewLink: '' }] }),
  // 로컬 경로는 검사 대상 아님
  mk({ id: 'i1', title: '로컬 경로', path: '프로젝트/자료.pdf' })
];

const h = computeHealth(items);
const c = h.counts;
const p = h.penalties;

t('중복 제목 2건(공백·대소문자 정규화)', () => assert.equal(c.duplicateTitle, 2));
t('구버전 의심 2건', () => assert.equal(c.oldVersion, 2));
t('중복 링크는 2~4건만 — 5건 이상은 공용 참조 링크로 제외', () => {
  assert.equal(c.duplicateUrl, 1);
  assert.equal(h.sharedLinks.length, 1);
  assert.equal(h.sharedLinks[0].count, 5);
});
t('깨진 링크 1건', () => assert.equal(c.brokenUrl, 1));
t('필수 항목 누락 1건', () => assert.equal(c.missingField, 1));
t('미분류 2건(승인된 항목은 제외)', () => assert.equal(c.unclassified, 2));
t('요약·본문 공백 1건', () => assert.equal(c.blankContent, 1));
t('첨부 링크 누락 1건', () => assert.equal(c.missingAttachment, 1));
t('감점: 2 + 1 + 1 + 1 + 1 + 1 + 0.5 + 1 = 8.5 → 91.5점', () => {
  assert.equal(p.duplicateTitle, 2);
  assert.equal(p.duplicateUrl, 1);
  assert.equal(p.brokenUrl, 1);
  assert.equal(p.missingField, 1);
  assert.equal(p.unclassified, 1);
  assert.equal(p.blankContent, 1);
  assert.equal(p.missingAttachment, 0.5);
  assert.equal(p.oldVersion, 1);
  assert.equal(h.totalDeduct, 8.5);
  assert.equal(h.score, 91.5);
  assert.equal(h.grade, 'A');
});
t('규칙 목록은 8개이고 각 항목에 건수·감점이 붙는다', () => {
  assert.equal(HEALTH_RULES.length, 8);
  assert.equal(h.rules.length, 8);
  assert.ok(h.rules.every(r => typeof r.count === 'number' && typeof r.penalty === 'number'));
});
t('빈 목록은 100점이 아니라 데이터 없음(null)', () => {
  const e = computeHealth([]);
  assert.equal(e.score, null);
  assert.equal(e.grade, '?');
  assert.equal(e.totalDeduct, 0);
});
t('감점 상한이 걸린다 (미분류 97건 → 최대 −12)', () => {
  const many = Array.from({ length: 60 }, (_, i) => mk({ id: 'u' + i, title: 'u' + i, keywords: [], topics: [], cluster: '기타·기록' }));
  const r = computeHealth(many);
  assert.equal(r.counts.unclassified, 60);
  assert.equal(r.penalties.unclassified, 12);
  assert.equal(r.score, 88);
});
t('URL 비교 키 정규화 — 대소문자·끝 슬래시·해시만 다른 링크는 같은 링크', () => {
  assert.equal(urlKey('https://Example.com/a/?x=1#frag'), urlKey('https://example.com/a?x=1'));
  const a = computeHealth([mk({ id: 'u1', title: 'u1', path: 'https://Example.com/a/' }),
    mk({ id: 'u2', title: 'u2', link: 'https://example.com/a#top' })]);
  assert.equal(a.counts.duplicateUrl, 1);
});
t('로컬 경로 http/client.js 는 깨진 링크가 아니다', () => {
  const a = computeHealth([mk({ id: 'p1', title: 'p1', path: 'http/client.js' })]);
  assert.equal(a.counts.brokenUrl, 0);
});
t('깨진 첨부 URL 은 brokenUrl 로만 세고 missingAttachment 는 링크가 빈 경우만', () => {
  const a = computeHealth([
    mk({ id: 'x1', title: 'x1', attachments: [{ id: 'a', name: 'a.pdf', webViewLink: 'http:broken' }] }),
    mk({ id: 'x2', title: 'x2', attachments: [{ id: 'b', name: 'b.pdf', webViewLink: '' }] })
  ]);
  assert.equal(a.counts.brokenUrl, 1);
  assert.equal(a.counts.missingAttachment, 1);
});
t('날짜 검증 — 2026-99-99 는 날짜가 아니다', () => {
  const a = computeHealth([mk({ id: 'd1', title: 'd1', date: '2026-99-99' })]);
  assert.equal(a.counts.missingField, 1);
  const b = computeHealth([mk({ id: 'd2', title: 'd2', date: '2024-02-29' })]);
  assert.equal(b.counts.missingField, 0);
});
t('등급 경계', () => {
  assert.equal(healthGrade(90).grade, 'A');
  assert.equal(healthGrade(80).grade, 'B');
  assert.equal(healthGrade(70).grade, 'C');
  assert.equal(healthGrade(69.9).grade, 'D');
});
t('URL 형식 검사', () => {
  assert.equal(validHttpUrl('https://example.com/a?b=1'), true);
  assert.equal(validHttpUrl('https:// bad'), false);
  assert.equal(validHttpUrl('http://'), false);
  assert.equal(validHttpUrl('ftp://example.com'), false);
});
t('번들 health 필드를 화면용으로 정규화한다', () => {
  const s = normalizeHealthSummary({ score: 70, counts: { unclassified: 97, blankContent: 6 }, penalties: { unclassified: 12, blankContent: 6 } }, 1160);
  assert.equal(s.score, 70);
  assert.equal(s.grade, 'C');
  assert.equal(s.rules.find(r => r.key === 'unclassified').penalty, 12);
  assert.equal(s.total, 1160);
  assert.equal(normalizeHealthSummary(null), null);
  assert.equal(normalizeHealthSummary({ score: '' }, 1), null);
  assert.equal(normalizeHealthSummary({ score: null }, 1), null);
  assert.equal(normalizeHealthSummary({ score: 150, max: 100 }, 1).score, 100);
  assert.equal('details' in normalizeHealthSummary({ score: 70, details: { unclassified: [{ title: 'x' }] } }, 1), true);
  assert.deepEqual(normalizeHealthSummary({ score: 70, sharedLinks: [{ url: 'https://x', count: 3 }] }, 1).sharedLinks, [{ count: 3 }]);
});

/* 실제 로컬 번들이 있으면 정본 점수와 맞는지도 본다 (없는 환경이면 건너뜀) */
const BUNDLE = '/workspace/downloads/second_brain_bundle.json';
if (fs.existsSync(BUNDLE)) {
  const { normalizeItem } = await import('../js/data.js');
  const { pruneKeywords } = await import('../js/data.js');
  const data = JSON.parse(fs.readFileSync(BUNDLE, 'utf8'));
  const list = data.items.map(it => normalizeItem(it, it.source));
  pruneKeywords(list);
  const real = computeHealth(list);
  t('실제 번들 1,160건 — 70점(C), 미분류 97·중복 제목 13·공백 6·구버전 9·공용 링크 1', () => {
    assert.equal(list.length, 1160);
    assert.equal(real.counts.unclassified, 97);
    assert.equal(real.counts.duplicateTitle, 13);
    assert.equal(real.counts.blankContent, 6);
    assert.equal(real.counts.oldVersion, 9);
    assert.equal(real.counts.duplicateUrl, 0);
    assert.equal(real.counts.brokenUrl, 0);
    assert.equal(real.counts.missingField, 0);
    assert.equal(real.sharedLinks.length, 1);
    assert.equal(real.sharedLinks[0].count, 96);
    assert.equal(real.score, 70);
    assert.equal(real.grade, 'C');
  });
}

console.log(`health_unit: ${pass} 통과${process.exitCode ? ' · 실패 있음' : ''}`);
