const C = require('../js/sway-core.js'), S = require('../js/sway-synth.js');
function run(name, mod) {
  const sc = S.makeScenario(Object.assign({ k: 1, days: 1, perDay: 16, seed: 5, truth:{ratePxDay:0.5, diurnalPx:0.3, stepPx:0.5, stepDay:0.5} }, mod.o||{}));
  sc.frames.forEach((f,i) => { if (mod.f) mod.f(f.state, i); });
  const imgs = sc.frames.map(f => S.render(sc.scene, f.state));
  const edges = sc.scene.edges.map(e => Object.assign({}, e, C.snapEdge(imgs[0], e, 6)));
  const m = C.buildModel(imgs[0], edges);
  const res = C.processSequence(m, imgs);
  let se=0, sz=0, n=0;
  res.forEach((r,i) => { if (i===0) return; const tr = S.truthAt(sc.scene, sc.frames[i].dTilt, m.ctx, m.cty); const e=r.Dx-tr.dx; se+=e*e; sz+=(e/r.sDx)**2; n++; });
  console.log(name.padEnd(28), 'RMSE Dx', Math.sqrt(se/n).toFixed(4), 'rms z', Math.sqrt(sz/n).toFixed(2));
}
const still = s => { s.cam={tx:0,ty:0,rot:0,sc:0}; s.gain=1; s.offset=0; s.grad=0; };
run('noise only', { f: s => { still(s); } });
run('noise=0 noquant all nuis', { f: s => { s.noise=0; s.quantize=false; } });
run('noise=0 cam only', { f: s => { const c=s.cam; still(s); s.cam=c; s.noise=0; s.quantize=false; } });
run('noise=0 cam trans only', { f: s => { const c=s.cam; still(s); s.cam={tx:c.tx,ty:c.ty,rot:0,sc:0}; s.noise=0; s.quantize=false; } });
run('noise=0 illum only', { f: s => { const g=[s.gain,s.offset,s.grad]; still(s); [s.gain,s.offset,s.grad]=g; s.noise=0; s.quantize=false; } });
run('noise=0 tilt only', { f: s => { still(s); s.noise=0; s.quantize=false; } });
run('full', {});
console.log('--- combos');
run('noise + cam trans', { f: s => { const c=s.cam; still(s); s.cam={tx:c.tx,ty:c.ty,rot:0,sc:0}; } });
run('noise + cam full', { f: s => { const c=s.cam; still(s); s.cam=c; } });
run('noise + illum', { f: s => { const g=[s.gain,s.offset,s.grad]; still(s); [s.gain,s.offset,s.grad]=g; } });
run('noise + gain only', { f: s => { const g=s.gain; still(s); s.gain=g; } });
run('noise + grad only', { f: s => { const g=s.grad; still(s); s.grad=g; } });
