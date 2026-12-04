// The shared price list (sheet/build-catalog.js, xlsx/catalog-io.js): the workbook the program writes, reading it
// back, hand-kept variants of it, merging registered rows and turning quote rows into catalogue rows.
// All data is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCatalogWorkbook, CATALOG_GUIDE, CATALOG_HEADERS, CATALOG_SHEET, GUIDE_SHEET,
} from '../../../quote/js/sheet/build-catalog.js';
import {
  catalogRowFromQuoteRow, mergeCatalog, NO_HEADER_ISSUE, readCatalog,
} from '../../../quote/js/xlsx/catalog-io.js';
import { getCell, newSheet, newWorkbook, put } from '../../../quote/js/sheet/spec.js';
import { verifyWorkbook } from '../../../quote/js/sheet/formula-eval.js';
import { writeXlsx } from '../../../quote/js/xlsx/write.js';
import { readXlsx } from '../../../quote/js/xlsx/read.js';
import { computeTotals } from '../../../quote/js/core/calc.js';
import { toDateSerial } from '../../../quote/js/core/num.js';
import { newNoteRow } from '../../../quote/js/core/model.js';
import { sampleQuote } from './helpers.js';

const NOW = '2026-12-03T00:30:00.000Z';
const DATE_FMT = Object.freeze({ k: 'date' });

/** A catalogue row with every field; the given ones override the empty defaults. */
function row(init = {}) {
  return {
    category: '', name: '', spec: '', unit: '', price: null, cost: null, basis: '', source: '', date: '', remark: '',
    extra: {}, ...init,
  };
}

/** The rows the round-trip tests use. */
function sampleRows() {
  return [
    row({
      category: '구동', name: '시험 품목 A', spec: 'Ø50 × 200', unit: 'EA', price: 1150000, cost: 820000,
      basis: 'confirmed', source: '시험 공사 R0 · 가상상사', date: '2026-11-20', remark: '납기 2주',
      extra: { 메모: '참고용', 수량: 3 },
    }),
    row({ name: '가상 부품 B', unit: 'SET', price: 1150500, cost: 1234567, basis: 'estimated', extra: { 메모: '' } }),
    row({ name: '시험 품목 C', spec: '=A1 그대로', unit: '식', price: null, cost: -2500, basis: 'assumed' }),
    row({ category: '설계', name: '설계 공수', spec: '2인 5일', unit: 'M/D', price: 300000, date: '2026-01-05' }),
  ];
}

/** build -> write -> read -> readCatalog */
function roundTrip(rows, extraHeaders = []) {
  return readCatalog(readXlsx(writeXlsx(buildCatalogWorkbook(rows, { extraHeaders, now: NOW }))));
}

/**
 * A workbook typed in by hand and unpacked by the real reader: sheets of rows of cell values; a value
 * { v, fmt } gets that number format, null/undefined leave the cell out.
 */
function handFile(sheets) {
  const workbook = newWorkbook({ title: '손으로 만든 단가표', created: NOW });
  for (const { name, grid } of sheets) {
    const sheet = newSheet(name);
    grid.forEach((cells, r) => cells.forEach((value, c) => {
      if (value === null || value === undefined) return;
      if (typeof value === 'object') put(sheet, r, c, value.v, value.fmt ? { fmt: value.fmt } : null);
      else put(sheet, r, c, value);
    }));
    workbook.sheets.push(sheet);
  }
  return readXlsx(writeXlsx(workbook));
}

/** A RawWorkbook made directly (for cells the writer cannot make: hidden sheets, formulas without a value …). */
function rawOf(sheets) {
  return {
    application: '',
    date1904: false,
    images: [],
    sheets: sheets.map(({ name, grid, hidden = false }) => {
      const cells = new Map();
      let maxRow = -1;
      let maxCol = -1;
      grid.forEach((values, r) => values.forEach((value, c) => {
        if (value === undefined) return;
        const base = { v: null, f: null, sharedFormula: false, fmtCode: 'General', isDate: false };
        const isCell = value !== null && typeof value === 'object';
        cells.set(`${r},${c}`, isCell ? { ...base, ...value } : { ...base, v: value });
        maxRow = Math.max(maxRow, r);
        maxCol = Math.max(maxCol, c);
      }));
      return { name, hidden, cells, maxRow, maxCol, merges: [] };
    }),
  };
}

