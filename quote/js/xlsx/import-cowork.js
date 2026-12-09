// Quotations made by the Cowork quotation skill. Their cover lists groups (a numbered row with a name; a group of
// one line is that line) whose lines may take their unit price from a "1SET" block of the detail sheet
// (=내역서!E<row of TOTAL>). A block lists the cost elements of one SET (자재비, 가공비 ...; elements not used stay
// as empty rows) and ends with a SUB TOTAL row and a TOTAL row.
//
// This module turns those lines into the groups of a work file so that the amounts stay those of the file: a line
// priced from a block becomes a note row (what the line was) and one row per cost element (quantity = the SETs of
// the line, unit price = the element's amount in one SET); any other line becomes one row. It works on values
// already read from the cells; import-quote.js reads the workbook.
import { newGroup, newItemRow, newMdRow, newNoteRow } from '../core/model.js';
import { splitSpecUnit } from '../core/paste.js';
import { formatInt, milliToText } from '../core/num.js';

const SUBTOTAL_KEY = 'SUBTOTAL';
const TOTAL_KEY = 'TOTAL';
const LUMP_UNIT = '식';
const LUMP_QTY_MILLI = 1000;
const MD_UNIT = 'M/D';
const SET_UNIT = 'SET';
const SCHEDULE_SHEET = '상세내역';

const MSG = Object.freeze({
  loose: (row) => `갑지 ${row}행이 그룹 머리글 없이 시작해 이름 없는 그룹으로 넣었습니다`,
  emptyGroup: (row) => `갑지 ${row}행은 금액이 없어 들여오지 않았습니다`,
  badLink: (row) => `갑지 ${row}행 단가가 내역서 블록의 TOTAL을 가리키지 않아 한 줄로 들여왔습니다`,
  qtyRounded: (row) => `갑지 ${row}행 수량을 소수 셋째 자리로 반올림했습니다`,
  priceRounded: (row) => `갑지 ${row}행 단가의 원 단위 아래를 반올림했습니다`,
  dropped: (row) => `내역서 ${row}행은 금액이 없어 들여오지 않았습니다`,
  amountRounded: (row) => `내역서 ${row}행 금액의 원 단위 아래를 반올림했습니다`,
  blockSum: (name) => `내역서 ${name}의 항목 합계가 TOTAL과 다릅니다`,
  unused: (name) => `내역서 ${name}을 쓰는 갑지 줄이 없어 들여오지 않았습니다`,
  outside: (row) => `내역서 ${row}행은 블록 밖에 있어 들여오지 않았습니다`,
  schedule: `${SCHEDULE_SHEET} 시트(일정·인원)는 가져오지 않았습니다`,
});

/** Text as labels are compared: NFC, no whitespace, upper case. */
const key = (text) => String(text).normalize('NFC').replace(/\s+/g, '').toUpperCase();

/** Whole number that a work file can hold, or null (the rule of import-quote.js). */
function whole(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const r = Math.round(n);
  return Number.isSafeInteger(r) ? (r === 0 ? 0 : r) : null;
}

/** Whether rounding x to a whole number changed more than the noise of a floating-point product. */
function roundedAway(x) {
  return Math.abs(x - Math.round(x)) > Math.max(1e-6, Math.abs(x) * 1e-12);
}

/** A number as a short text: 4 -> '4', 0.5 -> '0.5'. */
const numText = (n) => String(Number.isInteger(n) ? n : Number(n.toPrecision(12)));

/**
 * @typedef {object} DetailLine  a row of the detail table that is not empty
 * @property {number} row  0-based row of the sheet
 * @property {number|null} no  the number of the NO column
 * @property {string} name
 * @property {string} spec
 * @property {number|null} qty
 * @property {number|null} price
 * @property {number|null} amount
 * @property {string} remark
 */

