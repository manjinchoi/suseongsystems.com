// Hand-built sheets for the pagination tests (paginate.test.js) and for the browser check of the paper view
// (tools/quote/e2e/paper.cjs loads this file in the browser too, so it uses nothing but the pure modules).
//
// The two sheets follow the layout of the standard form — a one-page cover and a detail sheet that runs over
// pages — but they are put together by hand here, cell by cell, so that the paper view can be checked before the
// real builder exists. Everything in them is invented: company, customer, items, prices and rates.
import {
  newWorkbook, newSheet, setRow, put, putFormula, merge, styleRange, edge, addImage, parseCellRef, cellRef,
  rangeRef, sheetRef,
} from '../../../quote/js/sheet/spec.js';
import { fitOneLine, lineCount, rowHeightFor } from '../../../quote/js/core/textfit.js';

// ---------------------------------------------------------------------------------------------------------------
// A tiny PNG encoder (RGBA, 8 bit, no compression), so that the pictures of the samples are made in code.
// ---------------------------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** zlib stream made of stored (uncompressed) blocks. */
function zlibStored(raw) {
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const out = new Uint8Array(2 + blocks * 5 + raw.length + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let at = 2;
  for (let i = 0; i < blocks; i += 1) {
    const part = raw.subarray(i * 65535, Math.min(raw.length, (i + 1) * 65535));
    out[at] = i === blocks - 1 ? 1 : 0;
    out[at + 1] = part.length & 0xFF;
    out[at + 2] = part.length >>> 8;
    out[at + 3] = ~part.length & 0xFF;
    out[at + 4] = (~part.length >>> 8) & 0xFF;
    out.set(part, at + 5);
    at += 5 + part.length;
  }
  new DataView(out.buffer).setUint32(at, adler32(raw));
  return out;
}

/**
 * A PNG picture drawn by a function.
 * @param {number} width in pixels
 * @param {number} height in pixels
 * @param {(x: number, y: number) => number[]} pixel colour of one pixel as [red, green, blue, alpha], each 0..255
 * @returns {Uint8Array} the bytes of the PNG file
 */
export function pngOf(width, height, pixel) {
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const line = y * (1 + width * 4);
    for (let x = 0; x < width; x += 1) raw.set(pixel(x, y), line + 1 + x * 4);
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8); // 8 bit, RGBA, deflate, no filter, not interlaced
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlibStored(raw)),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A plain blue bar with a pale stripe: stands in for a company logo (112 x 11 pixels). */
export function sampleLogoPng() {
  return pngOf(112, 11, (x, y) => (x < 11 || y >= 8 ? [0, 64, 153, 255] : [225, 233, 245, 255]));
}

