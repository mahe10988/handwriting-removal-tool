/* Worksheet Cleaner - image processing worker.
 * Runs off the main thread so the phone UI stays responsive.
 * Messages:
 *   {cmd:'detect', image:ImageData}                       -> {corners:[[x,y]x4]} (TL,TR,BR,BL) in image px
 *   {cmd:'warp', image:ImageData, corners, outW, outH}    -> {image:ImageData}
 *   {cmd:'clean', image:ImageData, settings}              -> {clean:ImageData, base:ImageData, stats}
 */
'use strict';

self.onmessage = (e) => {
  const m = e.data;
  try {
    let out;
    if (m.cmd === 'detect') out = { corners: detectPage(m.image) };
    else if (m.cmd === 'warp') {
      const img = warp(m.image, m.corners, m.outW, m.outH);
      self.postMessage({ id: m.id, image: img }, [img.data.buffer]);
      return;
    } else if (m.cmd === 'clean') {
      const r = clean(m.image, m.settings);
      self.postMessage({ id: m.id, clean: r.clean, base: r.base, stats: r.stats },
        [r.clean.data.buffer, r.base.data.buffer]);
      return;
    }
    self.postMessage(Object.assign({ id: m.id }, out));
  } catch (err) {
    self.postMessage({ id: m.id, error: String(err && err.stack || err) });
  }
};

/* ---------------------------------------------------------------- helpers */

function toGray(img) {
  const { data, width, height } = img;
  const g = new Uint8ClampedArray(width * height);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) {
    g[j] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  return g;
}

function otsu(g) {
  const hist = new Float64Array(256);
  for (let i = 0; i < g.length; i++) hist[g[i]]++;
  const total = g.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

/* Box blur (separable, running sum) on a Float32Array. */
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0; const row = y * w;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / (2 * r + 1);
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/* Binary dilation with a square of radius r (separable). */
function dilate(mask, w, h, r) {
  if (r <= 0) return mask;
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w; let last = -1e9;
    for (let x = 0; x < w; x++) { if (mask[row + x]) last = x; if (x - last <= r) tmp[row + x] = 1; }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (mask[row + x]) last = x; if (last - x <= r) tmp[row + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) { if (tmp[y * w + x]) last = y; if (y - last <= r) out[y * w + x] = 1; }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) { if (tmp[y * w + x]) last = y; if (last - y <= r) out[y * w + x] = 1; }
  }
  return out;
}

/* A pen circle drawn round printed letters: the component is a closed (or nearly closed) loop.
   Returns a mask (bbox-local, width bw) of the loop stroke only, or null when the component
   has no hole. Letters touching the loop on the inside keep everything but the touching edge. */