/** Header row + data rows under the standard headers, as a raw sheet named 품목단가표. */
function rawTable(dataRows, headers = CATALOG_HEADERS) {
  return rawOf([{ name: CATALOG_SHEET, grid: [[...headers], ...dataRows] }]);
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

// ---------------------------------------------------------------------------------------------------------------------
// building

test('build: two sheets, the header row, column widths, frozen header, print set-up', () => {
  const rows = sampleRows();
  const wb = buildCatalogWorkbook(rows, { extraHeaders: ['메모', '수량'], now: NOW });
  assert.deepEqual(wb.sheets.map((s) => s.name), [CATALOG_SHEET, GUIDE_SHEET]);
  assert.deepEqual(wb.props, { title: '품목단가표', company: '', created: NOW });
  const [table, guide] = wb.sheets;
  assert.deepEqual(CATALOG_HEADERS, ['분류', '품명', '사양', '단위', '단가(천원)', '원가(천원)', '근거 등급', '출처', '기준일', '비고']);
  const headers = [...CATALOG_HEADERS, '메모', '수량'];
  headers.forEach((text, c) => {
    const cell = getCell(table, 0, c);
    assert.equal(cell.v, text);
    assert.equal(cell.s.bold, true);
    assert.equal(cell.s.fill, 'E1E9F5');
  });
  assert.equal(getCell(table, 0, headers.length), undefined);
  assert.deepEqual(table.cols, [90, 220, 180, 60, 90, 90, 70, 200, 90, 200, 120, 120]);
  assert.equal(table.view.freezeRows, 1);
  assert.deepEqual(table.print.area, { r1: 0, c1: 0, r2: rows.length, c2: headers.length - 1 });
  assert.deepEqual(table.print.titleRows, [0, 0]);
  assert.equal(table.print.fitWidth, 1);
  assert.equal(table.print.fitHeight, 0);
  assert.deepEqual(table.print.margins, { l: 0.4, r: 0.4, t: 0.4, b: 0.4 });
  assert.equal(table.print.landscape, true);
  assert.notEqual(guide.print.landscape, true);

  assert.equal(CATALOG_GUIDE.length, 5);
  CATALOG_GUIDE.forEach((line, r) => assert.equal(getCell(guide, r, 0).v, line));
  assert.equal(getCell(guide, 5, 0), undefined);
  const guideText = CATALOG_GUIDE.join('\n');
  for (const words of ['단가표에 등록', '표 밖의 내용', '다른 시트', '엑셀에서', '품목단가표_이전.xlsx']) {
    assert.ok(guideText.includes(words), words);
  }
});

test('build: 단가·원가 in 천원 with the decimals they need, labels, texts as texts, empty cells', () => {
  const rows = [
    row({ name: 'a', price: 1150000, cost: 1150500, basis: 'confirmed', date: '2026-11-20' }),
    row({ name: 'b', price: 1234560, cost: 1234567, basis: 'estimated' }),
    row({ name: '=SUM(A1:A2)', price: null, cost: -2500, basis: 'assumed', extra: { 메모: 7, 비고2: '글' } }),
    row({ name: 'c', price: 0, cost: 1.5, basis: 'unknown' }),
  ];
  const table = buildCatalogWorkbook(rows, { extraHeaders: ['메모', '비고2', '없음'], now: NOW }).sheets[0];
  const at = (r, c) => getCell(table, r, c);
  assert.deepEqual([at(1, 4).v, at(1, 4).s.fmt], [1150, { k: 'int' }]);
  assert.deepEqual([at(1, 5).v, at(1, 5).s.fmt], [1150.5, { k: 'num', d: 1 }]);
  assert.deepEqual([at(2, 4).v, at(2, 4).s.fmt], [1234.56, { k: 'num', d: 2 }]);
  assert.deepEqual([at(2, 5).v, at(2, 5).s.fmt], [1234.567, { k: 'num', d: 3 }]);
  assert.deepEqual([at(3, 5).v, at(3, 5).s.fmt], [-2.5, { k: 'num', d: 1 }]);
  assert.equal(at(3, 4).v, null);
  assert.equal(at(4, 4).v, 0);
  assert.equal(at(4, 5).v, null, 'a cost that is not whole won is left empty');
  assert.deepEqual([1, 2, 3, 4].map((r) => at(r, 6).v), ['확인', '추정', '가정', null]);
  assert.deepEqual([at(1, 8).v, at(1, 8).s.fmt], ['2026-11-20', { k: 'text' }]);
  assert.deepEqual([at(3, 1).v, at(3, 1).f, at(3, 1).s.fmt], ['=SUM(A1:A2)', null, { k: 'text' }]);
  assert.equal(at(3, 10).v, 7);
  assert.equal(at(3, 11).v, '글');
  assert.equal(at(3, 12).v, null);
  assert.equal(at(1, 10).v, null);
  // every cell of the table has its frame, also the empty ones
  for (let r = 0; r <= rows.length; r += 1) {
    for (let c = 0; c < CATALOG_HEADERS.length + 3; c += 1) assert.equal(at(r, c)?.s?.border?.b, 'thin', `${r},${c}`);
  }
});

test('build: an empty list has the header row only; odd input is tolerated', () => {
  const table = buildCatalogWorkbook([], { now: NOW }).sheets[0];
  assert.deepEqual(table.print.area, { r1: 0, c1: 0, r2: 0, c2: 9 });
  assert.equal(getCell(table, 1, 1), undefined);
  const odd = buildCatalogWorkbook([null, 3, row({ name: 'x' })], { extraHeaders: ['', ' 메모 ', '메모', 5, null] });
  assert.deepEqual(odd.sheets[0].cols.length, 12);
  assert.equal(getCell(odd.sheets[0], 0, 10).v, '메모');
  assert.equal(getCell(odd.sheets[0], 0, 11).v, '5');
  assert.equal(getCell(odd.sheets[0], 1, 1).v, 'x');
  assert.match(odd.props.created, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(buildCatalogWorkbook(undefined).sheets[0].print.area.r2, 0);
});

test('build: verifyWorkbook finds nothing to recalculate', () => {
  assert.deepEqual(verifyWorkbook(buildCatalogWorkbook(sampleRows(), { extraHeaders: ['메모', '수량'], now: NOW })), []);
});

// ---------------------------------------------------------------------------------------------------------------------
// reading

test('round trip: build -> write -> read gives the rows back', () => {
  const rows = sampleRows();
  const result = roundTrip(rows, ['메모', '수량']);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.losses, []);
  assert.deepEqual(result.extraHeaders, ['메모', '수량']);
  const expected = rows.map((r) => ({ ...r, extra: Object.fromEntries(Object.entries(r.extra).filter(([, v]) => v !== '')) }));
  assert.deepEqual(result.rows, expected);
});

test('read: header variants — 규격, 단가(원), spaces inside headers, full-width brackets (U+FF08/FF09), a title above the table', () => {
  const raw = handFile([{
    name: '단가 목록',
    grid: [
      ['품목 단가 목록 (가상)'],
      [],
      [' 분 류 ', '품 명', '규격', '단위', '단 가 ( 원 )', '원가\uFF08천원\uFF09', '근거', '출 처', '기 준 일', '비 고'],
      ['구동', '시험 품목 A', 'Ø50', 'EA', 1150000, 820.5, '추정', '견적 R1', '2026-11-20', '참고'],
    ],
  }]);
  const result = readCatalog(raw);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.extraHeaders, []);
  assert.deepEqual(result.rows, [row({
    category: '구동', name: '시험 품목 A', spec: 'Ø50', unit: 'EA', price: 1150000, cost: 820500, basis: 'estimated',
    source: '견적 R1', date: '2026-11-20', remark: '참고',
  })]);
  // the title is read past, but the program could not write it back
  assert.deepEqual(result.losses, ['머리글 위의 값 1칸이 지워집니다: A1 "품목 단가 목록 (가상)"']);
  // '단가' without a unit is won; '사양' wins over a later '규격'
  const plain = readCatalog(rawTable([['가상 부품 B', '긴 축', 'Ø20', 780000]], ['품명', '사양', '규격', '단가']));
  assert.deepEqual(plain.rows[0], row({ name: '가상 부품 B', spec: '긴 축', price: 780000, extra: { 규격: 'Ø20' } }));
  assert.deepEqual(plain.extraHeaders, ['규격']);
});

