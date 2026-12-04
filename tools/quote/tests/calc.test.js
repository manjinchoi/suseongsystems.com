// Tests of quote/js/core/calc.js: line amounts, subtotals, mark-ups, the adjusted total, cost and margin.
// Every figure is invented (the sample quote Q1 of helpers.js, rows named 시험 품목, rates 3 and 7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as calc from '../../../quote/js/core/calc.js';
import {
  rowQtyMilli, rowUnit, rowSpecText, computeTotals, nego, alternatives, resolveNotes, costVerdict,
} from '../../../quote/js/core/calc.js';
import { MAX_WON } from '../../../quote/js/core/num.js';
import { newGroup, newItemRow, newMdRow, newNoteRow, normaliseQuote } from '../../../quote/js/core/model.js';
import { LABELS } from '../../../quote/js/core/labels.js';
import { sampleQuote } from './helpers.js';

const MD_RATE = { name: '기본', price: 300000 };
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const NOTE_MD = '▷ 인건비는 M/D(투입 인원 × 작업 일수) 기준이며 단가는 {M/D단가}원/일입니다.';
const PART_KEYS = ['material', 'machining', 'purchased', 'assembly', 'outsourced', 'expense'];
const TOTALS_KEYS = [
  'detailUnit', 'overflow', 'groups', 'directWon', 'safetyWon', 'mgmtWon', 'profitWon', 'sumWon', 'adjustWon',
  'subtotalWon', 'totalWon', 'roundedUp', 'cost', 'basis', 'mdPrices',
];
const GROUP_KEYS = [
  'id', 'no', 'name', 'subtotalUnits', 'subtotalWon', 'qtySumMilli', 'qtyUnit', 'costWon', 'costMissing', 'rows',
];
const ROW_KEYS = [
  'id', 'no', 'kind', 'qtyMilli', 'unit', 'specText', 'priceWon', 'amountUnits', 'amountWon', 'needsRound',
  'costWon', 'costPct',
];

// ---------------------------------------------------------------------------------------------------------------------
// builders and tools

/** An item row: 시험 품목 A, 1 EA, no price, unless init says otherwise. */
const item = (init = {}) => newItemRow({ id: 'i', name: '시험 품목 A', qtyMilli: 1000, unit: 'EA', ...init });

/** An M/D row at the sample rate of 300,000 won. */
const md = (init = {}) => newMdRow({ mdRate: MD_RATE, init: { id: 'm', name: '시험 작업', ...init } });

/** A group with the given rows. */
const groupOf = (id, rows) => ({ ...newGroup(`시험 그룹 ${id}`), id, rows });

/**
 * Q1's header with other groups. Unless `pricing` says otherwise: no mark-ups, no adjustment, detail sheet in
 * 천원 - so that a test shows one rule at a time.
 */
function quoteOf(groups, pricing = {}) {
  const q = sampleQuote();
  q.groups = groups;
  q.pricing = {
    mgmtRate: 0, profitRate: 0, detailUnit: 1000, tailRows: false, ...pricing,
    adjust: { mode: 'none', unit: 1000000, manualTotal: null, label: '조정', ...pricing.adjust },
  };
  return q;
}

/** Totals of one group of rows (see quoteOf). */
const totalsOf = (rows, pricing) => computeTotals(quoteOf([groupOf('g', rows)], pricing));

/** The totals of a quote that has no group (detail sheet in 천원). */
const emptyTotals = () => ({
  detailUnit: 1000,
  overflow: false,
  groups: [],
  directWon: 0,
  safetyWon: 0,
  mgmtWon: 0,
  profitWon: 0,
  sumWon: 0,
  adjustWon: 0,
  subtotalWon: 0,
  totalWon: 0,
  roundedUp: false,
  cost: { enteredWon: 0, missingCount: 0, profitWon: 0, marginPct: null, costPct: null },
  basis: { confirmedWon: 0, estimatedWon: 0, assumedWon: 0, softPct: null },
  mdPrices: [],
});

/** The quote as normaliseQuote() returns it; fails when the model refuses it. */
function normalised(quote) {
  const result = normaliseQuote(quote);
  assert.equal(result.ok, true, result.error);
  return result.quote;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

/** Visits every number of a value with its path, e.g. 'groups[0].rows[1].amountWon'. */
function eachNumber(value, visit, path = '') {
  if (typeof value === 'number') visit(value, path);
  if (value === null || typeof value !== 'object') return;
  for (const key of Object.keys(value)) {
    eachNumber(value[key], visit, Array.isArray(value) ? `${path}[${key}]` : `${path}${path ? '.' : ''}${key}`);
  }
}

/** Paths of the amounts above MAX_WON and of the quantities that are not exact whole numbers. */
function outOfRange(totals) {
  const found = [];
  eachNumber(totals, (n, path) => {
    if (path.endsWith('Won') && Math.abs(n) > MAX_WON) found.push(path);
    if (path.endsWith('Milli') && !Number.isSafeInteger(n)) found.push(path);
  });
  return found;
}

/** ROUND(n / d, 0) for BigInt n and d > 0, half away from zero - written independently of core/num.js. */
function roundDiv(n, d) {
  const abs = n < 0n ? -n : n;
  const q = abs / d + (2n * (abs % d) >= d ? 1n : 0n);
  return n < 0n ? -q : q;
}

/** One decimal of part / whole in percent, null when whole is not above 0. */
const pct = (part, whole) => (whole > 0n ? Number(roundDiv(part * 1000n, whole)) / 10 : null);

/** The figures of a quote worked out a second time, straight from the rules of design section 7, in BigInt. */
function reference(quote) {
  const { pricing } = quote;
  const unit = BigInt(pricing.detailUnit);
  const subtotals = [];
  const costs = [];
  const basis = { confirmed: 0n, estimated: 0n, assumed: 0n };
  for (const group of quote.groups) {
    let subtotal = 0n;
    let cost = 0n;
    for (const row of group.rows) {
      let qty = null;
      if (row.kind === 'item' && row.qtyMilli !== null) qty = BigInt(row.qtyMilli);
      if (row.kind === 'md' && row.people !== null && row.daysMilli !== null) {
        qty = BigInt(row.people) * BigInt(row.daysMilli);
      }
      if (qty !== null && row.price !== null) {
        const amount = roundDiv(qty * BigInt(row.price), 1000n * unit) * unit;
        subtotal += amount;
        basis[row.basis] += amount;
      }
      let unitCost = null;
      if (row.cost?.parts) unitCost = PART_KEYS.reduce((acc, key) => acc + BigInt(row.cost.parts[key] ?? 0), 0n);
      else if (row.cost && row.cost.unitCost !== null) unitCost = BigInt(row.cost.unitCost);
      if (qty !== null && unitCost !== null) cost += roundDiv(qty * unitCost, 1000n);
    }
    subtotals.push(subtotal);
    costs.push(cost);
  }
  const direct = subtotals.reduce((a, b) => a + b, 0n);
  const thousandths = (rate) => BigInt(Math.round(rate * 1000));
  const safety = pricing.safetyRate === null ? 0n : roundDiv(direct * thousandths(pricing.safetyRate), 100000n);
  const mgmt = roundDiv(direct * thousandths(pricing.mgmtRate), 100000n);
  const profit = roundDiv(direct * thousandths(pricing.profitRate), 100000n);
  const sum = direct + safety + mgmt + profit;
  const step = BigInt(pricing.adjust.unit);
  const abs = sum < 0n ? -sum : sum;
  const sign = sum < 0n ? -1n : 1n;
  let total = sum;
  if (pricing.adjust.mode === 'round') total = sign * roundDiv(abs, step) * step;
  if (pricing.adjust.mode === 'floor') total = sign * (abs / step) * step;
  if (pricing.adjust.mode === 'ceil') total = sign * ((abs + step - 1n) / step) * step;
  if (pricing.adjust.mode === 'manual' && pricing.adjust.manualTotal !== null) {
    total = BigInt(pricing.adjust.manualTotal);
  }
  const entered = costs.reduce((a, b) => a + b, 0n);
  return {
    subtotals, costs, direct, safety, mgmt, profit, sum, total, adjust: total - sum, entered, margin: total - entered,
    confirmed: basis.confirmed, estimated: basis.estimated, assumed: basis.assumed,
    marginPct: pct(total - entered, total), costPct: pct(entered, total),
    softPct: pct(basis.estimated + basis.assumed, direct),
  };
}

/** The same figures as reference(), read from computed totals. */
function figures(t) {
  return {
    subtotals: t.groups.map((group) => BigInt(group.subtotalWon)),
    costs: t.groups.map((group) => BigInt(group.costWon)),
    direct: BigInt(t.directWon), safety: BigInt(t.safetyWon), mgmt: BigInt(t.mgmtWon), profit: BigInt(t.profitWon),
    sum: BigInt(t.sumWon),
    total: BigInt(t.totalWon), adjust: BigInt(t.adjustWon), entered: BigInt(t.cost.enteredWon),
    margin: BigInt(t.cost.profitWon),
    confirmed: BigInt(t.basis.confirmedWon), estimated: BigInt(t.basis.estimatedWon),
    assumed: BigInt(t.basis.assumedWon),
    marginPct: t.cost.marginPct, costPct: t.cost.costPct, softPct: t.basis.softPct,
  };
}

/** A small seeded random generator (mulberry32), so that the generated quotes are the same on every run. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RATES = [0, 3, 7, 2.5, 0.125, 2.675, 12.345, -3];

/**
 * A generated quote. `size(rand)` gives a non-negative whole number of the wanted magnitude; it is used for
 * prices, costs, quantities (milli-units) and the manual total. The safety rate is drawn from a stream of its own,
 * `extra`, so that the other draws of a seed stay the same.
 */
function generatedQuote(rand, size, extra) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const maybe = (value) => (rand() < 0.08 ? null : value);
  const signed = (value) => (rand() < 0.1 ? -value : value);
  const round1000 = (value) => (rand() < 0.5 ? value : Math.floor(value / 1000) * 1000);
  const row = (id) => {
    const kind = pick(['item', 'item', 'item', 'md', 'note']);
    if (kind === 'note') return { id, kind, text: '시험 설명' };
    const grounds = {
      price: maybe(signed(round1000(size(rand)))),
      remark: '',
      basis: pick(['confirmed', 'estimated', 'assumed']),
      source: null,
      recheck: false,
      cost: pick([
        null,
        null,
        { unitCost: size(rand), parts: null },
        {
          unitCost: null,
          parts: {
            material: size(rand), machining: null, purchased: size(rand), assembly: 0, outsourced: null, expense: 1,
          },
        },
      ]),
      ref: null,
    };
    if (kind === 'md') {
      return {
        id, kind, name: '시험 작업', people: maybe(Math.floor(rand() * 13)),
        daysMilli: maybe(Math.floor(rand() * 61) * 500), mdRateName: '기본', ...grounds,
      };
    }
    return {
      id, kind, name: '시험 품목', spec: '가상 사양', qtyMilli: maybe(signed(round1000(size(rand)))),
      unit: pick(['EA', 'SET', '식']), ...grounds,
    };
  };
  const q = sampleQuote();
  q.pricing = {
    mgmtRate: pick(RATES),
    profitRate: pick(RATES),
    safetyRate: extra() < 0.5 ? null : RATES[Math.floor(extra() * RATES.length)],
    adjust: {
      mode: pick(['round', 'floor', 'ceil', 'none', 'manual']),
      unit: pick([1000, 10000, 100000, 1000000]),
      manualTotal: rand() < 0.5 ? null : signed(size(rand)),
      label: '조정',
    },
    detailUnit: pick([1000, 1]),
    tailRows: false,
  };
  q.groups = Array.from({ length: 1 + Math.floor(rand() * 4) }, (_, g) => (
    groupOf(`g${g}`, Array.from({ length: Math.floor(rand() * 9) }, (_, r) => row(`g${g}r${r}`)))
  ));
  return normalised(q);
}

