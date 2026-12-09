// The other layout the Cowork quotation skill writes: a cover sheet (견적서) whose lines take their amounts from a
// flat detail sheet in 천원. The detail sheet lists sections (a row 'A. 기구 설계' or 'Ⅰ. 기본 설계' that carries
// the section's subtotal), numbered work lines with a 단위 column, then the direct cost, the mark-ups with their
// rates in the labels ('관 리 비 (직접비 × 3%)', rounded to whole 천원 in the file), the sum and the proposal
// (제안가, the sum rounded with ROUND(x,-2)). Rows that sum several sections ('설계비 소계 (Ⅰ ~ Ⅱ)') and the split of
// the proposal ('제안가 구분 ① ...') are left out: they repeat amounts the sections already give.
//
// This module finds that structure in the rows import-quote.js read and turns it into the groups of a work file:
// one group per section, one row per work line. It works on values already read from the cells.
import { newGroup, newItemRow, newMdRow, newNoteRow, normaliseText } from '../core/model.js';
import { splitSpecUnit } from '../core/paste.js';
import { formatInt, milliToText } from '../core/num.js';

const LUMP_UNIT = '식';
const LUMP_QTY_MILLI = 1000;
const MD_UNIT = 'M/D';
const SET_UNIT = 'SET';
const EPSILON = 0.0005;         // below half a won when the file counts in 천원

// 'A. 기구 설계', 'Ⅱ. 제작도', 'IV. 출장', '3. 운송' (the marker, then a name; '1.5' is no marker)
const SECTION = /^([Ⅰ-Ⅻ]|[IVX]{1,4}|[A-Z]|\d{1,2})\s*\.(?!\d)\s*(\S.*)$/su;
// labels as they are compared (no whitespace): the row of the direct cost and the rows below it
const DIRECT = /^직접(?:공사)?비(?:소계|합계|계)?(?![가-힣])/;
const SAFETY = /^(?:산업안전보건|안전)관리비(?![가-힣])/;
const MGMT = /^(?:일반)?관리비(?![가-힣])/;
const PROFIT = /^(?:기업)?이윤(?![가-힣])/;
const SPLIT = /^제안가구분/;
const PROPOSAL = /^제안(?:가|금액)(?![가-힣])/;
const SUM = /^합계(?![가-힣])/;
const SUBTOTAL_WORD = '소계';
const RATE = /(\d+(?:\.\d+)?)\s*%/;
const DETAIL_MARK = /^내역서/;  // the first line of a cover remark that points at the detail sheet ('내역서 A')

const MSG = Object.freeze({
  coverSummary: (lines, sections) => `갑지 ${lines}줄이 내역서 구분 ${sections}개와 맞지 않아 그룹은 내역서 구분을 따랐습니다`,
  qtyRounded: (row) => `내역서 ${row}행 수량을 소수 셋째 자리로 반올림했습니다`,
  priceRounded: (row) => `내역서 ${row}행 단가의 원 단위 아래를 반올림했습니다`,
  wonUnit: (row) => `내역서 ${row}행 금액이 천원 단위로 떨어지지 않아 내역을 원 단위로 들여왔습니다`,
  sectionSum: (row, label) => `내역서 ${row}행 ${label} 소계가 그 아래 줄 금액의 합과 다릅니다`,
  setSum: (row) => `내역서 ${row}행 단가가 아래 1 SET 세부 금액의 합과 달라 한 줄로 들여오고 세부는 따로 두었습니다`,
});

/** A number as a short text: 4 -> '4', 0.5 -> '0.5'. */
const numText = (n) => String(Number.isInteger(n) ? n : Number(n.toPrecision(12)));

/** Text as labels are compared: NFC without any whitespace. */
const squash = (text) => String(text).normalize('NFC').replace(/\s+/g, '');

/** A cover text on one line: a line break and the indent around it become one space ('A. 기구\n    설계'). */
const oneLine = (text) => text.replace(/[^\S\n]*\n\s*/g, ' ').trim();

/** The name of a cover line without a section marker in front of it ('A. 기구 설계' -> '기구 설계'). */
function withoutMarker(name) {
  const m = SECTION.exec(name);
  return m ? m[2].trim() : name;
}

/** A cover remark without the line that points at the detail sheet ('내역서 A\n(설계 5.0 M/D)' -> '(설계 5.0 M/D)'). */
function coverRemark(remark) {
  const [first, ...rest] = remark.split('\n');
  return oneLine(DETAIL_MARK.test(first.trim()) ? rest.join('\n') : remark);
}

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

