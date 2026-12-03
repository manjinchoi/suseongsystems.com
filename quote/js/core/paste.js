// Clipboard tables: reading what users copy from Excel (or from this program) into item rows, and writing the
// items table back as tab-separated text that a spreadsheet takes as a table.
//
// Two ways of reading a pasted block:
//  - 'standard': a block copied from a hand-made detail sheet (품명 · 사양 · 수량 · 단가 · 금액 · 비고, optionally
//    with a leading NO column and/or a 단위 column after 수량). It is recognised by its amounts: in at least half of
//    the lines that carry quantity, price and amount, quantity x price gives the amount. Lines become new rows.
//  - 'screen': the columns of the grid from the focused field on (name, spec, qty, unit, price, remark).
// Prices in the paste are in the quote's detail unit (천원 or 원); the rows returned carry won.

import { parseDecimal, parseMoney, milliToText, mulDivRound } from './num.js';
import { newItemRow, newMdRow, newNoteRow } from './model.js';
import { UNIT_DEFAULTS } from './labels.js';

/** The grid fields a screen-layout paste can start at, in column order. */
export const PASTE_FIELDS = Object.freeze(['name', 'spec', 'qty', 'unit', 'price', 'remark']);

const TSV_HEADER = ['NO', '품명', '사양', '수량', '단위', '단가', '금액', '비고'];
const SHOWN_MAX = 20;
const DETAIL_UNITS = [1000, 1];

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
// Control characters and characters that cannot be seen; tab, line breaks and other white space are handled apart.
const INVISIBLE = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const TSV_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
const FORMULA_START = /^\s*[=+\-@\uff1d\uff0b\uff0d\uff20]/;
const CURRENCY = /[\u20a9\uffe6\\]/g;

// "2인 5일", "2명 5일", "2인 x 5일", "2인*5.0일" (after full-width characters were made ASCII).
const MD_SPEC = /^(\d+)\s*(?:인|명)\s*(?:[xX\u00d7*]\s*)?(\d+(?:\.\d+)?)\s*일$/;
const UNIT_SPEC = /^(\d+(?:\.\d+)?)?\s*(\S.*)$/;
const QTY_WITH_UNIT = /^(.*?\d)\s*([^\d\s.,].*)$/;
const NO_CELL = /^(?:\(?\d+[.)]?|no\.?|번호|순번)$/i;
const SUBTOTAL_LINE = /^\d+\.\s*소\s*계/;
const TOTAL_LINE = /^총\s*소\s*계/;
const GRAND_TOTAL_LINE = /^grand\s*total/i;

// ---------------------------------------------------------------------------------------------------------------------
// small helpers

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Full-width forms, the ideographic space and odd minus signs -> plain ASCII. */
function toAscii(text) {
  return text
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .replace(/[\u2212\u2012\u2013\u2014\ufe63]/g, '-');
}

/** What a pasted cell holds as text: strings as they are, numbers and booleans written out, everything else ''. */
function cellText(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return String(value);
  return '';
}

