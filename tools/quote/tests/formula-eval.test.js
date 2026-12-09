import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mulDivRound, roundToUnit } from '../../../quote/js/core/num.js';
import { evalFormula, recalcWorkbook, verifyWorkbook } from '../../../quote/js/sheet/formula-eval.js';

// ---------------------------------------------------------------------------------------------------------------
// Local helpers. sheet/spec.js owns the real A1 helpers; this test must not depend on it.
// ---------------------------------------------------------------------------------------------------------------

function colName(c) {
  let name = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function cellRef(r, c) {
  return `${colName(c)}${r + 1}`;
}

/** 'H32' -> [31, 7] */
function parseRef(ref) {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  let c = 0;
  for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
  return [Number(m[2]) - 1, c - 1];
}

const get = (cells) => (sheet, r, c) => cells[`${sheet}!${cellRef(r, c)}`] ?? null;

/** Evaluates a formula on sheet 'a' over cells written as { 'a!A1': 5 }. */
const calc = (text, cells = {}, sheet = 'a') => evalFormula(text, { sheet, get: get(cells) });

/**
 * { A1: 5, B2: { f: 'A1*2', v: 10 } } -> a sheet in the plain shape the evaluator reads:
 * rows indexed by 0-based row (with holes), cells keyed by 0-based column, each { v, f, s }.
 */
function sheetOf(name, cells) {
  const rows = [];
  for (const [ref, value] of Object.entries(cells)) {
    const [r, c] = parseRef(ref);
    rows[r] ??= { h: 15, cells: {} };
    rows[r].cells[c] = value !== null && typeof value === 'object'
      ? { v: value.v ?? null, f: value.f ?? null, s: value.s ?? null }
      : { v: value, f: null, s: null };
  }
  return { name, rows };
}

/** Small repeatable pseudo-random source (no Math.random in tests). */
function sequence(seed) {
  let s = seed >>> 0;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s % n;
  };
}

const isResult = (v) => typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean'
  || (v !== null && typeof v === 'object' && typeof v.error === 'string' && v.error !== '');

// What the evaluator says when Excel has no error value for the problem.
const UNREADABLE = '수식을 읽지 못했습니다';
const CIRCULAR = '순환 참조입니다';
const TOO_LARGE = '참조 범위가 너무 큽니다';
const NO_FUNCTION = '지원하지 않는 함수입니다';
const NO_NAME = '지원하지 않는 이름입니다';

// ---------------------------------------------------------------------------------------------------------------
// The basic examples every other module relies on.
// ---------------------------------------------------------------------------------------------------------------

test('basic examples', () => {
  assert.equal(evalFormula('E4*D4', { sheet: 'a', get: get({ 'a!E4': 400.5, 'a!D4': 2.5 }) }), 1001.25);
  assert.equal(evalFormula('ROUND(E4*D4,0)', { sheet: 'a', get: get({ 'a!E4': 400.5, 'a!D4': 2.5 }) }), 1001);
  assert.equal(evalFormula('ROUND(2.5*3,0)', { sheet: 'a', get: get({}) }), 8);
  assert.equal(evalFormula('ROUND(19547000,-6)', { sheet: 'a', get: get({}) }), 20000000);
  assert.equal(evalFormula('ROUNDDOWN(19547000,-6)', { sheet: 'a', get: get({}) }), 19000000);
  assert.equal(evalFormula('ROUNDUP(19000001,-6)', { sheet: 'a', get: get({}) }), 20000000);
  assert.equal(evalFormula("'내역서'!F7*1000", { sheet: '견적갑', get: get({ '내역서!F7': 4800 }) }), 4800000);
  assert.equal(
    evalFormula('SUM(H16:H18)*F27/100', { sheet: 'a', get: get({ 'a!H16': 100, 'a!H17': 200, 'a!F27': 3 }) }),
    9,
  );
  assert.equal(
    evalFormula('"合計金額 : "&TEXT(H32,"#,##0")&"원정(VAT별도)"', { sheet: 'a', get: get({ 'a!H32': 20000000 }) }),
    '合計金額 : 20,000,000원정(VAT별도)',
  );
  assert.equal(evalFormula('F7+F12-F3', { sheet: 'a', get: get({ 'a!F7': 1, 'a!F12': 2 }) }), 3);
  assert.ok(evalFormula('FOO(1)', { sheet: 'a', get: get({}) }).error);
});

// ---------------------------------------------------------------------------------------------------------------
// Literals, operators, precedence
// ---------------------------------------------------------------------------------------------------------------

test('number and text literals', () => {
  assert.equal(calc('0.03'), 0.03);
  assert.equal(calc('.5'), 0.5);
  assert.equal(calc('5.'), 5);
  assert.equal(calc('1E3'), 1000);
  assert.equal(calc('2E+2'), 200);
  assert.equal(calc('1.5e-2'), 0.015);
  assert.equal(calc('17770000'), 17770000);
  assert.equal(calc('"가 나 다"'), '가 나 다');
  assert.equal(calc('"a""b"'), 'a"b');
  assert.equal(calc('""'), '');
  assert.equal(calc('"=SUM(A1)"'), '=SUM(A1)');
  assert.equal(calc('TRUE'), true);
  assert.equal(calc('false'), false);
});

test('operator precedence, associativity and parentheses', () => {
  assert.equal(calc('1+2*3'), 7);
  assert.equal(calc('(1+2)*3'), 9);
  assert.equal(calc('2*3+4*6'), 30);
  assert.equal(calc('2*(3+4)*6'), 84);
  assert.equal(calc('20-8/4'), 18);
  assert.equal(calc('(20-8)/4'), 3);
  assert.equal(calc('20-4-3'), 13);            // left to right
  assert.equal(calc('20-(4-3)'), 19);
  assert.equal(calc('120/6/4'), 5);
  assert.equal(calc('120/(6/4)'), 80);
  assert.equal(calc('((2))'), 2);
  assert.equal(calc('(((1+2)*(3+4))-1)/4'), 5);
  assert.equal(calc('1+2&3+4'), '37');         // & binds looser than + and -
  assert.equal(calc('1&2*3'), '16');
  assert.equal(calc('1+1=2'), true);           // comparisons bind loosest
  assert.equal(calc('"a"&"b"="ab"'), true);
  assert.equal(calc('2*3>4+1'), true);
  assert.equal(calc(' 1 +\n\t2 '), 3);         // white space between tokens
  assert.equal(calc('=1+2'), 3);               // a leading "=" is tolerated
});

test('unary minus, unary plus and percent', () => {
  assert.equal(calc('-3+7'), 4);
  assert.equal(calc('2*-3'), -6);
  assert.equal(calc('-2*-3'), 6);
  assert.equal(calc('--3'), 3);
  assert.equal(calc('---3'), -3);
  assert.equal(calc('-(2+3)'), -5);
  assert.equal(calc('1--1'), 2);
  assert.equal(calc('8-+-2'), 10);
  assert.equal(calc('-A1', { 'a!A1': 4 }), -4);
  assert.equal(calc('-A1*-B1', { 'a!A1': 4, 'a!B1': 2.5 }), 10);
  assert.equal(calc('-SUM(A1:A2)', { 'a!A1': 4, 'a!A2': 6 }), -10);
  assert.ok(Object.is(calc('-A1'), 0));        // an empty cell negated is 0, never -0
  assert.ok(Object.is(calc('-0'), 0));
  assert.ok(Object.is(calc('0*-3'), 0));
  assert.equal(calc('+F7*1000', { 'a!F7': 4800 }), 4800000);   // hand-made sheets often start a formula with "+"
  assert.equal(calc('+"a"'), 'a');
  assert.deepEqual(calc('-"a"'), { error: '#VALUE!' });
  assert.equal(calc('--TRUE'), 1);
  assert.equal(calc('3%'), 0.03);
  assert.equal(calc('200*3%'), 6);
  assert.equal(calc('-50%'), -0.5);
  assert.equal(calc('A1%', { 'a!A1': 7 }), 0.07);
  assert.equal(calc('50%%'), 0.005);
});

test('concatenation turns numbers into the text Excel would show', () => {
  assert.equal(calc('"가 나"&" "&"다"'), '가 나 다');
  assert.equal(calc('A1&B1', { 'a!A1': 2.5, 'a!B1': 'SET' }), '2.5SET');
  assert.equal(calc('2.50&""'), '2.5');
  assert.equal(calc('10&""'), '10');
  assert.equal(calc('1000000&"원"'), '1000000원');
  assert.equal(calc('20000000&""'), '20000000');
  assert.equal(calc('-1.5&""'), '-1.5');
  assert.equal(calc('1/4&""'), '0.25');
  assert.equal(calc('0.1+0.2&""'), '0.3');                           // 15 significant digits, not 0.30000000000000004
  assert.equal(calc('1.1*1.1&""'), '1.21');
  assert.equal(calc('123.45678901234568&""'), '123.456789012346');
  assert.equal(calc('999999999999999&""'), '999999999999999');
  assert.equal(calc('0.001&""'), '0.001');
  assert.equal(calc('0.0000001&""'), '0.0000001');                   // small numbers stay plain while they fit
  assert.equal(calc('1E21&""'), '1E+21');
  assert.equal(calc('(1=1)&"/"&(1=2)'), 'TRUE/FALSE');
  assert.equal(calc('"x"&A1'), 'x');                                 // an empty cell is '' in &
});

// ---------------------------------------------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------------------------------------------

