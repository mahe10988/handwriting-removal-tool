// Worksheet Cleaner - main app (no build step, plain ES modules).
import { db, uid } from './db.js';
import { openPrintDialog, sharePdf } from '../print-module/print.js';
import { recognise, readHeader } from './ocr.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const OUT_W = 1654, OUT_H = 2339;        // A4 at 200 dpi
const MAX_SRC = 3000;                     // longest side kept from the camera photo
const DEFAULTS = {
  keepPrintOnly: true,
  blankLines: true, removeRed: true, removeBlue: true, removeGreen: false, removePencil: true,
  pencilLevel: 30, colourLevel: 50, darkness: 50, keepColour: false,
};

/* ------------------------------------------------------------ worker */
const worker = new Worker('js/worker.js');
const pending = new Map();
let nextId = 1;
worker.onmessage = (e) => {
  const p = pending.get(e.data.id); if (!p) return;
  pending.delete(e.data.id);
  e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data);
};
function work(msg, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = nextId++; pending.set(id, { resolve, reject });
    worker.postMessage({ ...msg, id }, transfer);
  });
}

/* ------------------------------------------------------------ ui helpers */
function show(id) {
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === 'screen-' + id));
}
let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
function busy(on, text = 'Working…') {
  let o = $('#busy');
  if (on) {
    if (!o) { o = document.createElement('div'); o.id = 'busy'; o.className = 'busy-overlay'; o.innerHTML = '<span class="spinner"></span><div class="busy-text"></div>'; document.body.append(o); }
    o.querySelector('.busy-text').textContent = text;
  } else if (o) o.remove();
}
function canvasToBlob(c, type = 'image/jpeg', q = 0.9) {
  return new Promise(r => c.toBlob(r, type, q));
}
function imageDataOf(source, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(source, 0, 0, w, h);
  return x.getImageData(0, 0, w, h);
}
function cloneImageData(d) { return new ImageData(new Uint8ClampedArray(d.data), d.width, d.height); }
async function blobToImageData(blob) {
  const bmp = await createImageBitmap(blob);
  const d = imageDataOf(bmp, bmp.width, bmp.height); bmp.close && bmp.close(); return d;
}
function fmtDate(t) { return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); }

/* ------------------------------------------------------------ automatic page pipeline */
// photo canvas -> straightened page -> printed words (text recognition) -> cleaned page
async function detectCorners(c) {
  const small = Math.min(1, 800 / Math.max(c.width, c.height));
  const w = Math.round(c.width * small), h = Math.round(c.height * small);
  const r = await work({ cmd: 'detect', image: imageDataOf(c, w, h) });
  return r.corners.map(([x, y]) => [x / small, y / small]);
}
function outSize(c, a4 = true) {
  const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const wTop = (d(c[0], c[1]) + d(c[3], c[2])) / 2, hSide = (d(c[0], c[3]) + d(c[1], c[2])) / 2;
  if (a4) return wTop > hSide ? [OUT_H, OUT_W] : [OUT_W, OUT_H];
  const k = OUT_H / Math.max(wTop, hSide); return [Math.round(wTop * k), Math.round(hSide * k)];
}
async function warpPhoto(photoCanvas, corners, a4 = true) {
  const [outW, outH] = outSize(corners, a4);
  const src = imageDataOf(photoCanvas, photoCanvas.width, photoCanvas.height);
  const r = await work({ cmd: 'warp', image: src, corners, outW, outH }, [src.data.buffer]);
  return r.image;
}
// Read the printed words of a straightened page. Coloured ink and ruled lines are taken out
// first so the recogniser sees clean print.
async function readPage(warped, settings) {
  const img = cloneImageData(warped);
  const r = await work({ cmd: 'clean', image: img, settings: { ...settings, blankLines: false, removePencil: false, forOcr: true, words: null } }, [img.data.buffer]);
  const c = document.createElement('canvas'); c.width = r.clean.width; c.height = r.clean.height;
  c.getContext('2d').putImageData(r.clean, 0, 0);
  try { return await recognise(c); }
  catch (err) { console.warn('text recognition failed', err); return { words: null, text: '', header: '', first: false, section: null, date: null }; }
}
async function cleanToCanvas(warped, settings, words) {
  const img = cloneImageData(warped);
  const r = await work({ cmd: 'clean', image: img, settings: { ...settings, words } }, [img.data.buffer]);
  const c = document.createElement('canvas'); c.width = r.clean.width; c.height = r.clean.height;
  c.getContext('2d').putImageData(r.clean, 0, 0);
  return c;
}
async function thumbOf(c) {
  const t = document.createElement('canvas'); t.width = 240; t.height = Math.round(240 * c.height / c.width);
  t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
  return canvasToBlob(t, 'image/jpeg', 0.8);
}
async function loadPhoto(file) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, MAX_SRC / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
  return c;
}
// Full automatic run for one photo; returns the page record (not yet saved).
async function buildPage(photoCanvas, corners, settings, pageId) {
  corners = corners || await detectCorners(photoCanvas);
  const warped = await warpPhoto(photoCanvas, corners);
  const ocr = await readPage(warped, settings);
  const out = await cleanToCanvas(warped, settings, ocr.words);
  const wc = document.createElement('canvas'); wc.width = warped.width; wc.height = warped.height;
  wc.getContext('2d').putImageData(warped, 0, 0);
  return {
    page: {
      id: pageId || uid(), sheetId: sheet.id,
      photo: await canvasToBlob(photoCanvas, 'image/jpeg', 0.85), corners,
      warped: await canvasToBlob(wc, 'image/jpeg', 0.9), clean: await canvasToBlob(out, 'image/jpeg', 0.9),
      thumb: await thumbOf(out), settings, ops: [], words: ocr.words, info: { first: !!ocr.first, section: ocr.section || null, date: ocr.date || null }, w: out.width, h: out.height, updated: Date.now(),
    },
    header: ocr.header,
  };
}

