// Text width estimates for the standard form: how wide a text is, which font size lets it stay on one line,
// how many lines it takes when it wraps, and how tall its row has to be.
//
// Nothing is measured here. The widths come from a fixed table, so Node and every browser give the same numbers
// and the Excel file and the paper view always agree on font sizes and row heights. The table is deliberately on
// the wide side: a cell this module calls full may still have a little room, but a text it says fits is not cut off.

// Width of one character in hundredths of an em of the font size. Whole numbers keep every sum exact.
const WIDE = 100; // Hangul, Hanja, kana, full-width forms, symbols, emoji
const CAPITAL = 62; // ASCII capitals and digits
const SMALL = 55; // ASCII small letters
const SPACE = 33;
const NARROW = 36;
const OTHER = 62; // remaining ASCII signs, Latin-1 signs, other alphabets
const NARROW_CHARS = ".,:;'|!ilI()[]";

// Everything from the Hangul Jamo block upwards counts one em: Hangul, Hanja, kana, full-width forms and the
// symbols Korean fonts draw at full width (▷ ※ □ → ① ㈜ ㎡ ℃), emoji too. The few narrow characters up there
// (curly quotes, half-width forms) are over-estimated, which is the safe direction.
const WIDE_FROM = 0x1100;

const PLAIN = 100; // weight of a regular font, in percent
const BOLD = 106; // bold text is taken as 6 % wider
const SLACK = 106; // lineCount keeps 6 % in hand, because real lines break between words, not at the last pixel

// px = (units / 100) em x sizePt x 96 / 72 x (weight / 100) = units x weight x 4 x sizePt / 30000
const PX_DIVISOR = 30000;

const ASCII_UNITS = buildAsciiTable();

function buildAsciiTable() {
  const table = new Uint8Array(128).fill(OTHER);
  for (let code = 48; code <= 57; code += 1) table[code] = CAPITAL;
  for (let code = 65; code <= 90; code += 1) table[code] = CAPITAL;
  for (let code = 97; code <= 122; code += 1) table[code] = SMALL;
  table[32] = SPACE;
  // after the letters, so that i, l and I end up narrow
  for (let i = 0; i < NARROW_CHARS.length; i += 1) table[NARROW_CHARS.charCodeAt(i)] = NARROW;
  return table;
}

/** Sum of the character widths of a text in hundredths of an em. A surrogate pair is one character. */
function emUnits(text) {
  const s = String(text ?? '');
  let units = 0;
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code < 128) {
      units += ASCII_UNITS[code];
    } else if (code < WIDE_FROM) {
      units += OTHER;
    } else {
      units += WIDE;
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < s.length) {
        const next = s.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) i += 1;
      }
    }
  }
  return units;
}

function positive(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${name} must be a number`);
  if (value <= 0) throw new RangeError(`${name} must be greater than 0`);
  return value;
}

/**
 * Estimated width of a text on one line, in CSS pixels (96 per inch).
 * Per character, in em of the font size: Hangul / Hanja / full-width 1.0, ASCII capitals and digits 0.62,
 * small letters 0.55, space 0.33, the narrow signs . , : ; ' | ! i l I ( ) [ ] 0.36, everything else 0.62.
 * Line breaks inside the text are not treated specially (they count like any other sign); use lineCount for
 * wrapped text. null and undefined are read as the empty text, whose width is 0.
 * @param {string} text
 * @param {number} sizePt font size in points, greater than 0
 * @param {boolean} [bold=false] bold text is taken as 6 % wider
 * @returns {number} width in px
 */
export function textWidthPx(text, sizePt, bold = false) {
  const size = positive(sizePt, 'sizePt');
  return (emUnits(text) * (bold ? BOLD : PLAIN) * 4 * size) / PX_DIVISOR;
}

/**
 * Finds the font size at which a text fits on one line: the base size if it fits, otherwise the base size lowered
 * in steps of 0.5 pt, never below minPt. When even minPt is too large the answer is { sizePt: minPt, fits: false }
 * and the caller has to wrap the text or accept that it is cut. A base size below minPt is kept as it is:
 * the text is never made larger.
 * @param {string} text
 * @param {number} basePt the cell's normal font size in points
 * @param {number} availPx usable width of the cell in px (its padding already taken off)
 * @param {{ minPt?: number, bold?: boolean }} [options] minPt defaults to 8, bold to false
 * @returns {{ sizePt: number, fits: boolean }}
 */
export function fitOneLine(text, basePt, availPx, options = {}) {
  const { minPt = 8, bold = false } = options ?? {};
  const base = positive(basePt, 'basePt');
  const avail = positive(availPx, 'availPx');
  const floor = Math.min(base, positive(minPt, 'minPt'));
  // compare without dividing, so that a text exactly as wide as the cell fits
  const load = emUnits(text) * (bold ? BOLD : PLAIN) * 4;
  const room = avail * PX_DIVISOR;
  for (let step = 0, size = base; size > floor; step += 1, size = base - step * 0.5) {
    if (load * size <= room) return { sizePt: size, fits: true };
  }
  return { sizePt: floor, fits: load * floor <= room };
}

/**
 * Estimated number of lines a wrapped text takes in a cell: for every part between line breaks
 * max(1, ceil(width x 1.06 / availPx)), added up. The empty text is one line; a text that ends with a line break
 * has an empty last line that counts.
 * @param {string} text
 * @param {number} sizePt font size in points
 * @param {number} availPx usable width of the cell in px
 * @param {boolean} [bold=false]
 * @returns {number} whole number of lines, at least 1
 */
export function lineCount(text, sizePt, availPx, bold = false) {
  const size = positive(sizePt, 'sizePt');
  const avail = positive(availPx, 'availPx');
  // one division per part: a width that is exactly a whole number of lines is not pushed over by rounding noise
  const perUnit = (bold ? BOLD : PLAIN) * 4 * SLACK * size;
  const room = PX_DIVISOR * 100 * avail;
  let lines = 0;
  for (const part of String(text ?? '').split(/\r?\n/)) {
    lines += Math.max(1, Math.ceil((emUnits(part) * perUnit) / room));
  }
  return lines;
}

/**
 * Row height in points for a number of text lines: max(basePt, lines x ceil(sizePt x 1.3) + 3).
 * @param {number} lines number of text lines (from lineCount)
 * @param {number} sizePt font size in points
 * @param {number} basePt the normal height of this kind of row in points; the result is never lower
 * @returns {number} height in points
 */
export function rowHeightFor(lines, sizePt, basePt) {
  // sizePt x 13 / 10 instead of sizePt x 1.3: a whole result (10 pt -> 13) must not pick up a rounding error
  return Math.max(basePt, lines * Math.ceil((sizePt * 13) / 10) + 3);
}
