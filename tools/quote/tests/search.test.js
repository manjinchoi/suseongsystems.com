// core/search.js: the index of the catalogue and the past quotes, the search, and the rows a hit inserts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildIndex, searchItems } from '../../../quote/js/core/search.js';
import { applyEdit } from '../../../quote/js/core/edit.js';
import { newItemRow, newMdRow, normaliseQuote } from '../../../quote/js/core/model.js';
import { sampleQuote, sampleSettings } from './helpers.js';

function catalogRow(init) {
  return {
    category: '', name: '', spec: '', unit: '', price: null, cost: null, basis: '', source: '', date: '', remark: '',
    extra: {}, ...init,
  };
}

function catalog() {
  return [
    catalogRow({ category: '구매품', name: '감속기', spec: '1/30 0.4kW', unit: 'EA', price: 420000, cost: 350000,
      basis: 'confirmed', source: '대리점', date: '2026-10-02', remark: '내부 메모' }),
    catalogRow({ category: '가공품', name: '브래킷', spec: 'SS400 t9', unit: 'EA', price: 35000, date: '2026-11-15' }),
    catalogRow({ category: '구매품', name: '서보 모터', spec: '400W', unit: 'SET', price: 610000, cost: null, date: '' }),
    catalogRow({ category: '인건비', name: '기구 설계', spec: '', unit: 'M/D', price: 300000, date: '2026-11-15' }),
  ];
}

/** Two past quotes besides Q1 (the open one). */
function quotes() {
  const open = sampleQuote();
  const older = sampleQuote();
  older.id = 'q-old';
  older.header = { ...older.header, customer: '샘플모터스(주)', project: '팔레트 리프터 개조', date: '2026-11-21' };
  older.meta.rev = 1;
  older.groups[1].rows.push(newItemRow({ id: 'r9', name: '분리·이동', spec: 'L=18m', qtyMilli: 2000, unit: '식', price: 6400000 }));
  older.groups[1].rows.push(newItemRow({ id: 'r10', name: '도장', spec: '', qtyMilli: 1000, unit: '식', price: null }));
  older.groups[1].rows[2].cost = { unitCost: 500000, parts: null };
  older.groups[1].rows[2].remark = '현장 협의';
  const newer = sampleQuote();
  newer.id = 'q-new';
  newer.header = { ...newer.header, customer: '가상전자(주)', project: '검사기 이설', date: '2026-12-01' };
  newer.groups = [{ id: 'g1', name: '이설', spec: '', remark: '', lump: false, rows: [
    newItemRow({ id: 'a1', name: '검사기 분해', spec: '', qtyMilli: 1000, unit: '식', price: 900000 }),
    { id: 'n1', kind: 'note', text: '감속기 별도' },
  ] }];
  return [
    { fileName: '테스트산업(주)_조립라인 컨베이어 이설 공사.json', quote: open },
    { fileName: '샘플모터스(주)_팔레트 리프터 개조.json', quote: older },
    { fileName: '가상전자(주)_검사기 이설.json', quote: newer },
  ];
}

const index = () => buildIndex({ catalog: catalog(), quotes: quotes(), excludeId: 'q1' });
const names = (hits) => hits.map((hit) => hit.name);

test('an empty query gives the newest entries of each kind: catalogue by 기준일, past quotes by date then file', () => {
  const r = searchItems(index(), '');
  assert.deepEqual(names(r.catalog), ['브래킷', '기구 설계', '감속기', '서보 모터']);
  assert.deepEqual(names(r.past), ['검사기 분해', '기구 설계', '제어 설계', '분리·이동', '구동부 재조립', '지지 프레임 보강']);
  assert.deepEqual(r.counts, { catalog: 4, past: 6 });
  assert.deepEqual(searchItems(index(), '   ').counts, { catalog: 4, past: 6 });
});