/* ------------------------------------------------------------ home: groups by subject, filters */
let urls = [];
function freeUrls() { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; }
const blobUrl = (b) => { const u = URL.createObjectURL(b); urls.push(u); return u; };
const today = () => new Date().toISOString().slice(0, 10);
const sheetDate = (s) => s.testDate || new Date(s.created).toISOString().slice(0, 10);
function fmtDay(iso) { const [y, m, d] = iso.split('-').map(Number); return fmtDate(new Date(y, m - 1, d)); }

function loadFilters() { try { return JSON.parse(localStorage.getItem('filters') || '{}'); } catch (e) { return {}; } }
function saveFilters(f) { try { localStorage.setItem('filters', JSON.stringify(f)); } catch (e) {} }

async function renderHome() {
  freeUrls();
  const all = await db.allSheets();
  const f = loadFilters();
  // subject choices
  const subjects = [...new Set(all.map(s => s.subject).filter(Boolean))].sort();
  const fs = $('#f-subject');
  fs.innerHTML = '<option value="">All subjects</option>' + subjects.map(x => `<option></option>`).join('');
  subjects.forEach((x, i) => { fs.options[i + 1].textContent = x; fs.options[i + 1].value = x; });
  fs.value = subjects.includes(f.subject) ? f.subject : '';
  $('#f-type').value = f.type || ''; $('#f-from').value = f.from || ''; $('#f-to').value = f.to || '';
  $('#f-clear').hidden = !(fs.value || f.type || f.from || f.to);
  $('#subject-list').innerHTML = subjects.map(() => '<option>').join('');
  [...$('#subject-list').options].forEach((o, i) => { o.value = subjects[i]; });

  const shown = all.filter(s => (!fs.value || s.subject === fs.value) && (!f.type || s.type === f.type) &&
    (!f.from || sheetDate(s) >= f.from) && (!f.to || sheetDate(s) <= f.to))
    .sort((a, b) => sheetDate(b).localeCompare(sheetDate(a)) || b.updated - a.updated);
  const list = $('#sheet-list'); list.innerHTML = '';
  $('#empty-home').hidden = all.length > 0;
  if (all.length && !shown.length) list.innerHTML = '<p class="empty">No worksheets match these filters.</p>';
  const groups = new Map();
  for (const s of shown) { const g = s.subject || 'No subject'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(s); }
  const names = [...groups.keys()].sort((a, b) => (a === 'No subject') - (b === 'No subject') || a.localeCompare(b));
  for (const g of names) {
    const h = document.createElement('div'); h.className = 'group-h';
    h.innerHTML = '<b></b><span></span>'; h.firstChild.textContent = g; h.lastChild.textContent = groups.get(g).length + '';
    list.append(h);
    for (const s of groups.get(g)) {
      const b = document.createElement('button'); b.className = 'sheet-card';
      let thumb = '<div class="ph"></div>';
      if (s.pageIds.length) { const p = await db.getPage(s.pageIds[0]); if (p && p.thumb) thumb = `<img alt="" src="${blobUrl(p.thumb)}">`; }
      b.innerHTML = `${thumb}<div class="info"><div class="t"></div><div class="muted"><span class="badge"></span>${s.pageIds.length} page${s.pageIds.length === 1 ? '' : 's'} · ${fmtDay(sheetDate(s))}</div></div>`;
      b.querySelector('.t').textContent = s.title || 'Untitled';
      b.querySelector('.badge').textContent = s.type;
      b.onclick = () => openSheet(s.id);
      list.append(b);
    }
  }
  show('home');
}
['#f-subject', '#f-type', '#f-from', '#f-to'].forEach(id => $(id).onchange = () => {
  saveFilters({ subject: $('#f-subject').value, type: $('#f-type').value, from: $('#f-from').value, to: $('#f-to').value });
  renderHome();
});
$('#f-clear').onclick = () => { saveFilters({}); renderHome(); };

