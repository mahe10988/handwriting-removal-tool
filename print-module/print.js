// Worksheet print module: options sheet + system print dialog + PDF share fallback.
// Self-contained ES module, no dependencies, works offline.
//
//   import { openPrintDialog, sharePdf } from './print-module/print.js';
//   openPrintDialog([{ src: blobUrl, name: 'Maths test p1' }, ...]);
//
// What a web app can and cannot control:
//   - It CAN choose which pages, how many copies, the page order, blank padding pages,
//     paper size, margins and black & white, because it builds the document that is printed.
//   - It CANNOT switch the printer's two-sided mode on, pick a tray or a printer. Those are set
//     in the phone's print screen (Android Print / iOS AirPrint). The sheet tells the user what to tap.

import { BLANK, parseRange, planPrintJob } from './print-plan.js';

export { BLANK, parseRange, planPrintJob };

const PAPER = {
  A4: { wMm: 210, hMm: 297, wPt: 595.28, hPt: 841.89 },
  Letter: { wMm: 215.9, hMm: 279.4, wPt: 612, hPt: 792 },
};
const STORE_KEY = 'wpp-print-options-v1';
const DEFAULTS = {
  rangeMode: 'all', range: '', copies: 1, sides: 'two', reverseBacks: true, rotateBacks: false,
  blankAfterOdd: true, paper: 'A4', margin: 'small', grayscale: false,
};
const MARGIN_MM = { none: 0, small: 5 };

function loadOptions() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE_KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
}
function saveOptions(o) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(o)); } catch { /* private mode */ }
}
function planFor(pages, o) {
  return planPrintJob(pages.length, {
    range: o.rangeMode === 'all' ? '' : o.range, copies: o.copies, sides: o.sides,
    reverseBacks: o.reverseBacks, blankAfterOdd: o.blankAfterOdd,
  });
}

// ---------------------------------------------------------------- styles
const CSS = `
.wpp-overlay{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center;font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.wpp-sheet{background:#fff;color:#1b1b1f;width:100%;max-width:520px;max-height:92vh;overflow:auto;border-radius:16px 16px 0 0;padding:18px 16px calc(16px + env(safe-area-inset-bottom));box-sizing:border-box}
@media (min-width:600px){.wpp-overlay{align-items:center}.wpp-sheet{border-radius:16px}}
@media (prefers-color-scheme:dark){.wpp-sheet{background:#1e1f24;color:#eceef2}.wpp-sheet input[type=text],.wpp-sheet select{background:#2a2c33;color:inherit;border-color:#444}.wpp-seg label{border-color:#444}.wpp-note{background:#2a2c33!important}}
.wpp-sheet h2{margin:0 0 12px;font-size:20px}
.wpp-row{margin:0 0 14px}
.wpp-row>.wpp-lbl{display:block;font-weight:600;font-size:14px;margin:0 0 6px}
.wpp-seg{display:flex;gap:6px;flex-wrap:wrap}
.wpp-seg input{position:absolute;opacity:0;pointer-events:none}
.wpp-seg label{flex:1 1 0;min-width:88px;text-align:center;padding:10px 6px;border:1px solid #c9ccd4;border-radius:10px;font-size:14px;cursor:pointer}
.wpp-seg input:checked+label{background:#1f6feb;border-color:#1f6feb;color:#fff}
.wpp-seg input:focus-visible+label{outline:2px solid #1f6feb;outline-offset:2px}
.wpp-sheet input[type=text]{width:100%;box-sizing:border-box;margin-top:8px;padding:10px;font-size:16px;border:1px solid #c9ccd4;border-radius:10px}
.wpp-sheet select{padding:9px;font-size:16px;border:1px solid #c9ccd4;border-radius:10px}
.wpp-step{display:flex;align-items:center;gap:10px}
.wpp-step button{width:44px;height:44px;font-size:22px;border-radius:10px;border:1px solid #c9ccd4;background:transparent;color:inherit}
.wpp-step output{min-width:32px;text-align:center;font-size:18px;font-weight:600}
.wpp-check{display:flex;gap:10px;align-items:flex-start;font-size:15px;margin:8px 0}
.wpp-check input{width:20px;height:20px;margin:1px 0 0;flex:none}
.wpp-note{background:#f1f4f9;border-radius:10px;padding:10px 12px;font-size:14px;margin:0 0 14px}
.wpp-err{color:#c62828;font-size:14px;margin-top:6px}.wpp-err:empty{display:none}
.wpp-sum{font-size:14px;opacity:.8;margin:0 0 12px}
.wpp-btns{display:flex;gap:8px;flex-wrap:wrap}
.wpp-btns button{flex:1 1 140px;padding:13px;font-size:16px;font-weight:600;border-radius:12px;border:1px solid #c9ccd4;background:transparent;color:inherit}
.wpp-btns .wpp-primary{background:#1f6feb;border-color:#1f6feb;color:#fff}
.wpp-btns button:disabled{opacity:.5}
#wpp-print-root{display:none}
`;
function ensureStyles() {
  if (document.getElementById('wpp-styles')) return;
  const s = document.createElement('style');
  s.id = 'wpp-styles';
  s.textContent = CSS;
  document.head.appendChild(s);
}

