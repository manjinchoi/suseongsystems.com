import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FORMAT, VERSION, SETTINGS_FORMAT, newId, defaultSettings, settingsProblems, normaliseSettings,
  newQuote, newGroup, newItemRow, newMdRow, newNoteRow, normaliseQuote, copyQuoteAsNew, canEdit, isQuoteFile,
  normaliseText, matchKey, quoteSummary, sourceLabelOf,
} from '../../../quote/js/core/model.js';
import { todayLocalISO } from '../../../quote/js/core/num.js';
import { LABELS, HEADER_FIELDS, COST_PART_KEYS, UNIT_DEFAULTS } from '../../../quote/js/core/labels.js';
import { COMPANY_PUBLIC } from '../../../quote/js/config.js';
import { sampleQuote, sampleSettings } from './helpers.js';

const NOTE_MD = '▷ 인건비는 M/D(투입 인원 × 작업 일수) 기준이며 단가는 {M/D단가}원/일입니다.';
const NOTE_VAT = '▷ 부가가치세 별도';
const ID = /^[0-9a-z]{12}$/;
const HANGUL = /[가-힣]/;
const NOT_NUMBERS = [1.5, '1000', NaN, Infinity, -Infinity, true, {}, [], 2 ** 53];

const json = (value) => JSON.parse(JSON.stringify(value));

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function walk(value, visit, path = '$') {
  if (value === null || typeof value !== 'object') return;
  visit(value, path);
  for (const key of Object.keys(value)) walk(value[key], visit, `${path}.${key}`);
}

/** Paths in b whose object or array is the very same instance as one inside a. Independent copies give []. */
function sharedParts(a, b) {
  const seen = new Set();
  walk(a, (node) => seen.add(node));
  const found = [];
  walk(b, (node, path) => {
    if (seen.has(node)) found.push(path);
  });
  return found;
}

/** Q1 as it comes out of a file, changed by the caller, then normalised. */
function q1With(change) {
  const raw = json(sampleQuote());
  change(raw);
  return normaliseQuote(raw);
}

function assertInvalid(result, path, placeWords) {
  assert.equal(result.ok, false, `${path} should be refused`);
  assert.equal(result.code, 'invalid');
  assert.equal(result.quote, undefined);
  assert.match(result.error, HANGUL);
  assert.ok(result.error.includes(`(${path})`), `"${result.error}" should end with (${path})`);
  if (placeWords) assert.match(result.error, placeWords);
}

/** A quote that uses every part of the shape (final R1 with history, costs, sources, a lump group, import facts). */
function richQuote() {
  const q = sampleQuote();
  q.id = 'q2';
  q.meta = {
    createdAt: '2026-12-03T00:30:00.000Z', createdBy: '작성자', savedAt: '2026-12-10T02:00:00.000Z', savedBy: '확정자',
    status: 'final', rev: 1,
  };
  q.pricing = {
    mgmtRate: 2.5, profitRate: 0, safetyRate: 3,
    adjust: { mode: 'manual', unit: 100000, manualTotal: 19000000, label: '특별 조정' },
    detailUnit: 1, tailRows: true,
  };
  q.groups[0].remark = '별도 협의';
  q.groups[1].rows[0].cost = { unitCost: 4900000, parts: null };
  q.groups[1].rows[0].ref = { kind: 'vendor', memo: '견적서 받음' };
  q.groups[1].rows[0].basis = 'confirmed';
  q.groups[1].rows[1].source = { type: 'catalog', label: '단가표 2026-06-12', date: '2026-06-12' };
  q.groups[1].rows[1].recheck = true;
  q.groups[1].rows[2].basis = 'assumed';
  q.groups[1].rows[2].cost = {
    unitCost: 755000,
    parts: { material: 300000, machining: 410000, purchased: 0, assembly: 45000, outsourced: 0, expense: null },
  };
  q.groups[1].rows[2].ref = { kind: '', memo: '' };
  q.groups[1].rows.push({ id: 'n1', kind: 'note', text: '도장 색상은 협의 후 결정' });
  q.groups.push({
    id: 'g3', name: '현장 가설', spec: '', remark: '', lump: true,
    rows: [newItemRow({ id: 'r6', name: '현장 가설', qtyMilli: 1000, unit: '식', price: 1500000 })],
  });
  q.risks = [
    { id: 'k1', text: '야간 작업 가능성', kind: 'ours', amount: 500000 },
    { id: 'k2', text: '추가 배선', kind: 'billable', amount: null },
  ];
  q.acks = {
    a1b2c3d4: { by: '확정자', at: '2026-12-09T01:00:00.000Z', reason: '' },
    e5f6a7b8: { by: '확정자', at: '2026-12-09T01:05:00.000Z', reason: '거래처와 합의함' },
  };
  q.manualChecks = { drawingQty: { by: '확정자', at: '2026-12-09T01:10:00.000Z' }, printCheck: null };
  const first = sampleQuote();
  q.revisions = [
    {
      rev: 0, finalizedAt: '2026-12-04T05:00:00.000Z', finalizedBy: '확정자', reason: '', total: 20000000,
      snapshot: { header: first.header, pricing: first.pricing, groups: first.groups, notes: first.notes },
    },
    {
      rev: 1, finalizedAt: '2026-12-10T02:00:00.000Z', finalizedBy: '확정자', reason: '현장 가설 추가', total: 19000000,
      snapshot: { header: json(q.header), pricing: json(q.pricing), groups: json(q.groups), notes: json(q.notes) },
    },
  ];
  q.importInfo = {
    sourceName: '옛 견적.xlsx', importedAt: '2026-12-01T00:00:00.000Z',
    comparisons: [
      { label: '1. 소계', fileWon: 4800000, calcWon: 4800000, equal: true },
      { label: '관리비', fileWon: 533100.5, calcWon: 533100, equal: false },
      { label: '合計金額', fileWon: null, calcWon: 20000000, equal: false },
    ],
    issues: ['갑지 수량이 1이 아닌 줄을 일식으로 들여왔습니다 (18행)'],
  };
  return q;
}

// ---------------------------------------------------------------------------------------------------------------------
// markers and ids

test('format markers', () => {
  assert.equal(FORMAT, 'ss-quote');
  assert.equal(VERSION, 1);
  assert.equal(SETTINGS_FORMAT, 'ss-quote-settings');
});

test('newId gives 12 base36 characters and does not repeat', () => {
  const ids = Array.from({ length: 200 }, () => newId());
  assert.equal(new Set(ids).size, 200);
  for (const id of ids) assert.match(id, ID);
});

// ---------------------------------------------------------------------------------------------------------------------
// the sample data every later test builds on

test('sampleSettings is usable, normalised and uses the default unit list', () => {
  const s = sampleSettings();
  assert.deepEqual(s.units, [...UNIT_DEFAULTS]);
  assert.deepEqual(s.rates, { mgmt: 3, profit: 7, safety: null });
  assert.deepEqual(s.adjust, { mode: 'round', unit: 1000000 });
  assert.equal(s.detailUnit, 1000);
  assert.deepEqual(s.mdRates, [{ name: '기본', price: 300000 }]);
  assert.deepEqual(s.thresholds, { ok: 78, floor: 88, max: 100 });
  assert.deepEqual(s.internalTerms, ['원가', '마진']);
  assert.deepEqual(s.partnerNames, ['협력테스트']);
  assert.equal(s.approver, '확정자');
  assert.deepEqual(s.defaults, { validity: '30일', payment: '', delivery: '', place: '', notes: [NOTE_MD, NOTE_VAT] });
  assert.deepEqual(s.company, {
    name: '주식회사 예시기계', ceo: '홍길동', address: '가상시 예시구 시험로 1', tel: '000-0000-0000', fax: '',
  });
  assert.deepEqual(Object.keys(s), Object.keys(defaultSettings(COMPANY_PUBLIC)));
  assert.deepEqual(settingsProblems(s), []);
  assert.deepEqual(normaliseSettings(json(s)), { ok: true, settings: s });
});

test('sampleQuote is Q1: two groups, five rows in the order of the plan table', () => {
  const q = sampleQuote();
  assert.equal(q.id, 'q1');
  assert.deepEqual(q.header, {
    customer: '테스트산업(주)', attention: '홍길동 책임 (생산기술팀)', project: '조립라인 컨베이어 이설 공사',
    delivery: '발주 후 8주', place: '귀사 공장', payment: '계약금 30%, 잔금 70%', validity: '30일', date: '2026-12-03',
  });
  assert.deepEqual(Object.keys(q.header), [...HEADER_FIELDS]);
  assert.deepEqual(q.meta, {
    createdAt: '2026-12-03T00:30:00.000Z', createdBy: '작성자', savedAt: null, savedBy: null, status: 'draft', rev: 0,
  });
  assert.deepEqual(q.groups.map((g) => [g.id, g.name, g.spec, g.remark, g.lump, g.rows.length]), [
    ['g1', '설계', 'M/D 기준', '', false, 2],
    ['g2', '제작', '컨베이어 L=18m', '', false, 3],
  ]);
  assert.deepEqual(q.groups[0].rows.map((r) => [r.id, r.kind, r.name, r.people, r.daysMilli, r.price, r.mdRateName]), [
    ['r1', 'md', '기구 설계', 2, 5000, 300000, '기본'],
    ['r2', 'md', '제어 설계', 1, 6000, 300000, '기본'],
  ]);
  assert.deepEqual(q.groups[1].rows.map((r) => [r.id, r.kind, r.name, r.spec, r.qtyMilli, r.unit, r.price]), [
    ['r3', 'item', '분리·이동', 'L=18m', 1000, '식', 6400000],
    ['r4', 'item', '구동부 재조립', '3.7kW 모터', 3000, 'SET', 1150000],
    ['r5', 'item', '지지 프레임 보강', 'SS400 □100', 4000, 'EA', 780000],
  ]);
  const rows = q.groups.flatMap((g) => g.rows);
  assert.deepEqual(rows.map((r) => r.basis), ['confirmed', 'confirmed', 'estimated', 'estimated', 'estimated']);
  for (const r of rows) {
    assert.equal(r.remark, '');
    assert.deepEqual([r.source, r.recheck, r.cost, r.ref], [null, false, null, null]);
  }
  assert.deepEqual(q.notes, [NOTE_MD, NOTE_VAT]);
  assert.deepEqual([q.risks, q.acks, q.revisions, q.importInfo], [[], {}, [], null]);
  assert.deepEqual(q.manualChecks, { drawingQty: null, printCheck: null });
});

test('Q1 adds up to the totals later tests expect (plain arithmetic, in 천원)', () => {
  const q = sampleQuote();
  const amounts = q.groups.map((g) => g.rows.map((r) => {
    const qtyMilli = r.kind === 'md' ? r.people * r.daysMilli : r.qtyMilli;
    return (qtyMilli * r.price) / 1000 / 1000;
  }));
  assert.deepEqual(amounts, [[3000, 1800], [6400, 3450, 3120]]);
  const direct = amounts.flat().reduce((a, b) => a + b, 0) * 1000;
  assert.equal(direct, 17770000);
  const mgmt = (direct * q.pricing.mgmtRate) / 100;
  const profit = (direct * q.pricing.profitRate) / 100;
  assert.deepEqual([mgmt, profit, direct + mgmt + profit], [533100, 1243900, 19547000]);
  assert.equal(Math.round((direct + mgmt + profit) / q.pricing.adjust.unit) * q.pricing.adjust.unit, 20000000);
});

