/* health.js — 세컨 브레인 건강 점검 (100점 만점, 감점 기준 투명 공개)
   번들에 `health` 필드가 있으면 그걸 쓰고, 없으면 앱이 지금 메모 목록으로 즉석 계산한다.
   같은 규칙을 work/second_brain/health_check.py 가 그대로 실행한다(단일 원천 = 이 파일).

   감점 규칙 (건당 · 상한):
     duplicateTitle      중복 제목            −1.0 · 최대 −8
     duplicateUrl        중복 링크(2~4건)     −1.0 · 최대 −6   (5건 이상은 '공용 참조 링크'로 보고 감점 제외)
     brokenUrl           깨진 링크            −1.0 · 최대 −6
     missingField        필수 항목 누락        −1.0 · 최대 −8   (제목·날짜·소스)
     unclassified        미분류(태그·성단 없음) −0.5 · 최대 −12  (사람이 승인하면 빠짐)
     blankContent        요약·본문 공백        −1.0 · 최대 −6
     missingAttachment   첨부 링크 누락        −0.5 · 최대 −4
     oldVersion          구버전 의심 사본      −0.5 · 최대 −4   (같은 제목 묶음에서 날짜가 더 오래됨) */

import { FALLBACK_TOPIC } from './topics.js?v=8';

export const HEALTH_MAX = 100;
export const SHARED_LINK_MIN = 5;      // 이 수 이상이 같은 URL을 쓰면 '공용 참조 링크'로 감점 제외

export const HEALTH_RULES = [
  { key: 'duplicateTitle',    label: '중복 제목',         per: 1,   cap: 8,  hint: '같은 제목의 메모가 여러 건 있습니다' },
  { key: 'duplicateUrl',      label: '중복 링크',         per: 1,   cap: 6,  hint: '같은 URL을 쓰는 메모가 2~4건입니다' },
  { key: 'brokenUrl',         label: '깨진 링크',         per: 1,   cap: 6,  hint: 'http(s) 주소 형식이 올바르지 않습니다' },
  { key: 'missingField',      label: '필수 항목 누락',     per: 1,   cap: 8,  hint: '제목·날짜·소스가 비었거나 날짜 형식이 다릅니다' },
  { key: 'unclassified',      label: '미분류 (태그·성단 없음)', per: 0.5, cap: 12, hint: '성단 주제나 키워드가 없습니다 — 승인하면 감점에서 빠집니다' },
  { key: 'blankContent',      label: '요약·본문 공백',     per: 1,   cap: 6,  hint: '요약과 본문이 모두 비어 있습니다' },
  { key: 'missingAttachment', label: '첨부 링크 누락',     per: 0.5, cap: 4,  hint: '첨부 파일에 열 링크(webViewLink)가 없습니다' },
  { key: 'oldVersion',        label: '구버전 의심',        per: 0.5, cap: 4,  hint: '같은 제목 묶음에서 날짜가 더 오래된 사본입니다' }
];

export const RULE_BY_KEY = Object.fromEntries(HEALTH_RULES.map(r => [r.key, r]));
const EMPTY_COUNTS = Object.fromEntries(HEALTH_RULES.map(r => [r.key, 0]));

export function healthGrade(score) {
  const s = Number(score);
  if (!Number.isFinite(s)) return { grade: '?', label: '—' };
  if (s >= 90) return { grade: 'A', label: '아주 좋음' };
  if (s >= 80) return { grade: 'B', label: '좋음' };
  if (s >= 70) return { grade: 'C', label: '보통' };
  return { grade: 'D', label: '점검 필요' };
}

