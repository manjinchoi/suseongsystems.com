import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BASE_FONT, BASE_SIZE_PT, DEFAULT_ROW_PT, EXCEL_DEFAULT_ROW_PT, MAX_ROW_PT, MAX_CELL_TEXT,
  colName, cellRef, rangeRef, sheetRef, parseCellRef,
  newWorkbook, newSheet, setRow, put, putFormula, merge, styleRange, edge, getCell, cellAt, addImage,
  mergeStyle, forEachCell, rowHeightPt, usedRange,
} from '../../../quote/js/sheet/spec.js';
import { fmtCode, fmtText } from '../../../quote/js/sheet/fmt.js';

const border = (sheet, r, c) => getCell(sheet, r, c)?.s?.border;

// ---------------------------------------------------------------------------------------------------------------
// The four tests of the plan (Task 1, Step 1), unchanged.
// ---------------------------------------------------------------------------------------------------------------

test('refs', () => {
  assert.equal(cellRef(0, 0), 'A1');
  assert.equal(cellRef(31, 7), 'H32');
  assert.equal(colName(27), 'AB');
  assert.equal(rangeRef(15, 7, 25, 7), 'H16:H26');
  assert.equal(sheetRef('내역서'), "'내역서'");
});

test('put / merge / edge', () => {
  const s = newSheet('t', [50, 60]);
  setRow(s, 0, 15);
  put(s, 0, 0, 'x', { bold: true });
  putFormula(s, 0, 1, 'A1&"y"', 'xy');
  merge(s, 0, 0, 1, 1);
  edge(s, 0, 0, 1, 1, 'outer', 'medium');
  assert.equal(getCell(s, 0, 0).v, 'x');
  assert.equal(getCell(s, 0, 1).f, 'A1&"y"');
  assert.equal(getCell(s, 0, 1).v, 'xy');
  assert.equal(getCell(s, 1, 1).s.border.b, 'medium');
  assert.equal(getCell(s, 1, 1).s.border.r, 'medium');
  assert.equal(getCell(s, 0, 0).s.border.t, 'medium');
  assert.deepEqual(s.merges, [{ r1: 0, c1: 0, r2: 1, c2: 1 }]);
});

test('styleRange patches without dropping existing keys', () => {
  const s = newSheet('t', [50]);
  put(s, 0, 0, 1, { bold: true });
  styleRange(s, 0, 0, 0, 0, { fill: 'FFFF00' });
  assert.deepEqual(getCell(s, 0, 0).s, { bold: true, fill: 'FFFF00' });
});

test('fmt codes and texts', () => {
  assert.equal(fmtCode({ k: 'unit', unit: 'M/D', d: 0 }), '#,##0"M/D"');
  assert.equal(fmtText({ k: 'unit', unit: 'M/D', d: 0 }, 10), '10M/D');
  assert.equal(fmtText({ k: 'unit', unit: 'SET', d: 1 }, 2.5), '2.5SET');
  assert.equal(fmtText({ k: 'acct' }, 0), '-');
  assert.equal(fmtText({ k: 'acct' }, -1500), '-1,500');
  assert.equal(fmtText({ k: 'int' }, 1234567), '1,234,567');
  assert.equal(fmtText({ k: 'num', d: 1 }, 400.5), '400.5');
  assert.equal(fmtText({ k: 'paren' }, 3), '3)');
  assert.equal(fmtText({ k: 'date' }, 46359), '2026년 12월 3일');
  assert.equal(fmtCode({ k: 'date' }), 'yyyy"년" m"월" d"일"');
  assert.equal(fmtCode({ k: 'unit', unit: 'a"b', d: 0 }), '#,##0"ab"');
});

// ---------------------------------------------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------------------------------------------

test('colName covers every Excel column and refuses anything else', () => {
  const expected = { 0: 'A', 25: 'Z', 26: 'AA', 51: 'AZ', 52: 'BA', 701: 'ZZ', 702: 'AAA', 16383: 'XFD' };
  for (const [c, name] of Object.entries(expected)) assert.equal(colName(Number(c)), name);
  assert.throws(() => colName(-1), RangeError);
  assert.throws(() => colName(16384), RangeError);
  assert.throws(() => colName(1.5), TypeError);
  assert.throws(() => colName('7'), TypeError);
  assert.throws(() => colName(NaN), TypeError);
  assert.throws(() => colName(undefined), TypeError);
});

test('cellRef / rangeRef: relative by default, absolute on request, never reordered', () => {
  assert.equal(cellRef(1048575, 16383), 'XFD1048576');
  assert.equal(cellRef(0, 0, { abs: true }), '$A$1');
  assert.equal(cellRef(31, 7, { abs: false }), 'H32');
  assert.equal(rangeRef(1, 1, 36, 8, { abs: true }), '$B$2:$I$37');
  assert.equal(rangeRef(3, 5, 3, 5), 'F4:F4');
  assert.equal(rangeRef(0, 0, 1, 1), 'A1:B2');
  assert.equal(rangeRef(25, 7, 15, 7), 'H26:H16');
  assert.throws(() => cellRef(-1, 0), RangeError);
  assert.throws(() => cellRef(1048576, 0), RangeError);
  assert.throws(() => cellRef(0, '3'), TypeError);
  assert.throws(() => rangeRef(0, 0, 0.5, 0), TypeError);
});

test('sheetRef always quotes and doubles apostrophes', () => {
  assert.equal(sheetRef('견적갑'), "'견적갑'");
  assert.equal(sheetRef('단가 근거표'), "'단가 근거표'");
  assert.equal(sheetRef("a'b"), "'a''b'");
  assert.equal(`${sheetRef('내역서')}!${cellRef(5, 5)}*1000`, "'내역서'!F6*1000");
});

test('parseCellRef reads A1 references with $ signs and lower case', () => {
  assert.deepEqual(parseCellRef('H32'), { r: 31, c: 7 });
  assert.deepEqual(parseCellRef('A1'), { r: 0, c: 0 });
  assert.deepEqual(parseCellRef('$h$32'), { r: 31, c: 7 });
  assert.deepEqual(parseCellRef('$H32'), { r: 31, c: 7 });
  assert.deepEqual(parseCellRef('h$32'), { r: 31, c: 7 });
  assert.deepEqual(parseCellRef('ab10'), { r: 9, c: 27 });
  assert.deepEqual(parseCellRef('XFD1048576'), { r: 1048575, c: 16383 });
  for (const r of [0, 1, 9, 99, 1048575]) {
    for (const c of [0, 25, 26, 701, 702, 16383]) {
      assert.deepEqual(parseCellRef(cellRef(r, c)), { r, c });
      assert.deepEqual(parseCellRef(cellRef(r, c, { abs: true })), { r, c });
    }
  }
});

