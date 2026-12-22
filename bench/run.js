/*
 * Sway benchmark: reproduces every number in paper/paper.md.
 *   node bench/run.js            (full)
 *   node bench/run.js --quick    (fewer frames)
 * Writes results/bench.json and results/bench.md
 */
'use strict';
const fs = require('fs'), path = require('path');
const C = require('../js/sway-core.js'), S = require('../js/sway-synth.js');
const QUICK = process.argv.includes('--quick');
const OUT = path.join(__dirname, '..', 'results');
fs.mkdirSync(OUT, { recursive: true });

// ------------------------------------------------------------- baselines
/** ZNCC template tracking, integer search + parabolic sub-pixel (common practice). */
function nccTracker(img0, cx, cy, half) {
  const n = 2 * half + 1, T = new Float64Array(n * n);
  let m = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const v = img0.data[(cy - half + j) * img0.w + (cx - half + i)]; T[j * n + i] = v; m += v; }
  m /= n * n; let ss = 0; for (let k = 0; k < T.length; k++) { T[k] -= m; ss += T[k] * T[k]; }
  const tn = Math.sqrt(ss);
  let px = cx, py = cy;
  function score(img, x0, y0) {
    let s = 0, sum = 0, sq = 0;
    for (let j = 0; j < n; j++) { const row = (y0 - half + j) * img.w + (x0 - half); for (let i = 0; i < n; i++) { const v = img.data[row + i]; s += T[j * n + i] * v; sum += v; sq += v * v; } }
    const vn = Math.sqrt(Math.max(sq - sum * sum / (n * n), 1e-9));
    return s / (tn * vn);
  }
  return function track(img, R) {
    R = R || 12;
    let best = -2, bx = px, by = py; const grid = {};
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const x = Math.round(px) + dx, y = Math.round(py) + dy;
      const v = score(img, x, y); grid[dx + ',' + dy] = v;
      if (v > best) { best = v; bx = x; by = y; }
    }
    const sx = function (o) { return score(img, bx + o, by); }, sy = function (o) { return score(img, bx, by + o); };
    const c = best, l = sx(-1), r = sx(1), u = sy(-1), d = sy(1);
    const ox = (l - 2 * c + r) < 0 ? 0.5 * (l - r) / (l - 2 * c + r) : 0;
    const oy = (u - 2 * c + d) < 0 ? 0.5 * (u - d) / (u - 2 * c + d) : 0;
    px = bx + ox; py = by + oy;
    return { dx: px - cx, dy: py - cy };
  };
}

/** DIC-grade subset tracker: IC-GN style 2-D translation + gain/offset on B-splines. */
function dicTracker(img0, cx, cy, half) {
  const ncc = nccTracker(img0, cx, cy, half);
  return function track(img) {
    const c0 = ncc(img);
    let ux = c0.dx, uy = c0.dy, a = 1, b = 0;
    for (let it = 0; it < 20; it++) {
      const N = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], g = [0, 0, 0, 0];
      for (let j = -half; j <= half; j++) for (let i = -half; i <= half; i++) {
        const x = cx + i + ux, y = cy + j + uy;
        const v = C.sampleSpline(img, x, y);
        const gx = C.sampleSpline(img, x + 0.5, y) - C.sampleSpline(img, x - 0.5, y);
        const gy = C.sampleSpline(img, x, y + 0.5) - C.sampleSpline(img, x, y - 0.5);
        const f = img0.data[(cy + j) * img0.w + cx + i];
        const r = v - a * f - b, J = [gx, gy, -f, -1];
        for (let p = 0; p < 4; p++) { g[p] += J[p] * r; for (let q = 0; q < 4; q++) N[p][q] += J[p] * J[q]; }
      }
      const d = C._internals.solveSym(N, g.map(function (v) { return -v; }));
      if (!d) break;
      ux += d[0]; uy += d[1]; a += d[2]; b += d[3];
      if (Math.abs(d[0]) + Math.abs(d[1]) < 1e-5) break;
    }
    return { dx: ux, dy: uy };
  };
}

