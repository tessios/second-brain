/* graph.js — 은하수형 지식 지도 (Canvas 2D, 의존성 없음)
   공개 API: buildGraph(items, opts) / createGraph(canvas, graph, opts)

   설계 요점
   - 성단(주제)을 3D 구면 위에 고르게 깔고, 메모 별은 그 둘레의 구면에 흩뿌린다.
   - 원근 투영으로 앞쪽 성단은 크고 선명하게, 뒤쪽 성단은 작고 은은하게.
   - 은은한 자동 회전 + 드래그/스와이프 회전 + 휠·핀치 확대. 성단을 누르면 정면으로 돌아오며 확대.
   - 큰 라벨은 성단만: 반투명 캡슐 배지(컬러 도트 + 주제 + 건수). LOD로 개수를 조절.
   - 연결선은 성단 색을 따라 아주 가늘게, 선택하면 그 이웃만 선명해진다. */

const TAU = Math.PI * 2;
const GOLDEN = 2.39996;
const R = 1000;          // 구면 반지름(월드 단위)
const CAM = 3.05;        // 카메라 거리 = R * CAM (원근)
const D = R * CAM;
const LIMB = CAM / Math.sqrt(CAM * CAM - 1);   // 실루엣 보정 (구의 겉면이 화면에 비치는 반지름 배율)

