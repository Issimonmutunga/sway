// Minimal dependency-free PNG reader/writer for the bench tools (Node only).
// Reads 8/16-bit non-interlaced grey, grey+alpha, RGB, RGBA and 8-bit palette PNGs.
'use strict';
const zlib = require('zlib');
const Core = require('../js/sway-core.js');

function crc32(buf) {
  let c, crc = 0xFFFFFFFF;
  for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xFF; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Decode a PNG buffer to a Sway grey image (same luma weights as the browser path). */
function decode(buf) {
  if (buf.readUInt32BE(0) !== 0x89504E47) throw new Error('not a PNG (JPEG photos: use the in-app injection test)');
  let p = 8, w, h, depth, ctype, interlace, palette = null;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; interlace = data[12]; }
    else if (type === 'PLTE') palette = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (interlace) throw new Error('interlaced PNG not supported');
  if (depth !== 8 && depth !== 16) throw new Error('PNG bit depth ' + depth + ' not supported');
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
  if (!ch) throw new Error('PNG colour type ' + ctype + ' not supported');
  const bpp = ch * depth / 8, stride = w * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0, b = y ? px[dst - stride + x] : 0, c = x >= bpp && y ? px[dst - stride + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[dst + x] = v & 255;
    }
  }
  const rgba = new Uint8ClampedArray(w * h * 4), step = depth / 8;
  for (let i = 0; i < w * h; i++) {
    const o = i * bpp, s = function (k) { return px[o + k * step]; };   // high byte for 16-bit
    let r, g, b;
    if (ctype === 0 || ctype === 4) r = g = b = s(0);
    else if (ctype === 3) { const k = px[o] * 3; r = palette[k]; g = palette[k + 1]; b = palette[k + 2]; }
    else { r = s(0); g = s(1); b = s(2); }
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = 255;
  }
  return Core.rgbaToGray(rgba, w, h);
}

/** Encode a grey image (values 0..255) as an 8-bit grey PNG. */
function encode(img) {
  const raw = Buffer.alloc((img.w + 1) * img.h);
  for (let y = 0; y < img.h; y++) {
    raw[y * (img.w + 1)] = 0;
    for (let x = 0; x < img.w; x++) raw[y * (img.w + 1) + 1 + x] = Math.max(0, Math.min(255, Math.round(img.data[y * img.w + x])));
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(img.w, 0); ihdr.writeUInt32BE(img.h, 4); ihdr[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { decode: decode, encode: encode };
