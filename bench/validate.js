/*
 * Agreement analysis: Sway CSV export vs a reference sensor (total station,
 * dial indicator, laser sensor). See paper/validation-protocol.md §5.
 *
 *   node bench/validate.js --sway sway.csv --ref reference.csv [options]
 *
 * Options
 *   --component dx|dy     which Sway component to compare (default dx)
 *   --tol <seconds>       max time difference for matching epochs (default 600)
 *   --ref-sigma <mm>      reference 1-sigma if the CSV has no sigma_mm column (default 0)
 *   --fit-scale           Sway export in px: estimate px/mm from the regression slope
 *   --mm-per-px <k>       Sway export in px: use this known scale
 *   --keep-offset         do not remove the constant baseline offset between the series
 *   --hold                reference is a log of readings at change times (e.g. a dial
 *                         read when a panel is moved): each value holds until the next one
 *   --null                no reference file: true motion is zero (still-building test)
 *   --out <file.md>       also write the report to a file
 *
 * Reference CSV: header with time_iso, dx_mm (and/or dy_mm), optional sigma_mm.
 */
'use strict';
const fs = require('fs');

function args(argv) {
  const a = { component: 'dx', tol: 600, refSigma: 0 };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i], v = argv[i + 1];
    if (k === '--sway') { a.sway = v; i++; }
    else if (k === '--ref') { a.ref = v; i++; }
    else if (k === '--component') { a.component = v; i++; }
    else if (k === '--tol') { a.tol = +v; i++; }
    else if (k === '--ref-sigma') { a.refSigma = +v; i++; }
    else if (k === '--mm-per-px') { a.mmPerPx = +v; i++; }
    else if (k === '--fit-scale') a.fitScale = true;
    else if (k === '--keep-offset') a.keepOffset = true;
    else if (k === '--hold') a.hold = true;
    else if (k === '--null') a.null = true;
    else if (k === '--out') { a.out = v; i++; }
    else if (k === '-h' || k === '--help') a.help = true;
    else throw new Error('Unknown option ' + k);
  }
  return a;
}

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else cur += c;
  }
  row.push(cur); if (row.some(x => x !== '')) rows.push(row);
  const head = rows.shift().map(h => h.trim().toLowerCase());
  return rows.map(r => { const o = {}; head.forEach((h, i) => { o[h] = (r[i] || '').trim(); }); return o; });
}

const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / Math.max(a.length - 1, 1)); };
const f = (v, d) => (v == null || !isFinite(v)) ? 'n/a' : v.toFixed(d == null ? 3 : d);

function ols(x, y) {
  const n = x.length, mx = mean(x), my = mean(y);
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my); syy += (y[i] - my) ** 2; }
  const b = sxy / sxx, a = my - b * mx;
  let rss = 0; for (let i = 0; i < n; i++) rss += (y[i] - a - b * x[i]) ** 2;
  const s2 = rss / Math.max(n - 2, 1);
  return { slope: b, intercept: a, seSlope: Math.sqrt(s2 / sxx), seIntercept: Math.sqrt(s2 * (1 / n + mx * mx / sxx)), r2: 1 - rss / syy, sxx, sxy, syy, mx, my };
}
/** Deming regression (errors in both variables), lambda = var(err_y)/var(err_x). */
function deming(x, y, lambda) {
  const o = ols(x, y), n = x.length;
  const sxx = o.sxx / (n - 1), syy = o.syy / (n - 1), sxy = o.sxy / (n - 1);
  const d = syy - lambda * sxx;
  const b = (d + Math.sqrt(d * d + 4 * lambda * sxy * sxy)) / (2 * sxy);
  return { slope: b, intercept: o.my - b * o.mx };
}
function lag1(a) { const m = mean(a); let c0 = 0, c1 = 0; for (let i = 0; i < a.length; i++) { c0 += (a[i] - m) ** 2; if (i) c1 += (a[i] - m) * (a[i - 1] - m); } return c1 / c0; }

