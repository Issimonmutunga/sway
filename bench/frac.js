const C = require('../js/sway-core.js'), S = require('../js/sway-synth.js');
const sc = S.createScene(1);
const sym = process.argv[2] !== 'nosym';
const base = { tilt:0, cam:{tx:0,ty:0,rot:0,sc:0}, noise:2.5, psf:0.8, seed: 1 };
const img0 = S.render(sc, Object.assign({}, base, {noise: parseFloat(process.argv[3]||"2.5")}));
const edges = sc.edges.map(e => Object.assign({}, e, C.snapEdge(img0, e, 6)));
const m = C.buildModel(img0, edges);
for (const f of [0, 0.25, 0.5, 0.75, 1.0, 1.5, 2.0, 2.5]) {
  let sx=0, sxx=0, n=0, sd=0;
  for (let seed=2; seed<14; seed++) {
    const im = S.render(sc, Object.assign({}, base, { cam:{tx:f, ty:0, rot:0, sc:0}, seed }));
    const r = C.processFrame(m, im, {symmetric: sym}); sx+=r.Dx; sxx+=r.Dx*r.Dx; n++; sd+=r.sDx;
  }
  const mu=sx/n; console.log('shift', f.toFixed(2), 'mean Dx', mu.toFixed(4), 'sd', Math.sqrt(sxx/n-mu*mu).toFixed(4), 'pred', (sd/n).toFixed(4));
}
