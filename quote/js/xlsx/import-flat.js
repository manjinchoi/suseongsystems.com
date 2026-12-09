// The other layout the Cowork quotation skill writes: a cover sheet (견적서) whose lines take their amounts from a
// flat detail sheet in 천원. The detail sheet lists sections (a row 'A. 기구 설계' or 'Ⅰ. 기본 설계' that carries
// the section's subtotal), numbered work lines with a 단위 column, then the direct cost, the mark-ups with their
// rates in the labels ('관 리 비 (직접비 × 3%)', rounded to whole 천원 in the file), the sum and the proposal
// (제안가, the sum rounded with ROUND(x,-2)). Rows that sum several sections ('설계비 소계 (Ⅰ ~ Ⅱ)') and the split of
// the proposal ('제안가 구분 ① ...') are left out: they repeat amounts the sections already give.
//
// This module finds that structure in the rows import-quote.js read and turns it into the groups of a work file:
// one group per section, one row per work line. It works on values already read from the cells.
import { newGroup, newItemRow, newMdRow, normaliseText } from '../core/model.js';
import { splitSpecUnit } from '../core/paste.js';

const LUMP_UNIT = '식';
const LUMP_QTY_MILLI = 1000;
const MD_UNIT = 'M/D';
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
});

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
    const rate = () => {
      const m = RATE.exec(label);
      return m ? Number(m[1]) : null;
    };
    if (named && SAFETY.test(key)) marks.safety ??= { line, rate: rate() };
    else if (named && MGMT.test(key)) marks.mgmt ??= { line, rate: rate() };
    else if (named && PROFIT.test(key)) marks.profit ??= { line, rate: rate() };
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

  const oneEach = coverLines.length === sections.length && sections.every((section, i) => {
    const { amount } = coverLines[i];
    return amount !== null && section.line.amount !== null && Math.abs(amount - section.line.amount) < EPSILON;
  });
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

  for (const line of found.before) addUnparsed(line, hasNumber(line) ? 'discard' : 'note', -1, 0);
  const groups = sections.map((section, index) => {
    const cover = oneEach ? coverLines[index] : null;
    const coverName = cover ? withoutMarker(oneLine(cover.name)) : '';
    const group = newGroup(coverName !== '' ? coverName : section.name);
    group.spec = cover ? oneLine(cover.spec) : '';
    group.remark = cover ? coverRemark(cover.remark) : '';
    let loose = 0;
    for (const line of section.lines) {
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
