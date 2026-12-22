const C = require('../js/sway-core.js'), S = require('../js/sway-synth.js');
const k = 1.5;
const sc = S.makeScenario({ k, days: 3, perDay: 24, seed: 2026, shimmer: 0.015, noise: 2.5, truth: { ratePxDay: 0.03, diurnalPx: 0.05, stepPx: 0.11, stepDay: 1.85 } });
const img0 = S.render(sc.scene, sc.frames[0].state);
const edges = sc.scene.edges.map(e => { const s = C.snapEdge(img0, e, 6); return { x1:s.x1,y1:s.y1,x2:s.x2,y2:s.y2, group:e.group }; });
const m = C.buildModel(img0, edges);
let prior = null; const errs = [];
for (let i = 1; i < sc.frames.length; i++) {
  const f = sc.frames[i]; const r = C.processFrame(m, S.render(sc.scene, f.state), { prior: prior || undefined });
  if (r.ok) prior = r.theta.slice();
  const tr = S.truthAt(sc.scene, f.dTilt, m.ctx, m.cty);
  const e = r.ok ? r.Dx - tr.dx : NaN; errs.push(e);
  if (!r.ok || Math.abs(e) > 0.05) console.log(i, r.ok, r.reason||'', 'err', e.toFixed(4), 'sDx', r.sDx && r.sDx.toFixed(4), 'cam', JSON.stringify(f.state.cam), 'est', r.cam && JSON.stringify(r.cam), 'inl', r.inlierFrac);
}
const ok = errs.filter(isFinite); console.log('rmse', Math.sqrt(ok.reduce((s,v)=>s+v*v,0)/ok.length).toFixed(4));