function main() {
  const A = args(process.argv);
  if (A.help || !A.sway || (!A.ref && !A.null)) {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
    process.exit(A.help ? 0 : 1);
  }
  const S = parseCsv(fs.readFileSync(A.sway, 'utf8'));
  const R = A.null ? null : parseCsv(fs.readFileSync(A.ref, 'utf8'));
  const comp = A.component;
  const sKey = Object.keys(S[0]).find(k => k.startsWith(comp + '_'));
  const sSigKey = Object.keys(S[0]).find(k => k.startsWith('sigma_' + comp + '_'));
  if (!sKey) throw new Error('Sway CSV has no ' + comp + '_* column');
  const unit = sKey.split('_')[1];
  const rKey = comp + '_mm';
  if (R && !(rKey in R[0])) throw new Error('Reference CSV needs a ' + rKey + ' column');

  const sw = S.filter(r => r.valid === '1' || r.valid === undefined).map(r => ({ t: Date.parse(r.time_iso), y: +r[sKey], s: sSigKey ? +r[sSigKey] : NaN, name: r.photo }))
    .filter(p => isFinite(p.t) && isFinite(p.y)).sort((a, b) => a.t - b.t);
  const rf = A.null ? [] : R.map(r => ({ t: Date.parse(r.time_iso), y: +r[rKey], s: r.sigma_mm !== undefined && r.sigma_mm !== '' ? +r.sigma_mm : A.refSigma }))
    .filter(p => isFinite(p.t) && isFinite(p.y)).sort((a, b) => a.t - b.t);

  const M = []; let j = 0;
  if (A.null) {
    for (const p of sw) M.push({ t: p.t, s: p.y, ss: p.s, r: 0, rs: A.refSigma, dt: 0, name: p.name });
  } else if (A.hold) {
    // step function: latest reference reading at or before the photo time
    for (const p of sw) {
      while (j + 1 < rf.length && rf[j + 1].t <= p.t) j++;
      if (rf.length && rf[j].t <= p.t) M.push({ t: p.t, s: p.y, ss: p.s, r: rf[j].y, rs: rf[j].s, dt: (rf[j].t - p.t) / 1000, name: p.name });
    }
  } else for (const p of sw) {
    while (j + 1 < rf.length && Math.abs(rf[j + 1].t - p.t) <= Math.abs(rf[j].t - p.t)) j++;
    if (rf.length && Math.abs(rf[j].t - p.t) <= A.tol * 1000) M.push({ t: p.t, s: p.y, ss: p.s, r: rf[j].y, rs: rf[j].s, dt: (rf[j].t - p.t) / 1000, name: p.name });
  }
  if (M.length < 5) throw new Error('Only ' + M.length + ' matched epochs; check --tol, --hold and time zones (use UTC).');
  const refVaries = Math.max(...M.map(m => m.r)) - Math.min(...M.map(m => m.r)) > 0;

  // units
  let scaleNote = 'Sway export already in mm.';
  if (unit === 'px') {
    let k;
    if (A.mmPerPx) { k = A.mmPerPx; scaleNote = 'Known scale ' + k + ' mm/px applied.'; }
    else if (A.fitScale) {
      if (!refVaries) throw new Error('--fit-scale needs a reference that changes; use --mm-per-px');
      const o = ols(M.map(m => m.r), M.map(m => m.s));     // px = slope * mm
      k = 1 / o.slope;
      scaleNote = 'Scale fitted from regression: ' + f(k, 4) + ' mm/px (± ' + f(o.seSlope / o.slope / o.slope, 4) + '). Scale is NOT validated by this run.';
    } else throw new Error('Sway export is in px: pass --mm-per-px <k> or --fit-scale');
    M.forEach(m => { m.s *= k; m.ss *= k; });
  } else if (unit !== 'mm') throw new Error('Unsupported unit ' + unit);

  const d0 = M.map(m => m.s - m.r);
  const offset = A.keepOffset ? 0 : mean(d0);
  const d = d0.map(v => v - offset);
  const reg = refVaries ? ols(M.map(m => m.r), M.map(m => m.s)) : null;
  const sS2 = mean(M.map(m => isFinite(m.ss) ? m.ss * m.ss : 0)), sR2 = mean(M.map(m => m.rs * m.rs));
  const dem = refVaries && sR2 > 0 && sS2 > 0 ? deming(M.map(m => m.r), M.map(m => m.s), sS2 / sR2) : null;
  const vd = sd(d) ** 2;
  const swayOnly = Math.sqrt(Math.max(0, vd - sR2));
  const z = M.map((m, i) => d[i] / Math.sqrt((isFinite(m.ss) ? m.ss * m.ss : 0) + m.rs * m.rs)).filter(isFinite);
  const zrms = z.length ? Math.sqrt(mean(z.map(v => v * v))) : NaN;
  const cover = z.length ? z.filter(v => Math.abs(v) <= 1.96).length / z.length : NaN;
  const ba = { mean: mean(d), lo: mean(d) - 1.96 * sd(d), hi: mean(d) + 1.96 * sd(d) };
  const baTrend = ols(M.map(m => (m.s + m.r) / 2), d);
  const rho = lag1(d);
  const neff = M.length * (1 - rho) / (1 + rho);
  const absd = d.map(Math.abs).sort((a, b) => a - b);
  const p99 = absd[Math.min(absd.length - 1, Math.floor(0.99 * absd.length))], maxe = absd[absd.length - 1];
  const worst = M.map((m, i) => ({ m, e: d[i] })).sort((a, b) => Math.abs(b.e) - Math.abs(a.e)).slice(0, 5);

  const L = [];
  L.push('# Sway validation report', '');
  L.push('- Sway file: `' + A.sway + '`  ', '- Reference: ' + (A.null ? '**null test** (true motion = 0)' : '`' + A.ref + '`' + (A.hold ? ' (step-hold)' : ''))  + '  ', '- Component: **' + comp + '**, matching tolerance ' + A.tol + ' s  ', '- ' + scaleNote, '');
  L.push('| Statistic | Value |', '|---|---|');
  L.push('| Matched epochs | ' + M.length + ((A.null || A.hold) ? '' : ' (median |Δt| ' + f(Math.abs(M.map(m => m.dt).sort((a, b) => Math.abs(a) - Math.abs(b))[M.length >> 1]), 0) + ' s)') + ' |');
  L.push('| Reference range | ' + f(Math.min(...M.map(m => m.r))) + ' to ' + f(Math.max(...M.map(m => m.r))) + ' mm |');
  L.push('| Baseline offset removed | ' + (A.keepOffset ? 'no' : f(offset) + ' mm') + ' |');
  L.push('| RMSE (Sway − ref) | **' + f(Math.sqrt(mean(d.map(v => v * v)))) + ' mm** |');
  L.push('| SD of difference | ' + f(sd(d)) + ' mm |');
  L.push('| P99 / max |difference| | ' + f(p99) + ' / ' + f(maxe) + ' mm |');
  L.push('| Sway-only error (reference noise removed) | **' + f(swayOnly) + ' mm** (mean σ_ref = ' + f(Math.sqrt(sR2)) + ' mm) |');
  L.push('| Mean reported Sway σ | ' + f(Math.sqrt(sS2)) + ' mm |');
  L.push('| Bland–Altman 95 % limits | ' + f(ba.lo) + ' to ' + f(ba.hi) + ' mm |');
  if (reg) {
    L.push('| Proportional bias (diff vs mean slope) | ' + f(baTrend.slope, 4) + ' ± ' + f(baTrend.seSlope, 4) + ' |');
    L.push('| OLS Sway = a + b·ref | b = ' + f(reg.slope, 4) + ' ± ' + f(reg.seSlope, 4) + ', a = ' + f(reg.intercept) + ' ± ' + f(reg.seIntercept) + ', R² = ' + f(reg.r2, 4) + ' |');
  }
  if (dem) L.push('| Deming slope (errors in both) | ' + f(dem.slope, 4) + ' |');
  L.push('| Uncertainty calibration rms(z) | **' + f(zrms, 2) + '** (ideal 1; accept 0.8–1.3) |');
  L.push('| 95 % interval coverage | ' + f(100 * cover, 1) + ' % (ideal 95 %) |');
  L.push('| Lag-1 autocorrelation of difference | ' + f(rho, 2) + ' → effective n ≈ ' + f(neff, 0) + ' |', '');
  if (rho > 0.3) L.push('> Differences are autocorrelated: use the effective n (block bootstrap) for confidence intervals.', '');
  L.push('**Largest differences**', '', '| time (UTC) | photo | Sway (mm) | ref (mm) | diff (mm) |', '|---|---|---|---|---|');
  worst.forEach(w => L.push('| ' + new Date(w.m.t).toISOString() + ' | ' + (w.m.name || '') + ' | ' + f(w.m.s - offset) + ' | ' + f(w.m.r) + ' | ' + f(w.e) + ' |'));
  const out = L.join('\n') + '\n';
  process.stdout.write(out);
  if (A.out) fs.writeFileSync(A.out, out);
}

try { main(); } catch (e) { console.error('validate.js: ' + e.message); process.exit(1); }
