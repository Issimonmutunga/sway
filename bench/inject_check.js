// Fidelity check for the injection test: on the same synthetic scene, compare JEND's error for
// (a) target motion rendered physically and (b) the same-size motion injected into still photos.
'use strict';
const Core = require('../js/sway-core.js'), Inject = require('../js/sway-inject.js'), S = require('../js/sway-synth.js');
(async function () {
  const amp = 0.5, N = 48;
  const sc = S.makeScenario({ k: 1.5, days: 1, perDay: N, seed: +(process.argv[2] || 5), noise: 2.5, truth: { ratePxDay: 0, diurnalPx: 0, stepPx: 0 } });
  const img0 = S.render(sc.scene, sc.frames[0].state);
  const edges = sc.scene.edges.map(e => { const s = Core.snapEdge(img0, e, 6); return { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, group: e.group }; });
  const model = Core.buildModel(img0, edges);
  const topH = sc.scene.base.y - sc.scene.buildings[2].y0, R = Inject.rng(77);
  // (a) physical: tower tilts by a random amount each frame (top moves by up to ±amp px)
  const e = []; let prior;
  for (let i = 1; i < N; i++) {
    const st = Object.assign({}, sc.frames[i].state, { tilt: amp * (2 * R() - 1) / topH });
    const r = Core.processFrame(model, S.render(sc.scene, st), { prior }); if (!r.ok) continue; prior = r.theta;
    const tr = S.truthAt(sc.scene, st.tilt, model.ctx, model.cty);
    e.push(r.Dx - tr.dx);
  }
  const rms = a => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  const load = async i => i === 0 ? img0 : S.render(sc.scene, sc.frames[i].state);
  const on = await Inject.run({ n: N, load, edges, amp, seed: 3 });
  const off = await Inject.run({ n: N, load, edges, amp, seed: 3, equalize: false });
  console.log('Horizontal error, px (same scene, camera wobble, noise 2.5):');
  console.log('  physically rendered motion, absolute RMSE  ' + rms(e).toFixed(4) + '  (n=' + e.length + ')');
  console.log('  injected, noise equalised:  absolute RMSE  ' + on.stats.x.absRmse.toFixed(4) + ', recovery RMSE ' + on.stats.x.rmse.toFixed(4) + ', rms z ' + on.stats.x.zrms.toFixed(2));
  console.log('  injected, no equalisation:  absolute RMSE  ' + off.stats.x.absRmse.toFixed(4) + ', recovery RMSE ' + off.stats.x.rmse.toFixed(4) + ', rms z ' + off.stats.x.zrms.toFixed(2));
})();
