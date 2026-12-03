// The document model shared by the Excel writer and the paper view.
//
// A WorkbookSpec is plain data: sheets -> rows -> cells, every cell with a value, an optional formula (plus the
// result it had when the sheet was built) and a style. The builders fill it through the functions below; the
// writer and the paper renderer only read it, so the workbook and the printed page are the same thing.
// Rows and columns are 0-based everywhere: r = 0, c = 0 is A1.
//
//   WorkbookSpec = { props: { title, company, created /* ISO */ }, font: '맑은 고딕', baseSizePt: 11, sheets: [SheetSpec] }
//   SheetSpec    = { name, cols: [px], rows: [ { h: pt, cells: { [c]: Cell } } ], merges: [ { r1, c1, r2, c2 } ],
//                    images: [ { key, mime, bytes: Uint8Array, r, c, dx, dy, w, h /* px */ } ],
//                    print: { area: { r1, c1, r2, c2 } | null, titleRows: [r1, r2] | null, fitWidth: 1, fitHeight: 0|1,
//                             margins: { l, r, t, b } /* inch */, hCenter: boolean },
//                    view: { gridLines: boolean, freezeRows: number } }
//   Cell         = { v: string|number|null, f: string|null /* formula without '=' */, s: Style|null }
//   Style        = { size?, bold?, underline?, color?: 'RRGGBB', fill?: 'RRGGBB',
//                    border?: { t?, r?, b?, l? /* 'thin'|'medium'|'hair'|'double' */ },
//                    h?: 'left'|'center'|'right', v?: 'top'|'center'|'bottom', wrap?, shrink?, fmt?: Fmt }   (Fmt: see fmt.js)
//
// rows is indexed by row number. A row nobody wrote to is missing (undefined, or null after a JSON round trip),
// and so is a cell nobody wrote to: read through getCell(), forEachCell() and rowHeightPt() and both are taken care of.
// A formula cell keeps its cached result in v. A cell with v null and a style exists only for its looks; the empty
// cells of a merged range need one each, because Excel draws the frame of a merge from the cells on its edge.

import { fmtCode } from './fmt.js';

/** The one font of every generated workbook. */
export const BASE_FONT = '맑은 고딕';
/** Font size in points of a cell whose style names none. */
export const BASE_SIZE_PT = 11;
/** Height in points of a row that put() has to create. */
export const DEFAULT_ROW_PT = 15;
/** Height in points Excel gives a row the sheet never mentions (맑은 고딕 11). */
export const EXCEL_DEFAULT_ROW_PT = 16.5;
/** Tallest row Excel can hold, in points. setRow() cuts taller rows down to this. */
export const MAX_ROW_PT = 409;
/** Longest text an Excel cell can hold, in characters. put() and putFormula() cut longer texts down to this. */
export const MAX_CELL_TEXT = 32767;

const MAX_ROWS = 1048576;
const MAX_COLS = 16384;
const MAX_SHEET_NAME = 31;
const BORDER_KINDS = ['thin', 'medium', 'hair', 'double'];
const BORDER_SIDES = ['t', 'r', 'b', 'l'];
const EDGE_SIDES = ['t', 'r', 'b', 'l', 'innerH', 'innerV', 'outer'];
const CELL_REF = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]{0,6})$/;

// ---------------------------------------------------------------------------------------------------------------
// Checks. Mistakes in the structure (positions, style keys, sheet names) are programming errors and throw;
// values that depend on what the user typed (texts, numbers) are cleaned instead.
// ---------------------------------------------------------------------------------------------------------------

function describe(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'object' && value !== null) {
    try {
      return JSON.stringify(value);
    } catch {
      return Object.prototype.toString.call(value);
    }
  }
  return String(value);
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkIndex(n, limit, what) {
  if (!Number.isInteger(n)) throw new TypeError(`${what} must be a whole number, got ${describe(n)}`);
  if (n < 0 || n >= limit) throw new RangeError(`${what} ${n} is outside the sheet (0 to ${limit - 1})`);
}

