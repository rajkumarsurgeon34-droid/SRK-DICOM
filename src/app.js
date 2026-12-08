'use strict';
/* SRK DICOM — DICOM viewer by Dr. M. Rajkumar. Inspired by Weasis (nroduit/Weasis). */
const V = window.SRKV;
const $ = s => document.querySelector(s);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const IS_NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

/* ======================= state ======================= */
const S = {
  series: [], seen: new Set(), vps: [], active: 0, tool: 'wl', layout: '1x1',
  anon: false, smooth: true, overlays: true, mpr: null, cine: null, cineFps: 12, ann: new Map(), prevLayout: null
};

/* ======================= small UI helpers ======================= */
let toastT = 0;
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.style.display = 'block';
  clearTimeout(toastT); if (ms) toastT = setTimeout(() => t.style.display = 'none', ms);
}
function closePops() { document.querySelectorAll('.pop').forEach(p => p.remove()); }
function popup(anchor, items) {
  closePops();
  const p = document.createElement('div'); p.className = 'pop';
  items.forEach(it => {
    if (it.head) { const h = document.createElement('div'); h.className = 'ph'; h.textContent = it.head; p.appendChild(h); return; }
    const b = document.createElement('button');
    b.innerHTML = `<b style="font-weight:600">${it.label}</b>${it.hint ? `<span>${it.hint}</span>` : ''}`;
    b.onclick = e => { e.stopPropagation(); closePops(); it.run(); };
    p.appendChild(b);
  });
  document.body.appendChild(p);
  const r = anchor.getBoundingClientRect(), pr = p.getBoundingClientRect();
  let x = r.left, y = r.top - pr.height - 6;
  if (y < 8) y = r.bottom + 6;
  x = clamp(x, 8, innerWidth - pr.width - 8);
  y = clamp(y, 8, innerHeight - pr.height - 8);
  p.style.left = x + 'px'; p.style.top = y + 'px';
  setTimeout(() => document.addEventListener('pointerdown', function h(e) { if (!p.contains(e.target)) { closePops(); document.removeEventListener('pointerdown', h, true); } }, true), 0);
}
function openModal(id) { $(id).classList.add('show'); }
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('.modal').classList.remove('show'));
document.querySelectorAll('.modal').forEach(m => m.addEventListener('pointerdown', e => { if (e.target === m) m.classList.remove('show'); }));

/* ======================= DICOM parsing ======================= */
const TS = {
  IMPLICIT: '1.2.840.10008.1.2', EXPLICIT_LE: '1.2.840.10008.1.2.1', DEFLATE: '1.2.840.10008.1.2.1.99', EXPLICIT_BE: '1.2.840.10008.1.2.2',
  JPEG_BASE: '1.2.840.10008.1.2.4.50', JPEG_EXT: '1.2.840.10008.1.2.4.51', JPEG_LL: '1.2.840.10008.1.2.4.57', JPEG_LL1: '1.2.840.10008.1.2.4.70',
  JLS: '1.2.840.10008.1.2.4.80', JLS_NL: '1.2.840.10008.1.2.4.81', J2K_LL: '1.2.840.10008.1.2.4.90', J2K: '1.2.840.10008.1.2.4.91',
  HTJ2K_LL: '1.2.840.10008.1.2.4.201', HTJ2K_RPCL: '1.2.840.10008.1.2.4.202', HTJ2K: '1.2.840.10008.1.2.4.203', RLE: '1.2.840.10008.1.2.5'
};
const TS_NAME = {
  [TS.IMPLICIT]: 'Implicit LE', [TS.EXPLICIT_LE]: 'Explicit LE', [TS.DEFLATE]: 'Deflate', [TS.EXPLICIT_BE]: 'Explicit BE',
  [TS.JPEG_BASE]: 'JPEG', [TS.JPEG_EXT]: 'JPEG ext', [TS.JPEG_LL]: 'JPEG lossless', [TS.JPEG_LL1]: 'JPEG lossless',
  [TS.JLS]: 'JPEG-LS', [TS.JLS_NL]: 'JPEG-LS near-lossless', [TS.J2K_LL]: 'JPEG 2000 lossless', [TS.J2K]: 'JPEG 2000',
  [TS.HTJ2K_LL]: 'HTJ2K', [TS.HTJ2K_RPCL]: 'HTJ2K', [TS.HTJ2K]: 'HTJ2K', [TS.RLE]: 'RLE'
};
function inflater(byteArray, position) {
  const inflated = V.inflateSync(byteArray.subarray(position));
  const out = new Uint8Array(position + inflated.length);
  out.set(byteArray.subarray(0, position)); out.set(inflated, position); return out;
}
// Some files declare explicit VR but are encoded implicit — re-read the body as implicit VR
function parseImplicitBody(bytes) {
  const P = V.dicomParser, meta = P.readPart10Header(bytes);
  const bs = new P.ByteStream(P.littleEndianByteArrayParser, bytes, meta.position);
  const ds = new P.DataSet(P.littleEndianByteArrayParser, bytes, {});
  P.parseDicomDataSetImplicit(ds, bs, bytes.length, {});
  Object.assign(ds.elements, meta.elements);
  if (!ds.elements.x7fe00010) throw new Error('no pixel data');
  return ds;
}
function parseDicom(bytes) {
  const hasPreamble = bytes.length > 132 && bytes[128] === 68 && bytes[129] === 73 && bytes[130] === 67 && bytes[131] === 77;
  if (hasPreamble) {
    try { return V.dicomParser.parseDicom(bytes, { inflater }); }
    catch (e) {
      if (e && e.dataSet && e.dataSet.elements.x7fe00010) return e.dataSet;
      try { return parseImplicitBody(bytes); } catch (e2) { /* fall through */ }
      throw new Error((e && (e.exception || e.message)) || String(e));
    }
  }
  // headerless (old ACR-NEMA style / no meta) — try implicit then explicit little endian
  for (const ts of [TS.IMPLICIT, TS.EXPLICIT_LE]) {
    try {
      const ds = V.dicomParser.parseDicom(bytes, { TransferSyntaxUID: ts });
      if (ds.elements.x7fe00010 && ds.elements.x00280010) return ds;
    } catch (e) { if (e && e.dataSet && e.dataSet.elements.x7fe00010 && e.dataSet.elements.x00280010) return e.dataSet; }
  }
  return null;
}
const sv = (ds, t) => { try { const v = ds.string(t); return v == null ? '' : v.trim(); } catch (e) { return ''; } };
const nv = (ds, t, i = 0) => { const s = sv(ds, t); if (!s) return undefined; const v = parseFloat(s.split('\\')[i]); return isFinite(v) ? v : undefined; };
const nvs = (ds, t) => { const s = sv(ds, t); if (!s) return null; const a = s.split('\\').map(parseFloat); return a.every(isFinite) ? a : null; };
const us = (ds, t) => { const el = ds.elements[t]; if (!el) return undefined; try { return ds.uint16(t); } catch (e) { return undefined; } };
function fgItem(ds, frame, seqTag) {
  const pf = ds.elements.x52009230 && ds.elements.x52009230.items && ds.elements.x52009230.items[frame];
  const a = pf && pf.dataSet.elements[seqTag] && pf.dataSet.elements[seqTag].items && pf.dataSet.elements[seqTag].items[0];
  if (a) return a.dataSet;
  const sh = ds.elements.x52009229 && ds.elements.x52009229.items && ds.elements.x52009229.items[0];
  const b = sh && sh.dataSet.elements[seqTag] && sh.dataSet.elements[seqTag].items && sh.dataSet.elements[seqTag].items[0];
  return b ? b.dataSet : null;
}
function pn(s) { return (s || '').replace(/\^+/g, ' ').replace(/=.*$/, '').trim(); }
function fmtDate(d) { return d && d.length === 8 ? `${d.slice(6, 8)}-${d.slice(4, 6)}-${d.slice(0, 4)}` : (d || ''); }

function buildImages(ds, name) {
  const pe = ds.elements.x7fe00010; if (!pe) return [];
  const rows = us(ds, 'x00280010'), cols = us(ds, 'x00280011'); if (!rows || !cols) return [];
  const nF = Math.max(1, parseInt(sv(ds, 'x00280008') || '1', 10) || 1);
  const ts = sv(ds, 'x00020010') || TS.IMPLICIT;
  const meta = {
    patientName: pn(sv(ds, 'x00100010')), patientId: sv(ds, 'x00100020'), birth: sv(ds, 'x00100030'), sex: sv(ds, 'x00100040'), age: sv(ds, 'x00101010'),
    studyUID: sv(ds, 'x0020000d') || 'study', studyDesc: sv(ds, 'x00081030'), studyDate: sv(ds, 'x00080020'), institution: sv(ds, 'x00080080'),
    seriesUID: sv(ds, 'x0020000e') || ('file:' + name), seriesDesc: sv(ds, 'x0008103e'), seriesNum: sv(ds, 'x00200011'), modality: sv(ds, 'x00080060') || 'OT',
    sop: sv(ds, 'x00080018') || name, ts
  };
  const common = {
    ds, name, rows, cols, nFrames: nF, ts, meta, modality: meta.modality,
    spp: us(ds, 'x00280002') || 1, photo: (sv(ds, 'x00280004') || 'MONOCHROME2').toUpperCase(), planar: us(ds, 'x00280006') || 0,
    bitsA: us(ds, 'x00280100') || 16, bitsS: us(ds, 'x00280101') || us(ds, 'x00280100') || 16, pixRep: us(ds, 'x00280103') || 0,
    bigEndian: ts === TS.EXPLICIT_BE, inst: parseInt(sv(ds, 'x00200013') || '0', 10) || 0
  };
  const out = [];
  for (let f = 0; f < nF; f++) {
    const pm = fgItem(ds, f, 'x00289110'), pp = fgItem(ds, f, 'x00209113'), po = fgItem(ds, f, 'x00209116'),
      pv = fgItem(ds, f, 'x00289145'), vl = fgItem(ds, f, 'x00289132');
    let sp = (pm && nvs(pm, 'x00280030')) || nvs(ds, 'x00280030') || nvs(ds, 'x00181164');
    const img = Object.assign({}, common, {
      frame: f, key: meta.sop + '#' + f,
      rowSp: sp ? sp[0] : 1, colSp: sp ? (sp[1] || sp[0]) : 1, spacingKnown: !!sp,
      ipp: (pp && nvs(pp, 'x00200032')) || nvs(ds, 'x00200032'),
      iop: (po && nvs(po, 'x00200037')) || nvs(ds, 'x00200037'),
      thick: (pm && nv(pm, 'x00180050')) ?? nv(ds, 'x00180050'),
      sliceLoc: nv(ds, 'x00201041'),
      slope: (pv && nv(pv, 'x00281053')) ?? nv(ds, 'x00281053') ?? 1,
      intercept: (pv && nv(pv, 'x00281052')) ?? nv(ds, 'x00281052') ?? 0,
      wc: (vl && nv(vl, 'x00281050')) ?? nv(ds, 'x00281050'),
      ww: (vl && nv(vl, 'x00281051')) ?? nv(ds, 'x00281051')
    });
    if (img.slope === 0) img.slope = 1;
    if (img.iop && img.iop.length !== 6) img.iop = null;
    if (img.ipp && img.ipp.length !== 3) img.ipp = null;
    out.push(img);
  }
  return out;
}