test('read: a hand-edited file — date cell, text in the price column, a gap line, another sheet', () => {
  const serial = toDateSerial('2026-11-20');
  const raw = handFile([
    { name: '메모', grid: [['품명', '단가'], ['다른 시트의 품목', 999]] },
    {
      name: '품목 단가표',
      grid: [
        [...CATALOG_HEADERS],
        ['', '시험 품목 A', '', 'EA', 1150, 820, '확인', '', { v: serial, fmt: DATE_FMT }, ''],
        [],
        ['', '시험 품목 C', '', '식', '협의', null, '', '', '', '추후 협의'],
        ['', '가상 부품 B', '', 'SET', '1,150', ' 820 ', '', '', '', ''],
        ['구동', '', 'Ø50', 'EA', 300, null, '추정', '', '', '품명 없는 줄'],
      ],
    },
  ]);
  const result = readCatalog(raw);
  assert.deepEqual(result.issues, ['4행: 단가 "협의"를 읽지 못했습니다']);
  assert.deepEqual(result.rows, [
    row({ name: '시험 품목 A', unit: 'EA', price: 1150000, cost: 820000, basis: 'confirmed', date: '2026-11-20' }),
    row({ name: '시험 품목 C', unit: '식', remark: '추후 협의' }),
    row({ name: '가상 부품 B', unit: 'SET', price: 1150000, cost: 820000 }),
  ]);
  // writing this file back would drop the other sheet, the line without 품명 and the text price
  assert.deepEqual(result.losses, [
    '다른 시트 1개가 지워집니다: 메모',
    '품명 없는 행의 값 6칸이 지워집니다: A6 "구동" 외 5칸',
    '읽지 못한 값 1칸이 빈칸이 됩니다: E4 "협의"',
  ]);
});

test('read: the first visible sheet with a header when 품목단가표 has none; hidden sheets are passed over', () => {
  const raw = rawOf([
    { name: '품목단가표', grid: [['이 시트는 비어 있습니다']] },
    { name: '숨김', hidden: true, grid: [['품명', '단가'], ['숨은 품목', 1]] },
    { name: '설명', grid: [['단가표 설명']] },
    { name: '목록', grid: [['품명', '단가(천원)'], ['시험 품목 A', 1.5]] },
  ]);
  assert.deepEqual(readCatalog(raw).rows, [row({ name: '시험 품목 A', price: 1500 })]);
  // a hidden sheet named 품목단가표 is still the catalogue
  const named = rawOf([
    { name: '목록', grid: [['품명', '단가'], ['보이는 품목', 1]] },
    { name: '품목단가표', hidden: true, grid: [['품명', '단가'], ['이름이 맞는 품목', 2]] },
  ]);
  assert.deepEqual(readCatalog(named).rows.map((r) => r.name), ['이름이 맞는 품목']);
});

