/*
 * Semi-synthetic injection test (validation protocol, test S).
 *
 *   node bench/inject.js --photos <dir of PNGs> --setup <setup.json> [options]
 *   node bench/inject.js --synthetic [options]          (self-test on a rendered still scene)
 *
 * The photos should show a still scene (e.g. test N). The first photo (by file name) is the
 * baseline. setup.json is the app's "Setup JSON" export, or a plain array of edges
 * [{x1,y1,x2,y2,group:'target'|'reference'}] in pixel coordinates of the photos.
 * JPEG photos: run the injection test from the project page in the app instead.
 *
 * Options
 *   --amp <px>          injected shift amplitude (default 0.5)
 *   --mode random|steps random shift per photo (default) or six growing plateaus
 *   --seed <n>          random seed (default 1)
 *   --radius <px>       injection mask radius around target edges (default 14); --feather <px> (6)
 *   --no-equalize       do not restore the noise level after resampling (not recommended)
 *   --no-quantize       keep injected photos in floating point
 *   --mm-per-px <k>     report in mm
 *   --write <dir>       also save the injected photos as PNG (to run them through the app)
 *   --out <file.md>     write the report; --csv <file.csv> write per-photo results
 */
'use strict';
const fs = require('fs'), path = require('path');
const Core = require('../js/sway-core.js'), Inject = require('../js/sway-inject.js'), PNG = require('./png.js');

function args(argv) {
  const a = {};
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, ''), v = argv[i + 1];
    if (['synthetic', 'no-equalize', 'no-quantize', 'help', 'h'].includes(k)) a[k] = true;
    else { a[k] = v; i++; }
  }
  return a;
}

async function main() {
  const A = args(process.argv);
  if (A.help || A.h || (!A.synthetic && (!A.photos || !A.setup))) { console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]); process.exit(A.help || A.h ? 0 : 1); }
  let n, load, edges, names;
  if (A.synthetic) {
    // still scene (no structural motion) with camera wobble, lighting changes and noise
    const S = require('../js/sway-synth.js');
    const sc = S.makeScenario({ k: 1.5, days: 1, perDay: 48, seed: +(A['scene-seed'] || 5), noise: 2.5, truth: { ratePxDay: 0, diurnalPx: 0, stepPx: 0 } });
    n = sc.frames.length; names = sc.frames.map(function (f, i) { return 'synth_' + i; });
    const img0 = S.render(sc.scene, sc.frames[0].state);
    edges = sc.scene.edges.map(function (e) { const s = Core.snapEdge(img0, e, 6); return { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, group: e.group }; });
    load = async function (i) { return i === 0 ? img0 : S.render(sc.scene, sc.frames[i].state); };
  } else {
    const files = fs.readdirSync(A.photos).filter(function (f) { return /\.png$/i.test(f); }).sort();
    if (files.length < 3) throw new Error('Need at least 3 PNG photos in ' + A.photos + (fs.readdirSync(A.photos).some(function (f) { return /\.jpe?g$/i.test(f); }) ? ' (JPEGs found: use the in-app injection test)' : ''));
    const setup = JSON.parse(fs.readFileSync(A.setup, 'utf8'));
    edges = Array.isArray(setup) ? setup : setup.edges;
    if (!edges || !edges.length) throw new Error('No edges in ' + A.setup);
    n = files.length; names = files;
    load = async function (i) { return PNG.decode(fs.readFileSync(path.join(A.photos, files[i]))); };
  }
  if (A.write) fs.mkdirSync(A.write, { recursive: true });
  const t0 = Date.now();
  const res = await Inject.run({
    n: n, load: load, edges: edges, names: names,
    amp: A.amp != null ? +A.amp : 0.5, mode: A.mode || 'random', seed: +(A.seed || 1),
    radius: A.radius ? +A.radius : undefined, feather: A.feather ? +A.feather : undefined,
    equalize: !A['no-equalize'], quantize: !A['no-quantize'],
    onImage: A.write ? function (i, img) { fs.writeFileSync(path.join(A.write, 'inj_' + String(names[i]).replace(/\.[^.]+$/, '') + '.png'), PNG.encode(img)); } : undefined,
    onProgress: function (i, N) { if (process.stderr.isTTY) process.stderr.write('\r' + i + ' / ' + (N - 1)); }
  });
  if (process.stderr.isTTY) process.stderr.write('\n');
  const k = A['mm-per-px'] ? +A['mm-per-px'] : 1, unit = A['mm-per-px'] ? 'mm' : 'px';
  const rep = Inject.report(res, k, unit) + '\n_' + ((Date.now() - t0) / 1000).toFixed(1) + ' s_\n';
  process.stdout.write(rep);
  if (A.out) fs.writeFileSync(A.out, rep);
  if (A.csv) fs.writeFileSync(A.csv, Inject.toCsv(res, k));
}

main().catch(function (e) { console.error('inject.js: ' + e.message); process.exit(1); });
