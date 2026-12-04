// Pure print-planning logic (no DOM). Works in browsers and in Node for tests.
// A "slot" is either a page index (0-based) or BLANK (an empty page used for padding).

export const BLANK = -1;

/**
 * Parse a page range like "1-3, 5, 8-" against a page count.
 * Empty / "all" means every page. Returns 0-based indices in the order written.
 * Throws an Error with a friendly message on bad input.
 */
export function parseRange(text, pageCount) {
  const t = String(text ?? '').trim().toLowerCase();
  if (t === '' || t === 'all') return [...Array(pageCount).keys()];
  const out = [];
  for (const raw of t.split(',')) {
    const part = raw.trim();
    if (!part) continue;
    const m = part.match(/^(\d*)\s*-\s*(\d*)$/);
    let a, b;
    if (m) {
      a = m[1] === '' ? 1 : parseInt(m[1], 10);
      b = m[2] === '' ? pageCount : parseInt(m[2], 10);
    } else if (/^\d+$/.test(part)) {
      a = b = parseInt(part, 10);
    } else {
      throw new Error(`"${part}" is not a page number or range`);
    }
    if (a < 1 || b < 1 || a > pageCount || b > pageCount) {
      throw new Error(`Pages must be between 1 and ${pageCount}`);
    }
    const step = a <= b ? 1 : -1; // "5-3" prints 5,4,3
    for (let p = a; p !== b + step; p += step) out.push(p - 1);
  }
  if (!out.length) throw new Error('No pages selected');
  return out;
}

/**
 * Build the print job.
 * opts:
 *   range       "1-3,5" (default all)
 *   copies      1..50 (default 1)
 *   sides       'one' | 'two' | 'manual'   (manual = print fronts, flip stack, print backs)
 *   reverseBacks  manual duplex only: print the backs pass in reverse order (default true)
 *   blankAfterOdd two-sided only: add a blank back so each copy / worksheet starts on a new sheet (default true)
 *
 * Returns { passes: [{ label, slots: number[] }], sheets, pages }
 */
export function planPrintJob(pageCount, opts = {}) {
  const selected = parseRange(opts.range, pageCount);
  const copies = Math.max(1, Math.min(50, parseInt(opts.copies ?? 1, 10) || 1));
  const sides = opts.sides || 'one';
  const twoSided = sides === 'two' || sides === 'manual';
  const blankAfterOdd = opts.blankAfterOdd !== false;
  const reverseBacks = opts.reverseBacks !== false;

  // One copy's slots, padded to an even count when two-sided so the next copy starts on a fresh sheet.
  const oneCopy = [...selected];
  if (twoSided && oneCopy.length % 2 === 1 && (blankAfterOdd || sides === 'manual')) oneCopy.push(BLANK);

  let all = [];
  for (let c = 0; c < copies; c++) all = all.concat(oneCopy);
  // Manual duplex always needs an even total so fronts and backs line up.
  if (sides === 'manual' && all.length % 2 === 1) all.push(BLANK);

  const sheets = twoSided ? Math.ceil(all.length / 2) : all.length;

  if (sides !== 'manual') {
    return { passes: [{ label: 'all', slots: all }], sheets, pages: all.length };
  }
  const fronts = all.filter((_, i) => i % 2 === 0);
  let backs = all.filter((_, i) => i % 2 === 1);
  if (reverseBacks) backs = backs.reverse();
  return {
    passes: [
      { label: 'fronts', slots: fronts },
      { label: 'backs', slots: backs },
    ],
    sheets,
    pages: all.length,
  };
}