/* ── 그래프 만들기 ── */
export function buildGraph(items, { maxHubs = 26, minShared = 2, topK = 2 } = {}) {
  const tcount = new Map();
  items.forEach(it => (it.topics || []).forEach(t => tcount.set(t, (tcount.get(t) || 0) + 1)));

  // 라벨의 건수는 "이 성단에 속한 메모 수"(대표 주제 기준) — 소스·탐색 화면의 숫자와 같게
  const primary = new Map();
  items.forEach(it => { const t = (it.topics || [])[0]; if (t) primary.set(t, (primary.get(t) || 0) + 1); });

  const minHubSize = items.length >= 100 ? 1 : 2;
  // 사람이 검토 인박스에서 직접 고른 성단(manualCluster)은 건수가 적어도 성단으로 살린다
  const manualHubs = new Set(items.filter(it => it.manualCluster && (it.topics || [])[0]).map(it => it.topics[0]));
  const ranked = [...tcount.entries()]
    .filter(([label, c]) => label && (c >= minHubSize || manualHubs.has(label)))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const chosen = ranked.slice(0, maxHubs);
  // 사람이 고른 수동 성단은 상한(maxHubs) 밖이어도 살린다
  const chosenLabels = new Set(chosen.map(([label]) => label));
  for (const [label] of ranked) {
    if (manualHubs.has(label) && !chosenLabels.has(label)) { chosen.push([label, tcount.get(label) || 1]); chosenLabels.add(label); }
  }
  const hubLabels = chosen
    .map(([label, count]) => ({ label, count: Math.max(primary.get(label) || 0, 1) }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const noTopic = items.filter(it => !(it.topics || []).length).length;
  if (noTopic && !hubLabels.some(h => h.label === '기타·기록')) hubLabels.push({ label: '기타·기록', count: noTopic });
  const hubSet = new Set(hubLabels.map(h => h.label));
  const hubId = label => 't:' + label;

  const nodes = hubLabels.map(h => ({
    id: hubId(h.label), label: h.label, hub: true, cluster: h.label, weight: h.count, source: 'hub'
  }));
  const links = [];

  items.forEach(it => {
    const scored = (it.topicScores || []).filter(t => hubSet.has(t.label));
    const top = scored.length ? scored[0].score : 1;
    const topics = scored.filter(t => t.score >= top * 0.62).map(t => t.label).slice(0, 2);
    const cluster = topics[0] || '기타·기록';
    const id = String(it.id);
    nodes.push({ id, label: it.title || '제목 없음', hub: false, source: it.source, cluster, data: it, topics });
    scored.forEach((t, i) => {
      if (!topics.includes(t.label)) return;
      if (i > 0 && t.score < top * 0.85) return;
      links.push({ source: id, target: hubId(t.label), kind: i === 0 ? 'topic' : 'bridge', w: i === 0 ? 1 : 0.45 });
    });
  });

  const df = new Map();
  items.forEach(it => new Set(it.keywords || []).forEach(k => df.set(k, (df.get(k) || 0) + 1)));
  const N = Math.max(items.length, 1);
  const ok = k => { const n = df.get(k) || 0; return n >= 2 && n / N <= 0.22; };
  const idf = k => Math.log(N / (df.get(k) || N));
  const byCluster = new Map();
  items.forEach((it, i) => {
    const c = (it.topics || [])[0] || '∅';
    if (!byCluster.has(c)) byCluster.set(c, []);
    byCluster.get(c).push(i);
  });
  for (const idx of byCluster.values()) {
    const keep = [];
    for (let a = 0; a < idx.length; a++) {
      const i = idx[a];
      const A = new Set((items[i].keywords || []).filter(ok));
      if (!A.size) continue;
      let best = [];
      for (let b = a + 1; b < idx.length; b++) {
        const j = idx[b];
        const shared = [...new Set(items[j].keywords || [])].filter(k => A.has(k));
        if (shared.length < minShared) continue;
        const s = shared.reduce((acc, k) => acc + idf(k), 0);
        if (s > 1.1) best.push([j, s]);
      }
      best.sort((x, y) => y[1] - x[1]).slice(0, topK)
        .forEach(([j, s]) => keep.push({ source: String(items[i].id), target: String(items[j].id), kind: 'link', w: Math.min(1, s / 3), dist: 34 }));
    }
    links.push(...keep);
  }

  return { nodes, links, hubs: nodes.filter(n => n.hub) };
}

/* ── 렌더러 ── */
export function createGraph(canvas, graph, opt = {}) {
  const o = {
    font: 'system-ui, -apple-system, "Segoe UI", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif',
    mono: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace',
    colorOf: n => n.color || '#8892a4',
    spin: 0.052,              // 자동 회전 속도 (rad/s)
    ...opt
  };
  const { nodes, links } = graph;
  const ctx = canvas.getContext('2d');
  const ac = new AbortController(), sig = { signal: ac.signal };
  const byId = new Map(nodes.map(n => [n.id, n]));

  const L = links.map(l => ({ ...l })).filter(l => byId.get(l.source) && byId.get(l.target));
  L.forEach(l => { l.s = byId.get(l.source); l.t = byId.get(l.target); });
  const nbr = new Map(nodes.map(n => [n.id, new Set()]));
  L.forEach(l => { nbr.get(l.s.id).add(l.t.id); nbr.get(l.t.id).add(l.s.id); });

  const hubs = nodes.filter(n => n.hub);
  const items = nodes.filter(n => !n.hub);
  const hubOf = new Map(hubs.map(h => [h.cluster, h]));
  const nH = hubs.length || 1;
  // 메모가 적을 때는 성단 하나하나가 크게 보이도록
  const sparse = items.length < 90 ? 1.55 : items.length < 180 ? 1.22 : 1;

  /* ── 1. 성단 안 별들의 2D 오프셋: 구면 위에 그대로 입히는 성단 모양 ── */
  const perCluster = new Map();
  items.forEach(n => {
    if (!perCluster.has(n.cluster)) perCluster.set(n.cluster, []);
    perCluster.get(n.cluster).push(n);
  });
  for (const [label, list] of perCluster) {
    const hub = hubOf.get(label);
    const lobe = hub ? (18 + 7.3 * Math.sqrt(hub.weight || 1)) * sparse : 20 * sparse;
    const seed = (label.charCodeAt(0) % 97) * 0.13;
    // 작은 성단 무더기 여러 개로 나눠 별무리처럼 보이게
    const kc = Math.max(1, Math.min(6, Math.round(Math.sqrt(list.length) / 1.7)));
    const clumps = [];
    for (let c = 0; c < kc; c++) {
      const a = c * GOLDEN * 1.3 + seed * 2.1;
      const rr = kc === 1 ? 0 : lobe * 0.52 * Math.sqrt((c + 0.35) / kc);
      const size = lobe * (0.34 + 0.2 * (((c * 7) % 5) / 4));
      clumps.push({ x: Math.cos(a) * rr, y: Math.sin(a) * rr * 0.86, s: size });
    }
    list.forEach((n, idx) => {
      const c = clumps[idx % kc];
      const local = Math.floor(idx / kc) + 0.5;
      const per = Math.ceil(list.length / kc);
      const q = Math.min(1, local / per);
      const j1 = ((idx * 73) % 17) / 17, j2 = ((idx * 41) % 13) / 13;
      const r = c.s * Math.pow(q, 0.58) * (0.72 + 0.5 * j1);
      const a = idx * GOLDEN + seed + (j2 - 0.5) * 0.7;
      const ex = 1 + 0.24 * Math.sin(seed * 5.1 + idx * 0.7), ey = 0.82 + 0.22 * Math.cos(seed * 3.7 + idx * 0.5);
      n.ox = (c.x + Math.cos(a) * r * ex) / lobe;
      n.oy = (c.y + Math.sin(a) * r * ey) / lobe;
      n.lobe = lobe;
    });
  }

  /* 성단 안 메모끼리 이웃 연결 (오프셋 평면에서 가까운 것끼리) */
  for (const [label, list] of perCluster) {
    const seen = new Set();
    for (const a of list) {
      const near = list.filter(b => b !== a)
        .map(b => ({ b, d: (a.ox - b.ox) ** 2 + (a.oy - b.oy) ** 2 }))
        .sort((p, q) => p.d - q.d).slice(0, 3);
      for (const { b, d } of near) {
        if (d > 0.52) continue;
        const key = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
        if (seen.has(key)) continue;
        seen.add(key);
        L.push({ source: a.id, target: b.id, kind: 'mesh', s: a, t: b, w: 0.6 });
        nbr.get(a.id).add(b.id); nbr.get(b.id).add(a.id);
      }
    }
  }

  /* ── 2. 성단을 구면에 고르게 깔기 (피보나치 분포 + 서로 밀어내기) ── */
  const ordered = [...hubs].sort((a, b) => (b.weight || 0) - (a.weight || 0));
  const dot3 = (a, b) => Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const norm = v => { const m = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= m; v[1] /= m; v[2] /= m; return v; };
  ordered.forEach((h, i) => {
    const y = 1 - ((i + 0.5) / nH) * 2;
    const rr = Math.sqrt(Math.max(0, 1 - y * y));
    const phi = i * GOLDEN;
    h.u = [Math.cos(phi) * rr, y, Math.sin(phi) * rr];
    h.cap = (0.088 + 0.024 * Math.sqrt(h.weight || 1)) * (items.length < 90 ? 1.4 : 1);
  });
  for (let pass = 0; pass < 240; pass++) {
    for (let i = 0; i < nH; i++) {
      for (let j = i + 1; j < nH; j++) {
        const a = ordered[i], b = ordered[j];
        const dm = dot3(a.u, b.u);
        const ang = Math.acos(dm);
        const need = (a.cap + b.cap) * 1.35;
        if (ang >= need) continue;
        let t;
        if (ang < 1e-3) { t = Math.abs(a.u[0]) > 0.9 ? [0, 0, 1] : [1, 0, 0]; }
        else t = norm([b.u[0] - a.u[0] * dm, b.u[1] - a.u[1] * dm, b.u[2] - a.u[2] * dm]);
        const push = (need - ang) * 0.5 * (pass < 70 ? 0.62 : 0.34);
        a.u = norm([a.u[0] - t[0] * push, a.u[1] - t[1] * push, a.u[2] - t[2] * push]);
        b.u = norm([b.u[0] + t[0] * push, b.u[1] + t[1] * push, b.u[2] + t[2] * push]);
      }
    }
  }

  const basis = u => {
    const ref = Math.abs(u[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = norm([
      ref[1] * u[2] - ref[2] * u[1],
      ref[2] * u[0] - ref[0] * u[2],
      ref[0] * u[1] - ref[1] * u[0]
    ]);
    const e2 = [
      u[1] * e1[2] - u[2] * e1[1],
      u[2] * e1[0] - u[0] * e1[2],
      u[0] * e1[1] - u[1] * e1[0]
    ];
    return [e1, e2];
  };

  // 성단마다 구 안쪽 껍질에서 바깥 껍질까지 깊이를 달리해, 구가 속이 찬 별구름처럼 보이게
  ordered.forEach((h, i) => {
    h.rad = R * (0.60 + 0.40 * (((i + 1) * 0.6180339887) % 1));
    h.p3 = [h.u[0] * h.rad, h.u[1] * h.rad, h.u[2] * h.rad];
  });
  hubs.forEach(h => { if (!h.rad) h.rad = R; });
  const hubIdx = new Map(hubs.map((h, i) => [h, i]));
  for (const [label, list] of perCluster) {
    const hub = hubOf.get(label);
    const u = hub ? hub.u : [0, 1, 0];
    const [e1, e2] = basis(u);
    const hr = hub ? hub.rad : R;
    const tan = Math.tan(hub ? hub.cap : 0.16) * 1.06;
    list.forEach((n, idx) => {
      const t1 = n.ox * tan, t2 = n.oy * tan;
      const d = norm([
        u[0] + e1[0] * t1 + e2[0] * t2,
        u[1] + e1[1] * t1 + e2[1] * t2,
        u[2] + e1[2] * t1 + e2[2] * t2
      ]);
      // 성단 안 별들도 조금씩 깊이를 달리해 별무리가 두께를 가지게
      const j = ((idx * 29 + (label.charCodeAt(0) || 7)) % 23) / 23;
      const rho = hr * (0.93 + 0.09 * j);
      n.p3 = [d[0] * rho, d[1] * rho, d[2] * rho];
    });
  }

  /* ── 3. 별 크기·밝기 ── */
  const degOf = n => nbr.get(n.id).size;
  nodes.forEach((n, i) => {
    if (n.hub) { n.r = 2.6; return; }
    const h1 = ((i * 37) % 23) / 23, h2 = ((i * 61) % 19) / 19;
    n.r = (1.5 + Math.min(2.2, 0.6 * Math.sqrt(degOf(n)))) * (0.72 + 0.62 * h1);
    n.tw = 0.55 + 0.45 * h2;
  });

  /* ── 상태 ── */
  const view = { k: 0.4, x: 0, y: 0 };
  let fitK = 0.4;
  let W = 0, H = 0, dpr = 1;
  let yaw = -0.62, pitch = -0.30;
  // 처음 화면: 가장 큰 성단이 가운데 오도록 돌려 놓고 시작한다
  {
    const cands = hubs.slice().sort((a, b) => (b.weight || 0) - (a.weight || 0));
    // 극 쪽에 붙은 성단보다, 적당한 위도에 있는 큰 성단을 정면에 두면 화면이 고르다
    const h0 = cands.find(h => Math.abs(h.u[1]) <= 0.52) || cands[0];
    if (h0) {
      yaw = Math.atan2(-h0.u[0], h0.u[2]);
      pitch = Math.max(-0.6, Math.min(0.35, Math.atan2(h0.u[1], Math.hypot(h0.u[0], h0.u[2]) || 1e-6)));
    }
  }
  let yawVel = 0, pitchVel = 0;
  let auto = true, dragging = false, anim = null, last = 0, now = 0;
  let selected = null, hovered = null, match = null;
  let labelMode = 'browse';
  let raf = 0;
  const on = {};
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  if (reduceMotion) auto = false;

  const visible = n => !match || match.has(n.id);
  const litSet = new Set();
  const focusOf = () => selected || hovered;
  const clampP = v => Math.max(-1.32, Math.min(1.32, v));

  let cosY = 1, sinY = 0, cosP = 1, sinP = 0;
  function setRot() {
    cosY = Math.cos(yaw); sinY = Math.sin(yaw);
    cosP = Math.cos(pitch); sinP = Math.sin(pitch);
  }

  /* ── 별하늘 (구 바깥 먼 별들 — 구가 돌면 함께 시차를 만든다) ── */
  let seed = 20261206;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 540 }, () => {
    const y = rnd() * 2 - 1, a = rnd() * TAU, rr = Math.sqrt(Math.max(0, 1 - y * y));
    return { u: [Math.cos(a) * rr, y, Math.sin(a) * rr], r: 0.4 + rnd() * 1.25, a: 0.06 + rnd() * 0.28, tw: rnd() * TAU };
  });

  /* ── 색 도우미 ── */
  const hexA = (hex, a) => {
    const h = String(hex).replace('#', '');
    const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const r = parseInt(n.slice(0, 2), 16) || 0, g = parseInt(n.slice(2, 4), 16) || 0, b = parseInt(n.slice(4, 6), 16) || 0;
    return `rgba(${r},${g},${b},${a})`;
  };
  const mixWhite = (hex, t = 0.45) => {
    const h = String(hex).replace('#', '');
    const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const r = parseInt(n.slice(0, 2), 16) || 0, g = parseInt(n.slice(2, 4), 16) || 0, b = parseInt(n.slice(4, 6), 16) || 0;
    const f = v => Math.round(v + (255 - v) * t);
    return `rgb(${f(r)},${f(g)},${f(b)})`;
  };
  const roundRect = (c, x, y, w, h, r) => {
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  };
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  /* ── 점 글로우 스프라이트 (색마다 한 번만) ── */
  const sprites = new Map();
  function sprite(color) {
    if (sprites.has(color)) return sprites.get(color);
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, hexA(color, 0.98));
    gr.addColorStop(0.1, hexA(color, 0.6));
    gr.addColorStop(0.3, hexA(color, 0.24));
    gr.addColorStop(0.6, hexA(color, 0.07));
    gr.addColorStop(1, hexA(color, 0));
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    sprites.set(color, c);
    return c;
  }

  const labelBoxes = [];
  const itemOrder = items.slice();

  /* ── 배경 (한 번 만들어 두고 매 프레임 복사) ── */
  let bgCv = null, bgW = 0, bgH = 0;
  function buildSky() {
    if (bgCv && bgW === W && bgH === H) return;
    bgW = W; bgH = H;
    bgCv = document.createElement('canvas');
    bgCv.width = Math.max(1, Math.round(W * dpr));
    bgCv.height = Math.max(1, Math.round(H * dpr));
    const c = bgCv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bg = c.createRadialGradient(W * 0.5, H * 0.42, 0, W * 0.5, H * 0.52, Math.max(W, H) * 0.82);
    bg.addColorStop(0, '#0a0c14');
    bg.addColorStop(0.55, '#07080e');
    bg.addColorStop(1, '#030409');
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    const neb = (cx, cy, rr, col, al) => {
      const g = c.createRadialGradient(cx, cy, 0, cx, cy, rr);
      g.addColorStop(0, hexA(col, al));
      g.addColorStop(1, hexA(col, 0));
      c.fillStyle = g;
      c.beginPath(); c.arc(cx, cy, rr, 0, TAU); c.fill();
    };
    neb(W * 0.2, H * 0.16, Math.max(W, H) * 0.4, '#5b6bd6', 0.045);
    neb(W * 0.86, H * 0.82, Math.max(W, H) * 0.42, '#7a4bb0', 0.035);
    neb(W * 0.7, H * 0.2, Math.max(W, H) * 0.3, '#2f6b8f', 0.03);
  }

  function drawStars(t) {
    const cx = view.x, cy = view.y;
    const ks = Math.max(W, H) * 0.62;
    ctx.fillStyle = '#e2eaff';
    for (const s of stars) {
      const [x, y, z] = s.u;
      const x1 = x * cosY + z * sinY;
      const z1 = -x * sinY + z * cosY;
      const y2 = y * cosP - z1 * sinP;
      const sx = cx + x1 * ks, sy = cy + y2 * ks;
      if (sx < -4 || sx > W + 4 || sy < -4 || sy > H + 4) continue;
      const tw = 0.72 + 0.28 * Math.sin(s.tw + t * 0.0007);
      ctx.globalAlpha = s.a * tw;
      const rr = s.r;
      if (rr < 1.25) ctx.fillRect(sx - rr, sy - rr, rr * 2, rr * 2);
      else { ctx.beginPath(); ctx.arc(sx, sy, rr, 0, TAU); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
  }

  /* ── 구의 몸통·림·대기 (반지름이 바뀔 때만 다시 그림) ── */
  let globeCv = null, hazeCv = null, globeR = -1;
  function buildGlobe(rad) {
    if (globeCv && Math.abs(globeR - rad) < 1.2) return;
    globeR = rad;
    const size = rad * 2 * 1.2;
    const mk = () => {
      const cv = document.createElement('canvas');
      cv.width = cv.height = Math.max(4, Math.round(size * dpr));
      const g = cv.getContext('2d');
      const sc = cv.width / size;
      g.setTransform(sc, 0, 0, sc, size / 2 * sc, size / 2 * sc);
      return [cv, g];
    };
    let [cv, g] = mk();
    // 구 내부: 뒤쪽 별을 은은하게 덮는 반투명 어둠 (가장자리로 갈수록 옅게)
    let gr = g.createRadialGradient(0, -rad * 0.1, rad * 0.02, 0, 0, rad);
    gr.addColorStop(0, 'rgba(5,6,12,0.38)');
    gr.addColorStop(0.55, 'rgba(5,7,14,0.31)');
    gr.addColorStop(0.85, 'rgba(7,9,18,0.15)');
    gr.addColorStop(1, 'rgba(9,11,22,0.01)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(0, 0, rad, 0, TAU); g.fill();
    // 아주 옅은 중심 핵 (별구름의 무게중심)
    gr = g.createRadialGradient(0, 0, 0, 0, 0, rad * 0.55);
    gr.addColorStop(0, 'rgba(120,140,235,0.10)');
    gr.addColorStop(0.5, 'rgba(110,125,225,0.035)');
    gr.addColorStop(1, 'rgba(100,120,220,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(0, 0, rad, 0, TAU); g.fill();
    // 위쪽에서 비치는 아주 옅은 빛
    gr = g.createRadialGradient(-rad * 0.34, -rad * 0.42, 0, -rad * 0.34, -rad * 0.42, rad * 1.05);
    gr.addColorStop(0, 'rgba(150,170,255,0.07)');
    gr.addColorStop(0.45, 'rgba(120,140,240,0.022)');
    gr.addColorStop(1, 'rgba(120,140,240,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(0, 0, rad, 0, TAU); g.fill();
    // 구 밖의 대기광
    gr = g.createRadialGradient(0, 0, rad * 0.94, 0, 0, rad * 1.18);
    gr.addColorStop(0, 'rgba(110,128,230,0)');
    gr.addColorStop(0.45, 'rgba(110,128,230,0.055)');
    gr.addColorStop(0.72, 'rgba(150,128,230,0.045)');
    gr.addColorStop(1, 'rgba(90,100,190,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(0, 0, rad * 1.18, 0, TAU); g.fill();
    // 림(테두리)
    const rim = g.createLinearGradient(-rad * 0.8, -rad, rad * 0.7, rad);
    rim.addColorStop(0, 'rgba(214,224,255,0.30)');
    rim.addColorStop(0.35, 'rgba(150,168,255,0.07)');
    rim.addColorStop(0.66, 'rgba(178,150,255,0.17)');
    rim.addColorStop(1, 'rgba(140,160,255,0.05)');
    g.beginPath(); g.arc(0, 0, rad, 0, TAU);
    g.strokeStyle = rim; g.lineWidth = 1; g.stroke();
    g.beginPath(); g.arc(0, 0, rad, 0, TAU);
    g.strokeStyle = 'rgba(150,166,255,0.05)'; g.lineWidth = 7; g.stroke();
    g.beginPath(); g.arc(0, 0, rad + 3.4, 0, TAU);
    g.strokeStyle = 'rgba(140,158,255,0.03)'; g.lineWidth = 12; g.stroke();
    globeCv = cv;

    // 앞쪽 공기층: 가장자리를 살짝 눌러 구의 입체를 살린다
    let hz;
    [hazeCv, hz] = mk();
    gr = hz.createRadialGradient(0, 0, rad * 0.74, 0, 0, rad * 1.0);
    gr.addColorStop(0, 'rgba(6,8,16,0)');
    gr.addColorStop(0.62, 'rgba(6,8,16,0.06)');
    gr.addColorStop(0.9, 'rgba(8,10,22,0.22)');
    gr.addColorStop(1, 'rgba(8,10,22,0.30)');
    hz.fillStyle = gr;
    hz.beginPath(); hz.arc(0, 0, rad, 0, TAU); hz.fill();
    gr = hz.createRadialGradient(0, 0, rad * 0.9, 0, 0, rad * 1.0);
    gr.addColorStop(0, 'rgba(150,175,255,0)');
    gr.addColorStop(0.72, 'rgba(150,175,255,0.05)');
    gr.addColorStop(1, 'rgba(170,190,255,0)');
    hz.fillStyle = gr;
    hz.beginPath(); hz.arc(0, 0, rad, 0, TAU); hz.fill();
  }

  function blit(cv, cx, cy, rad) {
    const size = rad * 2 * 1.2;
    ctx.drawImage(cv, cx - size / 2, cy - size / 2, size, size);
  }

  /* ── 구 위를 감는 궤도 링 ── */
  function drawRings(rad) {
    const rings = [
      { tilt: 0.0, roll: 0.0, a: 0.085 },
      { tilt: 1.16, roll: 0.55, a: 0.05 },
      { tilt: -1.02, roll: -0.4, a: 0.045 },
      { tilt: 0.42, roll: 1.4, a: 0.035 }
    ];
    ctx.lineWidth = 0.9;
    for (const ring of rings) {
      const ct = Math.cos(ring.tilt), st = Math.sin(ring.tilt);
      const cr = Math.cos(ring.roll), sr = Math.sin(ring.roll);
      const N = 72;
      let px = 0, py = 0;
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * TAU;
        const x = Math.cos(a) * R, y = 0, z = Math.sin(a) * R;
        const x2 = x * cr - y * sr, y2 = x * sr + y * cr;
        const y3 = y2 * ct - z * st, z3 = y2 * st + z * ct;
        const x1 = x2 * cosY + z3 * sinY;
        const z1 = -x2 * sinY + z3 * cosY;
        const yy = y3 * cosP - z1 * sinP;
        const zz = y3 * sinP + z1 * cosP;
        const s = D / (D - zz);
        const sx = view.x + x1 * view.k * s, sy = view.y + yy * view.k * s;
        if (i > 0) {
          ctx.globalAlpha = zz > 0 ? ring.a : ring.a * 0.32;
          ctx.strokeStyle = '#b0c0ff';
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(sx, sy); ctx.stroke();
        }
        px = sx; py = sy;
      }
    }
    ctx.globalAlpha = 1;
  }

  /* ── 성단 성운 글로우 ── */
  function drawHubGlow(h) {
    const rad = Math.max(8, Math.min(h.lp * 2.05, Math.min(W, H) * 0.30));
    const c = o.colorOf(h);
    const hot = h === hovered || h === selected;
    const depth = Math.max(0, Math.min(1, (h.pz / R + 1) / 2));
    const a = (0.30 + 0.70 * Math.pow(depth, 1.15)) * (hot ? 1.55 : 1);
    const sp = sprite(c);
    ctx.globalAlpha = Math.min(1, 0.52 * a);
    ctx.drawImage(sp, h.px - rad, h.py - rad, rad * 2, rad * 2);
    ctx.globalAlpha = Math.min(1, 0.40 * a);
    ctx.drawImage(sp, h.px - rad * 0.52, h.py - rad * 0.52, rad * 1.04, rad * 1.04);
    ctx.globalAlpha = 1;
  }

  /* ── 연결선 ── */
  function drawLinks(front, focus, hi) {
    const byColor = new Map();
    const plain = [];
    for (const l of L) {
      if (!l.s.pv || !l.t.pv) continue;
      const z = (l.s.pz + l.t.pz) * 0.5;
      if ((z >= 0) !== front) continue;
      if (hi && litSet.has(l.s.id) && litSet.has(l.t.id)) continue;
      if (l.kind === 'topic' || l.kind === 'mesh') {
        const c = o.colorOf(l.s);
        if (!byColor.has(c)) byColor.set(c, []);
        byColor.get(c).push(l);
      } else plain.push(l);
    }
    const dimmed = !!hi;
    const fewNotes = items.length < 90;
    for (const [c, arr] of byColor) {
      ctx.beginPath();
      for (const l of arr) { ctx.moveTo(l.s.px, l.s.py); ctx.lineTo(l.t.px, l.t.py); }
      ctx.strokeStyle = c;
      ctx.globalAlpha = dimmed ? 0.05 : fewNotes ? 0.28 : 0.12;
      ctx.lineWidth = fewNotes ? 0.9 : 0.55;
      ctx.stroke();
    }
    if (plain.length) {
      ctx.beginPath();
      for (const l of plain) { ctx.moveTo(l.s.px, l.s.py); ctx.lineTo(l.t.px, l.t.py); }
      ctx.strokeStyle = 'rgba(196,210,240,0.05)';
      ctx.globalAlpha = front ? 1 : 0.4;
      ctx.lineWidth = 0.45;
      ctx.stroke();
    }
    if (hi && focus) {
      ctx.beginPath();
      for (const l of L) {
        if (!l.s.pv || !l.t.pv) continue;
        if (!litSet.has(l.s.id) || !litSet.has(l.t.id)) continue;
        ctx.moveTo(l.s.px, l.s.py); ctx.lineTo(l.t.px, l.t.py);
      }
      ctx.strokeStyle = o.colorOf(focus);
      ctx.globalAlpha = front ? 0.5 : 0.2;
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  /* ── 메모 별 ── */
  function drawItems(front, focus, hi) {
    const few = items.length < 90;
    const dimmed = !!hi;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < itemOrder.length; i++) {
      const n = itemOrder[i];
      if (!n.pv) continue;
      if ((n.pz >= 0) !== front) continue;
      if (n.px < -48 || n.px > W + 48 || n.py < -48 || n.py > H + 48) continue;
      const isFocus = focus === n;
      const near = hi && litSet.has(n.id);
      const depth = Math.max(0.08, Math.min(1, (n.pz / R + 1) / 2));
      const da = 0.30 + 0.70 * Math.pow(depth, 1.15);
      if (hi && !near && !isFocus) {
        ctx.beginPath(); ctx.arc(n.px, n.py, Math.max(0.7, n.r * 0.7 * n.ps), 0, TAU);
        ctx.fillStyle = 'rgba(148,162,190,0.12)'; ctx.fill();
        continue;
      }
      const c = o.colorOf(n);
      const useGlow = front || da > 0.62;
      if (!useGlow) {
        // 구 뒤쪽 깊은 별은 글로우 없이 작은 점만 (성능·은은함)
        ctx.globalAlpha = 0.5 * (n.tw || 0.8) * da;
        ctx.beginPath(); ctx.arc(n.px, n.py, Math.max(0.6, n.r * 0.5 * n.ps), 0, TAU);
        ctx.fillStyle = mixWhite(c, 0.1); ctx.fill();
        ctx.globalAlpha = 1;
        continue;
      }
      const sz = Math.max(n.r * 12 * n.ps, (isFocus ? 42 : (few ? 52 : 30)) * n.ps) * (isFocus ? 1.3 : 1) * (0.62 + 0.38 * da);
      const sp = sprite(c);
      ctx.globalAlpha = Math.min(1, (isFocus ? 1 : near ? 0.95 : 0.72) * (n.tw || 0.85) * da);
      ctx.drawImage(sp, n.px - sz / 2, n.py - sz / 2, sz, sz);
      ctx.globalAlpha = 1;
      const cr = Math.max(n.r * 0.55 * n.ps, (isFocus ? 1.8 : 0.95) * (0.65 + 0.35 * n.ps));
      ctx.beginPath(); ctx.arc(n.px, n.py, cr, 0, TAU);
      ctx.fillStyle = mixWhite(c, isFocus ? 0.75 : 0.2 + 0.4 * (n.tw || 0.5));
      ctx.fill();
      if (isFocus) {
        ctx.beginPath(); ctx.arc(n.px, n.py, cr + 5, 0, TAU);
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1; ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /* ── 라벨: 성단 캡슐 배지 + 메모 제목 ── */
  function drawLabels(focus, hi) {
    labelBoxes.length = 0;
    const wide = W >= 720;
    const k = view.k;
    const cap = labelMode === 'pick'
      ? (wide ? 99 : (k < 0.62 ? 13 : 99))
      : k < 0.6 ? (wide ? 17 : 10)
        : k < 0.95 ? (wide ? 21 : 13)
          : k < 1.5 ? (wide ? 21 : 16) : 99;
    const hudTop = wide ? 50 : 46;
    const inStage = (x, y, w, h) => x > 8 && x + w < W - 8 && y > hudTop && y + h < H - 46;
    const overlapSum = (b, pad = 4) => {
      let ov = 0;
      for (const q of labelBoxes) {
        const ox = Math.min(b.x + b.w, q.x + q.w) - Math.max(b.x, q.x);
        const oy = Math.min(b.y + b.h, q.y + q.h) - Math.max(b.y, q.y);
        if (ox > -pad && oy > -pad) ov += Math.max(0, ox + pad) * Math.max(0, oy + pad);
      }
      return ov;
    };

    // 앞쪽 성단이 좋은 자리를 먼저 잡는다
    const cand = hubs.filter(h => h.pv && (h === focus || !hi || litSet.has(h.id)))
      .sort((a, b) => (b === focus) - (a === focus) || b.pz - a.pz || (b.weight || 0) - (a.weight || 0));
    const placed = [];
    let shown = 0;
    for (const h of cand) {
      const forced = h === focus || h === hovered;
      const cap_ = labelMode === 'pick' ? 99 : cap;
      if (!forced && shown >= cap_) continue;
      const c = o.colorOf(h);
      const name = h.label, num = String(h.weight || 0);
      const big = (h.weight || 0) >= 24;
      const fs = big ? 11.4 : 10.8;
      ctx.font = `${big || forced ? 600 : 500} ${fs}px ${o.font}`;
      const tw = ctx.measureText(name).width;
      ctx.font = `600 9.2px ${o.mono}`;
      const nw = ctx.measureText(num).width;
      const padX = 9, dot = 5, gap = 6, gap2 = 7;
      const bw = padX + dot + gap + tw + gap2 + nw + padX;
      const bh = 21;
      const sx0 = h.px, sy0 = h.py;
      const lp = Math.max(10, Math.min(h.lp, 150));
      const ox = h.px - view.x, oy = h.py - view.y;
      const baseA = Math.hypot(ox, oy) < 46 ? -Math.PI / 2 : Math.atan2(oy, ox);
      const angles = [baseA, baseA - 0.55, baseA + 0.55, baseA - 1.05, baseA + 1.05, -Math.PI / 2, Math.PI / 2, 0, Math.PI, baseA - 1.6, baseA + 1.6];
      const dists = [lp * 0.95 + 13 + bh / 2, lp + 38 + bh / 2, lp * 1.25 + 54 + bh / 2];
      let box = null, lx = 0, ly = 0, bestScore = Infinity, bestOv = Infinity, bestBox = null, bestLx = 0, bestLy = 0;
      for (const dist of dists) {
        for (const a of angles) {
          lx = sx0 + Math.cos(a) * dist;
          ly = sy0 + Math.sin(a) * dist;
          const b = { x: lx - bw / 2, y: ly - bh / 2, w: bw, h: bh };
          if (!inStage(b.x, b.y, b.w, b.h)) continue;
          const ov = overlapSum(b);
          const score = ov * 10 + dist * 0.35;
          if (score < bestScore) { bestScore = score; bestOv = ov; bestBox = b; bestLx = lx; bestLy = ly; }
          if (ov === 0) { box = b; break; }
        }
        if (box) break;
      }
      if (!box) {
        if (!forced && bestOv > 60) continue;
        box = bestBox; lx = bestLx; ly = bestLy;
      }
      if (!box) continue;
      labelBoxes.push({ ...box, hub: h });
      shown++;
      const depth = Math.max(0, Math.min(1, (h.pz / R + 1) / 2));
      const alpha = forced ? 1 : 0.34 + 0.66 * Math.pow(depth, 1.1);
      placed.push({ box, h, alpha, forced, c, name, num, fs, big, bw, bh, padX, dot, gap, gap2 });
    }

    // 뒤에서 앞으로 그려 앞쪽 배지가 위에 오게
    placed.sort((a, b) => a.h.pz - b.h.pz);
    for (const p of placed) {
      const { box, h, alpha, forced, c, name, num, fs, big, bw, bh, padX, dot, gap, gap2 } = p;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      roundRect(ctx, box.x, box.y, bw, bh, bh / 2);
      ctx.fillStyle = forced ? hexA(c, 0.24) : 'rgba(8,10,17,0.72)';
      ctx.fill();
      ctx.strokeStyle = forced ? hexA(c, 0.9) : hexA(c, 0.26);
      ctx.lineWidth = forced ? 1.1 : 0.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(box.x + padX + dot / 2, box.y + bh / 2, dot / 2, 0, TAU);
      ctx.fillStyle = mixWhite(c, 0.15);
      ctx.shadowColor = hexA(c, 0.95);
      ctx.shadowBlur = 7;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.font = `${big || forced ? 600 : 500} ${fs}px ${o.font}`;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = forced ? '#ffffff' : 'rgba(240,244,252,0.94)';
      ctx.fillText(name, box.x + padX + dot + gap, box.y + bh / 2 + 0.5);
      ctx.font = `600 9.2px ${o.mono}`;
      ctx.textAlign = 'right';
      ctx.fillStyle = hexA(c, 0.8);
      ctx.fillText(num, box.x + bw - padX, box.y + bh / 2 + 0.6);
      ctx.globalAlpha = 1;
    }

    /* ── 메모 제목: 골라 보기 / 확대 / 선택 이웃 ── */
    const showAll = labelMode === 'pick';
    const few = items.length <= 60;
    if (showAll || few || hi || k >= 1.4) {
      {
        const itemCap = showAll ? (wide ? 46 : 16) : few ? (wide ? 24 : 10) : (wide ? 30 : 12);
        const rank = n => (n === focus ? 3 : hi && litSet.has(n.id) ? 2 : 1);
        const list = itemOrder.filter(n => n.pv && (hi ? litSet.has(n.id) : (showAll || few || k >= 1.4)))
          .sort((a, b) => rank(b) - rank(a) || degOf(b) - degOf(a) || b.pz - a.pz);
        let ic = 0;
        for (const n of list) {
          if (ic >= itemCap) break;
          if (n.pz < -R * 0.55 && n !== focus) continue;
          const isFocus = n === focus;
          const near = hi && litSet.has(n.id);
          const x0 = n.px, y0 = n.py;
          if (x0 < 12 || x0 > W - 12 || y0 < hudTop || y0 > H - 34) continue;
          const fs = isFocus ? 10.6 : 10;
          ctx.font = `${isFocus ? 600 : 400} ${fs}px ${o.font}`;
          const txt = clip(n.label, wide ? 18 : 12);
          const tw2 = ctx.measureText(txt).width;
          const bx = x0 - tw2 / 2, by = y0 + Math.max(5, n.r * n.ps + 3);
          const box = { x: bx - 3, y: by - 1, w: tw2 + 6, h: fs * 1.35 + 2, hub: null };
          if (overlapSum(box, 2) > 0) continue;
          labelBoxes.push(box);
          const depth = Math.max(0, Math.min(1, (n.pz / R + 1) / 2));
          ctx.globalAlpha = 0.35 + 0.65 * depth;
          ctx.textAlign = 'center'; ctx.textBaseline = 'top';
          ctx.strokeStyle = 'rgba(4,6,11,0.92)';
          ctx.lineWidth = 2.6;
          ctx.strokeText(txt, x0, by);
          ctx.fillStyle = isFocus ? '#ffffff' : near ? 'rgba(246,249,255,0.96)' : 'rgba(222,230,246,0.72)';
          ctx.fillText(txt, x0, by);
          ctx.globalAlpha = 1;
          ic++;
        }
      }
    }
    ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
  }

  /* ── 구 속의 별먼지 (장식 — 구가 속이 찬 별구름처럼 보이게) ── */
  const dust = Array.from({ length: 320 }, () => {
    const y = rnd() * 2 - 1, a = rnd() * TAU, rr = Math.sqrt(Math.max(0, 1 - y * y));
    const rho = R * Math.cbrt(rnd()) * 0.97;
    return {
      p: [Math.cos(a) * rr * rho, y * rho, Math.sin(a) * rr * rho],
      r: 0.35 + rnd() * 0.75,
      a: 0.1 + rnd() * 0.3
    };
  });
  function drawDust(front) {
    ctx.fillStyle = '#cfd9ff';
    for (const d of dust) {
      const x = d.p[0], y = d.p[1], z = d.p[2];
      const x1 = x * cosY + z * sinY;
      const z1 = -x * sinY + z * cosY;
      const y2 = y * cosP - z1 * sinP;
      const z2 = y * sinP + z1 * cosP;
      if ((z2 >= 0) !== front) continue;
      const s = D / (D - z2);
      const sx = view.x + x1 * view.k * s, sy = view.y + y2 * view.k * s;
      if (sx < -4 || sx > W + 4 || sy < -4 || sy > H + 4) continue;
      const depth = (z2 / R + 1) / 2;
      ctx.globalAlpha = d.a * (0.25 + 0.75 * depth) * (front ? 1 : 0.6);
      const rr = d.r * (0.7 + 0.5 * s);
      if (rr < 1.3) ctx.fillRect(sx - rr, sy - rr, rr * 2, rr * 2);
      else { ctx.beginPath(); ctx.arc(sx, sy, rr, 0, TAU); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
  }

  /* ── 한 프레임 ── */
  function render() {
    setRot();
    const k = view.k;
    const rad = R * k * LIMB;
    buildSky();
    buildGlobe(rad);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bgCv, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawStars(now);

    // 투영
    for (const n of nodes) {
      if (!visible(n)) { n.pv = false; continue; }
      n.pv = true;
      const x = n.p3[0], y = n.p3[1], z = n.p3[2];
      const x1 = x * cosY + z * sinY;
      const z1 = -x * sinY + z * cosY;
      const y2 = y * cosP - z1 * sinP;
      const z2 = y * sinP + z1 * cosP;
      const s = D / (D - z2);
      n.px = view.x + x1 * k * s;
      n.py = view.y + y2 * k * s;
      n.pz = z2;
      n.ps = s;
      if (n.hub) n.lp = R * Math.sin(n.cap) * k * s;
    }
    itemOrder.sort((a, b) => (a.pv ? a.pz : -1e9) - (b.pv ? b.pz : -1e9));

    const focus = focusOf();
    const hi = focus ? nbr.get(focus.id) : null;
    litSet.clear();
    if (focus && hi) { litSet.add(focus.id); hi.forEach(id => litSet.add(id)); }

    // 뒤 반구: 성운 → 연결선 → 별먼지 → 별
    ctx.globalCompositeOperation = 'lighter';
    for (const h of hubs) if (h.pv && h.pz < 0) drawHubGlow(h);
    ctx.globalCompositeOperation = 'source-over';
    drawLinks(false, focus, hi);
    drawDust(false);
    drawItems(false, focus, hi);

    // 구 몸통·궤도 (확대해서 구가 화면을 덮으면 몸통은 옅게)
    const cover = rad / (0.5 * Math.hypot(W, H));
    const gA = Math.min(1, Math.max(0, 1.55 - cover));
    if (gA > 0.01) { ctx.globalAlpha = gA; blit(globeCv, view.x, view.y, rad); ctx.globalAlpha = 1; }
    drawRings(rad);

    // 앞 반구
    ctx.globalCompositeOperation = 'lighter';
    for (const h of hubs) if (h.pv && h.pz >= 0) drawHubGlow(h);
    ctx.globalCompositeOperation = 'source-over';
    drawLinks(true, focus, hi);
    drawDust(true);
    drawItems(true, focus, hi);

    // 앞쪽 공기층으로 가장자리를 눌러 입체를 살린다
    if (gA > 0.01) { ctx.globalAlpha = gA; blit(hazeCv, view.x, view.y, rad); ctx.globalAlpha = 1; }

    // 라벨
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawLabels(focus, hi);
  }

  /* ── 회전·확대 애니메이션 ── */
  const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const shortDelta = (a, b) => {
    let d = (b - a) % TAU;
    if (d > Math.PI) d -= TAU;
    if (d < -Math.PI) d += TAU;
    return d;
  };
  function animateTo(to, dur = 760) {
    anim = {
      t0: performance.now(), dur,
      from: { yaw, pitch, k: view.k },
      dYaw: shortDelta(yaw, to.yaw),
      dPitch: to.pitch - pitch,
      k: to.k == null ? view.k : to.k
    };
    ensureLoop();
  }
  function anglesFor(dir) {
    const rxz = Math.hypot(dir[0], dir[2]) || 1e-6;
    return { yaw: Math.atan2(-dir[0], dir[2]), pitch: Math.atan2(dir[1], rxz) };
  }

  function step(ts) {
    const dt = Math.min(0.06, Math.max(0.001, (ts - last) / 1000 || 0.016));
    last = ts;
    if (anim) {
      const t = Math.min(1, (ts - anim.t0) / anim.dur);
      const e = ease(t);
      yaw = anim.from.yaw + anim.dYaw * e;
      pitch = anim.from.pitch + anim.dPitch * e;
      view.k = anim.from.k + (anim.k - anim.from.k) * e;
      if (t >= 1) anim = null;
      return;
    }
    if (dragging) return;
    if (Math.abs(yawVel) > 4e-4 || Math.abs(pitchVel) > 4e-4) {
      yaw += yawVel * dt;
      pitch = clampP(pitch + pitchVel * dt);
      const damp = Math.pow(0.02, dt);
      yawVel *= damp; pitchVel *= damp;
      return;
    }
    yawVel = pitchVel = 0;
    if (auto && !selected) yaw += o.spin * dt;
  }

  function frame(ts) {
    raf = 0;
    now = ts;
    step(ts);
    render();
    if (!document.hidden) raf = requestAnimationFrame(frame);
  }
  function ensureLoop() {
    if (!raf && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }

  /* ── 히트 테스트 (앞쪽 우선) ── */
  function hit(sx, sy) {
    for (const b of labelBoxes) {
      if (b.hub && sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h) return b.hub;
    }
    // 메모 별을 먼저: 보이는 것 중 앞쪽(z 큰)이 우선
    let best = null, bestScore = -Infinity;
    for (const n of items) {
      if (!n.pv) continue;
      const hr = Math.max(10, n.r * n.ps * 2.1);
      const dx = n.px - sx, dy = n.py - sy;
      const d2 = dx * dx + dy * dy;
      if (d2 > hr * hr) continue;
      const score = n.pz + (1 - Math.sqrt(d2) / hr) * R * 0.06;
      if (score > bestScore) { bestScore = score; best = n; }
    }
    if (best) return best;
    for (const h of hubs) {
      if (!h.pv) continue;
      const hr = Math.max(16, h.lp * 0.8);
      const dx = h.px - sx, dy = h.py - sy;
      const d2 = dx * dx + dy * dy;
      if (d2 > hr * hr) continue;
      const score = h.pz + (1 - Math.sqrt(d2) / hr) * R * 0.06;
      if (score > bestScore) { bestScore = score; best = h; }
    }
    return best;
  }

  /* ── 입력 ── */
  const pt = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  let down = null;
  const pointers = new Map();
  let pinch = null;
  let lastMove = 0;
  const SENS = 0.0062;

  canvas.style.touchAction = 'none';
  canvas.style.cursor = 'grab';

  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, pt(e));
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), k: view.k };
      down = null;
      anim = null;
      return;
    }
    const [sx, sy] = pt(e);
    down = { sx, sy, moved: false };
    dragging = true;
    yawVel = pitchVel = 0;
    anim = null;
    ensureLoop();
  }, sig);

  canvas.addEventListener('pointermove', e => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, pt(e));
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
      const k = Math.min(6, Math.max(0.12, pinch.k * (d / pinch.d)));
      view.k = k;
      redrawSoon();
      return;
    }
    const [sx, sy] = pt(e);
    if (!down) {
      const h = hit(sx, sy);
      canvas.style.cursor = h ? 'pointer' : 'grab';
      if (h !== hovered) { hovered = h; on.hover?.(h); }
      return;
    }
    const dx = sx - down.sx, dy = sy - down.sy;
    if (!down.moved && Math.hypot(dx, dy) > 3) down.moved = true;
    if (!down.moved) return;
    yaw += dx * SENS;
    pitch = clampP(pitch - dy * SENS);
    const t = performance.now();
    const dtm = Math.max(10, t - lastMove) / 1000;
    yawVel = Math.max(-3, Math.min(3, (dx * SENS) / dtm));
    pitchVel = Math.max(-3, Math.min(3, (-dy * SENS) / dtm));
    lastMove = t;
    down.sx = sx; down.sy = sy;
    canvas.style.cursor = 'grabbing';
  }, sig);

  const up = e => {
    pointers.delete(e.pointerId);
    if (pinch) {
      if (pointers.size < 2) { pinch = null; down = null; dragging = false; }
      return;
    }
    if (!down) { dragging = false; return; }
    if (!down.moved) {
      const [sx, sy] = pt(e);
      const n = hit(sx, sy);
      if (n) {
        if (n.hub) focusCluster(n.cluster);
        else focus(n.id, 1.35);
      } else if (selected) {
        selected = null;
        on.select?.(null);
        if (view.k > fitK * 1.06) animateTo({ yaw, pitch, k: fitK }, 620);
      }
    }
    if (down.moved) { lastMove = 0; }
    down = null; dragging = false;
    canvas.style.cursor = 'grab';
    ensureLoop();
  };
  canvas.addEventListener('pointerup', up, sig);
  canvas.addEventListener('pointercancel', up, sig);
  canvas.addEventListener('pointerleave', () => { if (hovered) { hovered = null; on.hover?.(null); } }, sig);

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    anim = null;
    const k = Math.min(6, Math.max(0.12, view.k * Math.exp(-e.deltaY * 0.0014)));
    view.k = k;
    ensureLoop();
  }, { passive: false, signal: ac.signal });

  let sideIns = { l: 0, r: 0 };   // 좌우 HUD 점유 폭(px)
  function redrawSoon() { ensureLoop(); }

  /* ── 크기·화면 맞추기 ── */
  const ro = new ResizeObserver(() => {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    if (!view.x) { view.x = W / 2; view.y = H / 2; }
    ensureLoop();
  });
  ro.observe(canvas);

  function fit(pad = 40) {
    const mobile = W < 640;
    const base = mobile ? { l: 8, r: 8, t: 78, b: 62 } : { l: 26, r: 26, t: 52, b: 66 };
    // 좌우 HUD가 열려 있으면 그만큼 비워 두고 구를 가운데 앉힌다 (데스크톱만)
    const ins = mobile ? base : { l: base.l + sideIns.l, r: base.r + sideIns.r, t: base.t, b: base.b };
    const aw = Math.max(120, W - ins.l - ins.r), ah = Math.max(120, H - ins.t - ins.b);
    // 구가 화면을 가득 채우게 (살짝 넘겨도 좋다)
    const k = Math.min(aw / (2 * R * 0.94), ah / (2 * R * 1.0));
    fitK = Math.max(0.1, Math.min(2.4, k));
    view.k = fitK;
    view.x = ins.l + aw / 2;
    view.y = ins.t + ah / 2;
    ensureLoop();
  }

  function focusCluster(label, kmin = 0) {
    const h = hubs.find(x => x.cluster === label);
    if (!h) return;
    const t = anglesFor(h.u);
    const want = 0.33 * Math.min(W, H) / Math.max(40, R * Math.sin(h.cap) * 1.15) * Math.min(1, 0.55 + 0.045 * (h.weight || 1));
    const kk = Math.max(Math.min(want, 1.45), Math.min(kmin, 0.6) || 0);
    animateTo({ ...t, k: kk });
    if (selected !== h) { selected = h; on.select?.(h); }
  }

  function focus(id, k = 1.5) {
    const n = byId.get(id);
    if (!n) return;
    const t = anglesFor(unitOf(n));
    animateTo({ ...t, k: Math.max(view.k, k) });
    if (selected !== n) { selected = n; on.select?.(n); }
  }

  const unitOf = n => { const m = Math.hypot(n.p3[0], n.p3[1], n.p3[2]) || 1; return [n.p3[0] / m, n.p3[1] / m, n.p3[2] / m]; };
  function select(id) {
    const n = id == null ? null : (byId.get(id) ?? null);
    selected = n;
    if (n) animateTo({ ...anglesFor(unitOf(n)), k: view.k });
    on.select?.(n);
  }

  window.addEventListener('visibilitychange', () => { if (!document.hidden) ensureLoop(); });

  /* 시작 */
  {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width || canvas.clientWidth || 900;
    H = r.height || canvas.clientHeight || 700;
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    view.x = W / 2; view.y = H / 2;
    fit();
    ensureLoop();
  }

  return {
    on(ev, fn) { on[ev] = fn; return this; },
    select,
    clear() {
      if (!selected) return;
      selected = null;
      on.select?.(null);
      if (view.k > fitK * 1.06) animateTo({ yaw, pitch, k: fitK }, 620);
    },
    setMatch(ids) {
      match = ids ? new Set(ids) : null;
      if (selected && !visible(selected)) { selected = null; on.select?.(null); }
      ensureLoop();
    },
    setLabelMode(m) { labelMode = m === 'pick' ? 'pick' : 'browse'; ensureLoop(); },
    focus,
    focusCluster,
    setAuto(v) { auto = !!v; if (auto) ensureLoop(); },
    get auto() { return auto; },
    get spinning() { return !!(auto && !selected && !anim && !dragging); },
    node: id => byId.get(id),
    neighbors: id => [...(nbr.get(id) ?? [])].map(i => byId.get(i)).filter(Boolean),
    positions: () => items.map(({ id }) => ({ id })),
    restore() { /* 구면 배치는 계산으로 정해진다 */ },
    /* 메모를 고쳐 그래프를 다시 만들 때, 보던 회전·줌을 그대로 되돌린다 */
    setView(v = {}) {
      if (Number.isFinite(v.yaw)) yaw = v.yaw;
      if (Number.isFinite(v.pitch)) pitch = v.pitch;
      if (Number.isFinite(v.k)) view.k = v.k;
      anim = null;
      ensureLoop();
    },
    fit, reheat: ensureLoop, redraw: ensureLoop, settle: () => ensureLoop(),
    /* 좌우 HUD 폭을 알려 주면 fit 이 그 안쪽에 구를 맞춘다 */
    setInsets(l = 0, r = 0) { sideIns = { l: Math.max(0, Number(l) || 0), r: Math.max(0, Number(r) || 0) }; },
    zoomBy(f) {
      anim = null;
      view.k = Math.min(6, Math.max(0.12, view.k * f));
      ensureLoop();
    },
    get linkCount() { return L.length; },
    get hubCount() { return hubs.length; },
    get view() { return { ...view, yaw, pitch, auto }; },
    /* 지금 화면이 '화면에 꽉 차게' 맞춰진 상태인지 — HUD·창 크기 변경 때 자동 재정렬 판단용 */
    get fitted() { return view.k <= fitK * 1.06; },
    get size() { return { W, H }; },
    destroy() { cancelAnimationFrame(raf); ro.disconnect(); ac.abort(); }
  };
}