function ringOf(lab, l, w, bx0, by0, bx1, by1, gap, printH, rowCy) {
  const P = gap + 2, bw = bx1 - bx0 + 1 + 2 * P, bh = by1 - by0 + 1 + 2 * P, n = bw * bh;
  const C = new Uint8Array(n);
  for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++)
    if (lab[y * w + x] === l) C[(y - by0 + P) * bw + (x - bx0 + P)] = 1;
  // close small gaps in the loop, then find the outside by flood fill from the border
  const D = new Uint8Array(n);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    if (!C[y * bw + x]) continue;
    for (let dy = -gap; dy <= gap; dy++) for (let dx = -gap; dx <= gap; dx++) {
      const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < bw && yy < bh && dx * dx + dy * dy <= gap * gap) D[yy * bw + xx] = 1;
    }
  }
  const dist = new Int32Array(n).fill(-1), q = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let x = 0; x < bw; x++) for (const y of [0, bh - 1]) { const k = y * bw + x; if (!D[k] && dist[k] < 0) { dist[k] = 0; q[qt++] = k; } }
  for (let y = 0; y < bh; y++) for (const x of [0, bw - 1]) { const k = y * bw + x; if (!D[k] && dist[k] < 0) { dist[k] = 0; q[qt++] = k; } }
  while (qh < qt) { const k = q[qh++], x = k % bw, y = (k / bw) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue;
      const r = yy * bw + xx; if (!D[r] && dist[r] < 0) { dist[r] = 0; q[qt++] = r; } } }
  const cw = bx1 - bx0 + 1, ch = by1 - by0 + 1;
  // stroke width: median horizontal run of the component
  const runs = [];
  for (let y = 0; y < bh; y++) { let r = 0; for (let x = 0; x <= bw; x++) { if (x < bw && C[y * bw + x]) r++; else if (r) { runs.push(r); r = 0; } } }
  runs.sort((a, b) => a - b);
  const sw = Math.max(2, runs[runs.length >> 1] || 2);
  // the outer layer of the component (pixels next to the outside): mostly the loop
  const pts = [];
  for (let k = 0; k < n; k++) if (C[k]) {
    const x = k % bw, y = (k / bw) | 0;
    let edge = false;
    for (let dy = -gap - 1; dy <= gap + 1 && !edge; dy++) for (let dx = -gap - 1; dx <= gap + 1 && !edge; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= bw || yy >= bh || dist[yy * bw + xx] === 0) edge = true;
    }
    if (edge) pts.push(x, y);
  }
  if (pts.length < 40) return null;
  // fit an upright ellipse A x^2 + B y^2 + C x + D y = 1 to the layer, then refit on the points near it
  let E = fitEllipse(pts, null);
  const tol = sw * 0.9 + 1.5;
  const sched = [3, 2.5, 2, 1.6, 1.3, 1.1, 1.1];
  for (let it = 0; it < sched.length && E; it++) {
    const sel = [];
    for (let i = 0; i < pts.length; i += 2) if (ellDist(E, pts[i], pts[i + 1]) < tol * sched[it]) sel.push(pts[i], pts[i + 1]);
    if (sel.length < 30) return null;
    E = fitEllipse(sel);
  }
  if (!E) return null;
  // must be a loop round the component (not a small curve of a letter), seen all the way round
  if (E.a < 0.3 * cw || E.b < 0.3 * ch || E.a > 0.75 * cw + 4 * sw || E.b > 0.75 * ch + 4 * sw) return null;
  // seen all the way round as a continuous stroke: every angle sector needs a stretch of ink on the curve
  const bins = new Float64Array(48), per = Math.PI * (3 * (E.a + E.b) - Math.sqrt((3 * E.a + E.b) * (E.a + 3 * E.b)));
  for (let k = 0; k < n; k++) if (C[k]) {
    const x = k % bw, y = (k / bw) | 0;
    if (ellDist(E, x, y) < tol) bins[Math.floor(((Math.atan2((y - E.cy) / E.b, (x - E.cx) / E.a) + Math.PI) / (2 * Math.PI)) * 48) % 48]++;
  }
  const need = 0.35 * (per / 48) * Math.min(sw, 4);
  let cov = 0; for (const v of bins) if (v >= need) cov++;
  // a pen loop is thin for its size; a bold printed O, D or e is not
  if (cov < 0.66 * 48 || E.b < 0.6 * printH || sw > 0.26 * Math.min(E.a, E.b)) return null;
  // A hand-drawn loop is not a perfect ellipse: follow its centre line with a radius per angle
  // sector. Where a printed letter outside touches the loop, the outer edge is the letter's, so the
  // inner edge of the loop (next to the hole inside) is used first, the outer edge only where there is none.
  const S = 72, rin = Array.from({ length: S }, () => []), rout = Array.from({ length: S }, () => []);
  const secOf = (u, v) => Math.floor(((Math.atan2(v, u) + Math.PI) / (2 * Math.PI)) * S) % S;
  const half = (u, v, r) => (sw / 2) * r / Math.hypot(E.a * u, E.b * v);   // half a stroke in radius units
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i], y = pts[i + 1];
    if (ellDist(E, x, y) > 1.6 * tol) continue;
    const u = (x - E.cx) / E.a, v = (y - E.cy) / E.b, r = Math.hypot(u, v);
    rout[secOf(u, v)].push(r - half(u, v, r));
  }
  for (let k = 0; k < n; k++) if (C[k]) {
    const x = k % bw, y = (k / bw) | 0;
    let nearHole = false;
    for (let dy = -gap - 1; dy <= gap + 1 && !nearHole; dy++) for (let dx = -gap - 1; dx <= gap + 1 && !nearHole; dx++) {
      const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < bw && yy < bh && !D[yy * bw + xx] && dist[yy * bw + xx] < 0) nearHole = true;
    }
    if (!nearHole || ellDist(E, x, y) > 2 * tol) continue;
    const u = (x - E.cx) / E.a, v = (y - E.cy) / E.b, r = Math.hypot(u, v);
    rin[secOf(u, v)].push(r + half(u, v, r));
  }
  const pick = (a, f) => a.length ? a.sort((p, q) => p - q)[Math.min(a.length - 1, Math.floor(a.length * f))] : NaN;
  let rho = rin.map((a, i) => { const v = pick(a, 0.8); return isNaN(v) ? pick(rout[i], 0.5) : v; });
  if (rho.every(isNaN)) rho = rho.map(() => 1);
  for (let i = 0; i < S; i++) if (isNaN(rho[i])) {          // fill gaps from the nearest sectors
    let j = 1; while (j < S && isNaN(rho[(i + j) % S]) && isNaN(rho[(i - j + S) % S])) j++;
    const a1 = rho[(i + j) % S], a2 = rho[(i - j + S) % S]; rho[i] = isNaN(a1) ? a2 : isNaN(a2) ? a1 : (a1 + a2) / 2;
  }
  for (let pass = 0; pass < 2; pass++) rho = rho.map((v, i) => (rho[(i + S - 2) % S] + rho[(i + S - 1) % S] + 2 * v + rho[(i + 1) % S] + rho[(i + 2) % S]) / 6);
  const R = { E, rho, S };
  const rdist = (X, Y) => ringDist(R, X, Y);
  // on the text row the loop crosses letters: take only the stroke itself there
  const tolIn = 0.6 * sw + 1;
  // erase: pixels on the loop, and pixels outside it above / below the text row
  const ring = new Uint8Array(cw * ch);
  let rn = 0, cn = 0;
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const k = (y + P) * bw + (x + P); if (!C[k]) continue; cn++;
    const X = x + P, Y = y + P;
    const d = rdist(X, Y), inside = Math.hypot((X - E.cx) / E.a, (Y - E.cy) / E.b) < R.rho[sector(R, X, Y)];
    const inRow = Math.abs(y + by0 - rowCy) <= 0.55 * printH;
    if (d < (inRow ? tolIn : tol) || (!inside && !inRow)) { ring[y * cw + x] = 1; rn++; }   // outside but on the text row: next letter
  }
  return { ring, rn, cn, tol, tolIn, rowCy, R: { E: { cx: E.cx - P + bx0, cy: E.cy - P + by0, a: E.a, b: E.b }, rho, S } };
}
function sector(R, x, y) {
  const { E, S } = R;
  return Math.floor(((Math.atan2((y - E.cy) / E.b, (x - E.cx) / E.a) + Math.PI) / (2 * Math.PI)) * S) % S;
}
// distance of a point from the traced loop (radius profile around the fitted ellipse)
function ringDist(R, x, y) {
  const { E } = R, u = (x - E.cx) / E.a, v = (y - E.cy) / E.b, r = Math.hypot(u, v);
  if (r < 1e-6) return 1e9;
  const t = R.rho[sector(R, x, y)], scale = Math.hypot(E.a * u, E.b * v) / r;   // pixels per unit radius here
  return Math.abs(r - t) * scale;
}
function fitEllipse(p) {
  // least squares for A x^2 + B y^2 + C x + D y = 1 (coordinates centred for stability)
  let mx = 0, my = 0; const m = p.length / 2; for (let i = 0; i < p.length; i += 2) { mx += p[i]; my += p[i + 1]; } mx /= m; my /= m;
  const S = Array.from({ length: 4 }, () => new Float64Array(5));
  for (let i = 0; i < p.length; i += 2) {
    const x = p[i] - mx, y = p[i + 1] - my, v = [x * x, y * y, x, y];
    for (let r = 0; r < 4; r++) { for (let c = 0; c < 4; c++) S[r][c] += v[r] * v[c]; S[r][4] += v[r]; }
  }
  for (let c = 0; c < 4; c++) {               // Gauss-Jordan
    let piv = c; for (let r = c + 1; r < 4; r++) if (Math.abs(S[r][c]) > Math.abs(S[piv][c])) piv = r;
    [S[c], S[piv]] = [S[piv], S[c]]; if (Math.abs(S[c][c]) < 1e-12) return null;
    for (let r = 0; r < 4; r++) if (r !== c) { const f = S[r][c] / S[c][c]; for (let k = c; k < 5; k++) S[r][k] -= f * S[c][k]; }
  }
  const A = S[0][4] / S[0][0], B = S[1][4] / S[1][1], Cc = S[2][4] / S[2][2], D = S[3][4] / S[3][3];
  if (!(A > 0 && B > 0)) return null;
  const cx = -Cc / (2 * A), cy = -D / (2 * B), F = 1 + A * cx * cx + B * cy * cy;
  if (!(F > 0)) return null;
  return { cx: cx + mx, cy: cy + my, a: Math.sqrt(F / A), b: Math.sqrt(F / B) };
}
// approximate distance of a point from the ellipse curve (first-order, Sampson)
function ellDist(E, x, y) {
  const dx = x - E.cx, dy = y - E.cy, a2 = E.a * E.a, b2 = E.b * E.b;
  const f = dx * dx / a2 + dy * dy / b2 - 1, g = 2 * Math.sqrt(dx * dx / (a2 * a2) + dy * dy / (b2 * b2));
  return g > 0 ? Math.abs(f) / g : 1e9;
}