function checkCell(r, c) {
  checkIndex(r, MAX_ROWS, 'row');
  checkIndex(c, MAX_COLS, 'column');
}

/** Checks a range; false means it is empty (r2 < r1 or c2 < c1) and there is nothing to do. */
function checkRange(r1, c1, r2, c2) {
  for (const n of [r1, c1, r2, c2]) {
    if (!Number.isInteger(n)) throw new TypeError(`range positions must be whole numbers, got ${describe(n)}`);
  }
  if (r2 < r1 || c2 < c1) return false;
  checkCell(r1, c1);
  checkCell(r2, c2);
  return true;
}

function checkSheet(sheet) {
  if (!isObject(sheet) || !Array.isArray(sheet.rows)) throw new TypeError('a SheetSpec is required (see newSheet)');
}

const isBoolean = (value) => typeof value === 'boolean';
const isRgb = (value) => typeof value === 'string' && /^[0-9A-Fa-f]{6}$/.test(value);
const STYLE_CHECKS = new Map([
  ['size', (value) => typeof value === 'number' && value >= 1 && value <= 409],
  ['bold', isBoolean],
  ['underline', isBoolean],
  ['wrap', isBoolean],
  ['shrink', isBoolean],
  ['color', isRgb],
  ['fill', isRgb],
  ['h', (value) => value === 'left' || value === 'center' || value === 'right'],
  ['v', (value) => value === 'top' || value === 'center' || value === 'bottom'],
  ['border', (value) => isObject(value) && Object.entries(value).every(([side, kind]) => (
    BORDER_SIDES.includes(side) && (kind === null || kind === undefined || BORDER_KINDS.includes(kind))
  ))],
  ['fmt', (value) => isObject(value) && fmtCode(value) !== ''],
]);

/** Throws TypeError unless the style (or style patch) has only known keys with usable values. */
function checkStyle(style) {
  if (!isObject(style)) throw new TypeError(`a style must be an object, got ${describe(style)}`);
  for (const [key, value] of Object.entries(style)) {
    const ok = STYLE_CHECKS.get(key);
    if (!ok) throw new TypeError(`unknown style key ${describe(key)}`);
    if (value === null || value === undefined) continue;
    if (!ok(value)) throw new TypeError(`style ${key} cannot be ${describe(value)}`);
  }
}

/**
 * base with patch laid over it, as a new object that shares nothing with either. border is merged side by side;
 * a null removes that key (or that side), undefined leaves it alone. null when nothing is left.
 */
