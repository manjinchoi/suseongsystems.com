import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PASTE_FIELDS, parseClipboardTable, rowsFromPaste, splitSpecUnit, tableToTsv,
} from '../../../quote/js/core/paste.js';
import { normaliseQuote } from '../../../quote/js/core/model.js';
import { UNIT_DEFAULTS } from '../../../quote/js/core/labels.js';
import { sampleQuote } from './helpers.js';

const UNITS = ['식', 'EA', 'SET'];
const MD_RATE = { name: '기본', price: 300000 };
const OPTS = { units: UNITS, mdRate: MD_RATE, detailUnit: 1000 };
const WON = { units: UNITS, mdRate: MD_RATE, detailUnit: 1 };

const ITEM_KEYS = ['id', 'kind', 'name', 'spec', 'qtyMilli', 'unit', 'price', 'remark', 'basis', 'source', 'recheck',
  'cost', 'ref'];
const MD_KEYS = ['id', 'kind', 'name', 'people', 'daysMilli', 'price', 'mdRateName', 'remark', 'basis', 'source',
  'recheck', 'cost', 'ref'];

/** The plan's example: two lines copied from a hand-made detail sheet (품명·사양·수량·단가·금액·비고). */
const PLAN_BLOCK = [
  ['기구 설계', '2인 5일', '10', '300', '3,000', ''],
  ['분리', '1식', '1', '6,400', '6,400', '비고'],
];

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

/** One line pasted on its own, starting at the given field (always the screen layout). */
function one(cells, field, options = OPTS) {
  return rowsFromPaste([cells], field, options);
}

/** The rows put into Q1's second group, through the gate every saved quote passes. */
function throughTheGate(rows) {
  const quote = sampleQuote();
  quote.groups[1].rows = rows;
  const result = normaliseQuote(quote);
  assert.equal(result.ok, true, result.error);
  return result.quote.groups[1].rows;
}

// ---------------------------------------------------------------------------------------------------------------------
// parseClipboardTable

test('parseClipboardTable: the example of the plan', () => {
  assert.deepEqual(parseClipboardTable('a\t"b\nc"\r\n1\t2\r\n'), [['a', 'b\nc'], ['1', '2']]);
});

test('parseClipboardTable splits rows on CRLF, LF and CR and cells on tabs', () => {
  assert.deepEqual(parseClipboardTable('a\tb'), [['a', 'b']]);
  assert.deepEqual(parseClipboardTable('a\tb\r\n'), [['a', 'b']]);
  assert.deepEqual(parseClipboardTable('a\nb'), [['a'], ['b']]);
  assert.deepEqual(parseClipboardTable('a\rb\r'), [['a'], ['b']]);
  assert.deepEqual(parseClipboardTable('가 나\t다'), [['가 나', '다']]);
});

test('parseClipboardTable keeps empty cells and drops only the last empty line', () => {
  assert.deepEqual(parseClipboardTable('a\t\tb\r\n\t\t\r\nc'), [['a', '', 'b'], ['', '', ''], ['c']]);
  assert.deepEqual(parseClipboardTable('a\r\n\r\nb\r\n'), [['a'], [''], ['b']]);
  assert.deepEqual(parseClipboardTable('a\r\n\r\n'), [['a'], ['']]);
  assert.deepEqual(parseClipboardTable('\r\n'), [['']]);
  assert.deepEqual(parseClipboardTable('a\t'), [['a', '']]);
});

test('parseClipboardTable gives no rows for nothing', () => {
  assert.deepEqual(parseClipboardTable(''), []);
  assert.deepEqual(parseClipboardTable(String.fromCharCode(0xFEFF)), []);
  for (const odd of [null, undefined, 123, {}, []]) assert.deepEqual(parseClipboardTable(odd), []);
});

test('parseClipboardTable reads quoted cells: tabs, line breaks and doubled quotes inside', () => {
  assert.deepEqual(parseClipboardTable('"a\tb"\t"c""d"\r\n'), [['a\tb', 'c"d']]);
  assert.deepEqual(parseClipboardTable('"첫 줄\r\n둘째 줄"\tx'), [['첫 줄\n둘째 줄', 'x']]);
  assert.deepEqual(parseClipboardTable('x\t""\ty'), [['x', '', 'y']]);
  assert.deepEqual(parseClipboardTable('"a"\r\n"b"'), [['a'], ['b']]);
  assert.deepEqual(parseClipboardTable('"""인용"""'), [['"인용"']]);
});

test('parseClipboardTable leaves quotes that do not wrap a whole cell as they are', () => {
  assert.deepEqual(parseClipboardTable('5" 파이프\t3/4"'), [['5" 파이프', '3/4"']]);
  assert.deepEqual(parseClipboardTable('"abc"def\tx'), [['"abc"def', 'x']]);
  // a quote that is never closed does not swallow the rest of the paste
  assert.deepEqual(parseClipboardTable('"열린 따옴표\tb\r\nc\td'), [['"열린 따옴표', 'b'], ['c', 'd']]);
});

test('parseClipboardTable drops a byte-order mark and keeps formula-like text as text', () => {
  assert.deepEqual(parseClipboardTable(`${String.fromCharCode(0xFEFF)}a\tb`), [['a', 'b']]);
  assert.deepEqual(parseClipboardTable('=SUM(A1:A3)\t+1\t-2\t@x'), [['=SUM(A1:A3)', '+1', '-2', '@x']]);
});

// ---------------------------------------------------------------------------------------------------------------------
// splitSpecUnit

test('splitSpecUnit: "N인 M일" is labour only when people x days equals the quantity', () => {
  assert.deepEqual(splitSpecUnit('4인 6일', 24000, UNITS), { kind: 'md', people: 4, daysMilli: 6000 });
  assert.deepEqual(splitSpecUnit('2인 5일', 10000, UNITS), { kind: 'md', people: 2, daysMilli: 5000 });
  assert.deepEqual(splitSpecUnit('1인 2.5일', 2500, UNITS), { kind: 'md', people: 1, daysMilli: 2500 });
  assert.deepEqual(splitSpecUnit('4인 6일', 10000, UNITS), { kind: 'none' });
  assert.deepEqual(splitSpecUnit('2인 5일', null, UNITS), { kind: 'none' });
  assert.deepEqual(splitSpecUnit('2인 5일', 10000.5, UNITS), { kind: 'none' });
});

test('splitSpecUnit reads the ways people write "2인 5일"', () => {
  for (const text of ['2인5일', ' 2 인  5 일 ', '２인\u3000５일', '2명 5일', '2인 × 5일', '2인x5일', '2인*5.0일']) {
    assert.deepEqual(splitSpecUnit(text, 10000, UNITS), { kind: 'md', people: 2, daysMilli: 5000 }, text);
  }
  for (const text of ['2인', '5일', '2인 5일 기준', '약 2인 5일', '2.5인 4일', '2인 5.1234일', '0인 5일']) {
    assert.deepEqual(splitSpecUnit(text, 10000, UNITS), { kind: 'none' }, text);
  }
});