test('read: amounts below a won are rounded half away from zero and reported once', () => {
  const result = readCatalog(rawTable([
    ['', 'a', '', '', 1.0005, 0.0015],
    ['', 'b', '', '', 2.0004, null],
    ['', 'c', '', '', -1.0005, null],
    ['', 'd', '', '', 1234.567, 1265.0000000000002],
    ['', 'e', '', '', 1.5e-7, 2],
  ]));
  assert.deepEqual(result.rows.map((r) => [r.price, r.cost]), [
    [1001, 2], [2000, null], [-1001, null], [1234567, 1265000], [0, 2000],
  ]);
  assert.deepEqual(result.issues, ['원 단위 아래 값이 있는 단가·원가를 원 단위로 반올림했습니다: 2행, 3행, 4행, 6행']);
  const many = readCatalog(rawTable(Array.from({ length: 12 }, (_, i) => ['', `p${i}`, '', '', 0.0001])));
  assert.deepEqual(many.issues, [
    '원 단위 아래 값이 있는 단가·원가를 원 단위로 반올림했습니다: 2행, 3행, 4행, 5행, 6행, 7행, 8행, 9행, 10행, 11행 외 2행',
  ]);
});

test('read: numbers typed as text, values that cannot be read, formulas without a value', () => {
  const result = readCatalog(rawTable([
    ['', 'a', '', '', '\uFF11\uFF0C\uFF11\uFF15\uFF10', '-2.5'],
    ['', 'b', '', '', true, '미정'],
    ['', 'c', '', '', { v: null, f: 'E2*2' }, { v: null, sharedFormula: true }],
    ['', 'd', '', '', 'TBD', 1e300],
    ['', 'e', '', '', '1,150원', '   '],
  ]));
  assert.deepEqual(result.rows.map((r) => [r.price, r.cost]), [
    [1150000, -2500], [null, null], [null, null], [null, null], [null, null],
  ]);
  assert.deepEqual(result.issues, [
    '3행: 단가 "TRUE"을(를) 읽지 못했습니다',
    '3행: 원가 "미정"을 읽지 못했습니다',
    '4행: 단가 수식의 값을 읽지 못했습니다',
    '4행: 원가 수식의 값을 읽지 못했습니다',
    '5행: 단가 "TBD"을(를) 읽지 못했습니다',
    '5행: 원가 값이 너무 커서 읽지 못했습니다',
    '6행: 단가 "1,150원"을 읽지 못했습니다',
  ]);
});

test('read: at most 30 row issues, then a count of the rest', () => {
  const result = readCatalog(rawTable(Array.from({ length: 35 }, (_, i) => ['', `p${i}`, '', '', '협의'])));
  assert.equal(result.rows.length, 35);
  assert.equal(result.issues.length, 31);
  assert.equal(result.issues[0], '2행: 단가 "협의"를 읽지 못했습니다');
  assert.equal(result.issues[29], '31행: 단가 "협의"를 읽지 못했습니다');
  assert.equal(result.issues[30], '그 밖에 읽지 못한 값이 5건 더 있습니다.');
});

test('read: 기준일 from date cells and from texts', () => {
  const dates = [
    [{ v: toDateSerial('2026-12-03'), isDate: true }, '2026-12-03'],
    ['2026.12.03', '2026-12-03'],
    ['2026/1/5', '2026-01-05'],
    ['2026. 12. 3.', '2026-12-03'],
    ['20261203', '2026-12-03'],
    [20261203, '2026-12-03'],
    [' 2026-11-20 ', '2026-11-20'],
    ['', ''],
    [null, ''],
  ];
  const result = readCatalog(rawTable(dates.map(([value], i) => ['', `d${i}`, '', '', 1, 1, '', '', value])));
  assert.deepEqual(result.rows.map((r) => r.date), dates.map(([, iso]) => iso));
  assert.deepEqual(result.issues, []);
  const bad = readCatalog(rawTable([
    ['', 'a', '', '', 1, 1, '', '', '2026-02-30'],
    ['', 'b', '', '', 1, 1, '', '', '작년'],
    ['', 'c', '', '', 1, 1, '', '', 46359],
  ]));
  assert.deepEqual(bad.rows.map((r) => r.date), ['', '', '']);
  assert.deepEqual(bad.issues, [
    '2행: 기준일 "2026-02-30"을 날짜로 읽지 못해 비워 두었습니다',
    '3행: 기준일 "작년"을 날짜로 읽지 못해 비워 두었습니다',
    '4행: 기준일 "46359"를 날짜로 읽지 못해 비워 두었습니다',
  ]);
});

test('read: 근거 등급 texts', () => {
  const result = readCatalog(rawTable(['확인', '추정', '가정', ' 추정 ', 'Estimated', '', '견적'].map((basis, i) => (
    ['', `b${i}`, '', '', 1, 1, basis]
  ))));
  assert.deepEqual(result.rows.map((r) => r.basis), ['confirmed', 'estimated', 'assumed', 'estimated', 'estimated', '', '']);
  assert.deepEqual(result.issues, ['8행: 근거 등급 "견적"을 확인·추정·가정으로 읽지 못해 비워 두었습니다']);
});

