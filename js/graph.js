/* graph.js — 은하수형 지식 지도 (Canvas 2D, 의존성 없음)
   공개 API: buildGraph(items, opts) / createGraph(canvas, graph, opts)

   설계 요점
   - 딥 코스모스 배경 위에 성단(주제)을 원형 궤도 안에 모아 깐다.
   - 성단마다 파스텔·네온 색의 성운 글로우와, 별처럼 빛나는 메모 점.
   - 큰 라벨은 성단만: 반투명 캡슐 배지(컬러 도트 + 주제 + 건수). LOD로 개수를 조절.
   - 연결선은 성단 색을 따라 아주 가늘게, 선택하면 그 이웃만 선명해진다. */

const TAU = Math.PI * 2;
const GOLDEN = 2.39996;

/* ── 그래프 만들기 ── */
export function buildGraph(items, { maxHubs = 26, minShared = 2, topK = 2 } = {}) {
  const tcount = new Map();
  items.forEach(it => (it.topics || []).forEach(t => tcount.set(t, (tcount.get(t) || 0) + 1)));

  // 라벨의 건수는 "이 성단에 속한 메모 수"(대표 주제 기준) — 소스·탐색 화면의 숫자와 같게
  const primary = new Map();
  items.forEach(it => { const t = (it.topics || [])[0]; if (t) primary.set(t, (primary.get(t) || 0) + 1); });

  const minHubSize = items.length >= 100 ? 1 : 2;
  const hubLabels = [...tcount.entries()]
    .filter(([, c]) => c >= minHubSize)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxHubs)
    .map(([label, count]) => ({ label, count: Math.max(primary.get(label) || 0, 1) }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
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

  /* ── 성단 앵커: 중심에서 나선으로 퍼지는 원형 배치 ── */
  const nH = hubs.length || 1;
  const order = hubs.map((h, i) => i).sort((a, b) => {
    const fa = hubs[a].cluster === '기타·기록' ? 1 : 0;
    const fb = hubs[b].cluster === '기타·기록' ? 1 : 0;
    if (fa !== fb) return fa - fb;
    return (hubs[b].weight || 0) - (hubs[a].weight || 0);
  });
  const box0 = canvas.getBoundingClientRect();
  const rawAspect = (box0.width || 900) / (box0.height || 700);
  const aspect = Math.min(2.0, Math.max(0.65, rawAspect));
  // 휴대폰처럼 세로로 긴 화면에서는 성단을 세로로 펼쳐 화면을 채운다
  const stretchY = rawAspect < 0.9 ? Math.min(1.55, Math.max(1, (1 / rawAspect) * 0.84)) : 1;
  // 메모가 적을 때는 성단 하나하나가 보이도록 크게, 대신 가운데로 모아
  const sparse = items.length < 90 ? 2.2 : items.length < 180 ? 1.5 : 1;
  const R0 = (items.length < 90 ? 92 : 142) * Math.sqrt(nH);
  order.forEach((hi, idx) => {
    const h = hubs[hi];
    h.lobe = (18 + 7.3 * Math.sqrt(h.weight || 1)) * sparse;
    const r = R0 * Math.sqrt((idx + 0.55) / nH);
    const a = idx * GOLDEN + 0.7;
    const ex = 1 + (aspect - 1) * 0.16 * Math.cos(a);
    h.ax = Math.cos(a) * r * ex;
    h.ay = Math.sin(a) * r * 0.94;
  });
  for (let pass = 0; pass < 180; pass++) {
    for (let i = 0; i < hubs.length; i++) {
      for (let j = i + 1; j < hubs.length; j++) {
        const a = hubs[i], b = hubs[j];
        let dx = b.ax - a.ax, dy = b.ay - a.ay;
        let d = Math.hypot(dx, dy) || 0.01;
        const need = (a.lobe + b.lobe) * (pass < 60 ? 1.14 : 1.015);
        if (d >= need) continue;
        const push = (need - d) * 0.5 * (pass < 60 ? 0.55 : 0.32);
        dx /= d; dy /= d;
        a.ax -= dx * push; a.ay -= dy * push;
        b.ax += dx * push; b.ay += dy * push;
      }
    }
  }
  const mx = hubs.reduce((s, h) => s + h.ax, 0) / nH, my = hubs.reduce((s, h) => s + h.ay, 0) / nH;
  hubs.forEach(h => { h.ax -= mx; h.ay -= my; });
  hubs.forEach(h => { h.x = h.ax; h.y = h.ay; h.vx = h.vy = 0; });

  /* ── 메모 자리: 성단 안 나선 분포 ── */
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
    // 작은 성단 무더기 여러 개로 나눠 별무리처럼 보이게
    const kc = Math.max(1, Math.min(6, Math.round(Math.sqrt(list.length) / 1.7)));
    const clumps = [];
    for (let c = 0; c < kc; c++) {
      const a = c * GOLDEN * 1.3 + seed * 2.1;
      const rr = kc === 1 ? 0 : lobe * 0.52 * Math.sqrt((c + 0.35) / kc);
      const size = lobe * (0.34 + 0.2 * (((c * 7) % 5) / 4));
      clumps.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr * 0.86, s: size });
    }
    list.forEach((n, idx) => {
      const c = clumps[idx % kc];
      const local = Math.floor(idx / kc) + 0.5;
      const per = Math.ceil(list.length / kc);
      const q = Math.min(1, local / per);
      const j1 = ((idx * 73) % 17) / 17, j2 = ((idx * 41) % 13) / 13;
      const r = c.s * Math.pow(q, 0.58) * (0.72 + 0.5 * j1);
      const a = idx * GOLDEN + seed + (j2 - 0.5) * 0.7;
      n.lobe = lobe;
      const ex = 1 + 0.24 * Math.sin(seed * 5.1 + idx * 0.7), ey = 0.82 + 0.22 * Math.cos(seed * 3.7 + idx * 0.5);
      const lx = Math.cos(a) * r * ex, ly = Math.sin(a) * r * ey;
      n.x = c.x + lx;
      n.y = c.y + ly;
      n.vx = n.vy = 0;
      const second = (n.topics || [])[1];
      const h2 = second && hubOf.get(second);
      if (h2 && h2 !== hub) {
        n.x += (h2.ax - cx) * 0.07;
        n.y += (h2.ay - cy) * 0.07;
      }
      n.tx = n.x; n.ty = n.y;
    });
  }

  /* ── 판 크기 맞추기 (원형 성단의 반지름 1000) ── */
  let haloR = 1000;
  {
    let maxR = 1;
    nodes.forEach(v => { maxR = Math.max(maxR, Math.hypot(v.x, v.y) + (v.lobe || 20) * 0.7); });
    const scale = 1000 / maxR;
    nodes.forEach(v => {
      v.x *= scale; v.y *= scale;
      if (v.hub) { v.ax = v.x; v.ay = v.y; }
      else { v.tx = v.x; v.ty = v.y; }
      v.lobe = (v.lobe || 20) * scale;
    });
    haloR = 1000 * 1.06;
    if (stretchY > 1) {
      nodes.forEach(v => {
        v.y *= stretchY;
        if (v.hub) { v.ay = v.y; } else { v.ty = v.y; }
      });
    }
  }
  const haloRY = haloR * stretchY;

  /* 성단 안 메모끼리 이웃 연결 */
  for (const [label, list] of perCluster) {
    const hub = hubOf.get(label);
    const lobe = hub ? hub.lobe : 20;
    const maxD = lobe * 0.7;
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
  nodes.forEach((n, i) => {
    if (n.hub) { n.r = 2.6; return; }
    // 별마다 크기·밝기를 조금씩 다르게 (규칙적인 점 격자로 보이지 않게)
    const h1 = ((i * 37) % 23) / 23, h2 = ((i * 61) % 19) / 19;
    n.r = (1.5 + Math.min(2.2, 0.6 * Math.sqrt(degOf(n)))) * (0.72 + 0.62 * h1);
    n.tw = 0.55 + 0.45 * h2;
  });

  const view = { k: 1, x: 0, y: 0 };
  let alpha = 1, raf = 0, W = 0, H = 0, dpr = 1;
  let selected = null, hovered = null, match = null;
  let labelMode = 'browse';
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
        if (d2 > 32400 || d2 < 0.01) continue;
        const d = Math.sqrt(d2), f = 520 * alpha / d2 / d;
        dx *= f; dy *= f;
        a.vx -= dx; a.vy -= dy; b.vx += dx; b.vy += dy;
      }
    }
    for (const l of L) {
      if (l.kind !== 'mesh') continue;
      const rest = 20;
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
      nd.vx += (nd.tx - nd.x) * o.anchorK * alpha;
      nd.vy += (nd.ty - nd.y) * o.anchorK * alpha;
      nd.vx *= o.decay; nd.vy *= o.decay;
      nd.x += nd.vx; nd.y += nd.vy;
    }
    alpha *= 0.985;
  }

  /* ── 별하늘 ── */
  let seed = 20261206;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 620 }, () => {
    const rr = Math.pow(rnd(), 0.62) * 2350;
    const a = rnd() * TAU;
    return { x: Math.cos(a) * rr, y: Math.sin(a) * rr * 0.92, r: 0.35 + rnd() * 1.25, a: 0.05 + rnd() * 0.26, tw: rnd() };
  });
  const sparkles = Array.from({ length: 7 }, () => ({
    x: (rnd() - 0.5) * 2200, y: (rnd() - 0.5) * 1900, s: 3 + rnd() * 4
  }));

  const clampK = k => Math.min(6, Math.max(0.28, k));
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
  const mixWhite = (hex, t = 0.45) => {
    const h = String(hex).replace('#', '');
    const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const r = parseInt(n.slice(0, 2), 16) || 0, g = parseInt(n.slice(2, 4), 16) || 0, b = parseInt(n.slice(4, 6), 16) || 0;
    const f = v => Math.round(v + (255 - v) * t);
    return `rgb(${f(r)},${f(g)},${f(b)})`;
  };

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

  /* ── 그리기 ── */
  const labelBoxes = [];
  function draw() {
    // 배경 — 딥 코스모스 + 아주 옅은 색온도 차
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.42, 0, W * 0.5, H * 0.52, Math.max(W, H) * 0.82);
    bg.addColorStop(0, '#0a0c14');
    bg.addColorStop(0.55, '#07080e');
    bg.addColorStop(1, '#030409');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    // 아주 옅은 성운 띠 (화면 고정)
    const neb = (cx, cy, rr, col, al) => {
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
      g.addColorStop(0, hexA(col, al));
      g.addColorStop(1, hexA(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cx, cy, rr, 0, TAU); ctx.fill();
    };
    neb(W * 0.2, H * 0.16, Math.max(W, H) * 0.4, '#5b6bd6', 0.045);
    neb(W * 0.86, H * 0.82, Math.max(W, H) * 0.42, '#7a4bb0', 0.035);
    neb(W * 0.7, H * 0.2, Math.max(W, H) * 0.3, '#2f6b8f', 0.03);

    ctx.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y);

    /* ── 원형 궤도 오라 ── */
    const R = haloR;
    const k = view.k;
    ctx.save();
    if (stretchY > 1) ctx.scale(1, stretchY);
    let g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
    g.addColorStop(0, 'rgba(9,11,22,0.42)');
    g.addColorStop(0.62, 'rgba(6,7,15,0.42)');
    g.addColorStop(1, 'rgba(4,5,11,0.6)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.fill();

    // 안쪽에 아주 옅은 은하 빛
    g = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 0.82);
    g.addColorStop(0, 'rgba(96,104,190,0.055)');
    g.addColorStop(0.55, 'rgba(96,104,190,0.02)');
    g.addColorStop(1, 'rgba(96,104,190,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, R * 0.82, 0, TAU); ctx.fill();

    // 궤도 가장자리의 부드러운 빛
    g = ctx.createRadialGradient(0, 0, R * 0.66, 0, 0, R * 1.2);
    g.addColorStop(0, 'rgba(110,128,230,0)');
    g.addColorStop(0.66, 'rgba(110,128,230,0.045)');
    g.addColorStop(0.85, 'rgba(150,128,230,0.075)');
    g.addColorStop(1, 'rgba(90,100,190,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, R * 1.2, 0, TAU); ctx.fill();

    const lw = 1 / k;
    const rim = ctx.createLinearGradient(-R * 0.8, -R, R * 0.7, R);
    rim.addColorStop(0, 'rgba(214,224,255,0.22)');
    rim.addColorStop(0.35, 'rgba(150,168,255,0.06)');
    rim.addColorStop(0.66, 'rgba(178,150,255,0.13)');
    rim.addColorStop(1, 'rgba(140,160,255,0.04)');
    ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU);
    ctx.strokeStyle = rim; ctx.lineWidth = lw; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU);
    ctx.strokeStyle = 'rgba(150,166,255,0.05)'; ctx.lineWidth = lw * 7; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, R + lw * 3.4, 0, TAU);
    ctx.strokeStyle = 'rgba(140,158,255,0.035)'; ctx.lineWidth = lw * 12; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, R * 0.905, 0, TAU);
    ctx.setLineDash([7, 26]);
    ctx.strokeStyle = 'rgba(166,182,255,0.055)'; ctx.lineWidth = lw * 0.7; ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    /* ── 성단 성운 ── */
    for (const h of hubs) {
      if (!visible(h)) continue;
      const rad = (h.lobe || 24) * (items.length < 90 ? 3.1 : 2.25);
      const sx = h.ax * k + view.x, sy = h.ay * k + view.y;
      if (sx < -rad * k || sx > W + rad * k || sy < -rad * k || sy > H + rad * k) continue;
      const c = o.colorOf(h);
      const hot = h === hovered || h === selected;
      const gg = ctx.createRadialGradient(h.ax, h.ay, 0, h.ax, h.ay, rad);
      gg.addColorStop(0, hexA(c, hot ? 0.3 : 0.21));
      gg.addColorStop(0.2, hexA(c, hot ? 0.16 : 0.11));
      gg.addColorStop(0.52, hexA(c, 0.042));
      gg.addColorStop(1, hexA(c, 0));
      ctx.fillStyle = gg;
      ctx.beginPath(); ctx.arc(h.ax, h.ay, rad, 0, TAU); ctx.fill();
    }

    /* ── 별 ── */
    for (const s of stars) {
      const tw = 0.75 + 0.25 * Math.sin(s.tw * 6.283);
      ctx.beginPath();
      ctx.arc(s.x, s.y, Math.max(0.35, s.r / Math.max(0.7, k)), 0, TAU);
      ctx.fillStyle = `rgba(226,234,255,${s.a * tw})`;
      ctx.fill();
    }
    for (const sp of sparkles) {
      const rad = sp.s / Math.max(0.8, k);
      const gg = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, rad * 2.4);
      gg.addColorStop(0, 'rgba(226,236,255,0.55)');
      gg.addColorStop(0.3, 'rgba(190,210,255,0.12)');
      gg.addColorStop(1, 'rgba(190,210,255,0)');
      ctx.fillStyle = gg;
      ctx.beginPath(); ctx.arc(sp.x, sp.y, rad * 2.4, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(226,236,255,0.28)';
      ctx.lineWidth = 0.7 / k;
      ctx.beginPath();
      ctx.moveTo(sp.x - rad * 1.8, sp.y); ctx.lineTo(sp.x + rad * 1.8, sp.y);
      ctx.moveTo(sp.x, sp.y - rad * 1.8); ctx.lineTo(sp.x, sp.y + rad * 1.8);
      ctx.stroke();
    }

    const focus = focusOf();
    const hi = focus ? nbr.get(focus.id) : null;
    litSet.clear();
    if (focus && hi) { litSet.add(focus.id); hi.forEach(id => litSet.add(id)); }
    const lit = n => visible(n) && (!hi || litSet.has(n.id));

    /* ── 연결선 ── */
    const byColor = new Map();
    const plain = [];
    for (const l of L) {
      if (!visible(l.s) || !visible(l.t)) continue;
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
      for (const l of arr) { ctx.moveTo(l.s.x, l.s.y); ctx.lineTo(l.t.x, l.t.y); }
      ctx.strokeStyle = c;
      ctx.globalAlpha = dimmed ? 0.05 : fewNotes ? 0.3 : 0.13;
      ctx.lineWidth = (fewNotes ? 0.85 : 0.5) / Math.max(0.75, k);
      ctx.stroke();
    }
    if (plain.length) {
      ctx.beginPath();
      for (const l of plain) { ctx.moveTo(l.s.x, l.s.y); ctx.lineTo(l.t.x, l.t.y); }
      ctx.strokeStyle = 'rgba(196,210,240,0.05)';
      ctx.globalAlpha = 1;
      ctx.lineWidth = 0.45 / Math.max(0.75, k);
      ctx.stroke();
    }
    if (hi) {
      ctx.beginPath();
      for (const l of L) {
        if (!litSet.has(l.s.id) || !litSet.has(l.t.id)) continue;
        ctx.moveTo(l.s.x, l.s.y); ctx.lineTo(l.t.x, l.t.y);
      }
      ctx.strokeStyle = o.colorOf(focus);
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 0.85 / Math.max(0.75, k);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    /* ── 메모 별 (글로우) — 더하기 혼합으로 성운처럼 겹쳐 빛나게 ── */
    ctx.globalCompositeOperation = 'lighter';
    for (const n of items) {
      if (!visible(n)) continue;
      const nsx = n.x * k + view.x, nsy = n.y * k + view.y;
      if (nsx < -48 || nsx > W + 48 || nsy < -48 || nsy > H + 48) continue;
      const on_ = lit(n);
      const c = o.colorOf(n);
      const isFocus = focus === n;
      if (!on_) {
        ctx.beginPath(); ctx.arc(n.x, n.y, Math.max(0.7, n.r * 0.7), 0, TAU);
        ctx.fillStyle = 'rgba(148,162,190,0.13)'; ctx.fill();
        continue;
      }
      const near = hi && litSet.has(n.id);
      const sz = Math.max(n.r * 12, (isFocus ? 42 : (items.length < 90 ? 52 : 30)) / k) * (isFocus ? 1.3 : 1);
      const sp = sprite(c);
      ctx.globalAlpha = (isFocus ? 1 : near ? 0.95 : dimmed ? 0.4 : 0.62) * (n.tw || 0.85);
      ctx.drawImage(sp, n.x - sz / 2, n.y - sz / 2, sz, sz);
      ctx.globalAlpha = 1;
      const cr = Math.max(n.r * 0.55, (isFocus ? 1.8 : 0.95) / k);
      ctx.beginPath(); ctx.arc(n.x, n.y, cr, 0, TAU);
      ctx.fillStyle = mixWhite(c, isFocus ? 0.75 : 0.2 + 0.4 * (n.tw || 0.5));
      ctx.fill();
      if (isFocus) {
        ctx.beginPath(); ctx.arc(n.x, n.y, cr + 5 / k, 0, TAU);
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1 / k; ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';

    /* ── 라벨은 화면 좌표에서 (글자 크기가 줌과 무관하게 선명하게) ── */
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    labelBoxes.length = 0;
    const wide = W >= 720;
    const cap = labelMode === 'pick'
      ? (wide ? 99 : (k < 0.62 ? 13 : 99))
      : k < 0.6 ? (wide ? 17 : 10)
        : k < 0.95 ? (wide ? 21 : 13)
          : k < 1.5 ? (wide ? 21 : 16) : 99;
    const hudTop = wide ? 50 : 46;
    const inStage = (x, y, w, h) => x > 8 && x + w < W - 8 && y > hudTop && y + h < H - 46;
    const overlap = (b, pad = 4) => labelBoxes.some(o => b.x < o.x + o.w + pad && b.x + b.w + pad > o.x && b.y < o.y + o.h + pad && b.y + b.h + pad > o.y);

    const cand = hubs.filter(h => visible(h) && lit(h))
      .sort((a, b) => (b === focus) - (a === focus) || (b.weight || 0) - (a.weight || 0));
    let shown = 0;
    for (const h of cand) {
      const forced = h === focus || h === hovered;
      if (!forced && shown >= cap) continue;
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
      const sx0 = h.x * k + view.x, sy0 = h.y * k + view.y;
      const lobePx = h.lobe * k;
      const baseA = (Math.atan2(h.ay, h.ax) || -Math.PI / 2);
      const angles = [baseA, baseA - 0.55, baseA + 0.55, baseA - 1.05, baseA + 1.05, -Math.PI / 2, Math.PI / 2, 0, Math.PI, baseA - 1.6, baseA + 1.6];
      const dists = [lobePx * 0.92 + 15 + bh / 2, lobePx + 40 + bh / 2, lobePx * 1.25 + 56 + bh / 2];
      let box = null, lx = 0, ly = 0;
      let bestScore = Infinity, bestOv = Infinity, bestBox = null, bestLx = 0, bestLy = 0;
      for (const dist of dists) {
        for (const a of angles) {
          lx = sx0 + Math.cos(a) * dist;
          ly = sy0 + Math.sin(a) * dist;
          const b = { x: lx - bw / 2, y: ly - bh / 2, w: bw, h: bh };
          if (!inStage(b.x, b.y, b.w, b.h)) continue;
          // 겹침 정도를 점수로: 가장 적게 겹치는 자리를 고른다
          let ov = 0;
          for (const ob of labelBoxes) {
            const ox = Math.min(b.x + b.w, ob.x + ob.w) - Math.max(b.x, ob.x);
            const oy = Math.min(b.y + b.h, ob.y + ob.h) - Math.max(b.y, ob.y);
            if (ox > -4 && oy > -4) ov += Math.max(0, ox + 4) * Math.max(0, oy + 4);
          }
          const score = ov * 10 + dist * 0.35;
          if (score < bestScore) { bestScore = score; bestOv = ov; bestBox = b; bestLx = lx; bestLy = ly; }
          if (ov === 0) { box = b; break; }
        }
        if (box) break;
      }
      if (!box) {
        // 겹치지 않는 자리가 없으면 (직접 고른 성단이 아니면) 이름을 비켜 둔다
        if (!forced && bestOv > 60) continue;
        box = bestBox; lx = bestLx; ly = bestLy;
      }
      if (!box) continue;
      labelBoxes.push({ ...box, hub: h });
      shown++;

      const isFocus = forced;
      ctx.beginPath();
      roundRect(ctx, box.x, box.y, bw, bh, bh / 2);
      ctx.fillStyle = isFocus ? hexA(c, 0.24) : 'rgba(8,10,17,0.74)';
      ctx.fill();
      ctx.strokeStyle = isFocus ? hexA(c, 0.9) : hexA(c, 0.26);
      ctx.lineWidth = isFocus ? 1.1 : 0.8;
      ctx.stroke();
      // 컬러 도트
      ctx.beginPath();
      ctx.arc(box.x + padX + dot / 2, box.y + bh / 2, dot / 2, 0, TAU);
      ctx.fillStyle = mixWhite(c, 0.15);
      ctx.shadowColor = hexA(c, 0.95);
      ctx.shadowBlur = 7;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.font = `${big || isFocus ? 600 : 500} ${fs}px ${o.font}`;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = isFocus ? '#ffffff' : 'rgba(240,244,252,0.94)';
      ctx.fillText(name, box.x + padX + dot + gap, box.y + bh / 2 + 0.5);
      ctx.font = `600 9.2px ${o.mono}`;
      ctx.textAlign = 'right';
      ctx.fillStyle = hexA(c, 0.8);
      ctx.fillText(num, box.x + bw - padX, box.y + bh / 2 + 0.6);
    }

    /* ── 메모 제목: 골라 보기 / 확대 / 선택 이웃 ── */
    const showAll = labelMode === 'pick';
    const few = items.length <= 60;   // 샘플처럼 적을 때는 이름을 바로 보여 준다
    if (showAll || few || hi || k >= 1.4) {
      const itemCap = showAll ? (wide ? 46 : 16) : few ? (wide ? 24 : 10) : (wide ? 30 : 12);
      const rank = n => (n === focus ? 3 : hi && litSet.has(n.id) ? 2 : 1);
      const list = items.filter(n => visible(n) && lit(n) && (showAll || few ? true : (hi ? litSet.has(n.id) : k >= 1.4)))
        .sort((a, b) => rank(b) - rank(a) || degOf(b) - degOf(a));
      let ic = 0;
      for (const n of list) {
        if (ic >= itemCap) break;
        const isFocus = n === focus;
        const near = hi && litSet.has(n.id);
        const x0 = n.x * k + view.x, y0 = n.y * k + view.y;
        if (x0 < 12 || x0 > W - 12 || y0 < hudTop || y0 > H - 34) continue;
        const fs = isFocus ? 10.6 : 10;
        ctx.font = `${isFocus ? 600 : 400} ${fs}px ${o.font}`;
        const txt = clip(n.label, wide ? 18 : 12);
        const tw = ctx.measureText(txt).width;
        const bx = x0 - tw / 2, by = y0 + Math.max(5, n.r * k + 3);
        const box = { x: bx - 3, y: by - 1, w: tw + 6, h: fs * 1.35 + 2, hub: null };
        if (overlap(box, 2)) continue;
        labelBoxes.push(box);
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.strokeStyle = 'rgba(4,6,11,0.92)';
        ctx.lineWidth = 2.6;
        ctx.strokeText(txt, x0, by);
        ctx.fillStyle = isFocus ? '#ffffff' : near ? 'rgba(246,249,255,0.96)' : 'rgba(222,230,246,0.72)';
        ctx.fillText(txt, x0, by);
        ic++;
      }
    }
    ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
  }

  function loop() { tick(); draw(); raf = alpha > 0.004 ? requestAnimationFrame(loop) : 0; }
  function settle(n = 240) { alpha = Math.min(alpha, 0.55); for (let i = 0; i < n; i++) tick(); alpha = 0.26; draw(); }
  function reheat(a = 0.35) { alpha = Math.max(alpha, a); if (!raf && !document.hidden) raf = requestAnimationFrame(loop); }
  function redraw() { draw(); }

  const pt = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const toWorld = (sx, sy) => [(sx - view.x) / view.k, (sy - view.y) / view.k];

  function hitLabel(sx, sy) {
    for (const b of labelBoxes) {
      if (sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h) return b.hub;
    }
    return null;
  }

  function hit(sx, sy) {
    const lab = hitLabel(sx, sy);
    if (lab) return lab;
    const [x, y] = toWorld(sx, sy);
    let found = null, bestD = Infinity;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (!visible(n)) continue;
      const r = Math.max(n.r + 7 / view.k, (n.hub ? 16 : 8) / view.k);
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
      const k = Math.min(6, Math.max(0.28, pinch.k * (d / pinch.d)));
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

  canvas.addEventListener('pointerleave', () => { if (hovered) { hovered = null; on.hover?.(null); redraw(); } }, sig);

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const [sx, sy] = pt(e);
    const k = Math.min(6, Math.max(0.28, view.k * Math.exp(-e.deltaY * 0.0014)));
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
    pad = Math.max(6, Math.min(pad, Math.min(W, H) * 0.045));
    const mobile = W < 640;
    const ins = mobile
      ? { l: 8, r: 8, t: 78, b: 62 }
      : { l: 26, r: 26, t: 52, b: 66 };
    const aw = Math.max(120, W - ins.l - ins.r), ah = Math.max(120, H - ins.t - ins.b);

    // 필터·검색이 없으면 원형 궤도 전체가 화면에 들어오게
    if (!match && vis.length === nodes.length) {
      const R = haloR * 1.015;
      view.k = Math.max(0.12, Math.min(aw / (2 * R), ah / (2 * haloRY * 1.015)));
      view.x = ins.l + aw / 2;
      view.y = ins.t + ah / 2;
      redraw();
      return;
    }
    const q = (arr, p) => arr.slice().sort((a, b) => a - b)[Math.min(arr.length - 1, Math.max(0, Math.round((arr.length - 1) * p)))];
    const xs = vis.map(n => n.x), ys = vis.map(n => n.y);
    let x0 = q(xs, 0), x1 = q(xs, 1), y0 = q(ys, 0), y1 = q(ys, 1);
    // 궤도 테두리까지 보이도록 조금 넓게
    const ex = Math.max(60, (x1 - x0) * 0.11), ey = Math.max(60, (y1 - y0) * 0.11);
    x0 -= ex; x1 += ex; y0 -= ey; y1 += ey;
    const w = Math.max(80, x1 - x0), h = Math.max(80, y1 - y0);
    const k = Math.min((aw - pad * 2) / w, (ah - pad * 2) / h, 2.2);
    view.k = Math.max(0.12, k);
    view.x = ins.l + aw / 2 - ((x0 + x1) / 2) * view.k;
    view.y = ins.t + ah / 2 - ((y0 + y1) / 2) * view.k;
    redraw();
  }

  function zoomBy(f) {
    const k = Math.min(6, Math.max(0.28, view.k * f));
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
    setLabelMode(m) { labelMode = m === 'pick' ? 'pick' : 'browse'; redraw(); },
    focus(id, k = 1.5) {
      const n = byId.get(id); if (!n) return;
      view.k = Math.min(6, Math.max(view.k, k));
      view.x = W / 2 - n.x * view.k; view.y = H / 2 - n.y * view.k;
      selected = n; on.select?.(n); redraw();
    },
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
