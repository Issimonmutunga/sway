// Writes a small real-file sample dataset (PNG) for trying the upload flow.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const S = require('../js/sway-synth.js');
function crc32(buf) { let c, crc = 0xFFFFFFFF; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xFF; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xFFFFFFFF) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
function png(img) {
  const raw = Buffer.alloc((img.w + 1) * img.h);
  for (let y = 0; y < img.h; y++) { raw[y * (img.w + 1)] = 0; for (let x = 0; x < img.w; x++) raw[y * (img.w + 1) + 1 + x] = img.data[y * img.w + x]; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(img.w, 0); ihdr.writeUInt32BE(img.h, 4); ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const sc = S.makeScenario({ k: 1.5, days: 2, perDay: 6, seed: 99, noise: 2.5, truth: { ratePxDay: 0.05, diurnalPx: 0.04, stepPx: 0.12, stepDay: 1.2 } });
const out = process.argv[2] || path.join(__dirname, '..', 'samples');
sc.frames.forEach(f => {
  const d = new Date(f.t);
  const p2 = n => String(n).padStart(2, '0');
  const name = `tower_cam_${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}_${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}00.png`;
  fs.writeFileSync(path.join(out, name), png(S.render(sc.scene, f.state)));
});
console.log('wrote', sc.frames.length, 'files to', out);
