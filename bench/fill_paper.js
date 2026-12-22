// Fills paper/paper.template.md with numbers from results/bench.json -> paper/paper.md
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const B = JSON.parse(fs.readFileSync(path.join(root, 'results', 'bench.json'), 'utf8'));
const tpl = fs.readFileSync(path.join(root, 'paper', 'paper.template.md'), 'utf8');
const f4 = v => (v == null || !isFinite(v)) ? 'n/a' : v.toFixed(4);
const f3 = v => (v == null || !isFinite(v)) ? 'n/a' : v.toFixed(3);
const f2 = v => (v == null || !isFinite(v)) ? 'n/a' : v.toFixed(2);
const E1 = B.experiments.E1.methods;
const urad = (px, H) => px / H * 1e6;
const H1 = E1.JEND.ctyH;
const tab = (head, rows) => '| ' + head.join(' | ') + ' |\n|' + head.map(() => '---').join('|') + '|\n' + rows.map(r => '| ' + r.join(' | ') + ' |').join('\n');
const names = { 'NCC-raw': 'NCC-raw', 'NCC-diff': 'NCC-diff', 'DIC-diff': 'DIC-diff', 'JEND-naive': 'JEND-naive (ablation)', 'JEND-trans': 'JEND-trans (ablation)', 'JEND-nosym': 'JEND-nosym (ablation)', 'JEND': '**JEND (full)**' };
const T = {
  DATE: new Date(B.generated).toISOString().slice(0, 10),
  RUNTIME: B.seconds.toFixed(0),
  E1_JEND: f4(E1.JEND.x.rmse), E1_DIC: f3(E1['DIC-diff'].x.rmse), E1_NCC: f3(E1['NCC-diff'].x.rmse),
  E1_RATIO: (E1['DIC-diff'].x.rmse / E1.JEND.x.rmse).toFixed(0),
  E1_Z: f2(E1.JEND.zrms), E1_COV: (100 * E1.JEND.cover2).toFixed(1), E1_EDOP: f4(E1.JEND.edopDx),
  E1_EDOP_RATIO: (E1.JEND.x.rmse / E1.JEND.edopDx).toFixed(2), E1_TRANS_DY: f2(E1['JEND-trans'].y.rmse),
  E1_NOSYM: f4(E1['JEND-nosym'].x.rmse), E1_NAIVE_RATIO: (E1['JEND-naive'].x.rmse / E1.JEND.x.rmse).toFixed(1),
  TABLE_E1: tab(['Method', 'RMSE Dx (px)', 'P95 |Dx| (px)', 'RMSE Dy (px)', 'Tilt RMSE (µrad)'],
    Object.keys(names).map(k => [names[k], f4(E1[k].x.rmse), f4(E1[k].x.p95), f4(E1[k].y.rmse), f2(urad(E1[k].x.rmse, H1))])),
  TABLE_E2: tab(['noise σ (GL)', 'NCC-diff', 'DIC-diff', 'JEND', 'JEND rms(z)', 'EDOP σ'],
    B.experiments.E2.map(e => [e.noise, f4(e.r.methods['NCC-diff'].x.rmse), f4(e.r.methods['DIC-diff'].x.rmse), f4(e.r.methods.JEND.x.rmse), f2(e.r.methods.JEND.zrms), f4(e.r.methods.JEND.edopDx)])),
  E2_ZMAX: f2(Math.max.apply(null, B.experiments.E2.map(e => e.r.methods.JEND.zrms))),
  TABLE_E3: tab(['σ roll (mrad)', 'NCC-diff', 'DIC-diff', 'JEND-trans', 'JEND'],
    B.experiments.E3.map(e => [(e.rot * 1000).toFixed(1), f4(e.r.methods['NCC-diff'].x.rmse), f4(e.r.methods['DIC-diff'].x.rmse), f4(e.r.methods['JEND-trans'].x.rmse), f4(e.r.methods.JEND.x.rmse)])),
  TABLE_E4: tab(['shimmer amplitude (px)', 'DIC-diff', 'JEND', 'JEND rms(z)'],
    B.experiments.E4.map(e => [e.shimmer, f4(e.r.methods['DIC-diff'].x.rmse), f4(e.r.methods.JEND.x.rmse), f2(e.r.methods.JEND.zrms)])),
  E4_Z: f2(B.experiments.E4.slice(1).reduce((s, e) => s + e.r.methods.JEND.zrms, 0) / (B.experiments.E4.length - 1)),
  TABLE_E5: tab(['image size', 'DIC-diff (px)', 'JEND (px)', 'JEND tilt (µrad)'],
    B.experiments.E5.map(e => [Math.round(640 * e.k) + '×' + Math.round(480 * e.k), f4(e.r.methods['DIC-diff'].x.rmse), f4(e.r.methods.JEND.x.rmse), f2(urad(e.r.methods.JEND.x.rmse, e.r.methods.JEND.ctyH))])),
  TABLE_E6: tab(['shimmer', 'rate true', 'rate est ± σ', 'diurnal true', 'diurnal est ± σ', 'step true', 'step est ± σ', 'step day true', 'step day est', 'σ_J'],
    B.experiments.E6.map(e => [e.shimmer, f4(e.truth.rate), f4(e.est.rate) + ' ± ' + f4(e.est.rateSigma), f4(e.truth.diurnal), f4(e.est.diurnal) + ' ± ' + f4(e.est.diurnalSigma),
      f4(e.truth.step), e.est.step == null ? 'not detected' : f4(e.est.step) + ' ± ' + f4(e.est.stepSigma), f3(e.truth.stepDay), e.est.stepDay == null ? '—' : f3(e.est.stepDay), f4(e.est.jitter)])),
  E6_FA: B.experiments.E6falseAlarm.alarms, E6_FA_RUNS: B.experiments.E6falseAlarm.runs,
  TABLE_E7: tab(['frames per epoch', 'JEND RMSE Dx (px)', 'rms(z)'], B.experiments.E7.map(e => [e.burst, f4(e.r.methods.JEND.x.rmse), f2(e.r.methods.JEND.zrms)]))
};
let out = tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in T ? String(T[k]) : m));
const left = out.match(/\{\{\w+\}\}/g);
if (left) console.warn('Unfilled tokens:', left.join(', '));
fs.writeFileSync(path.join(root, 'paper', 'paper.md'), out);
console.log('wrote paper/paper.md');