// ---------------------------------------------------------------------------------------------------------------------
// exports

test('the module exports the agreed names and nothing else', () => {
  assert.deepEqual(Object.keys(calc).sort(), [
    'alternatives', 'computeTotals', 'costVerdict', 'nego', 'resolveNotes', 'rowQtyMilli', 'rowSpecText', 'rowUnit',
  ]);
});

// ---------------------------------------------------------------------------------------------------------------------
// rowQtyMilli, rowUnit, rowSpecText

test('item row: quantity, unit and spec are its own fields', () => {
  const row = item({ qtyMilli: 2500, unit: 'SET', spec: '가상 사양 B' });
  assert.equal(rowQtyMilli(row), 2500);
  assert.equal(rowUnit(row), 'SET');
  assert.equal(rowSpecText(row), '가상 사양 B');
  assert.equal(rowQtyMilli(item({ qtyMilli: null })), null);
  assert.equal(rowQtyMilli(item({ qtyMilli: 0 })), 0);
  assert.equal(rowUnit(item({ unit: '' })), '');
  assert.equal(rowUnit(item({ unit: ' EA ' })), ' EA ', 'the unit is reported as typed');
  assert.equal(rowSpecText(item()), '');
});

test('M/D row: quantity = people x days, unit M/D, spec "N인 D일"', () => {
  const row = md({ people: 2, daysMilli: 5000 });
  assert.equal(rowQtyMilli(row), 10000);
  assert.equal(rowUnit(row), 'M/D');
  assert.equal(rowSpecText(row), '2인 5일');
  assert.equal(rowQtyMilli(md({ people: 3, daysMilli: 2500 })), 7500);
  assert.equal(rowSpecText(md({ people: 3, daysMilli: 2500 })), '3인 2.5일');
  assert.equal(rowSpecText(md({ people: 1, daysMilli: 125 })), '1인 0.125일');
  assert.equal(rowSpecText(md({ people: 12, daysMilli: 1234500 })), '12인 1,234.5일');
  assert.equal(rowSpecText(md({ people: 0, daysMilli: 0 })), '0인 0일');
  assert.equal(rowQtyMilli(md({ people: 0, daysMilli: 0 })), 0);
});

test('M/D row with people or days missing has no quantity and no spec text', () => {
  for (const init of [{ people: null, daysMilli: 5000 }, { people: 2, daysMilli: null }, {}]) {
    const row = md(init);
    assert.equal(rowQtyMilli(row), null);
    assert.equal(rowSpecText(row), '');
    assert.equal(rowUnit(row), 'M/D');
  }
});

test('M/D quantity is never minus zero', () => {
  assert.ok(Object.is(rowQtyMilli(md({ people: 0, daysMilli: -5000 })), 0));
  assert.ok(Object.is(rowQtyMilli(md({ people: -2, daysMilli: 0 })), 0));
  assert.equal(rowQtyMilli(md({ people: 2, daysMilli: -5000 })), -10000);
});

test('note row: no quantity, no unit, no spec', () => {
  const row = newNoteRow('설명');
  assert.equal(rowQtyMilli(row), null);
  assert.equal(rowUnit(row), '');
  assert.equal(rowSpecText(row), '');
});

// ---------------------------------------------------------------------------------------------------------------------
// the tests of plan Task 4, Step 1

test('Q1 totals', () => {
  const t = computeTotals(sampleQuote());
  assert.equal(t.groups[0].subtotalUnits, 4800);
  assert.equal(t.groups[1].subtotalUnits, 12970);
  assert.equal(t.directWon, 17770000);
  assert.equal(t.mgmtWon, 533100);
  assert.equal(t.profitWon, 1243900);
  assert.equal(t.sumWon, 19547000);
  assert.equal(t.subtotalWon, 19547000);
  assert.equal(t.totalWon, 20000000);
  assert.equal(t.adjustWon, 453000);
  assert.equal(t.roundedUp, true);
  assert.equal(t.groups[0].qtySumMilli, 16000);
  assert.equal(t.groups[0].qtyUnit, 'M/D');
  assert.equal(t.groups[1].qtyUnit, null);
  assert.deepEqual(t.groups[1].rows.map((r) => r.no), [1, 2, 3]);
  assert.deepEqual(t.mdPrices, [300000]);
});

test('adjust modes', () => {
  for (const [mode, unit, total] of [
    ['floor', 1000000, 19000000], ['ceil', 1000000, 20000000], ['round', 10000, 19550000], ['none', 1000000, 19547000],
  ]) {
    const q = sampleQuote();
    q.pricing.adjust = { ...q.pricing.adjust, mode, unit };
    assert.equal(computeTotals(q).totalWon, total);
  }
  const q = sampleQuote();
  q.pricing.adjust = { mode: 'manual', unit: 1000000, manualTotal: 19000000, label: '조정' };
  const t = computeTotals(q);
  assert.equal(t.totalWon, 19000000);
  assert.equal(t.adjustWon, -547000);
  assert.equal(t.subtotalWon, 19000000);
  assert.equal(t.roundedUp, false);
});

test('decimal quantity and non-thousand price', () => {
  const q = sampleQuote();
  q.groups[1].rows = [
    { ...q.groups[1].rows[0], qtyMilli: 2500, price: 400500 },
    { ...q.groups[1].rows[1], qtyMilli: 500, price: 3001000 },
  ];
  const t = computeTotals(q);
  assert.equal(t.groups[1].rows[0].amountUnits, 1001);
  assert.equal(t.groups[1].rows[0].needsRound, true);
  assert.equal(t.groups[1].rows[1].amountUnits, 1501);
});

test('detail unit won', () => {
  const q = sampleQuote();
  q.pricing.detailUnit = 1;
  const t = computeTotals(q);
  assert.equal(t.groups[0].rows[0].amountUnits, 3000000);
  assert.equal(t.directWon, 17770000);
});

test('decimal rates and ties', () => {
  const q = sampleQuote();
  q.pricing.mgmtRate = 2.5;
  q.pricing.profitRate = 0;
  const t = computeTotals(q);
  assert.equal(t.mgmtWon, 444250);
  assert.equal(t.profitWon, 0);
});

test('empty and missing', () => {
  const q = sampleQuote();
  q.groups = [];
  const t = computeTotals(q);
  assert.equal(t.totalWon, 0);
  assert.equal(t.cost.marginPct, null);
  const q2 = sampleQuote();
  q2.groups[0].rows[0].price = null;
  assert.equal(computeTotals(q2).groups[0].rows[0].amountUnits, null);
});

test('notes rows do not count', () => {
  const q = sampleQuote();
  q.groups[0].rows.splice(1, 0, { id: 'n1', kind: 'note', text: '설명' });
  const t = computeTotals(q);
  assert.equal(t.directWon, 17770000);
  assert.deepEqual(t.groups[0].rows.map((r) => r.no), [1, null, 2]);
});

test('cost and margin', () => {
  const q = sampleQuote();
  q.groups[1].rows[0].cost = { unitCost: 4900000, parts: null };
  q.groups[1].rows[2].cost = {
    unitCost: null,
    parts: { material: 300000, machining: 400000, purchased: 0, assembly: 45000, outsourced: 0, expense: 0 },
  };
  const t = computeTotals(q);
  assert.equal(t.groups[1].rows[0].costPct, 76.6);
  assert.equal(t.groups[1].rows[2].costWon, 2980000);
  assert.equal(t.groups[1].rows[2].costPct, 95.5);
  assert.equal(t.cost.enteredWon, 7880000);
  assert.equal(t.cost.missingCount, 3);
  assert.equal(t.cost.profitWon, 12120000);
  assert.equal(t.cost.marginPct, 60.6);
  assert.deepEqual(nego(t, 19000000), { adjustWon: -547000, profitWon: 11120000, marginPct: 58.5, costPct: 41.5 });
});

test('overflow', () => {
  const q = sampleQuote();
  q.groups[1].rows[0].qtyMilli = 1000000000;
  q.groups[1].rows[0].price = 9999999000;
  assert.equal(computeTotals(q).overflow, true);
});

test('resolveNotes', () => {
  const q = sampleQuote();
  let r = resolveNotes(q, computeTotals(q));
  assert.match(r.lines[0], /단가는 300,000원\/일/);
  assert.equal(r.placeholder, 'filled');
  q.groups[0].rows[1].price = 320000;
  r = resolveNotes(q, computeTotals(q));
  assert.equal(r.placeholder, 'multi');
  assert.match(r.lines[0], /\{M\/D단가\}/);
});

// ---------------------------------------------------------------------------------------------------------------------
// the shape of the totals

test('Q1: the whole totals object, key by key', () => {
  const row = (id, no, kind, qtyMilli, unit, specText, priceWon, amountUnits) => ({
    id, no, kind, qtyMilli, unit, specText, priceWon, amountUnits, amountWon: amountUnits * 1000,
    needsRound: false, costWon: null, costPct: null,
  });
  const t = computeTotals(sampleQuote());
  assert.deepEqual(t, {
    detailUnit: 1000,
    overflow: false,
    groups: [
      {
        id: 'g1', no: 1, name: '설계', subtotalUnits: 4800, subtotalWon: 4800000,
        qtySumMilli: 16000, qtyUnit: 'M/D', costWon: 0, costMissing: 2,
        rows: [
          row('r1', 1, 'md', 10000, 'M/D', '2인 5일', 300000, 3000),
          row('r2', 2, 'md', 6000, 'M/D', '1인 6일', 300000, 1800),
        ],
      },
      {
        id: 'g2', no: 2, name: '제작', subtotalUnits: 12970, subtotalWon: 12970000,
        qtySumMilli: null, qtyUnit: null, costWon: 0, costMissing: 3,
        rows: [
          row('r3', 1, 'item', 1000, '식', 'L=18m', 6400000, 6400),
          row('r4', 2, 'item', 3000, 'SET', '3.7kW 모터', 1150000, 3450),
          row('r5', 3, 'item', 4000, 'EA', 'SS400 □100', 780000, 3120),
        ],
      },
    ],
    directWon: 17770000,
    safetyWon: 0,
    mgmtWon: 533100,
    profitWon: 1243900,
    sumWon: 19547000,
    adjustWon: 453000,
    subtotalWon: 19547000,
    totalWon: 20000000,
    roundedUp: true,
    cost: { enteredWon: 0, missingCount: 5, profitWon: 20000000, marginPct: 100, costPct: 0 },
    basis: { confirmedWon: 4800000, estimatedWon: 12970000, assumedWon: 0, softPct: 73 },
    mdPrices: [300000],
  });
  assert.deepEqual(Object.keys(t), TOTALS_KEYS);
  assert.deepEqual(Object.keys(t.cost), ['enteredWon', 'missingCount', 'profitWon', 'marginPct', 'costPct']);
  assert.deepEqual(Object.keys(t.basis), ['confirmedWon', 'estimatedWon', 'assumedWon', 'softPct']);
  for (const group of t.groups) {
    assert.deepEqual(Object.keys(group), GROUP_KEYS);
    for (const line of group.rows) assert.deepEqual(Object.keys(line), ROW_KEYS);
  }
});

test('a quote without groups: zeros, nulls and no error', () => {
  const q = sampleQuote();
  q.groups = [];
  assert.deepEqual(computeTotals(q), emptyTotals());
  q.pricing.detailUnit = 1;
  assert.deepEqual(computeTotals(q), { ...emptyTotals(), detailUnit: 1 });
});

test('a note row is listed with nulls and the same keys as any row', () => {
  const t = totalsOf([newNoteRow('설명'), item({ price: 1000 })]);
  assert.deepEqual(t.groups[0].rows[0], {
    id: t.groups[0].rows[0].id, no: null, kind: 'note', qtyMilli: null, unit: '', specText: '', priceWon: null,
    amountUnits: null, amountWon: null, needsRound: false, costWon: null, costPct: null,
  });
  assert.deepEqual(Object.keys(t.groups[0].rows[0]), ROW_KEYS);
  assert.equal(t.groups[0].rows[1].no, 1);
});