async function newSheet() {
  const s = { id: uid(), title: 'Test ' + new Date().toLocaleDateString(), type: 'Test', subject: '', testDate: today(), auto: true, pageIds: [], created: Date.now(), updated: Date.now() };
  await db.putSheet(s);
  await openSheet(s.id);
}
$('#btn-new').onclick = async () => { await newSheet(); startCapture(); };
$('#btn-new-photos').onclick = async () => { await newSheet(); $('#file-gallery').click(); };
$('#btn-help').onclick = () => { $('#help').hidden = false; };
$('#help [data-close]').onclick = () => { $('#help').hidden = true; try { localStorage.setItem('helpSeen', '1'); } catch (e) {} };

/* ------------------------------------------------------------ one worksheet / test */
let sheet = null;

async function openSheet(id) {
  sheet = await db.getSheet(id);
  if (!sheet) return renderHome();
  $('#sheet-title').value = sheet.title;
  $('#sheet-type').value = sheet.type;
  $('#sheet-subject').value = sheet.subject || '';
  $('#sheet-date').value = sheetDate(sheet);
  $('#sheet-auto').textContent = sheet.autoNote || '';
  await renderPages();
  show('sheet');
}
async function saveSheet() { sheet.updated = Date.now(); await db.putSheet(sheet); }
$('#sheet-title').onchange = (e) => { sheet.title = e.target.value.trim() || 'Untitled'; sheet.auto = false; saveSheet(); };
$('#sheet-type').onchange = (e) => { sheet.type = e.target.value; saveSheet(); };
$('#sheet-subject').onchange = (e) => { sheet.subject = e.target.value.trim(); saveSheet(); };
$('#sheet-date').onchange = (e) => { sheet.testDate = e.target.value || today(); sheet.dateEdited = true; saveSheet(); };
$$('[data-back]').forEach(b => b.onclick = () => renderHome());

// Fill in subject / type / title / date from the printed header of the first page.
function applyHeader(header) {
  const info = readHeader(header);
  const got = [];
  if (info.subject && !sheet.subject) { sheet.subject = info.subject; got.push('subject'); }
  if (info.type && sheet.auto) { sheet.type = info.type; got.push('type'); }
  if (info.date && sheet.auto && !sheet.dateFromSheet) { sheet.testDate = info.date; sheet.dateFromSheet = true; got.push('date'); }
  if (sheet.auto) {
    const t = [info.subject, info.type, info.lesson].filter(Boolean);
    if (t.length) { sheet.title = info.lesson ? `${info.subject || ''} ${info.lesson}`.trim() : [info.subject, info.type || sheet.type].filter(Boolean).join(' '); got.push('name'); }
  }
  if (got.length) sheet.autoNote = 'Read from the sheet: ' + got.join(', ') + '. Please check.';
}

// Test date written on the sheet (DATE field), unless the date was set by hand.
function applyDate(date) {
  if (!date || sheet.dateEdited || sheet.dateFromSheet) return false;
  sheet.testDate = date; sheet.dateFromSheet = true;
  return true;
}

// Page order: the page with the school header first, then by section number (I, II, III ...).
// A page without a section heading stays right after the page it was taken after.
async function sortPages() {
  const pages = [];
  for (const id of sheet.pageIds) pages.push((await db.getPage(id)) || { id });
  let prev = 0;
  const keyed = pages.map((p, i) => {
    const inf = p.info || {};
    let k;
    if (inf.first) k = -1;
    else if (inf.section) k = inf.section;
    else k = prev + 0.5;
    if (k > 0) prev = Math.floor(k) === k ? k : prev; // continuation keeps the section of the page before
    return { id: p.id, k, i };
  });
  keyed.sort((a, b) => a.k - b.k || a.i - b.i);
  const ids = keyed.map(o => o.id);
  const changed = ids.some((id, i) => id !== sheet.pageIds[i]);
  sheet.pageIds = ids;
  return changed;
}