// ------------------------------------------------------------- helpers
function stats(a) {
  const n = a.length; if (!n) return {};
  const abs = a.map(Math.abs).sort(function (x, y) { return x - y; });
  const mean = a.reduce(function (s, v) { return s + v; }, 0) / n;
  return { n: n, rmse: Math.sqrt(a.reduce(function (s, v) { return s + v * v; }, 0) / n), mean: mean,
    p95: abs[Math.min(n - 1, Math.floor(0.95 * n))], max: abs[n - 1] };
}
const f4 = function (v) { return v == null || !isFinite(v) ? 'n/a' : v.toFixed(4); };
const f3 = function (v) { return v == null || !isFinite(v) ? 'n/a' : v.toFixed(3); };

function snapEdges(img, scene) {
  return scene.edges.map(function (e) { return Object.assign({}, e, C.snapEdge(img, e, 6)); });
}

/**
 * Run a scenario through all methods. Returns per-method error arrays (Dx, Dy)
 * plus JEND series and z-scores.
 */
function runScenario(opts, methods) {
  const sc = S.makeScenario(opts);
  const scene = sc.scene;
  const img0 = S.render(scene, sc.frames[0].state);
  const edges = snapEdges(img0, scene);
  const models = {};
  methods.forEach(function (m) {
    if (m.startsWith('JEND')) {
      const o = m === 'JEND-naive' ? { interp: 'keys', band: 0 } : {};
      models[m] = C.buildModel(img0, edges, o);
    }
  });
  const tc = scene.corners.target, rc = scene.corners.reference;
  const trackers = {};
  if (methods.includes('NCC-raw') || methods.includes('NCC-diff')) { trackers.nT = nccTracker(img0, tc.x, tc.y, 15); trackers.nR = nccTracker(img0, rc.x, rc.y, 15); }
  if (methods.includes('DIC-diff')) { trackers.dT = dicTracker(img0, tc.x, tc.y, 15); trackers.dR = dicTracker(img0, rc.x, rc.y, 15); }
  const out = {}; methods.forEach(function (m) { out[m] = { ex: [], ey: [], z: [], zx: [], series: [], fail: 0 }; });
  const prior = {};
  for (let i = 1; i < sc.frames.length; i++) {
    const fr = sc.frames[i];
    const img = S.render(scene, fr.state);
    const trC = S.truthAt(scene, fr.dTilt, tc.x, tc.y);
    let nT, nR, dT, dR;
    if (trackers.nT) { nT = trackers.nT(img); nR = trackers.nR(img); }
    if (trackers.dT) { dT = trackers.dT(img); dR = trackers.dR(img); }
    methods.forEach(function (m) {
      const o = out[m];
      if (m === 'NCC-raw') { o.ex.push(nT.dx - trC.dx); o.ey.push(nT.dy - trC.dy); }
      else if (m === 'NCC-diff') { o.ex.push(nT.dx - nR.dx - trC.dx); o.ey.push(nT.dy - nR.dy - trC.dy); }
      else if (m === 'DIC-diff') { o.ex.push(dT.dx - dR.dx - trC.dx); o.ey.push(dT.dy - dR.dy - trC.dy); }
      else {
        const md = models[m];
        const po = { prior: prior[m] };
        if (m === 'JEND-trans') po.camera = 'translation';
        if (m === 'JEND-nosym') po.symmetric = false;
        if (m === 'JEND-naive') po.symmetric = false;
        let r = C.processFrame(md, img, po);
        if (!r.ok) { o.fail++; return; }
        if (opts.burst > 1) {
          // burst averaging: K extra exposures with independent turbulence and noise
          const rs = [r];
          for (let b = 1; b < opts.burst; b++) {
            const st = Object.assign({}, fr.state, { seed: fr.state.seed * 31 + b, shimmer: fr.state.shimmer ? S.makeShimmerFor(fr.state.seed * 7 + b, fr.state.shimmer.amp, opts.k || 1) : null });
            const rb = C.processFrame(md, S.render(scene, st), po); if (rb.ok) rs.push(rb);
          }
          r = C.combineBurst(rs);
        }
        prior[m] = r.theta.slice();
        const tr = S.truthAt(scene, fr.dTilt, md.ctx, md.cty);
        o.ex.push(r.Dx - tr.dx); o.ey.push(r.Dy - tr.dy);
        o.zx.push((r.Dx - tr.dx) / r.sDx);
        o.series.push({ t: fr.t, y: r.Dx, s: r.sDx, truth: tr.dx });
      }
    });
  }
  const res = { opts: opts, topH: sc.topH, methods: {} };
  methods.forEach(function (m) {
    const o = out[m];
    res.methods[m] = { x: stats(o.ex), y: stats(o.ey), fail: o.fail };
    if (o.zx.length) {
      const z = o.zx;
      res.methods[m].zrms = Math.sqrt(z.reduce(function (s, v) { return s + v * v; }, 0) / z.length);
      res.methods[m].cover2 = z.filter(function (v) { return Math.abs(v) <= 2; }).length / z.length;
      res.methods[m].series = o.series;
      res.methods[m].edopDx = models[m].edop.sigma && models[m].edop.sigma.Dx;
      res.methods[m].meanSigma = o.series.reduce(function (s, p) { return s + p.s; }, 0) / o.series.length;
      res.methods[m].ctyH = scene.base.y - models[m].cty;
    }
  });
  return res;
}

