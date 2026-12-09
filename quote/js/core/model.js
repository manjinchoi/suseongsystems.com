// The quote work file (견적작업/*.json) and the settings file (설정.json): their shapes, the constructors,
// and the gate every loaded file passes through (normaliseQuote / normaliseSettings).
//
// Rules of this module
// - Money is integer won and quantities are integer milli-units. A work file that holds anything else in such a
//   place is refused with a message that names the place; nothing is rounded or guessed.
// - No company numbers live in code: rates, the adjust rule and M/D rates come from the settings file.
// - A missing value gets its default. A value that is present but of the wrong kind makes a quote 'invalid'
//   (settings fall back to "not set" instead, so that the first-run setup asks again).
// - Keys this version does not know are kept, so a later writer can add fields without losing them here.

import { todayLocalISO, isIsoDate } from './num.js';
import { LABELS, HEADER_FIELDS, COST_PART_KEYS } from './labels.js';

/**
 * @typedef {object} Quote  One quote = one work file.
 * @property {'ss-quote'} format
 * @property {1} version
 * @property {string} id
 * @property {{createdAt: string, createdBy: string, savedAt: string|null, savedBy: string|null,
 *   status: 'draft'|'review'|'final'|'imported', rev: number}} meta
 * @property {{customer: string, attention: string, project: string, delivery: string, place: string,
 *   payment: string, validity: string, date: string}} header  date is 'YYYY-MM-DD' or ''
 * @property {Pricing} pricing
 * @property {Group[]} groups
 * @property {string[]} notes
 * @property {{id: string, text: string, kind: 'billable'|'ours', amount: number|null}[]} risks
 * @property {Object<string, {by: string, at: string, reason: string}>} acks
 * @property {Object<string, {by: string, at: string}|null>} manualChecks  always has drawingQty and printCheck
 * @property {{rev: number, finalizedAt: string, finalizedBy: string, reason: string, total: number|null,
 *   snapshot: {header: object, pricing: Pricing, groups: Group[], notes: string[]}}[]} revisions
 * @property {{sourceName: string, importedAt: string, issues: string[],
 *   comparisons: {label: string, fileWon: number|null, calcWon: number|null, equal: boolean}[]}|null} importInfo
 */
/**
 * @typedef {object} Pricing
 * @property {number} mgmtRate    percent, at most three decimals
 * @property {number} profitRate  percent, at most three decimals
 * @property {number|null} safetyRate  안전관리비 in percent of the direct cost (three decimals); null = no such line
 * @property {{mode: 'round'|'floor'|'ceil'|'none'|'manual', unit: 1000|10000|100000|1000000,
 *   manualTotal: number|null, label: string}} adjust  label = cover text of the manual adjust row
 * @property {1000|1} detailUnit  unit of the detail sheet: 천원 or 원
 * @property {boolean} tailRows
 */
/**
 * @typedef {object} Group
 * @property {string} id
 * @property {string} name
 * @property {string} spec
 * @property {string} remark
 * @property {boolean} lump  true: exactly one item row with quantity 1 and unit '식'
 * @property {(ItemRow|MdRow|NoteRow)[]} rows
 */
/**
 * @typedef {object} ItemRow
 * @property {string} id
 * @property {'item'} kind
 * @property {string} name
 * @property {string} spec
 * @property {number|null} qtyMilli  quantity x 1000
 * @property {string} unit
 * @property {number|null} price  won per unit
 * @property {string} remark
 * @property {'confirmed'|'estimated'|'assumed'} basis
 * @property {{type: 'catalog'|'quote'|'import', label: string, date: string}|null} source
 * @property {boolean} recheck  a price brought in from elsewhere that nobody has re-checked yet
 * @property {{unitCost: number|null, parts: Object<string, number|null>|null}|null} cost  won per unit;
 *   parts keys = COST_PART_KEYS; the writer keeps unitCost equal to the sum of the parts when parts is set
 * @property {{kind: 'actual'|'vendor'|'public'|'own'|'', memo: string}|null} ref
 */
/**
 * @typedef {object} MdRow  Labour: quantity = people x days.
 * @property {string} id
 * @property {'md'} kind
 * @property {string} name
 * @property {number|null} people     whole number
 * @property {number|null} daysMilli  days x 1000
 * @property {number|null} price      won per M/D
 * @property {string} mdRateName
 * @property {string} remark
 * @property {'confirmed'|'estimated'|'assumed'} basis
 * @property {object|null} source   as in ItemRow
 * @property {boolean} recheck
 * @property {object|null} cost     as in ItemRow
 * @property {object|null} ref      as in ItemRow
 */
/**
 * @typedef {object} NoteRow  A line of text inside a group; it has no amount.
 * @property {string} id
 * @property {'note'} kind
 * @property {string} text
 */
/**
 * @typedef {object} Settings
 * @property {'ss-quote-settings'} format
 * @property {1} version
 * @property {{name: string, ceo: string, address: string, tel: string, fax: string}} company
 * @property {{mgmt: number|null, profit: number|null, safety: number|null}} rates  percent; null = not set yet.
 *   safety is optional: the rate offered when a quote switches 안전관리비 on (a new quote starts without it)
 * @property {{mode: 'round'|'floor'|'ceil'|'none', unit: 1000|10000|100000|1000000}|null} adjust
 * @property {1000|1} detailUnit
 * @property {boolean} tailRows
 * @property {{validity: string, payment: string, delivery: string, place: string, notes: string[]}} defaults
 * @property {{name: string, price: number}[]} mdRates  price in won per M/D
 * @property {string[]} units  [] = use the built-in unit list
 * @property {{ok: number|null, floor: number|null, max: number}} thresholds  cost ratio limits in percent
 * @property {string[]} internalTerms
 * @property {string[]} partnerNames
 * @property {string} approver
 */

export const FORMAT = 'ss-quote';
export const VERSION = 1;
export const SETTINGS_FORMAT = 'ss-quote-settings';
export const SETTINGS_VERSION = 1;