/* Connected components (8-way) with union-find. Returns labels (0 = background) and count. */
function label(mask, w, h) {
  const parent = new Int32Array(w * h + 1);
  const lab = new Int32Array(w * h);
  let next = 1;
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const unite = (a, b) => { a = find(a); b = find(b); if (a !== b) { if (a < b) parent[b] = a; else parent[a] = b; } };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      let l = 0;
      const nb = [];
      if (x > 0 && lab[i - 1]) nb.push(lab[i - 1]);
      if (y > 0) {
        if (lab[i - w]) nb.push(lab[i - w]);
        if (x > 0 && lab[i - w - 1]) nb.push(lab[i - w - 1]);
        if (x < w - 1 && lab[i - w + 1]) nb.push(lab[i - w + 1]);
      }
      if (!nb.length) { l = next; parent[next] = next; next++; }
      else { l = nb[0]; for (let k = 1; k < nb.length; k++) unite(l, nb[k]); }
      lab[i] = l;
    }
  }
  // flatten to compact ids
  const remap = new Int32Array(next);
  let count = 0;
  for (let l = 1; l < next; l++) { const r = find(l); if (!remap[r]) remap[r] = ++count; remap[l] = remap[r]; }
  for (let i = 0; i < lab.length; i++) if (lab[i]) lab[i] = remap[lab[i]];
  return { lab, count };
}

/* ------------------------------------------------------- page detection */

function detectPage(img) {
  // Work on a small copy (long side ~400px).
  const scale = Math.min(1, 400 / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
  // "Whiteness" = darkest colour channel: white paper is high, a yellow / brown / coloured
  // table is low even when it is bright.
  const g0 = new Uint8ClampedArray(img.width * img.height);
  for (let i = 0, j = 0; j < g0.length; i += 4, j++) g0[j] = Math.min(img.data[i], img.data[i + 1], img.data[i + 2]);
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    g[y * w + x] = g0[Math.min(img.height - 1, Math.floor(y / scale)) * img.width + Math.min(img.width - 1, Math.floor(x / scale))];
  }
  // Smooth away the text so the paper becomes one bright blob.
  const s = boxBlur(g, w, h, 3);
  const s8 = new Uint8ClampedArray(s);
  const thr = otsu(s8);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = s8[i] > thr ? 1 : 0;
  const { lab, count } = label(mask, w, h);
  const area = new Int32Array(count + 1);
  for (let i = 0; i < lab.length; i++) area[lab[i]]++;
  let best = 0;
  for (let l = 1; l <= count; l++) if (area[l] > area[best] || best === 0) best = l;
  const full = [[0, 0], [img.width, 0], [img.width, img.height], [0, img.height]];
  if (!best || area[best] < 0.15 * w * h) return full;
  // Corners = extreme points along the diagonals.
  let tl = [0, 0, 1e9], tr = [0, 0, -1e9], br = [0, 0, -1e9], bl = [0, 0, 1e9];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (lab[y * w + x] !== best) continue;
    const a = x + y, d = x - y;
    if (a < tl[2]) tl = [x, y, a];
    if (a > br[2]) br = [x, y, a];
    if (d > tr[2]) tr = [x, y, d];
    if (d < bl[2]) bl = [x, y, d];
  }
  const inv = 1 / scale;
  const c = [tl, tr, br, bl].map(p => [Math.min(img.width, (p[0] + 0.5) * inv), Math.min(img.height, (p[1] + 0.5) * inv)]);
  // Sanity check: quadrilateral must be reasonably big.
  const quadArea = Math.abs(polyArea(c));
  if (quadArea < 0.15 * img.width * img.height) return full;
  return c;
}

function polyArea(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const j = (i + 1) % p.length; a += p[i][0] * p[j][1] - p[j][0] * p[i][1]; }
  return a / 2;
}

/* ------------------------------------------------------- perspective warp */

// Solve 8x8 linear system for homography mapping (u,v) of output rect -> (x,y) of source quad.
function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = src[i], [x, y] = dst[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
  }
  // Gaussian elimination
  const n = 8;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const h = new Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * h[k];
    h[r] = s / A[r][r];
  }
  return [...h, 1];
}

function warp(img, corners, outW, outH) {
  const H = homography([[0, 0], [outW, 0], [outW, outH], [0, outH]], corners);
  const out = new ImageData(outW, outH);
  const od = out.data, sd = img.data, sw = img.width, sh = img.height;
  // Rough supersampling factor: if the source region is much bigger than output, average 2x2 samples.
  for (let v = 0; v < outH; v++) {
    for (let u = 0; u < outW; u++) {
      const cu = u + 0.5, cv = v + 0.5;
      const z = H[6] * cu + H[7] * cv + 1;
      let x = (H[0] * cu + H[1] * cv + H[2]) / z - 0.5;
      let y = (H[3] * cu + H[4] * cv + H[5]) / z - 0.5;
      if (x < 0) x = 0; if (y < 0) y = 0;
      if (x > sw - 1.001) x = sw - 1.001; if (y > sh - 1.001) y = sh - 1.001;
      const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      const o = (v * outW + u) * 4;
      for (let c = 0; c < 3; c++) {
        const top = sd[i00 + c] + (sd[i10 + c] - sd[i00 + c]) * fx;
        const bot = sd[i01 + c] + (sd[i11 + c] - sd[i01 + c]) * fx;
        od[o + c] = top + (bot - top) * fy;
      }
      od[o + 3] = 255;
    }
  }
  return out;
}


/* Straight printed lines (underlines, blanks, table and box borders) and small closed boxes
 * (tick boxes). Runs may drift by a pixel per step so slightly tilted lines still count. */