test('Q1 is what newQuote makes from the sample settings, filled in', () => {
  const settings = sampleSettings();
  const fresh = newQuote({ settings, userName: '작성자', now: new Date(2026, 11, 3, 9, 30) });
  const q = sampleQuote();
  assert.deepEqual(Object.keys(q), Object.keys(fresh));
  assert.deepEqual(q.pricing, fresh.pricing);
  assert.deepEqual(q.notes, settings.defaults.notes);
  assert.equal(q.header.validity, settings.defaults.validity);
  assert.equal(q.header.date, fresh.header.date);
  assert.deepEqual(Object.keys(q.meta), Object.keys(fresh.meta));
});

test('the helpers return a fresh deep copy on every call', () => {
  const a = sampleQuote();
  const b = sampleQuote();
  assert.deepEqual(a, b);
  assert.deepEqual(sharedParts(a, b), []);
  assert.deepEqual(sharedParts(sampleSettings(), a), []);
  a.groups[1].rows[0].price = 1;
  a.groups[0].rows.pop();
  a.notes.push('x');
  a.header.customer = '가상전자(주)';
  a.pricing.adjust.mode = 'floor';
  assert.deepEqual(sampleQuote(), b);

  const s = sampleSettings();
  const t = sampleSettings();
  assert.deepEqual(s, t);
  assert.deepEqual(sharedParts(s, t), []);
  s.mdRates[0].price = 1;
  s.units.push('x');
  s.defaults.notes.pop();
  s.company.name = 'x';
  assert.deepEqual(sampleSettings(), t);
});

// ---------------------------------------------------------------------------------------------------------------------
// settings

test('defaultSettings carries the given company facts and no company numbers', () => {
  const expected = {
    format: 'ss-quote-settings',
    version: 1,
    company: {
      name: COMPANY_PUBLIC.name,
      ceo: COMPANY_PUBLIC.ceo,
      address: COMPANY_PUBLIC.address,
      tel: COMPANY_PUBLIC.tel,
      fax: '',
    },
    rates: { mgmt: null, profit: null, safety: null },
    adjust: null,
    detailUnit: 1000,
    tailRows: false,
    defaults: { validity: '', payment: '', delivery: '', place: '', notes: [NOTE_MD, NOTE_VAT] },
    mdRates: [],
    units: [],
    thresholds: { ok: null, floor: null, max: 100 },
    internalTerms: ['원가', '마진', '이익률', '네고', '하한', '추정', '가정', '내부용'],
    partnerNames: [],
    approver: '',
  };
  const s = defaultSettings(COMPANY_PUBLIC);
  assert.deepEqual(s, expected);
  assert.equal(Object.isFrozen(s.company), false);

  s.defaults.notes.push('x');
  s.internalTerms.length = 0;
  s.company.name = 'x';
  assert.deepEqual(defaultSettings(COMPANY_PUBLIC), expected);
  assert.equal(COMPANY_PUBLIC.name, expected.company.name);
});

test('defaultSettings fills company fields that are not given', () => {
  const blank = { name: '', ceo: '', address: '', tel: '', fax: '' };
  assert.deepEqual(defaultSettings({ name: '주식회사 예시기계', tel: 5 }).company, { ...blank, name: '주식회사 예시기계', tel: '5' });
  assert.deepEqual(defaultSettings().company, blank);
  assert.deepEqual(defaultSettings(null).company, blank);
});

test('settingsProblems lists what the first-run setup still has to ask', () => {
  const problems = settingsProblems(defaultSettings(COMPANY_PUBLIC));
  assert.deepEqual(problems.map((p) => p.field), ['rates.mgmt', 'rates.profit', 'adjust', 'mdRates', 'approver']);
  for (const p of problems) {
    assert.deepEqual(Object.keys(p), ['field', 'message']);
    assert.match(p.message, HANGUL);
  }
  assert.equal(problems[0].message, '관리비 요율을 입력하세요');
  assert.equal(new Set(problems.map((p) => p.message)).size, problems.length);

  assert.deepEqual(settingsProblems(defaultSettings()), [
    { field: 'company.name', message: '회사 이름을 입력하세요' },
    { field: 'rates.mgmt', message: '관리비 요율을 입력하세요' },
    { field: 'rates.profit', message: '기업이윤 요율을 입력하세요' },
    { field: 'adjust', message: '합계 금액 조정 방식을 고르세요' },
    { field: 'mdRates', message: 'M/D 단가를 하나 이상 등록하세요' },
    { field: 'approver', message: '확정자 이름을 입력하세요' },
  ]);
  const negative = sampleSettings();
  negative.rates = { mgmt: -1, profit: -0.5 };
  assert.deepEqual(settingsProblems(negative), [
    { field: 'rates.mgmt', message: '관리비 요율은 0 이상이어야 합니다' },
    { field: 'rates.profit', message: '기업이윤 요율은 0 이상이어야 합니다' },
  ]);
  assert.deepEqual(settingsProblems(sampleSettings()), []);
});

test('settingsProblems looks at one field at a time', () => {
  const only = (change) => {
    const s = sampleSettings();
    change(s);
    return settingsProblems(s).map((p) => p.field);
  };
  assert.deepEqual(only((s) => { s.company.name = '   '; }), ['company.name']);
  assert.deepEqual(only((s) => { s.rates.mgmt = null; }), ['rates.mgmt']);
  assert.deepEqual(only((s) => { s.rates.profit = NaN; }), ['rates.profit']);
  assert.deepEqual(only((s) => { s.rates.profit = -1; }), ['rates.profit']);
  assert.deepEqual(only((s) => { s.rates.mgmt = 0; s.rates.profit = 2.5; }), []);
  assert.deepEqual(only((s) => { s.adjust = null; }), ['adjust']);
  assert.deepEqual(only((s) => { s.adjust = { mode: 'none', unit: 1000 }; }), []);
  assert.deepEqual(only((s) => { s.mdRates = []; }), ['mdRates']);
  assert.deepEqual(only((s) => { s.approver = ' '; }), ['approver']);
  assert.deepEqual(only((s) => {
    s.thresholds = { ok: null, floor: null, max: 100 };
    s.units = [];
    s.partnerNames = [];
  }), []);
  const all = ['company.name', 'rates.mgmt', 'rates.profit', 'adjust', 'mdRates', 'approver'];
  for (const junk of [null, undefined, {}, [], 'x', 5]) {
    assert.deepEqual(settingsProblems(junk).map((p) => p.field), all);
  }
});

test('normaliseSettings refuses what is not a settings file', () => {
  const refusal = { ok: false, error: '설정 파일이 아닙니다.' };
  for (const junk of [undefined, null, {}, [], 'ss-quote-settings', 7, true, { format: 'ss-quote' }, sampleQuote(),
    [{ format: 'ss-quote-settings' }]]) {
    assert.deepEqual(normaliseSettings(junk), refusal);
  }
});

test('normaliseSettings fills every missing key from the defaults', () => {
  const blank = defaultSettings({ name: '', ceo: '', address: '', tel: '', fax: '' });
  assert.deepEqual(normaliseSettings({ format: 'ss-quote-settings' }), { ok: true, settings: blank });
  assert.deepEqual(
    normaliseSettings({ format: 'ss-quote-settings', version: 1, company: null, rates: 3, defaults: [] }),
    { ok: true, settings: blank },
  );

  const partial = normaliseSettings({
    format: 'ss-quote-settings', version: 1,
    company: { name: '주식회사 예시기계' },
    rates: { mgmt: 3 },
    defaults: { validity: '30일' },
    thresholds: { ok: 78 },
  });
  assert.equal(partial.ok, true);
  assert.deepEqual(partial.settings, {
    ...blank,
    company: { ...blank.company, name: '주식회사 예시기계' },
    rates: { mgmt: 3, profit: null, safety: null },
    defaults: { ...blank.defaults, validity: '30일' },
    thresholds: { ok: 78, floor: null, max: 100 },
  });
});

test('normaliseSettings coerces types instead of trusting the file', () => {
  const r = normaliseSettings({
    format: 'ss-quote-settings',
    version: 1,
    company: { name: 12, ceo: null, address: { x: 1 }, tel: '000-0000-0000' },
    rates: { mgmt: '3', profit: 7.00049 },
    adjust: { mode: 'ceil', unit: 10000, extra: 1 },
    detailUnit: 1,
    tailRows: true,
    defaults: { validity: 30, payment: null, delivery: ['x'], place: '귀사 공장', notes: ['a', 5, null, { b: 1 }, ''] },
    mdRates: [
      { name: ' 기본 ', price: 300000 }, { name: '반일', price: 150000.5 }, { name: '문자', price: '300000' }, null, 'x',
      { price: 250000 }, { name: '음수', price: -1 }, { name: '무상', price: 0 }, [],
    ],
    units: [' 식 ', 'EA', '', 'EA', 7, null, { a: 1 }],
    thresholds: { ok: '78', floor: 88.5, max: 120 },
    internalTerms: ['원가', ' 원가 ', '', '마진'],
    partnerNames: '협력테스트',
    approver: '  확정자 ',
  });
  assert.equal(r.ok, true);
  const s = r.settings;
  assert.deepEqual(s.company, { name: '12', ceo: '', address: '', tel: '000-0000-0000', fax: '' });
  assert.deepEqual(s.rates, { mgmt: null, profit: 7, safety: null });
  assert.deepEqual(s.adjust, { mode: 'ceil', unit: 10000, extra: 1 });
  assert.equal(s.detailUnit, 1);
  assert.equal(s.tailRows, true);
  assert.deepEqual(s.defaults, { validity: '30', payment: '', delivery: '', place: '귀사 공장', notes: ['a', '5', ''] });
  assert.deepEqual(s.mdRates, [{ name: '기본', price: 300000 }, { name: '', price: 250000 }, { name: '무상', price: 0 }]);
  assert.deepEqual(s.units, ['식', 'EA', '7']);
  assert.deepEqual(s.thresholds, { ok: null, floor: 88.5, max: 100 }, 'the cost limit is fixed at 100 whatever the file says');
  assert.deepEqual(s.internalTerms, ['원가', '마진']);
  assert.deepEqual(s.partnerNames, []);
  assert.equal(s.approver, '확정자');
});

test('normaliseSettings falls back to "not set" for values it cannot use', () => {
  const with_ = (patch) => normaliseSettings({ ...json(sampleSettings()), ...patch }).settings;
  for (const adjust of [undefined, 'round', [], { mode: 'round' }, { unit: 1000 }, { mode: 'manual', unit: 1000 },
    { mode: 'round', unit: 500 }, { mode: 'round', unit: '1000' }]) {
    assert.equal(with_({ adjust }).adjust, null, JSON.stringify(adjust));
  }
  for (const rate of [null, '3', NaN, Infinity, true, {}, []]) {
    assert.deepEqual(with_({ rates: { mgmt: rate, profit: rate, safety: rate } }).rates, { mgmt: null, profit: null, safety: null });
  }
  assert.deepEqual(with_({ rates: { mgmt: 0, profit: -2.5 } }).rates, { mgmt: 0, profit: -2.5, safety: null });
  const zeros = with_({
    rates: { mgmt: -0, profit: -0.0001, safety: -0 },
    thresholds: { ok: -0, floor: -0, max: 100 },
    mdRates: [{ name: '무상', price: -0 }],
  });
  assert.deepEqual(zeros.rates, { mgmt: 0, profit: 0, safety: 0 });
  assert.ok(Object.is(zeros.rates.safety, 0));
  assert.deepEqual(zeros.thresholds, { ok: 0, floor: 0, max: 100 });
  assert.deepEqual(zeros.mdRates, [{ name: '무상', price: 0 }]);
  for (const detailUnit of [undefined, 10, '1', 0, null]) assert.equal(with_({ detailUnit }).detailUnit, 1000);
  for (const tailRows of [undefined, 'true', 1, null]) assert.equal(with_({ tailRows }).tailRows, false);
  for (const max of [undefined, null, 0, -5, '100', NaN]) {
    assert.deepEqual(with_({ thresholds: { ok: 78, floor: 88, max } }).thresholds, { ok: 78, floor: 88, max: 100 });
  }
  assert.deepEqual(with_({ mdRates: 'x' }).mdRates, []);
  assert.deepEqual(with_({ units: null }).units, []);
  assert.deepEqual(with_({ internalTerms: [] }).internalTerms, []);
  assert.deepEqual(with_({ internalTerms: undefined }).internalTerms, defaultSettings().internalTerms);
  assert.deepEqual(with_({ defaults: { notes: [] } }).defaults.notes, []);
  assert.deepEqual(with_({ defaults: { notes: 'x' } }).defaults.notes, [NOTE_MD, NOTE_VAT]);
});