async function renderPages() {
  freeUrls();
  const grid = $('#page-grid'); grid.innerHTML = '';
  $('#empty-sheet').hidden = sheet.pageIds.length > 0;
  $('#btn-print').disabled = !sheet.pageIds.length;
  for (let i = 0; i < sheet.pageIds.length; i++) {
    const p = await db.getPage(sheet.pageIds[i]); if (!p) continue;
    const card = document.createElement('div'); card.className = 'page-card';
    card.innerHTML = `<img alt="Page ${i + 1}" src="${blobUrl(p.thumb || p.clean)}">
      <div class="num"><span>Page ${i + 1}</span><span>${i % 2 ? 'back' : 'front'}</span></div>
      <div class="row"><button data-a="edit">Edit</button><button data-a="crop">Corners</button></div>
      <div class="row"><button data-a="up" aria-label="Move earlier">&#9664;</button><button data-a="down" aria-label="Move later">&#9654;</button><button data-a="del" class="danger" aria-label="Delete">&#128465;</button></div>`;
    card.querySelector('img').onclick = () => editPage(p.id);
    card.querySelectorAll('button').forEach(b => b.onclick = () => pageAction(b.dataset.a, i, p.id));
    grid.append(card);
  }
}
async function pageAction(a, i, id) {
  const ids = sheet.pageIds;
  if (a === 'edit') return editPage(id);
  if (a === 'crop') return recropPage(id);
  if (a === 'up' || a === 'down') sheet.autoOrder = false;
  if (a === 'up' && i > 0) [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
  else if (a === 'down' && i < ids.length - 1) [ids[i + 1], ids[i]] = [ids[i], ids[i + 1]];
  else if (a === 'del') {
    if (!confirm('Delete page ' + (i + 1) + '?')) return;
    ids.splice(i, 1); await db.deletePage(id);
  } else return;
  await saveSheet(); await renderPages();
}

/* ------------------------------------------------------------ capture many pages, then process all */
let captured = [];           // File objects waiting to be processed
function startCapture() { captured = []; updateCaptureBar(); $('#file-camera').click(); }
function updateCaptureBar() {
  const bar = $('#capture-bar');
  bar.hidden = captured.length === 0;
  $('#cap-count').textContent = captured.length + (captured.length === 1 ? ' page' : ' pages');
  const th = $('#cap-thumbs'); th.innerHTML = '';
  for (const f of captured) { const im = document.createElement('img'); im.src = blobUrl(f); im.alt = ''; th.append(im); }
  th.scrollLeft = th.scrollWidth;
}
$('#btn-camera').onclick = () => startCapture();
$('#btn-gallery').onclick = () => $('#file-gallery').click();
$('#cap-next').onclick = () => $('#file-camera').click();
$('#cap-cancel').onclick = () => { if (!captured.length || confirm('Throw away the captured photos?')) { captured = []; updateCaptureBar(); } };
$('#cap-done').onclick = () => { const files = captured; captured = []; updateCaptureBar(); processFiles(files); };
$('#file-camera').onchange = (e) => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  captured.push(...files); updateCaptureBar();
};
$('#file-gallery').onchange = (e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) processFiles(files); };

function progress(text, frac) {
  busy(true, text);
  const o = $('#busy'); let bar = o.querySelector('.progress');
  if (!bar) { bar = document.createElement('div'); bar.className = 'progress'; bar.innerHTML = '<div></div>'; o.append(bar); }
  bar.firstChild.style.width = Math.round(frac * 100) + '%';
}
async function processFiles(files) {
  const settings = lastSettings();
  let done = 0, failed = 0;
  for (let i = 0; i < files.length; i++) {
    progress(`Cleaning page ${i + 1} of ${files.length}…`, i / files.length);
    try {
      const photo = await loadPhoto(files[i]);
      const { page, header } = await buildPage(photo, null, settings);
      await db.putPage(page);
      sheet.pageIds.push(page.id);
      if (sheet.pageIds.length === 1 || !sheet.subject || page.info.first) applyHeader(header);
      if (applyDate(page.info.date)) sheet.autoNote = (sheet.autoNote ? sheet.autoNote.replace(/\. Please check\.$/, '') + ', ' : 'Read from the sheet: ') + 'test date. Please check.';
      await saveSheet();
      done++;
    } catch (err) { console.error(err); failed++; }
  }
  let moved = false;
  if (files.length > 1 && sheet.autoOrder !== false) { moved = await sortPages(); await saveSheet(); }
  busy(false);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  await openSheet(sheet.id);
  toast(failed ? `${done} pages saved, ${failed} could not be read` : `${done} page${done === 1 ? '' : 's'} cleaned and saved${moved ? ', in section order' : ''}. Tap a page to touch it up.`, 4500);
}