test('splitSpecUnit: a unit, alone or after the quantity, becomes the unit and leaves the spec empty', () => {
  assert.deepEqual(splitSpecUnit('1식', 1000, UNITS), { kind: 'unit', unit: '식', spec: '' });
  assert.deepEqual(splitSpecUnit('EA', 2000, UNITS), { kind: 'unit', unit: 'EA', spec: '' });
  assert.deepEqual(splitSpecUnit('2EA', 2000, UNITS), { kind: 'unit', unit: 'EA', spec: '' });
  assert.deepEqual(splitSpecUnit('2 EA', 2000, UNITS), { kind: 'unit', unit: 'EA', spec: '' });
  assert.deepEqual(splitSpecUnit(' 식 ', 1000, UNITS), { kind: 'unit', unit: '식', spec: '' });
  assert.deepEqual(splitSpecUnit('1.0식', 1000, UNITS), { kind: 'unit', unit: '식', spec: '' });
  assert.deepEqual(splitSpecUnit('2.5m', 2500, ['m']), { kind: 'unit', unit: 'm', spec: '' });
  assert.deepEqual(splitSpecUnit('EA', null, UNITS), { kind: 'unit', unit: 'EA', spec: '' });
});

test('splitSpecUnit compares units without regard to case and returns the spelling of the list', () => {
  assert.deepEqual(splitSpecUnit('ea', 2000, UNITS), { kind: 'unit', unit: 'EA', spec: '' });
  assert.deepEqual(splitSpecUnit('3 set', 3000, UNITS), { kind: 'unit', unit: 'SET', spec: '' });
  assert.deepEqual(splitSpecUnit('ＥＡ', 2000, UNITS), { kind: 'unit', unit: 'EA', spec: '' });
  assert.deepEqual(splitSpecUnit('LOT', 1000, ['Lot']), { kind: 'unit', unit: 'Lot', spec: '' });
  assert.deepEqual(splitSpecUnit('5m2', 5000, ['m', 'm2']), { kind: 'unit', unit: 'm2', spec: '' });
});

test('splitSpecUnit: a leading number that is not the quantity, or an unknown unit, is not a unit', () => {
  for (const [spec, qtyMilli] of [['1식', 2000], ['3EA', 2000], ['2EA', null], ['BOX', 1000], ['L=18m', 1000],
    ['3.7kW 모터', 3000], ['SS400 □100', 4000], ['1', 1000], ['', 1000], ['   ', 1000], ['EA 포함', 2000]]) {
    assert.deepEqual(splitSpecUnit(spec, qtyMilli, UNITS), { kind: 'none' }, `${spec} / ${qtyMilli}`);
  }
});

test('splitSpecUnit uses the built-in units when no list is given and no unit when the list is empty', () => {
  assert.deepEqual(splitSpecUnit('1식', 1000), { kind: 'unit', unit: '식', spec: '' });
  assert.deepEqual(splitSpecUnit('3대', 3000, null), { kind: 'unit', unit: '대', spec: '' });
  assert.deepEqual(splitSpecUnit('1식', 1000, []), { kind: 'none' });
  assert.deepEqual(splitSpecUnit('2인 5일', 10000, []), { kind: 'md', people: 2, daysMilli: 5000 });
});

test('splitSpecUnit never throws on odd input', () => {
  for (const spec of [null, undefined, {}, [], 12, true, Symbol('x')]) {
    assert.deepEqual(splitSpecUnit(spec, 1000, UNITS), { kind: 'none' });
  }
  assert.deepEqual(splitSpecUnit('2인 5일', '10000', UNITS), { kind: 'none' });
  assert.deepEqual(splitSpecUnit('9007199254740993인 1일', 9007199254740992, UNITS), { kind: 'none' });
  assert.deepEqual(splitSpecUnit('1식', 1000, [null, 7, '', '  ', '식']), { kind: 'unit', unit: '식', spec: '' });
  assert.deepEqual(splitSpecUnit('1식', 1000, 'not a list'), { kind: 'unit', unit: '식', spec: '' });
});

// ---------------------------------------------------------------------------------------------------------------------
// rowsFromPaste: the standard layout (품명 · 사양 · 수량 · 단가 · 금액 · 비고)

test('rowsFromPaste: the example of the plan', () => {
  const p = rowsFromPaste([['기구 설계', '2인 5일', '10', '300', '3,000', ''], ['분리', '1식', '1', '6,400', '6,400', '비고']],
    'name', { units: ['식', 'EA', 'SET'], mdRate: { name: '기본', price: 300000 }, detailUnit: 1000 });
  assert.equal(p.layout, 'standard');
  assert.equal(p.rows[0].kind, 'md');
  assert.equal(p.rows[0].people, 2);
  assert.equal(p.rows[0].price, 300000);
  assert.equal(p.rows[1].unit, '식');
  assert.equal(p.rows[1].spec, '');
  assert.equal(p.rows[1].price, 6400000);
  assert.equal(p.rows[1].remark, '비고');
});

test('rowsFromPaste standard layout makes complete rows the model accepts', () => {
  const p = rowsFromPaste(PLAN_BLOCK, 'name', OPTS);
  assert.deepEqual(p.warnings, []);
  assert.equal(p.rows.length, 2);
  const [md, item] = p.rows;
  assert.deepEqual(Object.keys(md), MD_KEYS);
  assert.deepEqual(Object.keys(item), ITEM_KEYS);
  assert.match(md.id, /^[0-9a-z]{12}$/);
  assert.notEqual(md.id, item.id);
  assert.deepEqual({ ...md, id: '' }, {
    id: '', kind: 'md', name: '기구 설계', people: 2, daysMilli: 5000, price: 300000, mdRateName: '기본', remark: '',
    basis: 'confirmed', source: null, recheck: false, cost: null, ref: null,
  });
  assert.deepEqual({ ...item, id: '' }, {
    id: '', kind: 'item', name: '분리', spec: '', qtyMilli: 1000, unit: '식', price: 6400000, remark: '비고',
    basis: 'estimated', source: null, recheck: false, cost: null, ref: null,
  });
  assert.deepEqual(throughTheGate(p.rows), p.rows);
  assert.deepEqual(p.fields, [['name', 'people', 'daysMilli', 'price', 'remark'],
    ['name', 'spec', 'qtyMilli', 'unit', 'price', 'remark']]);
});