test('groups are numbered 1, 2, 3 and rows 1, 2, 3 inside each group, notes left out', () => {
  const t = computeTotals(quoteOf([
    groupOf('a', [item({ id: 'a1' }), newNoteRow('설명'), md({ id: 'a2' }), newNoteRow('설명'), item({ id: 'a3' })]),
    groupOf('b', []),
    groupOf('c', [newNoteRow('설명'), item({ id: 'c1' })]),
  ]));
  assert.deepEqual(t.groups.map((g) => [g.id, g.no]), [['a', 1], ['b', 2], ['c', 3]]);
  assert.deepEqual(t.groups[0].rows.map((r) => r.no), [1, null, 2, null, 3]);
  assert.deepEqual(t.groups[0].rows.map((r) => r.kind), ['item', 'note', 'md', 'note', 'item']);
  assert.deepEqual(t.groups[2].rows.map((r) => r.no), [null, 1]);
  assert.deepEqual(t.groups.map((g) => g.name), ['시험 그룹 a', '시험 그룹 b', '시험 그룹 c']);
});

test('only pricing and groups are read (a revision snapshot can be totalled as it is)', () => {
  const q = sampleQuote();
  assert.deepEqual(computeTotals({ pricing: q.pricing, groups: q.groups }), computeTotals(q));
});

// ---------------------------------------------------------------------------------------------------------------------
// row amounts

test('row amount = quantity x price in detail units, rounded like Excel ROUND', () => {
  // [qtyMilli, price (won), detailUnit] -> [amountUnits, amountWon, needsRound]
  const cases = [
    [[3000, 1150000, 1000], [3450, 3450000, false]],
    [[2500, 1150000, 1000], [2875, 2875000, true]],
    [[3000, 1150500, 1000], [3452, 3452000, true]],     // 3,451.5 -> 3,452
    [[3000, 1150500, 1], [3451500, 3451500, false]],
    [[2500, 1150500, 1], [2876250, 2876250, true]],
    [[333, 1000, 1], [333, 333, true]],
    [[1, 499, 1], [0, 0, true]],                        // 0.499 -> 0
    [[1, 500, 1], [1, 1, true]],                        // 0.5 -> 1
    [[700, 45000, 1000], [32, 32000, true]],            // 31.5 -> 32 (the case of the hand-over notes)
    [[1000, 1499, 1000], [1, 1000, true]],              // 1.499 -> 1
    [[1000, 1500, 1000], [2, 2000, true]],              // 1.5 -> 2
    [[-500, 3001000, 1000], [-1501, -1501000, true]],   // -1,500.5 -> -1,501: half away from zero
    [[500, -3001000, 1000], [-1501, -1501000, true]],
    [[-2000, -1500, 1000], [3, 3000, true]],
    [[-3000, 1000, 1000], [-3, -3000, false]],
    [[1000, 999999999999000, 1000], [999999999999, 999999999999000, false]],
  ];
  for (const [[qtyMilli, price, detailUnit], [amountUnits, amountWon, needsRound]] of cases) {
    const line = totalsOf([item({ qtyMilli, price })], { detailUnit }).groups[0].rows[0];
    const label = `${qtyMilli} x ${price} in ${detailUnit}`;
    assert.equal(line.amountUnits, amountUnits, label);
    assert.equal(line.amountWon, amountWon, label);
    assert.equal(line.needsRound, needsRound, label);
    assert.equal(line.qtyMilli, qtyMilli, label);
    assert.equal(line.priceWon, price, label);
  }
});

test('a row is priced when quantity and price are both there - zero counts, null does not', () => {
  const t = totalsOf([
    item({ id: 'a', qtyMilli: 0, price: 100000 }),
    item({ id: 'b', qtyMilli: 3000, price: 0 }),
    item({ id: 'c', qtyMilli: null, price: 100000 }),
    item({ id: 'd', qtyMilli: 2500, price: null }),
    md({ id: 'e', people: null, daysMilli: 5000 }),
    md({ id: 'f', people: 0, daysMilli: 5000 }),
    item({ id: 'g', qtyMilli: 2000, price: 7000 }),
  ]);
  const lines = t.groups[0].rows;
  assert.deepEqual(lines.map((r) => r.amountUnits), [0, 0, null, null, null, 0, 14]);
  assert.deepEqual(lines.map((r) => r.amountWon), [0, 0, null, null, null, 0, 14000]);
  assert.deepEqual(lines.map((r) => r.no), [1, 2, 3, 4, 5, 6, 7], 'unpriced rows keep their number');
  assert.deepEqual(lines.map((r) => r.qtyMilli), [0, 3000, null, 2500, null, 0, 2000]);
  assert.deepEqual(lines.map((r) => r.priceWon), [100000, 0, 100000, null, 300000, 300000, 7000]);
  assert.deepEqual(lines.map((r) => r.needsRound), [false, false, false, false, false, false, false]);
  assert.equal(t.groups[0].subtotalUnits, 14);
  assert.equal(t.groups[0].costMissing, 4, 'the priced rows a, b, f, g have no cost');
  assert.equal(t.cost.missingCount, 4);
});

test('an unpriced row never asks for rounding, whatever its quantity or price', () => {
  const t = totalsOf([item({ qtyMilli: 2500, price: null }), item({ qtyMilli: null, price: 1500 })]);
  assert.deepEqual(t.groups[0].rows.map((r) => r.needsRound), [false, false]);
});

test('M/D row amount uses people x days', () => {
  const t = totalsOf([md({ people: 3, daysMilli: 2500 }), md({ id: 'm2', people: 2, daysMilli: 333, price: 310000 })]);
  const [a, b] = t.groups[0].rows;
  assert.deepEqual([a.qtyMilli, a.unit, a.specText, a.priceWon, a.amountUnits, a.needsRound],
    [7500, 'M/D', '3인 2.5일', 300000, 2250, true]);
  assert.deepEqual([b.qtyMilli, b.specText, b.amountUnits, b.amountWon, b.needsRound],
    [666, '2인 0.333일', 206, 206000, true]);   // 0.666 x 310 = 206.46
});

// ---------------------------------------------------------------------------------------------------------------------
// groups

test('a lump group (one 1식 row) totals like any group', () => {
  const q = sampleQuote();
  const row = newItemRow({ id: 'r6', name: '현장 가설', spec: '작업 발판 외', qtyMilli: 1000, unit: '식', price: 1700000 });
  q.groups.push({ id: 'g3', name: '현장 가설', spec: '작업 발판 외', remark: '', lump: true, rows: [row] });
  const t = computeTotals(q);
  assert.deepEqual(t.groups[2], {
    id: 'g3', no: 3, name: '현장 가설', subtotalUnits: 1700, subtotalWon: 1700000,
    qtySumMilli: 1000, qtyUnit: '식', costWon: 0, costMissing: 1,
    rows: [{
      id: 'r6', no: 1, kind: 'item', qtyMilli: 1000, unit: '식', specText: '작업 발판 외', priceWon: 1700000,
      amountUnits: 1700, amountWon: 1700000, needsRound: false, costWon: null, costPct: null,
    }],
  });
  assert.deepEqual([t.directWon, t.mgmtWon, t.profitWon, t.sumWon, t.totalWon, t.adjustWon, t.roundedUp],
    [19470000, 584100, 1362900, 21417000, 21000000, -417000, false]);
  q.groups[2].lump = false;
  assert.deepEqual(computeTotals(q), t, 'the lump flag itself changes nothing');
});

test('a negative price row lowers the subtotal', () => {
  const q = sampleQuote();
  q.groups[1].rows.push(newItemRow({ id: 'r6', name: '시험 품목 A', qtyMilli: 1000, unit: '식', price: -470000 }));
  const t = computeTotals(q);
  assert.deepEqual(t.groups[1].rows[3], {
    id: 'r6', no: 4, kind: 'item', qtyMilli: 1000, unit: '식', specText: '', priceWon: -470000,
    amountUnits: -470, amountWon: -470000, needsRound: false, costWon: null, costPct: null,
  });
  assert.equal(t.groups[1].subtotalUnits, 12500);
  assert.equal(t.groups[1].subtotalWon, 12500000);
  assert.deepEqual([t.directWon, t.mgmtWon, t.profitWon, t.sumWon, t.totalWon, t.adjustWon, t.roundedUp],
    [17300000, 519000, 1211000, 19030000, 19000000, -30000, false]);
  assert.equal(t.overflow, false);
});

test('a group whose rows are all notes has subtotal 0 and no quantity unit', () => {
  const t = computeTotals(quoteOf([
    groupOf('a', [newNoteRow('설명 하나'), newNoteRow('설명 둘')]),
    groupOf('b', []),
  ]));
  for (const group of t.groups) {
    assert.equal(group.subtotalUnits, 0);
    assert.equal(group.subtotalWon, 0);
    assert.equal(group.qtySumMilli, null);
    assert.equal(group.qtyUnit, null);
    assert.equal(group.costWon, 0);
    assert.equal(group.costMissing, 0);
  }
  assert.deepEqual(t.groups[0].rows.map((r) => [r.no, r.amountUnits]), [[null, null], [null, null]]);
  assert.deepEqual(t.groups[1].rows, []);
  assert.equal(t.totalWon, 0);
});

test('quantity sum of a group: only when every priced row has the same unit', () => {
  const sums = (rows) => {
    const [group] = totalsOf(rows).groups;
    return [group.qtySumMilli, group.qtyUnit];
  };
  const priced = (unit, qtyMilli, init = {}) => item({ unit, qtyMilli, price: 1000, ...init });
  assert.deepEqual(sums([priced('EA', 2500), priced('EA', 500)]), [3000, 'EA']);
  assert.deepEqual(sums([priced('EA', 2000), priced('SET', 1000)]), [null, null]);
  assert.deepEqual(sums([priced(' EA', 2000), priced('EA ', 1000)]), [3000, 'EA'], 'compared after trim');
  assert.deepEqual(sums([priced('ea', 2000), priced('EA', 1000)]), [null, null], 'letter case matters');
  assert.deepEqual(sums([priced('M/D', 2000), md({ people: 2, daysMilli: 1500 })]), [5000, 'M/D']);
  assert.deepEqual(sums([priced('EA', 2000), newNoteRow('설명'), priced('EA', -500)]), [1500, 'EA']);
  assert.deepEqual(sums([priced('EA', 2000), priced('SET', 9000, { price: null })]), [2000, 'EA'],
    'a row without price takes no part');
  assert.deepEqual(sums([priced('EA', 2000), priced('EA', null)]), [2000, 'EA']);
  assert.deepEqual(sums([priced('EA', 9000, { price: null })]), [null, null], 'no priced row at all');
  assert.deepEqual(sums([priced('', 2000), priced('  ', 1000)]), [3000, ''], 'rows without unit share the unit ""');
  assert.deepEqual(sums([priced('EA', 0)]), [0, 'EA']);
});

// ---------------------------------------------------------------------------------------------------------------------
// mark-ups

test('mark-ups: direct x rate / 100, rounded to whole won, both on the same base', () => {
  const marks = (mgmtRate, profitRate, price = 17770000) => {
    const t = totalsOf([item({ price })], { mgmtRate, profitRate, detailUnit: 1 });
    return [t.directWon, t.mgmtWon, t.profitWon, t.sumWon];
  };
  assert.deepEqual(marks(3, 7), [17770000, 533100, 1243900, 19547000]);
  assert.deepEqual(marks(2.675, 0.125), [17770000, 475348, 22213, 18267561]);   // 475,347.5 and 22,212.5
  assert.deepEqual(marks(0.7, 0, 2684387500), [2684387500, 18790713, 0, 2703178213]);   // 18,790,712.5
  assert.deepEqual(marks(2.5, 0.5, 100), [100, 3, 1, 104]);                      // 2.5 -> 3, 0.5 -> 1
  assert.deepEqual(marks(2.5, 0.5, -100), [-100, -3, -1, -104], 'half away from zero below zero');
  assert.deepEqual(marks(-3, 7, 1000), [1000, -30, 70, 1040]);
  assert.deepEqual(marks(100, 250, 1234), [1234, 1234, 3085, 5553]);
  assert.deepEqual(marks(0.001, 0.001, 50000000), [50000000, 500, 500, 50001000]);
});

