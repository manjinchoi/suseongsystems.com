// Changes to an open quote, one action at a time.
//
// applyEdit(quote, action) is pure: it returns a new quote and never changes its input. What an action does not
// touch keeps its identity (same group and row objects), so the items grid redraws only the rows that changed.
// An action that names a group or row that does not exist changes nothing and returns the same quote.
// Values are checked here (the screens parse what people type before they call): a value of the wrong kind throws a
// TypeError, so a quote never holds what normaliseQuote would refuse.

import { milliToText, isIsoDate } from './num.js';
import { newId, newGroup, newItemRow, newMdRow, newNoteRow, canEdit } from './model.js';
import { HEADER_FIELDS, COST_PART_KEYS } from './labels.js';

const BASES = ['confirmed', 'estimated', 'assumed'];
const SOURCE_TYPES = ['catalog', 'quote', 'import'];
const REF_KINDS = ['actual', 'vendor', 'public', 'own', ''];
const RISK_KINDS = ['billable', 'ours'];
const ADJUST_MODES = ['round', 'floor', 'ceil', 'none', 'manual'];
const ADJUST_UNITS = [1000, 10000, 100000, 1000000];
const DETAIL_UNITS = [1000, 1];
const MANUAL_CHECKS = ['drawingQty', 'printCheck'];
const SETTABLE_STATUSES = ['draft', 'review'];
const LUMP_QTY_MILLI = 1000;
const LUMP_UNIT = '식';
const MD_UNIT = 'M/D';

// What setRow may change on each kind of row, and how the value is checked.
const ROW_FIELDS = {
  item: {
    name: 'text', spec: 'text', qtyMilli: 'int', unit: 'text', price: 'int', remark: 'text',
    basis: 'basis', source: 'source', recheck: 'bool', cost: 'cost', ref: 'ref',
  },
  md: {
    name: 'text', people: 'count', daysMilli: 'count', price: 'int', mdRateName: 'text', remark: 'text',
    basis: 'basis', source: 'source', recheck: 'bool', cost: 'cost', ref: 'ref',
  },
  note: { text: 'text' },
};
const GROUP_FIELDS = ['name', 'spec', 'remark'];

// ---------------------------------------------------------------------------------------------------------------------
// small tools

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Deep copy of JSON-like data; a key named "__proto__" is dropped. */
function copyData(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(copyData);
  const out = {};
  for (const key of Object.keys(value)) {
    if (key !== '__proto__') out[key] = copyData(value[key]);
  }
  return out;
}

const sameData = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

function sameRecord(a, b) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameData(a[key], b[key]));
}

function fail(what) {
  throw new TypeError(`applyEdit: ${what}`);
}

function text(value, what) {
  return typeof value === 'string' ? value : fail(`${what} must be text`);
}

/** A whole number (any sign) or null; -0 becomes 0. undefined counts as null. */
function intOrNull(value, what) {
  if (value === null || value === undefined) return null;
  if (!Number.isSafeInteger(value)) fail(`${what} must be a whole number or null`);
  return value === 0 ? 0 : value;
}

/** A whole number of 0 or more, or null (people, days). */
function countOrNull(value, what) {
  const n = intOrNull(value, what);
  if (n !== null && n < 0) fail(`${what} must not be negative`);
  return n;
}

function bool(value, what) {
  return typeof value === 'boolean' ? value : fail(`${what} must be true or false`);
}

function choice(value, allowed, what) {
  return allowed.includes(value) ? value : fail(`${what} must be one of ${allowed.join(', ')}`);
}

function sourceOf(value) {
  if (value === null) return null;
  if (!isRecord(value)) fail('source must be an object or null');
  return {
    type: choice(value.type, SOURCE_TYPES, 'source.type'),
    label: text(value.label ?? '', 'source.label'),
    date: text(value.date ?? '', 'source.date'),
  };
}