test('parseCellRef gives null for anything that is not one cell', () => {
  const bad = [
    '', ' ', 'A', '1', 'A0', 'A01', '1A', 'A1:B2', 'A1 ', ' A1', 'A-1', 'A1.5', 'XFE1', 'AAAA1', 'A1048577', 'A$$1', '$$A1',
    'A1$', "'내역서'!A1", 'Sheet1!A1', '가1', 'A１', 'R1C1X', null, undefined, 32, {}, ['A1'],
  ];
  for (const text of bad) assert.equal(parseCellRef(text), null, `parseCellRef(${JSON.stringify(text)})`);
});

// ---------------------------------------------------------------------------------------------------------------
// Workbook and sheet
// ---------------------------------------------------------------------------------------------------------------

test('newWorkbook', () => {
  assert.equal(BASE_FONT, '맑은 고딕');
  assert.equal(BASE_SIZE_PT, 11);
  assert.deepEqual(
    newWorkbook({ title: '견적서', company: '주식회사 예시기계', created: '2026-12-03T09:00:00.000Z' }),
    {
      props: { title: '견적서', company: '주식회사 예시기계', created: '2026-12-03T09:00:00.000Z' },
      font: '맑은 고딕',
      baseSizePt: 11,
      sheets: [],
    },
  );
  assert.deepEqual(newWorkbook().props, { title: '', company: '', created: '' });
  assert.deepEqual(newWorkbook({}).props, { title: '', company: '', created: '' });
  assert.equal(newWorkbook({ created: new Date(Date.UTC(2026, 11, 3, 9)) }).props.created, '2026-12-03T09:00:00.000Z');
  assert.equal(newWorkbook({ created: new Date(NaN) }).props.created, '');
  const a = newWorkbook({});
  const b = newWorkbook({});
  a.sheets.push(newSheet('t', []));
  assert.equal(b.sheets.length, 0);
});

test('newSheet returns the documented empty sheet and copies the column list', () => {
  const cols = [50, 60];
  const s = newSheet('t', cols);
  assert.deepEqual(s, {
    name: 't',
    cols: [50, 60],
    rows: [],
    merges: [],
    images: [],
    print: {
      area: null, titleRows: null, fitWidth: 1, fitHeight: 0, margins: { l: 0.7, r: 0.7, t: 0.75, b: 0.75 }, hCenter: true,
    },
    view: { gridLines: false, freezeRows: 0 },
  });
  cols.push(70);
  assert.deepEqual(s.cols, [50, 60]);
  const other = newSheet('u', []);
  other.print.margins.l = 1;
  other.view.freezeRows = 2;
  assert.equal(s.print.margins.l, 0.7);
  assert.equal(s.view.freezeRows, 0);
});

test('newSheet refuses names and column lists Excel cannot hold', () => {
  for (const name of ['견적갑', '내역서', '단가 근거표', '외주 견적 필요', 'a'.repeat(31), "it's"]) {
    assert.equal(newSheet(name, []).name, name);
  }
  for (const name of ['', 'a'.repeat(32), 'a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a[b', 'a]b', "'a", "a'", 5, null, undefined]) {
    assert.throws(() => newSheet(name, []), TypeError, `name ${JSON.stringify(name)}`);
  }
  assert.deepEqual(newSheet('t').cols, []);
  assert.throws(() => newSheet('t', '50,60'), TypeError);
  assert.throws(() => newSheet('t', [50, -1]), TypeError);
  assert.throws(() => newSheet('t', [50, NaN]), TypeError);
  assert.throws(() => newSheet('t', [50, '60']), TypeError);
});

// ---------------------------------------------------------------------------------------------------------------
// Rows and cells
// ---------------------------------------------------------------------------------------------------------------

test('rows are created on demand; untouched rows stay missing and every reader copes', () => {
  const s = newSheet('t', [50]);
  assert.equal(DEFAULT_ROW_PT, 15);
  put(s, 3, 0, 'x');
  assert.equal(s.rows.length, 4);
  assert.equal(s.rows[0], undefined);
  assert.deepEqual(s.rows[3], { h: 15, cells: { 0: { v: 'x', f: null, s: null } } });
  assert.equal(getCell(s, 0, 0), undefined);
  assert.equal(getCell(s, 3, 1), undefined);
  assert.equal(getCell(s, 99, 0), undefined);
  assert.equal(getCell(s, -1, 0), undefined);
  assert.equal(getCell(s, 3, 0), s.rows[3].cells[0]);

  const copy = JSON.parse(JSON.stringify(s)); // holes become null
  assert.equal(copy.rows[0], null);
  assert.equal(getCell(copy, 0, 0), undefined);
  assert.equal(getCell(copy, 3, 0).v, 'x');
  assert.equal(rowHeightPt(copy, 0), EXCEL_DEFAULT_ROW_PT);
  let seen = 0;
  forEachCell(copy, () => { seen += 1; });
  assert.equal(seen, 1);
  assert.deepEqual(usedRange(copy), { r1: 3, c1: 0, r2: 3, c2: 0 });
});

test('setRow creates a row or changes its height and keeps the cells', () => {
  const s = newSheet('t', [50]);
  const row = setRow(s, 2, 19.5);
  assert.deepEqual(s.rows[2], { h: 19.5, cells: {} });
  assert.equal(row, s.rows[2]);
  put(s, 2, 0, 'x');
  assert.equal(s.rows[2].h, 19.5);
  setRow(s, 2, 36);
  assert.equal(s.rows[2].h, 36);
  assert.equal(getCell(s, 2, 0).v, 'x');
  setRow(s, 4, 0);
  assert.equal(s.rows[4].h, 0);
  assert.equal(MAX_ROW_PT, 409);
  setRow(s, 5, 603);
  assert.equal(s.rows[5].h, 409);
  assert.throws(() => setRow(s, 6, -1), RangeError);
  assert.throws(() => setRow(s, 6, NaN), TypeError);
  assert.throws(() => setRow(s, 6, '15'), TypeError);
  assert.throws(() => setRow(s, 6), TypeError);
  assert.throws(() => setRow(s, -1, 15), RangeError);
  assert.equal(s.rows[6], undefined);
});

test('put stores a private copy of the style, so one style constant can serve many cells', () => {
  const STYLE = { bold: true, border: { b: 'thin' }, fmt: { k: 'int' } };
  const s = newSheet('t', [50, 50]);
  put(s, 0, 0, 1, STYLE);
  put(s, 0, 1, 2, STYLE);
  const a = getCell(s, 0, 0);
  assert.deepEqual(a.s, STYLE);
  assert.notEqual(a.s, STYLE);
  assert.notEqual(a.s.border, STYLE.border);
  assert.notEqual(a.s.fmt, STYLE.fmt);
  assert.notEqual(a.s.border, getCell(s, 0, 1).s.border);
  edge(s, 0, 0, 0, 0, 't', 'medium');
  styleRange(s, 0, 0, 0, 0, { fmt: { k: 'acct' }, fill: 'FFFF00' });
  assert.deepEqual(STYLE, { bold: true, border: { b: 'thin' }, fmt: { k: 'int' } });
  assert.deepEqual(getCell(s, 0, 1).s, { bold: true, border: { b: 'thin' }, fmt: { k: 'int' } });
  STYLE.bold = false;
  STYLE.border.b = 'double';
  assert.equal(getCell(s, 0, 1).s.bold, true);
  assert.equal(getCell(s, 0, 1).s.border.b, 'thin');
});