/** A pasted cell as one clean line: NFC, no control or invisible characters, white space collapsed, trimmed. */
function cleanCell(value) {
  return cellText(value)
    .replace(LONE_SURROGATE, '')
    .normalize('NFC')
    .replace(INVISIBLE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const compact = (text) => text.replace(/\s+/g, '').toLowerCase();

/** The usable unit list: the given list (strings that are not blank), or the built-in units when none is given. */
function unitList(units) {
  if (!Array.isArray(units)) return [...UNIT_DEFAULTS];
  return units.filter((unit) => typeof unit === 'string' && unit.trim() !== '').map((unit) => unit.trim());
}

const unitKey = (text) => toAscii(text.normalize('NFC')).trim().toLowerCase();

/** The list's spelling of a unit compared without regard to case or full-width forms, or null. */
function findUnit(text, list) {
  const key = unitKey(text);
  if (key === '') return null;
  return list.find((unit) => unitKey(unit) === key) ?? null;
}

/** The M/D rate of the settings when it is usable: a whole-won price of 0 or more. */
function usableRate(mdRate) {
  if (!isRecord(mdRate) || !Number.isSafeInteger(mdRate.price) || mdRate.price < 0) return null;
  return { name: typeof mdRate.name === 'string' ? mdRate.name.trim() : '', price: mdRate.price };
}

/**
 * A quantity, possibly written with its unit ("4EA", "10M/D", "3 set").
 * @returns {{ok: true, milli: number, unit: string|null} | {ok: false, reason: string}}
 */
function readQty(text, list) {
  const plain = parseDecimal(text, 3);
  if (plain.ok) return { ok: true, milli: plain.milli, unit: null };
  if (plain.reason !== 'nan') return plain;
  const m = QTY_WITH_UNIT.exec(toAscii(text).trim());
  if (!m) return plain;
  const unit = findUnit(m[2], [...list, 'M/D']);
  if (unit === null) return plain;
  const number = parseDecimal(m[1], 3);
  return number.ok ? { ok: true, milli: number.milli, unit } : number;
}

/**
 * A price pasted in the detail unit -> whole won.
 * @returns {{ok: true, won: number} | {ok: false, reason: string}}
 */
function readPrice(text, detailUnit) {
  const cleaned = toAscii(text).replace(CURRENCY, '').replace(/원\s*$/, '').trim();
  if (detailUnit === 1) {
    const won = parseMoney(cleaned);
    return won.ok ? { ok: true, won: won.value } : { ok: false, reason: won.reason };
  }
  const milli = parseDecimal(cleaned, 3);
  return milli.ok ? { ok: true, won: milli.milli } : { ok: false, reason: milli.reason };
}

/** A pasted number as exact milli-units (BigInt) for the amount check, or null. */
function bigMilli(text) {
  const s = toAscii(text).replace(CURRENCY, '').replace(/원\s*$/, '').replace(/[\s,]/g, '');
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[2] === '' && !m[3])) return null;
  const frac = (m[3] || '').replace(/0+$/, '');
  if (frac.length > 3 || m[2].length > 18) return null;
  const value = BigInt(m[2] || '0') * 1000n + BigInt((frac + '000').slice(0, 3));
  return m[1] === '-' ? -value : value;
}

/** a / den rounded half away from zero (BigInt, den > 0). */
function divRound(a, den) {
  const neg = a < 0n;
  const abs = neg ? -a : a;
  const q = (abs * 2n + den) / (den * 2n);
  return neg ? -q : q;
}

function shown(text) {
  const chars = [...text];
  return chars.length > SHOWN_MAX ? `${chars.slice(0, SHOWN_MAX).join('')}…` : text;
}