// ---------------------------------------------------------------- print rendering
function printCss(o) {
  const p = PAPER[o.paper] || PAPER.A4;
  const m = MARGIN_MM[o.margin] ?? 5;
  return `
@page{size:${o.paper === 'Letter' ? 'letter' : 'A4'} portrait;margin:${m}mm}
@media print{
  html,body{margin:0!important;padding:0!important;background:#fff!important}
  body>*:not(#wpp-print-root){display:none!important}
  #wpp-print-root{display:block!important}
  .wpp-page{width:${p.wMm - 2 * m}mm;height:${p.hMm - 2 * m - 0.5}mm;display:flex;align-items:center;justify-content:center;overflow:hidden;break-after:page;page-break-after:always}
  .wpp-page:last-child{break-after:auto;page-break-after:auto}
  .wpp-page img{max-width:100%;max-height:100%;object-fit:contain;display:block}
  .wpp-rot img{transform:rotate(180deg)}
  .wpp-gray img{filter:grayscale(1)}
}`;
}

async function buildPrintRoot(pages, slots, o, rotate) {
  document.getElementById('wpp-print-root')?.remove();
  document.getElementById('wpp-print-css')?.remove();
  const style = document.createElement('style');
  style.id = 'wpp-print-css';
  style.textContent = printCss(o);
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.id = 'wpp-print-root';
  if (o.grayscale) root.className = 'wpp-gray';
  const loads = [];
  for (const slot of slots) {
    const div = document.createElement('div');
    div.className = 'wpp-page' + (rotate ? ' wpp-rot' : '');
    if (slot !== BLANK) {
      const img = new Image();
      img.alt = pages[slot].name || `Page ${slot + 1}`;
      img.src = pages[slot].src;
      loads.push(img.decode ? img.decode().catch(() => {}) : Promise.resolve());
      div.appendChild(img);
    }
    root.appendChild(div);
  }
  document.body.appendChild(root);
  await Promise.all(loads);
}

function cleanupPrintRoot() {
  document.getElementById('wpp-print-root')?.remove();
  document.getElementById('wpp-print-css')?.remove();
}

/** Open the phone's print screen for the given slots. Resolves when the dialog closes (best effort). */
async function systemPrint(pages, slots, o, rotate = false) {
  await buildPrintRoot(pages, slots, o, rotate);
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; window.removeEventListener('afterprint', finish); resolve(); };
    window.addEventListener('afterprint', finish);
    window.print(); // blocks on desktop & iOS; returns early on Android, so we also wait for afterprint
    setTimeout(finish, 60000); // safety net
  });
  cleanupPrintRoot();
}

// ---------------------------------------------------------------- PDF (fallback for iOS home-screen apps and "save to phone")
async function loadImage(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

async function jpegFor(page, gray) {
  const img = await loadImage(page.src);
  let bytes = null;
  if (!gray) {
    try {
      const buf = new Uint8Array(await (await fetch(page.src)).arrayBuffer());
      if (buf[0] === 0xff && buf[1] === 0xd8) bytes = buf; // already JPEG: embed as-is, no quality loss
    } catch { /* fall through to canvas */ }
  }
  if (!bytes) {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    if (gray) {
      const d = ctx.getImageData(0, 0, c.width, c.height); const a = d.data;
      for (let i = 0; i < a.length; i += 4) { const y = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]; a[i] = a[i + 1] = a[i + 2] = y; }
      ctx.putImageData(d, 0, 0);
    }
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    bytes = new Uint8Array(await blob.arrayBuffer());
  }
  return { bytes, w: img.naturalWidth, h: img.naturalHeight };
}