/**
 * @typedef {object} Block  one 1SET block of the detail sheet
 * @property {number} no  the number of its header row (else its position)
 * @property {string} label  what its header row says it is (desc, else title)
 * @property {DetailLine[]} rows  its cost elements
 * @property {number|null} totalAmount  the amount of one SET its TOTAL row gives
 * @property {boolean} used
 */

/**
 * @typedef {object} CoverLine  an item line of the cover table (readCover of import-quote.js)
 * @property {number} row  0-based
 * @property {number|null} no
 * @property {string} name
 * @property {string} spec
 * @property {string} remark
 * @property {string} unit
 * @property {number|null} qty
 * @property {number|null} price
 * @property {string|null} priceFormula  the formula of the unit price cell, without '='
 * @property {boolean} priceShared  the unit price cell takes a shared formula this reader cannot see
 * @property {number|null} amount
 * @property {boolean} failed  the amount cell holds something whose value is unknown
 */

/**
 * Whether a cover line is the row of the direct cost the skill puts under its lines: nothing but an amount.
 * @param {CoverLine|undefined} line
 * @returns {boolean}
 */
export function isDirectLine(line) {
  return Boolean(line) && line.no === null && line.name === '' && line.spec === '' && line.unit === ''
    && line.qty === null && line.price === null && (line.amount !== null || line.failed);
}

/**
 * The 1SET blocks of a detail sheet: a row named SUB TOTAL followed by a row named TOTAL closes a block; its rows
 * are those since the block before, the first one being its header when it has no number to sum.
 * @param {DetailLine[]} lines  the rows of the detail table below its header, in sheet order
 * @returns {{byRow: Map<number, Block>, list: Block[], outside: DetailLine[]}|null}  byRow: by the rows of SUB
 *   TOTAL and TOTAL; outside: rows after the last block. null when the sheet has no block (then the workbook is not
 *   a quotation of the Cowork skill).
 */
export function coworkBlocks(lines) {
  const list = [];
  const byRow = new Map();
  let start = 0;
  for (let i = 0; i + 1 < lines.length; i += 1) {
    if (key(lines[i].name) !== SUBTOTAL_KEY || key(lines[i + 1].name) !== TOTAL_KEY) continue;
    const segment = lines.slice(start, i);
    const head = segment[0];
    const isHead = head !== undefined && head.qty === null && head.price === null && head.amount === null;
    const total = lines[i + 1];
    const block = {
      no: isHead && head.no !== null && Number.isSafeInteger(head.no) ? head.no : list.length + 1,
      label: isHead ? head.spec || head.name : '',
      rows: isHead ? segment.slice(1) : segment,
      totalAmount: total.price ?? total.amount,
      used: false,
    };
    list.push(block);
    byRow.set(lines[i].row, block);
    byRow.set(total.row, block);
    start = i + 2;
    i += 1;
  }
  return list.length === 0 ? null : { byRow, list, outside: lines.slice(start) };
}

/**
 * The detail row a unit price formula takes its value from: its 0-based row when it is a plain reference to a cell
 * of the detail sheet; null when it refers to another sheet in any other way; undefined when it refers to no other
 * sheet (a price worked out on the cover).
 */
function linkedRow(formula, detailSheet) {
  const f = formula.trim().replace(/^[=+\s]+/, '');
  if (!f.includes('!')) return undefined;
  const m = /^(?:'((?:[^']|'')+)'|([^'!()]+))!\$?[A-Za-z]{1,3}\$?(\d+)$/.exec(f);
  if (!m) return null;
  const sheet = m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2];
  return key(sheet) === key(detailSheet) ? Number(m[3]) - 1 : null;
}

/**
 * The groups of a work file from the item lines of the cover and the blocks of the detail sheet.
 * @param {CoverLine[]} items  top to bottom
 * @param {NonNullable<ReturnType<typeof coworkBlocks>>} found
 * @param {{detailSheet: string, sheetNames: string[], units: string[], settings: object|null, source: object,
 *   issues: string[]}} ctx  source: the source of every row; issues: Korean sentences are added to it
 * @returns {{groups: object[], fileWons: (number|null)[], fileDirect: number|null, directRaw: number|null}}
 *   fileWons: what the file gives for each group; fileDirect: the direct cost of the file in won (directRaw before
 *   rounding to whole won)
 */