test('read: extra columns in column order, repeated headers numbered, columns without a header reported', () => {
  const raw = rawOf([{
    name: CATALOG_SHEET,
    grid: [
      ['품명', '단가', '메모', '메모', undefined, '비고', '비고', 2027],
      ['시험 품목 A', 1, '첫 메모', '둘째 메모', '머리글 없음', '비고 1', '비고 2', { v: toDateSerial('2027-01-04'), isDate: true }],
      ['가상 부품 B', 2, 12.5, undefined, undefined, undefined, '   ', true],
    ],
  }]);
  const result = readCatalog(raw);
  assert.deepEqual(result.extraHeaders, ['메모', '메모 (2)', '비고', '2027']);
  assert.deepEqual(result.rows, [
    row({ name: '시험 품목 A', price: 1, remark: '비고 1', extra: { 메모: '첫 메모', '메모 (2)': '둘째 메모', 비고: '비고 2', 2027: '2027-01-04' } }),
    row({ name: '가상 부품 B', price: 2, extra: { 메모: 12.5, 2027: 'TRUE' } }),
  ]);
  assert.deepEqual(result.issues, ['머리글이 없는 열(E)의 값은 읽지 않았습니다. 머리글을 넣으면 읽습니다.']);
  assert.deepEqual(result.losses, ['머리글 없는 열의 값 1칸이 지워집니다: E2 "머리글 없음"']);
  // what the program writes back reads the same again
  const again = roundTrip(result.rows, result.extraHeaders);
  assert.deepEqual(again, { rows: result.rows, extraHeaders: result.extraHeaders, issues: [], losses: [] });
});

test('read: no header row in the top 10 rows, and odd input, give the fixed issue without throwing', () => {
  const late = rawOf([{ name: CATALOG_SHEET, grid: [...Array.from({ length: 10 }, () => ['']), ['품명', '단가'], ['a', 1]] }]);
  const none = { rows: [], extraHeaders: [], issues: [NO_HEADER_ISSUE], losses: [] };
  assert.equal(NO_HEADER_ISSUE, '품목단가표에서 "품명"·"단가" 머리글을 찾지 못했습니다.');
  assert.deepEqual(readCatalog(late), none);
  assert.deepEqual(readCatalog(rawOf([{ name: CATALOG_SHEET, grid: [['품명', '수량'], ['a', 1]] }])), none);
  for (const odd of [null, undefined, 7, {}, { sheets: 'x' }, { sheets: [null, { name: 'a' }, { cells: {}, maxRow: 1 }] }]) {
    assert.deepEqual(readCatalog(odd), none);
  }
  // row 10 is still in reach
  const tenth = rawOf([{ name: CATALOG_SHEET, grid: [...Array.from({ length: 9 }, () => ['']), ['품명', '단가'], ['a', 1]] }]);
  assert.deepEqual(readCatalog(tenth).rows, [row({ name: 'a', price: 1 })]);
});

// ---------------------------------------------------------------------------------------------------------------------
// losses: what writing the file back would drop or change (the program then does not write it)

/** A picture as readXlsx lists it. */
const picture = (sheet, r, c) => ({
  sheet, name: `image${r}${c}.png`, mime: 'image/png', bytes: new Uint8Array(8), r, c,
});

test('losses: a file the program wrote has none — also an empty list and extra headers that look like known ones', () => {
  assert.deepEqual(roundTrip(sampleRows(), ['메모', '수량']).losses, []);
  assert.deepEqual(roundTrip([]).losses, []);
  const lookalike = [row({ name: '시험 품목 A', price: 1000, extra: { 규격: 'Ø50', 단가: 5, 기준일: '2026-11-20' } })];
  assert.deepEqual(roundTrip(lookalike, ['규격', '단가', '기준일']), {
    rows: lookalike, extraHeaders: ['규격', '단가', '기준일'], issues: [], losses: [],
  });
});

test('losses: other sheets that hold something are named (hidden ones marked); 안내, empty sheets and the table are not', () => {
  const raw = rawOf([
    { name: '공급사', grid: [['가상전자(주)', '견적 담당 부서']] },
    { name: CATALOG_SHEET, grid: [['품명', '단가'], ['시험 품목 A', 1]] },
    { name: '빈 시트', grid: [['', '   ']] },
    { name: GUIDE_SHEET, grid: [['손으로 고친 안내']] },
    { name: '계산', hidden: true, grid: [[undefined, { v: 3, f: '1+2' }]] },
  ]);
  const result = readCatalog(raw);
  assert.deepEqual(result.rows, [row({ name: '시험 품목 A', price: 1 })]);
  assert.deepEqual(result.losses, ['다른 시트 2개가 지워집니다: 공급사, 계산(숨김)']);
  const many = rawOf([
    { name: CATALOG_SHEET, grid: [['품명', '단가'], ['a', 1]] },
    ...Array.from({ length: 7 }, (_, i) => ({ name: `메모${i + 1}`, grid: [['가상 메모']] })),
  ]);
  assert.deepEqual(readCatalog(many).losses, ['다른 시트 7개가 지워집니다: 메모1, 메모2, 메모3, 메모4, 메모5 외 2개']);
  // the table is on another sheet: the sheet named 품목단가표 is replaced, so its content counts
  const elsewhere = rawOf([
    { name: CATALOG_SHEET, grid: [['이 시트에는 설명만 있습니다']] },
    { name: '목록', grid: [['품명', '단가'], ['a', 1]] },
  ]);
  assert.deepEqual(readCatalog(elsewhere).losses, ['다른 시트 1개가 지워집니다: 품목단가표']);
});