test('cell references: absolute marks, lower case, plain and quoted sheet names', () => {
  const seen = [];
  const ctx = { sheet: '견적갑', get: (sheet, r, c) => { seen.push([sheet, r, c]); return 1; } };
  const look = (text) => {
    seen.length = 0;
    assert.equal(evalFormula(text, ctx), 1, text);
    assert.equal(seen.length, 1, text);
    return seen[0];
  };
  assert.deepEqual(look('A1'), ['견적갑', 0, 0]);
  assert.deepEqual(look('H16'), ['견적갑', 15, 7]);
  assert.deepEqual(look('$H$16'), ['견적갑', 15, 7]);
  assert.deepEqual(look('H$16'), ['견적갑', 15, 7]);
  assert.deepEqual(look('$H16'), ['견적갑', 15, 7]);
  assert.deepEqual(look('h16'), ['견적갑', 15, 7]);
  assert.deepEqual(look('AB10'), ['견적갑', 9, 27]);
  assert.deepEqual(look('XFD1048576'), ['견적갑', 1048575, 16383]);
  assert.deepEqual(look("'내역서'!F7"), ['내역서', 6, 5]);
  assert.deepEqual(look("'내역서'!$F$7"), ['내역서', 6, 5]);
  assert.deepEqual(look('내역서!F7'), ['내역서', 6, 5]);
  assert.deepEqual(look('Sheet1!B2'), ['Sheet1', 1, 1]);
  assert.deepEqual(look("'시트 이름'!A1"), ['시트 이름', 0, 0]);
  assert.deepEqual(look("'2026 견적 내역 (1차)'!$B$2"), ['2026 견적 내역 (1차)', 1, 1]);
  assert.deepEqual(look("'A-1 설계+제작'!C3"), ['A-1 설계+제작', 2, 2]);
  assert.deepEqual(look("'It''s'!C3"), ["It's", 2, 2]);
  assert.deepEqual(look("'Q1'!A1"), ['Q1', 0, 0]);             // a sheet name that looks like a cell
});

test('references to empty cells', () => {
  assert.equal(calc('A1'), 0);                 // a formula that is only a reference shows 0
  assert.equal(calc('A1*7'), 0);
  assert.equal(calc('A1+B1+3'), 3);
  assert.equal(calc('F7+F12-F3', { 'a!F7': 1, 'a!F12': 2 }), 3);
  assert.equal(calc('A1&"x"'), 'x');
  assert.equal(calc('A1&B1'), '');
  assert.equal(calc('SUM(A1:C3)'), 0);
  assert.equal(calc('A1=0'), true);
  assert.equal(calc('A1=""'), true);
  assert.equal(calc('A1=B1'), true);
  assert.equal(calc('IF(A1,"y","n")'), 'n');
  assert.equal(calc('TEXT(A1,"#,##0")'), '0');
  assert.equal(calc('ROUND(A1,2)'), 0);
  assert.deepEqual(calc('7/A1'), { error: '#DIV/0!' });
  assert.equal(evalFormula('A1+1', { sheet: 'a', get: () => undefined }), 1);   // undefined is empty too
});

// ---------------------------------------------------------------------------------------------------------------
// Ranges and SUM
// ---------------------------------------------------------------------------------------------------------------

test('SUM over ranges across rows and columns', () => {
  const cells = { 'a!A1': 1, 'a!B1': 2, 'a!C1': 3, 'a!A2': 10, 'a!B2': 20, 'a!C2': 30, 'a!A3': 100, 'a!C3': 300 };
  assert.equal(calc('SUM(A1:A3)', cells), 111);      // down a column
  assert.equal(calc('SUM(A1:C1)', cells), 6);        // along a row
  assert.equal(calc('SUM(A1:C3)', cells), 466);      // a block (B3 is empty)
  assert.equal(calc('SUM(B1:C2)', cells), 55);
  assert.equal(calc('SUM(B2:B2)', cells), 20);
  assert.equal(calc('SUM(C3:A1)', cells), 466);      // corners in any order
  assert.equal(calc('SUM(A3:C1)', cells), 466);
  assert.equal(calc('SUM($A$1:$C$3)', cells), 466);
  assert.equal(calc('SUM(A$1:$C3)', cells), 466);
  assert.equal(calc('sum(a1:c3)', cells), 466);
  assert.equal(calc('SUM(A1)', cells), 1);
  assert.equal(calc('SUM(A1:A3,C1,7)', cells), 121);
  assert.equal(calc('SUM(A1:A2,B1:B2,C1:C2)', cells), 66);
  assert.equal(calc('SUM((A1:A3))', cells), 111);
  assert.equal(calc('SUM(A1:A2)*2+1', cells), 23);
  assert.equal(calc('SUM(2,3)', cells), 5);
  assert.equal(calc('SUM(TRUE,1)', cells), 2);
});

test('SUM over a range on another sheet', () => {
  const cells = { '내역서!F4': 3000, '내역서!F5': 1800, '다른 시트!A1': 1, '다른 시트!B2': 2 };
  assert.equal(evalFormula("SUM('내역서'!F4:F5)", { sheet: '견적갑', get: get(cells) }), 4800);
  assert.equal(evalFormula('SUM(내역서!F4:F5)', { sheet: '견적갑', get: get(cells) }), 4800);
  assert.equal(evalFormula("SUM('내역서'!$F$4:$F$5)*1000", { sheet: '견적갑', get: get(cells) }), 4800000);
  assert.equal(evalFormula("SUM('다른 시트'!A1:B2)", { sheet: '견적갑', get: get(cells) }), 3);
  assert.equal(evalFormula('SUM(F4:F5)', { sheet: '견적갑', get: get(cells) }), 0);   // own sheet has nothing there
});

test('SUM skips text, logical values and empty cells in a range, but not errors', () => {
  const cells = { 'a!A1': 5, 'a!A2': '설명 행', 'a!A3': true, 'a!A4': 7, 'a!A5': '12', 'a!A6': '' };
  assert.equal(calc('SUM(A1:A8)', cells), 12);
  assert.equal(calc('SUM(A2)', cells), 0);
  assert.equal(calc('SUM(A2:A3)', cells), 0);
  assert.deepEqual(calc('SUM("a",1)', cells), { error: '#VALUE!' });   // text typed as an argument is not skipped
  const broken = (sheet, r, c) => (r === 1 ? { error: '#DIV/0!' } : 5);
  assert.deepEqual(evalFormula('SUM(A1:A3)', { sheet: 'a', get: broken }), { error: '#DIV/0!' });
  assert.deepEqual(evalFormula('SUM(B1,A2)', { sheet: 'a', get: broken }), { error: '#DIV/0!' });
});

test('a range is only allowed as a function argument', () => {
  const cells = { 'a!A1': 1, 'a!A2': 2 };
  for (const text of [
    'A1:A2', '1+A1:A2', 'A1:A2*2', '-A1:A2', '"x"&A1:A2', 'ROUND(A1:A2,0)', 'IF(A1:A2,1,2)', 'TEXT(A1:A2,"0")', 'A1:A2=1',
  ]) {
    assert.deepEqual(calc(text, cells), { error: '#VALUE!' }, text);
  }
});

test('a range that is larger than any sheet in use is refused instead of walked cell by cell', () => {
  let calls = 0;
  const out = evalFormula('SUM(A1:XFD1048576)', { sheet: 'a', get: () => { calls += 1; return 1; } });
  assert.deepEqual(out, { error: TOO_LARGE });
  assert.equal(calls, 0);
  assert.deepEqual(evalFormula('1+SUM(B2:B1048576)', { sheet: 'a', get: () => 1 }), { error: TOO_LARGE });
  assert.equal(evalFormula('IF(1=1,5,SUM(A1:XFD1048576))', { sheet: 'a', get: () => 1 }), 5);
  assert.equal(evalFormula('SUM(A1:J5000)', { sheet: 'a', get: () => 1 }), 50000);
  assert.equal(evalFormula('SUM(A1:A1000000)', { sheet: 'a', get: () => 1 }), 1000000);
});

// ---------------------------------------------------------------------------------------------------------------
// Functions
// ---------------------------------------------------------------------------------------------------------------

test('nested functions', () => {
  const cells = { 'a!H16': 4800000, 'a!H17': 12970000, 'a!F27': 3 };
  assert.equal(calc('ROUND(SUM(H16:H26)*F27/100,0)', cells), 533100);
  assert.equal(calc('ROUNDUP(ROUND(SUM(H16:H26)*F27/100,0),-3)', cells), 534000);
  assert.equal(calc('ROUNDDOWN(SUM(H16:H17)+ROUND(SUM(H16:H26)*F27/100,0),-6)', cells), 18000000);
  assert.equal(calc('IF(SUM(H16:H17)>17000000,ROUND(SUM(H16:H17)/3,0),"-")', cells), 5923333);
  assert.equal(calc('IF(SUM(H16:H17)>18000000,ROUND(SUM(H16:H17)/3,0),"-")', cells), '-');
  assert.equal(calc('TEXT(ROUND(SUM(H16:H17)*7/100,0),"#,##0")&"원"', cells), '1,243,900원');
  assert.equal(calc('SUM(SUM(H16:H17),ROUND(1.5,0),IF(1=1,3,4))', cells), 17770005);
  assert.equal(calc('ROUND(ROUND(ROUND(1234.5678,3),2),1)', cells), 1234.6);
  assert.equal(calc('round( sum( H16:H17 ) , -6 )', cells), 18000000);     // names in any case, spaces anywhere
});

test('ROUND rounds half away from zero at positive, zero and negative digits', () => {
  for (const [text, want] of [
    ['ROUND(2.5,0)', 3], ['ROUND(3.5,0)', 4], ['ROUND(-2.5,0)', -3], ['ROUND(-3.5,0)', -4],
    ['ROUND(2.4,0)', 2], ['ROUND(-2.4,0)', -2], ['ROUND(2.6,0)', 3], ['ROUND(0.5,0)', 1],
    ['ROUND(0.49,0)', 0], ['ROUND(0.04,0)', 0],
    ['ROUND(1234.5678,2)', 1234.57], ['ROUND(1234.5678,1)', 1234.6], ['ROUND(-1234.5678,3)', -1234.568],
    ['ROUND(0.125,2)', 0.13], ['ROUND(-0.125,2)', -0.13], ['ROUND(533.1,3)', 533.1],
    ['ROUND(0.0004,3)', 0], ['ROUND(0.0005,3)', 0.001],
    ['ROUND(19547000,-6)', 20000000], ['ROUND(19499999,-6)', 19000000], ['ROUND(19500000,-6)', 20000000],
    ['ROUND(-19547000,-6)', -20000000],
    ['ROUND(19547000,-4)', 19550000], ['ROUND(19547000,-3)', 19547000], ['ROUND(15,-1)', 20], ['ROUND(14,-1)', 10],
    ['ROUND(499,-3)', 0], ['ROUND(500,-3)', 1000], ['ROUND(999999999999999,-3)', 1000000000000000],
    ['ROUND(123,4)', 123], ['ROUND(0,3)', 0], ['ROUND(0,-3)', 0],
    ['ROUND(2.567,1.9)', 2.6], ['ROUND(1234.5,-1.9)', 1230],            // digits are cut to a whole number
  ]) {
    assert.equal(calc(text), want, text);
  }
  assert.ok(Object.is(calc('ROUND(-0.4,0)'), 0));
  assert.ok(Object.is(calc('ROUND(-499,-3)'), 0));
});