async function pagesForPrint() {
  const out = [];
  for (let i = 0; i < sheet.pageIds.length; i++) {
    const p = await db.getPage(sheet.pageIds[i]);
    if (p) out.push({ src: URL.createObjectURL(p.clean), name: `Page ${i + 1}` });
  }
  return out;
}
const pdfName = () => (sheet.title || 'worksheet').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') + '.pdf';
$('#btn-print').onclick = async () => {
  const pages = await pagesForPrint();
  try { await openPrintDialog(pages, { fileName: pdfName() }); }
  catch (err) { toast('Printing failed: ' + err.message, 5000); }
  finally { setTimeout(() => pages.forEach(p => URL.revokeObjectURL(p.src)), 60000); }
};
$('#btn-sheet-menu').onclick = () => { $('#sheet-menu').hidden = false; };
$('#sheet-menu').onclick = async (e) => {
  const act = e.target.dataset.act; if (!act) return;
  $('#sheet-menu').hidden = true;
  if (act === 'share-pdf') {
    if (!sheet.pageIds.length) return toast('Add a page first');
    const pages = await pagesForPrint();
    try { await sharePdf(pages, {}, pdfName()); } catch (err) { if (err.name !== 'AbortError') toast('Could not share: ' + err.message, 5000); }
  } else if (act === 'sort') {
    const moved = await sortPages(); sheet.autoOrder = true; await saveSheet(); await renderPages();
    toast(moved ? 'Pages sorted: header page first, then by section' : 'Pages are already in section order');
  } else if (act === 'dup') {
    const copy = { ...sheet, id: uid(), title: sheet.title + ' (copy)', pageIds: [], created: Date.now(), updated: Date.now() };
    for (const pid of sheet.pageIds) { const p = await db.getPage(pid); if (p) { const np = { ...p, id: uid(), sheetId: copy.id }; await db.putPage(np); copy.pageIds.push(np.id); } }
    await db.putSheet(copy); await openSheet(copy.id); toast('Copied');
  } else if (act === 'delete') {
    if (!confirm('Delete "' + sheet.title + '" and all its pages?')) return;
    await db.deleteSheet(sheet.id); renderHome();
  }
};

/* ------------------------------------------------------------ crop */
const crop = { src: null, corners: null, scale: 1, drag: -1 };

async function recropPage(id) {
  const p = await db.getPage(id); if (!p) return;
  if (!p.photo) return toast('This page was saved by an older version without its photo. Delete it and scan again.', 5000);
  busy(true, 'Opening photo…');
  const bmp = await createImageBitmap(p.photo);
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0);
  crop.src = c; crop.page = p; crop.corners = p.corners ? p.corners.map(q => q.slice()) : null;
  $('#crop-count').textContent = '';
  show('crop'); busy(false);
  if (crop.corners) layoutCrop(); else await autoCorners();
}
async function autoCorners() {
  crop.corners = await detectCorners(crop.src);
  layoutCrop();
}
function fullCorners() { const { width: w, height: h } = crop.src; crop.corners = [[0, 0], [w, 0], [w, h], [0, h]]; layoutCrop(); }