test('losses: values above the header, in columns without a header and in rows without 품명 (the first rows listed)', () => {
  const raw = rawOf([{
    name: CATALOG_SHEET,
    grid: [
      ['가상 단가표 (참고용) — 사내 검토용으로만 씁니다'],
      [...CATALOG_HEADERS],
      ['■ 센서류'],
      ['', '가상 근접 센서', '', 'EA', 85, ...Array(5).fill(undefined), '머리글 없는 메모'],
      [undefined, '  ', ...Array(7).fill(undefined), '※ 위 단가는 부가세 별도'],
      ['', '', '   '],
    ],
  }]);
  const result = readCatalog(raw);
  assert.deepEqual(result.rows, [row({ name: '가상 근접 센서', unit: 'EA', price: 85000 })]);
  assert.deepEqual(result.losses, [
    '머리글 위·머리글 없는 열·품명 없는 행의 값 4칸이 지워집니다: A1 "가상 단가표 (참고용) — 사내 검토…", A3 "■ 센서류", '
      + 'K4 "머리글 없는 메모" 외 1칸',
  ]);
  assert.deepEqual(result.issues, ['머리글이 없는 열(K)의 값은 읽지 않았습니다. 머리글을 넣으면 읽습니다.']);
  // only rows without 품명: each row is listed once, by its first cell
  const nameless = readCatalog(rawTable([
    ['구동', '', 'Ø50', 'EA', 300],
    ['', '시험 품목 A', '', 'EA', 1],
    ['', '', '', '', { v: 0, f: '0' }],
  ]));
  assert.deepEqual(nameless.losses, ['품명 없는 행의 값 5칸이 지워집니다: A2 "구동", E4 "0" 외 3칸']);
});

test('losses: formulas whose value the program keeps are counted once, as formulas', () => {
  const result = readCatalog(rawTable([
    ['', '시험 품목 A', '', 'EA', { v: 1150, f: 'C9*1.1' }, 820, '', '', '', { v: '참고', sharedFormula: true }],
    ['', { v: '가상 부품 B', f: '"가상 부품 "&"B"' }, '', 'SET', 2],
    ['', '시험 품목 C', '', 'EA', { v: 3, f: '1+2' }],
    ['', '시험 품목 D', '', 'EA', { v: 4, f: '2+2' }],
    [{ v: '■ 소계', f: '"■ 소계"' }, '', '', '', { v: 3150, f: 'SUM(E2:E3)' }],
  ]));
  assert.deepEqual(result.rows.map((r) => [r.name, r.price, r.remark]), [
    ['시험 품목 A', 1150000, '참고'], ['가상 부품 B', 2000, ''], ['시험 품목 C', 3000, ''], ['시험 품목 D', 4000, ''],
  ]);
  assert.deepEqual(result.losses, [
    '품명 없는 행의 값 2칸이 지워집니다: A6 "■ 소계" 외 1칸',
    '수식 5칸이 값으로 바뀝니다: E2, J2, B3 외 2칸',
  ]);
  assert.deepEqual(result.issues, []);
  // a formula in the header row is one too
  const header = rawTable([['시험 품목 A', 1]], ['품명', { v: '단가', f: '"단가"' }]);
  assert.deepEqual(readCatalog(header).losses, ['수식 1칸이 값으로 바뀝니다: B1']);
});

test('losses: values the reader could not take over — amounts, 근거 등급, 기준일, error values, formulas without a value', () => {
  const result = readCatalog(rawTable([
    ['', '시험 품목 A', '', 'EA', '별도협의', true, '견적', '', '작년', '', null],
    ['', '시험 품목 B', null, 'EA', ',', 1e300, '', '', 46359],
  ], [...CATALOG_HEADERS, '메모']));
  assert.deepEqual(result.rows.map((r) => [r.spec, r.price, r.cost, r.basis, r.date, r.extra]), [
    ['', null, null, '', '', {}], ['', null, null, '', '', {}],
  ]);
  assert.deepEqual(result.losses, ['읽지 못한 값 9칸이 빈칸이 됩니다: E2 "별도협의", F2 "TRUE", G2 "견적" 외 6칸']);
  // what an error value and a formula without a stored value are shown as
  const odd = readCatalog(rawTable([['', 'a', null, '', { v: null, f: 'C99*1.1' }, { v: null, sharedFormula: true }]]));
  assert.deepEqual(odd.losses, ['읽지 못한 값 3칸이 빈칸이 됩니다: C2 (오류), E2 "=C99*1.1", F2 (수식)']);
  assert.deepEqual(odd.issues, ['2행: 단가 수식의 값을 읽지 못했습니다', '2행: 원가 수식의 값을 읽지 못했습니다']);
  // an amount rounded to whole won is reported as an issue, it is no loss
  assert.deepEqual(readCatalog(rawTable([['', 'r', '', '', 1.0005]])).losses, []);
});

