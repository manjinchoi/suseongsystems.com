// core/edit.js: every action, the rules the signatures do not fix, and the guarantees the screens rely on
// (pure, identity of untouched parts, read-only quotes, ids that do not exist, values of the wrong kind).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyEdit, EDIT_ACTIONS } from '../../../quote/js/core/edit.js';
import { normaliseQuote, newItemRow, newMdRow, newNoteRow, newGroup } from '../../../quote/js/core/model.js';
import { rowSpecText } from '../../../quote/js/core/calc.js';
import { sampleQuote, sampleSettings } from './helpers.js';

const MD_RATE = sampleSettings().mdRates[0]; // { name: '기본', price: 300000 }

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

/** The quote after the actions, each applied to a frozen copy of the previous result. */
function run(quote, ...actions) {
  return actions.reduce((q, action) => applyEdit(deepFreeze(q), action), quote);
}

/** What a reload would give: the quote through JSON and normaliseQuote. */
function reloaded(quote) {
  const r = normaliseQuote(JSON.parse(JSON.stringify(quote)));
  assert.equal(r.ok, true, r.error);
  return r.quote;
}

const rowOf = (quote, id) => quote.groups.flatMap((g) => g.rows).find((row) => row.id === id);
const rowIds = (quote) => quote.groups.map((g) => g.rows.map((row) => row.id));
const withStatus = (status) => {
  const q = sampleQuote();
  q.meta.status = status;
  return q;
};

