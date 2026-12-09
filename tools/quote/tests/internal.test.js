// The in-house cost sheet "[내부] 원가계산서" (sheet/build-internal.js): sheets, the figures of the cost example,
// sum formulas with their cached values, checks with their acknowledgements, risks, alternative totals, rows that need
// an outside quotation, odd quotes and hostile texts. All data is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInternalWorkbook, INTERNAL_SHEETS, INTERNAL_TITLE, INTERNAL_WARNING,
} from '../../../quote/js/sheet/build-internal.js';
import { buildQuoteWorkbook } from '../../../quote/js/sheet/build-quote.js';
import { forEachCell, getCell, rowHeightPt } from '../../../quote/js/sheet/spec.js';
import { verifyWorkbook } from '../../../quote/js/sheet/formula-eval.js';
import { writeXlsx } from '../../../quote/js/xlsx/write.js';
import { readXlsx, rawCell } from '../../../quote/js/xlsx/read.js';
import { alternatives, computeTotals } from '../../../quote/js/core/calc.js';
import { runChecks } from '../../../quote/js/core/checks.js';
import { toDateSerial } from '../../../quote/js/core/num.js';
import { newNoteRow } from '../../../quote/js/core/model.js';
import { sampleQuote, sampleSettings } from './helpers.js';

// Local moments, so that the printed times do not depend on the time zone of the machine running the tests.
const NOW = new Date(2026, 11, 3, 9, 30);
const SAVED = new Date(2026, 11, 3, 9, 5);
const ACKED = new Date(2026, 11, 3, 10, 0);
const TICKED = new Date(2026, 11, 3, 10, 5);

/** Q1 with the cost example of the calculation tests: 총원가 7,880,000, 3 rows without cost, margin 60.6 %. */
function costQuote() {
  const q = sampleQuote();
  q.groups[1].rows[0].cost = { unitCost: 4900000, parts: null };
  q.groups[1].rows[2].cost = {
    unitCost: null,
    parts: { material: 300000, machining: 400000, purchased: 0, assembly: 45000, outsourced: 0, expense: 0 },
  };
  return q;
}

function build(quote = costQuote(), { settings = sampleSettings(), checks = [], now = NOW } = {}) {
  const totals = computeTotals(quote);
  const wb = buildInternalWorkbook(quote, totals, checks, settings, { now });
  return { wb, totals, sheet: (name) => wb.sheets.find((s) => s.name === name) };
}

/** The values (formula cells: { f, v }) of row r, columns 0..n-1. */
function rowValues(sheet, r, n = sheet.cols.length) {
  return Array.from({ length: n }, (_, c) => {
    const cell = getCell(sheet, r, c);
    if (!cell) return undefined;
    return cell.f ? { f: cell.f, v: cell.v } : cell.v;
  });
}

/** The 0-based row whose column-A cell holds exactly this text (-1 when none). */
function rowOf(sheet, text) {
  for (let r = 0; r < sheet.rows.length; r += 1) if (getCell(sheet, r, 0)?.v === text) return r;
  return -1;
}

/** The body lines of a table sheet (rows 3 ..), as values. */
function tableLines(sheet) {
  const lines = [];
  for (let r = 2; r <= sheet.print.area.r2; r += 1) lines.push(rowValues(sheet, r));
  return lines;
}

// ---------------------------------------------------------------------------------------------------------------------

