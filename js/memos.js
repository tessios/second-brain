/* memos.js — 사용자가 앱에서 만든 빠른 메모·수정·첨부의 오버레이
   주간 번들(second_brain_bundle.json)은 금요일마다 통째로 덮어써진다.
   그래서 사용자의 편집은 별도 파일(second_brain_memos.json)에 '바뀐 필드만' 쌓아 두고,
   동기화할 때 번들 위에 id 기준으로 얹는다(오버레이).
   · origin 'bundle' — 주간 번들에 있던 메모에 남긴 수정. 번들에서 사라지면 되살리지 않는다.
   · origin 'quick'  — 앱에서 새로 쓴 빠른 메모.
   · attachments 는 합집합으로, removedIds 는 '연결 해제' 표시로 따로 합친다
     (한 기기에서 본문을 고치고 다른 기기에서 파일을 붙여도 둘 다 남는다). */

import { normalizeItem, applyClusterOverride, normReviewStatus } from './data.js?v=10';

export const MEMOS_FILE = 'second_brain_memos.json';
export const MEMOS_VERSION = 2;
export const ATTACH_FOLDER = 'SecondBrain-Attachments';
export const MAX_ATTACH_BYTES = 50 * 1024 * 1024;   // 파일 1개 상한 50MB
export const MAX_ATTACH_TOTAL = 120 * 1024 * 1024;   // 메모 1건 합계 120MB
export const MAX_ATTACH_FILES = 10;                 // 메모 1건당 첨부 상한

const str = v => String(v ?? '');
const KEYWORD_MAX = 12;
const TEXT_KEYS = ['title', 'summary', 'body'];
const nowIso = () => new Date().toISOString();

/* 시계가 뒤로 간 기기도 있어 updatedAt 은 항상 앞으로만 간다 */
export function stampAfter(prev) {
  const t = Date.now();
  const p = Date.parse(str(prev)) || 0;
  return new Date(Math.max(t, p + 1)).toISOString();
}

/* ── 값 다듬기 ── */
export function cleanKeywords(list) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach(k => {
    const t = str(k).trim().replace(/^#/, '').slice(0, 24);
    if (t && !out.includes(t)) out.push(t);
  });
  return out.slice(0, KEYWORD_MAX);
}

export function sanitizeAttachments(list) {
  return (Array.isArray(list) ? list : []).map(a => (a && a.id ? {
    id: str(a.id),
    name: str(a.name || '첨부 파일'),
    mimeType: str(a.mimeType || ''),
    size: Number(a.size) || 0,
    webViewLink: str(a.webViewLink || ''),
    uploadedAt: str(a.uploadedAt || '')
  } : null)).filter(Boolean);
}

export function emptyMemos() { return { version: MEMOS_VERSION, updatedAt: '', items: [] }; }

/* 검토 인박스 결과 — 번들 패치(title/summary/body/keywords)와 따로 쌓아 충돌하지 않는다.
   status: approved | hold | pending | '' , cluster: 사람이 고른 성단(빈 값 = 자동) */
export function sanitizeReview(r) {
  if (!r || typeof r !== 'object') return null;
  const status = normReviewStatus(r.status);
  const cluster = str(r.cluster).trim().slice(0, 40);
  const updatedAt = str(r.updatedAt);
  const cleared = r.cleared === true || (!status && !cluster);
  // status·cluster 가 모두 비어도 '초기화했다'는 흔적(cleared)이 있으면 남긴다 —
  // 그래야 다른 기기의 옛 approved/hold 가 병합에서 되살아나지 않는다.
  if (!status && !cluster && r.cleared !== true) return null;
  return { status, cluster, updatedAt, ...(cleared ? { cleared: true } : {}) };
}

/* 어떤 형태로 저장돼 있어도 읽을 수 있게 */
export function sanitizeMemos(raw) {
  if (!raw) return emptyMemos();
  const items = Array.isArray(raw) ? raw : (Array.isArray(raw.items) ? raw.items : []);
  const out = [];
  const seen = new Set();
  items.forEach(it => {
    if (!it || it.id == null) return;
    const id = str(it.id);
    if (!id || seen.has(id)) return;
    seen.add(id);
    const patch = {};
    const p = it.patch && typeof it.patch === 'object' ? it.patch : {};
    TEXT_KEYS.forEach(k => { if (p[k] !== undefined) patch[k] = str(p[k]); });
    if (p.keywords !== undefined) patch.keywords = cleanKeywords(p.keywords);
    out.push({
      id,
      origin: it.origin === 'quick' ? 'quick' : 'bundle',
      patch,
      attachments: sanitizeAttachments(it.attachments),
      removedIds: (Array.isArray(it.removedIds) ? it.removedIds : []).map(str).filter(Boolean).slice(0, 200),
      source: str(it.source),
      kind: str(it.kind),
      date: str(it.date).slice(0, 10),
      time: str(it.time).slice(0, 5),
      deleted: it.deleted === true,
      createdAt: str(it.createdAt),
      updatedAt: str(it.updatedAt),
      patchUpdatedAt: str(it.patchUpdatedAt),
      review: sanitizeReview(it.review)
    });
  });
  return { version: MEMOS_VERSION, updatedAt: str(raw.updatedAt || ''), items: out };
}