test('the open quote, note rows and rows without a price are left out; a repeated item appears once per quote', () => {
  const past = searchItems(index(), '').past;
  assert.ok(past.every((hit) => hit.customer !== '테스트산업(주)'), 'the open quote is excluded');
  assert.ok(!names(past).includes('도장'), 'no price, no hit');
  assert.ok(!names(past).includes('감속기 별도'), 'notes are not items');
  // 분리·이동 L=18m 식 at 6,400,000 twice in the older quote: once
  assert.equal(names(past).filter((name) => name === '분리·이동').length, 1);
  // without excludeId the open quote counts too, and its rows appear with its own source
  const all = searchItems(buildIndex({ catalog: [], quotes: quotes() }), '분리');
  assert.deepEqual(all.past.map((hit) => hit.sourceLabel),
    ['조립라인 컨베이어 이설 공사 R0 · 테스트산업(주)', '팔레트 리프터 개조 R1 · 샘플모터스(주)']);
});

test('every word of the query must occur in name, spec and category / customer / project, ignoring case', () => {
  const ix = index();
  assert.deepEqual(names(searchItems(ix, '감속기').catalog), ['감속기']);
  assert.deepEqual(names(searchItems(ix, '구매품').catalog), ['감속기', '서보 모터']);
  assert.deepEqual(names(searchItems(ix, '구매품 400w').catalog), ['서보 모터']);
  assert.deepEqual(names(searchItems(ix, '  SS400   t9 ').catalog), ['브래킷']);
  assert.deepEqual(names(searchItems(ix, '샘플모터스 3.7KW').past), ['구동부 재조립']);
  assert.equal(searchItems(ix, '샘플모터스 모터').past.length, 5, '모터 is part of 샘플모터스: every row of that quote');
  assert.deepEqual(names(searchItems(ix, '검사기').past), ['검사기 분해']);
  assert.deepEqual(names(searchItems(ix, '리프터 설계').past), ['기구 설계', '제어 설계']);
  assert.deepEqual(searchItems(ix, '없는 품목').counts, { catalog: 0, past: 0 });
  // composed and decomposed Hangul are the same text
  assert.deepEqual(names(searchItems(ix, '감속기'.normalize('NFD')).catalog), ['감속기']);
  assert.deepEqual(names(searchItems(ix, null).catalog).length, 4);
});

test('a catalogue hit: its facts, and a template row (estimated, re-check, catalogue source, catalogue cost)', () => {
  const [hit] = searchItems(index(), '감속기').catalog;
  assert.deepEqual({ ...hit, row: null }, {
    origin: 'catalog', name: '감속기', spec: '1/30 0.4kW', unit: 'EA', price: 420000, cost: 350000, basis: 'confirmed',
    date: '2026-10-02', sourceLabel: '단가표 2026-10-02', customer: '', row: null,
  });
  assert.deepEqual(hit.row, {
    kind: 'item', name: '감속기', spec: '1/30 0.4kW', qtyMilli: null, unit: 'EA', price: 420000, remark: '', basis: 'estimated',
    source: { type: 'catalog', label: '단가표 2026-10-02', date: '2026-10-02' }, recheck: true,
    cost: { unitCost: 350000, parts: null }, ref: null,
  });
  const [undated] = searchItems(index(), '서보').catalog;
  assert.deepEqual([undated.sourceLabel, undated.row.source, undated.row.cost], ['단가표', { type: 'catalog', label: '단가표', date: '' }, null]);
});

test('a past-quote hit: its facts, and a template row without quantity, remark or cost', () => {
  const [item] = searchItems(index(), '지지 프레임').past;
  assert.deepEqual({ ...item, row: null }, {
    origin: 'quote', name: '지지 프레임 보강', spec: 'SS400 □100', unit: 'EA', price: 780000, cost: null, basis: 'estimated',
    date: '2026-11-21', sourceLabel: '팔레트 리프터 개조 R1 · 샘플모터스(주)', customer: '샘플모터스(주)', row: null,
  });
  assert.deepEqual(item.row, newItemRowWithoutId({
    name: '지지 프레임 보강', spec: 'SS400 □100', unit: 'EA', price: 780000, basis: 'estimated', recheck: true,
    source: { type: 'quote', label: '팔레트 리프터 개조 R1 · 샘플모터스(주)', date: '2026-11-21' },
  }));
  const [md] = searchItems(index(), '샘플모터스 기구').past;
  assert.deepEqual(md.row, newMdRowWithoutId({
    name: '기구 설계', price: 300000, mdRateName: '기본', basis: 'estimated', recheck: true,
    source: { type: 'quote', label: '팔레트 리프터 개조 R1 · 샘플모터스(주)', date: '2026-11-21' },
  }));
  assert.deepEqual([md.unit, md.spec, md.basis], ['M/D', '', 'confirmed']);
});