test('rowsFromPaste standard layout: a spec that is no unit stays, and the unit is 식 only for quantity 1', () => {
  const p = rowsFromPaste([
    ['분리·이동', 'L=18m', '1', '6,400', '6,400', ''],
    ['구동부 재조립', '3.7kW 모터', '3', '1,150', '3,450', ''],
    ['지지 프레임 보강', 'EA', '4', '780', '3,120', ''],
    ['앵커 볼트', '1식', '2', '10', '20', ''],
  ], 'name', OPTS);
  assert.equal(p.layout, 'standard');
  assert.deepEqual(p.warnings, []);
  assert.deepEqual(p.rows.map((r) => [r.kind, r.name, r.spec, r.qtyMilli, r.unit, r.price]), [
    ['item', '분리·이동', 'L=18m', 1000, '식', 6400000],
    ['item', '구동부 재조립', '3.7kW 모터', 3000, '', 1150000],
    ['item', '지지 프레임 보강', '', 4000, 'EA', 780000],
    ['item', '앵커 볼트', '1식', 2000, '', 10000],
  ]);
});

test('rowsFromPaste standard layout: labour rows and the M/D rate of the settings', () => {
  const block = [
    ['기구 설계', '2인 5일', '10', '300', '3,000', ''],
    ['시운전', '1인 4일', '4', '350', '1,400', '야간'],
    ['교육', '1인 6일', '6', '', '', ''],
    ['검수 지원', '2인 5일', '7', '300', '2,100', ''],
  ];
  const p = rowsFromPaste(block, 'name', OPTS);
  assert.equal(p.layout, 'standard');
  assert.deepEqual(p.warnings, []);
  assert.deepEqual(p.rows.map((r) => [r.kind, r.name, r.people ?? null, r.daysMilli ?? null, r.price, r.mdRateName ?? null,
    r.basis, r.remark]), [
    ['md', '기구 설계', 2, 5000, 300000, '기본', 'confirmed', ''],
    ['md', '시운전', 1, 4000, 350000, '', 'estimated', '야간'],       // another price: not the settings rate
    ['md', '교육', 1, 6000, 300000, '기본', 'confirmed', ''],          // no price pasted: the settings rate
    ['item', '검수 지원', null, null, 300000, null, 'estimated', ''],  // 2 x 5 is not 7: an ordinary row
  ]);
  assert.equal(p.rows[3].spec, '2인 5일');
  assert.equal(p.rows[3].qtyMilli, 7000);
  assert.equal(p.rows[3].unit, '');
  assert.deepEqual(p.fields[2], ['name', 'people', 'daysMilli', 'remark']);

  // without an M/D rate (or with an unusable one) a labour row keeps the pasted price and nothing else
  for (const mdRate of [undefined, null, { name: '기본', price: 300000.5 }, { name: '기본' }, 'x']) {
    const q = rowsFromPaste(block, 'name', { units: UNITS, mdRate, detailUnit: 1000 });
    assert.deepEqual(q.rows.map((r) => [r.kind, r.price, r.mdRateName ?? null, r.basis]), [
      ['md', 300000, '', 'estimated'], ['md', 350000, '', 'estimated'], ['md', null, '', 'estimated'],
      ['item', 300000, null, 'estimated'],
    ]);
    assert.deepEqual(throughTheGate(q.rows), q.rows);
  }
});

test('rowsFromPaste standard layout: text-only lines become notes; subtotal, total and header lines are skipped', () => {
  const p = rowsFromPaste([
    ['품      명', '사양', '수량', '단 가 (천 원)', '금   액 (천  원)', '비  고'],
    ['1. 설계', '', '', '', '', ''],
    ...PLAN_BLOCK,
    ['※ 샘플 비용 별도', '', '', '', '', ''],
    ['1. 소계', '', '11', '', '9,400', ''],
    [' 2.소 계', '', '', '', '100', ''],
    ['총 소  계', '', '', '', '9,400', ''],
    ['총소계', '', '', '', '9,400', ''],
    ['GRAND TOTAL', '', '', '', '9,400,000', ''],
    ['grand  total', '', '', '', '9,400,000', ''],
    ['', '', '', '', '', ''],
  ], 'name', OPTS);
  assert.equal(p.layout, 'standard');
  assert.deepEqual(p.warnings, []);
  assert.deepEqual(p.rows.map((r) => [r.kind, r.kind === 'note' ? r.text : r.name]), [
    ['note', '1. 설계'], ['md', '기구 설계'], ['item', '분리'], ['note', '※ 샘플 비용 별도'],
  ]);
  assert.deepEqual(Object.keys(p.rows[0]), ['id', 'kind', 'text']);
  assert.deepEqual(p.fields[0], ['text']);
  assert.deepEqual(throughTheGate(p.rows), p.rows);
});

test('rowsFromPaste: the standard layout needs 품명 as the start, five columns and amounts that fit', () => {
  // half of the numeric rows fit: standard (the line that does not fit is reported)
  const half = rowsFromPaste([['가', '', '2', '3', '6', ''], ['나', '', '2', '3', '7', '']], 'name', OPTS);
  assert.equal(half.layout, 'standard');
  assert.deepEqual(half.rows.map((r) => [r.name, r.qtyMilli, r.price]), [['가', 2000, 3000], ['나', 2000, 3000]]);
  assert.deepEqual(half.warnings, ['2행: 금액이 수량 × 단가와 다릅니다 (붙여넣은 금액 7)']);
  // fewer than half fit: the columns are taken as the screen shows them
  const few = rowsFromPaste([['가', '', '2', '3', '6', ''], ['나', '', '2', '3', '7', ''], ['다', '', '2', '3', '8', '']],
    'name', OPTS);
  assert.equal(few.layout, 'screen');
  assert.deepEqual(few.rows.map((r) => [r.name, r.spec, r.qtyMilli, r.unit, r.price, r.remark]),
    [['가', '', 2000, '3', 6000, ''], ['나', '', 2000, '3', 7000, ''], ['다', '', 2000, '3', 8000, '']]);
  // no line with all three numbers, four columns only, or another start field
  assert.equal(rowsFromPaste([['가', '나', '다', '라', '마', '바']], 'name', OPTS).layout, 'screen');
  assert.equal(rowsFromPaste([['가', '', '2', '3']], 'name', OPTS).layout, 'screen');
  assert.equal(rowsFromPaste([['가', '', '2', '3', '6']], 'name', OPTS).layout, 'standard');
  for (const field of ['spec', 'qty', 'unit', 'price', 'remark']) {
    assert.equal(rowsFromPaste(PLAN_BLOCK, field, OPTS).layout, 'screen', field);
  }
});