test('put accepts frozen style constants', () => {
  const STYLE = Object.freeze({ size: 10, border: Object.freeze({ l: 'medium' }), fmt: Object.freeze({ k: 'unit', unit: '식', d: 0 }) });
  const s = newSheet('t', [50]);
  put(s, 0, 0, 1, STYLE);
  edge(s, 0, 0, 0, 0, 'outer', 'thin');
  styleRange(s, 0, 0, 0, 0, { size: 9 });
  assert.deepEqual(getCell(s, 0, 0).s, {
    size: 9, border: { t: 'thin', r: 'thin', b: 'thin', l: 'thin' }, fmt: { k: 'unit', unit: '식', d: 0 },
  });
});

test('put: null makes a style-only cell, the value is cleaned, the cell is returned', () => {
  const s = newSheet('t', [50]);
  const cell = put(s, 0, 0, null, { fill: 'FFFF00' });
  assert.deepEqual(cell, { v: null, f: null, s: { fill: 'FFFF00' } });
  assert.equal(cell, getCell(s, 0, 0));
  assert.equal(put(s, 1, 0, undefined).v, null);
  assert.equal(put(s, 1, 0, '').v, null); // an empty text cell would break arithmetic on it in Excel
  assert.equal(put(s, 1, 0, NaN).v, null);
  assert.equal(put(s, 1, 0, Infinity).v, null);
  assert.ok(Object.is(put(s, 1, 0, -0).v, 0));
  assert.equal(put(s, 1, 0, 0).v, 0);
  assert.equal(put(s, 1, 0, -12.5).v, -12.5);
  assert.equal(put(s, 1, 0, ' ').v, ' ');
  assert.equal(put(s, 1, 0, '=SUM(A1)').v, '=SUM(A1)');
  assert.equal(getCell(s, 1, 0).f, null);
  assert.equal(put(s, 2, 0, 5, {}).s, null);
  assert.equal(put(s, 2, 0, 5, null).s, null);
});

test('put cuts a text at the 32,767 characters an Excel cell can hold', () => {
  const s = newSheet('t', [50]);
  assert.equal(MAX_CELL_TEXT, 32767);
  const full = '가'.repeat(32767);
  assert.equal(put(s, 0, 0, full).v, full);
  assert.equal(put(s, 0, 0, `${full}나`).v, full);
  assert.equal(put(s, 0, 0, 'a'.repeat(100000)).v.length, 32767);
  // a surrogate pair is never cut in half
  assert.equal(put(s, 0, 0, `${'a'.repeat(32766)}\u{1F600}`).v, 'a'.repeat(32766));
  assert.equal(put(s, 0, 0, `${'a'.repeat(32765)}\u{1F600}`).v, `${'a'.repeat(32765)}\u{1F600}`);
  // the cached text of a formula is held to the same limit
  assert.equal(putFormula(s, 1, 0, 'A1&A1', 'b'.repeat(40000)).v.length, 32767);
});

test('put on an existing cell replaces the value, drops the formula and merges the style', () => {
  const s = newSheet('t', [50, 50]);
  put(s, 0, 0, 'a', { bold: true, h: 'left' });
  put(s, 0, 0, 'b');
  assert.deepEqual(getCell(s, 0, 0), { v: 'b', f: null, s: { bold: true, h: 'left' } });
  put(s, 0, 0, 'c', { h: 'right', size: 9 });
  assert.deepEqual(getCell(s, 0, 0), { v: 'c', f: null, s: { bold: true, h: 'right', size: 9 } });
  putFormula(s, 0, 0, 'A2', 5);
  assert.equal(getCell(s, 0, 0).f, 'A2');
  put(s, 0, 0, 7);
  assert.deepEqual(getCell(s, 0, 0), { v: 7, f: null, s: { bold: true, h: 'right', size: 9 } });

  // borders drawn first survive a later put
  edge(s, 2, 0, 2, 1, 'outer', 'thin');
  put(s, 2, 0, 'x', { bold: true });
  assert.deepEqual(getCell(s, 2, 0), { v: 'x', f: null, s: { border: { t: 'thin', b: 'thin', l: 'thin' }, bold: true } });
});

test('put refuses values, positions and sheets it cannot store, and leaves the sheet untouched', () => {
  const s = newSheet('t', [50]);
  for (const value of [true, false, {}, [], 1n, Symbol('x'), () => 1, new Date(0)]) {
    assert.throws(() => put(s, 0, 0, value), TypeError);
  }
  assert.throws(() => put(s, -1, 0, 1), RangeError);
  assert.throws(() => put(s, 0, -1, 1), RangeError);
  assert.throws(() => put(s, 1048576, 0, 1), RangeError);
  assert.throws(() => put(s, 0, 16384, 1), RangeError);
  assert.throws(() => put(s, 0.5, 0, 1), TypeError);
  assert.throws(() => put(s, '0', 0, 1), TypeError);
  assert.throws(() => put(s, 0, 0, 1, { colour: 'FF0000' }), TypeError);
  assert.throws(() => put(s, 0, 0, 1, 'bold'), TypeError);
  assert.throws(() => put(null, 0, 0, 1), TypeError);
  assert.throws(() => put(newWorkbook({}), 0, 0, 1), TypeError);
  assert.deepEqual(s.rows, []);
});

test('putFormula keeps the formula without "=" and the cached result', () => {
  const s = newSheet('t', [50, 50]);
  const cell = putFormula(s, 0, 1, "='내역서'!F6*1000", 4800000, { fmt: { k: 'acct' }, h: 'right' });
  assert.deepEqual(cell, { v: 4800000, f: "'내역서'!F6*1000", s: { fmt: { k: 'acct' }, h: 'right' } });
  assert.equal(cell, getCell(s, 0, 1));
  assert.equal(putFormula(s, 1, 1, 'A1&""', '').v, ''); // an empty cached text is a real result
  assert.equal(putFormula(s, 1, 1, 'A1', NaN).v, null);
  assert.equal(putFormula(s, 1, 1, 'A1').v, null);
  assert.equal(putFormula(s, 2, 1, 'ROUND(H31,-6)', 20000000).v, 20000000);
  put(s, 3, 1, 'x', { bold: true });
  assert.deepEqual(putFormula(s, 3, 1, 'B1', 4800000), { v: 4800000, f: 'B1', s: { bold: true } });
  for (const formula of ['', '=', 5, null, undefined, ['A1']]) {
    assert.throws(() => putFormula(s, 5, 1, formula, 1), TypeError);
  }
  assert.throws(() => putFormula(s, 5, 1, 'A1', true), TypeError);
  assert.equal(s.rows[5], undefined);
});