function newItemRowWithoutId(init) {
  const { id, ...row } = newItemRow(init);
  return row;
}

function newMdRowWithoutId(init) {
  const { id, ...row } = newMdRow({ init });
  return row;
}

test('a hit row goes into a quote through insertRows and the quote stays valid', () => {
  const r = searchItems(index(), '');
  const rows = [r.catalog[0].row, r.past[1].row];
  const q = applyEdit(sampleQuote(), { type: 'insertRows', groupId: 'g2', afterId: 'r3', rows });
  assert.deepEqual(q.groups[1].rows.slice(1, 3).map((row) => [row.kind, row.name, row.recheck]),
    [['item', '브래킷', true], ['md', '기구 설계', true]]);
  const back = normaliseQuote(JSON.parse(JSON.stringify(q)));
  assert.equal(back.ok, true);
  assert.deepEqual(back.quote, q);
  // every search gives fresh rows: changing one does not change the index
  r.catalog[0].row.name = 'changed';
  assert.equal(searchItems(index(), '').catalog[0].row.name, '브래킷');
});

test('limit cuts each list; counts keep the full numbers', () => {
  const many = Array.from({ length: 120 }, (_, i) => catalogRow({ name: `부품 ${i}`, date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}` }));
  const ix = buildIndex({ catalog: many, quotes: [] });
  const r = searchItems(ix, '부품');
  assert.equal(r.catalog.length, 50);
  assert.deepEqual(r.counts, { catalog: 120, past: 0 });
  assert.equal(r.catalog[0].date, '2026-01-28');
  assert.equal(searchItems(ix, '부품', { limit: 5 }).catalog.length, 5);
  assert.equal(searchItems(ix, '부품', { limit: 0 }).catalog.length, 50);
});

test('odd input never throws', () => {
  assert.deepEqual(buildIndex(), { catalog: [], past: [] });
  assert.deepEqual(buildIndex({ catalog: 'x', quotes: null }), { catalog: [], past: [] });
  const ix = buildIndex({ catalog: [null, 3, catalogRow({ name: 7, price: 1.5, cost: '1', basis: 'sure' })],
    quotes: [null, { fileName: 3, quote: null }, { quote: { id: 'x', header: null, groups: [null, { rows: [null, 5] }] } }] });
  assert.deepEqual(searchItems(ix, '').counts, { catalog: 1, past: 0 });
  assert.deepEqual(searchItems(ix, '').catalog[0].row.price, null);
  assert.deepEqual(searchItems(null, 'x'), { catalog: [], past: [], counts: { catalog: 0, past: 0 } });
  assert.deepEqual(searchItems({}, ''), { catalog: [], past: [], counts: { catalog: 0, past: 0 } });
});

test('search.js is pure: no browser or Node globals, imports only core modules', () => {
  const source = readFileSync(new URL('../../../quote/js/core/search.js', import.meta.url), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\b(window|document|localStorage|navigator|process|Buffer|require)\b/);
  assert.doesNotMatch(code, /console\.|Math\.random|Date\.now|new Date/);
  const imports = [...code.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  for (const name of imports) assert.ok(['./num.js', './model.js', './labels.js'].includes(name), `search.js imports ${name}`);
  assert.ok(source.endsWith('\n') && !source.includes('\r') && !source.includes('\t'));
  assert.equal(sampleSettings().mdRates[0].name, '기본');
});