const STATUSES = ['draft', 'review', 'final', 'imported'];
const EDITABLE_STATUSES = ['draft', 'review'];
const ROW_KINDS = ['item', 'md', 'note'];
const BASES = ['confirmed', 'estimated', 'assumed'];
const ADJUST_MODES = ['round', 'floor', 'ceil', 'none', 'manual'];
const SETTINGS_ADJUST_MODES = ['round', 'floor', 'ceil', 'none'];
const ADJUST_UNITS = [1000, 10000, 100000, 1000000];
const DETAIL_UNITS = [1000, 1];
const SOURCE_TYPES = ['catalog', 'quote', 'import'];
const REF_KINDS = ['actual', 'vendor', 'public', 'own', ''];
const RISK_KINDS = ['billable', 'ours'];
const MANUAL_CHECKS = ['drawingQty', 'printCheck'];

const DEFAULT_DETAIL_UNIT = 1000;
const DEFAULT_ADJUST_LABEL = '조정';
const DEFAULT_BASIS = 'estimated';
const DEFAULT_RISK_KIND = 'ours';
const MAX_COST_PCT = 100;
const LUMP_QTY_MILLI = 1000;
const LUMP_UNIT = '식';
const DEFAULT_NOTES = [
  '▷ 인건비는 M/D(투입 인원 × 작업 일수) 기준이며 단가는 {M/D단가}원/일입니다.',
  '▷ 부가가치세 별도',
];
const DEFAULT_INTERNAL_TERMS = ['원가', '마진', '이익률', '네고', '하한', '추정', '가정', '내부용'];

const QUOTE_KEYS = ['format', 'version', 'id', 'meta', 'header', 'pricing', 'groups', 'notes', 'risks', 'acks',
  'manualChecks', 'revisions', 'importInfo'];
const META_KEYS = ['createdAt', 'createdBy', 'savedAt', 'savedBy', 'status', 'rev'];
const PRICING_KEYS = ['mgmtRate', 'profitRate', 'safetyRate', 'adjust', 'detailUnit', 'tailRows'];
const ADJUST_KEYS = ['mode', 'unit', 'manualTotal', 'label'];
const GROUP_KEYS = ['id', 'name', 'spec', 'remark', 'lump', 'rows'];
const ITEM_ROW_KEYS = ['id', 'kind', 'name', 'spec', 'qtyMilli', 'unit', 'price', 'remark', 'basis', 'source',
  'recheck', 'cost', 'ref'];
const MD_ROW_KEYS = ['id', 'kind', 'name', 'people', 'daysMilli', 'price', 'mdRateName', 'remark', 'basis', 'source',
  'recheck', 'cost', 'ref'];
const NOTE_ROW_KEYS = ['id', 'kind', 'text'];
const SOURCE_KEYS = ['type', 'label', 'date'];
const COST_KEYS = ['unitCost', 'parts'];
const REF_KEYS = ['kind', 'memo'];
const RISK_KEYS = ['id', 'text', 'kind', 'amount'];
const ACK_KEYS = ['by', 'at', 'reason'];
const MANUAL_CHECK_KEYS = ['by', 'at'];
const REVISION_KEYS = ['rev', 'finalizedAt', 'finalizedBy', 'reason', 'total', 'snapshot'];
const SNAPSHOT_KEYS = ['header', 'pricing', 'groups', 'notes'];
const IMPORT_KEYS = ['sourceName', 'importedAt', 'comparisons', 'issues'];
const COMPARISON_KEYS = ['label', 'fileWon', 'calcWon', 'equal'];
const SETTINGS_KEYS = ['format', 'version', 'company', 'rates', 'adjust', 'detailUnit', 'tailRows', 'defaults',
  'mdRates', 'units', 'thresholds', 'internalTerms', 'partnerNames', 'approver'];
const COMPANY_KEYS = ['name', 'ceo', 'address', 'tel', 'fax'];
const RATE_KEYS = ['mgmt', 'profit', 'safety'];
const SETTINGS_ADJUST_KEYS = ['mode', 'unit'];
const DEFAULT_TEXT_KEYS = ['validity', 'payment', 'delivery', 'place'];
const THRESHOLD_KEYS = ['ok', 'floor', 'max'];
const MD_RATE_KEYS = ['name', 'price'];

const MSG_NOT_QUOTE = '견적 작업 파일이 아닙니다.';
const MSG_NEWER_QUOTE = '이 견적은 더 새 버전의 프로그램으로 저장되어 열 수 없습니다.';
const MSG_UNREADABLE_QUOTE = '견적 파일 내용을 읽지 못했습니다.';
const MSG_NOT_SETTINGS = '설정 파일이 아닙니다.';
const MSG_NEWER_SETTINGS = '이 설정 파일은 더 새 버전의 프로그램으로 저장되어 읽을 수 없습니다.';
const MSG_UNREADABLE_SETTINGS = '설정 파일 내용을 읽지 못했습니다.';

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const ID_LENGTH = 12;
const ID_BYTE_LIMIT = 252; // 7 x 36: bytes at or above it are skipped so that every character is equally likely
const MAX_DEPTH = 64;

// ---------------------------------------------------------------------------------------------------------------------
// small tools

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Deep copy of JSON-like data. A key named "__proto__" (JSON.parse can produce one) is dropped. */
function copy(value, depth = 0) {
  if (value === null || typeof value !== 'object') return value;
  if (depth > MAX_DEPTH) throw new RangeError('model: the value is nested too deeply (or refers to itself)');
  if (Array.isArray(value)) return value.map((entry) => copy(entry, depth + 1));
  const out = {};
  for (const key of Object.keys(value)) {
    if (key !== '__proto__') out[key] = copy(value[key], depth + 1);
  }
  return out;
}

/** Copies of the entries of a record that this version does not know. */
function extras(record, known) {
  const out = {};
  for (const key of Object.keys(record)) {
    if (key !== '__proto__' && !known.includes(key)) out[key] = copy(record[key], 1);
  }
  return out;
}