test('ROUND does not flip when the binary product only misses the half by floating-point noise', () => {
  // Exact in binary: nothing to repair.
  assert.equal(calc('ROUND(400.5*2.5,0)'), 1001);
  assert.equal(calc('ROUND(3001*0.5,0)'), 1501);
  // Decimal fractions that binary cannot hold: the products come out a hair below the half.
  assert.equal(1.005 * 100, 100.49999999999999);
  assert.equal(45 * 0.7, 31.499999999999996);
  assert.equal(25 * 2.3, 57.49999999999999);
  assert.equal(2684387500 * 0.7 / 100, 18790712.499999996);
  assert.equal(calc('ROUND(1.005*100,0)'), 101);
  assert.equal(calc('ROUND(45*0.7,0)'), 32);
  assert.equal(calc('ROUND(-45*0.7,0)'), -32);
  assert.equal(calc('ROUND(E4*D4,0)', { 'a!E4': 45, 'a!D4': 0.7 }), 32);
  assert.equal(calc('ROUND(E4*D4,0)', { 'a!E4': 25, 'a!D4': 2.3 }), 58);
  // An amount that is too large for a fixed tiny nudge before rounding.
  assert.equal(calc('ROUND(SUM(H16:H26)*F27/100,0)', { 'a!H16': 2684387500, 'a!F27': 0.7 }), 18790713);
  assert.equal(calc('ROUND(1.005,2)'), 1.01);
  assert.equal(calc('ROUND(-1.005,2)'), -1.01);
  assert.equal(calc('ROUND(2.675,2)'), 2.68);
  assert.equal(calc('ROUND(0.285,2)'), 0.29);
  // A number that really is below the half stays below.
  assert.equal(calc('ROUND(100.4999999999,0)'), 100);
  assert.equal(calc('ROUND(2.4999999999,0)'), 2);
  assert.equal(calc('ROUND(31.4999,0)'), 31);
  assert.equal(calc('ROUND(1.0049999,2)'), 1);
});

test('ROUNDDOWN and ROUNDUP', () => {
  for (const [text, want] of [
    ['ROUNDDOWN(19547000,-6)', 19000000], ['ROUNDDOWN(19999999,-6)', 19000000], ['ROUNDDOWN(20000000,-6)', 20000000],
    ['ROUNDDOWN(-19547000,-6)', -19000000], ['ROUNDDOWN(19547000,-4)', 19540000], ['ROUNDDOWN(999,-3)', 0],
    ['ROUNDDOWN(2.999,0)', 2], ['ROUNDDOWN(-2.999,0)', -2], ['ROUNDDOWN(1234.5678,2)', 1234.56],
    ['ROUNDDOWN(0.9,0)', 0], ['ROUNDDOWN(7,2)', 7],
    ['ROUNDUP(19000001,-6)', 20000000], ['ROUNDUP(19000000,-6)', 19000000], ['ROUNDUP(19547000,-6)', 20000000],
    ['ROUNDUP(-19000001,-6)', -20000000], ['ROUNDUP(19547000,-4)', 19550000],
    ['ROUNDUP(1,-3)', 1000], ['ROUNDUP(0,-3)', 0],
    ['ROUNDUP(2.001,0)', 3], ['ROUNDUP(-2.001,0)', -3], ['ROUNDUP(1234.5611,2)', 1234.57],
    ['ROUNDUP(0.0001,0)', 1], ['ROUNDUP(3,0)', 3], ['ROUNDUP(7,2)', 7],
    // floating-point noise around a whole number is not a reason to step …
    ['ROUNDUP(0.1*3*10,0)', 3],           // 3.0000000000000004 in binary
    ['ROUNDDOWN(1.15*100,0)', 115],       // 114.99999999999999 in binary
    // … but a real difference is, however small it is next to the unit
    ['ROUNDUP(19000000.0001,-6)', 20000000], ['ROUNDDOWN(2.9999999999,0)', 2], ['ROUNDUP(3.0000000001,0)', 4],
  ]) {
    assert.equal(calc(text), want, text);
  }
  assert.ok(Object.is(calc('ROUNDDOWN(-0.9,0)'), 0));
});

test('row amounts agree with the integer arithmetic of the app: ROUND(E*D,0)', () => {
  // detailUnit = how many won one price unit of the detail sheet is (1000 or 1); quantities are thousandths.
  for (const detailUnit of [1000, 1]) {
    const den = 1000 * detailUnit;
    const cases = [
      [2500, 400500], [500, 3001000], [700, 45000], [2300, 25000], [1000, 6400000], [3000, 1150000], [125, 4000],
    ];
    const next = sequence(20261203 + detailUnit);
    for (let i = 0; i < 1500; i++) cases.push([1 + next(999999), 1 + next(999999999)]);
    // exact halves: quantity x price = (n + 0.5) units
    let ties = 0;
    for (const qtyMilli of [500, 1500, 2500, 12500, 125, 375, 300, 700, 900, 1100, 2300, 4600, 1, 999]) {
      for (let p0 = 1; p0 <= den; p0++) {
        if ((qtyMilli * p0) % den !== den / 2) continue;
        for (let i = 0; i < 40; i++) {
          cases.push([qtyMilli, p0 + den * next(Math.floor(900000000 / den))]);
          ties += 1;
        }
        break;
      }
    }
    assert.ok(ties >= 300, `only ${ties} exact halves were generated`);
    for (const [qtyMilli, priceWon] of cases) {
      const got = calc('ROUND(E4*D4,0)', { 'a!E4': priceWon / detailUnit, 'a!D4': qtyMilli / 1000 });
      assert.equal(got, mulDivRound(qtyMilli, priceWon, den), `${qtyMilli / 1000} x ${priceWon / detailUnit}`);
    }
  }
});

test('row amounts in won agree with the integer arithmetic of the app: ROUND(E*ROUND(D*1000,0)/1000,0)', () => {
  // The formula of a detail sheet in won: the price times the quantity in thousandths is a whole number that a double
  // holds exactly, so an exact half stays exact, also where the binary product E*D misses it (above about 2^32 won).
  const formula = 'ROUND(E4*ROUND(D4*1000,0)/1000,0)';
  assert.ok(2.3 * 2690000005 < 6187000011.5);
  assert.equal(calc(formula, { 'a!E4': 2690000005, 'a!D4': 2.3 }), 6187000012);
  const next = sequence(4294967);
  const cases = [[2300, 2690000005], [2500, 3], [1500, 333], [700, 45000], [2300, 25], [1, 499], [1, 500],
    [999, 999999]];
  for (let i = 0; i < 1500; i++) cases.push([1 + next(999999), 1 + next(999999999)]);   // below 10^12 won
  let ties = 0;
  while (ties < 600) {
    const qtyMilli = 1 + next(99999);
    const near = Math.max(1, Math.round((2 ** next(43) * 1000) / qtyMilli));   // from 1 won up to about 2^42 won
    for (let k = 0; k < 1000; k++) {
      if ((BigInt(qtyMilli) * BigInt(near + k)) % 1000n !== 500n) continue;
      cases.push([qtyMilli, near + k]);
      ties += 1;
      break;
    }
  }
  for (const [qtyMilli, priceWon] of cases) {
    const got = calc(formula, { 'a!E4': priceWon, 'a!D4': qtyMilli / 1000 });
    assert.equal(got, mulDivRound(qtyMilli, priceWon, 1000), `${qtyMilli / 1000} x ${priceWon}`);
  }
});

test('mark-up amounts agree with the integer arithmetic of the app: ROUND(SUM(...)*rate/100,0)', () => {
  const next = sequence(46359);
  let ties = 0;
  for (const rate of [3, 7, 2.5, 0.7, 3.3, 0.125, 7.777, 0]) {
    const rateMilli = Math.round(rate * 1000);
    const sums = [17770000, 2684387500, 999999999, 20, 60, 500, 1500];
    for (let i = 0; i < 400; i++) sums.push(1 + next(1000000) * 100000 + next(100000));
    // exact halves: sum x rate / 100 = n + 0.5 won
    for (let s0 = 1; s0 <= 100000; s0++) {
      if ((s0 * rateMilli) % 100000 !== 50000) continue;
      for (let i = 0; i < 200; i++) {
        sums.push(s0 + 100000 * next(1000000));
        ties += 1;
      }
      break;
    }
    for (const sum of sums) {
      const part = Math.floor(sum / 3);
      const cells = { 'a!H16': part, 'a!H17': sum - part, 'a!F27': rate };
      const got = calc('ROUND(SUM(H16:H26)*F27/100,0)', cells);
      assert.equal(got, mulDivRound(sum, rateMilli, 100000), `${sum} at ${rate}%`);
    }
  }
  assert.ok(ties >= 1000, `only ${ties} exact halves were generated`);
});

test('totals agree with the integer arithmetic of the app: ROUND / ROUNDDOWN / ROUNDUP(sum,-n)', () => {
  const next = sequence(1203);
  const sums = [19547000, 19500000, 19499999, 19000000, 19000001, 20000000, 999999, 1000000, 0, 1, 999999999999999];
  for (let i = 0; i < 500; i++) sums.push(next(1000000) * 1000000 + next(1000000));
  for (const [digits, unit] of [[-3, 1000], [-4, 10000], [-5, 100000], [-6, 1000000]]) {
    for (const sum of sums) {
      const cells = { 'a!H31': sum };
      const at = `${sum} ${digits}`;
      assert.equal(calc(`ROUND(H31,${digits})`, cells), roundToUnit(sum, unit, 'round'), `ROUND ${at}`);
      assert.equal(calc(`ROUNDDOWN(H31,${digits})`, cells), roundToUnit(sum, unit, 'floor'), `ROUNDDOWN ${at}`);
      assert.equal(calc(`ROUNDUP(H31,${digits})`, cells), roundToUnit(sum, unit, 'ceil'), `ROUNDUP ${at}`);
    }
  }
});

