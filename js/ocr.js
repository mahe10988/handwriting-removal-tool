// On-phone text recognition (Tesseract, bundled in vendor/tesseract, no internet needed after the
// first load). Used to (1) protect printed words while cleaning and (2) read the sheet header to
// fill in subject, type, lesson and date.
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

// Recognise a canvas. Returns { words: [[x0,y0,x1,y1,conf]], text, header }
export async function recognise(canvas) {
  const w = await getWorker();
  const { data } = await w.recognize(canvas, {}, { blocks: true, text: true });
  const words = [], top = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
    const line = [];
    for (const wd of l.words) {
      const q = wd.bbox;
      words.push([q.x0, q.y0, q.x1, q.y1, Math.round(wd.confidence)]);
      line.push(wd.text);
    }
    if (l.bbox.y0 < canvas.height * 0.3) top.push(line.join(' '));
  }
  return { words, text: data.text || '', header: top.join('\n') };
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