function findLines(ink, w, h, printH) {
  const N = w * h;
  // ink smeared by one pixel across the run direction
  const inkV = new Uint8Array(N), inkH = new Uint8Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x;
    if (ink[k] || (y > 0 && ink[k - w]) || (y < h - 1 && ink[k + w])) inkV[k] = 1;
    if (ink[k] || (x > 0 && ink[k - 1]) || (x < w - 1 && ink[k + 1])) inkH[k] = 1;
  }
  // straight lines: horizontal / vertical runs
  const longRun = Math.round(2.6 * printH), shortRun = Math.round(0.9 * printH);
  const hRun = new Uint8Array(N), vRun = new Uint8Array(N), lineKeep = new Uint8Array(N);
  const runs = (along, across, idx, mark, src) => {
    for (let a = 0; a < across; a++) {
    let i = 0;
    while (i < along) {
      if (!src[idx(a, i)]) { i++; continue; }
      let e = i, gap = 0, j = i;
      while (j < along && gap <= 2) { if (src[idx(a, j)]) { e = j; gap = 0; } else gap++; j++; }
      const len = e - i + 1;
      if (len >= shortRun) for (let t = i; t <= e; t++) { const k = idx(a, t); if (!ink[k]) continue; mark[k] = 1; if (len >= longRun) lineKeep[k] = 1; }
      i = e + 1;
    }
    }
  };
  runs(w, h, (y, x) => y * w + x, hRun, inkV);
  runs(h, w, (x, y) => y * w + x, vRun, inkH);
  { // short runs count only when they make a small closed box (tick boxes)
    const rm = new Uint8Array(N);
    for (let k = 0; k < N; k++) if ((hRun[k] || vRun[k]) && !lineKeep[k]) rm[k] = 1;
    const { lab, count } = label(rm, w, h);
    const x0 = new Int32Array(count + 1).fill(1e9), y0 = new Int32Array(count + 1).fill(1e9), x1 = new Int32Array(count + 1).fill(-1), y1 = new Int32Array(count + 1).fill(-1);
    for (let k = 0; k < N; k++) { const l = lab[k]; if (!l) continue; const x = k % w, y = (k / w) | 0; if (x < x0[l]) x0[l] = x; if (x > x1[l]) x1[l] = x; if (y < y0[l]) y0[l] = y; if (y > y1[l]) y1[l] = y; }
    const side = new Uint8Array(count + 1), t = Math.max(3, Math.round(printH * 0.2));
    for (let k = 0; k < N; k++) {
    const l = lab[k]; if (!l) continue; const x = k % w, y = (k / w) | 0;
    if (hRun[k]) { if (y - y0[l] <= t) side[l] |= 1; if (y1[l] - y <= t) side[l] |= 2; }
    if (vRun[k]) { if (x - x0[l] <= t) side[l] |= 4; if (x1[l] - x <= t) side[l] |= 8; }
    }
    for (let k = 0; k < N; k++) { const l = lab[k]; if (l && side[l] === 15) lineKeep[k] = 1; }
  }
  for (let k = 0; k < N; k++) if (!ink[k]) { lineKeep[k] = 0; }
  return dilate(lineKeep, w, h, 1);
}

/* ---------------------------------------------------------------- cleaning */

/*
 * settings:
 *   removeRed, removeBlue, removeGreen : bool  - remove coloured ink by colour
 *   removePencil : bool                 - remove grey pencil strokes
 *   pencilLevel  : 0..100               - how aggressively to treat grey as pencil (higher = more removed)
 *   colourLevel  : 0..100               - how faint a colour counts as ink (higher = more removed)
 *   darkness     : 0..100               - how much to darken the remaining print
 *   keepColour   : bool                 - keep colours in printed pictures (otherwise black & white)
 *   blankLines   : bool                 - clear handwriting written on fill-in-the-blank lines
 *   bandHeight   : px at 200dpi         - how far above a blank line answers are cleared
 */