/* ======================= pixel decoding ======================= */
let ojp = null, charls = null;
const getOJP = () => ojp || (ojp = OpenJPEGJS());
const getCharLS = () => charls || (charls = CharLS());

function encFrame(img) {
  const ds = img.ds, el = ds.elements.x7fe00010, P = V.dicomParser;
  if (img.nFrames === 1) return P.readEncapsulatedPixelDataFromFragments(ds, el, 0, el.fragments.length);
  if (el.basicOffsetTable && el.basicOffsetTable.length) return P.readEncapsulatedImageFrame(ds, el, img.frame);
  if (el.fragments.length === img.nFrames) return P.readEncapsulatedPixelDataFromFragments(ds, el, img.frame, 1);
  const bot = P.createJPEGBasicOffsetTable(ds, el);
  return P.readEncapsulatedImageFrame(ds, el, img.frame, bot);
}
function nativeFrame(img) {
  const ds = img.ds, el = ds.elements.x7fe00010, ba = ds.byteArray, n = img.rows * img.cols;
  if (img.bitsA === 1) {
    const out = new Uint8Array(n), sb = img.frame * n;
    for (let i = 0; i < n; i++) { const b = sb + i; out[i] = (ba[el.dataOffset + (b >> 3)] >> (b & 7)) & 1; }
    return out;
  }
  const bpp = img.bitsA / 8;
  const fb = img.photo === 'YBR_FULL_422' ? n * 2 * bpp : n * img.spp * bpp;
  const start = el.dataOffset + img.frame * fb;
  if (start + fb > ba.length) throw new Error('Pixel data is truncated');
  const bytes = ba.slice(start, start + fb);
  if (img.bigEndian && bpp === 1 && el.vr !== 'OB') { for (let i = 0; i + 1 < bytes.length; i += 2) { const t = bytes[i]; bytes[i] = bytes[i + 1]; bytes[i + 1] = t; } }
  if (img.bigEndian && bpp > 1) {
    for (let i = 0; i < bytes.length; i += bpp) for (let a = 0, b = bpp - 1; a < b; a++, b--) { const t = bytes[i + a]; bytes[i + a] = bytes[i + b]; bytes[i + b] = t; }
  }
  return bytes;
}
function decodeRLE(src, img) {
  const bps = img.bitsA / 8, spp = img.spp, n = img.rows * img.cols;
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const nseg = dv.getUint32(0, true), offs = [];
  for (let i = 0; i < nseg; i++) offs.push(dv.getUint32(4 + 4 * i, true));
  const out = new Uint8Array(n * spp * bps), stride = spp * bps;
  for (let s = 0; s < nseg; s++) {
    const sample = Math.floor(s / bps), byteIn = bps - 1 - (s % bps);
    let p = offs[s]; const end = s + 1 < nseg ? offs[s + 1] : src.length;
    let o = 0; const base = sample * bps + byteIn;
    while (o < n && p < end) {
      const h = (src[p++] << 24) >> 24;
      if (h >= 0) { for (let k = 0; k <= h && o < n; k++) { out[base + o * stride] = src[p++]; o++; } }
      else if (h !== -128) { const v = src[p++]; for (let k = 0; k < 1 - h && o < n; k++) { out[base + o * stride] = v; o++; } }
    }
  }
  return out;
}
async function wasmDecode(modP, cls, bytes) {
  const m = await modP; const d = new m[cls]();
  try {
    const buf = d.getEncodedBuffer(bytes.length); buf.set(bytes); d.decode();
    const fi = d.getFrameInfo(), im = cls === 'JpegLSDecoder' ? d.getInterleaveMode() : 2;
    return { fi, im, bytes: new Uint8Array(d.getDecodedBuffer()) };
  } finally { d.delete(); }
}
// Returns { bytes (LE samples, interleaved), color:boolean, photo }
async function frameSamples(img) {
  const ts = img.ts;
  if (img.pixDirect) return null;
  if ([TS.IMPLICIT, TS.EXPLICIT_LE, TS.EXPLICIT_BE, TS.DEFLATE].includes(ts) || !img.ds.elements.x7fe00010.encapsulatedPixelData) {
    let b = nativeFrame(img);
    if (img.spp === 3 && img.planar === 1 && img.bitsA === 8) {
      const n = img.rows * img.cols, o = new Uint8Array(n * 3);
      for (let i = 0; i < n; i++) { o[i * 3] = b[i]; o[i * 3 + 1] = b[n + i]; o[i * 3 + 2] = b[2 * n + i]; }
      b = o;
    }
    return { bytes: b, photo: img.photo };
  }
  const enc = encFrame(img);
  if (ts === TS.RLE) return { bytes: decodeRLE(enc, img), photo: img.photo };
  if (ts === TS.JPEG_BASE || ts === TS.JPEG_EXT) {
    if (img.bitsA > 8) { // 12-bit extended JPEG
      const j = new V.JpegImage12(); j.parse(enc); j.colorTransform = false;
      const d16 = j.getData16(img.cols, img.rows);
      return { bytes: new Uint8Array(d16.buffer, d16.byteOffset, d16.byteLength), photo: img.photo };
    }
    const r = V.jpegDecode(enc, { useTArray: true, formatAsRGBA: false, colorTransform: img.photo === 'RGB' ? false : undefined });
    return { bytes: r.data, photo: img.spp === 3 ? 'RGB' : img.photo, eightBit: true };
  }
  if (ts === TS.JPEG_LL || ts === TS.JPEG_LL1) {
    const dec = new V.LosslessDecoder();
    const buf = enc.buffer.slice(enc.byteOffset, enc.byteOffset + enc.byteLength);
    const out = dec.decompress(buf, 0, buf.byteLength);
    return { bytes: new Uint8Array(out.buffer || out), photo: img.spp === 3 ? 'RGB' : img.photo };
  }
  if (ts === TS.JLS || ts === TS.JLS_NL) {
    const r = await wasmDecode(getCharLS(), 'JpegLSDecoder', enc);
    let b = r.bytes;
    if (r.fi.componentCount === 3 && r.im === 0) { // planar -> interleaved
      const n = r.fi.width * r.fi.height, o = new Uint8Array(n * 3);
      for (let i = 0; i < n; i++) { o[i * 3] = b[i]; o[i * 3 + 1] = b[n + i]; o[i * 3 + 2] = b[2 * n + i]; } b = o;
    }
    return { bytes: b, photo: img.spp === 3 ? 'RGB' : img.photo };
  }
  if ([TS.J2K, TS.J2K_LL, TS.HTJ2K, TS.HTJ2K_LL, TS.HTJ2K_RPCL].includes(ts)) {
    const r = await wasmDecode(getOJP(), 'J2KDecoder', enc);
    return { bytes: r.bytes, photo: img.spp === 3 ? 'RGB' : img.photo };
  }
  throw new Error('Unsupported compression: ' + (TS_NAME[ts] || ts));
}