// ---------------------------------------------------------------------------------------------------------------
// Merges
// ---------------------------------------------------------------------------------------------------------------

test('merge records each range once, skips one-cell ranges and refuses overlaps', () => {
  const s = newSheet('t', [50, 50, 50, 50]);
  merge(s, 0, 0, 1, 1);
  merge(s, 0, 0, 1, 1);
  merge(s, 2, 0, 2, 0);
  merge(s, 3, 0, 3, 3);
  assert.deepEqual(s.merges, [{ r1: 0, c1: 0, r2: 1, c2: 1 }, { r1: 3, c1: 0, r2: 3, c2: 3 }]);
  assert.equal(s.rows.length, 0); // merging creates no cells
  assert.throws(() => merge(s, 1, 1, 2, 2), RangeError);
  assert.throws(() => merge(s, 0, 0, 0, 1), RangeError);
  assert.throws(() => merge(s, 2, 2, 4, 2), RangeError);
  assert.throws(() => merge(s, 5, 3, 5, 1), RangeError);
  assert.throws(() => merge(s, 6, 0, 5, 0), RangeError);
  assert.throws(() => merge(s, 5, 0, 5, 1.5), TypeError);
  assert.throws(() => merge(s, -1, 0, 0, 0), RangeError);
  assert.equal(s.merges.length, 2);
  merge(s, 2, 1, 2, 3); // touching but not overlapping
  assert.equal(s.merges.length, 3);
});

// ---------------------------------------------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------------------------------------------

test('styleRange creates missing cells and merges border one level deep', () => {
  const s = newSheet('t', [50, 50, 50]);
  put(s, 0, 0, 'x', { bold: true, border: { t: 'thin', l: 'thin' } });
  styleRange(s, 0, 0, 1, 2, { fill: 'CCFFCC', border: { t: 'medium', b: 'hair' } });
  assert.deepEqual(getCell(s, 0, 0), {
    v: 'x', f: null, s: { bold: true, border: { t: 'medium', l: 'thin', b: 'hair' }, fill: 'CCFFCC' },
  });
  assert.deepEqual(getCell(s, 1, 2), { v: null, f: null, s: { fill: 'CCFFCC', border: { t: 'medium', b: 'hair' } } });
  assert.equal(s.rows[1].h, 15);
  assert.notEqual(getCell(s, 0, 1).s, getCell(s, 0, 2).s);
  assert.notEqual(getCell(s, 0, 1).s.border, getCell(s, 0, 2).s.border);
});

test('styleRange: null removes a key, undefined leaves it alone, an emptied style becomes null', () => {
  const s = newSheet('t', [50]);
  put(s, 0, 0, 'x', { bold: true, fill: 'CCFFCC', border: { t: 'medium', l: 'thin', b: 'hair' } });
  styleRange(s, 0, 0, 0, 0, { bold: null, fill: undefined, border: { l: null, t: undefined } });
  assert.deepEqual(getCell(s, 0, 0).s, { fill: 'CCFFCC', border: { t: 'medium', b: 'hair' } });
  styleRange(s, 0, 0, 0, 0, { border: { t: null, b: null } });
  assert.deepEqual(getCell(s, 0, 0).s, { fill: 'CCFFCC' });
  styleRange(s, 0, 0, 0, 0, { border: { r: 'double' } });
  styleRange(s, 0, 0, 0, 0, { border: null });
  assert.deepEqual(getCell(s, 0, 0).s, { fill: 'CCFFCC' });
  styleRange(s, 0, 0, 0, 0, { fill: null });
  assert.deepEqual(getCell(s, 0, 0), { v: 'x', f: null, s: null });
  styleRange(s, 0, 0, 0, 0, { bold: false, wrap: true });
  assert.deepEqual(getCell(s, 0, 0).s, { bold: false, wrap: true });
});

test('styleRange and edge ignore an empty range', () => {
  const s = newSheet('t', [50, 50, 50]);
  styleRange(s, 5, 0, 4, 2, { bold: true });
  styleRange(s, 0, 2, 3, 1, { bold: true });
  styleRange(s, 0, 0, -1, 2, { bold: true });
  edge(s, 5, 0, 4, 2, 'outer', 'thin');
  edge(s, 0, 2, 3, 1, 'innerV', 'thin');
  edge(s, 0, 0, -1, 2, 'b', 'thin');
  assert.deepEqual(s.rows, []);
  assert.throws(() => styleRange(s, 0, 0, 0.5, 0, { bold: true }), TypeError);
  assert.throws(() => styleRange(s, -1, 0, 0, 0, { bold: true }), RangeError);
  assert.throws(() => edge(s, 0, -2, 0, 0, 'outer', 'thin'), RangeError);
  assert.throws(() => edge(s, 0, 0, 0, 16384, 'outer', 'thin'), RangeError);
});

test('style keys and values are checked when they enter the sheet', () => {
  const s = newSheet('t', [50]);
  const good = {
    size: 10.5, bold: true, underline: false, color: 'FF0000', fill: 'ccffcc', h: 'center', v: 'top', wrap: true, shrink: false,
    border: { t: 'thin', r: 'medium', b: 'hair', l: 'double' }, fmt: { k: 'num', d: 2 },
  };
  put(s, 0, 0, 1, good);
  assert.deepEqual(getCell(s, 0, 0).s, good);
  const bad = [
    null, 'x', 5, [], { colour: 'FF0000' }, { color: '#FF0000' }, { color: 'red' }, { color: 'FF00' }, { fill: 0xffff00 },
    { h: 'middle' }, { v: 'middle' }, { size: 0 }, { size: 410 }, { size: '11' }, { size: NaN }, { bold: 1 }, { wrap: 'yes' },
    { border: 'thin' }, { border: { x: 'thin' } }, { border: { t: 'thick' } }, { border: { t: true } }, { border: [] },
    { fmt: 'int' }, { fmt: { k: 'nope' } }, { fmt: { k: 'num', d: 1.5 } }, { fmt: {} }, { font: '굴림' },
  ];
  for (const patch of bad) {
    assert.throws(() => styleRange(s, 0, 0, 0, 0, patch), TypeError, `styleRange with ${JSON.stringify(patch)}`);
  }
  assert.throws(() => put(s, 1, 0, 1, { h: 'centre' }), TypeError);
  assert.throws(() => putFormula(s, 1, 0, 'A1', 1, { v: 'middle' }), TypeError);
  assert.deepEqual(getCell(s, 0, 0).s, good);
  assert.equal(s.rows[1], undefined);
});