test('six sheets in order, workbook properties, title and warning on every sheet, print set-up', () => {
  const { wb } = build();
  assert.deepEqual(wb.sheets.map((s) => s.name), ['총괄', '단가 근거표', '점검표', '리스크', '총액 대안', '외주 견적 필요']);
  assert.deepEqual(INTERNAL_SHEETS, wb.sheets.map((s) => s.name));
  assert.deepEqual(wb.props, {
    title: `${INTERNAL_TITLE} 조립라인 컨베이어 이설 공사`, company: '주식회사 예시기계', created: NOW.toISOString(),
  });
  assert.equal(INTERNAL_TITLE, '[내부] 원가계산서');
  assert.equal(INTERNAL_WARNING, '내부용 · 고객 제출 금지');
  for (const sheet of wb.sheets) {
    const title = getCell(sheet, 0, 0);
    assert.ok(title.v.startsWith('[내부]'), sheet.name);
    assert.equal(title.s.size, 14);
    assert.equal(title.s.bold, true);
    const warning = [];
    forEachCell(sheet, (cell, r, c) => { if (cell.v === INTERNAL_WARNING) warning.push({ r, c, s: cell.s }); });
    assert.equal(warning.length, 1, sheet.name);
    assert.equal(warning[0].r, 0);
    assert.equal(warning[0].s.color, 'B42318');
    assert.equal(warning[0].s.bold, true);
    assert.equal(sheet.merges.some((m) => m.r1 === 0 && m.c2 === sheet.cols.length - 1 && m.c1 === warning[0].c), true);
    assert.equal(sheet.view.gridLines, true);
    assert.equal(sheet.print.fitWidth, 1);
    assert.equal(sheet.print.fitHeight, 0);
    assert.deepEqual(sheet.print.margins, { l: 0.4, r: 0.4, t: 0.4, b: 0.4 });
    assert.deepEqual([sheet.print.area.r1, sheet.print.area.c1, sheet.print.area.c2], [0, 0, sheet.cols.length - 1]);
    const isSummary = sheet.name === '총괄';
    const wide = ['단가 근거표', '점검표', '외주 견적 필요'].includes(sheet.name);
    assert.equal(sheet.print.landscape === true, wide, sheet.name);
    assert.deepEqual(sheet.print.titleRows, isSummary ? [0, 0] : [0, 1], sheet.name);
    assert.equal(sheet.view.freezeRows, isSummary ? 1 : 2, sheet.name);
    if (!isSummary) {
      const head = getCell(sheet, 1, 0);
      assert.deepEqual([head.s.bold, head.s.fill, head.s.border], [true, 'E1E9F5', { t: 'thin', r: 'thin', b: 'thin', l: 'thin' }]);
    }
  }
  assert.equal(getCell(wb.sheets[0], 0, 0).v, '[내부] 원가계산서 — 조립라인 컨베이어 이설 공사');
  assert.equal(getCell(wb.sheets[1], 0, 0).v, '[내부] 단가 근거표 — 조립라인 컨베이어 이설 공사');
});

