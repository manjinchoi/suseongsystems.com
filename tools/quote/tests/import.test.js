// Importing quotation workbooks (xlsx/import-quote.js): the hand-made files of tools/quote/fixtures (written by
// make_fixtures.py), workbooks of this program read back, and broken or unusual files. All data is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importQuote, applyImportChoices } from '../../../quote/js/xlsx/import-quote.js';
import { readXlsx } from '../../../quote/js/xlsx/read.js';
import { writeXlsx, XLSX_APPLICATION } from '../../../quote/js/xlsx/write.js';
import { buildQuoteWorkbook } from '../../../quote/js/sheet/build-quote.js';
import { newWorkbook, newSheet, put } from '../../../quote/js/sheet/spec.js';
import { computeTotals, resolveNotes } from '../../../quote/js/core/calc.js';
import { newItemRow, newMdRow, normaliseQuote } from '../../../quote/js/core/model.js';
import { sampleQuote, sampleSettings } from './helpers.js';

const FIXTURES = new URL('../fixtures/', import.meta.url);
const NOW = new Date('2026-12-03T00:30:00.000Z');
const OPTIONS = Object.freeze({ fileName: '기존 견적서.xlsx', settings: sampleSettings(), userName: '시험 사용자', now: NOW });
const BUILD = Object.freeze({
  company: sampleSettings().company,
  logo: null,
  seal: null,
  draft: false,
  now: '2026-12-03T00:30:00.000Z',
  revisionLines: [],
});

const NOTES = [
  '▷ 인건비는 M/D(투입 인원 × 작업 일수) 기준이며 단가는 300,000원/일입니다.',
  '▷ 부가가치세 별도',
];
const LABELS = ['1. 소계', '2. 소계', '3. 소계', '직접비', '관리비', '기업이윤', '소계', '合計金額'];

const fixtureBytes = new Map();
/** A fixture read by the real reader (a new object every time, so tests may change it). */
function fixture(name) {
  if (!fixtureBytes.has(name)) fixtureBytes.set(name, readFileSync(new URL(`legacy-${name}.xlsx`, FIXTURES)));
  return readXlsx(new Uint8Array(fixtureBytes.get(name)));
}

const run = (raw, options = {}) => importQuote(raw, { ...OPTIONS, ...options });

/** Groups without ids and grounds: what a reader of the quote sees. */
function shape(quote) {
  return quote.groups.map((group) => ({
    name: group.name,
    spec: group.spec,
    remark: group.remark,
    lump: group.lump,
    rows: group.rows.map(({ id, basis, source, recheck, cost, ref, ...row }) => row),
  }));
}

const unequal = (result) => result.comparisons.filter((line) => !line.equal).map((line) => line.label);

// ---- cells of a raw workbook ----------------------------------------------------------------------------------

function decode(a1) {
  const m = /^([A-Z]+)(\d+)$/.exec(a1);
  let c = 0;
  for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
  return [Number(m[2]) - 1, c - 1];
}

const sheetNamed = (raw, name) => raw.sheets.find((sheet) => sheet.name === name);

/** Puts a cell (fields over a plain text/number cell) or removes it (null). */
function setCell(sheet, a1, cell) {
  const [r, c] = decode(a1);
  if (cell === null) {
    sheet.cells.delete(`${r},${c}`);
    return;
  }
  sheet.cells.set(`${r},${c}`, { v: null, f: null, sharedFormula: false, fmtCode: 'General', isDate: false, ...cell });
  sheet.maxRow = Math.max(sheet.maxRow, r);
  sheet.maxCol = Math.max(sheet.maxCol, c);
}

function addMerge(sheet, range) {
  const [from, to] = range.split(':').map(decode);
  sheet.merges.push({ r1: from[0], c1: from[1], r2: to[0], c2: to[1] });
}