test('mergeStyle returns a new style and leaves both inputs alone', () => {
  const base = { bold: true, border: { t: 'thin' }, fmt: { k: 'int' } };
  const patch = { border: { b: 'hair' }, size: 9 };
  const out = mergeStyle(base, patch);
  assert.deepEqual(out, { bold: true, border: { t: 'thin', b: 'hair' }, fmt: { k: 'int' }, size: 9 });
  assert.deepEqual(base, { bold: true, border: { t: 'thin' }, fmt: { k: 'int' } });
  assert.deepEqual(patch, { border: { b: 'hair' }, size: 9 });
  assert.notEqual(out.border, base.border);
  assert.notEqual(out.fmt, base.fmt);
  assert.deepEqual(mergeStyle(null, { bold: true }), { bold: true });
  assert.deepEqual(mergeStyle({ bold: true }, null), { bold: true });
  assert.deepEqual(mergeStyle({ bold: true }, undefined), { bold: true });
  assert.equal(mergeStyle(null, null), null);
  assert.equal(mergeStyle({ bold: true }, { bold: null }), null);
  assert.throws(() => mergeStyle({}, { nope: 1 }), TypeError);
  // the base is tidied in the same way as the patch: nothing empty is carried over
  assert.equal(mergeStyle({ border: {} }, null), null);
  assert.equal(mergeStyle({ bold: null, border: { t: null } }, {}), null);
  assert.deepEqual(mergeStyle({ border: { t: null, b: 'thin' }, wrap: undefined }, { size: 9 }), { border: { b: 'thin' }, size: 9 });
  assert.throws(() => mergeStyle({ nope: 1 }, {}), TypeError);
});

// ---------------------------------------------------------------------------------------------------------------
// Borders
// ---------------------------------------------------------------------------------------------------------------

test("edge 'outer' frames the range: only perimeter cells are touched or created", () => {
  const s = newSheet('t', [10, 10, 10, 10, 10]);
  edge(s, 1, 1, 3, 3, 'outer', 'medium');
  assert.deepEqual(border(s, 1, 1), { t: 'medium', l: 'medium' });
  assert.deepEqual(border(s, 1, 2), { t: 'medium' });
  assert.deepEqual(border(s, 1, 3), { t: 'medium', r: 'medium' });
  assert.deepEqual(border(s, 2, 1), { l: 'medium' });
  assert.deepEqual(border(s, 2, 3), { r: 'medium' });
  assert.deepEqual(border(s, 3, 1), { b: 'medium', l: 'medium' });
  assert.deepEqual(border(s, 3, 2), { b: 'medium' });
  assert.deepEqual(border(s, 3, 3), { b: 'medium', r: 'medium' });
  assert.equal(getCell(s, 2, 2), undefined);
  assert.equal(s.rows[0], undefined);
  assert.equal(s.rows[4], undefined);
  assert.equal(getCell(s, 1, 0), undefined);
  assert.equal(getCell(s, 1, 4), undefined);
  assert.deepEqual(getCell(s, 1, 1), { v: null, f: null, s: { border: { t: 'medium', l: 'medium' } } });

  const one = newSheet('t', [10]);
  put(one, 0, 0, 'x', { bold: true });
  edge(one, 0, 0, 0, 0, 'outer', 'thin');
  assert.deepEqual(getCell(one, 0, 0), {
    v: 'x', f: null, s: { bold: true, border: { t: 'thin', r: 'thin', b: 'thin', l: 'thin' } },
  });
});

test("edge 'innerH' draws the lines between rows, 'innerV' the lines between columns, on both sides", () => {
  const h = newSheet('t', [10, 10]);
  edge(h, 0, 0, 2, 1, 'innerH', 'hair');
  for (const c of [0, 1]) {
    assert.deepEqual(border(h, 0, c), { b: 'hair' });
    assert.deepEqual(border(h, 1, c), { t: 'hair', b: 'hair' });
    assert.deepEqual(border(h, 2, c), { t: 'hair' });
  }

  const v = newSheet('t', [10, 10, 10]);
  edge(v, 0, 0, 1, 2, 'innerV', 'thin');
  for (const r of [0, 1]) {
    assert.deepEqual(border(v, r, 0), { r: 'thin' });
    assert.deepEqual(border(v, r, 1), { l: 'thin', r: 'thin' });
    assert.deepEqual(border(v, r, 2), { l: 'thin' });
  }

  const none = newSheet('t', [10, 10, 10]);
  edge(none, 0, 0, 0, 2, 'innerH', 'thin'); // one row has no line between rows
  edge(none, 0, 0, 2, 0, 'innerV', 'thin'); // one column has no line between columns
  assert.deepEqual(none.rows, []);
});

test('edge with one side also sets the touching side of an existing outside neighbour, never creating one', () => {
  const s = newSheet('t', [10, 10, 10]);
  put(s, 2, 0, 'below');
  put(s, 0, 2, 'right');
  edge(s, 0, 0, 1, 1, 'b', 'medium');
  assert.deepEqual(border(s, 1, 0), { b: 'medium' });
  assert.deepEqual(border(s, 1, 1), { b: 'medium' });
  assert.deepEqual(border(s, 2, 0), { t: 'medium' });
  assert.equal(getCell(s, 2, 1), undefined);
  assert.equal(getCell(s, 0, 0), undefined);
  assert.equal(getCell(s, 2, 0).v, 'below');

  edge(s, 0, 0, 1, 1, 'r', 'thin');
  assert.deepEqual(border(s, 0, 1), { r: 'thin' });
  assert.deepEqual(border(s, 1, 1), { b: 'medium', r: 'thin' });
  assert.deepEqual(border(s, 0, 2), { l: 'thin' });
  assert.equal(getCell(s, 1, 2), undefined);

  const t = newSheet('t', [10, 10, 10]);
  put(t, 0, 1, 'above');
  put(t, 1, 0, 'left');
  edge(t, 1, 1, 2, 2, 't', 'double');
  assert.deepEqual(border(t, 1, 1), { t: 'double' });
  assert.deepEqual(border(t, 1, 2), { t: 'double' });
  assert.deepEqual(border(t, 0, 1), { b: 'double' });
  assert.equal(getCell(t, 0, 2), undefined);
  edge(t, 1, 1, 2, 2, 'l', 'hair');
  assert.deepEqual(border(t, 1, 1), { t: 'double', l: 'hair' });
  assert.deepEqual(border(t, 2, 1), { l: 'hair' });
  assert.deepEqual(border(t, 1, 0), { r: 'hair' });
  assert.equal(getCell(t, 2, 0), undefined);

  const top = newSheet('t', [10]);
  edge(top, 0, 0, 0, 0, 't', 'thin'); // nothing above row 1 or left of column A
  edge(top, 0, 0, 0, 0, 'l', 'thin');
  assert.deepEqual(border(top, 0, 0), { t: 'thin', l: 'thin' });
});

