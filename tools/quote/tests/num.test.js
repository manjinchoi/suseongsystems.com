import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_WON, parseDecimal, parseMoney, formatInt, milliToText, decimalsOfMilli, mulDivRound, roundToUnit,
  toDateSerial, fromDateSerial, isIsoDate, todayLocalISO, isoToKoreanDate, isoToYymmdd, pctToMilli,
} from '../../../quote/js/core/num.js';

test('parseDecimal reads quantities as milli-units', () => {
  assert.deepEqual(parseDecimal('1,234.5'), { ok: true, milli: 1234500 });
  assert.deepEqual(parseDecimal(' ２.５０ '), { ok: true, milli: 2500 });
  assert.deepEqual(parseDecimal('-3'), { ok: true, milli: -3000 });
  assert.deepEqual(parseDecimal('.5'), { ok: true, milli: 500 });
  assert.deepEqual(parseDecimal('007'), { ok: true, milli: 7000 });
  assert.deepEqual(parseDecimal('-0'), { ok: true, milli: 0 });
  assert.deepEqual(parseDecimal('2.5', 1), { ok: true, milli: 2500 });
});

test('parseDecimal says why it refuses', () => {
  assert.equal(parseDecimal('1.2345').reason, 'decimals');
  assert.equal(parseDecimal('2.55', 1).reason, 'decimals');
  assert.equal(parseDecimal('').reason, 'empty');
  assert.equal(parseDecimal('   ').reason, 'empty');
  assert.equal(parseDecimal(null).reason, 'empty');
  assert.equal(parseDecimal('abc').reason, 'nan');
  assert.equal(parseDecimal('1e3').reason, 'nan');
  assert.equal(parseDecimal('.').reason, 'nan');
  assert.equal(parseDecimal('1.2.3').reason, 'nan');
  assert.equal(parseDecimal('=1+1').reason, 'nan');
  assert.equal(parseDecimal('99999999999999').reason, 'range');
});

test('parseMoney reads won amounts the way people type or paste them', () => {
  assert.deepEqual(parseMoney('₩1,200원'), { ok: true, value: 1200 });
  assert.deepEqual(parseMoney('１２３'), { ok: true, value: 123 });
  assert.deepEqual(parseMoney('-500'), { ok: true, value: -500 });
  assert.deepEqual(parseMoney('−500'), { ok: true, value: -500 });
  assert.deepEqual(parseMoney(' 1 200 000 '), { ok: true, value: 1200000 });
  assert.deepEqual(parseMoney('1200.00'), { ok: true, value: 1200 });
  assert.deepEqual(parseMoney(String(MAX_WON)), { ok: true, value: MAX_WON });
  assert.equal(parseMoney('12.5').ok, false);
  assert.equal(parseMoney('12.5').reason, 'decimals');
  assert.equal(parseMoney('').reason, 'empty');
  assert.equal(parseMoney('천원').reason, 'nan');
  assert.equal(parseMoney('1000000000000000').reason, 'range');
});

test('commas and spaces are read only as thousands separators in their places', () => {
  const decimals = [
    ['1,234', 1234000], ['1,234,567.5', 1234567500], ['-1,000', -1000000], ['+1,000', 1000000],
    ['12,345.678', 12345678], ['999,999.999', 999999999], ['１，２３４．５', 1234500], ['1 200', 1200000], ['1 234', 1234000],
    ['１　２００', 1200000], ['- 1,000', -1000000], ['1,000.', 1000000], ['0', 0], ['0.5', 500], ['1234.5', 1234500],
  ];
  for (const [text, milli] of decimals) assert.deepEqual(parseDecimal(text), { ok: true, milli }, text);
  const money = [
    ['₩1,200원', 1200], ['1,234,567', 1234567], ['-1,000', -1000], ['￦１，２００', 1200], ['\\1,200', 1200],
    ['1,200 원', 1200], [' 1 200 000 ', 1200000], ['999,999,999,999,999', MAX_WON], ['1,000.00', 1000],
  ];
  for (const [text, value] of money) assert.deepEqual(parseMoney(text), { ok: true, value }, text);
  const refused = [
    '1,5', '1,00', '12,34,567', '1,2345', ',123', '123,', '1,,234', '1, 234', '1 ,234', '0,123', '01,234', '1 5',
    '1  200', '1,234 567', '1 234,567', '1.234,5', '1,234.5,6', '1,234,5678', ',', '1,234,',
  ];
  for (const text of refused) {
    assert.deepEqual(parseDecimal(text), { ok: false, reason: 'nan' }, text);
    assert.deepEqual(parseMoney(text), { ok: false, reason: 'nan' }, text);
  }
  assert.equal(parseMoney('1,000.5').reason, 'decimals', 'well-formed digits keep their own reason');
  assert.equal(parseDecimal('1,234,567,890,123').reason, 'range');
});

