// Builds the shared price list 품목단가표.xlsx: the sheet 품목단가표 with one line per catalogue row (prices and
// costs in 천원, the way people read them in Excel) and a short sheet 안내 that says what the program does with the
// file. xlsx/catalog-io.js reads the same file back.
//
// The workbook holds values only: no formulas, and every text is written as text (a 품명 that starts with '=' stays
// a text in Excel as well). The table prints on landscape pages, one page wide.
import { newWorkbook, newSheet, setRow, put } from './spec.js';
import { MAX_WON } from '../core/num.js';
import { LABELS } from '../core/labels.js';

export const CATALOG_SHEET = '품목단가표';
export const GUIDE_SHEET = '안내';
export const CATALOG_HEADERS = Object.freeze([
  '분류', '품명', '사양', '단위', '단가(천원)', '원가(천원)', '근거 등급', '출처', '기준일', '비고',
]);
/** The five lines of the sheet 안내. */
export const CATALOG_GUIDE = Object.freeze([
  '이 파일은 견적 프로그램이 품목을 불러올 때 쓰는 품목 단가표입니다. 단가·원가는 천원 단위입니다.',
  '프로그램은 "단가표에 등록"을 누를 때만 행을 추가하거나 기존 행의 단가·원가·근거·출처·기준일·비고를 고칩니다.',
  '표 밖의 내용, 다른 시트, 수식, 그림이 있으면 프로그램은 이 파일에 등록하지 않습니다. 글꼴·색 같은 꾸밈은 남지 않습니다. 머리글이 있는 열은 남습니다.',
  '행을 고치거나 지우는 일은 엑셀에서 하세요. 근거 등급은 확인·추정·가정, 기준일은 2026-12-03처럼 적습니다.',
  '프로그램이 저장하기 직전의 파일은 같은 폴더에 품목단가표_이전.xlsx로 남겨 둡니다.',
]);

const COLS = Object.freeze([90, 220, 180, 60, 90, 90, 70, 200, 90, 200]);
const EXTRA_COL_PX = 120;
const GUIDE_COL_PX = 1000;
const HEAD_FILL = 'E1E9F5';
const HEAD_PT = 21;
const ROW_PT = 16.5;
const MARGIN_IN = 0.4;

const TEXT = Object.freeze({ k: 'text' });
const INT = Object.freeze({ k: 'int' });
const GENERAL = Object.freeze({ k: 'general' });
const THIN = Object.freeze({ t: 'thin', r: 'thin', b: 'thin', l: 'thin' });
const HEAD_STYLE = Object.freeze({ bold: true, fill: HEAD_FILL, h: 'center', v: 'center', border: THIN, fmt: TEXT });

// The standard columns: the field of a catalogue row each one shows, how, and its alignment.
const FIELDS = Object.freeze([
  { key: 'category', kind: 'text' },
  { key: 'name', kind: 'text' },
  { key: 'spec', kind: 'text' },
  { key: 'unit', kind: 'text', h: 'center' },
  { key: 'price', kind: 'thousand' },
  { key: 'cost', kind: 'thousand' },
  { key: 'basis', kind: 'basis', h: 'center' },
  { key: 'source', kind: 'text' },
  { key: 'date', kind: 'text', h: 'center' },
  { key: 'remark', kind: 'text' },
]);

/** A cell style of the table body: thin frame, centred vertically, the given format and alignment. */
function bodyStyle(fmt, h) {
  return h ? { v: 'center', h, border: THIN, fmt } : { v: 'center', border: THIN, fmt };
}