test('normaliseSettings keeps unknown keys, copies everything and leaves its input alone', () => {
  const raw = { ...json(sampleSettings()), futureOption: { list: [1, 2] } };
  raw.company.homepage = 'x';
  raw.rates.labour = 1;
  raw.adjust.note = 'x';
  raw.defaults.warranty = '1년';
  raw.mdRates[0].since = '2026-01-01';
  raw.thresholds.warn = 83;
  deepFreeze(raw);
  const r = normaliseSettings(raw);
  assert.equal(r.ok, true);
  assert.deepEqual(r.settings, raw);
  assert.deepEqual(sharedParts(raw, r.settings), []);
});

test('normaliseSettings refuses a newer settings file and never throws', () => {
  const newer = normaliseSettings({ ...sampleSettings(), version: 2 });
  assert.equal(newer.ok, false);
  assert.match(newer.error, /새 버전/);

  const cyclic = json(sampleSettings());
  cyclic.self = cyclic;
  const trap = new Proxy({}, { get() { throw new Error('boom'); } });
  const getter = { format: 'ss-quote-settings', get company() { throw new Error('boom'); } };
  let deep = {};
  const deepRoot = { format: 'ss-quote-settings', nest: deep };
  for (let i = 0; i < 20000; i += 1) {
    deep.next = {};
    deep = deep.next;
  }
  for (const hostile of [cyclic, trap, getter, deepRoot, Symbol('x'), 10n, () => {}, new Date(0), new Map(),
    { format: 'ss-quote-settings', approver: Symbol('x'), company: { name: 10n } }]) {
    let result;
    assert.doesNotThrow(() => { result = normaliseSettings(hostile); });
    assert.equal(typeof result.ok, 'boolean');
    if (!result.ok) assert.match(result.error, HANGUL);
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// constructors

test('newQuote starts a draft from the settings', () => {
  const settings = sampleSettings();
  settings.defaults.delivery = '발주 후 6주';
  settings.defaults.place = '귀사 지정 장소';
  settings.defaults.payment = '세금계산서 발행 후 30일';
  const now = new Date(2026, 11, 3, 0, 30);
  const q = newQuote({ settings, userName: '작성자', now });
  assert.match(q.id, ID);
  assert.deepEqual(q, {
    format: 'ss-quote',
    version: 1,
    id: q.id,
    meta: { createdAt: now.toISOString(), createdBy: '작성자', savedAt: null, savedBy: null, status: 'draft', rev: 0 },
    header: {
      customer: '', attention: '', project: '', delivery: '발주 후 6주', place: '귀사 지정 장소',
      payment: '세금계산서 발행 후 30일', validity: '30일', date: '2026-12-03',
    },
    pricing: {
      mgmtRate: 3, profitRate: 7, safetyRate: null,
      adjust: { mode: 'round', unit: 1000000, manualTotal: null, label: '조정' },
      detailUnit: 1000, tailRows: false,
    },
    groups: [],
    notes: [NOTE_MD, NOTE_VAT],
    risks: [],
    acks: {},
    manualChecks: { drawingQty: null, printCheck: null },
    revisions: [],
    importInfo: null,
  });
  assert.deepEqual(Object.keys(q), ['format', 'version', 'id', 'meta', 'header', 'pricing', 'groups', 'notes', 'risks',
    'acks', 'manualChecks', 'revisions', 'importInfo']);
  assert.notEqual(newQuote({ settings, userName: '작성자', now }).id, q.id);
});

test('newQuote copies whatever rule the settings hold and shares nothing with them', () => {
  const settings = sampleSettings();
  settings.rates = { mgmt: 2.5, profit: 0, safety: 3 };
  settings.adjust = { mode: 'floor', unit: 10000 };
  settings.detailUnit = 1;
  settings.tailRows = true;
  settings.defaults.notes = ['▷ 부가가치세 별도'];
  const q = newQuote({ settings, userName: '확정자', now: new Date(2026, 11, 3, 23, 59) });
  assert.deepEqual(q.pricing, {
    mgmtRate: 2.5, profitRate: 0, safetyRate: null, adjust: { mode: 'floor', unit: 10000, manualTotal: null, label: '조정' },
    detailUnit: 1, tailRows: true,
  });
  assert.equal(q.header.date, '2026-12-03');
  assert.equal(q.meta.createdBy, '확정자');
  assert.deepEqual(q.notes, ['▷ 부가가치세 별도']);
  assert.deepEqual(sharedParts(settings, q), []);
  q.notes.push('x');
  q.pricing.adjust.mode = 'none';
  assert.deepEqual(settings.defaults.notes, ['▷ 부가가치세 별도']);
  assert.deepEqual(settings.adjust, { mode: 'floor', unit: 10000 });
});

test('newQuote uses today on this computer when no time is given, and comes out normalised', () => {
  const before = todayLocalISO();
  const q = newQuote({ settings: sampleSettings(), userName: '작성자' });
  const after = todayLocalISO();
  assert.ok(q.header.date === before || q.header.date === after);
  assert.ok(!Number.isNaN(Date.parse(q.meta.createdAt)));
  assert.deepEqual(normaliseQuote(json(q)), { ok: true, quote: q });
});

/** 00:30 on 3 December 2026 in Seoul, which is 15:30 the day before in UTC, whatever the zone of this computer. */
class SeoulNight extends Date {
  constructor() {
    super('2026-12-02T15:30:00.000Z');
  }

  getFullYear() {
    return 2026;
  }

  getMonth() {
    return 11;
  }

  getDate() {
    return 3;
  }
}

test('a quote is dated with the local calendar day, not the UTC day', () => {
  const now = new SeoulNight();
  const q = newQuote({ settings: sampleSettings(), userName: '작성자', now });
  assert.deepEqual([q.header.date, q.meta.createdAt], ['2026-12-03', '2026-12-02T15:30:00.000Z']);
  const copy = copyQuoteAsNew(sampleQuote(), { userName: '작성자', now });
  assert.deepEqual([copy.header.date, copy.meta.createdAt], ['2026-12-03', '2026-12-02T15:30:00.000Z']);
});

test('newQuote copes with settings that lack the default wording, and with no user name', () => {
  const settings = sampleSettings();
  delete settings.defaults;
  delete settings.detailUnit;
  delete settings.tailRows;
  settings.rates = { mgmt: 2.12345, profit: 6.9996 };
  const q = newQuote({ settings, now: new Date(2026, 11, 3, 12) });
  assert.deepEqual(q.header, {
    customer: '', attention: '', project: '', delivery: '', place: '', payment: '', validity: '', date: '2026-12-03',
  });
  assert.deepEqual(q.notes, []);
  assert.equal(q.meta.createdBy, '');
  assert.deepEqual(q.pricing, {
    mgmtRate: 2.123, profitRate: 7, safetyRate: null, adjust: { mode: 'round', unit: 1000000, manualTotal: null, label: '조정' },
    detailUnit: 1000, tailRows: false,
  });
  settings.defaults = { notes: 'x', validity: 30 };
  const odd = newQuote({ settings, userName: 7 });
  assert.deepEqual([odd.notes, odd.header.validity, odd.meta.createdBy], [[], '30', '7']);
});

test('newQuote refuses settings without rates or an adjust rule (no company numbers in code)', () => {
  const refusal = { name: 'TypeError', message: /rates and an adjust rule/ };
  const blank = defaultSettings(COMPANY_PUBLIC);
  assert.throws(() => newQuote({ settings: blank, userName: '작성자' }), refusal);
  const unusable = [
    (s) => { s.adjust = null; },
    (s) => { s.adjust = { mode: 'manual', unit: 1000 }; },
    (s) => { s.adjust = { mode: 'round', unit: 500 }; },
    (s) => { s.adjust = { mode: 'round' }; },
    (s) => { s.rates.mgmt = null; },
    (s) => { s.rates.profit = null; },
    (s) => { s.rates.profit = '7'; },
    (s) => { s.rates.mgmt = -1; },
    (s) => { s.rates.mgmt = NaN; },
    (s) => { s.rates = null; },
  ];
  for (const change of unusable) {
    const settings = sampleSettings();
    change(settings);
    assert.throws(() => newQuote({ settings, userName: '작성자' }), refusal);
  }
  assert.throws(() => newQuote({ settings: null, userName: '작성자' }), refusal);
  assert.throws(() => newQuote({ userName: '작성자' }), refusal);
});

test('newGroup, newItemRow, newMdRow, newNoteRow', () => {
  const g = newGroup('설계');
  assert.match(g.id, ID);
  assert.deepEqual(g, { id: g.id, name: '설계', spec: '', remark: '', lump: false, rows: [] });
  assert.equal(newGroup().name, '');

  const item = newItemRow();
  assert.match(item.id, ID);
  assert.deepEqual(item, {
    id: item.id, kind: 'item', name: '', spec: '', qtyMilli: null, unit: '', price: null, remark: '',
    basis: 'estimated', source: null, recheck: false, cost: null, ref: null,
  });
  assert.deepEqual(Object.keys(item), ['id', 'kind', 'name', 'spec', 'qtyMilli', 'unit', 'price', 'remark', 'basis',
    'source', 'recheck', 'cost', 'ref']);

  const md = newMdRow({ mdRate: { name: '기본', price: 300000 } });
  assert.match(md.id, ID);
  assert.deepEqual(md, {
    id: md.id, kind: 'md', name: '', people: null, daysMilli: null, price: 300000, mdRateName: '기본', remark: '',
    basis: 'confirmed', source: null, recheck: false, cost: null, ref: null,
  });
  assert.deepEqual(Object.keys(md), [
    'id', 'kind', 'name', 'people', 'daysMilli', 'price', 'mdRateName', 'remark',
    'basis', 'source', 'recheck', 'cost', 'ref',
  ]);

  const bareRows = [
    newMdRow(), newMdRow({}), newMdRow({ mdRate: null }), newMdRow({ mdRate: undefined }), newMdRow({ mdRate: '기본' }),
    newMdRow({ mdRate: [] }),
  ];
  assert.deepEqual(newMdRow({ mdRate: { name: '기본' } }).price, null);
  for (const bare of bareRows) {
    assert.deepEqual(bare, { ...md, id: bare.id, price: null, mdRateName: '', basis: 'estimated' });
  }

  const note = newNoteRow('설명');
  assert.match(note.id, ID);
  assert.deepEqual(note, { id: note.id, kind: 'note', text: '설명' });
  assert.equal(newNoteRow().text, '');

  assert.equal(new Set([g.id, item.id, md.id, note.id, newItemRow().id, newGroup().id]).size, 6);
});

test('row constructors overlay init, always return their own kind and an id, and copy what they are given', () => {
  const cost = { unitCost: 500000, parts: null };
  const init = { id: 'r9', name: '지지 프레임 보강', qtyMilli: 4000, unit: 'EA', price: 780000, basis: 'confirmed', cost };
  const item = newItemRow(init);
  assert.deepEqual(item, { ...newItemRow(), ...init });
  assert.notEqual(item.cost, cost);
  assert.deepEqual(init.cost, { unitCost: 500000, parts: null });

  assert.equal(newItemRow({ kind: 'md', name: 'x' }).kind, 'item');
  assert.equal(newMdRow({ init: { kind: 'item' } }).kind, 'md');
  assert.match(newItemRow({ id: undefined }).id, ID);
  assert.match(newItemRow({ id: '' }).id, ID);
  assert.match(newItemRow({ id: null }).id, ID);
  assert.equal(newItemRow({ name: undefined }).name, '');

  const md = newMdRow({
    mdRate: { name: '기본', price: 300000 },
    init: { id: 'r1', people: 2, daysMilli: 5000, price: 320000 },
  });
  assert.deepEqual([md.id, md.people, md.daysMilli, md.price, md.mdRateName, md.basis],
    ['r1', 2, 5000, 320000, '기본', 'confirmed']);
  assert.equal(newMdRow({ mdRate: { name: '기본', price: 300000 }, init: { basis: 'assumed' } }).basis, 'assumed');
});

test('constructors and normaliseQuote agree on the shape of a row and a group', () => {
  const r = normaliseQuote({
    format: 'ss-quote',
    version: 1,
    pricing: { mgmtRate: 3, profitRate: 7, adjust: { mode: 'none', unit: 1000 } },
    groups: [{ rows: [{ kind: 'item', name: '부품', qtyMilli: 2000, price: 5000 }, { kind: 'md' }, { kind: 'note' }] }],
  });
  assert.equal(r.ok, true);
  const q = r.quote;
  assert.match(q.id, ID);
  assert.deepEqual(q.meta, { createdAt: '', createdBy: '', savedAt: null, savedBy: null, status: 'draft', rev: 0 });
  assert.deepEqual(q.header, {
    customer: '', attention: '', project: '', delivery: '', place: '', payment: '', validity: '', date: '',
  });
  assert.deepEqual(q.pricing, {
    mgmtRate: 3, profitRate: 7, safetyRate: null, adjust: { mode: 'none', unit: 1000, manualTotal: null, label: '조정' },
    detailUnit: 1000, tailRows: false,
  });
  const [group] = q.groups;
  const [item, md, note] = group.rows;
  assert.deepEqual(group, { ...newGroup(), id: group.id, rows: group.rows });
  assert.deepEqual(item, newItemRow({ id: item.id, name: '부품', qtyMilli: 2000, price: 5000 }));
  assert.deepEqual(md, newMdRow({ init: { id: md.id } }));
  assert.deepEqual(note, { ...newNoteRow(), id: note.id });
  for (const id of [group.id, item.id, md.id, note.id]) assert.match(id, ID);
  assert.deepEqual([q.notes, q.risks, q.acks, q.revisions, q.importInfo], [[], [], {}, [], null]);
  assert.deepEqual(q.manualChecks, { drawingQty: null, printCheck: null });
});

// ---------------------------------------------------------------------------------------------------------------------
// normaliseQuote: what it accepts

test('normaliseQuote round-trips Q1 through JSON, key order included', () => {
  const r = normaliseQuote(JSON.parse(JSON.stringify(sampleQuote())));
  assert.deepEqual(r, { ok: true, quote: sampleQuote() });
  assert.equal(JSON.stringify(r.quote), JSON.stringify(sampleQuote()));
});

test('normaliseQuote round-trips a quote that uses every part of the shape', () => {
  const rich = richQuote();
  const r = normaliseQuote(json(rich));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.quote, rich);
  assert.equal(JSON.stringify(r.quote), JSON.stringify(rich));
  assert.deepEqual(normaliseQuote(r.quote), { ok: true, quote: rich });
});

test('normaliseQuote accepts every labelled status, basis, adjust rule, reference kind and risk kind', () => {
  for (const status of Object.keys(LABELS.status)) {
    assert.equal(q1With((q) => { q.meta.status = status; }).quote.meta.status, status);
  }
  for (const basis of Object.keys(LABELS.basis)) {
    assert.equal(q1With((q) => { q.groups[1].rows[0].basis = basis; }).quote.groups[1].rows[0].basis, basis);
  }
  for (const mode of Object.keys(LABELS.adjustMode)) {
    for (const unit of Object.keys(LABELS.adjustUnit).map(Number)) {
      const r = q1With((q) => { q.pricing.adjust = { mode, unit, manualTotal: null, label: '조정' }; });
      assert.deepEqual([r.quote.pricing.adjust.mode, r.quote.pricing.adjust.unit], [mode, unit]);
    }
  }
  for (const kind of [...Object.keys(LABELS.refKind), '']) {
    const r = q1With((q) => { q.groups[1].rows[0].ref = { kind, memo: '메모' }; });
    assert.deepEqual(r.quote.groups[1].rows[0].ref, { kind, memo: '메모' });
  }
  for (const kind of Object.keys(LABELS.riskKind)) {
    const r = q1With((q) => { q.risks = [{ id: 'k1', text: '위험', kind, amount: null }]; });
    assert.equal(r.quote.risks[0].kind, kind);
  }
  for (const type of ['catalog', 'quote', 'import']) {
    const r = q1With((q) => { q.groups[1].rows[0].source = { type, label: '출처', date: '' }; });
    assert.deepEqual(r.quote.groups[1].rows[0].source, { type, label: '출처', date: '' });
  }
  for (const detailUnit of [1000, 1]) {
    assert.equal(q1With((q) => { q.pricing.detailUnit = detailUnit; }).quote.pricing.detailUnit, detailUnit);
  }
});

test('normaliseQuote fills the fields an older or hand-made file leaves out', () => {
  const raw = json(sampleQuote());
  for (const key of ['risks', 'acks', 'manualChecks', 'importInfo', 'revisions']) delete raw[key];
  for (const row of raw.groups.flatMap((g) => g.rows)) {
    for (const key of ['cost', 'ref', 'source', 'recheck']) delete row[key];
  }
  delete raw.groups[0].lump;
  delete raw.groups[0].remark;
  delete raw.pricing.tailRows;
  delete raw.pricing.detailUnit;
  delete raw.pricing.safetyRate;
  delete raw.pricing.adjust.manualTotal;
  delete raw.pricing.adjust.label;
  delete raw.meta.savedAt;
  delete raw.meta.savedBy;
  assert.deepEqual(normaliseQuote(raw), { ok: true, quote: sampleQuote() });

  const estimated = q1With((q) => { delete q.groups[0].rows[0].basis; delete q.meta.status; delete q.meta.rev; });
  assert.equal(estimated.quote.groups[0].rows[0].basis, 'estimated');
  assert.deepEqual([estimated.quote.meta.status, estimated.quote.meta.rev], ['draft', 0]);

  const nulls = q1With((q) => {
    q.risks = null;
    q.acks = null;
    q.manualChecks = null;
    q.revisions = null;
    q.notes = null;
    q.groups[0].rows = null;
    q.header = null;
    q.meta = null;
  });
  assert.equal(nulls.ok, true, nulls.error);
  assert.deepEqual(
    [nulls.quote.risks, nulls.quote.acks, nulls.quote.revisions, nulls.quote.notes, nulls.quote.groups[0].rows],
    [[], {}, [], [], []],
  );
  assert.deepEqual(nulls.quote.manualChecks, { drawingQty: null, printCheck: null });
  assert.equal(nulls.quote.header.customer, '');
  assert.equal(nulls.quote.meta.status, 'draft');
});

test('normaliseQuote fills partly written check, risk and import records', () => {
  const r = q1With((q) => {
    q.acks = { a1: { by: '확정자' }, a2: null, a3: { by: '확정자', at: '2026-12-09T01:00:00.000Z', reason: 7 } };
    q.manualChecks = { printCheck: { by: '확정자' }, laterCheck: { by: '작성자', at: 'x' }, another: null };
    q.risks = [{ text: '위험' }];
    q.importInfo = { sourceName: '옛 견적.xlsx', comparisons: [{ label: '소계' }] };
    q.groups[1].rows[0].ref = {};
    q.groups[1].rows[0].cost = {};
    q.groups[1].rows[1].cost = { parts: { material: 1000 } };
  });
  assert.equal(r.ok, true, r.error);
  const q = r.quote;
  assert.deepEqual(q.acks, {
    a1: { by: '확정자', at: '', reason: '' },
    a3: { by: '확정자', at: '2026-12-09T01:00:00.000Z', reason: '7' },
  });
  assert.deepEqual(q.manualChecks, {
    drawingQty: null, printCheck: { by: '확정자', at: '' }, laterCheck: { by: '작성자', at: 'x' }, another: null,
  });
  assert.match(q.risks[0].id, ID);
  assert.deepEqual(q.risks, [{ id: q.risks[0].id, text: '위험', kind: 'ours', amount: null }]);
  assert.deepEqual(q.importInfo, {
    sourceName: '옛 견적.xlsx', importedAt: '',
    comparisons: [{ label: '소계', fileWon: null, calcWon: null, equal: false }], issues: [],
  });
  assert.deepEqual(q.groups[1].rows[0].ref, { kind: '', memo: '' });
  assert.deepEqual(q.groups[1].rows[0].cost, { unitCost: null, parts: null });
  const parts = Object.fromEntries(COST_PART_KEYS.map((key) => [key, null]));
  assert.deepEqual(q.groups[1].rows[1].cost, { unitCost: null, parts: { ...parts, material: 1000 } });
});

test('normaliseQuote keeps cost numbers as written (it does not recompute the unit cost from the parts)', () => {
  const parts = { material: 300000, machining: 410000, purchased: 0, assembly: 45000, outsourced: 0, expense: 0 };
  const r = q1With((q) => {
    q.groups[1].rows[0].cost = { unitCost: null, parts };
    q.groups[1].rows[1].cost = { unitCost: 4900000, parts: null };
    q.groups[1].rows[2].cost = { unitCost: -5, parts: null };
  });
  assert.deepEqual(r.quote.groups[1].rows.map((row) => row.cost), [
    { unitCost: null, parts }, { unitCost: 4900000, parts: null }, { unitCost: -5, parts: null },
  ]);
});

test('normaliseQuote turns plain values in text fields into text', () => {
  const r = q1With((q) => {
    q.header.customer = 12345;
    q.header.attention = null;
    q.groups[0].name = 0;
    q.groups[1].rows[0].spec = false;
    q.groups[1].rows[0].unit = undefined;
    q.notes = ['a', 5, null];
    q.meta.createdBy = 77;
    q.meta.savedBy = 88;
    q.id = 99;
  });
  assert.equal(r.ok, true, r.error);
  const q = r.quote;
  assert.deepEqual(
    [q.header.customer, q.header.attention, q.groups[0].name, q.groups[1].rows[0].spec, q.groups[1].rows[0].unit],
    ['12345', '', '0', 'false', ''],
  );
  assert.deepEqual(q.notes, ['a', '5', '']);
  assert.deepEqual([q.meta.createdBy, q.meta.savedBy, q.id], ['77', '88', '99']);
});

test('normaliseQuote rounds rates to three decimals and accepts any finite rate', () => {
  const r = q1With((q) => { q.pricing.mgmtRate = 3.14159; q.pricing.profitRate = -0; });
  assert.equal(r.quote.pricing.mgmtRate, 3.142);
  assert.ok(Object.is(r.quote.pricing.profitRate, 0));
  for (const rate of [0, 2.5, 0.125, 100, -1]) {
    assert.equal(q1With((q) => { q.pricing.mgmtRate = rate; }).quote.pricing.mgmtRate, rate);
  }
});

test('the safety rate is optional: missing or null means no 안전관리비 line, a number is kept to three decimals', () => {
  assert.equal(normaliseQuote(sampleQuote()).quote.pricing.safetyRate, null);
  assert.equal(q1With((q) => { delete q.pricing.safetyRate; }).quote.pricing.safetyRate, null);
  assert.equal(q1With((q) => { q.pricing.safetyRate = 3.14159; }).quote.pricing.safetyRate, 3.142);
  assert.ok(Object.is(q1With((q) => { q.pricing.safetyRate = -0; }).quote.pricing.safetyRate, 0));
  assert.deepEqual(Object.keys(q1With((q) => { q.pricing.safetyRate = 3; }).quote.pricing),
    ['mgmtRate', 'profitRate', 'safetyRate', 'adjust', 'detailUnit', 'tailRows']);
  for (const bad of ['3', NaN, Infinity, true, {}, []]) {
    assertInvalid(q1With((q) => { q.pricing.safetyRate = bad; }), 'pricing.safetyRate', /안전관리비/);
  }
  const snap = q1With((q) => {
    q.revisions = [{ rev: 0, finalizedAt: 'x', finalizedBy: 'x', reason: '', total: 1,
      snapshot: { header: q.header, pricing: { ...q.pricing, safetyRate: 2.5 }, groups: [], notes: [] } }];
  });
  assert.equal(snap.quote.revisions[0].snapshot.pricing.safetyRate, 2.5);
});

test('normaliseSettings reads the optional safety rate; the first-run setup does not ask for it', () => {
  const read = (safety) => normaliseSettings({ ...json(sampleSettings()), rates: { mgmt: 3, profit: 7, safety } })
    .settings.rates.safety;
  assert.equal(read(3), 3);
  assert.equal(read(2.0004), 2);
  assert.equal(read(undefined), null);
  for (const bad of ['3', NaN, Infinity, true, {}, []]) assert.equal(read(bad), null);
  assert.deepEqual(settingsProblems({ ...sampleSettings(), rates: { mgmt: 3, profit: 7 } }), []);
});

test('normaliseQuote accepts negative and zero quantities and prices (the checks report them)', () => {
  const r = q1With((q) => {
    q.groups[1].rows[0].qtyMilli = -1000;
    q.groups[1].rows[0].price = 0;
    q.groups[1].rows[1].price = -1150000;
    q.groups[0].rows[0].people = 0;
    q.groups[0].rows[0].daysMilli = -500;
    q.groups[1].rows[2].qtyMilli = null;
    q.groups[1].rows[2].price = null;
    q.pricing.adjust = { mode: 'manual', unit: 1000, manualTotal: -5, label: '' };
  });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(
    r.quote.groups[1].rows.map((row) => [row.qtyMilli, row.price]),
    [[-1000, 0], [3000, -1150000], [null, null]],
  );
  assert.deepEqual([r.quote.groups[0].rows[0].people, r.quote.groups[0].rows[0].daysMilli], [0, -500]);
  assert.deepEqual(r.quote.pricing.adjust, { mode: 'manual', unit: 1000, manualTotal: -5, label: '' });
  assert.ok(Object.is(q1With((q) => { q.groups[1].rows[0].price = -0; }).quote.groups[1].rows[0].price, 0));
});

test('normaliseQuote keeps keys it does not know, at every level, as copies', () => {
  const raw = json(richQuote());
  raw.futureFlag = { list: [1, { deep: true }] };
  raw.meta.lockedBy = '확정자';
  raw.header.orderNo = 'PO-1';
  raw.pricing.currency = 'KRW';
  raw.pricing.adjust.note = 'x';
  raw.groups[0].colour = 'blue';
  raw.groups[0].rows[0].tags = ['x'];
  raw.groups[1].rows[0].partNo = 'P-1';
  raw.groups[1].rows[0].cost.currency = 'KRW';
  raw.groups[1].rows[0].ref.file = 'a.pdf';
  raw.groups[1].rows[1].source.rowId = 'r4';
  raw.groups[1].rows[2].cost.parts.transport = 1;
  raw.groups[1].rows[3].colour = 'grey';
  raw.risks[0].owner = '확정자';
  raw.acks.a1b2c3d4.device = 'pc';
  raw.manualChecks.drawingQty.note = 'x';
  raw.revisions[0].exportedAt = 'x';
  raw.revisions[0].snapshot.extra = [1];
  raw.importInfo.sheetNames = ['견적갑', '내역서'];
  raw.importInfo.comparisons[0].row = 16;
  deepFreeze(raw);
  const r = normaliseQuote(raw);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.quote, raw);
  assert.deepEqual(sharedParts(raw, r.quote), []);
});

test('normaliseQuote never changes what it is given', () => {
  const repaired = json(sampleQuote());
  repaired.groups[1].lump = true;
  delete repaired.id;
  repaired.groups[0].rows[1].id = 'r1';
  const refused = json(sampleQuote());
  refused.groups[1].rows[0].kind = 'weird';
  const inputs = [json(sampleQuote()), json(richQuote()), repaired, refused];
  for (const input of inputs) {
    const before = JSON.stringify(input);
    deepFreeze(input);
    const r = normaliseQuote(input);
    assert.equal(JSON.stringify(input), before);
    if (r.ok) assert.deepEqual(sharedParts(input, r.quote), []);
  }
  assert.equal(normaliseQuote(inputs[0]).ok, true);
  assert.equal(normaliseQuote(inputs[2]).ok, true);
  assert.equal(normaliseQuote(inputs[3]).code, 'invalid');
});

/** Fails when any object inside value has a prototype of its own making or an own "__proto__" key. */
function assertPlain(value) {
  walk(value, (node, path) => {
    assert.ok([Object.prototype, Array.prototype].includes(Object.getPrototypeOf(node)), path);
    assert.equal(Object.hasOwn(node, '__proto__'), false, path);
    assert.equal(node.polluted, undefined, path);
  });
  assert.equal({}.polluted, undefined);
}

test('normaliseQuote does not let a "__proto__" key from a file reach any prototype', () => {
  const text = JSON.stringify(sampleQuote())
    .replace('{', '{"__proto__":{"polluted":true},"later":{"__proto__":{"polluted":true},"keep":[{"__proto__":[1]}]},')
    .replace('"kind":"md"', '"__proto__":{"kind":"item","polluted":true},"kind":"md"')
    .replace('"acks":{}', '"acks":{"__proto__":{"by":"x","polluted":true}}')
    .replace('"manualChecks":{', '"manualChecks":{"__proto__":{"by":"x","polluted":true},');
  const raw = JSON.parse(text);
  assert.ok(Object.hasOwn(raw, '__proto__'));
  assert.ok(Object.hasOwn(raw.later, '__proto__'));
  assert.ok(Object.hasOwn(raw.acks, '__proto__'));
  assert.ok(Object.hasOwn(raw.manualChecks, '__proto__'));
  const r = normaliseQuote(raw);
  assert.equal(r.ok, true, r.error);
  assertPlain(r.quote);
  assert.deepEqual(r.quote, { ...sampleQuote(), later: { keep: [{}] } });
});

test('constructors, copies and settings drop a "__proto__" key as well', () => {
  const cost = JSON.parse('{"__proto__":{"polluted":true},"unitCost":1,"parts":null}');
  const item = newItemRow(JSON.parse('{"__proto__":{"polluted":true},"name":"a"}'));
  assertPlain(item);
  assert.equal(item.name, 'a');
  assertPlain(newItemRow({ cost }));
  assert.deepEqual(newMdRow({ init: { cost } }).cost, { unitCost: 1, parts: null });
  assertPlain(newMdRow({ init: { cost } }));

  const quote = sampleQuote();
  quote.groups[1].rows[0].cost = cost;
  quote.later = JSON.parse('{"__proto__":{"polluted":true},"keep":1}');
  const copy = copyQuoteAsNew(quote, { userName: '작성자' });
  assertPlain(copy);
  assert.deepEqual([copy.groups[1].rows[0].cost, copy.later], [{ unitCost: 1, parts: null }, { keep: 1 }]);

  const settings = normaliseSettings(JSON.parse(JSON.stringify(sampleSettings())
    .replace('{', '{"__proto__":{"polluted":true},"later":{"__proto__":{"polluted":true},"keep":1},')
    .replace('"company":{', '"company":{"__proto__":{"polluted":true},')));
  assert.equal(settings.ok, true);
  assertPlain(settings.settings);
  assert.deepEqual(settings.settings, { ...sampleSettings(), later: { keep: 1 } });
});

test('normaliseQuote writes minus zero as zero in every number field', () => {
  const raw = json(richQuote());
  raw.meta.rev = -0;
  raw.pricing.mgmtRate = -0;
  raw.pricing.profitRate = -0.0001;
  raw.pricing.adjust.manualTotal = -0;
  Object.assign(raw.groups[0].rows[0], { people: -0, daysMilli: -0, price: -0 });
  Object.assign(raw.groups[1].rows[0], { qtyMilli: -0, price: -0 });
  raw.groups[1].rows[0].cost = { unitCost: -0, parts: Object.fromEntries(COST_PART_KEYS.map((key) => [key, -0])) };
  raw.risks[0].amount = -0;
  raw.revisions[0].rev = -0;
  raw.revisions[0].total = -0;
  raw.revisions[0].snapshot.pricing.mgmtRate = -0;
  raw.revisions[0].snapshot.groups[0].rows[0].daysMilli = -0;
  Object.assign(raw.importInfo.comparisons[0], { fileWon: -0, calcWon: -0 });
  const r = normaliseQuote(raw);
  assert.equal(r.ok, true, r.error);
  const minusZeros = [];
  walk(r.quote, (node, path) => {
    for (const key of Object.keys(node)) {
      if (Object.is(node[key], -0)) minusZeros.push(`${path}.${key}`);
    }
  });
  assert.deepEqual(minusZeros, []);
  const md = r.quote.groups[0].rows[0];
  const item = r.quote.groups[1].rows[0];
  assert.deepEqual(
    [md.people, md.daysMilli, md.price, item.qtyMilli, item.price, item.cost.unitCost],
    [0, 0, 0, 0, 0, 0],
  );
  assert.deepEqual(Object.values(item.cost.parts), COST_PART_KEYS.map(() => 0));
  assert.deepEqual([r.quote.pricing.mgmtRate, r.quote.pricing.profitRate, r.quote.meta.rev], [0, 0, 0]);
});

// ---------------------------------------------------------------------------------------------------------------------
// normaliseQuote: repairs

test('a lump group is normalised to its first item row with quantity 1 and unit 식', () => {
  const three = q1With((q) => { q.groups[1].lump = true; });
  assert.equal(three.ok, true, three.error);
  assert.equal(three.quote.groups[1].lump, true);
  assert.deepEqual(three.quote.groups[1].rows, [{ ...sampleQuote().groups[1].rows[0], qtyMilli: 1000, unit: '식' }]);
  assert.deepEqual(three.quote.groups[0], sampleQuote().groups[0]);

  const forced = q1With((q) => {
    q.groups[1].lump = true;
    const [first, , third] = q.groups[1].rows;
    q.groups[1].rows = [{ id: 'n1', kind: 'note', text: '설명' }, q.groups[0].rows[0], third, first];
  });
  assert.deepEqual(forced.quote.groups[1].rows, [{ ...sampleQuote().groups[1].rows[2], qtyMilli: 1000, unit: '식' }]);
});

test('a lump group without an item row gets one empty row named after the group', () => {
  for (const rows of [[], [{ id: 'n1', kind: 'note', text: '설명' }], sampleQuote().groups[0].rows, undefined]) {
    const r = q1With((q) => { q.groups[0].lump = true; q.groups[0].rows = rows; });
    assert.equal(r.ok, true, r.error);
    const [row, ...rest] = r.quote.groups[0].rows;
    assert.deepEqual(rest, []);
    assert.match(row.id, ID);
    assert.deepEqual(row, newItemRow({ id: row.id, name: '설계', qtyMilli: 1000, unit: '식' }));
  }
});

test('normaliseQuote gives the quote and every group, row and risk an id of its own', () => {
  const r = q1With((q) => {
    delete q.id;
    delete q.groups[0].id;
    q.groups[1].id = '';
    q.groups[0].rows[1].id = 'r1';
    q.groups[1].rows[0].id = 'r1';
    delete q.groups[1].rows[1].id;
    q.groups[1].rows[2].id = 7;
    q.risks = [
      { id: 'k1', text: 'a', kind: 'ours', amount: null },
      { id: 'k1', text: 'b', kind: 'ours', amount: null },
    ];
  });
  assert.equal(r.ok, true, r.error);
  const q = r.quote;
  assert.match(q.id, ID);
  for (const g of q.groups) assert.match(g.id, ID);
  const rowIds = q.groups.flatMap((g) => g.rows.map((row) => row.id));
  assert.equal(rowIds[0], 'r1');
  assert.match(rowIds[1], ID);
  assert.match(rowIds[2], ID);
  assert.match(rowIds[3], ID);
  assert.equal(rowIds[4], '7');
  assert.equal(new Set(rowIds).size, 5);
  assert.equal(q.risks[0].id, 'k1');
  assert.match(q.risks[1].id, ID);

  const same = q1With((q) => {
    q.groups[1].id = 'x';
    q.groups[1].rows[0].id = 'x';
    q.risks = [{ id: 'x', text: '', kind: 'ours' }];
  });
  assert.deepEqual([same.quote.groups[1].id, same.quote.groups[1].rows[0].id, same.quote.risks[0].id], ['x', 'x', 'x']);
});

// ---------------------------------------------------------------------------------------------------------------------
// normaliseQuote: what it refuses

test('normaliseQuote refuses what is not a quote work file', () => {
  const refusal = { ok: false, code: 'not-quote', error: '견적 작업 파일이 아닙니다.' };
  const junk = [
    undefined, null, {}, [], '', 'ss-quote', 42, true, { format: 'ss-quote-settings', version: 1 }, sampleSettings(),
    [sampleQuote()], { version: 1, groups: [] }, { format: 'SS-QUOTE', version: 1 },
    Object.assign([], { format: 'ss-quote', version: 1 }),
  ];
  for (const value of junk) assert.deepEqual(normaliseQuote(value), refusal);
});

test('normaliseQuote refuses a quote saved by a newer version', () => {
  const refusal = {
    ok: false, code: 'newer-version', error: '이 견적은 더 새 버전의 프로그램으로 저장되어 열 수 없습니다.',
  };
  assert.deepEqual(normaliseQuote({ ...sampleQuote(), version: 2 }), refusal);
  assert.deepEqual(normaliseQuote({ format: 'ss-quote', version: 2, somethingNew: [] }), refusal);
  assert.deepEqual(normaliseQuote({ format: 'ss-quote', version: 1.5 }), refusal);
  assert.deepEqual(normaliseQuote({ format: 'ss-quote', version: 1e9 }), refusal);
});

test('normaliseQuote refuses a version it cannot read', () => {
  for (const version of [undefined, null, 0, -1, '1', '2', NaN, true, {}]) {
    assertInvalid(normaliseQuote({ ...sampleQuote(), version }), 'version', /버전/);
  }
});

test('a row of an unknown kind is invalid, and the message names the place', () => {
  const r = q1With((q) => { q.groups[1].rows[0].kind = 'weird'; });
  assert.deepEqual(Object.keys(r), ['ok', 'code', 'error']);
  assertInvalid(r, 'groups[1].rows[0].kind', /2번 그룹 1번째 행/);
  assertInvalid(q1With((q) => { delete q.groups[0].rows[1].kind; }), 'groups[0].rows[1].kind', /1번 그룹 2번째 행/);
  assertInvalid(q1With((q) => { q.groups[0].rows[1] = null; }), 'groups[0].rows[1]', /1번 그룹 2번째 행/);
  assertInvalid(q1With((q) => { q.groups[0].rows[1] = 'row'; }), 'groups[0].rows[1]', /1번 그룹 2번째 행/);
});

test('numbers that must be whole are invalid when they are not', () => {
  const places = [
    [(q, v) => { q.groups[1].rows[2].qtyMilli = v; }, 'groups[1].rows[2].qtyMilli', /2번 그룹 3번째 행.*수량/],
    [(q, v) => { q.groups[1].rows[2].price = v; }, 'groups[1].rows[2].price', /2번 그룹 3번째 행.*단가/],
    [(q, v) => { q.groups[0].rows[0].people = v; }, 'groups[0].rows[0].people', /1번 그룹 1번째 행.*인원/],
    [(q, v) => { q.groups[0].rows[0].daysMilli = v; }, 'groups[0].rows[0].daysMilli', /1번 그룹 1번째 행.*일수/],
    [(q, v) => { q.groups[0].rows[1].price = v; }, 'groups[0].rows[1].price', /1번 그룹 2번째 행.*단가/],
    [(q, v) => { q.groups[1].rows[0].cost = { unitCost: v, parts: null }; }, 'groups[1].rows[0].cost.unitCost', /원가/],
    [(q, v) => { q.groups[1].rows[0].cost = { unitCost: null, parts: { material: v } }; },
      'groups[1].rows[0].cost.parts.material', /원가.*소재/],
    [(q, v) => { q.groups[1].rows[0].cost = { unitCost: null, parts: { material: 1, expense: v } }; },
      'groups[1].rows[0].cost.parts.expense', /원가.*경비/],
    [(q, v) => { q.risks = [{ id: 'k1', text: '위험', kind: 'ours', amount: v }]; }, 'risks[0].amount', /리스크.*1번.*금액/],
    [(q, v) => { q.pricing.adjust.manualTotal = v; }, 'pricing.adjust.manualTotal', /합계/],
    [(q, v) => { q.meta.rev = v; }, 'meta.rev', /개정/],
  ];
  for (const [set, path, words] of places) {
    for (const bad of NOT_NUMBERS) assertInvalid(q1With((q) => set(q, bad)), path, words);
    assert.equal(q1With((q) => set(q, 0)).ok, true, path);
  }
  assertInvalid(q1With((q) => { q.meta.rev = -1; }), 'meta.rev', /개정/);
});

test('values outside their lists are invalid', () => {
  const places = [
    [(q, v) => { q.meta.status = v; }, 'meta.status', /상태/, ['done', 'DRAFT', '', 1, {}, []]],
    [(q, v) => { q.groups[1].rows[1].basis = v; }, 'groups[1].rows[1].basis', /2번 그룹 2번째 행.*근거/,
      ['sure', '확인', '', 0, {}]],
    [(q, v) => { q.pricing.adjust.mode = v; }, 'pricing.adjust.mode', /조정/, ['up', '', undefined, null, 1, {}]],
    [(q, v) => { q.pricing.adjust.unit = v; }, 'pricing.adjust.unit', /조정/,
      [500, 100, '1000', undefined, null, 1000.5]],
    [(q, v) => { q.pricing.detailUnit = v; }, 'pricing.detailUnit', /내역서/, [10, 0, '1000', 100, true]],
    [(q, v) => { q.groups[1].rows[0].ref = { kind: v, memo: '' }; }, 'groups[1].rows[0].ref.kind', /대조/,
      ['maker', 0, {}]],
    [(q, v) => { q.groups[1].rows[0].source = { type: v, label: '', date: '' }; },
      'groups[1].rows[0].source.type', /출처/, ['web', '', undefined, null, 3]],
    [(q, v) => { q.risks = [{ id: 'k1', text: '', kind: v, amount: null }]; }, 'risks[0].kind', /리스크/,
      ['maybe', '', 2, []]],
  ];
  for (const [set, path, words, bads] of places) {
    for (const bad of bads) assertInvalid(q1With((q) => set(q, bad)), path, words);
  }
});

test('rates and the adjust rule have no default: a quote without them is invalid', () => {
  for (const bad of [undefined, null, '3', NaN, Infinity, true, {}, []]) {
    assertInvalid(q1With((q) => { q.pricing.mgmtRate = bad; }), 'pricing.mgmtRate', /관리비/);
    assertInvalid(q1With((q) => { q.pricing.profitRate = bad; }), 'pricing.profitRate', /기업이윤/);
  }
  for (const bad of [undefined, null, 'round', 5, []]) {
    assertInvalid(q1With((q) => { q.pricing.adjust = bad; }), 'pricing.adjust', /조정/);
    assertInvalid(q1With((q) => { q.pricing = bad; }), 'pricing');
  }
  assertInvalid(normaliseQuote({ format: 'ss-quote', version: 1 }), 'pricing');
});

test('the quote date is a real calendar date or empty: a date that cannot be read is dropped, the file opens', () => {
  for (const date of ['', '2026-12-03', '2024-02-29']) {
    assert.equal(q1With((q) => { q.header.date = date; }).quote.header.date, date);
  }
  assert.equal(q1With((q) => { q.header.date = null; }).quote.header.date, '');
  const notDates = [
    '2026-02-31', '2026/12/03', '2026.12.03', '2026년 12월 3일', ' 2026-12-03', '26-12-03', '20261-12-03',
    20261203, 46359, true,
  ];
  for (const date of notDates) {
    const r = q1With((q) => { q.header.date = date; });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.quote, { ...sampleQuote(), header: { ...sampleQuote().header, date: '' } });
  }
  for (const date of [{}, ['2026-12-03']]) {
    assertInvalid(q1With((q) => { q.header.date = date; }), 'header.date', /견적일/);
  }
});