/** Text for settings and constructors: plain values become text, anything else is ''. */
function looseText(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function isUsableRate(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isUsableAdjust(value) {
  return isRecord(value) && SETTINGS_ADJUST_MODES.includes(value.mode) && ADJUST_UNITS.includes(value.unit);
}

/** A percent kept to three decimals (the precision the calculation uses). */
function roundRate(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

// ---------------------------------------------------------------------------------------------------------------------
// ids and text identity

/**
 * A new id for a quote, group, row or risk: 12 characters 0-9a-z from the platform's random source.
 * @returns {string}
 */
export function newId() {
  const bytes = new Uint8Array(ID_LENGTH * 2);
  let id = '';
  while (id.length < ID_LENGTH) {
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length && id.length < ID_LENGTH; i += 1) {
      if (bytes[i] < ID_BYTE_LIMIT) id += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
    }
  }
  return id;
}

/** Characters that cannot be seen (soft hyphen, zero-width space, direction marks, word joiner, BOM). */
const INVISIBLE = /[\u00ad\u200b\u200e\u200f\u2060\ufeff]/g;
/** Joiners: kept in text (they build emoji such as a family), ignored when names are compared. */
const JOINERS = /[\u200c\u200d]/g;

/**
 * Text as it is compared: Unicode NFC, invisible characters removed, trimmed, every run of whitespace turned into
 * one space.
 * @param {*} s
 * @returns {string}
 */
export function normaliseText(s) {
  return looseText(s).normalize('NFC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
}

/**
 * The "same item" identity of name + spec + unit: each part normalised and lower-cased, joined with U+0001.
 * @param {*} name
 * @param {*} [spec]
 * @param {*} [unit]
 * @returns {string}
 */
export function matchKey(name, spec, unit) {
  return [name, spec, unit]
    .map((part) => normaliseText(part).replace(JOINERS, '').toLowerCase().replaceAll('\u0001', ''))
    .join('\u0001');
}

// ---------------------------------------------------------------------------------------------------------------------
// settings

/**
 * Settings before the first-run setup: the given company facts, the default wording, and no company numbers
 * (rates and the adjust rule are null, there are no M/D rates, no approver).
 * @param {{name?: string, ceo?: string, address?: string, tel?: string, fax?: string}} [companyPublic]
 * @returns {Settings}
 */
export function defaultSettings(companyPublic) {
  const company = isRecord(companyPublic) ? companyPublic : {};
  return {
    format: SETTINGS_FORMAT,
    version: SETTINGS_VERSION,
    company: Object.fromEntries(COMPANY_KEYS.map((key) => [key, looseText(company[key])])),
    rates: { mgmt: null, profit: null, safety: null },
    adjust: null,
    detailUnit: DEFAULT_DETAIL_UNIT,
    tailRows: false,
    defaults: { validity: '', payment: '', delivery: '', place: '', notes: [...DEFAULT_NOTES] },
    mdRates: [],
    units: [],
    thresholds: { ok: null, floor: null, max: MAX_COST_PCT },
    internalTerms: [...DEFAULT_INTERNAL_TERMS],
    partnerNames: [],
    approver: '',
  };
}

/**
 * What is still missing before quotes can be made from these settings. An empty array means usable.
 * Fields: 'company.name', 'rates.mgmt', 'rates.profit', 'adjust', 'mdRates', 'approver' (in this order).
 * @param {Settings} settings
 * @returns {{field: string, message: string}[]}  messages are Korean, ready to show
 */
export function settingsProblems(settings) {
  const s = isRecord(settings) ? settings : {};
  const problems = [];
  const add = (field, message) => problems.push({ field, message });
  const checkRate = (field, value, label) => {
    if (isUsableRate(value)) return;
    const given = typeof value === 'number' && Number.isFinite(value);
    add(field, given ? `${label} 요율은 0 이상이어야 합니다` : `${label} 요율을 입력하세요`);
  };
  if (looseText(s.company?.name).trim() === '') add('company.name', '회사 이름을 입력하세요');
  checkRate('rates.mgmt', s.rates?.mgmt, '관리비');
  checkRate('rates.profit', s.rates?.profit, '기업이윤');
  if (!isUsableAdjust(s.adjust)) add('adjust', '합계 금액 조정 방식을 고르세요');
  if (!Array.isArray(s.mdRates) || s.mdRates.length === 0) add('mdRates', 'M/D 단가를 하나 이상 등록하세요');
  if (looseText(s.approver).trim() === '') add('approver', '확정자 이름을 입력하세요');
  return problems;
}

/** Trimmed, non-empty, de-duplicated names (units, internal terms, partner names). */
function nameList(list) {
  const names = [];
  const seen = new Set();
  for (const entry of list) {
    const name = looseText(entry).trim();
    if (name !== '' && !seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }
  return names;
}

function finiteOrNull(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value === 0 ? 0 : value;
}

function readSettings(obj) {
  const base = defaultSettings();
  const company = isRecord(obj.company) ? obj.company : {};
  const rates = isRecord(obj.rates) ? obj.rates : {};
  const defaults = isRecord(obj.defaults) ? obj.defaults : {};
  const thresholds = isRecord(obj.thresholds) ? obj.thresholds : {};
  const rate = (value) => {
    const rounded = typeof value === 'number' && Number.isFinite(value) ? roundRate(value) : NaN;
    return Number.isFinite(rounded) ? rounded : null;
  };
  const names = (value, fallback) => (Array.isArray(value) ? nameList(value) : fallback);
  const noteLines = Array.isArray(defaults.notes)
    ? defaults.notes.filter((line) => ['string', 'number', 'boolean'].includes(typeof line)).map(String)
    : base.defaults.notes;
  const mdRates = (Array.isArray(obj.mdRates) ? obj.mdRates : [])
    .filter((entry) => isRecord(entry) && Number.isSafeInteger(entry.price) && entry.price >= 0)
    .map((entry) => ({
      name: looseText(entry.name).trim(), price: entry.price === 0 ? 0 : entry.price, ...extras(entry, MD_RATE_KEYS),
    }));
  return {
    format: SETTINGS_FORMAT,
    version: SETTINGS_VERSION,
    company: {
      ...Object.fromEntries(COMPANY_KEYS.map((key) => [key, looseText(company[key])])),
      ...extras(company, COMPANY_KEYS),
    },
    rates: { mgmt: rate(rates.mgmt), profit: rate(rates.profit), safety: rate(rates.safety), ...extras(rates, RATE_KEYS) },
    adjust: isUsableAdjust(obj.adjust)
      ? { mode: obj.adjust.mode, unit: obj.adjust.unit, ...extras(obj.adjust, SETTINGS_ADJUST_KEYS) }
      : null,
    detailUnit: DETAIL_UNITS.includes(obj.detailUnit) ? obj.detailUnit : base.detailUnit,
    tailRows: obj.tailRows === true,
    defaults: {
      ...Object.fromEntries(DEFAULT_TEXT_KEYS.map((key) => [key, looseText(defaults[key])])),
      notes: noteLines,
      ...extras(defaults, [...DEFAULT_TEXT_KEYS, 'notes']),
    },
    mdRates,
    units: names(obj.units, base.units),
    thresholds: {
      ok: finiteOrNull(thresholds.ok),
      floor: finiteOrNull(thresholds.floor),
      max: base.thresholds.max,   // fixed: code only knows "cost ratio above 100 % = error"
      ...extras(thresholds, THRESHOLD_KEYS),
    },
    internalTerms: names(obj.internalTerms, base.internalTerms),
    partnerNames: names(obj.partnerNames, base.partnerNames),
    approver: looseText(obj.approver).trim(),
    ...extras(obj, SETTINGS_KEYS),
  };
}

/**
 * Turns parsed 설정.json into Settings: every missing key is filled from defaultSettings(), values of the wrong
 * kind fall back to "not set" (null, '' or the default) and malformed M/D rates are dropped, so that
 * settingsProblems() reports what has to be entered again. Never throws, never changes its argument.
 * @param {*} obj  parsed JSON
 * @returns {{ok: true, settings: Settings}|{ok: false, error: string}}  error is Korean, ready to show
 */
export function normaliseSettings(obj) {
  try {
    if (!isRecord(obj) || obj.format !== SETTINGS_FORMAT) return { ok: false, error: MSG_NOT_SETTINGS };
    if (typeof obj.version === 'number' && obj.version > SETTINGS_VERSION) {
      return { ok: false, error: MSG_NEWER_SETTINGS };
    }
    return { ok: true, settings: readSettings(obj) };
  } catch {
    return { ok: false, error: MSG_UNREADABLE_SETTINGS };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// constructors

/** The meta of a quote that starts now: a draft, R0, never saved. */
function newMeta(userName, now) {
  return {
    createdAt: now.toISOString(),
    createdBy: looseText(userName),
    savedAt: null,
    savedBy: null,
    status: 'draft',
    rev: 0,
  };
}

/**
 * A new, empty draft. Rates, adjust rule, detail unit, tail rows and the default wording are copied from the
 * settings; nothing is shared with them afterwards.
 * @param {object} args
 * @param {Settings} args.settings  must have both rates and an adjust rule (see settingsProblems)
 * @param {string} args.userName
 * @param {Date} [args.now]
 * @returns {Quote}
 * @throws {TypeError} when the settings have no rates or no adjust rule: there are no company numbers in code
 */
export function newQuote({ settings, userName, now = new Date() }) {
  const rates = settings?.rates;
  const adjust = settings?.adjust;
  if (!isUsableRate(rates?.mgmt) || !isUsableRate(rates?.profit) || !isUsableAdjust(adjust)) {
    throw new TypeError('newQuote: the settings need both rates and an adjust rule (see settingsProblems)');
  }
  const defaults = isRecord(settings.defaults) ? settings.defaults : {};
  return {
    format: FORMAT,
    version: VERSION,
    id: newId(),
    meta: newMeta(userName, now),
    header: {
      customer: '',
      attention: '',
      project: '',
      delivery: looseText(defaults.delivery),
      place: looseText(defaults.place),
      payment: looseText(defaults.payment),
      validity: looseText(defaults.validity),
      date: todayLocalISO(now),
    },
    pricing: {
      mgmtRate: roundRate(rates.mgmt),
      profitRate: roundRate(rates.profit),
      safetyRate: null,
      adjust: { mode: adjust.mode, unit: adjust.unit, manualTotal: null, label: DEFAULT_ADJUST_LABEL },
      detailUnit: DETAIL_UNITS.includes(settings.detailUnit) ? settings.detailUnit : DEFAULT_DETAIL_UNIT,
      tailRows: settings.tailRows === true,
    },
    groups: [],
    notes: Array.isArray(defaults.notes) ? defaults.notes.map(looseText) : [],
    risks: [],
    acks: {},
    manualChecks: Object.fromEntries(MANUAL_CHECKS.map((name) => [name, null])),
    revisions: [],
    importInfo: null,
  };
}

/**
 * A new group (one line of the cover sheet) without rows.
 * @param {string} [name]
 * @returns {Group}
 */
export function newGroup(name = '') {
  return { id: newId(), name: looseText(name), spec: '', remark: '', lump: false, rows: [] };
}

/** base overlaid with copies of the defined entries of init; the kind stays, and the row always has an id. */
function overlayRow(base, init) {
  const row = { ...base };
  if (isRecord(init)) {
    for (const key of Object.keys(init)) {
      if (key !== '__proto__' && init[key] !== undefined) row[key] = copy(init[key]);
    }
  }
  row.kind = base.kind;
  if (typeof row.id !== 'string' || row.id === '') row.id = newId();
  return row;
}

/**
 * A new item row: empty, basis 'estimated', overlaid with init (an id in init is kept; kind is always 'item').
 * @param {Partial<ItemRow>} [init]
 * @returns {ItemRow}
 */
export function newItemRow(init = {}) {
  return overlayRow({
    id: '', kind: 'item', name: '', spec: '', qtyMilli: null, unit: '', price: null, remark: '',
    basis: DEFAULT_BASIS, source: null, recheck: false, cost: null, ref: null,
  }, init);
}

/**
 * A new M/D (labour) row. With an M/D rate from the settings the row takes its price and name and starts as
 * basis 'confirmed'; without one the price is empty and the basis 'estimated'. init is overlaid last.
 * @param {object} [args]
 * @param {{name: string, price: number}|null} [args.mdRate]
 * @param {Partial<MdRow>} [args.init]
 * @returns {MdRow}
 */
export function newMdRow({ mdRate = null, init = {} } = {}) {
  const rate = isRecord(mdRate) ? mdRate : null;
  return overlayRow({
    id: '', kind: 'md', name: '', people: null, daysMilli: null, price: rate ? rate.price ?? null : null,
    mdRateName: rate ? looseText(rate.name) : '', remark: '',
    basis: rate ? 'confirmed' : DEFAULT_BASIS, source: null, recheck: false, cost: null, ref: null,
  }, init);
}

/**
 * A new note row (text only, no amount).
 * @param {string} [text]
 * @returns {NoteRow}
 */
export function newNoteRow(text = '') {
  return { id: newId(), kind: 'note', text: looseText(text) };
}

// ---------------------------------------------------------------------------------------------------------------------
// normaliseQuote: readers. Each one takes the value, the Korean words for its place and its path in the file.

/** Internal signal: a value of the work file cannot be accepted. Never leaves this module. */
class Invalid extends Error {}

function refuse(ko, path) {
  throw new Invalid(`${ko} 값이 올바르지 않습니다. (${path})`);
}

const sub = (ko, name) => (ko ? `${ko}의 ${name}` : name);

function readText(value, ko, path) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return refuse(ko, path);
}

function readTextOrNull(value, ko, path) {
  return value === null || value === undefined ? null : readText(value, ko, path);
}

/** Whole number (won, milli-units, a head count) or null. */
function readInt(value, ko, path) {
  if (value === null || value === undefined) return null;
  if (!Number.isSafeInteger(value)) return refuse(ko, path);
  return value === 0 ? 0 : value;
}

/** Any finite number or null (amounts read from somebody else's file may carry decimals). */
function readNumber(value, ko, path) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return refuse(ko, path);
  return value === 0 ? 0 : value;
}

/** Revision number: 0, 1, 2 ... A fallback of undefined means the value is required. */
function readRev(value, fallback, ko, path) {
  if (value === null || value === undefined) return fallback === undefined ? refuse(ko, path) : fallback;
  if (!Number.isSafeInteger(value) || value < 0) return refuse(ko, path);
  return value === 0 ? 0 : value;
}

function readRate(value, ko, path) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return refuse(ko, path);
  const rate = roundRate(value);
  return Number.isFinite(rate) ? rate : refuse(ko, path);
}

function readBool(value, ko, path) {
  if (value === null || value === undefined) return false;
  return typeof value === 'boolean' ? value : refuse(ko, path);
}

/** One of the allowed values. A fallback of undefined means the value is required. */
function readChoice(value, allowed, fallback, ko, path) {
  if (value === null || value === undefined) return fallback === undefined ? refuse(ko, path) : fallback;
  return allowed.includes(value) ? value : refuse(ko, path);
}

/** A record, or null when the file has none. */
function readRecord(value, ko, path) {
  if (value === null || value === undefined) return null;
  return isRecord(value) ? value : refuse(ko, path);
}

/** A list; [] when the file has none. A hole in the list reads like a missing entry. */
function readList(value, ko, path) {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? Array.from(value) : refuse(ko, path);
}

/** The id from the file, or a new one when it is missing or already used by an earlier entry. */
function readId(value, taken, ko, path) {
  let id = readText(value, ko, path);
  while (id === '' || taken.has(id)) id = newId();
  taken.add(id);
  return id;
}

function readMeta(value) {
  const meta = readRecord(value, '저장 정보', 'meta') ?? {};
  return {
    createdAt: readText(meta.createdAt, '작성 시각', 'meta.createdAt'),
    createdBy: readText(meta.createdBy, '작성자', 'meta.createdBy'),
    savedAt: readTextOrNull(meta.savedAt, '저장 시각', 'meta.savedAt'),
    savedBy: readTextOrNull(meta.savedBy, '저장한 사람', 'meta.savedBy'),
    status: readChoice(meta.status, STATUSES, 'draft', '상태', 'meta.status'),
    rev: readRev(meta.rev, 0, '개정 번호', 'meta.rev'),
    ...extras(meta, META_KEYS),
  };
}

/**
 * The eight header texts. A date that is not a real 'YYYY-MM-DD' is dropped instead of refusing the whole file:
 * the quote then opens with an empty date, which the required-field check reports.
 */
function readHeader(value, ko, path) {
  const header = readRecord(value, sub(ko, '기본정보'), path) ?? {};
  const out = {};
  for (const field of HEADER_FIELDS) {
    out[field] = readText(header[field], sub(ko, LABELS.header[field]), `${path}.${field}`);
  }
  if (!isIsoDate(out.date)) out.date = '';
  return { ...out, ...extras(header, HEADER_FIELDS) };
}

function readPricing(value, ko, path) {
  const pricing = readRecord(value, sub(ko, '합계 계산 기준'), path) ?? refuse(sub(ko, '합계 계산 기준'), path);
  const adjustPath = `${path}.adjust`;
  const mgmtRate = readRate(pricing.mgmtRate, sub(ko, '관리비 요율'), `${path}.mgmtRate`);
  const profitRate = readRate(pricing.profitRate, sub(ko, '기업이윤 요율'), `${path}.profitRate`);
  const safetyRate = pricing.safetyRate === null || pricing.safetyRate === undefined
    ? null
    : readRate(pricing.safetyRate, sub(ko, '안전관리비 요율'), `${path}.safetyRate`);
  const adjust = readRecord(pricing.adjust, sub(ko, '합계 조정'), adjustPath) ?? refuse(sub(ko, '합계 조정'), adjustPath);
  return {
    mgmtRate,
    profitRate,
    safetyRate,
    adjust: {
      mode: readChoice(adjust.mode, ADJUST_MODES, undefined, sub(ko, '합계 조정 방식'), `${adjustPath}.mode`),
      unit: readChoice(adjust.unit, ADJUST_UNITS, undefined, sub(ko, '합계 조정 단위'), `${adjustPath}.unit`),
      manualTotal: readInt(adjust.manualTotal, sub(ko, '직접 입력한 합계'), `${adjustPath}.manualTotal`),
      label: adjust.label === null || adjust.label === undefined
        ? DEFAULT_ADJUST_LABEL
        : readText(adjust.label, sub(ko, '조정 줄 이름'), `${adjustPath}.label`),
      ...extras(adjust, ADJUST_KEYS),
    },
    detailUnit: readChoice(
      pricing.detailUnit, DETAIL_UNITS, DEFAULT_DETAIL_UNIT, sub(ko, '내역서 단위'), `${path}.detailUnit`,
    ),
    tailRows: readBool(pricing.tailRows, sub(ko, '내역서 끝 줄 표시'), `${path}.tailRows`),
    ...extras(pricing, PRICING_KEYS),
  };
}

function readSource(value, ko, path) {
  const source = readRecord(value, ko, path);
  if (!source) return null;
  return {
    type: readChoice(source.type, SOURCE_TYPES, undefined, `${ko} 종류`, `${path}.type`),
    label: readText(source.label, `${ko} 이름`, `${path}.label`),
    date: readText(source.date, `${ko} 날짜`, `${path}.date`),
    ...extras(source, SOURCE_KEYS),
  };
}

function readCost(value, ko, path) {
  const cost = readRecord(value, ko, path);
  if (!cost) return null;
  const unitCost = readInt(cost.unitCost, `${ko} 단가`, `${path}.unitCost`);
  const partsPath = `${path}.parts`;
  const rawParts = readRecord(cost.parts, `${ko} 구성`, partsPath);
  let parts = null;
  if (rawParts) {
    parts = {};
    for (const key of COST_PART_KEYS) {
      parts[key] = readInt(rawParts[key], `${ko} 구성(${LABELS.costParts[key]})`, `${partsPath}.${key}`);
    }
    Object.assign(parts, extras(rawParts, COST_PART_KEYS));
  }
  return { unitCost, parts, ...extras(cost, COST_KEYS) };
}

function readRef(value, ko, path) {
  const ref = readRecord(value, ko, path);
  if (!ref) return null;
  return {
    kind: readChoice(ref.kind, REF_KINDS, '', `${ko} 종류`, `${path}.kind`),
    memo: readText(ref.memo, `${ko} 메모`, `${path}.memo`),
    ...extras(ref, REF_KEYS),
  };
}

function readRow(value, ko, path, rowIds) {
  if (!isRecord(value)) refuse(ko, path);
  const kind = readChoice(value.kind, ROW_KINDS, undefined, `${ko}의 종류`, `${path}.kind`);
  const id = readId(value.id, rowIds, `${ko}의 식별값`, `${path}.id`);
  const text = (key, name) => readText(value[key], `${ko}의 ${name}`, `${path}.${key}`);
  const int = (key, name) => readInt(value[key], `${ko}의 ${name}`, `${path}.${key}`);
  if (kind === 'note') return { id, kind, text: text('text', '내용'), ...extras(value, NOTE_ROW_KEYS) };
  const grounds = () => ({
    basis: readChoice(value.basis, BASES, DEFAULT_BASIS, `${ko}의 근거 등급`, `${path}.basis`),
    source: readSource(value.source, `${ko}의 출처`, `${path}.source`),
    recheck: readBool(value.recheck, `${ko}의 재확인 표시`, `${path}.recheck`),
    cost: readCost(value.cost, `${ko}의 원가`, `${path}.cost`),
    ref: readRef(value.ref, `${ko}의 대조 자료`, `${path}.ref`),
  });
  if (kind === 'item') {
    return {
      id,
      kind,
      name: text('name', '품명'),
      spec: text('spec', '사양'),
      qtyMilli: int('qtyMilli', '수량'),
      unit: text('unit', '단위'),
      price: int('price', '단가'),
      remark: text('remark', '비고'),
      ...grounds(),
      ...extras(value, ITEM_ROW_KEYS),
    };
  }
  return {
    id,
    kind,
    name: text('name', '품명'),
    people: int('people', '인원'),
    daysMilli: int('daysMilli', '일수'),
    price: int('price', '단가'),
    mdRateName: text('mdRateName', 'M/D 단가 이름'),
    remark: text('remark', '비고'),
    ...grounds(),
    ...extras(value, MD_ROW_KEYS),
  };
}

/** The one row of a lump group: its first item row (or an empty one named after the group), as 1 식. */
function lumpRow(rows, groupName) {
  const first = rows.find((row) => row.kind === 'item');
  if (first) return { ...first, qtyMilli: LUMP_QTY_MILLI, unit: LUMP_UNIT };
  return newItemRow({ name: groupName, qtyMilli: LUMP_QTY_MILLI, unit: LUMP_UNIT });
}

function readGroup(value, ko, path, groupIds, rowIds) {
  if (!isRecord(value)) refuse(ko, path);
  const id = readId(value.id, groupIds, `${ko}의 식별값`, `${path}.id`);
  const name = readText(value.name, `${ko}의 이름`, `${path}.name`);
  const spec = readText(value.spec, `${ko}의 규격`, `${path}.spec`);
  const remark = readText(value.remark, `${ko}의 비고`, `${path}.remark`);
  const lump = readBool(value.lump, `${ko}의 일식 표시`, `${path}.lump`);
  const rowsPath = `${path}.rows`;
  const rows = readList(value.rows, `${ko}의 행 목록`, rowsPath)
    .map((row, index) => readRow(row, `${ko} ${index + 1}번째 행`, `${rowsPath}[${index}]`, rowIds));
  return {
    id, name, spec, remark, lump, rows: lump ? [lumpRow(rows, name)] : rows, ...extras(value, GROUP_KEYS),
  };
}

/** Group ids are unique among the groups and row ids among all rows of the same list of groups. */
function readGroups(value, ko, path) {
  const groupIds = new Set();
  const rowIds = new Set();
  return readList(value, sub(ko, '그룹 목록'), path)
    .map((group, index) => readGroup(group, sub(ko, `${index + 1}번 그룹`), `${path}[${index}]`, groupIds, rowIds));
}

function readNotes(value, ko, path) {
  return readList(value, sub(ko, '特記事項'), path)
    .map((line, index) => readText(line, sub(ko, `特記事項 ${index + 1}번째 줄`), `${path}[${index}]`));
}

function readRisks(value) {
  const ids = new Set();
  return readList(value, '리스크 메모', 'risks').map((risk, index) => {
    const ko = `리스크 메모 ${index + 1}번`;
    const path = `risks[${index}]`;
    if (!isRecord(risk)) refuse(ko, path);
    return {
      id: readId(risk.id, ids, `${ko}의 식별값`, `${path}.id`),
      text: readText(risk.text, `${ko}의 내용`, `${path}.text`),
      kind: readChoice(risk.kind, RISK_KINDS, DEFAULT_RISK_KIND, `${ko}의 구분`, `${path}.kind`),
      amount: readInt(risk.amount, `${ko}의 금액`, `${path}.amount`),
      ...extras(risk, RISK_KEYS),
    };
  });
}

function readAcks(value) {
  const acks = readRecord(value, '점검 확인 기록', 'acks') ?? {};
  const out = {};
  for (const key of Object.keys(acks)) {
    const ko = `점검 확인 기록(${key})`;
    const path = `acks.${key}`;
    const ack = key === '__proto__' ? null : readRecord(acks[key], ko, path);
    if (ack) {
      out[key] = {
        by: readText(ack.by, `${ko}의 확인자`, `${path}.by`),
        at: readText(ack.at, `${ko}의 시각`, `${path}.at`),
        reason: readText(ack.reason, `${ko}의 사유`, `${path}.reason`),
        ...extras(ack, ACK_KEYS),
      };
    }
  }
  return out;
}

function readManualChecks(value) {
  const checks = readRecord(value, '수동 확인', 'manualChecks') ?? {};
  const later = Object.keys(checks).filter((name) => name !== '__proto__' && !MANUAL_CHECKS.includes(name));
  const out = {};
  for (const name of [...MANUAL_CHECKS, ...later]) {
    const ko = `수동 확인(${name})`;
    const path = `manualChecks.${name}`;
    const check = readRecord(checks[name], ko, path);
    out[name] = check && {
      by: readText(check.by, `${ko}의 확인자`, `${path}.by`),
      at: readText(check.at, `${ko}의 시각`, `${path}.at`),
      ...extras(check, MANUAL_CHECK_KEYS),
    };
  }
  return out;
}

function readRevisions(value) {
  return readList(value, '확정 기록', 'revisions').map((revision, index) => {
    const ko = `확정 기록 ${index + 1}번`;
    const path = `revisions[${index}]`;
    if (!isRecord(revision)) refuse(ko, path);
    const rev = readRev(revision.rev, undefined, `${ko}의 개정 번호`, `${path}.rev`);
    const finalizedAt = readText(revision.finalizedAt, `${ko}의 확정 시각`, `${path}.finalizedAt`);
    const finalizedBy = readText(revision.finalizedBy, `${ko}의 확정자`, `${path}.finalizedBy`);
    const reason = readText(revision.reason, `${ko}의 변경 사유`, `${path}.reason`);
    const total = readInt(revision.total, `${ko}의 합계`, `${path}.total`);
    const at = `${path}.snapshot`;
    const snapshot = readRecord(revision.snapshot, `${ko}의 내용`, at) ?? refuse(`${ko}의 내용`, at);
    return {
      rev,
      finalizedAt,
      finalizedBy,
      reason,
      total,
      snapshot: {
        header: readHeader(snapshot.header, ko, `${at}.header`),
        pricing: readPricing(snapshot.pricing, ko, `${at}.pricing`),
        groups: readGroups(snapshot.groups, ko, `${at}.groups`),
        notes: readNotes(snapshot.notes, ko, `${at}.notes`),
        ...extras(snapshot, SNAPSHOT_KEYS),
      },
      ...extras(revision, REVISION_KEYS),
    };
  });
}

function readImportInfo(value) {
  const ko = '가져오기 정보';
  const info = readRecord(value, ko, 'importInfo');
  if (!info) return null;
  const sourceName = readText(info.sourceName, `${ko}의 원본 파일 이름`, 'importInfo.sourceName');
  const importedAt = readText(info.importedAt, `${ko}의 가져온 시각`, 'importInfo.importedAt');
  const comparisons = readList(info.comparisons, `${ko}의 금액 비교`, 'importInfo.comparisons').map((line, index) => {
    const lineKo = `${ko}의 금액 비교 ${index + 1}번`;
    const path = `importInfo.comparisons[${index}]`;
    if (!isRecord(line)) refuse(lineKo, path);
    return {
      label: readText(line.label, `${lineKo}의 항목`, `${path}.label`),
      fileWon: readNumber(line.fileWon, `${lineKo}의 파일 금액`, `${path}.fileWon`),
      calcWon: readNumber(line.calcWon, `${lineKo}의 계산 금액`, `${path}.calcWon`),
      equal: readBool(line.equal, `${lineKo}의 일치 표시`, `${path}.equal`),
      ...extras(line, COMPARISON_KEYS),
    };
  });
  const issues = readList(info.issues, `${ko}의 확인할 점`, 'importInfo.issues')
    .map((issue, index) => readText(issue, `${ko}의 확인할 점 ${index + 1}번`, `importInfo.issues[${index}]`));
  return { sourceName, importedAt, comparisons, issues, ...extras(info, IMPORT_KEYS) };
}

function readQuote(obj) {
  return {
    format: FORMAT,
    version: VERSION,
    id: readText(obj.id, '견적 식별값', 'id') || newId(),
    meta: readMeta(obj.meta),
    header: readHeader(obj.header, '', 'header'),
    pricing: readPricing(obj.pricing, '', 'pricing'),
    groups: readGroups(obj.groups, '', 'groups'),
    notes: readNotes(obj.notes, '', 'notes'),
    risks: readRisks(obj.risks),
    acks: readAcks(obj.acks),
    manualChecks: readManualChecks(obj.manualChecks),
    revisions: readRevisions(obj.revisions),
    importInfo: readImportInfo(obj.importInfo),
    ...extras(obj, QUOTE_KEYS),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// quotes

/**
 * Whether parsed JSON carries the marker of a quote work file (the version is not looked at).
 * @param {*} obj
 * @returns {boolean}
 */
export function isQuoteFile(obj) {
  try {
    return isRecord(obj) && obj.format === FORMAT;
  } catch {
    return false;
  }
}

/**
 * The gate for every quote that comes from a file: returns a complete Quote in the canonical form (a new object
 * that shares nothing with the argument) or says why not. Never throws, never changes its argument.
 *
 * - Missing fields get their defaults (lists [], records empty, status 'draft', rev 0, basis 'estimated',
 *   detail unit 1000, adjust label '조정', risk kind 'ours'). There is no default for the two rates, the adjust
 *   mode and unit, a row's kind, and the rev and snapshot of a revision.
 * - Plain values in text fields become text. Money, quantities and head counts must be whole numbers or null;
 *   listed values (status, kind, basis, units ...) must be in their list; true/false fields must be booleans.
 *   Anything else is 'invalid'.
 * - Repairs: a lump group is reduced to its first item row with quantity 1 and unit '식' (an empty row named
 *   after the group when it has none); a missing or repeated id is replaced by a new one; a quote date that is
 *   not a real 'YYYY-MM-DD' becomes ''.
 * - Cost numbers are kept as written; unitCost is not recomputed from the parts.
 * - Keys this version does not know are kept at every level.
 * @param {*} obj  parsed JSON (or a quote object)
 * @returns {{ok: true, quote: Quote}|{ok: false, code: 'not-quote'|'newer-version'|'invalid', error: string}}
 *   error is Korean, ready to show; for 'invalid' it names the place and ends with the path, e.g.
 *   "2번 그룹 3번째 행의 단가 값이 올바르지 않습니다. (groups[1].rows[2].price)"
 */
export function normaliseQuote(obj) {
  try {
    if (!isQuoteFile(obj)) return { ok: false, code: 'not-quote', error: MSG_NOT_QUOTE };
    const { version } = obj;
    if (typeof version === 'number' && version > VERSION) {
      return { ok: false, code: 'newer-version', error: MSG_NEWER_QUOTE };
    }
    if (!Number.isInteger(version) || version < 1) refuse('버전', 'version');
    return { ok: true, quote: readQuote(obj) };
  } catch (err) {
    return { ok: false, code: 'invalid', error: err instanceof Invalid ? err.message : MSG_UNREADABLE_QUOTE };
  }
}

/**
 * The label a price carries when it is taken over from this quote: '<project> R<rev> · <customer>'.
 * @param {Quote} quote
 * @returns {string}
 */
export function sourceLabelOf(quote) {
  const project = looseText(quote?.header?.project).trim();
  const customer = looseText(quote?.header?.customer).trim();
  const rev = Number.isSafeInteger(quote?.meta?.rev) ? quote.meta.rev : 0;
  return [`${project} R${rev}`.trim(), customer].filter((part) => part !== '').join(' · ');
}

/**
 * A new draft with the content of an existing quote ("복사해서 새 견적"). Header texts, pricing, notes, risks,
 * row costs and references are kept, except a negotiated (manual) total, which belongs to the old job: it is
 * cleared so that the new total follows its own items; the date becomes today. Status, revision, history, check records and
 * import facts start afresh, and the quote, its groups, rows and risks get new ids. Every item or M/D row
 * that has a price becomes basis 'estimated' with recheck on and the original quote as its source, because a
 * price from another project must be worked out again. The original is not changed.
 * @param {Quote} quote
 * @param {object} [args]
 * @param {string} [args.userName]
 * @param {Date} [args.now]
 * @param {string} [args.sourceLabel]  defaults to sourceLabelOf(quote)
 * @returns {Quote}
 */
export function copyQuoteAsNew(quote, { userName, now = new Date(), sourceLabel } = {}) {
  if (!isRecord(quote)) throw new TypeError('copyQuoteAsNew: a quote is required');
  const original = copy(quote);
  const source = {
    type: 'quote',
    label: looseText(sourceLabel ?? sourceLabelOf(original)),
    date: looseText(original.header?.date),
  };
  const copyRow = (row) => {
    const next = { ...row, id: newId() };
    const priced = (row.kind === 'item' || row.kind === 'md') && row.price !== null && row.price !== undefined;
    return priced ? { ...next, basis: DEFAULT_BASIS, recheck: true, source: { ...source } } : next;
  };
  const list = (value) => (Array.isArray(value) ? value : []);
  return {
    ...original,
    id: newId(),
    meta: newMeta(userName, now),
    header: { ...original.header, date: todayLocalISO(now) },
    pricing: isRecord(original.pricing) && isRecord(original.pricing.adjust)
      ? { ...original.pricing, adjust: { ...original.pricing.adjust, manualTotal: null } }
      : original.pricing,
    groups: list(original.groups).map((group) => ({ ...group, id: newId(), rows: list(group.rows).map(copyRow) })),
    risks: list(original.risks).map((risk) => ({ ...risk, id: newId() })),
    acks: {},
    manualChecks: Object.fromEntries(MANUAL_CHECKS.map((name) => [name, null])),
    revisions: [],
    importInfo: null,
  };
}

/**
 * Whether the quote may be changed: drafts and quotes under review. Final and imported quotes are read-only.
 * @param {Quote} quote
 * @returns {boolean}
 */
export function canEdit(quote) {
  return EDITABLE_STATUSES.includes(quote?.meta?.status);
}

/**
 * The facts the quote list shows for one work file.
 * @param {Quote} quote
 * @param {number} totalWon  the total computed by calc.js
 * @returns {{id: string, customer: string, project: string, date: string, status: string, rev: number,
 *   totalWon: number, savedAt: string|null, savedBy: string|null}}
 */
export function quoteSummary(quote, totalWon) {
  return {
    id: quote.id,
    customer: quote.header.customer,
    project: quote.header.project,
    date: quote.header.date,
    status: quote.meta.status,
    rev: quote.meta.rev,
    totalWon,
    savedAt: quote.meta.savedAt,
    savedBy: quote.meta.savedBy,
  };
}
