/* ---------------------------------------------------------------------------
   首页进度条 → 关键词雪
   - 点一下进度条：随机蹦出 1 个关键词
   - 同屏最多 6 个，满了就让最早的那个先散掉
   - 关键词一直留着，点它才散（散成雪末）
   - 背景雪常驻
   - 没内容且雪关闭时，循环自动停止；标签页隐藏时暂停
   --------------------------------------------------------------------------- */
(function () {
  'use strict';

  var root = document.getElementById('pbars');
  var dataEl = document.getElementById('pbar-data');
  if (!root || !dataEl) return;

  var BARS = [];
  try { BARS = JSON.parse(dataEl.textContent || '[]') || []; } catch (e) { return; }
  if (!BARS.length) return;

  var MAX = parseInt(root.getAttribute('data-max') || '6', 10);
  var SNOW_ON = root.getAttribute('data-snow') !== 'off';
  var REDUCE = false;
  try { REDUCE = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
  if (REDUCE) SNOW_ON = false;   // 系统要求减少动态效果时，连背景雪都不放

  var canvas = document.createElement('canvas');
  canvas.id = 'snow-fx';
  canvas.setAttribute('aria-hidden', 'true');
  // 关键定位写成内联样式：即使自定义样式表没加载/被旧缓存顶掉，
  // 雪层也只会铺满视口，不会掉到文档末尾去
  canvas.style.cssText =
    'position:fixed;top:0;right:0;bottom:0;left:0;width:100%;height:100%;' +
    'pointer-events:none;z-index:40;display:block';
  document.body.appendChild(canvas);

  var ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
  var W = 0, H = 0, floorY = 0, dpr = 1;
  var now = 0, last = 0, rafId = 0;
  // 帧率控制：默认跟着屏幕刷新率画（60Hz → 60fps，120Hz → 120fps）。
  // 只有连续吃力时才退回 30fps，而且只降不升，避免帧率来回跳导致新的顿挫。
  var minGap = 0;
  var costAvg = 0;
  var drawn = 0;
  var parts = [];     // 关键词
  var flakes = [];    // 背景雪
  var flakeSprite = null;
  var queues = [];    // 每个进度条各自的洗牌队列

  function css(name, fallback) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(name);
    return (v && v.trim()) || fallback;
  }

  function palette() {
    return {
      pill: css('--snow-pill', 'rgba(240,247,255,0.97)'),
      line: css('--snow-line', 'rgba(150,195,235,0.6)'),
      text: css('--snow-text', '#10233a'),
      icon: css('--snow-icon', '#5b9bd5'),
      shadow: css('--snow-shadow', 'rgba(0,0,0,0.45)'),
      flake: css('--snow-flake', '#ffffff')
    };
  }

  function rnd(a, b) { return a + Math.random() * (b - a); }

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function snowIcon(g, cx, cy, r, color) {
    g.save();
    g.strokeStyle = color;
    g.lineWidth = 1;
    g.lineCap = 'round';
    g.beginPath();
    for (var i = 0; i < 6; i++) {
      var a = i * Math.PI / 3;
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    g.stroke();
    g.beginPath();
    for (var j = 0; j < 6; j++) {
      var b = j * Math.PI / 3;
      var bx = cx + Math.cos(b) * r * 0.62, by = cy + Math.sin(b) * r * 0.62;
      for (var s = -1; s <= 1; s += 2) {
        var aa = b + s * 0.62;
        g.moveTo(bx, by);
        g.lineTo(bx + Math.cos(aa) * r * 0.4, by + Math.sin(aa) * r * 0.4);
      }
    }
    g.stroke();
    g.restore();
  }

  /* 关键词整块预渲染成贴图，之后每帧只 drawImage */
  function buildSprite(text) {
    var P = palette();
    var fs = 13, padL = 12, iconR = 4.4, gap = 8, padR = 13, h = 28;
    var mc = document.createElement('canvas').getContext('2d');
    mc.font = fs + 'px "Microsoft YaHei", sans-serif';
    var tw = mc.measureText(text).width;
    var w = Math.ceil(padL + iconR * 2 + gap + tw + padR);

    var c = document.createElement('canvas');
    c.width = Math.ceil(w * dpr);
    c.height = Math.ceil(h * dpr);
    var g = c.getContext('2d');
    g.scale(dpr, dpr);

    g.shadowColor = P.shadow;
    g.shadowBlur = 9;
    g.shadowOffsetY = 2;
    g.fillStyle = P.pill;
    roundRect(g, 0.5, 0.5, w - 1, h - 1, h / 2);
    g.fill();
    g.shadowColor = 'transparent';
    g.shadowBlur = 0;
    g.shadowOffsetY = 0;
    g.strokeStyle = P.line;
    g.lineWidth = 1;
    g.stroke();

    snowIcon(g, padL + iconR, h / 2, iconR, P.icon);

    g.fillStyle = P.text;
    g.font = fs + 'px "Microsoft YaHei", sans-serif';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(text, padL + iconR * 2 + gap, h / 2 + 0.5);

    return { canvas: c, w: w, h: h, text: text };
  }

  function buildFlakeSprite() {
    var P = palette();
    var s = 16;
    var c = document.createElement('canvas');
    c.width = s * dpr;
    c.height = s * dpr;
    var g = c.getContext('2d');
    g.scale(dpr, dpr);
    var grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grd.addColorStop(0, P.flake);
    grd.addColorStop(0.45, P.flake);
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.globalAlpha = 1;
    g.fillStyle = grd;
    g.beginPath();
    g.arc(s / 2, s / 2, s / 2, 0, 6.2832);
    g.fill();
    flakeSprite = c;
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    floorY = H - 38;
    buildFlakeSprite();
  }

  function seedFlakes() {
    var n = W < 700 ? 16 : 30;
    flakes.length = 0;
    for (var i = 0; i < n; i++) {
      flakes.push({
        x: rnd(0, W),
        y: rnd(-20, H),
        r: rnd(0.8, 1.9),
        vx: rnd(-7, 7),
        vy: rnd(20, 42),
        a: rnd(0.15, 0.5),
        phi: rnd(0, 6.28)
      });
    }
  }

  function barsBottom() {
    var els = root.querySelectorAll('.pbar');
    if (!els.length) return 120;
    return els[els.length - 1].getBoundingClientRect().bottom;
  }

  function barRect(i) {
    var el = root.querySelectorAll('.pbar')[i];
    if (!el) return { x: 60, r: W - 60 };
    var r = el.getBoundingClientRect();
    return { x: r.left, r: r.right, w: r.width };
  }

  /* 每个进度条一份洗牌队列：点一下出一个，不重复，出完重洗 */
  function nextKeyword(i) {
    if (!queues[i] || !queues[i].length) {
      var pool = (BARS[i] && BARS[i].keywords ? BARS[i].keywords : []).slice();
      for (var k = pool.length - 1; k > 0; k--) {
        var j = Math.floor(Math.random() * (k + 1));
        var t = pool[k]; pool[k] = pool[j]; pool[j] = t;
      }
      queues[i] = pool;
    }
    return queues[i].shift();
  }

  function alive() {
    var n = 0;
    for (var i = 0; i < parts.length; i++) if (!parts[i].dying) n++;
    return n;
  }

  function oldestAlive() {
    var best = null;
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].dying) continue;
      if (!best || parts[i].born < best.born) best = parts[i];
    }
    return best;
  }

  function flashBar(i) {
    var el = root.querySelectorAll('.pbar')[i];
    if (!el) return;
    el.classList.add('pbar-full');
    setTimeout(function () { el.classList.remove('pbar-full'); }, 420);
  }

  function emit(i) {
    var bar = barRect(i);
    var y0 = barsBottom() + 12;

    // 先找一个当前不在屏上的词；池子里的词都在屏上就不弹，避免同一个词出现两次
    var pool = (BARS[i] && BARS[i].keywords) || [];
    var kw = null;
    for (var t = 0; t < pool.length; t++) {
      var cand = nextKeyword(i);
      if (cand && !onScreen(cand)) { kw = cand; break; }
    }
    if (!kw) { flashBar(i); return; }

    // 满了就让最早的那个先散掉
    while (alive() >= MAX) {
      var old = oldestAlive();
      if (!old) break;
      old.dying = true;
    }

    var sp = buildSprite(kw);
    var p = {
      s: sp,
      x: rnd(bar.x + 30, bar.r - 30),
      y: y0,
      vx: rnd(-10, 10),
      vy: REDUCE ? 0 : rnd(34, 50),
      rot: rnd(-0.05, 0.05),
      phi: rnd(0, 6.28),
      alpha: 0,
      target: 1,
      dying: false,
      scale: 1,
      born: performance.now()
    };
    if (REDUCE) p.y = rnd(y0 + 20, Math.min(floorY - 30, y0 + 220));
    parts.push(p);
    ensureRunning();
  }

  /* 正在散场的也要算“在屏上”，否则会出现同一个词同时存活的瞬间 */
  function onScreen(kw) {
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].s.text === kw) return true;
    }
    return false;
  }

  function separate() {
    for (var a = 0; a < parts.length; a++) {
      for (var b = a + 1; b < parts.length; b++) {
        var pa = parts[a], pb = parts[b];
        var minx = (pa.s.w + pb.s.w) / 2 * 0.86;
        var dx = pb.x - pa.x;
        if (Math.abs(dx) < minx && Math.abs(pb.y - pa.y) < 24) {
          var push = (minx - Math.abs(dx)) / 2;
          var s = dx >= 0 ? 1 : -1;
          pa.x -= push * s;
          pb.x += push * s;
        }
      }
    }
    for (var k = 0; k < parts.length; k++) {
      var p = parts[k], half = p.s.w / 2 + 8;
      if (p.x < half) p.x = half;
      if (p.x > W - half) p.x = W - half;
    }
  }

  function shatter(p) {
    for (var i = 0; i < 7; i++) {
      var a = Math.random() * 6.2832;
      var sp = rnd(40, 130);
      flakes.push({
        x: p.x, y: p.y, r: rnd(0.7, 1.9),
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 20,
        a: rnd(0.5, 0.95), phi: rnd(0, 6.28)
      });
    }
  }

  function step(dt) {
    var i, p;

    for (i = parts.length - 1; i >= 0; i--) {
      p = parts[i];
      if (!p.dying && !REDUCE) {
        p.x += (p.vx + Math.sin(now / 1100 + p.phi) * 12) * dt;
        p.y += p.vy * dt;
        if (p.y >= floorY) { p.y = floorY; p.vy = 0; p.vx = 0; }
        p.rot *= 0.96;
      }
      p.alpha += (p.target - p.alpha) * Math.min(1, dt * 7);
      if (p.dying) {
        p.scale -= dt * 3.4;
        if (p.scale <= 0) { parts.splice(i, 1); continue; }
      }
    }

    separate();

    for (i = flakes.length - 1; i >= 0; i--) {
      var f = flakes[i];
      f.x += (f.vx + Math.sin(now / 1400 + f.phi) * 10) * dt;
      f.y += f.vy * dt;
      if (f.y > H + 10 || f.x < -24 || f.x > W + 24) {
        if (SNOW_ON) {
          f.x = rnd(0, W);
          f.y = -8;
          f.vx = rnd(-7, 7);
          f.vy = rnd(20, 42);
          f.a = rnd(0.15, 0.5);
        } else {
          flakes.splice(i, 1);
        }
      }
    }
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);

    if (flakeSprite && flakes.length) {
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        ctx.globalAlpha = f.a;
        ctx.drawImage(flakeSprite, f.x - f.r, f.y - f.r, f.r * 2, f.r * 2);
      }
      ctx.globalAlpha = 1;
    }

    for (var j = 0; j < parts.length; j++) {
      var p = parts[j];
      if (p.alpha < 0.02) continue;
      var a = p.alpha > 1 ? 1 : p.alpha;
      if (p.scale === 1) {
        // 常态：省掉 save/restore，每帧少两次状态切换
        ctx.globalAlpha = a;
        ctx.drawImage(p.s.canvas, p.x - p.s.w / 2, p.y - p.s.h / 2, p.s.w, p.s.h);
      } else {
        ctx.save();
        ctx.globalAlpha = a;
        ctx.translate(p.x, p.y);
        ctx.scale(p.scale, p.scale);
        ctx.drawImage(p.s.canvas, -p.s.w / 2, -p.s.h / 2, p.s.w, p.s.h);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  function loop(ts) {
    if (!last) {
      last = ts;
      rafId = requestAnimationFrame(loop);
      return;
    }
    var gap = ts - last;
    if (gap < minGap) {
      rafId = requestAnimationFrame(loop);
      return;
    }
    var dt = Math.min(gap / 1000, 0.05);
    last = ts;
    now = ts;

    var t0 = performance.now();
    step(dt);
    draw();
    var cost = performance.now() - t0;

    drawn++;
    costAvg += (cost - costAvg) * (drawn < 12 ? 0.5 : 0.05);
    // 预热之后才判断，避免首帧建贴图的耗时把正常设备误判成慢设备
    if (drawn > 40 && minGap < 32 && costAvg > 9) minGap = 1000 / 30 - 1;

    if (!SNOW_ON && parts.length === 0) { rafId = 0; return; }
    rafId = requestAnimationFrame(loop);
  }

  function ensureRunning() {
    if (!rafId && !document.hidden) {
      last = 0;
      rafId = requestAnimationFrame(loop);
    }
  }

  function hitTest(x, y) {
    for (var i = parts.length - 1; i >= 0; i--) {
      var p = parts[i];
      if (p.dying) continue;
      if (Math.abs(x - p.x) < p.s.w / 2 + 2 && Math.abs(y - p.y) < p.s.h / 2 + 2) return p;
    }
    return null;
  }

  function barFromEvent(t) {
    while (t && t !== document.body) {
      if (t.classList && t.classList.contains('pbar')) return t;
      t = t.parentElement;
    }
    return null;
  }

  document.addEventListener('click', function (e) {
    var p = hitTest(e.clientX, e.clientY);
    if (p) {
      e.preventDefault();
      e.stopPropagation();
      p.dying = true;
      shatter(p);
      ensureRunning();
      return;
    }
    var bar = barFromEvent(e.target);
    if (bar) {
      e.preventDefault();
      emit(parseInt(bar.getAttribute('data-index'), 10) || 0);
    }
  }, true);

  root.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var bar = barFromEvent(e.target);
    if (!bar) return;
    e.preventDefault();
    emit(parseInt(bar.getAttribute('data-index'), 10) || 0);
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    } else {
      ensureRunning();
    }
  });

  window.addEventListener('resize', function () {
    resize();
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].y > floorY) parts[i].y = floorY;
    }
  });

  // 主题切换后重建贴图，避免颜色对不上
  var mo = new MutationObserver(function () {
    buildFlakeSprite();
    parts.length = 0;
  });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  // 调试用：控制台输入 __snow.count() 看屏上有几个关键词，__snow.list() 看它们的位置
  window.__snow = {
    count: alive,
    list: function () {
      return parts.map(function (p) {
        return { text: p.s.text, x: Math.round(p.x), y: Math.round(p.y) };
      });
    },
    flakes: function () { return flakes.length; },
    stats: function () {
      return { minGap: Math.round(minGap), cost: +costAvg.toFixed(2), frames: drawn };
    },
    clear: function () { parts.length = 0; }
  };

  resize();
  if (SNOW_ON) seedFlakes();
  ensureRunning();
})();