test('true/false fields are invalid when they hold something else', () => {
  for (const bad of ['true', 'false', 0, 1, {}, []]) {
    assertInvalid(q1With((q) => { q.groups[0].lump = bad; }), 'groups[0].lump', /1번 그룹/);
    assertInvalid(q1With((q) => { q.groups[1].rows[1].recheck = bad; }), 'groups[1].rows[1].recheck', /2번 그룹 2번째 행/);
    assertInvalid(q1With((q) => { q.pricing.tailRows = bad; }), 'pricing.tailRows', /내역서/);
  }
});

test('lists and records of the wrong type are invalid', () => {
  const places = [
    [(q, v) => { q.groups = v; }, 'groups'],
    [(q, v) => { q.groups[0] = v; }, 'groups[0]'],
    [(q, v) => { q.groups[1].rows = v; }, 'groups[1].rows'],
    [(q, v) => { q.notes = v; }, 'notes'],
    [(q, v) => { q.risks = v; }, 'risks'],
    [(q, v) => { q.risks = [v]; }, 'risks[0]'],
    [(q, v) => { q.revisions = v; }, 'revisions'],
    [(q, v) => { q.revisions = [v]; }, 'revisions[0]'],
    [(q, v) => { q.meta = v; }, 'meta'],
    [(q, v) => { q.header = v; }, 'header'],
    [(q, v) => { q.groups[1].rows[0].cost = v; }, 'groups[1].rows[0].cost'],
    [(q, v) => { q.groups[1].rows[0].cost = { unitCost: 1, parts: v }; }, 'groups[1].rows[0].cost.parts'],
    [(q, v) => { q.groups[1].rows[0].ref = v; }, 'groups[1].rows[0].ref'],
    [(q, v) => { q.groups[1].rows[0].source = v; }, 'groups[1].rows[0].source'],
    [(q, v) => { q.acks = { a1: v }; }, 'acks.a1'],
    [(q, v) => { q.manualChecks = { drawingQty: v, printCheck: null }; }, 'manualChecks.drawingQty'],
    [(q, v) => { q.importInfo = v; }, 'importInfo'],
    [(q, v) => { q.importInfo = { sourceName: 'a.xlsx', importedAt: '', comparisons: v, issues: [] }; },
      'importInfo.comparisons'],
    [(q, v) => { q.importInfo = { sourceName: 'a.xlsx', importedAt: '', comparisons: [v], issues: [] }; },
      'importInfo.comparisons[0]'],
  ];
  for (const [set, path] of places) {
    for (const bad of ['text', 5, true]) assertInvalid(q1With((q) => set(q, bad)), path);
  }
  for (const path of ['groups', 'notes', 'risks', 'revisions']) {
    assertInvalid(q1With((q) => { q[path] = { 0: 'x' }; }), path);
  }
  for (const path of ['meta', 'header', 'acks', 'manualChecks', 'importInfo']) {
    assertInvalid(q1With((q) => { q[path] = ['x']; }), path);
  }
});