/**
 * @typedef {object} FlatLine  a row of the detail table that is not empty (flatLines of import-quote.js)
 * @property {number} row  0-based row of the sheet
 * @property {string} noText  the text of the NO column
 * @property {number|null} no  the number of the NO column
 * @property {string} name
 * @property {string} spec
 * @property {number|null} qty
 * @property {string} unit  the text of the 단위 column
 * @property {number|null} price
 * @property {number|null} amount
 * @property {string|null} amountFormula  the formula of the amount cell, without '='
 * @property {boolean} amountFailed  the amount cell holds something whose value is unknown
 * @property {string} remark
 * @property {string} text  the texts of the row as an unparsed line shows them
 */

/**
 * @typedef {object} FlatSection
 * @property {FlatLine} line  its own row (the amount is the section's subtotal)
 * @property {string} marker  'A', 'Ⅰ', '1' ...
 * @property {string} name
 * @property {FlatLine[]} lines  the rows below it, up to the next section or the direct cost
 */

/**
 * @typedef {object} FlatSheet
 * @property {FlatLine[]} before  rows above the first section
 * @property {FlatSection[]} sections
 * @property {FlatLine} direct  the row of the direct cost
 * @property {{line: FlatLine, rate: number|null}|null} safety  rate: the percentage its label gives
 * @property {{line: FlatLine, rate: number|null}|null} mgmt
 * @property {{line: FlatLine, rate: number|null}|null} profit
 * @property {FlatLine|null} sum  the row of 합계
 * @property {FlatLine|null} proposal  the row of 제안가
 * @property {FlatLine[]} after  the other rows below the direct cost (foot notes)
 */

/** The label of a row: a text in the NO column (often merged over the table), else its name. */
const labelOf = (line) => (line.no === null && line.noText !== '' ? line.noText : line.name);

/**
 * The structure of a flat detail sheet: sections and their work lines, the direct cost and the rows below it.
 * @param {FlatLine[]} lines  the rows of the detail table below its header, in sheet order
 * @returns {FlatSheet|null}  null unless there is at least one section and the row of the direct cost below it
 *   (then the workbook does not have this layout)
 */
export function flatSections(lines) {
  const before = [];
  const sections = [];
  const after = [];
  const marks = { safety: null, mgmt: null, profit: null };
  let sum = null;
  let proposal = null;
  let direct = null;
  let current = null;
  for (const line of lines) {
    const label = labelOf(line).trim();
    const key = squash(label);
    // a row that names an amount: no quantity and no unit price, an amount (or one that could not be worked out)
    const named = line.qty === null && line.price === null && (line.amount !== null || line.amountFailed);
    if (direct === null) {
      const section = named && !key.includes(SUBTOTAL_WORD) ? SECTION.exec(label) : null;
      if (section) {
        current = { line, marker: section[1], name: oneLine(section[2]), lines: [] };
        sections.push(current);
      } else if (named && DIRECT.test(key)) {
        if (sections.length === 0) return null;
        direct = line;
      } else if (named && key.includes(SUBTOTAL_WORD)) {
        // a subtotal of several sections
      } else if (current) {
        current.lines.push(line);
      } else {
        before.push(line);
      }
      continue;
    }
    // a mark-up row: its rate in the label ('관리비 (직접비 × 3%)'), else in the 단가 column (the 2026-12 form
    // writes '관리비 (직접비 × 요율)' and the rate as a number in that column)
    const markup = line.qty === null && (line.amount !== null || line.amountFailed);
    const rate = () => {
      const m = RATE.exec(label);
      if (m) return Number(m[1]);
      return line.price !== null && Number.isFinite(line.price) && line.price >= 0 ? line.price : null;
    };
    if (markup && SAFETY.test(key)) marks.safety ??= { line, rate: rate() };
    else if (markup && MGMT.test(key)) marks.mgmt ??= { line, rate: rate() };
    else if (markup && PROFIT.test(key)) marks.profit ??= { line, rate: rate() };
    else if (named && SPLIT.test(key)) continue;
    else if (named && PROPOSAL.test(key)) proposal ??= line;
    else if (named && SUM.test(key)) sum ??= line;
    else after.push(line);
  }
  if (direct === null) return null;
  return { before, sections, direct, ...marks, sum, proposal, after };
}

/**
 * The groups of a work file from a flat detail sheet: one group per section, named, specified and remarked by its
 * cover line when the cover has one line for each section (as many lines, each the amount of its section), else by
 * the section alone. Cover texts come on one line, a name without the section marker it repeats and a remark
 * without the line that points at the detail sheet. The quantities and unit prices are those of the file; when an
 * amount is not whole 천원 the detail is brought in counted in won, so that every amount stays the file's.
 * @param {FlatSheet} found
 * @param {{row: number, name: string, spec: string, remark: string, amount: number|null}[]} coverLines  the item
 *   lines of the cover, top to bottom (amounts in the unit of the file)
 * @param {{unit: number, units: string[], settings: object|null, source: object, issues: string[],
 *   detailSheet: string}} ctx  unit: won per unit of the file (1000 for 천원); source: the source of every row;
 *   issues: Korean sentences are added to it
 * @returns {{groups: object[], fileWons: (number|null)[], unparsed: object[], fileDirect: number|null,
 *   detailUnit: 1|1000}}  fileWons: each section's subtotal in won; unparsed: rows that are no work line, as
 *   importQuote returns them
 */