test('rowsFromPaste standard layout accepts an amount rounded to the detail unit', () => {
  const p = rowsFromPaste([['테스트 선재', '', '2.5', '1.3', '3', ''], ['덕트', '', '3', '0.5', '2', '']], 'name', OPTS);
  assert.equal(p.layout, 'standard');
  assert.deepEqual(p.warnings, []);
  assert.deepEqual(p.rows.map((r) => [r.qtyMilli, r.price]), [[2500, 1300], [3000, 500]]);
});

test('rowsFromPaste standard layout reads quantities that carry their unit (1식, 10M/D, 4EA)', () => {
  const p = rowsFromPaste([
    ['기구 설계', '2인 5일', '10M/D', '300', '3,000', ''],
    ['분리·이동', 'L=18m', '1식', '6,400', '6,400', ''],
    ['지지 프레임 보강', 'SS400 □100', '4EA', '780', '3,120', ''],
    ['구동부 재조립', '3.7kW 모터', '3 set', '1,150', '3,450', ''],
    ['배선', '1식', '1식', '500', '500', ''],
    ['덮개', 'EA', '2식', '100', '200', ''],
  ], 'name', OPTS);
  assert.equal(p.layout, 'standard');
  assert.deepEqual(p.warnings, []);
  assert.deepEqual(p.rows.map((r) => [r.kind, r.spec ?? null, r.qtyMilli ?? null, r.unit ?? null]), [
    ['md', null, null, null],
    ['item', 'L=18m', 1000, '식'],
    ['item', 'SS400 □100', 4000, 'EA'],
    ['item', '3.7kW 모터', 3000, 'SET'],
    ['item', '', 1000, '식'],
    ['item', 'EA', 2000, '식'],     // the unit written with the quantity wins; the spec text stays
  ]);
  assert.equal(p.rows[0].people, 2);
});

test('rowsFromPaste standard layout with a leading NO column', () => {
  const p = rowsFromPaste([
    ['NO', '품명', '사양', '수량', '단가', '금액', '비고'],
    ['1', '1. 설계', '', '', '', '', ''],
    ['(1)', '기구 설계', '2인 5일', '10', '300', '3,000', ''],
    ['2)', '분리', '1식', '1', '6,400', '6,400', '비고'],
    ['', '1. 소계', '', '', '', '9,400', ''],
  ], 'name', OPTS);
  assert.equal(p.layout, 'standard');
  assert.deepEqual(p.warnings, []);
  assert.deepEqual(p.rows.map((r) => [r.kind, r.kind === 'note' ? r.text : r.name, r.price ?? null, r.remark ?? null]), [
    ['note', '1. 설계', null, null], ['md', '기구 설계', 300000, ''], ['item', '분리', 6400000, '비고'],
  ]);
  // a first column that is not a line number is not skipped
  const other = rowsFromPaste([['기계', '분리', '1식', '1', '6,400', '6,400', '비고']], 'name', OPTS);
  assert.equal(other.layout, 'screen');
});

test('rowsFromPaste reads back the table this program copies (NO · 품명 · 사양 · 수량 · 단위 · 단가 · 금액 · 비고)', () => {
  const quote = sampleQuote();
  quote.groups = [quote.groups[1]];
  const totals = {
    detailUnit: 1000,
    groups: [{
      id: 'g2', no: 1, name: '제작', subtotalUnits: 12970, qtySumMilli: null, qtyUnit: null,
      rows: [
        { id: 'r3', no: 1, kind: 'item', qtyMilli: 1000, unit: '식', specText: 'L=18m', priceWon: 6400000, amountUnits: 6400 },
        { id: 'r4', no: 2, kind: 'item', qtyMilli: 3000, unit: 'SET', specText: '3.7kW 모터', priceWon: 1150000, amountUnits: 3450 },
        { id: 'r5', no: 3, kind: 'item', qtyMilli: 4000, unit: 'EA', specText: 'SS400 □100', priceWon: 780000, amountUnits: 3120 },
      ],
    }],
  };
  const p = rowsFromPaste(parseClipboardTable(tableToTsv(quote, totals)), 'name', OPTS);
  assert.equal(p.layout, 'standard');
  assert.deepEqual(p.warnings, []);
  assert.deepEqual(p.rows.map((r) => (r.kind === 'note' ? r.text : [r.name, r.spec, r.qtyMilli, r.unit, r.price, r.remark])), [
    '1. 제작',
    ['분리·이동', 'L=18m', 1000, '식', 6400000, ''],
    ['구동부 재조립', '3.7kW 모터', 3000, 'SET', 1150000, ''],
    ['지지 프레임 보강', 'SS400 □100', 4000, 'EA', 780000, ''],
  ]);
});

// ---------------------------------------------------------------------------------------------------------------------
// rowsFromPaste: the screen layout (the columns of the grid from the focused field on)

test('rowsFromPaste screen layout fills name, spec, qty, unit, price, remark from the start field on', () => {
  assert.deepEqual(PASTE_FIELDS, ['name', 'spec', 'qty', 'unit', 'price', 'remark']);
  const full = one(['분리·이동', 'L=18m', '1', '식', '6,400', '비고'], 'name');
  assert.equal(full.layout, 'screen');
  assert.deepEqual(full.warnings, []);
  assert.deepEqual(Object.keys(full.rows[0]), ITEM_KEYS);
  assert.deepEqual({ ...full.rows[0], id: '' }, {
    id: '', kind: 'item', name: '분리·이동', spec: 'L=18m', qtyMilli: 1000, unit: '식', price: 6400000, remark: '비고',
    basis: 'estimated', source: null, recheck: false, cost: null, ref: null,
  });
  assert.deepEqual(full.fields, [['name', 'spec', 'qtyMilli', 'unit', 'price', 'remark']]);

  const fromSpec = one(['L=18m', '1', '식', '6,400', '비고'], 'spec');
  assert.deepEqual([fromSpec.rows[0].name, fromSpec.rows[0].spec, fromSpec.rows[0].qtyMilli, fromSpec.rows[0].unit,
    fromSpec.rows[0].price, fromSpec.rows[0].remark], ['', 'L=18m', 1000, '식', 6400000, '비고']);
  assert.deepEqual(fromSpec.fields, [['spec', 'qtyMilli', 'unit', 'price', 'remark']]);

  const fromQty = one(['2.5', 'ea'], 'qty');
  assert.deepEqual([fromQty.rows[0].qtyMilli, fromQty.rows[0].unit, fromQty.rows[0].price], [2500, 'EA', null]);
  assert.deepEqual(fromQty.fields, [['qtyMilli', 'unit']]);

  const fromUnit = one(['set', '780'], 'unit');
  assert.deepEqual([fromUnit.rows[0].unit, fromUnit.rows[0].price], ['SET', 780000]);
  const unknownUnit = one(['박스'], 'unit');
  assert.equal(unknownUnit.rows[0].unit, '박스');

  const fromPrice = one(['780', '납기 2주'], 'price');
  assert.deepEqual([fromPrice.rows[0].price, fromPrice.rows[0].remark], [780000, '납기 2주']);
  assert.deepEqual(fromPrice.fields, [['price', 'remark']]);

  const fromRemark = one(['비고만'], 'remark');
  assert.equal(fromRemark.rows[0].remark, '비고만');
  assert.deepEqual(fromRemark.fields, [['remark']]);
});

