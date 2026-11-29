/* graph.js — 의존성 없는 Canvas 2D force-directed 그래프
   기획·코어 구조: 클로드 '김윤찬프로 사용 프로젝트' 설계안을 기반으로 확장.
   공개 API: buildGraph(items, opts) / createGraph(canvas, graph, opts) */

const TAU = Math.PI * 2;

/* ── 그래프 만들기: 아이템 노드 + 키워드 허브 + 아이템↔아이템 직접 엣지 ── */
export function buildGraph(items, { minShared = 2, minScore = 0.9, topK = 4, maxDf = 0.34 } = {}) {
  const N = Math.max(items.length, 1);
  const df = new Map();
  items.forEach(it => new Set(it.keywords || []).forEach(k => df.set(k, (df.get(k) || 0) + 1)));
  const ok = k => df.get(k) >= 2 && df.get(k) / N <= maxDf;
  const idf = k => Math.log(N / df.get(k));

  const nodes = items.map(it => ({
    id: it.id, label: it.title, hub: false, source: it.source, data: it
  }));
  const links = [];

  for (const [k, n] of df) if (ok(k)) {
    nodes.push({ id: 'k:' + k, label: k, hub: true, weight: n, source: 'hub' });
  }
  items.forEach(it => new Set((it.keywords || []).filter(ok)).forEach(k =>
    links.push({ source: it.id, target: 'k:' + k, w: 0.7, dist: 58 })));

  // 아이템끼리: 공유 키워드가 2개 이상이고 희소성 점수가 충분할 때만
  const best = items.map(() => []);
  for (let i = 0; i < items.length; i++) {
    const A = new Set((items[i].keywords || []).filter(ok));
    if (!A.size) continue;
    for (let j = i + 1; j < items.length; j++) {
      const sh = [...new Set(items[j].keywords || [])].filter(k => A.has(k));
      if (sh.length < minShared) continue;
      const s = sh.reduce((a, k) => a + idf(k), 0);
      if (s >= minScore) { best[i].push([j, s]); best[j].push([i, s]); }
    }
  }
  const keep = new Map();
  best.forEach((arr, i) => arr.sort((a, b) => b[1] - a[1]).slice(0, topK).forEach(([j, s]) =>
    keep.set(Math.min(i, j) + '-' + Math.max(i, j), [Math.min(i, j), Math.max(i, j), s])));
  for (const [i, j, s] of keep.values())
    links.push({ source: items[i].id, target: items[j].id, w: Math.min(1.8, s / 2.2), dist: 104, direct: true });

  return { nodes, links };
}