export const patchKeys = rec => Object.keys(rec && rec.patch ? rec.patch : {});

/* 검토 결과 병합 — 더 최근에 고친 쪽의 status 를 쓰고, 성단(cluster)은 최신 쪽에 없으면 이전 값을 살린다.
   cleared:true 는 '검토 대기로 되돌렸다'는 뜻이라 옛 approved/hold 를 이긴다. */
function mergeReview(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  const newer = str(b.updatedAt) >= str(a.updatedAt) ? b : a;
  const older = newer === a ? b : a;
  const status = newer.status || '';
  const cluster = newer.cluster || older.cluster || '';
  const cleared = !!newer.cleared && !status && !newer.cluster;
  return { status, cluster, updatedAt: newer.updatedAt || older.updatedAt, ...(cleared ? { cleared: true } : {}) };
}

/* 같은 id 레코드 두 개(원격·로컬)를 하나로 */
function mergeRecord(a, b) {
  if (!a) return b;
  if (!b) return a;
  const newer = str(b.updatedAt) >= str(a.updatedAt) ? b : a;
  const older = newer === a ? b : a;
  const removed = new Set([...(a.removedIds || []), ...(b.removedIds || [])]);
  const att = new Map();
  [...(older.attachments || []), ...(newer.attachments || [])].forEach(x => { if (!att.has(x.id)) att.set(x.id, x); });
  // patch 는 '패치를 마지막으로 고친 시각'으로 고른다 — 검토(승인)만 한 기기의 낡은 patch 가 최신 편집을 덮지 않게
  const pKey = r => str(r && r.patchUpdatedAt);   // 없으면 ''(아주 오래됨) — 검토만 한 레코드의 updatedAt 은 patch 시각이 아니다
  const pNewer = pKey(b) >= pKey(a) ? b : a;
  const pOlder = pNewer === a ? b : a;
  const patch = { ...(pOlder.patch || {}), ...(pNewer.patch || {}) };
  const rec = {
    id: newer.id,
    origin: older.origin === 'quick' || newer.origin === 'quick' ? 'quick' : 'bundle',
    patch,
    attachments: [...att.values()].filter(x => !removed.has(x.id)),
    removedIds: [...removed],
    source: newer.source || older.source,
    kind: newer.kind || older.kind,
    date: newer.date || older.date,
    time: newer.time || older.time,
    deleted: a.deleted || b.deleted,
    createdAt: older.createdAt || newer.createdAt,
    updatedAt: str(newer.updatedAt) >= str(older.updatedAt) ? newer.updatedAt : older.updatedAt,
    patchUpdatedAt: str(pNewer.patchUpdatedAt || ''),
    review: mergeReview(a.review || null, b.review || null)
  };
  return rec;
}

/* 기기 두 대의 오버레이를 합친다. changed=true 면 로컬이 더 새로워 드라이브에 올릴 필요가 있다. */
export function mergeMemos(remote, local) {
  const a = sanitizeMemos(remote), b = sanitizeMemos(local);
  const map = new Map(a.items.map(it => [it.id, it]));
  let changed = false;
  b.items.forEach(it => {
    const cur = map.get(it.id);
    const merged = cur ? mergeRecord(cur, it) : it;
    if (!cur || JSON.stringify(cur) !== JSON.stringify(merged)) changed = true;
    map.set(it.id, merged);
  });
  const stamp = [a.updatedAt, b.updatedAt, nowIso()].filter(Boolean).sort().pop();
  return { state: { version: MEMOS_VERSION, updatedAt: stamp, items: [...map.values()] }, changed };
}

/* ── 번들 + 오버레이 ── */
/* 번들에 실린 첨부(드라이브 기술자료)와 사용자가 앱에서 붙인 첨부를 합친다.
   오버레이 레코드가 첨부를 하나도 안 가졌다고 번들 첨부를 지우면 안 된다. */
