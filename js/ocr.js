// On-phone text recognition (Tesseract, bundled in vendor/tesseract, no internet needed after the
// first load). Used to (1) protect printed words while cleaning and (2) read the sheet header to
// fill in subject, type, lesson and date.
import { readNumber } from './digits.js';
let workerP = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.Tesseract) return resolve();
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Could not load text recognition'));
    document.head.append(s);
  });
}

async function getWorker() {
  if (!workerP) {
    workerP = (async () => {
      const base = new URL('vendor/tesseract/', location.href).href;
      await loadScript(base + 'tesseract.min.js');
      return window.Tesseract.createWorker('eng', 1, {
        workerPath: base + 'worker.min.js',
        corePath: base + 'core',
        langPath: base + 'lang',
        gzip: true,
      });
    })();
    workerP.catch(() => { workerP = null; });
  }
  return workerP;
}

const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12, XIII: 13, XIV: 14, XV: 15 };

// Recognise a canvas. Returns { words: [[x0,y0,x1,y1,conf]], text, header, first, section, date }
//  first   - true when the page carries the school header (name / roll no / class lines)
//  section - number of the first section heading on the page (I, II, IV) ...), for page order
//  date    - test date read from the handwritten DATE field, yyyy-mm-dd
// raw - the page before cleaning (the date is often written in pen, which the cleaned copy no longer has)
export async function recognise(canvas, raw) {
  const w = await getWorker();
  const { data } = await w.recognize(canvas, {}, { blocks: true, text: true });
  const words = [], top = [], full = [];
  let section = null, sectionY = Infinity;
  for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
    const line = [];
    l.words.forEach((wd, i) => {
      const q = wd.bbox;
      words.push([q.x0, q.y0, q.x1, q.y1, Math.round(wd.confidence)]);
      full.push({ t: wd.text, x0: q.x0, y0: q.y0, x1: q.x1, y1: q.y1, c: wd.confidence });
      line.push(wd.text);
      // a section heading starts a line near the left margin: "IV)", "VI.", "II"
      if (i === 0 && q.x0 < canvas.width * 0.12) {
        const m = wd.text.toUpperCase().replace(/[|l1]/g, 'I').match(/^\(?([IVX]{1,4})[).:]?$/);
        if (m && ROMAN[m[1]] && wd.confidence > 40 && q.y0 < sectionY && l.words.length > 2) { section = ROMAN[m[1]]; sectionY = q.y0; }
      }
    });
    if (l.bbox.y0 < canvas.height * 0.3) top.push(line.join(' '));
  }
  const header = top.join('\n');
  const first = /SCHOOL|ROLL\s*N|CLASS\s*[:;]|NAME\s*[:;]|TEACHER/i.test(header);
  let date = null;
  try { date = await readDateField(w, raw || canvas, full); } catch (e) { console.warn('date', e); }
  return { words, text: data.text || '', header, first, section, date };
}

// Find the printed "DATE" label and read the handwritten digits to its right.
async function readDateField(w, canvas, full) {
  const lab = full.find(q => /^DATE\b|^DATE[:;.]?$/i.test(q.t.replace(/[^A-Za-z:;.]/g, '')) && q.c > 50);
  if (!lab) return null;
  const h = lab.y1 - lab.y0;
  const x = lab.x1 + h * 0.1, y = Math.max(0, lab.y0 - h * 1.6), cw = Math.min(canvas.width - x, h * 9), ch = Math.min(canvas.height - y, h * 3.4);
  if (cw < h * 2) return null;
  const c = document.createElement('canvas'); c.width = Math.round(cw * 2); c.height = Math.round(ch * 2);
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(canvas, x, y, cw, ch, 0, 0, c.width, c.height);
  // pen of any colour -> black on white: darkest channel, stretched
  const im = g.getImageData(0, 0, c.width, c.height), d = im.data;
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 4) { const v = Math.min(d[i], d[i + 1], d[i + 2]); d[i] = v; if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let i = 0; i < d.length; i += 4) { const v = hi > lo ? (d[i] - lo) * 255 / (hi - lo) : 255; d[i] = d[i + 1] = d[i + 2] = v; }
  g.putImageData(im, 0, 0);
  // handwritten digits: small digit network first, Tesseract as a second opinion
  let hand = '';
  try { hand = await readNumber(c, { top: (lab.y0 - h * 0.8 - y) * 2, bottom: (lab.y1 + h * 0.5 - y) * 2 }); } catch (e) { console.warn('digits', e); }
  const fromHand = parseDate(hand);
  if (fromHand) return fromHand;
  await w.setParameters({ tessedit_char_whitelist: '0123456789./-', tessedit_pageseg_mode: '7' });
  let txt = '';
  try { txt = (await w.recognize(c)).data.text || ''; }
  finally { await w.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3' }); }
  return parseDate(txt);
}