// ------------------------------------------------------------- experiments
const t0 = Date.now();
const R = { generated: new Date().toISOString(), quick: QUICK, experiments: {} };
const DAYS = QUICK ? 2 : 4;
const ALL = ['NCC-raw', 'NCC-diff', 'DIC-diff', 'JEND-naive', 'JEND-trans', 'JEND-nosym', 'JEND'];

console.log('E1 main comparison');
R.experiments.E1 = runScenario({ k: 1, days: DAYS, perDay: 24, seed: 11 }, ALL);

console.log('E2 noise sweep');
R.experiments.E2 = [1, 2.5, 5, 8].map(function (nz) {
  return { noise: nz, r: runScenario({ k: 1, days: 1, perDay: QUICK ? 16 : 32, seed: 21, noise: nz }, ['NCC-diff', 'DIC-diff', 'JEND']) };
});

console.log('E3 camera roll sweep');
R.experiments.E3 = [0, 0.001, 0.003, 0.006].map(function (rs) {
  return { rot: rs, r: runScenario({ k: 1, days: 1, perDay: QUICK ? 16 : 32, seed: 31, camSigma: { t: 2.5, rot: rs, sc: rs > 0 ? 4e-4 : 0 } }, ['NCC-diff', 'DIC-diff', 'JEND-trans', 'JEND']) };
});

console.log('E4 heat-shimmer sweep');
R.experiments.E4 = [0, 0.05, 0.1, 0.2].map(function (sh) {
  return { shimmer: sh, r: runScenario({ k: 1, days: 1, perDay: QUICK ? 16 : 32, seed: 41, shimmer: sh }, ['DIC-diff', 'JEND']) };
});

console.log('E5 resolution (scene scale k)');
R.experiments.E5 = [1, 1.5, 2].map(function (k) {
  return { k: k, r: runScenario({ k: k, days: 1, perDay: QUICK ? 8 : 16, seed: 51 }, ['DIC-diff', 'JEND']) };
});

console.log('E7 burst averaging under shimmer');
R.experiments.E7 = [1, 4, 16].map(function (K) {
  return { burst: K, r: runScenario({ k: 1, days: 1, perDay: QUICK ? 8 : 24, seed: 81, shimmer: 0.1, burst: K }, ['JEND']) };
});