/** A cost: unit cost in won, or parts per unit; with parts the unit cost is kept equal to their sum. */
function costOf(value) {
  if (value === null) return null;
  if (!isRecord(value)) fail('cost must be an object or null');
  if (value.parts === null || value.parts === undefined) {
    return { unitCost: intOrNull(value.unitCost, 'cost.unitCost'), parts: null };
  }
  if (!isRecord(value.parts)) fail('cost.parts must be an object or null');
  const parts = {};
  let sum = 0;
  for (const key of COST_PART_KEYS) {
    parts[key] = intOrNull(value.parts[key], `cost.parts.${key}`);
    sum += parts[key] ?? 0;
  }
  if (!Number.isSafeInteger(sum)) fail('cost.parts add up to more than a whole number can hold');
  return { unitCost: sum, parts };
}

function refOf(value) {
  if (value === null) return null;
  if (!isRecord(value)) fail('ref must be an object or null');
  return { kind: choice(value.kind ?? '', REF_KINDS, 'ref.kind'), memo: text(value.memo ?? '', 'ref.memo') };
}

function fieldValue(type, value, what) {
  switch (type) {
    case 'text': return text(value, what);
    case 'int': return intOrNull(value, what);
    case 'count': return countOrNull(value, what);
    case 'bool': return bool(value, what);
    case 'basis': return choice(value, BASES, what);
    case 'source': return sourceOf(value);
    case 'cost': return costOf(value);
    case 'ref': return refOf(value);
    default: return fail(`unknown field type ${type}`);
  }
}

/** The M/D rate given with an action when it is usable: a name and a whole-won price of 0 or more. */
function usableRate(mdRate) {
  if (!isRecord(mdRate) || !Number.isSafeInteger(mdRate.price) || mdRate.price < 0) return null;
  return { name: typeof mdRate.name === 'string' ? mdRate.name : '', price: mdRate.price };
}

function checkDir(dir) {
  if (dir !== -1 && dir !== 1) fail('dir must be -1 or 1');
}

const groupIndex = (quote, groupId) => quote.groups.findIndex((group) => group.id === groupId);

/** Where the row with this id is: { gi, ri }, or null. */
function findRow(quote, rowId) {
  for (let gi = 0; gi < quote.groups.length; gi += 1) {
    const ri = quote.groups[gi].rows.findIndex((row) => row.id === rowId);
    if (ri >= 0) return { gi, ri };
  }
  return null;
}

function rowIdsOf(quote) {
  const ids = new Set();
  for (const group of quote.groups) for (const row of group.rows) ids.add(row.id);
  return ids;
}

const withAt = (list, index, value) => list.map((entry, i) => (i === index ? value : entry));
const insertAt = (list, index, values) => [...list.slice(0, index), ...values, ...list.slice(index)];

function replaceGroup(quote, gi, group) {
  return { ...quote, groups: withAt(quote.groups, gi, group) };
}

function replaceRow(quote, { gi, ri }, row) {
  const group = quote.groups[gi];
  return replaceGroup(quote, gi, { ...group, rows: withAt(group.rows, ri, row) });
}

/**
 * A row handed in by a screen (a new row, a pasted row, a row from the picker) as a clean row of its kind.
 * Every field is checked as setRow checks it; fields the kind does not have are refused.
 */
function rowFrom(value, id) {
  if (!isRecord(value)) fail('a row must be an object');
  const kind = choice(value.kind, ['item', 'md', 'note'], 'row.kind');
  const fields = ROW_FIELDS[kind];
  const init = { id };
  for (const key of Object.keys(value)) {
    if (key === 'id' || key === 'kind') continue;
    if (!Object.hasOwn(fields, key)) fail(`a ${kind} row has no field ${key}`);
    init[key] = fieldValue(fields[key], value[key], `row.${key}`);
  }
  if (kind === 'note') return { ...newNoteRow(init.text ?? ''), id };
  return kind === 'item' ? newItemRow(init) : newMdRow({ init });
}

// ---------------------------------------------------------------------------------------------------------------------
// header, pricing, notes

function setHeader(quote, { field, value }) {
  if (!HEADER_FIELDS.includes(field)) fail(`unknown header field ${String(field)}`);
  text(value, `header.${field}`);
  if (field === 'date' && value !== '' && !isIsoDate(value)) fail('header.date must be YYYY-MM-DD or empty');
  if (quote.header[field] === value) return quote;
  return { ...quote, header: { ...quote.header, [field]: value } };
}