function clean(img, st) {
  const w = img.width, h = img.height, N = w * h, d = img.data;

  // 1. Estimate paper brightness per channel (illumination) and flatten shadows.
  const bs = 16; // block size
  const bw = Math.ceil(w / bs), bh = Math.ceil(h / bs);
  const bgBlocks = [new Float32Array(bw * bh), new Float32Array(bw * bh), new Float32Array(bw * bh)];
  {
    // Per block: take a high percentile of brightness (paper), via max of luminance-sorted sample.
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      const hist = new Uint16Array(256);
      const sumC = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
      let n = 0;
      for (let y = by * bs; y < Math.min(h, by * bs + bs); y += 2) for (let x = bx * bs; x < Math.min(w, bx * bs + bs); x += 2) {
        const i = (y * w + x) * 4;
        const L = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
        hist[L]++; sumC[0][L] += d[i]; sumC[1][L] += d[i + 1]; sumC[2][L] += d[i + 2]; n++;
      }
      // average of the brightest 25% of samples
      let need = Math.max(1, n * 0.25), got = 0; const acc = [0, 0, 0];
      for (let L = 255; L >= 0 && got < need; L--) {
        if (!hist[L]) continue;
        const take = Math.min(hist[L], need - got);
        const f = take / hist[L];
        acc[0] += sumC[0][L] * f; acc[1] += sumC[1][L] * f; acc[2] += sumC[2][L] * f; got += take;
      }
      const k = by * bw + bx;
      for (let c = 0; c < 3; c++) bgBlocks[c][k] = acc[c] / got;
    }
  }
  // Blocks covered by big dark areas (pictures, filled shapes) give a wrong paper estimate.
  // Mark blocks much darker than the brightest paper around them as invalid and fill them
  // in from valid neighbours, then smooth.
  const bg = bgBlocks.map(b => {
    const R = 12, lm = new Float32Array(bw * bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      let mx = 0;
      for (let yy = Math.max(0, y - R); yy <= Math.min(bh - 1, y + R); yy++)
        for (let xx = Math.max(0, x - R); xx <= Math.min(bw - 1, x + R); xx++) if (b[yy * bw + xx] > mx) mx = b[yy * bw + xx];
      lm[y * bw + x] = mx;
    }
    let m = new Float32Array(bw * bh), valid = new Uint8Array(bw * bh);
    for (let k = 0; k < m.length; k++) { if (b[k] >= 0.75 * lm[k]) { valid[k] = 1; m[k] = b[k]; } }
    for (let it = 0; it < bw + bh; it++) {
      let changed = false; const nv = valid.slice(), nm = m.slice();
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const k = y * bw + x; if (valid[k]) continue;
        let s2 = 0, n = 0;
        if (x > 0 && valid[k - 1]) { s2 += m[k - 1]; n++; }
        if (x < bw - 1 && valid[k + 1]) { s2 += m[k + 1]; n++; }
        if (y > 0 && valid[k - bw]) { s2 += m[k - bw]; n++; }
        if (y < bh - 1 && valid[k + bw]) { s2 += m[k + bw]; n++; }
        if (n) { nm[k] = s2 / n; nv[k] = 1; changed = true; }
      }
      m = nm; valid = nv; if (!changed) break;
    }
    for (let k = 0; k < m.length; k++) if (!valid[k]) m[k] = lm[k];
    return boxBlur(m, bw, bh, 2);
  });
  const bgAt = (c, x, y) => {
    const fx = Math.min(bw - 1.001, Math.max(0, x / bs - 0.5)), fy = Math.min(bh - 1.001, Math.max(0, y / bs - 0.5));
    const x0 = fx | 0, y0 = fy | 0, ax = fx - x0, ay = fy - y0, b = bg[c];
    const x1 = Math.min(bw - 1, x0 + 1), y1 = Math.min(bh - 1, y0 + 1);
    const t = b[y0 * bw + x0] + (b[y0 * bw + x1] - b[y0 * bw + x0]) * ax;
    const u = b[y1 * bw + x0] + (b[y1 * bw + x1] - b[y1 * bw + x0]) * ax;
    return Math.max(40, t + (u - t) * ay);
  };

  // Normalised colour image (paper -> 255).
  const R = new Uint8ClampedArray(N), G = new Uint8ClampedArray(N), B = new Uint8ClampedArray(N), L = new Uint8ClampedArray(N);
  for (let y = 0; y < h; y++) {
    // compute bg at row level every 4 px to save time
    for (let x = 0; x < w; x++) {
      const k = y * w + x, i = k * 4;
      const r = d[i] * 255 / bgAt(0, x, y), g = d[i + 1] * 255 / bgAt(1, x, y), b = d[i + 2] * 255 / bgAt(2, x, y);
      R[k] = r; G[k] = g; B[k] = b;
      L[k] = (R[k] * 77 + G[k] * 150 + B[k] * 29) >> 8;
    }
  }

  // 2. Coloured ink mask (red / blue / green) by hue and saturation.
  const colMin = 70 - (st.colourLevel ?? 50) * 0.5;       // chroma threshold 70..20
  const inkMask = new Uint8Array(N);
  let inkCount = 0;
  if (st.removeRed || st.removeBlue || st.removeGreen) {
    for (let k = 0; k < N; k++) {
      const r = R[k], g = G[k], b = B[k];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), ch = mx - mn;
      if (ch < colMin) continue;
      // very dark pixels are printed black even if slightly tinted
      if (mx < 60) continue;
      let hue;
      if (mx === r) hue = 60 * (((g - b) / ch) % 6);
      else if (mx === g) hue = 60 * ((b - r) / ch + 2);
      else hue = 60 * ((r - g) / ch + 4);
      if (hue < 0) hue += 360;
      const isRed = hue >= 320 || hue <= 30;     // red, pink, orange-red
      const isBlue = hue >= 190 && hue <= 280;   // blue / violet ball-pen
      const isGreen = hue >= 80 && hue <= 170;
      if ((st.removeRed && isRed) || (st.removeBlue && isBlue) || (st.removeGreen && isGreen)) { inkMask[k] = 1; inkCount++; }
    }
  }
  // Grow the ink mask a little to swallow the faint anti-aliased edge of each stroke,
  // but only onto pixels that are not strong black print.
  const inkGrown = dilate(inkMask, w, h, 2);

  // 3. Pencil mask.
  const pl = st.pencilLevel ?? 50;
  const darkCut = Math.round(140 - pl * 0.9);  // 140..50: darker than this = printed ink core
  const paperCut = 225;                         // lighter than this = paper
  const pencil = new Uint8Array(N);
  let pencilCount = 0;
  if (st.removePencil) {
    // Lightly smoothed brightness so sensor noise does not create fake "dark" specks.
    const Ls = boxBlur(Float32Array.from(L), w, h, 1);
    const core0 = new Uint8Array(N), ink = new Uint8Array(N);
    for (let k = 0; k < N; k++) {
      if (inkGrown[k]) continue;
      if (L[k] < paperCut) ink[k] = 1;
      if (Ls[k] < darkCut) core0[k] = 1;
    }
    // Drop tiny dark specks (noise / dark spots inside pencil strokes).
    const cl = label(core0, w, h);
    const carea = new Int32Array(cl.count + 1);
    for (let k = 0; k < N; k++) carea[cl.lab[k]]++;
    const core = new Uint8Array(N);
    for (let k = 0; k < N; k++) if (core0[k] && carea[cl.lab[k]] >= 10) core[k] = 1;
    // Solid areas (printed grey pictures, shaded boxes) are never treated as pencil strokes.
    const dens = boxBlur(Float32Array.from(ink), w, h, 7);
    // (a) component rule: strokes with (almost) no dark core are pencil.
    const { lab, count } = label(ink, w, h);
    const tot = new Int32Array(count + 1), dark = new Int32Array(count + 1), dark0 = new Int32Array(count + 1);
    for (let k = 0; k < N; k++) { const l = lab[k]; if (l) { tot[l]++; if (core[k]) dark[l]++; if (core0[k]) dark0[l]++; } }
    const minFrac = 0.02 + pl * 0.002;           // share of dark pixels a big stroke needs to count as print
    const isPencilComp = new Uint8Array(count + 1);
    for (let l = 1; l <= count; l++) {
      if (tot[l] < 300) { isPencilComp[l] = dark0[l] === 0 ? 1 : 2; } // 2 = small print mark (dot, colon), keep whole
      else if (dark[l] < minFrac * tot[l]) isPencilComp[l] = 1;
    }
    // (b) pixel rule: grey pixels far from any dark core are pencil.
    const nearCore = dilate(core, w, h, 2);
    for (let k = 0; k < N; k++) {
      if (!ink[k] || dens[k] > 0.6) continue;
      const pc = isPencilComp[lab[k]];
      if (pc === 2) continue;
      if (pc === 1 || !nearCore[k]) { pencil[k] = 1; pencilCount++; }
    }
  }

  // 3a. Printed words found by text recognition (optional, from the main thread).
  const hasWords = Array.isArray(st.words) && st.words.length > 5 && st.keepPrintOnly !== false;
  let printH = Math.round(30 * w / 1654), strong = null, rowsP = [];
  if (hasWords) {
    const conf = st.words.filter(q => q[4] >= 60 && q[3] - q[1] > 4);
    const hs = conf.map(q => q[3] - q[1]).sort((a, b) => a - b);
    if (hs.length) printH = hs[hs.length >> 1];
    rowsP = conf.filter(q => q[3] - q[1] < 2.2 * printH).map(q => ({ cy: (q[1] + q[3]) / 2, h: q[3] - q[1], x0: q[0], x1: q[2] }));
    strong = new Uint8Array(N);
    const pad = Math.max(2, Math.round(printH * 0.12));
    for (const q of conf) {
      if (q[3] - q[1] >= 1.8 * printH) continue;   // big neat handwriting can be read too; big print is kept by rowFit
      for (let y = Math.max(0, q[1] - pad); y <= Math.min(h - 1, q[3] + pad); y++)
        for (let x = Math.max(0, q[0] - pad); x <= Math.min(w - 1, q[2] + pad); x++) strong[y * w + x] = 1;
    }
  }
  // Is something of height hh centred at cy sitting on a row of printed text, at print size?
  const rowFit = (cy, hh) => rowsP.some(r => Math.abs(r.cy - cy) < 0.5 * r.h && hh <= 1.3 * r.h);
  // Lines of print the recogniser was unsure about (low confidence, e.g. a faint or bold line):
  // words of print size that sit in a straight row with two or more others count too, locally.
  const rowsW = [];
  if (st.words) {
    const cand = st.words.filter(q => q[4] >= 20 && q[4] < 60 && q[3] - q[1] >= 0.7 * printH && q[3] - q[1] <= 1.4 * printH && q[2] - q[0] >= 0.8 * printH);
    const all = st.words.filter(q => q[4] >= 20 && q[3] - q[1] >= 0.6 * printH && q[3] - q[1] <= 1.5 * printH);
    for (const q of cand) {
      const cy = (q[1] + q[3]) / 2;
      let n = 0;
      for (const o of all) if (o !== q && Math.abs((o[1] + o[3]) / 2 - cy) < 0.3 * printH && Math.abs(Math.max(o[0], q[0]) - Math.min(o[2], q[2])) < 12 * printH) n++;
      if (n >= 2) rowsW.push({ cy, h: q[3] - q[1], x0: q[0], x1: q[2] });
    }
  }
  const rowFitWeak = (cx, cy, hh) => rowsW.some(r => Math.abs(r.cy - cy) < 0.45 * r.h && hh <= 1.25 * r.h && cx >= r.x0 - 0.5 * printH && cx <= r.x1 + 0.5 * printH);
  // ...and right next to a printed word (a letter or bracket the recogniser missed)
  const rowFitNear = (cy, hh, x0, x1) => rowsP.some(r => Math.abs(r.cy - cy) < 0.45 * r.h && hh <= 1.25 * r.h &&
    x0 < r.x1 + 4 * r.h && x1 > r.x0 - 4 * r.h);

  // 3b. Answers written on fill-in-the-blank lines ("_______").
  // Find long thin horizontal printed lines and clear the handwriting in a band just above
  // (and slightly below) each one, keeping the line itself. Box edges are skipped.
  const answerMask = new Uint8Array(N);
  let answerLines = 0;
  if (st.blankLines) {
    const scale = w / 1654;                       // tuned at 200 dpi A4
    const minLen = Math.round(80 * scale), maxThick = Math.max(3, Math.round(9 * scale));
    const bandUp = Math.round((st.bandHeight ?? 80) * scale), bandDown = hasWords ? 0 : Math.round(16 * scale);
    const dark = new Uint8Array(N);
    for (let k = 0; k < N; k++) if (L[k] < 150 && !inkGrown[k]) dark[k] = 1;
    // horizontal runs (tolerate 3 px gaps) -> per-row segments. A photo taken at a slight angle
    // leaves lines a little slanted, so look 2 rows up and down for the run.
    const darkV = new Uint8Array(N);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x; if (!dark[k]) continue;
      for (let dy = -2; dy <= 2; dy++) { const yy = y + dy; if (yy >= 0 && yy < h) darkV[yy * w + x] = 1; }
    }
    const segs = [];
    for (let y = 0; y < h; y++) {
      let x = 0; const row = y * w;
      while (x < w) {
        if (!dark[row + x]) { x++; continue; }
        let x1 = x, gap = 0, end = x;
        while (x1 < w && gap <= 3) { if (darkV[row + x1]) { if (dark[row + x1]) end = x1; else end = Math.max(end, x1); gap = 0; } else gap++; x1++; }
        if (end - x + 1 >= minLen) segs.push([y, x, end]);
        x = end + 1;
      }
    }
    // group overlapping segments in neighbouring rows into lines
    const lines = [];
    let open = [];
    for (const [y, a, b] of segs) {
      open = open.filter(l => l.y1 >= y - 1);
      let hit = null;
      for (const l of open) if (l.y1 >= y - 1 && a <= l.lastB + 8 && b >= l.lastA - 8) { hit = l; break; }
      if (hit) { hit.y1 = y; hit.x0 = Math.min(hit.x0, a); hit.x1 = Math.max(hit.x1, b); hit.rows.push([y, a, b]); hit.lastA = a; hit.lastB = b; }
      else { const l = { y0: y, y1: y, x0: a, x1: b, lastA: a, lastB: b, rows: [[y, a, b]] }; lines.push(l); open.push(l); }
    }
    const lineMask = new Uint8Array(N);
    // Box borders are straight; a tall handwritten letter at the start of a blank is not.
    const edgeSrc = hasWords ? findLines(dark, w, h, printH) : dark;
    const colInk = (x, ya, yb) => { // share of rows with ink in a 5px wide column strip
      let n = 0, t = 0;
      for (let y = Math.max(0, ya); y <= Math.min(h - 1, yb); y++) {
        t++; for (let dx = -2; dx <= 2; dx++) { const xx = x + dx; if (xx >= 0 && xx < w && edgeSrc[y * w + xx]) { n++; break; } }
      }
      return t ? n / t : 0;
    };
    // a line that carries straight on into another one (a gap where a letter or a box stroke
    // crosses it) is part of a long rule or box border, not a blank to fill in
    const cy = (l) => (l.y0 + l.y1) / 2;
    for (const l of lines) for (const o of lines) if (o !== l && Math.abs(cy(o) - cy(l)) < 6 * scale &&
      ((o.x0 - l.x1 >= -2 && o.x0 - l.x1 <= 15 * scale) || (l.x0 - o.x1 >= -2 && l.x0 - o.x1 <= 15 * scale)) &&
      (o.x1 - o.x0) + (l.x1 - l.x0) > 0.6 * w) { l.rule = true; break; }
    for (const l of lines) {
      let px = 0; for (const r of l.rows) px += r[2] - r[1] + 1;
      if (px / (l.x1 - l.x0 + 1) > maxThick) continue;        // thick bar, not an answer line
      for (const [y, a, b] of l.rows) for (let x = a; x <= b; x++) lineMask[y * w + x] = 1;
      // skip box edges: a vertical stroke rising from / falling below either end of the line
      // (search a little to both sides, for boxes with rounded corners)
      const up = Math.round(40 * scale), reach = Math.round(24 * scale);
      let yL = l.y0, yR = l.y0;   // line height at its left / right end (lines may slope)
      for (const r of l.rows) { if (r[1] <= l.x0 + 2) yL = r[0]; if (r[2] >= l.x1 - 2) yR = r[0]; }
      // a stroke beyond the end of the line only counts if the line runs into it (a corner),
      // not a separate border a little further on
      const joined = (xa, xb, y) => {
        for (let x = Math.min(xa, xb); x <= Math.max(xa, xb); x++) {
          if (x < 0 || x >= w) return false;
          let hit = false;
          for (let yy = Math.max(0, y - reach); yy <= Math.min(h - 1, y + reach) && !hit; yy++) if (dark[yy * w + x]) hit = true;
          if (!hit) return false;
        }
        return true;
      };
      let edge = 0;
      for (let o = -reach; o <= reach && edge <= 0.8; o += 2) {
        const okL = o >= 0 || joined(l.x0 + o, l.x0, yL), okR = o >= 0 || joined(l.x1, l.x1 - o, yR);
        if (okL) edge = Math.max(edge, colInk(l.x0 + o, yL - up, yL - 6), colInk(l.x0 + o, yL + 6, yL + up));
        if (okR) edge = Math.max(edge, colInk(l.x1 - o, yR - up, yR - 6), colInk(l.x1 - o, yR + 6, yR + up));
      }
      if (edge > 0.8 || l.rule) continue;
      if (l.x1 - l.x0 > 0.85 * w) continue;                    // full-width rule, not a blank
      const m = Math.round(3 * scale);
      // What is written above the line? Printed (underlined) words are darker and crisper
      // than pencil / pen answers. Look at the darkest fifth of the ink in the band.
      const hist = new Uint32Array(256); let inkN = 0;
      for (let y = Math.max(0, l.y0 - bandUp); y < l.y0 - 2; y++)
        for (let x = Math.max(0, l.x0); x <= Math.min(w - 1, l.x1); x++) {
          const k = y * w + x; if (L[k] < paperCut - 40 && !inkGrown[k]) { hist[L[k]]++; inkN++; }
        }
      let acc = 0, p20 = 255;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= inkN * 0.2) { p20 = v; break; } }
      l.p20 = p20; l.inkN = inkN;
      // Without text recognition: skip lines whose writing looks like dark, crisp print.
      // With text recognition the printed words are protected word by word below instead.
      if (!hasWords && inkN > 30 && p20 < (st.printDark ?? 45)) continue;
      if (hasWords) {
        // Underlined printed text (headings, underlined words) is not a blank to fill in:
        // check how much of the line has recognised print-size words sitting on it.
        const segs2 = [];
        // an underline that starts under a clearly printed word is underlined print (heading);
        // then less certain words on the same row count as print too
        const near = (q) => q[3] >= l.y0 - 0.7 * printH && q[3] <= l.y1 + 0.5 * printH;
        const printStart = st.words.some(q => q[4] >= 60 && near(q) && q[2] - q[0] > 0.8 * printH &&
          ((q[0] >= l.x0 - printH && q[0] <= l.x0 + 1.5 * printH) || (q[2] >= l.x0 - 0.8 * printH && q[2] <= l.x0 + 0.5 * printH)));
        for (const q of st.words) {
          const hh = q[3] - q[1];
          if (q[3] < l.y0 - 0.7 * printH || q[3] > l.y1 + 0.5 * printH || q[2] < l.x0 || q[0] > l.x1) continue;
          if (!(q[4] >= 60 || (printStart && rowFit((q[1] + q[3]) / 2, hh))) || hh > 1.5 * printH) continue;
          segs2.push([Math.max(l.x0, q[0]), Math.min(l.x1, q[2])]);
        }
        segs2.sort((a, b) => a[0] - b[0]);
        let cov = 0, end = -1;
        for (const [a0, a1] of segs2) { if (a1 <= end) continue; cov += a1 - Math.max(a0, end + 1) + 1; end = a1; }
        if (cov > 0.35 * (l.x1 - l.x0 + 1)) continue;
      }
      l.answer = true; answerLines++;
      // The feet of printed letters right after the blank can join the line, so the line looks
      // longer than it is: stop the band where a recognised printed word starts.
      let ax0 = l.x0 - m, ax1 = l.x1 + m;
      if (hasWords) for (const q of st.words) {
        const hh = q[3] - q[1];
        if (q[4] < 40 || hh > 1.5 * printH || hh < 0.5 * printH || q[3] < l.y0 - 0.6 * printH || q[1] > l.y0) continue;
        if (q[2] - q[0] < 0.8 * printH) continue;
        // a confidently read word starting well inside the line (answers start near the line's start)
        if (q[4] >= 50 && q[0] > l.x0 + 3 * printH && q[0] < ax1) ax1 = Math.min(ax1, q[0] - 2);
      }
      // and do not reach up into the line of print above the blank
      let top = l.y0 - bandUp;
      if (hasWords) for (const q of st.words) {
        const hh = q[3] - q[1];
        if (q[3] >= l.y0 - 0.6 * printH || q[3] < top || q[2] < ax0 || q[0] > ax1 || hh > 2 * printH) continue;
        if (q[4] >= 60 || rowsW.some(r => r.x0 === q[0] && r.cy === (q[1] + q[3]) / 2)) top = Math.max(top, q[3] + 2);
      }
      for (let y = Math.max(0, top); y <= Math.min(h - 1, l.y1 + bandDown); y++)
        for (let x = Math.max(0, ax0); x <= Math.min(w - 1, ax1); x++) answerMask[y * w + x] = 1;
    }
    // keep the line pixels themselves (thickened by 1px)
    const keepLine = dilate(lineMask, w, h, 1);
    for (let k = 0; k < N; k++) if (answerMask[k] && (keepLine[k] || L[k] >= paperCut)) answerMask[k] = 0;
  }


  // 3c. "Keep only the print" (needs the printed words from text recognition).
  // Everything that is not printed text, a straight printed line / box, or a picture is treated
  // as writing and removed: True/False answers, dark pencil, ticks, crosses, circles, scribbles.
  let smartErase = null;
  if (hasWords) {
    const ink = new Uint8Array(N);
    for (let k = 0; k < N; k++) if (L[k] < 200 && !inkGrown[k]) ink[k] = 1;
    const keepL = findLines(ink, w, h, printH);
    // judge the remaining ink blob by blob (lines removed so letters do not merge with underlines)
    const rest = new Uint8Array(N);
    for (let k = 0; k < N; k++) if (ink[k] && !keepL[k]) rest[k] = 1;
    // Text rows of print: where a circle or tick runs through printed letters, keep the part that
    // lies inside the text row so the letters survive (only the loops above / below go).
    const rowMask = new Uint8Array(N);
    for (const q of st.words) {
      const hh = q[3] - q[1];
      if (q[4] < 60 || hh >= 1.8 * printH) continue;
      const cy = (q[1] + q[3]) / 2, r = 0.42 * hh;
      for (let y = Math.max(0, Math.round(cy - r)); y <= Math.min(h - 1, Math.round(cy + r)); y++)
        for (let x = Math.max(0, q[0] - Math.round(0.3 * hh)); x <= Math.min(w - 1, q[2] + Math.round(0.3 * hh)); x++) rowMask[y * w + x] = 1;
    }
    // Circles drawn round a printed word or option letter: find the loop (an ellipse fitted to the
    // outer edge of the blob), erase the ink on that curve and the loop's tails above / below the
    // text row. The letters inside, and a neighbouring letter the loop runs through, stay.
    const ringErase = new Uint8Array(N);
    {
      const { lab, count } = label(rest, w, h);
      const x0 = new Int32Array(count + 1).fill(1e9), y0 = new Int32Array(count + 1).fill(1e9), x1 = new Int32Array(count + 1).fill(-1), y1 = new Int32Array(count + 1).fill(-1);
      for (let k = 0; k < N; k++) {
        const l = lab[k]; if (!l) continue; const x = k % w, y = (k / w) | 0;
        if (x < x0[l]) x0[l] = x; if (x > x1[l]) x1[l] = x; if (y < y0[l]) y0[l] = y; if (y > y1[l]) y1[l] = y;
      }
      const gap = Math.max(2, Math.round(0.1 * printH));
      for (let l = 1; l <= count; l++) {
        const bw2 = x1[l] - x0[l] + 1, bh2 = y1[l] - y0[l] + 1, cyc = (y0[l] + y1[l]) / 2;
        if (bh2 < 1.05 * printH || bh2 > 3.2 * printH || bw2 < 0.8 * printH || bw2 > 9 * printH) continue;
        let rowCy = cyc, bd = 1e9;
        for (const rr of rowsP) { const dd = Math.abs(rr.cy - cyc); if (dd < bd && rr.x1 > x0[l] - 6 * printH && rr.x0 < x1[l] + 6 * printH) { bd = dd; rowCy = rr.cy; } }
        if (bd > 0.7 * printH) continue;                                       // not on a line of print
        const r = ringOf(lab, l, w, x0[l], y0[l], x1[l], y1[l], gap, printH, rowCy);
        if (!r) continue;
        const cw = bw2;
        for (let y = y0[l]; y <= y1[l]; y++) for (let x = x0[l]; x <= x1[l]; x++) if (r.ring[(y - y0[l]) * cw + (x - x0[l])]) ringErase[y * w + x] = 1;
        const E = r.R.E, mx = Math.max(...r.R.rho), m = Math.ceil(r.tol) + 1;
        for (let y = Math.max(0, Math.floor(E.cy - E.b * mx - m)); y <= Math.min(h - 1, Math.ceil(E.cy + E.b * mx + m)); y++)
          for (let x = Math.max(0, Math.floor(E.cx - E.a * mx - m)); x <= Math.min(w - 1, Math.ceil(E.cx + E.a * mx + m)); x++) {
            const k = y * w + x; if (!rest[k]) continue; const dd = ringDist(r.R, x, y);
            if (dd < (Math.abs(y - rowCy) <= 0.55 * printH ? r.tolIn : r.tol)) ringErase[k] = 1;
          }
      }
      for (let k = 0; k < N; k++) if (ringErase[k]) rest[k] = 0;
    }
    const { lab, count } = label(rest, w, h);
    const x0 = new Int32Array(count + 1).fill(1e9), y0 = new Int32Array(count + 1).fill(1e9), x1 = new Int32Array(count + 1).fill(-1), y1 = new Int32Array(count + 1).fill(-1);
    const cnt = new Int32Array(count + 1), inS = new Int32Array(count + 1), inBand = new Int32Array(count + 1), outRow = new Int32Array(count + 1);
    for (let k = 0; k < N; k++) {
      const l = lab[k]; if (!l) continue; const x = k % w, y = (k / w) | 0;
      if (x < x0[l]) x0[l] = x; if (x > x1[l]) x1[l] = x; if (y < y0[l]) y0[l] = y; if (y > y1[l]) y1[l] = y;
      cnt[l]++; if (strong[k]) inS[l]++; if (answerMask[k]) inBand[l]++; if (!strong[k] && !rowMask[k]) outRow[l]++;
    }
    const keepC = new Uint8Array(count + 1), markC = new Uint8Array(count + 1), picture = new Uint8Array(N);
    const big = 3.6 * printH;
    for (let l = 1; l <= count; l++) {
      const bw2 = x1[l] - x0[l] + 1, bh2 = y1[l] - y0[l] + 1;
      if (bw2 >= big && bh2 >= big && cnt[l] > 0.02 * bw2 * bh2) {          // a drawing / logo
        for (let y = y0[l]; y <= y1[l]; y++) for (let x = x0[l]; x <= x1[l]; x++) picture[y * w + x] = 1;
        keepC[l] = 1; continue;
      }
      // Ticks and crosses drawn over printed words: most of the stroke sticks out of the word
      // box, so it cannot be part of a printed letter -> remove the whole mark.
      if (inS[l] > 0 && outRow[l] > 0.45 * cnt[l] && bh2 > 0.9 * printH) { markC[l] = 1; continue; }
      if (inS[l] >= 0.3 * cnt[l] && bh2 <= 1.6 * printH) { keepC[l] = 1; continue; }   // part of a printed word
      if (inBand[l] > 0.2 * cnt[l]) continue;                                 // written on a blank line
      if (bw2 <= 4 * printH && (rowFit((y0[l] + y1[l]) / 2, bh2) || rowFitWeak((x0[l] + x1[l]) / 2, (y0[l] + y1[l]) / 2, bh2))) keepC[l] = 1; // missed bit of print
    }
    smartErase = ringErase;
    for (let k = 0; k < N; k++) {
      if (!rest[k] || picture[k] || keepC[lab[k]]) continue;
      const l = lab[k];
      if (markC[l]) { smartErase[k] = 1; continue; }
      if (strong[k]) continue;
      if (rowMask[k] && !answerMask[k] && inBand[l] <= 0.2 * cnt[l] && y1[l] - y0[l] <= 3 * printH) continue;
      smartErase[k] = 1;
    }
  }

  let ocrLines = null;
  if (st.forOcr) {
    const ink = new Uint8Array(N);
    for (let k = 0; k < N; k++) if (L[k] < 200 && !inkGrown[k]) ink[k] = 1;
    ocrLines = findLines(ink, w, h, printH);
  }

  // 4. Compose outputs.
  const dk = (st.darkness ?? 50) / 100;
  const tone = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    // clean white paper, deepen dark print
    let t = (v - 40) / (paperCut - 10 - 40);
    t = Math.min(1, Math.max(0, t));
    t = Math.pow(t, 1 + dk * 1.5);
    tone[v] = Math.round(t * 255);
  }
  const clean = new ImageData(w, h), base = new ImageData(w, h);
  const cd = clean.data, bd = base.data;
  const keep = !!st.keepColour;
  for (let k = 0; k < N; k++) {
    const i = k * 4;
    let r, g, b;
    if (keep) {
      const t = tone[L[k]] / Math.max(1, L[k]);
      r = R[k] * t; g = G[k] * t; b = B[k] * t;
      if (L[k] >= paperCut - 10) r = g = b = 255;
    } else { r = g = b = tone[L[k]]; }
    bd[i] = r; bd[i + 1] = g; bd[i + 2] = b; bd[i + 3] = 255;
    const erase = (inkMask[k] || (inkGrown[k] && L[k] > 110 && !(strong && strong[k]))) || (smartErase ? (smartErase[k] || (answerMask[k] && L[k] >= 200)) : (pencil[k] || answerMask[k]));
    if (erase || (ocrLines && ocrLines[k])) { cd[i] = cd[i + 1] = cd[i + 2] = 255; }
    else { cd[i] = r; cd[i + 1] = g; cd[i + 2] = b; }
    cd[i + 3] = 255;
  }
  return { clean, base, stats: { inkPixels: inkCount, pencilPixels: pencilCount, answerLines, printH, smart: !!smartErase } };
}