test('rowsFromPaste screen layout: several lines, blank lines skipped, cells past 비고 reported once', () => {
  const p = rowsFromPaste([
    ['시험 품목 A', 'A-1', '2', 'EA', '10', '', '넘침'],
    ['', '', '', '', '', ''],
    [],
    ['가상 부품 B', '', '', '', '', '', '또 넘침', 'x'],
    ['시험 품목 C'],
  ], 'name', OPTS);
  assert.equal(p.layout, 'screen');
  assert.deepEqual(p.rows.map((r) => r.name), ['시험 품목 A', '가상 부품 B', '시험 품목 C']);
  assert.deepEqual(p.warnings, ['1행: 비고 뒤의 칸은 넣지 않았습니다']);
  assert.deepEqual(p.fields[2], ['name']);
  assert.equal(new Set(p.rows.map((r) => r.id)).size, 3);
  assert.deepEqual(rowsFromPaste([['', ''], [' ', '\t']], 'name', OPTS), { rows: [], layout: 'screen', warnings: [], fields: [] });
  assert.deepEqual(rowsFromPaste([], 'name', OPTS), { rows: [], layout: 'screen', warnings: [], fields: [] });
});

test('rowsFromPaste: an empty cell clears its field, an unreadable number leaves its field out', () => {
  const cleared = one(['', '5'], 'spec');
  assert.deepEqual([cleared.rows[0].spec, cleared.rows[0].qtyMilli], ['', 5000]);
  assert.deepEqual(cleared.fields, [['spec', 'qtyMilli']]);
  const emptied = one(['볼트', '', '', '', ''], 'name');
  assert.deepEqual(emptied.fields, [['name', 'spec', 'qtyMilli', 'unit', 'price']]);
  assert.deepEqual([emptied.rows[0].qtyMilli, emptied.rows[0].price], [null, null]);
  const bad = one(['볼트', 'M8', 'abc', 'EA', '12'], 'name');
  assert.deepEqual(bad.fields, [['name', 'spec', 'unit', 'price']]);
  assert.equal(bad.rows[0].qtyMilli, null);
  assert.deepEqual(bad.warnings, ['1행: 수량 "abc"를 읽지 못했습니다']);
});

test('rowsFromPaste: pasting text into the quantity warns and gives nothing to insert', () => {
  assert.deepEqual(one(['abc'], 'qty'), {
    rows: [], layout: 'screen', warnings: ['1행: 수량 "abc"를 읽지 못했습니다'], fields: [],
  });
  assert.deepEqual(one(['=1+2'], 'qty').warnings, ['1행: 수량 "=1+2"를 읽지 못했습니다']);
  assert.deepEqual(one(['-'], 'price').warnings, ['1행: 단가 "-"를 읽지 못했습니다']);
  assert.deepEqual(one(['-'], 'price').rows, []);
});

test('rowsFromPaste warnings carry the pasted line number (blank lines count)', () => {
  const p = rowsFromPaste([['가', '', '1'], ['나', '', '2'], ['다', '', 'abc']], 'name', OPTS);
  assert.deepEqual(p.warnings, ['3행: 수량 "abc"를 읽지 못했습니다']);
  assert.equal(p.rows.length, 3);
  assert.equal(p.rows[2].qtyMilli, null);
  const gap = rowsFromPaste([['가'], [''], ['나', '', 'x', '', 'y']], 'name', OPTS);
  assert.deepEqual(gap.warnings, ['3행: 수량 "x"를 읽지 못했습니다', '3행: 단가 "y"를 읽지 못했습니다']);
  const long = one([`${'1'.repeat(60)}x`], 'qty');
  assert.deepEqual(long.warnings, [`1행: 수량 "${'1'.repeat(20)}…"를 읽지 못했습니다`]);
});

test('rowsFromPaste reads numbers the way people paste them', () => {
  const qty = (text) => one([text], 'qty');
  assert.equal(qty('1,234').rows[0].qtyMilli, 1234000);
  assert.equal(qty('１２３').rows[0].qtyMilli, 123000);
  assert.equal(qty(' 2.5 ').rows[0].qtyMilli, 2500);
  assert.equal(qty('1,234.567').rows[0].qtyMilli, 1234567);
  assert.equal(qty('-3').rows[0].qtyMilli, -3000);
  assert.equal(qty('0').rows[0].qtyMilli, 0);
  assert.equal(qty('4EA').rows[0].qtyMilli, 4000);
  assert.equal(qty('4EA').rows[0].unit, 'EA');
  assert.deepEqual(qty('4EA').fields, [['qtyMilli', 'unit']]);
  assert.deepEqual(one(['4EA', 'SET'], 'qty').rows[0].unit, 'SET');     // a unit cell of its own wins
  assert.deepEqual(qty('1.2345').warnings, ['1행: 수량 "1.2345"를 읽지 못했습니다 (소수 셋째 자리까지 넣을 수 있습니다)']);
  assert.deepEqual(qty('12345678901').warnings, ['1행: 수량 "12345678901"를 읽지 못했습니다 (값이 너무 큽니다)']);
  assert.deepEqual(qty('4박스').warnings, ['1행: 수량 "4박스"를 읽지 못했습니다']);
});