// Convert to display-ready pixels: {gray: Float32Array, min, max} or {rgba: Uint8ClampedArray}
async function computePixels(img) {
  if (img.pixDirect) return img.pixDirect;
  const r = await frameSamples(img);
  const n = img.rows * img.cols, b = r.bytes, photo = r.photo;
  if (photo === 'PALETTE COLOR') return { rgba: paletteToRGBA(img, b, n) };
  if (img.spp === 3 || photo === 'RGB' || photo.startsWith('YBR')) {
    const rgba = new Uint8ClampedArray(n * 4);
    if (photo === 'YBR_FULL_422' && !r.eightBit && b.length === n * 2) {
      for (let i = 0, p = 0; i < n; i += 2, p += 4) {
        const y1 = b[p], y2 = b[p + 1], cb = b[p + 2] - 128, cr = b[p + 3] - 128;
        for (const [k, y] of [[i, y1], [i + 1, y2]]) { const j = k * 4; rgba[j] = y + 1.402 * cr; rgba[j + 1] = y - 0.344136 * cb - 0.714136 * cr; rgba[j + 2] = y + 1.772 * cb; rgba[j + 3] = 255; }
      }
      return { rgba };
    }
    const bps = r.eightBit ? 1 : Math.max(1, Math.round(b.length / (n * 3))), hi = bps - 1; // take most significant byte of each sample
    const ybr = photo === 'YBR_FULL' && !r.eightBit;
    for (let i = 0; i < n; i++) {
      let R, G, B;
      const q = i * 3 * bps + hi; R = b[q]; G = b[q + bps]; B = b[q + 2 * bps];
      if (ybr) { const y = R, cb = G - 128, cr = B - 128; R = y + 1.402 * cr; G = y - 0.344136 * cb - 0.714136 * cr; B = y + 1.772 * cb; }
      const j = i * 4; rgba[j] = R; rgba[j + 1] = G; rgba[j + 2] = B; rgba[j + 3] = 255;
    }
    return { rgba };
  }
  // grayscale
  const gray = new Float32Array(n);
  const { slope, intercept } = img;
  let bitsA = r.eightBit ? 8 : img.bitsA, bitsS = r.eightBit ? 8 : Math.min(img.bitsS, bitsA);
  if (img.bitsA === 1) { for (let i = 0; i < n; i++) gray[i] = b[i] * slope + intercept; }
  else if (bitsA === 8) {
    const mask = (1 << bitsS) - 1, sign = 1 << (bitsS - 1), signed = img.pixRep === 1;
    for (let i = 0; i < n; i++) { let v = b[i] & mask; if (signed && (v & sign)) v -= (mask + 1); gray[i] = v * slope + intercept; }
  } else if (bitsA === 16) {
    const a = new Uint16Array(b.buffer, b.byteOffset, Math.min(n, b.byteLength >> 1));
    const mask = bitsS >= 16 ? 0xffff : (1 << bitsS) - 1, sign = 1 << (bitsS - 1), signed = img.pixRep === 1, full = mask + 1;
    for (let i = 0; i < a.length; i++) { let v = a[i] & mask; if (signed && (v & sign)) v -= full; gray[i] = v * slope + intercept; }
  } else if (bitsA === 32) {
    const a = img.pixRep === 1 ? new Int32Array(b.buffer, b.byteOffset, n) : new Uint32Array(b.buffer, b.byteOffset, n);
    for (let i = 0; i < n; i++) gray[i] = a[i] * slope + intercept;
  } else throw new Error('Unsupported bits allocated: ' + bitsA);
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < n; i++) { const v = gray[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
  return { gray, min: mn, max: mx };
}
function paletteToRGBA(img, idx, n) {
  const ds = img.ds, rgba = new Uint8ClampedArray(n * 4);
  const lut = ['1', '2', '3'].map(c => {
    const de = ds.elements['x0028110' + c];
    const desc = [0, 1, 2].map(i => { try { return ds.uint16('x0028110' + c, i); } catch (e) { return 0; } });
    const ent = desc[0] === 0 ? 65536 : desc[0], first = desc[1], bits = desc[2] || 16;
    const el = ds.elements['x0028120' + c];
    let data;
    if (el) { const raw = ds.byteArray.slice(el.dataOffset, el.dataOffset + el.length); data = bits === 8 && el.length === ent ? raw : new Uint16Array(raw.buffer, 0, raw.byteLength >> 1); }
    return { ent, first, bits, data, de };
  });
  const sixteen = img.bitsA === 16, a16 = sixteen ? new Uint16Array(idx.buffer, idx.byteOffset, n) : null;
  for (let i = 0; i < n; i++) {
    const v = sixteen ? a16[i] : idx[i], j = i * 4;
    for (let c = 0; c < 3; c++) {
      const L = lut[c]; if (!L.data) continue;
      const k = clamp(v - L.first, 0, L.data.length - 1); const x = L.data[k];
      rgba[j + c] = L.bits === 8 ? (x > 255 ? x >> 8 : x) : x >> 8;
    }
    rgba[j + 3] = 255;
  }
  return { rgba }.rgba;
}

// LRU pixel cache
const pixCache = new Map(); let pixBytes = 0; const PIX_BUDGET = (navigator.deviceMemory && navigator.deviceMemory <= 4 ? 160 : 320) * 1048576;
async function getPixels(img) {
  if (img.pixDirect) return img.pixDirect;
  if (img.virtual) return img.getPix();
  const c = pixCache.get(img.key);
  if (c) { pixCache.delete(img.key); pixCache.set(img.key, c); return c.p; }
  if (img._pending) return img._pending;
  img._pending = computePixels(img).then(p => {
    const sz = (p.gray || p.rgba).byteLength; pixCache.set(img.key, { p, sz }); pixBytes += sz;
    for (const [k, v] of pixCache) { if (pixBytes <= PIX_BUDGET) break; pixCache.delete(k); pixBytes -= v.sz; }
    img._pending = null; return p;
  }, e => { img._pending = null; img.error = e.message || String(e); throw e; });
  return img._pending;
}
function defaultWL(img, p) {
  if (p.rgba) return [128, 256];
  if (img.ww > 0 && img.wc != null) return [img.wc, img.ww];
  if (img.modality === 'CT') return [40, 400];
  const w = Math.max(1, p.max - p.min); return [p.min + w / 2, w];
}

/* ======================= series management ======================= */
function sortSeries(se) {
  const im = se.images, first = im[0];
  const geo = first.iop && im.every(i => i.ipp && i.iop);
  if (geo) {
    const r = first.iop.slice(0, 3), c = first.iop.slice(3, 6);
    const nrm = [r[1] * c[2] - r[2] * c[1], r[2] * c[0] - r[0] * c[2], r[0] * c[1] - r[1] * c[0]];
    se.normal = nrm;
    im.forEach(i => i._pos = i.ipp[0] * nrm[0] + i.ipp[1] * nrm[1] + i.ipp[2] * nrm[2]);
    im.sort((a, b) => (b._pos - a._pos) || (a.inst - b.inst) || (a.frame - b.frame));
  } else {
    se.normal = null;
    im.sort((a, b) => (a.inst - b.inst) || (a.frame - b.frame));
  }
}
function addImages(imgs) {
  for (const img of imgs) {
    if (S.seen.has(img.key)) continue; S.seen.add(img.key);
    let se = S.series.find(s => s.uid === img.meta.seriesUID && s.rows === img.rows && s.cols === img.cols);
    if (!se) {
      se = { uid: img.meta.seriesUID, rows: img.rows, cols: img.cols, meta: img.meta, images: [], id: 's' + S.series.length };
      S.series.push(se);
    }
    se.images.push(img);
  }
  S.series.forEach(sortSeries);
  S.series.sort((a, b) => (a.meta.studyUID < b.meta.studyUID ? -1 : a.meta.studyUID > b.meta.studyUID ? 1 : 0) || ((+a.meta.seriesNum || 0) - (+b.meta.seriesNum || 0)));
}

async function readEntries(entry, out) {
  if (entry.isFile) { await new Promise(res => entry.file(f => { out.push(f); res(); }, res)); return; }
  if (entry.isDirectory) {
    const rd = entry.createReader();
    for (;;) {
      const batch = await new Promise(res => rd.readEntries(res, () => res([])));
      if (!batch.length) break;
      for (const e of batch) await readEntries(e, out);
    }
  }
}
let loading = false;
async function loadFiles(files) {
  if (!files || !files.length) return;
  if (loading) { toast('Still loading, please wait…'); return; }
  loading = true;
  const list = []; // {name, bytes}
  let done = 0, okFiles = 0, bad = 0, total = files.length;
  try {
    for (const f of files) {
      done++;
      if (done % 5 === 0 || done === total) toast(`Reading ${done} / ${total}…`, 0);
      let bytes;
      try { bytes = new Uint8Array(await f.arrayBuffer()); } catch (e) { bad++; continue; }
      if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4) {
        try {
          const z = V.unzipSync(bytes);
          for (const [nm, b] of Object.entries(z)) if (b.length > 132 && !nm.endsWith('/')) list.push({ name: nm, bytes: b });
          total += Object.keys(z).length;
        } catch (e) { bad++; }
        continue;
      }
      list.push({ name: f.webkitRelativePath || f.name, bytes });
    }
    const imgs = [];
    let i = 0;
    for (const it of list) {
      i++;
      if (i % 10 === 0) { toast(`Parsing ${i} / ${list.length}…`, 0); await new Promise(r => setTimeout(r)); }
      try {
        const ds = parseDicom(it.bytes);
        if (!ds) { bad++; continue; }
        const got = buildImages(ds, it.name);
        if (got.length) { okFiles++; imgs.push(...got); }
      } catch (e) { bad++; }
    }
    const before = S.series.length;
    addImages(imgs);
    renderSeriesList();
    if (!imgs.length) { toast(bad ? 'No DICOM images found in the selected files' : 'Nothing to open'); return; }
    // fill empty viewports
    S.vps.forEach((vp, k) => { if (!vp.series && !vp.plane) vp.setSeries(S.series[Math.min(before + k, S.series.length - 1)] || S.series[0]); });
    toast(`Opened ${imgs.length} image${imgs.length > 1 ? 's' : ''} in ${S.series.length} series` + (bad ? ` · ${bad} skipped` : ''));
    $('#side').classList.toggle('open', false);
  } finally { loading = false; }
}

/* ======================= demo phantom ======================= */
function makeDemo() {
  const N = 72, R = 256, C = 256, sp = 1.5, dz = 3;
  const meta = { patientName: 'SRK DEMO', patientId: 'DEMO-001', birth: '19800101', sex: 'O', age: '', studyUID: 'demo-study', studyDesc: 'Demo CT Abdomen (synthetic phantom)', studyDate: '20261208', institution: 'SRK DICOM', seriesUID: 'demo-series', seriesDesc: 'Axial 3 mm', seriesNum: '1', modality: 'CT', sop: 'demo', ts: 'synthetic' };
  const imgs = [];
  const E = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  for (let z = 0; z < N; z++) {
    const t = z / (N - 1); // 0 = top (chest) .. 1 = pelvis
    const g = new Float32Array(R * C); let mn = 1e9, mx = -1e9;
    for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
      let v = -1000;
      if (E(x, y, 128, 132, 108, 78)) v = -100;                   // body (fat)
      if (E(x, y, 128, 132, 100, 70)) v = 35;                     // soft tissue
      if (t < 0.35) { if (E(x, y, 88, 120, 34, 44 - 30 * t) || E(x, y, 168, 120, 34, 44 - 30 * t)) v = -850; } // lungs
      if (t > 0.25 && t < 0.62 && E(x, y, 92, 118, 42 * Math.sin(Math.PI * (t - 0.25) / 0.37) + 1, 30)) v = 62; // liver
      if (t > 0.3 && t < 0.55 && E(x, y, 170, 112, 22, 16)) v = 45; // spleen
      if (t > 0.45 && t < 0.72 && (E(x, y, 92, 160, 15, 20) || E(x, y, 164, 160, 15, 20))) v = 150; // kidneys (enhancing)
      if (E(x, y, 128, 166, 8, 8)) v = 220;                       // aorta (contrast)
      if (E(x, y, 145, 168, 9, 8)) v = 130;                        // IVC
      if (E(x, y, 128, 188, 15, 13)) v = 650;                      // vertebral body
      if (E(x, y, 128, 188, 10, 8.5)) v = 250;
      if (E(x, y, 128, 207, 5, 7)) v = 700;                        // posterior elements
      if (t > 0.6 && E(x, y, 118 + 30 * Math.sin(t * 20), 110, 14, 10)) v = -500 + (t > 0.8 ? 400 : 0); // bowel gas
      if (t > 0.8 && (E(x, y, 72, 160, 20, 26) || E(x, y, 184, 160, 20, 26))) v = 700; // iliac bones
      let hsh = (x * 374761393 + y * 668265263 + z * 2147483647) | 0; hsh = Math.imul(hsh ^ (hsh >>> 13), 1274126177); const n = (((hsh ^ (hsh >>> 16)) >>> 0) / 4294967296) * 24 - 12;
      v = Math.round(v + (v > -900 ? n : 0));
      g[y * C + x] = v; if (v < mn) mn = v; if (v > mx) mx = v;
    }
    imgs.push({
      key: 'demo#' + z, rows: R, cols: C, nFrames: 1, frame: 0, ts: 'synthetic', meta, modality: 'CT', spp: 1, photo: 'MONOCHROME2', bitsA: 16, bitsS: 12, pixRep: 1,
      rowSp: sp, colSp: sp, spacingKnown: true, ipp: [-C * sp / 2, -R * sp / 2, -z * dz], iop: [1, 0, 0, 0, 1, 0], thick: dz, sliceLoc: -z * dz,
      slope: 1, intercept: -1024, wc: 40, ww: 400, inst: z + 1, name: 'demo', pixDirect: { gray: g, min: mn, max: mx }
    });
  }
  return imgs;
}