test('losses: pictures, on any sheet', () => {
  const raw = rawTable([['', '시험 품목 A', '', 'EA', 1]]);
  raw.images = [picture(CATALOG_SHEET, 0, 11), picture(GUIDE_SHEET, 0, 0)];
  assert.deepEqual(readCatalog(raw).losses, ['그림 2개가 지워집니다']);
});

test('losses: one line per kind, always in the same order', () => {
  const raw = rawOf([
    { name: '메모', grid: [['가상 메모']] },
    {
      name: CATALOG_SHEET,
      grid: [[...CATALOG_HEADERS], ['', '시험 품목 A', '', 'EA', '협의', { v: 820, f: 'E9' }], ['■ 센서류']],
    },
  ]);
  raw.images = [picture('메모', 1, 0)];
  assert.deepEqual(readCatalog(raw).losses, [
    '다른 시트 1개가 지워집니다: 메모',
    '품명 없는 행의 값 1칸이 지워집니다: A3 "■ 센서류"',
    '수식 1칸이 값으로 바뀝니다: F2',
    '읽지 못한 값 1칸이 빈칸이 됩니다: E2 "협의"',
    '그림 1개가 지워집니다',
  ]);
});

// ---------------------------------------------------------------------------------------------------------------------
// merging

test('mergeCatalog: rows without a match are appended and decide is not asked', () => {
  const calls = [];
  const rows = [row({ name: '시험 품목 A', unit: 'EA', price: 1000 })];
  const incoming = [row({ name: '가상 부품 B', unit: 'EA', price: 2000 }), row({ name: '시험 품목 A', unit: 'SET', price: 3000 })];
  const result = mergeCatalog(rows, incoming, (...args) => { calls.push(args); return 'skip'; });
  assert.deepEqual(calls, []);
  assert.deepEqual(result, { rows: [...rows, ...incoming], added: 2, updated: 0 });
});

test('mergeCatalog: update, add and skip on a key match (name, spec, unit compared loosely)', () => {
  const rows = [
    row({ category: '구동', name: '구동부  재조립', spec: '3.7kW 모터', unit: 'SET', price: 1150000, cost: 900000,
      basis: 'confirmed', source: '옛 견적', date: '2026-01-05', remark: '옛 비고', extra: { 메모: '유지' } }),
    row({ name: '구동부 재조립', spec: '3.7kW 모터', unit: 'set', price: 1, remark: '중복 행' }),
  ];
  const incoming = row({ name: '구동부 재조립', spec: '3.7KW 모터', unit: 'SET', price: 1200000, cost: null,
    basis: 'estimated', source: '새 견적 R0 · 가상상사', date: '2026-12-03', remark: '' });
  const seen = [];
  const updated = mergeCatalog(rows, [incoming], (existing, inc) => { seen.push([existing, inc]); return 'update'; });
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], [rows[0], incoming]);
  assert.deepEqual(updated, {
    rows: [
      { ...rows[0], price: 1200000, cost: null, basis: 'estimated', source: '새 견적 R0 · 가상상사', date: '2026-12-03', remark: '' },
      rows[1],
    ],
    added: 0,
    updated: 1,
  });
  assert.deepEqual(mergeCatalog(rows, [incoming], () => 'add'), { rows: [...rows, incoming], added: 1, updated: 0 });
  assert.deepEqual(mergeCatalog(rows, [incoming], () => 'skip'), { rows, added: 0, updated: 0 });
  assert.deepEqual(mergeCatalog(rows, [incoming], () => undefined), { rows, added: 0, updated: 0 });
  assert.deepEqual(mergeCatalog(rows, [incoming]), { rows, added: 0, updated: 0 }, 'no decide: matches are skipped');
});

test('mergeCatalog: later rows see earlier updates; incoming rows that only match each other are all appended', () => {
  const rows = [row({ name: 'a', unit: 'EA', price: 1 })];
  const decided = [];
  const result = mergeCatalog(rows, [
    row({ name: 'a', unit: 'EA', price: 2 }),
    row({ name: 'a', unit: 'EA', price: 3 }),
    row({ name: 'n', unit: 'EA', price: 4 }),
    row({ name: 'n', unit: 'EA', price: 5 }),
    row({ name: '  ', unit: 'EA', price: 6 }),
  ], (existing, inc) => { decided.push([existing.price, inc.price]); return 'update'; });
  assert.deepEqual(decided, [[1, 2], [2, 3]]);
  assert.deepEqual(result.rows.map((r) => [r.name, r.price]), [['a', 3], ['n', 4], ['n', 5]]);
  assert.deepEqual([result.added, result.updated], [2, 2]);
});