test("edge 'outer' keeps existing neighbours in step, and the last line drawn wins on both sides", () => {
  const s = newSheet('t', [10, 10]);
  put(s, 0, 0, 'a');
  put(s, 1, 0, 'b');
  put(s, 2, 0, 'c');
  put(s, 1, 1, 'd');
  edge(s, 1, 0, 1, 0, 'outer', 'medium');
  assert.deepEqual(border(s, 1, 0), { t: 'medium', r: 'medium', b: 'medium', l: 'medium' });
  assert.deepEqual(border(s, 0, 0), { b: 'medium' });
  assert.deepEqual(border(s, 2, 0), { t: 'medium' });
  assert.deepEqual(border(s, 1, 1), { l: 'medium' });
  edge(s, 0, 0, 0, 0, 'b', 'double');
  assert.equal(border(s, 0, 0).b, 'double');
  assert.equal(border(s, 1, 0).t, 'double');
});

test('edge with kind null removes lines and creates nothing', () => {
  const s = newSheet('t', [10, 10]);
  put(s, 0, 0, 'a');
  put(s, 1, 0, 'b', { bold: true });
  edge(s, 1, 0, 1, 1, 'outer', 'thin');
  edge(s, 1, 0, 1, 1, 't', null);
  assert.deepEqual(border(s, 1, 0), { b: 'thin', l: 'thin' });
  assert.deepEqual(border(s, 1, 1), { r: 'thin', b: 'thin' });
  assert.equal(getCell(s, 0, 0).s, null); // the mirrored bottom line went away with it
  edge(s, 1, 0, 1, 1, 'outer', null);
  assert.deepEqual(getCell(s, 1, 0), { v: 'b', f: null, s: { bold: true } });
  assert.deepEqual(getCell(s, 1, 1), { v: null, f: null, s: null });
  edge(s, 5, 0, 6, 1, 'outer', null);
  edge(s, 5, 0, 6, 1, 'innerH', null);
  assert.equal(s.rows[5], undefined);
});

test('edge refuses unknown sides and kinds', () => {
  const s = newSheet('t', [10]);
  for (const side of ['x', 'top', 'inner', 'OUTER', '', null, undefined]) {
    assert.throws(() => edge(s, 0, 0, 0, 0, side, 'thin'), TypeError);
  }
  for (const kind of ['thick', 'dotted', 'THIN', '', true, 1, undefined]) {
    assert.throws(() => edge(s, 0, 0, 0, 0, 'outer', kind), TypeError);
  }
  assert.deepEqual(s.rows, []);
});

test('the borders of a merged label survive on its empty cells', () => {
  const s = newSheet('t', [50, 140, 124]);
  setRow(s, 0, 25.5);
  put(s, 0, 0, '소  계', { size: 12, bold: true, h: 'center' });
  merge(s, 0, 0, 0, 2);
  styleRange(s, 0, 0, 0, 2, { fill: '00FFFF' });
  edge(s, 0, 0, 0, 2, 'outer', 'medium');
  assert.deepEqual(getCell(s, 0, 0).s, { size: 12, bold: true, h: 'center', fill: '00FFFF', border: { t: 'medium', b: 'medium', l: 'medium' } });
  assert.deepEqual(getCell(s, 0, 1), { v: null, f: null, s: { fill: '00FFFF', border: { t: 'medium', b: 'medium' } } });
  assert.deepEqual(getCell(s, 0, 2), { v: null, f: null, s: { fill: '00FFFF', border: { t: 'medium', b: 'medium', r: 'medium' } } });
  assert.equal(s.rows[0].h, 25.5);
});

// ---------------------------------------------------------------------------------------------------------------
// Images and reading helpers
// ---------------------------------------------------------------------------------------------------------------

test('addImage records the picture and its anchor', () => {
  const s = newSheet('t', [50]);
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const img = addImage(s, { key: 'logo', mime: 'image/png', bytes, r: 4, c: 5, dx: 4, dy: 12, w: 280, h: 27.5 });
  assert.deepEqual(s.images, [{ key: 'logo', mime: 'image/png', bytes, r: 4, c: 5, dx: 4, dy: 12, w: 280, h: 27.5 }]);
  assert.equal(img, s.images[0]);
  assert.equal(s.images[0].bytes, bytes);
  addImage(s, { key: 'seal', mime: 'image/png', bytes, r: 5, c: 8, w: 48, h: 48 });
  assert.equal(s.images[1].dx, 0);
  assert.equal(s.images[1].dy, 0);
  const bad = [
    undefined, null, {},
    { mime: 'image/png', bytes, r: 0, c: 0, w: 1, h: 1 },
    { key: '', mime: 'image/png', bytes, r: 0, c: 0, w: 1, h: 1 },
    { key: 'k', mime: '', bytes, r: 0, c: 0, w: 1, h: 1 },
    { key: 'k', mime: 'image/png', bytes: [1, 2], r: 0, c: 0, w: 1, h: 1 },
    { key: 'k', mime: 'image/png', bytes, r: 0, c: 0, w: 0, h: 1 },
    { key: 'k', mime: 'image/png', bytes, r: 0, c: 0, w: 1, h: NaN },
    { key: 'k', mime: 'image/png', bytes, r: 0, c: 0, w: 1, h: 1, dx: -1 },
    { key: 'k', mime: 'image/png', bytes, r: 0, c: 0, w: 1, h: 1, dy: '2' },
  ];
  for (const image of bad) assert.throws(() => addImage(s, image), TypeError);
  assert.throws(() => addImage(s, { key: 'k', mime: 'image/png', bytes, r: -1, c: 0, w: 1, h: 1 }), RangeError);
  assert.equal(s.images.length, 2);
});

test('forEachCell visits cells row by row, columns ascending, with numbers for r and c', () => {
  const s = newSheet('t', []);
  put(s, 2, 3, 'd');
  put(s, 0, 10, 'b');
  put(s, 0, 2, 'a');
  put(s, 2, 0, 'c');
  const seen = [];
  forEachCell(s, (cell, r, c) => seen.push([cell.v, r, c]));
  assert.deepEqual(seen, [['a', 0, 2], ['b', 0, 10], ['c', 2, 0], ['d', 2, 3]]);
});

test('rowHeightPt, usedRange and cellAt read the sheet without changing it', () => {
  const s = newSheet('t', [50, 50, 50]);
  assert.equal(EXCEL_DEFAULT_ROW_PT, 16.5);
  assert.equal(usedRange(s), null);
  assert.equal(rowHeightPt(s, 0), 16.5);
  setRow(s, 1, 24);
  assert.equal(usedRange(s), null); // a row without cells is not content
  put(s, 1, 1, 'x');
  put(s, 4, 2, null, { fill: 'FFFF00' });
  assert.equal(rowHeightPt(s, 1), 24);
  assert.equal(rowHeightPt(s, 4), 15);
  assert.equal(rowHeightPt(s, 2), 16.5);
  assert.equal(rowHeightPt(s, 999), 16.5);
  assert.deepEqual(usedRange(s), { r1: 1, c1: 1, r2: 4, c2: 2 });
  merge(s, 0, 0, 0, 5);
  assert.deepEqual(usedRange(s), { r1: 0, c1: 0, r2: 4, c2: 5 });
  assert.equal(cellAt(s, 'B2'), getCell(s, 1, 1));
  assert.equal(cellAt(s, '$b$2').v, 'x');
  assert.equal(cellAt(s, 'A1'), undefined);
  assert.equal(cellAt(s, 'bogus'), undefined);
  assert.equal(s.rows[0], undefined);
});