console.log('E6 temporal decomposition');
function temporal(shimmer, seed) {
  const days = QUICK ? 4 : 7;
  const truth = { ratePxDay: 0.01, diurnalPx: 0.04, stepPx: 0.06, stepDay: days * 0.6 };
  const r = runScenario({ k: 1, days: days, perDay: 24, seed: seed, shimmer: shimmer, truth: truth }, ['JEND']);
  const m = r.methods.JEND;
  const f = m.ctyH / r.topH;                          // truth defined at roofline; JEND measures at target centroid
  const ser = m.series;
  const a = C.analyzeSeries(ser.map(function (p) { return { t: p.t, y: p.y, s: p.s }; }));
  return {
    shimmer: shimmer,
    truth: { rate: truth.ratePxDay * f, diurnal: truth.diurnalPx * f, step: truth.stepPx * f, stepDay: truth.stepDay },
    est: { rate: a.rate, rateSigma: a.rateSigma, diurnal: a.diurnal[0] && a.diurnal[0].amp, diurnalSigma: a.diurnal[0] && a.diurnal[0].sigma,
      peakHour: a.diurnal[0] && a.diurnal[0].peakHour,
      step: a.step && a.step.size, stepSigma: a.step && a.step.sigma, stepDay: a.step ? (a.step.t - ser[0].t) / 86400000 + 1 / 24 : null,
      jitter: a.jitter }
  };
}
R.experiments.E6 = [temporal(0, 61), temporal(0.1, 62)];
// false-alarm check: no step in truth
(function () {
  const days = QUICK ? 4 : 7;
  let alarms = 0, runs = QUICK ? 2 : 4;
  for (let s = 0; s < runs; s++) {
    const r = runScenario({ k: 1, days: days, perDay: 24, seed: 70 + s, truth: { ratePxDay: 0.01, diurnalPx: 0.04, stepPx: 0, stepDay: 99 } }, ['JEND']);
    const a = C.analyzeSeries(r.methods.JEND.series.map(function (p) { return { t: p.t, y: p.y, s: p.s }; }));
    if (a.step) alarms++;
  }
  R.experiments.E6falseAlarm = { runs: runs, alarms: alarms };
})();

R.seconds = (Date.now() - t0) / 1000;

// ------------------------------------------------------------- report
function stripSeries(o) { return JSON.parse(JSON.stringify(o, function (k, v) { return k === 'series' ? undefined : v; })); }
fs.writeFileSync(path.join(OUT, 'bench.json'), JSON.stringify(stripSeries(R), null, 1));
// keep the E1 JEND series for plotting
fs.writeFileSync(path.join(OUT, 'e1_series.json'), JSON.stringify(R.experiments.E1.methods.JEND.series));

const L = [];
const E1 = R.experiments.E1;
const urad = function (px, H) { return px / H * 1e6; };
L.push('# Sway benchmark results', '', 'Generated ' + R.generated + (QUICK ? ' (quick mode)' : '') + ', runtime ' + R.seconds.toFixed(0) + ' s.', '');
L.push('## E1 — Main comparison (' + DAYS + ' days, hourly, noise σ=2.5 GL, camera drift σt=2.5 px, σroll=1.5 mrad, σzoom=4e-4)', '');
L.push('| Method | RMSE Dx (px) | P95 Dx (px) | RMSE Dy (px) | Tilt RMSE (µrad) | failures |', '|---|---|---|---|---|---|');
ALL.forEach(function (m) {
  const s = E1.methods[m]; const H = s.ctyH || (E1.topH);
  L.push('| ' + m + ' | ' + f4(s.x.rmse) + ' | ' + f4(s.x.p95) + ' | ' + f4(s.y.rmse) + ' | ' + f3(urad(s.x.rmse, H)) + ' | ' + s.fail + ' |');
});
L.push('', 'JEND uncertainty calibration: rms(z)=' + f3(E1.methods.JEND.zrms) + ', |z|≤2 coverage=' + (100 * E1.methods.JEND.cover2).toFixed(1) +
  '%, EDOP-predicted σDx=' + f4(E1.methods.JEND.edopDx) + ' px, mean reported σDx=' + f4(E1.methods.JEND.meanSigma) + ' px.', '');