test('rowsFromPaste: prices are pasted in the detail unit and returned in won, exactly', () => {
  const price = (text, options) => one([text], 'price', options);
  // 천원
  assert.equal(price('6,400', OPTS).rows[0].price, 6400000);
  assert.equal(price('1,150.5', OPTS).rows[0].price, 1150500);
  assert.equal(price('1.234', OPTS).rows[0].price, 1234);
  assert.equal(price('０．５', OPTS).rows[0].price, 500);
  assert.equal(price('₩1,200원', OPTS).rows[0].price, 1200000);
  assert.equal(price('-300', OPTS).rows[0].price, -300000);
  assert.equal(price('0', OPTS).rows[0].price, 0);
  assert.equal(price('9,999,999,999.999', OPTS).rows[0].price, 9999999999999);
  assert.deepEqual(price('1.2345', OPTS), {
    rows: [], layout: 'screen', warnings: ['1행: 단가 "1.2345"를 읽지 못했습니다 (원 미만 금액은 넣을 수 없습니다)'], fields: [],
  });
  // 원
  assert.equal(price('₩1,200원', WON).rows[0].price, 1200);
  assert.equal(price('￦１，２００', WON).rows[0].price, 1200);
  assert.equal(price('\\1,200', WON).rows[0].price, 1200);
  assert.equal(price('1,200.00', WON).rows[0].price, 1200);
  assert.equal(price('6400000', WON).rows[0].price, 6400000);
  assert.equal(price('999,999,999,999,999', WON).rows[0].price, 999999999999999);
  assert.deepEqual(price('1,200.5', WON).warnings, ['1행: 단가 "1,200.5"를 읽지 못했습니다 (원 미만 금액은 넣을 수 없습니다)']);
  assert.deepEqual(price('1.2345', WON).warnings, ['1행: 단가 "1.2345"를 읽지 못했습니다 (원 미만 금액은 넣을 수 없습니다)']);
  assert.deepEqual(price('1000000000000000', WON).warnings,
    ['1행: 단가 "1000000000000000"를 읽지 못했습니다 (값이 너무 큽니다)']);
  assert.deepEqual(price('천이백', WON).warnings, ['1행: 단가 "천이백"를 읽지 못했습니다']);
  // the standard layout converts the same way
  const won = rowsFromPaste([['분리', '1식', '1', '6,400,000', '6,400,000', '']], 'name', WON);
  assert.equal(won.layout, 'standard');
  assert.equal(won.rows[0].price, 6400000);
});

test('rowsFromPaste: a comma that is not a thousands separator makes the number unreadable', () => {
  for (const text of ['1,5', '1,00', '12,34,567', '1,2345', ',123', '123,']) {
    assert.deepEqual(one([text], 'qty'), { rows: [], layout: 'screen', warnings: [`1행: 수량 "${text}"를 읽지 못했습니다`],
      fields: [] }, text);
    assert.deepEqual(one([text], 'price').warnings, [`1행: 단가 "${text}"를 읽지 못했습니다`], text);
    assert.deepEqual(one([text], 'price', WON).warnings, [`1행: 단가 "${text}"를 읽지 못했습니다`], text);
    assert.deepEqual(one([`${text}EA`], 'qty').warnings, [`1행: 수량 "${text}EA"를 읽지 못했습니다`], text);
  }
  // what Excel puts on the clipboard (its own digit groups) still reads
  assert.equal(one(['1,234'], 'qty').rows[0].qtyMilli, 1234000);
  assert.equal(one(['1,234EA'], 'qty').rows[0].qtyMilli, 1234000);
  assert.equal(one(['1,234,567'], 'price', WON).rows[0].price, 1234567);
  assert.equal(one(['1,234,567'], 'price').rows[0].price, 1234567000);
  const block = rowsFromPaste([['분리', '1식', '1', '1,234,567', '1,234,567', ''],
    ['보강', 'SS400', '1,000', '1,500', '1,500,000', '']], 'name', WON);
  assert.equal(block.layout, 'standard');
  assert.deepEqual(block.rows.map((row) => [row.qtyMilli, row.price]), [[1000, 1234567], [1000000, 1500]]);
  assert.deepEqual(block.warnings, []);
});

test('rowsFromPaste keeps formula-like text as plain text and cleans control characters', () => {
  const p = one(['=SUM(A1:A3)', '+82-10', '-5', '@x', '', '=HYPERLINK("http://example.invalid")'], 'name');
  assert.deepEqual(p.warnings, []);
  assert.deepEqual([p.rows[0].name, p.rows[0].spec, p.rows[0].qtyMilli, p.rows[0].unit, p.rows[0].remark],
    ['=SUM(A1:A3)', '+82-10', -5000, '@x', '=HYPERLINK("http://example.invalid")']);
  const nul = String.fromCharCode(0);
  const del = String.fromCharCode(0x7F);
  const nel = String.fromCharCode(0x85);
  const dirty = one([`모터${nul} 3.7kW\n감속기\t포함`, ` ${del}비고${nel} `, '1'], 'name');
  assert.deepEqual([dirty.rows[0].name, dirty.rows[0].spec, dirty.rows[0].qtyMilli], ['모터 3.7kW 감속기 포함', '비고', 1000]);
  const halfPair = String.fromCharCode(0xD800);
  const jamo = String.fromCharCode(0x1112, 0x1161, 0x11AB);
  const halves = one([`가${halfPair}나`, jamo], 'name');
  assert.deepEqual([halves.rows[0].name, halves.rows[0].spec], ['가나', '한']);
  assert.deepEqual(throughTheGate(p.rows), p.rows);
});

test('rowsFromPaste accepts cells that are not text and rows of any length', () => {
  const p = rowsFromPaste([['볼트', 'M8', 10, 'EA', 1.5, null], 'not a row', ['너트', undefined, {}, [], true]], 'name', OPTS);
  assert.equal(p.layout, 'screen');
  assert.deepEqual(p.rows.map((r) => [r.name, r.spec, r.qtyMilli, r.unit, r.price, r.remark]), [
    ['볼트', 'M8', 10000, 'EA', 1500, ''], ['not a row', '', null, '', null, ''], ['너트', '', null, '', null, ''],
  ]);
  assert.deepEqual(p.warnings, ['3행: 단가 "true"를 읽지 못했습니다']);
  for (const odd of [null, undefined, 'text', 12, {}]) {
    assert.deepEqual(rowsFromPaste(odd, 'name', OPTS), { rows: [], layout: 'screen', warnings: [], fields: [] });
  }
});

test('rowsFromPaste refuses a call without a usable detail unit or start field', () => {
  for (const detailUnit of [undefined, null, 0, 10, 100, '1000', 1000.5]) {
    assert.throws(() => rowsFromPaste(PLAN_BLOCK, 'name', { units: UNITS, detailUnit }), TypeError, String(detailUnit));
  }
  assert.throws(() => rowsFromPaste(PLAN_BLOCK, 'name'), TypeError);
  assert.throws(() => rowsFromPaste(PLAN_BLOCK, 'name', null), TypeError);
  for (const field of [undefined, null, '', 'people', 'qtyMilli', 'amount', 'NAME', 0]) {
    assert.throws(() => rowsFromPaste(PLAN_BLOCK, field, OPTS), TypeError, String(field));
  }
});

test('rowsFromPaste uses the built-in units when none are given', () => {
  const p = rowsFromPaste([['호스', '10M', '10', '2', '20', ''], ['밸브', '2대', '2', '5', '10', '']], 'name', { detailUnit: 1000 });
  assert.equal(p.layout, 'standard');
  assert.deepEqual(p.rows.map((r) => [r.spec, r.unit]), [['', 'M'], ['', '대']]);
  assert.ok(UNIT_DEFAULTS.includes('M') && UNIT_DEFAULTS.includes('대'));
});