export function flatGroups(found, coverLines, ctx) {
  const { unit, issues } = ctx;
  const { sections } = found;
  const grounds = () => ({ basis: 'estimated', source: { ...ctx.source }, recheck: true, cost: null, ref: null });
  const mdRateName = (price) => {
    const rates = Array.isArray(ctx.settings?.mdRates) ? ctx.settings.mdRates : [];
    const rate = rates.find((entry) => entry !== null && typeof entry === 'object' && entry.price === price);
    return rate && typeof rate.name === 'string' ? rate.name : '';
  };

  const matches = (list) => list.length === sections.length && sections.every((section, i) => {
    const { amount } = list[i];
    return amount !== null && section.line.amount !== null && Math.abs(amount - section.line.amount) < EPSILON;
  });
  // the 2026-12 form lists each section (a marker 'A' and its amount) with its item lines below it: the section
  // lines alone are then one for each section
  const marked = coverLines.filter((line) => {
    const no = String(line.noText ?? '').trim();
    return no !== '' && !/^\d+(?:\.\d+)?$/.test(no);
  });
  let cover = coverLines;
  if (!matches(cover) && marked.length > 0 && marked.length < coverLines.length && matches(marked)) cover = marked;
  const oneEach = matches(cover);
  if (!oneEach && coverLines.length > 0) issues.push(MSG.coverSummary(coverLines.length, sections.length));

  const unparsed = [];
  const hasNumber = (line) => line.qty !== null || line.price !== null || line.amount !== null;
  const addUnparsed = (line, suggested, groupIndex, afterRows) => {
    if (line.text === '') return;       // values that could not be read: the cause is reported already
    unparsed.push({ sheet: ctx.detailSheet, row: line.row + 1, text: line.text, suggested, groupIndex, afterRows });
  };

  let oddRow = null;                    // the first row whose amount is not whole 천원
  /** A work line as a row: an M/D row when its spec says 'n인 m일', else an item row; null for other rows. */
  const rowOf = (line) => {
    if (line.name === '' || line.qty === null || line.price === null) return null;
    const qtyMilli = whole(line.qty * 1000);
    const price = whole(line.price * unit);
    if (qtyMilli === null || price === null) return null;
    if (roundedAway(line.qty * 1000)) issues.push(MSG.qtyRounded(line.row + 1));
    if (roundedAway(line.price * unit)) issues.push(MSG.priceRounded(line.row + 1));
    const product = qtyMilli * price;
    if (oddRow === null && (!Number.isSafeInteger(product) || product % 1000000 !== 0)) oddRow = line.row + 1;
    const rowUnit = line.unit.trim();
    const { name, remark } = line;
    if (rowUnit === '' || rowUnit.toUpperCase() === MD_UNIT) {
      const split = splitSpecUnit(line.spec, qtyMilli, ctx.units);
      if (split.kind === 'md') {
        const { people, daysMilli } = split;
        return newMdRow({
          init: { name, people, daysMilli, price, mdRateName: mdRateName(price), remark, ...grounds() },
        });
      }
      if (rowUnit === '' && split.kind === 'unit') {
        return newItemRow({ name, spec: '', qtyMilli, unit: split.unit, price, remark, ...grounds() });
      }
    }
    return newItemRow({
      name, spec: line.spec, qtyMilli, unit: rowUnit !== '' ? rowUnit : LUMP_UNIT, price, remark, ...grounds(),
    });
  };

  /** A row below a unit line that is part of one SET of it: no number, no amount, a quantity and a unit price. */
  const isElement = (line) => line.no === null && line.noText.trim() === '' && line.amount === null
    && !line.amountFailed && line.name !== '' && line.qty !== null && line.price !== null;

  /**
   * A note row saying what the unit line was, then one row per element: quantity = the SETs of the line, unit
   * price = the element's amount in one SET (as the 1SET blocks of import-cowork.js come in). null when a number
   * cannot be held, and the unit line comes in as one row instead.
   */
  const unitRows = (line, elements) => {
    const qtyMilli = whole(line.qty * 1000);
    if (qtyMilli === null) return null;
    if (roundedAway(line.qty * 1000)) issues.push(MSG.qtyRounded(line.row + 1));
    const setUnit = line.unit.trim() !== '' ? line.unit.trim() : SET_UNIT;
    const rows = [];
    let setWon = 0;
    for (const element of elements) {
      const raw = element.qty * element.price * unit;
      const price = whole(raw);
      if (price === null) return null;
      if (roundedAway(raw)) issues.push(MSG.priceRounded(element.row + 1));
      const product = qtyMilli * price;
      if (oddRow === null && (!Number.isSafeInteger(product) || product % 1000000 !== 0)) oddRow = element.row + 1;
      let { spec } = element;
      if (element.qty !== 1) {
        const each = `${numText(element.qty)}${element.unit.trim()} × ${formatInt(whole(element.price * unit) ?? 0)}`;
        spec = `${spec}${spec !== '' ? ' ' : ''}(1${setUnit}당 ${each})`;
      }
      rows.push(newItemRow({
        name: element.name, spec, qtyMilli, unit: setUnit, price, remark: element.remark, ...grounds(),
      }));
      setWon += price;
    }
    const what = [line.name, line.spec].filter((text) => text !== '').join(' / ');
    const text = `${what} — ${milliToText(qtyMilli)}${setUnit} (1${setUnit} ${formatInt(setWon)}원)`;
    return [newNoteRow(line.remark !== '' ? `${text} · ${line.remark}` : text), ...rows];
  };

  for (const line of found.before) addUnparsed(line, hasNumber(line) ? 'discard' : 'note', -1, 0);
  const groups = sections.map((section, index) => {
    const coverLine = oneEach ? cover[index] : null;
    const coverName = coverLine ? withoutMarker(oneLine(coverLine.name)) : '';
    const group = newGroup(coverName !== '' ? coverName : section.name);
    group.spec = coverLine ? oneLine(coverLine.spec) : '';
    group.remark = coverLine ? coverRemark(coverLine.remark) : '';
    let loose = 0;
    const lines = section.lines;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      // a unit line and the rows of what one SET of it is made of (the 2026-12 form): only the unit line has an
      // amount; the rows below it have no number of their own and no amount, their 세부 금액 is outside the table
      const elements = [];
      if (line.no !== null && line.qty !== null && line.price !== null) {
        for (let j = i + 1; j < lines.length && isElement(lines[j]); j += 1) elements.push(lines[j]);
      }
      if (elements.length > 0) {
        i += elements.length;
        const setSum = elements.reduce((sum, element) => sum + element.qty * element.price, 0);
        const expanded = Math.abs(setSum - line.price) < EPSILON ? unitRows(line, elements) : null;
        if (expanded) {
          group.rows.push(...expanded);
          continue;
        }
        issues.push(MSG.setSum(line.row + 1));
        const row = rowOf(line);
        if (row) group.rows.push(row);
        else loose += 1;
        for (const element of elements) {
          addUnparsed(element, 'note', index, group.rows.length);
          loose += 1;
        }
        continue;
      }
      const row = rowOf(line);
      if (row) {
        group.rows.push(row);
      } else {
        addUnparsed(line, hasNumber(line) ? 'discard' : 'note', index, group.rows.length);
        loose += 1;
      }
    }
    // the subtotal of the section against the amounts of its rows (a SUBTOTAL whose range misses a row)
    const amounts = section.lines.filter((line) => line.amount !== null).map((line) => line.amount);
    const known = !section.line.amountFailed && section.line.amount !== null
      && section.lines.every((line) => !line.amountFailed);
    if (known && Math.abs(amounts.reduce((sum, amount) => sum + amount, 0) - section.line.amount) >= EPSILON) {
      issues.push(MSG.sectionSum(section.line.row + 1, `${section.marker}. ${section.name}`));
    }
    const only = group.rows.length === 1 ? group.rows[0] : null;
    group.lump = Boolean(only) && only.kind === 'item' && loose === 0 && only.qtyMilli === LUMP_QTY_MILLI
      && only.unit === LUMP_UNIT && normaliseText(only.name) === normaliseText(group.name);
    return group;
  });
  const last = groups.length - 1;
  for (const line of found.after) addUnparsed(line, 'discard', last, groups[last].rows.length);

  let detailUnit = unit === 1 ? 1 : 1000;
  if (detailUnit === 1000 && oddRow !== null) {
    detailUnit = 1;
    issues.push(MSG.wonUnit(oddRow));
  }
  const won = (line) => (line.amountFailed || line.amount === null ? null : whole(line.amount * unit));
  return {
    groups,
    fileWons: sections.map((section) => won(section.line)),
    unparsed,
    fileDirect: won(found.direct),
    detailUnit,
  };
}