test('mergeCatalog: nothing given is changed and the result shares no row object with the input', () => {
  const rows = deepFreeze([row({ name: 'a', unit: 'EA', price: 1, extra: { 메모: 'x' } }), row({ name: 'b', price: 2 })]);
  const incoming = deepFreeze([row({ name: 'a', unit: 'EA', price: 9 }), row({ name: 'c', price: 3, extra: { 메모: 'y' } })]);
  const before = structuredClone({ rows, incoming });
  const result = mergeCatalog(rows, incoming, () => 'update');
  assert.deepEqual({ rows, incoming }, before);
  assert.notEqual(result.rows, rows);
  result.rows.forEach((r) => {
    assert.ok(!rows.includes(r) && !incoming.includes(r));
    assert.ok(![...rows, ...incoming].some((input) => input.extra === r.extra));
  });
  result.rows[0].extra.메모 = 'changed';
  assert.equal(rows[0].extra.메모, 'x');
  assert.deepEqual(mergeCatalog(null, null, null), { rows: [], added: 0, updated: 0 });
});

// ---------------------------------------------------------------------------------------------------------------------
// quote rows

test('catalogRowFromQuoteRow: an item row, an M/D row, a note row', () => {
  const quote = sampleQuote();
  const r4 = quote.groups[1].rows[1];
  r4.cost = { unitCost: null, parts: { material: 300000, machining: 200000, purchased: 100000, assembly: 50000, outsourced: 0, expense: 20000 } };
  r4.remark = ' 현장 확인 ';
  const totals = computeTotals(quote);
  const line = (gi, ri) => totals.groups[gi].rows[ri];
  const source = '조립라인 컨베이어 이설 공사 R0 · 테스트산업(주)';
  assert.deepEqual(catalogRowFromQuoteRow(r4, line(1, 1), quote, { today: '2026-12-05' }), row({
    name: '구동부 재조립', spec: '3.7kW 모터', unit: 'SET', price: 1150000, cost: 670000, basis: 'estimated', source,
    date: '2026-12-05', remark: '현장 확인',
  }));
  const r1 = quote.groups[0].rows[0];
  r1.cost = { unitCost: 210000, parts: null };
  assert.deepEqual(catalogRowFromQuoteRow(r1, line(0, 0), quote, { today: '2026-12-05' }), row({
    name: '기구 설계', spec: '2인 5일', unit: 'M/D', price: 300000, cost: 210000, basis: 'confirmed', source,
    date: '2026-12-05',
  }));
  // without the totals line the M/D text is worked out from the row
  assert.equal(catalogRowFromQuoteRow(r1, null, quote, { today: '2026-12-05' }).spec, '2인 5일');
  assert.equal(catalogRowFromQuoteRow(newNoteRow('설명'), null, quote), null);
  assert.equal(catalogRowFromQuoteRow(null, null, quote), null);
  // no cost -> null; a later revision shows its number; no usable today -> this computer's date
  quote.meta.rev = 2;
  const r3 = catalogRowFromQuoteRow(quote.groups[1].rows[0], line(1, 0), quote, { today: '어제' });
  assert.equal(r3.cost, null);
  assert.equal(r3.source, '조립라인 컨베이어 이설 공사 R2 · 테스트산업(주)');
  assert.match(r3.date, /^\d{4}-\d{2}-\d{2}$/);
});

test('register: quote rows -> merge -> workbook -> read again', () => {
  const quote = sampleQuote();
  const totals = computeTotals(quote);
  const incoming = quote.groups.flatMap((group, gi) => group.rows.map((r, ri) => (
    catalogRowFromQuoteRow(r, totals.groups[gi].rows[ri], quote, { today: '2026-12-03' })
  )));
  const existing = roundTrip([row({ category: '구동', name: '구동부 재조립', spec: '3.7kW 모터', unit: 'SET', price: 1130000 })]);
  const merged = mergeCatalog(existing.rows, incoming, () => 'update');
  assert.deepEqual([merged.added, merged.updated], [4, 1]);
  const read = roundTrip(merged.rows, existing.extraHeaders);
  assert.deepEqual(read.issues, []);
  assert.deepEqual(read.losses, []);
  assert.deepEqual(read.rows, merged.rows);
  assert.deepEqual(read.rows[0], row({
    category: '구동', name: '구동부 재조립', spec: '3.7kW 모터', unit: 'SET', price: 1150000, basis: 'estimated',
    source: '조립라인 컨베이어 이설 공사 R0 · 테스트산업(주)', date: '2026-12-03',
  }));
});

test('5,000 rows: build, write and read in under 5 s', () => {
  const rows = Array.from({ length: 5000 }, (_, i) => row({
    category: `분류 ${i % 7}`, name: `시험 품목 ${i}`, spec: `Ø${i % 90} × ${i}`, unit: 'EA', price: 1000 + i * 37,
    cost: i % 3 === 0 ? null : 800 + i * 29, basis: ['confirmed', 'estimated', 'assumed', ''][i % 4],
    source: `가상 견적 R${i % 3}`, date: '2026-11-20', remark: i % 5 === 0 ? '비고' : '', extra: { 메모: `m${i}` },
  }));
  const start = performance.now();
  const result = roundTrip(rows, ['메모']);
  const ms = performance.now() - start;
  assert.ok(ms < 5000, `took ${Math.round(ms)} ms`);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.losses, []);
  assert.equal(result.rows.length, 5000);
  assert.deepEqual(result.rows[4321], rows[4321]);
  assert.deepEqual(result.rows.at(-1), rows.at(-1));
});
