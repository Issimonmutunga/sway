const C = require('../js/sway-core.js'), S = require('../js/sway-synth.js');
const sc = S.createScene(1);
const base = { tilt:0, cam:{tx:0,ty:0,rot:0,sc:0}, noise:0, psf:0.8, quantize:false };
const img0 = S.render(sc, base);
const edges = sc.edges.map(e => Object.assign({}, e, C.snapEdge(img0, e, 6)));
const INTERP = process.argv[2]||'spline'; const SYM = process.argv[3]!=='nosym';
const m = C.buildModel(img0, edges, {interp: INTERP});
for (const f of [0.1,0.25,0.4,0.5,0.6,0.75,0.9]) {
  const im = S.render(sc, Object.assign({}, base, { cam:{tx:f, ty:0.3*f, rot:0, sc:0} }));
  const r = C.processFrame(m, im, {symmetric: SYM});
  // per-profile bias on target vertical edges
  console.log(f.toFixed(2), 'cam.tx err', (r.cam.tx - f).toFixed(4), 'ty err', (r.cam.ty-0.3*f).toFixed(4), 'Dx', r.Dx.toFixed(4), 'Dy', r.Dy.toFixed(4));
}
for (const rot of [0.001, 0.003]) {
  const im = S.render(sc, Object.assign({}, base, { cam:{tx:0.37, ty:-0.2, rot, sc:0.0003} }));
  const r = C.processFrame(m, im, {symmetric: SYM});
  console.log('rot', rot, 'Dx', r.Dx.toFixed(4), 'Dy', r.Dy.toFixed(4), 'rot est', r.cam.rot.toFixed(5));
}
