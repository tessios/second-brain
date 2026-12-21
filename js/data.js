/* data.js — 소스 정의, 가져오기 파서, 주제·키워드 정리 */

import { tagItem, topicsOf, extractKeywords as extractKw, topicColor, FALLBACK_TOPIC } from './topics.js?v=8';

export { extractKw as extractKeywords };
export { topicColor, topicsOf, FALLBACK_TOPIC };

export const SOURCES = {
  hemory:    { label: 'Hemory 녹음',    color: '#E9A23B' },
  clovanote: { label: '클로바노트·통화', color: '#B49BFF' },
  keep:      { label: 'Google Keep',    color: '#5BE49B' },
  doc:       { label: '문서·메모',       color: '#68C7F2' },
  card:      { label: '명함',           color: '#E9D6A5' },
  memo:      { label: '빠른 메모',       color: '#F08A8A' }
};

/* 번들·가져오기 파일마다 다르게 적히는 소스 이름을 하나로 모은다.
   (클로바노트 번들은 'clova'로 오고, 통화녹음은 'clovanote'로 와서 범례에서 242건이 빠지던 문제)
   명함은 source "card"(business_card·contact·명함)로 오고, 모르는 이름은 'memo'로 떨어진다. */
const SOURCE_ALIAS = {
  clova: 'clovanote', 'clova-note': 'clovanote', clovanotes: 'clovanote', call: 'clovanote', 통화: 'clovanote',
  hemory: 'hemory', recording: 'hemory', 'hemory-rec': 'hemory',
  keep: 'keep', 'google-keep': 'keep',
  card: 'card', cards: 'card', 'business-card': 'card', business_card: 'card', contact: 'card', 명함: 'card',
  doc: 'doc', document: 'doc', docs: 'doc', file: 'doc',
  memo: 'memo', note: 'memo', quick: 'memo', text: 'memo', txt: 'memo'
};

export const normSource = s => {
  const k = String(s || '').trim().toLowerCase();
  return SOURCE_ALIAS[k] || (SOURCES[k] ? k : 'memo');
};

export const srcLabel = s => (SOURCES[s] || { label: s }).label;
export const srcColor = s => (SOURCES[s] || { color: '#9aa4b2' }).color;

const NOISE_KW = new Set(['화자 1', '화자 2', '화자1', '화자2', '화자', '녹음', '음성', '음성 메모', '메모', '업무', '업무메모', '업무 메모', '확인', '대화', '발언', '단문', '시각', '정보 기록', '일상', '기타', '작동', '미팅', '회의']);