test('총괄: facts, the money block with its formulas, the cost block, the verdict, the group table', () => {
  const quote = costQuote();
  quote.meta.savedAt = SAVED.toISOString();
  quote.meta.savedBy = '작성자';
  const { sheet, totals } = build(quote);
  const s = sheet('총괄');
  const value = (label) => getCell(s, rowOf(s, label), 1);
  const note = (label) => getCell(s, rowOf(s, label), 2)?.v;
  assert.equal(value('거래처').v, '테스트산업(주)');
  assert.equal(value('공사명').v, '조립라인 컨베이어 이설 공사');
  assert.deepEqual([value('견적일').v, value('견적일').s.fmt], [toDateSerial('2026-12-03'), { k: 'date' }]);
  assert.equal(value('개정').v, 'R0');
  assert.equal(value('상태').v, '작성중');
  assert.equal(value('저장').v, '작성자 · 2026-12-03 09:05');
  assert.equal(value('출력 시각').v, '2026-12-03 09:30');

  const rDirect = rowOf(s, '직접비');
  const rProfit = rowOf(s, '기업이윤');
  const rSub = rowOf(s, '소계');
  const rAdj = rowOf(s, '조정');
  const rTotal = rowOf(s, '合計金額');
  assert.deepEqual([rowOf(s, '관리비'), rProfit, rSub, rAdj, rTotal], [rDirect + 1, rDirect + 2, rDirect + 3, rDirect + 4, rDirect + 5]);
  assert.equal(value('직접비').v, 17770000);
  assert.deepEqual([value('관리비').v, note('관리비')], [533100, '3%']);
  assert.deepEqual([value('기업이윤').v, note('기업이윤')], [1243900, '7%']);
  assert.deepEqual([value('소계').f, value('소계').v], [`SUM(B${rDirect + 1}:B${rProfit + 1})`, 19547000]);
  assert.deepEqual([value('조정').v, note('조정')], [453000, '백만원 반올림']);
  assert.deepEqual([value('合計金額').f, value('合計金額').v, note('合計金額')], [`B${rSub + 1}+B${rAdj + 1}`, 20000000, '부가가치세 별도']);
  assert.deepEqual(value('직접비').s.fmt, { k: 'int' });

  assert.equal(value('총원가(입력분)').v, 7880000);
  assert.equal(value('원가 미입력').v, 3);
  assert.deepEqual([value('이익').f, value('이익').v], [`B${rTotal + 1}-B${rowOf(s, '총원가(입력분)') + 1}`, 12120000]);
  assert.deepEqual([value('이익률(%)').v, value('이익률(%)').s.fmt], [60.6, { k: 'num', d: 1 }]);
  assert.equal(value('원가율(%)').v, 39.4);
  assert.equal(value('기준').v, '적정 ≤ 78% · 하한 ≥ 88% · 최대 100%');
  assert.equal(value('판정').v, '적정');
  assert.equal(totals.cost.enteredWon, 7880000);

  const rHead = rowOf(s, '그룹');
  assert.deepEqual(rowValues(s, rHead), ['그룹', '금액', '원가(입력분)', '원가율(%)', '미입력 건수']);
  assert.deepEqual(rowValues(s, rHead + 1), ['1. 설계', 4800000, 0, null, 2]);
  assert.deepEqual(rowValues(s, rHead + 2), ['2. 제작', 12970000, 7880000, 60.8, 1]);
  const first = rHead + 2;
  const last = rHead + 3;
  assert.deepEqual(rowValues(s, rHead + 3), [
    '합계', { f: `SUM(B${first}:B${last})`, v: 17770000 }, { f: `SUM(C${first}:C${last})`, v: 7880000 }, 44.3,
    { f: `SUM(E${first}:E${last})`, v: 3 },
  ]);
  assert.equal(s.print.area.r2, rHead + 4);
});

test('총괄: the money block adds up in every adjust mode; a total set by hand changes 조정, never 소계', () => {
  const cases = [
    // mode, manual total, 조정, 合計金額, note of the 조정 line
    ['none', null, 0, 19547000, '조정 없음'],
    ['round', null, 453000, 20000000, '백만원 반올림'],
    ['floor', null, -547000, 19000000, '백만원 절사'],
    ['ceil', null, 453000, 20000000, '백만원 올림'],
    ['manual', 19000000, -547000, 19000000, '合計金額 직접 입력 (네고)'],
    ['manual', 19600000, 53000, 19600000, '合計金額 직접 입력 (네고)'],
    ['manual', null, 0, 19547000, '合計金額 직접 입력 (금액 없음)'],
  ];
  for (const [mode, manualTotal, adjustWon, totalWon, adjustNote] of cases) {
    const quote = costQuote();
    quote.pricing.adjust = { mode, unit: 1000000, manualTotal, label: '네고' };
    const { sheet, wb, totals } = build(quote);
    const s = sheet('총괄');
    const what = `${mode} ${manualTotal}`;
    const cell = (label) => getCell(s, rowOf(s, label), 1);
    const note = (label) => getCell(s, rowOf(s, label), 2)?.v;
    const [rDirect, rProfit, rSub, rAdj] = ['직접비', '기업이윤', '소계', '조정'].map((label) => rowOf(s, label));
    assert.deepEqual([cell('소계').f, cell('소계').v, note('소계')], [`SUM(B${rDirect + 1}:B${rProfit + 1})`, 19547000, null],
      what);
    assert.equal(cell('직접비').v + cell('관리비').v + cell('기업이윤').v, cell('소계').v, what);
    assert.deepEqual([cell('조정').f, cell('조정').v, note('조정')], [null, adjustWon, adjustNote], what);
    assert.deepEqual([cell('合計金額').f, cell('合計金額').v, note('合計金額')],
      [`B${rSub + 1}+B${rAdj + 1}`, totalWon, '부가가치세 별도'], what);
    assert.equal(cell('合計金額').v - cell('소계').v, cell('조정').v, what);
    assert.deepEqual([totals.totalWon, totals.sumWon, totals.adjustWon], [totalWon, 19547000, adjustWon], what);
    assert.equal(cell('이익').v, totalWon - 7880000, what);
    assert.deepEqual(verifyWorkbook(wb), [], what);
  }
});

