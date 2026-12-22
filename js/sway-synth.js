/*
 * Sway synthetic validation scenes.
 * Renders a city block with exact sub-pixel ground truth. Edges are rendered
 * analytically (Gaussian PSF => erf profile), so there is no aliasing or
 * supersampling quantisation: true edge positions are continuous.
 *
 * Nuisances modelled: camera pan/tilt/roll/zoom drift (similarity), global
 * illumination gain/offset + illumination gradient, heat-shimmer (smooth random
 * displacement field), sensor noise and 8-bit quantisation.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SwaySynth = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function rng(seed) {
    let a = seed >>> 0;
    const next = function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    let spare = null;
    next.gauss = function () {
      if (spare !== null) { const s = spare; spare = null; return s; }
      let u = 0, v = 0; while (u === 0) u = next(); v = next();
      const m = Math.sqrt(-2 * Math.log(u));
      spare = m * Math.sin(2 * Math.PI * v);
      return m * Math.cos(2 * Math.PI * v);
    };
    return next;
  }

  function erf(x) {
    const s = x < 0 ? -1 : 1; x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }
  function Phi(z) { if (z > 5) return 1; if (z < -5) return 0; return 0.5 * (1 + erf(z * 0.7071067811865476)); }

  function rectCov(u, v, r, sig) {
    return Phi((u - r.x0) / sig) * Phi((r.x1 - u) / sig) * Phi((v - r.y0) / sig) * Phi((r.y1 - v) / sig);
  }

  /** Scene layout in a 640x480 design space, scaled by k. */
  function createScene(k) {
    k = k || 1;
    const S = function (v) { return v * k; };
    const groundY = S(400);
    const scene = {
      W: Math.round(640 * k), H: Math.round(480 * k), k: k, groundY: groundY,
      base: { x: S(330), y: groundY },          // rotation centre of the target (its foundation)
      buildings: [
        { name: 'Ref A', x0: S(40), y0: S(250), x1: S(200), y1: groundY + S(30), val: 128,
          win: { val: 92, cw: S(20), ch: S(24), ww: S(10), wh: S(12), top: S(20), side: S(10) } },
        { name: 'Ref B', x0: S(470), y0: S(290), x1: S(610), y1: groundY + S(30), val: 152,
          win: { val: 112, cw: S(22), ch: S(22), ww: S(11), wh: S(11), top: S(20), side: S(12) } },
        { name: 'Target', target: true, x0: S(250), y0: S(70), x1: S(410), y1: groundY + S(30), val: 72,
          win: { val: 122, cw: S(20), ch: S(22), ww: S(10), wh: S(12), top: S(26), side: S(14) } },
        { name: 'Roof unit', target: true, x0: S(298), y0: S(50), x1: S(352), y1: S(71), val: 88 }
      ],
      // Default monitoring edges (rough; the app snaps them).
      edges: [
        { group: 'target', x1: S(256), y1: S(70), x2: S(296), y2: S(70) },     // roofline left
        { group: 'target', x1: S(356), y1: S(70), x2: S(404), y2: S(70) },     // roofline right
        { group: 'target', x1: S(250), y1: S(76), x2: S(250), y2: S(190) },    // left side (upper)
        { group: 'target', x1: S(410), y1: S(76), x2: S(410), y2: S(190) },    // right side (upper)
        { group: 'target', x1: S(298), y1: S(53), x2: S(298), y2: S(68) },     // roof unit left
        { group: 'target', x1: S(352), y1: S(53), x2: S(352), y2: S(68) },     // roof unit right
        { group: 'reference', x1: S(46), y1: S(250), x2: S(194), y2: S(250) }, // Ref A roofline
        { group: 'reference', x1: S(40), y1: S(256), x2: S(40), y2: S(392) },  // Ref A left side
        { group: 'reference', x1: S(200), y1: S(256), x2: S(200), y2: S(392) },// Ref A right side
        { group: 'reference', x1: S(476), y1: S(290), x2: S(604), y2: S(290) },// Ref B roofline
        { group: 'reference', x1: S(470), y1: S(296), x2: S(470), y2: S(392) },// Ref B left side
        { group: 'reference', x1: S(610), y1: S(296), x2: S(610), y2: S(392) } // Ref B right side
      ],
      corners: { target: { x: S(250), y: S(70) }, reference: { x: S(200), y: S(250) } }
    };
    return scene;
  }

  /**
   * Render a frame.
   * state: { tilt (rad, rotation of target about its base), cam:{tx,ty,rot,sc},
   *          gain, offset, grad, noise, shimmer:{amp, comps:[...]}, psf, seed }
   */
  function render(scene, state) {
    const W = scene.W, H = scene.H, out = new Float32Array(W * H);
    const cam = state.cam || { tx: 0, ty: 0, rot: 0, sc: 0 };
    const cx = W / 2, cy = H / 2;
    const a = (1 + cam.sc) * Math.cos(cam.rot), b = (1 + cam.sc) * Math.sin(cam.rot);
    const det = a * a + b * b;
    const psf = (state.psf || 0.8) / (1 + cam.sc);
    const ca = Math.cos(-(state.tilt || 0)), sa = Math.sin(-(state.tilt || 0));
    const bx = scene.base.x, by = scene.base.y;
    const R = rng(state.seed || 1);
    const sh = state.shimmer;
    const gain = state.gain == null ? 1 : state.gain, off = state.offset || 0, grad = state.grad || 0;
    const noise = state.noise || 0;
    const blds = scene.buildings;
    const pad = 5 * psf;
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        let ix = px, iy = py;
        if (sh && sh.amp > 0) {
          let dx = 0, dy = 0;
          for (let c = 0; c < sh.comps.length; c++) {
            const q = sh.comps[c];
            const ph = q.kx * px + q.ky * py + q.ph;
            dx += q.ax * Math.sin(ph); dy += q.ay * Math.cos(ph);
          }
          ix += sh.amp * dx; iy += sh.amp * dy;
        }
        // inverse camera similarity
        const ux = ix - cx - cam.tx, uy = iy - cy - cam.ty;
        const X = (a * ux + b * uy) / det + cx, Y = (-b * ux + a * uy) / det + cy;
        // inverse target rotation (only used for target objects)
        const dX = X - bx, dY = Y - by;
        const Xt = bx + ca * dX - sa * dY, Yt = by + sa * dX + ca * dY;
        // background: sky gradient / ground
        let I = 214 - 26 * (Y / scene.groundY);
        const g = Phi((Y - scene.groundY) / psf);
        I = I * (1 - g) + 96 * g;
        for (let o = 0; o < blds.length; o++) {
          const bl = blds[o];
          const u = bl.target ? Xt : X, v = bl.target ? Yt : Y;
          if (u < bl.x0 - pad || u > bl.x1 + pad || v < bl.y0 - pad || v > bl.y1 + pad) continue;
          const cov = rectCov(u, v, bl, psf);
          if (cov <= 0) continue;
          let val = bl.val;
          if (bl.win) {
            const w = bl.win;
            const lx = u - bl.x0 - w.side, ly = v - bl.y0 - w.top;
            const xmax = bl.x1 - bl.x0 - 2 * w.side;
            if (lx > -pad && ly > -pad && lx < xmax + pad && v < scene.groundY - 8 * scene.k) {
              const i = Math.floor((lx + (w.cw - w.ww) / 2) / w.cw), j = Math.floor((ly + (w.ch - w.wh) / 2) / w.ch);
              const wx0 = i * w.cw, wy0 = j * w.ch;
              if (wx0 + w.ww <= xmax + 0.01 && i >= 0 && j >= 0) {
                const wc = rectCov(lx, ly, { x0: wx0, y0: wy0, x1: wx0 + w.ww, y1: wy0 + w.wh }, psf);
                const lit = ((i * 7 + j * 13) % 5 === 0) ? 40 : 0;
                val = val * (1 - wc) + (w.val + lit) * wc;
              }
            }
          }
          I = I * (1 - cov) + val * cov;
        }
        let v = gain * I + off + grad * (px / W - 0.5);
        if (noise > 0) v += noise * R.gauss();
        if (state.quantize !== false) { v = Math.round(v); if (v < 0) v = 0; else if (v > 255) v = 255; }
        out[py * W + px] = v;
      }
    }
    return { w: W, h: H, data: out };
  }

  function makeShimmer(R, amp, k) {
    const comps = [];
    for (let c = 0; c < 6; c++) {
      const lam = (40 + 160 * R()) * k;            // wavelength in px
      const ang = 2 * Math.PI * R();
      comps.push({ kx: 2 * Math.PI / lam * Math.cos(ang), ky: 2 * Math.PI / lam * Math.sin(ang),
        ph: 2 * Math.PI * R(), ax: R.gauss() / Math.sqrt(6), ay: R.gauss() / Math.sqrt(6) });
    }
    return { amp: amp, comps: comps };
  }

  /** Top displacement (px) of a baseline-image point under target rotation dTilt. */
  function truthAt(scene, dTilt, x, y) {
    const c = Math.cos(dTilt), s = Math.sin(dTilt);
    const dx = x - scene.base.x, dy = y - scene.base.y;
    return { dx: scene.base.x + c * dx - s * dy - x, dy: scene.base.y + s * dx + c * dy - y };
  }

  /**
   * Build a monitoring scenario (frame states + truth); render lazily with render().
   * opts: { k, days, perDay, seed, camSigma{t,rot,sc}, noise, shimmer, gainSigma,
   *         truth{ratePxDay, diurnalPx, stepPx, stepDay} }
   */
  function makeScenario(opts) {
    opts = opts || {};
    const k = opts.k || 1;
    const scene = createScene(k);
    const R = rng(opts.seed || 7);
    const days = opts.days || 4, perDay = opts.perDay || 24;
    const n = opts.frames || Math.round(days * perDay);
    const cs = Object.assign({ t: 2.5, rot: 0.0015, sc: 4e-4 }, opts.camSigma || {});
    const tr = Object.assign({ ratePxDay: 0.02, diurnalPx: 0.05, stepPx: 0.10, stepDay: days * 0.62 }, opts.truth || {});
    const topH = scene.base.y - scene.buildings[2].y0;     // px from foundation to roofline
    const t0 = Date.UTC(2026, 5, 1, 0, 0, 0);
    const frames = [];
    for (let i = 0; i < n; i++) {
      const td = i / perDay;
      const topPx = tr.ratePxDay * td + tr.diurnalPx * Math.sin(2 * Math.PI * (td - 0.375)) +
        (td >= tr.stepDay ? tr.stepPx : 0);
      const first = i === 0;
      frames.push({
        index: i, t: t0 + td * 86400000,
        tiltTop: topPx,
        state: {
          tilt: topPx / topH,
          cam: first ? { tx: 0, ty: 0, rot: 0, sc: 0 } :
            { tx: cs.t * k * R.gauss(), ty: cs.t * k * R.gauss(), rot: cs.rot * R.gauss(), sc: cs.sc * R.gauss() },
          gain: 1 + (first ? 0 : (opts.gainSigma == null ? 0.12 : opts.gainSigma) * R.gauss()),
          offset: first ? 0 : 6 * R.gauss(),
          grad: first ? 0 : 20 * R.gauss(),
          noise: opts.noise == null ? 2.5 : opts.noise,
          psf: opts.psf || 0.8,
          shimmer: (opts.shimmer || 0) > 0 ? makeShimmer(R, opts.shimmer, k) : null,
          seed: 1000 + i * 17 + (opts.seed || 7)
        }
      });
    }
    // make tilt relative to frame 0 (the baseline)
    const a0 = frames[0].state.tilt;
    frames.forEach(function (f) { f.dTilt = f.state.tilt - a0; });
    return { scene: scene, frames: frames, topH: topH, truthOpts: tr };
  }

  function makeShimmerFor(seed, amp, k) { return makeShimmer(rng(seed), amp, k); }
  return { makeShimmerFor: makeShimmerFor, rng: rng, createScene: createScene, render: render, makeScenario: makeScenario, truthAt: truthAt };
});
