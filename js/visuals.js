/*
 * Demonstrative landing-page visuals, drawn live on canvas (no image files):
 *  - hero:  a skyline at dusk; the tower sways (exaggerated) while Sway's edge overlays track it
 *  - pixel: a magnified edge, pixel by pixel, with the sub-pixel edge line moving inside a pixel
 *  - shake: a shaking camera view; camera motion changes, measured building motion stays at zero
 * Animations pause off-screen and respect prefers-reduced-motion.
 */
(function (root) {
  'use strict';
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ORANGE = '#ff7a45', BLUE = '#4aa3ff';

  function setup(cv) {
    const dpr = Math.min(2, root.devicePixelRatio || 1);
    const r = cv.getBoundingClientRect();
    cv.width = Math.max(1, Math.round(r.width * dpr)); cv.height = Math.max(1, Math.round(r.height * dpr));
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: r.width, h: r.height };
  }
  /** Run draw(t) while the canvas is on screen; redraw on resize. Returns a stop function. */
  function animate(cv, draw) {
    let S = setup(cv), raf = 0, visible = true, alive = true;
    const loop = function (ts) { if (!alive || !document.body.contains(cv)) return stop(); draw(S, ts / 1000); if (!reduce && visible) raf = requestAnimationFrame(loop); };
    const onResize = function () { S = setup(cv); draw(S, performance.now() / 1000); };
    const io = 'IntersectionObserver' in root ? new IntersectionObserver(function (es) {
      visible = es[0].isIntersecting; if (visible && !reduce) { cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); }
    }) : null;
    if (io) io.observe(cv);
    root.addEventListener('resize', onResize);
    function stop() { alive = false; cancelAnimationFrame(raf); if (io) io.disconnect(); root.removeEventListener('resize', onResize); }
    draw(S, reduce ? 1.2 : 0);
    if (!reduce) raf = requestAnimationFrame(loop);
    return stop;
  }

  function seeded(seed) { let a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  // -------------------------------------------------------------------- hero skyline
  function hero(cv, readout, clearTop) {
    const R = seeded(7);
    const far = Array.from({ length: 26 }, function () { return { w: 0.03 + R() * 0.05, h: 0.12 + R() * 0.16 }; });
    const mid = Array.from({ length: 16 }, function () { return { w: 0.05 + R() * 0.07, h: 0.10 + R() * 0.14, lit: R() }; });
    const lights = Array.from({ length: 400 }, function () { return R(); });
    return animate(cv, function (S, t) {
      const c = S.ctx, W = S.w, H = S.h, ground = H * 0.97;
      const sky = c.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, '#05070d'); sky.addColorStop(0.45, '#0b1730'); sky.addColorStop(0.78, '#2a3456'); sky.addColorStop(1, '#6b5a6e');
      c.fillStyle = sky; c.fillRect(0, 0, W, H);
      // far skyline
      let x = -10; c.fillStyle = '#1a2340';
      far.forEach(function (b) { const bw = b.w * W, bh = b.h * H; c.fillRect(x, ground - bh, bw - 2, bh); x += bw; if (x > W) x = -10; });
      // tower geometry (centre, tall)
      const narrow = W < 700;
      const top = clearTop ? clearTop() : H * 0.5;
      const tw = Math.max(64, Math.min(W * (narrow ? 0.2 : 0.1), 150)), th = Math.max(H * 0.22, Math.min(H * 0.5, (ground - top - 46) / 1.06));
      const cx = W * 0.5, baseY = ground;
      const sway = reduce ? 0.6 : Math.sin(t * 0.9) * 0.8 + Math.sin(t * 0.37) * 0.35;  // exaggerated, px at top = sway*k
      const ang = sway * 0.012;
      // mid buildings (references) left and right of the tower
      const refs = [];
      x = 0; let k = 0;
      c.fillStyle = '#121a2e';
      mid.forEach(function (b) {
        const bw = b.w * W, bh = b.h * H;
        if (Math.abs(x + bw / 2 - cx) > tw * 0.9) {
          c.fillRect(x, ground - bh, bw - 3, bh);
          // lit windows
          c.fillStyle = 'rgba(255,205,140,.55)';
          for (let wy = ground - bh + 10; wy < ground - 8; wy += 11) for (let wx = x + 6; wx < x + bw - 10; wx += 9) if (lights[(k++) % 400] > 0.82) c.fillRect(wx, wy, 3, 4);
          c.fillStyle = '#121a2e';
          refs.push({ x: x, y: ground - bh, w: bw - 3 });
        }
        x += bw;
      });
      // tower (rotates about its base)
      c.save(); c.translate(cx, baseY); c.rotate(ang);
      const tg = c.createLinearGradient(-tw / 2, 0, tw / 2, 0); tg.addColorStop(0, '#0d1424'); tg.addColorStop(0.5, '#18233b'); tg.addColorStop(1, '#0b1120');
      c.fillStyle = tg; c.fillRect(-tw / 2, -th, tw, th);
      c.fillRect(-tw * 0.18, -th - th * 0.06, tw * 0.36, th * 0.06);     // rooftop unit
      c.fillStyle = 'rgba(160,200,255,.20)';
      for (let wy = -th + 18; wy < -14; wy += 14) for (let wx = -tw / 2 + 9; wx < tw / 2 - 10; wx += 12) if (lights[Math.abs((wy * 7 + wx * 3) | 0) % 400] > 0.55) c.fillRect(wx, wy, 5, 6);
      // target edges: roofline + upper sides, with profile ticks
      c.strokeStyle = ORANGE; c.lineWidth = 2.2; c.shadowColor = ORANGE; c.shadowBlur = 10;
      c.beginPath(); c.moveTo(-tw / 2, -th * 0.62); c.lineTo(-tw / 2, -th); c.lineTo(tw / 2, -th); c.lineTo(tw / 2, -th * 0.62); c.stroke();
      c.shadowBlur = 0; c.lineWidth = 1; c.strokeStyle = 'rgba(255,122,69,.7)';
      for (let u = -tw / 2 + 8; u < tw / 2 - 4; u += 10) { c.beginPath(); c.moveTo(u, -th - 5); c.lineTo(u, -th + 5); c.stroke(); }
      for (let v = -th + 10; v < -th * 0.62; v += 12) { c.beginPath(); c.moveTo(-tw / 2 - 5, v); c.lineTo(-tw / 2 + 5, v); c.moveTo(tw / 2 - 5, v); c.lineTo(tw / 2 + 5, v); c.stroke(); }
      c.restore();
      // ghost outline of the upright tower
      c.setLineDash([3, 5]); c.strokeStyle = 'rgba(255,255,255,.28)'; c.lineWidth = 1;
      c.strokeRect(cx - tw / 2, baseY - th, tw, th); c.setLineDash([]);
      // reference edges on two nearest buildings each side
      const near = refs.slice().sort(function (a, b) { return Math.abs(a.x - cx) - Math.abs(b.x - cx); }).slice(0, 3);
      c.strokeStyle = BLUE; c.lineWidth = 2; c.shadowColor = BLUE; c.shadowBlur = 8;
      near.forEach(function (b) { c.beginPath(); c.moveTo(b.x, b.y + b.w * 0.8 > ground ? ground : b.y + Math.min(60, ground - b.y)); c.lineTo(b.x, b.y); c.lineTo(b.x + b.w, b.y); c.stroke(); });
      c.shadowBlur = 0;
      c.fillStyle = '#05070d'; c.fillRect(0, ground, W, H - ground);
      if (readout) readout(sway * 4.1);
    });
  }

  // -------------------------------------------------------------------- pixel macro
  function pixel(cv, readout) {
    return animate(cv, function (S, t) {
      const c = S.ctx, W = S.w, H = S.h;
      c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
      const n = W < 600 ? 9 : 13, cell = Math.min(W / (n + 1), H / (n * 0.62 + 1)), rows = Math.floor(H / cell) - 1;
      const ox = (W - n * cell) / 2, oy = (H - rows * cell) / 2;
      const sub = reduce ? 0.37 : 0.5 + 0.5 * Math.sin(t * 0.8);    // sub-pixel offset 0..1
      const x0 = Math.floor(n / 2) - 0.5 + sub, slope = 0.06;
      for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) {
        const ex = x0 + slope * (j - rows / 2);
        const d = (i + 0.5 - ex) / 0.55, v = 0.5 * (1 + erf(d));
        const g = Math.round(30 + 200 * v);
        c.fillStyle = 'rgb(' + g + ',' + g + ',' + (g + 6) + ')';
        c.fillRect(ox + i * cell + 1, oy + j * cell + 1, cell - 2, cell - 2);
      }
      // fitted sub-pixel edge
      c.strokeStyle = ORANGE; c.lineWidth = 2.5; c.shadowColor = ORANGE; c.shadowBlur = 12;
      c.beginPath(); c.moveTo(ox + (x0 + slope * (-rows / 2)) * cell, oy); c.lineTo(ox + (x0 + slope * (rows / 2)) * cell, oy + rows * cell); c.stroke(); c.shadowBlur = 0;
      if (readout) readout(sub);
    });
  }
  function erf(x) { const s = x < 0 ? -1 : 1; x = Math.abs(x); const t = 1 / (1 + 0.3275911 * x); return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)); }

  // -------------------------------------------------------------------- camera shake
  function shake(cv, readout) {
    let jitter = { x: 0, y: 0, r: 0 }, next = 0, from = jitter, to = jitter, t0 = 0;
    const R = seeded(3);
    return animate(cv, function (S, t) {
      const c = S.ctx, W = S.w, H = S.h;
      if (t > next) { from = jitter; to = { x: (R() - 0.5) * 26, y: (R() - 0.5) * 18, r: (R() - 0.5) * 0.05 }; t0 = t; next = t + 1.4; }
      const e = Math.min(1, (t - t0) / 0.35), ease = e * e * (3 - 2 * e);
      jitter = reduce ? { x: 9, y: -5, r: 0.02 } : { x: from.x + (to.x - from.x) * ease, y: from.y + (to.y - from.y) * ease, r: from.r + (to.r - from.r) * ease };
      c.fillStyle = '#f5f5f7'; c.fillRect(0, 0, W, H);
      c.save(); c.translate(W / 2 + jitter.x, H / 2 + jitter.y); c.rotate(jitter.r); c.translate(-W / 2, -H / 2);
      const g = H * 0.9, sky = c.createLinearGradient(0, 0, 0, g); sky.addColorStop(0, '#dfe9f5'); sky.addColorStop(1, '#f7f9fc');
      c.fillStyle = sky; c.fillRect(-40, -40, W + 80, H + 80);
      const bs = [[0.08, 0.5, 0.2], [0.3, 0.42, 0.14], [0.47, 0.15, 0.13], [0.64, 0.55, 0.16], [0.82, 0.62, 0.14]];
      bs.forEach(function (b, i) {
        const x = b[0] * W, y = b[1] * H, w = b[2] * W;
        c.fillStyle = i === 2 ? '#2c2c2e' : '#c7ccd4'; c.fillRect(x, y, w, g - y);
        c.strokeStyle = i === 2 ? ORANGE : BLUE; c.lineWidth = 2.5;
        c.beginPath(); c.moveTo(x, y + Math.min(70, (g - y) * 0.5)); c.lineTo(x, y); c.lineTo(x + w, y); c.lineTo(x + w, y + Math.min(70, (g - y) * 0.5)); c.stroke();
      });
      c.fillStyle = '#d1d5db'; c.fillRect(-40, g, W + 80, H);
      c.restore();
      // viewfinder corners
      c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = 2; const m = 14, L = 22;
      [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]].forEach(function (q) { c.beginPath(); c.moveTo(q[0], q[1] + q[3] * L); c.lineTo(q[0], q[1]); c.lineTo(q[0] + q[2] * L, q[1]); c.stroke(); });
      if (readout) readout(Math.hypot(jitter.x, jitter.y), jitter.r * 1000);
    });
  }

  root.SwayVisuals = { hero: hero, pixel: pixel, shake: shake, reduce: reduce };
})(typeof self !== 'undefined' ? self : this);
