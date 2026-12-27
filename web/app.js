/* 几个人 —— 本地人物关系连接图 */
(function () {
  'use strict';

  const G = window.GRAPH;
  const resultBox = document.getElementById('result');
  const fromInput = document.getElementById('from');
  const toInput = document.getElementById('to');
  const fromPanel = document.getElementById('from-sug');
  const toPanel = document.getElementById('to-sug');
  const statEl = document.getElementById('stat');
  const noticeEl = document.getElementById('notice');
  const viewIntro = document.getElementById('view-intro');
  const viewResult = document.getElementById('view-result');

  if (!G || !G.nodes || !G.nodes.length) {
    resultBox.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = '没有数据。先运行 node build/build-graph.mjs 生成 web/graph.js。';
    resultBox.appendChild(p);
    return;
  }

  const TYPES = G.types || {};
  const RANK = { strong: 0, medium: 1, weak: 2 };
  // 不设步数上限：只要在同一认识圈内、顺向能走通，就画出来
  const MAX_PATHS = 8;

  const rankOf = (t) => {
    const s = TYPES[t] && TYPES[t].strength;
    return s && RANK[s] != null ? RANK[s] : 1;
  };
  const strengthOf = (t) => (TYPES[t] && TYPES[t].strength) || 'medium';
  // 关系类型默认按类型名显示；只有仍保留方向约定的类型（如师从的 a=学生、b=老师）在逆着记录方向走时换用反向标签
  const labelOf = (e, fromId) => {
    if (!e) return '?';
    const t = TYPES[e.type];
    if (t && t.reverseLabel && fromId === e.b && e.a !== e.b) return t.reverseLabel;
    return e.type || '?';
  };

  /* ---------- 索引 ---------- */
  const baseById = new Map(G.nodes.map((n) => [n.id, n]));
  const baseAdj = new Map(G.nodes.map((n) => [n.id, []]));
  // 只用于判断两人是否同属一个认识圈（不看方向），给无路时的话术分类
  const weakAdj = new Map(G.nodes.map((n) => [n.id, []]));
  for (const e of G.edges) {
    if (!baseAdj.has(e.a) || !baseAdj.has(e.b)) continue;
    baseAdj.get(e.a).push({ to: e.b, e });
    weakAdj.get(e.a).push(e.b);
    weakAdj.get(e.b).push(e.a);
  // 存在对称约定的类型都在 types.json 里标 symmetric:true；若将来新增单向类型（symmetric:false），只顺着 a→b 走
    if (TYPES[e.type] && TYPES[e.type].symmetric === false) continue;
    baseAdj.get(e.b).push({ to: e.a, e });
  }
  const compOf = new Map();
  {
    let cid = 0;
    for (const n of G.nodes) {
      if (compOf.has(n.id)) continue;
      const st = [n.id];
      compOf.set(n.id, cid);
      while (st.length) {
        const u = st.pop();
        for (const v of weakAdj.get(u) || []) {
          if (!compOf.has(v)) {
            compOf.set(v, cid);
            st.push(v);
          }
        }
      }
      cid++;
    }
  }

  const byId = baseById;
  const adj = baseAdj;

  /* ---------- 最短路径 ---------- */
  function findPaths(start, goal) {
    if (start === goal) return { depth: 0, paths: [] };
    if (!adj.has(start) || !adj.has(goal)) return { depth: -1, paths: [] };

    const dist = new Map([[start, 0]]);
    // 前驱里连边对象一起记下来：同一对人可能既有同事又有同校，不能事后再猜
    const prev = new Map();
    let frontier = [start];

    while (frontier.length) {
      const next = [];
      for (const u of frontier) {
        const d = dist.get(u);
        const nb = (adj.get(u) || []).slice().sort((x, y) => rankOf(x.e.type) - rankOf(y.e.type));
        for (const item of nb) {
          const to = item.to;
          if (to === start) continue;
          if (!dist.has(to)) {
            dist.set(to, d + 1);
            prev.set(to, [{ from: u, e: item.e }]);
            next.push(to);
          } else if (dist.get(to) === d + 1) {
            const arr = prev.get(to) || [];
            if (!arr.some((x) => x.from === u && x.e === item.e)) arr.push({ from: u, e: item.e });
          }
        }
      }
      if (dist.has(goal)) break;
      frontier = next;
    }

    if (!dist.has(goal)) return { depth: -1, paths: [] };

    // 先攒够候选再统一排序，避免先遍历到的少数路线挤掉真正更优的走法
    const RAW_CAP = MAX_PATHS * 50;
    const STEP_CAP = 400000;
    const raw = [];
    const stack = [{ nodes: [goal], edges: [] }];
    let steps = 0;
    while (stack.length && raw.length < RAW_CAP && steps++ < STEP_CAP) {
      const cur = stack.pop();
      const head = cur.nodes[0];
      if (head === start) {
        // 回溯出来已经是 [start, ..., goal]，不能再反转
        raw.push({ nodes: cur.nodes.slice(), edges: cur.edges.slice() });
        continue;
      }
      for (const p of prev.get(head) || []) {
        stack.push({ nodes: [p.from].concat(cur.nodes), edges: [p.e].concat(cur.edges) });
      }
    }

    const paths = raw
      .map((p) => {
        let score = 0;
        for (const e of p.edges) score += e ? rankOf(e.type) : 1;
        return { nodes: p.nodes, edges: p.edges, score };
      })
      .sort((a, b) => a.score - b.score);

    const seen = new Set();
    const uniq = [];
    for (const p of paths) {
      // 同一串节点走不同的边算不同路线，例如「同事」与「同校」并存
      const k = p.nodes.join('>') + '::' + p.edges.map((e) => (e ? e.type : '?')).join('>');
      if (seen.has(k)) continue;
      seen.add(k);
      uniq.push(p);
    }
    return { depth: dist.get(goal), paths: uniq.slice(0, MAX_PATHS) };
  }

  /* ---------- DOM 小工具 ---------- */
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  // #rrggbb / #rgb → rgba(...)，供连线渐变使用
  function rgba(hex, a) {
    const h = String(hex).replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = parseInt(full, 16);
    if (!isFinite(n)) return hex;
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  /* ---------- 渲染结果 ---------- */
  let lastPath = null;
  let netHits = [];
  let netEdgeHits = [];

  function renderResult(fromId, toId, pick) {
    resultBox.innerHTML = '';
    lastPath = null;
    netView = null;
    netHits = [];
    netEdgeHits = [];

    const a = byId.get(fromId);
    const b = byId.get(toId);
    if (!a || !b) {
      resultBox.appendChild(el('p', 'empty', '没找到这两个人。'));
      return;
    }

    if (fromId === toId) {
      resultBox.appendChild(el('p', 'verdict', '这是同一个人。'));
      return;
    }

    const res = findPaths(fromId, toId);

    if (res.depth < 0) {
      const v = el('p', 'verdict');
      v.appendChild(document.createTextNode(a.name + ' 和 ' + b.name));
      v.appendChild(el('br'));
      v.appendChild(document.createTextNode('之间没有顺向可走通的认识链'));
      resultBox.appendChild(v);

      const rev = findPaths(toId, fromId);
      const sameCircle = compOf.get(fromId) === compOf.get(toId);
      if (rev.depth >= 0) {
        // 反向能走通：中间隔着只按记录方向走的关系类型
        resultBox.appendChild(
          el(
            'span',
            'sub',
            '两人的关系是单向的：只能从 ' + b.name + ' 一侧顺着走到 ' + a.name + '，反着走不通（这类关系只按记录方向算）。可以反过来查。'
          )
        );
        const alts = el('div', 'alts');
        const btn = el('button', 'alt-next', '反过来查：' + b.name + ' → ' + a.name + ' · ' + rev.depth + ' 步');
        btn.type = 'button';
        btn.addEventListener('click', () => runQuery(toId, fromId));
        alts.appendChild(btn);
        resultBox.appendChild(alts);
      } else if (sameCircle) {
        resultBox.appendChild(
          el(
            'span',
            'sub',
            '两人在同一个认识圈里，但彼此之间隔着只能单向走的关系，顺着走、反着走都到不了对方。不限制中间隔几个人，只要顺向走得通就会画出来。'
          )
        );
      } else {
        resultBox.appendChild(
          el(
            'span',
            'sub',
            '两人分属两个不同的认识圈，两个圈子之间暂时没有已证实的相识桥。不限制中间隔几个人，换一对试试，或者从人物库里挑一个能连上的中间人。'
          )
        );
      }
      return;
    }

    const idx = Math.min(pick || 0, res.paths.length - 1);
    const best = res.paths[idx] || res.paths[0];
    if (!best) return;
    lastPath = best;

    const verdict = el('p', 'verdict');
    verdict.appendChild(document.createTextNode(a.name + ' 到 ' + b.name + '，中间隔 '));
    verdict.appendChild(el('b', null, String(res.depth - 1)));
    verdict.appendChild(document.createTextNode(' 个人 / '));
    verdict.appendChild(el('b', null, String(res.depth)));
    verdict.appendChild(document.createTextNode(' 步'));
    resultBox.appendChild(verdict);

    if (res.paths.length > 1) {
      const alts = el('div', 'alts');
      const btn = el('button', 'alt-next', '换一条路线 · ' + (idx + 1) + '/' + res.paths.length);
      btn.type = 'button';
      btn.addEventListener('click', () => renderResult(fromId, toId, (idx + 1) % res.paths.length));
      alts.appendChild(btn);
      alts.appendChild(el('span', 'alt-hint', '还有 ' + (res.paths.length - 1) + ' 条同样短的走法'));
      resultBox.appendChild(alts);
    }

    const net = el('div', 'net');
    const cv = document.createElement('canvas');
    cv.id = 'net';
    const tip = el('div', 'net-tip');
    tip.hidden = true;
    const resetBtn = el('button', 'net-reset', '复位视图');
    resetBtn.type = 'button';
    resetBtn.title = '回到整条路线刚好可见的镜头（双击画面也可以）';
    net.appendChild(cv);
    net.appendChild(tip);
    net.appendChild(resetBtn);
    net.appendChild(
      el('span', 'cap', '箭头从起点指向终点 · 拖拽平移 / 滚轮缩放 / 双击复位 · 点按圆点或连线看详情')
    );
    resultBox.appendChild(net);

    bindNet(cv, tip, resetBtn);
    requestAnimationFrame(() => drawNet(best));
  }

  /* ---------- 邻域图 ---------- */
  let redrawTimer = null;
  // 当前关系图：世界图层（布局）+ 摄像机（固定镜头内的平移/缩放）
  let netView = null;

  function distToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    if (!len2) return Math.hypot(px - ax, py - ay);
    let t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function localPoint(clientX, clientY, cv) {
    const box = cv.getBoundingClientRect();
    return { x: clientX - box.left, y: clientY - box.top, w: box.width, h: box.height };
  }

  // 世界坐标（可拖动的图层）↔ 屏幕坐标（固定镜头窗口）
  function toScreen(wx, wy) {
    return { x: wx * netView.scale + netView.tx, y: wy * netView.scale + netView.ty };
  }
  function toWorld(sx, sy) {
    return { x: (sx - netView.tx) / netView.scale, y: (sy - netView.ty) / netView.scale };
  }

  // 先命中圆点看人物，其次命中连线看这条关系的 note 与 source
  function showTip(clientX, clientY, cv, tip) {
    if (!netView || (!netHits.length && !netEdgeHits.length)) return;
    const box = cv.getBoundingClientRect();
    const mx = clientX - box.left;
    const my = clientY - box.top;
    tip.innerHTML = '';
    let anchorX = mx;
    let anchorY = my;

    let hit = null;
    let best = Infinity;
    for (const h of netHits) {
      const sp = toScreen(h.x, h.y);
      const d = Math.hypot(mx - sp.x, my - sp.y);
      if (d <= h.r * netView.scale + 6 && d < best) {
        best = d;
        hit = { h, x: sp.x, y: sp.y };
      }
    }

    if (hit) {
      cv.style.cursor = 'pointer';
      const n = hit.h.person || {};
      tip.appendChild(el('div', 'tip-name', n.name || ''));
      if (n.desc) tip.appendChild(el('div', 'tip-desc', n.desc));
      const meta = [];
      if (n.domain) meta.push(n.domain);
      if (n.aliases && n.aliases.length) meta.push('又名 ' + n.aliases.join(' / '));
      if (meta.length) tip.appendChild(el('div', 'tip-meta', meta.join(' · ')));
      anchorX = hit.x;
      anchorY = hit.y;
    } else {
      let edge = null;
      let edgeDist = Infinity;
      let anchor = null;
      for (const h of netEdgeHits) {
        const a = toScreen(h.ax, h.ay);
        const b = toScreen(h.bx, h.by);
        const d = distToSegment(mx, my, a.x, a.y, b.x, b.y);
        if (d <= 7 && d < edgeDist) {
          edgeDist = d;
          edge = h;
          anchor = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        }
      }
      if (!edge) {
        tip.hidden = true;
        cv.style.cursor = '';
        return;
      }
      cv.style.cursor = 'default';
      const e = edge.e || {};
      tip.appendChild(el('div', 'tip-name', edge.aName + ' — ' + labelOf(e, edge.fromId) + ' — ' + edge.bName));
      if (e.note) tip.appendChild(el('div', 'tip-desc', e.note));
      tip.appendChild(
        el('div', 'tip-meta', '依据：' + (e.source || '未填写') + (e.verified === false ? ' · 待核' : ''))
      );
      anchorX = anchor.x;
      anchorY = anchor.y;
    }

    tip.hidden = false;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    let left = anchorX + 14;
    if (left + w > box.width - 6) left = anchorX - w - 14;
    if (left < 4) left = 4;
    let top = anchorY - h - 10;
    if (top < 4) top = anchorY + 16;
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }

  // 把路线摊在一张足够宽的世界图层上：每一跳固定 128px，长路线不再硬压进窗口
  function buildNetModel(path) {
    const pathIds = path.nodes;
    const total = pathIds.length;
    const startId = pathIds[0];
    const goalId = pathIds[total - 1];
    const spacing = 128;
    const padX = 92;
    const worldW = padX * 2 + spacing * Math.max(0, total - 1);
    const worldH = 320;
    const midY = worldH / 2;
    const golden = Math.PI * (3 - Math.sqrt(5));

    // 端点在同一水平线；中间人按黄金角上下错落，避免挤成一条直线
    const pos = new Map();
    pathIds.forEach((id, i) => {
      const isEnd = i === 0 || i === total - 1;
      const y = isEnd ? midY : midY + Math.sin((i + 1) * golden) * 76;
      pos.set(id, { x: padX + spacing * i, y, fixed: isEnd });
    });

    // 只连接路线上的相邻两点
    const links = [];
    for (let i = 0; i < pathIds.length - 1; i++) {
      links.push({ a: pathIds[i], b: pathIds[i + 1], e: path.edges[i] });
    }

    const arr = pathIds.map((id) => {
      const p = pos.get(id);
      return { id, x: p.x, y: p.y, fixed: p.fixed, dx: 0, dy: 0 };
    });
    const index = new Map(pathIds.map((id, i) => [id, i]));

    // Fruchterman–Reingold 只做小幅避让：斥力 k²/d，引力 d²/k，逐轮降温
    const k = 84;
    const far2 = 300 * 300;
    for (let it = 0; it < 220; it++) {
      const temp = 16 * Math.pow(0.985, it);
      for (const p of arr) { p.dx = 0; p.dy = 0; }

      for (let i = 0; i < arr.length; i++) {
        const p = arr[i];
        for (let j = i + 1; j < arr.length; j++) {
          const q = arr[j];
          let dx = p.x - q.x;
          let dy = p.y - q.y;
          let d2 = dx * dx + dy * dy;
          if (d2 > far2) continue;
          if (d2 < 1) {
            dx = i % 2 ? 0.7 : -0.7;
            dy = 0.7;
            d2 = 1;
          }
          const d = Math.sqrt(d2);
          const f = (k * k) / d;
          const fx = (dx / d) * f;
          const fy = (dy / d) * f;
          p.dx += fx;
          p.dy += fy;
          q.dx -= fx;
          q.dy -= fy;
        }
      }

      for (const lk of links) {
        const p = arr[index.get(lk.a)];
        const q = arr[index.get(lk.b)];
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
        const f = ((d * d) / k) * 0.32;
        const fx = (dx / d) * f;
        const fy = (dy / d) * f;
        p.dx += fx;
        p.dy += fy;
        q.dx -= fx;
        q.dy -= fy;
      }

      // 把每个中间人拉回它既定的位置，保证路线从左到右、间距稳定
      for (const p of arr) {
        if (p.fixed) continue;
        const o = pos.get(p.id);
        p.dx += (o.x - p.x) * 0.34;
        p.dy += (o.y - p.y) * 0.06;
      }

      for (const p of arr) {
        if (p.fixed) continue;
        const d = Math.hypot(p.dx, p.dy);
        if (d > 0.001) {
          const step = Math.min(d, temp);
          p.x += (p.dx / d) * step;
          p.y += (p.dy / d) * step;
        }
        p.x = Math.max(24, Math.min(worldW - 24, p.x));
        p.y = Math.max(24, Math.min(worldH - 24, p.y));
      }
    }

    // 内容包围盒（含姓名牌），用于初始镜头自动适配
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of arr) {
      const n = byId.get(p.id) || {};
      const half = Math.min(96, Math.max(36, String(n.name || '').length * 6.5 + 12));
      minX = Math.min(minX, p.x - half);
      maxX = Math.max(maxX, p.x + half);
      minY = Math.min(minY, p.y - 24);
      maxY = Math.max(maxY, p.y + 34);
    }

    return {
      pathIds, startId, goalId, worldW, worldH, arr, links, index,
      bounds: { minX, maxX, minY, maxY }
    };
  }

  // 初始镜头：整条路线刚好进入窗口（人少时接近 1:1，人多时缩小），并居中
  function fitNetView() {
    if (!netView) return;
    const { W, H, model } = netView;
    const b = model.bounds;
    const bw = Math.max(1, b.maxX - b.minX);
    const bh = Math.max(1, b.maxY - b.minY);
    const pad = 14;
    const fit = Math.min(1, (W - pad * 2) / bw, (H - pad * 2) / bh);
    const scale = Math.max(0.08, Math.min(3, fit));
    netView.scale = scale;
    netView.minScale = Math.max(0.06, Math.min(0.4, scale * 0.55));
    netView.tx = (W - bw * scale) / 2 - b.minX * scale;
    netView.ty = (H - bh * scale) / 2 - b.minY * scale;
  }

  // 以画布内某点为锚缩放：锚点下的图层位置保持不动
  function zoomAt(sx, sy, factor) {
    if (!netView) return;
    const w = toWorld(sx, sy);
    const next = Math.max(netView.minScale, Math.min(netView.maxScale, netView.scale * factor));
    if (next === netView.scale) return;
    netView.scale = next;
    netView.tx = sx - w.x * next;
    netView.ty = sy - w.y * next;
  }

  function drawNet(path) {
    const cv = document.getElementById('net');
    if (!cv) return;
    const W = Math.max(260, cv.clientWidth);
    const H = Math.max(200, cv.clientHeight);
    netView = {
      cv, W, H,
      model: buildNetModel(path),
      scale: 1, minScale: 0.1, maxScale: 3, tx: 0, ty: 0
    };
    fitNetView();
    drawScene();
  }

  // 只重画画布：图层位置固定在模型里，镜头（平移/缩放）每帧套在外面
  function drawScene() {
    if (!netView) return;
    const { cv, W, H, model, scale } = netView;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(W * dpr);
    const ph = Math.round(H * dpr);
    if (cv.width !== pw || cv.height !== ph) {
      cv.width = pw;
      cv.height = ph;
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const accent = cssVar('--accent');
    const panel = cssVar('--panel');
    const textCol = cssVar('--text');

    const { arr, links, index, startId, goalId } = model;
    netEdgeHits = [];

    ctx.save();
    ctx.translate(netView.tx, netView.ty);
    ctx.scale(scale, scale);

    // 连线由起点侧淡向终点侧浓，方向一眼可读；强弱用线宽/线型区分，末端画箭头
    const ARROW_LEN = 9;
    const ARROW_HALF = 4.2;
    ctx.lineCap = 'round';
    for (const lk of links) {
      const p = arr[index.get(lk.a)];
      const q = arr[index.get(lk.b)];
      const e = lk.e || {};
      const strength = strengthOf(e.type);
      const unverified = e.verified === false;
      netEdgeHits.push({
        ax: p.x, ay: p.y, bx: q.x, by: q.y, e,
        fromId: lk.a, toId: lk.b,
        aName: (byId.get(lk.a) || {}).name || lk.a,
        bName: (byId.get(lk.b) || {}).name || lk.b
      });
      const grad = ctx.createLinearGradient(p.x, p.y, q.x, q.y);
      grad.addColorStop(0, rgba(accent, strength === 'weak' ? 0.2 : strength === 'medium' ? 0.28 : 0.36));
      grad.addColorStop(1, rgba(accent, strength === 'weak' ? 0.7 : 1));
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.strokeStyle = grad;
      ctx.globalAlpha = 1;
      ctx.lineWidth = strength === 'strong' ? 3 : strength === 'medium' ? 2.2 : 1.5;
      // 弱关系虚线、待核点线，与页脚图例一一对应
      ctx.setLineDash(unverified ? [2, 3] : strength === 'weak' ? [6, 4] : []);
      ctx.stroke();
      ctx.setLineDash([]);

      // 箭头贴在目标圆外侧，方向与连线一致
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      const ux = dx / d;
      const uy = dy / d;
      const rQ = q.id === startId || q.id === goalId ? 9 : 7;
      const tipX = q.x - ux * (rQ + 3);
      const tipY = q.y - uy * (rQ + 3);
      const baseX = tipX - ux * ARROW_LEN;
      const baseY = tipY - uy * ARROW_LEN;
      const px = -uy * ARROW_HALF;
      const py = ux * ARROW_HALF;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(baseX + px, baseY + py);
      ctx.lineTo(baseX - px, baseY - py);
      ctx.closePath();
      ctx.fillStyle = accent;
      ctx.globalAlpha = unverified ? 0.6 : 1;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // 关系说明写在每条线的中点，带底色避免和线糊在一起
    ctx.font =
      '11px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const lk of links) {
      const p = arr[index.get(lk.a)];
      const q = arr[index.get(lk.b)];
      const e = lk.e || {};
      const label = labelOf(e, lk.a) + (e.verified === false ? '?' : '');
      if (!label) continue;
      const mx = (p.x + q.x) / 2;
      const my = (p.y + q.y) / 2;
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = panel;
      ctx.globalAlpha = 0.92;
      ctx.fillRect(mx - tw / 2 - 4, my - 9, tw + 8, 18);
      ctx.globalAlpha = 1;
      ctx.fillStyle = textCol;
      ctx.fillText(label, mx, my);
    }

    netHits = [];
    for (const p of arr) {
      const endpoint = p.id === startId || p.id === goalId;
      const r = endpoint ? 9 : 7;
      netHits.push({ x: p.x, y: p.y, r, person: byId.get(p.id) || {} });
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.strokeStyle = panel;
      ctx.lineWidth = 2;
      ctx.stroke();
      if (endpoint) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 14, 0, Math.PI * 2);
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    ctx.font =
      '12px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const p of arr) {
      const n = byId.get(p.id) || {};
      const label = n.name || '';
      const w = ctx.measureText(label).width;
      ctx.fillStyle = panel;
      ctx.globalAlpha = 0.84;
      ctx.fillRect(p.x - w / 2 - 3, p.y + 10, w + 6, 17);
      ctx.globalAlpha = 1;
      ctx.fillStyle = textCol;
      ctx.fillText(label, p.x, p.y + 12);
    }
    ctx.restore();
  }

  // 交互：拖拽平移图层、滚轮/双指缩放、双击或按钮复位、悬停/点按看详情
  function bindNet(cv, tip, resetBtn) {
    const pointers = new Map();
    let drag = null;
    let pinch = null;
    const hideTip = () => { tip.hidden = true; };

    cv.addEventListener('pointerdown', (ev) => {
      if (!netView) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      try { cv.setPointerCapture(ev.pointerId); } catch (err) { /* 忽略 */ }
      const pt = localPoint(ev.clientX, ev.clientY, cv);
      pointers.set(ev.pointerId, pt);
      hideTip();
      if (pointers.size === 1) {
        drag = { id: ev.pointerId, x: pt.x, y: pt.y, tx: netView.tx, ty: netView.ty, moved: false };
        pinch = null;
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = {
          dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
          midX: (a.x + b.x) / 2,
          midY: (a.y + b.y) / 2
        };
        drag = null;
      }
    });

    cv.addEventListener('pointermove', (ev) => {
      if (!netView) return;
      // 未按下的悬停：只做命中提示
      if (!pointers.has(ev.pointerId) && ev.buttons === 0) {
        showTip(ev.clientX, ev.clientY, cv, tip);
        return;
      }
      if (!pointers.has(ev.pointerId)) return;
      const pt = localPoint(ev.clientX, ev.clientY, cv);
      pointers.set(ev.pointerId, pt);

      // 双指：先跟着两指中点平移，再按两指距离缩放
      if (pointers.size >= 2 && pinch) {
        const [a, b] = [...pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        netView.tx += midX - pinch.midX;
        netView.ty += midY - pinch.midY;
        zoomAt(midX, midY, dist / pinch.dist);
        pinch.dist = dist;
        pinch.midX = midX;
        pinch.midY = midY;
        drawScene();
        return;
      }

      if (drag && drag.id === ev.pointerId) {
        const dx = pt.x - drag.x;
        const dy = pt.y - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) > 4) {
          drag.moved = true;
          cv.style.cursor = 'grabbing';
        }
        if (drag.moved) {
          netView.tx = drag.tx + dx;
          netView.ty = drag.ty + dy;
          drawScene();
        }
      }
    });

    const endPointer = (ev) => {
      if (!pointers.has(ev.pointerId)) return;
      const wasDrag = drag && drag.id === ev.pointerId ? drag : null;
      pointers.delete(ev.pointerId);
      try { cv.releasePointerCapture(ev.pointerId); } catch (err) { /* 忽略 */ }
      if (pointers.size === 0) {
        pinch = null;
        drag = null;
        cv.style.cursor = '';
        // 没移动的按下视为点按：显示详情；拖动过则只收起提示
        if (wasDrag && !wasDrag.moved && ev.type === 'pointerup') {
          showTip(ev.clientX, ev.clientY, cv, tip);
        } else {
          hideTip();
        }
      } else if (pointers.size === 1) {
        // 双指变单指：接着用剩下那根手指平移
        pinch = null;
        const restId = [...pointers.keys()][0];
        const rest = pointers.get(restId);
        drag = { id: restId, x: rest.x, y: rest.y, tx: netView.tx, ty: netView.ty, moved: true };
      }
    };
    cv.addEventListener('pointerup', endPointer);
    cv.addEventListener('pointercancel', endPointer);

    cv.addEventListener('pointerleave', () => {
      if (drag && drag.moved) return;
      tip.hidden = true;
      if (cv.style.cursor !== 'grab' && cv.style.cursor !== 'grabbing') cv.style.cursor = '';
    });

    cv.addEventListener('wheel', (ev) => {
      if (!netView) return;
      ev.preventDefault();
      const pt = localPoint(ev.clientX, ev.clientY, cv);
      const dy = ev.deltaY * (ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 100 : 1);
      zoomAt(pt.x, pt.y, Math.exp(-dy * 0.0015));
      hideTip();
      drawScene();
    }, { passive: false });

    cv.addEventListener('dblclick', () => {
      fitNetView();
      drawScene();
    });

    resetBtn.addEventListener('click', () => {
      fitNetView();
      drawScene();
    });
  }

  window.addEventListener('resize', () => {
    clearTimeout(redrawTimer);
    redrawTimer = setTimeout(() => {
      if (!lastPath || viewResult.hidden) return;
      const cv = document.getElementById('net');
      if (!cv || !netView) {
        if (lastPath) drawNet(lastPath);
        return;
      }
      netView.W = Math.max(260, cv.clientWidth);
      netView.H = Math.max(200, cv.clientHeight);
      fitNetView();
      drawScene();
    }, 180);
  });

  /* ---------- 联想输入 ---------- */
  const byPinyin = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

  function suggest(query) {
    const raw = (query || '').trim();
    const q = raw.toLowerCase();

    if (!q) {
      // 空输入也列全部，按拼音供滚动检阅
      return G.nodes.slice().sort((x, y) => byPinyin.compare(x.name, y.name));
    }

    const hits = [];
    for (const n of G.nodes) {
      const aliases = (n.aliases || []).join(' ').toLowerCase();
      const desc = (n.desc || '').toLowerCase();
      let score = 0;
      if (n.name === raw) score = 100;
      else if (n.name.indexOf(raw) === 0) score = 70;
      else if (n.name.indexOf(raw) > -1) score = 50;
      else if (aliases && aliases.indexOf(q) > -1) score = 40;
      else if (desc.indexOf(q) > -1) score = 15;
      if (score > 0) hits.push({ n, score });
    }
    // 精确命中优先，其余同档按拼音；不再截断，全部交给面板滚动
    hits.sort((x, y) => y.score - x.score || byPinyin.compare(x.name, y.name));
    return hits.map((x) => x.n);
  }

  function bindCombo(input, panel, onPick, onEnter) {
    let items = [];
    let active = -1;

    function paint() {
      const btns = panel.querySelectorAll('button');
      btns.forEach((b, i) => b.classList.toggle('active', i === active));
      if (active >= 0 && btns[active]) btns[active].scrollIntoView({ block: 'nearest' });
    }

    function open() {
      items = suggest(input.value);
      panel.innerHTML = '';
      active = -1;
      if (!items.length) {
        panel.classList.remove('open');
        return;
      }
      const raw = (input.value || '').trim();
      const lower = raw.toLowerCase();
      const nameHit = items.some(
        (n) =>
          n.name.toLowerCase().indexOf(lower) > -1 ||
          (n.aliases || []).some((a) => a.toLowerCase().indexOf(lower) > -1)
      );
      if (raw && !nameHit) {
        panel.appendChild(el('div', 'sug-tip', '库里没有这个名字 · 下面是按身份匹配的'));
      }
      items.forEach((n) => {
        const btn = el('button');
        btn.type = 'button';
        btn.appendChild(el('span', 's-name', n.name));
        if (n.desc) btn.appendChild(el('span', 's-desc', n.desc));
        btn.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          choose(n);
        });
        panel.appendChild(btn);
      });
      panel.classList.add('open');
    }

    function choose(n) {
      input.value = n.name;
      input.dataset.id = n.id;
      panel.classList.remove('open');
      active = -1;
      if (onPick) onPick(n);
    }

    input.addEventListener('input', open);
    input.addEventListener('focus', open);
    input.addEventListener('blur', () => setTimeout(() => panel.classList.remove('open'), 120));

    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') {
        if (!panel.classList.contains('open')) return open();
        ev.preventDefault();
        active = Math.min(items.length - 1, active + 1);
        paint();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        active = Math.max(0, active - 1);
        paint();
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        if (panel.classList.contains('open') && active >= 0 && items[active]) choose(items[active]);
        else if (onEnter) onEnter();
      } else if (ev.key === 'Escape') {
        panel.classList.remove('open');
      }
    });
  }

  // 返回 { id } / { missing } / { ambiguous }；大小写不敏感，部分匹配有多人时要求从联想列表选
  function resolveInput(input) {
    const raw = input.value.trim();
    if (!raw) return {};
    const lower = raw.toLowerCase();
    const cached = input.dataset.id;
    if (cached && byId.has(cached) && byId.get(cached).name === raw) return { id: cached };
    const exact = G.nodes.find(
      (n) =>
        n.name.toLowerCase() === lower ||
        (n.aliases || []).some((a) => a.toLowerCase() === lower)
    );
    if (exact) return { id: exact.id };
    const partial = G.nodes.filter((n) => {
      const a = (n.aliases || []).join(' ').toLowerCase();
      return n.name.toLowerCase().indexOf(lower) > -1 || a.indexOf(lower) > -1;
    });
    if (partial.length === 1) return { id: partial[0].id };
    if (partial.length > 1) {
      return {
        ambiguous: { input: raw, names: partial.slice(0, 8).map((n) => n.name), count: partial.length }
      };
    }
    return { missing: raw };
  }

  /* ---------- 人物库：多维筛选 + 搜索 ---------- */
  const lib = document.getElementById('library');
  const libCount = document.getElementById('lib-count');
  const libFilters = document.getElementById('lib-filters');
  const libSearch = document.getElementById('lib-search');
  const libMeta = document.getElementById('lib-meta');
  const libList = document.getElementById('lib-list');

  if (lib && libFilters && libList) {
    /* ---- 多维筛选：领域 / 国籍 / 性别 / 出生世纪 / 职业 / 公司·机构 ---- */
    // 排列顺序按日常查看人物资料的习惯：先看领域，再看国籍、性别、出生世纪，最后职业与公司·机构
    const FILTER_DIMS = [
      { key: 'domain', label: '领域' },
      { key: 'country', label: '国籍' },
      { key: 'gender', label: '性别' },
      { key: 'century', label: '出生世纪', order: 'chrono' },
      { key: 'occupation', label: '职业' },
      { key: 'company', label: '公司·机构' }
    ];
    // 世纪按时间排序：公元前为负数，其余为世纪数
    function centuryRank(v) {
      const bc = /^公元前(\d+)世纪$/.exec(v);
      if (bc) return -Number(bc[1]);
      const ad = /^(\d+)世纪$/.exec(v);
      return ad ? Number(ad[1]) : 999;
    }
    const valOf = (n, key) => (key === 'domain' ? n.domain || '其他' : n[key] || '');
    // 每个维度当前选中值，空字符串代表「全部」；每个维度只能单选
    const activeFilters = {};
    for (const dim of FILTER_DIMS) activeFilters[dim.key] = '';

    // 某一维度下各取值的计数：应用其他维度的已选条件（分面计数）
    function facetOf(dimKey) {
      const dim = FILTER_DIMS.find((d) => d.key === dimKey);
      const counts = {};
      let total = 0;
      for (const n of G.nodes) {
        let ok = true;
        for (const dim of FILTER_DIMS) {
          if (dim.key === dimKey) continue;
          const chosen = activeFilters[dim.key];
          if (chosen && valOf(n, dim.key) !== chosen) { ok = false; break; }
        }
        if (!ok) continue;
        total++;
        const v = valOf(n, dimKey);
        if (v) counts[v] = (counts[v] || 0) + 1;
      }
      const items = Object.keys(counts).sort((a, b) => {
        if (dim.order === 'chrono') {
          // 世纪从早到晚，如 公元前6世纪 → 18世纪 → 20世纪
          return centuryRank(a) - centuryRank(b);
        }
        return counts[b] - counts[a] || byPinyin.compare(a, b);
      }).map((v) => ({ value: v, count: counts[v] }));
      return { total, items };
    }

    function renderFilters() {
      libFilters.innerHTML = '';
      for (const dim of FILTER_DIMS) {
        const facet = facetOf(dim.key);
        if (!facet.items.length && dim.key !== 'domain') continue;
        const row = el('div', 'lib-filter-row');
        row.appendChild(el('div', 'lib-filter-label', dim.label));
        const tags = el('div', 'lib-filter-tags');

        // 默认「全部」
        const allOn = activeFilters[dim.key] === '';
        const all = el('button', 'lib-tag' + (allOn ? ' active' : ''), '全部');
        all.type = 'button';
        all.title = '不限制' + dim.label;
        all.appendChild(el('span', 'n', String(facet.total)));
        all.addEventListener('click', () => {
          if (activeFilters[dim.key] === '') return;
          activeFilters[dim.key] = '';
          renderFilters();
          renderLib();
        });
        tags.appendChild(all);

        for (const it of facet.items) {
          const on = activeFilters[dim.key] === it.value;
          const b = el('button', 'lib-tag' + (on ? ' active' : ''), it.value);
          b.type = 'button';
          b.title = '筛选' + dim.label + '：' + it.value;
          b.appendChild(el('span', 'n', String(it.count)));
          b.addEventListener('click', () => {
            // 单选：再次点击已选项即回到「全部」
            activeFilters[dim.key] = on ? '' : it.value;
            renderFilters();
            renderLib();
          });
          tags.appendChild(b);
        }
        row.appendChild(tags);
        libFilters.appendChild(row);
      }
    }

    // 当前操作的目标框：鼠标点了哪个输入框，人物库里点人就填进哪个
    let activeSlot = 'from';
    function setActiveSlot(slot) {
      activeSlot = slot;
      fromInput.classList.toggle('slot-active', slot === 'from');
      toInput.classList.toggle('slot-active', slot === 'to');
      const top = libList.scrollTop;
      renderLib();
      libList.scrollTop = top;
    }
    fromInput.addEventListener('focus', () => setActiveSlot('from'));
    toInput.addEventListener('focus', () => setActiveSlot('to'));
    fromInput.classList.add('slot-active');

    libCount.textContent = G.nodes.length + ' 人';

    function setSlot(n) {
      // 统一操作：填入鼠标最后点选的那个输入框
      const input = activeSlot === 'from' ? fromInput : toInput;
      const sugPanel = activeSlot === 'from' ? fromPanel : toPanel;
      const label = activeSlot === 'from' ? '起点' : '终点';
      input.value = n.name;
      input.dataset.id = n.id;
      // 不抢焦点：否则联想面板会弹出并盖住人物库
      sugPanel.classList.remove('open');
      flash('已把 ' + n.name + ' 设为' + label);
      // 重绘列表以刷新起点/终点高亮，并保持滚动位置
      const top = libList.scrollTop;
      renderLib();
      libList.scrollTop = top;
    }

    function renderLib() {
      const q = (libSearch.value || '').trim().toLowerCase();
      // 各维度已选条件取交集（每维单选，未选即不限制），最后按搜索词筛
      const pool = G.nodes.filter((n) => {
        for (const dim of FILTER_DIMS) {
          const chosen = activeFilters[dim.key];
          if (chosen && valOf(n, dim.key) !== chosen) return false;
        }
        return true;
      });
      const hits = pool.filter((n) => {
        if (!q) return true;
        const aliases = (n.aliases || []).join(' ').toLowerCase();
        return (
          n.name.toLowerCase().indexOf(q) > -1 ||
          aliases.indexOf(q) > -1 ||
          (n.desc || '').toLowerCase().indexOf(q) > -1
        );
      });
      hits.sort((x, y) => byPinyin.compare(x.name, y.name));
      // 汇总已选的筛选条件
      const chosen = [];
      for (const dim of FILTER_DIMS) {
        if (activeFilters[dim.key]) chosen.push(dim.label + '：' + activeFilters[dim.key]);
      }
      libMeta.textContent =
        (chosen.length ? chosen.join(' · ') : '全部人物') +
        ' · 列出 ' + hits.length + ' 人' +
        (q ? '（搜索「' + libSearch.value.trim() + '」）' : '') +
        ' · 点人物填入' + (activeSlot === 'from' ? '起点' : '终点');

      libList.innerHTML = '';
      if (!hits.length) {
        libList.appendChild(el('div', 'lib-empty', '没有匹配的人 · 换个领域或关键词试试'));
        return;
      }
      for (const n of hits) {
        const isFrom = fromInput.dataset.id === n.id;
        const isTo = toInput.dataset.id === n.id;
        const row = el('div', 'lib-item' + (isFrom ? ' is-from' : '') + (isTo ? ' is-to' : ''));
        row.tabIndex = 0;
        row.title = '点一下把 ' + n.name + ' 填入' + (activeSlot === 'from' ? '起点' : '终点');
        const person = el('div', 'lib-person');
        const nameLine = el('div', 'lib-name');
        nameLine.appendChild(document.createTextNode(n.name));
        if (isFrom) nameLine.appendChild(el('span', 'lib-flag', '起点'));
        if (isTo) nameLine.appendChild(el('span', 'lib-flag to', '终点'));
        person.appendChild(nameLine);
        if (n.desc) person.appendChild(el('div', 'lib-desc', n.desc));
        row.appendChild(person);
        // 统一操作：整行可点，填入当前激活的框
        row.addEventListener('click', () => setSlot(n));
        row.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            setSlot(n);
          }
        });
        libList.appendChild(row);
      }
    }

    let libTimer = null;
    libSearch.addEventListener('input', () => {
      clearTimeout(libTimer);
      libTimer = setTimeout(renderLib, 120);
    });
    renderFilters();
    renderLib();
  }

  /* ---------- 视图切换 ---------- */
  function showView(toResult) {
    viewIntro.hidden = !!toResult;
    viewResult.hidden = !toResult;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------- 交互 ---------- */
  function flash(msg, ms) {
    const target = viewIntro.hidden ? statEl : noticeEl;
    if (!target) return;
    if (target.dataset.base == null) target.dataset.base = target.textContent;
    target.textContent = msg;
    clearTimeout(flash.timer);
    flash.timer = setTimeout(() => {
      target.textContent = target.dataset.base;
      delete target.dataset.base;
    }, ms || 2200);
  }

  function setHash(a, b) {
    const hash = '#from=' + encodeURIComponent(a) + '&to=' + encodeURIComponent(b);
    try {
      history.replaceState(null, '', hash);
    } catch (err) {
      location.hash = hash;
    }
  }

  function runQuery(fromId, toId) {
    const ra = fromId ? { id: fromId } : resolveInput(fromInput);
    const rb = toId ? { id: toId } : resolveInput(toInput);
    const amb = ra.ambiguous || rb.ambiguous;
    if (amb) {
      flash(
        '「' + amb.input + '」匹配到 ' + amb.count + ' 人：' + amb.names.join('、') +
          (amb.count > amb.names.length ? '…' : '') + ' · 请从联想列表里选一个',
        4200
      );
      return;
    }
    if (ra.missing || rb.missing) {
      flash('「' + (ra.missing || rb.missing) + '」不在库里 · 这里只有 ' + G.nodes.length + ' 位公众人物', 4200);
      return;
    }
    const a = ra.id;
    const b = rb.id;
    if (!a || !b) {
      flash('先选两个人');
      return;
    }
    const na = byId.get(a);
    const nb = byId.get(b);
    if (!na || !nb) {
      flash('没找到这两个人');
      return;
    }
    fromInput.value = na.name;
    fromInput.dataset.id = a;
    toInput.value = nb.name;
    toInput.dataset.id = b;
    setHash(a, b);
    renderResult(a, b, 0);
    showView(true);
  }

  function copyLink() {
    const a = fromInput.dataset.id;
    const b = toInput.dataset.id;
    if (!a || !b) return flash('先查一对再复制');
    const url = location.href.split('#')[0] + '#from=' + encodeURIComponent(a) + '&to=' + encodeURIComponent(b);
    const done = () =>
      flash(
        location.protocol === 'file:'
          ? '链接复制好了 · 本地文件链接只能在本机打开'
          : '链接复制好了',
        4200
      );
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done).catch(() => fallbackCopy(url, done));
    } else {
      fallbackCopy(url, done);
    }
  }

  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'absolute';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (err) {
      ok = false;
    }
    document.body.removeChild(ta);
    if (ok) done();
    else flash('复制失败，地址栏里的链接可以直接用');
  }

  document.getElementById('go').addEventListener('click', () => runQuery());
  document.getElementById('share').addEventListener('click', copyLink);
  document.getElementById('back').addEventListener('click', () => {
    showView(false);
    try {
      history.replaceState(null, '', location.pathname + location.search);
    } catch (err) {
      location.hash = '';
    }
    noticeEl.textContent = '';
    delete noticeEl.dataset.base;
    fromInput.focus();
  });
  document.getElementById('swap').addEventListener('click', () => {
    const a = fromInput.value;
    const ai = fromInput.dataset.id;
    fromInput.value = toInput.value;
    fromInput.dataset.id = toInput.dataset.id;
    toInput.value = a;
    toInput.dataset.id = ai;
  });

  bindCombo(fromInput, fromPanel, null, () => runQuery());
  bindCombo(toInput, toPanel, null, () => runQuery());

  /* ---------- 亮暗模式 ---------- */
  const themeBtn = document.getElementById('theme-toggle');
  const themeLabel = document.getElementById('theme-label');
  const themeMeta = document.getElementById('theme-color');
  const THEME_KEY = 'jige-ren-theme';
  const themeIsDark = () => document.documentElement.dataset.theme === 'dark';

  function syncThemeUI(dark) {
    if (themeLabel) themeLabel.textContent = dark ? '亮色' : '暗色';
    const tip = dark ? '切换到亮色模式' : '切换到暗色模式';
    if (themeBtn) {
      themeBtn.title = tip;
      themeBtn.setAttribute('aria-label', tip);
      themeBtn.setAttribute('aria-pressed', dark ? 'true' : 'false');
    }
    if (themeMeta) themeMeta.setAttribute('content', dark ? '#0c0a08' : '#ffffff');
  }

  function applyTheme(dark, persist) {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
      } catch (err) { /* 存不了就只在本页生效 */ }
    }
    syncThemeUI(dark);
    // 画布配色取自 CSS 变量，换主题后按新配色重绘当前路线
    if (netView && lastPath && !viewResult.hidden) drawScene();
  }

  applyTheme(themeIsDark(), false);
  if (themeBtn) {
    themeBtn.addEventListener('click', () => applyTheme(!themeIsDark(), true));
  }

  /* ---------- 初始化 ---------- */
  function initStat() {
    const s = G.stats || {};
    const people = s.people || G.nodes.length;
    const edges = s.edges || G.edges.length;
    statEl.textContent =
      people + ' 人 · ' + edges + ' 条关系' +
      (s.unverified ? ' · ' + s.unverified + ' 条待核' : '');
    statEl.dataset.base = statEl.textContent;
    const introStat = document.getElementById('intro-stat');
    if (introStat) introStat.textContent = '图里有 ' + people + ' 人 · ' + edges + ' 条关系';
    const fig = document.getElementById('fig');
    fig.textContent = G.version + ' · 数据更新于 ' + G.builtAt;
  }

  initStat();

  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  const hf = params.get('from');
  const ht = params.get('to');
  if (hf && ht && byId.has(hf) && byId.has(ht)) {
    fromInput.value = byId.get(hf).name;
    fromInput.dataset.id = hf;
    toInput.value = byId.get(ht).name;
    toInput.dataset.id = ht;
    renderResult(hf, ht, 0);
    showView(true);
  } else {
    showView(false);
  }
})();