test('a hole in a list is read like a missing entry and is never passed on as a hole', () => {
  // JSON cannot hold a hole, but a quote object that was built in memory can.
  const holed = (change) => {
    const raw = sampleQuote();
    change(raw);
    return normaliseQuote(raw);
  };
  assertInvalid(holed((q) => { delete q.groups[0]; }), 'groups[0]', /1번 그룹/);
  assertInvalid(holed((q) => { delete q.groups[1].rows[1]; }), 'groups[1].rows[1]', /2번 그룹 2번째 행/);
  assertInvalid(holed((q) => { q.risks = new Array(1); }), 'risks[0]', /리스크/);
  assertInvalid(holed((q) => { q.revisions = new Array(2); }), 'revisions[0]', /확정 기록 1번/);
  const notes = holed((q) => { q.notes.length = 3; }).quote.notes;
  assert.deepEqual(notes, [NOTE_MD, NOTE_VAT, '']);
  assert.deepEqual(Object.keys(notes), ['0', '1', '2']);
});

test('text fields that hold a list or a record are invalid', () => {
  const places = [
    [(q, v) => { q.header.project = v; }, 'header.project', /공사명/],
    [(q, v) => { q.header.customer = v; }, 'header.customer', /수신/],
    [(q, v) => { q.groups[0].name = v; }, 'groups[0].name', /1번 그룹/],
    [(q, v) => { q.groups[1].rows[0].name = v; }, 'groups[1].rows[0].name', /2번 그룹 1번째 행.*품명/],
    [(q, v) => { q.groups[1].rows[0].remark = v; }, 'groups[1].rows[0].remark', /비고/],
    [(q, v) => { q.groups[0].rows[0].mdRateName = v; }, 'groups[0].rows[0].mdRateName', /M\/D/],
    [(q, v) => { q.notes[1] = v; }, 'notes[1]', /2번째 줄/],
    [(q, v) => { q.pricing.adjust.label = v; }, 'pricing.adjust.label', /조정/],
    [(q, v) => { q.id = v; }, 'id'],
  ];
  for (const [set, path, words] of places) {
    for (const bad of [{}, ['x'], { toString: 1 }, 10n, Symbol('x'), () => 'x']) {
      assertInvalid(q1With((q) => set(q, bad)), path, words);
    }
  }
});