export function coworkGroups(items, found, ctx) {
  const { issues } = ctx;
  const grounds = () => ({ basis: 'estimated', source: { ...ctx.source }, recheck: true, cost: null, ref: null });
  const mdRateName = (price) => {
    const rates = Array.isArray(ctx.settings?.mdRates) ? ctx.settings.mdRates : [];
    const rate = rates.find((entry) => entry !== null && typeof entry === 'object' && entry.price === price);
    return rate && typeof rate.name === 'string' ? rate.name : '';
  };

  // the row of the direct cost: the last line that has nothing but its amount
  const direct = isDirectLine(items[items.length - 1]) ? items[items.length - 1] : null;
  const lines = direct ? items.slice(0, -1) : items;

  // groups: a row with nothing to sum is a group header; a numbered line opens a group of its own; the other
  // lines belong to the open group
  const parts = [];
  let open = null;
  for (const line of lines) {
    const nothing = line.name === '' && line.spec === '' && line.unit === '' && line.remark === '' && line.qty === null
      && line.price === null && !line.failed && (line.amount === null || line.amount === 0);
    if (nothing) continue;            // a numbered row of the form that holds nothing
    if (line.amount === null && !line.failed && line.qty === null && line.price === null) {
      open = { row: line.row, name: line.name, spec: line.spec, remark: line.remark, lines: [], ofLine: false };
      parts.push(open);
    } else if (line.no !== null) {
      open = { row: line.row, name: line.name, spec: line.spec, remark: line.remark, lines: [line], ofLine: true };
      parts.push(open);
    } else {
      if (!open) {
        issues.push(MSG.loose(line.row + 1));
        open = { row: line.row, name: '', spec: '', remark: '', lines: [], ofLine: false };
        parts.push(open);
      }
      open.lines.push(line);
    }
  }

  const blockName = (block) => `${block.no}번 블록${block.label ? `(${block.label})` : ''}`;
  const blockOf = (line) => {
    if (line.priceFormula === null) {
      if (line.priceShared) issues.push(MSG.badLink(line.row + 1));
      return null;
    }
    const target = linkedRow(line.priceFormula, ctx.detailSheet);
    if (target === undefined) return null;
    const block = target === null ? null : found.byRow.get(target) ?? null;
    if (!block) issues.push(MSG.badLink(line.row + 1));
    return block;
  };
  const qtyOf = (line) => {
    if (line.qty === null) return null;
    if (roundedAway(line.qty * 1000)) issues.push(MSG.qtyRounded(line.row + 1));
    return whole(line.qty * 1000);
  };
  const priceOf = (line) => {
    let price = line.price;
    if (price === null && line.amount !== null && line.qty) price = line.amount / line.qty;
    if (price === null) return null;
    const won = whole(price);
    if (won !== null && roundedAway(price)) issues.push(MSG.priceRounded(line.row + 1));
    return won;
  };

  /** A note row saying what the line was, then a row for every cost element of its block. */
  const blockRows = (line, block, remark) => {
    block.used = true;
    const unit = line.unit !== '' ? line.unit : SET_UNIT;
    const qtyMilli = qtyOf(line);
    const rows = [];
    let setWon = 0;
    for (const element of block.rows) {
      let amount = element.amount;
      if (amount === null && element.qty !== null && element.price !== null) amount = element.qty * element.price;
      const won = whole(amount);
      if (won === null || won === 0) {
        const written = element.qty !== null || element.price !== null || element.spec !== '' || element.remark !== '';
        if (written) issues.push(MSG.dropped(element.row + 1));
        continue;
      }
      if (roundedAway(amount)) issues.push(MSG.amountRounded(element.row + 1));
      let { spec } = element;
      if (element.qty !== null && element.qty !== 1) {
        const each = element.price !== null ? ` × ${formatInt(element.price)}` : '';
        spec = `${spec}${spec !== '' ? ' ' : ''}(1${unit}당 ${numText(element.qty)}${each})`;
      }
      rows.push(newItemRow({
        name: element.name, spec, qtyMilli, unit, price: won, remark: element.remark, ...grounds(),
      }));
      setWon += won;
    }
    const total = whole(block.totalAmount);
    if (total !== null && total !== setWon) issues.push(MSG.blockSum(blockName(block)));
    const what = [line.name, line.spec].filter((text) => text !== '').join(' / ') || block.label;
    const count = qtyMilli === null ? '' : `${milliToText(qtyMilli)}${unit}`;
    const text = [what, '—', count, `(1${unit} ${formatInt(setWon)}원)`].filter((part) => part !== '').join(' ');
    return [newNoteRow(remark !== '' ? `${text} · ${remark}` : text), ...rows];
  };

  /** One row for a line priced on the cover: an M/D row when its spec says 'n인 m일', else an item row. */
  const lineRow = (line, name, spec, remark) => {
    const qtyMilli = qtyOf(line);
    const price = priceOf(line);
    if (key(line.unit) === MD_UNIT) {
      const split = splitSpecUnit(spec, qtyMilli, ctx.units);
      if (split.kind === 'md') {
        const { people, daysMilli } = split;
        return newMdRow({ init: { name, people, daysMilli, price, mdRateName: mdRateName(price), remark, ...grounds() } });
      }
    }
    return newItemRow({ name, spec, qtyMilli, unit: line.unit, price, remark, ...grounds() });
  };

  const groups = [];
  const fileWons = [];
  for (const part of parts) {
    if (part.lines.length === 0) {
      if (part.name !== '') issues.push(MSG.emptyGroup(part.row + 1));
      continue;
    }
    const group = newGroup(part.name);
    group.spec = part.spec;
    group.remark = part.remark;
    if (part.ofLine && part.lines.length === 1) {
      const [line] = part.lines;
      const block = blockOf(line);
      if (block) {
        group.rows = blockRows(line, block, '');
      } else if (line.unit === LUMP_UNIT && line.qty === 1) {
        group.lump = true;
        const price = priceOf(line);
        group.rows = [newItemRow({
          name: line.name, spec: '', qtyMilli: LUMP_QTY_MILLI, unit: LUMP_UNIT, price, remark: '', ...grounds(),
        })];
      } else {
        group.rows = [lineRow(line, line.name, line.spec, '')];
      }
    } else {
      for (const line of part.lines) {
        const block = blockOf(line);
        if (block) group.rows.push(...blockRows(line, block, line.remark));
        else if (line.name !== '') group.rows.push(lineRow(line, line.name, line.spec, line.remark));
        else group.rows.push(lineRow(line, line.spec, '', line.remark));
      }
    }
    groups.push(group);
    const failed = part.lines.some((line) => line.failed);
    fileWons.push(failed ? null : whole(part.lines.reduce((sum, line) => sum + (line.amount ?? 0), 0)));
  }

  for (const block of found.list) if (!block.used) issues.push(MSG.unused(blockName(block)));
  for (const line of found.outside) issues.push(MSG.outside(line.row + 1));
  if (ctx.sheetNames.some((name) => key(name) === key(SCHEDULE_SHEET))) issues.push(MSG.schedule);

  let directRaw = null;
  if (direct) {
    directRaw = direct.failed ? null : direct.amount;
  } else if (!lines.some((line) => line.failed)) {
    directRaw = lines.reduce((sum, line) => sum + (line.amount ?? 0), 0);
  }
  return { groups, fileWons, fileDirect: whole(directRaw), directRaw };
}