test('안전관리비: direct x rate / 100 in whole won, on the same base as the others; null means no such line', () => {
  const marks = (safetyRate, price = 17770000) => {
    const t = totalsOf([item({ price })], { safetyRate, mgmtRate: 3, profitRate: 7, detailUnit: 1 });
    return [t.directWon, t.safetyWon, t.mgmtWon, t.profitWon, t.sumWon];
  };
  assert.deepEqual(marks(null), [17770000, 0, 533100, 1243900, 19547000]);
  assert.deepEqual(marks(3), [17770000, 533100, 533100, 1243900, 20080100], 'no mark-up is taken on another one');
  assert.deepEqual(marks(2.675), [17770000, 475348, 533100, 1243900, 20022348]);   // 475,347.5
  assert.deepEqual(marks(0), [17770000, 0, 533100, 1243900, 19547000]);
  assert.deepEqual(marks(2.5, 100), [100, 3, 3, 7, 113]);
  assert.deepEqual(marks(2.5, -100), [-100, -3, -3, -7, -113], 'half away from zero below zero');
  assert.deepEqual(marks(-2, 1000), [1000, -20, 30, 70, 1080]);

  // the adjusted total starts from the sum with 안전관리비
  const q = sampleQuote();
  q.pricing.safetyRate = 3;
  const t = computeTotals(q);
  assert.deepEqual([t.safetyWon, t.sumWon, t.subtotalWon, t.totalWon, t.adjustWon, t.roundedUp],
    [533100, 20080100, 20080100, 20000000, -80100, false]);
  q.pricing.adjust = { mode: 'floor', unit: 10000, manualTotal: null, label: '조정' };
  assert.deepEqual([computeTotals(q).totalWon, computeTotals(q).adjustWon], [20080000, -100]);

  // an older file without the key, and a value that is no number, mean no 안전관리비
  for (const bad of [undefined, NaN, Infinity, '3', {}, true]) {
    const old = sampleQuote();
    old.pricing.safetyRate = bad;
    if (bad === undefined) delete old.pricing.safetyRate;
    const figures = computeTotals(old);
    assert.deepEqual([figures.safetyWon, figures.sumWon, figures.overflow], [0, 19547000, false], String(bad));
  }
});

test('rate 0 for both mark-ups', () => {
  const q = sampleQuote();
  q.pricing.mgmtRate = 0;
  q.pricing.profitRate = 0;
  const t = computeTotals(q);
  assert.deepEqual([t.directWon, t.mgmtWon, t.profitWon, t.sumWon, t.subtotalWon, t.totalWon, t.adjustWon],
    [17770000, 0, 0, 17770000, 17770000, 18000000, 230000]);
  assert.equal(t.roundedUp, true);
});

test('a rate that is not a finite number counts as 0', () => {
  for (const bad of [null, undefined, NaN, Infinity, -Infinity, '3', {}, true]) {
    const q = sampleQuote();
    q.pricing.mgmtRate = bad;
    const t = computeTotals(q);
    assert.deepEqual([t.mgmtWon, t.profitWon, t.sumWon, t.totalWon], [0, 1243900, 19013900, 19000000], String(bad));
    assert.equal(t.overflow, false);
    q.pricing.mgmtRate = 3;
    q.pricing.profitRate = bad;
    assert.deepEqual([computeTotals(q).mgmtWon, computeTotals(q).profitWon], [533100, 0], String(bad));
  }
  const q = sampleQuote();
  delete q.pricing.mgmtRate;
  delete q.pricing.profitRate;
  assert.equal(computeTotals(q).sumWon, 17770000);
});

// ---------------------------------------------------------------------------------------------------------------------
// the adjusted total

test('round, floor and ceil at every unit', () => {
  // sum of Q1 = 19,547,000
  const cases = [
    ['round', 1000, 19547000, false], ['round', 10000, 19550000, true], ['round', 100000, 19500000, false],
    ['round', 1000000, 20000000, true],
    ['floor', 1000, 19547000, false], ['floor', 10000, 19540000, false], ['floor', 100000, 19500000, false],
    ['floor', 1000000, 19000000, false],
    ['ceil', 1000, 19547000, false], ['ceil', 10000, 19550000, true], ['ceil', 100000, 19600000, true],
    ['ceil', 1000000, 20000000, true],
    ['none', 10000, 19547000, false],
  ];
  for (const [mode, unit, total, roundedUp] of cases) {
    const q = sampleQuote();
    q.pricing.adjust = { ...q.pricing.adjust, mode, unit };
    const t = computeTotals(q);
    const label = `${mode} ${unit}`;
    assert.equal(t.totalWon, total, label);
    assert.equal(t.adjustWon, total - 19547000, label);
    assert.equal(t.sumWon, 19547000, label);
    assert.equal(t.subtotalWon, 19547000, label);
    assert.equal(t.roundedUp, roundedUp, label);
  }
});

test('an exact half rounds up; ceil moves a sum that is one won over', () => {
  const total = (price, mode) => totalsOf([item({ price })], { detailUnit: 1, adjust: { mode, unit: 1000000 } });
  assert.equal(total(19500000, 'round').totalWon, 20000000);
  assert.equal(total(19499999, 'round').totalWon, 19000000);
  assert.equal(total(19000001, 'ceil').totalWon, 20000000);
  assert.equal(total(19000000, 'ceil').totalWon, 19000000);
  assert.equal(total(19000000, 'ceil').roundedUp, false);
  assert.equal(total(19999999, 'floor').totalWon, 19000000);
});

test('a negative sum is rounded like Excel does: by its absolute value', () => {
  const total = (mode) => totalsOf([item({ price: -1500000 })], { adjust: { mode, unit: 1000000 } });
  assert.deepEqual([total('round').totalWon, total('round').adjustWon], [-2000000, -500000]);
  assert.deepEqual([total('floor').totalWon, total('floor').adjustWon], [-1000000, 500000]);
  assert.deepEqual([total('ceil').totalWon, total('ceil').adjustWon], [-2000000, -500000]);
  for (const mode of ['round', 'floor', 'ceil', 'none']) assert.equal(total(mode).roundedUp, false, mode);
});

test('manual adjust with manualTotal null behaves like mode none', () => {
  const none = sampleQuote();
  none.pricing.adjust = { mode: 'none', unit: 1000000, manualTotal: null, label: '조정' };
  const manual = sampleQuote();
  manual.pricing.adjust = { mode: 'manual', unit: 1000000, manualTotal: null, label: '조정' };
  const t = computeTotals(manual);
  assert.deepEqual(t, computeTotals(none));
  assert.deepEqual([t.totalWon, t.adjustWon, t.subtotalWon, t.roundedUp], [19547000, 0, 19547000, false]);
});

test('manual total: the printed subtotal follows the total, also for 0 and for a total above the sum', () => {
  const manual = (manualTotal) => {
    const q = sampleQuote();
    q.pricing.adjust = { mode: 'manual', unit: 1000, manualTotal, label: '조정' };
    const t = computeTotals(q);
    return [t.sumWon, t.totalWon, t.adjustWon, t.subtotalWon, t.roundedUp];
  };
  assert.deepEqual(manual(0), [19547000, 0, -19547000, 0, false]);
  assert.deepEqual(manual(21000000), [19547000, 21000000, 1453000, 21000000, false]);
  assert.deepEqual(manual(19547001), [19547000, 19547001, 1, 19547001, false], 'a manual total is never rounded');
  assert.deepEqual(manual(-1), [19547000, -1, -19547001, -1, false]);
});

test('a manual total left in the file is ignored by the other modes', () => {
  const q = sampleQuote();
  q.pricing.adjust = { mode: 'round', unit: 1000000, manualTotal: 12345, label: '조정' };
  assert.equal(computeTotals(q).totalWon, 20000000);
  q.pricing.adjust.mode = 'none';
  assert.equal(computeTotals(q).totalWon, 19547000);
});

// ---------------------------------------------------------------------------------------------------------------------
// cost and margin

test('row cost: unit cost or the sum of the cost parts, times the quantity', () => {
  const noParts = { material: null, machining: null, purchased: null, assembly: null, outsourced: null, expense: null };
  const t = totalsOf([
    item({ id: 'a', qtyMilli: 2500, price: 1000000, cost: { unitCost: 333333, parts: null } }),
    item({
      id: 'b', price: 200000,
      cost: { unitCost: 999, parts: { ...noParts, material: 120000, purchased: 30500 } },
    }),
    item({ id: 'c', qtyMilli: 2000, price: 100000, cost: { unitCost: null, parts: null } }),
    item({ id: 'd', qtyMilli: 2000, price: null, cost: { unitCost: 40000, parts: null } }),
    item({ id: 'e', qtyMilli: null, price: 50000, cost: { unitCost: 40000, parts: null } }),
    item({ id: 'f', price: 0, cost: { unitCost: 70000, parts: null } }),
    item({ id: 'g', price: -30000, cost: { unitCost: 10000, parts: null } }),
    item({ id: 'h', qtyMilli: 3000, price: 90000, cost: { unitCost: 0, parts: null } }),
    md({ id: 'i', people: 2, daysMilli: 1500, cost: { unitCost: null, parts: noParts } }),
    item({ id: 'j', price: 100000 }),
    newNoteRow('설명'),
  ]);
  const lines = Object.fromEntries(t.groups[0].rows.map((r) => [r.id, [r.amountWon, r.costWon, r.costPct]]));
  assert.deepEqual(lines.a, [2500000, 833333, 33.3], '2.5 x 333,333 = 833,332.5 -> 833,333');
  assert.deepEqual(lines.b, [200000, 150500, 75.3], 'parts win over a stale unit cost; 75.25 % -> 75.3');
  assert.deepEqual(lines.c, [200000, null, null], 'an empty cost record is no cost');
  assert.deepEqual(lines.d, [null, 80000, null], 'cost without a price: counted, but no ratio');
  assert.deepEqual(lines.e, [null, null, null], 'no quantity, no cost amount');
  assert.deepEqual(lines.f, [0, 70000, null], 'no ratio against an amount of 0');
  assert.deepEqual(lines.g, [-30000, 10000, null], 'no ratio against a negative amount');
  assert.deepEqual(lines.h, [270000, 0, 0], 'a cost of 0 is an entered cost');
  assert.deepEqual(lines.i, [900000, 0, 0], 'parts that are all empty add up to 0');
  assert.deepEqual(lines.j, [100000, null, null]);
  const [group] = t.groups;
  assert.equal(group.subtotalWon, 4140000);
  assert.equal(group.costWon, 1143833);
  assert.equal(group.costMissing, 2, 'c and j: priced, no cost');
  assert.deepEqual(t.cost, { enteredWon: 1143833, missingCount: 2, profitWon: 2996167, marginPct: 72.4, costPct: 27.6 });
});