/* ── 렌더러 ── */
export function createGraph(canvas, graph, opt = {}) {
  const o = {
    charge: 4200, linkK: 0.035, gravity: 0.05, decay: 0.6,
    font: 'system-ui, -apple-system, "Segoe UI", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif',
    colorOf: () => '#e9a23b',
    bg: '#0b0d10',
    ...opt
  };
  const { nodes, links } = graph;
  const ctx = canvas.getContext('2d');
  const ac = new AbortController(), sig = { signal: ac.signal };
  const byId = new Map(nodes.map(n => [n.id, n]));

  const L = links.map(l => ({ ...l, s: byId.get(l.source), t: byId.get(l.target) }))
    .filter(l => l.s && l.t);
  const nbr = new Map(nodes.map(n => [n.id, new Set()]));
  L.forEach(l => { nbr.get(l.s.id).add(l.t.id); nbr.get(l.t.id).add(l.s.id); });

  // 소스별로 조금씩 다른 구역에서 시작하도록 시드 (별자리 느낌)
  const sourceOrder = [...new Set(nodes.filter(n => !n.hub).map(n => n.source))];
  nodes.forEach((n, i) => {
    const deg = nbr.get(n.id).size;
    n.r = n.hub ? 3.0 + Math.min(5.6, 1.8 * Math.sqrt(deg)) : 3.4 + Math.min(5.2, 1.55 * Math.sqrt(deg));
    if (n.x == null) {
      const a = i * 2.39996;
      let d = 26 * Math.sqrt(i);
      if (!n.hub && sourceOrder.length > 1) {
        const sIdx = sourceOrder.indexOf(n.source);
        const ang = (sIdx / sourceOrder.length) * TAU + 0.4;
        const dist = 150 + 60 * Math.sqrt((i % 17));
        n.x = Math.cos(ang) * dist + Math.cos(a) * d * 0.5;
        n.y = Math.sin(ang) * dist + Math.sin(a) * d * 0.5;
      } else {
        n.x = d * Math.cos(a); n.y = d * Math.sin(a);
      }
    }
    n.vx = n.vy = 0;
  });

  const view = { k: 1, x: 0, y: 0 };
  let alpha = 1, raf = 0, queued = false, W = 0, H = 0, dpr = 1;
  let selected = null, hovered = null, match = null;
  const on = {};
  const visible = n => !match || match.has(n.id);
  const litSet = new Set();

  function tick() {
    const n = nodes.length;
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy || 0.01;
        if (d2 > 640000) continue;
        const d = Math.sqrt(d2), f = o.charge * alpha / d2 / d;
        dx *= f; dy *= f;
        a.vx -= dx; a.vy -= dy; b.vx += dx; b.vy += dy;
      }
    }
    for (const l of L) {
      const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y, d = Math.hypot(dx, dy) || 1;
      const f = (d - (l.dist ?? 60)) * o.linkK * (l.w ?? 1) * alpha / d;
      l.s.vx += dx * f; l.s.vy += dy * f;
      l.t.vx -= dx * f; l.t.vy -= dy * f;
    }
    for (const nd of nodes) {
      if (nd.fx != null) { nd.x = nd.fx; nd.y = nd.fy; nd.vx = nd.vy = 0; continue; }
      nd.vx = (nd.vx - nd.x * o.gravity * alpha * 0.4) * o.decay;
      nd.vy = (nd.vy - nd.y * o.gravity * alpha * 0.4) * o.decay;
      nd.x += nd.vx; nd.y += nd.vy;
      const rr = Math.hypot(nd.x, nd.y);            // 고립 노드가 멀리 날아가지 않게
      if (rr > 620) { const f2 = 620 / rr; nd.x *= f2; nd.y *= f2; nd.vx *= 0.5; nd.vy *= 0.5; }
    }
    alpha *= 0.986;
  }

  // 배경 별 (월드 좌표 고정, 시드 고정)
  let seed = 20261129;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 260 }, () => ({
    x: (rnd() - 0.5) * 2600, y: (rnd() - 0.5) * 2000, r: 0.4 + rnd() * 1.1, a: 0.05 + rnd() * 0.22
  }));

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = o.bg;
    ctx.fillRect(0, 0, W, H);

    // 은은한 중심광
    const grd = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.62);
    grd.addColorStop(0, 'rgba(255,255,255,0.045)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, W, H);

    ctx.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y);

    for (const s of stars) {
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r / Math.max(0.7, view.k), 0, TAU);
      ctx.fillStyle = `rgba(255,255,255,${s.a})`; ctx.fill();
    }

    const focus = selected || hovered;
    const hi = focus ? nbr.get(focus.id) : null;
    litSet.clear();
    if (focus && hi) { litSet.add(focus.id); hi.forEach(id => litSet.add(id)); }
    const lit = n => visible(n) && (!hi || litSet.has(n.id));

    // 연결선: 기본 → 강조 2패스
    for (const pass of [false, true]) {
      ctx.beginPath();
      for (const l of L) {
        const both = lit(l.s) && lit(l.t);
        if (both !== pass) continue;
        ctx.moveTo(l.s.x, l.s.y); ctx.lineTo(l.t.x, l.t.y);
      }
      if (pass) {
        const c = focus ? o.colorOf(focus) : 'rgba(255,255,255,0.55)';
        ctx.strokeStyle = c;
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = 0.9 / view.k;
      } else {
        ctx.strokeStyle = 'rgba(255,255,255,0.11)';
        ctx.globalAlpha = 1;
        ctx.lineWidth = 0.7 / view.k;
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 허브 라벨 먼저(뒤), 그 다음 점
    ctx.font = `${11.5 / clampK(view.k)}px ${o.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const n of nodes) {
      if (!n.hub) continue;
      const lit_ = lit(n);
      const isFocus = focus === n;
      if (!lit_ && hi) continue;
      const lw = ctx.measureText(n.label).width;
      const px = 6 / clampK(view.k), h = 16 / clampK(view.k);
      ctx.beginPath();
      roundRect(ctx, n.x - lw / 2 - px, n.y - h / 2, lw + px * 2, h, h / 2);
      ctx.fillStyle = isFocus ? 'rgba(255,255,255,0.14)' : 'rgba(12,14,18,0.72)';
      ctx.fill();
      ctx.strokeStyle = isFocus ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.20)';
      ctx.lineWidth = 1 / view.k;
      ctx.stroke();
      ctx.fillStyle = isFocus ? '#ffffff' : 'rgba(232,236,244,0.72)';
      ctx.fillText(n.label, n.x, n.y + 0.5 / view.k);
    }

    for (const n of nodes) {
      if (n.hub) continue;
      const lit_ = lit(n);
      const c = o.colorOf(n);
      const isFocus = focus === n;
      if (!lit_) {
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, TAU);
        ctx.fillStyle = 'rgba(255,255,255,0.13)'; ctx.fill();
        continue;
      }
      if (isFocus || (hi && litSet.has(n.id))) {
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 4 / view.k, 0, TAU);
        ctx.fillStyle = hexA(c, isFocus ? 0.30 : 0.18); ctx.fill();
      }
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, TAU);
      ctx.fillStyle = c; ctx.fill();
      if (isFocus) {
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 6 / view.k, 0, TAU);
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2 / view.k; ctx.stroke();
      }
    }

    // 라벨: 허브 pill 자리를 먼저 잡고, 아이템 라벨은 겹치면 건너뛴다
    const fh = 11.5 / clampK(view.k);
    ctx.font = `${fh}px ${o.font}`;
    const boxes = [];
    for (const n of nodes) {
      if (!n.hub || !visible(n) || !lit(n)) continue;
      const w = ctx.measureText(n.label).width + 16 / clampK(view.k);
      const h = 17 / clampK(view.k);
      boxes.push({ x: n.x - w / 2, y: n.y - h / 2, w, h });
    }
    ctx.globalAlpha = 1;
    const fs = 12 / clampK(view.k);
    ctx.font = `${fs}px ${o.font}`;
    const overlap = (x, y, w, h) => boxes.some(b => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y);
    const order = [...nodes].sort((a, b) => rank(b) - rank(a));
    function rank(n) {
      if (n === focus) return 1000;
      if (hi && litSet.has(n.id)) return 500;
      return 0;
    }
    for (const n of order) {
      if (n.hub || !visible(n) || !lit(n)) continue;
      const isFocus = focus === n;
      const near = hi && litSet.has(n.id);
      if (!(isFocus || near || view.k > 0.85 || nbr.get(n.id).size <= 1)) continue;
      const txt = clip(n.label, 22);
      const w = ctx.measureText(txt).width;
      const sx = n.x * view.k + view.x, half = w * view.k / 2;
      if (sx - half < 4 || sx + half > W - 4) continue;   // 화면 밖으로 잘리는 라벨은 생략
      const x = n.x - w / 2, y = n.y + n.r + 3 / clampK(view.k);
      if (overlap(x - 2, y, w + 4, fs * 1.2)) continue;
      boxes.push({ x: x - 2, y, w: w + 4, h: fs * 1.2 });
      ctx.lineWidth = 2.4 / clampK(view.k);
      ctx.strokeStyle = 'rgba(6,8,11,0.85)';
      ctx.strokeText(txt, n.x, y + fs * 0.62);
      ctx.fillStyle = isFocus ? '#ffffff' : 'rgba(233,238,247,0.92)';
      ctx.fillText(txt, n.x, y + fs * 0.62);
    }
  }

  function roundRect(c, x, y, w, h, r) {
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }
  const clampK = k => Math.min(2.4, Math.max(0.55, k));
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const hexA = (hex, a) => {
    const h = hex.replace('#', '');
    const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const r = parseInt(n.slice(0, 2), 16), g = parseInt(n.slice(2, 4), 16), b = parseInt(n.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${a})`;
  };

  function loop() { tick(); draw(); raf = alpha > 0.004 ? requestAnimationFrame(loop) : 0; }
  function settle(n = 240) { for (let i = 0; i < n; i++) tick(); alpha = 0.35; }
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
      const r = Math.max(n.r + 7 / view.k, (n.hub ? 14 : 9) / view.k);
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
      const k = Math.min(6, Math.max(0.25, pinch.k * (d / pinch.d)));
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
    if (drag) { [drag.fx, drag.fy] = toWorld(sx, sy); reheat(0.18); }
    else if (pan) { view.x = sx + pan.x; view.y = sy + pan.y; redraw(); }
    canvas.style.cursor = drag ? 'grabbing' : 'grabbing';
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

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const [sx, sy] = pt(e);
    const k = Math.min(6, Math.max(0.25, view.k * Math.exp(-e.deltaY * 0.0014)));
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

  function fit(pad = 60) {
    const vis = nodes.filter(visible);
    if (!vis.length) return;
    pad = Math.max(22, Math.min(pad, Math.min(W, H) * 0.09));
    // 극단값(멀리 떨어진 고립 노드)에 화면이 끌려가지 않도록 2~98% 구간으로 맞춘다
    const q = (arr, p) => arr.slice().sort((a, b) => a - b)[Math.min(arr.length - 1, Math.max(0, Math.round((arr.length - 1) * p)))];
    const xs = vis.map(n => n.x), ys = vis.map(n => n.y);
    const trim = 0;
    let x0 = q(xs, trim), x1 = q(xs, 1 - trim), y0 = q(ys, trim), y1 = q(ys, 1 - trim);
    const w = Math.max(60, x1 - x0), h = Math.max(60, y1 - y0);
    const k = Math.min((W - pad * 2) / w, (H - pad * 2) / h, 1.35);
    view.k = Math.max(0.25, k);
    view.x = W / 2 - ((x0 + x1) / 2) * view.k;
    view.y = H / 2 - ((y0 + y1) / 2) * view.k;
    redraw();
  }

  function zoomBy(f) {
    const k = Math.min(6, Math.max(0.25, view.k * f));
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
    node: id => byId.get(id),
    neighbors: id => [...(nbr.get(id) ?? [])].map(i => byId.get(i)).filter(Boolean),
    positions: () => nodes.map(({ id, x, y }) => ({ id, x, y })),
    restore(positions) {
      const m = new Map(positions.map(p => [p.id, p]));
      nodes.forEach(n => { const p = m.get(n.id); if (p) { n.x = p.x; n.y = p.y; } });
      alpha = 0.2; redraw();
    },
    fit, zoomBy, reheat, settle,
    get linkCount() { return L.length; },
    get view() { return { ...view, alpha }; },
    get size() { return { W, H }; },
    destroy() { cancelAnimationFrame(raf); ro.disconnect(); ac.abort(); }
  };
}