/** Every number in a value is finite (no NaN or Infinity anywhere in a quote). */
function finiteEverywhere(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(finiteEverywhere);
  if (value !== null && typeof value === 'object') return Object.values(value).every(finiteEverywhere);
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Hand-made files on the old standard form
// ---------------------------------------------------------------------------------------------------------------

const normal = run(fixture('normal'));

test('legacy-normal: every amount matches and the rows come back with their units', () => {
  assert.equal(normal.status, 'match');
  assert.equal(normal.reason, '');
  assert.deepEqual(normal.issues, []);
  assert.deepEqual(normal.unparsed, []);
  assert.deepEqual(shape(normal.quote), [
    {
      name: '설계', spec: 'M/D 기준', remark: '', lump: false, rows: [
        { kind: 'md', name: '기구 설계', people: 2, daysMilli: 5000, price: 300000, mdRateName: '기본', remark: '' },
        { kind: 'md', name: '제어 설계', people: 1, daysMilli: 6000, price: 300000, mdRateName: '기본', remark: '' },
      ],
    },
    {
      name: '제작', spec: '컨베이어 L=18m', remark: '', lump: false, rows: [
        { kind: 'item', name: '분리·이동', spec: '', qtyMilli: 1000, unit: '식', price: 6400000, remark: '' },
        { kind: 'item', name: '구동부 재조립', spec: '3.7kW 모터', qtyMilli: 3000, unit: 'SET', price: 1150000, remark: '' },
        { kind: 'item', name: '지지 프레임 보강', spec: '', qtyMilli: 4000, unit: 'EA', price: 780000, remark: '' },
      ],
    },
    {
      name: '현장 가설', spec: '작업 발판 외', remark: '', lump: true, rows: [
        { kind: 'item', name: '현장 가설', spec: '', qtyMilli: 1000, unit: '식', price: 1700000, remark: '' },
      ],
    },
  ]);
  assert.deepEqual(normal.comparisons.map((line) => line.label), LABELS);
  assert.deepEqual(normal.comparisons.map((line) => line.fileWon),
    [4800000, 12970000, 1700000, 19470000, 584100, 1362900, 21417000, 21000000]);
  assert.ok(normal.comparisons.every((line) => line.equal && line.fileWon === line.calcWon));
  const totals = computeTotals(normal.quote);
  assert.equal(totals.directWon, 19470000);
  assert.equal(totals.mgmtWon, 584100);
  assert.equal(totals.profitWon, 1362900);
  assert.equal(totals.sumWon, 21417000);
  assert.equal(totals.totalWon, 21000000);
});

test('legacy-normal: header, rates, rounding, notes and import facts', () => {
  const q = normal.quote;
  assert.deepEqual(q.header, {
    customer: '테스트산업(주)',
    attention: '홍길동 책임 (생산기술팀)',
    project: '조립라인 컨베이어 이설 공사',
    delivery: '발주 후 8주',
    place: '귀사 공장',
    payment: '계약금 30%, 잔금 70%',
    validity: '30일',
    date: '2026-12-03',
  });
  assert.deepEqual(q.pricing, {
    mgmtRate: 3,
    profitRate: 7,
    adjust: { mode: 'round', unit: 1000000, manualTotal: null, label: '조정' },
    detailUnit: 1000,
    tailRows: false,
  });
  assert.deepEqual(q.notes, NOTES);
  assert.deepEqual(q.meta, {
    createdAt: NOW.toISOString(), createdBy: '시험 사용자', savedAt: NOW.toISOString(), savedBy: '시험 사용자',
    status: 'imported', rev: 0,
  });
  assert.deepEqual([q.risks, q.acks, q.manualChecks, q.revisions], [[], {}, { drawingQty: null, printCheck: null }, []]);
  assert.deepEqual(q.importInfo, {
    sourceName: '기존 견적서.xlsx', importedAt: NOW.toISOString(), comparisons: normal.comparisons, issues: [],
  });
});

test('imported rows are estimates to check again, with the file as their source', () => {
  for (const group of normal.quote.groups) {
    for (const row of group.rows) {
      assert.equal(row.basis, 'estimated');
      assert.equal(row.recheck, true);
      assert.equal(row.cost, null);
      assert.deepEqual(row.source, { type: 'import', label: '기존 견적서.xlsx', date: '2026-12-03' });
      assert.match(row.id, /\S/);
    }
  }
  const ids = normal.quote.groups.flatMap((group) => [group.id, ...group.rows.map((row) => row.id)]);
  assert.equal(new Set(ids).size, ids.length);
});

test('the imported quote passes normaliseQuote unchanged', () => {
  for (const name of ['normal', 'overwritten', 'text-rows', 'openpyxl-nocache']) {
    const { quote } = run(fixture(name));
    const checked = normaliseQuote(quote);
    assert.equal(checked.ok, true, name);
    assert.deepEqual(checked.quote, quote, name);
  }
});

test('legacy-inserted-rows: nothing at the usual addresses, the same quote', () => {
  const moved = run(fixture('inserted-rows'));
  assert.equal(moved.status, 'match');
  assert.deepEqual(shape(moved.quote), shape(normal.quote));
  assert.deepEqual(moved.quote.header, normal.quote.header);
  assert.deepEqual(moved.quote.pricing, normal.quote.pricing);
  assert.deepEqual(moved.quote.notes, NOTES);
  assert.deepEqual(moved.comparisons, normal.comparisons);
});

test('legacy-openpyxl-nocache: formulas without cached values are worked out', () => {
  const raw = fixture('openpyxl-nocache');
  assert.equal(sheetNamed(raw, '견적갑').cells.get('31,7').v, null, 'the fixture has no cached values');
  const result = run(raw);
  assert.equal(result.status, 'match');
  assert.deepEqual(result.issues, []);
  assert.deepEqual(shape(result.quote), shape(normal.quote));
  assert.deepEqual(result.comparisons, normal.comparisons);
});

test('legacy-overwritten: numbers typed over formulas show as differences', () => {
  const result = run(fixture('overwritten'));
  assert.equal(result.status, 'diff');
  assert.deepEqual(unequal(result), ['2. 소계', '직접비', '관리비', '기업이윤', '소계', '合計金額']);
  const line = (label) => result.comparisons.find((entry) => entry.label === label);
  assert.deepEqual(line('2. 소계'), { label: '2. 소계', fileWon: 12870000, calcWon: 12970000, equal: false });
  assert.deepEqual(line('合計金額'), { label: '合計金額', fileWon: 21000000, calcWon: 21417000, equal: false });
  assert.deepEqual(result.quote.pricing.adjust, { mode: 'manual', unit: 1000000, manualTotal: 21000000, label: '조정' });
  assert.equal(computeTotals(result.quote).totalWon, 21000000, 'the quote keeps the typed total');
  assert.deepEqual(result.issues, ['合計金額이 수식 없이 숫자로 적혀 있어 직접 입력한 합계로 들여왔습니다']);
  assert.deepEqual(shape(result.quote), shape(normal.quote), 'the rows are those of the detail sheet');
});

test('legacy-direct-row: a cover line with quantity 2 becomes one lump of its amount', () => {
  const result = run(fixture('direct-row'));
  assert.equal(result.status, 'match');
  assert.deepEqual(result.issues, ['갑지 수량이 1이 아닌 줄을 일식으로 들여왔습니다 (18행)']);
  assert.deepEqual(shape(result.quote)[2], shape(normal.quote)[2]);
});

test('legacy-text-rows: rows the table does not explain come back as unparsed', () => {
  const result = run(fixture('text-rows'));
  assert.equal(result.status, 'match');
  assert.deepEqual(result.unparsed.map(({ row, suggested, afterRows, groupIndex, sheet }) => (
    { row, suggested, afterRows, groupIndex, sheet })), [
    { row: 9, suggested: 'note', afterRows: 1, groupIndex: 1, sheet: '내역서' },
    { row: 11, suggested: 'note', afterRows: 2, groupIndex: 1, sheet: '내역서' },
    { row: 12, suggested: 'discard', afterRows: 2, groupIndex: 1, sheet: '내역서' },
  ]);
  assert.equal(result.unparsed[0].text, '※ 기존 컨베이어 철거·반출은 귀사 범위');
  assert.equal(result.unparsed[1].text, '(모터는 기존품 재사용)');
  assert.match(result.unparsed[2].text, /^예비 부품 \/ EA \/ 2/);
  assert.deepEqual(shape(result.quote), shape(normal.quote), 'no row was made up from them');
});

test('applyImportChoices puts notes back where they stood and changes nothing else', () => {
  const result = run(fixture('text-rows'));
  const before = structuredClone(result);

  const chosen = applyImportChoices(result, { 0: 'note', 1: 'discard', 2: 'discard' });
  const rows = chosen.groups[1].rows;
  assert.equal(rows.length, 4);
  assert.equal(rows[1].kind, 'note');
  assert.equal(rows[1].text, '※ 기존 컨베이어 철거·반출은 귀사 범위');
  assert.deepEqual(rows.filter((row) => row.kind !== 'note').map((row) => row.name),
    ['분리·이동', '구동부 재조립', '지지 프레임 보강']);
  assert.deepEqual(chosen.groups[0], result.quote.groups[0]);
  assert.equal(normaliseQuote(chosen).ok, true);

  // without choices the suggestions count: two notes, each after the rows it followed
  const suggested = applyImportChoices(result);
  assert.deepEqual(suggested.groups[1].rows.map((row) => row.kind === 'note' ? row.text : row.name), [
    '분리·이동', '※ 기존 컨베이어 철거·반출은 귀사 범위', '구동부 재조립', '(모터는 기존품 재사용)', '지지 프레임 보강',
  ]);
  // a Map works as well; every line discarded leaves the quote as it was
  const none = applyImportChoices(result, new Map([[0, 'discard'], [1, 'discard'], [2, 'discard']]));
  assert.deepEqual(none, result.quote);
  assert.notEqual(none, result.quote);
  assert.deepEqual(result, before, 'the result is not changed');
  assert.equal(applyImportChoices({ status: 'unreadable', quote: null }), null);
});

test('applyImportChoices: lines before the first group go to the first group that takes rows', () => {
  const result = structuredClone(run(fixture('text-rows')));
  result.unparsed = [
    { sheet: '내역서', row: 3, text: '※ 맨 앞의 설명', suggested: 'note', groupIndex: -1, afterRows: 0 },
    { sheet: '내역서', row: 20, text: '※ 일식 그룹 뒤', suggested: 'note', groupIndex: 2, afterRows: 1 },
  ];
  const chosen = applyImportChoices(result);
  assert.deepEqual(chosen.groups[0].rows.slice(0, 3).map((row) => row.text ?? row.name),
    ['※ 맨 앞의 설명', '※ 일식 그룹 뒤', '기구 설계']);
  assert.equal(chosen.groups[2].rows.length, 1, 'a lump group takes no note');
});

// ---------------------------------------------------------------------------------------------------------------
// Workbooks of this program read back
// ---------------------------------------------------------------------------------------------------------------

/** build -> write -> read -> import */
function roundTrip(quote, opts = {}, options = {}) {
  const totals = computeTotals(quote);
  const raw = readXlsx(writeXlsx(buildQuoteWorkbook(quote, totals, { ...BUILD, ...opts })));
  assert.equal(raw.application, XLSX_APPLICATION);
  return { result: run(raw, options), totals };
}

function adjusted(adjust) {
  const q = sampleQuote();
  q.pricing.adjust = { ...q.pricing.adjust, ...adjust };
  return q;
}

function manyGroups(n) {
  const q = sampleQuote();
  q.groups = Array.from({ length: n }, (_, i) => ({
    id: `g${i + 1}`,
    name: `가상 공정 ${i + 1}`,
    spec: '',
    remark: '',
    lump: false,
    rows: [newItemRow({ id: `r${i + 1}`, name: `시험 품목 ${i + 1}`, qtyMilli: 1000, unit: 'EA', price: 100000 * (i + 1) })],
  }));
  return q;
}

function withLumpAndNote() {
  const q = sampleQuote();
  q.groups[1].rows.splice(2, 0, { id: 'n1', kind: 'note', text: '※ 설명 행: 가상 부품 B는 기존 부품을 다시 쓰는 조건입니다.' });
  q.groups.push({
    id: 'g3', name: '현장 가설', spec: '작업 발판 외', remark: '', lump: true,
    rows: [newItemRow({ id: 'r6', name: '현장 가설', spec: '작업 발판 외', qtyMilli: 1000, unit: '식', price: 1700000 })],
  });
  return q;
}

test('round trip: workbooks of this program come back as the same quote', () => {
  const tail = sampleQuote();
  tail.pricing.tailRows = true;
  const won = sampleQuote();
  won.pricing.detailUnit = 1;
  const decimal = sampleQuote();
  decimal.groups[0].rows[0] = newItemRow({ id: 'r1', name: '가상 부품 B', spec: 'SS400', qtyMilli: 2500, unit: 'SET', price: 400500 });
  decimal.groups[1].rows[1].qtyMilli = 1250;
  const variants = [
    ['Q1', sampleQuote()],
    ['13 groups', manyGroups(13)],
    ['tail rows', tail],
    ['typed total', adjusted({ mode: 'manual', manualTotal: 18000000 })],
    ['typed total with its own label', adjusted({ mode: 'manual', manualTotal: 19500000, label: '특별 할인' })],
    ['won', won],
    ['decimals', decimal],
    ['lump group and note row', withLumpAndNote()],
    ['R1', sampleQuote(), { revisionLines: ['R1 가상 변경'] }],
    ['draft, no rounding', adjusted({ mode: 'none' }), { draft: true }],
    ['rounded down to 10,000', adjusted({ mode: 'floor', unit: 10000 })],
    ['rounded up to 1,000', adjusted({ mode: 'ceil', unit: 1000 })],
  ];
  for (const [name, quote, opts] of variants) {
    const { result, totals } = roundTrip(quote, opts);
    assert.equal(result.status, 'match', name);
    assert.deepEqual(result.issues, [], name);
    assert.deepEqual(result.unparsed, [], name);
    assert.deepEqual(shape(result.quote), shape(quote), name);
    assert.deepEqual(result.quote.pricing, quote.pricing, name);
    assert.deepEqual(result.quote.header, quote.header, name);
    assert.deepEqual(result.quote.notes, resolveNotes(quote, totals).lines, name);
    assert.equal(computeTotals(result.quote).totalWon, totals.totalWon, name);
    assert.deepEqual(normaliseQuote(result.quote).quote, result.quote, name);
  }
});

test('round trip: draft rows without price or quantity stay rows', () => {
  const q = sampleQuote();
  q.groups[1].rows.push(newItemRow({ id: 'x1', name: '미정 품목', spec: '협의', qtyMilli: 2000, unit: 'EA', price: null }));
  q.groups[1].rows.push(newItemRow({ id: 'x2', name: '수량 미정', spec: '', qtyMilli: null, unit: '', price: 50000 }));
  q.groups[0].rows.push(newMdRow({ init: { id: 'x3', name: '시운전', people: 2, daysMilli: 3000, price: null } }));
  const { result } = roundTrip(q);
  assert.equal(result.status, 'match');
  assert.deepEqual(result.unparsed, []);
  assert.deepEqual(shape(result.quote), shape(q));
});

test('round trip: empty groups, empty header fields and notes with an empty line', () => {
  const q = sampleQuote();
  q.groups.splice(1, 0, { id: 'gE', name: '', spec: '', remark: '', lump: false, rows: [] });
  q.groups.push({ id: 'gN', name: '빈 그룹', spec: '', remark: '비고 예시', lump: false, rows: [] });
  Object.assign(q.header, { customer: '', attention: '', delivery: '', place: '', payment: '', validity: '', date: '' });
  q.notes = ['▷ 위', '', '▷ 아래'];
  const { result } = roundTrip(q);
  assert.equal(result.status, 'match');
  assert.deepEqual(shape(result.quote), shape(q));
  assert.deepEqual(result.quote.header, q.header, 'the company block right of the lines is not read as a value');
  assert.deepEqual(result.quote.notes, ['▷ 위', '', '▷ 아래']);
  assert.deepEqual(result.issues, ['견적일을 읽지 못했습니다']);
});

test('round trip: the notes stop at the revision block', () => {
  const q = sampleQuote();
  q.notes = ['▷ 첫째 줄', '▷ 둘째 줄', '▷ 셋째 줄', '▷ 넷째 줄', '▷ 다섯째 줄', '▷ 여섯째 줄'];
  const { result } = roundTrip(q, { revisionLines: ['R1 가상 변경', 'R2 가상 변경'] });
  assert.equal(result.status, 'match');
  assert.deepEqual(result.quote.notes, q.notes);
});

test('the settings give the M/D rate names and the unit of totals that are not rounded', () => {
  const settings = { ...sampleSettings(), mdRates: [{ name: '설계 인건비', price: 300000 }], adjust: { mode: 'none', unit: 10000 } };
  const { result } = roundTrip(adjusted({ mode: 'none' }), {}, { settings });
  assert.equal(result.quote.groups[0].rows[0].mdRateName, '설계 인건비');
  assert.deepEqual(result.quote.pricing.adjust, { mode: 'none', unit: 10000, manualTotal: null, label: '조정' });
  const bare = run(fixture('normal'), { settings: null });
  assert.equal(bare.status, 'match');
  assert.equal(bare.quote.groups[0].rows[0].mdRateName, '');
});

// ---------------------------------------------------------------------------------------------------------------
// Files that cannot be read, and files that are read with doubts
// ---------------------------------------------------------------------------------------------------------------

test('unreadable workbooks say why, in the order of the checks', () => {
  const cases = [
    [{ application: '', date1904: false, sheets: [], images: [] }, '견적갑 시트를 찾지 못했습니다'],
    [(() => { const raw = fixture('normal'); raw.sheets = raw.sheets.filter((s) => s.name === '내역서'); return raw; })(),
      '견적갑 시트를 찾지 못했습니다'],
    [(() => { const raw = fixture('normal'); raw.sheets = raw.sheets.filter((s) => s.name === '견적갑'); return raw; })(),
      '내역서 시트를 찾지 못했습니다'],
    [(() => { const raw = fixture('normal'); setCell(sheetNamed(raw, '내역서'), 'D2', null); return raw; })(),
      '내역서에서 품명·수량·단가 머리글을 찾지 못했습니다'],
    [(() => { const raw = fixture('normal'); setCell(sheetNamed(raw, '견적갑'), 'B32', null); return raw; })(),
      '갑지에서 合計金額을 찾지 못했습니다'],
  ];
  for (const [raw, reason] of cases) {
    assert.deepEqual(run(raw), { status: 'unreadable', reason, quote: null, comparisons: [], unparsed: [], issues: [] });
  }
});

test('a workbook that has nothing to do with quotations is unreadable', () => {
  const workbook = newWorkbook({ title: '재고표', created: '2026-12-03T09:00:00.000Z' });
  const sheet = newSheet('Sheet1');
  [['품번', '재고', '위치'], ['가상-001', 12, 'A-1'], ['가상-002', 3, 'B-4']]
    .forEach((cells, r) => cells.forEach((value, c) => put(sheet, r, c, value)));
  workbook.sheets.push(sheet);
  const result = run(readXlsx(writeXlsx(workbook)));
  assert.equal(result.status, 'unreadable');
  assert.equal(result.reason, '견적갑 시트를 찾지 못했습니다');
});

test('whatever it is given, importQuote returns a result and never throws', () => {
  const broken = { application: '', get sheets() { throw new Error('boom'); } };
  assert.equal(run(broken).reason, '엑셀 파일 내용을 읽지 못했습니다');
  for (const raw of [null, undefined, 'xlsx', 42, {}, { sheets: [null, 1, { name: '견적갑' }] }]) {
    const result = importQuote(raw);
    assert.equal(result.status, 'unreadable');
    assert.equal(result.quote, null);
  }
  assert.equal(importQuote(fixture('normal'), null).status, 'match', 'options are optional');
});

test('sheets are found by their content when their names differ', () => {
  const raw = fixture('normal');
  sheetNamed(raw, '견적갑').name = 'Sheet1';
  sheetNamed(raw, '내역서').name = 'Sheet2';
  const result = run(raw);
  assert.equal(result.status, 'match');
  assert.deepEqual(shape(result.quote), shape(normal.quote));
});

test('the detail header far down the sheet, merged cells, and text in number columns', () => {
  // everything of the detail sheet 38 rows lower: its header in row 40
  const low = fixture('normal');
  const detail = sheetNamed(low, '내역서');
  detail.cells = new Map([...detail.cells].map(([key, cell]) => {
    const [r, c] = key.split(',').map(Number);
    return [`${r + 38},${c}`, cell];
  }));
  detail.merges = detail.merges.map((m) => ({ ...m, r1: m.r1 + 38, r2: m.r2 + 38 }));
  detail.maxRow += 38;
  const lowResult = run(low);
  assert.equal(lowResult.status, 'match');
  assert.deepEqual(shape(lowResult.quote), shape(normal.quote));

  // a name merged over the spec column (cover and detail): the spec is empty, nothing else moves
  const merged = fixture('normal');
  const cover = sheetNamed(merged, '견적갑');
  setCell(cover, 'D17', null);
  addMerge(cover, 'C17:D17');
  const mergedDetail = sheetNamed(merged, '내역서');
  setCell(mergedDetail, 'C9', null);
  addMerge(mergedDetail, 'B9:C9');
  const mergedResult = run(merged);
  assert.equal(mergedResult.status, 'match');
  assert.equal(mergedResult.quote.groups[1].spec, '');
  assert.deepEqual(shape(mergedResult.quote)[1].rows[1],
    { kind: 'item', name: '구동부 재조립', spec: '', qtyMilli: 3000, unit: 'SET', price: 1150000, remark: '' });

  // texts in number columns: a number written as text is read, anything else is never a number
  const texts = fixture('normal');
  const textDetail = sheetNamed(texts, '내역서');
  setCell(textDetail, 'D8', { v: '한 식' });
  setCell(textDetail, 'E9', { v: '1,150' });
  setCell(textDetail, 'E10', { v: '#N/A' });
  const textResult = run(texts);
  assert.equal(textResult.status, 'diff');
  assert.ok(finiteEverywhere(textResult.quote));
  assert.ok(finiteEverywhere(textResult.comparisons));
  assert.deepEqual(textResult.quote.groups[1].rows.map((row) => [row.name, row.price]), [['구동부 재조립', 1150000]]);
  assert.deepEqual(textResult.unparsed.map(({ row, suggested }) => [row, suggested]), [[8, 'discard'], [10, 'discard']]);
});

test('a 5,000-row detail sheet is read in under 3 seconds', () => {
  const raw = fixture('normal');
  const detail = sheetNamed(raw, '내역서');
  const header = [...detail.cells].filter(([key]) => key.startsWith('1,'));
  detail.cells = new Map(header);
  detail.merges = [];
  setCell(detail, 'A3', { v: 1 });
  setCell(detail, 'B3', { v: '1. 설계' });
  const n = 5000;
  for (let i = 0; i < n; i += 1) {
    const row = 4 + i;
    setCell(detail, `A${row}`, { v: i + 1, fmtCode: '##\\)' });
    setCell(detail, `B${row}`, { v: `시험 품목 ${i + 1}` });
    setCell(detail, `C${row}`, { v: '가상 규격' });
    setCell(detail, `D${row}`, { v: 1, fmtCode: '#,##0"EA"' });
    setCell(detail, `E${row}`, { v: 1 });
    setCell(detail, `F${row}`, { v: 1, f: `D${row}*E${row}` });
  }
  setCell(detail, `B${4 + n}`, { v: '1. 소계' });
  setCell(detail, `F${4 + n}`, { v: n, f: `SUM(F4:F${3 + n})` });
  const started = performance.now();
  const result = run(raw);
  const ms = performance.now() - started;
  assert.ok(ms < 3000, `${Math.round(ms)} ms`);
  assert.notEqual(result.status, 'unreadable');
  assert.equal(result.quote.groups[0].rows.length, n);
  assert.equal(result.quote.groups[0].rows[n - 1].unit, 'EA');
});

test('a formula that cannot be worked out is named once and leaves its amounts unknown', () => {
  const raw = fixture('openpyxl-nocache');
  setCell(sheetNamed(raw, '내역서'), 'F4', { f: 'VLOOKUP(B4,B1:C2,2,0)' });
  const result = run(raw);
  assert.deepEqual(result.issues, ['수식을 계산하지 못했습니다 (내역서!F4)']);
  assert.equal(result.status, 'diff');
  assert.deepEqual(unequal(result), ['1. 소계', '직접비', '관리비', '기업이윤', '소계', '合計金額']);
  assert.ok(result.comparisons.filter((line) => !line.equal).every((line) => line.fileWon === null));
  assert.deepEqual(shape(result.quote), shape(normal.quote), 'the rows do not need the amount column');

  // a circular reference is reported where it closes
  const loop = fixture('openpyxl-nocache');
  setCell(sheetNamed(loop, '견적갑'), 'H31', { f: 'H32+1' });
  const loopResult = run(loop);
  assert.equal(loopResult.issues.filter((issue) => issue.startsWith('수식을 계산하지 못했습니다')).length, 1);
  assert.equal(loopResult.status, 'diff');
});

test('rates written as percentages or as text, and rates that are missing', () => {
  const raw = fixture('normal');
  const cover = sheetNamed(raw, '견적갑');
  setCell(cover, 'F27', { v: 0.03, fmtCode: '0%' });
  setCell(cover, 'F28', { v: '7%' });
  setCell(cover, 'C27', { v: '일반관리비 (3%)' });
  const result = run(raw);
  assert.equal(result.status, 'match');
  assert.deepEqual([result.quote.pricing.mgmtRate, result.quote.pricing.profitRate], [3, 7]);

  const missing = fixture('normal');
  setCell(sheetNamed(missing, '견적갑'), 'F27', null);
  const missingResult = run(missing);
  assert.equal(missingResult.quote.pricing.mgmtRate, 3);
  assert.deepEqual(missingResult.issues, ['관리비 요율이 적혀 있지 않아 금액에서 계산했습니다 (3%)']);
  assert.equal(missingResult.status, 'match');
});

test('Korean header labels, a date written as text and a customer in the cell to the left', () => {
  const raw = fixture('normal');
  const cover = sheetNamed(raw, '견적갑');
  setCell(cover, 'B4', { v: '견적일 : 2026. 12. 3.' });
  setCell(cover, 'C4', null);
  setCell(cover, 'A5', { v: '가상물산(주)' });
  setCell(cover, 'B5', { v: '귀중' });
  setCell(cover, 'B6', { v: '참고사항 없음' });
  setCell(cover, 'B8', { v: '납기: 발주 후 6주' });
  const { quote, issues } = run(raw);
  assert.equal(quote.header.date, '2026-12-03');
  assert.equal(quote.header.customer, '가상물산(주)');
  assert.equal(quote.header.attention, '', '"참고사항" is not the label 참고');
  assert.equal(quote.header.delivery, '발주 후 6주');
  assert.deepEqual(issues, []);

  const noDate = fixture('normal');
  setCell(sheetNamed(noDate, '견적갑'), 'C4', { v: '미정' });
  const noDateResult = run(noDate);
  assert.equal(noDateResult.quote.header.date, '');
  assert.deepEqual(noDateResult.issues, ['견적일을 읽지 못했습니다']);
  assert.equal(noDateResult.quote.groups[0].rows[0].source.date, '');
});

test('rows before the first group, rounding noise and amounts below one won', () => {
  const raw = fixture('normal');
  const detail = sheetNamed(raw, '내역서');
  setCell(detail, 'A3', null);
  setCell(detail, 'B3', null);
  setCell(detail, 'D5', { v: 6.0004 });
  setCell(detail, 'E4', { v: 300.0004 });
  const result = run(raw);
  assert.deepEqual(result.issues, [
    '내역서에서 그룹 머리글 없이 시작한 행을 한 그룹으로 넣었습니다',
    '내역서 4행 단가의 원 단위 아래를 반올림했습니다',
    '내역서 5행 수량을 소수 셋째 자리로 반올림했습니다',
  ]);
  assert.equal(result.quote.groups[0].name, '설계', 'the loose rows are group 1 of the cover');
  assert.deepEqual(result.quote.groups[0].rows.map((row) => [row.people, row.daysMilli, row.price]),
    [[2, 5000, 300000], [1, 6000, 300000]]);
});

test('a cover line without amount, and detail groups the cover does not name', () => {
  const raw = fixture('normal');
  const cover = sheetNamed(raw, '견적갑');
  setCell(cover, 'H18', null);
  setCell(cover, 'G18', null);
  setCell(cover, 'B17', { v: 5 });
  const result = run(raw);
  assert.deepEqual(result.issues, [
    '갑지 18행은 금액이 없어 들여오지 않았습니다',
    '내역서 2번 그룹이 갑지에 없어 끝에 넣었습니다',
  ]);
  assert.deepEqual(result.quote.groups.map((group) => [group.name, group.lump]),
    [['설계', false], ['제작', true], ['제작', false]]);
  assert.equal(result.status, 'diff');
});

test('the program name the writer puts in its files is the one the importer looks for', () => {
  assert.equal(XLSX_APPLICATION, '수성시스템스 견적 프로그램');
  const source = readFileSync(new URL('../../../quote/js/xlsx/import-quote.js', import.meta.url), 'utf8');
  assert.match(source, /const OUR_APPLICATION = '수성시스템스 견적 프로그램';/);
});
