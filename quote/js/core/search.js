// Finding items to reuse: rows of the item catalogue (품목단가표) and priced rows of past quotes.
//
// buildIndex prepares the entries once (when the picker opens); searchItems filters them as the user types.
// A hit carries a ready-to-insert row ("template"): name, spec, unit and price, no quantity, no remark, basis
// 'estimated' and marked for re-checking, with where it came from as its source - a price from elsewhere has to
// be looked at again before the quote goes out. Costs come along from the catalogue only; costs and references of
// a past quote belong to that job.

import { normaliseText, matchKey, sourceLabelOf } from './model.js';

const DEFAULT_LIMIT = 50;
const MD_UNIT = 'M/D';
const BASES = ['confirmed', 'estimated', 'assumed'];

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const textOf = (value) => (typeof value === 'string' ? value : '');
const wonOf = (value) => (Number.isSafeInteger(value) ? value : null);

/** Text as the search compares it: NFC, white space collapsed, lower case. */
const fold = (value) => normaliseText(value).toLowerCase();

/** Newest first; an empty or odd date last. */
function byDateDesc(a, b) {
  if (a === b) return 0;
  if (a === '') return 1;
  if (b === '') return -1;
  return a < b ? 1 : -1;
}

function catalogEntry(row, order) {
  const name = textOf(row.name);
  const spec = textOf(row.spec);
  const category = textOf(row.category);
  const date = textOf(row.date);
  return {
    order,
    haystack: fold(`${name} ${spec} ${category}`),
    date,
    name,
    spec,
    unit: textOf(row.unit),
    price: wonOf(row.price),
    cost: wonOf(row.cost),
    basis: BASES.includes(row.basis) ? row.basis : '',
    sourceLabel: date === '' ? '단가표' : `단가표 ${date}`,
  };
}

/** The priced item and M/D rows of one quote, each name/spec/unit/price once. */
function quoteEntries(fileName, quote, start) {
  const customer = textOf(quote.header?.customer);
  const project = textOf(quote.header?.project);
  const date = textOf(quote.header?.date);
  const sourceLabel = sourceLabelOf(quote);
  const seen = new Set();
  const entries = [];
  for (const group of Array.isArray(quote.groups) ? quote.groups : []) {
    for (const row of Array.isArray(group?.rows) ? group.rows : []) {
      if (!isRecord(row) || (row.kind !== 'item' && row.kind !== 'md')) continue;
      const price = wonOf(row.price);
      if (price === null) continue;
      const md = row.kind === 'md';
      const name = textOf(row.name);
      const spec = md ? '' : textOf(row.spec);
      const unit = md ? MD_UNIT : textOf(row.unit);
      const key = `${matchKey(name, spec, unit)}\u0002${price}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        order: start + entries.length,
        haystack: fold(`${name} ${spec} ${customer} ${project}`),
        date,
        fileName,
        kind: row.kind,
        name,
        spec,
        unit,
        price,
        basis: BASES.includes(row.basis) ? row.basis : 'estimated',
        mdRateName: md ? textOf(row.mdRateName) : '',
        sourceLabel,
        customer,
      });
    }
  }
  return entries;
}

/**
 * The search index of the catalogue and the past quotes. The open quote (excludeId) is left out.
 * Catalogue entries are ordered by 기준일, newest first; past-quote entries by quote date (newest first),
 * then file name, then their place in the quote.
 * @param {{catalog?: object[], quotes?: {fileName: string, quote: object}[], excludeId?: string|null}} input
 * @returns {{catalog: object[], past: object[]}}
 */
export function buildIndex({ catalog = [], quotes = [], excludeId = null } = {}) {
  const catalogEntries = (Array.isArray(catalog) ? catalog : [])
    .filter(isRecord)
    .map((row, index) => catalogEntry(row, index))
    .sort((a, b) => byDateDesc(a.date, b.date) || a.order - b.order);
  const past = [];
  for (const entry of Array.isArray(quotes) ? quotes : []) {
    const quote = isRecord(entry) ? entry.quote : null;
    if (!isRecord(quote) || (excludeId !== null && excludeId !== undefined && quote.id === excludeId)) continue;
    past.push(...quoteEntries(textOf(entry.fileName), quote, past.length));
  }
  past.sort((a, b) => byDateDesc(a.date, b.date)
    || (a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0)
    || a.order - b.order);
  return { catalog: catalogEntries, past };
}

function catalogHit(entry) {
  const source = { type: 'catalog', label: entry.sourceLabel, date: entry.date };
  return {
    origin: 'catalog',
    name: entry.name,
    spec: entry.spec,
    unit: entry.unit,
    price: entry.price,
    cost: entry.cost,
    basis: entry.basis,
    date: entry.date,
    sourceLabel: entry.sourceLabel,
    customer: '',
    row: {
      kind: 'item', name: entry.name, spec: entry.spec, qtyMilli: null, unit: entry.unit, price: entry.price, remark: '',
      basis: 'estimated', source, recheck: true, cost: entry.cost === null ? null : { unitCost: entry.cost, parts: null },
      ref: null,
    },
  };
}

function pastHit(entry) {
  const source = { type: 'quote', label: entry.sourceLabel, date: entry.date };
  const grounds = { remark: '', basis: 'estimated', source, recheck: true, cost: null, ref: null };
  return {
    origin: 'quote',
    name: entry.name,
    spec: entry.spec,
    unit: entry.unit,
    price: entry.price,
    cost: null,
    basis: entry.basis,
    date: entry.date,
    sourceLabel: entry.sourceLabel,
    customer: entry.customer,
    row: entry.kind === 'md'
      ? { kind: 'md', name: entry.name, people: null, daysMilli: null, price: entry.price, mdRateName: entry.mdRateName, ...grounds }
      : { kind: 'item', name: entry.name, spec: entry.spec, qtyMilli: null, unit: entry.unit, price: entry.price, ...grounds },
  };
}

/**
 * Hits for a query: every word of the query has to occur (ignoring case) in 품명 + 사양 + 분류 (catalogue) or
 * 품명 + 사양 + 거래처 + 공사명 (past quotes). An empty query gives the newest entries. At most `limit` hits of
 * each kind; counts gives how many matched in all.
 * @param {{catalog: object[], past: object[]}} index  from buildIndex
 * @param {string} query
 * @param {{limit?: number}} [options]
 * @returns {{catalog: object[], past: object[], counts: {catalog: number, past: number}}}
 */
export function searchItems(index, query, { limit = DEFAULT_LIMIT } = {}) {
  const max = Number.isSafeInteger(limit) && limit > 0 ? limit : DEFAULT_LIMIT;
  const words = fold(query).split(' ').filter((word) => word !== '');
  const match = (entry) => words.every((word) => entry.haystack.includes(word));
  const catalog = (Array.isArray(index?.catalog) ? index.catalog : []).filter(match);
  const past = (Array.isArray(index?.past) ? index.past : []).filter(match);
  return {
    catalog: catalog.slice(0, max).map(catalogHit),
    past: past.slice(0, max).map(pastHit),
    counts: { catalog: catalog.length, past: past.length },
  };
}
