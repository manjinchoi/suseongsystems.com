// The standard quotation workbook (sheet/build-quote.js and sheet/form.js): addresses of the reference form,
// formulas with their cached values, layouts, text fitting, pictures, print setup. All data is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQuoteWorkbook, coverLayout, detailLayout } from '../../../quote/js/sheet/build-quote.js';
import { COVER, DETAIL, LABEL } from '../../../quote/js/sheet/form.js';
import { cellAt, forEachCell, rowHeightPt } from '../../../quote/js/sheet/spec.js';
import { fmtText } from '../../../quote/js/sheet/fmt.js';
import { verifyWorkbook } from '../../../quote/js/sheet/formula-eval.js';
import { writeXlsx } from '../../../quote/js/xlsx/write.js';
import { computeTotals } from '../../../quote/js/core/calc.js';
import { lineCount } from '../../../quote/js/core/textfit.js';
import { newItemRow, newMdRow } from '../../../quote/js/core/model.js';
import { sampleQuote, sampleSettings } from './helpers.js';
import { pngOf } from './paper-helpers.js';

const OPTS = Object.freeze({
  company: sampleSettings().company,
  logo: null,
  seal: null,
  draft: false,
  now: '2026-12-03T00:30:00.000Z',
  revisionLines: [],
});

function build(quote, opts = {}) {
  const totals = computeTotals(quote);
  const wb = buildQuoteWorkbook(quote, totals, { ...OPTS, ...opts });
  return { wb, totals, cover: wb.sheets[0], detail: wb.sheets[1] };
}

const C = (sheet, ref) => cellAt(sheet, ref);
const valueOf = (sheet, ref) => cellAt(sheet, ref)?.v ?? null;
const shown = (sheet, ref) => fmtText(cellAt(sheet, ref)?.s?.fmt, cellAt(sheet, ref)?.v);
const MD_RATE = sampleSettings().mdRates[0];

/** Q1 with a different adjustment. */
function adjusted(adjust) {
  const q = sampleQuote();
  q.pricing.adjust = { ...q.pricing.adjust, ...adjust };
  return q;
}

/** A quote with n groups of one row each (invented names and prices). */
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

/** A quote of one group with the given rows. */
function oneGroup(rows, pricing = {}) {
  const q = sampleQuote();
  q.groups = [{ id: 'g1', name: '시험 공정', spec: '', remark: '', lump: false, rows }];
  q.pricing = { ...q.pricing, ...pricing };
  return q;
}

