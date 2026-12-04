// Reads short handwritten numbers (the test date) with a small neural network trained on the
// MNIST handwritten-digit set (weights in digits.json, 38 KB). Tesseract is made for print and
// misreads handwriting, so the date field is split into single glyphs and each digit is classified here.
let netP = null;
function loadNet() {
  if (!netP) {
    netP = fetch(new URL('digits.json', import.meta.url)).then(r => r.json()).then(m => {
      const dq = (e) => { const b = atob(e.d), a = new Float32Array(b.length); for (let i = 0; i < b.length; i++) a[i] = ((b.charCodeAt(i) << 24) >> 24) * e.s; return a; };
      return { W1: dq(m.W1), b1: m.b1, W2: dq(m.W2), b2: m.b2, H: m.b1.length };
    });
    netP.catch(() => { netP = null; });
  }
  return netP;
}

// 14x14 input in MNIST style: glyph scaled so its longer side is 20 of 28, centred by mass.
function toInput(ink, W, comp) {
  const { x0, y0, x1, y1 } = comp, gw = x1 - x0 + 1, gh = y1 - y0 + 1;
  const s = 20 / Math.max(gw, gh);
  const g = new Float32Array(28 * 28);
  // stroke thickness in MNIST is ~2.5 px of 28; thicken thin pen lines to match
  const thick = Math.max(1, Math.round(2.2 / (s * strokeWidth(ink, W, comp))));
  let mx = 0, my = 0, m = 0;
  const tmp = new Float32Array(28 * 28);
  for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
    const sx = x0 + Math.floor(x / s), sy = y0 + Math.floor(y / s);
    if (sx > x1 || sy > y1) continue;
    let v = 0;
    for (let dy = -thick + 1; dy < thick && !v; dy++) for (let dx = -thick + 1; dx < thick && !v; dx++) {
      const xx = sx + dx, yy = sy + dy;
      if (xx >= x0 && xx <= x1 && yy >= y0 && yy <= y1 && comp.has(ink[yy * W + xx])) v = 1;
    }
    tmp[y * 28 + x] = v; mx += x * v; my += y * v; m += v;
  }
  if (!m) return null;
  const ox = Math.round(14 - mx / m), oy = Math.round(14 - my / m);
  for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
    const v = tmp[y * 28 + x]; if (!v) continue;
    const X = x + ox, Y = y + oy; if (X >= 0 && X < 28 && Y >= 0 && Y < 28) g[Y * 28 + X] = v;
  }
  const out = new Float32Array(196);
  for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++)
    out[y * 14 + x] = (g[(2 * y) * 28 + 2 * x] + g[(2 * y) * 28 + 2 * x + 1] + g[(2 * y + 1) * 28 + 2 * x] + g[(2 * y + 1) * 28 + 2 * x + 1]) / 4;
  return out;
}
function strokeWidth(ink, W, comp) {
  // median horizontal run length of the glyph's pixels
  const runs = [];
  for (let y = comp.y0; y <= comp.y1; y++) {
    let r = 0;
    for (let x = comp.x0; x <= comp.x1 + 1; x++) {
      if (x <= comp.x1 && comp.has(ink[y * W + x])) r++; else if (r) { runs.push(r); r = 0; }
    }
  }
  runs.sort((a, b) => a - b);
  return runs[runs.length >> 1] || 1;
}
function classify(net, x) {
  const { W1, b1, W2, b2, H } = net, h = new Float32Array(H);
  for (let j = 0; j < H; j++) { let s = b1[j]; for (let i = 0; i < 196; i++) if (x[i]) s += x[i] * W1[i * H + j]; h[j] = s > 0 ? s : 0; }
  let best = 0, bv = -Infinity;
  for (let k = 0; k < 10; k++) { let s = b2[k]; for (let j = 0; j < H; j++) s += h[j] * W2[j * 10 + k]; if (s > bv) { bv = s; best = k; } }
  return best;
}