export function parseDate(txt) {
  const t = (txt || '').replace(/\s+/g, '').replace(/[./-]+/g, '.');
  let d, m, y;
  let r = t.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (r) [d, m, y] = [+r[1], +r[2], +r[3]];
  else if ((r = t.match(/^\D*(\d{6}|\d{8})\D*$/))) { const s = r[1]; d = +s.slice(0, 2); m = +s.slice(2, 4); y = +s.slice(4); }
  else return null;
  if (y < 100) y += 2000;
  if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12)) return null;
  const now = new Date();
  if (y < now.getFullYear() - 2 || y > now.getFullYear() + 1) {
    // year misread (handwritten "26" is easy to misread): take the latest such date not in the future
    y = now.getFullYear();
    if (new Date(y, m - 1, d) > new Date(now.getTime() + 7 * 864e5)) y--;
  }
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/* ------------------------------------------------------------ reading the header */
const SUBJECTS = [
  ['Social Studies', /\bSOCIAL\b|\bHISTORY\b|\bGEOGRAPHY\b|\bCIVICS\b/],
  ['EVS', /\bE\.?\s?V\.?\s?S\b|ENVIRONMENTAL/],
  ['English', /\bENGLISH\b|\bGRAMMAR\b|\bLITERATURE\b/],
  ['Maths', /\bMATHS?\b|MATHEMATICS|ARITHMETIC|NUMERACY/],
  ['Science', /\bSCIENCE\b|\bPHYSICS\b|\bCHEMISTRY\b|\bBIOLOGY\b/],
  ['Hindi', /\bHINDI\b/], ['Tamil', /\bTAMIL\b/], ['Kannada', /\bKANNADA\b/], ['Telugu', /\bTELUGU\b/],
  ['Malayalam', /\bMALAYALAM\b/], ['Sanskrit', /\bSANSKRIT\b/], ['French', /\bFRENCH\b/],
  ['Computer', /\bCOMPUTERS?\b|\bI\.?C\.?T\b/],
  ['GK', /\bG\.?\s?K\b|GENERAL\s+KNOWLEDGE/],
];

export function readHeader(header) {
  const t = (header || '').toUpperCase().replace(/[‘’]/g, "'");
  const info = {};
  for (const [name, re] of SUBJECTS) if (re.test(t)) { info.subject = name; break; }
  if (/\bTEST\b|\bEXAM|ASSESSMENT|\bQUIZ\b/.test(t)) info.type = 'Test';
  else if (/HOME\s?WORK|\bH\.?W\b/.test(t)) info.type = 'Homework';
  else if (/CLASS\s?WORK|\bC\.?W\b/.test(t)) info.type = 'Classwork';
  else if (/WORK\s?SHEET/.test(t)) info.type = 'Worksheet';
  const lesson = t.match(/\b(LN|LESSON|CH|CHAPTER|UNIT)\s*[.:-]?\s*(\d{1,2})\s*[-–:.]?\s*([A-Z][A-Z &'-]{2,40})?/);
  if (lesson) {
    const name = (lesson[3] || '').trim().replace(/\s+/g, ' ');
    info.lesson = `${lesson[1] === 'LN' ? 'Ln' : lesson[1][0] + lesson[1].slice(1).toLowerCase()} ${lesson[2]}` +
      (name ? ' – ' + name.charAt(0) + name.slice(1).toLowerCase() : '');
  }
  const d = t.match(/DATE\s*[:.;]?\s*(\d{1,2})\s*[.\-\/ ]\s*(\d{1,2})\s*[.\-\/ ]\s*(\d{2,4})/);
  if (d) {
    let [dd, mm, yy] = [+d[1], +d[2], +d[3]];
    if (yy < 100) yy += 2000;
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12 && yy >= 2015 && yy <= 2100)
      info.date = `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  }
  return info;
}