export function normalizeItem(raw, fallbackSource = 'memo') {
  const id = String(raw.id || raw.uuid || `imp-${Math.random().toString(36).slice(2, 10)}`);
  const text = [raw.title, raw.summary, raw.body, (raw.bullets || []).join(' '), raw.transcript].filter(Boolean).join(' ');
  const title = (raw.title || '').trim();
  // 제목에 나온 주제어는 두 배로 세게 (요약·본문은 회담체가 많아 흐릿하다)
  const tagged = tagItem(raw, [title, title, raw.summary, (raw.bullets || []).join(' '), raw.body, raw.transcript].filter(Boolean).join(' '));
  const keywords = tagged.keywords.filter(k => k && !NOISE_KW.has(k) && !/^[\d\-()\s]{5,}$/.test(k)).slice(0, 8);
  const date = (raw.date || raw.created || raw.started_at || '').slice(0, 10);
  return {
    id,
    source: normSource(raw.source || fallbackSource),
    kind: raw.kind || raw.type || 'memo',
    title: title || previewText(raw.summary || raw.body) || '제목 없는 메모',
    date,
    time: raw.time || (raw.started_at ? raw.started_at.slice(11, 16) : '') || '',
    duration: Number(raw.duration || raw.duration_sec || 0),
    summary: (raw.summary || raw.one_line || raw.body || '').trim().slice(0, 600),
    bullets: Array.isArray(raw.bullets) ? raw.bullets.slice(0, 6) : [],
    topics: tagged.topics,
    topicScores: tagged.scores.slice(0, 3),
    cluster: tagged.topics[0] || FALLBACK_TOPIC.label,
    manualCluster: false,          // 사람이 성단을 직접 고정했는지 (applyClusterOverride)
    reviewStatus: normReviewStatus(raw.review_status || raw.reviewStatus),
    keywords,
    decisions: Number(raw.decisions || 0),
    actions: Number(raw.actions || 0),
    speakers: Number(raw.speakers || 0),
    path: raw.path || '',
    body: (raw.body || '').trim(),
    // 번들에 실린 드라이브 파일 연결(기술자료)·블로그 원문 링크를 패널에서 바로 열 수 있게 남긴다
    link: String(raw.link || raw.url || ''),
    attachments: (Array.isArray(raw.attachments) ? raw.attachments : [])
      .filter(a => a && (a.webViewLink || a.id))
      .map(a => ({
        id: String(a.id || a.name || 'file'),
        name: String(a.name || '첨부 파일'),
        mimeType: String(a.mimeType || ''),
        size: Number(a.size) || 0,
        webViewLink: String(a.webViewLink || ''),
        uploadedAt: String(a.uploadedAt || '')
      })),
    importedAt: new Date().toISOString()
  };
}

const previewText = t => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 42);

export const normReviewStatus = s => {
  const v = String(s || '').trim().toLowerCase();
  return (v === 'approved' || v === 'hold' || v === 'pending') ? v : '';
};

/* 사람이 검토 인박스에서 고른 성단으로 항목을 고정한다 (자동 분류보다 우선). */
export function applyClusterOverride(it, label) {
  const c = String(label || '').trim().slice(0, 40);
  if (!c || !it) return it;
  const rest = (it.topicScores || []).filter(t => t.label !== c);
  it.topicScores = [{ label: c, score: 9999 }, ...rest].slice(0, 3);
  it.topics = [c, ...(it.topics || []).filter(t => t !== c)].slice(0, 3);
  it.cluster = c;
  it.manualCluster = true;
  return it;
}

/* ── Google Keep Takeout JSON ── */
export function parseKeepJson(data) {
  const arr = Array.isArray(data) ? data : (data.notes || data.items || []);
  return arr.filter(n => !n.isTrashed).map(n => {
    const ts = Number(n.createdTimestampUsec || n.userEditedTimestampUsec || 0) / 1e6;
    const d = ts ? new Date(ts) : null;
    const labels = (n.labels || []).map(l => l.name || l).filter(Boolean);
    const text = [n.textContent, (n.listContent || []).map(i => i.text).join(' ')].filter(Boolean).join('\n');
    const title = (n.title || '').trim() || previewText(text) || 'Keep 메모';
    return normalizeItem({
      id: 'keep-' + (n.id || title),
      source: 'keep', kind: 'memo', title,
      date: d ? d.toISOString().slice(0, 10) : '',
      time: d ? d.toTimeString().slice(0, 5) : '',
      summary: text.slice(0, 300),
      body: text,
      keywords: labels.length ? labels : undefined
    }, 'keep');
  });
}

/* ── Google Keep Takeout HTML ── */
export function parseKeepHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = [];
  doc.querySelectorAll('.note').forEach(el => {
    const heading = el.querySelector('.heading')?.textContent?.trim() || '';
    const title = el.querySelector('.title')?.textContent?.trim() || '';
    const content = el.querySelector('.content')?.textContent?.trim() || '';
    if (!heading && !title && !content) return;
    const labels = [...el.querySelectorAll('.label')].map(l => l.textContent.trim()).filter(Boolean);
    out.push(normalizeItem({
      id: 'keep-' + (title || heading || content).slice(0, 40),
      source: 'keep', kind: 'memo',
      title: title || heading || previewText(content) || 'Keep 메모',
      summary: content, body: content,
      keywords: labels.length ? labels : undefined
    }, 'keep'));
  });
  return out;
}