test('총괄: 안전관리비 is a line between 직접비 and 관리비 when the quote has one, and counts in 소계', () => {
  const quote = costQuote();
  quote.pricing.safetyRate = 3;
  const { sheet, wb } = build(quote);
  const s = sheet('총괄');
  const value = (label) => getCell(s, rowOf(s, label), 1);
  const note = (label) => getCell(s, rowOf(s, label), 2)?.v;
  const rDirect = rowOf(s, '직접비');
  assert.deepEqual(['안전관리비', '관리비', '기업이윤', '소계'].map((label) => rowOf(s, label)),
    [rDirect + 1, rDirect + 2, rDirect + 3, rDirect + 4]);
  assert.deepEqual([value('안전관리비').v, note('안전관리비')], [533100, '3%']);
  assert.deepEqual([value('소계').f, value('소계').v], [`SUM(B${rDirect + 1}:B${rDirect + 4})`, 20080100]);
  assert.deepEqual([value('조정').v, value('合計金額').v], [-80100, 20000000]);
  assert.deepEqual(verifyWorkbook(wb), []);
  assert.equal(rowOf(build(costQuote()).sheet('총괄'), '안전관리비'), -1, 'no line when the quote has none');
});

test('단가 근거표: one line per item and M/D row with the figures of the cost tab, and a SUM line', () => {
  const quote = costQuote();
  quote.groups[0].rows.splice(1, 0, newNoteRow('설명 행은 빠집니다'));
  const r4 = quote.groups[1].rows[1];
  r4.ref = { kind: 'vendor', memo: '대리점 견적 12/01' };
  r4.source = { type: 'catalog', label: '단가표 2026-11-20', date: '2026-11-20' };
  r4.recheck = true;
  const { sheet } = build(quote);
  const s = sheet('단가 근거표');
  assert.deepEqual(rowValues(s, 1), ['그룹', 'No', '품명', '사양', '수량', '단위', '견적 단가', '견적 금액', '원가 단가', '원가 금액',
    '원가율(%)', '판정', '근거 등급', '대조 자료 종류', '대조 자료 메모', '출처', '재확인']);
  const lines = tableLines(s);
  assert.equal(lines.length, 6);
  assert.deepEqual(lines[0], ['1. 설계', 1, '기구 설계', '2인 5일', 10, 'M/D', 300000, 3000000, null, null, null, null, '확인',
    null, null, null, null]);
  assert.deepEqual(lines[2], ['2. 제작', 1, '분리·이동', 'L=18m', 1, '식', 6400000, 6400000, 4900000, 4900000, 76.6, '적정',
    '추정', null, null, null, null]);
  assert.deepEqual(lines[3], ['2. 제작', 2, '구동부 재조립', '3.7kW 모터', 3, 'SET', 1150000, 3450000, null, null, null, null,
    '추정', '대리점·외주 견적', '대리점 견적 12/01', '단가표 2026-11-20', '필요']);
  assert.deepEqual(lines[4].slice(6, 12), [780000, 3120000, 745000, 2980000, 95.5, '여유 없음']);
  assert.deepEqual(lines[5], ['합계', null, null, null, null, null, null, { f: 'SUM(H3:H7)', v: 17770000 }, null,
    { f: 'SUM(J3:J7)', v: 7880000 }, null, null, null, null, null, null, null]);
  assert.deepEqual(getCell(s, 2, 4).s.fmt, { k: 'int' });
  assert.deepEqual(getCell(s, 4, 6).s.fmt, { k: 'int' });
  assert.deepEqual(getCell(s, 4, 10).s.fmt, { k: 'num', d: 1 });
  // decimal quantities show their decimals
  quote.groups[1].rows[2].qtyMilli = 2500;
  const d = build(quote).sheet('단가 근거표');
  assert.deepEqual([getCell(d, 6, 4).v, getCell(d, 6, 4).s.fmt], [2.5, { k: 'num', d: 1 }]);
});