test('TEXT with the two supported formats', () => {
  for (const [text, want] of [
    ['TEXT(20000000,"#,##0")', '20,000,000'], ['TEXT(0,"#,##0")', '0'], ['TEXT(7,"#,##0")', '7'],
    ['TEXT(999,"#,##0")', '999'], ['TEXT(1000,"#,##0")', '1,000'], ['TEXT(123456,"#,##0")', '123,456'],
    ['TEXT(1234567,"#,##0")', '1,234,567'], ['TEXT(999999999999999,"#,##0")', '999,999,999,999,999'],
    ['TEXT(1234567.4,"#,##0")', '1,234,567'], ['TEXT(1234.5,"#,##0")', '1,235'], ['TEXT(999.5,"#,##0")', '1,000'],
    ['TEXT(0.5,"#,##0")', '1'],
    ['TEXT(-1500,"#,##0")', '-1,500'], ['TEXT(-547000,"#,##0")', '-547,000'], ['TEXT(-1234.5,"#,##0")', '-1,235'],
    ['TEXT(-999999.5,"#,##0")', '-1,000,000'], ['TEXT(-999.4,"#,##0")', '-999'],
    ['TEXT(1234567.5,"0")', '1234568'], ['TEXT(2.5,"0")', '3'], ['TEXT(-2.5,"0")', '-3'], ['TEXT(1234,"0")', '1234'],
    ['TEXT(45*0.7,"0")', '32'],                    // same 15-digit view as ROUND
    ['TEXT(-0.4,"0")', '-0'],                      // Excel keeps the sign of a negative number that rounds to zero
    ['TEXT("가나","#,##0")', '가나'],               // text passes through unchanged
  ]) {
    assert.equal(calc(text), want, text);
  }
  assert.equal(calc('TEXT(H32,"#,##0")', { 'a!H32': 19000000 }), '19,000,000');
  for (const text of [
    'TEXT(1,"0.00")', 'TEXT(1,"#,##0.0")', 'TEXT(1,"yyyy")', 'TEXT(1,"")', 'TEXT(1)', 'TEXT(1,"0","0")', 'TEXT()',
  ]) {
    assert.equal(typeof calc(text).error, 'string', text);
  }
});

test('IF with comparisons', () => {
  const cells = { 'a!A1': 3, 'a!B1': 7, 'a!C1': 'abc', 'a!D1': '' };
  for (const [text, want] of [
    ['A1=3', true], ['A1<>3', false], ['A1<B1', true], ['A1>B1', false], ['A1<=3', true], ['A1>=B1', false],
    ['B1>=7', true], ['A1<>B1', true],
    ['C1="ABC"', true],                  // text compares without regard to case
    ['C1<>"abd"', true], ['"a"<"b"', true], ['"b"<="a"', false],
    ['A1<C1', true], ['C1>1000000', true],          // any number sorts before any text
    ['D1=""', true], ['E1=""', true], ['E1=0', true], ['E1<1', true], ['E1<>""', false],
    ['TRUE>C1', true], ['FALSE<TRUE', true],        // logical values sort last
    // numbers are compared the way they are shown: at 15 significant digits
    ['0.1+0.2=0.3', true], ['0.1+0.2>0.3', false], ['0.1+0.2<>0.3', false], ['45*0.7=31.5', true], ['45*0.7>=31.5', true],
    ['1.0000001>1', true], ['1.0000001=1', false], ['17770000*3/100=533100', true], ['-0.5<-0.4', true], ['2>10', false],
  ]) {
    assert.equal(calc(text, cells), want, text);
  }
  assert.equal(calc('IF(A1<B1,"작다","크다")', cells), '작다');
  assert.equal(calc('IF(A1>B1,"작다","크다")', cells), '크다');
  assert.equal(calc('IF(A1>B1,1/0,A1*2)', cells), 6);            // the branch that is not taken is not evaluated
  assert.equal(calc('IF(A1<B1,A1*2,FOO(1))', cells), 6);
  assert.equal(calc('IF(A1=3,IF(B1=7,"both","one"),"none")', cells), 'both');
  assert.equal(calc('IF(E1="","",E1*2)', cells), '');
  assert.equal(calc('IF(A1="","",A1*2)', cells), 6);
  assert.equal(calc('IF(A1>B1,1)', cells), false);               // no third argument
  assert.equal(calc('IF(1,"y","n")'), 'y');
  assert.equal(calc('IF(0,"y","n")'), 'n');
  assert.equal(calc('IF(TRUE,1,2)'), 1);
  assert.equal(calc('IF(false,1,2)'), 2);
  assert.equal(calc('if(a1=3,"y","n")', cells), 'y');
  assert.deepEqual(calc('IF("abc",1,2)'), { error: '#VALUE!' });
  assert.deepEqual(calc('IF(1/0,1,2)'), { error: '#DIV/0!' });
  assert.equal(typeof calc('IF(1)').error, 'string');
  assert.equal(typeof calc('IF(1,2,3,4)').error, 'string');
});

test('IFERROR catches Excel error values only; what this evaluator cannot work out stays an error', () => {
  assert.equal(calc('IFERROR(1/0,"없음")'), '없음');
  assert.equal(calc('IFERROR(A1/B1,0)', { 'a!A1': 7 }), 0);
  assert.equal(calc('IFERROR(E4*D4,0)', { 'a!E4': '300', 'a!D4': 10 }), 0);       // #VALUE! from a text
  assert.equal(calc('IFERROR(E4*D4,0)', { 'a!E4': 300, 'a!D4': 10 }), 3000);
  assert.equal(calc('IFERROR("x","y")'), 'x');
  assert.equal(calc('IFERROR(A1,"y")'), 0);                                     // an empty cell is no error
  assert.equal(calc('IFERROR(#REF!,1)'), 1);
  assert.equal(calc('IFERROR(A1,2)', {}, 'a'), 0);
  assert.equal(evalFormula('IFERROR(A1*2,-1)', { sheet: 'a', get: () => ({ error: '#N/A' }) }), -1);
  assert.equal(calc('IFERROR(1,1/0)'), 1, 'the fallback is only worked out when it is needed');
  assert.deepEqual(calc('IFERROR(1/0,1/0)'), { error: '#DIV/0!' });
  assert.equal(calc('iferror(1/0,5)'), 5);
  // A function or name this evaluator does not know: Excel may well show a value, so no fallback is guessed.
  assert.deepEqual(calc('IFERROR(NUMBERSTRING(1500,1),"x")'), { error: `${NO_FUNCTION}: NUMBERSTRING` });
  assert.deepEqual(calc('IFERROR(Rate*2,0)'), { error: `${NO_NAME}: Rate` });
  assert.deepEqual(calc('"合計 : "&IFERROR(NUMBERSTRING(H1,1),TEXT(H1,"#,##0"))', { 'a!H1': 7100000 }),
    { error: `${NO_FUNCTION}: NUMBERSTRING` });
  assert.equal(typeof calc('IFERROR(1)').error, 'string');
  assert.equal(typeof calc('IFERROR(1,2,3)').error, 'string');
});

