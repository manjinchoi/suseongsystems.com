// Finalizing and revising (core/revision.js). Everything here is invented sample data.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  finalize, startRevision, lastFinal, previousFinal, diffSnapshot, revisionLines,
} from '../../../quote/js/core/revision.js';
import { computeTotals } from '../../../quote/js/core/calc.js';
import { applyEdit } from '../../../quote/js/core/edit.js';
import { canEdit, newGroup, newItemRow, normaliseQuote } from '../../../quote/js/core/model.js';
import { todayLocalISO } from '../../../quote/js/core/num.js';
import { sampleQuote } from './helpers.js';

const AT = '2026-12-10T03:00:00.000Z';
const final0 = () => finalize(sampleQuote(), null, { by: '확정자', at: AT, reason: '' });
const rowOf = (quote, id) => quote.groups.flatMap((group) => group.rows).find((row) => row.id === id);

/** A quote at R1 whose content can be changed freely (deep copy of the R0 content). */
function draft1() {
  const r1 = startRevision(final0(), { by: '확정자', at: AT });
  return { ...r1, header: { ...r1.header }, pricing: structuredClone(r1.pricing), groups: structuredClone(r1.groups),
    notes: [...r1.notes] };
}
const diffOf = (quote) => diffSnapshot(lastFinal(quote).snapshot, quote);

// ---------------------------------------------------------------------------------------------------------------------
// finalize

test('finalize: a new final quote with the R0 record; the input is untouched', () => {
  const q = sampleQuote();
  const before = structuredClone(q);
  const totals = computeTotals(q);
  const f = finalize(q, totals, { by: '확정자', at: AT, reason: '최초 제출' });
  assert.deepEqual(q, before);
  assert.notEqual(f, q);
  assert.equal(f.meta.status, 'final');
  assert.equal(f.meta.rev, 0);
  assert.equal(canEdit(f), false);
  assert.equal(f.revisions.length, 1);
  assert.deepEqual(f.revisions[0], {
    rev: 0,
    finalizedAt: AT,
    finalizedBy: '확정자',
    reason: '최초 제출',
    total: 20000000,
    snapshot: { header: before.header, pricing: before.pricing, groups: before.groups, notes: before.notes },
  });
});

test('finalize: the snapshot is a deep copy that later edits never reach', () => {
  const f = final0();
  const snapshot = structuredClone(f.revisions[0].snapshot);
  f.groups[1].rows[1].price = 1;
  f.header.project = '바뀐 공사명';
  f.notes.push('추가 줄');
  f.pricing.adjust.mode = 'none';
  assert.deepEqual(f.revisions[0].snapshot, snapshot);
  let r1 = startRevision(final0(), { by: '확정자', at: AT });
  r1 = applyEdit(r1, { type: 'setRow', rowId: 'r4', patch: { price: 1200000 } });
  r1 = applyEdit(r1, { type: 'setHeader', field: 'customer', value: '샘플모터스(주)' });
  r1 = applyEdit(r1, { type: 'removeGroup', groupId: 'g1' });
  assert.equal(rowOf(r1.revisions[0].snapshot, 'r4').price, 1150000);
  assert.equal(r1.revisions[0].snapshot.header.customer, '테스트산업(주)');
  assert.equal(r1.revisions[0].snapshot.groups.length, 2);
});

test('finalize: from draft or review only; totals are computed when missing; the file reads back', () => {
  const review = sampleQuote();
  review.meta.status = 'review';
  const f = finalize(review, null, { by: '확정자', at: AT });
  assert.equal(f.revisions[0].total, 20000000);
  assert.equal(f.revisions[0].reason, '');
  assert.throws(() => finalize(f, null, { by: '확정자', at: AT }), { message: 'not-editable' });
  const imported = sampleQuote();
  imported.meta.status = 'imported';
  assert.throws(() => finalize(imported, null, {}), { message: 'not-editable' });
  const read = normaliseQuote(JSON.parse(JSON.stringify(f)));
  assert.equal(read.ok, true);
  assert.deepEqual(read.quote.revisions, f.revisions);
  assert.equal(read.quote.meta.status, 'final');
  assert.match(finalize(sampleQuote(), null).revisions[0].finalizedAt, /^\d{4}-\d{2}-\d{2}T/);
});

