const C = require('../js/sway-core.js'), S = require('../js/sway-synth.js');
const k = 1.5;
const sc = S.makeScenario({ k, days: 3, perDay: 24, seed: 2026, shimmer: 0.015, noise: 2.5, truth: { ratePxDay: 0.03, diurnalPx: 0.05, stepPx: 0.11, stepDay: 1.85 } });
const img0 = S.render(sc.scene, sc.frames[0].state);
const edges = sc.scene.edges.map(e => { const s = C.snapEdge(img0, e, 6); return { x1:s.x1,y1:s.y1,x2:s.x2,y2:s.y2, group:e.group }; });
const m = C.buildModel(img0, edges);
const f = sc.frames[71]; const tr = S.truthAt(sc.scene, f.dTilt, m.ctx, m.cty);
function t(name, mod) { const st = JSON.parse(JSON.stringify(f.state)); mod(st); const r = C.processFrame(m, S.render(sc.scene, st)); const tt = S.truthAt(sc.scene, st.tilt - sc.frames[0].state.tilt, m.ctx, m.cty); console.log(name.padEnd(22), 'err', (r.Dx-tt.dx).toFixed(4), 'sDx', r.sDx.toFixed(4), 'inl', r.inlierFrac.toFixed(2), 'reacq', !!r.reacquired); }
t('as is', s=>{});
t('no shimmer', s=>{ s.shimmer=null; });
t('noise 0', s=>{ s.noise=0; });
t('tx=2', s=>{ s.cam.tx=2; });
t('tx=8', s=>{ s.cam.tx=8; });
t('tx=11 rot0 sc0', s=>{ s.cam.rot=0; s.cam.sc=0; });
t('gain1 off0 grad0', s=>{ s.gain=1; s.offset=0; s.grad=0; });
console.log('state', JSON.stringify({gain:f.state.gain, off:f.state.offset, grad:f.state.grad}));