test('row cost ratio rounds to one decimal, half away from zero', () => {
  const ratio = (price, unitCost) => (
    totalsOf([item({ price, cost: { unitCost, parts: null } })], { detailUnit: 1 }).groups[0].rows[0].costPct
  );
  assert.equal(ratio(6400000, 4900000), 76.6);   // 76.5625
  assert.equal(ratio(2000, 245), 12.3);          // 12.25 -> 12.3
  assert.equal(ratio(2000, 249), 12.5);          // 12.45 -> 12.5
  assert.equal(ratio(2000, 244), 12.2);
  assert.equal(ratio(2000, -245), -12.3);        // -12.25 -> -12.3
  assert.equal(ratio(1000, 1000), 100);
  assert.equal(ratio(1000, 1001), 100.1);
  assert.equal(ratio(1000, 1060), 106);
  assert.equal(ratio(3, 1), 33.3);
  assert.equal(ratio(3, 2), 66.7);
  assert.equal(ratio(1, 12345), 1234500);
});

test('row cost uses the M/D quantity and keeps decimals of the quantity', () => {
  const t = totalsOf([
    md({ people: 3, daysMilli: 2500, cost: { unitCost: 201333, parts: null } }),
    item({ qtyMilli: 1, price: 1000000, cost: { unitCost: 1499, parts: null } }),
    item({ id: 'i2', qtyMilli: 1, price: 1000000, cost: { unitCost: 1500, parts: null } }),
    item({ id: 'i3', qtyMilli: -1, price: 1000000, cost: { unitCost: 1500, parts: null } }),
  ]);
  assert.deepEqual(t.groups[0].rows.map((r) => r.costWon), [1509998, 1, 2, -2]);   // 7.5 x 201,333 = 1,509,997.5
});

test('group and quote cost: entered costs add up, priced rows without cost are counted', () => {
  const cost = (unitCost) => ({ unitCost, parts: null });
  const t = computeTotals(quoteOf([
    groupOf('a', [item({ id: 'a1', price: 5000, cost: cost(3000) }), item({ id: 'a2', price: 5000 })]),
    groupOf('b', [item({ id: 'b1', price: 5000 }), md({ id: 'b2', people: 1, daysMilli: 1000 }), newNoteRow('설명')]),
    groupOf('c', [item({ id: 'c1', qtyMilli: 2000, price: 5000, cost: cost(4000) })]),
    groupOf('d', []),
  ], { detailUnit: 1 }));
  assert.deepEqual(t.groups.map((g) => [g.costWon, g.costMissing]), [[3000, 1], [0, 2], [8000, 0], [0, 0]]);
  assert.deepEqual(t.cost, { enteredWon: 11000, missingCount: 3, profitWon: 314000, marginPct: 96.6, costPct: 3.4 });
});

test('margin and cost ratio of the quote are null when the total is not above 0', () => {
  const costed = (manualTotal) => {
    const q = sampleQuote();
    q.groups[1].rows[0].cost = { unitCost: 4900000, parts: null };
    q.pricing.adjust = { mode: 'manual', unit: 1000, manualTotal, label: '조정' };
    return computeTotals(q).cost;
  };
  assert.deepEqual(costed(0), { enteredWon: 4900000, missingCount: 4, profitWon: -4900000, marginPct: null, costPct: null });
  assert.deepEqual(costed(-1000), { enteredWon: 4900000, missingCount: 4, profitWon: -4901000, marginPct: null, costPct: null });
  assert.deepEqual(costed(4000000), { enteredWon: 4900000, missingCount: 4, profitWon: -900000, marginPct: -22.5, costPct: 122.5 });
  assert.deepEqual(costed(4900000), { enteredWon: 4900000, missingCount: 4, profitWon: 0, marginPct: 0, costPct: 100 });
});

// ---------------------------------------------------------------------------------------------------------------------
// basis and M/D prices

test('basis: amounts by basis and the share of estimated + assumed in the direct sum', () => {
  const q = sampleQuote();
  assert.deepEqual(computeTotals(q).basis, { confirmedWon: 4800000, estimatedWon: 12970000, assumedWon: 0, softPct: 73 });
  q.groups[1].rows[1].basis = 'assumed';
  assert.deepEqual(computeTotals(q).basis,
    { confirmedWon: 4800000, estimatedWon: 9520000, assumedWon: 3450000, softPct: 73 });
  q.groups[1].rows[0].basis = 'confirmed';
  assert.deepEqual(computeTotals(q).basis,
    { confirmedWon: 11200000, estimatedWon: 3120000, assumedWon: 3450000, softPct: 37 });
  for (const group of q.groups) for (const row of group.rows) row.basis = 'confirmed';
  assert.deepEqual(computeTotals(q).basis, { confirmedWon: 17770000, estimatedWon: 0, assumedWon: 0, softPct: 0 });
  for (const group of q.groups) for (const row of group.rows) row.basis = 'assumed';
  assert.deepEqual(computeTotals(q).basis, { confirmedWon: 0, estimatedWon: 0, assumedWon: 17770000, softPct: 100 });
});

test('basis: rows without amount take no part; no share when the direct sum is not above 0', () => {
  const t = totalsOf([
    item({ id: 'a', price: 3000, basis: 'confirmed' }),
    item({ id: 'b', price: 1000, basis: 'estimated' }),
    item({ id: 'c', price: null, basis: 'assumed' }),
    item({ id: 'd', qtyMilli: null, price: 9000, basis: 'assumed' }),
    newNoteRow('설명'),
  ], { detailUnit: 1 });
  assert.deepEqual(t.basis, { confirmedWon: 3000, estimatedWon: 1000, assumedWon: 0, softPct: 25 });
  const minus = totalsOf([item({ price: -3000, basis: 'estimated' })], { detailUnit: 1 });
  assert.deepEqual(minus.basis, { confirmedWon: 0, estimatedWon: -3000, assumedWon: 0, softPct: null });
  const zero = totalsOf([item({ price: 0, basis: 'estimated' })], { detailUnit: 1 });
  assert.equal(zero.basis.softPct, null);
  const third = totalsOf([item({ price: 2000, basis: 'confirmed' }), item({ price: 1000, basis: 'assumed' })]);
  assert.equal(third.basis.softPct, 33.3);
});

test('mdPrices: the distinct prices of M/D rows, ascending', () => {
  const prices = (rows) => totalsOf(rows).mdPrices;
  assert.deepEqual(prices([]), []);
  assert.deepEqual(prices([item({ unit: 'M/D', price: 123000 })]), [], 'an item row is not an M/D row');
  assert.deepEqual(prices([md({ people: 1, daysMilli: 1000 }), md({ people: 2, daysMilli: 1000 })]), [300000]);
  assert.deepEqual(prices([
    md({ people: 1, daysMilli: 1000, price: 320000 }),
    md({ people: 1, daysMilli: 1000 }),
    md({ price: 1250000 }),                      // no people and days yet: its price still counts
    md({ people: 1, daysMilli: 1000, price: null }),
    md({ people: 1, daysMilli: 1000, price: 320000 }),
    md({ people: 1, daysMilli: 1000, price: 90000 }),
  ]), [90000, 300000, 320000, 1250000]);
  assert.deepEqual(prices([md({ price: 0 })]), [0]);
});

// ---------------------------------------------------------------------------------------------------------------------
// very large numbers

test('amounts of exactly MAX_WON are still in range', () => {
  const q = quoteOf([groupOf('g', [
    item({ price: MAX_WON, cost: { unitCost: MAX_WON, parts: null } }),
    md({ people: MAX_SAFE, daysMilli: 1, price: 0 }),
  ])], { detailUnit: 1 });
  const t = computeTotals(normalised(q));
  assert.equal(t.overflow, false);
  assert.deepEqual([t.groups[0].rows[0].amountWon, t.groups[0].subtotalWon, t.directWon, t.sumWon, t.totalWon],
    [MAX_WON, MAX_WON, MAX_WON, MAX_WON, MAX_WON]);
  assert.deepEqual([t.groups[0].rows[0].costWon, t.groups[0].costWon, t.cost.enteredWon, t.cost.profitWon],
    [MAX_WON, MAX_WON, MAX_WON, 0]);
  assert.equal(t.groups[0].rows[1].qtyMilli, MAX_SAFE);
  assert.deepEqual(outOfRange(t), []);
});

test('overflow: any amount beyond MAX_WON, any quantity beyond exact whole numbers, a rate too large to use', () => {
  const H = 600000000000000;   // two of these exceed MAX_WON, one does not
  const one = (init) => item({ id: 'x', ...init });
  const two = (first, second, pricing) => quoteOf([
    groupOf('a', first.map((init, i) => item({ id: `a${i}`, ...init }))),
    groupOf('b', second.map((init, i) => item({ id: `b${i}`, ...init }))),
  ], { detailUnit: 1, ...pricing });
  const cost = (unitCost) => ({ unitCost, parts: null });
  const parts = (material, machining) => ({
    unitCost: null,
    parts: { material, machining, purchased: null, assembly: null, outsourced: null, expense: null },
  });
  // [what is too large, quote, paths of the totals that are out of range]
  const cases = [
    ['a price', quoteOf([groupOf('g', [one({ qtyMilli: 1, price: MAX_WON + 1 })])], { detailUnit: 1 }),
      ['groups[0].rows[0].priceWon']],
    ['row amounts', quoteOf([groupOf('g', [
      one({ qtyMilli: 2000, price: 500000000000000 }), item({ id: 'y', qtyMilli: 2000, price: -500000000000000 }),
    ])], { detailUnit: 1 }), ['groups[0].rows[0].amountWon', 'groups[0].rows[1].amountWon']],
    ['subtotals', two(
      [{ price: H, basis: 'confirmed' }, { price: H, basis: 'estimated' }],
      [{ price: -H, basis: 'confirmed' }, { price: -H, basis: 'estimated' }],
    ), ['groups[0].subtotalWon', 'groups[1].subtotalWon']],
    ['the direct sum', two([{ price: H, basis: 'confirmed' }], [{ price: H }], { mgmtRate: -50 }), ['directWon']],
    ['관리비', two([{ price: H }], [], { mgmtRate: 200, profitRate: -150 }), ['mgmtWon']],
    ['기업이윤', two([{ price: H }], [], { mgmtRate: -150, profitRate: 200 }), ['profitWon']],
    ['안전관리비', two([{ price: H }], [], { safetyRate: 200, mgmtRate: -150 }), ['safetyWon']],
    ['the sum', two([{ price: 500000000000000 }], [], {
      mgmtRate: 50, profitRate: 50, adjust: { mode: 'manual', manualTotal: MAX_WON },
    }), ['sumWon']],
    // the cost of 1 won keeps the margin (total - cost) at exactly MAX_WON, which is still in range
    ['the total', two([{ price: 999999999600000, cost: cost(1) }], [], { adjust: { mode: 'round', unit: 1000000 } }),
      ['totalWon']],
    ['the adjustment', two([{ price: H }], [], { adjust: { mode: 'manual', manualTotal: -H } }), ['adjustWon']],
    ['a unit cost made of parts', two([{ qtyMilli: 1, price: 1000000, cost: parts(MAX_WON, 1) }], []), []],
    ['a unit cost', two([{ qtyMilli: 1, price: 1000000, cost: cost(MAX_WON + 1) }], []), []],
    ['row costs', two([
      { qtyMilli: 2000, price: 1000, cost: cost(500000000000000) },
      { qtyMilli: 2000, price: 1000, cost: cost(-500000000000000) },
    ], []), ['groups[0].rows[0].costWon', 'groups[0].rows[1].costWon']],
    ['group costs', two(
      [{ price: 1000, cost: cost(H) }, { price: 1000, cost: cost(H) }],
      [{ price: 1000, cost: cost(-H) }, { price: 1000, cost: cost(-H) }],
    ), ['groups[0].costWon', 'groups[1].costWon']],
    ['the entered cost', two([{ price: H / 2, cost: cost(H) }], [{ price: H / 2, cost: cost(H) }]),
      ['cost.enteredWon']],
    ['the margin', two([{ price: H, cost: cost(-H) }], []), ['cost.profitWon']],
    ['the confirmed amounts', two(
      [{ price: H, basis: 'confirmed' }, { price: -H, basis: 'estimated' }],
      [{ price: H, basis: 'confirmed' }, { price: -H, basis: 'assumed' }],
    ), ['basis.confirmedWon']],
    ['the estimated amounts', two(
      [{ price: H, basis: 'estimated' }, { price: -H, basis: 'confirmed' }],
      [{ price: H, basis: 'estimated' }, { price: -H, basis: 'assumed' }],
    ), ['basis.estimatedWon']],
    ['the assumed amounts', two(
      [{ price: H, basis: 'assumed' }, { price: -H, basis: 'confirmed' }],
      [{ price: H, basis: 'assumed' }, { price: -H, basis: 'estimated' }],
    ), ['basis.assumedWon']],
    ['an M/D quantity', quoteOf([groupOf('g', [md({ people: MAX_SAFE, daysMilli: 2000, price: 0 })])]),
      ['groups[0].qtySumMilli', 'groups[0].rows[0].qtyMilli']],
    ['a quantity sum', two([{ qtyMilli: MAX_SAFE, price: 0 }, { qtyMilli: MAX_SAFE, price: 0 }], []),
      ['groups[0].qtySumMilli']],
    ['관리비 요율', quoteOf([], { mgmtRate: 1e300 }), []],
    ['기업이윤 요율', quoteOf([], { profitRate: -1e300 }), []],
    ['안전관리비 요율', quoteOf([], { safetyRate: 1e300 }), []],
  ];
  for (const [what, quote, paths] of cases) {
    const t = computeTotals(normalised(quote));
    assert.equal(t.overflow, true, what);
    assert.deepEqual(outOfRange(t).sort(), [...paths].sort(), `${what}: nothing else is out of range`);
    eachNumber(t, (n, path) => assert.ok(Number.isFinite(n), `${what}: ${path} is ${n}`));
  }
});

