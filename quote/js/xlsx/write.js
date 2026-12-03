// Writes a WorkbookSpec (see sheet/spec.js) as an .xlsx file: a zip of small XML parts, put together here by hand.
//
// The parts, the order of their elements and the way attributes are written follow what XlsxWriter produces,
// because Excel opens such files without asking to repair them. Only what the documents need is written: there is
// no theme part (so every colour is a plain rgb value), no tables, no comments.
//
// The module runs unchanged in the browser and in Node, reads the spec without changing it, and gives the same
// bytes for the same spec every time.
import { zipSync, strToU8 } from '../vendor/fflate.js';
import { fmtCode } from '../sheet/fmt.js';
import {
  BASE_FONT, BASE_SIZE_PT, EXCEL_DEFAULT_ROW_PT, MAX_CELL_TEXT, cellRef, rangeRef, rowHeightPt, sheetRef,
} from '../sheet/spec.js';

/** The program name written into the document properties of every workbook (docProps/app.xml, <Application>). */
export const XLSX_APPLICATION = '수성시스템스 견적 프로그램';
/** Media type of an .xlsx file. */
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const MAX_ROWS = 1048576;
const MAX_COLS = 16384;
const MAX_SHEET_NAME = 31;
// Longest formula Excel accepts, in characters.
const MAX_FORMULA = 8192;
// Widest column (in characters) and tallest row (in points) Excel can hold.
const MAX_COL_WIDTH = 255;
const MAX_ROW_PT = 409.5;
// 맑은 고딕 11: a digit is 8 px wide, so a column of n px is n / 8 characters wide, and a column the sheet does not
// list is shown 72 px wide.
const PX_PER_CHAR = 8;
const DEFAULT_COL_PX = 72;
// 96 px per inch: one point is 4/3 px. Drawings are measured in EMU, 9525 to the px.
const PX_PER_PT = 4 / 3;
const EMU_PER_PX = 9525;
// Number formats that have a fixed id in every file; all others get ids from 164 on.
const BUILTIN_FORMAT_IDS = new Map([['General', 0], ['#,##0', 3], ['@', 49]]);
const FIRST_CUSTOM_FORMAT_ID = 164;
const BORDER_KINDS = new Set(['thin', 'medium', 'hair', 'double']);
const H_ALIGNS = new Set(['left', 'center', 'right']);
const V_ALIGNS = new Set(['top', 'center', 'bottom']);
const DEFAULT_MARGINS = Object.freeze({ l: 0.7, r: 0.7, t: 0.75, b: 0.75 });
const HEADER_FOOTER_MARGIN = 0.3;
const PNG_SIGNATURE = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const NS_DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006';
const NS_PROPS = 'http://schemas.openxmlformats.org/officeDocument/2006';
const TYPE_OFFICE = 'application/vnd.openxmlformats-officedocument';

// ---------------------------------------------------------------------------------------------------------------
// Text and numbers
// ---------------------------------------------------------------------------------------------------------------

// What XML 1.0 cannot carry: the control characters below U+0020 other than tab and line feed (a carriage return
// has become a line feed before this is used), U+FFFE, U+FFFF, and one half of a surrogate pair. With the u flag
// the surrogate range matches only a half that has lost its partner.
const UNUSABLE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu;
const XML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\t': '&#9;', '\n': '&#10;' };
// A text with white space at either end or a line break in it keeps them only when the file says so.
const NEEDS_PRESERVE = /^\s|\s$|\n/;
const COLUMN_KEY = /^(?:0|[1-9]\d{0,4})$/;