/** Minimal PDF writer: one JPEG per page, fitted inside the margins. */
export async function buildPdf(pages, slots, o, rotateFrom = Infinity) {
  const enc = new TextEncoder();
  const paper = PAPER[o.paper] || PAPER.A4;
  const m = (MARGIN_MM[o.margin] ?? 5) * 72 / 25.4;
  const cache = new Map();
  const parts = []; const offsets = []; let len = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n`); for (const b of [].concat(body)) push(b); push('\nendobj\n'); };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const kids = []; let next = 3;
  const imgObj = new Map();
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    let xName = null;
    if (slot !== BLANK) {
      if (!imgObj.has(slot)) {
        if (!cache.has(slot)) cache.set(slot, await jpegFor(pages[slot], o.grayscale));
        const im = cache.get(slot); const n = next++;
        obj(n, [`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`, im.bytes, '\nendstream']);
        imgObj.set(slot, n);
      }
      xName = imgObj.get(slot);
    }
    let content = '';
    if (xName) {
      const im = cache.get(slot);
      const bw = paper.wPt - 2 * m, bh = paper.hPt - 2 * m;
      const s = Math.min(bw / im.w, bh / im.h); const w = im.w * s, h = im.h * s;
      const x = (paper.wPt - w) / 2, y = (paper.hPt - h) / 2;
      content = i >= rotateFrom
        ? `q -${w.toFixed(2)} 0 0 -${h.toFixed(2)} ${(x + w).toFixed(2)} ${(y + h).toFixed(2)} cm /Im Do Q`
        : `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im Do Q`;
    }
    const cn = next++; const pn = next++;
    obj(cn, `<< /Length ${enc.encode(content).length} >>\nstream\n${content}\nendstream`);
    obj(pn, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${paper.wPt} ${paper.hPt}] /Resources << ${xName ? `/XObject << /Im ${xName} 0 R >>` : ''} >> /Contents ${cn} 0 R >>`);
    kids.push(pn);
  }
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] >>`);
  const xref = len; const count = next;
  let x = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let n = 1; n < count; n++) x += `${String(offsets[n] || 0).padStart(10, '0')} 00000 n \n`;
  push(x + `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

/**
 * Build a PDF from the chosen options and hand it to the share sheet (Print, Files, Drive, WhatsApp...).
 * Falls back to a download where sharing files is not supported.
 */
export async function sharePdf(pages, options = {}, fileName = 'worksheets.pdf') {
  const o = { ...DEFAULTS, ...options };
  const plan = planFor(pages, o);
  // For a PDF, manual duplex makes no sense (the viewer prints it), so use the plain two-sided order.
  const slots = o.sides === 'manual' ? planFor(pages, { ...o, sides: 'two' }).passes[0].slots : plan.passes[0].slots;
  const blob = await buildPdf(pages, slots, o);
  const file = new File([blob], fileName, { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: fileName }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  return 'downloaded';
}

// ---------------------------------------------------------------- options sheet
function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }

function seg(name, value, choices) {
  return `<div class="wpp-seg" role="radiogroup">${choices.map(([v, label], i) =>
    `<input type="radio" id="wpp-${name}-${i}" name="wpp-${name}" value="${v}" ${v === value ? 'checked' : ''}><label for="wpp-${name}-${i}">${label}</label>`).join('')}</div>`;
}

/**
 * Show the print options sheet. Resolves with 'printed' | 'shared' | 'downloaded' | 'cancelled'.
 * @param {{src:string,name?:string}[]} pages cleaned page images in order
 */