test('a rate too large to use counts as 0, a large usable rate is applied exactly', () => {
  const q = quoteOf([groupOf('g', [item({ price: 1 })])], { detailUnit: 1, mgmtRate: 1e300, profitRate: 9000000000000 });
  const t = computeTotals(normalised(q));
  assert.deepEqual([t.directWon, t.mgmtWon, t.profitWon, t.sumWon, t.overflow], [1, 0, 90000000000, 90000000001, true]);
  q.pricing.mgmtRate = 3;
  assert.equal(computeTotals(normalised(q)).overflow, false);
});

test('sums stay exact when partial sums pass the range of exact doubles', () => {
  // ten rows of +MAX_WON, one row of 1 won, ten rows of -MAX_WON: plain double addition gives 2, not 1
  const up = Array.from({ length: 10 }, (_, i) => item({ id: `u${i}`, price: MAX_WON, cost: { unitCost: MAX_WON, parts: null } }));
  const down = Array.from({ length: 10 }, (_, i) => item({ id: `d${i}`, price: -MAX_WON, cost: { unitCost: -MAX_WON, parts: null } }));
  const one = item({ id: 'one', price: 1, cost: { unitCost: 1, parts: null } });
  const t = computeTotals(normalised(quoteOf([groupOf('g', [...up, one, ...down])], { detailUnit: 1 })));
  assert.deepEqual([t.groups[0].subtotalUnits, t.groups[0].subtotalWon, t.groups[0].costWon], [1, 1, 1]);
  assert.deepEqual([t.directWon, t.sumWon, t.totalWon, t.cost.enteredWon, t.basis.estimatedWon], [1, 1, 1, 1, 1]);
  assert.equal(t.overflow, false);
  // the same across groups, and for the quantity sum
  const groups = [...up, one, ...down].map((row, i) => groupOf(`g${i}`, [row]));
  const across = computeTotals(normalised(quoteOf(groups, { detailUnit: 1 })));
  assert.deepEqual([across.directWon, across.cost.enteredWon, across.overflow], [1, 1, false]);
  const qty = (n) => item({ id: `q${n}`, qtyMilli: n, price: 0 });
  const sums = totalsOf([qty(MAX_SAFE), qty(MAX_SAFE), qty(-MAX_SAFE), qty(-MAX_SAFE), qty(7)]);
  assert.deepEqual([sums.groups[0].qtySumMilli, sums.overflow], [7, false]);
});