/** '3행: 수량 "abc"를 읽지 못했습니다' with the reason when it helps. */
function readWarning(line, field, text, reason) {
  let why = '';
  if (reason === 'decimals') why = field === 'price' ? ' (원 미만 금액은 넣을 수 없습니다)' : ' (소수 셋째 자리까지 넣을 수 있습니다)';
  else if (reason === 'range') why = ' (값이 너무 큽니다)';
  return `${line}행: ${field === 'price' ? '단가' : '수량'} "${shown(text)}"를 읽지 못했습니다${why}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// parseClipboardTable

/** A quoted cell starting at s[start] === '"', or null when the quote does not wrap a whole cell. */
function readQuoted(s, start) {
  let text = '';
  let j = start + 1;
  while (j < s.length) {
    const ch = s[j];
    if (ch === '"') {
      if (s[j + 1] === '"') {
        text += '"';
        j += 2;
        continue;
      }
      const next = s[j + 1];
      if (next === undefined || next === '\t' || next === '\n' || next === '\r') {
        return { text: text.replace(/\r\n?/g, '\n'), end: j + 1 };
      }
      return null;
    }
    text += ch;
    j += 1;
  }
  return null;
}

/**
 * Clipboard text as Excel writes it (rows ended by CRLF, LF or CR; cells split by tabs; a cell wrapped in double
 * quotes may hold tabs and line breaks, and "" inside it is one quote) -> rows of cell texts. The empty line after
 * the last line break is dropped; a byte-order mark at the start is ignored. Not a string -> [].
 * @param {string} text
 * @returns {string[][]}
 */
export function parseClipboardTable(text) {
  if (typeof text !== 'string') return [];
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (s === '') return [];
  const rows = [];
  let row = [];
  let i = 0;
  for (;;) {
    let cell;
    if (s[i] === '"') {
      const quoted = readQuoted(s, i);
      if (quoted) {
        cell = quoted.text;
        i = quoted.end;
      }
    }
    if (cell === undefined) {
      let j = i;
      while (j < s.length && s[j] !== '\t' && s[j] !== '\n' && s[j] !== '\r') j += 1;
      cell = s.slice(i, j);
      i = j;
    }
    row.push(cell);
    if (i >= s.length) {
      rows.push(row);
      break;
    }
    if (s[i] === '\t') {
      i += 1;
      continue;
    }
    i += s[i] === '\r' && s[i + 1] === '\n' ? 2 : 1;
    rows.push(row);
    row = [];
    if (i >= s.length) break;
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------------
// splitSpecUnit

/**
 * What a 사양 text of a hand-made detail sheet really says:
 *  - "2인 5일" (also "2명 5일", "2인 x 5일", full-width digits) is labour when people x days equals the quantity;
 *  - a unit of the list, alone or after a number equal to the quantity ("1식", "EA", "3 set"), is the unit
 *    (compared without regard to case; the list's spelling is returned);
 *  - anything else stays a 사양.
 * units: the unit list; not a list -> the built-in units. Never throws.
 * @param {string} spec
 * @param {number|null} qtyMilli
 * @param {string[]} [units]
 * @returns {{kind: 'md', people: number, daysMilli: number} | {kind: 'unit', unit: string, spec: ''} | {kind: 'none'}}
 */
export function splitSpecUnit(spec, qtyMilli, units) {
  const none = { kind: 'none' };
  if (typeof spec !== 'string') return none;
  const text = toAscii(spec.replace(LONE_SURROGATE, '').normalize('NFC')).replace(/\s+/g, ' ').trim();
  if (text === '') return none;
  const qtyKnown = typeof qtyMilli === 'number' && Number.isSafeInteger(qtyMilli);
  const md = MD_SPEC.exec(text);
  if (md) {
    const people = Number(md[1]);
    const days = parseDecimal(md[2], 3);
    if (!qtyKnown || !Number.isSafeInteger(people) || people <= 0 || !days.ok || days.milli <= 0) return none;
    const product = people * days.milli;
    return Number.isSafeInteger(product) && product === qtyMilli ? { kind: 'md', people, daysMilli: days.milli } : none;
  }
  const m = UNIT_SPEC.exec(text);
  if (!m) return none;
  const unit = findUnit(m[2], unitList(units));
  if (unit === null) return none;
  if (m[1] !== undefined) {
    const lead = parseDecimal(m[1], 3);
    if (!qtyKnown || !lead.ok || lead.milli !== qtyMilli) return none;
  }
  return { kind: 'unit', unit, spec: '' };
}

// ---------------------------------------------------------------------------------------------------------------------
// rowsFromPaste

/** Cleaned lines with their 1-based line number; blank lines are left out (but keep counting). */
function cleanLines(matrix) {
  const lines = [];
  matrix.forEach((raw, index) => {
    const cells = (Array.isArray(raw) ? raw : [raw]).map(cleanCell);
    if (cells.some((cell) => cell !== '')) lines.push({ no: index + 1, cells });
  });
  return lines;
}

/** Column positions of one way the standard layout can be written. */
function columnsOf(offset, unitCol) {
  const u = unitCol ? 1 : 0;
  return {
    name: offset, spec: offset + 1, qty: offset + 2, unit: unitCol ? offset + 3 : -1,
    price: offset + 3 + u, amount: offset + 4 + u, remark: offset + 5 + u,
  };
}

/** Whether the first column holds only line numbers (1, (1), 2), 3.) or a NO heading, and at least one of them. */
function hasNoColumn(lines) {
  let seen = false;
  for (const { cells } of lines) {
    const first = cells[0] ?? '';
    if (first === '') continue;
    if (!NO_CELL.test(first)) return false;
    seen = true;
  }
  return seen;
}

/**
 * How the amounts of the lines fit quantity x price in one column arrangement.
 * @returns {{numeric: number, misfits: Set<number>}}  misfits: line numbers whose amount does not fit
 */
function amountFit(lines, cols, list) {
  let numeric = 0;
  const misfits = new Set();
  for (const { no, cells } of lines) {
    const qty = readQty(cells[cols.qty] ?? '', list);
    const price = bigMilli(cells[cols.price] ?? '');
    const amount = bigMilli(cells[cols.amount] ?? '');
    if (!qty.ok || price === null || amount === null) continue;
    numeric += 1;
    const product = BigInt(qty.milli) * price;           // milli x milli
    const exact = product === amount * 1000n;
    const rounded = amount % 1000n === 0n && divRound(product, 1_000_000n) * 1000n === amount;
    if (!exact && !rounded) misfits.add(no);
  }
  return { numeric, misfits };
}

/** The standard-layout arrangement the block is written in, or null (screen layout). */
function standardColumns(lines, list) {
  const width = Math.max(0, ...lines.map((line) => line.cells.length));
  const noColumn = hasNoColumn(lines);
  for (const [offset, unitCol] of [[0, false], [1, false], [0, true], [1, true]]) {
    if (offset === 1 && !noColumn) continue;
    const cols = columnsOf(offset, unitCol);
    if (width < cols.amount + 1) continue;
    // A unit column holds words; a number there means the columns are read one place off.
    if (unitCol && lines.some(({ cells }) => parseDecimal(cells[cols.unit] ?? '', 3).ok)) continue;
    const fit = amountFit(lines, cols, list);
    if (fit.numeric > 0 && (fit.numeric - fit.misfits.size) * 2 >= fit.numeric) return { cols, misfits: fit.misfits };
  }
  return null;
}

function isHeading(name, qtyText) {
  const n = compact(name);
  return n === '품명' || n === 'description' || compact(qtyText).startsWith('수량');
}

function isTotalLine(name) {
  return SUBTOTAL_LINE.test(name) || TOTAL_LINE.test(name) || GRAND_TOTAL_LINE.test(name);
}

function standardRows(lines, { cols, misfits }, ctx) {
  const rows = [];
  const fields = [];
  const warnings = [];
  for (const { no, cells } of lines) {
    const cell = (index) => (index >= 0 ? cells[index] ?? '' : '');
    const name = cell(cols.name);
    const spec = cell(cols.spec);
    const qtyText = cell(cols.qty);
    const unitText = cell(cols.unit);
    const priceText = cell(cols.price);
    const amountText = cell(cols.amount);
    const remark = cell(cols.remark);
    if (isHeading(name, qtyText) || isTotalLine(name)) continue;
    const rest = [spec, qtyText, unitText, priceText, amountText, remark];
    if (name !== '' && rest.every((text) => text === '')) {
      rows.push(newNoteRow(name));
      fields.push(['text']);
      continue;
    }
    if (name === '' && rest.every((text) => text === '')) continue;

    const qty = qtyText === '' ? null : readQty(qtyText, ctx.list);
    if (qty && !qty.ok) warnings.push(readWarning(no, 'qty', qtyText, qty.reason));
    const price = priceText === '' ? null : readPrice(priceText, ctx.detailUnit);
    if (price && !price.ok) warnings.push(readWarning(no, 'price', priceText, price.reason));
    if (misfits.has(no)) warnings.push(`${no}행: 금액이 수량 × 단가와 다릅니다 (붙여넣은 금액 ${amountText})`);
    const qtyMilli = qty && qty.ok ? qty.milli : null;
    const priceWon = price && price.ok ? price.won : null;

    const split = splitSpecUnit(spec, qtyMilli, ctx.list);
    if (split.kind === 'md') {
      const rate = ctx.rate;
      const matched = rate !== null && (priceText === '' || priceWon === rate.price);
      rows.push(newMdRow({
        init: {
          name, people: split.people, daysMilli: split.daysMilli,
          price: priceText === '' && rate !== null ? rate.price : priceWon,
          mdRateName: matched ? rate.name : '', remark, basis: matched ? 'confirmed' : 'estimated',
        },
      }));
      fields.push(['name', 'people', 'daysMilli', ...(price && price.ok ? ['price'] : []), 'remark']);
      continue;
    }

    const explicit = unitText !== '' ? findUnit(unitText, ctx.list) ?? unitText : qty && qty.ok ? qty.unit : null;
    let unit;
    let specOut = spec;
    if (split.kind === 'unit' && (explicit === null || explicit === split.unit)) {
      unit = split.unit;
      specOut = '';
    } else if (explicit !== null) {
      unit = explicit;
    } else {
      unit = qtyMilli === 1000 ? '식' : '';
    }
    rows.push(newItemRow({ name, spec: specOut, qtyMilli, unit, price: priceWon, remark }));
    fields.push(['name', 'spec', ...(qty && !qty.ok ? [] : ['qtyMilli']), 'unit',
      ...(price && !price.ok ? [] : ['price']), 'remark']);
  }
  return { rows, fields, warnings };
}

function screenRows(lines, startField, ctx) {
  const rows = [];
  const fields = [];
  const warnings = [];
  const start = PASTE_FIELDS.indexOf(startField);
  let extraReported = false;
  for (const { no, cells } of lines) {
    const row = newItemRow();
    const set = [];
    const touch = (field) => {
      if (!set.includes(field)) set.push(field);
    };
    let unitFromQty = null;
    let extra = false;
    cells.forEach((text, k) => {
      const field = PASTE_FIELDS[start + k];
      if (field === undefined) {
        if (text !== '') extra = true;
        return;
      }
      if (field === 'name' || field === 'spec' || field === 'remark') {
        row[field] = text;
        touch(field);
      } else if (field === 'unit') {
        if (text === '' && unitFromQty !== null) return;
        row.unit = text === '' ? '' : findUnit(text, ctx.list) ?? text;
        touch('unit');
      } else if (field === 'qty') {
        if (text === '') {
          row.qtyMilli = null;
          touch('qtyMilli');
          return;
        }
        const qty = readQty(text, ctx.list);
        if (!qty.ok) {
          warnings.push(readWarning(no, 'qty', text, qty.reason));
          return;
        }
        row.qtyMilli = qty.milli;
        touch('qtyMilli');
        if (qty.unit !== null) {
          unitFromQty = qty.unit;
          row.unit = qty.unit;
          touch('unit');
        }
      } else if (field === 'price') {
        if (text === '') {
          row.price = null;
          touch('price');
          return;
        }
        const price = readPrice(text, ctx.detailUnit);
        if (!price.ok) {
          warnings.push(readWarning(no, 'price', text, price.reason));
          return;
        }
        row.price = price.won;
        touch('price');
      }
    });
    if (extra && !extraReported) {
      warnings.push(`${no}행: 비고 뒤의 칸은 넣지 않았습니다`);
      extraReported = true;
    }
    if (set.length === 0) continue;
    rows.push(row);
    fields.push(set);
  }
  return { rows, fields, warnings };
}

/**
 * Pasted cells -> new rows for the items grid.
 * Layout 'standard' (only when pasting at 품명): a block from a hand-made detail sheet, recognised by its amounts
 * (see the file comment); text-only lines become note rows, heading, subtotal and total lines are skipped, 사양
 * goes through splitSpecUnit (labour lines become M/D rows; the settings' M/D rate is used when the price is empty
 * or equal to it). Layout 'screen': the cells fill name, spec, qty, unit, price, remark from startField on; an empty
 * cell clears its field, an unreadable number leaves its field out (with a warning).
 * fields[i] lists the row fields the paste gave row i (the grid writes only those into an existing row).
 * Prices in the paste are in options.detailUnit (1000 = 천원, 1 = 원); the rows carry won.
 * @param {Array<Array<*>>} matrix   rows of cells (parseClipboardTable)
 * @param {'name'|'spec'|'qty'|'unit'|'price'|'remark'} startField
 * @param {{units?: string[], mdRate?: {name: string, price: number}|null, detailUnit: 1000|1}} options
 * @returns {{rows: Array<object>, layout: 'screen'|'standard', warnings: string[], fields: string[][]}}
 */
export function rowsFromPaste(matrix, startField, options) {
  if (!PASTE_FIELDS.includes(startField)) throw new TypeError('rowsFromPaste: unknown start field');
  if (!isRecord(options) || !DETAIL_UNITS.includes(options.detailUnit)) {
    throw new TypeError('rowsFromPaste: options.detailUnit must be 1000 or 1');
  }
  const empty = { rows: [], layout: 'screen', warnings: [], fields: [] };
  if (!Array.isArray(matrix)) return empty;
  const lines = cleanLines(matrix);
  if (lines.length === 0) return empty;
  const ctx = { list: unitList(options.units), rate: usableRate(options.mdRate), detailUnit: options.detailUnit };
  const standard = startField === 'name' ? standardColumns(lines, ctx.list) : null;
  if (standard) return { ...standardRows(lines, standard, ctx), layout: 'standard' };
  return { ...screenRows(lines, startField, ctx), layout: 'screen' };
}

// ---------------------------------------------------------------------------------------------------------------------
// tableToTsv

/** A text cell: control characters removed, an apostrophe before formula-like text, quoted when needed. */
function textCell(value) {
  let text = typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
  text = text.replace(LONE_SURROGATE, '').replace(/\r\n?/g, '\n').replace(TSV_CONTROL, '');
  if (FORMULA_START.test(text)) text = `'${text}`;
  if (/[\t\n"]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

const qtyCell = (milli) => (Number.isSafeInteger(milli) ? milliToText(milli, { group: false }) : '');
const intCell = (value) => (Number.isSafeInteger(value) ? String(value) : '');

function priceCell(won, detailUnit) {
  if (!Number.isSafeInteger(won)) return '';
  return detailUnit === 1000 ? milliToText(won, { group: false }) : String(won);
}

/**
 * The items table as tab-separated text (rows joined by CRLF, no line break at the end): header
 * NO · 품명 · 사양 · 수량 · 단위 · 단가 · 금액 · 비고, then per group its line, its rows (notes as text lines) and its
 * 소계 line. Numbers are written without thousands separators, prices in the detail unit of the totals; text that a
 * spreadsheet would read as a formula gets a leading apostrophe. Rows are matched to their totals by id.
 * @param {object} quote
 * @param {object} totals  computeTotals(quote)
 * @returns {string}
 */
export function tableToTsv(quote, totals) {
  if (!isRecord(quote)) throw new TypeError('tableToTsv: a quote is required');
  if (!isRecord(totals) || !DETAIL_UNITS.includes(totals.detailUnit) || !Array.isArray(totals.groups)) {
    throw new TypeError('tableToTsv: totals of the quote are required');
  }
  const detailUnit = totals.detailUnit;
  const lines = [TSV_HEADER.join('\t')];
  const groups = Array.isArray(quote.groups) ? quote.groups : [];
  groups.forEach((group, index) => {
    if (!isRecord(group)) return;
    const tg = totals.groups.find((g) => isRecord(g) && g.id === group.id) ?? null;
    const no = tg && Number.isSafeInteger(tg.no) ? tg.no : index + 1;
    lines.push([String(no), textCell(`${no}. ${typeof group.name === 'string' ? group.name : ''}`), '', '', '', '', '', '']
      .join('\t'));
    const totalRows = tg && Array.isArray(tg.rows) ? tg.rows : [];
    for (const row of Array.isArray(group.rows) ? group.rows : []) {
      if (!isRecord(row)) continue;
      if (row.kind === 'note') {
        lines.push(['', textCell(row.text), '', '', '', '', '', ''].join('\t'));
        continue;
      }
      const tr = totalRows.find((r) => isRecord(r) && r.id === row.id);
      if (!tr) {
        lines.push(['', textCell(row.name), '', '', '', '', '', textCell(row.remark)].join('\t'));
        continue;
      }
      lines.push([
        intCell(tr.no), textCell(row.name), textCell(tr.specText), qtyCell(tr.qtyMilli), textCell(tr.unit),
        priceCell(tr.priceWon, detailUnit), intCell(tr.amountUnits), textCell(row.remark),
      ].join('\t'));
    }
    if (tg) {
      const hasQty = Number.isSafeInteger(tg.qtySumMilli) && typeof tg.qtyUnit === 'string';
      lines.push([
        '', textCell(`${no}. 소계`), '', hasQty ? qtyCell(tg.qtySumMilli) : '', hasQty ? textCell(tg.qtyUnit) : '', '',
        intCell(tg.subtotalUnits), '',
      ].join('\t'));
    }
  });
  return lines.join('\r\n');
}

// mulDivRound is part of the shared toolbox; the amount check above needs BigInt values that may exceed it.
void mulDivRound;