test('점검표: levels, states, acknowledgements with reason, manual ticks', () => {
  const quote = costQuote();
  quote.acks = {
    'req.attention:0a1b2c3d': { by: '확정자', at: ACKED.toISOString(), reason: '고객 회신 후 보완' },
    'row.priceUnit:4e5f6a7b': { by: '작성자', at: ACKED.toISOString(), reason: '' },
  };
  quote.manualChecks = { drawingQty: { by: '작성자', at: TICKED.toISOString() }, printCheck: null };
  const checks = [
    { key: 'req.attention:0a1b2c3d', id: 'req.attention', level: 'error', group: '필수 항목', title: '참고가 비어 있습니다',
      detail: '', target: { tab: 'header', field: 'attention' }, resolve: 'reason', acked: true },
    { key: 'cost.over:11112222', id: 'cost.over', level: 'error', group: '원가', title: '2-3 지지 프레임 보강 — 원가율 106%',
      detail: '원가 3,307,200원이 견적 금액 3,120,000원보다 큽니다', target: null, resolve: 'reason', acked: false },
    { key: 'row.priceUnit:4e5f6a7b', id: 'row.priceUnit', level: 'warn', group: '수량·단가',
      title: '2-2 구동부 재조립 — 단가가 천원 단위로 떨어지지 않습니다', detail: '단가 1,150,500원 → 내역서 1,150.5천원',
      target: null, resolve: 'ack', acked: true },
    { key: 'manual.drawingQty:33334444', id: 'manual.drawingQty', level: 'warn', group: '직접 확인',
      title: '물량을 도면과 대조했습니까?', detail: '', target: null, resolve: 'manual', acked: true },
    { key: 'manual.printCheck:55556666', id: 'manual.printCheck', level: 'warn', group: '직접 확인',
      title: '인쇄 화면(PDF)에서 잘림·쪽 나눔을 확인했습니까?', detail: '', target: null, resolve: 'manual', acked: false },
    { key: 'rev.diff:77778888', id: 'rev.diff', level: 'info', group: '개정', title: '직전 제출본(R0) 대비 변경 없음', detail: '',
      target: null, resolve: null, acked: false },
    { key: 'pass.required:9999aaaa', id: 'pass.required', level: 'pass', group: '필수 항목', title: '필수 항목 8/8', detail: '',
      target: null, resolve: null, acked: false },
  ];
  const s = build(quote, { checks }).sheet('점검표');
  assert.deepEqual(rowValues(s, 1), ['구분', '묶음', '항목', '내용', '상태', '확인자·시각', '통과 사유']);
  assert.deepEqual(tableLines(s), [
    ['오류', '필수 항목', '참고가 비어 있습니다', null, '확인함', '확정자 · 2026-12-03 10:00', '고객 회신 후 보완'],
    ['오류', '원가', '2-3 지지 프레임 보강 — 원가율 106%', '원가 3,307,200원이 견적 금액 3,120,000원보다 큽니다', '열림', null, null],
    ['경고', '수량·단가', '2-2 구동부 재조립 — 단가가 천원 단위로 떨어지지 않습니다', '단가 1,150,500원 → 내역서 1,150.5천원', '확인함',
      '작성자 · 2026-12-03 10:00', null],
    ['경고', '직접 확인', '물량을 도면과 대조했습니까?', null, '확인함', '작성자 · 2026-12-03 10:05', null],
    ['경고', '직접 확인', '인쇄 화면(PDF)에서 잘림·쪽 나눔을 확인했습니까?', null, '열림', null, null],
    ['정보', '개정', '직전 제출본(R0) 대비 변경 없음', null, '-', null, null],
    ['통과', '필수 항목', '필수 항목 8/8', null, '통과', null, null],
  ]);
  // the checks of the program itself, and no checks at all
  const totals = computeTotals(quote);
  const real = runChecks(quote, totals, sampleSettings());
  const withReal = build(quote, { checks: real });
  assert.equal(tableLines(withReal.sheet('점검표')).length, real.length);
  assert.deepEqual(verifyWorkbook(withReal.wb), []);
  for (const none of [[], null]) {
    assert.deepEqual(tableLines(build(quote, { checks: none }).sheet('점검표')),
      [['점검 결과가 없습니다', undefined, undefined, undefined, undefined, undefined, undefined].map((v, i) => (i === 0 ? v : null))]);
  }
});