test('rowsFromPaste does not change what it is given', () => {
  const matrix = deepFreeze(PLAN_BLOCK.map((line) => [...line]));
  const options = deepFreeze({ units: [...UNITS], mdRate: { ...MD_RATE }, detailUnit: 1000 });
  const p = rowsFromPaste(matrix, 'name', options);
  assert.equal(p.rows.length, 2);
  p.rows[0].name = '바꿈';
  assert.equal(matrix[0][0], '기구 설계');
});

// ---------------------------------------------------------------------------------------------------------------------
// tableToTsv

/** One group with a labour row, a note and an item whose texts look like formulas. */
function tsvQuote() {
  const quote = sampleQuote();
  const [design] = quote.groups;
  design.rows = [
    design.rows[0],
    { id: 'n1', kind: 'note', text: '※ 출장비 별도' },
    {
      id: 'r9', kind: 'item', name: '=위험한 이름', spec: '+사양', qtyMilli: 2500, unit: 'EA', price: 1150500, remark: '-비고',
      basis: 'estimated', source: null, recheck: false, cost: null, ref: null,
    },
  ];
  quote.groups = [design];
  return quote;
}

function tsvTotals() {
  return {
    detailUnit: 1000,
    overflow: false,
    groups: [{
      id: 'g1', no: 1, name: '설계', subtotalUnits: 5876, subtotalWon: 5876000, qtySumMilli: null, qtyUnit: null,
      rows: [
        { id: 'r1', no: 1, kind: 'md', qtyMilli: 10000, unit: 'M/D', specText: '2인 5일', priceWon: 300000, amountUnits: 3000 },
        { id: 'n1', no: null, kind: 'note', qtyMilli: null, unit: '', specText: '', priceWon: null, amountUnits: null },
        { id: 'r9', no: 2, kind: 'item', qtyMilli: 2500, unit: 'EA', specText: '+사양', priceWon: 1150500, amountUnits: 2876 },
      ],
    }],
  };
}

test('tableToTsv: header, group line, rows, note and subtotal; numbers plain, formula-like text made safe', () => {
  const tsv = tableToTsv(tsvQuote(), tsvTotals());
  assert.deepEqual(tsv.split('\r\n'), [
    'NO\t품명\t사양\t수량\t단위\t단가\t금액\t비고',
    '1\t1. 설계\t\t\t\t\t\t',
    '1\t기구 설계\t2인 5일\t10\tM/D\t300\t3000\t',
    '\t※ 출장비 별도\t\t\t\t\t\t',
    "2\t'=위험한 이름\t'+사양\t2.5\tEA\t1150.5\t2876\t'-비고",
    '\t1. 소계\t\t\t\t\t5876\t',
  ]);
  assert.ok(tsv.startsWith('NO'));
  assert.ok(!tsv.endsWith('\n'));
});

test('tableToTsv writes the quantity sum of a group that has one unit, and several groups in order', () => {
  const quote = sampleQuote();
  const totals = {
    detailUnit: 1000,
    groups: [
      {
        id: 'g1', no: 1, name: '설계', subtotalUnits: 4800, qtySumMilli: 16000, qtyUnit: 'M/D',
        rows: [
          { id: 'r1', no: 1, kind: 'md', qtyMilli: 10000, unit: 'M/D', specText: '2인 5일', priceWon: 300000, amountUnits: 3000 },
          { id: 'r2', no: 2, kind: 'md', qtyMilli: 6000, unit: 'M/D', specText: '1인 6일', priceWon: 300000, amountUnits: 1800 },
        ],
      },
      {
        id: 'g2', no: 2, name: '제작', subtotalUnits: 12970, qtySumMilli: null, qtyUnit: null,
        rows: [
          { id: 'r3', no: 1, kind: 'item', qtyMilli: 1000, unit: '식', specText: 'L=18m', priceWon: 6400000, amountUnits: 6400 },
          { id: 'r4', no: 2, kind: 'item', qtyMilli: 3000, unit: 'SET', specText: '3.7kW 모터', priceWon: 1150000, amountUnits: 3450 },
          { id: 'r5', no: 3, kind: 'item', qtyMilli: 4000, unit: 'EA', specText: 'SS400 □100', priceWon: 780000, amountUnits: 3120 },
        ],
      },
    ],
  };
  assert.deepEqual(tableToTsv(quote, totals).split('\r\n'), [
    'NO\t품명\t사양\t수량\t단위\t단가\t금액\t비고',
    '1\t1. 설계\t\t\t\t\t\t',
    '1\t기구 설계\t2인 5일\t10\tM/D\t300\t3000\t',
    '2\t제어 설계\t1인 6일\t6\tM/D\t300\t1800\t',
    '\t1. 소계\t\t16\tM/D\t\t4800\t',
    '2\t2. 제작\t\t\t\t\t\t',
    '1\t분리·이동\tL=18m\t1\t식\t6400\t6400\t',
    '2\t구동부 재조립\t3.7kW 모터\t3\tSET\t1150\t3450\t',
    '3\t지지 프레임 보강\tSS400 □100\t4\tEA\t780\t3120\t',
    '\t2. 소계\t\t\t\t\t12970\t',
  ]);
});

test('tableToTsv writes prices in the detail unit of the totals: won without decimals', () => {
  const totals = tsvTotals();
  totals.detailUnit = 1;
  totals.groups[0].subtotalUnits = 5876250;
  totals.groups[0].rows[0].amountUnits = 3000000;
  totals.groups[0].rows[2].amountUnits = 2876250;
  totals.groups[0].rows[2].priceWon = -1150500;
  const lines = tableToTsv(tsvQuote(), totals).split('\r\n');
  assert.equal(lines[2], '1\t기구 설계\t2인 5일\t10\tM/D\t300000\t3000000\t');
  assert.equal(lines[4], "2\t'=위험한 이름\t'+사양\t2.5\tEA\t-1150500\t2876250\t'-비고");   // a negative number is no formula
  assert.equal(lines[5], '\t1. 소계\t\t\t\t\t5876250\t');
});

test('tableToTsv leaves empty what has no value', () => {
  const quote = tsvQuote();
  quote.groups[0].rows[2] = { ...quote.groups[0].rows[2], name: '이름만', spec: '', remark: '' };
  const totals = tsvTotals();
  Object.assign(totals.groups[0].rows[2], { qtyMilli: null, unit: '', specText: '', priceWon: null, amountUnits: null });
  const lines = tableToTsv(quote, totals).split('\r\n');
  assert.equal(lines[4], '2\t이름만\t\t\t\t\t\t');
  assert.equal(tableToTsv({ ...quote, groups: [] }, { detailUnit: 1000, groups: [] }), 'NO\t품명\t사양\t수량\t단위\t단가\t금액\t비고');
});