/* ======================= viewport ======================= */
const PRESETS = [
  ['Default (from image)', null], ['Auto (full range)', 'auto'], ['Abdomen', [40, 400]], ['Liver', [60, 160]], ['Mediastinum', [50, 350]],
  ['Lung', [-600, 1500]], ['Bone', [400, 1800]], ['Brain', [40, 80]], ['Subdural', [75, 215]], ['Stroke', [35, 40]], ['Angio', [300, 600]], ['Soft tissue', [50, 450]]
];
class VP {
  constructor(i) {
    this.i = i;
    const el = this.el = document.createElement('div'); el.className = 'vp';
    el.innerHTML = `<canvas></canvas><div class="hint">Open DICOM files or tap Demo</div><div class="ov tl"></div><div class="ov tr"></div><div class="ov bl"></div><div class="ov br"></div><div class="mk l"></div><div class="mk r"></div><div class="mk t"></div><div class="mk b"></div><div class="scrollbar"><i></i></div>`;
    this.cv = el.querySelector('canvas'); this.ctx = this.cv.getContext('2d');
    this.hint = el.querySelector('.hint'); this.ov = ['tl', 'tr', 'bl', 'br'].map(c => el.querySelector('.ov.' + c));
    this.mk = ['l', 'r', 't', 'b'].map(c => el.querySelector('.mk.' + c)); this.sb = el.querySelector('.scrollbar i');
    this.off = document.createElement('canvas'); this.offKey = '';
    this.series = null; this.idx = 0; this.plane = null; this.st = this.blank(); this.ptrs = new Map(); this.wheelAcc = 0;
    this.bind();
  }
  blank() { return { zoom: 1, panX: 0, panY: 0, rot: 0, flipH: false, flipV: false, invert: false, wc: 40, ww: 400, fit: true, wlInit: false }; }
  get img() { return this.plane ? S.mpr.image(this.plane) : (this.series ? this.series.images[this.idx] : null); }
  count() { return this.plane ? S.mpr.count(this.plane) : (this.series ? this.series.images.length : 0); }
  setSeries(se, idx) {
    this.plane = null; this.series = se; this.idx = idx != null ? idx : 0;
    this.st = this.blank(); this.offKey = ''; this.draw(); renderSeriesList();
  }
  setIndex(k) { const n = this.count(); if (!n) return; k = clamp(k, 0, n - 1); if (this.plane) S.mpr.setPos(this.plane, k); else this.idx = k; if (this.plane) drawAll(); else this.draw(); }
  scroll(d) { if (this.plane) this.setIndex(S.mpr.pos[this.plane] + d); else this.setIndex(this.idx + d); }
  curIndex() { return this.plane ? S.mpr.pos[this.plane] : this.idx; }
  aspect(img) { return img.rowSp / img.colSp; }
  matrix(img) {
    const W = this.cv.width, H = this.cv.height, st = this.st, a = this.aspect(img);
    if (st.fit) {
      let w = img.cols, h = img.rows * a; if (st.rot % 2) [w, h] = [h, w];
      st.zoom = Math.min(W / w, H / h) * 0.96; st.panX = 0; st.panY = 0;
    }
    return new DOMMatrix().translate(W / 2 + st.panX, H / 2 + st.panY).rotate(st.rot * 90)
      .scale(st.zoom * (st.flipH ? -1 : 1), st.zoom * a * (st.flipV ? -1 : 1)).translate(-img.cols / 2, -img.rows / 2);
  }
  toImg(sx, sy) { const img = this.img; if (!img) return null; const p = this.matrix(img).inverse().transformPoint(new DOMPoint(sx * this.dpr, sy * this.dpr)); return [p.x, p.y]; }
  resize() {
    const r = this.el.getBoundingClientRect(); this.dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width * this.dpr)), h = Math.max(1, Math.round(r.height * this.dpr));
    if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
  }
  draw() { if (this._raf) return; this._raf = requestAnimationFrame(() => { this._raf = 0; this.paint(); }); }
  async paint() {
    this.resize();
    const ctx = this.ctx, W = this.cv.width, H = this.cv.height, img = this.img;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    this.el.classList.toggle('active', S.vps[S.active] === this);
    this.hint.style.display = img ? 'none' : 'grid';
    const planeTag = this.el.querySelector('.plane'); if (planeTag) planeTag.remove();
    if (!img) { this.ov.forEach(o => o.textContent = ''); this.mk.forEach(m => m.textContent = ''); this.sb.style.display = 'none'; return; }
    let p;
    try { p = await getPixels(img); }
    catch (e) {
      ctx.fillStyle = '#ff8080'; ctx.font = `${16 * this.dpr}px sans-serif`; ctx.textAlign = 'center';
      ctx.fillText('Cannot display this image: ' + (e.message || e), W / 2, H / 2); this.overlay(img); return;
    }
    if (this.img !== img) return; // changed while decoding
    const st = this.st;
    if (!st.wlInit) { [st.wc, st.ww] = defaultWL(img, p); st.wlInit = true; }
    const inv = st.invert !== (img.photo === 'MONOCHROME1');
    const key = img.key + '|' + st.wc + '|' + st.ww + '|' + inv;
    if (this.offKey !== key) { paintTo(this.off, img, p, st.wc, st.ww, inv); this.offKey = key; }
    const m = this.matrix(img);
    ctx.setTransform(m); ctx.imageSmoothingEnabled = S.smooth && st.zoom * 1 < 4;
    ctx.drawImage(this.off, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.drawAnn(img, p, m);
    if (this.plane) this.drawCross(img, m);
    this.overlay(img);
    if (this.plane) { const t = document.createElement('div'); t.className = 'plane'; t.textContent = S.mpr.planeName(this.plane); t.style.color = PLANE_COLOR[this.plane]; this.el.appendChild(t); }
  }
  overlay(img) {
    const st = this.st, m = img.meta, n = this.count(), k = this.curIndex();
    const show = S.overlays, narrow = this.el.clientWidth < 400; this.el.classList.toggle('narrow', narrow);
    this.ov.forEach(o => o.style.display = show ? 'block' : 'none');
    this.mk.forEach(o => o.style.display = show ? 'block' : 'none');
    const name = S.anon ? 'Patient' : (m.patientName || '—');
    const age = m.age ? m.age.replace(/^0+/, '').replace('Y', ' y') : '';
    if (narrow) {
      this.ov[0].textContent = [name, [m.sex, age].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
      this.ov[1].textContent = m.seriesDesc || '';
    } else {
    this.ov[0].textContent = [name, S.anon ? '' : (m.patientId ? 'ID ' + m.patientId : ''), [m.sex, age].filter(Boolean).join(' · '), S.anon ? '' : (m.birth ? 'DOB ' + fmtDate(m.birth) : '')].filter(Boolean).join('\n');
    this.ov[1].textContent = [S.anon ? '' : m.institution, m.studyDesc, fmtDate(m.studyDate), (m.seriesNum ? 'Se ' + m.seriesNum + ' ' : '') + (m.seriesDesc || '')].filter(Boolean).join('\n');
    }
    const loc = img.virtual ? '' : (img.sliceLoc != null ? 'Loc ' + img.sliceLoc.toFixed(1) + ' mm' : '');
    this.ov[2].textContent = narrow ? `Im ${k + 1} / ${n}` : [`Im ${k + 1} / ${n}`, img.thick ? `Thk ${(+img.thick).toFixed(1)} mm  ${loc}` : loc, `${img.cols} × ${img.rows}  ${img.virtual ? 'MPR' : (TS_NAME[img.ts] || '')}`].filter(Boolean).join('\n');
    const z = Math.round(st.zoom * 100 / (window.devicePixelRatio || 1));
    this.ov[3].textContent = (narrow ? [`W ${Math.round(st.ww)} L ${Math.round(st.wc)}`] : [`W ${Math.round(st.ww)}  L ${Math.round(st.wc)}`, `Zoom ${z}%`, m.modality + (st.invert ? ' · inv' : '')]).join('\n');
    // orientation markers
    const lab = this.orient(img);
    ['l', 'r', 't', 'b'].forEach((s, i) => this.mk[i].textContent = lab ? lab[s] : '');
    // scrollbar
    if (n > 1) { this.sb.parentElement.style.display = 'block'; this.sb.style.display = 'block'; this.sb.style.height = Math.max(6, 100 / n) + '%'; this.sb.style.top = (k / Math.max(1, n - 1)) * (100 - Math.max(6, 100 / n)) + '%'; }
    else this.sb.parentElement.style.display = 'none';
  }
  orient(img) {
    if (!img.iop) return null;
    const r = img.iop.slice(0, 3), c = img.iop.slice(3, 6), inv = this.matrix(img).inverse();
    const dir = (vx, vy) => {
      const o = inv.transformPoint(new DOMPoint(0, 0)), q = inv.transformPoint(new DOMPoint(vx, vy));
      const dx = (q.x - o.x) * img.colSp, dy = (q.y - o.y) * img.rowSp;
      const v = [0, 1, 2].map(i => dx * r[i] + dy * c[i]);
      const L = Math.hypot(...v) || 1; return v.map(x => x / L);
    };
    const name = v => {
      const ax = [['L', 'R'], ['P', 'A'], ['H', 'F']];
      return [0, 1, 2].map(i => [Math.abs(v[i]), v[i] > 0 ? ax[i][0] : ax[i][1]]).filter(a => a[0] > 0.3).sort((a, b) => b[0] - a[0]).map(a => a[1]).join('');
    };
    const right = dir(1, 0), down = dir(0, 1);
    return { r: name(right), l: name(right.map(x => -x)), b: name(down), t: name(down.map(x => -x)) };
  }
  /* ---------- annotations ---------- */
  anns(img) { const k = img.key; if (!S.ann.has(k)) S.ann.set(k, []); return S.ann.get(k); }
  drawAnn(img, p, m) {
    const list = S.ann.get(img.key); if (!list || !list.length) return;
    const ctx = this.ctx, d = this.dpr; ctx.lineWidth = 2 * d; ctx.font = `600 ${14 * d}px "Segoe UI",Roboto,sans-serif`;
    const sp = pt => { const q = m.transformPoint(new DOMPoint(pt[0], pt[1])); return [q.x, q.y]; };
    for (const a of list) {
      ctx.strokeStyle = ctx.fillStyle = '#ffe14d';
      const P = a.pts.map(sp);
      if (a.type === 'len' || a.type === 'ang') {
        ctx.beginPath(); ctx.moveTo(...P[0]); for (let i = 1; i < P.length; i++) ctx.lineTo(...P[i]); ctx.stroke();
      } else if (a.type === 'ell') {
        const c = [(a.pts[0][0] + a.pts[1][0]) / 2, (a.pts[0][1] + a.pts[1][1]) / 2], rx = Math.abs(a.pts[1][0] - a.pts[0][0]) / 2, ry = Math.abs(a.pts[1][1] - a.pts[0][1]) / 2;
        ctx.save(); ctx.setTransform(m); ctx.beginPath(); ctx.ellipse(c[0], c[1], Math.max(rx, .01), Math.max(ry, .01), 0, 0, Math.PI * 2); ctx.restore(); ctx.stroke();
      } else if (a.type === 'probe') {
        ctx.beginPath(); ctx.moveTo(P[0][0] - 8 * d, P[0][1]); ctx.lineTo(P[0][0] + 8 * d, P[0][1]); ctx.moveTo(P[0][0], P[0][1] - 8 * d); ctx.lineTo(P[0][0], P[0][1] + 8 * d); ctx.stroke();
      }
      P.forEach(q => { ctx.beginPath(); ctx.arc(q[0], q[1], 3.5 * d, 0, Math.PI * 2); ctx.fill(); });
      const txt = annText(a, img, p);
      if (txt) {
        const lines = txt.split('\n'); const anchor = a.type === 'ell' ? [Math.max(P[0][0], P[1][0]) + 8 * d, Math.min(P[0][1], P[1][1])] : [P[P.length - 1][0] + 10 * d, P[P.length - 1][1] - 6 * d];
        const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 10 * d, lh = 18 * d;
        let x = clamp(anchor[0], 4, this.cv.width - w - 4), y = clamp(anchor[1], 4, this.cv.height - lines.length * lh - 4);
        ctx.fillStyle = '#000000b0'; ctx.fillRect(x, y, w, lines.length * lh + 4 * d);
        ctx.fillStyle = '#ffe14d'; lines.forEach((l, i) => ctx.fillText(l, x + 5 * d, y + (i + 1) * lh - 3 * d));
      }
    }
  }
  drawCross(img, m) {
    const ctx = this.ctx, mp = S.mpr, d = this.dpr; ctx.lineWidth = 1.5 * d; ctx.setLineDash([8 * d, 5 * d]);
    const seg = (x1, y1, x2, y2, col) => { const a = m.transformPoint(new DOMPoint(x1, y1)), b = m.transformPoint(new DOMPoint(x2, y2)); ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); };
    const { i, j, k } = mp.cur(), W = img.cols, H = img.rows;
    if (this.plane === 'ax') { seg(0, j + .5, W, j + .5, PLANE_COLOR.co); seg(i + .5, 0, i + .5, H, PLANE_COLOR.sa); }
    if (this.plane === 'co') { seg(0, k + .5, W, k + .5, PLANE_COLOR.ax); seg(i + .5, 0, i + .5, H, PLANE_COLOR.sa); }
    if (this.plane === 'sa') { seg(0, k + .5, W, k + .5, PLANE_COLOR.ax); seg(j + .5, 0, j + .5, H, PLANE_COLOR.co); }
    ctx.setLineDash([]);
  }
  /* ---------- interaction ---------- */
  bind() {
    const el = this.el;
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('pointerdown', e => this.down(e));
    el.addEventListener('pointermove', e => this.move(e));
    el.addEventListener('pointerup', e => this.up(e));
    el.addEventListener('pointercancel', e => this.up(e));
    el.addEventListener('wheel', e => {
      e.preventDefault(); setActive(this);
      if (e.ctrlKey || e.metaKey) { const r = el.getBoundingClientRect(); this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0025)); return; }
      this.wheelAcc += e.deltaY; const step = Math.abs(e.deltaY) >= 50 ? 50 : 25;
      while (Math.abs(this.wheelAcc) >= step) { this.scroll(Math.sign(this.wheelAcc)); this.wheelAcc -= Math.sign(this.wheelAcc) * step; }
    }, { passive: false });
    el.addEventListener('dblclick', () => this.fit());
  }
  fit() { this.st.fit = true; this.draw(); }
  zoomAt(sx, sy, f) {
    const img = this.img; if (!img) return;
    const d = this.dpr, before = this.toImg(sx, sy);
    this.st.fit = false; this.st.zoom = clamp(this.st.zoom * f, 0.05, 60);
    const after = this.matrix(img).transformPoint(new DOMPoint(before[0], before[1]));
    this.st.panX += sx * d - after.x; this.st.panY += sy * d - after.y; this.draw();
  }
  local(e) { const r = this.el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  down(e) {
    setActive(this); if (!this.img) return;
    this.el.setPointerCapture(e.pointerId);
    const [x, y] = this.local(e);
    this.ptrs.set(e.pointerId, { x, y, sx: x, sy: y });
    if (this.ptrs.size === 2) { // pinch begins: cancel 1-finger op
      if (this.op && this.op.ann && this.op.fresh) { const l = this.anns(this.img); const i = l.indexOf(this.op.ann); if (i >= 0) l.splice(i, 1); }
      this.op = { kind: 'pinch' }; this.pinch = null; this.draw(); return;
    }
    if (this.ptrs.size > 2) return;
    let tool = S.tool;
    if (e.pointerType === 'mouse') { if (e.button === 1) tool = 'pan'; else if (e.button === 2) tool = 'zoom'; }
    if (e.pointerType === 'touch') { // double-tap = fit
      const now = performance.now();
      if (this.lastTap && now - this.lastTap.t < 300 && Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 30 && !['len', 'ang', 'ell', 'probe'].includes(tool)) { this.fit(); this.lastTap = null; this.op = null; return; }
      this.lastTap = { t: now, x, y };
    }
    const ip = this.toImg(x, y), img = this.img;
    this.op = { kind: tool, x, y, acc: 0 };
    if (tool === 'len' || tool === 'ell') { const a = { type: tool, pts: [ip, ip.slice()] }; this.anns(img).push(a); this.op.ann = a; this.op.fresh = true; }
    else if (tool === 'ang') {
      if (this.pending && this.pending.img === img) { const a = this.pending.ann; a.pts[2] = ip; this.op.ann = a; this.op.third = true; }
      else { const a = { type: 'ang', pts: [ip, ip.slice()] }; this.anns(img).push(a); this.op.ann = a; this.op.fresh = true; }
    } else if (tool === 'probe') { const a = { type: 'probe', pts: [ip] }; this.anns(img).push(a); this.op.ann = a; }
    else if (tool === 'cross') this.crossAt(ip);
    this.draw();
  }
  move(e) {
    const [x, y] = this.local(e);
    const pt = this.ptrs.get(e.pointerId);
    if (!pt) { // hover: angle third arm follows mouse
      if (this.pending && this.pending.img === this.img) { this.pending.ann.pts[2] = this.toImg(x, y); this.draw(); }
      return;
    }
    const dx = x - pt.x, dy = y - pt.y; pt.x = x; pt.y = y;
    const op = this.op; if (!op) return;
    if (op.kind === 'pinch' && this.ptrs.size >= 2) {
      const [a, b] = [...this.ptrs.values()];
      const mid = [(a.x + b.x) / 2, (a.y + b.y) / 2], dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinch) {
        this.st.fit = false; this.st.panX += (mid[0] - this.pinch.mid[0]) * this.dpr; this.st.panY += (mid[1] - this.pinch.mid[1]) * this.dpr;
        this.zoomAt(mid[0], mid[1], dist / Math.max(1, this.pinch.dist));
      }
      this.pinch = { mid, dist }; return;
    }
    const img = this.img; if (!img) return;
    const st = this.st;
    switch (op.kind) {
      case 'wl': {
        const s = Math.max(0.5, st.ww / 350);
        st.ww = Math.max(1, st.ww + dx * s); st.wc = st.wc + dy * s; this.draw(); syncWL(this); break;
      }
      case 'pan': st.fit = false; st.panX += dx * this.dpr; st.panY += dy * this.dpr; this.draw(); break;
      case 'zoom': this.zoomAt(op.x, op.y, Math.exp(-dy * 0.01)); break;
      case 'scroll': { op.acc += dy; const step = Math.max(4, 200 / Math.max(10, this.count())); while (Math.abs(op.acc) >= step) { this.scroll(Math.sign(op.acc)); op.acc -= Math.sign(op.acc) * step; } break; }
      case 'len': case 'ell': op.ann.pts[1] = this.toImg(x, y); op.ann.stats = null; this.draw(); break;
      case 'ang': if (op.third) op.ann.pts[2] = this.toImg(x, y); else op.ann.pts[1] = this.toImg(x, y); this.draw(); break;
      case 'probe': op.ann.pts[0] = this.toImg(x, y); this.draw(); break;
      case 'cross': this.crossAt(this.toImg(x, y)); break;
    }
  }
  up(e) {
    const pt = this.ptrs.get(e.pointerId); this.ptrs.delete(e.pointerId);
    if (this.op && this.op.kind === 'pinch') { if (this.ptrs.size === 0) this.op = null; return; }
    const op = this.op; this.op = null; if (!op || !pt) return;
    const moved = Math.hypot(pt.x - pt.sx, pt.y - pt.sy);
    const img = this.img;
    if (op.kind === 'len' || op.kind === 'ell') { if (moved < 4) this.removeAnn(op.ann); }
    if (op.kind === 'ang') {
      if (op.third) this.pending = null;
      else if (moved < 4) this.removeAnn(op.ann);
      else { op.ann.pts[2] = op.ann.pts[1].slice(); this.pending = { img, ann: op.ann }; toast('Now tap the third point of the angle', 1800); }
    }
    this.draw();
  }
  removeAnn(a) { const l = this.anns(this.img); const i = l.indexOf(a); if (i >= 0) l.splice(i, 1); }
  crossAt(ip) {
    const mp = S.mpr; if (!mp || !this.plane) return;
    const [x, y] = [Math.floor(ip[0]), Math.floor(ip[1])];
    if (this.plane === 'ax') mp.set({ i: x, j: y });
    if (this.plane === 'co') mp.set({ i: x, k: y });
    if (this.plane === 'sa') mp.set({ j: x, k: y });
    drawAll();
  }
}
function annText(a, img, p) {
  const mm = img.spacingKnown, u = mm ? 'mm' : 'px';
  const dist = (A, B) => Math.hypot((B[0] - A[0]) * img.colSp, (B[1] - A[1]) * img.rowSp);
  if (a.type === 'len') return dist(a.pts[0], a.pts[1]).toFixed(1) + ' ' + u;
  if (a.type === 'ang' && a.pts.length === 3) {
    const [A, B, C] = a.pts.map(q => [q[0] * img.colSp, q[1] * img.rowSp]);
    const v1 = [A[0] - B[0], A[1] - B[1]], v2 = [C[0] - B[0], C[1] - B[1]];
    const L = Math.hypot(...v1) * Math.hypot(...v2); if (!L) return '';
    return (Math.acos(clamp((v1[0] * v2[0] + v1[1] * v2[1]) / L, -1, 1)) * 180 / Math.PI).toFixed(1) + '°';
  }
  const unit = img.modality === 'CT' ? ' HU' : '';
  if (a.type === 'probe') {
    const x = Math.floor(a.pts[0][0]), y = Math.floor(a.pts[0][1]);
    if (x < 0 || y < 0 || x >= img.cols || y >= img.rows) return '';
    const i = y * img.cols + x;
    if (p.gray) return `${round(p.gray[i])}${unit}`;
    return `RGB ${p.rgba[i * 4]}, ${p.rgba[i * 4 + 1]}, ${p.rgba[i * 4 + 2]}`;
  }
  if (a.type === 'ell') {
    if (!a.stats) a.stats = ellStats(a, img, p);
    const s = a.stats; if (!s) return '';
    const area = s.n * img.rowSp * img.colSp;
    return `Mean ${round(s.mean)}${unit}  SD ${round(s.sd)}\nMin ${round(s.min)}  Max ${round(s.max)}\nArea ${area >= 100 ? (area / 100).toFixed(2) + ' cm²' : area.toFixed(1) + (mm ? ' mm²' : ' px²')}`;
  }
  return '';
}
const round = v => Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10;
function ellStats(a, img, p) {
  const [x0, x1] = [a.pts[0][0], a.pts[1][0]].sort((q, r) => q - r), [y0, y1] = [a.pts[0][1], a.pts[1][1]].sort((q, r) => q - r);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2; if (rx < .5 || ry < .5) return null;
  let n = 0, s = 0, s2 = 0, mn = Infinity, mx = -Infinity;
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(img.rows - 1, Math.ceil(y1)); y++) for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(img.cols - 1, Math.ceil(x1)); x++) {
    if (((x + .5 - cx) / rx) ** 2 + ((y + .5 - cy) / ry) ** 2 > 1) continue;
    const i = y * img.cols + x; const v = p.gray ? p.gray[i] : (p.rgba[i * 4] * .299 + p.rgba[i * 4 + 1] * .587 + p.rgba[i * 4 + 2] * .114);
    n++; s += v; s2 += v * v; if (v < mn) mn = v; if (v > mx) mx = v;
  }
  if (!n) return null; const mean = s / n; return { n, mean, sd: Math.sqrt(Math.max(0, s2 / n - mean * mean)), min: mn, max: mx };
}
function paintTo(off, img, p, wc, ww, inv) {
  if (off.width !== img.cols || off.height !== img.rows) { off.width = img.cols; off.height = img.rows; }
  const c = off.getContext('2d'), id = c.createImageData(img.cols, img.rows), d32 = new Uint32Array(id.data.buffer), n = img.cols * img.rows;
  const lo = wc - ww / 2, sc = 255 / Math.max(ww, 1e-6);
  if (p.gray) {
    const g = p.gray;
    for (let i = 0; i < n; i++) { let v = (g[i] - lo) * sc; v = v < 0 ? 0 : v > 255 ? 255 : v | 0; if (inv) v = 255 - v; d32[i] = 0xff000000 | (v << 16) | (v << 8) | v; }
  } else {
    const lut = new Uint8Array(256); for (let i = 0; i < 256; i++) { let v = (i - lo) * sc; v = clamp(v, 0, 255) | 0; lut[i] = inv ? 255 - v : v; }
    const s = p.rgba, d = id.data; for (let i = 0; i < n * 4; i += 4) { d[i] = lut[s[i]]; d[i + 1] = lut[s[i + 1]]; d[i + 2] = lut[s[i + 2]]; d[i + 3] = 255; }
  }
  c.putImageData(id, 0, 0);
}
function syncWL(src) { if (!S.mpr || !src.plane) return; S.vps.forEach(v => { if (v !== src && v.plane) { v.st.wc = src.st.wc; v.st.ww = src.st.ww; v.st.wlInit = true; v.draw(); } }); }
function setActive(vp) { const i = S.vps.indexOf(vp); if (i >= 0 && i !== S.active) { S.active = i; S.vps.forEach(v => v.el.classList.toggle('active', v === vp)); renderSeriesList(); updateBar(); } }
function drawAll() { S.vps.forEach(v => v.draw()); }
const act = () => S.vps[S.active];

