// Generates householdcalendar.com's icon set from the app icon
// (mobile/assets/icon.png), so the favicon, touch icon and Open Graph card are
// literally the same artwork the App Store listing and home screen show.
//
//   node scripts/gen-web-icons.mjs      (or: npm run web:icons)
//
// Re-run it whenever the app icon or wordmark changes; the outputs are
// committed so the static site needs no build step. Pure Node (zlib only) —
// no ImageMagick/sharp dependency.
//
// Outputs into static/: favicon.ico (16/32/48), icon.svg, apple-touch-icon.png,
// icon-192.png, icon-512.png, og-image.png.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'static');

/* ---------- PNG decode ---------- */
function decodePng(file) {
  const buf = fs.readFileSync(file);
  let p = 8, w = 0, h = 0, bitDepth = 8, colorType = 6;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9];
    }
    if (type === 'IDAT') idat.push(data);
    p += 12 + len;
  }
  if (bitDepth !== 8) throw new Error(`unsupported bit depth ${bitDepth} in ${file}`);
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!ch) throw new Error(`unsupported color type ${colorType} in ${file}`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const px = Buffer.alloc(h * stride);
  let pos = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[pos++];
    const line = raw.subarray(pos, pos + stride);
    pos += stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? px[y * stride + x - ch] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= ch && y > 0 ? px[(y - 1) * stride + x - ch] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[y * stride + x] = v & 0xff;
    }
  }
  // normalise to RGBA
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const s = i * ch, d = i * 4;
    if (ch === 4) { rgba[d] = px[s]; rgba[d + 1] = px[s + 1]; rgba[d + 2] = px[s + 2]; rgba[d + 3] = px[s + 3]; }
    else if (ch === 3) { rgba[d] = px[s]; rgba[d + 1] = px[s + 1]; rgba[d + 2] = px[s + 2]; rgba[d + 3] = 255; }
    else if (ch === 2) { rgba[d] = rgba[d + 1] = rgba[d + 2] = px[s]; rgba[d + 3] = px[s + 1]; }
    else { rgba[d] = rgba[d + 1] = rgba[d + 2] = px[s]; rgba[d + 3] = 255; }
  }
  return { w, h, data: rgba };
}

/* ---------- PNG encode ---------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function encodePng({ w, h, data }, { opaque = false } = {}) {
  const ch = opaque ? 3 : 4;
  const stride = w * ch;
  const raw = Buffer.alloc(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4, d = y * (stride + 1) + 1 + x * ch;
      raw[d] = data[s]; raw[d + 1] = data[s + 1]; raw[d + 2] = data[s + 2];
      if (!opaque) raw[d + 3] = data[s + 3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = opaque ? 2 : 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------- resize (box filter, premultiplied) ---------- */
function resize(img, tw, th) {
  const out = Buffer.alloc(tw * th * 4);
  const sx = img.w / tw, sy = img.h / th;
  for (let y = 0; y < th; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.ceil((y + 1) * sy));
    for (let x = 0; x < tw; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.ceil((x + 1) * sx));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < Math.min(y1, img.h); yy++) {
        for (let xx = x0; xx < Math.min(x1, img.w); xx++) {
          const s = (yy * img.w + xx) * 4, al = img.data[s + 3] / 255;
          r += img.data[s] * al; g += img.data[s + 1] * al; b += img.data[s + 2] * al;
          a += img.data[s + 3]; n++;
        }
      }
      const d = (y * tw + x) * 4;
      const am = a / n;
      const un = am > 0 ? 255 / a : 0;
      out[d] = Math.round(r * un); out[d + 1] = Math.round(g * un);
      out[d + 2] = Math.round(b * un); out[d + 3] = Math.round(am);
    }
  }
  return { w: tw, h: th, data: out };
}

/* ---------- squircle mask (Apple-style superellipse) ---------- */
function squircleAlpha(size, n = 5) {
  // 4x4 supersampled coverage of |x|^n + |y|^n <= 1 over the unit square.
  const a = new Float32Array(size * size);
  const S = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hit = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const u = ((x + (sx + 0.5) / S) / size) * 2 - 1;
          const v = ((y + (sy + 0.5) / S) / size) * 2 - 1;
          if (Math.abs(u) ** n + Math.abs(v) ** n <= 1) hit++;
        }
      }
      a[y * size + x] = hit / (S * S);
    }
  }
  return a;
}
function applySquircle(img) {
  const a = squircleAlpha(img.w);
  const out = Buffer.from(img.data);
  for (let i = 0; i < img.w * img.h; i++) out[i * 4 + 3] = Math.round(out[i * 4 + 3] * a[i]);
  return { w: img.w, h: img.h, data: out };
}