export function openPrintDialog(pages, { fileName = 'worksheets.pdf' } = {}) {
  if (!pages?.length) return Promise.resolve('cancelled');
  ensureStyles();
  const o = loadOptions();
  o.copies = 1; // copies are per job, never remembered
  const n = pages.length;

  return new Promise((resolve) => {
    const ov = el(`<div class="wpp-overlay" role="dialog" aria-modal="true" aria-labelledby="wpp-title">
      <div class="wpp-sheet">
        <h2 id="wpp-title">Print ${n === 1 ? '1 page' : `${n} pages`}</h2>
        <div class="wpp-row"><span class="wpp-lbl">Pages</span>
          ${seg('rangeMode', o.rangeMode, [['all', 'All'], ['custom', 'Choose pages']])}
          <input type="text" inputmode="numeric" id="wpp-range" placeholder="e.g. 1-3, 5" value="${o.range}" ${o.rangeMode === 'all' ? 'hidden' : ''}>
          <div class="wpp-err" id="wpp-err" aria-live="polite"></div></div>
        <div class="wpp-row"><span class="wpp-lbl">Copies</span>
          <div class="wpp-step"><button type="button" id="wpp-minus" aria-label="Fewer copies">−</button><output id="wpp-copies">${o.copies}</output><button type="button" id="wpp-plus" aria-label="More copies">+</button></div></div>
        <div class="wpp-row"><span class="wpp-lbl">Sides</span>
          ${seg('sides', o.sides, [['one', 'One-sided'], ['two', 'Two-sided'], ['manual', 'Two-sided by hand']])}</div>
        <div id="wpp-sideopts"></div>
        <div class="wpp-row"><span class="wpp-lbl">Paper</span>
          ${seg('paper', o.paper, [['A4', 'A4'], ['Letter', 'Letter']])}</div>
        <label class="wpp-check"><input type="checkbox" id="wpp-margin" ${o.margin === 'small' ? 'checked' : ''}><span>Leave a small margin so nothing is cut off at the edges</span></label>
        <label class="wpp-check"><input type="checkbox" id="wpp-gray" ${o.grayscale ? 'checked' : ''}><span>Black &amp; white (saves colour ink)</span></label>
        <p class="wpp-sum" id="wpp-sum"></p>
        <div class="wpp-btns">
          <button type="button" class="wpp-primary" id="wpp-print">Print</button>
          <button type="button" id="wpp-pdf">Save / share PDF</button>
          <button type="button" id="wpp-cancel">Cancel</button>
        </div>
      </div></div>`);
    document.body.appendChild(ov);
    const $ = (s) => ov.querySelector(s);
    const close = (result) => { ov.remove(); document.removeEventListener('keydown', onKey); resolve(result); };
    const onKey = (e) => { if (e.key === 'Escape') close('cancelled'); };
    document.addEventListener('keydown', onKey);

    const read = () => {
      o.rangeMode = ov.querySelector('input[name=wpp-rangeMode]:checked').value;
      o.range = $('#wpp-range').value;
      o.sides = ov.querySelector('input[name=wpp-sides]:checked').value;
      o.paper = ov.querySelector('input[name=wpp-paper]:checked').value;
      o.margin = $('#wpp-margin').checked ? 'small' : 'none';
      o.grayscale = $('#wpp-gray').checked;
      const ro = $('#wpp-reverse'); if (ro) o.reverseBacks = ro.checked;
      const rb = $('#wpp-rotate'); if (rb) o.rotateBacks = rb.checked;
      const bo = $('#wpp-blank'); if (bo) o.blankAfterOdd = bo.checked;
    };

    const renderSideOpts = () => {
      const box = $('#wpp-sideopts');
      if (o.sides === 'two') {
        box.innerHTML = `<p class="wpp-note">On the next screen, turn on <b>Two-sided</b> (Android: open the options arrow; iPhone: <b>Double-sided</b> under Options) and pick <b>Long edge</b>. Leave Copies at 1 there, this app already adds them.</p>
          <label class="wpp-check"><input type="checkbox" id="wpp-blank" ${o.blankAfterOdd ? 'checked' : ''}><span>Start each copy on a new sheet (adds a blank back when the page count is odd)</span></label>`;
      } else if (o.sides === 'manual') {
        box.innerHTML = `<p class="wpp-note">For printers that can't print both sides. You'll print the fronts, put the stack back in the tray, then print the backs. Do a 2-page test first to learn how your printer wants the stack.</p>
          <label class="wpp-check"><input type="checkbox" id="wpp-reverse" ${o.reverseBacks ? 'checked' : ''}><span>Print the backs in reverse order (needed by most printers)</span></label>
          <label class="wpp-check"><input type="checkbox" id="wpp-rotate" ${o.rotateBacks ? 'checked' : ''}><span>Turn the backs upside down (if the backs came out upside down on the test)</span></label>`;
      } else if (o.sides === 'one') {
        box.innerHTML = '<p class="wpp-note">Leave Copies at 1 on the next screen, this app already adds them.</p>';
      }
    };

    const update = () => {
      read();
      $('#wpp-range').hidden = o.rangeMode === 'all';
      $('#wpp-copies').value = o.copies; $('#wpp-copies').textContent = o.copies;
      try {
        const plan = planFor(pages, o);
        $('#wpp-err').textContent = '';
        const per = parseRange(o.rangeMode === 'all' ? '' : o.range, n).length;
        const sheetWord = plan.sheets === 1 ? 'sheet' : 'sheets';
        $('#wpp-sum').textContent = `${per} page${per === 1 ? '' : 's'} × ${o.copies} cop${o.copies === 1 ? 'y' : 'ies'} → ${plan.sheets} ${sheetWord} of paper`;
        $('#wpp-print').disabled = $('#wpp-pdf').disabled = false;
        $('#wpp-print').textContent = o.sides === 'manual' ? 'Print fronts' : 'Print';
        return plan;
      } catch (e) {
        $('#wpp-err').textContent = e.message; $('#wpp-sum').textContent = '';
        $('#wpp-print').disabled = $('#wpp-pdf').disabled = true;
        return null;
      }
    };

    ov.addEventListener('change', (e) => { if (e.target.name === 'wpp-sides') { read(); renderSideOpts(); } update(); });
    $('#wpp-range').addEventListener('input', update);
    $('#wpp-minus').onclick = () => { o.copies = Math.max(1, o.copies - 1); update(); };
    $('#wpp-plus').onclick = () => { o.copies = Math.min(50, o.copies + 1); update(); };
    $('#wpp-cancel').onclick = () => close('cancelled');
    ov.addEventListener('click', (e) => { if (e.target === ov) close('cancelled'); });

    $('#wpp-pdf').onclick = async () => {
      if (!update()) return; saveOptions(o);
      $('#wpp-pdf').disabled = true; $('#wpp-pdf').textContent = 'Making PDF…';
      try { close(await sharePdf(pages, o, fileName)); } catch (e) { $('#wpp-err').textContent = 'Could not make the PDF: ' + e.message; $('#wpp-pdf').disabled = false; $('#wpp-pdf').textContent = 'Save / share PDF'; }
    };

    $('#wpp-print').onclick = async () => {
      const plan = update(); if (!plan) return; saveOptions(o);
      ov.style.display = 'none';
      await systemPrint(pages, plan.passes[0].slots, o);
      if (o.sides !== 'manual') { close('printed'); return; }
      // Manual duplex, step 2
      ov.style.display = '';
      const fronts = plan.passes[0].slots.length;
      $('.wpp-sheet').innerHTML = `<h2>Now the backs</h2>
        <p class="wpp-note">1. Wait until all ${fronts} front${fronts === 1 ? '' : 's'} have printed.<br>2. Take the stack out <b>without reordering it</b>.<br>3. Put it back in the paper tray so the blank sides get printed (on most printers: printed side facing up, top edge going in first).<br>4. Tap <b>Print backs</b>.</p>
        <div class="wpp-btns"><button type="button" class="wpp-primary" id="wpp-backs">Print backs</button><button type="button" id="wpp-done">Done</button></div>`;
      $('#wpp-backs').onclick = async () => {
        ov.style.display = 'none';
        await systemPrint(pages, plan.passes[1].slots, o, o.rotateBacks);
        close('printed');
      };
      $('#wpp-done').onclick = () => close('printed');
    };

    renderSideOpts();
    update();
    $('#wpp-print').focus();
  });
}