L.push('## E2 — Image-noise sweep (RMSE Dx, px)', '', '| noise σ (GL) | NCC-diff | DIC-diff | JEND | JEND rms(z) | EDOP σ |', '|---|---|---|---|---|---|');
R.experiments.E2.forEach(function (e) { const m = e.r.methods; L.push('| ' + e.noise + ' | ' + f4(m['NCC-diff'].x.rmse) + ' | ' + f4(m['DIC-diff'].x.rmse) + ' | ' + f4(m.JEND.x.rmse) + ' | ' + f3(m.JEND.zrms) + ' | ' + f4(m.JEND.edopDx) + ' |'); });
L.push('', '## E3 — Camera roll sweep (RMSE Dx, px)', '', '| σroll (rad) | NCC-diff | DIC-diff | JEND-trans | JEND |', '|---|---|---|---|---|');
R.experiments.E3.forEach(function (e) { const m = e.r.methods; L.push('| ' + e.rot + ' | ' + f4(m['NCC-diff'].x.rmse) + ' | ' + f4(m['DIC-diff'].x.rmse) + ' | ' + f4(m['JEND-trans'].x.rmse) + ' | ' + f4(m.JEND.x.rmse) + ' |'); });
L.push('', '## E4 — Heat-shimmer sweep (RMSE Dx, px)', '', '| shimmer amp (px) | DIC-diff | JEND | JEND rms(z) |', '|---|---|---|---|');
R.experiments.E4.forEach(function (e) { const m = e.r.methods; L.push('| ' + e.shimmer + ' | ' + f4(m['DIC-diff'].x.rmse) + ' | ' + f4(m.JEND.x.rmse) + ' | ' + f3(m.JEND.zrms) + ' |'); });
L.push('', '## E7 — Burst averaging under heat shimmer (amp 0.1 px)', '', '| frames per epoch | JEND RMSE Dx (px) | rms(z) |', '|---|---|---|');
R.experiments.E7.forEach(function (e) { const m = e.r.methods.JEND; L.push('| ' + e.burst + ' | ' + f4(m.x.rmse) + ' | ' + f3(m.zrms) + ' |'); });
L.push('', '## E5 — Resolution (RMSE Dx, px and µrad)', '', '| scale k (image) | DIC-diff px | JEND px | JEND µrad |', '|---|---|---|---|');
R.experiments.E5.forEach(function (e) { const m = e.r.methods; L.push('| ' + e.k + ' (' + Math.round(640 * e.k) + '×' + Math.round(480 * e.k) + ') | ' + f4(m['DIC-diff'].x.rmse) + ' | ' + f4(m.JEND.x.rmse) + ' | ' + f3(urad(m.JEND.x.rmse, m.JEND.ctyH)) + ' |'); });
L.push('', '## E6 — Temporal decomposition (units: px at target centroid)', '', '| shimmer | rate true | rate est ±σ | diurnal true | diurnal est ±σ | step true | step est ±σ | step day true | step day est | jitter σj |', '|---|---|---|---|---|---|---|---|---|---|');
R.experiments.E6.forEach(function (e) {
  L.push('| ' + e.shimmer + ' | ' + f4(e.truth.rate) + ' | ' + f4(e.est.rate) + ' ± ' + f4(e.est.rateSigma) + ' | ' + f4(e.truth.diurnal) + ' | ' + f4(e.est.diurnal) + ' ± ' + f4(e.est.diurnalSigma) +
    ' | ' + f4(e.truth.step) + ' | ' + (e.est.step == null ? 'not detected' : f4(e.est.step) + ' ± ' + f4(e.est.stepSigma)) + ' | ' + f3(e.truth.stepDay) + ' | ' + f3(e.est.stepDay) + ' | ' + f4(e.est.jitter) + ' |');
});
L.push('', 'False step alarms on step-free series: ' + R.experiments.E6falseAlarm.alarms + ' / ' + R.experiments.E6falseAlarm.runs + ' runs.', '');
fs.writeFileSync(path.join(OUT, 'bench.md'), L.join('\n'));
console.log(L.join('\n'));