/** Every refusal of the writer: a plain Error whose message can be shown to the user as it is. */
function fail(message) {
  throw new Error(`엑셀 파일을 만들 수 없습니다. ${message}`);
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isIndex = (n, limit) => Number.isInteger(n) && n >= 0 && n < limit;
const isAmount = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/** Text as a file can hold it: line ends are line feeds, characters XML cannot carry are gone. */
function cleanText(value) {
  return String(value).replace(/\r\n?/g, '\n').replace(UNUSABLE_CHARS, '');
}

/** The first MAX_CELL_TEXT characters of a text; a surrogate pair at the cut is dropped whole, not halved. */
function cutText(text) {
  if (text.length <= MAX_CELL_TEXT) return text;
  const last = text.charCodeAt(MAX_CELL_TEXT - 1);
  return text.slice(0, last >= 0xD800 && last <= 0xDBFF ? MAX_CELL_TEXT - 1 : MAX_CELL_TEXT);
}

const escText = (text) => text.replace(/[&<>]/g, (ch) => XML_ESCAPES[ch]);
const escAttr = (text) => text.replace(/[&<>"\t\n]/g, (ch) => XML_ESCAPES[ch]);

/**
 * Text of a cell (a shared string, or the cached text of a formula). Excel reads _xHHHH_ in such text as the
 * character with that code; a text that really contains such a run keeps it by having its underscore written as
 * _x005F_.
 */
function escCellText(text) {
  return escText(text.replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_'));
}

/** A number with all the digits it needs to read back exactly. JavaScript writes 1e+21; Excel writes 1E+21. */
function numberText(n) {
  const text = String(n);
  return text.includes('e') ? text.toUpperCase() : text;
}

/** A size (width, height, margin) with at most `decimals` decimals. */
function rounded(n, decimals) {
  const scale = 10 ** decimals;
  return Math.round(n * scale) / scale;
}

// ---------------------------------------------------------------------------------------------------------------
// Styles: xl/styles.xml
// ---------------------------------------------------------------------------------------------------------------

/** One list of the style sheet (fonts, fills, …): equal entries share a number, numbered as they are first used. */
function createList() {
  const ids = new Map();
  const items = [];
  return {
    items,
    idOf(key, make) {
      let id = ids.get(key);
      if (id === undefined) {
        id = items.length;
        ids.set(key, id);
        items.push(make());
      }
      return id;
    },
  };
}

/** 'RRGGBB' (a leading # is accepted) in upper case, or '' when the value is not a colour. */
function rgbOf(value) {
  const found = typeof value === 'string' ? /^#?([0-9A-Fa-f]{6})$/.exec(value) : null;
  return found === null ? '' : found[1].toUpperCase();
}

/** The Excel code of a style's number format. A format the sheet model does not know is shown as General. */
function formatCodeOf(fmt) {
  try {
    return cleanText(fmtCode(fmt)) || 'General';
  } catch {
    return 'General';
  }
}

const listXml = (name, items) => `<${name} count="${items.length}">${items.join('')}</${name}>`;

/**
 * Collects the looks of all cells. idOf(style) is the number a cell writes into its s attribute; xml() is the
 * finished part. Values a style must not have (a colour that is not six hex digits, an unknown line or alignment)
 * are treated as missing, so that nothing unreadable reaches the file.
 */
function createStyles(spec) {
  const fontName = cleanText(typeof spec.font === 'string' ? spec.font : '').slice(0, 31) || BASE_FONT;
  const isFontSize = (n) => typeof n === 'number' && n >= 1 && n <= 409;
  const baseSize = isFontSize(spec.baseSizePt) ? spec.baseSizePt : BASE_SIZE_PT;
  const fonts = createList();
  const fills = createList();
  const borders = createList();
  const formats = createList();
  const cellFormats = createList();

  // Without a theme part a font has no scheme and its colour is an rgb value; no <color> means automatic (black).
  const fontId = (bold, underline, size, color) => fonts.idOf(`${bold}|${underline}|${size}|${color}`, () => (
    `<font>${bold ? '<b/>' : ''}${underline ? '<u/>' : ''}<sz val="${size}"/>`
    + `${color === '' ? '' : `<color rgb="FF${color}"/>`}<name val="${escAttr(fontName)}"/>`
    + '<family val="2"/><charset val="129"/></font>'));
  const fillId = (color) => (color === '' ? 0 : fills.idOf(color, () => (
    `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`)));
  const sideXml = (name, kind) => (kind === '' ? `<${name}/>` : `<${name} style="${kind}"><color auto="1"/></${name}>`);
  const borderId = (l, r, t, b) => borders.idOf(`${l}|${r}|${t}|${b}`, () => (
    `<border>${sideXml('left', l)}${sideXml('right', r)}${sideXml('top', t)}${sideXml('bottom', b)}<diagonal/></border>`));
  const formatId = (code) => BUILTIN_FORMAT_IDS.get(code) ?? FIRST_CUSTOM_FORMAT_ID + formats.idOf(code, () => code);

  // What every file starts with: the base font, the two fills Excel reserves, the empty border, and the plain
  // format 0 that cells without a style use.
  fontId(false, false, rounded(baseSize, 2), '');
  fills.idOf('none', () => '<fill><patternFill patternType="none"/></fill>');
  fills.idOf('gray125', () => '<fill><patternFill patternType="gray125"/></fill>');
  borderId('', '', '', '');
  cellFormats.idOf('plain', () => '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>');

  return {
    idOf(style) {
      if (!isObject(style)) return 0;
      const side = (kind) => (BORDER_KINDS.has(kind) ? kind : '');
      const lines = isObject(style.border) ? style.border : {};
      const size = rounded(isFontSize(style.size) ? style.size : baseSize, 2);
      const font = fontId(style.bold === true, style.underline === true, size, rgbOf(style.color));
      const fill = fillId(rgbOf(style.fill));
      const border = borderId(side(lines.l), side(lines.r), side(lines.t), side(lines.b));
      const format = formatId(formatCodeOf(style.fmt));
      const h = H_ALIGNS.has(style.h) ? style.h : '';
      // A style that does not say where its text sits vertically means the middle; Excel alone would mean the bottom.
      const v = V_ALIGNS.has(style.v) ? style.v : 'center';
      const wrap = style.wrap === true;
      const shrink = style.shrink === true;
      return cellFormats.idOf(`${format}|${font}|${fill}|${border}|${h}|${v}|${wrap}|${shrink}`, () => (
        `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"`
        + `${format === 0 ? '' : ' applyNumberFormat="1"'}${font === 0 ? '' : ' applyFont="1"'}`
        + `${fill === 0 ? '' : ' applyFill="1"'}${border === 0 ? '' : ' applyBorder="1"'} applyAlignment="1">`
        + `<alignment${h === '' ? '' : ` horizontal="${h}"`} vertical="${v}"`
        + `${wrap ? ' wrapText="1"' : ''}${shrink ? ' shrinkToFit="1"' : ''}/></xf>`));
    },
    xml() {
      const numFmts = formats.items.map((code, i) => (
        `<numFmt numFmtId="${FIRST_CUSTOM_FORMAT_ID + i}" formatCode="${escAttr(code)}"/>`));
      return `${DECL}<styleSheet xmlns="${NS_MAIN}">`
        + `${numFmts.length === 0 ? '' : listXml('numFmts', numFmts)}`
        + `${listXml('fonts', fonts.items)}${listXml('fills', fills.items)}${listXml('borders', borders.items)}`
        + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        + `${listXml('cellXfs', cellFormats.items)}`
        + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
        + '<dxfs count="0"/>'
        + '<tableStyles count="0" defaultTableStyle="TableStyleMedium9" defaultPivotStyle="PivotStyleLight16"/>'
        + '</styleSheet>';
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Shared strings: xl/sharedStrings.xml
// ---------------------------------------------------------------------------------------------------------------

/** Collects the texts of all cells: idOf(text) is what a cell writes as its value, xml() is the finished part. */
function createStrings() {
  const ids = new Map();
  const items = [];
  let uses = 0;
  return {
    idOf(text) {
      uses += 1;
      let id = ids.get(text);
      if (id === undefined) {
        id = items.length;
        ids.set(text, id);
        items.push(text);
      }
      return id;
    },
    xml() {
      const head = `${DECL}<sst xmlns="${NS_MAIN}" count="${uses}" uniqueCount="${items.length}"`;
      if (items.length === 0) return `${head}/>`;
      const entries = items.map((text) => (
        `<si><t${NEEDS_PRESERVE.test(text) ? ' xml:space="preserve"' : ''}>${escCellText(text)}</t></si>`));
      return `${head}>${entries.join('')}</sst>`;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Worksheets: xl/worksheets/sheet{n}.xml
// ---------------------------------------------------------------------------------------------------------------

/** Makes `box` large enough to hold the range. */
function grow(box, r1, c1, r2, c2) {
  box.r1 = Math.min(box.r1, r1);
  box.c1 = Math.min(box.c1, c1);
  box.r2 = Math.max(box.r2, r2);
  box.c2 = Math.max(box.c2, c2);
}

/**
 * One <c> element, or '' for a cell that has nothing to write (no value, no formula, no style).
 * A text is always a text cell, whatever it starts with: only `f` makes a formula.
 */
function cellXml(cell, ref, sheetName, book) {
  const styleId = book.styles.idOf(cell.s);
  const head = `<c r="${ref}"${styleId === 0 ? '' : ` s="${styleId}"`}`;
  let formula = '';
  if (typeof cell.f === 'string') {
    formula = cleanText(cell.f.startsWith('=') ? cell.f.slice(1) : cell.f);
    if (formula.length > MAX_FORMULA) {
      fail(`"${sheetName}" 시트 ${ref} 셀의 수식이 너무 깁니다. (최대 8,192자)`);
    }
  }
  const f = formula === '' ? '' : `<f>${escText(formula)}</f>`;
  const { v } = cell;
  if (typeof v === 'number' && Number.isFinite(v)) return `${head}>${f}<v>${numberText(v)}</v></c>`;
  if (typeof v === 'string') {
    const text = cutText(cleanText(v));
    // The result of a formula is kept in the cell itself, also when it is an empty text.
    if (f !== '') return `${head} t="str">${f}<v>${escCellText(text)}</v></c>`;
    if (text !== '') return `${head} t="s"><v>${book.strings.idOf(text)}</v></c>`;
  }
  if (f !== '') return `${head}>${f}</c>`;
  return styleId === 0 ? '' : `${head}/>`;
}

/**
 * <sheetData>: every row of the spec with its height, also a row without cells; rows the spec does not have are
 * not written. `box` grows over the cells that are written.
 */
function sheetDataXml(sheet, book, box) {
  const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
  if (rows.length > MAX_ROWS) fail(`"${sheet.name}" 시트의 행이 너무 많습니다. (최대 1,048,576행)`);
  const out = [];
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r];
    if (!isObject(row)) continue;
    let head = `<row r="${r + 1}"`;
    if (isAmount(row.h)) {
      const height = rounded(Math.min(row.h, MAX_ROW_PT), 2);
      head += ` ht="${height}"${height === 0 ? ' hidden="1"' : ''} customHeight="1"`;
    }
    const cells = [];
    // The keys of row.cells are column numbers as text; JavaScript lists such keys in ascending order.
    for (const key of isObject(row.cells) ? Object.keys(row.cells) : []) {
      const cell = row.cells[key];
      if (!isObject(cell)) continue;
      const c = Number(key);
      if (!COLUMN_KEY.test(key) || c >= MAX_COLS) {
        fail(`"${sheet.name}" 시트 ${r + 1}행에 위치를 알 수 없는 셀이 있습니다. (${key})`);
      }
      const xml = cellXml(cell, cellRef(r, c), sheet.name, book);
      if (xml === '') continue;
      cells.push(xml);
      grow(box, r, c, r, c);
    }
    out.push(cells.length === 0 ? `${head}/>` : `${head}>${cells.join('')}</row>`);
  }
  return out.length === 0 ? '<sheetData/>' : `<sheetData>${out.join('')}</sheetData>`;
}

/**
 * <mergeCells>, or '' for a sheet without merges. A merge of one cell is left out (Excel has no such thing).
 * A merge outside the sheet, given bottom-up, or overlapping another one would make Excel call the file damaged.
 */
function mergesXml(sheet, box) {
  const merges = [];
  for (const m of Array.isArray(sheet.merges) ? sheet.merges : []) {
    const ok = isObject(m) && isIndex(m.r1, MAX_ROWS) && isIndex(m.c1, MAX_COLS) && isIndex(m.r2, MAX_ROWS)
      && isIndex(m.c2, MAX_COLS) && m.r1 <= m.r2 && m.c1 <= m.c2;
    if (!ok) fail(`"${sheet.name}" 시트에 범위가 잘못된 셀 병합이 있습니다.`);
    if (m.r1 !== m.r2 || m.c1 !== m.c2) merges.push(m);
  }
  // Top to bottom, remembering the merges that still reach the row being looked at.
  let open = [];
  for (const m of [...merges].sort((a, b) => a.r1 - b.r1)) {
    open = open.filter((other) => other.r2 >= m.r1);
    if (open.some((other) => other.c1 <= m.c2 && m.c1 <= other.c2)) {
      fail(`"${sheet.name}" 시트에 서로 겹치는 셀 병합이 있습니다. (${rangeRef(m.r1, m.c1, m.r2, m.c2)})`);
    }
    open.push(m);
  }
  if (merges.length === 0) return '';
  for (const m of merges) grow(box, m.r1, m.c1, m.r2, m.c2);
  const refs = merges.map((m) => `<mergeCell ref="${rangeRef(m.r1, m.c1, m.r2, m.c2)}"/>`);
  return `<mergeCells count="${merges.length}">${refs.join('')}</mergeCells>`;
}

/** <cols>: one <col> for every column the sheet gives a width, or '' when it gives none. */
function colsXml(sheet) {
  const widths = Array.isArray(sheet.cols) ? sheet.cols : [];
  if (widths.length > MAX_COLS) fail(`"${sheet.name}" 시트의 열이 너무 많습니다. (최대 16,384열)`);
  const cols = [];
  widths.forEach((px, c) => {
    if (!isAmount(px)) return;
    const width = rounded(Math.min(px / PX_PER_CHAR, MAX_COL_WIDTH), 4);
    cols.push(`<col min="${c + 1}" max="${c + 1}" width="${width}"${width === 0 ? ' hidden="1"' : ''} customWidth="1"/>`);
  });
  return cols.length === 0 ? '' : `<cols>${cols.join('')}</cols>`;
}

/** The one <sheetView>: grid lines, the selected tab (the first sheet), and the title rows that stay in place. */
function sheetViewXml(view, isFirst) {
  const head = `<sheetView${view.gridLines === true ? '' : ' showGridLines="0"'}${isFirst ? ' tabSelected="1"' : ''}`
    + ' workbookViewId="0"';
  const frozen = view.freezeRows;
  if (!isIndex(frozen, MAX_ROWS) || frozen === 0) return `${head}/>`;
  return `${head}><pane ySplit="${frozen}" topLeftCell="A${frozen + 1}" activePane="bottomLeft" state="frozen"/>`
    + '<selection pane="bottomLeft"/></sheetView>';
}

/**
 * One worksheet part. Every sheet is printed on A4, upright unless its spec sets print.landscape = true, scaled to
 * the page count its spec asks for.
 */
function sheetXml(sheet, index, book) {
  const box = { r1: Infinity, c1: Infinity, r2: -1, c2: -1 };
  const data = sheetDataXml(sheet, book, box);
  const merges = mergesXml(sheet, box);
  let dimension = 'A1';
  if (box.r2 >= 0) {
    const single = box.r1 === box.r2 && box.c1 === box.c2;
    dimension = single ? cellRef(box.r1, box.c1) : rangeRef(box.r1, box.c1, box.r2, box.c2);
  }
  const print = isObject(sheet.print) ? sheet.print : {};
  const margins = isObject(print.margins) ? print.margins : {};
  const margin = (side) => rounded(isAmount(margins[side]) ? margins[side] : DEFAULT_MARGINS[side], 4);
  const pages = (n, fallback) => (isIndex(n, 32768) ? n : fallback);
  const hasPictures = Array.isArray(sheet.images) && sheet.images.length > 0;
  return `${DECL}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">`
    + '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
    + `<dimension ref="${dimension}"/>`
    + `<sheetViews>${sheetViewXml(isObject(sheet.view) ? sheet.view : {}, index === 0)}</sheetViews>`
    + `<sheetFormatPr defaultRowHeight="${EXCEL_DEFAULT_ROW_PT}"/>`
    + `${colsXml(sheet)}${data}${merges}`
    + `${print.hCenter ? '<printOptions horizontalCentered="1"/>' : ''}`
    + `<pageMargins left="${margin('l')}" right="${margin('r')}" top="${margin('t')}" bottom="${margin('b')}"`
    + ` header="${HEADER_FOOTER_MARGIN}" footer="${HEADER_FOOTER_MARGIN}"/>`
    + `<pageSetup paperSize="9" orientation="${print.landscape === true ? 'landscape' : 'portrait'}"`
    + ` fitToWidth="${pages(print.fitWidth, 1)}"`
    + ` fitToHeight="${pages(print.fitHeight, 0)}"/>`
    + `${hasPictures ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
}

/**
 * The names Excel keeps for the print area and the title rows of each sheet, areas first:
 * [{ name: 'Print_Area'|'Print_Titles', sheet (0-based), owner (sheet name as written in a formula), ref }].
 * An area or a pair of title rows that is not a range inside the sheet is left out.
 */
function printNames(sheets) {
  const areas = [];
  const titles = [];
  sheets.forEach((sheet, index) => {
    const print = isObject(sheet.print) ? sheet.print : {};
    const owner = sheetRef(sheet.name);
    const a = print.area;
    if (isObject(a) && isIndex(a.r1, MAX_ROWS) && isIndex(a.c1, MAX_COLS) && isIndex(a.r2, MAX_ROWS)
      && isIndex(a.c2, MAX_COLS) && a.r1 <= a.r2 && a.c1 <= a.c2) {
      const ref = `${owner}!${rangeRef(a.r1, a.c1, a.r2, a.c2, { abs: true })}`;
      areas.push({ name: 'Print_Area', sheet: index, owner, ref });
    }
    const t = print.titleRows;
    if (Array.isArray(t) && t.length === 2 && isIndex(t[0], MAX_ROWS) && isIndex(t[1], MAX_ROWS) && t[0] <= t[1]) {
      titles.push({ name: 'Print_Titles', sheet: index, owner, ref: `${owner}!$${t[0] + 1}:$${t[1] + 1}` });
    }
  });
  return [...areas, ...titles];
}

// ---------------------------------------------------------------------------------------------------------------
// Pictures: xl/drawings/drawing{n}.xml and xl/media/image{k}.{png|jpeg}
// ---------------------------------------------------------------------------------------------------------------

/** 'png' or 'jpeg': what the bytes are — or, when they do not say, what the spec calls them. '' for neither. */
function pictureKind(image) {
  const { bytes } = image;
  if (PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) return 'png';
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'jpeg';
  const mime = String(image.mime ?? '').trim().toLowerCase();
  if (mime === 'image/png') return 'png';
  return mime === 'image/jpeg' || mime === 'image/jpg' ? 'jpeg' : '';
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Where the top-left corner of a picture lies: the cell it is really in (an offset larger than its cell moves on
 * to the next column or row), the offset inside that cell, and the distance from the corner of the sheet. All px.
 */
function pictureCorner(sheet, image) {
  const colPx = (c) => (Array.isArray(sheet.cols) && isAmount(sheet.cols[c]) ? sheet.cols[c] : DEFAULT_COL_PX);
  const rowPx = (r) => {
    const points = rowHeightPt(sheet, r);
    return (isAmount(points) ? Math.min(points, MAX_ROW_PT) : EXCEL_DEFAULT_ROW_PT) * PX_PER_PT;
  };
  let { r, c } = image;
  let dx = image.dx ?? 0;
  let dy = image.dy ?? 0;
  for (let width = colPx(c); c < MAX_COLS - 1 && dx >= width; width = colPx(c)) {
    dx -= width;
    c += 1;
  }
  for (let height = rowPx(r); r < MAX_ROWS - 1 && dy >= height; height = rowPx(r)) {
    dy -= height;
    r += 1;
  }
  let x = dx;
  for (let i = 0; i < c; i += 1) x += colPx(i);
  let y = dy;
  for (let i = 0; i < r; i += 1) y += rowPx(i);
  return { r, c, dx, dy, x, y };
}

/**
 * The drawing part of one sheet, or null for a sheet without pictures: { xml, targets } where targets lists the
 * media files the drawing shows, in the order of its relationship ids. `media` collects the picture files of the
 * whole workbook; pictures with the same bytes share one file.
 */
function drawingOf(sheet, media) {
  const images = Array.isArray(sheet.images) ? sheet.images : [];
  if (images.length === 0) return null;
  const emu = (px) => Math.round(px * EMU_PER_PX);
  const targets = [];
  const anchors = images.map((image, i) => {
    const usable = isObject(image) && image.bytes instanceof Uint8Array && image.bytes.length > 0
      && isIndex(image.r, MAX_ROWS) && isIndex(image.c, MAX_COLS) && isAmount(image.dx ?? 0) && isAmount(image.dy ?? 0)
      && isAmount(image.w) && isAmount(image.h) && emu(image.w) > 0 && emu(image.h) > 0;
    const kind = usable ? pictureKind(image) : '';
    if (kind === '') fail(`"${sheet.name}" 시트의 그림을 넣을 수 없습니다. (PNG·JPEG 그림과 위치·크기가 필요합니다)`);
    let file = media.find((item) => item.kind === kind && sameBytes(item.bytes, image.bytes));
    if (file === undefined) {
      file = { name: `image${media.length + 1}.${kind}`, kind, bytes: image.bytes };
      media.push(file);
    }
    if (!targets.includes(file.name)) targets.push(file.name);
    const at = pictureCorner(sheet, image);
    const size = `cx="${emu(image.w)}" cy="${emu(image.h)}"`;
    return '<xdr:oneCellAnchor>'
      + `<xdr:from><xdr:col>${at.c}</xdr:col><xdr:colOff>${emu(at.dx)}</xdr:colOff>`
      + `<xdr:row>${at.r}</xdr:row><xdr:rowOff>${emu(at.dy)}</xdr:rowOff></xdr:from><xdr:ext ${size}/>`
      + `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${i + 2}" name="Picture ${i + 1}"/>`
      + '<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>'
      + `<xdr:blipFill><a:blip xmlns:r="${NS_REL}" r:embed="rId${targets.indexOf(file.name) + 1}"/>`
      + '<a:stretch><a:fillRect/></a:stretch></xdr:blipFill>'
      + `<xdr:spPr><a:xfrm><a:off x="${emu(at.x)}" y="${emu(at.y)}"/><a:ext ${size}/></a:xfrm>`
      + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>';
  });
  const xml = `${DECL}<xdr:wsDr xmlns:xdr="${NS_DRAWING}/spreadsheetDrawing" xmlns:a="${NS_DRAWING}/main">`
    + `${anchors.join('')}</xdr:wsDr>`;
  return { xml, targets };
}

// ---------------------------------------------------------------------------------------------------------------
// The parts around the sheets
// ---------------------------------------------------------------------------------------------------------------

/** A relationships part: items are [type, target], numbered rId1, rId2, … in that order. */
function relsXml(items) {
  const list = items.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${type}" Target="${target}"/>`);
  return `${DECL}<Relationships xmlns="${NS_PACKAGE}/relationships">${list.join('')}</Relationships>`;
}

/** [Content_Types].xml: `drawingNumbers` are the numbers of the sheets that have a drawing. */
function contentTypesXml(sheetCount, drawingNumbers) {
  const override = (part, type) => `<Override PartName="/${part}" ContentType="${type}"/>`;
  const sheets = Array.from({ length: sheetCount }, (unused, i) => (
    override(`xl/worksheets/sheet${i + 1}.xml`, `${TYPE_OFFICE}.spreadsheetml.worksheet+xml`)));
  const drawings = drawingNumbers.map((n) => override(`xl/drawings/drawing${n}.xml`, `${TYPE_OFFICE}.drawing+xml`));
  return `${DECL}<Types xmlns="${NS_PACKAGE}/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Default Extension="png" ContentType="image/png"/>'
    + '<Default Extension="jpeg" ContentType="image/jpeg"/>'
    + override('docProps/app.xml', `${TYPE_OFFICE}.extended-properties+xml`)
    + override('docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml')
    + override('xl/styles.xml', `${TYPE_OFFICE}.spreadsheetml.styles+xml`)
    + override('xl/workbook.xml', `${TYPE_OFFICE}.spreadsheetml.sheet.main+xml`)
    + `${sheets.join('')}${drawings.join('')}`
    + override('xl/sharedStrings.xml', `${TYPE_OFFICE}.spreadsheetml.sharedStrings+xml`)
    + '</Types>';
}

/** xl/workbook.xml. fullCalcOnLoad makes Excel work every formula out again when it opens the file. */
function workbookXml(sheets, names) {
  const tabs = sheets.map((sheet, i) => `<sheet name="${escAttr(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`);
  const defined = names.map(({ name, sheet, ref }) => (
    `<definedName name="_xlnm.${name}" localSheetId="${sheet}">${escText(ref)}</definedName>`));
  return `${DECL}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><workbookPr/>`
    + '<bookViews><workbookView xWindow="240" yWindow="15" windowWidth="16095" windowHeight="9660"/></bookViews>'
    + `<sheets>${tabs.join('')}</sheets>`
    + `${defined.length === 0 ? '' : `<definedNames>${defined.join('')}</definedNames>`}`
    + '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>';
}

/** docProps/core.xml: title, the company as the author, and the creation time (also given as the last change). */
function corePropsXml(title, company, stamp) {
  const author = company === '' ? ''
    : `<dc:creator>${escText(company)}</dc:creator><cp:lastModifiedBy>${escText(company)}</cp:lastModifiedBy>`;
  const dates = stamp === '' ? ''
    : `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created>`
      + `<dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified>`;
  return `${DECL}<cp:coreProperties xmlns:cp="${NS_PACKAGE}/metadata/core-properties"`
    + ' xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/"'
    + ' xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + `${title === '' ? '' : `<dc:title>${escText(title)}</dc:title>`}${author}${dates}</cp:coreProperties>`;
}

/** docProps/app.xml: the program that made the file, and the list of its sheets and named ranges. */
function appPropsXml(sheets, names, company) {
  const variant = (label, count) => (
    `<vt:variant><vt:lpstr>${label}</vt:lpstr></vt:variant><vt:variant><vt:i4>${count}</vt:i4></vt:variant>`);
  const titles = [...sheets.map((sheet) => sheet.name), ...names.map(({ name, owner }) => `${owner}!${name}`)];
  return `${DECL}<Properties xmlns="${NS_PROPS}/extended-properties" xmlns:vt="${NS_PROPS}/docPropsVTypes">`
    + `<Application>${escText(XLSX_APPLICATION)}</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop>`
    + `<HeadingPairs><vt:vector size="${names.length === 0 ? 2 : 4}" baseType="variant">`
    + `${variant('Worksheets', sheets.length)}${names.length === 0 ? '' : variant('Named Ranges', names.length)}`
    + '</vt:vector></HeadingPairs>'
    + `<TitlesOfParts><vt:vector size="${titles.length}" baseType="lpstr">`
    + `${titles.map((title) => `<vt:lpstr>${escText(title)}</vt:lpstr>`).join('')}</vt:vector></TitlesOfParts>`
    + `${company === '' ? '' : `<Company>${escText(company)}</Company>`}`
    + '<LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged>'
    + '</Properties>';
}

/** Refuses sheet names Excel does not accept, and two sheets with one name (Excel does not tell A from a). */
function checkSheetNames(sheets) {
  const seen = new Set();
  for (const sheet of sheets) {
    const name = isObject(sheet) ? sheet.name : undefined;
    const usable = typeof name === 'string' && name.length >= 1 && name.length <= MAX_SHEET_NAME
      && !/[[\]:*?\/\\\u0000-\u001F]/.test(name) && !name.startsWith("'") && !name.endsWith("'")
      && cleanText(name) === name;
    if (!usable) {
      fail(`시트 이름을 엑셀에서 쓸 수 없습니다: ${JSON.stringify(name) ?? '없음'} (1~31자, [ ] : * ? / \\ 제외)`);
    }
    const key = name.toLowerCase();
    if (seen.has(key)) fail(`시트 이름이 겹칩니다: ${JSON.stringify(name)}`);
    seen.add(key);
  }
}

/**
 * props.created as a moment in time (ms), or null when it is not a date of the years 1980 to 2099 — the years a
 * zip file can be stamped with.
 */
function createdTime(created) {
  const ms = created instanceof Date ? created.getTime() : Date.parse(String(created ?? ''));
  if (!Number.isFinite(ms)) return null;
  const year = new Date(ms).getUTCFullYear();
  return year >= 1980 && year <= 2099 ? ms : null;
}

/**
 * The time every zip entry is stamped with. The zip library writes the local clock time of the Date it is given,
 * so it gets a Date whose local clock shows the UTC clock time of `ms`: the bytes then do not depend on the time
 * zone of the machine. Without a usable time it is the first moment a zip can name.
 */
function zipStamp(ms) {
  const first = new Date(1980, 0, 1);
  if (ms === null) return first;
  const at = new Date(ms);
  const stamp = new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(),
    at.getUTCHours(), at.getUTCMinutes(), at.getUTCSeconds());
  const year = stamp.getFullYear();
  return year >= 1980 && year <= 2099 ? stamp : first;
}

/**
 * Writes a workbook as an .xlsx file that Excel opens as it is.
 *
 * What is written: every sheet with its column widths (px / 8), row heights, cells (numbers, texts, formulas with
 * the result the spec carries, styles), merges, pictures (PNG and JPEG; equal pictures are stored once), print
 * set-up (A4 upright, fitted to the page counts of the spec, margins, print area, title rows) and view (grid lines,
 * frozen title rows), plus the document properties (title, company, creation time, XLSX_APPLICATION as the program).
 *
 * - Texts are cleaned, never refused: control characters and broken surrogate pairs are removed, line ends become
 *   line feeds, a text longer than 32,767 characters is cut. A text is always written as text, whatever it starts
 *   with; only a cell's `f` is a formula.
 * - A cell without a style is written in Excel's plain format. A cell with a style is centred vertically unless
 *   its style says otherwise. Style values that are not usable (a colour that is not RRGGBB, an unknown line,
 *   alignment or number format) are treated as missing.
 * - The workbook asks Excel to calculate every formula again on opening, so the cached results only serve programs
 *   that do not calculate.
 * - The spec is not changed, and the same spec gives the same bytes: nothing depends on the clock (the zip entries
 *   carry the UTC clock time of props.created) or on the order of object keys.
 *
 * @param {object} workbookSpec a WorkbookSpec (see sheet/spec.js)
 * @returns {Uint8Array} the bytes of the .xlsx file
 * @throws {Error} with a Korean message that can be shown as it is, when the spec would give a file Excel calls
 *   damaged: no sheets; a sheet name that is empty, longer than 31 characters, contains one of [ ] : * ? / \ or a
 *   control character, or starts or ends with an apostrophe; two sheets with the same name (compared without
 *   regard to case); more rows or columns than a sheet has; a cell whose column key is not a column number; a
 *   merge that is outside the sheet, upside down or overlaps another merge; a formula longer than 8,192 characters;
 *   a picture without bytes, position or size, or one that is neither PNG nor JPEG.
 */
export function writeXlsx(workbookSpec) {
  const spec = workbookSpec;
  if (!isObject(spec) || !Array.isArray(spec.sheets) || spec.sheets.length === 0) fail('시트가 없습니다.');
  const { sheets } = spec;
  checkSheetNames(sheets);

  // The sheets come first: they fill the lists of styles, texts and picture files that the other parts print.
  const book = { styles: createStyles(spec), strings: createStrings() };
  const sheetParts = sheets.map((sheet, index) => sheetXml(sheet, index, book));
  const media = [];
  const drawings = sheets.map((sheet) => drawingOf(sheet, media));
  const drawingNumbers = drawings.flatMap((drawing, index) => (drawing === null ? [] : [index + 1]));
  const names = printNames(sheets);
  const props = isObject(spec.props) ? spec.props : {};
  const title = cleanText(props.title ?? '');
  const company = cleanText(props.company ?? '');
  const created = createdTime(props.created);
  const stamp = created === null ? '' : `${new Date(created).toISOString().slice(0, 19)}Z`;

  // The entries of the zip, in the order they are written. All names are plain ASCII; the content types come first.
  const files = {};
  const add = (name, xml) => {
    files[name] = strToU8(xml);
  };
  add('[Content_Types].xml', contentTypesXml(sheets.length, drawingNumbers));
  add('_rels/.rels', relsXml([
    [`${NS_REL}/officeDocument`, 'xl/workbook.xml'],
    [`${NS_PACKAGE}/relationships/metadata/core-properties`, 'docProps/core.xml'],
    [`${NS_REL}/extended-properties`, 'docProps/app.xml'],
  ]));
  add('xl/workbook.xml', workbookXml(sheets, names));
  add('xl/_rels/workbook.xml.rels', relsXml([
    ...sheets.map((sheet, index) => [`${NS_REL}/worksheet`, `worksheets/sheet${index + 1}.xml`]),
    [`${NS_REL}/styles`, 'styles.xml'],
    [`${NS_REL}/sharedStrings`, 'sharedStrings.xml'],
  ]));
  sheetParts.forEach((xml, index) => add(`xl/worksheets/sheet${index + 1}.xml`, xml));
  add('xl/styles.xml', book.styles.xml());
  add('xl/sharedStrings.xml', book.strings.xml());
  for (const n of drawingNumbers) {
    add(`xl/worksheets/_rels/sheet${n}.xml.rels`, relsXml([[`${NS_REL}/drawing`, `../drawings/drawing${n}.xml`]]));
  }
  for (const n of drawingNumbers) add(`xl/drawings/drawing${n}.xml`, drawings[n - 1].xml);
  for (const n of drawingNumbers) {
    const targets = drawings[n - 1].targets.map((name) => [`${NS_REL}/image`, `../media/${name}`]);
    add(`xl/drawings/_rels/drawing${n}.xml.rels`, relsXml(targets));
  }
  for (const file of media) files[`xl/media/${file.name}`] = file.bytes;
  add('docProps/core.xml', corePropsXml(title, company, stamp));
  add('docProps/app.xml', appPropsXml(sheets, names, company));
  return zipSync(files, { level: 6, mtime: zipStamp(created) });
}