/** A red ring on a clear ground: stands in for a company seal (40 x 40 pixels). */
export function sampleSealPng() {
  return pngOf(40, 40, (x, y) => {
    const d = Math.hypot(x - 19.5, y - 19.5);
    return d >= 14 && d <= 18 ? [200, 30, 30, 255] : [0, 0, 0, 0];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Small helpers: positions written the way they read in a spreadsheet
// ---------------------------------------------------------------------------------------------------------------

function at(ref) {
  const p = parseCellRef(ref);
  return [p.r, p.c];
}

/** 'B2:I2' -> [r1, c1, r2, c2] */
function box(range) {
  const [a, b] = range.split(':');
  return [...at(a), ...at(b ?? a)];
}

const set = (sheet, ref, value, style) => put(sheet, ...at(ref), value, style);
const join = (sheet, range) => merge(sheet, ...box(range));
const line = (sheet, range, side, kind) => edge(sheet, ...box(range), side, kind);
const paint = (sheet, range, style) => styleRange(sheet, ...box(range), style);

const ACCT = { k: 'acct' };
const INT = { k: 'int' };

/** 20000000 -> '20,000,000' */
const grouped = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// ---------------------------------------------------------------------------------------------------------------
// Cover-like sheet
// ---------------------------------------------------------------------------------------------------------------

const COVER_COLS = [22, 50, 140, 124, 38, 38, 104, 117, 76]; // A..I, px
const COMPANY = { name: '주식회사 예시기계', ceo: '홍길동', address: '가상시 예시구 시험로 1', tel: '000-0000-0000' };
const COVER_GROUPS = [
  { name: '설계', spec: 'M/D 기준', remark: '', amount: 4800000 },
  { name: '제작', spec: '컨베이어 L=18m', remark: '', amount: 12970000 },
];
const COVER_NOTES = [
  '▷ 인건비는 M/D(투입 인원 × 작업 일수) 기준이며 단가는 300,000원/일입니다.',
  '▷ 부가가치세 별도',
];
const COVER_PROJECT = '조립라인 컨베이어 이설 공사 (가상 2공장 B동 → 신축동, 시운전 포함)';
const MGMT_RATE = 3;
const PROFIT_RATE = 7;

/**
 * A sheet shaped like the cover of the standard form: nine columns (22/50/140/124/38/38/104/117/76 px), a header
 * block with merged lines, a table of groups with mark-up rows, a subtotal and a total line, and note rows.
 * It has merges with frames, fills, bold / underlined / coloured text, wrapped text with computed row heights,
 * formulas with cached values (the total 20,000,000 in H32, accounting format) and two pictures made in code
 * (keys 'logo' and 'seal'). Print: B2 to the last note row on one page, centred.
 * With the default data the addresses are those of the form (items from row 16, total in H32, notes from row 33).
 * @param {{ groups?: { name: string, spec: string, remark: string, amount: number }[], notes?: string[],
 *           project?: string }} [options] other invented data; amounts in won
 * @returns {object} SheetSpec
 */
export function coverLikeSheet(options = {}) {
  const { groups = COVER_GROUPS, notes = COVER_NOTES, project = COVER_PROJECT } = options;
  const s = newSheet('견적갑', COVER_COLS);
  [15, 45, 22.5, 14.25, 26.25, 21, 24, 21, 21, 21, 21, 19.5, 7.5, 15, 15].forEach((h, r) => setRow(s, r, h));

  // ---- header block (rows 2 to 12) ----
  set(s, 'B2', '見     積     書', { size: 36, bold: true, h: 'center' });
  join(s, 'B2:I2');
  set(s, 'G3', '초 안', { size: 14, bold: true, color: 'FF0000', h: 'right' });
  join(s, 'G3:I3');
  set(s, 'B4', '西   紀', { size: 11 });
  set(s, 'C4', 46359, { size: 11, h: 'left', fmt: { k: 'date' } });
  join(s, 'C4:D4');
  const customer = '테스트산업(주)  貴中';
  set(s, 'B5', customer, { size: fitOneLine(customer, 13, 346, { minPt: 9 }).sizePt, underline: true, h: 'left' });
  join(s, 'B5:E5');
  set(s, 'B6', '參    考 : 홍길동 책임 (생산기술팀)', { size: 11, h: 'left' });
  join(s, 'B6:E6');
  set(s, 'B7', '工事名 :', { size: 10, bold: true });
  let projectSize = 11;
  let projectLines = lineCount(project, projectSize, 334, true);
  while (projectLines > 2 && projectSize > 9) {
    projectSize -= 0.5;
    projectLines = lineCount(project, projectSize, 334, true);
  }
  set(s, 'C7', project, { size: projectSize, bold: true, h: 'left', wrap: true });
  join(s, 'C7:F7');
  setRow(s, 6, rowHeightFor(projectLines, projectSize, 24));
  const lines = [
    ['B8:F8', '納      期 : 발주 후 8주'],
    ['B9:F9', '引渡場所 : 귀사 공장'],
    ['B10:F10', '代金支拂方法 : 계약금 30%, 잔금 70%'],
    ['B11:F11', '見積有效期間 : 15일'],
  ];
  for (const [range, text] of lines) {
    set(s, range.split(':')[0], text, { size: fitOneLine(text, 11, 384).sizePt, h: 'left' });
    join(s, range);
  }
  set(s, 'H8', '대표이사', { size: 16, h: 'center' });
  set(s, 'I8', COMPANY.ceo, { size: 12, h: 'center' });
  set(s, 'G9', COMPANY.address, { size: fitOneLine(COMPANY.address, 11, 291).sizePt, h: 'right' });
  join(s, 'G9:I9');
  set(s, 'G10', `T E L : ${COMPANY.tel}`, { size: 11, h: 'right', fmt: { k: 'text' } });
  join(s, 'G10:I10');
  join(s, 'G11:I11');
  addImage(s, { key: 'logo', mime: 'image/png', bytes: sampleLogoPng(), r: 4, c: 5, dx: 4, dy: 12, w: 280, h: 27.5 });
  addImage(s, { key: 'seal', mime: 'image/png', bytes: sampleSealPng(), r: 5, c: 8, dx: 10, dy: 2, w: 56, h: 56 });

  // ---- table header (rows 14 and 15) ----
  const head = { size: 11, h: 'center', fill: '99CC00' };
  paint(s, 'B14:I15', head);
  set(s, 'B14', 'NO', head);
  join(s, 'B14:B15');
  const titles = [
    ['C', '品         目', 'ITEM'], ['D', '規         格', 'DESCRIPTION SIZE'], ['E', '數 量', "Q'TY"],
    ['G', '單   價', 'PRICE'], ['H', '金        額', 'AMOUNT'], ['I', '備     考', 'REMARK'],
  ];
  for (const [col, upper, lower] of titles) {
    set(s, `${col}14`, upper, head);
    set(s, `${col}15`, lower, head);
  }
  join(s, 'E14:F14');
  join(s, 'E15:F15');
  line(s, 'B14:I15', 'innerV', 'thin');
  line(s, 'B14:I14', 't', 'medium');
  line(s, 'B14:I15', 'l', 'medium');
  line(s, 'B14:I15', 'r', 'medium');
  line(s, 'B15:I15', 'b', 'thin');

  // ---- groups, mark-up rows, box rows ----
  const first = 15;
  const areaRows = Math.max(groups.length, 11);
  const rM = first + areaRows;
  const rP = rM + 1;
  const rS = rP + 3;
  const rT = rS + 1;
  const item = { size: 10 };
  for (let r = first; r <= rP + 2; r += 1) {
    setRow(s, r, 19.5);
    styleRange(s, r, 1, r, 8, item);
  }
  edge(s, first, 1, rP, 8, 'innerV', 'thin');
  groups.forEach((g, i) => {
    const r = first + i;
    const name = fitOneLine(g.name, 10, 134);
    const spec = fitOneLine(g.spec, 10, 118);
    put(s, r, 1, i + 1, { h: 'center' });
    put(s, r, 2, g.name, name.fits ? { size: name.sizePt, h: 'left' } : { size: 8, h: 'left', wrap: true });
    put(s, r, 3, g.spec, spec.fits ? { size: spec.sizePt, h: 'center' } : { size: 8, h: 'center', wrap: true });
    put(s, r, 4, '식', { h: 'center' });
    put(s, r, 5, 1, { h: 'center' });
    putFormula(s, r, 6, cellRef(r, 7), g.amount, { h: 'right', fmt: ACCT });
    putFormula(s, r, 7, `${sheetRef('내역서')}!F${6 + i * 5}*1000`, g.amount, { h: 'right', fmt: ACCT });
    put(s, r, 8, g.remark, { size: fitOneLine(g.remark, 10, 70, { minPt: 7 }).sizePt, h: 'center' });
    const rows = Math.max(
      name.fits ? 1 : lineCount(g.name, 8, 134),
      spec.fits ? 1 : lineCount(g.spec, 8, 118),
    );
    setRow(s, r, rowHeightFor(rows, 8, 19.5));
  });
  const direct = groups.reduce((sum, g) => sum + g.amount, 0);
  const mgmt = Math.round((direct * MGMT_RATE) / 100);
  const profit = Math.round((direct * PROFIT_RATE) / 100);
  const subtotal = direct + mgmt + profit;
  const total = Math.round(subtotal / 1000000) * 1000000;
  const base = rangeRef(first, 7, rM - 1, 7);
  [[rM, '관리비', MGMT_RATE, mgmt], [rP, '기업이윤', PROFIT_RATE, profit]].forEach(([r, label, rate, won], i) => {
    put(s, r, 1, groups.length + 1 + i, { h: 'center' });
    put(s, r, 2, label, { h: 'left' });
    put(s, r, 4, '%', { h: 'center' });
    put(s, r, 5, rate, { h: 'center' });
    putFormula(s, r, 7, `ROUND(ROUND(SUM(${base})*${cellRef(r, 5)}/100,5),0)`, won, { h: 'right', fmt: ACCT });
  });
  edge(s, rP + 1, 6, rP + 2, 8, 'innerV', 'thin');
  edge(s, first, 1, rP + 2, 8, 'l', 'medium');
  edge(s, first, 1, rP + 2, 8, 'r', 'medium');
  edge(s, rP, 1, rP, 8, 'b', 'medium');
  edge(s, rP + 2, 1, rP + 2, 8, 'b', 'medium');

  // ---- subtotal and total ----
  const sumRows = [
    [rS, 25.5, '소  계', 12, '00FFFF', `SUM(${rangeRef(first, 7, rS - 1, 7)})`, subtotal],
    [rT, 28.5, '合      計      金      額', 11, 'FF9900', `ROUND(${cellRef(rS, 7)},-6)`, total],
  ];
  for (const [r, h, label, size, fill, formula, won] of sumRows) {
    setRow(s, r, h);
    styleRange(s, r, 1, r, 8, { fill });
    put(s, r, 1, label, { size, bold: true, h: 'center' });
    merge(s, r, 1, r, 6);
    putFormula(s, r, 7, formula, won, { size: 11, bold: true, h: 'right', fmt: ACCT });
    edge(s, r, 1, r, 8, 'outer', 'medium');
    edge(s, r, 6, r, 8, 'innerV', 'thin');
  }
  putFormula(s, 11, 1, `"合計金額 : "&TEXT(${cellRef(rT, 7)},"#,##0")&"원정(VAT별도)"`,
    `合計金額 : ${grouped(total)}원정(VAT별도)`, { size: 12, bold: true, h: 'left' });
  join(s, 'B12:G12');
  putFormula(s, 11, 7, cellRef(rT, 7), total, { size: 11, bold: true, h: 'right', fmt: INT });
  join(s, 'H12:I12');
  line(s, 'B12:I12', 'b', 'double');

  // ---- notes ----
  const noteRows = Math.max(notes.length, 5);
  const note = { size: 11, bold: true, color: 'FF0000', h: 'left', wrap: true };
  for (let i = 0; i < noteRows; i += 1) {
    const r = rT + 1 + i;
    const text = notes[i] ?? null;
    setRow(s, r, 18 * (text ? lineCount(text, 11, 491, true) : 1));
    put(s, r, 1, i === 0 ? '特  記  事  項' : null, { size: 11, bold: true, h: 'center' });
    merge(s, r, 1, r, 2);
    put(s, r, 3, text, note);
    merge(s, r, 3, r, 8);
    edge(s, r, 1, r, 8, 'outer', 'medium');
    edge(s, r, 2, r, 3, 'innerV', 'thin');
  }

  s.print.area = { r1: 1, c1: 1, r2: rT + noteRows, c2: 8 };
  s.print.fitHeight = 1;
  s.print.margins = { l: 0.7, r: 0.7, t: 0.75, b: 0.75 };
  s.print.hCenter = true;
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Detail-like sheet
// ---------------------------------------------------------------------------------------------------------------

const DETAIL_COLS = [46, 262, 112, 62, 85, 140, 128]; // A..G, px
const GROUP_NAMES = ['설계', '제작'];
const UNITS = ['EA', 'SET', '식', '대', 'M'];
const SPECS = ['SS400 □100', '3.7kW 모터', 'L=18m', 'AL6061 t10', 'Ø50 × 1,200'];
const LONG_NAME = '시험 품목 A — 품명이 길어서 두 줄로 넘어가는 경우: 구동부 분해 · 세척 · 재조립 및 시운전 일식';
const LONG_REMARK = '가상 납품처 지급품 사용';
const NOTE_TEXT = '※ 설명 행: 위 품목은 기존 설비의 부품을 다시 쓰는 조건이며, 부족분은 별도 협의합니다.';

/** What one item line of the sample holds. Everything is invented; prices are in 천원. */
function sampleLine(g, i) {
  if (g === 0 && i === 0) {
    return { name: '기구 설계', spec: '2인 5일', qty: 10, unit: 'M/D', price: 300, remark: '' };
  }
  if (g === 0 && i === 1) {
    return { name: '가상 부품 B (소수 수량)', spec: 'SS400 □100', qty: 2.5, unit: 'SET', price: 400.5, remark: '' };
  }
  if (g === 1 && i === 0) {
    return { name: LONG_NAME, spec: '3.7kW 모터', qty: 3, unit: 'SET', price: 1150, remark: LONG_REMARK };
  }
  if (g === 1 && i === 1) return { note: NOTE_TEXT };
  const n = g * 7 + i * 5;
  return {
    name: `시험 품목 ${String.fromCharCode(65 + (g % 26))}-${String(i + 1).padStart(2, '0')}`,
    // now and then a bare number as the specification, kept in a text-format cell
    spec: (g + i) % 6 === 5 ? 1200 + n : SPECS[(g * 2 + i) % SPECS.length],
    qty: 1 + ((g + i) % 4),
    unit: UNITS[(g + i * 2) % UNITS.length],
    price: (12 + (n % 30)) * 10,
    remark: n % 9 === 0 ? '가상 비고' : '',
  };
}

const decimals = (n) => (Number.isInteger(n) ? 0 : String(n).split('.')[1].length);

/**
 * A sheet shaped like the detail sheet of the standard form: seven columns (46/262/112/62/85/140/128 px), a title
 * row and a header row that repeat on every printed page (rows 1 and 2), then nGroups groups — a header row with
 * a bold number in column A, rowsPerGroup lines and a subtotal row — and at the end a total row and a grand
 * total row. Among the lines are an M/D line, a line with a decimal quantity and price, a line whose name wraps,
 * and a text-only line across B:G. Amounts are formulas with cached values; quantities carry their unit in the
 * number format. Print: all columns on one page width, any number of pages, margins 0.394 inch, centred.
 * @param {number} [nGroups=2]
 * @param {number} [rowsPerGroup=3]
 * @returns {object} SheetSpec
 */
export function detailLikeSheet(nGroups = 2, rowsPerGroup = 3) {
  const s = newSheet('내역서', DETAIL_COLS);
  const last = DETAIL_COLS.length - 1;
  const frame = (r) => {
    edge(s, r, 0, r, last, 'innerV', 'hair');
    edge(s, r, 0, r, last, 'l', 'thin');
    edge(s, r, 0, r, last, 'r', 'thin');
  };
  const rule = (r, top, bottom) => {
    edge(s, r, 0, r, last, 't', top);
    edge(s, r, 0, r, last, 'b', bottom);
  };

  setRow(s, 0, 30);
  put(s, 0, 0, '내   역   서 (초안)', { size: 14, bold: true, underline: true, h: 'center' });
  merge(s, 0, 0, 0, last);
  setRow(s, 1, 24.75);
  ['NO', '품      명', '사양', '수량', '단 가 (천 원)', '금   액 (천  원)', '비  고'].forEach((text, c) => {
    put(s, 1, c, text, { size: 11, bold: true, h: 'center', fill: 'CCFFCC' });
  });
  frame(1);
  rule(1, 'thin', 'thin');

  let r = 2;
  const subtotalRows = [];
  for (let g = 0; g < nGroups; g += 1) {
    // group header: the bold number in column A is what marks it
    const title = `${g + 1}. ${GROUP_NAMES[g] ?? `가상 공정 ${String.fromCharCode(65 + (g % 26))}`}`;
    setRow(s, r, 21);
    styleRange(s, r, 0, r, last, { size: 10 });
    put(s, r, 0, g + 1, { bold: true, h: 'center' });
    put(s, r, 1, title, { bold: true, h: 'left' });
    frame(r);
    rule(r, 'thin', 'hair');
    r += 1;

    const firstLine = r;
    let subtotal = 0;
    let no = 0;
    for (let i = 0; i < rowsPerGroup; i += 1) {
      const row = sampleLine(g, i);
      styleRange(s, r, 0, r, last, { size: 10 });
      if (row.note) {
        setRow(s, r, rowHeightFor(lineCount(row.note, 10, 823), 10, 18));
        put(s, r, 1, row.note, { h: 'left', wrap: true });
        merge(s, r, 1, r, last);
        edge(s, r, 0, r, 0, 'r', 'hair');
        edge(s, r, 0, r, last, 'l', 'thin');
        edge(s, r, 0, r, last, 'r', 'thin');
      } else {
        no += 1;
        const amount = Math.round(row.qty * row.price);
        const exact = Number.isInteger(row.qty * row.price);
        const spec = fitOneLine(row.spec, 10, 106, { minPt: 7 });
        const remark = fitOneLine(row.remark, 10, 122, { minPt: 7 });
        const textLines = Math.max(
          lineCount(row.name, 10, 256),
          spec.fits ? 1 : lineCount(row.spec, 7, 106),
          remark.fits ? 1 : lineCount(row.remark, 7, 122),
        );
        setRow(s, r, rowHeightFor(textLines, 10, 18));
        put(s, r, 0, no, { h: 'right', fmt: { k: 'paren' } });
        put(s, r, 1, row.name, { h: 'left', wrap: true });
        put(s, r, 2, row.spec, typeof row.spec === 'number'
          ? { h: 'center', fmt: { k: 'text' } }
          : { size: spec.sizePt, h: 'center', wrap: !spec.fits });
        put(s, r, 3, row.qty, { h: 'center', fmt: { k: 'unit', unit: row.unit, d: decimals(row.qty) } });
        put(s, r, 4, row.price, { h: 'right', fmt: decimals(row.price) ? { k: 'num', d: decimals(row.price) } : INT });
        const product = `${cellRef(r, 4)}*${cellRef(r, 3)}`;
        putFormula(s, r, 5, exact ? product : `ROUND(ROUND(${product},6),0)`, amount, { h: 'right', fmt: INT });
        put(s, r, 6, row.remark, { size: remark.sizePt, h: 'center', wrap: !remark.fits });
        subtotal += amount;
        frame(r);
      }
      rule(r, 'hair', 'hair');
      r += 1;
    }

    setRow(s, r, 21);
    styleRange(s, r, 0, r, last, { size: 10 });
    put(s, r, 1, `${g + 1}. 소계`, { h: 'left' });
    putFormula(s, r, 5, `SUM(${rangeRef(firstLine, 5, r - 1, 5)})`, subtotal, { h: 'right', fmt: INT, fill: 'FFFF00' });
    frame(r);
    rule(r, 'hair', 'thin');
    subtotalRows.push({ r, subtotal });
    r += 1;
  }

  const sum = subtotalRows.reduce((n, x) => n + x.subtotal, 0);
  setRow(s, r, 22.5);
  put(s, r, 1, '총 소  계', { size: 12, h: 'left' });
  putFormula(s, r, 5, subtotalRows.map((x) => cellRef(x.r, 5)).join('+') || '0', sum,
    { size: 10, h: 'right', fmt: INT, fill: 'FFFF00' });
  frame(r);
  rule(r, 'thin', 'thin');
  r += 1;
  setRow(s, r, 22.5);
  put(s, r, 1, 'GRAND TOTAL', { size: 10, h: 'left' });
  putFormula(s, r, 5, `${cellRef(r - 1, 5)}*1000`, sum * 1000,
    { size: 12, bold: true, h: 'right', fmt: INT, fill: 'FFCC00' });
  frame(r);
  rule(r, 'thin', 'thin');

  s.print.area = { r1: 0, c1: 0, r2: r, c2: last };
  s.print.titleRows = [0, 1];
  s.print.fitHeight = 0;
  s.print.margins = { l: 0.394, r: 0.394, t: 0.394, b: 0.394 };
  s.print.hCenter = true;
  s.view.freezeRows = 2;
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Style probe sheet
// ---------------------------------------------------------------------------------------------------------------

/** Texts of the probe sheet that a check looks for by name. */
export const PROBE = {
  hiddenRow: '숨은 행의 글',
  hiddenCol: '숨은 열의 글',
  shrunk: '줄임 맞춤으로 한 칸에 들어가야 하는 긴 글',
  clippedLine: '줄바꿈 없이 칸보다 훨씬 긴 글이라서 잘립니다',
  clippedBlock: '여러 줄로 넘어가서 칸 높이를 넘는 글입니다. 높이가 모자라서 아래가 잘립니다.',
  twoLines: '첫째 줄\n둘째 줄',
  spaces: '  앞뒤  공백  ',
  markup: '<b>&"\'</b>',
  formulaLike: '=1+1',
};

/**
 * A small sheet with one cell for every look the paper view has to draw, at round positions and sizes so that a
 * check can measure them: horizontal and vertical alignment, every number format, font size / bold / underline /
 * colour / fill, every border kind, a line stored on only one of the two cells that share it, a merged range with
 * a frame, shrink-to-fit, a number and texts that do not fit their cell, line breaks, a hidden row (row 14) and a
 * hidden column (F). Columns A to G are 90/90/90/90/120/0/60 px wide, so the table is 540 px and is drawn at
 * scale 1. Print: no area (the used range A1:G15 is printed), margins 0.5 inch, not centred.
 * @returns {object} SheetSpec
 */
export function styleProbeSheet() {
  const s = newSheet('시험', [90, 90, 90, 90, 120, 0, 60]);
  [20, 40, 20, 20, 36, 20, 20, 20, 20, 20, 20, 20, 45, 0, 20].forEach((h, r) => setRow(s, r, h));

  // row 1: horizontal alignment — text left and numbers right unless the style says otherwise
  set(s, 'A1', '왼쪽');
  set(s, 'B1', 1234.5);
  set(s, 'C1', '오른쪽', { h: 'right' });
  set(s, 'D1', 42, { h: 'center' });
  set(s, 'E1', '가운데', { h: 'center' });
  set(s, 'F1', PROBE.hiddenCol);
  set(s, 'G1', 7, { h: 'left' });

  // row 2: vertical alignment — centred unless the style says otherwise
  set(s, 'A2', '위', { v: 'top' });
  set(s, 'B2', '아래', { v: 'bottom' });
  set(s, 'C2', '가운데');

  // rows 3 and 4: number formats
  set(s, 'A3', 1234567, { fmt: INT });
  set(s, 'B3', 1234.5, { fmt: { k: 'num', d: 2 } });
  set(s, 'C3', 0, { fmt: ACCT });
  set(s, 'D3', -1500, { fmt: ACCT });
  set(s, 'E3', 46359, { fmt: { k: 'date' } });
  set(s, 'G3', 3, { fmt: { k: 'paren' } });
  set(s, 'A4', 2.5, { fmt: { k: 'unit', unit: 'SET', d: 1 } });
  set(s, 'B4', '00123', { fmt: { k: 'text' } });
  set(s, 'C4', 0.1 + 0.2);
  set(s, 'D4', 1500, { fmt: ACCT, h: 'center' });
  set(s, 'E4', '문자', { fmt: ACCT });

  // row 5: font and fill
  set(s, 'A5', '큰 글자', { size: 20, bold: true, underline: true, color: 'FF0000', fill: '00FFFF' });
  set(s, 'B5', null, { fill: 'FFFF00' });

  // row 6: the four kinds of line, all round a cell
  [['A6', 'thin'], ['C6', 'medium'], ['E6', 'double'], ['G6', 'hair']].forEach(([ref, kind]) => {
    set(s, ref, kind, { h: 'center', border: { t: kind, r: kind, b: kind, l: kind } });
  });

  // rows 7 and 8: a line kept by only one of the two cells that share it
  set(s, 'A7', '아래 선', { border: { b: 'thin' } });
  set(s, 'B8', '위 선', { border: { t: 'thin' } });
  set(s, 'C7', '오른쪽 선', { border: { r: 'medium' } });
  set(s, 'E7', '왼쪽 선', { border: { l: 'hair' } });

  // rows 9 and 10: merged ranges; the frame of A9:C10 lies on the cells along its edge
  paint(s, 'A9:C10', { fill: 'CCFFCC' });
  set(s, 'A9', '병합', { h: 'center' });
  join(s, 'A9:C10');
  line(s, 'A9:C10', 'outer', 'medium');
  set(s, 'E9', 12, { v: 'bottom' });
  join(s, 'E9:E10');

  // row 11: what does not fit
  set(s, 'A11', PROBE.shrunk, { shrink: true });
  set(s, 'B11', 123456789012, { fmt: INT });
  set(s, 'C11', 1234, { fmt: INT });
  set(s, 'D11', PROBE.clippedLine);
  set(s, 'E11', 123456789012345, { fmt: INT, shrink: true });

  // rows 12 and 13: wrapped text and line breaks
  set(s, 'A12', PROBE.clippedBlock, { wrap: true });
  set(s, 'A13', PROBE.twoLines, { wrap: true });
  set(s, 'B13', 'A\nB');
  set(s, 'C13', PROBE.spaces);
  set(s, 'D13', PROBE.markup);
  set(s, 'E13', PROBE.formulaLike);

  // row 14 is hidden (height 0); row 15: characters that cannot be shown
  set(s, 'A14', PROBE.hiddenRow);
  set(s, 'A15', 'a\u0001b\tc');

  s.print.margins = { l: 0.5, r: 0.5, t: 0.5, b: 0.5 };
  s.print.hCenter = false;
  return s;
}

/**
 * A workbook that holds the given sheets.
 * @param {...object} sheets SheetSpec objects
 * @returns {object} WorkbookSpec
 */
export function workbookOf(...sheets) {
  const wb = newWorkbook({ title: '견적서', company: COMPANY.name, created: '2026-12-03T00:30:00.000Z' });
  wb.sheets.push(...sheets);
  return wb;
}
