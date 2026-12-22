const C = require('../js/sway-core.js'), S = require('../js/sway-synth.js');
const sc = S.createScene(1);
const base = { tilt:0, cam:{tx:0,ty:0,rot:0,sc:0}, noise:0, psf:0.8 };
const img0 = S.render(sc, base);
const edges = sc.edges.map(e => Object.assign({}, e, C.snapEdge(img0, e, 6)));
const m = C.buildModel(img0, edges);
const f = 0.1;
const im = S.render(sc, Object.assign({}, base, { cam:{tx:f, ty:0.3*f, rot:0, sc:0} }));
const per = {};
for (const sym of [false, true]) {
for (const p of m.profiles) {
  const exp = p.nx*f + p.ny*0.3*f;
  const r = C._internals.refineShift(im, p, m.half, 0, sym ? m.img0 : null);
  (per[p.edge+(sym?'s':'')] = per[p.edge+(sym?'s':'')] || []).push(r.d - exp);
}}
for (const k in per) { const a = per[k]; const mu = a.reduce((s,v)=>s+v,0)/a.length; const sd=Math.sqrt(a.reduce((s,v)=>s+(v-mu)**2,0)/a.length);
  console.log(k, edges[parseInt(k)].group, 'n', a.length, 'mean err', mu.toFixed(4), 'sd', sd.toFixed(4)); }