/** Every formula cell of a workbook: [sheet name, A1, cell]. */
function formulaCells(wb) {
  const out = [];
  for (const sheet of wb.sheets) {
    forEachCell(sheet, (cell, r, c) => {
      if (typeof cell.f === 'string' && cell.f !== '') out.push([sheet.name, `${String.fromCharCode(65 + c)}${r + 1}`, cell]);
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The reference quote Q1
// ---------------------------------------------------------------------------------------------------------------

const q1 = build(sampleQuote());
const { wb, cover, detail } = q1;

test('sheet names and addresses of the reference form', () => {
  assert.deepEqual(wb.sheets.map((s) => s.name), ['견적갑', '내역서']);
  assert.equal(C(cover, 'B16').v, 1);
  assert.equal(C(cover, 'C16').v, '설계');
  assert.equal(C(cover, 'E16').v, '식');
  assert.equal(C(cover, 'F16').v, 1);
  assert.equal(C(cover, 'G16').f, 'H16');
  assert.equal(C(cover, 'H16').f, "'내역서'!F6*1000");
  assert.equal(C(cover, 'H16').v, 4800000);
  assert.equal(C(cover, 'H17').f, "'내역서'!F11*1000");
  assert.equal(C(cover, 'B27').v, 3);
  assert.equal(C(cover, 'C27').v, '관리비');
  assert.equal(C(cover, 'F27').v, 3);
  assert.equal(C(cover, 'H27').f, 'ROUND(ROUND(SUM(H16:H26)*F27/100,5),0)');
  assert.equal(C(cover, 'H27').v, 533100);
  assert.equal(C(cover, 'H28').v, 1243900);
  assert.equal(C(cover, 'H31').f, 'SUM(H16:H30)');
  assert.equal(C(cover, 'H31').v, 19547000);
  assert.equal(C(cover, 'H32').f, 'ROUND(H31,-6)');
  assert.equal(C(cover, 'H32').v, 20000000);
  assert.equal(C(cover, 'B12').v, '合計金額 : 20,000,000원정(VAT별도)');
  assert.equal(C(cover, 'B12').f, '"合計金額 : "&TEXT(H32,"#,##0")&"원정(VAT별도)"');
  assert.equal(C(cover, 'H12').f, 'H32');
  assert.equal(C(cover, 'B5').v, '테스트산업(주)  貴中');
  assert.equal(C(cover, 'C4').v, 46359);
  assert.deepEqual(C(cover, 'C4').s.fmt, { k: 'date' });
  assert.equal(C(cover, 'B10').v, '代金支拂方法 : 계약금 30%, 잔금 70%');
  assert.match(C(cover, 'D33').v, /단가는 300,000원\/일/);
});

test('cover header block', () => {
  assert.equal(C(cover, 'B2').v, '見     積     書');
  assert.equal(C(cover, 'B2').s.size, 36);
  assert.equal(C(cover, 'B4').v, '西   紀');
  assert.equal(C(cover, 'B6').v, '參    考 : 홍길동 책임 (생산기술팀)');
  assert.equal(C(cover, 'B7').v, '工事名 :');
  assert.equal(C(cover, 'C7').v, '조립라인 컨베이어 이설 공사');
  assert.equal(C(cover, 'B8').v, '納      期 : 발주 후 8주');
  assert.equal(C(cover, 'B9').v, '引渡場所 : 귀사 공장');
  assert.equal(C(cover, 'B11').v, `${LABEL.cover.validity}${sampleQuote().header.validity}`);
  assert.equal(C(cover, 'H8').v, '대표이사');
  assert.equal(C(cover, 'I8').v, '홍길동');
  assert.equal(C(cover, 'G9').v, '가상시 예시구 시험로 1');
  assert.equal(C(cover, 'G10').v, 'T E L : 000-0000-0000');
  assert.equal(valueOf(cover, 'G11'), null, 'FAX stays empty without a number');
  assert.equal(C(cover, 'G3'), undefined, 'no draft mark');
  assert.equal(C(cover, 'B14').v, 'NO');
  assert.equal(C(cover, 'C14').v, '品         目');
  assert.equal(C(cover, 'E15').v, "Q'TY");
  assert.equal(C(cover, 'H14').s.fill, '99CC00');
  assert.equal(C(cover, 'H31').s.fill, '00FFFF');
  assert.equal(C(cover, 'I31').s.fill, '00FFFF');
  assert.equal(C(cover, 'I32').s.fill, 'FF9900');
  assert.equal(C(cover, 'B33').v, '特  記  事  項');
  assert.equal(valueOf(cover, 'B34'), null);
  const merges = cover.merges.map((m) => `${m.r1},${m.c1},${m.r2},${m.c2}`);
  for (const m of ['1,1,1,8', '3,2,3,3', '4,1,4,4', '6,2,6,5', '11,1,11,6', '11,7,11,8', '13,1,14,1', '30,1,30,6', '32,3,32,8']) {
    assert.ok(merges.includes(m), `merge ${m}`);
  }
  assert.equal(C(cover, 'B12').s.border.b, 'double');
  assert.equal(C(cover, 'I12').s.border.b, 'double');
});

test('detail rows', () => {
  assert.equal(C(detail, 'A3').v, 1);
  assert.equal(C(detail, 'B3').v, '1. 설계');
  assert.equal(C(detail, 'B4').v, '기구 설계');
  assert.equal(C(detail, 'C4').v, '2인 5일');
  assert.equal(C(detail, 'D4').v, 10);
  assert.deepEqual(C(detail, 'D4').s.fmt, { k: 'unit', unit: 'M/D', d: 0 });
  assert.equal(C(detail, 'E4').v, 300);
  assert.equal(C(detail, 'F4').f, 'E4*D4');
  assert.equal(C(detail, 'F4').v, 3000);
  assert.equal(C(detail, 'B6').v, '1. 소계');
  assert.equal(C(detail, 'D6').f, 'SUM(D4:D5)');
  assert.equal(C(detail, 'D6').v, 16);
  assert.equal(C(detail, 'F6').f, 'SUM(F4:F5)');
  assert.ok(!C(detail, 'D11') || C(detail, 'D11').v == null);
  assert.equal(C(detail, 'F12').f, 'F6+F11');
  assert.equal(C(detail, 'F12').v, 17770);
  assert.equal(C(detail, 'F13').f, 'F12*1000');
  assert.equal(C(detail, 'F13').v, 17770000);
  assert.equal(C(detail, 'A1').v, '내   역   서');
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((c) => valueOf(detail, `${'ABCDEFG'[c]}2`)),
    ['NO', '품      명', '사양', '수량', '단 가 (천 원)', '금   액 (천  원)', '비  고']);
  assert.equal(C(detail, 'B12').v, '총 소  계');
  assert.equal(C(detail, 'B13').v, 'GRAND TOTAL');
  assert.equal(shown(detail, 'A4'), '1)');
  assert.equal(shown(detail, 'D8'), '1식');
  assert.equal(shown(detail, 'D9'), '3SET');
  assert.equal(C(detail, 'F6').s.fill, 'FFFF00');
  assert.equal(C(detail, 'F13').s.fill, 'FFCC00');
  assert.equal(C(detail, 'C2').s.fill, 'CCFFCC');
  assert.equal(C(detail, 'B3').s.bold, true);
});

test('consistent', () => assert.deepEqual(verifyWorkbook(wb), []));

test('print setup and views', () => {
  assert.deepEqual(cover.print.area, { r1: 1, c1: 1, r2: 36, c2: 8 });
  assert.equal(cover.print.fitHeight, 1);
  assert.equal(cover.print.fitWidth, 1);
  assert.deepEqual(cover.print.margins, { l: 0.7, r: 0.7, t: 0.75, b: 0.75 });
  assert.equal(cover.print.hCenter, true);
  assert.deepEqual(detail.print.titleRows, [0, 1]);
  assert.equal(detail.print.fitHeight, 0);
  assert.equal(detail.print.fitWidth, 1);
  assert.deepEqual(detail.print.area, { r1: 0, c1: 0, r2: 12, c2: 6 });
  assert.deepEqual(detail.print.margins, { l: 0.394, r: 0.394, t: 0.394, b: 0.394 });
  assert.deepEqual(cover.view, { gridLines: false, freezeRows: 0 });
  assert.deepEqual(detail.view, { gridLines: false, freezeRows: 2 });
  assert.deepEqual(cover.cols, [22, 50, 140, 124, 38, 38, 104, 117, 76]);
  assert.deepEqual(detail.cols, [46, 262, 112, 62, 85, 140, 128]);
  // row heights of the form
  assert.deepEqual(COVER.headRows.map((h, r) => rowHeightPt(cover, r)), COVER.headRows);
  assert.equal(rowHeightPt(cover, 15), 19.5);
  assert.equal(rowHeightPt(cover, 30), 25.5);
  assert.equal(rowHeightPt(cover, 31), 28.5);
  assert.equal(rowHeightPt(cover, 32), 36, 'the M/D note takes two lines');
  assert.equal(rowHeightPt(cover, 33), 18);
  assert.deepEqual([0, 1, 2, 3, 5, 11, 12].map((r) => rowHeightPt(detail, r)), [30, 24.75, 21, 18, 21, 22.5, 22.5]);
});

test('workbook properties', () => {
  assert.deepEqual(wb.props, {
    title: '견적서 조립라인 컨베이어 이설 공사', company: '주식회사 예시기계', created: '2026-12-03T00:30:00.000Z',
  });
});

test('layouts of the reference quote', () => {
  assert.deepEqual(coverLayout(2, [18, 18, 18, 18, 18], 0), {
    first: 15, areaRows: 11, rSafety: null, rM: 26, rP: 27, rAdj: 28, rS: 30, rT: 31, notes0: 32, noteRows: 5,
    rev0: null, last: 36,
  });
  // with 안전관리비 one row more, right after the item area
  assert.deepEqual(coverLayout(2, [18, 18, 18, 18, 18], 0, true), {
    first: 15, areaRows: 11, rSafety: 26, rM: 27, rP: 28, rAdj: 29, rS: 31, rT: 32, notes0: 33, noteRows: 5,
    rev0: null, last: 37,
  });
  const shifted = coverLayout(13, [18, 18, 18, 18, 18], 0);
  for (const key of ['rM', 'rP', 'rAdj', 'rS', 'rT', 'notes0', 'last']) {
    assert.equal(shifted[key], coverLayout(2, [18, 18, 18, 18, 18], 0)[key] + 2, key);
  }
  assert.equal(shifted.areaRows, 13);
  const more = coverLayout(2, [18, 18, 18, 18, 18, 18, 36], 3);
  assert.equal(more.noteRows, 7);
  assert.equal(more.rev0, 39);
  assert.equal(more.last, 41);
  assert.equal(coverLayout(0, [], 0).noteRows, 5);
  assert.deepEqual(detailLayout(q1.totals, false), {
    groups: [{ header: 2, rows: [3, 4], subtotal: 5 }, { header: 6, rows: [7, 8, 9], subtotal: 10 }],
    total: 11, tail: null, grand: 12, last: 12,
  });
  assert.deepEqual(detailLayout(q1.totals, true).tail, { safety: null, mgmt: 12, profit: 13, adjust: 14, sum: 15 });
  assert.equal(detailLayout(q1.totals, true).grand, 16);
  const even = computeTotals(adjusted({ mode: 'none' }));
  assert.deepEqual(detailLayout(even, true).tail, { safety: null, mgmt: 12, profit: 13, adjust: null, sum: 14 });
  assert.deepEqual(detailLayout(q1.totals, true, true).tail, { safety: 12, mgmt: 13, profit: 14, adjust: 15, sum: 16 });
  assert.equal(detailLayout(q1.totals, true, true).grand, 17);
  assert.equal(detailLayout(q1.totals, false, true).tail, null);
});

// ---------------------------------------------------------------------------------------------------------------
// Variants
// ---------------------------------------------------------------------------------------------------------------

test('adjust modes change only the total formula', () => {
  const cases = [
    [{ mode: 'floor' }, 'ROUNDDOWN(H31,-6)', 19000000],
    [{ mode: 'ceil' }, 'ROUNDUP(H31,-6)', 20000000],
    [{ mode: 'none' }, 'H31', 19547000],
    [{ mode: 'round', unit: 10000 }, 'ROUND(H31,-4)', 19550000],
    [{ mode: 'floor', unit: 1000 }, 'ROUNDDOWN(H31,-3)', 19547000],
  ];
  for (const [adjust, formula, total] of cases) {
    const { wb: w, cover: c } = build(adjusted(adjust));
    assert.equal(C(c, 'H32').f, formula, JSON.stringify(adjust));
    assert.equal(C(c, 'H32').v, total);
    assert.equal(C(c, 'H31').f, 'SUM(H16:H30)');
    assert.equal(C(c, 'H12').v, total);
    assert.deepEqual(verifyWorkbook(w), [], JSON.stringify(adjust));
  }
});

test('manual adjust row', () => {
  const { wb: w, cover: c } = build(adjusted({ mode: 'manual', manualTotal: 19000000 }));
  assert.equal(C(c, 'C29').v, '조정');
  assert.equal(C(c, 'H29').v, -547000);
  assert.deepEqual(C(c, 'H29').s.fmt, { k: 'acct' });
  assert.equal(C(c, 'H31').v, 19000000);
  assert.equal(C(c, 'H32').f, 'H31');
  assert.equal(C(c, 'H32').v, 19000000);
  assert.equal(C(c, 'B12').v, '合計金額 : 19,000,000원정(VAT별도)');
  assert.deepEqual(verifyWorkbook(w), []);
  // the label of the quote, and no row when the total equals the sum
  const own = build(adjusted({ mode: 'manual', manualTotal: 19500000, label: '특별 할인' }));
  assert.equal(C(own.cover, 'C29').v, '특별 할인');
  assert.equal(C(own.cover, 'H29').v, -47000);
  const same = build(adjusted({ mode: 'manual', manualTotal: 19547000 }));
  assert.equal(valueOf(same.cover, 'C29'), null);
  assert.equal(valueOf(same.cover, 'H29'), null);
  assert.deepEqual(verifyWorkbook(same.wb), []);
});

test('13 groups shift the cover rows and keep formulas consistent', () => {
  const { wb: w, cover: c } = build(manyGroups(13));
  assert.equal(C(c, 'B28').v, 13);
  assert.equal(C(c, 'B29').v, 14);
  assert.equal(C(c, 'C29').v, '관리비');
  assert.equal(C(c, 'H29').f, 'ROUND(ROUND(SUM(H16:H28)*F29/100,5),0)');
  assert.equal(C(c, 'H30').f, 'ROUND(ROUND(SUM(H16:H28)*F30/100,5),0)');
  assert.equal(C(c, 'H33').f, 'SUM(H16:H32)');
  assert.equal(C(c, 'H34').f, 'ROUND(H33,-6)');
  assert.equal(C(c, 'B12').f, '"合計金額 : "&TEXT(H34,"#,##0")&"원정(VAT별도)"');
  assert.equal(C(c, 'B35').v, '特  記  事  項');
  assert.equal(c.print.area.r2, 38);
  assert.deepEqual(verifyWorkbook(w), []);
});

test('long texts grow rows instead of clipping', () => {
  const q = sampleQuote();
  const project = '가상 설비 시험장치 제작 설치 일식 및 가상 부품 B 교체, 시운전 안전 점검 교육 포함 (가상 2공장 B동';
  const note = '▷ 가상 조건 문구 A: 시험 일정은 2026년 12월 기준이며 가상 현장 B 사정으로 1~2주 늦어질 수 있음 (test-80 note v1)';
  const groupName = '가상설비시험장치제작설치일식';
  assert.equal(project.length, 60);
  assert.equal(note.length, 80);
  assert.equal(groupName.length, 14);
  q.header.project = project;
  q.notes = [note];
  q.groups[0].name = groupName;
  const { wb: w, cover: c, detail: d } = build(q);
  assert.equal(C(c, 'C7').v, project);
  assert.ok(rowHeightPt(c, 6) > 24 || C(c, 'C7').s.size < 11);
  assert.ok(C(c, 'C7').s.size >= 9);
  assert.equal(C(c, 'D33').v, note);
  assert.equal(lineCount(note, 11, 491, true), 2);
  assert.equal(rowHeightPt(c, 32), 36);
  assert.equal(C(c, 'C16').v, groupName);
  assert.ok(C(c, 'C16').s.size < 10 || C(c, 'C16').s.wrap === true);
  assert.ok(rowHeightPt(c, 15) > 19.5, 'the wrapped group name raises its row');
  assert.equal(C(d, 'B3').v, `1. ${groupName}`);
  assert.deepEqual(verifyWorkbook(w), []);
});

test('long condition lines and company lines shrink, then wrap', () => {
  const q = sampleQuote();
  q.header.payment = '계약금 30% (계약 후 7일 이내 현금), 중도금 40% (설비 입고 후), 잔금 30% (시운전 완료 및 검수 후 30일 이내 현금 결제)';
  q.header.customer = '가상 고객사 테스트산업 주식회사 제2공장 생산기술팀 구매파트';
  const { cover: c } = build(q, { company: { ...OPTS.company, address: '가상시 예시구 시험로 1, 가상 산업단지 내 2동 3층 (우편번호 00000) 본사 및 공장' } });
  assert.equal(C(c, 'B10').v, `代金支拂方法 : ${q.header.payment}`);
  assert.equal(C(c, 'B10').s.size, 8);
  assert.equal(C(c, 'B10').s.wrap, true);
  assert.ok(rowHeightPt(c, 9) > 21);
  assert.ok(C(c, 'B5').s.size < 13);
  assert.equal(C(c, 'B5').s.underline, true);
  assert.ok(C(c, 'G9').s.size < 11 || C(c, 'G9').s.wrap === true);
});

test('decimal quantity row uses ROUND and decimal formats', () => {
  const q = sampleQuote();
  q.groups[0].rows[0] = newItemRow({ id: 'r1', name: '가상 부품 B', spec: 'SS400', qtyMilli: 2500, unit: 'SET', price: 400500 });
  const { wb: w, detail: d } = build(q);
  assert.equal(C(d, 'F4').f, 'ROUND(ROUND(E4*D4,6),0)');
  assert.equal(C(d, 'F4').v, 1001);
  assert.equal(C(d, 'E4').v, 400.5);
  assert.deepEqual(C(d, 'E4').s.fmt, { k: 'num', d: 1 });
  assert.equal(C(d, 'D4').v, 2.5);
  assert.deepEqual(C(d, 'D4').s.fmt, { k: 'unit', unit: 'SET', d: 1 });
  assert.equal(shown(d, 'D4'), '2.5SET');
  assert.equal(valueOf(d, 'D6'), null, 'SET and M/D: no quantity sum');
  assert.deepEqual(verifyWorkbook(w), []);
});

test('two-step rounding: 0.7 x 45,000 won and 0.7 % of 2,684,387,500 won', () => {
  const small = build(oneGroup([newItemRow({ id: 'a', name: '시험 품목 A', qtyMilli: 700, unit: 'EA', price: 45000 })]));
  assert.equal(C(small.detail, 'F4').f, 'ROUND(ROUND(E4*D4,6),0)');
  assert.equal(C(small.detail, 'F4').v, 32);
  assert.equal(C(small.detail, 'D4').v, 0.7);
  assert.equal(C(small.detail, 'E4').v, 45);
  assert.deepEqual(verifyWorkbook(small.wb), []);

  const large = build(oneGroup(
    [newItemRow({ id: 'a', name: '시험 품목 A', qtyMilli: 1000, unit: '식', price: 2684387500 })],
    { mgmtRate: 0.7, detailUnit: 1 },
  ));
  assert.equal(large.totals.directWon, 2684387500);
  assert.equal(C(large.cover, 'F27').v, 0.7);
  assert.equal(C(large.cover, 'H27').f, 'ROUND(ROUND(SUM(H16:H26)*F27/100,5),0)');
  assert.equal(C(large.cover, 'H27').v, 18790713);
  assert.deepEqual(verifyWorkbook(large.wb), []);
});

test('detail unit won', () => {
  const q = sampleQuote();
  q.pricing.detailUnit = 1;
  const { wb: w, cover: c, detail: d } = build(q);
  assert.equal(C(d, 'E2').v, '단 가 (원)');
  assert.equal(C(d, 'F2').v, '금   액 (원)');
  assert.equal(C(c, 'H16').f, "'내역서'!F6");
  assert.equal(C(c, 'H16').v, 4800000);
  assert.equal(C(d, 'E4').v, 300000);
  assert.deepEqual(C(d, 'E4').s.fmt, { k: 'int' });
  assert.equal(C(d, 'F4').f, 'E4*D4', 'a whole quantity needs no rounding');
  assert.equal(C(d, 'F4').v, 3000000);
  assert.equal(C(d, 'F13').f, 'F12');
  assert.equal(C(d, 'F13').v, 17770000);
  assert.deepEqual(verifyWorkbook(w), []);
});

test('detail unit won: a decimal quantity is rounded on its exact thousandths', () => {
  const won = (qtyMilli, price) => build(oneGroup(
    [newItemRow({ id: 'a', name: '시험 품목 A', qtyMilli, unit: '대', price })],
    { detailUnit: 1, mgmtRate: 0, profitRate: 0, adjust: { mode: 'none', unit: 1000, manualTotal: null, label: '조정' } },
  ));
  // 2.3 x 2,690,000,005 = 6,187,000,011.5 exactly, and the binary product of the two cells lies just below the half
  assert.ok(2.3 * 2690000005 < 6187000011.5);
  const tie = won(2300, 2690000005);
  assert.equal(C(tie.detail, 'F4').f, 'ROUND(E4*ROUND(D4*1000,0)/1000,0)');
  assert.equal(C(tie.detail, 'F4').v, 6187000012);
  assert.equal(C(tie.detail, 'D4').v, 2.3);
  assert.equal(C(tie.detail, 'E4').v, 2690000005);
  assert.equal(C(tie.cover, 'H32').v, 6187000012);
  assert.equal(C(tie.cover, 'B12').v, '合計金額 : 6,187,000,012원정(VAT별도)');
  assert.deepEqual(verifyWorkbook(tie.wb), []);
  // small ties, ordinary values and three decimals: every cached value is the exact amount rounded half up
  for (const [qtyMilli, price, amount] of [
    [2500, 3, 8], [1500, 333, 500], [2500, 401, 1003], [700, 45000, 31500], [2300, 25, 58], [125, 4, 1],
    [333, 1501, 500], [999, 999999, 998999], [1, 499, 0], [1, 500, 1], [12345, 2690000005, 33208050062],
    [4294967, 1001, 4299262],
  ]) {
    const { wb: w, detail: d } = won(qtyMilli, price);
    assert.equal(C(d, 'F4').f, 'ROUND(E4*ROUND(D4*1000,0)/1000,0)', `${qtyMilli / 1000} x ${price}`);
    assert.equal(C(d, 'F4').v, amount, `${qtyMilli / 1000} x ${price}`);
    assert.deepEqual(verifyWorkbook(w), [], `${qtyMilli / 1000} x ${price}`);
  }
  // 천원 keeps the two-step rounding of the product
  const thousand = build(oneGroup([newItemRow({ id: 'a', name: '시험 품목 A', qtyMilli: 2300, unit: '대', price: 25000 })]));
  assert.equal(C(thousand.detail, 'F4').f, 'ROUND(ROUND(E4*D4,6),0)');
  assert.equal(C(thousand.detail, 'F4').v, 58);
});

test('detail unit won: ties at and above 2^32 won agree with the exact amount', () => {
  // exact halves k + 0.5 between 2^31 and 2^41 won, each with a quantity of three decimals
  const rows = [];
  const expected = [];
  for (let i = 0; rows.length < 40; i += 1) {
    const qtyMilli = 1001 + 37 * i;
    if (qtyMilli % 1000 === 0) continue;
    const target = 2 ** (31 + (i % 10)) + 12345 * i;
    const near = Math.round((target * 1000) / qtyMilli);
    let price = null;
    for (let k = 0; k < 1000 && price === null; k += 1) {
      if ((BigInt(qtyMilli) * BigInt(near + k)) % 1000n === 500n) price = near + k;
    }
    if (price === null) continue;     // this quantity has no exact half
    rows.push(newItemRow({ id: `t${i}`, name: `시험 품목 ${i}`, qtyMilli, unit: 'EA', price }));
    expected.push(Number((BigInt(qtyMilli) * BigInt(price) + 500n) / 1000n));
  }
  const { wb: w, detail: d, totals } = build(oneGroup(rows, { detailUnit: 1 }));
  assert.deepEqual(totals.groups[0].rows.map((line) => line.amountUnits), expected);
  rows.forEach((row, i) => {
    assert.equal(C(d, `F${4 + i}`).f, `ROUND(E${4 + i}*ROUND(D${4 + i}*1000,0)/1000,0)`);
    assert.equal(C(d, `F${4 + i}`).v, expected[i]);
  });
  assert.deepEqual(verifyWorkbook(w), []);
});

test('tail rows', () => {
  const q = sampleQuote();
  q.pricing.tailRows = true;
  const { wb: w, detail: d } = build(q);
  assert.equal(C(d, 'B13').v, '관리비 (3%)');
  assert.equal(C(d, 'F13').f, "'견적갑'!H27/1000");
  assert.equal(C(d, 'F13').v, 533.1);
  assert.deepEqual(C(d, 'F13').s.fmt, { k: 'num', d: 1 });
  assert.equal(C(d, 'B14').v, '기업이윤 (7%)');
  assert.equal(C(d, 'F14').f, "'견적갑'!H28/1000");
  assert.equal(C(d, 'F14').v, 1243.9);
  assert.equal(C(d, 'B15').v, '조정');
  assert.equal(C(d, 'F15').f, 'F16-F12-F13-F14');
  assert.equal(C(d, 'F15').v, 453);
  assert.deepEqual(C(d, 'F15').s.fmt, { k: 'int' });
  assert.equal(C(d, 'B16').v, '합계');
  assert.equal(C(d, 'B16').s.bold, true);
  assert.equal(C(d, 'F16').f, "'견적갑'!H32/1000");
  assert.equal(C(d, 'F16').v, 20000);
  assert.equal(C(d, 'F16').s.fill, 'FFFF00');
  assert.equal(C(d, 'B17').v, 'GRAND TOTAL');
  assert.equal(C(d, 'F17').f, "'견적갑'!H32");
  assert.equal(C(d, 'F17').v, 20000000);
  assert.equal(d.print.area.r2, 16);
  assert.deepEqual(verifyWorkbook(w), []);

  // no 조정 row when the total equals the sum; won detail unit without /1000
  const plain = adjusted({ mode: 'none' });
  plain.pricing.tailRows = true;
  plain.pricing.detailUnit = 1;
  const p = build(plain);
  assert.equal(C(p.detail, 'B15').v, '합계');
  assert.equal(C(p.detail, 'F13').f, "'견적갑'!H27");
  assert.equal(C(p.detail, 'F13').v, 533100);
  assert.equal(C(p.detail, 'F16').f, "'견적갑'!H32");
  assert.deepEqual(verifyWorkbook(p.wb), []);
});

test('lump group and note row', () => {
  const q = sampleQuote();
  q.groups[1].rows.splice(2, 0, { id: 'n1', kind: 'note', text: '※ 설명 행: 가상 부품 B는 기존 부품을 다시 쓰는 조건입니다.' });
  q.groups.push({
    id: 'g3', name: '현장 가설', spec: '작업 발판 외', remark: '', lump: true,
    rows: [newItemRow({ id: 'r6', name: '현장 가설', spec: '작업 발판 외', qtyMilli: 1000, unit: '식', price: 1700000 })],
  });
  const { wb: w, cover: c, detail: d, totals } = build(q);
  const layout = detailLayout(totals, false);
  assert.deepEqual(layout.groups[1], { header: 6, rows: [7, 8, 9, 10], subtotal: 11 });
  assert.deepEqual(layout.groups[2], { header: 12, rows: [13], subtotal: 14 });
  // note row: B:G merged, no number, inside the subtotal range
  assert.equal(valueOf(d, 'A10'), null);
  assert.equal(C(d, 'B10').v, '※ 설명 행: 가상 부품 B는 기존 부품을 다시 쓰는 조건입니다.');
  assert.ok(d.merges.some((m) => m.r1 === 9 && m.c1 === 1 && m.r2 === 9 && m.c2 === 6));
  assert.equal(valueOf(d, 'F10'), null);
  assert.equal(C(d, 'F12').f, 'SUM(F8:F11)');
  assert.equal(C(d, 'A11').v, 3, 'the row after the note keeps counting');
  // lump group: header, its one row, subtotal
  assert.equal(C(d, 'B13').v, '3. 현장 가설');
  assert.equal(shown(d, 'D14'), '1식');
  assert.equal(C(d, 'F14').f, 'E14*D14');
  assert.equal(C(d, 'F15').f, 'SUM(F14:F14)');
  assert.equal(C(d, 'D15').f, 'SUM(D14:D14)');
  assert.equal(C(c, 'H18').f, "'내역서'!F15*1000");
  assert.equal(C(c, 'H18').v, 1700000);
  assert.equal(C(c, 'C18').v, '현장 가설');
  assert.equal(C(c, 'B27').v, 4, '관리비 numbered after three groups');
  assert.deepEqual(verifyWorkbook(w), []);
});

test('revision lines appear from R1', () => {
  const lines = ['R1 2026-12-05 납기 변경 (발주 후 10주)', 'R2 2026-12-08 수량 변경 (구동부 3 → 4 SET)'];
  const { wb: w, cover: c } = build(sampleQuote(), { revisionLines: lines });
  assert.equal(C(c, 'B38').v, '改  訂  履  歷');
  assert.equal(C(c, 'D38').v, lines[0]);
  assert.equal(valueOf(c, 'B39'), null);
  assert.equal(C(c, 'D39').v, lines[1]);
  assert.equal(C(c, 'D39').s.size, 10);
  assert.equal(C(c, 'D39').s.bold, undefined);
  assert.equal(C(c, 'D39').s.color, undefined);
  assert.equal(rowHeightPt(c, 37), 18);
  assert.deepEqual(c.print.area, { r1: 1, c1: 1, r2: 38, c2: 8 });
  assert.deepEqual(verifyWorkbook(w), []);
  assert.equal(C(cover, 'B38'), undefined, 'R0: no revision block');
});

test('draft mark and seal', () => {
  const seal = { bytes: pngOf(40, 40, () => [200, 30, 30, 255]), mime: 'image/png', w: 40, h: 40 };
  const { cover: c, detail: d } = build(sampleQuote(), { draft: true, seal });
  assert.equal(C(c, 'G3').v, '초 안');
  assert.equal(C(c, 'G3').s.color, 'FF0000');
  assert.ok(c.merges.some((m) => m.r1 === 2 && m.c1 === 6 && m.r2 === 2 && m.c2 === 8));
  assert.equal(C(d, 'A1').v, '내   역   서 (초안)');
  assert.equal(c.images.length, 1);
  assert.deepEqual({ ...c.images[0], bytes: undefined }, {
    key: 'seal', mime: 'image/png', bytes: undefined, r: 5, c: 8, dx: 10, dy: 2, w: 56, h: 56,
  });
  assert.equal(c.images[0].bytes, seal.bytes);
  // a wide seal keeps its aspect ratio and is centred in the 56 x 56 box
  const wide = build(sampleQuote(), { seal: { ...seal, w: 60, h: 50 } }).cover.images[0];
  assert.equal(wide.w, 56);
  assert.ok(Math.abs(wide.h - 46.6667) < 0.001);
  assert.equal(wide.dx, 10);
  assert.ok(Math.abs(wide.dy - (2 + (56 - wide.h) / 2)) < 1e-9);
  // no seal unless it is given
  assert.equal(cover.images.length, 0);
});

test('logo keeps its aspect ratio at F5', () => {
  const logo = { bytes: pngOf(12, 2, () => [0, 64, 153, 255]), mime: 'image/png', w: 1200, h: 118 };
  const [image] = build(sampleQuote(), { logo }).cover.images;
  assert.equal(image.key, 'logo');
  assert.deepEqual([image.r, image.c, image.dx, image.dy, image.w], [4, 5, 4, 12, 280]);
  assert.ok(Math.abs(image.h - 27.5333) < 0.001);
  assert.throws(() => build(sampleQuote(), { logo: { ...logo, w: 0 } }), TypeError);
  assert.throws(() => build(sampleQuote(), { seal: { mime: 'image/png', w: 10, h: 10 } }), TypeError);
});

test('no internal data', () => {
  const s = JSON.stringify(wb, (k, v) => (v instanceof Uint8Array ? undefined : v));
  for (const w of ['원가', '추정', '확인', '가정', '단가표']) assert.ok(!s.includes(w), w);
  // cost, reference, source and risks of a quote never reach the workbook
  const q = sampleQuote();
  q.groups[1].rows[0].cost = { unitCost: 5123000, parts: null };
  q.groups[1].rows[0].ref = { kind: 'vendor', memo: '가상 협력사 메모' };
  q.groups[1].rows[0].source = { type: 'catalog', label: '가상 목록 2026', date: '2026-11-01' };
  q.groups[1].rows[0].basis = 'assumed';
  q.risks = [{ id: 'k1', text: '가상 위험 문구', kind: 'ours', amount: 321000 }];
  const t = JSON.stringify(build(q).wb, (k, v) => (v instanceof Uint8Array ? undefined : v));
  for (const w of ['5123000', '5,123,000', 'vendor', '가상 협력사 메모', '가상 목록 2026', '가상 위험 문구', '321000', 'assumed']) {
    assert.ok(!t.includes(w), w);
  }
});

test('nothing outside the print areas', () => {
  const variants = [wb, build(manyGroups(13)).wb, build(sampleQuote(), { revisionLines: ['R1 가상 변경'] }).wb];
  for (const book of variants) {
    for (const sheet of book.sheets) {
      const a = sheet.print.area;
      forEachCell(sheet, (cell, r, c) => {
        assert.ok(r >= a.r1 && r <= a.r2 && c >= a.c1 && c <= a.c2, `${sheet.name} ${r},${c}`);
      });
      for (const m of sheet.merges) assert.ok(m.r1 >= a.r1 && m.r2 <= a.r2 && m.c1 >= a.c1 && m.c2 <= a.c2);
      for (const image of sheet.images) assert.ok(image.r >= a.r1 && image.r <= a.r2 && image.c >= a.c1 && image.c <= a.c2);
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------------------------------------------

test('a quote without groups builds and verifies', () => {
  const q = sampleQuote();
  q.groups = [];
  const { wb: w, cover: c, detail: d } = build(q);
  assert.deepEqual(verifyWorkbook(w), []);
  assert.equal(C(c, 'H32').v, 0);
  assert.equal(C(c, 'B12').v, '合計金額 : 0원정(VAT별도)');
  assert.equal(C(c, 'B27').v, 1);
  assert.equal(valueOf(c, 'C16'), null);
  assert.equal(C(d, 'B3').v, '총 소  계');
  assert.equal(C(d, 'F3').v, 0);
  assert.equal(C(d, 'F3').f, null);
  assert.equal(C(d, 'F4').f, 'F3*1000');
  assert.equal(C(d, 'F4').v, 0);
});

test('a group without rows', () => {
  const q = sampleQuote();
  q.groups[1].rows = [];
  const { wb: w, cover: c, detail: d } = build(q);
  assert.equal(C(d, 'B7').v, '2. 제작');
  assert.equal(C(d, 'B8').v, '2. 소계');
  assert.equal(C(d, 'F8').v, 0);
  assert.equal(C(d, 'F8').f, null);
  assert.equal(C(c, 'H17').f, "'내역서'!F8*1000");
  assert.equal(C(c, 'H17').v, 0);
  assert.deepEqual(verifyWorkbook(w), []);
});

test('an unpriced row has no amount and no formula', () => {
  const q = sampleQuote();
  q.groups[1].rows[1].price = null;
  q.groups[1].rows[2].qtyMilli = null;
  q.groups[0].rows[1].price = null;
  const { wb: w, detail: d } = build(q);
  assert.equal(C(d, 'D9').v, 3);
  assert.equal(valueOf(d, 'E9'), null);
  assert.equal(C(d, 'F9').v, null);
  assert.equal(C(d, 'F9').f, null);
  assert.deepEqual(C(d, 'F9').s.fmt, { k: 'int' });
  assert.equal(C(d, 'B9').v, '구동부 재조립');
  assert.equal(C(d, 'C9').v, '3.7kW 모터');
  assert.equal(valueOf(d, 'D10'), null);
  assert.equal(C(d, 'E10').v, 780);
  assert.equal(C(d, 'F10').f, null);
  assert.equal(C(d, 'F11').f, 'SUM(F8:F10)');
  assert.equal(C(d, 'F11').v, 6400);
  // group 1: one M/D row has no price, so the quantity sum would mix priced and unpriced rows
  assert.equal(C(d, 'D5').v, 6);
  assert.equal(valueOf(d, 'D6'), null);
  assert.equal(C(d, 'F6').v, 3000);
  assert.deepEqual(verifyWorkbook(w), []);
});

test('quantity sums only for one unit', () => {
  const q = sampleQuote();
  q.groups[1].rows = [
    newMdRow({ mdRate: MD_RATE, init: { id: 'm3', name: '시운전', people: 2, daysMilli: 2500 } }),
    newMdRow({ mdRate: MD_RATE, init: { id: 'm4', name: '교육', people: 1, daysMilli: 1000 } }),
  ];
  const { wb: w, detail: d } = build(q);
  assert.equal(C(d, 'D9').f, null);
  assert.equal(C(d, 'D10').f, 'SUM(D8:D9)');
  assert.equal(C(d, 'D10').v, 6);
  assert.equal(C(d, 'D11').f, 'D6+D10');
  assert.equal(C(d, 'D11').v, 22);
  assert.equal(shown(d, 'D11'), '22M/D');
  assert.deepEqual(verifyWorkbook(w), []);
});

test('안전관리비: a numbered cover row before 관리비, on the item area only, and a tail row; none when null', () => {
  const q = sampleQuote();
  q.pricing.safetyRate = 3;
  q.pricing.tailRows = true;
  const { wb: w, cover: c, detail: d, totals } = build(q);
  assert.deepEqual([totals.safetyWon, totals.sumWon, totals.totalWon], [533100, 20080100, 20000000]);
  assert.deepEqual(['B27', 'C27', 'E27', 'F27'].map((ref) => C(c, ref).v), [3, '안전관리비', '%', 3]);
  assert.equal(C(c, 'H27').f, 'ROUND(ROUND(SUM(H16:H26)*F27/100,5),0)');
  assert.equal(C(c, 'H27').v, 533100);
  assert.deepEqual(['B28', 'C28', 'F28', 'H28'].map((ref) => C(c, ref).v), [4, '관리비', 3, 533100]);
  assert.equal(C(c, 'H28').f, 'ROUND(ROUND(SUM(H16:H26)*F28/100,5),0)');
  assert.deepEqual(['B29', 'C29', 'F29', 'H29'].map((ref) => C(c, ref).v), [5, '기업이윤', 7, 1243900]);
  assert.equal(C(c, 'H29').f, 'ROUND(ROUND(SUM(H16:H26)*F29/100,5),0)');
  assert.equal(C(c, 'H32').f, 'SUM(H16:H31)');
  assert.equal(C(c, 'H32').v, 20080100);
  assert.equal(C(c, 'H33').f, 'ROUND(H32,-6)');
  assert.equal(C(c, 'H33').v, 20000000);
  assert.equal(C(c, 'B12').f, '"合計金額 : "&TEXT(H33,"#,##0")&"원정(VAT별도)"');
  assert.equal(C(c, 'B34').v, '特  記  事  項');
  // detail: 안전관리비, 관리비, 기업이윤, 조정 and 합계 after 총 소계
  assert.deepEqual(['B13', 'B14', 'B15', 'B16', 'B17', 'B18'].map((ref) => C(d, ref).v),
    ['안전관리비 (3%)', '관리비 (3%)', '기업이윤 (7%)', '조정', '합계', 'GRAND TOTAL']);
  assert.equal(C(d, 'F13').f, "'견적갑'!H27/1000");
  assert.equal(C(d, 'F13').v, 533.1);
  assert.equal(C(d, 'F14').f, "'견적갑'!H28/1000");
  assert.equal(C(d, 'F15').f, "'견적갑'!H29/1000");
  assert.equal(C(d, 'F16').f, 'F17-F12-F13-F14-F15');
  assert.equal(C(d, 'F16').v, -80.1);
  assert.equal(C(d, 'F17').f, "'견적갑'!H33/1000");
  assert.equal(C(d, 'F18').f, "'견적갑'!H33");
  assert.deepEqual(verifyWorkbook(w), []);

  // a total set by hand goes into the first box row, which moved down one row
  const manual = structuredClone(q);
  manual.pricing.adjust = { mode: 'manual', unit: 1000000, manualTotal: 20000000, label: '조정' };
  const m = build(manual);
  assert.deepEqual([C(m.cover, 'C30').v, C(m.cover, 'H30').v, C(m.cover, 'H32').v], ['조정', -80100, 20000000]);
  assert.deepEqual(verifyWorkbook(m.wb), []);

  // 0 % is still a line; 13 groups shift it with the rest
  const zero = structuredClone(q);
  zero.pricing.safetyRate = 0;
  const z = build(zero);
  assert.deepEqual([C(z.cover, 'C27').v, C(z.cover, 'F27').v, C(z.cover, 'H27').v], ['안전관리비', 0, 0]);
  const many = manyGroups(13);
  many.pricing.safetyRate = 3;
  const g = build(many);
  assert.deepEqual([C(g.cover, 'B29').v, C(g.cover, 'C29').v], [14, '안전관리비']);
  assert.equal(C(g.cover, 'H29').f, 'ROUND(ROUND(SUM(H16:H28)*F29/100,5),0)');
  assert.equal(C(g.cover, 'H31').f, 'ROUND(ROUND(SUM(H16:H28)*F31/100,5),0)');
  assert.deepEqual(verifyWorkbook(g.wb), []);

  // null: the reference addresses, no 안전관리비 anywhere
  const off = build(sampleQuote());
  assert.equal(C(off.cover, 'C27').v, '관리비');
  forEachCell(off.cover, (cell) => assert.notEqual(cell.v, '안전관리비'));
});

test('rates 2.5 and 0', () => {
  const q = sampleQuote();
  q.pricing.mgmtRate = 2.5;
  q.pricing.profitRate = 0;
  q.pricing.tailRows = true;
  const { wb: w, cover: c, detail: d } = build(q);
  assert.equal(C(c, 'F27').v, 2.5);
  assert.equal(C(c, 'H27').v, 444250);
  assert.equal(C(c, 'F28').v, 0);
  assert.equal(C(c, 'H28').v, 0);
  assert.equal(C(d, 'B13').v, '관리비 (2.5%)');
  assert.equal(C(d, 'F13').v, 444.25);
  assert.deepEqual(C(d, 'F13').s.fmt, { k: 'num', d: 2 });
  assert.equal(C(d, 'B14').v, '기업이윤 (0%)');
  assert.deepEqual(verifyWorkbook(w), []);
});

test('150 rows verify quickly', () => {
  const started = performance.now();
  const q = sampleQuote();
  q.groups = Array.from({ length: 10 }, (_, g) => ({
    id: `g${g}`, name: `가상 공정 ${g + 1}`, spec: '', remark: '', lump: false,
    rows: Array.from({ length: 15 }, (_, i) => newItemRow({
      id: `r${g}-${i}`,
      name: `시험 품목 ${g + 1}-${i + 1}`,
      spec: '가상 규격',
      qtyMilli: 1000 + ((g * 15 + i) % 7) * 125,
      unit: ['EA', 'SET', '식'][i % 3],
      price: 12345 * (i + 1) + g * 1001,
    })),
  }));
  const { wb: w, totals } = build(q);
  assert.equal(totals.groups.reduce((n, g) => n + g.rows.length, 0), 150);
  assert.deepEqual(verifyWorkbook(w), []);
  assert.ok(performance.now() - started < 2000, `${Math.round(performance.now() - started)} ms`);
});

test('every formula cell has a cached value of the right type', () => {
  const tail = sampleQuote();
  tail.pricing.tailRows = true;
  const variants = [
    wb, build(manyGroups(13)).wb, build(tail).wb, build(adjusted({ mode: 'manual', manualTotal: 18000000 })).wb,
    build(adjusted({ mode: 'none' }), { draft: true }).wb,
  ];
  for (const book of variants) {
    const cells = formulaCells(book);
    assert.ok(cells.length > 10);
    for (const [sheet, ref, cell] of cells) {
      const expected = sheet === '견적갑' && ref === 'B12' ? 'string' : 'number';
      assert.equal(typeof cell.v, expected, `${sheet}!${ref}`);
    }
    assert.deepEqual(verifyWorkbook(book), []);
  }
});

test('hostile texts are written as plain strings and never cut', () => {
  const q = sampleQuote();
  const note200 = `▷ ${'가상 조건 문구 '.repeat(30)}`.slice(0, 200);
  q.header.customer = '=1+1';
  q.header.attention = '@SUM(A1)';
  q.header.project = '🔧 가상 설비 설치 👍 =A1';
  q.groups[0].name = '가상\t공정';
  q.groups[0].remark = '첫 줄\n둘째 줄';
  q.groups[1].rows[0].name = '+1-2';
  q.groups[1].rows[0].spec = '-3';
  q.groups[1].rows[0].remark = '=HYPERLINK("x")';
  q.notes = [note200, '=SUM(1,2)', '탭\t문자\n줄바꿈'];
  const { wb: w, cover: c, detail: d } = build(q);
  const plain = [
    [c, 'B5', '=1+1  貴中'], [c, 'B6', '參    考 : @SUM(A1)'], [c, 'C7', q.header.project], [c, 'C16', '가상\t공정'],
    [c, 'I16', '첫 줄\n둘째 줄'], [c, 'D33', note200], [c, 'D34', '=SUM(1,2)'], [c, 'D35', '탭\t문자\n줄바꿈'],
    [d, 'B8', '+1-2'], [d, 'C8', '-3'], [d, 'G8', '=HYPERLINK("x")'], [d, 'B3', '1. 가상\t공정'],
  ];
  for (const [sheet, ref, value] of plain) {
    assert.equal(C(sheet, ref).v, value, ref);
    assert.equal(C(sheet, ref).f, null, ref);
  }
  assert.equal(note200.length, 200);
  assert.equal(rowHeightPt(c, 32), 18 * lineCount(note200, 11, 491, true));
  assert.ok(rowHeightPt(c, 32) >= 18 * 5);
  assert.equal(rowHeightPt(c, 34), 36, 'a line break in a note adds a line');
  assert.deepEqual(verifyWorkbook(w), []);
});

test('the builder changes neither the quote nor the totals', () => {
  const q = sampleQuote();
  const t = computeTotals(q);
  const before = [structuredClone(q), structuredClone(t)];
  buildQuoteWorkbook(q, t, { ...OPTS, revisionLines: ['R1 가상 변경'] });
  assert.deepEqual([q, t], before);
});

test('the workbook can be written as an xlsx file', () => {
  const seal = { bytes: pngOf(40, 40, () => [200, 30, 30, 255]), mime: 'image/png', w: 40, h: 40 };
  const tail = sampleQuote();
  tail.pricing.tailRows = true;
  for (const book of [wb, build(tail, { seal, draft: true, revisionLines: ['R1 가상 변경'] }).wb]) {
    const bytes = writeXlsx(book);
    assert.ok(bytes instanceof Uint8Array && bytes.length > 1000);
  }
});

test('labels of the form keep its spacing', () => {
  const sp = (n) => ' '.repeat(n);
  const L = LABEL.cover;
  assert.equal(L.title, `見${sp(5)}積${sp(5)}書`);
  assert.equal(L.era, `西${sp(3)}紀`);
  assert.equal(L.customerTail, `${sp(2)}貴中`);
  assert.equal(L.attention, `參${sp(4)}考 : `);
  assert.equal(L.delivery, `納${sp(6)}期 : `);
  assert.equal(L.item, `品${sp(9)}目`);
  assert.equal(L.spec, `規${sp(9)}格`);
  assert.equal(L.price, `單${sp(3)}價`);
  assert.equal(L.amount, `金${sp(8)}額`);
  assert.equal(L.remark, `備${sp(5)}考`);
  assert.equal(L.subtotal, `소${sp(2)}계`);
  assert.equal(L.total, ['合', '計', '金', '額'].join(sp(6)));
  assert.equal(L.notes, ['特', '記', '事', '項'].join(sp(2)));
  assert.equal(L.revisions, ['改', '訂', '履', '歷'].join(sp(2)));
  assert.equal(L.payment, '代金支拂方法 : ');
  assert.equal(LABEL.detail.title, `내${sp(3)}역${sp(3)}서`);
  assert.equal(LABEL.detail.name, `품${sp(6)}명`);
  assert.equal(LABEL.detail.amountThousand, `금${sp(3)}액 (천${sp(2)}원)`);
  assert.equal(LABEL.detail.total, `총 소${sp(2)}계`);
  assert.equal(LABEL.detail.remark, `비${sp(2)}고`);
  assert.equal(L.safety, '안전관리비');
  assert.equal(LABEL.detail.safety, '안전관리비');
  assert.ok(Object.isFrozen(LABEL.cover) && Object.isFrozen(COVER.fit.note) && Object.isFrozen(DETAIL.cols));
  // one constant per label: no two keys of a sheet share a text, apart from the deliberate repeats
  const texts = Object.values(LABEL.detail);
  assert.equal(new Set(texts).size, texts.length);
});
