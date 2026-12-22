const C = require('../js/sway-core.js'), S = require('../js/sway-synth.js');
const fs = require('fs'), path = require('path');
const sc = S.makeScenario({ k: 1, days: 1, perDay: 8, seed: 3, truth:{ratePxDay:0.5, diurnalPx:0.3, stepPx:0.5, stepDay:0.5} });
const t0 = Date.now();
const imgs = sc.frames.map(f => S.render(sc.scene, f.state));
console.log('render ms/frame', (Date.now()-t0)/imgs.length);
// write PGM of frame 0
const im = imgs[0]; const hdr = `P5 ${im.w} ${im.h} 255\n`;
const buf = Buffer.alloc(im.w*im.h); for (let i=0;i<buf.length;i++) buf[i]=im.data[i];
fs.writeFileSync(path.join(process.argv[2], 'f0.pgm'), Buffer.concat([Buffer.from(hdr), buf]));
const edges = sc.scene.edges.map(e => { const s = C.snapEdge(imgs[0], e, 6); return Object.assign({}, e, s); });
edges.forEach(e => console.log(e.group, e.x1.toFixed(2), e.y1.toFixed(2), e.x2.toFixed(2), e.y2.toFixed(2), 'str', e.straightness.toFixed(3)));
const m = C.buildModel(imgs[0], edges);
console.log('profiles', m.profiles.length, m.nTarget, m.nRef, 'noise', m.noise.toFixed(2), 'EDOP', JSON.stringify(m.edop.sigma), m.edop.warnings);
const t1 = Date.now();
const res = C.processSequence(m, imgs);
console.log('proc ms/frame', (Date.now()-t1)/imgs.length);
res.forEach((r,i) => { const f = sc.frames[i]; const tr = S.truthAt(sc.scene, f.dTilt, m.ctx, m.cty);
  console.log(i, r.ok, 'Dx', r.Dx.toFixed(4), 'true', tr.dx.toFixed(4), 'err', (r.Dx-tr.dx).toFixed(4), 'sDx', r.sDx.toFixed(4), 'Dy err', (r.Dy-tr.dy).toFixed(4), 'cam', f.state.cam.tx.toFixed(2), r.cam.tx.toFixed(2), 'inl', r.inlierFrac.toFixed(2), 'k', r.kappa.toFixed(2)); });