test('tableToTsv puts an apostrophe before text that a spreadsheet would read as a formula', () => {
  const cell = (name) => {
    const quote = tsvQuote();
    quote.groups[0].rows[2] = { ...quote.groups[0].rows[2], name, spec: '', remark: '' };
    const totals = tsvTotals();
    totals.groups[0].rows[2].specText = '';
    return parseClipboardTable(tableToTsv(quote, totals))[4][1];
  };
  for (const text of ['=1+1', '+82', '-볼트 포함', '@SUM(A1)', '＝1+1', '＋82', '－x', '＠x', '  =1+1', '=cmd|\' /C calc\'!A0']) {
    assert.equal(cell(text), `'${text}`, text);
  }
  for (const text of ['볼트 =M8', '3.7kW', 'A-1', '(주)', "'이미 표시", '1+1', '※ 참고']) {
    assert.equal(cell(text), text, text);
  }
  // the group name and the note text are text cells too
  const quote = tsvQuote();
  quote.groups[0].name = '=설계';
  quote.groups[0].rows[1] = { id: 'n1', kind: 'note', text: '-샘플 비용 별도' };
  const totals = tsvTotals();
  const lines = tableToTsv(quote, totals).split('\r\n');
  assert.equal(lines[1], '1\t1. =설계\t\t\t\t\t\t');          // starts with the number, so it is no formula
  assert.equal(lines[3], "\t'-샘플 비용 별도\t\t\t\t\t\t");
});

test('tableToTsv wraps cells with a tab, a line break or a quote and removes control characters', () => {
  const quote = tsvQuote();
  const controls = String.fromCharCode(0, 7, 0x1B, 0x7F);
  quote.groups[0].rows[2] = {
    ...quote.groups[0].rows[2], name: '5" 파이프\r\n(SUS)', spec: '가\t나', remark: `끝${controls}`,
  };
  const totals = tsvTotals();
  totals.groups[0].rows[2].specText = '가\t나';
  const tsv = tableToTsv(quote, totals);
  assert.ok(tsv.includes('2\t"5"" 파이프\n(SUS)"\t"가\t나"\t2.5\tEA\t1150.5\t2876\t끝'));
  assert.ok(tsv.endsWith('\t5876\t'));
  const table = parseClipboardTable(tsv);
  assert.equal(table.length, 6);
  assert.ok(table.every((line) => line.length === 8));
  assert.deepEqual(table[4], ['2', '5" 파이프\n(SUS)', '가\t나', '2.5', 'EA', '1150.5', '2876', '끝']);
});

test('tableToTsv writes a lump group as its one line', () => {
  const quote = sampleQuote();
  quote.groups = [{
    id: 'g9', name: '현장 가설', spec: '작업 발판 외', remark: '', lump: true,
    rows: [{
      id: 'r9', kind: 'item', name: '현장 가설', spec: '', qtyMilli: 1000, unit: '식', price: 1700000, remark: '',
      basis: 'estimated', source: null, recheck: false, cost: null, ref: null,
    }],
  }];
  const totals = {
    detailUnit: 1000,
    groups: [{
      id: 'g9', no: 1, name: '현장 가설', subtotalUnits: 1700, qtySumMilli: 1000, qtyUnit: '식',
      rows: [{ id: 'r9', no: 1, kind: 'item', qtyMilli: 1000, unit: '식', specText: '', priceWon: 1700000, amountUnits: 1700 }],
    }],
  };
  assert.deepEqual(tableToTsv(quote, totals).split('\r\n'), [
    'NO\t품명\t사양\t수량\t단위\t단가\t금액\t비고',
    '1\t1. 현장 가설\t\t\t\t\t\t',
    '1\t현장 가설\t\t1\t식\t1700\t1700\t',
    '\t1. 소계\t\t1\t식\t\t1700\t',
  ]);
});

test('tableToTsv matches rows to their totals by id and needs totals', () => {
  const quote = tsvQuote();
  const totals = tsvTotals();
  totals.groups[0].rows.reverse();
  const lines = tableToTsv(quote, totals).split('\r\n');
  assert.equal(lines[2], '1\t기구 설계\t2인 5일\t10\tM/D\t300\t3000\t');
  assert.equal(lines[4], "2\t'=위험한 이름\t'+사양\t2.5\tEA\t1150.5\t2876\t'-비고");
  // a row the totals do not know is written with its texts only
  totals.groups[0].rows = totals.groups[0].rows.filter((row) => row.id !== 'r9');
  assert.equal(tableToTsv(quote, totals).split('\r\n')[4], "\t'=위험한 이름\t\t\t\t\t\t'-비고");
  for (const bad of [undefined, null, {}, { groups: [] }, { detailUnit: 10, groups: [] }, 'totals']) {
    assert.throws(() => tableToTsv(quote, bad), TypeError);
  }
  assert.throws(() => tableToTsv(null, tsvTotals()), TypeError);
  const frozenQuote = deepFreeze(tsvQuote());
  const frozenTotals = deepFreeze(tsvTotals());
  assert.equal(tableToTsv(frozenQuote, frozenTotals), tableToTsv(tsvQuote(), tsvTotals()));
});

// ---------------------------------------------------------------------------------------------------------------------

test('paste.js is pure: no browser or Node globals, imports only core modules, not calc.js', () => {
  const source = readFileSync(new URL('../../../quote/js/core/paste.js', import.meta.url), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\b(window|document|DOMParser|Blob|fetch|localStorage|navigator|process|Buffer|require)\b/);
  assert.doesNotMatch(code, /console\./);
  assert.doesNotMatch(code, /Math\.random|Date\.now|new Date/);
  const imports = [...code.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  assert.ok(imports.length > 0);
  for (const name of imports) assert.ok(['./num.js', './model.js', './labels.js'].includes(name), `paste.js imports ${name}`);
  assert.ok(source.endsWith('\n') && !source.includes('\r') && !source.includes('\t'));
  const invisible = new RegExp(`[${[[0, 9], [0xB, 0x1F], [0x7F, 0xA0], [0xAD, 0xAD], [0x61C, 0x61C], [0x200B, 0x200F],
    [0x2028, 0x202E], [0x2060, 0x206F], [0xFE0F, 0xFE0F], [0xFEFF, 0xFEFF]]
    .map(([from, to]) => `\\u{${from.toString(16)}}-\\u{${to.toString(16)}}`).join('')}]`, 'u');
  assert.doesNotMatch(source, invisible);
});