function applyPatch(base, patch) {
  const out = {};
  for (const layer of [base, patch]) {
    if (!layer) continue;
    for (const [key, value] of Object.entries(layer)) {
      if (value === undefined) continue;
      if (value === null) {
        delete out[key];
      } else if (key === 'border') {
        const border = { ...out.border };
        for (const [side, kind] of Object.entries(value)) {
          if (kind === null) delete border[side];
          else if (kind !== undefined) border[side] = kind;
        }
        if (Object.keys(border).length > 0) out.border = border;
        else delete out.border;
      } else {
        out[key] = key === 'fmt' ? { ...value } : value;
      }
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** The first MAX_CELL_TEXT characters of a text; a surrogate pair at the cut is dropped whole, not halved. */
function cutText(text) {
  if (text.length <= MAX_CELL_TEXT) return text;
  const last = text.charCodeAt(MAX_CELL_TEXT - 1);
  return text.slice(0, last >= 0xD800 && last <= 0xDBFF ? MAX_CELL_TEXT - 1 : MAX_CELL_TEXT);
}

/** A cell value as it is stored: text, a finite number or null. */
function cleanValue(value, emptyTextIsNull) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return emptyTextIsNull && value === '' ? null : cutText(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return value === 0 ? 0 : value; // no negative zero
  }
  throw new TypeError(`a cell value must be text, a number or null, got ${describe(value)}`);
}

function ensureCell(sheet, r, c) {
  let row = sheet.rows[r];
  if (!row) {
    row = { h: DEFAULT_ROW_PT, cells: {} };
    sheet.rows[r] = row;
  }
  let cell = row.cells[c];
  if (!cell) {
    cell = { v: null, f: null, s: null };
    row.cells[c] = cell;
  }
  return cell;
}

// ---------------------------------------------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------------------------------------------

/**
 * Column letters of a 0-based column number: 0 -> 'A', 27 -> 'AB', 16383 -> 'XFD'.
 * @param {number} c
 * @returns {string}
 */
export function colName(c) {
  checkIndex(c, MAX_COLS, 'column');
  let name = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/**
 * A1 reference of a cell: cellRef(31, 7) -> 'H32'; with { abs: true } -> '$H$32'.
 * @param {number} r 0-based row
 * @param {number} c 0-based column
 * @param {{ abs?: boolean }} [options]
 * @returns {string}
 */
export function cellRef(r, c, options = {}) {
  checkIndex(r, MAX_ROWS, 'row');
  const mark = options && options.abs ? '$' : '';
  return `${mark}${colName(c)}${mark}${r + 1}`;
}

/**
 * A1 reference of a range: rangeRef(15, 7, 25, 7) -> 'H16:H26'; with { abs: true } -> '$H$16:$H$26'.
 * Always written with a colon, also for one cell, and never reordered: the caller passes top-left first.
 * @param {number} r1
 * @param {number} c1
 * @param {number} r2
 * @param {number} c2
 * @param {{ abs?: boolean }} [options]
 * @returns {string}
 */
export function rangeRef(r1, c1, r2, c2, options = {}) {
  return `${cellRef(r1, c1, options)}:${cellRef(r2, c2, options)}`;
}

/**
 * A sheet name as it is written in front of '!' in a formula: always in single quotes, an apostrophe doubled.
 * sheetRef('내역서') -> "'내역서'", so `${sheetRef(name)}!${cellRef(5, 5)}` is "'내역서'!F6".
 * @param {string} name
 * @returns {string}
 */
export function sheetRef(name) {
  return `'${String(name).replace(/'/g, "''")}'`;
}

/**
 * Reads one A1 reference: 'H32', '$H$32' or 'h32' -> { r: 31, c: 7 }. null for anything else
 * (ranges, sheet prefixes, spaces, row 0, columns past XFD, rows past 1048576, values that are not text).
 * @param {string} text
 * @returns {{ r: number, c: number } | null}
 */
export function parseCellRef(text) {
  if (typeof text !== 'string') return null;
  const m = CELL_REF.exec(text);
  if (!m) return null;
  const letters = m[1].toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) col = col * 26 + (letters.charCodeAt(i) - 64);
  const row = Number(m[2]);
  if (col > MAX_COLS || row > MAX_ROWS) return null;
  return { r: row - 1, c: col - 1 };
}

// ---------------------------------------------------------------------------------------------------------------
// Workbook and sheet
// ---------------------------------------------------------------------------------------------------------------

/**
 * An empty workbook. Sheets are added with workbook.sheets.push(newSheet(...)).
 * @param {{ title?: string, company?: string, created?: string|Date }} [props] created is an ISO date-time
 * @returns {object} WorkbookSpec
 */
export function newWorkbook(props = {}) {
  const { title, company, created } = props ?? {};
  let stamp = '';
  if (created instanceof Date) stamp = Number.isNaN(created.getTime()) ? '' : created.toISOString();
  else stamp = String(created ?? '');
  return {
    props: { title: String(title ?? ''), company: String(company ?? ''), created: stamp },
    font: BASE_FONT,
    baseSizePt: BASE_SIZE_PT,
    sheets: [],
  };
}

/**
 * An empty sheet: no rows, no merges, no pictures, grid lines off, nothing frozen, print set to one page wide and
 * any number of pages high, horizontally centred, margins 0.7 / 0.75 inch, no print area and no title rows yet.
 * The builder sets sheet.print.area, .titleRows, .fitHeight, .margins and sheet.view.freezeRows directly.
 * @param {string} name sheet name: 1 to 31 characters, none of \ / ? * [ ] :, no apostrophe at either end
 * @param {number[]} [cols] column widths in px, column A first
 * @returns {object} SheetSpec
 */
export function newSheet(name, cols = []) {
  if (typeof name !== 'string' || name.length < 1 || name.length > MAX_SHEET_NAME || /[\\/?*[\]:]/.test(name)
    || name.startsWith("'") || name.endsWith("'")) {
    throw new TypeError(`Excel cannot hold a sheet named ${describe(name)}`);
  }
  if (!Array.isArray(cols) || cols.length > MAX_COLS
    || !cols.every((px) => typeof px === 'number' && Number.isFinite(px) && px >= 0)) {
    throw new TypeError('column widths must be a list of px numbers');
  }
  return {
    name,
    cols: [...cols],
    rows: [],
    merges: [],
    images: [],
    print: {
      area: null,
      titleRows: null,
      fitWidth: 1,
      fitHeight: 0,
      margins: { l: 0.7, r: 0.7, t: 0.75, b: 0.75 },
      hCenter: true,
    },
    view: { gridLines: false, freezeRows: 0 },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Rows and cells
// ---------------------------------------------------------------------------------------------------------------

/**
 * Sets the height of a row, creating the row when it is missing. Its cells are kept.
 * Heights above MAX_ROW_PT are cut down to it, so that the workbook and the paper view show the same row.
 * @param {object} sheet
 * @param {number} r 0-based row
 * @param {number} h height in points, 0 or more
 * @returns {{ h: number, cells: object }} the row
 */
export function setRow(sheet, r, h) {
  checkSheet(sheet);
  checkIndex(r, MAX_ROWS, 'row');
  if (typeof h !== 'number' || !Number.isFinite(h)) throw new TypeError(`a row height must be a number, got ${describe(h)}`);
  if (h < 0) throw new RangeError(`a row height cannot be negative, got ${h}`);
  const height = Math.min(h, MAX_ROW_PT);
  const row = sheet.rows[r];
  if (row) {
    row.h = height;
    return row;
  }
  sheet.rows[r] = { h: height, cells: {} };
  return sheet.rows[r];
}

/**
 * The cell at r, c, or undefined when nothing was written there. Never throws and never creates anything.
 * @param {object} sheet
 * @param {number} r
 * @param {number} c
 * @returns {{ v: string|number|null, f: string|null, s: object|null } | undefined}
 */
export function getCell(sheet, r, c) {
  return sheet?.rows?.[r]?.cells?.[c] ?? undefined;
}

/**
 * The cell at an A1 reference ('H32', '$H$32'), or undefined. Handy in tests.
 * @param {object} sheet
 * @param {string} a1
 * @returns {object|undefined}
 */
export function cellAt(sheet, a1) {
  const at = parseCellRef(a1);
  return at ? getCell(sheet, at.r, at.c) : undefined;
}

/**
 * Writes a value into a cell. A missing row is created with height DEFAULT_ROW_PT.
 * - value: text or a number. null makes a cell that exists only for its style. '' and undefined are stored as
 *   null, NaN and infinite numbers too: an empty text cell breaks arithmetic on it in Excel, and a number Excel
 *   cannot hold must not reach the file. Text is never turned into a formula, whatever it starts with, and it
 *   is cut at MAX_CELL_TEXT characters, as Excel itself does (a longer text makes Excel call the file damaged).
 * - style: stored as a copy, so one style constant can be used for any number of cells. When the cell already
 *   has a style (from an earlier put, styleRange or edge), the new one is merged over it key by key and border
 *   side by side; leave it out to keep the cell's style as it is.
 * - A formula the cell had is removed. put always sets the value (null clears it): to change only the look of a
 *   cell use styleRange.
 * @param {object} sheet
 * @param {number} r 0-based row
 * @param {number} c 0-based column
 * @param {string|number|null} [value]
 * @param {object|null} [style]
 * @returns {object} the cell
 */
export function put(sheet, r, c, value = null, style = null) {
  checkSheet(sheet);
  checkCell(r, c);
  const v = cleanValue(value, true);
  if (style !== null && style !== undefined) checkStyle(style);
  const cell = ensureCell(sheet, r, c);
  cell.v = v;
  cell.f = null;
  if (style) cell.s = applyPatch(cell.s, style);
  return cell;
}

/**
 * Writes a formula into a cell together with the result it has right now. The formula text is stored without
 * its leading '=' in f, the cached result in v (text or a number; null when it is not known, NaN included;
 * an empty text is kept, a text longer than MAX_CELL_TEXT is cut). The style is handled as in put.
 * @param {object} sheet
 * @param {number} r 0-based row
 * @param {number} c 0-based column
 * @param {string} formula e.g. "'내역서'!F6*1000" (a leading '=' is accepted and dropped)
 * @param {string|number|null} [cached] the value the formula evaluates to
 * @param {object|null} [style]
 * @returns {object} the cell
 */
export function putFormula(sheet, r, c, formula, cached = null, style = null) {
  checkSheet(sheet);
  checkCell(r, c);
  const text = typeof formula === 'string' && formula.startsWith('=') ? formula.slice(1) : formula;
  if (typeof text !== 'string' || text === '') throw new TypeError(`a formula must be text, got ${describe(formula)}`);
  const v = cleanValue(cached, false);
  if (style !== null && style !== undefined) checkStyle(style);
  const cell = ensureCell(sheet, r, c);
  cell.v = v;
  cell.f = text;
  if (style) cell.s = applyPatch(cell.s, style);
  return cell;
}

/**
 * Merges a range of cells. A range of one cell is ignored (Excel has no such merge) and so is a range that is
 * already merged. Cells are not created: give the empty cells of the range their fill and frame with styleRange
 * and edge. Only the top-left cell of a merge may hold a value.
 * @param {object} sheet
 * @param {number} r1 top row
 * @param {number} c1 left column
 * @param {number} r2 bottom row
 * @param {number} c2 right column
 * @throws {RangeError} when the range is given bottom-up or right-to-left, or overlaps another merge
 *   (Excel reports such a file as damaged)
 */
export function merge(sheet, r1, c1, r2, c2) {
  checkSheet(sheet);
  if (!Array.isArray(sheet.merges)) throw new TypeError('a SheetSpec is required (see newSheet)');
  checkCell(r1, c1);
  checkCell(r2, c2);
  if (r2 < r1 || c2 < c1) throw new RangeError(`merge: ${rangeRef(r1, c1, r2, c2)} does not run from top-left to bottom-right`);
  if (r1 === r2 && c1 === c2) return;
  for (const m of sheet.merges) {
    if (m.r1 === r1 && m.c1 === c1 && m.r2 === r2 && m.c2 === c2) return;
    if (r1 <= m.r2 && m.r1 <= r2 && c1 <= m.c2 && m.c1 <= c2) {
      throw new RangeError(`merge: ${rangeRef(r1, c1, r2, c2)} overlaps ${rangeRef(m.r1, m.c1, m.r2, m.c2)}`);
    }
  }
  sheet.merges.push({ r1, c1, r2, c2 });
}

// ---------------------------------------------------------------------------------------------------------------
// Styles and borders
// ---------------------------------------------------------------------------------------------------------------

/**
 * Lays a style patch over a style and returns the result as a new object; neither input is changed.
 * Keys are merged one by one, border side by side. null in the patch removes a key (or a border side),
 * undefined leaves it alone. null when nothing is left.
 * @param {object|null} base
 * @param {object|null} patch
 * @returns {object|null}
 * @throws {TypeError} for unknown style keys or unusable values
 */
export function mergeStyle(base, patch) {
  if (base !== null && base !== undefined) checkStyle(base);
  if (patch !== null && patch !== undefined) checkStyle(patch);
  return applyPatch(base, patch);
}

/**
 * Merges a style patch into every cell of a range without touching values or formulas. Missing cells are
 * created (value null), so that fills and borders exist on empty cells too. Existing style keys that the patch
 * does not name are kept; border is merged side by side; null removes a key. A range with r2 < r1 or c2 < c1
 * is empty: nothing happens.
 * @param {object} sheet
 * @param {number} r1
 * @param {number} c1
 * @param {number} r2
 * @param {number} c2
 * @param {object} stylePatch
 */
export function styleRange(sheet, r1, c1, r2, c2, stylePatch) {
  checkSheet(sheet);
  checkStyle(stylePatch);
  if (!checkRange(r1, c1, r2, c2)) return;
  for (let r = r1; r <= r2; r += 1) {
    for (let c = c1; c <= c2; c += 1) {
      const cell = ensureCell(sheet, r, c);
      cell.s = applyPatch(cell.s, stylePatch);
    }
  }
}

/** Sets or removes one border side of one cell. A missing cell is created only when asked and when drawing. */
function setSide(sheet, r, c, side, kind, create) {
  let cell = getCell(sheet, r, c);
  if (!cell) {
    if (!create || kind === null) return;
    cell = ensureCell(sheet, r, c);
  }
  cell.s = applyPatch(cell.s, { border: { [side]: kind } });
}

/**
 * Draws border lines on a range.
 * - 't', 'r', 'b', 'l': the top, right, bottom or left edge of the range. The line is stored on the cells of the
 *   range along that edge (created when missing) and also on the touching side of the cells just outside the
 *   range, but only where such a cell already exists; cells outside the range are never created.
 * - 'outer': all four edges, in the same way.
 * - 'innerH': the horizontal lines between the rows of the range; 'innerV': the vertical lines between its
 *   columns. Both cells that share a line get it (created when missing).
 * Every line is thus stored on both cells that touch it wherever both exist, and the line drawn last wins.
 * kind null removes the lines instead (and creates nothing). A range with r2 < r1 or c2 < c1 is empty.
 * @param {object} sheet
 * @param {number} r1
 * @param {number} c1
 * @param {number} r2
 * @param {number} c2
 * @param {'t'|'r'|'b'|'l'|'innerH'|'innerV'|'outer'} side
 * @param {'thin'|'medium'|'hair'|'double'|null} kind
 */
export function edge(sheet, r1, c1, r2, c2, side, kind) {
  checkSheet(sheet);
  if (!EDGE_SIDES.includes(side)) throw new TypeError(`edge: unknown side ${describe(side)}`);
  if (kind !== null && !BORDER_KINDS.includes(kind)) throw new TypeError(`edge: unknown line ${describe(kind)}`);
  if (!checkRange(r1, c1, r2, c2)) return;
  if (side === 'innerH') {
    for (let r = r1; r < r2; r += 1) {
      for (let c = c1; c <= c2; c += 1) {
        setSide(sheet, r, c, 'b', kind, true);
        setSide(sheet, r + 1, c, 't', kind, true);
      }
    }
    return;
  }
  if (side === 'innerV') {
    for (let r = r1; r <= r2; r += 1) {
      for (let c = c1; c < c2; c += 1) {
        setSide(sheet, r, c, 'r', kind, true);
        setSide(sheet, r, c + 1, 'l', kind, true);
      }
    }
    return;
  }
  const all = side === 'outer';
  if (all || side === 't') {
    for (let c = c1; c <= c2; c += 1) {
      setSide(sheet, r1, c, 't', kind, true);
      setSide(sheet, r1 - 1, c, 'b', kind, false);
    }
  }
  if (all || side === 'b') {
    for (let c = c1; c <= c2; c += 1) {
      setSide(sheet, r2, c, 'b', kind, true);
      setSide(sheet, r2 + 1, c, 't', kind, false);
    }
  }
  if (all || side === 'l') {
    for (let r = r1; r <= r2; r += 1) {
      setSide(sheet, r, c1, 'l', kind, true);
      setSide(sheet, r, c1 - 1, 'r', kind, false);
    }
  }
  if (all || side === 'r') {
    for (let r = r1; r <= r2; r += 1) {
      setSide(sheet, r, c2, 'r', kind, true);
      setSide(sheet, r, c2 + 1, 'l', kind, false);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------------------------------------------

/**
 * Places a picture on the sheet. Its top-left corner sits dx, dy px inside cell r, c; w and h are its size in px.
 * key names the picture ('logo', 'seal'); the same key means the same picture. The bytes are kept, not copied.
 * @param {object} sheet
 * @param {{ key: string, mime: string, bytes: Uint8Array, r: number, c: number, dx?: number, dy?: number, w: number, h: number }} image
 * @returns {object} the stored record { key, mime, bytes, r, c, dx, dy, w, h }
 */
export function addImage(sheet, image) {
  checkSheet(sheet);
  if (!Array.isArray(sheet.images)) throw new TypeError('a SheetSpec is required (see newSheet)');
  if (!isObject(image)) throw new TypeError('addImage: a picture description is required');
  const { key, mime, bytes, r, c, dx = 0, dy = 0, w, h } = image;
  if (typeof key !== 'string' || key === '') throw new TypeError('addImage: key must be a name');
  if (typeof mime !== 'string' || mime === '') throw new TypeError('addImage: mime must be a media type');
  if (!(bytes instanceof Uint8Array)) throw new TypeError('addImage: bytes must be a Uint8Array');
  const isSize = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
  const isOffset = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  if (!isSize(w) || !isSize(h)) throw new TypeError('addImage: w and h must be positive px numbers');
  if (!isOffset(dx) || !isOffset(dy)) throw new TypeError('addImage: dx and dy must be px numbers, 0 or more');
  checkCell(r, c);
  const record = { key, mime, bytes, r, c, dx, dy, w, h };
  sheet.images.push(record);
  return record;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading helpers for the writer, the paper view and the formula check
// ---------------------------------------------------------------------------------------------------------------

/**
 * Calls fn(cell, r, c) for every cell of the sheet, row by row and with ascending columns. r and c are numbers
 * (the keys of row.cells are text, which is easy to trip over). Missing rows are skipped.
 * @param {object} sheet
 * @param {(cell: object, r: number, c: number) => void} fn
 */
export function forEachCell(sheet, fn) {
  const rows = sheet?.rows ?? [];
  for (let r = 0; r < rows.length; r += 1) {
    const cells = rows[r]?.cells;
    if (!cells) continue;
    for (const key of Object.keys(cells)) {
      if (cells[key]) fn(cells[key], r, Number(key));
    }
  }
}

/**
 * Height of a row in points: its own height, or EXCEL_DEFAULT_ROW_PT for a row the sheet does not have.
 * @param {object} sheet
 * @param {number} r
 * @returns {number}
 */
export function rowHeightPt(sheet, r) {
  const h = sheet?.rows?.[r]?.h;
  return typeof h === 'number' ? h : EXCEL_DEFAULT_ROW_PT;
}

/**
 * The smallest range that holds every cell and every merge of the sheet, or null for a sheet without any.
 * @param {object} sheet
 * @returns {{ r1: number, c1: number, r2: number, c2: number } | null}
 */
export function usedRange(sheet) {
  const box = { r1: Infinity, c1: Infinity, r2: -1, c2: -1 };
  const grow = (r1, c1, r2, c2) => {
    box.r1 = Math.min(box.r1, r1);
    box.c1 = Math.min(box.c1, c1);
    box.r2 = Math.max(box.r2, r2);
    box.c2 = Math.max(box.c2, c2);
  };
  forEachCell(sheet, (cell, r, c) => grow(r, c, r, c));
  for (const m of sheet?.merges ?? []) grow(m.r1, m.c1, m.r2, m.c2);
  return box.r2 < 0 ? null : box;
}
