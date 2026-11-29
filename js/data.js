/* data.js — 소스 정의, 가져오기 파서, 키워드 추출 */

export const SOURCES = {
  hemory:    { label: 'Hemory 녹음',   color: '#E9A23B' },
  clovanote: { label: '클로바노트·통화', color: '#B49BFF' },
  keep:      { label: 'Google Keep',   color: '#5BE49B' },
  doc:       { label: '문서·메모',      color: '#68C7F2' },
  memo:      { label: '빠른 메모',      color: '#F08A8A' }
};

export const srcLabel = s => (SOURCES[s] || { label: s }).label;
export const srcColor = s => (SOURCES[s] || { color: '#9aa4b2' }).color;

/* 주제 묶음 규칙 — 키워드가 아래 낱말을 포함하면 대표 주제를 하나 붙인다.
   (형태소 분석 없이 규칙 기반. 필요하면 이 표만 고치면 된다.) */
export const TOPIC_RULES = [
  ['품질보증', ['품질보증', '품질', 'QA', '감사', '시정조치', '개선권고']],
  ['검사', ['검사', '시험', '입회', 'NDT', '비파괴', '성적서']],
  ['교육', ['교육', '훈련', '교안', '강의', '부임']],
  ['용접', ['용접', 'WPS', 'TIG', '배관', '비드']],
  ['자재', ['자재', '수입', '검수', '구매', '납품']],
  ['일정', ['일정', '계획', '스케줄', '납기']],
  ['보고서', ['보고서', '회의록', '문서', '양식']],
  ['시스템', ['데이터', 'PMIS', '시스템', '앱', '플랫폼', 'ICAPS']],
  ['안전', ['안전', '위험', '환경', '보건']],
  ['인증', ['인증', 'ASME', 'CGID', 'API', 'KINS', '위변조']],
  ['협력사', ['협력사', '업체', '견적', '계약']],
  ['자격', ['자격', '심사', '선임']],
  ['프로젝트', ['프로젝트', '기획', '개발', '출시']],
  ['생활', ['가족', '주말', '여행', '숙소', '책', '취미']]
];

function topicsOf(keywords, text) {
  const hay = (keywords.join(' ') + ' ' + (text || '')).toLowerCase();
  const out = [];
  for (const [label, words] of TOPIC_RULES) {
    if (out.length >= 3) break;
    if (words.some(w => hay.includes(w.toLowerCase()))) out.push(label);
  }
  return out;
}

export const NOISE_KW = new Set(['화자 1','화자 2','화자1','화자2','화자','녹음','음성','음성 메모','메모','업무','업무메모','업무 메모','확인','대화','발언','단문','시각','정보 기록','일상','기타','작동','미팅','회의']);

const STOP = new Set(('그리고 그래서 그런데 하지만 그러나 저는 제가 우리 이거 그거 저거 것 수 등 및 좀 더 잘 안 못 왜 뭐 네 예 아니 그럼 이제 아직 다시 계속 정말 너무 많이 같은 이런 저런 그런 있는 없는 합니다 했습니다 입니다 습니다 오늘 내일 어제 지금 여기 거기 그것 이번 다음 지난 때 좀더 조금 잠깐 얘기 이야기 생각 부분 정도 경우 대한 위해 통해 관련 대해서 대하여 그리고서 그리고요 근데 그래가지고 음 어 저기 뭔가 좀더 해서 하는 하고 했다 한다 되는 된다 있는데 없는데 같다 이다 아니다 맞다 그렇다 이렇게 그렇게 저렇게 어떻게 뭐지 뭐야 뭐가 뭘 누가 언제 어디서 왜냐하면 것임 거임 겁니다 것입니다 것 같아요 같습니다 합니다 했고 하고요').split(/\s+/).filter(Boolean));

const SUFFIX = ['으로서', '으로써', '에서는', '에게서', '이라고', '라고는', '에서', '으로', '에게', '까지', '부터', '보다', '처럼', '하고', '한테', '이나', '거나', '지만', '는데', '은', '는', '이', '가', '을', '를', '의', '에', '와', '과', '도', '만', '로', '들', '요'];

function stripKo(w) {
  let out = w;
  for (const s of SUFFIX) {
    if (out.length > s.length + 1 && out.endsWith(s)) { out = out.slice(0, -s.length); break; }
  }
  return out;
}

export function extractKeywords(text, limit = 7) {
  if (!text) return [];
  const tags = [...String(text).matchAll(/#([가-힣A-Za-z0-9_]{2,20})/g)].map(m => m[1]);
  const clean = String(text).replace(/#[가-힣A-Za-z0-9_]+/g, ' ');
  const counts = new Map();
  for (const raw of clean.split(/[^0-9A-Za-z가-힣]+/)) {
    let w = raw.trim();
    if (w.length < 2) continue;
    if (/^\d+$/.test(w)) continue;
    if (/^[A-Za-z]+$/.test(w) && w.length < 4) {
      w = w.toUpperCase();               // ASME, WPS, PMI 같은 약어는 살림
      if (!/^[A-Z]{2,5}$/.test(w)) continue;
    } else if (/[가-힣]/.test(w)) {
      w = stripKo(w);
      if (w.length < 2) continue;
      if (STOP.has(w)) continue;
    } else continue;
    if (STOP.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  const ranked = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .map(([w]) => w);
  return [...new Set([...tags, ...ranked])].slice(0, limit);
}

export function normalizeItem(raw, fallbackSource = 'memo') {
  const id = String(raw.id || raw.uuid || `imp-${Math.random().toString(36).slice(2, 10)}`);
  const text = [raw.title, raw.summary, raw.body, (raw.bullets || []).join(' ')].filter(Boolean).join(' ');
  const keywords = (Array.isArray(raw.keywords) && raw.keywords.length
    ? raw.keywords.map(k => String(k).replace(/^#/, ''))
    : extractKeywords(text))
    .filter(k => k && !NOISE_KW.has(k) && !/^[\d\-()\s]{5,}$/.test(k))
    .slice(0, 8);
  const topics = topicsOf(keywords, (raw.title || '') + ' ' + (raw.summary || ''));
  const date = (raw.date || raw.created || raw.started_at || '').slice(0, 10);
  return {
    id,
    source: raw.source || fallbackSource,
    kind: raw.kind || raw.type || 'memo',
    title: (raw.title || '').trim() || previewText(raw.summary || raw.body) || '제목 없는 메모',
    date,
    time: raw.time || (raw.started_at ? raw.started_at.slice(11, 16) : '') || '',
    duration: Number(raw.duration || raw.duration_sec || 0),
    summary: (raw.summary || raw.one_line || raw.body || '').trim().slice(0, 600),
    bullets: Array.isArray(raw.bullets) ? raw.bullets.slice(0, 6) : [],
    keywords: [...new Set([...topics, ...keywords])].slice(0, 9),
    decisions: Number(raw.decisions || 0),
    actions: Number(raw.actions || 0),
    speakers: Number(raw.speakers || 0),
    path: raw.path || '',
    body: (raw.body || '').trim(),
    importedAt: new Date().toISOString()
  };
}

const previewText = t => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 42);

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

export function stats(items) {
  const sources = new Set(items.map(i => i.source));
  const kw = new Set();
  items.forEach(i => (i.keywords || []).forEach(k => kw.add(k)));
  return { items: items.length, topics: kw.size, sources: sources.size };
}