test('리스크: lines with labels and a SUM line; one line when there are none', () => {
  const quote = costQuote();
  assert.deepEqual(tableLines(build(quote).sheet('리스크')), [['등록된 리스크가 없습니다', null, null]]);
  quote.risks = [
    { id: 'k1', text: '현장 야간 작업 가능성', kind: 'billable', amount: 1500000 },
    { id: 'k2', text: '설비 반입 지연', kind: 'ours', amount: null },
    { id: 'k3', text: '추가 보강재', kind: 'ours', amount: 320000 },
  ];
  const { sheet, wb } = build(quote);
  assert.deepEqual(rowValues(sheet('리스크'), 1), ['내용', '구분', '금액']);
  assert.deepEqual(tableLines(sheet('리스크')), [
    ['현장 야간 작업 가능성', '고객 청구 가능', 1500000],
    ['설비 반입 지연', '당사 부담', null],
    ['추가 보강재', '당사 부담', 320000],
    ['합계', null, { f: 'SUM(C3:C5)', v: 1820000 }],
  ]);
  assert.deepEqual(verifyWorkbook(wb), []);
});

test('총액 대안: the lines of alternatives()', () => {
  const quote = costQuote();
  const { sheet, totals } = build(quote);
  const s = sheet('총액 대안');
  assert.deepEqual(rowValues(s, 1), ['대안', '합계', '이익', '이익률(%)']);
  const expected = alternatives(quote, totals).map((a) => [a.label, a.totalWon, a.profitWon, a.marginPct]);
  assert.ok(expected.length >= 4);
  assert.deepEqual(tableLines(s), expected);
  assert.deepEqual(tableLines(s)[0], ['현재 합계', 20000000, 12120000, 60.6]);
});

test('외주 견적 필요: rows not confirmed and without an outside reference', () => {
  const quote = costQuote();
  const s = build(quote).sheet('외주 견적 필요');
  assert.deepEqual(rowValues(s, 1), ['그룹', '품명', '사양', '수량', '단위', '견적 단가', '견적 금액', '근거 등급', '대조 자료 메모']);
  assert.deepEqual(tableLines(s).map((line) => line[1]), ['분리·이동', '구동부 재조립', '지지 프레임 보강']);
  assert.deepEqual(tableLines(s)[0], ['2. 제작', '분리·이동', 'L=18m', 1, '식', 6400000, 6400000, '추정', null]);
  quote.groups[1].rows[0].ref = { kind: 'vendor', memo: '외주 견적서' };
  quote.groups[1].rows[1].ref = { kind: 'own', memo: '사내 추정 근거' };
  quote.groups[1].rows[2].ref = { kind: '', memo: '' };
  quote.groups[0].rows[0].basis = 'assumed';
  const lines = tableLines(build(quote).sheet('외주 견적 필요'));
  assert.deepEqual(lines.map((line) => [line[1], line[7], line[8]]), [
    ['기구 설계', '가정', null], ['구동부 재조립', '추정', '사내 추정 근거'], ['지지 프레임 보강', '추정', null],
  ]);
  for (const row of quote.groups.flatMap((g) => g.rows)) row.basis = 'confirmed';
  assert.deepEqual(tableLines(build(quote).sheet('외주 견적 필요')), [['해당 품목이 없습니다', ...Array(8).fill(null)]]);
});