test('history and import records are checked like the rest', () => {
  const withHistory = (change) => {
    const raw = json(richQuote());
    change(raw);
    return normaliseQuote(raw);
  };
  assertInvalid(withHistory((q) => { q.revisions[0].snapshot.groups[1].rows[0].price = 6400000.5; }),
    'revisions[0].snapshot.groups[1].rows[0].price', /확정 기록 1번.*2번 그룹 1번째 행.*단가/);
  assertInvalid(withHistory((q) => { q.revisions[1].snapshot.pricing.adjust.mode = 'up'; }),
    'revisions[1].snapshot.pricing.adjust.mode', /확정 기록 2번/);
  assertInvalid(withHistory((q) => { q.revisions[1].snapshot.header.date = ['x']; }),
    'revisions[1].snapshot.header.date', /확정 기록 2번.*견적일/);
  const oddDate = withHistory((q) => { q.revisions[1].snapshot.header.date = 'x'; });
  assert.equal(oddDate.quote.revisions[1].snapshot.header.date, '');
  assertInvalid(withHistory((q) => { delete q.revisions[0].snapshot; }), 'revisions[0].snapshot', /확정 기록 1번/);
  assertInvalid(withHistory((q) => { q.revisions[0].snapshot = 'x'; }), 'revisions[0].snapshot');
  assertInvalid(withHistory((q) => { delete q.revisions[0].snapshot.pricing; }), 'revisions[0].snapshot.pricing');
  for (const bad of [1.5, '20000000', {}, true]) {
    assertInvalid(withHistory((q) => { q.revisions[0].total = bad; }), 'revisions[0].total', /확정 기록 1번.*합계/);
  }
  for (const bad of [undefined, null, -1, 0.5, '0']) {
    assertInvalid(withHistory((q) => { q.revisions[0].rev = bad; }), 'revisions[0].rev', /확정 기록 1번/);
  }
  assert.equal(withHistory((q) => { q.revisions[0].total = null; }).quote.revisions[0].total, null);
  const partial = withHistory((q) => {
    delete q.revisions[0].reason;
    delete q.revisions[0].snapshot.notes;
  });
  assert.deepEqual([partial.quote.revisions[0].reason, partial.quote.revisions[0].snapshot.notes], ['', []]);

  for (const bad of ['4800000', NaN, Infinity, {}, true]) {
    assertInvalid(withHistory((q) => { q.importInfo.comparisons[0].fileWon = bad; }),
      'importInfo.comparisons[0].fileWon');
    assertInvalid(withHistory((q) => { q.importInfo.comparisons[1].calcWon = bad; }),
      'importInfo.comparisons[1].calcWon');
  }
  assertInvalid(withHistory((q) => { q.importInfo.comparisons[0].equal = 'yes'; }), 'importInfo.comparisons[0].equal');
  assertInvalid(withHistory((q) => { q.importInfo.issues = [{}]; }), 'importInfo.issues[0]');
});