/* ---------- ICO ---------- */
function encodeIco(pngs) {
  const dir = Buffer.alloc(6 + 16 * pngs.length);
  dir.writeUInt16LE(0, 0); dir.writeUInt16LE(1, 2); dir.writeUInt16LE(pngs.length, 4);
  let offset = dir.length;
  pngs.forEach(({ size, buf }, i) => {
    const e = 6 + i * 16;
    dir[e] = size >= 256 ? 0 : size;
    dir[e + 1] = size >= 256 ? 0 : size;
    dir[e + 2] = 0; dir[e + 3] = 0;
    dir.writeUInt16LE(1, e + 4); dir.writeUInt16LE(32, e + 6);
    dir.writeUInt32LE(buf.length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += buf.length;
  });
  return Buffer.concat([dir, ...pngs.map((p) => p.buf)]);
}

/* ================= run ================= */
const icon = decodePng(path.join(ROOT, 'mobile/assets/icon.png'));
const wordmark = decodePng(path.join(ROOT, 'mobile/assets/calen-wordmark.png'));

// 1. Opaque square rasters — iOS masks apple-touch-icon itself; PWA icons stay square.
for (const [name, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) {
  fs.writeFileSync(path.join(OUT, name), encodePng(resize(icon, size, size), { opaque: true }));
}
// 2. Rounded rasters for the browser tab (an app-shaped tab icon, not a white square).
const icoPngs = [16, 32, 48].map((size) => ({ size, buf: encodePng(applySquircle(resize(icon, size, size))) }));
fs.writeFileSync(path.join(OUT, 'favicon.ico'), encodeIco(icoPngs));

// 3. Vector favicon: the app icon's "31" (the same outline the original icon
// was drawn from) in white on the near-black tile, with the SI Master App
// slash cut through it — kept as a vector constant rather than traced, so the
// cut stays crisp at every size.
const MARK_31 = 'M368 213L407 213L433 216L465 224L492 236L521 256L538 273L556 299L568 327L575 362L575 397L567 434L558 454L546 471L529 487L510 499L532 516L546 530L560 549L572 574L581 611L583 654L578 686L567 716L545 749L530 764L505 782L486 792L457 802L401 810L336 806L287 792L262 779L241 764L226 750L210 729L199 708L192 688L185 650L185 628L189 626L299 627L305 662L315 681L335 698L364 708L403 709L427 703L441 695L452 684L463 665L468 643L466 616L456 590L440 572L418 559L397 553L382 551L315 551L313 548L313 460L315 457L377 457L411 452L438 439L456 419L462 403L464 381L459 356L449 338L434 324L419 317L398 313L363 315L339 323L317 341L306 364L303 388L195 389L192 387L195 348L205 314L221 285L247 257L273 239L299 227L330 218L367 214ZM690 223L799 223L803 226L802 798L689 799L687 797L687 355L682 352L603 353L589 352L587 348L590 336L681 230L689 224Z';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" role="img" aria-label="Calen">
<defs><mask id="cut"><rect width="1024" height="1024" fill="#fff"/><line x1="192" y1="864" x2="864" y2="160" stroke="#000" stroke-width="48"/></mask></defs>
<rect width="1024" height="1024" rx="228" fill="#0a0a0a"/>
<path fill="#fff" mask="url(#cut)" d="${MARK_31}"/>
</svg>
`;
fs.writeFileSync(path.join(OUT, 'icon.svg'), svg);

// 4. Open Graph card: app icon + white wordmark on a flat dark field, one
// step lighter than the icon's near-black tile so the tile still reads.
const OW = 1200, OH = 630;
const og = Buffer.alloc(OW * OH * 4);
for (let i = 0; i < OW * OH; i++) {
  og[i * 4] = 0x1c; og[i * 4 + 1] = 0x1c; og[i * 4 + 2] = 0x1e; og[i * 4 + 3] = 255;
}
function blit(dst, dw, dh, src, ox, oy) {
  for (let y = 0; y < src.h; y++) {
    for (let x = 0; x < src.w; x++) {
      const px = ox + x, py = oy + y;
      if (px < 0 || py < 0 || px >= dw || py >= dh) continue;
      const s = (y * src.w + x) * 4, dd = (py * dw + px) * 4;
      const a = src.data[s + 3] / 255;
      if (a <= 0) continue;
      for (let k = 0; k < 3; k++) dst[dd + k] = Math.round(dst[dd + k] * (1 - a) + src.data[s + k] * a);
    }
  }
}
// crop the wordmark to its ink so the stack centres on the glyphs, not the canvas
let wx0 = wordmark.w, wx1 = 0, wy0 = wordmark.h, wy1 = 0;
for (let y = 0; y < wordmark.h; y++) {
  for (let x = 0; x < wordmark.w; x++) {
    if (wordmark.data[(y * wordmark.w + x) * 4 + 3] > 8) {
      if (x < wx0) wx0 = x; if (x > wx1) wx1 = x;
      if (y < wy0) wy0 = y; if (y > wy1) wy1 = y;
    }
  }
}
const cw = wx1 - wx0 + 1, chh = wy1 - wy0 + 1;
const cropped = { w: cw, h: chh, data: Buffer.alloc(cw * chh * 4) };
for (let y = 0; y < chh; y++) {
  wordmark.data.copy(cropped.data, y * cw * 4, ((y + wy0) * wordmark.w + wx0) * 4, ((y + wy0) * wordmark.w + wx1 + 1) * 4);
}
const mark = applySquircle(resize(icon, 200, 200));
const wmW = 440, wmH = Math.round((chh / cw) * wmW);
const wm = resize(cropped, wmW, wmH);
const gap = 56;
const totalH = mark.h + gap + wmH;
const top = Math.round((OH - totalH) / 2);
blit(og, OW, OH, mark, Math.round((OW - mark.w) / 2), top);
blit(og, OW, OH, wm, Math.round((OW - wmW) / 2), top + mark.h + gap);
fs.writeFileSync(path.join(OUT, 'og-image.png'), encodePng({ w: OW, h: OH, data: og }, { opaque: true }));

console.log('written:', fs.readdirSync(OUT).join(' '));