test('TRUNC cuts towards zero, to whole numbers or to the given digits, like ROUNDDOWN', () => {
  assert.equal(calc('TRUNC(7107700,-4)'), 7100000);
  assert.equal(calc('TRUNC(-7107700,-4)'), -7100000);
  assert.equal(calc('TRUNC(H1,-4)', { 'a!H1': 7109999.6 }), 7100000);
  assert.equal(calc('TRUNC(2.789)'), 2);
  assert.equal(calc('TRUNC(-2.789)'), -2);
  assert.equal(calc('TRUNC(2.789,2)'), 2.78);
  assert.equal(calc('TRUNC(A1)'), 0);
  assert.equal(calc('trunc(19.99,0)'), 19);
  assert.deepEqual(calc('TRUNC("x")'), { error: '#VALUE!' });
  assert.deepEqual(calc('TRUNC(1/0,-4)'), { error: '#DIV/0!' });
  assert.equal(typeof calc('TRUNC()').error, 'string');
  assert.equal(typeof calc('TRUNC(1,2,3)').error, 'string');
  for (const [x, digits] of [[188700.4, 0], [1234.5678, 2], [-1234.5678, 1], [99999, -4], [0.1 + 0.2, 1], [45 * 0.7, 0]]) {
    assert.equal(calc(`TRUNC(${x},${digits})`), calc(`ROUNDDOWN(${x},${digits})`), `${x}, ${digits}`);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------------------------

test('Excel error values', () => {
  assert.deepEqual(calc('1/0'), { error: '#DIV/0!' });
  assert.deepEqual(calc('0/0'), { error: '#DIV/0!' });
  assert.deepEqual(calc('A1/B1', { 'a!A1': 7 }), { error: '#DIV/0!' });
  assert.deepEqual(calc('"abc"*2'), { error: '#VALUE!' });
  assert.deepEqual(calc('2+"3"'), { error: '#VALUE!' });               // text is never read as a number
  assert.deepEqual(calc('A1+1', { 'a!A1': '삼' }), { error: '#VALUE!' });
  assert.deepEqual(calc('A1+1', { 'a!A1': '' }), { error: '#VALUE!' });  // an empty text is text, not an empty cell
  assert.deepEqual(calc('E4*D4', { 'a!E4': '300', 'a!D4': 10 }), { error: '#VALUE!' });
  assert.deepEqual(calc('ROUND("x",0)'), { error: '#VALUE!' });
  assert.deepEqual(calc('ROUND(1,"x")'), { error: '#VALUE!' });
  assert.deepEqual(calc('1E308*1E10'), { error: '#NUM!' });
  assert.deepEqual(calc('1E999'), { error: '#NUM!' });
  assert.deepEqual(calc('ROUNDUP(1,-400)'), { error: '#NUM!' });
  // error values written in a formula, and error values coming from cells, pass through everything
  assert.deepEqual(calc('#REF!*1000'), { error: '#REF!' });
  assert.deepEqual(calc('SUM(#REF!)'), { error: '#REF!' });
  assert.deepEqual(calc('#N/A'), { error: '#N/A' });
  for (const text of [
    '1+1/0*2', '-(1/0)', '(1/0)%', '"x"&1/0', '1/0&"x"', '1/0=1', 'SUM(1,1/0)', 'ROUND(1/0,0)', 'ROUND(1,1/0)',
    'TEXT(1/0,"0")', 'IF(1=1,1/0,2)',
  ]) {
    assert.deepEqual(calc(text), { error: '#DIV/0!' }, text);
  }
  const broken = { sheet: 'a', get: () => ({ error: '#NAME?' }) };
  assert.deepEqual(evalFormula('A1*2', broken), { error: '#NAME?' });
  assert.deepEqual(evalFormula('"합계 "&A1', broken), { error: '#NAME?' });
  assert.deepEqual(evalFormula('A1', { sheet: 'a', get: () => NaN }), { error: '#NUM!' });
  assert.deepEqual(evalFormula('A1+1', { sheet: 'a', get: () => Infinity }), { error: '#NUM!' });
  assert.deepEqual(evalFormula('A1+1', { sheet: 'a', get: () => ({}) }), { error: '#VALUE!' });
});

test('unknown functions, unsupported names and bad syntax are errors', () => {
  assert.deepEqual(calc('FOO(1)'), { error: `${NO_FUNCTION}: FOO` });
  assert.deepEqual(calc('VLOOKUP(A1,B1:C9,2,0)'), { error: `${NO_FUNCTION}: VLOOKUP` });
  assert.deepEqual(calc('1+foo(2)*3'), { error: `${NO_FUNCTION}: FOO` });
  assert.deepEqual(calc('LOG10(100)'), { error: `${NO_FUNCTION}: LOG10` });     // looks like a cell, is a call
  assert.deepEqual(calc('단가표'), { error: `${NO_NAME}: 단가표` });
  assert.deepEqual(calc('1+Rate*2'), { error: `${NO_NAME}: Rate` });
  assert.deepEqual(calc('1+'), { error: UNREADABLE });
  assert.deepEqual(calc('2^3'), { error: UNREADABLE });
  for (const text of [
    '', '   ', '=', '==1', '1+', '*2', '1+*2', '(1+2', '1+2)', '()', '1 2', '1,5', '1..2', '"abc', '"a" "b"',
    'SUM(1,', 'SUM(1 2)', 'SUM(,1)', 'SUM(1,)', 'SUM()', 'ROUND(1)', 'ROUND(1,2,3)', 'ROUNDUP()', 'ROUNDDOWN(1)',
    "'시트!A1", "'시트'A1", "'시트'", "'시트'!", "'시트'!1", "'시트'!SUM(A1)", 'Sheet1!', 'Sheet1!Sheet2!A1', 'Sheet1!A1:Sheet1!B2',
    'A1:', 'A1:B', ':A1', 'A1:B2:C3', '1:2', 'SUM(A:A)', 'SUM(1:3)', 'A1 B1', 'A0', 'XFE1', 'A1048577', 'AAAA1',
    '2^3', '{1,2}', '[1]Sheet1!A1', '@A1', 'A1#', '#REF', '#BAD!', '1;2', 'SUM(A1;A2)', 'A1!B1!C1', '"a"!A1', '3A',
    'Name', 'A1.B2',
  ]) {
    const out = calc(text);
    assert.equal(typeof out?.error, 'string', `${JSON.stringify(text)} gave ${JSON.stringify(out)}`);
    assert.ok(out.error.length > 0);
  }
});

test('evalFormula never throws', () => {
  const ctx = { sheet: 'a', get: get({}) };
  for (const text of [null, undefined, 42, 4.5, true, {}, [], () => 1, Symbol('x')]) {
    assert.equal(typeof evalFormula(text, ctx).error, 'string');
  }
  assert.equal(evalFormula('1+1'), 2);                                    // no cells needed, no context needed
  assert.equal(evalFormula('1+1', null), 2);
  assert.equal(typeof evalFormula('A1+1').error, 'string');
  assert.equal(typeof evalFormula('A1+1', null).error, 'string');
  assert.equal(typeof evalFormula('A1+1', {}).error, 'string');
  assert.equal(typeof evalFormula('SUM(A1:B2)', { sheet: 'a', get: 5 }).error, 'string');
  const failing = (Kind) => ({ sheet: 'a', get: () => { throw new Kind('boom'); } });
  assert.equal(typeof evalFormula('A1+1', failing(Error)).error, 'string');
  assert.equal(typeof evalFormula('SUM(A1:A3)', failing(TypeError)).error, 'string');
  // deep nesting and very long formulas must not exhaust the stack
  assert.equal(typeof evalFormula(`${'('.repeat(5000)}1${')'.repeat(5000)}`, ctx).error, 'string');
  assert.equal(typeof evalFormula(`${'SUM('.repeat(3000)}1${')'.repeat(3000)}`, ctx).error, 'string');
  assert.equal(evalFormula(`${'('.repeat(30)}1${')'.repeat(30)}`, ctx), 1);
  assert.equal(evalFormula(Array(20000).fill('1').join('+'), ctx), 20000);
  assert.equal(evalFormula(Array(20000).fill('"a"').join('&'), ctx).length, 20000);
  assert.equal(evalFormula(`${'-'.repeat(10001)}1`, ctx), -1);
  assert.equal(evalFormula(`1${'%'.repeat(3)}`, ctx), 0.000001);
  assert.equal(evalFormula(`SUM(${Array(5000).fill('A1').join(',')})`, { sheet: 'a', get: () => 2 }), 10000);
});

test('garbage in, a value or an error out', () => {
  const pieces = [
    '1', '2.5', '0', '"a"', '""', 'A1', '$B$2', "'시 트'!C3", 'SUM(', 'ROUND(', 'ROUNDUP(', 'IF(', 'TEXT(', '"#,##0"',
    '(', ')', ',', ':', '+', '-', '*', '/', '&', '=', '<', '>', '<>', '<=', '%', '!', '#REF!', ' ', '"', "'", 'FOO',
    'TRUE', '.', 'E', '-6', '\n', '견적갑',
  ];
  const next = sequence(7);
  const ctx = { sheet: 'a', get: (sheet, r, c) => [3, 'x', null, 2.5, true][(r + c) % 5] };
  for (let i = 0; i < 6000; i++) {
    let text = '';
    for (let n = 1 + next(12); n > 0; n--) text += pieces[next(pieces.length)];
    const out = evalFormula(text, ctx);
    assert.ok(isResult(out), `${JSON.stringify(text)} gave ${JSON.stringify(out)}`);
  }
});

test('the module is pure: no code evaluation, no browser objects', () => {
  const source = readFileSync(new URL('../../../quote/js/sheet/formula-eval.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\beval\s*\(/);
  assert.doesNotMatch(source, /\bFunction\s*\(/);
  assert.doesNotMatch(source, /\b(window|document|localStorage|DOMParser|Blob|fetch)\b/);
  assert.doesNotMatch(source, /console\./);
});

// ---------------------------------------------------------------------------------------------------------------
// recalcWorkbook
// ---------------------------------------------------------------------------------------------------------------

test('recalcWorkbook follows a chain across two sheets, whatever the sheet order', () => {
  const spec = {
    sheets: [
      sheetOf('표지', {
        B1: { f: "'내역 1'!C3*1000" },
        A2: 500,
        B2: { f: 'B1+A2' },
        B3: { f: '"합계 "&TEXT(B2,"#,##0")' },
      }),
      sheetOf('내역 1', {
        A1: 2, B1: 300, C1: { f: 'B1*A1' },
        A2: 3, B2: 150.5, C2: { f: 'ROUND(B2*A2,0)' },
        C3: { f: 'SUM(C1:C2)' },
        C5: { f: "'표지'!B2/1000" },          // and back again
      }),
    ],
  };
  const { values, errors } = recalcWorkbook(spec);
  assert.deepEqual(errors, []);
  assert.ok(values instanceof Map);
  assert.deepEqual([...values], [
    ['표지!B1', 1052000], ['표지!B2', 1052500], ['표지!B3', '합계 1,052,500'],
    ['내역 1!C1', 600], ['내역 1!C2', 452], ['내역 1!C3', 1052], ['내역 1!C5', 1052.5],
  ]);
});

test('recalcWorkbook computes from the inputs, never from cached results', () => {
  const cells = { A1: 2, B1: { f: 'A1*8', v: 999 }, C1: { f: 'B1+1', v: 17 }, D1: { f: 'C1&"개"', v: '?' } };
  const spec = { sheets: [sheetOf('s', cells)] };
  const { values, errors } = recalcWorkbook(spec);
  assert.deepEqual(errors, []);
  assert.deepEqual([...values], [['s!B1', 16], ['s!C1', 17], ['s!D1', '17개']]);
  assert.equal(spec.sheets[0].rows[0].cells[1].v, 999);       // the spec itself is left alone
});

test('recalcWorkbook reads sparse rows, style-only cells and odd shapes', () => {
  const styled = { v: null, f: null, s: { border: { b: 'thin' } } };
  const spec = {
    sheets: [
      {
        name: '가',
        rows: [
          undefined,
          { h: 15, cells: { 0: { v: 4, f: null, s: null }, 1: styled, 2: { v: null, f: 'SUM(A1:B9)*2', s: null } } },
          null,
          { h: 15 },
          { h: 15, cells: {} },
        ],
      },
      { name: '나' },
      { name: '다', rows: [{ cells: { 0: { f: "'가'!C2+'나'!A1" }, 1: { v: 1, f: '' }, 2: { v: 2, f: null } } }] },
    ],
  };
  const { values, errors } = recalcWorkbook(spec);
  assert.deepEqual(errors, []);
  assert.deepEqual([...values], [['가!C2', 8], ['다!A1', 8]]);
  for (const odd of [undefined, null, {}, { sheets: null }, { sheets: [] }, { sheets: [null, {}] }]) {
    const out = recalcWorkbook(odd);
    assert.equal(out.values.size, 0);
    assert.deepEqual(out.errors, []);
    assert.deepEqual(verifyWorkbook(odd), []);
  }
});

test('circular references are reported, not followed', () => {
  const spec = {
    sheets: [
      sheetOf('가', {
        A1: { f: 'B1+1' }, B1: { f: 'A1+1' },          // two cells that need each other
        C1: { f: 'A1*2' },                             // needs a cell on the circle
        D1: { f: '2+3' },                              // has nothing to do with it
        E1: { f: 'E1+1' },                             // needs itself
        F1: 1, F2: 2, F3: { f: 'SUM(F1:F3)' },         // sums a range that contains itself
        G1: { f: "'나'!A1" },                          // a circle over two sheets
        H1: { f: 'D1*2' },
      }),
      sheetOf('나', { A1: { f: "'가'!G1+1" }, B1: { f: 'IF(1=1,7,B1)' } }),
    ],
  };
  const { values, errors } = recalcWorkbook(spec);
  assert.deepEqual([...values], [['가!D1', 5], ['가!H1', 10]]);
  // sheet by sheet, row by row: F3 comes after everything in row 1
  assert.deepEqual(
    errors.map((e) => `${e.sheet}!${e.ref}`),
    ['가!A1', '가!B1', '가!C1', '가!E1', '가!G1', '가!F3', '나!A1', '나!B1'],
  );
  for (const e of errors) assert.equal(e.error, CIRCULAR);
  const bad = verifyWorkbook(spec);
  assert.equal(bad.find((m) => m.ref === 'E1').recalculated, CIRCULAR);
});

test('a long chain of dependent cells does not exhaust the stack', () => {
  const n = 20000;
  const down = {};       // every cell needs the one below it: the first formula met is the deepest one
  for (let i = 1; i < n; i++) down[`A${i}`] = { f: `A${i + 1}+1` };
  down[`A${n}`] = 1;
  const up = {};         // every cell needs the one above it
  up.A1 = 1;
  for (let i = 2; i <= n; i++) up[`A${i}`] = { f: `A${i - 1}+1` };
  const { values, errors } = recalcWorkbook({ sheets: [sheetOf('아래로', down), sheetOf('위로', up)] });
  assert.deepEqual(errors, []);
  assert.equal(values.get('아래로!A1'), n);
  assert.equal(values.get('위로!A20000'), n);
  // a circle of the same length is still found
  down[`A${n}`] = { f: 'A1+1' };
  const circle = recalcWorkbook({ sheets: [sheetOf('아래로', down)] });
  assert.equal(circle.values.size, 0);
  assert.equal(circle.errors.length, n);
  assert.ok(circle.errors.every((e) => e.error === CIRCULAR));
});

test('recalcWorkbook: unknown sheets, unreadable formulas and errors that spread', () => {
  const spec = {
    sheets: [
      sheetOf('Sheet1', {
        A1: { f: "'없는 시트'!A1+1" },
        A2: { f: "SUM('없는 시트'!A1:B2)" },
        A3: { f: '1+' },
        A4: { f: 'A3*2' },                    // needs the unreadable one
        A5: { f: 'VLOOKUP(1,B1:C2,2,0)' },
        A6: { f: 'B6/C6' }, B6: 7,
        A7: { f: 'A6+1' },
        A8: { f: 'B8*2' }, B8: '삼백',
        A9: { f: "sheet1!B6+'SHEET1'!B6" },     // sheet names are matched without regard to case
        A10: { f: 'IF(B6>1,B6,A3)' },         // the unreadable cell is in the branch that is not taken
      }),
    ],
  };
  const { values, errors } = recalcWorkbook(spec);
  assert.deepEqual([...values], [['Sheet1!A9', 14], ['Sheet1!A10', 7]]);
  assert.deepEqual(errors, [
    { sheet: 'Sheet1', ref: 'A1', error: '#REF!' },
    { sheet: 'Sheet1', ref: 'A2', error: '#REF!' },
    { sheet: 'Sheet1', ref: 'A3', error: UNREADABLE },
    { sheet: 'Sheet1', ref: 'A4', error: UNREADABLE },
    { sheet: 'Sheet1', ref: 'A5', error: `${NO_FUNCTION}: VLOOKUP` },
    { sheet: 'Sheet1', ref: 'A6', error: '#DIV/0!' },
    { sheet: 'Sheet1', ref: 'A7', error: '#DIV/0!' },
    { sheet: 'Sheet1', ref: 'A8', error: '#VALUE!' },
  ]);
});

test('recalcWorkbook clips a huge range to the cells that exist', () => {
  const data = {};
  for (let i = 1; i <= 200; i++) data[`${colName(i % 7)}${i}`] = i;
  const spec = {
    sheets: [
      sheetOf('표지', {
        A1: { f: "SUM('내역'!A1:XFD1048576)" },
        A2: { f: "SUM('내역'!A150:XFD1048576)" },
        A3: { f: "SUM('내역'!H1:XFD1048576)" },
      }),
      sheetOf('내역', data),
    ],
  };
  const { values, errors } = recalcWorkbook(spec);
  assert.deepEqual(errors, []);
  assert.equal(values.get('표지!A1'), 20100);
  assert.equal(values.get('표지!A2'), 8925);       // 150 + … + 200
  assert.equal(values.get('표지!A3'), 0);
});

// ---------------------------------------------------------------------------------------------------------------
// verifyWorkbook
// ---------------------------------------------------------------------------------------------------------------

test('verifyWorkbook reports exactly the cell whose cached value is wrong', () => {
  const make = (subtotal) => ({
    sheets: [
      sheetOf('견적갑', {
        H16: { f: "'내역서'!F6*1000", v: 4800000 },
        H17: { f: 'ROUND(H16*3/100,0)', v: 144000 },
        B12: { f: '"합계 "&TEXT(H16+H17,"#,##0")', v: '합계 4,944,000' },
      }),
      sheetOf('내역서', {
        D4: 10, E4: 300, F4: { f: 'E4*D4', v: 3000 },
        D5: 6, E5: 300, F5: { f: 'E5*D5', v: 1800 },
        F6: { f: 'SUM(F4:F5)', v: subtotal },
      }),
    ],
  });
  assert.deepEqual(verifyWorkbook(make(4800)), []);
  // the cells that use F6 are recalculated from the formulas, so only F6 itself is reported
  assert.deepEqual(verifyWorkbook(make(4700)), [{ sheet: '내역서', ref: 'F6', cached: 4700, recalculated: 4800 }]);
});

test('verifyWorkbook: tolerance for numbers, exact text, missing and wrong kinds of cached values, errors', () => {
  const check = (cell, inputs = {}) => verifyWorkbook({ sheets: [sheetOf('s', { ...inputs, Z9: cell })] });
  const report = (cached, recalculated) => [{ sheet: 's', ref: 'Z9', cached, recalculated }];
  // numbers: equal within 1e-6
  assert.deepEqual(check({ f: '20000-17770-533.1-1243.9', v: 453 }), []);
  assert.deepEqual(check({ f: '0.1+0.2', v: 0.3 }), []);
  assert.deepEqual(check({ f: '1/3', v: 0.3333333 }), []);
  assert.deepEqual(check({ f: '1/3', v: 0.33333 }), report(0.33333, 1 / 3));
  assert.deepEqual(check({ f: '100+1', v: 101.0000005 }), []);
  assert.deepEqual(check({ f: '100+1', v: 100.9999995 }), []);
  assert.deepEqual(check({ f: '100+1', v: 101.000002 }), report(101.000002, 101));
  assert.deepEqual(check({ f: '100+1', v: 100.999998 }), report(100.999998, 101));
  assert.deepEqual(check({ f: '19547000+0', v: 19547001 }), report(19547001, 19547000));      // one won off is off
  assert.deepEqual(check({ f: '100+1', v: 100 }), report(100, 101));
  assert.deepEqual(check({ f: '100+1', v: NaN }).length, 1);
  // text: exactly equal
  assert.deepEqual(check({ f: '"합계 "&TEXT(A1,"#,##0")', v: '합계 1,234' }, { A1: 1234 }), []);
  assert.deepEqual(check({ f: '"합계 "&TEXT(A1,"#,##0")', v: '합계 1234' }, { A1: 1234 }), report('합계 1234', '합계 1,234'));
  assert.deepEqual(check({ f: '"a"', v: 'a ' }), report('a ', 'a'));
  // a formula cell without a cached value
  assert.deepEqual(check({ f: '1+1', v: null }), report(null, 2));
  assert.deepEqual(check({ f: '1+1' }), report(null, 2));
  const bare = { sheets: [{ name: 's', rows: [{ cells: { 0: { f: '1+1' } } }] }] };
  assert.deepEqual(verifyWorkbook(bare), [{ sheet: 's', ref: 'A1', cached: null, recalculated: 2 }]);
  // number against text
  assert.deepEqual(check({ f: '1+1', v: '2' }), report('2', 2));
  assert.deepEqual(check({ f: '"2"', v: 2 }), report(2, '2'));
  assert.deepEqual(check({ f: 'A1', v: '' }), report('', 0));
  // a formula that ends in an error never matches, whatever is cached
  assert.deepEqual(check({ f: '1/0', v: 0 }), report(0, '#DIV/0!'));
  assert.deepEqual(check({ f: '1/0', v: '#DIV/0!' }), report('#DIV/0!', '#DIV/0!'));
  assert.deepEqual(check({ f: 'SUM(', v: 5 }), report(5, UNREADABLE));
  assert.deepEqual(check({ f: 'Z9+1', v: 5 }), report(5, CIRCULAR));
  // cells without a formula are not checked
  assert.deepEqual(verifyWorkbook({ sheets: [sheetOf('s', { A1: 5, B1: '=A1*2', C1: null })] }), []);
});

// ---------------------------------------------------------------------------------------------------------------
// The formulas this app writes into the cover sheet and the detail sheet, at the addresses of the standard form,
// with the dummy quote Q1: direct 17,770,000 + 3 % + 7 % = 19,547,000, rounded to 20,000,000.
// ---------------------------------------------------------------------------------------------------------------

function q1Cells() {
  const cover = {
    B12: { f: '"合計金額 : "&TEXT(H32,"#,##0")&"원정(VAT별도)"', v: '合計金額 : 20,000,000원정(VAT별도)' },
    H12: { f: 'H32', v: 20000000 },
    B16: 1, C16: '설계', D16: 'M/D 기준', E16: '식', F16: 1,
    G16: { f: 'H16', v: 4800000 }, H16: { f: "'내역서'!F6*1000", v: 4800000 },
    B17: 2, C17: '제작', D17: '컨베이어 L=18m', E17: '식', F17: 1,
    G17: { f: 'H17', v: 12970000 }, H17: { f: "'내역서'!F11*1000", v: 12970000 },
    B27: 3, C27: '관리비', E27: '%', F27: 3, H27: { f: 'ROUND(SUM(H16:H26)*F27/100,0)', v: 533100 },
    B28: 4, C28: '기업이윤', E28: '%', F28: 7, H28: { f: 'ROUND(SUM(H16:H26)*F28/100,0)', v: 1243900 },
    B31: '소  계', H31: { f: 'SUM(H16:H30)', v: 19547000 },
    B32: '合      計      金      額', H32: { f: 'ROUND(H31,-6)', v: 20000000 },
    D33: '▷ 부가가치세 별도',
  };
  // rows of the item area without a group keep their styles and have no values
  for (let row = 18; row <= 26; row++) {
    for (const col of 'BCDEFGHI') cover[`${col}${row}`] = { v: null, f: null, s: { size: 10 } };
  }
  const detail = {
    A1: '내   역   서',
    A2: 'NO', B2: '품      명', C2: '사양', D2: '수량', E2: '단 가 (천 원)', F2: '금   액 (천  원)', G2: '비  고',
    A3: 1, B3: '1. 설계',
    A4: 1, B4: '기구 설계', C4: '2인 5일', D4: 10, E4: 300, F4: { f: 'E4*D4', v: 3000 },
    A5: 2, B5: '제어 설계', C5: '1인 6일', D5: 6, E5: 300, F5: { f: 'E5*D5', v: 1800 },
    B6: '1. 소계', D6: { f: 'SUM(D4:D5)', v: 16 }, F6: { f: 'SUM(F4:F5)', v: 4800 },
    A7: 2, B7: '2. 제작',
    A8: 1, B8: '분리·이동', C8: 'L=18m', D8: 1, E8: 6400, F8: { f: 'E8*D8', v: 6400 },
    A9: 2, B9: '구동부 재조립', C9: '3.7kW 모터', D9: 3, E9: 1150, F9: { f: 'E9*D9', v: 3450 },
    A10: 3, B10: '지지 프레임 보강', C10: 'SS400 □100', D10: 4, E10: 780, F10: { f: 'E10*D10', v: 3120 },
    B11: '2. 소계', F11: { f: 'SUM(F8:F10)', v: 12970 },
    B12: '총 소  계', F12: { f: 'F6+F11', v: 17770 },
    B13: 'GRAND TOTAL', F13: { f: 'F12*1000', v: 17770000 },
  };
  return { cover, detail };
}

/** Q1 as a two-sheet workbook; `edit` may change the cell literals first. */
function q1Book(edit = () => {}) {
  const cells = q1Cells();
  edit(cells);
  return { sheets: [sheetOf('견적갑', cells.cover), sheetOf('내역서', cells.detail)] };
}

/** Sets the total row and the two cells of the header that repeat it. */
function setTotal(cover, formula, total) {
  cover.H32 = { f: formula, v: total };
  cover.H12 = { f: 'H32', v: total };
  cover.B12 = { f: '"合計金額 : "&TEXT(H32,"#,##0")&"원정(VAT별도)"', v: `合計金額 : ${total.toLocaleString('en-US')}원정(VAT별도)` };
}

test('standard form: cover and detail formulas of Q1', () => {
  const book = q1Book();
  assert.deepEqual(verifyWorkbook(book), []);
  const { values, errors } = recalcWorkbook(book);
  assert.deepEqual(errors, []);
  assert.deepEqual([...values], [
    ['견적갑!B12', '合計金額 : 20,000,000원정(VAT별도)'], ['견적갑!H12', 20000000],
    ['견적갑!G16', 4800000], ['견적갑!H16', 4800000], ['견적갑!G17', 12970000], ['견적갑!H17', 12970000],
    ['견적갑!H27', 533100], ['견적갑!H28', 1243900], ['견적갑!H31', 19547000], ['견적갑!H32', 20000000],
    ['내역서!F4', 3000], ['내역서!F5', 1800], ['내역서!D6', 16], ['내역서!F6', 4800],
    ['내역서!F8', 6400], ['내역서!F9', 3450], ['내역서!F10', 3120], ['내역서!F11', 12970],
    ['내역서!F12', 17770], ['내역서!F13', 17770000],
  ]);
});

test('standard form: a wrong number anywhere shows up as that cell', () => {
  // a price typed over after the amounts were cached
  const priced = q1Book(({ detail }) => { detail.E9 = 1200; });
  assert.deepEqual(verifyWorkbook(priced).map((m) => `${m.sheet}!${m.ref}=${m.recalculated}`), [
    '견적갑!G17=13120000', '견적갑!H17=13120000', '견적갑!H27=537600', '견적갑!H28=1254400', '견적갑!H31=19712000',
    '내역서!F9=3600', '내역서!F11=13120', '내역서!F12=17920', '내역서!F13=17920000',
  ]);
  // a cover line that points at the wrong subtotal
  const linked = q1Book(({ cover }) => { cover.H17.f = "'내역서'!F6*1000"; });
  assert.deepEqual(verifyWorkbook(linked).map((m) => m.ref), ['B12', 'H12', 'G17', 'H17', 'H27', 'H28', 'H31', 'H32']);
  // a subtotal whose range misses the last row
  const short = q1Book(({ detail }) => { detail.F11.f = 'SUM(F8:F9)'; });
  assert.deepEqual(verifyWorkbook(short).slice(-3), [
    { sheet: '내역서', ref: 'F11', cached: 12970, recalculated: 9850 },
    { sheet: '내역서', ref: 'F12', cached: 17770, recalculated: 14650 },
    { sheet: '내역서', ref: 'F13', cached: 17770000, recalculated: 14650000 },
  ]);
  // a subtotal whose range runs into itself
  const self = q1Book(({ detail }) => { detail.F6.f = 'SUM(F4:F6)'; });
  assert.deepEqual(
    verifyWorkbook(self).find((m) => m.sheet === '내역서' && m.ref === 'F6'),
    { sheet: '내역서', ref: 'F6', cached: 4800, recalculated: CIRCULAR },
  );
  // the sentence of the header line
  const sentence = q1Book(({ cover }) => { cover.B12.v = '合計金額 : 20000000원정(VAT별도)'; });
  assert.deepEqual(verifyWorkbook(sentence), [{
    sheet: '견적갑',
    ref: 'B12',
    cached: '合計金額 : 20000000원정(VAT별도)',
    recalculated: '合計金額 : 20,000,000원정(VAT별도)',
  }]);
});

test('standard form: the adjust modes change only the total formula', () => {
  for (const [formula, total] of [
    ['ROUNDDOWN(H31,-6)', 19000000], ['ROUNDUP(H31,-6)', 20000000], ['ROUND(H31,-4)', 19550000],
    ['ROUND(H31,-5)', 19500000], ['ROUNDDOWN(H31,-3)', 19547000], ['H31', 19547000],
  ]) {
    const book = q1Book(({ cover }) => setTotal(cover, formula, total));
    assert.deepEqual(verifyWorkbook(book), [], formula);
    assert.equal(recalcWorkbook(book).values.get('견적갑!H32'), total, formula);
  }
});

test('standard form: manual adjust row', () => {
  const book = q1Book(({ cover }) => {
    cover.C29 = '조정';
    cover.H29 = -547000;                              // a typed number, not a formula
    cover.H31 = { f: 'SUM(H16:H30)', v: 19000000 };
    setTotal(cover, 'H31', 19000000);
  });
  assert.deepEqual(verifyWorkbook(book), []);
  const { values } = recalcWorkbook(book);
  assert.equal(values.get('견적갑!H31'), 19000000);
  assert.equal(values.get('견적갑!B12'), '合計金額 : 19,000,000원정(VAT별도)');
});

test('standard form: detail sheet in won', () => {
  const book = q1Book(({ cover, detail }) => {
    for (const row of [4, 5, 8, 9, 10]) {
      detail[`E${row}`] *= 1000;
      detail[`F${row}`].v *= 1000;
    }
    detail.F6.v = 4800000;
    detail.F11.v = 12970000;
    detail.F12.v = 17770000;
    detail.F13 = { f: 'F12', v: 17770000 };
    cover.H16.f = "'내역서'!F6";
    cover.H17.f = "'내역서'!F11";
  });
  assert.deepEqual(verifyWorkbook(book), []);
  assert.equal(recalcWorkbook(book).values.get('견적갑!H32'), 20000000);
});

test('standard form: decimal quantities use ROUND, and exact halves go up', () => {
  const book = q1Book(({ cover, detail }) => {
    Object.assign(detail, {
      D4: 2.5, E4: 400.5, F4: { f: 'ROUND(E4*D4,0)', v: 1001 },      // 1001.25
      D5: 0.5, E5: 3001, F5: { f: 'ROUND(E5*D5,0)', v: 1501 },       // 1500.5
      D6: { f: 'SUM(D4:D5)', v: 3 }, F6: { f: 'SUM(F4:F5)', v: 2502 },
      D8: 0.7, E8: 45, F8: { f: 'ROUND(E8*D8,0)', v: 32 },           // 31.5, binary 31.499999999999996
      D9: 2.3, E9: 25, F9: { f: 'ROUND(E9*D9,0)', v: 58 },           // 57.5, binary 57.49999999999999
      D10: 1.125, E10: 780.444, F10: { f: 'ROUND(E10*D10,0)', v: 878 },   // 877.9995
      F11: { f: 'SUM(F8:F10)', v: 968 },
      F12: { f: 'F6+F11', v: 3470 },
      F13: { f: 'F12*1000', v: 3470000 },
    });
    cover.G16.v = 2502000; cover.H16.v = 2502000;
    cover.G17.v = 968000; cover.H17.v = 968000;
    cover.H27.v = 104100; cover.H28.v = 242900;
    cover.H31.v = 3817000;
    setTotal(cover, 'ROUND(H31,-6)', 4000000);
  });
  assert.equal(mulDivRound(700, 45000, 1000000), 32);
  assert.equal(mulDivRound(2300, 25000, 1000000), 58);
  assert.equal(mulDivRound(1125, 780444, 1000000), 878);
  assert.equal(mulDivRound(3470000, 3000, 100000), 104100);
  assert.equal(mulDivRound(3470000, 7000, 100000), 242900);
  assert.deepEqual(verifyWorkbook(book), []);
});

test('standard form: a note row inside the subtotal range, and a lump group', () => {
  const book = {
    sheets: [
      sheetOf('견적갑', {
        H16: { f: "'내역서'!F7*1000", v: 4800000 },
        H17: { f: "'내역서'!F10*1000", v: 1700000 },
        H31: { f: 'SUM(H16:H30)', v: 6500000 },
      }),
      sheetOf('내역서', {
        A3: 1, B3: '1. 설계',
        A4: 1, B4: '기구 설계', D4: 10, E4: 300, F4: { f: 'E4*D4', v: 3000 },
        B5: '설명',                                                   // note row: text only, merged across B:G
        A6: 2, B6: '제어 설계', D6: 6, E6: 300, F6: { f: 'E6*D6', v: 1800 },
        B7: '1. 소계', D7: { f: 'SUM(D4:D6)', v: 16 }, F7: { f: 'SUM(F4:F6)', v: 4800 },
        A8: 2, B8: '2. 현장 가설',
        A9: 1, B9: '현장 가설', D9: 1, E9: 1700, F9: { f: 'E9*D9', v: 1700 },     // lump group: its one row, 1식
        B10: '2. 소계', F10: { f: 'SUM(F9:F9)', v: 1700 },
        B11: '총 소  계', F11: { f: 'F7+F10', v: 6500 },
        B12: 'GRAND TOTAL', F12: { f: 'F11*1000', v: 6500000 },
      }),
    ],
  };
  assert.deepEqual(verifyWorkbook(book), []);
  assert.equal(recalcWorkbook(book).values.get('견적갑!H31'), 6500000);
  // Text inside a SUM range is skipped, but text as an operand of * is an error, and the error spreads.
  const detailRows = book.sheets[1].rows;
  detailRows[4].cells[3] = { v: '-', f: null, s: null };                  // D5
  assert.deepEqual(verifyWorkbook(book), []);
  detailRows[4].cells[5] = { v: 0, f: 'E5*D5', s: null };                 // F5
  assert.deepEqual(verifyWorkbook(book).map((m) => `${m.ref}=${m.recalculated}`), [
    'H16=#VALUE!', 'H31=#VALUE!', 'F5=#VALUE!', 'F7=#VALUE!', 'F11=#VALUE!', 'F12=#VALUE!',
  ]);
});

test('standard form: tail rows of the detail sheet', () => {
  const book = q1Book(({ detail }) => {
    Object.assign(detail, {
      B13: '관리비 (3%)', F13: { f: "'견적갑'!H27/1000", v: 533.1 },
      B14: '기업이윤 (7%)', F14: { f: "'견적갑'!H28/1000", v: 1243.9 },
      B15: '조정', F15: { f: 'F16-F12-F13-F14', v: 453 },
      B16: '합계', F16: { f: "'견적갑'!H32/1000", v: 20000 },
      B17: 'GRAND TOTAL', F17: { f: "'견적갑'!H32", v: 20000000 },
    });
  });
  assert.deepEqual(verifyWorkbook(book), []);
  const { values } = recalcWorkbook(book);
  assert.equal(values.get('내역서!F13'), 533.1);
  assert.equal(values.get('내역서!F14'), 1243.9);
  assert.ok(Math.abs(values.get('내역서!F15') - 453) < 1e-9);
  assert.equal(values.get('내역서!F17'), 20000000);
  // without an adjustment the tail has no 조정 row and the sum row follows the mark-ups
  const plain = q1Book(({ cover, detail }) => {
    setTotal(cover, 'H31', 19547000);
    Object.assign(detail, {
      B13: '관리비 (3%)', F13: { f: "'견적갑'!H27/1000", v: 533.1 },
      B14: '기업이윤 (7%)', F14: { f: "'견적갑'!H28/1000", v: 1243.9 },
      B15: '합계', F15: { f: "'견적갑'!H32/1000", v: 19547 },
      B16: 'GRAND TOTAL', F16: { f: "'견적갑'!H32", v: 19547000 },
    });
  });
  assert.deepEqual(verifyWorkbook(plain), []);
});

test('standard form: 13 groups shift the cover rows and make a long + chain', () => {
  const n = 13;
  const cover = {};
  const detail = {};
  const subtotals = [];
  let direct = 0;
  for (let g = 1; g <= n; g++) {
    const head = 3 * g;                    // detail rows: group header, one item, subtotal
    const qtyMilli = g * 1500;             // 1.5, 3, 4.5 …
    const priceWon = 100500 * g;           // 100.5, 201 … thousand won
    const amount = mulDivRound(qtyMilli, priceWon, 1000000);
    detail[`A${head}`] = g;
    detail[`B${head}`] = `${g}. 그룹 ${g}`;
    detail[`D${head + 1}`] = qtyMilli / 1000;
    detail[`E${head + 1}`] = priceWon / 1000;
    detail[`F${head + 1}`] = { f: `ROUND(E${head + 1}*D${head + 1},0)`, v: amount };
    detail[`F${head + 2}`] = { f: `SUM(F${head + 1}:F${head + 1})`, v: amount };
    subtotals.push(`F${head + 2}`);
    cover[`B${15 + g}`] = g;
    cover[`G${15 + g}`] = { f: `H${15 + g}`, v: amount * 1000 };
    cover[`H${15 + g}`] = { f: `'내역서'!F${head + 2}*1000`, v: amount * 1000 };
    direct += amount * 1000;
  }
  const totalRow = 3 * n + 3;
  detail[`F${totalRow}`] = { f: subtotals.join('+'), v: direct / 1000 };
  detail[`F${totalRow + 1}`] = { f: `F${totalRow}*1000`, v: direct };
  // cover: item area rows 16-28, 관리비 29, 기업이윤 30, box rows 31-32, 소계 33, 合計金額 34
  const mgmt = mulDivRound(direct, 3000, 100000);
  const profit = mulDivRound(direct, 7000, 100000);
  const total = roundToUnit(direct + mgmt + profit, 1000000, 'round');
  Object.assign(cover, {
    B29: n + 1, F29: 3, H29: { f: 'ROUND(SUM(H16:H28)*F29/100,0)', v: mgmt },
    B30: n + 2, F30: 7, H30: { f: 'ROUND(SUM(H16:H28)*F30/100,0)', v: profit },
    H33: { f: 'SUM(H16:H32)', v: direct + mgmt + profit },
    H34: { f: 'ROUND(H33,-6)', v: total },
    H12: { f: 'H34', v: total },
    B12: { f: '"合計金額 : "&TEXT(H34,"#,##0")&"원정(VAT별도)"', v: `合計金額 : ${total.toLocaleString('en-US')}원정(VAT별도)` },
  });
  const book = { sheets: [sheetOf('견적갑', cover), sheetOf('내역서', detail)] };
  assert.equal(subtotals.length, 13);
  assert.ok(direct > 0 && total > 0);
  assert.deepEqual(verifyWorkbook(book), []);
  assert.equal(recalcWorkbook(book).values.get('견적갑!H34'), total);
});

test('SUBTOTAL(9, ...) sums like SUM but leaves out the cells whose formula uses SUBTOTAL', () => {
  const cells = {
    A1: { v: null, f: 'SUBTOTAL(9,A2:A3)' }, A2: { v: 5 }, A3: { v: 7 },
    A4: { v: null, f: 'SUBTOTAL(9,A5:A5)' }, A5: { v: 3 },
  };
  const get = (sheet, rr) => {
    const cell = cells[`A${rr + 1}`];
    if (!cell) return null;
    return cell.f ? evalFormula(cell.f, ctx) : cell.v;
  };
  const formula = (sheet, rr) => cells[`A${rr + 1}`]?.f ?? null;
  const ctx = { sheet: 'S', get, formula };
  assert.equal(evalFormula('SUBTOTAL(9,A1:A5)', ctx), 15);
  assert.equal(evalFormula('SUBTOTAL(9,A1:A3)', ctx), 12);
  assert.equal(evalFormula('SUM(A1:A5)', ctx), 30);
  assert.deepEqual(evalFormula('SUBTOTAL(9,A1:A5)', { sheet: 'S', get }), { error: '셀 값을 읽을 수 없습니다' });
  assert.match(evalFormula('SUBTOTAL(109,A2:A3)', ctx).error, /SUBTOTAL\(109\)/);
});

test('recalcWorkbook: SUBTOTAL of a total leaves out the section subtotals inside its range', () => {
  const spec = {
    sheets: [sheetOf('내역서', {
      H1: { f: 'SUBTOTAL(9,H2:H3)' }, H2: 100, H3: 50,
      H4: { f: 'SUBTOTAL(9,H5:H5)' }, H5: 30,
      H6: { f: 'SUBTOTAL(9,H1:H5)' },
      H7: { f: 'ROUND(H6*F7/100,0)' }, F7: 2.23,
    })],
  };
  const { values, errors } = recalcWorkbook(spec);
  assert.deepEqual(errors, []);
  assert.deepEqual([...values], [
    ['내역서!H1', 150], ['내역서!H4', 30], ['내역서!H6', 180], ['내역서!H7', 4],
  ]);
});