test('a snapshot keeps its own ids even when the current quote uses the same ones', () => {
  const r = normaliseQuote(json(richQuote()));
  assert.deepEqual(r.quote.revisions[0].snapshot.groups.map((g) => [g.id, ...g.rows.map((row) => row.id)]),
    [['g1', 'r1', 'r2'], ['g2', 'r3', 'r4', 'r5']]);
  assert.deepEqual(r.quote.groups.map((g) => g.id), ['g1', 'g2', 'g3']);
});

test('normaliseQuote never throws', () => {
  const cyclic = json(sampleQuote());
  cyclic.self = cyclic;
  const cyclicRow = json(sampleQuote());
  cyclicRow.groups[0].rows[0].loop = cyclicRow.groups;
  const getter = { format: 'ss-quote', version: 1, get groups() { throw new Error('boom'); } };
  const trap = new Proxy({}, { get() { throw new Error('boom'); } });
  const deepRoot = json(sampleQuote());
  let deep = deepRoot;
  for (let i = 0; i < 20000; i += 1) {
    deep.next = {};
    deep = deep.next;
  }
  const odd = json(sampleQuote());
  odd.header.customer = Symbol('x');
  const bare = Object.assign(Object.create(null), json(sampleQuote()));
  const hostile = [
    cyclic, cyclicRow, getter, trap, deepRoot, odd, Symbol('x'), 10n, () => {}, new Date(0), new Map(),
    { format: 'ss-quote', version: 1, pricing: 10n },
    { format: 'ss-quote', version: 1, id: { toString() { throw new Error('boom'); } } },
  ];
  for (const input of hostile) {
    let result;
    assert.doesNotThrow(() => { result = normaliseQuote(input); });
    assert.equal(result.ok, false);
    assert.ok(['not-quote', 'invalid'].includes(result.code));
    assert.match(result.error, HANGUL);
  }
  assert.deepEqual(normaliseQuote(bare), { ok: true, quote: sampleQuote() });
});

// ---------------------------------------------------------------------------------------------------------------------
// copy, small helpers

test('copyQuoteAsNew makes a fresh draft whose prices must be checked again', () => {
  const original = deepFreeze(richQuote());
  const now = new Date(2027, 0, 15, 8, 0);
  const copy = copyQuoteAsNew(original, { userName: '작성자', now, sourceLabel: '조립라인 컨베이어 이설 공사 R1 · 테스트산업(주)' });

  assert.match(copy.id, ID);
  assert.notEqual(copy.id, original.id);
  assert.deepEqual(copy.meta, {
    createdAt: now.toISOString(), createdBy: '작성자', savedAt: null, savedBy: null, status: 'draft', rev: 0,
  });
  assert.deepEqual(copy.header, { ...original.header, date: '2027-01-15' });
  const { adjust: copiedAdjust, ...copiedRest } = copy.pricing;
  const { adjust: originalAdjust, ...originalRest } = original.pricing;
  assert.deepEqual(copiedRest, originalRest);
  assert.deepEqual(copiedAdjust, { ...originalAdjust, manualTotal: null }, 'a negotiated total is not carried into a new quote');
  assert.deepEqual(copy.notes, original.notes);
  assert.deepEqual([copy.acks, copy.revisions, copy.importInfo], [{}, [], null]);
  assert.deepEqual(copy.manualChecks, { drawingQty: null, printCheck: null });

  const idsOf = (q) => [
    q.id,
    ...q.groups.map((g) => g.id),
    ...q.groups.flatMap((g) => g.rows.map((r) => r.id)),
    ...q.risks.map((k) => k.id),
  ];
  const oldIds = new Set(idsOf(original));
  const newIds = idsOf(copy);
  assert.equal(new Set(newIds).size, newIds.length);
  for (const id of newIds) {
    assert.match(id, ID);
    assert.equal(oldIds.has(id), false);
  }

  assert.deepEqual(copy.risks.map(({ id, ...rest }) => rest), original.risks.map(({ id, ...rest }) => rest));
  const withoutIdAndRows = ({ id, rows, ...rest }) => rest;
  assert.deepEqual(copy.groups.map(withoutIdAndRows), original.groups.map(withoutIdAndRows));
  const source = { type: 'quote', label: '조립라인 컨베이어 이설 공사 R1 · 테스트산업(주)', date: '2026-12-03' };
  const pairs = original.groups.flatMap((g, gi) => g.rows.map((row, ri) => [row, copy.groups[gi].rows[ri]]));
  assert.equal(pairs.length, 7);
  for (const [before, after] of pairs) {
    if (before.kind === 'note') {
      assert.deepEqual(after, { ...before, id: after.id });
    } else {
      assert.deepEqual(after, { ...before, id: after.id, basis: 'estimated', recheck: true, source });
    }
  }
  assert.deepEqual(copy.groups[1].rows[0].cost, { unitCost: 4900000, parts: null });
  assert.deepEqual(copy.groups[1].rows[0].ref, { kind: 'vendor', memo: '견적서 받음' });
  assert.deepEqual(copy.groups[1].rows[2].cost, original.groups[1].rows[2].cost);

  assert.deepEqual(sharedParts(original, copy), []);
  assert.deepEqual(Object.keys(copy), Object.keys(original));
  assert.deepEqual(normaliseQuote(json(copy)), { ok: true, quote: copy });
});

