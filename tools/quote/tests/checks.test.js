// Checks before submission (core/checks.js): one test per row of the check table, with the reference quote Q1 changed
// in one place each time. Everything here is invented sample data.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runChecks, canFinalize, ackKey } from '../../../quote/js/core/checks.js';
import { computeTotals } from '../../../quote/js/core/calc.js';
import { finalize, startRevision } from '../../../quote/js/core/revision.js';
import { newGroup, newItemRow, newMdRow, newNoteRow, copyQuoteAsNew } from '../../../quote/js/core/model.js';
import { sampleQuote, sampleSettings } from './helpers.js';

const GROUPS = ['필수 항목', '수량·단가', '합계', '원가', '근거', '문구', '유출 방지', '출력', '직접 확인', '개정'];
const AT = '2026-12-03T01:00:00.000Z';

const run = (quote, settings = sampleSettings(), ctx) => runChecks(quote, computeTotals(quote), settings, ctx);
const byId = (checks, id) => checks.filter((check) => check.id === id);
const ids = (checks) => checks.map((check) => check.id);
function one(checks, id) {
  const list = byId(checks, id);
  assert.equal(list.length, 1, `${id}: expected one check, got ${list.length} (${ids(checks).join(', ')})`);
  return list[0];
}
const none = (checks, id) => assert.deepEqual(byId(checks, id), [], `${id} should not be there`);
const rowOf = (quote, id) => quote.groups.flatMap((group) => group.rows).find((row) => row.id === id);
const groupOf = (quote, id) => quote.groups.find((group) => group.id === id);
const acked = (quote, check, reason = '') => ({
  ...quote, acks: { ...quote.acks, [check.key]: { by: '확정자', at: AT, reason } },
});
const cost = (unitCost) => ({ unitCost, parts: null });

