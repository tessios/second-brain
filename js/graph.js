/* graph.js — 별자리형 지식 그래프 (Canvas 2D, 의존성 없음)
   기획·코어 구조: 클로드 '김윤찬프로 사용 프로젝트' 설계안을 기반으로 확장.
   공개 API: buildGraph(items, opts) / createGraph(canvas, graph, opts)

   설계 요점
   - 큰 알약 라벨은 "주제 성단"만 쓴다(키워드 라벨 없음).
   - 주제마다 공간 앵커를 잡고 그 주위로 메모를 퍼뜨려 성단을 만든다.
   - 연결선은 성단 색을 은은하게 따라가고, 선택하면 그 이웃만 선명해진다.
   - 라벨은 줌 레벨별 LOD: 전체 보기에서는 대표 허브 6~10개만, 확대하면 세부까지. */

const TAU = Math.PI * 2;
const GOLDEN = 2.39996;

/* ── 그래프 만들기 ── */
export function buildGraph(items, { maxHubs = 26, minShared = 2, topK = 2 } = {}) {
  const tcount = new Map();
  items.forEach(it => (it.topics || []).forEach(t => tcount.set(t, (tcount.get(t) || 0) + 1)));

  // 메모가 적을 때는 한 건짜리 주제까지 성단으로 만들면 지도가 허전해진다
  const minHubSize = items.length >= 100 ? 1 : 2;
  const hubLabels = [...tcount.entries()]
    .filter(([, c]) => c >= minHubSize)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxHubs)
    .map(([label, count]) => ({ label, count }));
  const noTopic = items.filter(it => !(it.topics || []).length).length;
  if (noTopic) hubLabels.push({ label: '기타·기록', count: noTopic });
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
      if (i > 0 && t.score < top * 0.85) return;      // 아주 강하게 겹칠 때만 다리를 놓는다
      links.push({ source: id, target: hubId(t.label), kind: i === 0 ? 'topic' : 'bridge', w: i === 0 ? 1 : 0.45 });
    });
  });

  // 메모끼리: 같은 성단 안에서, 희소한 키워드를 2개 이상 공유할 때만 (성단이 흩어지지 않게)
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
    bg: '#07080c',
    charge: 900,
    linkK: 0.028,
    anchorK: 0.075,
    decay: 0.62,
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

  /* ── 성단 앵커 배치 — 넓게 깔아 두고 서로 밀어내 겹치지 않게 ── */
  const n = hubs.length || 1;
  const box0 = canvas.getBoundingClientRect();
  const aspect = Math.min(2.0, Math.max(0.6, (box0.width || 900) / (box0.height || 600)));
  const cols = Math.max(1, Math.round(Math.sqrt(n * aspect)));
  const rows = Math.max(1, Math.ceil(n / cols));
  const cw = 214 * Math.sqrt(aspect), ch = 214 / Math.sqrt(aspect);
  const order = hubs.map((h, i) => i)
    .sort((a, b) => (hubs[b].weight || 0) - (hubs[a].weight || 0));
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push([c, r]);
  // 큰 성단일수록 판 가운데 셀에 (가장자리는 작은 성단이 맡는다)
  const ccx = (cols - 1) / 2, ccy = (rows - 1) / 2;
  cells.sort((a, b) => ((a[0] - ccx) ** 2 + (a[1] - ccy) ** 2) - ((b[0] - ccx) ** 2 + (b[1] - ccy) ** 2));
  // 기타·기록(분류 안 된 메모)은 가운데를 차지하지 않게 맨 바깥으로
  order.sort((a, b) => (hubs[a].cluster === '기타·기록' ? 1 : 0) - (hubs[b].cluster === '기타·기록' ? 1 : 0));
  order.forEach((hi, idx) => {
    const cell = cells[idx % cells.length];
    const h = hubs[hi];
    const jx = (((hi * 37) % 13) / 13 - 0.5) * cw * 0.78;
    const jy = (((hi * 53) % 11) / 11 - 0.5) * ch * 0.72;
    h.ax = (cell[0] - (cols - 1) / 2) * cw + jx;
    h.ay = (cell[1] - (rows - 1) / 2) * ch + jy;
    h.lobe = 14 + 9.0 * Math.sqrt(h.weight || 1);
  });
  for (let pass = 0; pass < 160; pass++) {
    for (let i = 0; i < hubs.length; i++) {
      for (let j = i + 1; j < hubs.length; j++) {
        const a = hubs[i], b = hubs[j];
        let dx = b.ax - a.ax, dy = b.ay - a.ay;
        let d = Math.hypot(dx, dy) || 0.01;
        const need = (a.lobe + b.lobe) * (pass < 50 ? 1.1 : 1.02);
        if (d >= need) continue;
        const push = (need - d) * 0.5 * (pass < 50 ? 0.5 : 0.3);
        dx /= d; dy /= d;
        a.ax -= dx * push; a.ay -= dy * push;
        b.ax += dx * push; b.ay += dy * push;
      }
    }
  }
  // 가운데 정렬
  const mx = hubs.reduce((s, h) => s + h.ax, 0) / n, my = hubs.reduce((s, h) => s + h.ay, 0) / n;
  hubs.forEach(h => { h.ax -= mx; h.ay -= my; });

  hubs.forEach(h => { h.x = h.ax; h.y = h.ay; h.vx = h.vy = 0; });

  /* ── 메모 자리: 성단 안 나선 분포 (겹치지 않게 결정적으로) ── */
  const perCluster = new Map();
  items.forEach(n => {
    if (!perCluster.has(n.cluster)) perCluster.set(n.cluster, []);
    perCluster.get(n.cluster).push(n);
  });
  for (const [label, list] of perCluster) {
    const hub = hubOf.get(label);
    const cx = hub ? hub.ax : 0, cy = hub ? hub.ay : 0;
    const lobe = hub ? hub.lobe : 20;
    const seed = (label.charCodeAt(0) % 97) * 0.13;
    list.forEach((n, idx) => {
      const q = (idx + 0.5) / list.length;
      const j1 = ((idx * 73) % 17) / 17, j2 = ((idx * 41) % 13) / 13;
      const r = lobe * Math.pow(q, 0.55) * (0.84 + 0.28 * j1);
      const a = idx * GOLDEN + seed + (j2 - 0.5) * 0.5;
      n.lobe = lobe;
      const rot = seed * 1.7, ex = 1 + 0.3 * Math.sin(seed * 5.1), ey = 0.82 + 0.24 * Math.cos(seed * 3.7);
      const lx = Math.cos(a) * r * ex, ly = Math.sin(a) * r * ey;
      n.x = cx + lx * Math.cos(rot) - ly * Math.sin(rot);
      n.y = cy + lx * Math.sin(rot) + ly * Math.cos(rot);
      n.vx = n.vy = 0;
      // 두 번째 주제가 있으면 이웃 성단 쪽으로 살짝 끌어 당겨 다리처럼 잇는다
      const second = (n.topics || [])[1];
      const h2 = second && hubOf.get(second);
      if (h2 && h2 !== hub) {
        n.x += (h2.ax - cx) * 0.1;
        n.y += (h2.ay - cy) * 0.1;
      }
      n.tx = n.x; n.ty = n.y;
    });
  }

  /* ── 판 크기 맞추기: 계산된 배치를 별자리 판 비율(가로로 넓게)에 맞춰 정규화 ── */
  {
    const xs = nodes.map(v => v.x), ys = nodes.map(v => v.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const TARGET_H = 1000, TARGET_W = Math.min(2400, Math.max(560, 1000 * aspect));
    const kx = TARGET_W / Math.max(1, x1 - x0), ky = TARGET_H / Math.max(1, y1 - y0);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const scale = (kx + ky) / 2;
    nodes.forEach(v => {
      v.x = (v.x - cx) * kx;
      v.y = (v.y - cy) * ky;
      if (v.hub) { v.ax = v.x; v.ay = v.y; }
      else { v.tx = v.x; v.ty = v.y; }
      v.lobe = (v.lobe || 20) * scale;
    });
  }

  /* 성단 안 메모끼리 이웃 연결 — 별자리처럼 얽힌 실을 만든다 */
  for (const [label, list] of perCluster) {
    const hub = hubOf.get(label);
    const lobe = hub ? hub.lobe : 20;
    const maxD = lobe * 0.72;
    const seen = new Set();
    for (const a of list) {
      const near = list.filter(b => b !== a)
        .map(b => ({ b, d: (a.x - b.x) ** 2 + (a.y - b.y) ** 2 }))
        .sort((p, q) => p.d - q.d).slice(0, 3);
      for (const { b, d } of near) {
        if (d > maxD * maxD) continue;
        const key = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
        if (seen.has(key)) continue;
        seen.add(key);
        L.push({ source: a.id, target: b.id, kind: 'mesh', s: a, t: b, w: 0.6 });
        nbr.get(a.id).add(b.id); nbr.get(b.id).add(a.id);
      }
    }
  }

  const degOf = n => nbr.get(n.id).size;
  nodes.forEach(n => {
    if (n.hub) { n.r = 3.2; return; }
    n.r = 2.5 + Math.min(3.6, 0.95 * Math.sqrt(degOf(n)));
  });

  const view = { k: 1, x: 0, y: 0 };
  let alpha = 1, raf = 0, queued = false, W = 0, H = 0, dpr = 1;
  let selected = null, hovered = null, match = null;
  const on = {};
  const visible = n => !match || match.has(n.id);
  const litSet = new Set();
  const focusOf = () => selected || hovered;

  /* ── 힘 시뮬레이션 ── */
  function tick() {
    const n = nodes.length;
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      if (a.hub) continue;
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        if (b.hub) continue;
        let dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > 32400 || d2 < 0.01) continue;   // 180px 안에서만 서로 밀어낸다
        const d = Math.sqrt(d2), f = 520 * alpha / d2 / d;
        dx *= f; dy *= f;
        a.vx -= dx; a.vy -= dy; b.vx += dx; b.vy += dy;
      }
    }
    for (const l of L) {
      if (l.kind !== 'mesh') continue;
      const rest = 24;
      const kk = 0.014;
      const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y;
      const d = Math.hypot(dx, dy) || 1;
      const f = (d - rest) * kk * alpha / d;
      l.s.vx += dx * f * 0.5; l.s.vy += dy * f * 0.5;
      l.t.vx -= dx * f * 0.5; l.t.vy -= dy * f * 0.5;
    }
    for (const nd of nodes) {
      if (nd.hub) { nd.x = nd.ax; nd.y = nd.ay; nd.vx = nd.vy = 0; continue; }
      if (nd.fx != null) { nd.x = nd.fx; nd.y = nd.fy; nd.vx = nd.vy = 0; continue; }
      // 제자리로 돌아오는 힘 — 성단 모양이 흐트러지지 않게
      nd.vx += (nd.tx - nd.x) * o.anchorK * alpha;
      nd.vy += (nd.ty - nd.y) * o.anchorK * alpha;
      nd.vx *= o.decay; nd.vy *= o.decay;
      nd.x += nd.vx; nd.y += nd.vy;
    }
    alpha *= 0.985;
  }

  /* ── 배경 별 (월드 좌표 고정) ── */
  let seed = 20261129;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 340 }, () => ({
    x: (rnd() - 0.5) * 3600, y: (rnd() - 0.5) * 2800, r: 0.35 + rnd() * 1.15, a: 0.04 + rnd() * 0.2
  }));

  const clampK = k => Math.min(3.2, Math.max(0.3, k));
  const roundRect = (c, x, y, w, h, r) => {
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  };
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const hexA = (hex, a) => {
    const h = String(hex).replace('#', '');
    const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const r = parseInt(n.slice(0, 2), 16) || 0, g = parseInt(n.slice(2, 4), 16) || 0, b = parseInt(n.slice(4, 6), 16) || 0;
    return `rgba(${r},${g},${b},${a})`;
  };

  /* ── 그리기 ── */
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = o.bg;
    ctx.fillRect(0, 0, W, H);

    ctx.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y);

    // 성단 안개 (별자리 성단의 은은한 빛)
    for (const h of hubs) {
      if (!visible(h)) continue;
      const rad = (h.lobe || 24) * 2.05;
      const sx = h.ax * view.k + view.x, sy = h.ay * view.k + view.y;
      if (sx < -rad * view.k || sx > W + rad * view.k || sy < -rad * view.k || sy > H + rad * view.k) continue;
      const g = ctx.createRadialGradient(h.ax, h.ay, 0, h.ax, h.ay, rad);
      g.addColorStop(0, hexA(o.colorOf(h), 0.115));
      g.addColorStop(0.55, hexA(o.colorOf(h), 0.038));
      g.addColorStop(1, hexA(o.colorOf(h), 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(h.ax, h.ay, rad, 0, TAU); ctx.fill();
    }

    // 배경 별
    for (const s of stars) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r / Math.max(0.75, view.k), 0, TAU);
      ctx.fillStyle = `rgba(226,234,255,${s.a})`;
      ctx.fill();
    }

    const focus = focusOf();
    const hi = focus ? nbr.get(focus.id) : null;
    litSet.clear();
    if (focus && hi) { litSet.add(focus.id); hi.forEach(id => litSet.add(id)); }
    const lit = n => visible(n) && (!hi || litSet.has(n.id));

    // 연결선 — 성단 색별로 묶어 그린다
    const byColor = new Map();
    const plain = [];
    for (const l of L) {
      if (!visible(l.s) || !visible(l.t)) continue;
      const hot = hi && litSet.has(l.s.id) && litSet.has(l.t.id);
      if (hot) continue;
      if (l.kind === 'topic' || l.kind === 'mesh') {
        const c = o.colorOf(l.s);
        if (!byColor.has(c)) byColor.set(c, []);
        byColor.get(c).push(l);
      } else plain.push(l);   // 다리 연결
    }
    const dimmed = !!hi;
    for (const [c, arr] of byColor) {
      ctx.beginPath();
      for (const l of arr) { ctx.moveTo(l.s.x, l.s.y); ctx.lineTo(l.t.x, l.t.y); }
      ctx.strokeStyle = c;
      ctx.globalAlpha = dimmed ? 0.055 : 0.15;
      ctx.lineWidth = 0.62 / Math.max(0.8, view.k);
      ctx.stroke();
    }
    if (plain.length) {
      ctx.beginPath();
      for (const l of plain) { ctx.moveTo(l.s.x, l.s.y); ctx.lineTo(l.t.x, l.t.y); }
      ctx.strokeStyle = 'rgba(190,206,238,0.055)';
      ctx.globalAlpha = 1;
      ctx.lineWidth = 0.55 / Math.max(0.8, view.k);
      ctx.stroke();
    }
    // 선택·호버 시 그 이웃 연결만 선명하게
    if (hi) {
      ctx.beginPath();
      for (const l of L) {
        if (!litSet.has(l.s.id) || !litSet.has(l.t.id)) continue;
        ctx.moveTo(l.s.x, l.s.y); ctx.lineTo(l.t.x, l.t.y);
      }
      const c = o.colorOf(focus);
      ctx.strokeStyle = c;
      ctx.globalAlpha = 0.52;
      ctx.lineWidth = 0.95 / Math.max(0.8, view.k);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 점
    for (const n of items) {
      if (!visible(n)) continue;
      const on_ = lit(n);
      const c = o.colorOf(n);
      const isFocus = focus === n;
      if (!on_) {
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r * 0.82, 0, TAU);
        ctx.fillStyle = 'rgba(148,162,190,0.16)'; ctx.fill();
        continue;
      }
      if (isFocus || (hi && litSet.has(n.id))) {
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 3.6 / view.k, 0, TAU);
        ctx.fillStyle = hexA(c, isFocus ? 0.26 : 0.14); ctx.fill();
      }
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r * 2.1, 0, TAU);
      ctx.fillStyle = hexA(c, 0.09); ctx.fill();
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, TAU);
      ctx.fillStyle = c; ctx.globalAlpha = dimmed ? 0.8 : 0.96; ctx.fill(); ctx.globalAlpha = 1;
      if (isFocus) {
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 5.5 / view.k, 0, TAU);
        ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1.1 / view.k; ctx.stroke();
      }
    }

    /* ── 라벨 LOD — 월드 좌표에서 그리되 글자는 화면 크기로 고정 ── */
    const k = view.k;
    const wide = W >= 720;
    const sc = 1 / clampK(k);                 // 화면 px → 월드 단위
    const cap = k < 0.8 ? (wide ? 8 : 5)
      : k < 1.15 ? (wide ? 10 : 6)
        : k < 1.6 ? (wide ? 14 : 10) : 99;

    const boxes = [];
    const hits = (x, y, w, h) => boxes.some(b => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y);
    const onScreen = n => {
      const x = n.x * k + view.x, y = n.y * k + view.y;
      return x > 6 && x < W - 6 && y > 34 && y < H - 6;
    };

    // 허브 알약 — 연결이 많은 순서로, 화면 안에 들어오는 것만
    const hubOrder = hubs.filter(h => visible(h) && lit(h))
      .sort((a, b) => (b === focus) - (a === focus) || (b.weight || 0) - (a.weight || 0));
    let shown = 0;
    for (const h of hubOrder) {
      const forced = h === focus || h === hovered || (focus && focus.hub && nbr.get(focus.id).has(h.id));
      if (!forced && shown >= cap) continue;
      // 성단 바깥쪽 가장자리에 알약을 둔다 (이웃 성단 점들과 덜 겹치게)
      const dirLen = Math.hypot(h.ax, h.ay) || 1;
      const ux = h.ax / dirLen, uy = h.ay / dirLen;
      const labX = h.x + ux * (h.lobe * 0.78 + 10 * sc);
      const labY = h.y + uy * (h.lobe * 0.78 + 10 * sc);
      if (!onScreen({ x: labX, y: labY })) continue;
      const big = (h.weight || 0) > 14;
      const fs = (wide ? (big ? 11.6 : 10.8) : (big ? 10.8 : 10.1)) * sc;
      ctx.font = `${big ? 600 : 500} ${fs}px ${o.font}`;
      const tw = ctx.measureText(h.label).width;
      const pad = 7.6 * sc, hh = (big ? 19.5 : 17.8) * sc;
      const bw = tw + pad * 2;
      const bx = labX - bw / 2, by = labY - hh / 2;
      if (hits(bx - 2 * sc, by - 2 * sc, bw + 4 * sc, hh + 4 * sc)) continue;
      boxes.push({ x: bx - 2 * sc, y: by - 2 * sc, w: bw + 4 * sc, h: hh + 4 * sc });
      const c = o.colorOf(h);
      const isFocus = h === focus || h === hovered;
      ctx.beginPath();
      roundRect(ctx, bx, by, bw, hh, hh / 2);
      ctx.fillStyle = isFocus ? hexA(c, 0.22) : 'rgba(8,10,15,0.78)';
      ctx.fill();
      ctx.strokeStyle = isFocus ? hexA(c, 0.88) : hexA(c, big ? 0.46 : 0.28);
      ctx.lineWidth = (isFocus ? 1.15 : 0.9) * sc;
      ctx.stroke();
      ctx.fillStyle = isFocus ? '#ffffff' : hexA(c, 0.94);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(h.label, labX, labY + 0.6 * sc);
      // 알약과 중심 점을 잇는 짧은 선
      const dxv = h.x - labX, dyv = h.y - labY, dl = Math.hypot(dxv, dyv) || 1;
      ctx.beginPath();
      ctx.moveTo(labX + (dxv / dl) * (bw / 2), labY + (dyv / dl) * (hh / 2));
      ctx.lineTo(h.x - (dxv / dl) * (h.r + 2 * sc), h.y - (dyv / dl) * (h.r + 2 * sc));
      ctx.strokeStyle = hexA(c, 0.22); ctx.lineWidth = 0.7 * sc; ctx.stroke();
      shown++;
    }

    // 메모 라벨 — 확대했거나, 선택·호버된 이웃일 때만
    const itemCap = wide ? 46 : 16;
    const rank = n => (n === focus ? 3 : hi && litSet.has(n.id) ? 2 : k >= 0.9 && onScreen(n) ? 1 : 0);
    let icount = 0;
    if (k >= 0.86 || hi) {
      const itemOrder = items.filter(n => visible(n) && lit(n) && rank(n) > 0)
        .sort((a, b) => rank(b) - rank(a) || degOf(b) - degOf(a));
      for (const n of itemOrder) {
        if (icount >= itemCap) break;
        const isFocus = n === focus;
        const near = hi && litSet.has(n.id);
        if (!(isFocus || near || k >= 0.9)) continue;
        if (!onScreen(n)) continue;
        const fs = 10.3 * sc;
        ctx.font = `${isFocus ? 600 : 400} ${fs}px ${o.font}`;
        const txt = clip(n.label, wide ? 20 : 15);
        const tw = ctx.measureText(txt).width;
        const x = n.x - tw / 2, y = n.y + n.r + 3.6 * sc;
        if (hits(x - 3 * sc, y, tw + 6 * sc, fs * 1.3)) continue;
        boxes.push({ x: x - 3 * sc, y, w: tw + 6 * sc, h: fs * 1.3 });
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.strokeStyle = 'rgba(5,7,11,0.92)';
        ctx.lineWidth = 2.6 * sc;
        ctx.strokeText(txt, n.x, y);
        ctx.fillStyle = isFocus ? '#ffffff' : near ? 'rgba(240,245,255,0.95)' : 'rgba(226,234,248,0.74)';
        ctx.fillText(txt, n.x, y);
        icount++;
      }
    }
    ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
  }

  function loop() { tick(); draw(); raf = alpha > 0.004 ? requestAnimationFrame(loop) : 0; }
  function settle(n = 240) { alpha = Math.min(alpha, 0.55); for (let i = 0; i < n; i++) tick(); alpha = 0.26; }
  function reheat(a = 0.35) { alpha = Math.max(alpha, a); if (!raf && !document.hidden) raf = requestAnimationFrame(loop); }
  function redraw() {
    if (raf || queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; draw(); });
  }

  const pt = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const toWorld = (sx, sy) => [(sx - view.x) / view.k, (sy - view.y) / view.k];

  function hit(sx, sy) {
    const [x, y] = toWorld(sx, sy);
    let found = null, bestD = Infinity;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (!visible(n)) continue;
      const r = Math.max(n.r + 6 / view.k, (n.hub ? 13 : 8) / view.k);
      const d = (n.x - x) ** 2 + (n.y - y) ** 2;
      if (d <= r * r && d < bestD) { bestD = d; found = n; }
    }
    return found;
  }

  let down = null, drag = null, pan = null;
  const pointers = new Map();
  let pinch = null;

  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, pt(e));
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), k: view.k };
      drag = null; pan = null; down = null;
      return;
    }
    const [sx, sy] = pt(e);
    down = { sx, sy, moved: false };
    drag = hit(sx, sy);
    if (drag) { drag.fx = drag.x; drag.fy = drag.y; }
    else pan = { x: view.x - sx, y: view.y - sy };
  }, sig);

  canvas.addEventListener('pointermove', e => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, pt(e));
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
      const k = Math.min(6, Math.max(0.3, pinch.k * (d / pinch.d)));
      const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
      view.x = cx - (cx - view.x) * k / view.k;
      view.y = cy - (cy - view.y) * k / view.k;
      view.k = k; redraw();
      return;
    }
    const [sx, sy] = pt(e);
    if (!down) {
      const h = hit(sx, sy);
      canvas.style.cursor = h ? 'pointer' : 'grab';
      if (h !== hovered) { hovered = h; on.hover?.(h); redraw(); }
      return;
    }
    if (Math.hypot(sx - down.sx, sy - down.sy) > 4) down.moved = true;
    if (!down.moved) return;
    if (drag) {
      const [wx, wy] = toWorld(sx, sy);
      if (drag.hub) { drag.ax = wx; drag.ay = wy; }
      drag.fx = wx; drag.fy = wy;
      reheat(0.16);
    } else if (pan) { view.x = sx + pan.x; view.y = sy + pan.y; redraw(); }
    canvas.style.cursor = 'grabbing';
  }, sig);

  const up = () => {
    pointers.clear();
    if (pinch) { pinch = null; down = drag = pan = null; return; }
    if (!down) return;
    if (!down.moved) {
      selected = hit(down.sx, down.sy);
      on.select?.(selected);
      redraw();
    }
    if (drag) { drag.fx = drag.fy = null; if (down.moved) on.moved?.(); }
    down = drag = pan = null;
    canvas.style.cursor = 'grab';
  };
  canvas.addEventListener('pointerup', up, sig);
  canvas.addEventListener('pointercancel', up, sig);

  // 노드에 고정(fx)된 경우 풀어 주기
  canvas.addEventListener('pointerleave', () => { if (hovered) { hovered = null; on.hover?.(null); redraw(); } }, sig);

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const [sx, sy] = pt(e);
    const k = Math.min(6, Math.max(0.3, view.k * Math.exp(-e.deltaY * 0.0014)));
    view.x = sx - (sx - view.x) * k / view.k;
    view.y = sy - (sy - view.y) * k / view.k;
    view.k = k; redraw();
  }, { passive: false, signal: ac.signal });

  const ro = new ResizeObserver(() => {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (!W) { view.x = r.width / 2; view.y = r.height / 2; }
    W = r.width; H = r.height;
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    redraw();
  });
  ro.observe(canvas);
  reheat(1);

  function fit(pad = 64) {
    const vis = nodes.filter(visible);
    if (!vis.length) return;
    pad = Math.max(22, Math.min(pad, Math.min(W, H) * 0.09));
    // 화면 위에 떠 있는 카드(범례·지표·칩)를 가리지 않게 여백을 둔다
    const mobile = W < 540;
    const ins = mobile
      ? { l: 6, r: 6, t: 148, b: 92 }
      : { l: 150, r: 42, t: 30, b: 26 };
    const aw = Math.max(120, W - ins.l - ins.r), ah = Math.max(120, H - ins.t - ins.b);
    const q = (arr, p) => arr.slice().sort((a, b) => a - b)[Math.min(arr.length - 1, Math.max(0, Math.round((arr.length - 1) * p)))];
    const xs = vis.map(n => n.x), ys = vis.map(n => n.y);
    let x0 = q(xs, 0), x1 = q(xs, 1), y0 = q(ys, 0), y1 = q(ys, 1);
    const w = Math.max(80, x1 - x0), h = Math.max(80, y1 - y0);
    const k = Math.min((aw - pad * 2) / w, (ah - pad * 2) / h, 1.5);
    view.k = Math.max(0.26, k);
    view.x = ins.l + aw / 2 - ((x0 + x1) / 2) * view.k;
    view.y = ins.t + ah / 2 - ((y0 + y1) / 2) * view.k;
    redraw();
  }

  function zoomBy(f) {
    const k = Math.min(6, Math.max(0.3, view.k * f));
    const cx = W / 2, cy = H / 2;
    view.x = cx - (cx - view.x) * k / view.k;
    view.y = cy - (cy - view.y) * k / view.k;
    view.k = k; redraw();
  }

  return {
    on(ev, fn) { on[ev] = fn; return this; },
    select(id) { selected = byId.get(id) ?? null; on.select?.(selected); redraw(); return selected; },
    clear() { selected = null; on.select?.(null); redraw(); },
    setMatch(ids) {
      match = ids ? new Set(ids) : null;
      if (selected && !visible(selected)) { selected = null; on.select?.(null); }
      redraw();
    },
    focus(id, k = 1.5) {
      const n = byId.get(id); if (!n) return;
      view.k = Math.min(6, Math.max(view.k, k));
      view.x = W / 2 - n.x * view.k; view.y = H / 2 - n.y * view.k;
      selected = n; on.select?.(n); redraw();
    },
    /* 성단 하나를 화면에 담는다 */
    focusCluster(label, k = 1.25) {
      const h = hubs.find(x => x.cluster === label);
      if (!h) return;
      const members = items.filter(n => n.cluster === label);
      const xs = members.map(n => n.x), ys = members.map(n => n.y);
      const pad = 90;
      const x0 = Math.min(...xs, h.ax) - pad, x1 = Math.max(...xs, h.ax) + pad;
      const y0 = Math.min(...ys, h.ay) - pad, y1 = Math.max(...ys, h.ay) + pad;
      const kk = Math.min(2.4, Math.max(k, Math.min(W / Math.max(120, x1 - x0), H / Math.max(120, y1 - y0))));
      view.k = kk;
      view.x = W / 2 - ((x0 + x1) / 2) * kk;
      view.y = H / 2 - ((y0 + y1) / 2) * kk;
      selected = h; on.select?.(h); redraw();
    },
    node: id => byId.get(id),
    neighbors: id => [...(nbr.get(id) ?? [])].map(i => byId.get(i)).filter(Boolean),
    positions: () => items.map(({ id, x, y }) => ({ id, x, y })),
    restore(positions) {
      const m = new Map(positions.map(p => [p.id, p]));
      nodes.forEach(n => { const p = m.get(n.id); if (p) { n.x = p.x; n.y = p.y; } });
      alpha = 0.16; redraw();
    },
    fit, zoomBy, reheat, settle,
    get linkCount() { return L.length; },
    get hubCount() { return hubs.length; },
    get view() { return { ...view, alpha }; },
    get size() { return { W, H }; },
    destroy() { cancelAnimationFrame(raf); ro.disconnect(); ac.abort(); }
  };
}