// canvas: dark writing on white; band: {top, bottom} rows where the writing's middle may be. Returns the text read, digits plus "." and "-" separators.
export async function readNumber(canvas, band) {
  const net = await loadNet();
  const W = canvas.width, Hh = canvas.height, d = canvas.getContext('2d').getImageData(0, 0, W, Hh).data;
  const ink = new Int32Array(W * Hh).fill(-1), comps = [], st = [];
  // Otsu threshold: pen can be faint
  const hist = new Float64Array(256); for (let p = 0; p < W * Hh; p++) hist[d[p * 4]]++;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = W * Hh - wB; if (!wF) break; sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF); if (v > best) { best = v; thr = t; } }
  thr = Math.min(Math.max(thr, 90), 200);
  const dark = (p) => d[p * 4] < thr;
  for (let p = 0; p < W * Hh; p++) if (dark(p) && ink[p] < 0) {
    const id = comps.length, c = { x0: W, y0: Hh, x1: 0, y1: 0, n: 0, ids: [id] };
    ink[p] = id; st.push(p);
    while (st.length) {
      const q = st.pop(), x = q % W, y = (q / W) | 0; c.n++;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= Hh) continue;
        const r = yy * W + xx; if (ink[r] < 0 && dark(r)) { ink[r] = id; st.push(r); }
      }
    }
    comps.push(c);
  }
  let big = comps.filter(c => c.n > 12 && c.x0 > 0 && c.x1 < W - 1 && (!band || ((c.y0 + c.y1) / 2 >= band.top && (c.y0 + c.y1) / 2 <= band.bottom))).sort((a, b) => a.x0 - b.x0);
  if (!big.length) return '';
  const hs = big.map(c => c.y1 - c.y0 + 1).sort((a, b) => a - b);
  const medH = Math.max(...hs.slice(Math.floor(hs.length / 2)).slice(0, 3)) || 1; // typical digit height
  // join broken strokes of one digit (pieces overlapping or almost touching side by side)
  const m = [];
  for (const c of big) {
    const l = m[m.length - 1];
    if (c.x1 - c.x0 > 1.2 * medH && c.y1 - c.y0 < 0.35 * medH) continue;        // underline
    const tall = (q) => q.y1 - q.y0 > 0.4 * medH, wd = (q) => q.x1 - q.x0 + 1;
    const ov = l ? Math.min(l.x1, c.x1) - Math.max(l.x0, c.x0) : -1e9;
    const span = l ? Math.max(l.x1, c.x1) - Math.min(l.x0, c.x0) : 0;
    if (l && span < 1.0 * medH && (ov > 0.5 * Math.min(wd(l), wd(c)) ||
        (tall(l) && tall(c) && ov > -0.12 * medH && (wd(l) < 0.45 * medH || wd(c) < 0.45 * medH)))) {
      l.x0 = Math.min(l.x0, c.x0); l.x1 = Math.max(l.x1, c.x1); l.y0 = Math.min(l.y0, c.y0); l.y1 = Math.max(l.y1, c.y1); l.n += c.n; l.ids.push(...c.ids);
    } else m.push({ ...c, ids: [...c.ids] });
  }
  let out = '';
  const mid = (c) => (c.y0 + c.y1) / 2;
  const digitMid = m.filter(c => c.y1 - c.y0 > 0.6 * medH).map(mid);
  const lineMid = digitMid.length ? digitMid.reduce((a, b) => a + b) / digitMid.length : Hh / 2;
  for (const c of m) {
    const h = c.y1 - c.y0 + 1, w = c.x1 - c.x0 + 1;
    c.has = (id) => id >= 0 && c.ids.includes(id);
    if (h > 0.6 * medH) {
      if (w < 0.22 * h) { out += '1'; continue; }
      const x = toInput(ink, W, c); if (x) out += classify(net, x);
    } else if (h < 0.35 * medH) {
      if (w < 0.45 * medH && mid(c) > lineMid - 0.4 * medH) out += '.';
      else if (w >= 0.3 * medH && Math.abs(mid(c) - lineMid) < 0.3 * medH) out += '-';
    }
  }
  return out;
}
