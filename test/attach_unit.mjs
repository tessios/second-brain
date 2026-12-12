/* 번들 기술자료 연결 단위 테스트 — node test/attach_unit.mjs
   드라이브 번들 항목의 첨부(파일 원문 링크)와 블로그 원문 링크가 화면까지 살아남는지 확인한다. */
import assert from 'node:assert/strict';
import { normalizeItem } from '../js/data.js';
import { overlayItems } from '../js/memos.js';

let pass = 0;
const t = (name, fn) => { try { fn(); pass++; } catch (e) { console.error('FAIL', name, '—', e.message); process.exitCode = 1; } };

const item = () => ({
  id: 'drv-1', source: 'doc', kind: '문서', title: '핫 볼팅 절차', summary: '배관 플랜지 열간 체결',
  date: '2022-03-01', path: '프로젝트-개인/1.프로젝트경험집/Hot Bolting.pdf',
  attachments: [{ id: 'att-1', name: 'Hot Bolting.pdf', mimeType: 'application/pdf', size: 1024,
    webViewLink: 'https://drive.google.com/file/d/abc/view', uploadedAt: '2022-03-01' }]
});

t('번들 첨부는 정규화해도 남는다', () => {
  const n = normalizeItem(item(), 'doc');
  assert.equal(n.attachments.length, 1);
  assert.equal(n.attachments[0].webViewLink, 'https://drive.google.com/file/d/abc/view');
  assert.equal(n.attachments[0].size, 1024);
});

t('첨부가 없는 메모 기록을 얹어도 번들 첨부가 지워지지 않는다', () => {
  const out = overlayItems([normalizeItem(item(), 'doc')],
    { items: [{ id: 'drv-1', origin: 'bundle', patch: { title: '고친 제목' } }] });
  assert.equal(out[0].title, '고친 제목');
  assert.equal(out[0].attachments.length, 1);
});

t('사용자가 붙인 파일은 번들 첨부와 합쳐진다', () => {
  const out = overlayItems([normalizeItem(item(), 'doc')],
    { items: [{ id: 'drv-1', origin: 'bundle', attachments: [{ id: 'u1', name: '메모.pdf', webViewLink: 'https://drive.google.com/file/d/u1/view' }] }] });
  assert.deepEqual(out[0].attachments.map(a => a.id).sort(), ['att-1', 'u1']);
});

t('블로그 원문 링크(link)도 남는다', () => {
  const n = normalizeItem({ id: 'tech-1', title: 'WPS 글', path: 'https://engineernest.tistory.com/403', link: 'https://engineernest.tistory.com/403' }, 'doc');
  assert.equal(n.link, 'https://engineernest.tistory.com/403');
});

t('링크 없는 첨부는 열 수 없게 표시된다', () => {
  const n = normalizeItem({ id: 'x', title: 'x', attachments: [{ id: 'n', name: 'none' }, null] }, 'doc');
  assert.equal(n.attachments.length, 1);
  assert.equal(n.attachments[0].webViewLink, '');
});

console.log(`ok ${pass}`);