test('absurd numbers never throw: every figure stays a finite number and overflow says so', () => {
  const big = { unitCost: MAX_SAFE, parts: Object.fromEntries(PART_KEYS.map((key) => [key, MAX_SAFE])) };
  const rows = [
    item({ id: 'a', qtyMilli: MAX_SAFE, price: MAX_SAFE, cost: big }),
    item({ id: 'b', qtyMilli: -MAX_SAFE, price: MAX_SAFE, cost: { unitCost: -MAX_SAFE, parts: null } }),
    md({ id: 'c', people: MAX_SAFE, daysMilli: MAX_SAFE, price: MAX_SAFE, cost: big }),
    md({ id: 'd', people: -MAX_SAFE, daysMilli: MAX_SAFE, price: -MAX_SAFE }),
    item({ id: 'e', qtyMilli: 1, price: 1 }),
  ];
  for (const detailUnit of [1000, 1]) {
    for (const mode of ['round', 'floor', 'ceil', 'none', 'manual']) {
      for (const [mgmtRate, profitRate] of [[3, 7], [1e300, -1e300], [1.7e305, 1.7e305], [9e12, 9e12]]) {
        const q = normalised(quoteOf([groupOf('g', rows), groupOf('h', rows.slice(0, 3))], {
          detailUnit, mgmtRate, profitRate, adjust: { mode, unit: 1000, manualTotal: -MAX_SAFE },
        }));
        const t = computeTotals(q);
        const label = `${detailUnit} ${mode} ${mgmtRate}`;
        assert.equal(t.overflow, true, label);
        eachNumber(t, (n, path) => assert.ok(Number.isFinite(n), `${label}: ${path} is ${n}`));
        assert.deepEqual(JSON.parse(JSON.stringify(t)), t, label);
        assert.doesNotThrow(() => nego(t, MAX_SAFE), label);
        assert.doesNotThrow(() => alternatives(q, t), label);
        assert.doesNotThrow(() => resolveNotes(q, t), label);
      }
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// damaged values - nothing normaliseQuote() lets through, but a calculation must never stop the screen

/** A hand-written item row of 1 EA at 5,000 won (no model function in between, so any value can be put in). */
const rawItem = (init = {}) => ({
  id: 'x', kind: 'item', name: '시험 품목 A', spec: '', qtyMilli: 1000, unit: 'EA', price: 5000, remark: '',
  basis: 'estimated', source: null, recheck: false, cost: null, ref: null, ...init,
});

test('a quantity, price, cost or manual total that is not a whole number counts as missing', () => {
  const line = (row) => totalsOf([row], { detailUnit: 1 }).groups[0].rows[0];
  for (const bad of [2.5, NaN, Infinity, -Infinity, 2 ** 53, '1000', true, {}, [], undefined]) {
    const label = `value ${String(bad)}`;

    const noQty = line(rawItem({ qtyMilli: bad }));
    assert.deepEqual([noQty.qtyMilli, noQty.priceWon, noQty.amountWon, noQty.needsRound], [null, 5000, null, false],
      label);
    assert.equal(rowQtyMilli(rawItem({ qtyMilli: bad })), null, label);

    const noPrice = line(rawItem({ price: bad }));
    assert.deepEqual([noPrice.qtyMilli, noPrice.priceWon, noPrice.amountWon], [1000, null, null], label);

    for (const init of [{ people: bad, daysMilli: 2000 }, { people: 2, daysMilli: bad }]) {
      const row = { ...rawItem(), kind: 'md', price: 300000, ...init };
      assert.equal(rowQtyMilli(row), null, label);
      assert.equal(rowSpecText(row), '', label);
      assert.equal(line(row).amountWon, null, label);
    }

    const noCost = line(rawItem({ cost: { unitCost: bad, parts: null } }));
    assert.deepEqual([noCost.amountWon, noCost.costWon, noCost.costPct], [5000, null, null], label);

    const partCost = line(rawItem({ cost: { unitCost: null, parts: { material: bad, machining: 1200 } } }));
    assert.deepEqual([partCost.costWon, partCost.costPct], [1200, 24], `${label}: a part that cannot be read is 0`);

    const manual = totalsOf([rawItem()], { detailUnit: 1, adjust: { mode: 'manual', manualTotal: bad } });
    assert.deepEqual([manual.sumWon, manual.totalWon, manual.adjustWon, manual.subtotalWon], [5000, 5000, 0, 5000],
      label);
    assert.equal(manual.overflow, false, label);
  }
});

test('a quote that lacks parts of its structure still gives totals', () => {
  for (const quote of [undefined, null, {}, 5, 'text', [], { pricing: null, groups: null }, { groups: 'x' }]) {
    assert.deepEqual(computeTotals(quote), emptyTotals());
  }
  const t = computeTotals({
    groups: [
      null,
      { id: 'a', name: '시험 그룹 a' },
      { id: 'b', name: '시험 그룹 b', rows: 'x' },
      { id: 'c', name: '시험 그룹 c', rows: [null, 5, {}, { id: 'p', kind: 'photo', qtyMilli: 1000, price: 5000 }, rawItem()] },
    ],
  });
  assert.deepEqual(t.groups.map((g) => [g.no, g.subtotalUnits, g.qtyUnit, g.costMissing, g.rows.length]),
    [[1, 0, null, 0, 0], [2, 0, null, 0, 0], [3, 0, null, 0, 0], [4, 5, 'EA', 1, 5]]);
  assert.deepEqual(t.groups[3].rows.map((r) => [r.no, r.kind, r.qtyMilli, r.unit, r.specText, r.priceWon, r.amountUnits]), [
    [null, undefined, null, '', '', null, null],
    [null, undefined, null, '', '', null, null],
    [null, undefined, null, '', '', null, null],
    [null, 'photo', null, '', '', null, null],     // a kind the program does not know is no line
    [1, 'item', 1000, 'EA', '', 5000, 5],
  ]);
  assert.deepEqual([t.detailUnit, t.directWon, t.mgmtWon, t.profitWon, t.sumWon, t.totalWon, t.adjustWon, t.overflow],
    [1000, 5000, 0, 0, 5000, 5000, 0, false]);

  for (const row of [undefined, null, 5, 'row', {}, { kind: 'photo', qtyMilli: 1000, unit: 'EA', spec: '가상 사양' }]) {
    assert.deepEqual([rowQtyMilli(row), rowUnit(row), rowSpecText(row)], [null, '', '']);
  }
  assert.deepEqual([rowQtyMilli({ kind: 'item' }), rowUnit({ kind: 'item' }), rowSpecText({ kind: 'item' })],
    [null, '', '']);
  assert.deepEqual([rowUnit({ kind: 'item', unit: 5 }), rowSpecText({ kind: 'item', spec: null })], ['5', '']);
});

test('pricing that cannot be applied leaves the sum as it is', () => {
  const figures = (pricing) => {
    const q = sampleQuote();
    q.pricing = pricing;
    const t = computeTotals(q);
    return [t.detailUnit, t.directWon, t.sumWon, t.totalWon, t.adjustWon, t.subtotalWon, t.roundedUp, t.overflow];
  };
  const plain = [1000, 17770000, 17770000, 17770000, 0, 17770000, false, false];
  for (const pricing of [undefined, null, {}, 'x', { adjust: null }, { adjust: 'round' }, { detailUnit: 0 }]) {
    assert.deepEqual(figures(pricing), plain, JSON.stringify(pricing));
  }
  for (const adjust of [
    { mode: 'round' }, { mode: 'round', unit: 0 }, { mode: 'ceil', unit: -1000 }, { mode: 'floor', unit: 2.5 },
    { mode: 'round', unit: '1000000' }, { mode: 'round', unit: Infinity }, { mode: 'ceil', unit: 2 ** 53 },
    { mode: 'sideways', unit: 1000000 }, { mode: 'manual' }, { unit: 1000000 },
  ]) {
    assert.deepEqual(figures({ adjust }), plain, JSON.stringify(adjust));
  }
});

test('an amount whose basis is unknown counts in the direct sum and in no basis', () => {
  for (const basis of ['guess', '__proto__', 'constructor', 'toString', '', undefined, null, 5]) {
    const t = totalsOf([rawItem({ basis }), rawItem({ id: 'y', basis: 'assumed', price: 15000 })], { detailUnit: 1 });
    assert.deepEqual([t.directWon, t.basis],
      [20000, { confirmedWon: 0, estimatedWon: 0, assumedWon: 15000, softPct: 75 }], String(basis));
  }
});

test('nego, alternatives and resolveNotes accept the totals of a damaged quote and odd notes', () => {
  const t = computeTotals(undefined);
  assert.deepEqual(nego(t, 1000), { adjustWon: 1000, profitWon: 1000, marginPct: 100, costPct: 0 });
  assert.deepEqual(alternatives(undefined, t), []);
  for (const quote of [undefined, null, {}, { notes: null }, { notes: '{M/D단가}' }]) {
    assert.deepEqual(resolveNotes(quote, t), { lines: [], placeholder: 'none' });
  }
  const q = sampleQuote();
  q.notes = [null, 5, undefined, '단가 {M/D단가}원'];
  assert.deepEqual(resolveNotes(q, computeTotals(q)),
    { lines: ['', '5', '', '단가 300,000원'], placeholder: 'filled' });
});

test('minus zero in a file never reaches the totals', () => {
  const t = totalsOf([
    rawItem({ id: 'a', qtyMilli: -0, cost: { unitCost: -0, parts: null } }),
    rawItem({ id: 'b', qtyMilli: 2000, price: -0, cost: { unitCost: null, parts: { material: -0 } } }),
    { ...rawItem({ id: 'c' }), kind: 'md', people: -0, daysMilli: 3000 },
    { ...rawItem({ id: 'd' }), kind: 'md', people: 2, daysMilli: -0 },
  ], { adjust: { mode: 'manual', manualTotal: -0 } });
  assert.deepEqual(t.groups[0].rows.map((r) => [r.qtyMilli, r.priceWon, r.amountUnits, r.costWon]),
    [[0, 5000, 0, 0], [2000, 0, 0, 0], [0, 5000, 0, null], [0, 5000, 0, null]]);
  assert.deepEqual([t.sumWon, t.totalWon, t.adjustWon, t.cost.profitWon], [0, 0, 0, 0]);
  eachNumber(t, (n, path) => assert.ok(!Object.is(n, -0), `${path} is -0`));
  assert.deepEqual(JSON.parse(JSON.stringify(t)), t);
  assert.ok(Object.is(rowQtyMilli(rawItem({ qtyMilli: -0 })), 0));
});

// ---------------------------------------------------------------------------------------------------------------------
// against a second calculation

test('generated quotes of ordinary size agree with a second calculation in BigInt', () => {
  const rand = seeded(20261203);
  const extra = seeded(7);
  const sizes = [
    (r) => Math.floor(r() * 10000000),                      // up to 10 million won, quantities up to 10,000
    (r) => Math.floor(r() * 2000) * 500,                    // round figures
    (r) => Math.floor(10 ** (r() * 9.3)),                   // every magnitude up to about 2 thousand million
  ];
  for (let i = 0; i < 600; i += 1) {
    const q = generatedQuote(rand, sizes[i % sizes.length], extra);
    const t = computeTotals(q);
    assert.deepEqual(figures(t), reference(q), `generated quote ${i}`);
    assert.equal(t.overflow, false, `generated quote ${i}`);
    assert.deepEqual(outOfRange(t), [], `generated quote ${i}`);
  }
});

test('generated quotes of any size: every figure is exact unless overflow is reported', () => {
  const rand = seeded(46359);
  const extra = seeded(8);
  const sizes = [
    (r) => Math.floor(10 ** (r() * 12)),                    // up to a million million
    (r) => Math.floor(10 ** (r() * 15.95)),                 // any whole number a work file can hold
  ];
  let exact = 0;
  let flagged = 0;
  for (let i = 0; i < 600; i += 1) {
    const q = generatedQuote(rand, sizes[i % sizes.length], extra);
    const t = computeTotals(q);
    eachNumber(t, (n, path) => assert.ok(Number.isFinite(n), `generated quote ${i}: ${path} is ${n}`));
    assert.equal(t.overflow, outOfRange(t).length > 0 || unitCostsOutOfRange(q), `generated quote ${i}`);
    if (t.overflow) {
      flagged += 1;
    } else {
      exact += 1;
      assert.deepEqual(figures(t), reference(q), `generated quote ${i}`);
    }
  }
  assert.ok(exact >= 100 && flagged >= 100, `both kinds must occur often (exact ${exact}, flagged ${flagged})`);
});

/** Whether a row's unit cost (which the totals do not list) is beyond MAX_WON. */
function unitCostsOutOfRange(quote) {
  return quote.groups.some((group) => group.rows.some((row) => {
    if (!row.cost) return false;
    const unitCost = row.cost.parts
      ? PART_KEYS.reduce((acc, key) => acc + BigInt(row.cost.parts[key] ?? 0), 0n)
      : BigInt(row.cost.unitCost ?? 0);
    return unitCost > BigInt(MAX_WON) || unitCost < -BigInt(MAX_WON);
  }));
}

// ---------------------------------------------------------------------------------------------------------------------
// purity and speed

test('computeTotals does not change the quote and gives the same result every time', () => {
  const q = sampleQuote();
  const first = computeTotals(q);
  const second = computeTotals(q);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.groups, second.groups);
  assert.deepEqual(q, sampleQuote());
  first.groups[0].rows[0].amountUnits = -1;
  first.mdPrices.push(1);
  assert.deepEqual(computeTotals(q), second, 'a result is not shared with later calls');
});

test('every function works on a deeply frozen quote and frozen totals', () => {
  const q = sampleQuote();
  q.groups[0].rows.push(newNoteRow('설명'));
  q.groups[1].rows[0].cost = { unitCost: 4900000, parts: null };
  q.groups[1].rows[2].cost = {
    unitCost: null,
    parts: { material: 300000, machining: null, purchased: 0, assembly: 45000, outsourced: 0, expense: 0 },
  };
  deepFreeze(q);
  const t = deepFreeze(computeTotals(q));
  assert.equal(t.totalWon, 20000000);
  assert.equal(nego(t, 19000000).adjustWon, -547000);
  assert.equal(alternatives(q, t).length, 6);
  assert.equal(resolveNotes(q, t).placeholder, 'filled');
});

test('totals are plain JSON data: no undefined, NaN or minus zero', () => {
  const q = sampleQuote();
  q.groups[0].rows.push(newNoteRow('설명'), md({ people: 0, daysMilli: -5000 }), md({ id: 'm2', people: null }));
  q.groups[1].rows.push(item({ qtyMilli: -2500, price: 0, cost: { unitCost: 0, parts: null } }));
  q.groups[1].rows.push(item({ id: 'i2', qtyMilli: 0, price: -1500, cost: { unitCost: -3, parts: null } }));
  q.groups.push(groupOf('g3', []));
  const t = computeTotals(q);
  assert.deepEqual(JSON.parse(JSON.stringify(t)), t);
  assert.ok(Object.is(t.groups[0].rows[3].qtyMilli, 0), 'people 0 x days -5 is 0, not -0');
  assert.ok(Object.is(t.groups[0].rows[3].amountUnits, 0));
  eachNumber(t, (n, path) => assert.ok(!Object.is(n, -0), `${path} is -0`));
});

test('300 rows compute quickly', () => {
  const q = sampleQuote();
  q.groups = Array.from({ length: 10 }, (_, g) => groupOf(`g${g}`, Array.from({ length: 30 }, (_, r) => (
    r % 10 === 9
      ? md({ id: `g${g}r${r}`, people: 1 + (r % 3), daysMilli: 500 * (g + 1) })
      : item({
        id: `g${g}r${r}`, name: `시험 품목 ${r + 1}`, spec: '가상 사양', qtyMilli: 1000 + r * 250,
        price: 100000 + g * 1000 + r * 500, cost: { unitCost: 60000 + r * 100, parts: null },
      })
  ))));
  const expected = reference(q);
  computeTotals(q);
  let best = Infinity;
  for (let i = 0; i < 5; i += 1) {
    const start = performance.now();
    const t = computeTotals(q);
    best = Math.min(best, performance.now() - start);
    assert.deepEqual(figures(t), expected);
    assert.equal(t.groups.reduce((n, group) => n + group.rows.length, 0), 300);
  }
  assert.ok(best < 200, `computeTotals took ${best.toFixed(1)} ms for 300 rows`);
});

// ---------------------------------------------------------------------------------------------------------------------
// nego

test('nego: adjustment, margin and ratios against a target total', () => {
  const t = { sumWon: 2000, cost: { enteredWon: 245 } };
  assert.deepEqual(nego(t, 2000), { adjustWon: 0, profitWon: 1755, marginPct: 87.8, costPct: 12.3 });   // 87.75, 12.25
  assert.deepEqual(nego(t, 1000), { adjustWon: -1000, profitWon: 755, marginPct: 75.5, costPct: 24.5 });
  assert.deepEqual(nego(t, 200), { adjustWon: -1800, profitWon: -45, marginPct: -22.5, costPct: 122.5 });
  assert.deepEqual(nego(t, 3000), { adjustWon: 1000, profitWon: 2755, marginPct: 91.8, costPct: 8.2 });
  assert.deepEqual(nego({ sumWon: 2000, cost: { enteredWon: 2245 } }, 2000),
    { adjustWon: 0, profitWon: -245, marginPct: -12.3, costPct: 112.3 });                              // -12.25
  assert.deepEqual(Object.keys(nego(t, 2000)), ['adjustWon', 'profitWon', 'marginPct', 'costPct']);
});

test('nego: no percentages for a target that is not above 0, and no error for a target that is no amount', () => {
  const t = computeTotals(sampleQuote());
  assert.deepEqual(nego(t, 0), { adjustWon: -19547000, profitWon: 0, marginPct: null, costPct: null });
  assert.deepEqual(nego(t, -1000000), { adjustWon: -20547000, profitWon: -1000000, marginPct: null, costPct: null });
  assert.deepEqual(nego(t, 19000000), { adjustWon: -547000, profitWon: 19000000, marginPct: 100, costPct: 0 });
  for (const bad of [NaN, Infinity, 1900000.5]) {
    const result = nego(t, bad);
    assert.equal(result.marginPct, null, String(bad));
    assert.equal(result.costPct, null, String(bad));
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// alternatives

test('alternatives: the six candidates of Q1 with profit and margin against the entered cost', () => {
  const q = sampleQuote();
  q.groups[1].rows[0].cost = { unitCost: 4900000, parts: null };
  q.groups[1].rows[2].cost = { unitCost: 745000, parts: null };
  assert.deepEqual(alternatives(q, computeTotals(q)), [
    { label: '현재 합계', totalWon: 20000000, profitWon: 12120000, marginPct: 60.6 },
    { label: '백만원 절사', totalWon: 19000000, profitWon: 11120000, marginPct: 58.5 },
    { label: '십만원 절사', totalWon: 19500000, profitWon: 11620000, marginPct: 59.6 },
    { label: '1% 인하', totalWon: 19350000, profitWon: 11470000, marginPct: 59.3 },
    { label: '3% 인하', totalWon: 18960000, profitWon: 11080000, marginPct: 58.4 },
    { label: '5% 인하', totalWon: 18570000, profitWon: 10690000, marginPct: 57.6 },
  ]);
  const plain = alternatives(sampleQuote(), computeTotals(sampleQuote()));
  assert.deepEqual(plain.map((a) => [a.profitWon, a.marginPct]), plain.map((a) => [a.totalWon, 100]));
  assert.deepEqual(Object.keys(plain[0]), ['label', 'totalWon', 'profitWon', 'marginPct']);
});

test('alternatives: a cost above the total gives a negative profit and margin', () => {
  const row = item({ price: 1000000, cost: { unitCost: 1200000, parts: null } });
  const q = quoteOf([groupOf('g', [row])], { detailUnit: 1 });
  assert.deepEqual(alternatives(q, computeTotals(q)), [
    { label: '현재 합계', totalWon: 1000000, profitWon: -200000, marginPct: -20 },
    { label: '1% 인하', totalWon: 990000, profitWon: -210000, marginPct: -21.2 },
    { label: '3% 인하', totalWon: 970000, profitWon: -230000, marginPct: -23.7 },
    { label: '5% 인하', totalWon: 950000, profitWon: -250000, marginPct: -26.3 },
  ]);
});

test('alternatives: a total that repeats an earlier one is dropped', () => {
  const labels = (adjust, price = 19547000) => {
    const q = quoteOf([groupOf('g', [item({ price })])], { detailUnit: 1, adjust });
    return alternatives(q, computeTotals(q)).map((a) => [a.label, a.totalWon]);
  };
  assert.deepEqual(labels({ mode: 'floor', unit: 1000000 }), [
    ['현재 합계', 19000000], ['십만원 절사', 19500000], ['1% 인하', 19350000], ['3% 인하', 18960000],
    ['5% 인하', 18570000],
  ]);
  assert.deepEqual(labels({ mode: 'floor', unit: 100000 }), [
    ['현재 합계', 19500000], ['백만원 절사', 19000000], ['1% 인하', 19350000], ['3% 인하', 18960000],
    ['5% 인하', 18570000],
  ]);
  assert.deepEqual(labels({ mode: 'none' }, 20000000), [
    ['현재 합계', 20000000], ['1% 인하', 19800000], ['3% 인하', 19400000], ['5% 인하', 19000000],
  ]);
  assert.deepEqual(labels({ mode: 'manual', manualTotal: 18960000 }), [
    ['현재 합계', 18960000], ['백만원 절사', 19000000], ['십만원 절사', 19500000], ['1% 인하', 19350000],
    ['5% 인하', 18570000],
  ]);
  assert.deepEqual(labels({ mode: 'none' }, 102000), [
    ['현재 합계', 102000], ['십만원 절사', 100000],
  ], 'the three cuts all round to 100,000');
});

test('alternatives: the cuts are rounded once, from the exact figure', () => {
  // 1,005,050 x 0.99 = 994,999.5 -> 990,000 (rounding to whole won first would give 1,000,000)
  const q = quoteOf([groupOf('g', [item({ price: 1005050 })])], { detailUnit: 1 });
  assert.deepEqual(alternatives(q, computeTotals(q)).map((a) => [a.label, a.totalWon]), [
    ['현재 합계', 1005050], ['백만원 절사', 1000000], ['1% 인하', 990000], ['3% 인하', 970000], ['5% 인하', 950000],
  ]);
  const half = quoteOf([groupOf('g', [item({ price: 500000 })])], { detailUnit: 1 });
  // 500,000 x 0.99 = 495,000 -> 500,000 (half up), x 0.97 = 485,000 -> 490,000, x 0.95 = 475,000 -> 480,000
  assert.deepEqual(alternatives(half, computeTotals(half)).map((a) => a.totalWon), [500000, 490000, 480000]);
});

test('alternatives: totals that are not above 0 are left out', () => {
  const list = (price, adjust) => {
    const q = quoteOf([groupOf('g', [item({ price })])], { detailUnit: 1, adjust });
    return alternatives(q, computeTotals(q)).map((a) => [a.label, a.totalWon]);
  };
  assert.deepEqual(list(0), []);
  assert.deepEqual(list(-1500000), []);
  assert.deepEqual(list(-1500000, { mode: 'manual', manualTotal: 1000000 }), [['현재 합계', 1000000]]);
  assert.deepEqual(list(4000), [['현재 합계', 4000]], 'every other candidate rounds to 0');
  assert.deepEqual(list(19547000, { mode: 'manual', manualTotal: 0 }).map(([label]) => label),
    ['백만원 절사', '십만원 절사', '1% 인하', '3% 인하', '5% 인하']);
  const empty = sampleQuote();
  empty.groups = [];
  assert.deepEqual(alternatives(empty, computeTotals(empty)), []);
});

// ---------------------------------------------------------------------------------------------------------------------
// resolveNotes

test('resolveNotes fills the M/D price into every placeholder when there is exactly one M/D price', () => {
  const q = sampleQuote();
  q.notes = [NOTE_MD, '▷ 부가가치세 별도', '{M/D단가}원 · 야간 {M/D단가}원', ''];
  const before = [...q.notes];
  const r = resolveNotes(q, computeTotals(q));
  assert.deepEqual(r, {
    lines: [
      '▷ 인건비는 M/D(투입 인원 × 작업 일수) 기준이며 단가는 300,000원/일입니다.',
      '▷ 부가가치세 별도',
      '300,000원 · 야간 300,000원',
      '',
    ],
    placeholder: 'filled',
  });
  assert.deepEqual(q.notes, before, 'the notes of the quote keep the placeholder');
  assert.notEqual(r.lines, q.notes);
});

test('resolveNotes: none, multi and no-md leave the text as it is', () => {
  const q = sampleQuote();
  q.notes = ['▷ 부가가치세 별도', '▷ 단가는 M/D단가 기준'];
  let r = resolveNotes(q, computeTotals(q));
  assert.deepEqual(r, { lines: ['▷ 부가가치세 별도', '▷ 단가는 M/D단가 기준'], placeholder: 'none' });
  assert.notEqual(r.lines, q.notes);

  q.notes = [];
  assert.deepEqual(resolveNotes(q, computeTotals(q)), { lines: [], placeholder: 'none' });

  q.notes = [NOTE_MD, '▷ 부가가치세 별도'];
  q.groups[0].rows[1].price = 320000;
  r = resolveNotes(q, computeTotals(q));
  assert.deepEqual(r, { lines: [NOTE_MD, '▷ 부가가치세 별도'], placeholder: 'multi' });
  assert.notEqual(r.lines, q.notes);

  q.groups[0].rows[0].price = null;
  q.groups[0].rows[1].price = null;
  assert.deepEqual(resolveNotes(q, computeTotals(q)), { lines: [NOTE_MD, '▷ 부가가치세 별도'], placeholder: 'no-md' },
    'M/D rows without a price give no price to fill in');

  q.groups.shift();
  assert.deepEqual(resolveNotes(q, computeTotals(q)), { lines: [NOTE_MD, '▷ 부가가치세 별도'], placeholder: 'no-md' });

  q.notes = ['▷ 부가가치세 별도'];
  assert.equal(resolveNotes(q, computeTotals(q)).placeholder, 'none', 'no placeholder wins over no M/D row');
});

test('resolveNotes: an M/D row that still lacks people and days already gives the price', () => {
  const q = quoteOf([groupOf('g', [md({ price: 310000 })])]);
  q.notes = ['단가 {M/D단가}원'];
  assert.deepEqual(resolveNotes(q, computeTotals(q)), { lines: ['단가 310,000원'], placeholder: 'filled' });
  assert.deepEqual(resolveNotes({ groups: q.groups, pricing: q.pricing }, computeTotals(q)),
    { lines: [], placeholder: 'none' }, 'a quote without notes has no lines');
});

// ---------------------------------------------------------------------------------------------------------------------
// costVerdict

test('costVerdict: every branch', () => {
  const thresholds = { ok: 78, floor: 88, max: 100 };
  const verdicts = (limits, list) => list.map((costPct) => costVerdict(costPct, limits));
  assert.deepEqual(verdicts(thresholds, [76.6, 78, 85, 88, 100, 100.1]), ['ok', 'ok', 'watch', 'tight', 'tight', 'over']);
  assert.deepEqual(verdicts(thresholds, [0, -12.3, 78.1, 87.9, 106, 1234500]),
    ['ok', 'ok', 'watch', 'watch', 'over', 'over']);
  assert.deepEqual(verdicts(null, [95, 101]), ['unrated', 'over']);
  assert.deepEqual(verdicts(undefined, [0, 100, 100.1]), ['unrated', 'unrated', 'over']);
  assert.deepEqual(verdicts({}, [50, 100, 100.1]), ['unrated', 'unrated', 'over']);
  assert.deepEqual(verdicts({ ok: null, floor: null, max: 100 }, [50, 100, 100.1]), ['unrated', 'unrated', 'over']);
  assert.deepEqual(verdicts({ ok: 78, floor: null, max: 100 }, [78, 78.1, 100, 100.1]),
    ['ok', 'watch', 'watch', 'over']);
  assert.deepEqual(verdicts({ ok: null, floor: 88, max: 100 }, [50, 87.9, 88, 100.1]),
    ['unrated', 'unrated', 'tight', 'over']);
  assert.deepEqual(verdicts({ ok: 78, floor: 88, max: 120 }, [100.1, 120, 120.1]), ['tight', 'tight', 'over']);
  assert.deepEqual(verdicts({ ok: 78, floor: 88 }, [100, 100.1]), ['tight', 'over'], 'no max means 100');
  assert.deepEqual(verdicts({ ok: 78, floor: 88, max: null }, [100, 100.1]), ['tight', 'over']);
  assert.deepEqual(verdicts({ ok: 0, floor: 0, max: 100 }, [-1, 0, 1]), ['ok', 'tight', 'tight'], '0 is a threshold');
  assert.deepEqual(verdicts({ ok: 0, floor: null, max: 100 }, [0, 1]), ['ok', 'watch']);
  assert.deepEqual(verdicts({ ok: null, floor: null, max: 0 }, [-1, 0, 0.1]), ['unrated', 'unrated', 'over'],
    'a max of 0 is a threshold, not "no max"');
  for (const limits of [thresholds, null, undefined, {}]) {
    assert.deepEqual(verdicts(limits, [null, undefined, NaN]), ['none', 'none', 'none']);
  }
});

test('costVerdict: every verdict has its Korean label', () => {
  const thresholds = { ok: 78, floor: 88, max: 100 };
  const seen = [
    costVerdict(null, thresholds), costVerdict(101, thresholds), costVerdict(90, thresholds),
    costVerdict(50, thresholds), costVerdict(80, thresholds), costVerdict(50, null),
  ];
  assert.deepEqual(seen, ['none', 'over', 'tight', 'ok', 'watch', 'unrated']);
  assert.deepEqual(seen.map((verdict) => LABELS.verdict[verdict]),
    ['미입력', '원가 이하', '여유 없음', '적정', '주의', '기준 없음']);
});

test('costVerdict reads the cost ratios of the totals', () => {
  const thresholds = { ok: 78, floor: 88, max: 100 };
  const q = sampleQuote();
  q.groups[1].rows[0].cost = { unitCost: 4900000, parts: null };   // 76.6 %
  q.groups[1].rows[1].cost = { unitCost: 1219000, parts: null };   // 106 %
  q.groups[1].rows[2].cost = { unitCost: 745000, parts: null };    // 95.5 %
  const t = computeTotals(q);
  assert.deepEqual(t.groups[1].rows.map((r) => r.costPct), [76.6, 106, 95.5]);
  assert.deepEqual(t.groups[1].rows.map((r) => costVerdict(r.costPct, thresholds)), ['ok', 'over', 'tight']);
  assert.deepEqual(t.groups[0].rows.map((r) => costVerdict(r.costPct, thresholds)), ['none', 'none']);
  assert.equal(costVerdict(t.cost.costPct, thresholds), 'ok');     // 11,537,000 of 20,000,000 = 57.7 %
  assert.equal(t.cost.costPct, 57.7);
});