// ---------------------------------------------------------------------------------------------------------------
// Number formats: codes
// ---------------------------------------------------------------------------------------------------------------

test('fmtCode gives the exact Excel codes of the form', () => {
  assert.equal(fmtCode({ k: 'general' }), 'General');
  assert.equal(fmtCode(null), 'General');
  assert.equal(fmtCode(undefined), 'General');
  assert.equal(fmtCode({ k: 'text' }), '@');
  assert.equal(fmtCode({ k: 'int' }), '#,##0');
  assert.equal(fmtCode({ k: 'num', d: 1 }), '#,##0.0');
  assert.equal(fmtCode({ k: 'num', d: 2 }), '#,##0.00');
  assert.equal(fmtCode({ k: 'num', d: 3 }), '#,##0.000');
  assert.equal(fmtCode({ k: 'num', d: 0 }), '#,##0');
  assert.equal(fmtCode({ k: 'num' }), '#,##0');
  assert.equal(fmtCode({ k: 'acct' }), '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-');
  assert.equal(fmtCode({ k: 'unit', unit: '식', d: 0 }), '#,##0"식"');
  assert.equal(fmtCode({ k: 'unit', unit: '식' }), '#,##0"식"');
  assert.equal(fmtCode({ k: 'unit', unit: 'M/D', d: 1 }), '#,##0.0"M/D"');
  assert.equal(fmtCode({ k: 'unit', unit: 'SET', d: 2 }), '#,##0.00"SET"');
  assert.equal(fmtCode({ k: 'unit', unit: 'EA', d: 3 }), '#,##0.000"EA"');
  assert.equal(fmtCode({ k: 'date' }), 'yyyy"년" m"월" d"일"');
  assert.equal(fmtCode({ k: 'paren' }), '##\\)');
});

test('a unit is cleaned the same way in the code and in the text', () => {
  assert.equal(fmtCode({ k: 'unit', unit: '', d: 0 }), '#,##0');
  assert.equal(fmtText({ k: 'unit', unit: '', d: 0 }, 10), '10');
  assert.equal(fmtCode({ k: 'unit', d: 1 }), '#,##0.0');
  assert.equal(fmtText({ k: 'unit', d: 1 }, 2.5), '2.5');
  assert.equal(fmtCode({ k: 'unit', unit: '"', d: 1 }), '#,##0.0');
  assert.equal(fmtText({ k: 'unit', unit: 'a"b', d: 0 }, 3), '3ab');
  assert.equal(fmtCode({ k: 'unit', unit: 'm\n²\t\u0000', d: 0 }), '#,##0"m²"');
  assert.equal(fmtText({ k: 'unit', unit: 'm\n²\t\u0000', d: 0 }, 12), '12m²');
  assert.equal(fmtCode({ k: 'unit', unit: ' EA', d: 0 }), '#,##0" EA"');
  assert.equal(fmtText({ k: 'unit', unit: ' EA', d: 0 }, 4), '4 EA');
  assert.equal(fmtCode({ k: 'unit', unit: 'a\\b;@[c]', d: 0 }), '#,##0"a\\b;@[c]"');
  assert.equal(fmtCode({ k: 'unit', unit: 7, d: 0 }), '#,##0"7"');
  const long = fmtCode({ k: 'unit', unit: '😀'.repeat(300), d: 3 });
  assert.ok(long.length <= 255, `format code of ${long.length} characters`);
  assert.equal(fmtText({ k: 'unit', unit: '😀'.repeat(300), d: 3 }, 1), `1.000${'😀'.repeat(100)}`);
  assert.equal(long, `#,##0.000"${'😀'.repeat(100)}"`);
});