/** A mark-up rate in percent: a number of 0 or more, kept to three decimals. */
function rateOf(value, what) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) fail(`${what} must be a number of 0 or more`);
  const rounded = Math.round(value * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

function adjustWith(adjust, patch) {
  if (!isRecord(patch)) fail('pricing.adjust must be an object');
  const next = { ...adjust };
  for (const key of Object.keys(patch)) {
    const value = patch[key];
    if (key === 'mode') next.mode = choice(value, ADJUST_MODES, 'pricing.adjust.mode');
    else if (key === 'unit') next.unit = choice(value, ADJUST_UNITS, 'pricing.adjust.unit');
    else if (key === 'manualTotal') next.manualTotal = intOrNull(value, 'pricing.adjust.manualTotal');
    else if (key === 'label') next.label = text(value, 'pricing.adjust.label');
    else fail(`unknown field pricing.adjust.${key}`);
  }
  return next;
}

function setPricing(quote, { patch }) {
  if (!isRecord(patch)) fail('setPricing needs a patch object');
  const next = { ...quote.pricing };
  for (const key of Object.keys(patch)) {
    const value = patch[key];
    if (key === 'mgmtRate' || key === 'profitRate') next[key] = rateOf(value, `pricing.${key}`);
    else if (key === 'safetyRate') next.safetyRate = value === null ? null : rateOf(value, 'pricing.safetyRate');
    else if (key === 'detailUnit') next.detailUnit = choice(value, DETAIL_UNITS, 'pricing.detailUnit');
    else if (key === 'tailRows') next.tailRows = bool(value, 'pricing.tailRows');
    else if (key === 'adjust') next.adjust = adjustWith(quote.pricing.adjust, value);
    else fail(`unknown field pricing.${key}`);
  }
  return sameRecord(next, quote.pricing) ? quote : { ...quote, pricing: next };
}

function setNotes(quote, { notes }) {
  if (!Array.isArray(notes)) fail('notes must be a list');
  const next = notes.map((line, index) => text(line, `notes[${index}]`));
  return sameData(next, quote.notes) ? quote : { ...quote, notes: next };
}

// ---------------------------------------------------------------------------------------------------------------------
// groups

/** A new group: from newGroup(), or from what the screen hands in (its id, name, spec and remark are used). */
function groupFrom(value, quote) {
  if (value === undefined || value === null) return newGroup('');
  if (!isRecord(value)) fail('group must be an object');
  const taken = new Set(quote.groups.map((group) => group.id));
  const id = typeof value.id === 'string' && value.id !== '' && !taken.has(value.id) ? value.id : newId();
  return {
    id,
    name: text(value.name ?? '', 'group.name'),
    spec: text(value.spec ?? '', 'group.spec'),
    remark: text(value.remark ?? '', 'group.remark'),
    lump: false,
    rows: [],
  };
}

function addGroup(quote, { afterId, group }) {
  let index = quote.groups.length;
  if (afterId !== undefined && afterId !== null) {
    const at = groupIndex(quote, afterId);
    if (at < 0) return quote;
    index = at + 1;
  }
  return { ...quote, groups: insertAt(quote.groups, index, [groupFrom(group, quote)]) };
}

function removeGroup(quote, { groupId }) {
  const gi = groupIndex(quote, groupId);
  if (gi < 0) return quote;
  return { ...quote, groups: quote.groups.filter((_, i) => i !== gi) };
}

function moveGroup(quote, { groupId, dir }) {
  checkDir(dir);
  const gi = groupIndex(quote, groupId);
  const to = gi + dir;
  if (gi < 0 || to < 0 || to >= quote.groups.length) return quote;
  const groups = [...quote.groups];
  [groups[gi], groups[to]] = [groups[to], groups[gi]];
  return { ...quote, groups };
}

function setGroup(quote, { groupId, patch }) {
  if (!isRecord(patch)) fail('setGroup needs a patch object');
  for (const key of Object.keys(patch)) {
    if (!GROUP_FIELDS.includes(key)) fail(`setGroup cannot change ${key}`);
    text(patch[key], `group.${key}`);
  }
  const gi = groupIndex(quote, groupId);
  if (gi < 0) return quote;
  const group = quote.groups[gi];
  const next = { ...group, ...patch };
  if (GROUP_FIELDS.every((key) => next[key] === group[key])) return quote;
  // The row of a lump group is shown only through its group: it follows a new group name.
  if (group.lump && next.name !== group.name) {
    next.rows = group.rows.map((row) => (row.kind === 'item' && row.name === group.name ? { ...row, name: next.name } : row));
  }
  return replaceGroup(quote, gi, next);
}

function setLump(quote, { groupId, lump, amount }) {
  bool(lump, 'lump');
  const price = intOrNull(amount, 'amount');
  const gi = groupIndex(quote, groupId);
  if (gi < 0) return quote;
  const group = quote.groups[gi];
  if (!lump) return group.lump ? replaceGroup(quote, gi, { ...group, lump: false }) : quote;
  if (group.lump) return quote;
  const row = newItemRow({
    name: group.name, spec: '', qtyMilli: LUMP_QTY_MILLI, unit: LUMP_UNIT, price, basis: 'estimated',
  });
  return replaceGroup(quote, gi, { ...group, lump: true, rows: [row] });
}

// ---------------------------------------------------------------------------------------------------------------------
// rows

/** Rows into a group after afterId (or at its end). A lump group takes no rows. */
function insertInto(quote, groupId, afterId, rows) {
  const gi = groupIndex(quote, groupId);
  if (gi < 0) return quote;
  const group = quote.groups[gi];
  if (group.lump) return quote;
  let index = group.rows.length;
  if (afterId !== undefined && afterId !== null) {
    const at = group.rows.findIndex((row) => row.id === afterId);
    if (at < 0) return quote;
    index = at + 1;
  }
  return replaceGroup(quote, gi, { ...group, rows: insertAt(group.rows, index, rows) });
}

function addRow(quote, { groupId, afterId, row }) {
  const taken = rowIdsOf(quote);
  const id = isRecord(row) && typeof row.id === 'string' && row.id !== '' && !taken.has(row.id) ? row.id : newId();
  return insertInto(quote, groupId, afterId, [rowFrom(row, id)]);
}

function insertRows(quote, { groupId, afterId, rows }) {
  if (!Array.isArray(rows)) fail('rows must be a list');
  if (rows.length === 0) return quote;
  return insertInto(quote, groupId, afterId, rows.map((row) => rowFrom(row, newId())));
}

function removeRows(quote, { rowIds }) {
  if (!Array.isArray(rowIds)) fail('rowIds must be a list');
  const drop = new Set(rowIds);
  let changed = false;
  const groups = quote.groups.map((group) => {
    if (!group.rows.some((row) => drop.has(row.id))) return group;
    if (group.lump) {
      // A lump group keeps its one row: removing it empties the amount instead.
      const rows = group.rows.map((row) => (drop.has(row.id) && row.price !== null ? { ...row, price: null } : row));
      if (rows.every((row, i) => row === group.rows[i])) return group;
      changed = true;
      return { ...group, rows };
    }
    changed = true;
    return { ...group, rows: group.rows.filter((row) => !drop.has(row.id)) };
  });
  return changed ? { ...quote, groups } : quote;
}

function duplicateRow(quote, { rowId }) {
  const at = findRow(quote, rowId);
  if (!at) return quote;
  const group = quote.groups[at.gi];
  if (group.lump) return quote;
  const copy = { ...copyData(group.rows[at.ri]), id: newId() };
  return replaceGroup(quote, at.gi, { ...group, rows: insertAt(group.rows, at.ri + 1, [copy]) });
}

function moveRow(quote, { rowId, dir }) {
  checkDir(dir);
  const at = findRow(quote, rowId);
  if (!at) return quote;
  const { gi, ri } = at;
  const group = quote.groups[gi];
  if (group.lump) return quote;
  const to = ri + dir;
  if (to >= 0 && to < group.rows.length) {
    const rows = [...group.rows];
    [rows[ri], rows[to]] = [rows[to], rows[ri]];
    return replaceGroup(quote, gi, { ...group, rows });
  }
  // Past the edge of its group the row goes to the next group in that direction that is not a lump group:
  // down to its first place, up to its last place.
  let ng = gi + dir;
  while (ng >= 0 && ng < quote.groups.length && quote.groups[ng].lump) ng += dir;
  if (ng < 0 || ng >= quote.groups.length) return quote;
  const row = group.rows[ri];
  const dest = quote.groups[ng];
  const groups = [...quote.groups];
  groups[gi] = { ...group, rows: group.rows.filter((_, i) => i !== ri) };
  groups[ng] = { ...dest, rows: dir > 0 ? [row, ...dest.rows] : [...dest.rows, row] };
  return { ...quote, groups };
}

function setRow(quote, { rowId, patch }) {
  if (!isRecord(patch)) fail('setRow needs a patch object');
  const at = findRow(quote, rowId);
  if (!at) return quote;
  const group = quote.groups[at.gi];
  const row = group.rows[at.ri];
  const fields = ROW_FIELDS[row.kind] ?? {};
  const next = { ...row };
  for (const key of Object.keys(patch)) {
    if (!Object.hasOwn(fields, key)) fail(`a ${row.kind} row has no field ${key} to set`);
    next[key] = fieldValue(fields[key], patch[key], `row.${key}`);
  }
  if (group.lump && (next.qtyMilli !== LUMP_QTY_MILLI || next.unit !== LUMP_UNIT)) {
    fail('the row of a lump group stays 1 식');
  }
  // Re-checking a price is confirming it: only that clears the "re-check" mark.
  if (patch.basis === 'confirmed') next.recheck = false;
  return sameRecord(next, row) ? quote : replaceRow(quote, at, next);
}

/** Fields an item row and an M/D row share, copied. */
function sharedFields(row) {
  return {
    id: row.id, name: row.name, price: row.price, remark: row.remark, basis: row.basis,
    source: copyData(row.source), recheck: row.recheck, cost: copyData(row.cost), ref: copyData(row.ref),
  };
}

function convertRow(quote, { rowId, kind, mdRate }) {
  choice(kind, ['item', 'md'], 'kind');
  const at = findRow(quote, rowId);
  if (!at) return quote;
  const group = quote.groups[at.gi];
  const row = group.rows[at.ri];
  if (row.kind === 'note' || row.kind === kind || group.lump) return quote;
  let next;
  if (kind === 'md') {
    // item -> M/D: one person for as many days as the quantity was.
    const rate = usableRate(mdRate);
    next = newMdRow({
      init: {
        ...sharedFields(row), people: 1, daysMilli: row.qtyMilli,
        price: row.price === null && rate ? rate.price : row.price, mdRateName: rate ? rate.name : '',
      },
    });
  } else {
    // M/D -> item: the quantity is people x days, the unit M/D, the 사양 the "2인 5일" text.
    const both = row.people !== null && row.daysMilli !== null;
    const product = both ? row.people * row.daysMilli : null;
    next = newItemRow({
      ...sharedFields(row),
      spec: both ? `${row.people}인 ${milliToText(row.daysMilli)}일` : '',
      qtyMilli: Number.isSafeInteger(product) ? product : null,
      unit: MD_UNIT,
    });
  }
  return replaceRow(quote, at, next);
}

// ---------------------------------------------------------------------------------------------------------------------
// risks, checks, status

function setRisks(quote, { risks }) {
  if (!Array.isArray(risks)) fail('risks must be a list');
  const ids = new Set();
  const next = risks.map((risk, index) => {
    if (!isRecord(risk)) fail(`risks[${index}] must be an object`);
    const id = typeof risk.id === 'string' && risk.id !== '' && !ids.has(risk.id) ? risk.id : newId();
    ids.add(id);
    return {
      id,
      text: text(risk.text ?? '', `risks[${index}].text`),
      kind: choice(risk.kind ?? 'ours', RISK_KINDS, `risks[${index}].kind`),
      amount: intOrNull(risk.amount, `risks[${index}].amount`),
    };
  });
  return sameData(next, quote.risks) ? quote : { ...quote, risks: next };
}

function setAck(quote, { key, ack }) {
  if (typeof key !== 'string' || key === '' || key === '__proto__') fail('an ack needs a key');
  if (ack === null || ack === undefined) {
    if (!Object.hasOwn(quote.acks, key)) return quote;
    const acks = {};
    for (const k of Object.keys(quote.acks)) if (k !== key) acks[k] = quote.acks[k];
    return { ...quote, acks };
  }
  if (!isRecord(ack)) fail('ack must be an object or null');
  const entry = { by: text(ack.by ?? '', 'ack.by'), at: text(ack.at ?? '', 'ack.at'), reason: text(ack.reason ?? '', 'ack.reason') };
  if (Object.hasOwn(quote.acks, key) && sameRecord(entry, quote.acks[key])) return quote;
  return { ...quote, acks: { ...quote.acks, [key]: entry } };
}

function setManualCheck(quote, { name, value }) {
  choice(name, MANUAL_CHECKS, 'name');
  let entry = null;
  if (value !== null && value !== undefined) {
    if (!isRecord(value)) fail('a manual check must be an object or null');
    entry = { by: text(value.by ?? '', 'value.by'), at: text(value.at ?? '', 'value.at') };
  }
  if (sameData(entry, quote.manualChecks[name] ?? null)) return quote;
  return { ...quote, manualChecks: { ...quote.manualChecks, [name]: entry } };
}

/** Only draft <-> review: a quote becomes final through finalize() and imported through the import. */
function setStatus(quote, { status }) {
  if (!SETTABLE_STATUSES.includes(status)) throw new Error('status: only draft and review can be set here');
  if (!canEdit(quote)) throw new Error('read-only');
  if (quote.meta.status === status) return quote;
  return { ...quote, meta: { ...quote.meta, status } };
}

// ---------------------------------------------------------------------------------------------------------------------

const HANDLERS = {
  setHeader, setPricing, setNotes,
  addGroup, removeGroup, moveGroup, setGroup, setLump,
  addRow, insertRows, removeRows, duplicateRow, moveRow, setRow, convertRow,
  setRisks, setAck, setManualCheck, setStatus,
};

/** The action types applyEdit knows. */
export const EDIT_ACTIONS = Object.freeze(Object.keys(HANDLERS));

/**
 * One change to a quote. Pure: returns a new quote (or the same one when nothing changes) and leaves the input alone.
 *  {type:'setHeader', field, value}            {type:'setPricing', patch}  (adjust is merged one level deep)
 *  {type:'setNotes', notes}                     {type:'addGroup', afterId?, group?}  (group: {id?, name?, spec?, remark?})
 *  {type:'removeGroup', groupId}                {type:'moveGroup', groupId, dir: -1|1}
 *  {type:'setGroup', groupId, patch}  (name, spec, remark)
 *  {type:'setLump', groupId, lump, amount}  lump true: the group becomes one 1 식 row priced amount (won);
 *                                           lump false: only the mark goes
 *  {type:'addRow', groupId, afterId?, row}      {type:'insertRows', groupId, afterId?, rows}  (fresh ids)
 *  {type:'removeRows', rowIds}  (the row of a lump group is emptied instead)   {type:'duplicateRow', rowId}
 *  {type:'moveRow', rowId, dir: -1|1}  (past the group edge into the neighbouring group; lump groups are skipped)
 *  {type:'setRow', rowId, patch}  (basis 'confirmed' also clears recheck)
 *  {type:'convertRow', rowId, kind: 'item'|'md', mdRate?}
 *  {type:'setRisks', risks}   {type:'setAck', key, ack|null}   {type:'setManualCheck', name, value|null}
 *  {type:'setStatus', status: 'draft'|'review'}
 * Throws Error('unknown action') for any other action, Error('read-only') when the quote may not be changed
 * (final or imported), and TypeError for values of the wrong kind.
 * @param {object} quote  a quote as normaliseQuote returns it
 * @param {object} action
 * @returns {object} quote
 */
export function applyEdit(quote, action) {
  const type = isRecord(action) ? action.type : undefined;
  if (typeof type !== 'string' || !Object.hasOwn(HANDLERS, type)) throw new Error('unknown action');
  if (!isRecord(quote) || !Array.isArray(quote.groups)) fail('a quote is required');
  if (type !== 'setStatus' && !canEdit(quote)) throw new Error('read-only');
  return HANDLERS[type](quote, action);
}