function unionAttachments(bundleAtts, userAtts, removedIds) {
  const removed = new Set((Array.isArray(removedIds) ? removedIds : []).map(str));
  const out = new Map();
  [...(Array.isArray(bundleAtts) ? bundleAtts : []), ...(Array.isArray(userAtts) ? userAtts : [])]
    .forEach(a => { if (a && a.id && !removed.has(str(a.id)) && !out.has(str(a.id))) out.set(str(a.id), a); });
  return [...out.values()];
}
/* 오버레이의 검토 결과를 최종 메모에 반영한다 — 승인/보류 상태와 사람이 고른 성단 */
function applyReview(item, review) {
  if (!review) return item;
  if (review.status) item.reviewStatus = normReviewStatus(review.status);
  if (review.cluster) applyClusterOverride(item, review.cluster);
  return item;
}

/* bundleItems: 정규화된 메모, state: sanitizeMemos 결과
   돌려주는 배열이 화면·저장소에 들어갈 최종 메모 목록이다. */
export function overlayItems(bundleItems, state) {
  const s = sanitizeMemos(state);
  const map = new Map((bundleItems || []).map(it => [str(it.id), it]));
  s.items.forEach(rec => {
    if (rec.deleted) { map.delete(rec.id); return; }
    const base = map.get(rec.id);
    if (base) {
      const raw = { ...base };
      TEXT_KEYS.forEach(k => { if (rec.patch[k] !== undefined) raw[k] = rec.patch[k]; });
      const merged = normalizeItem(raw, base.source || 'memo');
      merged.keywords = rec.patch.keywords !== undefined ? cleanKeywords(rec.patch.keywords) : merged.keywords;
      merged.link = base.link || merged.link;
      merged.attachments = unionAttachments(base.attachments, rec.attachments, rec.removedIds);
      applyReview(merged, rec.review);
      merged.edited = true;
      merged.origin = 'bundle';
      map.set(rec.id, merged);
    } else if (rec.origin === 'quick') {
      const merged = normalizeItem({
        id: rec.id,
        source: rec.source || 'memo',
        kind: rec.kind || 'memo',
        title: rec.patch.title || '',
        summary: rec.patch.summary || '',
        body: rec.patch.body || '',
        date: rec.date,
        time: rec.time
      }, 'memo');
      merged.keywords = rec.patch.keywords !== undefined ? cleanKeywords(rec.patch.keywords) : merged.keywords;
      merged.attachments = unionAttachments([], rec.attachments, rec.removedIds);
      applyReview(merged, rec.review);
      merged.edited = true;
      merged.origin = 'quick';
      map.set(rec.id, merged);
    }
    /* origin 'bundle' 인데 번들에 없는 id — 주간 배치에서 빠진 메모다. 새 메모로 되살리지 않는다. */
  });
  return [...map.values()];
}

export function memoRecord(state, id) {
  const s = sanitizeMemos(state);
  return s.items.find(it => it.id === str(id)) || null;
}

/* 편집 폼과 원본을 비교해 '바뀐 필드만' 패치로 */
export function diffPatch(base, form) {
  const patch = {};
  const b = base || {};
  if (str(form.title) !== str(b.title)) patch.title = str(form.title);
  if (str(form.summary) !== str(b.summary || '')) patch.summary = str(form.summary);
  if (str(form.body) !== str(b.body || '')) patch.body = str(form.body);
  const kw = cleanKeywords(form.keywords);
  const bkw = cleanKeywords(b.keywords);
  if (JSON.stringify(kw) !== JSON.stringify(bkw)) patch.keywords = kw;
  return patch;
}

/* ── 파일 표시 도우미 ── */
export function fileKind(a) {
  const name = str(a && (a.name || a.fileName)).toLowerCase();
  const mime = str(a && a.mimeType).toLowerCase();
  if (mime === 'application/pdf' || /\.pdf$/.test(name)) return 'pdf';
  if (/^image\//.test(mime) || /\.(png|jpe?g|gif|webp|heic|heif|bmp)$/.test(name)) return 'image';
  if (/\.(docx?|hwp|hwpx|odt|rtf)$/.test(name) || /word|hwp/.test(mime)) return 'doc';
  if (/\.(xlsx?|csv)$/.test(name) || /spreadsheet|excel/.test(mime)) return 'sheet';
  if (/\.(txt|md|markdown)$/.test(name) || /^text\//.test(mime)) return 'text';
  return 'file';
}

export function sizeText(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n ? `${n}B` : '';
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)}MB`;
}

export function tooBig(file) { return (Number(file && file.size) || 0) > MAX_ATTACH_BYTES; }