test('settings null: thresholds "-", verdicts without a rule, no company name', () => {
  const quote = costQuote();
  quote.groups[1].rows[1].cost = { unitCost: 1219000, parts: null };   // 106 % of 1,150,000
  const { wb, sheet } = build(quote, { settings: null });
  const s = sheet('총괄');
  assert.equal(getCell(s, rowOf(s, '기준'), 1).v, '-');
  assert.equal(getCell(s, rowOf(s, '판정'), 1).v, '기준 없음');
  assert.equal(wb.props.company, '');
  const lines = tableLines(sheet('단가 근거표'));
  assert.deepEqual(lines.slice(2, 5).map((line) => [line[10], line[11]]), [[76.6, '기준 없음'], [106, '원가 이하'], [95.5, '기준 없음']]);
  assert.deepEqual(verifyWorkbook(wb), []);
  // a threshold that is not set shows '-'
  const settings = sampleSettings();
  settings.thresholds = { ok: null, floor: 88, max: 100 };
  const partial = build(quote, { settings }).sheet('총괄');
  assert.equal(getCell(partial, rowOf(partial, '기준'), 1).v, '적정 ≤ - · 하한 ≥ 88% · 최대 100%');
});

test('a quote without groups, risks and checks still makes every sheet', () => {
  const quote = sampleQuote();
  quote.groups = [];
  quote.header.project = '';
  const { wb, sheet } = build(quote, { checks: [] });
  assert.deepEqual(wb.sheets.map((s) => s.name), INTERNAL_SHEETS);
  assert.equal(wb.props.title, '[내부] 원가계산서');
  assert.equal(getCell(sheet('총괄'), 0, 0).v, '[내부] 원가계산서');
  const s = sheet('총괄');
  assert.equal(getCell(s, rowOf(s, '그룹') + 1, 0).v, '그룹이 없습니다');
  assert.equal(getCell(s, rowOf(s, '원가율(%)'), 1).v, '-');
  assert.equal(tableLines(sheet('단가 근거표'))[0][0], '품목이 없습니다');
  assert.equal(tableLines(sheet('단가 근거표')).length, 1);
  assert.equal(tableLines(sheet('점검표'))[0][0], '점검 결과가 없습니다');
  assert.equal(tableLines(sheet('리스크'))[0][0], '등록된 리스크가 없습니다');
  assert.equal(tableLines(sheet('총액 대안'))[0][0], '대안이 없습니다');
  assert.equal(tableLines(sheet('외주 견적 필요'))[0][0], '해당 품목이 없습니다');
  assert.deepEqual(verifyWorkbook(wb), []);
  // totals that do not fit the quote are worked out again
  const stale = buildInternalWorkbook(costQuote(), computeTotals(sampleQuote()), [], sampleSettings(), { now: NOW });
  const st = stale.sheets[0];
  assert.equal(getCell(st, rowOf(st, '총원가(입력분)'), 1).v, 0);
  const fresh = buildInternalWorkbook(costQuote(), { groups: [] }, [], sampleSettings(), { now: NOW }).sheets[0];
  assert.equal(getCell(fresh, rowOf(fresh, '총원가(입력분)'), 1).v, 7880000);
});

