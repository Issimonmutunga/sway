/*
 * Sway core — Joint Edge-Normal Displacement (JEND) estimation
 * ------------------------------------------------------------
 * Measures structural motion of a building top from a single, uncalibrated,
 * non-stationary camera, using only straight silhouette edges.
 *
 *  1. Every user-marked edge is sampled by many short 1-D intensity profiles
 *     taken along the edge normal in a baseline image.
 *  2. In each new frame, each profile's normal shift d_i is estimated by a
 *     1-D Gauss-Newton registration with per-profile gain/offset (illumination
 *     invariant), on a bicubic image model. Each d_i only sees the motion
 *     component normal to its edge (aperture problem).
 *  3. All normal shifts are fused in ONE exact non-linear least-squares model:
 *        target profiles   : d_i = h_i( S_cam o S_str )
 *        reference profiles: d_i = h_i( S_cam )
 *     S_cam is a 4-DoF similarity (camera pan/tilt/roll/zoom drift);
 *     S_str is a 3-DoF rigid motion of the building top.  The camera motion
 *     is therefore cancelled *jointly*, not by subtraction of point tracks.
 *  4. The covariance is propagated from per-profile Cramer-Rao-type variances,
 *     a variance factor, and an along-edge autocorrelation inflation.
 *  5. Edge Dilution of Precision (EDOP) predicts precision from geometry + image
 *     noise BEFORE any monitoring data exist.
 *  6. A temporal model separates trend, diurnal thermal cycles, frame jitter
 *     and abrupt steps, with uncertainty-aware step detection.
 *
 * UMD module: works in the browser (window.SwayCore) and in Node (require).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SwayCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------------ images
  function makeImage(w, h, data) {
    return { w: w, h: h, data: data || new Float32Array(w * h) };
  }

  function rgbaToGray(rgba, w, h) {
    const out = new Float32Array(w * h);
    for (let i = 0, j = 0; i < out.length; i++, j += 4) {
      out[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    }
    return makeImage(w, h, out);
  }

  function sampleBilinear(img, x, y) {
    const w = img.w, h = img.h, d = img.data;
    if (x < 0) x = 0; else if (x > w - 1.001) x = w - 1.001;
    if (y < 0) y = 0; else if (y > h - 1.001) y = h - 1.001;
    const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi;
    const i = yi * w + xi;
    const a = d[i], b = d[i + 1], c = d[i + w], e = d[i + w + 1];
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
  }

  // Keys cubic convolution, a = -0.5
  function keys(t) {
    t = Math.abs(t);
    if (t <= 1) return (1.5 * t - 2.5) * t * t + 1;
    if (t < 2) return ((-0.5 * t + 2.5) * t - 4) * t + 2;
    return 0;
  }

  function sampleBicubic(img, x, y) {
    const w = img.w, h = img.h, d = img.data;
    const xi = Math.floor(x), yi = Math.floor(y);
    if (xi < 1 || yi < 1 || xi > w - 3 || yi > h - 3) return sampleBilinear(img, x, y);
    const fx = x - xi, fy = y - yi;
    const wx0 = keys(1 + fx), wx1 = keys(fx), wx2 = keys(1 - fx), wx3 = keys(2 - fx);
    const wy0 = keys(1 + fy), wy1 = keys(fy), wy2 = keys(1 - fy), wy3 = keys(2 - fy);
    let base = (yi - 1) * w + xi - 1, s = 0;
    s += wy0 * (wx0 * d[base] + wx1 * d[base + 1] + wx2 * d[base + 2] + wx3 * d[base + 3]); base += w;
    s += wy1 * (wx0 * d[base] + wx1 * d[base + 1] + wx2 * d[base + 2] + wx3 * d[base + 3]); base += w;
    s += wy2 * (wx0 * d[base] + wx1 * d[base + 1] + wx2 * d[base + 2] + wx3 * d[base + 3]); base += w;
    s += wy3 * (wx0 * d[base] + wx1 * d[base + 1] + wx2 * d[base + 2] + wx3 * d[base + 3]);
    return s;
  }

  // ---- cubic B-spline interpolation (Unser 1999; Thevenaz et al. 2000) ----
  // Prefiltered B-splines interpolate band-limited edges with far smaller
  // phase-dependent bias than Keys cubic convolution.
  const ZP = Math.sqrt(3) - 2;
  function prefilterLine(c, off, stride, N) {
    const z = ZP, lambda = (1 - z) * (1 - 1 / z);
    for (let k = 0; k < N; k++) c[off + k * stride] *= lambda;
    const horizon = Math.min(N, 28);
    let zn = z, sum = c[off];
    for (let n = 1; n < horizon; n++) { sum += zn * c[off + n * stride]; zn *= z; }
    c[off] = sum;
    for (let k = 1; k < N; k++) c[off + k * stride] += z * c[off + (k - 1) * stride];
    c[off + (N - 1) * stride] = (z / (z * z - 1)) * (z * c[off + (N - 2) * stride] + c[off + (N - 1) * stride]);
    for (let k = N - 2; k >= 0; k--) c[off + k * stride] = z * (c[off + (k + 1) * stride] - c[off + k * stride]);
  }
  function splineCoefficients(img) {
    if (img.coef) return img.coef;
    const w = img.w, h = img.h, c = new Float32Array(img.data);
    for (let y = 0; y < h; y++) prefilterLine(c, y * w, 1, w);
    for (let x = 0; x < w; x++) prefilterLine(c, x, w, h);
    Object.defineProperty(img, 'coef', { value: c, enumerable: false, writable: true });
    return c;
  }
  function sampleSpline(img, x, y) {
    const c = img.coef || splineCoefficients(img), w = img.w, h = img.h;
    const xi = Math.floor(x), yi = Math.floor(y);
    if (xi < 1 || yi < 1 || xi > w - 3 || yi > h - 3) return sampleBilinear(img, x, y);
    const t = x - xi, u = y - yi;
    const t2 = t * t, t3 = t2 * t, u2 = u * u, u3 = u2 * u;
    const wx0 = (1 - t) * (1 - t) * (1 - t) / 6, wx1 = (4 - 6 * t2 + 3 * t3) / 6, wx2 = (1 + 3 * t + 3 * t2 - 3 * t3) / 6, wx3 = t3 / 6;
    const wy0 = (1 - u) * (1 - u) * (1 - u) / 6, wy1 = (4 - 6 * u2 + 3 * u3) / 6, wy2 = (1 + 3 * u + 3 * u2 - 3 * u3) / 6, wy3 = u3 / 6;
    let b = (yi - 1) * w + xi - 1, s = 0;
    s += wy0 * (wx0 * c[b] + wx1 * c[b + 1] + wx2 * c[b + 2] + wx3 * c[b + 3]); b += w;
    s += wy1 * (wx0 * c[b] + wx1 * c[b + 1] + wx2 * c[b + 2] + wx3 * c[b + 3]); b += w;
    s += wy2 * (wx0 * c[b] + wx1 * c[b + 1] + wx2 * c[b + 2] + wx3 * c[b + 3]); b += w;
    s += wy3 * (wx0 * c[b] + wx1 * c[b + 1] + wx2 * c[b + 2] + wx3 * c[b + 3]);
    return s;
  }

  /** Robust image-noise sigma (grey levels): MAD of the Immerkaer Laplacian. */
  function estimateNoise(img, region) {
    const w = img.w, d = img.data;
    const x0 = region ? Math.max(1, region.x0 | 0) : 1;
    const y0 = region ? Math.max(1, region.y0 | 0) : 1;
    const x1 = region ? Math.min(img.w - 2, region.x1 | 0) : img.w - 2;
    const y1 = region ? Math.min(img.h - 2, region.y1 | 0) : img.h - 2;
    const n = (x1 - x0 + 1) * (y1 - y0 + 1);
    const stride = Math.max(1, Math.floor(Math.sqrt(n / 60000)));
    const vals = [];
    for (let y = y0; y <= y1; y += stride) {
      for (let x = x0; x <= x1; x += stride) {
        const i = y * w + x;
        const v = d[i - w - 1] - 2 * d[i - w] + d[i - w + 1]
          - 2 * d[i - 1] + 4 * d[i] - 2 * d[i + 1]
          + d[i + w - 1] - 2 * d[i + w] + d[i + w + 1];
        vals.push(Math.abs(v));
      }
    }
    vals.sort(function (a, b) { return a - b; });
    const med = vals[vals.length >> 1] || 0;
    return Math.max(0.3, 1.4826 * med / 6);
  }

  // ------------------------------------------------------------ linear algebra
  /** Solve symmetric positive (semi)definite system with ridge fallback. */
  function solveSym(A, b) {
    const n = b.length;
    const M = A.map(function (r) { return r.slice(); });
    const x = b.slice();
    // Gaussian elimination with partial pivoting
    for (let k = 0; k < n; k++) {
      let p = k, best = Math.abs(M[k][k]);
      for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > best) { best = Math.abs(M[i][k]); p = i; }
      if (best < 1e-300) return null;
      if (p !== k) { const t = M[k]; M[k] = M[p]; M[p] = t; const u = x[k]; x[k] = x[p]; x[p] = u; }
      for (let i = k + 1; i < n; i++) {
        const f = M[i][k] / M[k][k];
        if (f === 0) continue;
        for (let j = k; j < n; j++) M[i][j] -= f * M[k][j];
        x[i] -= f * x[k];
      }
    }
    for (let k = n - 1; k >= 0; k--) {
      let s = x[k];
      for (let j = k + 1; j < n; j++) s -= M[k][j] * x[j];
      x[k] = s / M[k][k];
    }
    return x;
  }

  function invert(A) {
    const n = A.length, inv = [];
    for (let j = 0; j < n; j++) {
      const e = new Array(n).fill(0); e[j] = 1;
      const col = solveSym(A, e);
      if (!col) return null;
      inv.push(col);
    }
    // inv currently holds columns; transpose to rows
    const out = [];
    for (let i = 0; i < n; i++) { out.push([]); for (let j = 0; j < n; j++) out[i].push(inv[j][i]); }
    return out;
  }

  /** Weighted least squares: rows of J, residual target y, weights w. */
  function wls(J, y, w, ridge) {
    const p = J[0].length, N = new Array(p), g = new Array(p).fill(0);
    for (let i = 0; i < p; i++) N[i] = new Array(p).fill(0);
    for (let r = 0; r < J.length; r++) {
      const wr = w[r]; if (!(wr > 0)) continue;
      const row = J[r];
      for (let i = 0; i < p; i++) {
        const a = wr * row[i];
        g[i] += a * y[r];
        for (let j = i; j < p; j++) N[i][j] += a * row[j];
      }
    }
    for (let i = 0; i < p; i++) for (let j = 0; j < i; j++) N[i][j] = N[j][i];
    if (ridge) for (let i = 0; i < p; i++) N[i][i] += ridge * (N[i][i] + 1e-12);
    return { x: solveSym(N, g), N: N };
  }

  // ------------------------------------------------------------------ edges
  function edgeFrame(e) {
    const dx = e.x2 - e.x1, dy = e.y2 - e.y1, L = Math.hypot(dx, dy) || 1;
    const tx = dx / L, ty = dy / L;
    return { L: L, tx: tx, ty: ty, nx: -ty, ny: tx };
  }

  function gaussPeak(gm, g0, gp) {
    if (gm > 0 && g0 > 0 && gp > 0) {
      const lm = Math.log(gm), l0 = Math.log(g0), lp = Math.log(gp);
      const den = lm - 2 * l0 + lp;
      if (den < 0) { const d = 0.5 * (lm - lp) / den; if (Math.abs(d) <= 1) return d; }
    }
    const den = gm - 2 * g0 + gp;
    if (den < 0) { const d = 0.5 * (gm - gp) / den; if (Math.abs(d) <= 1) return d; }
    return 0;
  }

  /**
   * Snap a roughly-drawn segment onto the strongest straight edge nearby.
   * Returns a new edge (same endpoints projected onto the fitted line) plus
   * diagnostics: contrast, straightness residual (px) and point count.
   */
  function snapEdge(img, e, searchHalf) {
    const S = searchHalf || 10;
    const f = edgeFrame(e);
    const pts = [];
    const step = Math.max(1, f.L / 400);
    let signSum = 0;
    for (let s = 2; s < f.L - 2; s += step) {
      const px = e.x1 + f.tx * s, py = e.y1 + f.ty * s;
      const g = new Float64Array(2 * S + 1);
      for (let k = -S; k <= S; k++) {
        const a = sampleBicubic(img, px + (k + 0.5) * f.nx, py + (k + 0.5) * f.ny);
        const b = sampleBicubic(img, px + (k - 0.5) * f.nx, py + (k - 0.5) * f.ny);
        g[k + S] = a - b;
      }
      let bi = -1, bv = 0;
      for (let k = 1; k < 2 * S; k++) { const v = Math.abs(g[k]); if (v > bv) { bv = v; bi = k; } }
      if (bi < 1) continue;
      const sub = gaussPeak(Math.abs(g[bi - 1]), bv, Math.abs(g[bi + 1]));
      const off = bi - S + sub;
      signSum += g[bi] > 0 ? 1 : -1;
      pts.push({ x: px + off * f.nx, y: py + off * f.ny, w: bv, sign: g[bi] > 0 ? 1 : -1 });
    }
    if (pts.length < 4) return null;
    const pol = signSum >= 0 ? 1 : -1;
    let use = pts.filter(function (p) { return p.sign === pol; });
    if (use.length < 4) use = pts;
    let line = null;
    for (let it = 0; it < 5; it++) {
      line = tlsLine(use);
      const res = use.map(function (p) { return Math.abs((p.x - line.cx) * line.nx + (p.y - line.cy) * line.ny); });
      const sorted = res.slice().sort(function (a, b) { return a - b; });
      const mad = Math.max(0.05, 1.4826 * sorted[sorted.length >> 1]);
      use.forEach(function (p, i) { const u = res[i] / (4.685 * mad); p.rw = u < 1 ? (1 - u * u) * (1 - u * u) : 0; });
    }
    function proj(x, y) {
      const t = (x - line.cx) * line.tx + (y - line.cy) * line.ty;
      return { x: line.cx + t * line.tx, y: line.cy + t * line.ty };
    }
    const a = proj(e.x1, e.y1), b = proj(e.x2, e.y2);
    let ss = 0, sw = 0, contrast = 0;
    use.forEach(function (p) {
      const r = (p.x - line.cx) * line.nx + (p.y - line.cy) * line.ny;
      ss += (p.rw || 0) * r * r; sw += (p.rw || 0); contrast += p.w;
    });
    return {
      x1: a.x, y1: a.y, x2: b.x, y2: b.y,
      polarity: pol,
      contrast: contrast / use.length,
      straightness: Math.sqrt(ss / Math.max(sw, 1e-9)),
      inliers: use.filter(function (p) { return (p.rw || 0) > 0.1; }).length,
      points: use.length
    };
  }

  function tlsLine(pts) {
    let sw = 0, sx = 0, sy = 0;
    pts.forEach(function (p) { const w = (p.rw == null ? 1 : p.rw) * p.w; sw += w; sx += w * p.x; sy += w * p.y; });
    const cx = sx / sw, cy = sy / sw;
    let sxx = 0, sxy = 0, syy = 0;
    pts.forEach(function (p) {
      const w = (p.rw == null ? 1 : p.rw) * p.w, dx = p.x - cx, dy = p.y - cy;
      sxx += w * dx * dx; sxy += w * dx * dy; syy += w * dy * dy;
    });
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const tx = Math.cos(th), ty = Math.sin(th);
    return { cx: cx, cy: cy, tx: tx, ty: ty, nx: -ty, ny: tx };
  }

  // --------------------------------------------------------------- the model
  const P_NAMES = ['tx', 'ty', 'sc', 'rot', 'Dx', 'Dy', 'om'];
  const NP = 7;

  /**
   * Build the measurement model from the baseline image.
   * edges: [{x1,y1,x2,y2, group:'target'|'reference'}]
   */
  function buildModel(img0, edges, opts) {
    opts = opts || {};
    INTERP = opts.interp === 'keys' ? sampleBicubic : sampleSpline;
    const H = opts.half || 6;               // half-length of a profile (px)
    const T = opts.band == null ? 3 : opts.band;   // tangential half-width of each strip (px)
    const spacing = opts.spacing || (2 * T + 1);   // strip spacing along the edge (px): non-overlapping
    const margin = opts.margin == null ? 3 : opts.margin;
    const noise = opts.noise || estimateNoise(img0);
    const profiles = [];
    edges.forEach(function (e, ei) {
      const f = edgeFrame(e);
      const n = Math.floor((f.L - 2 * margin) / spacing);
      const list = [];
      for (let m = 0; m < n; m++) {
        const s = margin + (m + 0.5) * spacing;
        const x = e.x1 + f.tx * s, y = e.y1 + f.ty * s;
        const pr = { x: x, y: y, nx: f.nx, ny: f.ny, tx: f.tx, ty: f.ty, T: T };
        const f0 = new Float64Array(2 * H + 1);
        let energy = 0;
        for (let k = -H; k <= H; k++) f0[k + H] = STRIP(img0, pr, k);
        for (let k = -H; k <= H; k++) {
          const g = STRIP(img0, pr, k + 0.5) - STRIP(img0, pr, k - 0.5);
          energy += g * g;
        }
        list.push({ x: x, y: y, nx: f.nx, ny: f.ny, tx: f.tx, ty: f.ty, T: T, f0: f0, energy: energy, edge: ei, order: m,
          target: e.group === 'target' ? 1 : 0 });
      }
      if (!list.length) return;
      const en = list.map(function (p) { return p.energy; }).sort(function (a, b) { return a - b; });
      const med = en[en.length >> 1];
      list.forEach(function (p) { if (p.energy > 0.15 * med && p.energy > 25 / (2 * T + 1)) profiles.push(p); });
    });
    let ctx = 0, cty = 0, nt = 0, nr = 0;
    profiles.forEach(function (p) { if (p.target) { ctx += p.x; cty += p.y; nt++; } else nr++; });
    ctx /= Math.max(nt, 1); cty /= Math.max(nt, 1);
    // CRLB-type per-profile precision; sqrt(2): the shift is estimated from TWO
    // equally noisy images (baseline and current).
    profiles.forEach(function (p) { p.sigma0 = Math.SQRT2 * noise / Math.sqrt(2 * T + 1) / Math.sqrt(p.energy); });
    const model = {
      w: img0.w, h: img0.h, cx: img0.w / 2, cy: img0.h / 2,
      L: Math.hypot(img0.w, img0.h) / 2, ctx: ctx, cty: cty,
      half: H, spacing: spacing, band: T, noise: noise, edges: edges.map(function (e) { return Object.assign({}, e); }),
      profiles: profiles, nTarget: nt, nRef: nr, interp: opts.interp === 'keys' ? 'keys' : 'spline'
    };
    // baseline image kept (non-enumerable, never serialised) for symmetric registration
    Object.defineProperty(model, 'img0', { value: img0, enumerable: false, writable: true });
    model.edop = computeEDOP(model);
    return model;
  }

  /** Exact normal displacement predicted for profile p under parameters th. */
  function predict(model, p, th) {
    let qx = p.x, qy = p.y, phi = 0;
    if (p.target) {
      const c = Math.cos(th[6]), s = Math.sin(th[6]);
      const dx = qx - model.ctx, dy = qy - model.cty;
      qx = model.ctx + c * dx - s * dy + th[4];
      qy = model.cty + s * dx + c * dy + th[5];
      phi += th[6];
    }
    // camera similarity, linear parameterisation (exact): a = 1+sc, b = rot  (sc, rot scaled by L)
    const a = 1 + th[2] / model.L, b = th[3] / model.L;
    const ux = a * (qx - model.cx) - b * (qy - model.cy) + model.cx + th[0];
    const uy = b * (qx - model.cx) + a * (qy - model.cy) + model.cy + th[1];
    phi += Math.atan2(b, a);
    const c = Math.cos(phi), s = Math.sin(phi);
    const nx = c * p.nx - s * p.ny, ny = s * p.nx + c * p.ny;
    return (nx * (ux - p.x) + ny * (uy - p.y)) / (nx * p.nx + ny * p.ny);
  }

  /** Analytic Jacobian at the identity (used for EDOP and as a GN seed). */
  function jacobianRowLinear(model, p) {
    const nx = p.nx, ny = p.ny, rx = p.x - model.cx, ry = p.y - model.cy, L = model.L;
    const t = p.target;
    return [nx, ny, (nx * rx + ny * ry) / L, (-nx * ry + ny * rx) / L,
      t * nx, t * ny, t * (-nx * (p.y - model.cty) + ny * (p.x - model.ctx))];
  }

  /**
   * Edge Dilution of Precision. Predicted 1-sigma of every parameter from
   * geometry and image noise alone (no monitoring data needed).
   */
  let INTERP = sampleSpline;
  function SAMPLE(img, x, y) { return INTERP(img, x, y); }
  /**
   * Tangential strip sampling: the intensity profile across a straight edge is
   * invariant along the edge, so averaging 2T+1 samples along the tangent keeps
   * all edge information while dividing per-sample noise by sqrt(2T+1). Since
   * the noise-induced bias of the non-linear shift estimator is O(sigma^2), it
   * shrinks by a factor (2T+1) while the variance of the fused estimate is
   * unchanged (strips do not overlap).
   */
  function STRIP(img, p, s) {
    const T = p.T || 0;
    const bx = p.x + s * p.nx, by = p.y + s * p.ny;
    if (!T) return INTERP(img, bx, by);
    let acc = 0;
    for (let t = -T; t <= T; t++) acc += INTERP(img, bx + t * p.tx, by + t * p.ty);
    return acc / (2 * T + 1);
  }

  function computeEDOP(model) {
    const prof = model.profiles;
    const out = { ok: false, sigma: null, dop: null, cond: Infinity, warnings: [] };
    if (model.nTarget < 2) out.warnings.push('Mark at least one target edge on the building top.');
    if (model.nRef < 2) out.warnings.push('Mark at least one reference edge on a structure that does not move.');
    if (prof.length < NP) return out;
    const J = [], w = [], wu = [];
    prof.forEach(function (p) { J.push(jacobianRowLinear(model, p)); w.push(1 / (p.sigma0 * p.sigma0 + 1e-6)); wu.push(1); });
    const N = wls(J, new Array(J.length).fill(0), w).N;
    const Nu = wls(J, new Array(J.length).fill(0), wu).N;
    const C = invert(N), Cu = invert(Nu);
    // condition number by power iteration on N and N^-1
    function maxEig(M) {
      let v = new Array(M.length).fill(1), lam = 0;
      for (let it = 0; it < 60; it++) {
        const u = M.map(function (r) { return r.reduce(function (s, a, j) { return s + a * v[j]; }, 0); });
        lam = Math.hypot.apply(null, u); if (!(lam > 0)) return 0;
        v = u.map(function (a) { return a / lam; });
      }
      return lam;
    }
    if (C && Cu) {
      // normalise columns so rotation/scale are comparable (already in px at L)
      out.cond = maxEig(Nu) * maxEig(Cu);
      out.sigma = {}; out.dop = {};
      P_NAMES.forEach(function (n, i) { out.sigma[n] = Math.sqrt(Math.max(C[i][i], 0)); out.dop[n] = Math.sqrt(Math.max(Cu[i][i], 0)); });
      out.sigmaD = Math.sqrt(out.sigma.Dx * out.sigma.Dx + out.sigma.Dy * out.sigma.Dy);
      out.ok = isFinite(out.cond) && out.cond < 1e7 && model.nTarget >= 2 && model.nRef >= 2;
      if (out.cond >= 1e7) out.warnings.push('Geometry is degenerate: use edges with different directions (e.g. a vertical side and a roofline) in each group.');
    } else {
      out.warnings.push('Geometry is degenerate: use edges with different directions (e.g. a vertical side and a roofline) in each group.');
    }
    // directional checks
    ['target', 'reference'].forEach(function (g) {
      const set = prof.filter(function (p) { return (g === 'target') === !!p.target; });
      if (!set.length) return;
      let sxx = 0, syy = 0, sxy = 0;
      set.forEach(function (p) { sxx += p.nx * p.nx; syy += p.ny * p.ny; sxy += p.nx * p.ny; });
      const tr = sxx + syy, det = sxx * syy - sxy * sxy;
      const lmin = tr / 2 - Math.sqrt(Math.max(tr * tr / 4 - det, 0));
      if (lmin / set.length < 0.05) out.warnings.push('All ' + g + ' edges are nearly parallel. Add a ' + g + ' edge running in a different direction.');
    });
    return out;
  }

  // ----------------------------------------------------- per-profile matching
  function zncc(a, b, off, n) {
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let i = 0; i < n; i++) { const x = a[i], y = b[off + i]; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; }
    const va = saa - sa * sa / n, vb = sbb - sb * sb / n;
    if (va <= 1e-9 || vb <= 1e-9) return -1;
    return (sab - sa * sb / n) / Math.sqrt(va * vb);
  }

  /** Integer ZNCC search + parabolic refinement around predicted shift d0. */
  function coarseShift(img, p, H, d0, R) {
    const n = 2 * H + 1, m = 2 * (H + R) + 1;
    const line = new Float64Array(m);
    const base = Math.round(d0);
    for (let j = 0; j < m; j++) {
      const s = j - H - R + base;
      const T = p.T || 0; let acc = 0;
      for (let t = -T; t <= T; t++) acc += sampleBilinear(img, p.x + s * p.nx + t * p.tx, p.y + s * p.ny + t * p.ty);
      line[j] = acc / (2 * T + 1);
    }
    let best = -2, bk = 0;
    const sc = new Float64Array(2 * R + 1);
    for (let k = 0; k <= 2 * R; k++) { sc[k] = zncc(p.f0, line, k, n); if (sc[k] > best) { best = sc[k]; bk = k; } }
    let sub = 0;
    if (bk > 0 && bk < 2 * R) {
      const den = sc[bk - 1] - 2 * sc[bk] + sc[bk + 1];
      if (den < 0) sub = Math.max(-0.5, Math.min(0.5, 0.5 * (sc[bk - 1] - sc[bk + 1]) / den));
    }
    return { d: base + bk - R + sub, score: best };
  }

  /**
   * 1-D Gauss-Newton registration with gain & offset:
   *   I_k(p + (s+d) n) = a f0(s) + b
   */
  function refineShift(img, p, H, dInit, img0) {
    if (img0) return refineShiftSym(img, img0, p, H, dInit);
    let d = dInit, a = 1, b = 0, ok = true, it = 0;
    const n = 2 * H + 1;
    let JtJ, rss = 0;
    for (it = 0; it < 12; it++) {
      let h00 = 0, h01 = 0, h02 = 0, h11 = 0, h12 = 0, h22 = 0, g0 = 0, g1 = 0, g2 = 0;
      rss = 0;
      for (let k = -H; k <= H; k++) {
        const s = k + d;
        const v = STRIP(img, p, s);
        const gp = STRIP(img, p, s + 0.5) - STRIP(img, p, s - 0.5);
        const f = p.f0[k + H];
        const r = v - a * f - b;
        const j0 = gp, j1 = -f, j2 = -1;
        h00 += j0 * j0; h01 += j0 * j1; h02 += j0 * j2; h11 += j1 * j1; h12 += j1 * j2; h22 += j2 * j2;
        g0 += j0 * r; g1 += j1 * r; g2 += j2 * r;
        rss += r * r;
      }
      JtJ = [[h00, h01, h02], [h01, h11, h12], [h02, h12, h22]];
      const delta = solveSym(JtJ, [-g0, -g1, -g2]);
      if (!delta) { ok = false; break; }
      d += delta[0]; a += delta[1]; b += delta[2];
      if (Math.abs(d - dInit) > 3 || a < 0.2 || a > 5) { ok = false; break; }
      if (Math.abs(delta[0]) < 2e-5) break;
    }
    if (!ok || !JtJ) return { d: d, sigma: Infinity, ok: false };
    const Ci = invert(JtJ);
    const s2 = rss / Math.max(n - 3, 1);
    const varD = Ci ? Math.max(Ci[0][0] * s2, 0) : Infinity;
    return { d: d, sigma: Math.sqrt(varD), ok: isFinite(varD), gain: a, offset: b };
  }

  /**
   * Symmetric (half-shift) 1-D registration:
   *   I_k(p + (s + d/2) n) = a I_0(p + (s - d/2) n) + b
   * Both images are interpolated at mirrored sub-pixel offsets, so the
   * interpolation kernel smooths them identically and the phase-dependent
   * interpolation bias ("pixel locking") cancels to first order. This matters
   * for building edges, which are nearly axis-aligned: all profiles on such an
   * edge share one sub-pixel phase, so the bias would not average out.
   */
  function refineShiftSym(img, img0, p, H, dInit) {
    let d = dInit, a = 1, b = 0, ok = true;
    const n = 2 * H + 1;
    let JtJ = null, rss = 0;
    const nx = p.nx, ny = p.ny;
    // integer part of the motion moves only the current-frame window; the
    // fractional remainder is split symmetrically, so both windows stay centred
    // on the edge however large the displacement is.
    const base = Math.round(dInit);
    for (let it = 0; it < 12; it++) {
      let h00 = 0, h01 = 0, h02 = 0, h11 = 0, h12 = 0, h22 = 0, g0 = 0, g1 = 0, g2 = 0;
      rss = 0;
      const hd = 0.5 * (d - base);
      for (let k = -H; k <= H; k++) {
        const s1 = k + base + hd, s0 = k - hd;
        const v = STRIP(img, p, s1);
        const g1k = STRIP(img, p, s1 + 0.5) - STRIP(img, p, s1 - 0.5);
        const f = STRIP(img0, p, s0);
        const g0k = STRIP(img0, p, s0 + 0.5) - STRIP(img0, p, s0 - 0.5);
        const r = v - a * f - b;
        const j0 = 0.5 * (g1k + a * g0k), j1 = -f, j2 = -1;
        h00 += j0 * j0; h01 += j0 * j1; h02 += j0 * j2; h11 += j1 * j1; h12 += j1 * j2; h22 += j2 * j2;
        g0 += j0 * r; g1 += j1 * r; g2 += j2 * r;
        rss += r * r;
      }
      JtJ = [[h00, h01, h02], [h01, h11, h12], [h02, h12, h22]];
      const delta = solveSym(JtJ, [-g0, -g1, -g2]);
      if (!delta) { ok = false; break; }
      d += delta[0]; a += delta[1]; b += delta[2];
      if (Math.abs(d - dInit) > 3 || a < 0.2 || a > 5) { ok = false; break; }
      if (Math.abs(delta[0]) < 2e-5) break;
    }
    if (!ok || !JtJ) return { d: d, sigma: Infinity, ok: false };
    const Ci = invert(JtJ);
    // residual contains noise of both images; per-image noise is rss/(2 dof),
    // and the shift variance from JtJ already reflects both gradients.
    const s2 = rss / Math.max(n - 3, 1);
    const varD = Ci ? Math.max(Ci[0][0] * s2, 0) : Infinity;
    return { d: d, sigma: Math.sqrt(varD), ok: isFinite(varD), gain: a, offset: b };
  }

  // ------------------------------------------------------- joint model fitting
  const PRIOR_SIGMA = [30, 30, 30, 30, 30, 30, 0.05];
  function wlsPrior(J, r, w, th, th0, sp) {
    const p = J[0].length, N = [], g = new Array(p).fill(0);
    for (let i = 0; i < p; i++) N.push(new Array(p).fill(0));
    for (let q = 0; q < J.length; q++) {
      const wq = w[q]; if (!(wq > 0)) continue;
      const row = J[q];
      for (let i = 0; i < p; i++) { const a = wq * row[i]; if (a === 0) continue; g[i] += a * r[q]; for (let j = i; j < p; j++) N[i][j] += a * row[j]; }
    }
    for (let i = 0; i < p; i++) for (let j = 0; j < i; j++) N[i][j] = N[j][i];
    for (let i = 0; i < p; i++) { const pw = 1 / (sp[i] * sp[i]); N[i][i] += pw; g[i] += pw * (th0[i] - th[i]); }
    return { x: solveSym(N, g), N: N };
  }
  function fitParams(model, idx, dm, w, th0, iters, robust, fixed) {
    const prof = model.profiles;
    let th = th0.slice();
    const eps = [1e-3, 1e-3, 1e-3, 1e-3, 1e-3, 1e-3, 1e-6];
    let weights = w.slice(), res = new Float64Array(idx.length);
    for (let outer = 0; outer < iters; outer++) {
      // Gauss-Newton step with numeric Jacobian of the exact model
      const J = [], r = [];
      for (let q = 0; q < idx.length; q++) {
        const p = prof[idx[q]];
        const f0 = predict(model, p, th);
        const row = new Array(NP);
        for (let k = 0; k < NP; k++) {
          if ((!p.target && k >= 4) || (fixed && fixed[k])) { row[k] = 0; continue; }
          const tp = th.slice(); tp[k] += eps[k];
          row[k] = (predict(model, p, tp) - f0) / eps[k];
        }
        J.push(row); r.push(dm[q] - f0);
      }
      // weak Tikhonov prior toward th0: keeps unobservable directions (e.g. a
      // group that lost all edges of one orientation) from running away.
      const sol = wlsPrior(J, r, weights, th, th0, fixed ? PRIOR_SIGMA.map(function (v, i) { return fixed[i] ? 1e-9 : v; }) : PRIOR_SIGMA);
      if (!sol.x) break;
      for (let k = 0; k < NP; k++) th[k] += sol.x[k];
      // residuals at the new estimate and robust reweighting
      for (let q = 0; q < idx.length; q++) res[q] = dm[q] - predict(model, prof[idx[q]], th);
      if (robust) {
        const z = [];
        for (let q = 0; q < idx.length; q++) z.push(Math.abs(res[q]) * Math.sqrt(w[q]));
        const zs = z.slice().sort(function (a, b) { return a - b; });
        // z is already normalised by the predicted sigma, so the robust scale is
        // floored at 1: a near-perfect subset must not turn all others into outliers.
        const scale = Math.max(robust === 'tukey' ? 0.5 : 1, 1.4826 * zs[zs.length >> 1]);
        for (let q = 0; q < idx.length; q++) {
          const u = z[q] / scale;
          let rw;
          if (robust === 'tukey') { const v = u / 4.685; rw = v < 1 ? (1 - v * v) * (1 - v * v) : 0; }
          else rw = u <= 2.0 ? 1 : 2.0 / u;     // Huber
          if (u > 6) rw = 0;                     // hard outlier cut
          weights[q] = w[q] * rw;
        }
      }
      let mx = 0; for (let k = 0; k < NP; k++) mx = Math.max(mx, Math.abs(sol.x[k]));
      if (mx < 1e-7 && outer > 1) break;
    }
    return { th: th, weights: weights, res: res };
  }

  /** Effective-sample-size inflation from along-edge residual autocorrelation. */
  function correlationInflation(model, idx, res, weights) {
    const byEdge = {};
    for (let q = 0; q < idx.length; q++) {
      if (!(weights[q] > 0)) continue;
      const p = model.profiles[idx[q]];
      (byEdge[p.edge] = byEdge[p.edge] || []).push({ o: p.order, r: res[q] * Math.sqrt(weights[q]) });
    }
    let nTot = 0, nEff = 0;
    Object.keys(byEdge).forEach(function (k) {
      const a = byEdge[k].sort(function (u, v) { return u.o - v.o; }).map(function (u) { return u.r; });
      const n = a.length; if (n < 8) { nTot += n; nEff += n; return; }
      let mean = 0; a.forEach(function (v) { mean += v; }); mean /= n;
      let c0 = 0; a.forEach(function (v) { c0 += (v - mean) * (v - mean); });
      let tau = 1;
      const K = Math.min(40, n >> 2);
      for (let lag = 1; lag <= K; lag++) {
        let c = 0; for (let i = 0; i + lag < n; i++) c += (a[i] - mean) * (a[i + lag] - mean);
        const rho = c / c0;
        if (rho < 0.02) break;
        tau += 2 * rho * (1 - lag / n);
      }
      nTot += n; nEff += n / tau;
    });
    return nEff > 0 ? Math.max(1, nTot / nEff) : 1;
  }

  /**
   * Process one frame. Returns structural motion (Dx, Dy, om) of the target,
   * camera similarity, full covariance and quality diagnostics.
   */
  function processFrame(model, img, opts) {
    opts = opts || {};
    const R0 = opts.searchRadius || 12;
    const prior = (opts.prior || [0, 0, 0, 0, 0, 0, 0]).slice();
    let best = processFrameOnce(model, img, Object.assign({}, opts, { prior: prior, searchRadius: R0 }));
    // Re-acquisition: a large or sudden camera move leaves many profiles outside
    // the search window. Retry with a wide search, seeded from the previous pose
    // and from the identity, and keep the most self-consistent solution.
    if (opts.reacquire !== false && (!best.ok || best.inlierFrac < 0.8)) {
      const Rw = Math.max(40, 3 * R0);
      [prior, [0, 0, 0, 0, 0, 0, 0]].forEach(function (pr) {
        const r = processFrameOnce(model, img, Object.assign({}, opts, { prior: pr, searchRadius: Rw }));
        if (r.ok && (!best.ok || r.inlierFrac > best.inlierFrac + 0.02)) best = r;
      });
      best.reacquired = true;
    }
    // Quality gate: if most profiles disagree with the fitted motion, the frame is
    // unreliable (occlusion, fog, rain on the lens, re-aimed camera): reject it
    // rather than report a false movement.
    const minInl = opts.minInlierFrac == null ? 0.6 : opts.minInlierFrac;
    if (best.ok && best.inlierFrac < minInl) {
      return { ok: false, reason: 'Only ' + Math.round(100 * best.inlierFrac) + '% of edge profiles agree (occlusion, haze or camera re-aimed).', partial: best };
    }
    return best;
  }

  function processFrameOnce(model, img, opts) {
    const prof = model.profiles, H = model.half;
    INTERP = model.interp === 'keys' ? sampleBicubic : sampleSpline;
    const R = opts.searchRadius || 12;
    const prev = (opts.prior || [0, 0, 0, 0, 0, 0, 0]).slice();
    const floor2 = Math.pow(opts.sigmaFloor || 0.01, 2);
    // camera model: 'similarity' (default, 4 DoF) or 'translation' (2 DoF, ablation)
    const fixed = opts.camera === 'translation' ? [0, 0, 1, 1, 0, 0, 0] : null;
    if (fixed) { prev[2] = 0; prev[3] = 0; }

    // 1) coarse: integer ZNCC search around the prior prediction
    const idxC = [], dC = [], wC = [];
    for (let i = 0; i < prof.length; i++) {
      const c = coarseShift(img, prof[i], H, predict(model, prof[i], prev), R);
      if (c.score > 0.6) { idxC.push(i); dC.push(c.d); wC.push(1); }
    }
    if (idxC.length < 2 * NP) return { ok: false, reason: 'Edges not found (occlusion, fog or large camera move).' };
    const coarse = fitParams(model, idxC, dC, wC, prev, 6, 'tukey', fixed);

    // 2) fine: 1-D Gauss-Newton per profile, seeded by the coarse joint model
    const idx = [], dm = [], w = [], sig = [];
    for (let i = 0; i < prof.length; i++) {
      const r = refineShift(img, prof[i], H, predict(model, prof[i], coarse.th), opts.symmetric === false ? null : model.img0);
      if (!r.ok || !isFinite(r.sigma)) continue;
      idx.push(i); dm.push(r.d); sig.push(r.sigma);
      w.push(1 / (r.sigma * r.sigma + floor2));
    }
    let nt = 0, nr = 0;
    idx.forEach(function (i) { if (prof[i].target) nt++; else nr++; });
    if (nt < 4 || nr < 4) return { ok: false, reason: 'Too few valid profiles on target or reference edges.' };

    // 3) joint robust fit
    const fin = fitParams(model, idx, dm, w, coarse.th, 8, 'huber', fixed);

    // 4) covariance
    const J = [];
    for (let q = 0; q < idx.length; q++) {
      const p = prof[idx[q]], f0 = predict(model, p, fin.th), row = new Array(NP);
      for (let k = 0; k < NP; k++) {
        if ((!p.target && k >= 4) || (fixed && fixed[k])) { row[k] = 0; continue; }
        const e = k === 6 ? 1e-6 : 1e-3, tp = fin.th.slice(); tp[k] += e;
        row[k] = (predict(model, p, tp) - f0) / e;
      }
      J.push(row);
    }
    const Nm = wls(J, new Array(J.length).fill(0), fin.weights, 0).N;
    if (fixed) for (let k = 0; k < NP; k++) if (fixed[k]) { for (let j = 0; j < NP; j++) { Nm[k][j] = 0; Nm[j][k] = 0; } Nm[k][k] = 1e18; }
    const C = invert(Nm);
    let chi2 = 0, used = 0, sumW = 0;
    for (let q = 0; q < idx.length; q++) if (fin.weights[q] > 0) { chi2 += fin.weights[q] * fin.res[q] * fin.res[q]; used++; sumW += 1; }
    const vf = Math.max(1, chi2 / Math.max(used - NP, 1));
    const kappa = correlationInflation(model, idx, fin.res, fin.weights);
    const scale = vf * kappa;
    const cov = C ? C.map(function (r) { return r.map(function (v) { return v * scale; }); }) : null;
    const th = fin.th;
    const sd = cov ? cov.map(function (r, i) { return Math.sqrt(Math.max(r[i], 0)); }) : new Array(NP).fill(NaN);
    let rms = 0, nIn = 0;
    for (let q = 0; q < idx.length; q++) if (fin.weights[q] > 0) { rms += fin.res[q] * fin.res[q]; nIn++; }
    rms = Math.sqrt(rms / Math.max(nIn, 1));
    return {
      ok: true,
      Dx: th[4], Dy: th[5], om: th[6],
      sDx: sd[4], sDy: sd[5], sOm: sd[6], covD: cov ? [[cov[4][4], cov[4][5]], [cov[5][4], cov[5][5]]] : null,
      cam: { tx: th[0], ty: th[1], scale: th[2] / model.L, rot: Math.atan2(th[3] / model.L, 1 + th[2] / model.L) },
      theta: th, cov: cov,
      nProfiles: prof.length, nUsed: nIn, inlierFrac: nIn / prof.length,
      rms: rms, varianceFactor: vf, kappa: kappa
    };
  }

  /**
   * Combine a burst of frame results taken within seconds (one epoch).
   * Turbulence decorrelates between exposures, so the epoch estimate is the
   * mean, and its uncertainty is taken from the larger of the propagated
   * error and the empirical scatter of the burst (which captures shimmer).
   */
  function combineBurst(rs) {
    rs = rs.filter(function (r) { return r && r.ok; });
    if (!rs.length) return { ok: false, reason: 'No valid frame in burst.' };
    if (rs.length === 1) return rs[0];
    const K = rs.length, out = Object.assign({}, rs[0]);
    ['Dx', 'Dy', 'om'].forEach(function (k) { out[k] = rs.reduce(function (s, r) { return s + r[k]; }, 0) / K; });
    out.theta = rs[0].theta.map(function (_, i) { return rs.reduce(function (s, r) { return s + r.theta[i]; }, 0) / K; });
    [['Dx', 'sDx'], ['Dy', 'sDy']].forEach(function (pair) {
      const k = pair[0], sk = pair[1], m = out[k];
      const emp = Math.sqrt(rs.reduce(function (s, r) { return s + (r[k] - m) * (r[k] - m); }, 0) / (K - 1) / K);
      const prop = Math.sqrt(rs.reduce(function (s, r) { return s + r[sk] * r[sk]; }, 0)) / K;
      out[sk] = Math.max(emp, prop);
    });
    out.burst = K;
    return out;
  }

  /** Convenience: run a whole sequence (array of images, first = baseline). */
  function processSequence(model, images, opts) {
    const out = [];
    let prior = [0, 0, 0, 0, 0, 0, 0];
    images.forEach(function (img) {
      const r = processFrame(model, img, Object.assign({}, opts, { prior: prior }));
      if (r.ok) prior = r.theta.slice();
      out.push(r);
    });
    return out;
  }

  // ------------------------------------------------------- temporal analysis
  /**
   * Decompose a displacement time series.
   * pts: [{t: ms, y: value, s: 1-sigma, temp?: degC}]
   * Model: y = c0 + rate*t + sum_h (a_h cos + b_h sin)(2 pi h t / 1 day)
   *          [+ gamma*temp] [+ step*H(t >= t_s)] + e,  e ~ N(0, s_i^2 + s_j^2)
   * s_j (frame jitter: turbulence, refraction, unmodelled camera effects) is
   * estimated by maximum likelihood; step detection is an uncertainty-aware
   * scan with a multiple-testing-corrected threshold.
   */
  function analyzeSeries(pts, opts) {
    opts = opts || {};
    const good = pts.filter(function (p) { return isFinite(p.y) && isFinite(p.s); });
    const n = good.length;
    if (n < 5) return { ok: false, reason: 'Need at least 5 valid measurements.' };
    const t0 = good[0].t;
    const td = good.map(function (p) { return (p.t - t0) / 86400000; });
    const span = td[n - 1] - td[0];
    const useHarm = opts.harmonics != null ? opts.harmonics : (span >= 1 && n >= 16 ? (n >= 36 ? 2 : 1) : 0);
    const useTemp = good.every(function (p) { return isFinite(p.temp); }) && opts.temperature !== false && good.length && isFinite(good[0].temp);
    const useTrend = span > 0;

    function design(stepIdx) {
      return td.map(function (t, i) {
        const row = [1];
        if (useTrend) row.push(t);
        for (let h = 1; h <= useHarm; h++) { row.push(Math.cos(2 * Math.PI * h * t)); row.push(Math.sin(2 * Math.PI * h * t)); }
        if (useTemp) row.push(good[i].temp);
        if (stepIdx != null) row.push(i >= stepIdx ? 1 : 0);
        return row;
      });
    }
    const y = good.map(function (p) { return p.y; });

    function fit(X, sj) {
      const w = good.map(function (p) { return 1 / (p.s * p.s + sj * sj); });
      const r = wls(X, y, w);
      if (!r.x) return null;
      let chi2 = 0; const res = [];
      for (let i = 0; i < n; i++) {
        let f = 0; for (let k = 0; k < X[i].length; k++) f += X[i][k] * r.x[k];
        res.push(y[i] - f); chi2 += w[i] * res[i] * res[i];
      }
      return { beta: r.x, cov: invert(r.N), chi2: chi2, res: res, w: w };
    }
    function jitterFor(X) {
      const dof = Math.max(n - X[0].length, 1);
      let f = fit(X, 0);
      if (!f) return 0;
      if (f.chi2 <= dof) return 0;
      let lo = 0, hi = 1;
      while (fit(X, hi).chi2 > dof && hi < 1e6) hi *= 2;
      for (let it = 0; it < 50; it++) { const mid = (lo + hi) / 2; if (fit(X, mid).chi2 > dof) lo = mid; else hi = mid; }
      return hi;
    }

    const X0 = design(null);
    if (X0[0].length >= n) return { ok: false, reason: 'Not enough data for the model.' };
    const sj0 = jitterFor(X0);
    const base = fit(X0, sj0);

    // step scan with fixed noise model
    let step = null;
    if (opts.detectSteps !== false && n >= 10) {
      const m = Math.max(3, Math.floor(0.05 * n));
      let best = null;
      for (let k = m; k <= n - m; k++) {
        const f = fit(design(k), sj0);
        if (f && (!best || f.chi2 < best.chi2)) best = { k: k, chi2: f.chi2, f: f };
      }
      if (best) {
        const dchi = base.chi2 - best.chi2;
        const thr = opts.stepThreshold || (9 + 2 * Math.log(n));
        if (dchi > thr) {
          const X1 = design(best.k);
          const sj1 = jitterFor(X1);
          const f1 = fit(X1, sj1);
          const pk = X1[0].length - 1;
          step = { index: best.k, t: good[best.k].t, size: f1.beta[pk], sigma: Math.sqrt(f1.cov[pk][pk]), dchi2: dchi, threshold: thr };
        }
      }
    }
    const Xf = step ? design(step.index) : X0;
    const sj = step ? jitterFor(Xf) : sj0;
    const F = fit(Xf, sj);
    let k = 1;
    const out = { ok: true, n: n, spanDays: span, jitter: sj, step: step, t0: t0, harmonics: useHarm, temperature: useTemp };
    out.offset = F.beta[0];
    if (useTrend) { out.rate = F.beta[k]; out.rateSigma = Math.sqrt(F.cov[k][k]); k++; } else { out.rate = 0; out.rateSigma = NaN; }
    out.diurnal = [];
    for (let h = 1; h <= useHarm; h++) {
      const a = F.beta[k], b = F.beta[k + 1];
      const amp = Math.hypot(a, b);
      const sa = F.cov[k][k], sb = F.cov[k + 1][k + 1];
      const sAmp = amp > 0 ? Math.sqrt((a * a * sa + b * b * sb) / (amp * amp)) : Math.sqrt(sa);
      let peak = Math.atan2(b, a) / (2 * Math.PI * h); if (peak < 0) peak += 1 / h;
      out.diurnal.push({ h: h, amp: amp, sigma: sAmp, peakHour: peak * 24 });
      k += 2;
    }
    if (useTemp) { out.thermal = F.beta[k]; out.thermalSigma = Math.sqrt(F.cov[k][k]); k++; }
    out.fitted = good.map(function (p, i) { return { t: p.t, y: y[i] - F.res[i] }; });
    // trend-only curve (thermal / diurnal removed): what is "really" moving
    out.trendCurve = good.map(function (p, i) {
      let v = out.offset + (useTrend ? out.rate * td[i] : 0);
      if (step && i >= step.index) v += step.size;
      return { t: p.t, y: v };
    });
    out.residuals = F.res;
    out.reducedChi2 = F.chi2 / Math.max(n - Xf[0].length, 1);
    return out;
  }

  // ------------------------------------------------------------------ export
  return {
    makeImage: makeImage, rgbaToGray: rgbaToGray,
    sampleBilinear: sampleBilinear, sampleBicubic: sampleBicubic, sampleSpline: sampleSpline, splineCoefficients: splineCoefficients,
    estimateNoise: estimateNoise, snapEdge: snapEdge,
    buildModel: buildModel, computeEDOP: computeEDOP, predict: predict,
    processFrame: processFrame, combineBurst: combineBurst, processSequence: processSequence,
    analyzeSeries: analyzeSeries,
    _internals: { solveSym: solveSym, invert: invert, wls: wls, refineShift: refineShift, coarseShift: coarseShift, zncc: zncc }
  };
});