// ---------------------------------------------------------------------------------------------------------------------
// startRevision, lastFinal, previousFinal

test('startRevision: draft R1, same content, acknowledgements and ticks cleared', () => {
  const f = final0();
  f.acks = { 'total.roundedUp:00000000': { by: '확정자', at: AT, reason: '' } };
  f.manualChecks = { drawingQty: { by: '작성자', at: AT }, printCheck: { by: '작성자', at: AT }, later: { by: 'x', at: AT } };
  const r1 = startRevision(f, { by: '확정자', at: AT });
  assert.equal(r1.meta.status, 'draft');
  assert.equal(r1.meta.rev, 1);
  assert.deepEqual(r1.acks, {});
  assert.deepEqual(r1.manualChecks, { drawingQty: null, printCheck: null, later: null });
  assert.deepEqual(r1.groups, f.groups);
  assert.deepEqual(r1.header, f.header);
  assert.deepEqual(r1.revisions, f.revisions);
  assert.equal(canEdit(r1), true);
  assert.equal(f.meta.status, 'final', 'the input is untouched');
  assert.throws(() => startRevision(sampleQuote(), {}), { message: 'not-final' });
  assert.throws(() => startRevision(r1, {}), { message: 'not-final' });
});

test('lastFinal and previousFinal', () => {
  assert.equal(lastFinal(sampleQuote()), null);
  assert.equal(previousFinal(sampleQuote()), null);
  const f0 = final0();
  assert.equal(lastFinal(f0), f0.revisions[0]);
  assert.equal(previousFinal(f0), null, 'R0 has no earlier submission');
  const r1 = startRevision(f0, {});
  assert.equal(previousFinal(r1), r1.revisions[0]);
  const f1 = finalize(r1, null, { by: '확정자', at: AT, reason: '변경' });
  assert.equal(lastFinal(f1).rev, 1);
  assert.equal(previousFinal(f1).rev, 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// diffSnapshot

test('diffSnapshot: nothing changed', () => {
  assert.deepEqual(diffOf(draft1()), { changes: [], totalBefore: 20000000, totalAfter: 20000000, deltaWon: 0 });
});

test('diffSnapshot: a changed price, with the row delta and the totals of both sides', () => {
  const q = draft1();
  rowOf(q, 'r4').price = 1200000;
  assert.deepEqual(diffOf(q), {
    changes: [{ kind: 'row-changed', label: '제작 › 구동부 재조립', before: '단가 1,150,000', after: '단가 1,200,000',
      deltaWon: 150000 }],
    totalBefore: 20000000,
    totalAfter: 20000000,     // 19,712,000 rounds to the same million
    deltaWon: 0,
  });
  rowOf(q, 'r4').price = 1550000;
  const diff = diffOf(q);
  assert.equal(diff.changes[0].deltaWon, 1200000);
  assert.equal(diff.totalAfter, 21000000);
  assert.equal(diff.deltaWon, 1000000);
});

test('diffSnapshot: several fields of one row, an M/D row, a moved row', () => {
  const q = draft1();
  Object.assign(rowOf(q, 'r5'), { qtyMilli: 5000, remark: '추가 보강' });
  rowOf(q, 'r1').people = 3;
  const moved = q.groups[1].rows.shift();      // r3 moves to group 1
  q.groups[0].rows.push(moved);
  const { changes } = diffOf(q);
  assert.deepEqual(changes, [
    { kind: 'row-changed', label: '설계 › 기구 설계', before: '인원 2', after: '인원 3', deltaWon: 1500000 },
    { kind: 'row-changed', label: '설계 › 분리·이동', before: '그룹 제작', after: '그룹 설계', deltaWon: 0 },
    { kind: 'row-changed', label: '제작 › 지지 프레임 보강', before: '수량 4, 비고 (없음)', after: '수량 5, 비고 추가 보강',
      deltaWon: 780000 },
  ]);
});

test('diffSnapshot: an added row, a removed row, an added group, a removed group', () => {
  const q = draft1();
  q.groups[1].rows.push(newItemRow({ id: 'r6', name: '시험 품목 A', qtyMilli: 2000, unit: 'EA', price: 500000 }));
  q.groups[1].rows = q.groups[1].rows.filter((row) => row.id !== 'r3');
  const removed = q.groups.shift();             // 설계 with its two M/D rows
  q.groups.push({ ...newGroup('시운전'), id: 'g3', rows: [
    newItemRow({ id: 'r7', name: '가상 부품 B', qtyMilli: 1000, unit: '식', price: 900000 }),
  ] });
  const diff = diffOf(q);
  assert.equal(removed.id, 'g1');
  assert.deepEqual(diff.changes, [
    { kind: 'row-added', label: '제작 › 시험 품목 A', before: '', after: '수량 2 EA · 단가 500,000', deltaWon: 1000000 },
    { kind: 'row-removed', label: '제작 › 분리·이동', before: '수량 1 식 · 단가 6,400,000', after: '', deltaWon: -6400000 },
    { kind: 'group-added', label: '시운전', before: '', after: '품목 1건 · 900,000원', deltaWon: 900000 },
    { kind: 'group-removed', label: '설계', before: '품목 2건 · 4,800,000원', after: '', deltaWon: -4800000 },
  ]);
  const directBefore = computeTotals(lastFinal(q).snapshot).directWon;
  const directAfter = computeTotals(q).directWon;
  assert.equal(diff.changes.reduce((sum, change) => sum + change.deltaWon, 0), directAfter - directBefore);
});

test('diffSnapshot: header, group texts, pricing and notes', () => {
  const q = draft1();
  q.header.project = '조립라인 컨베이어 이설 공사 (2차)';
  q.header.attention = '';
  q.groups[1].name = '제작·설치';
  q.groups[0].spec = '';
  q.pricing.mgmtRate = 2.5;
  q.pricing.adjust = { ...q.pricing.adjust, mode: 'floor', unit: 100000 };
  q.notes[1] = '▷ 부가가치세 별도 (현금 결제)';
  q.notes.push('▷ 시운전 1회 포함');
  assert.deepEqual(diffOf(q).changes, [
    { kind: 'header', label: '참고', before: '홍길동 책임 (생산기술팀)', after: '(없음)', deltaWon: 0 },
    { kind: 'header', label: '공사명', before: '조립라인 컨베이어 이설 공사', after: '조립라인 컨베이어 이설 공사 (2차)',
      deltaWon: 0 },
    { kind: 'pricing', label: '관리비 요율', before: '3%', after: '2.5%', deltaWon: 0 },
    { kind: 'pricing', label: '합계 조정', before: '백만원 반올림', after: '십만원 절사', deltaWon: 0 },
    { kind: 'group-changed', label: '설계', before: '규격 M/D 기준', after: '규격 (없음)', deltaWon: 0 },
    { kind: 'group-renamed', label: '제작·설치', before: '제작', after: '제작·설치', deltaWon: 0 },
    { kind: 'notes', label: '特記事項 2번째 줄', before: '▷ 부가가치세 별도', after: '▷ 부가가치세 별도 (현금 결제)', deltaWon: 0 },
    { kind: 'notes', label: '特記事項 3번째 줄', before: '', after: '▷ 시운전 1회 포함', deltaWon: 0 },
  ]);
});

test('diffSnapshot: 안전관리비 switched on, changed and off; a snapshot from before the field counts as off', () => {
  const q = draft1();
  q.pricing.safetyRate = 3;
  assert.deepEqual(diffOf(q).changes, [
    { kind: 'pricing', label: '안전관리비 요율', before: '(없음)', after: '3%', deltaWon: 0 },
  ]);
  const old = structuredClone(lastFinal(q).snapshot);
  delete old.pricing.safetyRate;
  assert.deepEqual(diffSnapshot(old, { ...q, pricing: { ...q.pricing, safetyRate: null } }).changes, []);
  assert.deepEqual(diffSnapshot({ ...old, pricing: { ...old.pricing, safetyRate: 3 } }, { ...q, pricing: {
    ...q.pricing, safetyRate: 2.5 } }).changes, [
    { kind: 'pricing', label: '안전관리비 요율', before: '3%', after: '2.5%', deltaWon: 0 },
  ]);
});

test('diffSnapshot: a manual total and its label; arguments are not changed; a snapshot is required', () => {
  const q = draft1();
  q.pricing.adjust = { ...q.pricing.adjust, mode: 'manual', manualTotal: 19500000, label: '특별 할인' };
  const snapshot = structuredClone(lastFinal(q).snapshot);
  const quote = structuredClone(q);
  const diff = diffOf(q);
  assert.deepEqual(diff.changes, [
    { kind: 'pricing', label: '합계 조정', before: '백만원 반올림', after: '직접 입력 19,500,000원', deltaWon: 0 },
    { kind: 'pricing', label: '조정 줄 이름', before: '조정', after: '특별 할인', deltaWon: 0 },
  ]);
  assert.equal(diff.deltaWon, -500000);
  assert.deepEqual(lastFinal(q).snapshot, snapshot);
  assert.deepEqual(q, quote);
  assert.throws(() => diffSnapshot(null, q), TypeError);
});

// ---------------------------------------------------------------------------------------------------------------------
// revisionLines

/** Finalizes the quote again with the given total change at the given time. */
function revise(quote, { price, at, reason }) {
  const r = startRevision(quote, {});
  const next = { ...r, groups: structuredClone(r.groups) };
  rowOf(next, 'r4').price = price;
  return finalize(next, null, { by: '확정자', at, reason });
}

test('revisionLines: one line per revision from R1 on, with the change against the one before', () => {
  const f0 = final0();
  assert.deepEqual(revisionLines(f0), []);
  assert.deepEqual(revisionLines(sampleQuote()), []);
  const f1 = revise(f0, { price: 1550000, at: '2026-12-10T03:00:00.000Z', reason: '구동부 사양 변경' });
  const f2 = revise(f1, { price: 1550500, at: '2026-12-12T02:00:00.000Z', reason: '' });
  const f3 = revise(f2, { price: 1150000, at: '2026-12-15', reason: '  사양 원복 ' });
  assert.deepEqual(revisionLines(f3), [
    'R1 · 2026-12-10 · 구동부 사양 변경 · 증감 +1,000,000원',
    'R2 · 2026-12-12 · 사유 미기재 · 증감 없음',
    'R3 · 2026-12-15 · 사양 원복 · 증감 -1,000,000원',
  ]);
  const odd = structuredClone(f3);
  odd.revisions[2].total = null;         // revisions = [R0, R1, R2, R3]
  odd.revisions[3].finalizedAt = '';
  assert.deepEqual(revisionLines(odd), [
    'R1 · 2026-12-10 · 구동부 사양 변경 · 증감 +1,000,000원',
    'R2 · 2026-12-12 · 사유 미기재 · 증감 미상',
    'R3 · 사양 원복 · 증감 미상',
  ]);
});

test('revisionLines: the date is the calendar date on this computer (08:30 in Seoul is still that day)', () => {
  const saved = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Seoul';
    const f1 = revise(final0(), { price: 1550000, at: '2026-12-09T23:30:00.000Z', reason: '변경' });
    assert.equal(todayLocalISO(new Date('2026-12-09T23:30:00.000Z')), '2026-12-10');
    assert.deepEqual(revisionLines(f1), ['R1 · 2026-12-10 · 변경 · 증감 +1,000,000원']);
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});