test('copyQuoteAsNew leaves rows without a price as they are', () => {
  const original = sampleQuote();
  original.groups[1].rows[0].price = null;
  original.groups[1].rows[0].basis = 'assumed';
  original.groups[1].rows[1].price = 0;
  original.groups[0].rows[0].price = null;
  const copy = copyQuoteAsNew(deepFreeze(original), {
    userName: '작성자', now: new Date(2026, 11, 24), sourceLabel: '출처',
  });
  const [unpriced, zero] = copy.groups[1].rows;
  assert.deepEqual([unpriced.basis, unpriced.recheck, unpriced.source], ['assumed', false, null]);
  assert.deepEqual([zero.basis, zero.recheck, zero.source],
    ['estimated', true, { type: 'quote', label: '출처', date: '2026-12-03' }]);
  const unpricedMd = copy.groups[0].rows[0];
  assert.deepEqual([unpricedMd.basis, unpricedMd.recheck, unpricedMd.source], ['confirmed', false, null]);
  assert.notEqual(copy.groups[1].rows[1].source, copy.groups[1].rows[2].source);
  assert.equal(copy.header.date, '2026-12-24');
});

test('copyQuoteAsNew names the source itself when no label is given, and copies imported quotes too', () => {
  const imported = sampleQuote();
  imported.meta.status = 'imported';
  imported.meta.rev = 2;
  const before = todayLocalISO();
  const copy = copyQuoteAsNew(imported, { userName: '작성자' });
  const after = todayLocalISO();
  assert.equal(copy.groups[1].rows[0].source.label, '조립라인 컨베이어 이설 공사 R2 · 테스트산업(주)');
  assert.equal(copy.groups[1].rows[0].source.label, sourceLabelOf(imported));
  assert.deepEqual([copy.meta.status, copy.meta.rev], ['draft', 0]);
  assert.ok(copy.header.date === before || copy.header.date === after);
  assert.equal(sourceLabelOf(sampleQuote()), '조립라인 컨베이어 이설 공사 R0 · 테스트산업(주)');
});

test('sourceLabelOf leaves out what the quote does not have', () => {
  const q = sampleQuote();
  q.header.customer = ' ';
  assert.equal(sourceLabelOf(q), '조립라인 컨베이어 이설 공사 R0');
  q.header.project = '';
  q.meta.rev = 3;
  assert.equal(sourceLabelOf(q), 'R3');
  q.header.customer = '테스트산업(주)';
  assert.equal(sourceLabelOf(q), 'R3 · 테스트산업(주)');
  for (const junk of [null, undefined, {}, { header: null, meta: null }]) assert.equal(sourceLabelOf(junk), 'R0');
});

test('copyQuoteAsNew needs a quote', () => {
  const refusal = { name: 'TypeError', message: /a quote is required/ };
  for (const junk of [null, undefined, [], 'q1', 12]) {
    assert.throws(() => copyQuoteAsNew(junk, { userName: '작성자' }), refusal);
  }
});

test('copyQuoteAsNew copes with a record that lacks its lists, and with no user name', () => {
  const bare = { format: 'ss-quote', version: 1, header: { project: '가' } };
  const copy = copyQuoteAsNew(bare, { now: new Date(2026, 11, 24) });
  assert.deepEqual([copy.groups, copy.risks, copy.revisions, copy.acks], [[], [], [], {}]);
  assert.deepEqual(copy.header, { project: '가', date: '2026-12-24' });
  assert.equal(copy.meta.createdBy, '');
  assert.match(copy.id, ID);
  assert.equal(copyQuoteAsNew(sampleQuote()).meta.createdBy, '');
  assert.equal(copyQuoteAsNew({ ...sampleQuote(), groups: [{ id: 'g1', name: '설계' }] }).groups[0].rows.length, 0);
});

test('data that refers to itself is refused with a clear error instead of running out of stack', () => {
  const tooDeep = { name: 'RangeError', message: /nested too deeply/ };
  const cyclic = sampleQuote();
  cyclic.self = cyclic;
  assert.throws(() => copyQuoteAsNew(cyclic, { userName: '작성자' }), tooDeep);
  const loop = {};
  loop.loop = loop;
  assert.throws(() => newItemRow({ cost: loop }), tooDeep);
  assert.throws(() => newMdRow({ init: { cost: loop } }), tooDeep);
});

test('canEdit: drafts and quotes under review only', () => {
  const withStatus = (status) => ({ ...sampleQuote(), meta: { ...sampleQuote().meta, status } });
  assert.equal(canEdit(withStatus('draft')), true);
  assert.equal(canEdit(withStatus('review')), true);
  assert.equal(canEdit(withStatus('final')), false);
  assert.equal(canEdit(withStatus('imported')), false);
  assert.equal(canEdit(withStatus('weird')), false);
  for (const junk of [null, undefined, {}, { meta: null }, 'draft']) assert.equal(canEdit(junk), false);
});

test('isQuoteFile looks only at the format marker', () => {
  assert.equal(isQuoteFile(sampleQuote()), true);
  assert.equal(isQuoteFile({ format: 'ss-quote' }), true);
  assert.equal(isQuoteFile({ format: 'ss-quote', version: 99 }), true);
  const junk = [
    undefined, null, {}, [], 'ss-quote', 1, sampleSettings(), { format: 'ss-quote-settings' }, ['ss-quote'],
    Object.assign([], { format: 'ss-quote' }),
    new Proxy({}, { get() { throw new Error('boom'); } }),
  ];
  for (const value of junk) assert.equal(isQuoteFile(value), false);
});

test('normaliseText: NFC, trimmed, inner whitespace collapsed', () => {
  assert.equal(normaliseText(' 지지  프레임 '), '지지 프레임');
  assert.equal(normaliseText('a\t\tb\r\nc\u00a0\u3000d'), 'a b c d');
  assert.equal(normaliseText('지지'.normalize('NFD')), '지지');
  assert.equal(normaliseText('지지'.normalize('NFD')).length, 2);
  assert.equal(normaliseText('SS400 □100'), 'SS400 □100');
  assert.equal(normaliseText(''), '');
  assert.equal(normaliseText('   '), '');
  assert.equal(normaliseText(null), '');
  assert.equal(normaliseText(undefined), '');
  assert.equal(normaliseText(12), '12');
  for (const junk of [{}, ['a'], 10n, Symbol('x'), () => 'a']) assert.equal(normaliseText(junk), '');
});

test('matchKey: the same item whatever the spacing and letter case', () => {
  assert.equal(matchKey(' 지지  프레임 ', 'SS400', 'EA'), matchKey('지지 프레임', 'ss400', 'ea'));
  assert.equal(matchKey('지지 프레임', 'SS400', 'EA'), '지지 프레임\u0001ss400\u0001ea');
  assert.equal(matchKey('지지 프레임'.normalize('NFD'), 'SS400', 'EA'), matchKey('지지 프레임', 'SS400', 'EA'));
  assert.notEqual(matchKey('지지 프레임', 'SS400', 'EA'), matchKey('지지프레임', 'SS400', 'EA'));
  assert.notEqual(matchKey('지지 프레임', 'SS400', 'EA'), matchKey('지지 프레임', 'SS400', 'SET'));
  assert.notEqual(matchKey('a', 'b', ''), matchKey('a b', '', ''));
  assert.notEqual(matchKey('a', '', 'b'), matchKey('a', 'b', ''));
  assert.notEqual(matchKey('a\u0001b', 'c', ''), matchKey('a', 'b\u0001c', ''));
  assert.equal(matchKey('품명', undefined, null), '품명\u0001\u0001');
  assert.equal(matchKey('지지 프레임', 'SS400', ''), matchKey(' 지지 프레임', 'ss400'));
});

test('quoteSummary: the facts the list shows', () => {
  assert.deepEqual(quoteSummary(sampleQuote(), 20000000), {
    id: 'q1', customer: '테스트산업(주)', project: '조립라인 컨베이어 이설 공사', date: '2026-12-03', status: 'draft', rev: 0,
    totalWon: 20000000, savedAt: null, savedBy: null,
  });
  assert.deepEqual(quoteSummary(richQuote(), 19000000), {
    id: 'q2', customer: '테스트산업(주)', project: '조립라인 컨베이어 이설 공사', date: '2026-12-03', status: 'final', rev: 1,
    totalWon: 19000000, savedAt: '2026-12-10T02:00:00.000Z', savedBy: '확정자',
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// review R1-model

test('copyQuoteAsNew clears a manual total so the copy follows its own items', () => {
  const q = sampleQuote();
  q.pricing.adjust = { mode: 'manual', unit: 1000000, manualTotal: 19000000, label: '네고' };
  const copy = copyQuoteAsNew(q, { userName: '작성자', now: new Date(2027, 0, 15, 9) });
  assert.deepEqual(copy.pricing.adjust, { mode: 'manual', unit: 1000000, manualTotal: null, label: '네고' });
  assert.equal(q.pricing.adjust.manualTotal, 19000000, 'the original keeps its amount');
  const plain = sampleQuote();
  assert.deepEqual(copyQuoteAsNew(plain, { userName: '작성자', now: new Date(2027, 0, 15, 9) }).pricing, plain.pricing);
});

test('matchKey ignores characters that cannot be seen', () => {
  const clean = matchKey('지지 프레임 보강', 'SS400 □100', 'EA');
  for (const ch of ['\u200b', '\u200c', '\u200d', '\u2060', '\u00ad', '\u200e', '\u200f', '\ufeff']) {
    assert.equal(matchKey('지지 프레임 보강' + ch, 'SS400 □100', 'EA'), clean, `trailing U+${ch.codePointAt(0).toString(16)}`);
    assert.equal(matchKey('지지 프레' + ch + '임 보강', 'SS400 □100', 'E' + ch + 'A'), clean, `inside U+${ch.codePointAt(0).toString(16)}`);
  }
  assert.equal(normaliseText('가상\u200b 부품\ufeff B'), '가상 부품 B');
});

test('normaliseSettings keeps the cost limit at 100 and rejects rates that overflow', () => {
  for (const max of [250, 1e9, 50, 0.5, 0, -1, '120']) {
    const r = normaliseSettings({ ...sampleSettings(), thresholds: { ok: 78, floor: 88, max } });
    assert.equal(r.ok, true);
    assert.equal(r.settings.thresholds.max, 100, `max ${max}`);
  }
  for (const big of [1e306, -1e306, 1.79e308]) {
    const r = normaliseSettings({ ...sampleSettings(), rates: { mgmt: big, profit: 7 } });
    assert.equal(r.ok, true);
    assert.equal(r.settings.rates.mgmt, null, `rate ${big}`);
    assert.equal(r.settings.rates.profit, 7);
  }
});

test('normaliseSettings de-duplicates long name lists in linear time', () => {
  const names = Array.from({ length: 50000 }, (_, i) => `협력 가상 ${i}`);
  const started = performance.now();
  const r = normaliseSettings({ ...sampleSettings(), partnerNames: [...names, ...names] });
  const ms = performance.now() - started;
  assert.equal(r.ok, true);
  assert.equal(r.settings.partnerNames.length, 50000);
  assert.ok(ms < 1500, `took ${Math.round(ms)} ms`);
});