/** FNV-1a 32 written out with BigInt, independent of the module. */
function referenceFnv(text) {
  let hash = 0x811c9dc5n;
  for (const byte of Buffer.from(text, 'utf8')) {
    hash ^= BigInt(byte);
    hash = (hash * 0x01000193n) % 0x100000000n;
  }
  return hash.toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------------------------------------------------
// keys, shape, order

test('ackKey: id + FNV-1a 32 of targetKey U+0001 text, 8 hex digits', () => {
  assert.equal(referenceFnv(''), '811c9dc5');
  assert.equal(referenceFnv('foobar'), 'bf9cf968');
  assert.equal(ackKey('row.price', 'r4', '가나다 — 1,150,000'), `row.price:${referenceFnv('r4\u0001가나다 — 1,150,000')}`);
  assert.equal(ackKey('x', '', ''), `x:${referenceFnv('\u0001')}`);
  assert.match(ackKey('cost.floor', 'r5', 'a'), /^cost\.floor:[0-9a-f]{8}$/);
  assert.notEqual(ackKey('a', 'r1', 't'), ackKey('a', 'r2', 't'));
  assert.notEqual(ackKey('a', 'r1', 't'), ackKey('b', 'r1', 't'));
  assert.notEqual(ackKey('a', 'r1', 't'), ackKey('a', 'r1', 'u'));
  assert.equal(ackKey('a', null, undefined), ackKey('a', '', ''));
});

test('Q1: the expected warnings and pass lines, no errors; canFinalize lists the open ones', () => {
  const checks = run(sampleQuote());
  assert.deepEqual(checks.map((check) => [check.level, check.id]), [
    ['warn', 'total.roundedUp'],
    ['warn', 'cost.missing'],
    ['warn', 'basis.soft'],
    ['warn', 'manual.drawingQty'],
    ['warn', 'manual.printCheck'],
    ['pass', 'pass.required'],
    ['pass', 'pass.amounts'],
    ['pass', 'pass.terms'],
    ['pass', 'pass.formulaText'],
    ['pass', 'pass.vat'],
  ]);
  const { ok, blockers } = canFinalize(checks);
  assert.equal(ok, false);
  assert.deepEqual(ids(blockers),
    ['total.roundedUp', 'cost.missing', 'basis.soft', 'manual.drawingQty', 'manual.printCheck']);
  assert.deepEqual(checks.filter((check) => check.level === 'pass').map((check) => check.title), [
    '필수 항목 8/8', '수량·단가 빈 칸 없음', '내부 용어 0건', '수식으로 읽힐 글자 0건', '"부가가치세 별도" 문구 있음',
  ]);
});

test('every check has exactly the Check fields, a known group and a unique key', () => {
  const q = sampleQuote();
  q.header.customer = '';
  rowOf(q, 'r4').cost = cost(1219000);
  rowOf(q, 'r5').price = 780500;
  q.notes = ['▷ 시험 문구 =A1'];
  const checks = run(q, sampleSettings(), { specMismatches: 1, coverScale: 0.5, includeSeal: true });
  assert.ok(checks.length > 10);
  for (const check of checks) {
    assert.deepEqual(Object.keys(check).sort(),
      ['acked', 'detail', 'group', 'id', 'key', 'level', 'resolve', 'target', 'title'], check.id);
    assert.ok(GROUPS.includes(check.group), `${check.id}: ${check.group}`);
    assert.ok(['error', 'warn', 'info', 'pass'].includes(check.level));
    assert.equal(typeof check.title, 'string');
    assert.ok(check.title.length > 0);
    assert.equal(typeof check.detail, 'string');
    assert.ok(check.key.startsWith(`${check.id}:`));
    if (check.level === 'pass' || check.level === 'info') {
      assert.equal(check.resolve, null);
      assert.equal(check.acked, false);
    } else {
      assert.ok(['ack', 'reason', 'manual', 'fix'].includes(check.resolve), check.id);
    }
    if (check.target !== null) assert.ok(['header', 'items', 'cost', 'checks', 'output'].includes(check.target.tab));
  }
  assert.equal(new Set(checks.map((check) => check.key)).size, checks.length);
});

test('order: errors, warnings, info, pass; each level in document order', () => {
  const q = sampleQuote();
  q.header.project = '';
  rowOf(q, 'r4').cost = cost(1219000);         // 106 % in 2-2
  rowOf(q, 'r5').price = null;                  // 2-3 has no price
  q.groups[0].name = '설계 마진';                // a leak in group 1
  q.meta.rev = 0;
  const checks = run(q, null, { coverScale: 0.6 });
  const levels = checks.map((check) => ['error', 'warn', 'info', 'pass'].indexOf(check.level));
  assert.deepEqual(levels, [...levels].sort((a, b) => a - b));
  assert.deepEqual(ids(checks.filter((check) => check.level === 'error')), ['req.project', 'cost.over', 'row.price']);
  const withSettings = run(q, sampleSettings(), { coverScale: 0.6 });
  assert.deepEqual(ids(withSettings.filter((check) => check.level === 'error')),
    ['req.project', 'cost.over', 'row.price', 'leak.term']);
  const warns = ids(withSettings.filter((check) => check.level === 'warn'));
  assert.ok(warns.indexOf('total.roundedUp') < warns.indexOf('cost.missing'));
  assert.ok(warns.indexOf('cost.missing') < warns.indexOf('output.coverScale'));
  assert.ok(warns.indexOf('output.coverScale') < warns.indexOf('manual.drawingQty'));
});

// ---------------------------------------------------------------------------------------------------------------------
// 필수 항목

test('req.<field>: each empty header field is an error that passes with a reason', () => {
  const titles = {
    customer: '수신이 비어 있습니다',
    attention: '참고가 비어 있습니다',
    project: '공사명이 비어 있습니다',
    delivery: '납기가 비어 있습니다',
    place: '인도장소가 비어 있습니다',
    payment: '대금지불조건이 비어 있습니다',
    validity: '유효기간이 비어 있습니다',
    date: '견적일이 비어 있습니다',
  };
  for (const [field, title] of Object.entries(titles)) {
    const q = sampleQuote();
    q.header[field] = field === 'customer' ? '   ' : '';
    const checks = run(q);
    const check = one(checks, `req.${field}`);
    assert.equal(check.level, 'error');
    assert.equal(check.group, '필수 항목');
    assert.equal(check.title, title);
    assert.equal(check.resolve, 'reason');
    assert.deepEqual(check.target, { tab: 'header', field });
    assert.equal(check.acked, false);
    none(checks, 'pass.required');
    assert.ok(canFinalize(checks).blockers.includes(check));
  }
});

test('req.<field>: an acknowledgement needs a non-empty reason', () => {
  const q = sampleQuote();
  q.header.attention = '';
  const check = one(run(q), 'req.attention');
  assert.equal(one(run(acked(q, check, '')), 'req.attention').acked, false);
  assert.equal(one(run(acked(q, check, '  \n ')), 'req.attention').acked, false);
  const passed = run(acked(q, check, '고객 회신 후 보완'));
  assert.equal(one(passed, 'req.attention').acked, true);
  assert.ok(!canFinalize(passed).blockers.some((blocker) => blocker.id === 'req.attention'));
});

test('req.date also fires for a date that is not a real calendar date', () => {
  const q = sampleQuote();
  q.header.date = '2026-02-30';
  const check = one(run(q), 'req.date');
  assert.equal(check.title, '견적일이 올바른 날짜가 아닙니다');
  assert.equal(check.detail, '2026-02-30');
});

// ---------------------------------------------------------------------------------------------------------------------
// 수량·단가

test('quote.empty: no group at all; resolve fix, never acknowledged', () => {
  const q = sampleQuote();
  q.groups = [];
  const checks = run(q);
  const check = one(checks, 'quote.empty');
  assert.equal(check.level, 'error');
  assert.equal(check.resolve, 'fix');
  assert.deepEqual(check.target, { tab: 'items' });
  none(checks, 'pass.amounts');
  const again = run(acked(q, check, '사유를 적어도'));
  assert.equal(one(again, 'quote.empty').acked, false);
  assert.equal(canFinalize(again).ok, false);
});

test('group.empty: a group without item or M/D rows (empty, or notes only)', () => {
  const q = sampleQuote();
  const empty = newGroup('시험 그룹 A');
  const notesOnly = { ...newGroup('시험 그룹 B'), rows: [newNoteRow('설명만 있는 그룹')] };
  const unpriced = { ...newGroup('시험 그룹 C'), rows: [newItemRow({ name: '시험 품목 A', qtyMilli: 1000, unit: 'EA' })] };
  q.groups.push(empty, notesOnly, unpriced);
  const checks = byId(run(q), 'group.empty');
  assert.deepEqual(checks.map((check) => check.title), ['3. 시험 그룹 A — 품목이 없습니다', '4. 시험 그룹 B — 품목이 없습니다']);
  assert.deepEqual(checks[0].target, { tab: 'items', groupId: empty.id, field: 'name' });
  assert.equal(checks[0].resolve, 'reason');
  const unnamed = sampleQuote();
  unnamed.groups.push(newGroup(''));
  assert.equal(one(run(unnamed), 'group.empty').title, '3. (이름 없음) — 품목이 없습니다');
});

test('row.qty: quantity missing or 0; M/D rows: people or days', () => {
  const cases = [
    ['r4', { qtyMilli: null }, '2-2 구동부 재조립 — 수량이 비어 있습니다', 'qty'],
    ['r4', { qtyMilli: 0 }, '2-2 구동부 재조립 — 수량이 0입니다', 'qty'],
    ['r1', { people: null }, '1-1 기구 설계 — 인원·일수가 비어 있습니다', 'people'],
    ['r2', { daysMilli: 0 }, '1-2 제어 설계 — 인원·일수가 0입니다', 'days'],
  ];
  for (const [rowId, patch, title, field] of cases) {
    const q = sampleQuote();
    Object.assign(rowOf(q, rowId), patch);
    const checks = run(q);
    const check = one(checks, 'row.qty');
    assert.equal(check.title, title);
    assert.equal(check.level, 'error');
    assert.equal(check.resolve, 'reason');
    assert.equal(check.target.rowId, rowId);
    assert.equal(check.target.field, field);
    none(checks, 'pass.amounts');
  }
});

test('row.price: price missing or 0; a note row is never missing a price', () => {
  const q = sampleQuote();
  rowOf(q, 'r5').price = null;
  q.groups[1].rows.push(newNoteRow('설명 행은 단가가 없다'));
  const check = one(run(q), 'row.price');
  assert.equal(check.title, '2-3 지지 프레임 보강 — 단가가 비어 있습니다');
  assert.deepEqual(check.target, { tab: 'items', groupId: 'g2', rowId: 'r5', field: 'price' });
  rowOf(q, 'r5').price = 0;
  assert.equal(one(run(q), 'row.price').title, '2-3 지지 프레임 보강 — 단가가 0입니다');
});

test('row.negative: quantity or price below 0', () => {
  const q = sampleQuote();
  rowOf(q, 'r4').qtyMilli = -3000;
  let check = one(run(q), 'row.negative');
  assert.equal(check.title, '2-2 구동부 재조립 — 수량이 음수입니다');
  assert.equal(check.detail, '수량 -3 · 단가 1,150,000');
  assert.equal(check.target.field, 'qty');
  rowOf(q, 'r4').price = -1150000;
  check = one(run(q), 'row.negative');
  assert.equal(check.title, '2-2 구동부 재조립 — 수량·단가가 음수입니다');
  assert.equal(check.target.field, 'qty', 'the first negative field');
  rowOf(q, 'r4').qtyMilli = 3000;
  check = one(run(q), 'row.negative');
  assert.equal(check.title, '2-2 구동부 재조립 — 단가가 음수입니다');
  assert.equal(check.target.field, 'price');
  const md = sampleQuote();
  rowOf(md, 'r1').people = -2;
  check = one(run(md), 'row.negative');
  assert.equal(check.title, '1-1 기구 설계 — 수량이 음수입니다');
  assert.equal(check.detail, '인원 -2 · 일수 5 · 단가 300,000');
  assert.equal(check.target.field, 'people');
});

test('row.zero: quantity and price present but the amount rounds to 0', () => {
  const q = sampleQuote();
  Object.assign(rowOf(q, 'r5'), { qtyMilli: 1, price: 100 });
  const checks = run(q);
  const check = one(checks, 'row.zero');
  assert.equal(check.title, '2-3 지지 프레임 보강 — 금액이 0입니다');
  assert.equal(check.detail, '수량 0.001 × 단가 100원이 내역서에 0으로 나갑니다');
  assert.equal(check.resolve, 'reason');
  none(checks, 'row.qty');
  none(checks, 'row.price');
});

test('row.priceUnit: a price that is not whole thousands while the detail sheet is in 천원', () => {
  const q = sampleQuote();
  rowOf(q, 'r4').price = 1150500;
  const check = one(run(q), 'row.priceUnit');
  assert.equal(check.level, 'warn');
  assert.equal(check.resolve, 'ack');
  assert.equal(check.title, '2-2 구동부 재조립 — 단가가 천원 단위로 떨어지지 않습니다');
  assert.equal(check.detail, '단가 1,150,500원 → 내역서 1,150.5천원');
  assert.equal(one(run(acked(q, check)), 'row.priceUnit').acked, true);
  q.pricing.detailUnit = 1;
  none(run(q), 'row.priceUnit');
});

test('row.amountRound: quantity x a whole-천원 price that is not whole thousands is rounded on the 천원 sheet', () => {
  const q = sampleQuote();
  Object.assign(rowOf(q, 'r4'), { qtyMilli: 2500, price: 3000 });
  let checks = run(q);
  let check = one(checks, 'row.amountRound');
  assert.equal(check.level, 'warn');
  assert.equal(check.group, '수량·단가');
  assert.equal(check.resolve, 'ack');
  assert.equal(check.title, '2-2 구동부 재조립 — 수량×단가가 천원 단위로 떨어지지 않아 금액을 반올림합니다 (7.5 → 8천원)');
  assert.equal(check.detail, '수량 2.5 × 단가 3,000원 = 7,500원 → 내역서 8천원');
  assert.deepEqual(check.target, { tab: 'items', groupId: 'g2', rowId: 'r4', field: 'qty' });
  none(checks, 'row.priceUnit');
  one(checks, 'pass.amounts');
  const ackedQuote = acked(q, check);
  assert.equal(one(run(ackedQuote), 'row.amountRound').acked, true);
  rowOf(ackedQuote, 'r4').qtyMilli = 3500;
  const moved = one(run(ackedQuote), 'row.amountRound');
  assert.equal(moved.title, '2-2 구동부 재조립 — 수량×단가가 천원 단위로 떨어지지 않아 금액을 반올림합니다 (10.5 → 11천원)');
  assert.equal(moved.acked, false, 'new figures need a new acknowledgement');

  // rounding down, digit groups, an M/D row (its decimals are in the days) and a negative quantity
  Object.assign(rowOf(q, 'r4'), { qtyMilli: 2001, price: 1150000 });
  check = one(run(q), 'row.amountRound');
  assert.equal(check.title, '2-2 구동부 재조립 — 수량×단가가 천원 단위로 떨어지지 않아 금액을 반올림합니다 (2,301.15 → 2,301천원)');
  assert.equal(check.detail, '수량 2.001 × 단가 1,150,000원 = 2,301,150원 → 내역서 2,301천원');
  const md = sampleQuote();
  Object.assign(rowOf(md, 'r1'), { people: 1, daysMilli: 125 });
  check = one(run(md), 'row.amountRound');
  assert.equal(check.title, '1-1 기구 설계 — 수량×단가가 천원 단위로 떨어지지 않아 금액을 반올림합니다 (37.5 → 38천원)');
  assert.equal(check.detail, '수량 0.125 × 단가 300,000원 = 37,500원 → 내역서 38천원');
  assert.deepEqual(check.target, { tab: 'items', groupId: 'g1', rowId: 'r1', field: 'days' });
  Object.assign(rowOf(q, 'r4'), { qtyMilli: -2500, price: 3000 });
  assert.equal(one(run(q), 'row.amountRound').title,
    '2-2 구동부 재조립 — 수량×단가가 천원 단위로 떨어지지 않아 금액을 반올림합니다 (-7.5 → -8천원)');

  // no warning: whole thousands, a price that row.priceUnit reports, an amount that row.zero reports, the 원 sheet
  for (const [qtyMilli, price] of [[2500, 1150000], [250, 4000], [1000, 6400], [2000, 0], [null, 3000]]) {
    Object.assign(rowOf(q, 'r4'), { qtyMilli, price });
    none(run(q), 'row.amountRound');
  }
  Object.assign(rowOf(q, 'r4'), { qtyMilli: 1500, price: 1001000 });
  one(run(q), 'row.amountRound');
  Object.assign(rowOf(q, 'r4'), { qtyMilli: 1500, price: 1000500 });
  checks = run(q);
  one(checks, 'row.priceUnit');
  none(checks, 'row.amountRound');
  Object.assign(rowOf(q, 'r4'), { qtyMilli: 1, price: 300000 });
  checks = run(q);
  one(checks, 'row.zero');
  none(checks, 'row.amountRound');
  Object.assign(rowOf(q, 'r4'), { qtyMilli: 2500, price: 3000 });
  q.pricing.detailUnit = 1;
  none(run(q), 'row.amountRound');
  none(run(sampleQuote()), 'row.amountRound');
});

test('row.dupPrice: one warning per name + spec with different prices', () => {
  const q = sampleQuote();
  q.groups[1].rows.push(
    newItemRow({ id: 'r6', name: ' 구동부  재조립 ', spec: '3.7kW 모터', qtyMilli: 1000, unit: 'EA', price: 1200000 }),
    newItemRow({ id: 'r7', name: '구동부 재조립', spec: '3.7kW 모터', qtyMilli: 2000, unit: 'SET', price: 1150000 }),
    newItemRow({ id: 'r8', name: '구동부 재조립', spec: '5.5kW 모터', qtyMilli: 1000, unit: 'SET', price: 1700000 }),
  );
  const check = one(run(q), 'row.dupPrice');
  assert.equal(check.level, 'warn');
  assert.equal(check.title, '구동부 재조립 (3.7kW 모터) — 같은 품명·사양인데 단가가 다릅니다');
  assert.equal(check.detail,
    '2-2 구동부 재조립: 1,150,000원\n2-4 구동부  재조립: 1,200,000원\n2-5 구동부 재조립: 1,150,000원');
  assert.deepEqual(check.target, { tab: 'items', groupId: 'g2', rowId: 'r4', field: 'price' });
  rowOf(q, 'r6').price = 1150000;
  none(run(q), 'row.dupPrice');
});

test('pass.amounts is left out while any amount error is open', () => {
  const q = sampleQuote();
  rowOf(q, 'r3').qtyMilli = 0;
  none(run(q), 'pass.amounts');
  assert.equal(one(run(sampleQuote()), 'pass.amounts').title, '수량·단가 빈 칸 없음');
});

// ---------------------------------------------------------------------------------------------------------------------
// 합계

test('calc.overflow: figures too large to be exact; resolve fix', () => {
  const q = sampleQuote();
  rowOf(q, 'r4').price = 999_999_999_999_999;
  const check = one(run(q), 'calc.overflow');
  assert.equal(check.level, 'error');
  assert.equal(check.resolve, 'fix');
  assert.equal(one(run(acked(q, check, '사유')), 'calc.overflow').acked, false);
});

test('match.sheets: workbook formulas against the screen; pass lines only when checked and equal', () => {
  const q = sampleQuote();
  const bad = one(run(q, sampleSettings(), { specMismatches: 2 }), 'match.sheets');
  assert.equal(bad.level, 'error');
  assert.equal(bad.resolve, 'fix');
  assert.equal(bad.title, '엑셀 수식과 화면 금액이 다릅니다');
  assert.equal(bad.detail, '다른 곳 2곳');
  assert.deepEqual(bad.target, { tab: 'output' });
  const good = run(q, sampleSettings(), { specMismatches: 0 });
  none(good, 'match.sheets');
  assert.equal(one(good, 'pass.coverLines').title, '갑지 줄 = 내역서 소계 2/2');
  assert.equal(one(good, 'pass.screenTotal').title, '화면 합계 = 엑셀 합계');
  for (const ctx of [{}, { specMismatches: null }, undefined]) {
    const unknown = run(q, sampleSettings(), ctx);
    none(unknown, 'match.sheets');
    none(unknown, 'pass.coverLines');
    none(unknown, 'pass.screenTotal');
  }
});

test('total.roundedUp: rounding raises the total', () => {
  const check = one(run(sampleQuote()), 'total.roundedUp');
  assert.equal(check.level, 'warn');
  assert.equal(check.title, '반올림으로 합계가 453,000원 올라갑니다');
  assert.equal(check.detail, '소계 19,547,000원 → 合計 20,000,000원');
  for (const mode of ['floor', 'none']) {
    const q = sampleQuote();
    q.pricing.adjust.mode = mode;
    none(run(q), 'total.roundedUp');
  }
});

test('total.manualAbove: a total typed by hand above the sum', () => {
  const q = sampleQuote();
  q.pricing.adjust = { ...q.pricing.adjust, mode: 'manual', manualTotal: 20000000 };
  const checks = run(q);
  const check = one(checks, 'total.manualAbove');
  assert.equal(check.title, '직접 입력한 합계가 소계보다 453,000원 큽니다');
  assert.equal(check.resolve, 'ack');
  none(checks, 'total.roundedUp');
  q.pricing.adjust.manualTotal = 19000000;
  none(run(q), 'total.manualAbove');
});

test('total.manualEmpty: a total to be typed by hand without an amount; resolve fix, never acknowledged', () => {
  const q = sampleQuote();
  q.pricing.adjust = { ...q.pricing.adjust, mode: 'manual', manualTotal: null };
  const checks = run(q);
  const check = one(checks, 'total.manualEmpty');
  assert.equal(check.level, 'error');
  assert.equal(check.group, '합계');
  assert.equal(check.resolve, 'fix');
  assert.equal(check.target, null, 'the adjust editor, like the other total checks');
  assert.equal(check.title, '合計金額을 직접 입력하도록 되어 있는데 금액이 비어 있습니다');
  assert.equal(check.detail, '지금은 소계 19,547,000원이 그대로 合計金額으로 나갑니다. 금액을 넣거나 조정 방식을 바꾸세요');
  none(checks, 'total.manualAbove');
  const again = run(acked(q, check, '사유를 적어도'));
  assert.equal(one(again, 'total.manualEmpty').acked, false);
  assert.ok(canFinalize(again).blockers.some((blocker) => blocker.id === 'total.manualEmpty'));
  for (const manualTotal of [19000000, 0]) {
    q.pricing.adjust.manualTotal = manualTotal;
    none(run(q), 'total.manualEmpty');
  }
  for (const mode of ['round', 'floor', 'ceil', 'none']) {
    const other = sampleQuote();
    other.pricing.adjust = { ...other.pricing.adjust, mode, manualTotal: null };
    none(run(other), 'total.manualEmpty');
  }
});

test('total.manualEmpty: a quote copied as new keeps the manual mode but not the amount', () => {
  const q = sampleQuote();
  q.pricing.adjust = { ...q.pricing.adjust, mode: 'manual', manualTotal: 19000000 };
  none(run(q), 'total.manualEmpty');
  const copy = copyQuoteAsNew(q, { userName: '작성자', now: new Date(AT) });
  assert.equal(copy.pricing.adjust.mode, 'manual');
  assert.equal(copy.pricing.adjust.manualTotal, null);
  const check = one(run(copy), 'total.manualEmpty');
  assert.equal(check.detail, '지금은 소계 19,547,000원이 그대로 合計金額으로 나갑니다. 금액을 넣거나 조정 방식을 바꾸세요');
  assert.equal(canFinalize(run(copy)).ok, false);
});

// ---------------------------------------------------------------------------------------------------------------------
// 원가

test('cost.over: a row whose cost is above its amount; passes with a reason, also without settings', () => {
  const q = sampleQuote();
  rowOf(q, 'r4').cost = cost(1219000);
  const check = one(run(q), 'cost.over');
  assert.equal(check.level, 'error');
  assert.equal(check.group, '원가');
  assert.equal(check.resolve, 'reason');
  assert.equal(check.title, '2-2 구동부 재조립 — 원가율 106%');
  assert.equal(check.detail, '원가 3,657,000원이 견적 금액 3,450,000원보다 큽니다');
  assert.deepEqual(check.target, { tab: 'cost', groupId: 'g2', rowId: 'r4', field: 'cost' });
  assert.equal(one(run(acked(q, check, '후속 물량 수주 조건')), 'cost.over').acked, true);
  assert.equal(one(run(q, null), 'cost.over').title, '2-2 구동부 재조립 — 원가율 106%');
});

test('cost.over: the whole quote above 100 % is one more check', () => {
  const q = sampleQuote();
  for (const row of q.groups.flatMap((group) => group.rows)) row.cost = cost(row.price * 2);
  const checks = byId(run(q), 'cost.over');
  assert.equal(checks.length, 6);
  const overall = checks.find((check) => check.title.startsWith('전체'));
  assert.equal(overall.title, '전체 원가율 177.7%');
  assert.equal(overall.detail, '총원가(입력분) 35,540,000원이 合計金額 20,000,000원보다 큽니다');
  assert.deepEqual(overall.target, { tab: 'cost' });
});

test('cost.floor: at or above the floor; the acknowledgement dies when the ratio moves (96 % -> 97 %)', () => {
  const q = sampleQuote();
  rowOf(q, 'r5').cost = cost(748800);           // 2,995,200 / 3,120,000 = 96 %
  const check = one(run(q), 'cost.floor');
  assert.equal(check.level, 'warn');
  assert.equal(check.resolve, 'ack');
  assert.equal(check.title, '2-3 지지 프레임 보강 — 원가율 96%, 여유 없음');
  assert.equal(check.detail, '하한 기준(88%) 이상입니다');
  const ackedQuote = acked(q, check);
  assert.equal(one(run(ackedQuote), 'cost.floor').acked, true);
  assert.equal(one(run(ackedQuote), 'cost.floor').key, check.key, 'the same text keeps its key');
  rowOf(ackedQuote, 'r5').cost = cost(756600);  // 97 %
  const moved = one(run(ackedQuote), 'cost.floor');
  assert.equal(moved.title, '2-3 지지 프레임 보강 — 원가율 97%, 여유 없음');
  assert.notEqual(moved.key, check.key);
  assert.equal(moved.acked, false);
});

test('cost.floor: none without settings or without a floor', () => {
  const q = sampleQuote();
  rowOf(q, 'r5').cost = cost(748800);
  none(run(q, null), 'cost.floor');
  const settings = sampleSettings();
  settings.thresholds.floor = null;
  none(run(q, settings), 'cost.floor');
});

test('cost.missing: one summary check with the rows that have an amount but no cost', () => {
  const q = sampleQuote();
  let check = one(run(q), 'cost.missing');
  assert.equal(check.title, '원가 미입력 5건');
  assert.equal(check.detail, '1-1 기구 설계\n1-2 제어 설계\n2-1 분리·이동\n2-2 구동부 재조립\n2-3 지지 프레임 보강');
  assert.deepEqual(check.target, { tab: 'cost', groupId: 'g1', rowId: 'r1', field: 'cost' });
  rowOf(q, 'r1').cost = cost(250000);
  rowOf(q, 'r2').cost = cost(0);
  check = one(run(q), 'cost.missing');
  assert.equal(check.title, '원가 미입력 3건');
  for (const row of q.groups.flatMap((group) => group.rows)) row.cost = cost(1000);
  none(run(q), 'cost.missing');
});

// ---------------------------------------------------------------------------------------------------------------------
// 근거

test('basis.recheck: prices brought in and not re-checked, with their sources', () => {
  const q = sampleQuote();
  const source = { type: 'catalog', label: '단가표 2026-06-12', date: '2026-06-12' };
  Object.assign(rowOf(q, 'r4'), { recheck: true, source });
  Object.assign(rowOf(q, 'r5'), { recheck: true, source: null });
  const check = one(run(q), 'basis.recheck');
  assert.equal(check.level, 'warn');
  assert.equal(check.group, '근거');
  assert.equal(check.title, '옮겨 온 단가 2건을 아직 재확인하지 않았습니다');
  assert.equal(check.detail, '2-2 구동부 재조립(단가표 2026-06-12), 2-3 지지 프레임 보강');
  assert.deepEqual(check.target, { tab: 'items', groupId: 'g2', rowId: 'r4', field: 'price' });
  none(run(sampleQuote()), 'basis.recheck');
});

test('basis.soft: share of the direct cost priced on estimates or assumptions', () => {
  const check = one(run(sampleQuote()), 'basis.soft');
  assert.equal(check.title, '근거가 추정·가정인 품목이 직접비의 73%입니다');
  assert.equal(check.detail, '계약 전에 근거를 확인할 품목: 2-1, 2-2, 2-3');
  assert.equal(check.resolve, 'ack');
  const q = sampleQuote();
  for (const row of q.groups.flatMap((group) => group.rows)) row.basis = 'confirmed';
  none(run(q), 'basis.soft');
});

// ---------------------------------------------------------------------------------------------------------------------
// 문구

test('notes.mdPrice: an M/D price written in the notes that the rows do not have', () => {
  const q = sampleQuote();
  q.notes = ['▷ 인건비 단가는 350,000원/일입니다.', '▷ 부가가치세 별도'];
  const check = one(run(q), 'notes.mdPrice');
  assert.equal(check.title, '特記事項 1번째 줄의 M/D 단가 350,000원/일이 내역과 다릅니다');
  assert.equal(check.detail, '내역의 M/D 단가: 300,000원');
  assert.deepEqual(check.target, { tab: 'header', field: 'notes' });
  for (const line of ['▷ 단가 300,000원/일', '▷ 단가 300000 원 / 일']) {
    q.notes = [line, '▷ 부가가치세 별도'];
    none(run(q), 'notes.mdPrice');
  }
  const noMd = sampleQuote();
  noMd.groups.shift();
  noMd.notes = ['▷ 단가 300,000원/일', '▷ 부가가치세 별도'];
  assert.equal(one(run(noMd), 'notes.mdPrice').detail, '내역에 M/D 품목이 없습니다');
});

test('notes.mdMulti / notes.mdNone: the {M/D단가} placeholder cannot be filled', () => {
  const multi = sampleQuote();
  rowOf(multi, 'r2').price = 350000;
  const check = one(run(multi), 'notes.mdMulti');
  assert.equal(check.level, 'warn');
  assert.match(check.detail, /300,000, 350,000원/);
  none(run(multi), 'notes.mdNone');
  const noMd = sampleQuote();
  noMd.groups.shift();
  one(run(noMd), 'notes.mdNone');
  none(run(noMd), 'notes.mdMulti');
  none(run(sampleQuote()), 'notes.mdMulti');
  none(run(sampleQuote()), 'notes.mdNone');
});

test('notes.vat: a note with 부가가치세 (or VAT, 부가세) and 별도 on the same line', () => {
  const q = sampleQuote();
  q.notes = [q.notes[0]];
  const check = one(run(q), 'notes.vat');
  assert.equal(check.title, '特記事項에 "부가가치세 별도" 문구가 없습니다');
  none(run(q), 'pass.vat');
  for (const line of ['▷ vat 별도', '▷ 부가세 별도', '- 부가가치세는 별도입니다']) {
    q.notes = [line];
    none(run(q), 'notes.vat');
    one(run(q), 'pass.vat');
  }
  q.notes = ['▷ 부가가치세 포함', '▷ 운송비 별도'];
  one(run(q), 'notes.vat');
});

test('excel.formulaText: customer texts that start like a formula', () => {
  const q = sampleQuote();
  rowOf(q, 'r3').remark = '-별도 협의';
  groupOf(q, 'g2').spec = '=SUM(A1)';
  const checks = run(q);
  const check = one(checks, 'excel.formulaText');
  assert.equal(check.level, 'warn');
  assert.equal(check.title, '엑셀이 수식으로 읽을 수 있는 글자 2곳');
  assert.equal(check.detail, '글자로 저장합니다. 의도한 글인지 확인하세요\n2번 그룹 규격: =SUM(A1)\n2-1 비고: -별도 협의');
  assert.deepEqual(check.target, { tab: 'items', groupId: 'g2', field: 'spec' });
  none(checks, 'pass.formulaText');
  rowOf(q, 'r3').remark = '1-2 공정';
  groupOf(q, 'g2').spec = '';
  none(run(q), 'excel.formulaText');
});

// ---------------------------------------------------------------------------------------------------------------------
// 유출 방지

test('leak.term: one error per term, with every place, case-insensitive', () => {
  const q = sampleQuote();
  q.header.project = '컨베이어 이설 (마진 확인용)';
  rowOf(q, 'r3').remark = '협력테스트 시공';
  q.groups[1].rows.push(newNoteRow('마진 별도'));
  q.notes.push('▷ 마진은 별도 협의');
  const settings = sampleSettings();
  settings.partnerNames.push('Alpha테크');
  rowOf(q, 'r4').spec = '3.7kW 모터 (ALPHA테크 납품)';
  const checks = byId(run(q, settings), 'leak.term');
  assert.deepEqual(checks.map((check) => check.title), [
    '고객에게 나가는 글에 내부 용어 "마진"이 있습니다',
    '고객에게 나가는 글에 협력사명 "협력테스트"가 있습니다',
    '고객에게 나가는 글에 협력사명 "Alpha테크"가 있습니다',
  ]);
  assert.equal(checks[0].detail, '기본정보 공사명\n2번 그룹 1번째 설명 행\n特記事項 3번째 줄');
  assert.deepEqual(checks[0].target, { tab: 'header', field: 'project' });
  assert.equal(checks[1].detail, '2-1 비고');
  assert.equal(checks[2].detail, '2-2 사양');
  assert.equal(checks[0].resolve, 'reason');
  none(run(q, settings), 'pass.terms');
});

test('leak.term: terms are plain text, not patterns; texts the customer never sees are ignored', () => {
  const q = sampleQuote();
  rowOf(q, 'r3').remark = 'axb 가공';
  rowOf(q, 'r1').mdRateName = '원가 기준 단가';   // not printed
  const settings = sampleSettings();
  settings.internalTerms = ['(주)', 'a.b', '[x', '.*'];
  const checks = byId(run(q, settings), 'leak.term');
  assert.deepEqual(checks.map((check) => check.title), ['고객에게 나가는 글에 내부 용어 "(주)"이(가) 있습니다']);
  assert.equal(checks[0].detail, '기본정보 수신');
});

test('leak.term: the adjust label counts only when it is printed', () => {
  const q = sampleQuote();
  q.pricing.adjust = { mode: 'round', unit: 1000000, manualTotal: null, label: '마진 조정' };
  none(run(q), 'leak.term');
  q.pricing.adjust = { mode: 'manual', unit: 1000000, manualTotal: 19500000, label: '마진 조정' };
  assert.equal(one(run(q), 'leak.term').detail, '조정 줄 이름');
  q.pricing.adjust.manualTotal = null;     // the total follows the sum: no adjust row is printed
  none(run(q), 'leak.term');
});

test('leak.noPartners: an empty partner list', () => {
  const settings = sampleSettings();
  settings.partnerNames = [];
  const check = one(run(sampleQuote(), settings), 'leak.noPartners');
  assert.equal(check.level, 'warn');
  assert.equal(check.title, '협력사명 목록이 비어 있습니다');
  none(run(sampleQuote()), 'leak.noPartners');
});

// ---------------------------------------------------------------------------------------------------------------------
// 출력, 직접 확인, 개정

test('output.sealMissing: a final quote on the approver\'s PC without a seal', () => {
  const final = finalize(sampleQuote(), null, { by: '확정자', at: AT });
  const missing = one(run(final, sampleSettings(), { hasSeal: false, approverHere: true }), 'output.sealMissing');
  assert.equal(missing.title, '확정본인데 이 PC에 직인이 없습니다');
  assert.equal(missing.level, 'warn');
  assert.equal(missing.resolve, 'ack');
  assert.deepEqual(missing.target, { tab: 'output' });
  none(run(final, sampleSettings(), { hasSeal: true, approverHere: true }), 'output.sealMissing');
  none(run(sampleQuote(), sampleSettings(), { hasSeal: false, approverHere: true }), 'output.sealMissing');
  // anywhere else the documents are drafts without a seal, whatever this PC keeps
  none(run(final, sampleSettings(), { hasSeal: false, approverHere: false }), 'output.sealMissing');
  none(run(final, sampleSettings(), { hasSeal: false }), 'output.sealMissing');
});

test('output.sealDraft is gone: a draft never takes the seal', () => {
  const final = finalize(sampleQuote(), null, { by: '확정자', at: AT });
  for (const ctx of [{ includeSeal: true }, { includeSeal: true, hasSeal: true, approverHere: true }]) {
    none(run(sampleQuote(), sampleSettings(), ctx), 'output.sealDraft');
    none(run(final, sampleSettings(), ctx), 'output.sealDraft');
  }
});

test('output.coverScale: below 70 % warns, otherwise the pass line 갑지 1쪽', () => {
  const q = sampleQuote();
  assert.equal(one(run(q, sampleSettings(), { coverScale: 0.65 }), 'output.coverScale').title,
    '갑지가 65%로 축소 인쇄됩니다. 글자가 작아집니다.');
  assert.equal(one(run(q, sampleSettings(), { coverScale: 0.695 }), 'output.coverScale').title,
    '갑지가 69%로 축소 인쇄됩니다. 글자가 작아집니다.');
  const fine = run(q, sampleSettings(), { coverScale: 0.7 });
  none(fine, 'output.coverScale');
  assert.equal(one(fine, 'pass.coverPage').title, '갑지 1쪽');
  none(run(q), 'pass.coverPage');
});

test('manual.drawingQty / manual.printCheck: ticked through quote.manualChecks', () => {
  const q = sampleQuote();
  let checks = run(q);
  const drawing = one(checks, 'manual.drawingQty');
  assert.equal(drawing.title, '물량을 도면과 대조했습니까?');
  assert.equal(one(checks, 'manual.printCheck').title, '인쇄 화면(PDF)에서 잘림·쪽 나눔을 확인했습니까?');
  assert.equal(drawing.resolve, 'manual');
  assert.equal(drawing.group, '직접 확인');
  assert.equal(drawing.acked, false);
  checks = run(acked(q, drawing, '이유'));
  assert.equal(one(checks, 'manual.drawingQty').acked, false, 'an ack record does not tick a manual check');
  q.manualChecks.drawingQty = { by: '작성자', at: AT };
  checks = run(q);
  assert.equal(one(checks, 'manual.drawingQty').acked, true);
  assert.equal(one(checks, 'manual.printCheck').acked, false);
});

test('rev.diff: changes since the previous submission, also once the revision is final', () => {
  const r0 = finalize(sampleQuote(), null, { by: '확정자', at: AT });
  none(run(r0), 'rev.diff');
  const r1 = startRevision(r0, { by: '확정자', at: AT });
  let check = one(run(r1), 'rev.diff');
  assert.equal(check.level, 'info');
  assert.equal(check.group, '개정');
  assert.equal(check.resolve, null);
  assert.equal(check.title, '직전 제출본(R0) 대비 변경 없음');
  rowOf(r1, 'r4').price = 1550000;
  check = one(run(r1), 'rev.diff');
  assert.equal(check.title, '직전 제출본(R0) 대비 1곳 변경, 합계 +1,000,000원');
  assert.equal(check.detail, '제작 › 구동부 재조립: 단가 1,150,000 → 단가 1,550,000');
  const final1 = finalize(r1, null, { by: '확정자', at: AT, reason: '구동부 사양 변경' });
  assert.equal(one(run(final1, sampleSettings(), { hasSeal: true }), 'rev.diff').title,
    '직전 제출본(R0) 대비 1곳 변경, 합계 +1,000,000원');
});

// ---------------------------------------------------------------------------------------------------------------------
// settings, context, finalizing

test('settings null: no floor, term or partner checks, one info line; cost.over still at 100 %', () => {
  const q = sampleQuote();
  q.header.project = '컨베이어 이설 마진';
  rowOf(q, 'r5').cost = cost(748800);
  rowOf(q, 'r4').cost = cost(1219000);
  const checks = run(q, null);
  const info = one(checks, 'info.noSettings');
  assert.equal(info.level, 'info');
  assert.equal(info.title, '작업 폴더 없이 열어 원가율 기준·내부 용어 점검은 빠졌습니다');
  none(checks, 'cost.floor');
  none(checks, 'leak.term');
  none(checks, 'leak.noPartners');
  none(checks, 'pass.terms');
  one(checks, 'cost.over');
  none(run(q), 'info.noSettings');
});

test('ctx defaults and a totals object that does not fit the quote', () => {
  const q = sampleQuote();
  const t = computeTotals(q);
  const base = runChecks(q, t, sampleSettings());
  assert.deepEqual(runChecks(q, t, sampleSettings(), {}), base);
  assert.deepEqual(runChecks(q, t, sampleSettings(), { specMismatches: null, coverScale: null, hasSeal: false,
    includeSeal: false }), base);
  assert.deepEqual(runChecks(q, null, sampleSettings()), base);
  const bigger = sampleQuote();
  bigger.groups.push({ ...newGroup('시험 그룹 A'), rows: [newItemRow({ name: '시험 품목 A', qtyMilli: 1000, unit: 'EA',
    price: 500000 })] });
  assert.deepEqual(runChecks(bigger, t, sampleSettings()), runChecks(bigger, computeTotals(bigger), sampleSettings()));
});

test('canFinalize: ok once every error has a reason, every warning an acknowledgement and both ticks', () => {
  let q = sampleQuote();
  q.header.attention = '';
  rowOf(q, 'r5').cost = cost(748800);
  let checks = run(q);
  assert.equal(canFinalize(checks).ok, false);
  for (const check of checks) {
    if (check.resolve === 'ack') q = acked(q, check);
    if (check.resolve === 'reason') q = acked(q, check, '협의 완료');
  }
  q.manualChecks = { drawingQty: { by: '작성자', at: AT }, printCheck: { by: '작성자', at: AT } };
  checks = run(q);
  assert.deepEqual(canFinalize(checks), { ok: true, blockers: [] });
  assert.deepEqual(canFinalize([]), { ok: true, blockers: [] });
  assert.deepEqual(canFinalize(null), { ok: true, blockers: [] });
});

// ---------------------------------------------------------------------------------------------------------------------
// hostile and large input

test('runChecks does not change the quote, the totals or the settings', () => {
  const q = sampleQuote();
  q.header.customer = '';
  rowOf(q, 'r4').cost = cost(1219000);
  const t = computeTotals(q);
  const s = sampleSettings();
  const before = JSON.stringify([q, t, s]);
  runChecks(q, t, s, { specMismatches: 1, coverScale: 0.4, includeSeal: true });
  assert.equal(JSON.stringify([q, t, s]), before);
});

test('a quote with 0 groups and empty texts does not throw', () => {
  const q = sampleQuote();
  q.groups = [];
  q.notes = [];
  for (const field of Object.keys(q.header)) q.header[field] = '';
  const checks = run(q, sampleSettings(), { specMismatches: 0, coverScale: 1, hasSeal: true, includeSeal: true });
  assert.ok(byId(checks, 'quote.empty').length === 1);
  assert.equal(byId(checks, 'pass.coverLines').length, 0);
  one(checks, 'pass.screenTotal');
  one(checks, 'notes.vat');
});

test('a 300-row quote is checked quickly (< 300 ms)', () => {
  const q = sampleQuote();
  q.groups = [];
  for (let g = 0; g < 30; g += 1) {
    const rows = [];
    for (let r = 0; r < 10; r += 1) {
      const n = g * 10 + r;
      const row = n % 7 === 0
        ? newMdRow({ init: { name: `시험 작업 ${n}`, people: 2, daysMilli: 1500, price: 300000 } })
        : newItemRow({ name: `시험 품목 ${n}`, spec: `가상 부품 ${n % 13}`, qtyMilli: 1000 + n, unit: 'EA',
          price: 10000 + (n % 11) * 1500, remark: n % 17 === 0 ? '-비고' : '' });
      if (n % 3 === 0) row.cost = cost(9000);
      if (n % 5 === 0) Object.assign(row, { recheck: true, source: { type: 'catalog', label: `단가표 ${n}`, date: '' } });
      rows.push(row);
    }
    q.groups.push({ ...newGroup(`시험 그룹 ${g}`), rows });
  }
  const t = computeTotals(q);
  runChecks(q, t, sampleSettings());
  const start = performance.now();
  const checks = runChecks(q, t, sampleSettings(), { specMismatches: 0, coverScale: 0.8 });
  const ms = performance.now() - start;
  assert.ok(ms < 300, `${ms.toFixed(1)} ms`);
  assert.ok(checks.length > 50);
  const missing = one(checks, 'cost.missing');
  assert.equal(missing.detail.split('\n').length, 21, 'the list is cut after 20 rows');
  assert.match(missing.detail, /\n외 \d+건$/);
});