test('formatInt and milliToText', () => {
  assert.equal(formatInt(1234567), '1,234,567');
  assert.equal(formatInt(-5), '-5');
  assert.equal(formatInt(0), '0');
  assert.equal(formatInt(-0), '0');
  assert.equal(formatInt(999), '999');
  assert.equal(formatInt(1000), '1,000');
  assert.equal(formatInt(NaN), '');
  assert.equal(milliToText(2500), '2.5');
  assert.equal(milliToText(10000), '10');
  assert.equal(milliToText(1234500), '1,234.5');
  assert.equal(milliToText(1234500, { group: false }), '1234.5');
  assert.equal(milliToText(125), '0.125');
  assert.equal(milliToText(-2050), '-2.05');
  assert.equal(milliToText(0), '0');
  assert.equal(decimalsOfMilli(2500), 1);
  assert.equal(decimalsOfMilli(3000), 0);
  assert.equal(decimalsOfMilli(2050), 2);
  assert.equal(decimalsOfMilli(-125), 3);
});

test('mulDivRound equals Excel ROUND(a*b/den, 0)', () => {
  assert.equal(mulDivRound(2500, 400500, 1000000), 1001);
  assert.equal(mulDivRound(500, 3001000, 1000000), 1501);
  assert.equal(mulDivRound(300, 500, 100000), 2);
  assert.equal(mulDivRound(-300, 500, 100000), -2);
  assert.equal(mulDivRound(1, 1, 3), 0);
  assert.equal(mulDivRound(2, 1, 3), 1);
  assert.equal(mulDivRound(0, 5, 7), 0);
  assert.equal(mulDivRound(1000000000, 9999999000, 1000000), 9999999000000);
  assert.equal(mulDivRound(17770000, 3000, 100000), 533100);
  assert.equal(mulDivRound(17770000, 2500, 100000), 444250);
  assert.throws(() => mulDivRound(1.5, 2, 1), TypeError);
  assert.throws(() => mulDivRound(1, 2, 0), TypeError);
});

test('roundToUnit equals Excel ROUND / ROUNDDOWN / ROUNDUP with negative digits', () => {
  assert.equal(roundToUnit(19547000, 1000000, 'round'), 20000000);
  assert.equal(roundToUnit(19547000, 1000000, 'floor'), 19000000);
  assert.equal(roundToUnit(19000001, 1000000, 'ceil'), 20000000);
  assert.equal(roundToUnit(19000000, 1000000, 'ceil'), 19000000);
  assert.equal(roundToUnit(19500000, 1000000, 'round'), 20000000);
  assert.equal(roundToUnit(19499999, 1000000, 'round'), 19000000);
  assert.equal(roundToUnit(-19547000, 1000000, 'floor'), -19000000);
  assert.equal(roundToUnit(-19547000, 1000000, 'round'), -20000000);
  assert.equal(roundToUnit(19547000, 10000, 'round'), 19550000);
  assert.equal(roundToUnit(499, 1000, 'round'), 0);
  assert.equal(roundToUnit(-499, 1000, 'round'), 0);
  assert.equal(roundToUnit(999999999999999, 1000, 'floor'), 999999999999000);
  assert.throws(() => roundToUnit(1, 1000, 'nearest'), TypeError);
});

test('dates use the Excel 1900 serial and the local calendar', () => {
  assert.equal(toDateSerial('2026-12-03'), 46359);
  assert.equal(fromDateSerial(46359), '2026-12-03');
  assert.equal(toDateSerial('1900-03-01'), 61);
  assert.equal(toDateSerial('2024-02-29'), 45351);
  assert.equal(fromDateSerial(45351.75), '2024-02-29');
  assert.ok(Number.isNaN(toDateSerial('2026-02-31')));
  assert.ok(Number.isNaN(toDateSerial('2026/12/03')));
  assert.equal(fromDateSerial(NaN), '');
  assert.equal(isIsoDate('2026-12-03'), true);
  assert.equal(isIsoDate('2026-13-01'), false);
  assert.equal(todayLocalISO(new Date(2026, 11, 3, 0, 30)), '2026-12-03');
  assert.equal(todayLocalISO(new Date(2026, 11, 3, 23, 59)), '2026-12-03');
  assert.equal(isoToKoreanDate('2026-12-03'), '2026년 12월 3일');
  assert.equal(isoToKoreanDate('x'), '');
  assert.equal(isoToYymmdd('2026-12-03'), '261203');
  assert.equal(isoToYymmdd('2009-01-05'), '090105');
});

test('pctToMilli keeps three decimals of a percent', () => {
  assert.equal(pctToMilli(3), 3000);
  assert.equal(pctToMilli(2.5), 2500);
  assert.equal(pctToMilli(0.125), 125);
  assert.equal(pctToMilli(0), 0);
});