test('fmtCode and fmtText refuse formats that do not exist', () => {
  for (const fmt of [{ k: 'nope' }, {}, { k: 'INT' }, 'int', 5, { k: 'num', d: 1.5 }, { k: 'num', d: -1 }, { k: 'num', d: 10 },
    { k: 'unit', unit: '식', d: '1' }, { k: 'unit', unit: '식', d: NaN }]) {
    assert.throws(() => fmtCode(fmt), TypeError, `fmtCode(${JSON.stringify(fmt)})`);
    assert.throws(() => fmtText(fmt, 1), TypeError, `fmtText(${JSON.stringify(fmt)}, 1)`);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Number formats: what Excel shows
// ---------------------------------------------------------------------------------------------------------------

test('fmtText: strings pass through every format, empty values give an empty text', () => {
  const formats = [
    null, undefined, { k: 'general' }, { k: 'text' }, { k: 'int' }, { k: 'num', d: 2 }, { k: 'acct' },
    { k: 'unit', unit: '식', d: 0 }, { k: 'date' }, { k: 'paren' },
  ];
  for (const fmt of formats) {
    assert.equal(fmtText(fmt, '조립라인 컨베이어'), '조립라인 컨베이어');
    assert.equal(fmtText(fmt, ' 1,234 '), ' 1,234 ');
    assert.equal(fmtText(fmt, '0'), '0');
    assert.equal(fmtText(fmt, ''), '');
    assert.equal(fmtText(fmt, null), '');
    assert.equal(fmtText(fmt, undefined), '');
    assert.equal(fmtText(fmt, NaN), '');
    assert.equal(fmtText(fmt, Infinity), '');
    assert.equal(fmtText(fmt, true), 'TRUE');
    assert.equal(fmtText(fmt, false), 'FALSE');
  }
});

test('fmtText int: thousands separators, rounding half away from zero, the sign of the real value', () => {
  const cases = [
    [0, '0'], [-0, '0'], [7, '7'], [999, '999'], [1000, '1,000'], [1234, '1,234'], [-1234, '-1,234'], [1234567, '1,234,567'],
    [1234.5, '1,235'], [1234.4999, '1,234'], [0.5, '1'], [-0.5, '-1'], [2.5, '3'], [-2.5, '-3'], [1.5, '2'], [0.4, '0'],
    [-0.4, '-0'], [999.5, '1,000'], [999999.5, '1,000,000'], [1001.25, '1,001'], [20000000, '20,000,000'],
    [999999999999999, '999,999,999,999,999'], [1e15, '1,000,000,000,000,000'], [1e20, '100,000,000,000,000,000,000'],
    [123456789012345680000, '123,456,789,012,346,000,000'],
  ];
  for (const [value, text] of cases) assert.equal(fmtText({ k: 'int' }, value), text, `int ${value}`);
});

test('fmtText num: fixed decimals, rounded on the decimal digits the way Excel does', () => {
  const cases = [
    [1, 400.5, '400.5'], [1, 2, '2.0'], [1, 0, '0.0'], [1, 1234.56, '1,234.6'], [1, 0.05, '0.1'], [1, -0.05, '-0.1'],
    [1, 0.04, '0.0'], [1, -0.04, '-0.0'], [1, 2.25, '2.3'], [1, 2.35, '2.4'], [1, 99.95, '100.0'], [1, 999.95, '1,000.0'],
    [2, 1.005, '1.01'], [2, -1.005, '-1.01'], [2, 2.675, '2.68'], [2, 0.285, '0.29'], [2, 1234.567, '1,234.57'],
    [2, 0.1 + 0.2, '0.30'], [2, 8.345, '8.35'], [2, 1.255, '1.26'],
    [3, 0.125, '0.125'], [3, 0.0005, '0.001'], [3, 2.0005, '2.001'], [3, 1.2345, '1.235'], [3, 1234567.8915, '1,234,567.892'],
    [3, -0.0004, '-0.000'], [0, 2.5, '3'],
  ];
  for (const [d, value, text] of cases) assert.equal(fmtText({ k: 'num', d }, value), text, `num d=${d} ${value}`);
});

test('fmtText acct: a dash for zero, the sign in front, no padding', () => {
  const cases = [
    [0, '-'], [-0, '-'], [1234, '1,234'], [-1234, '-1,234'], [-1500, '-1,500'], [20000000, '20,000,000'], [533100, '533,100'],
    [-547000, '-547,000'], [1234.5, '1,235'], [-1234.5, '-1,235'], [0.4, '0'], [-0.4, '-0'], [0.5, '1'],
  ];
  for (const [value, text] of cases) assert.equal(fmtText({ k: 'acct' }, value), text, `acct ${value}`);
  assert.equal(fmtText({ k: 'acct' }, '별도'), '별도');
});

test('fmtText unit: the number with its unit attached', () => {
  const cases = [
    ['M/D', 0, 10, '10M/D'], ['SET', 1, 2.5, '2.5SET'], ['식', 0, 1, '1식'], ['식', 0, 0, '0식'], ['EA', 1, 1234.5, '1,234.5EA'],
    ['kg', 3, 0.125, '0.125kg'], ['EA', 0, -3, '-3EA'], ['EA', 0, 2.5, '3EA'], ['m²', 2, 12.345, '12.35m²'], ['M/D', 1, 16, '16.0M/D'],
    ['Lot', 0, 1000, '1,000Lot'], ['%', 0, 3, '3%'],
  ];
  for (const [unit, d, value, text] of cases) assert.equal(fmtText({ k: 'unit', unit, d }, value), text, `unit ${unit} ${value}`);
});

test('fmtText date: Excel 1900 serials, including its 1900 leap-year quirk and its limits', () => {
  const cases = [
    [46359, '2026년 12월 3일'], [46359.75, '2026년 12월 3일'], [45351, '2024년 2월 29일'], [46023, '2026년 1월 1일'],
    [46387, '2026년 12월 31일'], [61, '1900년 3월 1일'], [60, '1900년 2월 29일'], [59, '1900년 2월 28일'], [32, '1900년 2월 1일'],
    [1, '1900년 1월 1일'], [0, '1900년 1월 0일'], [0.5, '1900년 1월 0일'], [2958465, '9999년 12월 31일'],
    [-1, '########'], [-0.5, '########'], [2958466, '########'],
  ];
  for (const [value, text] of cases) assert.equal(fmtText({ k: 'date' }, value), text, `date ${value}`);
});

test('fmtText paren: a running number with a closing bracket, nothing for zero', () => {
  const cases = [[1, '1)'], [3, '3)'], [12, '12)'], [150, '150)'], [1234, '1234)'], [0, ')'], [-3, '-3)'], [2.5, '3)'], [0.4, ')'], [-0.4, '-)']];
  for (const [value, text] of cases) assert.equal(fmtText({ k: 'paren' }, value), text, `paren ${value}`);
});

test('fmtText general and text: the shortest text Excel shows in a wide enough cell', () => {
  const cases = [
    [0, '0'], [-0, '0'], [1, '1'], [13, '13'], [-7, '-7'], [2.5, '2.5'], [3, '3'], [0.125, '0.125'], [-2.05, '-2.05'],
    [17770000, '17770000'], [20000000, '20000000'], [0.1 + 0.2, '0.3'], [1 / 3, '0.333333333'], [2 / 3, '0.666666667'],
    [-1 / 3, '-0.333333333'], [1234.56789012, '1234.56789'], [123456789.125, '123456789.1'], [1234567890.5, '1234567891'],
    [9.99999999999, '10'], [0.99999999999, '1'], [12345678901, '12345678901'], [99999999999, '99999999999'],
    [99999999999.6, '1E+11'], [100000000000, '1E+11'], [123456789012, '1.23457E+11'], [999999999999, '1E+12'], [999999999999999, '1E+15'],
    [1.5e300, '1.5E+300'], [0.0001, '0.0001'], [0.000123456789, '0.000123457'], [0.000001, '0.000001'],
    [0.000012345, '0.000012345'], [0.0000012345, '1.2345E-06'], [0.000000001, '0.000000001'], [1.5e-9, '1.5E-09'],
    [1e-10, '1E-10'], [-1e-10, '-1E-10'], [4e-12, '4E-12'], [1.23456789e-7, '1.23457E-07'],
  ];
  for (const [value, text] of cases) {
    assert.equal(fmtText({ k: 'general' }, value), text, `general ${value}`);
    assert.equal(fmtText(null, value), text, `no format ${value}`);
    assert.equal(fmtText(undefined, value), text, `no format ${value}`);
    assert.equal(fmtText({ k: 'text' }, value), text, `text ${value}`);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Purity: these modules must run unchanged in Node and in the browser.
// ---------------------------------------------------------------------------------------------------------------

test('spec.js and fmt.js use no browser or Node globals and import only what they may', () => {
  for (const name of ['spec.js', 'fmt.js']) {
    const source = readFileSync(new URL(`../../../quote/js/sheet/${name}`, import.meta.url), 'utf8');
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\b(window|document|DOMParser|Blob|fetch|localStorage|navigator|process|Buffer|require)\b/, name);
    assert.doesNotMatch(code, /console\./, name);
    for (const m of code.matchAll(/from\s+'([^']+)'/g)) {
      assert.ok(['./fmt.js', '../core/num.js'].includes(m[1]), `${name} imports ${m[1]}`);
    }
    assert.ok(source.endsWith('\n') && !source.includes('\r') && !source.includes('\t'), `${name} line endings and indent`);
  }
});