const normTitle = s => String(s ?? '').normalize ? String(s ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
  : String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
/* YYYY-MM-DD 이면서 실제 달력에 있는 날짜인지 (2026-99-99 같은 값은 날짜가 아니다) */
const isDate = d => {
  const s = String(d || '');
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = +m[1], mo = +m[2], da = +m[3];
  if (mo < 1 || mo > 12 || da < 1 || da > 31) return false;
  const t = new Date(Date.UTC(y, mo - 1, da));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === da;
};
const isHttp = u => /^https?:\/\//i.test(String(u || '').trim());
/* http(s) 로 '시작'하면 검사 대상(로컬 경로 'http/client.js' 같은 것은 아니다) */
const looksHttp = u => /^https?:/i.test(String(u || '').trim());

export function validHttpUrl(u) {
  const s = String(u || '').trim();
  if (!isHttp(s) || /\s/.test(s)) return false;
  try {
    const p = new URL(s);
    return (p.protocol === 'http:' || p.protocol === 'https:') && !!p.hostname;
  } catch { return false; }
}

/* URL 비교 키 — 스킴·호스트 소문자, 해시 제거, 끝 슬래시 정리 (같은 문서가 표기만 달라 갈라지지 않게) */
export function urlKey(u) {
  const s = String(u || '').trim();
  try {
    const p = new URL(s);
    let pathname = p.pathname || '/';
    if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
    return p.protocol + '//' + p.host + pathname + (p.search || '');
  } catch { return s; }
}

/* 이 메모가 '미분류'인가 — 성단 주제가 없거나(기타·기록) 키워드가 없음. 사람이 승인했으면 아니다. */
export function isUnclassifiedItem(it) {
  if (!it || it.reviewStatus === 'approved') return false;
  const first = (it.topics || [])[0];
  const noTopic = !first || first === FALLBACK_TOPIC.label || it.cluster === FALLBACK_TOPIC.label;
  const noKw = !(it.keywords || []).length;
  return noTopic || noKw;
}

/* 100점 만점 건강 점수 계산. items 는 normalizeItem(+pruneKeywords, 오버레이 반영)을 거친 목록. */
export function computeHealth(items) {
  const list = Array.isArray(items) ? items : [];
  const counts = { ...EMPTY_COUNTS };
  const details = Object.fromEntries(HEALTH_RULES.map(r => [r.key, []]));

  /* 1) 제목 묶음 — 중복 제목 · 구버전 의심 */
  const byTitle = new Map();
  list.forEach(it => {
    const k = normTitle(it.title);
    if (!k) return;
    if (!byTitle.has(k)) byTitle.set(k, []);
    byTitle.get(k).push(it);
  });
  for (const g of byTitle.values()) {
    if (g.length < 2) continue;
    counts.duplicateTitle += g.length - 1;
    details.duplicateTitle.push({ title: g[0].title || '', count: g.length, ids: g.map(x => String(x.id)) });
    const dates = g.map(x => (isDate(x.date) ? x.date : ''));
    const max = dates.reduce((m, d) => (d > m ? d : m), '');
    if (!max) continue;
    const newest = g[dates.indexOf(max)];
    g.forEach((x, i) => {
      if (dates[i] && dates[i] < max) {
        counts.oldVersion += 1;
        details.oldVersion.push({ id: String(x.id), title: x.title || '', date: dates[i], newerDate: max, newerId: String((newest && newest.id) || '') });
      }
    });
  }

  /* 2) URL — 중복(2~4건) / 공용 참조(5건 이상, 감점 제외) / 깨진 링크 */
  const urlIds = new Map();
  const badUrlKeys = new Set();
  const seeUrl = (it, field, raw) => {
    const u = String(raw || '').trim();
    if (!looksHttp(u)) return;                       // 로컬 경로는 검사 대상이 아니다
    if (!validHttpUrl(u)) {
      const k = `${it.id}|${field}|${u}`;
      if (!badUrlKeys.has(k)) {
        badUrlKeys.add(k);
        counts.brokenUrl += 1;
        details.brokenUrl.push({ id: String(it.id), field, value: u.slice(0, 160) });
      }
      return;
    }
    const k = urlKey(u);
    if (!urlIds.has(k)) urlIds.set(k, new Set());
    urlIds.get(k).add(String(it.id));
  };
  list.forEach(it => {
    seeUrl(it, 'link', it.link);
    seeUrl(it, 'path', it.path);
    (it.attachments || []).forEach(a => seeUrl(it, 'attachment', a && a.webViewLink));
  });
  const sharedLinks = [];
  for (const [url, ids] of urlIds) {
    if (ids.size >= SHARED_LINK_MIN) { sharedLinks.push({ url, count: ids.size }); continue; }
    if (ids.size > 1) {
      counts.duplicateUrl += ids.size - 1;
      details.duplicateUrl.push({ url, count: ids.size, ids: [...ids] });
    }
  }
  sharedLinks.sort((a, b) => b.count - a.count);

  /* 3) 필수 항목 · 미분류 · 요약 공백 · 첨부 링크 누락 */
  list.forEach(it => {
    const miss = [];
    if (!String(it.title || '').trim()) miss.push('title');
    if (!isDate(it.date)) miss.push('date');
    if (!String(it.source || '').trim()) miss.push('source');
    if (miss.length) {
      counts.missingField += 1;
      details.missingField.push({ id: String(it.id), fields: miss, title: it.title || '' });
    }
    if (isUnclassifiedItem(it)) {
      const first = (it.topics || [])[0];
      const noTopic = !first || first === FALLBACK_TOPIC.label || it.cluster === FALLBACK_TOPIC.label;
      counts.unclassified += 1;
      details.unclassified.push({ id: String(it.id), title: it.title || '', reason: noKwReason(it, noTopic) });
    }
    const blank = !String(it.summary || '').trim() && !String(it.body || '').trim();
    if (blank) {
      counts.blankContent += 1;
      details.blankContent.push({ id: String(it.id), title: it.title || '' });
    }
    (it.attachments || []).forEach(a => {
      // 링크가 아예 비었을 때만 '첨부 링크 누락'. http(s) 형식이 깨진 링크는 brokenUrl 에서만 센다(이중 감점 방지)
      if (!String((a && a.webViewLink) || '').trim()) {
        counts.missingAttachment += 1;
        details.missingAttachment.push({ id: String(it.id), name: (a && a.name) || '' });
      }
    });
  });

  const penalties = {};
  const rules = HEALTH_RULES.map(r => {
    const count = counts[r.key] || 0;
    const penalty = Math.round(Math.min(r.cap, count * r.per) * 100) / 100;
    penalties[r.key] = penalty;
    return { ...r, count, penalty };
  });
  const totalDeduct = Math.round(rules.reduce((n, r) => n + r.penalty, 0) * 100) / 100;
  if (!list.length) {
    // 메모가 없으면 '100점 아주 좋음'이 아니라 '데이터 없음'으로 둔다
    return {
      score: null, max: HEALTH_MAX, grade: '?', gradeLabel: '데이터 없음',
      total: 0, counts, penalties, rules, details, sharedLinks, totalDeduct: 0
    };
  }
  const score = Math.max(0, Math.round((HEALTH_MAX - totalDeduct) * 10) / 10);
  const g = healthGrade(score);
  return {
    score, max: HEALTH_MAX, grade: g.grade, gradeLabel: g.label,
    total: list.length,
    counts, penalties, rules, details, sharedLinks,
    totalDeduct
  };
}

function noKwReason(it, noTopic) {
  const noKw = !(it.keywords || []).length;
  if (noTopic && noKw) return 'no_topic_and_keyword';
  if (noTopic) return 'no_topic';
  return 'no_keyword';
}

/* 번들에 실린 health 필드(health_check.py 산출)를 화면에서 쓰기 좋게 정규화 */
export function normalizeHealthSummary(raw, total) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.score == null || raw.score === '') return null;      // 빈 값이 0점으로 둔갑하지 않게
  const max = Number(raw.max) > 0 ? Number(raw.max) : HEALTH_MAX;
  const n = Number(raw.score);
  if (!Number.isFinite(n)) return null;
  const score = Math.max(0, Math.min(max, Math.round(n * 10) / 10));
  const counts = { ...EMPTY_COUNTS, ...(raw.counts || {}) };
  const penalties = {};
  const rules = HEALTH_RULES.map(r => {
    const count = Number(counts[r.key]) || 0;
    const penalty = raw.penalties && raw.penalties[r.key] != null
      ? Number(raw.penalties[r.key]) || 0
      : Math.min(r.cap, count * r.per);
    penalties[r.key] = Math.round(penalty * 100) / 100;
    return { ...r, count, penalty: penalties[r.key] };
  });
  const g = healthGrade(score);
  return {
    score, max,
    grade: raw.grade || g.grade, gradeLabel: raw.gradeLabel || g.label,
    total: Number(raw.total) || Number(total) || 0,
    counts, penalties, rules,
    // details(원문 제목·URL 포함)는 화면에 쓰지 않으므로 번들 health 에서는 들고 오지 않는다
    details: {},
    sharedLinks: (raw.sharedLinks || []).map(x => ({ count: Number(x && x.count) || 0 })),
    totalDeduct: Math.round(rules.reduce((n, r) => n + r.penalty, 0) * 100) / 100,
    source: 'bundle'
  };
}