/* ── 번들 JSON (내보내기 파일 / 로컬 번들) ── */
export function parseBundle(data) {
  const items = Array.isArray(data) ? data : (data.items || []);
  return items.map(it => normalizeItem(it, it.source || 'doc'))
    .filter(it => it.title || it.summary);
}

/* ── 클로바노트/일반 텍스트: 파일 1개 = 노트 1개 ── */
export function parseText(text, filename = '가져온 메모') {
  const dateMatch = (filename + ' ' + text.slice(0, 200)).match(/(20\d{2})[.\-년\s]?\s?(\d{1,2})[.\-월\s]?\s?(\d{1,2})/);
  const date = dateMatch
    ? `${dateMatch[1]}-${String(dateMatch[2]).padStart(2, '0')}-${String(dateMatch[3]).padStart(2, '0')}`
    : new Date().toISOString().slice(0, 10);
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const first = lines[0] || '';
  const title = first.length <= 50 && lines.length > 1 ? first : filename.replace(/\.[^.]+$/, '');
  const body = (first === title ? lines.slice(1) : lines).join('\n');
  return [normalizeItem({
    id: 'txt-' + filename + '-' + text.length,
    source: /클로바|clova/i.test(filename) ? 'clovanote' : 'memo',
    kind: /clova|회의|meeting/i.test(filename) ? 'meeting' : 'memo',
    title, date, summary: body.slice(0, 400), body
  })];
}

export async function parseFile(file) {
  const name = file.name || '';
  const text = await file.text();
  if (/\.json$/i.test(name)) {
    const data = JSON.parse(text);
    if (Array.isArray(data) || data.items) return parseBundle(data);
    if (Array.isArray(data.notes) || data[0]?.title !== undefined) return parseKeepJson(data);
    return parseBundle(data);
  }
  if (/\.html?$/i.test(name)) {
    const keep = parseKeepHtml(text);
    return keep.length ? keep : parseText(text.replace(/<[^>]+>/g, ' '), name);
  }
  return parseText(text, name);
}

/* 소스별 건수(범례·칩) — 합이 전체와 같아야 한다 */
export function sourceCounts(items) {
  const m = new Map();
  items.forEach(i => m.set(i.source, (m.get(i.source) || 0) + 1));
  return m;
}

export function topicCounts(items) {
  const m = new Map();
  items.forEach(i => {
    const t = (i.topics && i.topics[0]) || FALLBACK_TOPIC.label;
    m.set(t, (m.get(t) || 0) + 1);
  });
  return m;
}

/* 데이터 기반 불용어: 전체의 25% 넘게 등장하거나 여러 성단에 퍼진 키워드는 검색 가치가 없다 */
export function pruneKeywords(items) {
  const N = Math.max(items.length, 1);
  const df = new Map(), clusters = new Map();
  items.forEach(it => {
    const cl = it.cluster || '';
    new Set(it.keywords || []).forEach(k => {
      df.set(k, (df.get(k) || 0) + 1);
      if (!clusters.has(k)) clusters.set(k, new Set());
      clusters.get(k).add(cl);
    });
  });
  const drop = new Set();
  for (const [k, n] of df) {
    if (n / N > 0.25 && n >= 4) drop.add(k);
    else if ((clusters.get(k)?.size || 0) >= 8) drop.add(k);
  }
  if (!drop.size) return 0;
  items.forEach(it => { it.keywords = (it.keywords || []).filter(k => !drop.has(k)); });
  return drop.size;
}

export function stats(items) {
  const sources = new Set(items.map(i => i.source));
  const topics = new Set(items.map(i => i.cluster || FALLBACK_TOPIC.label));
  return { items: items.length, topics: topics.size, sources: sources.size };
}