function layoutCrop() {
  const stage = $('#crop-stage'), cv = $('#crop-canvas');
  const pad = 24;
  const sw = stage.clientWidth - pad * 2, sh = stage.clientHeight - pad * 2;
  const s = Math.min(sw / crop.src.width, sh / crop.src.height);
  crop.scale = s;
  const dw = Math.round(crop.src.width * s), dh = Math.round(crop.src.height * s);
  const dpr = window.devicePixelRatio || 1;
  cv.width = dw * dpr; cv.height = dh * dpr; cv.style.width = dw + 'px'; cv.style.height = dh + 'px';
  cv.getContext('2d').drawImage(crop.src, 0, 0, cv.width, cv.height);
  drawCropOverlay();
}
function drawCropOverlay() {
  const s = crop.scale, pts = crop.corners.map(([x, y]) => [x * s, y * s]);
  $('#crop-svg').innerHTML = `<polygon points="${pts.map(p => p.join(',')).join(' ')}"/>` +
    pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="16"/>`).join('');
}
function showLoupe(ix, iy, cx, cy) {
  const l = $('#loupe'), c = l.firstChild, x = c.getContext('2d');
  l.classList.add('show');
  // keep the loupe away from the finger
  const stage = $('#crop-stage').getBoundingClientRect();
  l.style.left = (cx - stage.left < stage.width / 2 ? stage.width - 140 : 10) + 'px';
  const z = 2.5 / crop.scale; // source pixels per loupe pixel... zoom ~2.5x of display
  const half = 60 * (1 / (crop.scale * 2.5));
  x.fillStyle = '#000'; x.fillRect(0, 0, 120, 120);
  x.drawImage(crop.src, ix - half, iy - half, half * 2, half * 2, 0, 0, 120, 120);
  x.strokeStyle = '#4d9bff'; x.lineWidth = 1.5;
  x.beginPath(); x.moveTo(60, 40); x.lineTo(60, 80); x.moveTo(40, 60); x.lineTo(80, 60); x.stroke();
  void z;
}
(function cropPointers() {
  const wrap = $('#crop-stage');
  const toImg = (e) => {
    const r = $('#crop-canvas').getBoundingClientRect();
    return [(e.clientX - r.left) / crop.scale, (e.clientY - r.top) / crop.scale];
  };
  wrap.addEventListener('pointerdown', (e) => {
    if (!crop.corners) return;
    const [x, y] = toImg(e);
    let best = -1, bd = 48 / crop.scale;
    crop.corners.forEach(([cx, cy], i) => { const d = Math.hypot(cx - x, cy - y); if (d < bd) { bd = d; best = i; } });
    if (best < 0) return;
    crop.drag = best; crop.off = [crop.corners[best][0] - x, crop.corners[best][1] - y];
    wrap.setPointerCapture(e.pointerId);
    showLoupe(...crop.corners[best], e.clientX, e.clientY);
  });
  wrap.addEventListener('pointermove', (e) => {
    if (crop.drag < 0) return;
    let [x, y] = toImg(e);
    x = Math.max(0, Math.min(crop.src.width, x + crop.off[0]));
    y = Math.max(0, Math.min(crop.src.height, y + crop.off[1]));
    crop.corners[crop.drag] = [x, y];
    drawCropOverlay(); showLoupe(x, y, e.clientX, e.clientY);
  });
  const end = () => { crop.drag = -1; $('#loupe').classList.remove('show'); };
  wrap.addEventListener('pointerup', end); wrap.addEventListener('pointercancel', end);
  window.addEventListener('resize', () => { if ($('#screen-crop').classList.contains('active')) layoutCrop(); });
})();
$('#crop-auto').onclick = () => autoCorners();
$('#crop-full').onclick = () => fullCorners();
$('#crop-rotate').onclick = () => {
  const s = crop.src, c = document.createElement('canvas');
  c.width = s.height; c.height = s.width;
  const x = c.getContext('2d'); x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(s, 0, 0);
  // rotate corners clockwise: (x,y) -> (H - y, x), then re-order so the first is top-left again
  const H = s.height;
  const r = crop.corners.map(([px, py]) => [H - py, px]);
  crop.corners = [r[3], r[0], r[1], r[2]];
  crop.src = c; layoutCrop();
};
$('#crop-cancel').onclick = () => openSheet(sheet.id);
$('#crop-next').onclick = async () => {
  progress('Straightening and cleaning…', 0.3);
  try {
    const old = crop.page;
    const { page } = await buildPage(crop.src, crop.corners, old.settings || lastSettings(), old.id);
    await db.putPage(page);
    busy(false); await openSheet(sheet.id); toast('Page updated');
  } catch (err) { busy(false); toast('Could not straighten: ' + err.message, 5000); }
};

/* ------------------------------------------------------------ editor */
const ed = {
  page: null, warped: null, clean: null, base: null, baseCanvas: null, ops: [], settings: null,
  tool: 'erase', size: 28, zoom: 1, drawing: null, cleanSeq: 0,
};
const cv = $('#edit-canvas'), ctx = cv.getContext('2d', { willReadFrequently: true });

function lastSettings() { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('settings') || '{}') }; } catch (e) { return { ...DEFAULTS }; } }
function rememberSettings(s) { try { localStorage.setItem('settings', JSON.stringify(s)); } catch (e) {} }

function settingsToUi(s) {
  $('#s-smart').checked = s.keepPrintOnly !== false; $('#s-lines').checked = s.blankLines; $('#s-red').checked = s.removeRed; $('#s-pencil').checked = s.removePencil;
  $('#s-blue').checked = s.removeBlue; $('#s-green').checked = s.removeGreen; $('#s-colour').checked = s.keepColour;
  $('#s-pencil-level').value = s.pencilLevel; $('#s-colour-level').value = s.colourLevel; $('#s-dark').value = s.darkness;
}
function uiToSettings() {
  return {
    keepPrintOnly: $('#s-smart').checked, blankLines: $('#s-lines').checked, removeRed: $('#s-red').checked, removePencil: $('#s-pencil').checked,
    removeBlue: $('#s-blue').checked, removeGreen: $('#s-green').checked, keepColour: $('#s-colour').checked,
    pencilLevel: +$('#s-pencil-level').value, colourLevel: +$('#s-colour-level').value, darkness: +$('#s-dark').value,
  };
}

async function openEditor(warped, page) {
  ed.page = page; ed.warped = warped; ed.ops = page ? (page.ops || []).slice() : [];
  ed.words = page && page.words;
  ed.settings = page ? { ...DEFAULTS, ...page.settings } : lastSettings();
  settingsToUi(ed.settings);
  cv.width = warped.width; cv.height = warped.height;
  const oc = $('#edit-original'); oc.width = warped.width; oc.height = warped.height;
  oc.getContext('2d').putImageData(warped, 0, 0); oc.hidden = true;
  show('edit');
  setZoom(1);
  await runClean();
}

async function runClean() {
  const seq = ++ed.cleanSeq;
  $('#edit-busy').hidden = false;
  try {
    const img = cloneImageData(ed.warped);
    if (ed.words === undefined || (ed.words === null && ed.settings.keepPrintOnly)) {
      $('#edit-busy').hidden = false;
      const o = await readPage(ed.warped, ed.settings);
      ed.words = o.words;
      if (ed.page) { ed.page.words = o.words; }
      if (seq !== ed.cleanSeq) return;
    }
    const r = await work({ cmd: 'clean', image: img, settings: { ...ed.settings, words: ed.words } }, [img.data.buffer]);
    if (seq !== ed.cleanSeq) return;   // a newer request is on its way
    ed.clean = r.clean; ed.base = r.base;
    const bc = document.createElement('canvas'); bc.width = r.base.width; bc.height = r.base.height;
    bc.getContext('2d').putImageData(r.base, 0, 0); ed.baseCanvas = bc;
    render();
  } catch (err) { toast('Cleaning failed: ' + err.message, 5000); }
  finally { if (seq === ed.cleanSeq) $('#edit-busy').hidden = true; }
}

function render() {
  if (!ed.clean) return;
  ctx.putImageData(ed.clean, 0, 0);
  for (const op of ed.ops) applyOp(op);
}

function strokePath(op) {
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = op.s;
  ctx.strokeStyle = op.t === 'restore' ? ctx.createPattern(ed.baseCanvas, 'no-repeat') : '#fff';
  ctx.fillStyle = ctx.strokeStyle;
  const p = op.p;
  if (p.length === 2) { ctx.beginPath(); ctx.arc(p[0], p[1], op.s / 2, 0, Math.PI * 2); ctx.fill(); }
  else { ctx.beginPath(); ctx.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]); ctx.stroke(); }
  ctx.restore();
}

// Erase everything inside the box except long straight printed lines (blanks, box borders, tables).
function applyBox(op) {
  let [x, y, w, h] = op.r.map(Math.round);
  x = Math.max(0, x); y = Math.max(0, y); w = Math.min(cv.width - x, w); h = Math.min(cv.height - y, h);
  if (w < 2 || h < 2) return;
  const img = ctx.getImageData(x, y, w, h), d = img.data;
  const keepLines = op.k !== false;
  const keep = new Uint8Array(w * h);
  if (keepLines) {
    const minRun = Math.round(70 * cv.width / OUT_W);
    const dark = new Uint8Array(w * h);
    for (let k = 0; k < w * h; k++) dark[k] = (d[k * 4] * 77 + d[k * 4 + 1] * 150 + d[k * 4 + 2] * 29) >> 8 < 160 ? 1 : 0;
    for (let yy = 0; yy < h; yy++) { // horizontal runs
      let s = -1, gap = 0;
      for (let xx = 0; xx <= w; xx++) {
        const on = xx < w && dark[yy * w + xx];
        if (on) { if (s < 0) s = xx; gap = 0; }
        else if (s >= 0 && (++gap > 2 || xx === w)) { const e = xx - gap; if (e - s + 1 >= Math.min(minRun, w * 0.6)) for (let i = s; i <= e; i++) keep[yy * w + i] = 1; s = -1; gap = 0; }
      }
    }
    for (let xx = 0; xx < w; xx++) { // vertical runs
      let s = -1, gap = 0;
      for (let yy = 0; yy <= h; yy++) {
        const on = yy < h && dark[yy * w + xx];
        if (on) { if (s < 0) s = yy; gap = 0; }
        else if (s >= 0 && (++gap > 2 || yy === h)) { const e = yy - gap; if (e - s + 1 >= Math.min(minRun, h * 0.6)) for (let i = s; i <= e; i++) keep[i * w + xx] = 1; s = -1; gap = 0; }
      }
    }
  }
  for (let k = 0; k < w * h; k++) {
    if (keep[k]) continue;
    // keep a 1px soft edge next to kept line pixels so lines do not get thinner
    const xx = k % w, yy = (k / w) | 0;
    if (keepLines && ((xx > 0 && keep[k - 1]) || (xx < w - 1 && keep[k + 1]) || (yy > 0 && keep[k - w]) || (yy < h - 1 && keep[k + w]))) continue;
    d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = 255;
  }
  ctx.putImageData(img, x, y);
}
function applyOp(op) { if (op.t === 'box') applyBox(op); else strokePath(op); }

/* zoom & pointer input */
function setZoom(z) {
  ed.zoom = Math.max(1, Math.min(6, z));
  const view = $('#edit-view');
  const fitW = Math.min(view.clientWidth - 24, (view.clientHeight - 24) * cv.width / cv.height);
  $('#edit-inner').style.width = Math.round(fitW * ed.zoom) + 'px';
  $('#zoom-label').textContent = Math.round(ed.zoom * 100) + '%';
}
$('#zoom-in').onclick = () => setZoom(ed.zoom * 1.5);
$('#zoom-out').onclick = () => setZoom(ed.zoom / 1.5);
window.addEventListener('resize', () => { if ($('#screen-edit').classList.contains('active')) setZoom(ed.zoom); });

function setTool(t) {
  ed.tool = t;
  $$('.tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  $('#edit-view').classList.toggle('drawing', t !== 'pan' && $('#tab-touch').classList.contains('active'));
}
$$('.tool').forEach(b => b.onclick = () => setTool(b.dataset.tool));
$$('.tab').forEach(b => b.onclick = () => {
  $$('.tab').forEach(x => x.classList.toggle('active', x === b));
  $$('.tab-body').forEach(x => x.classList.toggle('active', x.id === 'tab-' + b.dataset.tab));
  setTool(ed.tool);
});
$('#brush-size').oninput = (e) => { ed.size = +e.target.value; };

(function editPointers() {
  const view = $('#edit-view');
  const pts = new Map();
  let pinch = null;
  const toImg = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
  const drawingOn = () => view.classList.contains('drawing');
  view.addEventListener('pointerdown', (e) => {
    if (!drawingOn()) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    view.setPointerCapture(e.pointerId);
    if (pts.size === 2) {               // second finger: cancel the stroke, start pan / pinch
      if (ed.drawing) { ed.drawing = null; $('#box-preview').hidden = true; render(); }
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: ed.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, sl: view.scrollLeft, st: view.scrollTop };
      return;
    }
    if (pts.size > 2) return;
    const [x, y] = toImg(e);
    if (ed.tool === 'box') { ed.drawing = { t: 'box', x0: x, y0: y, r: [x, y, 0, 0] }; }
    else {
      const scale = cv.width / cv.getBoundingClientRect().width;
      ed.drawing = { t: ed.tool === 'restore' ? 'restore' : 'erase', s: Math.round(ed.size * Math.min(scale, 4)), p: [Math.round(x), Math.round(y)] };
      strokePath(ed.drawing);
    }
  });
  view.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      setZoom(pinch.z * d / pinch.d);
      view.scrollLeft = pinch.sl * (ed.zoom / pinch.z) - ((a.x + b.x) / 2 - pinch.mx);
      view.scrollTop = pinch.st * (ed.zoom / pinch.z) - ((a.y + b.y) / 2 - pinch.my);
      return;
    }
    const op = ed.drawing; if (!op) return;
    const [x, y] = toImg(e);
    if (op.t === 'box') {
      op.r = [Math.min(op.x0, x), Math.min(op.y0, y), Math.abs(x - op.x0), Math.abs(y - op.y0)];
      const k = cv.getBoundingClientRect().width / cv.width, bp = $('#box-preview');
      bp.hidden = false; bp.style.left = op.r[0] * k + 'px'; bp.style.top = op.r[1] * k + 'px';
      bp.style.width = op.r[2] * k + 'px'; bp.style.height = op.r[3] * k + 'px';
    } else {
      const n = op.p.length;
      if (Math.hypot(x - op.p[n - 2], y - op.p[n - 1]) < 2) return;
      op.p.push(Math.round(x), Math.round(y));
      // draw just the newest segment
      strokePath({ ...op, p: op.p.slice(-4) });
    }
  });
  const end = (e) => {
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    const op = ed.drawing; if (!op) return;
    ed.drawing = null;
    if (op.t === 'box') {
      $('#box-preview').hidden = true;
      if (op.r[2] > 4 && op.r[3] > 4) { const o = { t: 'box', r: op.r.map(Math.round) }; ed.ops.push(o); applyOp(o); }
    } else ed.ops.push(op);
  };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
})();

$('#btn-undo').onclick = () => { if (ed.ops.length) { ed.ops.pop(); render(); } else toast('Nothing to undo'); };
{
  const b = $('#btn-compare'), on = () => { $('#edit-original').hidden = false; }, off = () => { $('#edit-original').hidden = true; };
  b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointerleave', off); b.addEventListener('pointercancel', off);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
}
let cleanTimer;
$('#tab-clean').addEventListener('input', () => {
  ed.settings = uiToSettings();
  clearTimeout(cleanTimer); cleanTimer = setTimeout(runClean, 350);
});
$('#edit-cancel').onclick = () => {
  if (ed.ops.length && !confirm('Discard your changes to this page?')) return;
  ed.clean = null; openSheet(sheet.id);
};
$('#edit-save').onclick = async () => {
  if (!ed.clean || !ed.page) return;
  busy(true, 'Saving page…');
  try {
    const page = { ...ed.page, clean: await canvasToBlob(cv, 'image/jpeg', 0.9), thumb: await thumbOf(cv),
      settings: ed.settings, ops: ed.ops, words: ed.words, updated: Date.now() };
    await db.putPage(page);
    await saveSheet();
    rememberSettings(ed.settings);
    busy(false);
    ed.clean = null;
    await openSheet(sheet.id); toast('Page saved');
  } catch (err) { busy(false); toast('Could not save: ' + err.message, 6000); }
};

async function editPage(id) {
  const p = await db.getPage(id); if (!p) return;
  busy(true, 'Opening page…');
  try { const img = await blobToImageData(p.warped); busy(false); await openEditor(img, p); }
  catch (err) { busy(false); toast('Could not open page: ' + err.message, 5000); }
}

/* ------------------------------------------------------------ start */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
renderHome().then(() => {
  let seen = false; try { seen = !!localStorage.getItem('helpSeen'); } catch (e) {}
  if (!seen) $('#help').hidden = false;
});