/** One valid action of every type, for the sample quote. */
function oneOfEach() {
  return [
    { type: 'setHeader', field: 'customer', value: '샘플모터스(주)' },
    { type: 'setPricing', patch: { mgmtRate: 4 } },
    { type: 'setNotes', notes: ['▷ 부가가치세 별도'] },
    { type: 'addGroup' },
    { type: 'removeGroup', groupId: 'g1' },
    { type: 'moveGroup', groupId: 'g2', dir: -1 },
    { type: 'setGroup', groupId: 'g1', patch: { name: '설계 변경' } },
    { type: 'setLump', groupId: 'g2', lump: true, amount: 12970000 },
    { type: 'addRow', groupId: 'g2', row: newItemRow({ name: '새 품목' }) },
    { type: 'insertRows', groupId: 'g2', afterId: 'r3', rows: [newItemRow({ name: '붙여넣은 품목' })] },
    { type: 'removeRows', rowIds: ['r4'] },
    { type: 'duplicateRow', rowId: 'r3' },
    { type: 'moveRow', rowId: 'r4', dir: 1 },
    { type: 'setRow', rowId: 'r5', patch: { price: 790000 } },
    { type: 'convertRow', rowId: 'r1', kind: 'item' },
    { type: 'setRisks', risks: [{ id: 'k1', text: '야간 작업 가능성', kind: 'ours', amount: 500000 }] },
    { type: 'setAck', key: 'price-zero|r5|x', ack: { by: '작성자', at: '2026-12-03T01:00:00.000Z', reason: '' } },
    { type: 'setManualCheck', name: 'printCheck', value: { by: '작성자', at: '2026-12-03T01:00:00.000Z' } },
    { type: 'setStatus', status: 'review' },
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// the frame

test('every action type is known, and each one is pure and gives a quote that reloads unchanged', () => {
  const actions = oneOfEach();
  assert.deepEqual([...new Set(actions.map((a) => a.type))].sort(), [...EDIT_ACTIONS].sort());
  for (const action of actions) {
    const before = deepFreeze(sampleQuote());
    const after = applyEdit(before, action);
    assert.notEqual(after, before, action.type);
    assert.deepEqual(before, sampleQuote(), `${action.type} left its input alone`);
    assert.deepEqual(reloaded(after), after, `${action.type} gives a quote normaliseQuote accepts as it is`);
  }
});

test('unknown actions throw "unknown action"', () => {
  for (const action of [undefined, null, 'setHeader', {}, { type: 'nope' }, { type: 'toString' }, { type: '__proto__' },
    { type: 'constructor' }, { type: 'hasOwnProperty' }, { type: 3 }, ['setHeader']]) {
    assert.throws(() => applyEdit(sampleQuote(), action), { message: 'unknown action' }, JSON.stringify(action));
  }
});

test('a final or imported quote refuses every action except setStatus with "read-only"', () => {
  assert.throws(() => applyEdit({ ...sampleQuote(), meta: { ...sampleQuote().meta, status: 'final' } },
    { type: 'setHeader', field: 'customer', value: 'x' }), /read-only/);
  for (const status of ['final', 'imported']) {
    for (const action of oneOfEach()) {
      assert.throws(() => applyEdit(deepFreeze(withStatus(status)), action), { message: 'read-only' }, `${status} ${action.type}`);
    }
  }
  for (const status of ['draft', 'review']) {
    for (const action of oneOfEach()) assert.doesNotThrow(() => applyEdit(withStatus(status), action), `${status} ${action.type}`);
  }
});

test('ids that do not exist change nothing and give back the same quote', () => {
  const q = deepFreeze(sampleQuote());
  for (const action of [
    { type: 'addGroup', afterId: 'nope' },
    { type: 'removeGroup', groupId: 'nope' },
    { type: 'moveGroup', groupId: 'nope', dir: 1 },
    { type: 'setGroup', groupId: 'nope', patch: { name: 'x' } },
    { type: 'setLump', groupId: 'nope', lump: true, amount: 1 },
    { type: 'addRow', groupId: 'nope', row: newItemRow() },
    { type: 'addRow', groupId: 'g2', afterId: 'r1', row: newItemRow() },     // r1 is not in g2
    { type: 'insertRows', groupId: 'nope', rows: [newItemRow()] },
    { type: 'insertRows', groupId: 'g1', afterId: 'nope', rows: [newItemRow()] },
    { type: 'removeRows', rowIds: ['nope'] },
    { type: 'removeRows', rowIds: [] },
    { type: 'duplicateRow', rowId: 'nope' },
    { type: 'moveRow', rowId: 'nope', dir: -1 },
    { type: 'setRow', rowId: 'nope', patch: { name: 'x' } },
    { type: 'convertRow', rowId: 'nope', kind: 'md' },
  ]) {
    assert.equal(applyEdit(q, action), q, JSON.stringify(action));
  }
});

test('what an action does not touch keeps its identity', () => {
  const q = deepFreeze(sampleQuote());
  const r = applyEdit(q, { type: 'setRow', rowId: 'r4', patch: { price: 1200000 } });
  assert.equal(r.groups[0], q.groups[0]);
  assert.equal(r.groups[1].rows[0], q.groups[1].rows[0]);
  assert.equal(r.groups[1].rows[2], q.groups[1].rows[2]);
  assert.notEqual(r.groups[1].rows[1], q.groups[1].rows[1]);
  assert.equal(r.header, q.header);
  assert.equal(r.pricing, q.pricing);
  const h = applyEdit(q, { type: 'setHeader', field: 'project', value: '시험 공사' });
  assert.equal(h.groups, q.groups);
  assert.equal(h.pricing, q.pricing);
});

test('an action that changes nothing gives back the same quote', () => {
  const q = deepFreeze(sampleQuote());
  for (const action of [
    { type: 'setHeader', field: 'customer', value: '테스트산업(주)' },
    { type: 'setPricing', patch: { mgmtRate: 3, adjust: { mode: 'round' } } },
    { type: 'setPricing', patch: {} },
    { type: 'setNotes', notes: [...q.notes] },
    { type: 'setGroup', groupId: 'g1', patch: { name: '설계' } },
    { type: 'setLump', groupId: 'g1', lump: false },
    { type: 'insertRows', groupId: 'g1', rows: [] },
    { type: 'setRow', rowId: 'r3', patch: { price: 6400000, name: '분리·이동' } },
    { type: 'moveGroup', groupId: 'g1', dir: -1 },
    { type: 'moveGroup', groupId: 'g2', dir: 1 },
    { type: 'moveRow', rowId: 'r1', dir: -1 },          // first row of the first group
    { type: 'moveRow', rowId: 'r5', dir: 1 },           // last row of the last group
    { type: 'convertRow', rowId: 'r1', kind: 'md' },
    { type: 'setRisks', risks: [] },
    { type: 'setAck', key: 'k', ack: null },
    { type: 'setManualCheck', name: 'drawingQty', value: null },
    { type: 'setStatus', status: 'draft' },
  ]) {
    assert.equal(applyEdit(q, action), q, JSON.stringify(action));
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// header, pricing, notes

test('setHeader sets one field of the header and checks it', () => {
  const r = run(sampleQuote(), { type: 'setHeader', field: 'attention', value: '김가상 과장' },
    { type: 'setHeader', field: 'date', value: '2027-01-15' }, { type: 'setHeader', field: 'delivery', value: '' });
  assert.equal(r.header.attention, '김가상 과장');
  assert.equal(r.header.date, '2027-01-15');
  assert.equal(r.header.delivery, '');
  assert.equal(run(sampleQuote(), { type: 'setHeader', field: 'date', value: '' }).header.date, '');
  for (const [field, value] of [['nope', 'x'], ['__proto__', 'x'], ['customer', 3], ['customer', null], ['date', '2027-02-30'],
    ['date', '27-01-15'], ['date', '2027/01/15']]) {
    assert.throws(() => applyEdit(sampleQuote(), { type: 'setHeader', field, value }), TypeError, `${field} ${value}`);
  }
});

test('setPricing merges the patch, adjust one level deep, and checks every value', () => {
  const r = run(sampleQuote(), { type: 'setPricing', patch: { mgmtRate: 2.5, profitRate: 0, detailUnit: 1, tailRows: true } },
    { type: 'setPricing', patch: { adjust: { mode: 'manual', manualTotal: 19000000 } } },
    { type: 'setPricing', patch: { adjust: { label: '네고' } } });
  assert.deepEqual(r.pricing, {
    mgmtRate: 2.5, profitRate: 0, safetyRate: null, detailUnit: 1, tailRows: true,
    adjust: { mode: 'manual', unit: 1000000, manualTotal: 19000000, label: '네고' },
  });
  // 안전관리비: a rate of 0 or more turns the line on (three decimals), null turns it off
  const on = run(sampleQuote(), { type: 'setPricing', patch: { safetyRate: 2.0004 } });
  assert.equal(on.pricing.safetyRate, 2);
  assert.equal(run(sampleQuote(), { type: 'setPricing', patch: { safetyRate: 0 } }).pricing.safetyRate, 0);
  const off = run(on, { type: 'setPricing', patch: { safetyRate: null } });
  assert.deepEqual(off.pricing, sampleQuote().pricing);
  const same = sampleQuote();
  assert.equal(applyEdit(same, { type: 'setPricing', patch: { safetyRate: null } }), same, 'no change, same quote');
  assert.equal(run(sampleQuote(), { type: 'setPricing', patch: { mgmtRate: 3.0004 } }).pricing.mgmtRate, 3);
  assert.equal(run(sampleQuote(), { type: 'setPricing', patch: { profitRate: -0 } }).pricing.profitRate, 0);
  for (const patch of [{ mgmtRate: -1 }, { mgmtRate: '3' }, { mgmtRate: NaN }, { profitRate: Infinity }, { detailUnit: 10 },
    { mgmtRate: null }, { safetyRate: -1 }, { safetyRate: '3' }, { safetyRate: NaN }, { safetyRate: undefined },
    { tailRows: 'yes' }, { adjust: { mode: 'up' } }, { adjust: { unit: 500 } }, { adjust: { manualTotal: 1.5 } },
    { adjust: { label: null } }, { adjust: null }, { adjust: { other: 1 } }, { other: 1 }, null, 'x']) {
    assert.throws(() => applyEdit(sampleQuote(), { type: 'setPricing', patch }), TypeError, JSON.stringify(patch));
  }
});

test('setNotes replaces the notes', () => {
  const r = run(sampleQuote(), { type: 'setNotes', notes: ['첫 줄', '', '셋째 줄'] });
  assert.deepEqual(r.notes, ['첫 줄', '', '셋째 줄']);
  assert.deepEqual(run(sampleQuote(), { type: 'setNotes', notes: [] }).notes, []);
  for (const notes of [null, 'x', [1], [null]]) {
    assert.throws(() => applyEdit(sampleQuote(), { type: 'setNotes', notes }), TypeError);
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// groups

test('addGroup appends or inserts after a group; a group handed in keeps its id, name, spec and remark', () => {
  const end = run(sampleQuote(), { type: 'addGroup' });
  assert.equal(end.groups.length, 3);
  assert.deepEqual({ ...end.groups[2], id: 'x' }, { id: 'x', name: '', spec: '', remark: '', lump: false, rows: [] });
  assert.match(end.groups[2].id, /^[0-9a-z]{12}$/);
  const made = newGroup('시운전');
  const mid = run(sampleQuote(), { type: 'addGroup', afterId: 'g1', group: { ...made, spec: '현장', remark: '야간' } });
  assert.deepEqual(mid.groups.map((g) => g.id), ['g1', made.id, 'g2']);
  assert.deepEqual(mid.groups[1], { id: made.id, name: '시운전', spec: '현장', remark: '야간', lump: false, rows: [] });
  // a taken id is replaced; rows or a lump mark handed in are not taken over
  const dup = run(sampleQuote(), { type: 'addGroup', group: { id: 'g1', name: '복제', lump: true, rows: [newItemRow()] } });
  assert.notEqual(dup.groups[2].id, 'g1');
  assert.equal(dup.groups[2].lump, false);
  assert.deepEqual(dup.groups[2].rows, []);
  assert.throws(() => applyEdit(sampleQuote(), { type: 'addGroup', group: { name: 3 } }), TypeError);
  assert.throws(() => applyEdit(sampleQuote(), { type: 'addGroup', group: 'x' }), TypeError);
});

test('removeGroup, moveGroup and setGroup', () => {
  assert.deepEqual(run(sampleQuote(), { type: 'removeGroup', groupId: 'g1' }).groups.map((g) => g.id), ['g2']);
  assert.deepEqual(run(sampleQuote(), { type: 'moveGroup', groupId: 'g1', dir: 1 }).groups.map((g) => g.id), ['g2', 'g1']);
  assert.deepEqual(run(sampleQuote(), { type: 'moveGroup', groupId: 'g2', dir: -1 }).groups.map((g) => g.id), ['g2', 'g1']);
  for (const dir of [0, 2, '1', null]) {
    assert.throws(() => applyEdit(sampleQuote(), { type: 'moveGroup', groupId: 'g1', dir }), TypeError);
  }
  const s = run(sampleQuote(), { type: 'setGroup', groupId: 'g2', patch: { name: '제작·설치', spec: 'L=20m', remark: '별도' } });
  assert.deepEqual([s.groups[1].name, s.groups[1].spec, s.groups[1].remark], ['제작·설치', 'L=20m', '별도']);
  assert.equal(s.groups[1].rows, sampleQuote().groups[1].rows.length ? s.groups[1].rows : null);
  for (const patch of [{ lump: true }, { rows: [] }, { id: 'x' }, { name: 3 }, null]) {
    assert.throws(() => applyEdit(sampleQuote(), { type: 'setGroup', groupId: 'g1', patch }), TypeError);
  }
});

test('setLump on: the group becomes one row (group name, 1 식, the amount, estimated); off: only the mark goes', () => {
  const on = run(sampleQuote(), { type: 'setLump', groupId: 'g2', lump: true, amount: 12970000 });
  const g = on.groups[1];
  assert.equal(g.lump, true);
  assert.deepEqual([g.id, g.name, g.spec, g.remark], ['g2', '제작', '컨베이어 L=18m', '']);
  assert.equal(g.rows.length, 1);
  assert.deepEqual({ ...g.rows[0], id: 'x' }, {
    ...newItemRow({ name: '제작', qtyMilli: 1000, unit: '식', price: 12970000, basis: 'estimated' }), id: 'x',
  });
  assert.equal(run(sampleQuote(), { type: 'setLump', groupId: 'g2', lump: true }).groups[1].rows[0].price, null);
  const off = run(on, { type: 'setLump', groupId: 'g2', lump: false });
  assert.equal(off.groups[1].lump, false);
  assert.equal(off.groups[1].rows[0], g.rows[0], 'the row stays as an ordinary row');
  assert.equal(applyEdit(deepFreeze(on), { type: 'setLump', groupId: 'g2', lump: true, amount: 1 }).groups[1], g);
  for (const [lump, amount] of [['yes', 1], [1, 1], [true, 1.5], [true, '1000']]) {
    assert.throws(() => applyEdit(sampleQuote(), { type: 'setLump', groupId: 'g2', lump, amount }), TypeError);
  }
  // the row of a lump group follows the group name
  const renamed = run(on, { type: 'setGroup', groupId: 'g2', patch: { name: '제작 일식' } });
  assert.equal(renamed.groups[1].rows[0].name, '제작 일식');
  assert.equal(run(sampleQuote(), { type: 'setGroup', groupId: 'g2', patch: { name: '제작 일식' } }).groups[1].rows[0].name, '분리·이동');
});

// ---------------------------------------------------------------------------------------------------------------------
// rows

test('addRow appends to the group, or inserts after a row; the row keeps its id unless it is taken', () => {
  const row = newItemRow({ name: '안전 펜스', qtyMilli: 2000, unit: 'EA', price: 150000 });
  const end = run(sampleQuote(), { type: 'addRow', groupId: 'g2', row });
  assert.deepEqual(rowIds(end), [['r1', 'r2'], ['r3', 'r4', 'r5', row.id]]);
  assert.deepEqual(rowOf(end, row.id), row);
  const mid = run(sampleQuote(), { type: 'addRow', groupId: 'g1', afterId: 'r1', row: newNoteRow('※ 샘플 메모') });
  assert.equal(mid.groups[0].rows[1].text, '※ 샘플 메모');
  assert.equal(mid.groups[0].rows.length, 3);
  const taken = run(sampleQuote(), { type: 'addRow', groupId: 'g1', row: newItemRow({ id: 'r3', name: '같은 id' }) });
  assert.notEqual(taken.groups[0].rows[2].id, 'r3');
  assert.equal(taken.groups[0].rows[2].name, '같은 id');
  const md = run(sampleQuote(), { type: 'addRow', groupId: 'g1', row: newMdRow({ mdRate: MD_RATE, init: { people: 1, daysMilli: 2000 } }) });
  assert.deepEqual([md.groups[0].rows[2].kind, md.groups[0].rows[2].price, md.groups[0].rows[2].mdRateName], ['md', 300000, '기본']);
  for (const bad of [null, 'x', { kind: 'other' }, { kind: 'item', people: 2 }, { kind: 'item', qtyMilli: 1.5 },
    { kind: 'md', spec: 'x' }, { kind: 'note', name: 'x' }, { kind: 'item', basis: 'sure' }, { kind: 'item', name: 3 }]) {
    assert.throws(() => applyEdit(sampleQuote(), { type: 'addRow', groupId: 'g1', row: bad }), TypeError, JSON.stringify(bad));
  }
});

test('insertRows inserts after a row (or at the end) and gives every inserted row a fresh id', () => {
  const rows = [newItemRow({ id: 'r1', name: '가' }), newMdRow({ init: { id: 'p', name: '나', people: 2, daysMilli: 3000 } }),
    newNoteRow('다')];
  const r = run(sampleQuote(), { type: 'insertRows', groupId: 'g2', afterId: 'r3', rows });
  const ids = r.groups[1].rows.map((row) => row.id);
  assert.deepEqual(r.groups[1].rows.map((row) => row.name ?? row.text), ['분리·이동', '가', '나', '다', '구동부 재조립', '지지 프레임 보강']);
  assert.equal(new Set([...rowIds(r).flat()]).size, 8, 'all ids differ');
  for (const id of ids.slice(1, 4)) assert.match(id, /^[0-9a-z]{12}$/);
  assert.notEqual(ids[2], 'p');
  assert.deepEqual(run(sampleQuote(), { type: 'insertRows', groupId: 'g1', rows }).groups[0].rows.slice(2).map((row) => row.kind),
    ['item', 'md', 'note']);
  assert.throws(() => applyEdit(sampleQuote(), { type: 'insertRows', groupId: 'g1', rows: 'x' }), TypeError);
});

test('a lump group takes no rows through addRow, insertRows, duplicateRow or moveRow', () => {
  const lump = run(sampleQuote(), { type: 'setLump', groupId: 'g2', lump: true, amount: 100 });
  const only = lump.groups[1].rows[0].id;
  deepFreeze(lump);
  assert.equal(applyEdit(lump, { type: 'addRow', groupId: 'g2', row: newItemRow() }), lump);
  assert.equal(applyEdit(lump, { type: 'insertRows', groupId: 'g2', rows: [newItemRow()] }), lump);
  assert.equal(applyEdit(lump, { type: 'duplicateRow', rowId: only }), lump);
  assert.equal(applyEdit(lump, { type: 'moveRow', rowId: only, dir: -1 }), lump);
  assert.equal(applyEdit(lump, { type: 'convertRow', rowId: only, kind: 'md' }), lump);
});

test('removeRows removes rows from any group; the row of a lump group is emptied instead', () => {
  const r = run(sampleQuote(), { type: 'removeRows', rowIds: ['r2', 'r4', 'nope'] });
  assert.deepEqual(rowIds(r), [['r1'], ['r3', 'r5']]);
  const lump = run(sampleQuote(), { type: 'setLump', groupId: 'g2', lump: true, amount: 12970000 });
  const only = lump.groups[1].rows[0].id;
  const emptied = run(lump, { type: 'removeRows', rowIds: [only, 'r1'] });
  assert.deepEqual(rowIds(emptied), [['r2'], [only]]);
  assert.equal(emptied.groups[1].rows[0].price, null);
  assert.equal(emptied.groups[1].rows[0].name, '제작');
  const again = deepFreeze(emptied);
  assert.equal(applyEdit(again, { type: 'removeRows', rowIds: [only] }), again);
  assert.throws(() => applyEdit(sampleQuote(), { type: 'removeRows', rowIds: 'r1' }), TypeError);
});

test('duplicateRow puts a copy with a fresh id right below', () => {
  const q = sampleQuote();
  q.groups[1].rows[1].source = { type: 'catalog', label: '단가표 2026-11-01', date: '2026-11-01' };
  const r = run(q, { type: 'duplicateRow', rowId: 'r4' });
  const [a, b] = [r.groups[1].rows[1], r.groups[1].rows[2]];
  assert.equal(r.groups[1].rows.length, 4);
  assert.notEqual(b.id, a.id);
  assert.deepEqual({ ...b, id: a.id }, a);
  assert.notEqual(b.source, a.source, 'the copy shares no objects with the original');
});

test('moveRow moves within the group, and past its edge into the neighbouring group (lump groups are skipped)', () => {
  assert.deepEqual(rowIds(run(sampleQuote(), { type: 'moveRow', rowId: 'r4', dir: -1 })), [['r1', 'r2'], ['r4', 'r3', 'r5']]);
  assert.deepEqual(rowIds(run(sampleQuote(), { type: 'moveRow', rowId: 'r1', dir: 1 })), [['r2', 'r1'], ['r3', 'r4', 'r5']]);
  // down past the last row: first row of the next group; up past the first row: last row of the previous group
  assert.deepEqual(rowIds(run(sampleQuote(), { type: 'moveRow', rowId: 'r2', dir: 1 })), [['r1'], ['r2', 'r3', 'r4', 'r5']]);
  assert.deepEqual(rowIds(run(sampleQuote(), { type: 'moveRow', rowId: 'r3', dir: -1 })), [['r1', 'r2', 'r3'], ['r4', 'r5']]);
  // a lump group in between is jumped over
  const three = run(sampleQuote(), { type: 'addGroup', group: { id: 'g3', name: '설치' } },
    { type: 'addRow', groupId: 'g3', row: newItemRow({ id: 'r6', name: '설치' }) },
    { type: 'setLump', groupId: 'g2', lump: true, amount: 1 });
  const lumpRow = three.groups[1].rows[0].id;
  assert.deepEqual(rowIds(run(three, { type: 'moveRow', rowId: 'r2', dir: 1 })), [['r1'], [lumpRow], ['r2', 'r6']]);
  assert.deepEqual(rowIds(run(three, { type: 'moveRow', rowId: 'r6', dir: -1 })), [['r1', 'r2', 'r6'], [lumpRow], []]);
  // nowhere to go
  const frozen = deepFreeze(run(sampleQuote(), { type: 'setLump', groupId: 'g2', lump: true, amount: 1 }));
  assert.equal(applyEdit(frozen, { type: 'moveRow', rowId: 'r2', dir: 1 }), frozen);
  assert.throws(() => applyEdit(sampleQuote(), { type: 'moveRow', rowId: 'r1', dir: 0 }), TypeError);
});

test('setRow patches the fields of its kind and checks them', () => {
  const r = run(sampleQuote(), { type: 'setRow', rowId: 'r4', patch: { qtyMilli: 2500, price: null, spec: '', remark: '비고' } },
    { type: 'setRow', rowId: 'r1', patch: { people: 3, daysMilli: 2500, mdRateName: '', price: 280000 } });
  assert.deepEqual([rowOf(r, 'r4').qtyMilli, rowOf(r, 'r4').price, rowOf(r, 'r4').remark], [2500, null, '비고']);
  assert.deepEqual([rowOf(r, 'r1').people, rowOf(r, 'r1').daysMilli, rowOf(r, 'r1').price], [3, 2500, 280000]);
  assert.equal(run(sampleQuote(), { type: 'setRow', rowId: 'r4', patch: { price: -0 } }).groups[1].rows[1].price, 0);
  assert.equal(run(sampleQuote(), { type: 'setRow', rowId: 'r4', patch: { price: -50000 } }).groups[1].rows[1].price, -50000);
  const note = run(sampleQuote(), { type: 'addRow', groupId: 'g1', row: newNoteRow('가') });
  const noteId = note.groups[0].rows[2].id;
  assert.equal(rowOf(run(note, { type: 'setRow', rowId: noteId, patch: { text: '나' } }), noteId).text, '나');
  for (const [rowId, patch] of [
    ['r4', { qtyMilli: 2.5 }], ['r4', { price: '1000' }], ['r4', { price: NaN }], ['r4', { qtyMilli: 2 ** 53 }],
    ['r1', { people: 1.5 }], ['r1', { people: -1 }], ['r1', { daysMilli: -500 }], ['r4', { people: 2 }], ['r1', { spec: 'x' }],
    ['r1', { qtyMilli: 1000 }], ['r4', { id: 'x' }], ['r4', { kind: 'md' }], ['r4', { basis: 'sure' }], ['r4', { recheck: 1 }],
    ['r4', { name: null }], ['r4', { source: { type: 'web', label: '', date: '' } }], ['r4', { cost: { unitCost: 0.5 } }],
    ['r4', { ref: { kind: 'friend', memo: '' } }], ['r4', null], [noteId, { name: 'x' }],
  ]) {
    assert.throws(() => applyEdit(note, { type: 'setRow', rowId, patch }), TypeError, `${rowId} ${JSON.stringify(patch)}`);
  }
});

test('setRow keeps "re-check" on every change except basis confirmed', () => {
  const q = sampleQuote();
  q.groups[1].rows[2].recheck = true;
  for (const patch of [{ price: 812000 }, { qtyMilli: 5000 }, { unit: 'SET' }, { name: '보강' }, { spec: 'SS400' },
    { basis: 'estimated' }, { basis: 'assumed' }]) {
    assert.equal(rowOf(run(q, { type: 'setRow', rowId: 'r5', patch }), 'r5').recheck, true, JSON.stringify(patch));
  }
  const confirmed = rowOf(run(q, { type: 'setRow', rowId: 'r5', patch: { basis: 'confirmed', price: 812000 } }), 'r5');
  assert.deepEqual([confirmed.basis, confirmed.recheck, confirmed.price], ['confirmed', false, 812000]);
  assert.equal(rowOf(run(q, { type: 'setRow', rowId: 'r5', patch: { basis: 'confirmed', recheck: true } }), 'r5').recheck, false);
  assert.equal(rowOf(run(q, { type: 'setRow', rowId: 'r5', patch: { recheck: false } }), 'r5').recheck, false);
});

test('setRow keeps the cost unit price equal to the sum of its parts, and checks source and ref', () => {
  const parts = { material: 100000, machining: 50000, purchased: null, assembly: 20000, outsourced: null, expense: 5000 };
  const r = run(sampleQuote(), { type: 'setRow', rowId: 'r5', patch: {
    cost: { unitCost: 1, parts },
    source: { type: 'quote', label: '팔레트 리프터 개조 R0 · 샘플모터스(주)', date: '2026-11-21' },
    ref: { kind: 'vendor', memo: '대리점 견적' },
  } });
  assert.deepEqual(rowOf(r, 'r5').cost, { unitCost: 175000, parts });
  assert.deepEqual(rowOf(r, 'r5').source, { type: 'quote', label: '팔레트 리프터 개조 R0 · 샘플모터스(주)', date: '2026-11-21' });
  assert.deepEqual(rowOf(r, 'r5').ref, { kind: 'vendor', memo: '대리점 견적' });
  assert.deepEqual(rowOf(run(r, { type: 'setRow', rowId: 'r5', patch: { cost: { unitCost: 612000 } } }), 'r5').cost,
    { unitCost: 612000, parts: null });
  assert.equal(rowOf(run(r, { type: 'setRow', rowId: 'r5', patch: { cost: null, source: null, ref: null } }), 'r5').cost, null);
});

test('setRow on the row of a lump group: the amount changes, quantity and unit stay 1 식', () => {
  const lump = run(sampleQuote(), { type: 'setLump', groupId: 'g2', lump: true, amount: 100 });
  const id = lump.groups[1].rows[0].id;
  assert.equal(rowOf(run(lump, { type: 'setRow', rowId: id, patch: { price: 13000000 } }), id).price, 13000000);
  assert.equal(rowOf(run(lump, { type: 'setRow', rowId: id, patch: { qtyMilli: 1000, unit: '식' } }), id).price, 100);
  for (const patch of [{ qtyMilli: 2000 }, { unit: 'EA' }, { qtyMilli: null }]) {
    assert.throws(() => applyEdit(lump, { type: 'setRow', rowId: id, patch }), TypeError);
  }
});

test('convertRow item -> M/D keeps name, remark and price: 1 person, days = quantity', () => {
  const quote = (patch = {}) => {
    const q = sampleQuote();
    Object.assign(q.groups[1].rows[1], { remark: '현장', recheck: true }, patch);
    return q;
  };
  const r = rowOf(run(quote(), { type: 'convertRow', rowId: 'r4', kind: 'md' }), 'r4');
  assert.deepEqual(r, newMdRow({ init: {
    id: 'r4', name: '구동부 재조립', people: 1, daysMilli: 3000, price: 1150000, mdRateName: '', remark: '현장',
    basis: 'estimated', recheck: true,
  } }));
  // with the settings rate: its name always, its price only when the row has none
  const named = rowOf(run(quote(), { type: 'convertRow', rowId: 'r4', kind: 'md', mdRate: MD_RATE }), 'r4');
  assert.deepEqual([named.price, named.mdRateName], [1150000, '기본']);
  const empty = () => quote({ price: null, qtyMilli: null });
  const priced = rowOf(run(empty(), { type: 'convertRow', rowId: 'r4', kind: 'md', mdRate: MD_RATE }), 'r4');
  assert.deepEqual([priced.people, priced.daysMilli, priced.price, priced.mdRateName], [1, null, 300000, '기본']);
  const odd = rowOf(run(empty(), { type: 'convertRow', rowId: 'r4', kind: 'md', mdRate: { name: 'x', price: 1.5 } }), 'r4');
  assert.deepEqual([odd.price, odd.mdRateName], [null, '']);
});

test('convertRow M/D -> item: quantity people x days, unit M/D, 사양 "2인 5일"', () => {
  const r = rowOf(run(sampleQuote(), { type: 'convertRow', rowId: 'r1', kind: 'item' }), 'r1');
  assert.deepEqual(r, newItemRow({
    id: 'r1', name: '기구 설계', spec: '2인 5일', qtyMilli: 10000, unit: 'M/D', price: 300000, basis: 'confirmed',
  }));
  const md = (patch) => {
    const q = sampleQuote();
    Object.assign(q.groups[0].rows[1], patch);
    return rowOf(run(q, { type: 'convertRow', rowId: 'r2', kind: 'item' }), 'r2');
  };
  assert.deepEqual(['spec', 'qtyMilli'].map((k) => md({ daysMilli: 2500 })[k]), ['1인 2.5일', 2500]);
  assert.deepEqual(['spec', 'qtyMilli'].map((k) => md({ daysMilli: 2500, people: null })[k]), ['', null]);
  assert.deepEqual(['spec', 'qtyMilli'].map((k) => md({ daysMilli: 1234500, people: 2 })[k]), ['2인 1,234.5일', 2469000]);
  // the 사양 is the text the calculation shows for the M/D row
  for (const [people, daysMilli] of [[2, 5000], [1, 2500], [3, 1234500], [null, 1000], [2, null], [0, 0]]) {
    const q = sampleQuote();
    Object.assign(q.groups[0].rows[0], { people, daysMilli });
    const md = q.groups[0].rows[0];
    assert.equal(rowOf(run(q, { type: 'convertRow', rowId: 'r1', kind: 'item' }), 'r1').spec, rowSpecText(md), `${people} ${daysMilli}`);
  }
  // and back again
  const back = rowOf(run(sampleQuote(), { type: 'convertRow', rowId: 'r1', kind: 'item' },
    { type: 'convertRow', rowId: 'r1', kind: 'md' }), 'r1');
  assert.deepEqual([back.people, back.daysMilli, back.price], [1, 10000, 300000]);
  for (const kind of ['note', 'x', undefined]) {
    assert.throws(() => applyEdit(sampleQuote(), { type: 'convertRow', rowId: 'r1', kind }), TypeError);
  }
  const note = run(sampleQuote(), { type: 'addRow', groupId: 'g1', row: newNoteRow('가') });
  deepFreeze(note);
  assert.equal(applyEdit(note, { type: 'convertRow', rowId: note.groups[0].rows[2].id, kind: 'item' }), note);
});

// ---------------------------------------------------------------------------------------------------------------------
// risks, checks, status

test('setRisks replaces the list; ids are kept when usable, kind defaults to ours', () => {
  const r = run(sampleQuote(), { type: 'setRisks', risks: [
    { id: 'k1', text: '야간 작업', kind: 'billable', amount: 300000 },
    { id: 'k1', text: '자재 인상', amount: null },
    { text: '', kind: 'ours' },
  ] });
  assert.deepEqual(r.risks.map((k) => [k.text, k.kind, k.amount]), [['야간 작업', 'billable', 300000], ['자재 인상', 'ours', null],
    ['', 'ours', null]]);
  assert.equal(r.risks[0].id, 'k1');
  assert.equal(new Set(r.risks.map((k) => k.id)).size, 3);
  for (const risks of [null, [null], [{ kind: 'theirs' }], [{ amount: 1.5 }], [{ text: 3 }]]) {
    assert.throws(() => applyEdit(sampleQuote(), { type: 'setRisks', risks }), TypeError);
  }
});

test('setAck records and removes an acknowledgement', () => {
  const ack = { by: '작성자', at: '2026-12-03T01:00:00.000Z', reason: '도면 수량 확인함' };
  const r = run(sampleQuote(), { type: 'setAck', key: 'a|b', ack });
  assert.deepEqual(r.acks, { 'a|b': ack });
  assert.deepEqual(run(r, { type: 'setAck', key: 'c', ack: { by: '가', at: '나' } }).acks.c, { by: '가', at: '나', reason: '' });
  assert.deepEqual(run(r, { type: 'setAck', key: 'a|b', ack: null }).acks, {});
  for (const [key, value] of [['', ack], [3, ack], ['__proto__', ack], ['k', 'yes'], ['k', { by: 3 }]]) {
    assert.throws(() => applyEdit(sampleQuote(), { type: 'setAck', key, ack: value }), TypeError);
  }
});

test('setManualCheck sets and clears drawingQty and printCheck only', () => {
  const v = { by: '작성자', at: '2026-12-03T01:00:00.000Z' };
  const r = run(sampleQuote(), { type: 'setManualCheck', name: 'drawingQty', value: v });
  assert.deepEqual(r.manualChecks, { drawingQty: v, printCheck: null });
  assert.deepEqual(run(r, { type: 'setManualCheck', name: 'drawingQty', value: null }).manualChecks, { drawingQty: null, printCheck: null });
  for (const [name, value] of [['other', v], ['__proto__', v], ['printCheck', 'done'], ['printCheck', { by: 1 }]]) {
    assert.throws(() => applyEdit(sampleQuote(), { type: 'setManualCheck', name, value }), TypeError);
  }
});

test('setStatus moves only between draft and review', () => {
  const review = run(sampleQuote(), { type: 'setStatus', status: 'review' });
  assert.equal(review.meta.status, 'review');
  assert.equal(run(review, { type: 'setStatus', status: 'draft' }).meta.status, 'draft');
  for (const status of ['final', 'imported', 'x', undefined]) {
    assert.throws(() => applyEdit(sampleQuote(), { type: 'setStatus', status }), /status/);
  }
  for (const status of ['final', 'imported']) {
    assert.throws(() => applyEdit(withStatus(status), { type: 'setStatus', status: 'draft' }), { message: 'read-only' });
  }
});

// ---------------------------------------------------------------------------------------------------------------------

test('a long run of edits stays a quote that reloads unchanged, with unique ids', () => {
  let q = sampleQuote();
  const actions = [
    { type: 'addGroup', group: { id: 'g3', name: '시운전' } },
    { type: 'insertRows', groupId: 'g3', rows: [newMdRow({ mdRate: MD_RATE, init: { name: '시운전', people: 2, daysMilli: 3000 } }),
      newNoteRow('※ 야간 작업 시 별도')] },
    { type: 'duplicateRow', rowId: 'r3' },
    { type: 'moveRow', rowId: 'r5', dir: 1 },
    { type: 'convertRow', rowId: 'r2', kind: 'item' },
    { type: 'setLump', groupId: 'g1', lump: true, amount: 4800000 },
    { type: 'moveGroup', groupId: 'g3', dir: -1 },
    { type: 'setPricing', patch: { detailUnit: 1, adjust: { mode: 'floor', unit: 100000 } } },
    { type: 'removeRows', rowIds: ['r4'] },
    { type: 'setLump', groupId: 'g1', lump: false },
  ];
  for (const action of actions) {
    q = applyEdit(deepFreeze(q), action);
    assert.deepEqual(reloaded(q), q, action.type);
    const ids = rowIds(q).flat();
    assert.equal(new Set(ids).size, ids.length, action.type);
  }
  assert.deepEqual(q.groups.map((g) => g.id), ['g1', 'g3', 'g2']);
});

test('edit.js is pure: no browser or Node globals, imports only core modules, not calc.js', () => {
  const source = readFileSync(new URL('../../../quote/js/core/edit.js', import.meta.url), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\b(window|document|localStorage|navigator|process|Buffer|require)\b/);
  assert.doesNotMatch(code, /console\.|Math\.random|Date\.now|new Date/);
  const imports = [...code.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  for (const name of imports) assert.ok(['./num.js', './model.js', './labels.js'].includes(name), `edit.js imports ${name}`);
  assert.ok(source.endsWith('\n') && !source.includes('\r') && !source.includes('\t'));
});