test('hostile texts stay plain strings; long and multi-line texts wrap and raise their row', () => {
  const quote = costQuote();
  const memo = '긴 메모 '.repeat(60).trim();
  quote.header.customer = '=1+1';
  quote.groups[1].rows[1].name = '=HYPERLINK("http://example.invalid","x")';
  quote.groups[1].rows[1].ref = { kind: 'own', memo };
  const checks = [{ key: 'k:1', id: 'x', level: 'warn', group: '문구', title: '@SUM(A1)', detail: '첫 줄\n둘째 줄\n셋째 줄',
    target: null, resolve: 'ack', acked: false }];
  const { wb, sheet } = build(quote, { checks });
  const summary = sheet('총괄');
  const customer = getCell(summary, rowOf(summary, '거래처'), 1);
  assert.deepEqual([customer.v, customer.f], ['=1+1', null]);
  const basis = sheet('단가 근거표');
  assert.deepEqual([getCell(basis, 5, 2).v, getCell(basis, 5, 2).f], ['=HYPERLINK("http://example.invalid","x")', null]);
  assert.equal(getCell(basis, 5, 14).v, memo);
  assert.equal(getCell(basis, 5, 14).s.wrap, true);
  assert.ok(rowHeightPt(basis, 5) > 18 * 4, `memo row ${rowHeightPt(basis, 5)} pt`);
  assert.equal(rowHeightPt(basis, 4), 18);
  const checksSheet = sheet('점검표');
  assert.ok(rowHeightPt(checksSheet, 2) >= 3 * 13, `detail row ${rowHeightPt(checksSheet, 2)} pt`);
  assert.deepEqual(verifyWorkbook(wb), []);
  const raw = readXlsx(writeXlsx(wb));
  const rawSummary = raw.sheets[0];
  const back = rawCell(rawSummary, rowOf(summary, '거래처'), 1);
  assert.deepEqual([back.v, back.f], ['=1+1', null]);
  assert.equal(rawCell(raw.sheets[1], 5, 14).v, memo);
  assert.equal(rawCell(raw.sheets[2], 2, 3).v, '첫 줄\n둘째 줄\n셋째 줄');
});

test('write -> read keeps the sheets, the figures and the cached sums; the cost numbers are in it', () => {
  const { wb } = build(costQuote(), { checks: runChecks(costQuote(), computeTotals(costQuote()), sampleSettings()) });
  assert.deepEqual(verifyWorkbook(wb), []);
  const raw = readXlsx(writeXlsx(wb));
  assert.deepEqual(raw.sheets.map((s) => s.name), INTERNAL_SHEETS);
  const numbers = new Set();
  for (const s of raw.sheets) for (const cell of s.cells.values()) if (typeof cell.v === 'number') numbers.add(cell.v);
  for (const figure of [7880000, 4900000, 2980000, 745000, 12120000, 60.6, 39.4]) assert.ok(numbers.has(figure), String(figure));
  const summary = raw.sheets[0];
  const sub = [...summary.cells.values()].find((cell) => cell.f?.startsWith('SUM(B'));
  assert.equal(sub.v, 19547000);
});

test('the customer workbook of the same quote carries none of the cost figures', () => {
  const quote = costQuote();
  const totals = computeTotals(quote);
  const customer = buildQuoteWorkbook(quote, totals, {
    company: sampleSettings().company, logo: null, seal: null, draft: false, now: NOW.toISOString(), revisionLines: [],
  });
  const costFigures = new Set([7880000, 4900000, 2980000, 745000, 12120000, 7880, 4900, 2980, 745, 12120]);
  for (const sheet of customer.sheets) {
    forEachCell(sheet, (cell, r, c) => {
      assert.ok(!costFigures.has(cell.v), `${sheet.name} ${r},${c}: ${cell.v}`);
      if (typeof cell.v === 'string') assert.ok(!/원가|이익률|내부용/.test(cell.v), `${sheet.name} ${r},${c}: ${cell.v}`);
    });
  }
});