/* ======================= layout ======================= */
function setLayout(l) {
  const n = { '1x1': 1, '1x2': 2, '2x1': 2, '2x2': 4, '1x3': 3 }[l];
  const viewer = $('#viewer'); viewer.className = 'l' + l; S.layout = l;
  while (S.vps.length < n) { const v = new VP(S.vps.length); S.vps.push(v); viewer.appendChild(v.el); const se = S.series[S.vps.length - 1] || S.series[0]; if (se && !S.mpr) v.setSeries(se); }
  while (S.vps.length > n) { const v = S.vps.pop(); v.el.remove(); }
  S.active = Math.min(S.active, n - 1);
  requestAnimationFrame(drawAll);
}

/* ======================= MPR ======================= */
const PLANE_COLOR = { ax: '#ff6b6b', co: '#4ade80', sa: '#60a5fa' };
async function enterMPR() {
  if (S.mpr) return exitMPR();
  const vp = act(), se = vp.series;
  if (!se) return toast('Open a CT or MR series first');
  const im = se.images;
  if (im.length < 3) return toast('MPR needs a series with at least 3 slices');
  if (!se.normal) return toast('This series has no 3D position information — MPR not possible');
  if (im.some(i => i.rows !== im[0].rows || i.cols !== im[0].cols)) return toast('Slices have different sizes — MPR not possible');
  const R = im[0].rows, C = im[0].cols, N = im.length;
  if (R * C * N > 180e6) return toast('Series too large for MPR on this device');
  const pos = im.map(i => i._pos); const gaps = []; for (let k = 1; k < N; k++) gaps.push(Math.abs(pos[k - 1] - pos[k]));
  const dz = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  if (!(dz > 0.001)) return toast('Slices overlap at the same position — MPR not possible');
  const irregular = gaps.some(g => Math.abs(g - dz) > dz * 0.25);
  const intOK = im.every(i => i.slope === 1 && Number.isInteger(i.intercept)) && im[0].bitsS <= 16;
  const vol = intOK ? new Int16Array(R * C * N) : new Float32Array(R * C * N);
  for (let k = 0; k < N; k++) {
    if (k % 8 === 0) { toast(`Building MPR ${Math.round(100 * k / N)}%…`, 0); await new Promise(r => setTimeout(r)); }
    let p;
    try { p = await getPixels(im[k]); } catch (e) { return toast('Could not decode slice ' + (k + 1) + ': ' + e.message); }
    if (!p.gray) return toast('MPR works with grayscale (CT / MR) series only');
    vol.set(intOK ? p.gray.map(v => clamp(v, -32768, 32767)) : p.gray, k * R * C);
  }
  const f = im[0], r = f.iop.slice(0, 3), c = f.iop.slice(3, 6), nn = se.normal.map(x => -x);
  const wl = [vp.st.wc, vp.st.ww];
  const mp = S.mpr = {
    se, vol, R, C, N, dz, pos: { ax: vp.idx, co: Math.floor(R / 2), sa: Math.floor(C / 2) }, cache: {},
    count(pl) { return pl === 'ax' ? N : pl === 'co' ? R : C; },
    cur() { return { i: this.pos.sa, j: this.pos.co, k: this.pos.ax }; },
    set(o) { if (o.i != null) this.pos.sa = clamp(o.i, 0, C - 1); if (o.j != null) this.pos.co = clamp(o.j, 0, R - 1); if (o.k != null) this.pos.ax = clamp(o.k, 0, N - 1); },
    setPos(pl, k) { this.pos[pl] = clamp(k, 0, this.count(pl) - 1); },
    planeName(pl) {
      const iop = this.iopOf(pl), a = iop.slice(0, 3), b = iop.slice(3, 6);
      const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]].map(Math.abs);
      const m = n.indexOf(Math.max(...n)); return ['Sagittal', 'Coronal', 'Axial'][m];
    },
    iopOf(pl) { return pl === 'ax' ? f.iop : pl === 'co' ? [...r, ...nn] : [...c, ...nn]; },
    image(pl) {
      const idx = this.pos[pl], key = 'mpr:' + se.id + ':' + pl + ':' + idx;
      if (this.cache[pl] && this.cache[pl].key === key) return this.cache[pl];
      const base = { key, virtual: true, modality: f.modality, meta: f.meta, photo: f.photo, spacingKnown: f.spacingKnown, wc: wl[0], ww: wl[1], ts: '', iop: this.iopOf(pl) };
      let o;
      if (pl === 'ax') o = Object.assign(base, { rows: R, cols: C, rowSp: f.rowSp, colSp: f.colSp, thick: f.thick, get: () => vol.subarray(idx * R * C, (idx + 1) * R * C) });
      if (pl === 'co') o = Object.assign(base, { rows: N, cols: C, rowSp: dz, colSp: f.colSp, get: () => { const g = new (vol.constructor)(N * C); for (let k = 0; k < N; k++) g.set(vol.subarray(k * R * C + idx * C, k * R * C + idx * C + C), k * C); return g; } });
      if (pl === 'sa') o = Object.assign(base, { rows: N, cols: R, rowSp: dz, colSp: f.rowSp, get: () => { const g = new (vol.constructor)(N * R); for (let k = 0; k < N; k++) { const b = k * R * C + idx; for (let j = 0; j < R; j++) g[k * R + j] = vol[b + j * C]; } return g; } });
      let px = null; o.getPix = () => px || (px = { gray: o.get() });
      this.cache[pl] = o; return o;
    }
  };
  S.prevLayout = { layout: S.layout, series: S.vps.map(v => v.series), idx: S.vps.map(v => v.idx) };
  setLayout('1x3');
  ['ax', 'co', 'sa'].forEach((pl, i) => { const v = S.vps[i]; v.series = se; v.plane = pl; v.st = v.blank(); v.st.wc = wl[0]; v.st.ww = wl[1]; v.st.wlInit = true; v.offKey = ''; });
  S.active = 0; setTool('cross');
  toast(irregular ? 'MPR ready — note: slice spacing is uneven, distances along the slice axis are approximate' : 'MPR ready — tap a view to move the cross-hair', 3500);
  updateBar(); drawAll();
}
function exitMPR() {
  const prev = S.prevLayout; S.mpr = null;
  S.vps.forEach(v => { v.plane = null; });
  setLayout(prev ? prev.layout : '1x1');
  S.vps.forEach((v, i) => { const se = prev && prev.series[i]; v.series = se || S.series[0] || null; v.idx = prev ? (prev.idx[i] || 0) : 0; v.st = v.blank(); v.offKey = ''; });
  if (S.tool === 'cross') setTool('wl');
  updateBar(); drawAll();
}

