/*
 * Sway semi-synthetic injection test (validation protocol, test S).
 *
 * Real photos of a still scene are processed twice: as they are ("plain") and with a known
 * sub-pixel shift injected into the target region only ("injected"). The paired difference
 * (injected - plain) is compared with the injected shift, so any real motion of the scene
 * cancels out. This measures JEND on real sensor noise, texture and compression with exactly
 * known truth. It does not test optics or atmosphere.
 *
 * Fairness measures:
 *  - The mask follows the target: target edges are mapped into each photo with the camera and
 *    target motion estimated from the plain run, then dilated (radius) and feathered.
 *  - Resampling smooths noise. The whole region of interest (target and reference) is resampled
 *    at a random sub-pixel phase, and white noise is added so each pixel's noise variance is
 *    restored to the original level (cardinal cubic B-spline variance factor), quantised to 8 bit.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sway-core.js'));
  else root.SwayInject = factory(root.SwayCore);
})(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';

  function rng(seed) {
    let a = seed >>> 0, spare = null;
    const next = function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    next.gauss = function () {
      if (spare !== null) { const s = spare; spare = null; return s; }
      let u, v, s;
      do { u = 2 * next() - 1; v = 2 * next() - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
      const m = Math.sqrt(-2 * Math.log(s) / s); spare = v * m; return u * m;
    };
    return next;
  }

  // ---- noise variance factor of cardinal cubic spline interpolation at phase p (1-D)
  const vfCache = {};
  function varianceFactor1D(p) {
    p = p - Math.floor(p);
    const key = Math.round(p * 1000);
    if (vfCache[key] != null) return vfCache[key];
    const W = 64, H = 9, img = Core.makeImage(W, H);
    for (let y = 0; y < H; y++) img.data[y * W + 32] = 1;
    let s = 0;
    for (let k = -12; k <= 12; k++) { const v = Core.sampleSpline(img, 32 + k + key / 1000, 4); s += v * v; }
    return (vfCache[key] = s);
  }
  function varianceFactor(px, py) { return varianceFactor1D(px) * varianceFactor1D(py); }

  /** Map a frame-0 point into a later photo with JEND's forward model (target rigid + camera similarity). */
  function mapPoint(model, th, x, y, isTarget) {
    let qx = x, qy = y;
    if (isTarget) {
      const c = Math.cos(th[6]), s = Math.sin(th[6]), dx = x - model.ctx, dy = y - model.cty;
      qx = model.ctx + c * dx - s * dy + th[4];
      qy = model.cty + s * dx + c * dy + th[5];
    }
    const a = 1 + th[2] / model.L, b = th[3] / model.L;
    return { x: a * (qx - model.cx) - b * (qy - model.cy) + model.cx + th[0], y: b * (qx - model.cx) + a * (qy - model.cy) + model.cy + th[1] };
  }

  function segDist(px, py, s) {
    const vx = s.x2 - s.x1, vy = s.y2 - s.y1, L2 = vx * vx + vy * vy;
    let t = L2 > 0 ? ((px - s.x1) * vx + (py - s.y1) * vy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const dx = px - (s.x1 + t * vx), dy = py - (s.y1 + t * vy);
    return Math.sqrt(dx * dx + dy * dy);
  }

  /** Feathered capsule mask around segments: 1 within radius, cosine taper to 0 over feather. */
  function buildMask(w, h, segs, radius, feather) {
    const R = radius + feather;
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    segs.forEach(function (s) {
      x0 = Math.min(x0, s.x1, s.x2); x1 = Math.max(x1, s.x1, s.x2);
      y0 = Math.min(y0, s.y1, s.y2); y1 = Math.max(y1, s.y1, s.y2);
    });
    x0 = Math.max(0, Math.floor(x0 - R)); y0 = Math.max(0, Math.floor(y0 - R));
    x1 = Math.min(w - 1, Math.ceil(x1 + R)); y1 = Math.min(h - 1, Math.ceil(y1 + R));
    const mw = x1 - x0 + 1, mh = y1 - y0 + 1, data = new Float32Array(mw * mh);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      let d = Infinity;
      for (const s of segs) { const v = segDist(x, y, s); if (v < d) d = v; }
      const m = d <= radius ? 1 : d >= R ? 0 : 0.5 * (1 + Math.cos(Math.PI * (d - radius) / feather));
      data[(y - y0) * mw + (x - x0)] = m;
    }
    return { x0: x0, y0: y0, x1: x1, y1: y1, w: mw, data: data, at: function (x, y) {
      x = Math.round(x); y = Math.round(y);
      return (x < x0 || x > x1 || y < y0 || y > y1) ? 0 : data[(y - y0) * mw + (x - x0)];
    } };
  }

  /**
   * Inject a shift into the masked region of img. Returns a new image.
   * opts: mask, shift {dx,dy} (content moves by +shift), phase {x,y}, roi {x0,y0,x1,y1},
   *       sigma (image noise), equalize, quantize, rand (rng with gauss)
   */
  function injectFrame(img, opts) {
    const w = img.w, h = img.h, out = Core.makeImage(w, h, new Float32Array(img.data));
    Core.splineCoefficients(img);
    const m = opts.mask, sx = opts.shift.dx, sy = opts.shift.dy, ph = opts.phase || { x: 0, y: 0 };
    const roi = opts.roi || { x0: 0, y0: 0, x1: w - 1, y1: h - 1 };
    const s2 = (opts.sigma || 0) * (opts.sigma || 0);
    const addRef = opts.equalize ? Math.max(0, s2 * (1 - varianceFactor(ph.x, ph.y))) : 0;
    const addTgt = opts.equalize ? Math.max(0, s2 * (1 - varianceFactor(ph.x + sx, ph.y + sy))) : 0;
    const R = opts.rand;
    for (let y = roi.y0; y <= roi.y1; y++) for (let x = roi.x0; x <= roi.x1; x++) {
      const mw = m.at(x, y);
      let v = Core.sampleSpline(img, x - ph.x, y - ph.y), vr = addRef;
      if (mw > 0) {
        const t = Core.sampleSpline(img, x - ph.x - sx, y - ph.y - sy);
        v = (1 - mw) * v + mw * t;
        vr = (1 - mw) * addRef + mw * addTgt;
      }
      if (vr > 0 && R) v += Math.sqrt(vr) * R.gauss();
      if (opts.quantize) v = Math.max(0, Math.min(255, Math.round(v)));
      out.data[y * w + x] = v;
    }
    return out;
  }

  function schedule(n, mode, amp, R) {
    const s = [{ dx: 0, dy: 0 }];
    for (let i = 1; i < n; i++) {
      if (mode === 'steps') {
        const lv = Math.floor(6 * i / n);       // six plateaus, alternating sign, growing
        const a = amp * (lv + 1) / 6 * (lv % 2 ? -1 : 1);
        s.push({ dx: a, dy: -0.5 * a });
      } else s.push({ dx: amp * (2 * R() - 1), dy: amp * (2 * R() - 1) });
    }
    return s;
  }

  /**
   * Run the paired injection test.
   * opts: n, load(i) -> Promise<img>, edges [{x1,y1,x2,y2,group}], names[], amp (px, default 0.5),
   *       mode 'random'|'steps', seed, equalize (true), quantize (true), radius (14), feather (6),
   *       onProgress(i, n), onImage(i, img)
   */
  async function run(opts) {
    const n = opts.n, R = rng(opts.seed || 1);
    const radius = opts.radius || 14, feather = opts.feather || 6;
    const equalize = opts.equalize !== false, quantize = opts.quantize !== false;
    const img0 = await opts.load(0);
    const edges = opts.edges.map(function (e) { return { x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2, group: e.group }; });
    const model = Core.buildModel(img0, edges);
    const tEdges = edges.filter(function (e) { return e.group === 'target'; });
    if (!tEdges.length) throw new Error('No target edges.');
    const sigma = model.noise;
    const sched = schedule(n, opts.mode, opts.amp == null ? 0.5 : opts.amp, R);
    // region of interest: all edges + margin (search radius and re-acquisition)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    edges.forEach(function (e) { x0 = Math.min(x0, e.x1, e.x2); x1 = Math.max(x1, e.x1, e.x2); y0 = Math.min(y0, e.y1, e.y2); y1 = Math.max(y1, e.y1, e.y2); });
    const M = 70, roiOf = function (img) {
      return { x0: Math.max(0, Math.floor(x0 - M)), y0: Math.max(0, Math.floor(y0 - M)), x1: Math.min(img.w - 1, Math.ceil(x1 + M)), y1: Math.min(img.h - 1, Math.ceil(y1 + M)) };
    };
    // reference profiles reached by the mask (they would see part of the injected shift)
    const mask0 = buildMask(img0.w, img0.h, tEdges, radius, feather);
    const H = model.half;
    let refTouched = 0;
    model.profiles.forEach(function (p) {
      if (p.target) return;
      for (let u = -H - 3; u <= H + 3; u++) if (mask0.at(p.x + u * p.nx, p.y + u * p.ny) > 0) { refTouched++; break; }
    });
    const rows = [];
    let prior = null;
    for (let i = 1; i < n; i++) {
      const name = opts.names ? opts.names[i] : String(i);
      let img;
      try { img = await opts.load(i); } catch (e) { rows.push({ i: i, name: name, ok: false, reason: 'unreadable' }); continue; }
      if (img.w !== img0.w || img.h !== img0.h) { rows.push({ i: i, name: name, ok: false, reason: 'different size' }); continue; }
      const rp = Core.processFrame(model, img, { prior: prior || undefined });
      if (!rp.ok) { rows.push({ i: i, name: name, ok: false, reason: 'plain: ' + rp.reason }); continue; }
      prior = rp.theta.slice();
      const th = rp.theta;
      const segs = tEdges.map(function (e) {
        const a = mapPoint(model, th, e.x1, e.y1, true), b = mapPoint(model, th, e.x2, e.y2, true);
        return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
      });
      const mask = buildMask(img.w, img.h, segs, radius, feather);
      const s = sched[i], phase = { x: R() - 0.5, y: R() - 0.5 };
      const inj = injectFrame(img, { mask: mask, shift: s, phase: phase, roi: roiOf(img), sigma: sigma, equalize: equalize, quantize: quantize, rand: R });
      if (opts.onImage) await opts.onImage(i, inj);
      const ri = Core.processFrame(model, inj, { prior: th });
      // injected image-space shift -> target displacement in frame-0 coordinates (undo camera similarity)
      const a = 1 + th[2] / model.L, b = th[3] / model.L, d = a * a + b * b;
      const tx = (a * s.dx + b * s.dy) / d, ty = (-b * s.dx + a * s.dy) / d;
      if (!ri.ok) { rows.push({ i: i, name: name, ok: false, reason: 'injected: ' + ri.reason, sx: s.dx, sy: s.dy }); continue; }
      rows.push({ i: i, name: name, ok: true, sx: s.dx, sy: s.dy, tx: tx, ty: ty,
        plainDx: rp.Dx, plainDy: rp.Dy, sPlainDx: rp.sDx, sPlainDy: rp.sDy,
        injDx: ri.Dx, injDy: ri.Dy, sInjDx: ri.sDx, sInjDy: ri.sDy });
      if (opts.onProgress) await opts.onProgress(i, n);
    }
    return { rows: rows, stats: summarize(rows), model: { noise: sigma, nTarget: model.nTarget, nRef: model.nRef, edop: model.edop.sigmaD },
      refTouched: refTouched, settings: { amp: opts.amp == null ? 0.5 : opts.amp, mode: opts.mode || 'random', seed: opts.seed || 1, equalize: equalize, quantize: quantize, radius: radius, feather: feather } };
  }

  function compStats(rows, c) {
    const T = c === 'x' ? 'tx' : 'ty', P = c === 'x' ? 'plainDx' : 'plainDy', I = c === 'x' ? 'injDx' : 'injDy', S = c === 'x' ? 'sInjDx' : 'sInjDy';
    const ok = rows.filter(function (r) { return r.ok; });
    const n = ok.length;
    if (n < 3) return null;
    const e = ok.map(function (r) { return (r[I] - r[P]) - r[T]; });
    const mean = function (a) { return a.reduce(function (s, v) { return s + v; }, 0) / a.length; };
    const m = mean(e), sd = Math.sqrt(e.reduce(function (s, v) { return s + (v - m) * (v - m); }, 0) / Math.max(1, n - 1));
    const ab = e.map(Math.abs).sort(function (p, q) { return p - q; });
    // slope of measured change vs injected
    const x = ok.map(function (r) { return r[T]; }), y = ok.map(function (r) { return r[I] - r[P]; });
    const mx = mean(x), my = mean(y);
    let sxx = 0, sxy = 0; for (let i = 0; i < n; i++) { sxx += (x[i] - mx) * (x[i] - mx); sxy += (x[i] - mx) * (y[i] - my); }
    const slope = sxx > 0 ? sxy / sxx : NaN;
    let rss = 0; for (let i = 0; i < n; i++) rss += Math.pow(y[i] - my - slope * (x[i] - mx), 2);
    const seSlope = sxx > 0 ? Math.sqrt(rss / Math.max(1, n - 2) / sxx) : NaN;
    // absolute error of the injected run, assuming the scene itself is still
    const ea = ok.map(function (r) { return r[I] - r[T]; });
    const z = ok.map(function (r, i) { return ea[i] / r[S]; });
    const zr = Math.sqrt(mean(z.map(function (v) { return v * v; })));
    const cov = z.filter(function (v) { return Math.abs(v) <= 1.96; }).length / n;
    const plain = ok.map(function (r) { return r[P]; });
    return { n: n, bias: m, sd: sd, rmse: Math.sqrt(mean(e.map(function (v) { return v * v; }))),
      p99: ab[Math.min(n - 1, Math.floor(0.99 * n))], max: ab[n - 1], slope: slope, seSlope: seSlope,
      absRmse: Math.sqrt(mean(ea.map(function (v) { return v * v; }))), zrms: zr, coverage: cov,
      medSigma: ok.map(function (r) { return r[S]; }).sort(function (p, q) { return p - q; })[n >> 1],
      plainRms: Math.sqrt(mean(plain.map(function (v) { return v * v; }))), injRange: [Math.min.apply(null, x), Math.max.apply(null, x)] };
  }
  function summarize(rows) { return { x: compStats(rows, 'x'), y: compStats(rows, 'y'), rejected: rows.filter(function (r) { return !r.ok; }).length, total: rows.length }; }

  function report(res, k, unit) {
    k = k || 1; unit = unit || 'px';
    const f = function (v, d) { return v == null || !isFinite(v) ? 'n/a' : (v).toFixed(d == null ? 4 : d); };
    const st = res.stats, S = res.settings;
    const L = ['# Sway injection test (semi-synthetic)', '',
      '- Photos: ' + (st.total + 1) + ' (' + st.rejected + ' rejected), image noise ' + f(res.model.noise, 2) + ' grey levels, ' + res.model.nTarget + ' target + ' + res.model.nRef + ' reference profiles',
      '- Injected shifts: ' + S.mode + ', amplitude ±' + S.amp + ' px, seed ' + S.seed + '; mask radius ' + S.radius + ' px + ' + S.feather + ' px feather; noise equalisation ' + (S.equalize ? 'on' : 'off') + '; 8-bit quantisation ' + (S.quantize ? 'on' : 'off'),
      '- Units: ' + unit + (k !== 1 ? ' (' + k + ' ' + unit + '/px)' : ''), ''];
    if (res.refTouched) L.push('> **Warning:** ' + res.refTouched + ' reference profile(s) lie inside the injection mask and see part of the shift. Use a smaller --radius or move those reference edges away from the target.', '');
    L.push('| Statistic | Horizontal | Vertical |', '|---|---|---|');
    const row = function (lbl, fx, d, scale) {
      const g = function (s) { if (!s) return 'n/a'; const v = fx(s); return f(scale === false ? v : v * k, d); };
      L.push('| ' + lbl + ' | ' + g(st.x) + ' | ' + g(st.y) + ' |');
    };
    row('Epochs used', function (s) { return s.n; }, 0, false);
    row('**Recovery error RMSE** (measured change − injected)', function (s) { return s.rmse; });
    row('Bias', function (s) { return s.bias; });
    row('P99 of absolute recovery error', function (s) { return s.p99; });
    row('Max absolute recovery error', function (s) { return s.max; });
    row('Slope measured vs injected', function (s) { return s.slope; }, 4, false);
    row('Slope SE', function (s) { return s.seSlope; }, 4, false);
    row('Median reported σ', function (s) { return s.medSigma; });
    row('Absolute RMSE (assuming scene still)', function (s) { return s.absRmse; });
    row('rms(z) of absolute error', function (s) { return s.zrms; }, 2, false);
    row('95 % coverage', function (s) { return 100 * s.coverage; }, 1, false);
    row('RMS of plain run (real scene motion + noise)', function (s) { return s.plainRms; });
    L.push('', 'Recovery error isolates the algorithm on real image statistics (any real motion cancels in the pair). ' +
      'Absolute error and rms(z) assume the scene is still; if the plain-run RMS is well above the reported σ, the scene was moving or the camera model is incomplete.');
    return L.join('\n') + '\n';
  }

  function toCsv(res, k) {
    k = k || 1;
    const L = ['index,photo,ok,inj_dx_px,inj_dy_px,truth_dx,truth_dy,plain_dx,plain_dy,injected_dx,injected_dy,sigma_dx,sigma_dy,reason'];
    res.rows.forEach(function (r) {
      const g = function (v) { return r.ok && v != null ? (v * k).toFixed(5) : ''; };
      L.push([r.i, '"' + String(r.name).replace(/"/g, '""') + '"', r.ok ? 1 : 0, r.sx != null ? r.sx.toFixed(4) : '', r.sy != null ? r.sy.toFixed(4) : '',
        g(r.tx), g(r.ty), g(r.plainDx), g(r.plainDy), g(r.injDx), g(r.injDy), g(r.sInjDx), g(r.sInjDy), r.reason || ''].join(','));
    });
    return L.join('\n') + '\n';
  }

  return { run: run, injectFrame: injectFrame, buildMask: buildMask, mapPoint: mapPoint, varianceFactor: varianceFactor, schedule: schedule, report: report, toCsv: toCsv, rng: rng };
});