/** A stored text field as the cell shows it: text as it is, a finite number as its digits, anything else ''. */
function textOf(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/** Decimals 천원 needs to show a whole-won amount exactly: 1,150,000 -> 0, 1,150,500 -> 1, 1,234,567 -> 3. */
function thousandDecimals(won) {
  const rest = Math.abs(won) % 1000;
  if (rest === 0) return 0;
  if (rest % 100 === 0) return 1;
  return rest % 10 === 0 ? 2 : 3;
}

/** Value and format of a price or cost in 천원; null when the amount is not whole won within the program's range. */
function thousandCell(won) {
  if (!Number.isSafeInteger(won) || Math.abs(won) > MAX_WON) return null;
  const d = thousandDecimals(won);
  return { value: won / 1000, fmt: d === 0 ? INT : { k: 'num', d } };
}

/** The extra headers to write: texts (numbers as digits), trimmed, without empty ones and without repeats. */
function cleanHeaders(extraHeaders) {
  const seen = new Set();
  const out = [];
  for (const header of Array.isArray(extraHeaders) ? extraHeaders : []) {
    const text = textOf(header).trim();
    if (text === '' || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

/** Writes one standard field of a row into its cell. */
function putField(sheet, r, c, field, row) {
  const value = row[field.key];
  if (field.kind === 'thousand') {
    const cell = thousandCell(value);
    put(sheet, r, c, cell ? cell.value : null, bodyStyle(cell ? cell.fmt : INT));
    return;
  }
  const text = field.kind === 'basis' ? (LABELS.basis[value] ?? '') : textOf(value);
  put(sheet, r, c, text, bodyStyle(TEXT, field.h));
}

/** Writes the value of an extra column: text as text, a finite number as a number, anything else an empty cell. */
function putExtra(sheet, r, c, value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    put(sheet, r, c, value, bodyStyle(GENERAL));
    return;
  }
  put(sheet, r, c, typeof value === 'string' ? value : null, bodyStyle(TEXT));
}

/** The sheet 품목단가표. */
function tableSheet(rows, headers) {
  const columns = CATALOG_HEADERS.length + headers.length;
  const sheet = newSheet(CATALOG_SHEET, [...COLS, ...headers.map(() => EXTRA_COL_PX)]);
  setRow(sheet, 0, HEAD_PT);
  [...CATALOG_HEADERS, ...headers].forEach((text, c) => put(sheet, 0, c, text, HEAD_STYLE));
  rows.forEach((row, index) => {
    const r = index + 1;
    setRow(sheet, r, ROW_PT);
    FIELDS.forEach((field, c) => putField(sheet, r, c, field, row));
    const extra = row.extra !== null && typeof row.extra === 'object' ? row.extra : {};
    headers.forEach((header, i) => putExtra(sheet, r, CATALOG_HEADERS.length + i,
      Object.hasOwn(extra, header) ? extra[header] : null));
  });
  sheet.print.area = { r1: 0, c1: 0, r2: rows.length, c2: columns - 1 };
  sheet.print.titleRows = [0, 0];
  sheet.print.fitWidth = 1;
  sheet.print.fitHeight = 0;
  sheet.print.margins = { l: MARGIN_IN, r: MARGIN_IN, t: MARGIN_IN, b: MARGIN_IN };
  sheet.print.hCenter = true;
  sheet.print.landscape = true;
  sheet.view.gridLines = true;
  sheet.view.freezeRows = 1;
  return sheet;
}

/** The sheet 안내. */
function guideSheet() {
  const sheet = newSheet(GUIDE_SHEET, [GUIDE_COL_PX]);
  CATALOG_GUIDE.forEach((line, r) => {
    setRow(sheet, r, ROW_PT);
    put(sheet, r, 0, line, { v: 'center', fmt: TEXT });
  });
  sheet.print.area = { r1: 0, c1: 0, r2: CATALOG_GUIDE.length - 1, c2: 0 };
  sheet.print.margins = { l: MARGIN_IN, r: MARGIN_IN, t: MARGIN_IN, b: MARGIN_IN };
  sheet.print.hCenter = false;
  sheet.view.gridLines = false;
  return sheet;
}

/**
 * The workbook of the price list.
 * Sheet 품목단가표: the header row (CATALOG_HEADERS, then the extra headers of the file the rows were read from,
 * in their order; bold, filled, frozen and repeated on every printed page) and one line per row in the given order;
 * printed landscape, one page wide.
 * 단가/원가 are written in 천원 with as many decimals as the whole-won amount needs; an empty or unusable amount
 * leaves the cell empty. 근거 등급 shows 확인/추정/가정 (empty for none), 기준일 the stored text.
 * Sheet 안내: CATALOG_GUIDE, one line per row.
 * @param {object[]} rows CatalogRow[]
 * @param {{ extraHeaders?: string[], now?: string|Date }} [options] now = the creation time of the file
 * @returns {object} WorkbookSpec
 */
export function buildCatalogWorkbook(rows, { extraHeaders = [], now } = {}) {
  const list = (Array.isArray(rows) ? rows : []).filter((row) => row !== null && typeof row === 'object');
  const workbook = newWorkbook({ title: CATALOG_SHEET, company: '', created: now ?? new Date() });
  workbook.sheets.push(tableSheet(list, cleanHeaders(extraHeaders)), guideSheet());
  return workbook;
}