/* ======================= series list ======================= */
const thumbQ = []; let thumbBusy = false;
function renderSeriesList() {
  const box = $('#seriesList'); box.innerHTML = '';
  $('#empty').style.display = S.series.length ? 'none' : 'block';
  const cur = act() && act().series;
  let lastStudy = null, wrap;
  for (const se of S.series) {
    const m = se.meta;
    if (m.studyUID !== lastStudy) {
      lastStudy = m.studyUID; wrap = document.createElement('div'); wrap.className = 'study';
      wrap.innerHTML = `<div class="study-h"><b>${esc(S.anon ? 'Patient' : (m.patientName || 'Unknown patient'))}</b><br>${esc(m.studyDesc || 'Study')} · ${esc(fmtDate(m.studyDate))}</div>`;
      box.appendChild(wrap);
    }
    const d = document.createElement('div'); d.className = 'series' + (se === cur ? ' on' : '');
    const cv = document.createElement('canvas'); cv.width = cv.height = 144;
    d.appendChild(cv);
    const info = document.createElement('div'); info.className = 'si';
    info.innerHTML = `<b>${esc(se.meta.seriesDesc || 'Series ' + (se.meta.seriesNum || ''))}</b><span>${esc(se.meta.modality)} · ${se.images.length} image${se.images.length > 1 ? 's' : ''}${se.meta.seriesNum ? ' · #' + esc(se.meta.seriesNum) : ''}</span>`;
    d.appendChild(info);
    d.onclick = () => { if (S.mpr) exitMPR(); act().setSeries(se); $('#side').classList.remove('open'); };
    wrap.appendChild(d);
    if (se.thumb) cv.getContext('2d').drawImage(se.thumb, 0, 0, 144, 144); else { thumbQ.push([se, cv]); runThumbs(); }
  }
}
async function runThumbs() {
  if (thumbBusy) return; thumbBusy = true;
  while (thumbQ.length) {
    const [se, cv] = thumbQ.shift();
    if (se.thumb) { cv.getContext('2d').drawImage(se.thumb, 0, 0, 144, 144); continue; }
    const img = se.images[Math.floor(se.images.length / 2)];
    try {
      const p = await getPixels(img); const off = document.createElement('canvas'); const [wc, ww] = defaultWL(img, p);
      paintTo(off, img, p, wc, ww, img.photo === 'MONOCHROME1');
      const t = document.createElement('canvas'); t.width = t.height = 144; const c = t.getContext('2d'); c.fillStyle = '#000'; c.fillRect(0, 0, 144, 144);
      const a = img.rowSp / img.colSp, w = img.cols, h = img.rows * a, s = 144 / Math.max(w, h);
      c.drawImage(off, (144 - w * s) / 2, (144 - h * s) / 2, w * s, h * s); se.thumb = t;
      cv.getContext('2d').drawImage(t, 0, 0);
    } catch (e) { const c = cv.getContext('2d'); c.fillStyle = '#300'; c.fillRect(0, 0, 144, 144); }
    await new Promise(r => setTimeout(r));
  }
  thumbBusy = false;
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ======================= tag browser ======================= */
function showTags() {
  const img = act() && act().img;
  if (!img) return toast('No image open');
  const src = img.virtual ? img.meta && S.mpr && S.mpr.se.images[0] : img;
  const body = $('#tagBody'); body.innerHTML = '';
  if (!src || !src.ds) { body.innerHTML = '<p>This is the built-in demo phantom; it has no DICOM header. Open a real DICOM file to browse its tags.</p>'; openModal('#tagModal'); return; }
  const rows = []; walkDS(src.ds, 0, rows);
  const t = document.createElement('table'); t.className = 'tags';
  t.innerHTML = rows.map(r => `<tr><td>${'&nbsp;&nbsp;'.repeat(r.depth * 2)}${r.tag}</td><td>${r.vr}</td><td>${esc(r.name)}</td><td>${esc(r.val)}</td></tr>`).join('');
  body.appendChild(t); $('#tagSearch').value = ''; openModal('#tagModal');
}
$('#tagSearch').addEventListener('input', e => { const q = e.target.value.toLowerCase(); document.querySelectorAll('#tagBody tr').forEach(tr => tr.style.display = !q || tr.textContent.toLowerCase().includes(q) ? '' : 'none'); });
function walkDS(ds, depth, rows) {
  const keys = Object.keys(ds.elements).sort();
  for (const k of keys) {
    const el = ds.elements[k], d = DICT[k], vr = el.vr || (d && d.vr) || '';
    const g = parseInt(k.slice(1, 5), 16);
    const tag = '(' + k.slice(1, 5).toUpperCase() + ',' + k.slice(5).toUpperCase() + ')';
    const name = d ? d.name.replace(/([a-z])([A-Z])/g, '$1 $2') : (g % 2 ? 'Private tag' : '');
    rows.push({ depth, tag, vr, name, val: elValue(ds, el, vr, k) });
    if (el.items) el.items.forEach((it, i) => { rows.push({ depth: depth + 1, tag: 'Item ' + (i + 1), vr: '', name: '', val: '' }); if (it.dataSet) walkDS(it.dataSet, depth + 1, rows); });
    if (rows.length > 5000) return;
  }
}
function elValue(ds, el, vr, k) {
  if (el.items) return `${el.items.length} item${el.items.length !== 1 ? 's' : ''}`;
  if (k === 'x7fe00010') return `[pixel data, ${el.length > 0 ? el.length + ' bytes' : 'compressed'}${el.encapsulatedPixelData ? ', ' + el.fragments.length + ' fragment(s)' : ''}]`;
  const sizes = { US: 2, SS: 2, UL: 4, SL: 4, FL: 4, FD: 8, AT: 4 };
  try {
    if (sizes[vr]) {
      const n = Math.min(16, Math.floor(el.length / sizes[vr])), out = [];
      for (let i = 0; i < n; i++) out.push(vr === 'US' ? ds.uint16(k, i) : vr === 'SS' ? ds.int16(k, i) : vr === 'UL' ? ds.uint32(k, i) : vr === 'SL' ? ds.int32(k, i) : vr === 'FL' ? +ds.float(k, i).toPrecision(6) : vr === 'FD' ? +ds.double(k, i).toPrecision(8) : ds.attributeTag(k));
      return out.join(' \\ ') + (el.length / sizes[vr] > 16 ? ' …' : '');
    }
    if (['OB', 'OW', 'OF', 'OD', 'OL', 'OV', 'UN', 'SV', 'UV'].includes(vr) || el.length > 1024) {
      if (vr === 'UN' && el.length <= 64) { const s = ds.string(k); if (s && /^[\x20-\x7e]*$/.test(s)) return s; }
      return `[binary, ${el.length} bytes]`;
    }
    const s = ds.string(k); return s == null ? '' : (s.length > 400 ? s.slice(0, 400) + ' …' : s);
  } catch (e) { return ''; }
}

/* ======================= actions ======================= */
function applyPreset(v) {
  const vp = act(); if (!vp || !vp.img) return;
  if (v === null) { vp.st.wlInit = false; vp.offKey = ''; vp.draw(); syncAfter(vp); return; }
  if (v === 'auto') { getPixels(vp.img).then(p => { if (p.gray) { vp.st.ww = Math.max(1, p.max - p.min); vp.st.wc = p.min + vp.st.ww / 2; } else { vp.st.wc = 128; vp.st.ww = 256; } vp.draw(); syncAfter(vp); }); return; }
  vp.st.wc = v[0]; vp.st.ww = v[1]; vp.st.wlInit = true; vp.draw(); syncAfter(vp);
}
function syncAfter(vp) { setTimeout(() => syncWL(vp), 30); }
function resetView() { const vp = act(); if (!vp) return; const keep = vp.plane ? { wc: vp.st.wc, ww: vp.st.ww } : null; vp.st = vp.blank(); if (keep) Object.assign(vp.st, keep, { wlInit: true }); vp.offKey = ''; vp.draw(); }
function clearAnn() {
  const vp = act(); if (!vp || !vp.img) return;
  S.ann.delete(vp.img.key); vp.pending = null; vp.draw(); toast('Measurements cleared on this image', 1500);
}
function toggleCine() {
  if (S.cine) { clearInterval(S.cine); S.cine = null; updateBar(); return; }
  const vp = act(); if (!vp || vp.count() < 2) return toast('Cine needs a series with more than one image');
  S.cine = setInterval(() => { const n = vp.count(), k = vp.curIndex(); vp.setIndex(k + 1 >= n ? 0 : k + 1); }, 1000 / S.cineFps);
  updateBar();
}
async function exportPNG() {
  const vp = act(); if (!vp || !vp.img) return toast('No image to export');
  const cv = vp.cv, out = document.createElement('canvas'); out.width = cv.width; out.height = cv.height;
  const c = out.getContext('2d'); c.drawImage(cv, 0, 0);
  if (S.overlays) {
    const d = vp.dpr, fs = 14 * d; c.font = `600 ${fs}px "Segoe UI",Roboto,sans-serif`; c.fillStyle = '#fff'; c.shadowColor = '#000'; c.shadowBlur = 3 * d;
    const put = (txt, corner) => {
      const L = txt.split('\n').filter(Boolean), lh = fs * 1.35, right = corner.includes('r'), bottom = corner.includes('b');
      c.textAlign = right ? 'right' : 'left';
      L.forEach((l, i) => c.fillText(l, right ? out.width - 8 * d : 8 * d, bottom ? out.height - 28 * d - (L.length - 1 - i) * lh : 28 * d + (i + 1) * lh - 4 * d));
    };
    ['tl', 'tr', 'bl', 'br'].forEach((k, i) => put(vp.ov[i].textContent, k));
  }
  const name = `SRK-DICOM-${(vp.img.meta.modality || 'IMG')}-${Date.now()}.png`;
  const url = out.toDataURL('image/png');
  if (IS_NATIVE && Capacitor.Plugins.Filesystem) {
    try {
      const r = await Capacitor.Plugins.Filesystem.writeFile({ path: name, data: url.split(',')[1], directory: 'CACHE' });
      toast('Choose where to save or share the image');
      await Capacitor.Plugins.Share.share({ title: name, files: [r.uri], dialogTitle: 'Save or share image' });
      return;
    } catch (e) { toast('Could not save: ' + (e.message || e)); return; }
  }
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  toast('Image exported');
}
function closeAll() {
  if (S.mpr) exitMPR();
  S.series = []; S.seen.clear(); S.ann.clear(); pixCache.clear(); pixBytes = 0;
  S.vps.forEach(v => { v.series = null; v.plane = null; v.st = v.blank(); v.draw(); });
  renderSeriesList(); toast('All images closed', 1500);
}

/* ======================= tool bar ======================= */
const I = {
  wl: '<path d="M12 3a9 9 0 1 0 0 18z" fill="currentColor"/><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>',
  pan: '<path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3" stroke="currentColor" stroke-width="2" fill="none"/>',
  zoom: '<circle cx="10" cy="10" r="6.5" stroke="currentColor" stroke-width="2" fill="none"/><path d="M15 15l6 6M7 10h6M10 7v6" stroke="currentColor" stroke-width="2"/>',
  scroll: '<rect x="5" y="3" width="11" height="14" rx="1" stroke="currentColor" stroke-width="2" fill="none"/><path d="M8 7v14h11V10" stroke="currentColor" stroke-width="2" fill="none"/>',
  len: '<path d="M4 20L20 4" stroke="currentColor" stroke-width="2"/><circle cx="4" cy="20" r="2" fill="currentColor"/><circle cx="20" cy="4" r="2" fill="currentColor"/><path d="M9 15l-2-2M12 12l-2-2M15 9l-2-2" stroke="currentColor" stroke-width="1.6"/>',
  ang: '<path d="M20 20H4L16 5" stroke="currentColor" stroke-width="2" fill="none"/><path d="M10 20a6 6 0 0 0-2-4.5" stroke="currentColor" stroke-width="2" fill="none"/>',
  ell: '<ellipse cx="12" cy="12" rx="9" ry="6.5" stroke="currentColor" stroke-width="2" fill="none"/><text x="12" y="15" font-size="7" text-anchor="middle" fill="currentColor" font-weight="700">HU</text>',
  probe: '<path d="M12 3v6M12 15v6M3 12h6M15 12h6" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
  cross: '<circle cx="12" cy="12" r="7" stroke="currentColor" stroke-width="2" fill="none"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6" stroke="currentColor" stroke-width="2"/>',
  preset: '<path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" stroke-width="2"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="7" cy="18" r="2" fill="currentColor"/>',
  inv: '<rect x="3" y="3" width="18" height="18" rx="3" stroke="currentColor" stroke-width="2" fill="none"/><path d="M3 21L21 3V21Z" fill="currentColor"/>',
  rot: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" stroke="currentColor" stroke-width="2" fill="none"/>',
  flip: '<path d="M12 3v18" stroke="currentColor" stroke-width="2" stroke-dasharray="3 2"/><path d="M9 6L3 18h6zM15 6l6 12h-6z" stroke="currentColor" stroke-width="2" fill="none"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v5h5" stroke="currentColor" stroke-width="2" fill="none"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
  cine: '<path d="M7 4l13 8-13 8z" fill="currentColor"/>', stop: '<rect x="6" y="6" width="12" height="12" fill="currentColor"/>',
  layout: '<rect x="3" y="3" width="8" height="8" stroke="currentColor" stroke-width="2" fill="none"/><rect x="13" y="3" width="8" height="8" stroke="currentColor" stroke-width="2" fill="none"/><rect x="3" y="13" width="8" height="8" stroke="currentColor" stroke-width="2" fill="none"/><rect x="13" y="13" width="8" height="8" stroke="currentColor" stroke-width="2" fill="none"/>',
  mpr: '<path d="M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10" stroke="currentColor" stroke-width="2" fill="none"/>',
  tags: '<path d="M3 5h18M3 10h12M3 15h18M3 20h9" stroke="currentColor" stroke-width="2"/>',
  png: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16" stroke="currentColor" stroke-width="2" fill="none"/>',
  clear: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" stroke="currentColor" stroke-width="2" fill="none"/>',
  series: '<rect x="3" y="4" width="7" height="7" stroke="currentColor" stroke-width="2" fill="none"/><rect x="3" y="13" width="7" height="7" stroke="currentColor" stroke-width="2" fill="none"/><path d="M13 6h8M13 9h5M13 15h8M13 18h5" stroke="currentColor" stroke-width="2"/>'
};
const TOOLS = [['wl', 'W/L'], ['pan', 'Pan'], ['zoom', 'Zoom'], ['scroll', 'Scroll'], ['len', 'Length'], ['ang', 'Angle'], ['ell', 'ROI'], ['probe', 'Point']];
function setTool(t) { S.tool = t; S.vps.forEach(v => v.pending = null); updateBar(); }
function updateBar() {
  const bar = $('#bar'); bar.innerHTML = '';
  const add = (icon, label, fn, on, id) => { const b = document.createElement('button'); b.className = 'tool' + (on ? ' on' : ''); b.innerHTML = `<svg viewBox="0 0 24 24">${I[icon]}</svg>${label}`; b.onclick = e => fn(b, e); if (id) b.id = id; bar.appendChild(b); return b; };
  const sep = () => { const s = document.createElement('div'); s.className = 'sep'; bar.appendChild(s); };
  if (S.mpr) add('cross', 'Cross', () => setTool('cross'), S.tool === 'cross');
  TOOLS.forEach(([t, l]) => add(t, l, () => setTool(t), S.tool === t));
  sep();
  add('preset', 'Presets', b => popup(b, [{ head: 'Window / level' }, ...PRESETS.map(([n, v]) => ({ label: n, hint: Array.isArray(v) ? `W ${v[1]} L ${v[0]}` : '', run: () => applyPreset(v) }))]));
  add('inv', 'Invert', () => { const v = act(); v.st.invert = !v.st.invert; v.draw(); });
  add('rot', 'Rotate', () => { const v = act(); v.st.rot = (v.st.rot + 1) % 4; v.draw(); });
  add('flip', 'Flip', b => popup(b, [{ label: 'Flip horizontal', run: () => { const v = act(); v.st.flipH = !v.st.flipH; v.draw(); } }, { label: 'Flip vertical', run: () => { const v = act(); v.st.flipV = !v.st.flipV; v.draw(); } }]));
  add('reset', 'Reset', resetView);
  sep();
  add(S.cine ? 'stop' : 'cine', S.cine ? 'Stop' : 'Cine', toggleCine, !!S.cine);
  add('layout', 'Layout', b => popup(b, [{ head: 'Layout' }, ...[['1x1', 'Single'], ['1x2', 'Side by side'], ['2x1', 'Top / bottom'], ['2x2', 'Four views']].map(([l, n]) => ({ label: n, hint: l, run: () => { if (S.mpr) exitMPR(); setLayout(l); } }))]));
  add('mpr', S.mpr ? 'Exit MPR' : 'MPR', enterMPR, !!S.mpr);
  add('tags', 'Tags', showTags);
  add('png', 'Export', exportPNG);
  add('clear', 'Clear', clearAnn);
}

/* ======================= wiring ======================= */
$('#openBtn').onclick = () => $('#fileIn').click();
$('#folderBtn').onclick = () => $('#dirIn').click();
$('#fileIn').onchange = e => { loadFiles([...e.target.files]); e.target.value = ''; };
$('#dirIn').onchange = e => { loadFiles([...e.target.files]); e.target.value = ''; };
$('#menuBtn').onclick = () => $('#side').classList.toggle('open');
$('#demoBtn').onclick = () => {
  if (S.series.some(s => s.uid === 'demo-series')) { const se = S.series.find(s => s.uid === 'demo-series'); if (S.mpr) exitMPR(); act().setSeries(se); return; }
  toast('Building demo CT…', 0);
  setTimeout(() => { const imgs = makeDemo(); addImages(imgs); renderSeriesList(); if (S.mpr) exitMPR(); act().setSeries(S.series.find(s => s.uid === 'demo-series'), 0); toast('Demo CT loaded — try W/L, ROI (HU) and MPR'); }, 30);
};
$('#moreBtn').onclick = e => popup(e.currentTarget, [
  { label: (S.anon ? '✓ ' : '') + 'Hide patient details', hint: 'for teaching', run: () => { S.anon = !S.anon; renderSeriesList(); drawAll(); } },
  { label: (S.overlays ? '✓ ' : '') + 'Show text overlays', run: () => { S.overlays = !S.overlays; drawAll(); } },
  { label: (S.smooth ? '✓ ' : '') + 'Smooth image when zoomed', run: () => { S.smooth = !S.smooth; drawAll(); } },
  { label: 'Cine speed', hint: S.cineFps + ' fps', run: () => { S.cineFps = { 5: 8, 8: 12, 12: 20, 20: 30, 30: 5 }[S.cineFps] || 12; toast('Cine speed ' + S.cineFps + ' fps', 1200); if (S.cine) { toggleCine(); toggleCine(); } } },
  { label: 'Open folder', hint: 'desktop', run: () => $('#dirIn').click() },
  { label: 'Close all images', run: closeAll },
  { label: 'About SRK DICOM', run: () => openModal('#aboutModal') }
]);
// drag & drop
let dragN = 0;
addEventListener('dragenter', e => { e.preventDefault(); dragN++; $('#drop').style.display = 'grid'; });
addEventListener('dragleave', e => { dragN--; if (dragN <= 0) { dragN = 0; $('#drop').style.display = 'none'; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', async e => {
  e.preventDefault(); dragN = 0; $('#drop').style.display = 'none';
  const items = [...(e.dataTransfer.items || [])], files = [];
  const entries = items.map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (entries.length) { for (const en of entries) await readEntries(en, files); } else files.push(...e.dataTransfer.files);
  loadFiles(files);
});
// keyboard
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  const vp = act(); if (!vp) return;
  const k = e.key.toLowerCase();
  if (k === 'arrowup' || k === 'arrowleft' || k === 'pageup') { vp.scroll(-1); e.preventDefault(); }
  else if (k === 'arrowdown' || k === 'arrowright' || k === 'pagedown') { vp.scroll(1); e.preventDefault(); }
  else if (k === 'home') vp.setIndex(0); else if (k === 'end') vp.setIndex(vp.count() - 1);
  else if (k === 'r') resetView(); else if (k === 'i') { vp.st.invert = !vp.st.invert; vp.draw(); }
  else if (k === ' ') { toggleCine(); e.preventDefault(); }
  else if (k === 'delete' || k === 'backspace') clearAnn();
  else if (k === 'escape') { document.querySelectorAll('.modal.show').forEach(m => m.classList.remove('show')); closePops(); vp.pending = null; vp.draw(); }
  else { const map = { w: 'wl', p: 'pan', z: 'zoom', s: 'scroll', l: 'len', a: 'ang', e: 'ell', v: 'probe' }; if (map[k]) setTool(map[k]); }
});
addEventListener('resize', () => drawAll());
if (window.ResizeObserver) new ResizeObserver(() => drawAll()).observe($('#viewer'));
// Android back button
if (IS_NATIVE && Capacitor.Plugins.App) {
  Capacitor.Plugins.App.addListener('backButton', () => {
    const m = document.querySelector('.modal.show'); if (m) return m.classList.remove('show');
    if (document.querySelector('.pop')) return closePops();
    if ($('#side').classList.contains('open')) return $('#side').classList.remove('open');
    if (S.mpr) return exitMPR();
    Capacitor.Plugins.App.exitApp();
  });
}
setLayout('1x1'); updateBar(); renderSeriesList();
window.SRK = { S, loadFiles, getPixels, makeDemo, enterMPR, setTool, applyPreset };
