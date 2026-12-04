// Builds the quotation workbook of a quote in the company's standard form (sheet/form.js): the cover sheet
// 견적갑 and the detail sheet 내역서, cell by cell. Every formula carries the value it evaluates to, taken from the
// quote's totals (core/calc.js), so the workbook shows the right figures before a spreadsheet program recalculates
// it and verifyWorkbook() finds no difference.
//
// Where a product or a quotient that can carry decimals is rounded, every spreadsheet program has to give the whole
// number this program gives. Excel rounds the decimal value it shows (15 significant digits), LibreOffice the binary
// value it holds, and a binary product can lie just below an exact half (2.3 x 2,690,000,005 = 6,187,000,011.5 is
// 6187000011.499999 in binary). So the formulas are built so that no program has to round a value that misses an
// exact half by noise:
// - row amount, detail sheet in 원: ROUND(E*ROUND(D*1000,0)/1000,0). ROUND(D*1000,0) is the quantity in thousandths,
//   E times it a whole number that a double holds exactly (below 2^53, i.e. for every row under 9 x 10^12 won), and
//   the single division keeps an exact half k + 0.5 exact, so every program rounds it up alike.
// - row amount, detail sheet in 천원: ROUND(ROUND(E*D,6),0), and 관리비 / 기업이윤: ROUND(ROUND(x,5),0). The inner step
//   removes the binary noise of the floating-point result without changing its decimal value (6 and 5 are the most
//   decimals the exact result can have), as long as that noise stays below the last kept decimal: for the row amount
//   in 천원 up to about 10^9 천원 (10^12 won).
// From 10^12 won a row amount with decimals can have more than 15 significant digits, and Excel may then round it to
// the other whole number (see formula-eval.js).
//
// The workbook holds only what is printed: no cost, basis, source, checks or other internal data, and no cell
// outside the print areas.
import {
  newWorkbook, newSheet, setRow, put, putFormula, merge, styleRange, edge, addImage, cellRef, rangeRef, sheetRef,
} from './spec.js';
import { COVER, DETAIL, LABEL } from './form.js';
import { decimalsOfMilli, formatInt, pctToMilli, toDateSerial } from '../core/num.js';
import { fitOneLine, lineCount, rowHeightFor } from '../core/textfit.js';
import { resolveNotes } from '../core/calc.js';

const DOC_TITLE = '견적서';

// columns of the cover (A is the empty margin column) and of the detail sheet
const CV = Object.freeze({ B: 1, C: 2, D: 3, E: 4, F: 5, G: 6, H: 7, I: 8 });
const DT = Object.freeze({ A: 0, B: 1, C: 2, D: 3, E: 4, F: 5, G: 6 });

const INT = Object.freeze({ k: 'int' });
const ACCT = Object.freeze({ k: 'acct' });
const PAREN = Object.freeze({ k: 'paren' });
const DATE = Object.freeze({ k: 'date' });

const ROUNDING = Object.freeze({ round: 'ROUND', floor: 'ROUNDDOWN', ceil: 'ROUNDUP' });

/**
 * @typedef {object} CoverLayout  0-based rows of the cover sheet
 * @property {number} first  first item row (15 = row 16)
 * @property {number} areaRows  item rows: one per group, at least 11
 * @property {number|null} rSafety  안전관리비, right after the item area; null when the quote has none
 * @property {number} rM  관리비
 * @property {number} rP  기업이윤
 * @property {number} rAdj  first of the two box rows (the manual adjustment goes here)
 * @property {number} rS  소계
 * @property {number} rT  合計金額
 * @property {number} notes0  first note row
 * @property {number} noteRows  one per note, at least 5
 * @property {number|null} rev0  first revision row; null without revision lines
 * @property {number} last  last row of the form (end of the print area)
 */

/**
 * @typedef {object} DetailLayout  0-based rows of the detail sheet
 * @property {{header: number, rows: number[], subtotal: number}[]} groups  one per group of the totals
 * @property {number} total  총 소계
 * @property {{safety: number|null, mgmt: number, profit: number, adjust: number|null, sum: number}|null} tail  the
 *   rows after 총 소계 when the quote asks for them; safety only when the quote has 안전관리비, adjust only when the
 *   total differs from the calculated sum
 * @property {number} grand  GRAND TOTAL
 * @property {number} last  last row (end of the print area)
 */

/**
 * @typedef {object} Picture
 * @property {Uint8Array} bytes
 * @property {string} mime  e.g. 'image/png'
 * @property {number} w  width in pixels
 * @property {number} h  height in pixels
 */

/**
 * @typedef {object} BuildOptions
 * @property {{name: string, ceo: string, address: string, tel: string, fax: string}} company  printed in the
 *   company block of the cover (the name goes only into the workbook properties)
 * @property {Picture|null} [logo]  drawn at F5, 280 px wide
 * @property {Picture|null} [seal]  drawn at I6 when given; the builder does not look at the quote's status
 * @property {boolean} [draft]  prints the draft mark (cover 초 안, detail title (초안))
 * @property {string} [now]  ISO date-time of the workbook properties
 * @property {string[]} [revisionLines]  lines of the revision block of the cover, oldest first
 */

/** A stored value as text: '' for null and undefined. */
function text(value) {
  return value === null || value === undefined ? '' : String(value);
}

/** Makes row r at least h points high. */
function raise(sheet, r, h) {
  if (h > (sheet.rows[r]?.h ?? 0)) setRow(sheet, r, h);
}

/**
 * How a text that should stay on one line is shown: the largest size from fit.size down to fit.min (0.5 pt steps)
 * at which it fits into fit.avail px; when even fit.min is too large, it wraps at fit.min. A text is never cut.
 * @returns {{size: number, wrap: boolean, lines: number}}
 */
function fitLine(value, fit, bold = false) {
  const one = fitOneLine(value, fit.size, fit.avail, { minPt: fit.min, bold });
  if (one.fits) return { size: one.sizePt, wrap: false, lines: 1 };
  return { size: one.sizePt, wrap: true, lines: lineCount(value, one.sizePt, fit.avail, bold) };
}

/** Style keys of a fitted text. */
function fitStyle(fitted) {
  return fitted.wrap ? { size: fitted.size, wrap: true } : { size: fitted.size };
}

/** Points a row needs to show a fitted text in full. */
function heightOf(fitted) {
  return rowHeightFor(fitted.lines, fitted.size, 0);
}

/** Writes a fitted text into the merged range r, c1..c2 and raises the row when the text wraps. */
function fitted(sheet, r, c1, c2, value, fit, style) {
  const f = fitLine(value, fit, style.bold === true);
  put(sheet, r, c1, value, { ...style, ...fitStyle(f) });
  if (c2 > c1) merge(sheet, r, c1, r, c2);
  raise(sheet, r, heightOf(f));
}

/** A mark-up rate as the calculation uses it (three decimals); null when it is not usable (the totals count 0). */
function rateOf(rate) {
  if (!Number.isFinite(rate)) return null;
  const milli = pctToMilli(rate);
  return Number.isSafeInteger(milli) ? milli / 1000 : null;
}

/** Format of an amount in whole won shown in detail units: whole numbers, else the decimals it needs. */
function unitsFormat(won, unit) {
  const d = unit === 1 ? 0 : decimalsOfMilli(won);
  return d === 0 ? INT : { k: 'num', d };
}

/** Format of a quantity: the number with its unit, or a plain number when there is no unit. */
function qtyFormat(unit, d) {
  const u = text(unit).trim();
  if (u !== '') return { k: 'unit', unit: u, d };
  return d === 0 ? INT : { k: 'num', d };
}

/**
 * The amount formula of a detail row from its price cell E and quantity cell D (unit = won per detail unit).
 * A whole quantity times a price is exact; otherwise the formula rounds (see the head of this file).
 */
function amountFormula(E, D, needsRound, unit) {
  if (!needsRound) return `${E}*${D}`;
  if (unit === 1) return `ROUND(${E}*ROUND(${D}*1000,0)/1000,0)`;
  return `ROUND(ROUND(${E}*${D},6),0)`;
}

/** Height of a note row of the cover: 18 pt per line. */
function noteHeight(note) {
  return COVER.height.line * lineCount(note, COVER.fit.note.size, COVER.fit.note.avail, true);
}

function checkPicture(picture, name) {
  const ok = picture && picture.bytes instanceof Uint8Array && picture.bytes.length > 0
    && typeof picture.mime === 'string' && picture.mime !== ''
    && Number.isFinite(picture.w) && picture.w > 0 && Number.isFinite(picture.h) && picture.h > 0;
  if (!ok) throw new TypeError(`${name}: a picture needs bytes, a media type and its size in pixels`);
  return picture;
}

/**
 * The quantity sum of a group's subtotal row: only when the priced rows share one (non-empty) unit and every row
 * that shows a quantity is priced, so that SUM over the quantity column adds like with like.
 * @returns {{unit: string, milli: number, d: number}|null}
 */
function groupQuantity(group) {
  const unit = typeof group.qtyUnit === 'string' ? group.qtyUnit.trim() : '';
  if (unit === '' || !Number.isFinite(group.qtySumMilli)) return null;
  const shown = group.rows.filter((row) => row.kind !== 'note' && row.qtyMilli !== null);
  if (shown.length === 0 || shown.some((row) => row.amountUnits === null)) return null;
  return { unit, milli: group.qtySumMilli, d: Math.max(...shown.map((row) => decimalsOfMilli(row.qtyMilli))) };
}

// ---------------------------------------------------------------------------------------------------------------
// Layouts
// ---------------------------------------------------------------------------------------------------------------

/**
 * Rows of the cover sheet. With up to 11 groups, up to 5 notes and no revision lines the addresses are those of
 * the reference form (items H16:H26, 관리비 H27, 기업이윤 H28, 소계 H31, 合計金額 H32, notes from D33). 안전관리비
 * takes the row after the item area and moves every later row down by one.
 * @param {number} nGroups
 * @param {number[]} noteHeights  row height of every note (one row per note)
 * @param {number} [nRevLines=0]
 * @param {boolean} [safety=false]  whether the quote has a 안전관리비 line
 * @returns {CoverLayout}
 */
export function coverLayout(nGroups, noteHeights, nRevLines = 0, safety = false) {
  const first = COVER.first;
  const areaRows = Math.max(Math.trunc(nGroups) || 0, COVER.minAreaRows);
  const rSafety = safety ? first + areaRows : null;
  const rM = first + areaRows + (safety ? 1 : 0);
  const rP = rM + 1;
  const rAdj = rP + 1;
  const rS = rP + 3;
  const rT = rS + 1;
  const notes0 = rT + 1;
  const noteRows = Math.max(Array.isArray(noteHeights) ? noteHeights.length : 0, COVER.minNoteRows);
  const revRows = Math.max(Math.trunc(nRevLines) || 0, 0);
  const rev0 = revRows > 0 ? notes0 + noteRows : null;
  const last = rev0 === null ? notes0 + noteRows - 1 : rev0 + revRows - 1;
  return { first, areaRows, rSafety, rM, rP, rAdj, rS, rT, notes0, noteRows, rev0, last };
}

/**
 * Rows of the detail sheet: title and header (rows 1 and 2), then for every group a header row, one row per row
 * of the group and a subtotal row, then 총 소계, the optional tail rows and GRAND TOTAL.
 * @param {import('../core/calc.js').Totals} totals
 * @param {boolean} tailRows  whether the rows (안전관리비 /) 관리비 / 기업이윤 / 조정 / 합계 follow 총 소계
 * @param {boolean} [safety=false]  whether the quote has a 안전관리비 line
 * @returns {DetailLayout}
 */
export function detailLayout(totals, tailRows, safety = false) {
  let r = 2;
  const groups = (totals?.groups ?? []).map((group) => {
    const header = r;
    r += 1;
    const rows = (group.rows ?? []).map(() => {
      r += 1;
      return r - 1;
    });
    const subtotal = r;
    r += 1;
    return { header, rows, subtotal };
  });
  const total = r;
  r += 1;
  let tail = null;
  if (tailRows) {
    let safetyRow = null;
    if (safety) {
      safetyRow = r;
      r += 1;
    }
    const mgmt = r;
    const profit = r + 1;
    r += 2;
    let adjust = null;
    if (totals.adjustWon !== 0) {
      adjust = r;
      r += 1;
    }
    tail = { safety: safetyRow, mgmt, profit, adjust, sum: r };
    r += 1;
  }
  return { groups, total, tail, grand: r, last: r };
}

// ---------------------------------------------------------------------------------------------------------------
// Cover 견적갑
// ---------------------------------------------------------------------------------------------------------------

/** The formula of 合計金額 from the 소계 cell: rounded as the quote asks, or the 소계 itself. */
function totalFormula(adjust, subtotalRef) {
  const fn = ROUNDING[adjust?.mode];
  const unit = adjust?.unit;
  // the adjust units of a quote are 1,000 / 10,000 / 100,000 / 1,000,000 (core/model.js)
  if (fn && Number.isSafeInteger(unit) && unit > 0 && /^10*$/.test(String(unit))) {
    return `${fn}(${subtotalRef},${-(String(unit).length - 1)})`;
  }
  return subtotalRef;
}

/** One row of the note or revision block: label in B:C, text in D:I, framed. */
function blockRow(sheet, r, label, value, style) {
  put(sheet, r, CV.B, label, { size: 11, bold: true, h: 'center' });
  merge(sheet, r, CV.B, r, CV.C);
  put(sheet, r, CV.D, value, style);
  merge(sheet, r, CV.D, r, CV.I);
  edge(sheet, r, CV.B, r, CV.I, 'outer', 'medium');
  edge(sheet, r, CV.C, r, CV.D, 'innerV', 'thin');
}

function coverHeader(s, quote, totals, opts, layout) {
  const L = LABEL.cover;
  const header = quote?.header ?? {};
  const company = opts.company ?? {};

  put(s, 1, CV.B, L.title, { size: 36, bold: true, h: 'center' });
  merge(s, 1, CV.B, 1, CV.I);
  if (opts.draft === true) {
    put(s, 2, CV.G, L.draft, { size: 14, bold: true, color: COVER.red, h: 'right' });
    merge(s, 2, CV.G, 2, CV.I);
  }
  put(s, 3, CV.B, L.era, { size: 11 });
  put(s, 3, CV.C, toDateSerial(text(header.date)), { size: 11, h: 'left', fmt: DATE });
  merge(s, 3, CV.C, 3, CV.D);

  fitted(s, 4, CV.B, CV.E, `${text(header.customer)}${L.customerTail}`, COVER.fit.customer,
    { underline: true, h: 'left' });
  fitted(s, 5, CV.B, CV.E, `${L.attention}${text(header.attention)}`, COVER.fit.attention, { h: 'left' });

  // the project wraps; more than two lines make it smaller, down to the minimum, then the row grows
  put(s, 6, CV.B, L.project, { size: 10, bold: true });
  const project = text(header.project);
  const pf = COVER.fit.project;
  let size = pf.size;
  let lines = lineCount(project, size, pf.avail, true);
  while (lines > pf.maxLines && size > pf.min) {
    size -= 0.5;
    lines = lineCount(project, size, pf.avail, true);
  }
  put(s, 6, CV.C, project, { size, bold: true, h: 'left', wrap: true });
  merge(s, 6, CV.C, 6, CV.F);
  raise(s, 6, rowHeightFor(lines, size, COVER.headRows[6]));

  const conditions = [
    [7, L.delivery, header.delivery], [8, L.place, header.place],
    [9, L.payment, header.payment], [10, L.validity, header.validity],
  ];
  for (const [r, label, value] of conditions) {
    fitted(s, r, CV.B, CV.F, `${label}${text(value)}`, COVER.fit.line, { h: 'left' });
  }

  put(s, 7, CV.H, L.ceo, { size: 16, h: 'center' });
  fitted(s, 7, CV.I, CV.I, text(company.ceo), COVER.fit.ceo, { h: 'center' });
  fitted(s, 8, CV.G, CV.I, text(company.address), COVER.fit.company, { h: 'right' });
  fitted(s, 9, CV.G, CV.I, `${L.tel}${text(company.tel)}`, COVER.fit.company, { h: 'right' });
  const fax = text(company.fax);
  fitted(s, 10, CV.G, CV.I, fax.trim() === '' ? '' : `${L.fax}${fax}`, COVER.fit.company, { h: 'right' });

  if (opts.logo) {
    const logo = checkPicture(opts.logo, 'logo');
    const { r, c, dx, dy, w } = COVER.logo;
    addImage(s, { key: 'logo', mime: logo.mime, bytes: logo.bytes, r, c, dx, dy, w, h: (w * logo.h) / logo.w });
  }
  if (opts.seal) {
    const seal = checkPicture(opts.seal, 'seal');
    const { r, c, dx, dy, box } = COVER.seal;
    const scale = Math.min(box / seal.w, box / seal.h);
    const w = seal.w * scale;
    const h = seal.h * scale;
    addImage(s, {
      key: 'seal', mime: seal.mime, bytes: seal.bytes, r, c, dx: dx + (box - w) / 2, dy: dy + (box - h) / 2, w, h,
    });
  }

  // the total in words of the header, and the same figure on the right
  const totalRef = cellRef(layout.rT, CV.H);
  putFormula(s, 11, CV.B, `"${L.sentenceHead}"&TEXT(${totalRef},"#,##0")&"${L.sentenceTail}"`,
    `${L.sentenceHead}${formatInt(totals.totalWon)}${L.sentenceTail}`, { size: 12, bold: true, h: 'left' });
  merge(s, 11, CV.B, 11, CV.G);
  putFormula(s, 11, CV.H, totalRef, totals.totalWon, { size: 11, bold: true, h: 'right', fmt: INT });
  merge(s, 11, CV.H, 11, CV.I);
  edge(s, 11, CV.B, 11, CV.I, 'b', 'double');
}

function coverTable(s, quote, totals, layout, detail) {
  const L = LABEL.cover;
  const pricing = quote?.pricing ?? {};
  const groups = quote?.groups ?? [];
  const { first, areaRows, rSafety, rM, rP, rAdj, rS, rT } = layout;
  const nGroups = totals.groups.length;

  // table header (rows 14 and 15)
  const head = { size: 11, h: 'center', fill: COVER.fill.head };
  styleRange(s, 13, CV.B, 14, CV.I, head);
  put(s, 13, CV.B, L.no, head);
  merge(s, 13, CV.B, 14, CV.B);
  const titles = [
    [CV.C, L.item, L.itemEn], [CV.D, L.spec, L.specEn], [CV.E, L.qty, L.qtyEn],
    [CV.G, L.price, L.priceEn], [CV.H, L.amount, L.amountEn], [CV.I, L.remark, L.remarkEn],
  ];
  for (const [c, upper, lower] of titles) {
    put(s, 13, c, upper, head);
    put(s, 14, c, lower, head);
  }
  merge(s, 13, CV.E, 13, CV.F);
  merge(s, 14, CV.E, 14, CV.F);

  // item area, mark-up rows and the two box rows: every cell exists, so that the frame lies on both sides
  for (let r = first; r <= rP + 2; r += 1) {
    setRow(s, r, COVER.height.item);
    styleRange(s, r, CV.B, r, CV.I, { size: 10 });
  }
  const link = (row) => `${sheetRef(DETAIL.sheet)}!${cellRef(row, DT.F)}${totals.detailUnit === 1 ? '' : '*1000'}`;
  totals.groups.forEach((group, i) => {
    const source = groups[i] ?? {};
    const r = first + i;
    const name = text(source.name);
    const spec = text(source.spec);
    const remark = text(source.remark);
    const nf = fitLine(name, COVER.fit.name);
    const sf = fitLine(spec, COVER.fit.spec);
    const rf = fitLine(remark, COVER.fit.remark);
    put(s, r, CV.B, group.no, { h: 'center' });
    put(s, r, CV.C, name, { ...fitStyle(nf), h: 'left' });
    put(s, r, CV.D, spec, { ...fitStyle(sf), h: 'center' });
    put(s, r, CV.E, L.lumpUnit, { h: 'center' });
    put(s, r, CV.F, 1, { h: 'center' });
    putFormula(s, r, CV.G, cellRef(r, CV.H), group.subtotalWon, { h: 'right', fmt: ACCT });
    putFormula(s, r, CV.H, link(detail.groups[i].subtotal), group.subtotalWon, { h: 'right', fmt: ACCT });
    put(s, r, CV.I, remark, { ...fitStyle(rf), h: 'center' });
    raise(s, r, Math.max(heightOf(nf), heightOf(sf), heightOf(rf)));
  });

  // (안전관리비,) 관리비 and 기업이윤 on the sum of the whole item area; no mark-up is taken on another one
  const base = rangeRef(first, CV.H, first + areaRows - 1, CV.H);
  const markups = [
    ...(rSafety === null ? [] : [[rSafety, L.safety, pricing.safetyRate, totals.safetyWon]]),
    [rM, L.mgmt, pricing.mgmtRate, totals.mgmtWon],
    [rP, L.profit, pricing.profitRate, totals.profitWon],
  ];
  markups.forEach(([r, label, rate, won], i) => {
    put(s, r, CV.B, nGroups + 1 + i, { h: 'center' });
    put(s, r, CV.C, label, { h: 'left' });
    put(s, r, CV.E, L.percent, { h: 'center' });
    put(s, r, CV.F, rateOf(rate), { h: 'center' });
    putFormula(s, r, CV.H, `ROUND(ROUND(SUM(${base})*${cellRef(r, CV.F)}/100,5),0)`, won, { h: 'right', fmt: ACCT });
  });

  // a total set by hand: the difference goes into the first box row
  const adjust = pricing.adjust ?? {};
  if (adjust.mode === 'manual' && totals.adjustWon !== 0) {
    const label = text(adjust.label) || L.adjust;
    const lf = fitLine(label, COVER.fit.name);
    put(s, rAdj, CV.C, label, { ...fitStyle(lf), h: 'left' });
    raise(s, rAdj, heightOf(lf));
    put(s, rAdj, CV.H, totals.adjustWon, { h: 'right', fmt: ACCT });
  }

  // 소계 and 合計金額
  const sums = [
    [rS, COVER.height.subtotal, L.subtotal, 12, COVER.fill.subtotal,
      `SUM(${rangeRef(first, CV.H, rS - 1, CV.H)})`, totals.subtotalWon],
    [rT, COVER.height.total, L.total, 11, COVER.fill.total,
      totalFormula(adjust, cellRef(rS, CV.H)), totals.totalWon],
  ];
  for (const [r, h, label, size, fill, formula, won] of sums) {
    setRow(s, r, h);
    styleRange(s, r, CV.B, r, CV.I, { fill });
    put(s, r, CV.B, label, { size, bold: true, h: 'center' });
    merge(s, r, CV.B, r, CV.G);
    putFormula(s, r, CV.H, formula, won, { size: 11, bold: true, h: 'right', fmt: ACCT });
  }

  // lines: header frame, item area, box rows, sum rows
  edge(s, 13, CV.B, 14, CV.I, 'innerV', 'thin');
  edge(s, 13, CV.B, 13, CV.I, 't', 'medium');
  edge(s, 13, CV.B, 14, CV.I, 'l', 'medium');
  edge(s, 13, CV.B, 14, CV.I, 'r', 'medium');
  edge(s, 14, CV.B, 14, CV.I, 'b', 'thin');
  edge(s, first, CV.B, rP, CV.I, 'innerV', 'thin');
  edge(s, rP + 1, CV.G, rP + 2, CV.I, 'innerV', 'thin');
  edge(s, first, CV.B, rP + 2, CV.I, 'l', 'medium');
  edge(s, first, CV.B, rP + 2, CV.I, 'r', 'medium');
  edge(s, rP, CV.B, rP, CV.I, 'b', 'medium');
  edge(s, rP + 2, CV.B, rP + 2, CV.I, 'b', 'medium');
  for (const r of [rS, rT]) {
    edge(s, r, CV.B, r, CV.I, 'outer', 'medium');
    edge(s, r, CV.G, r, CV.I, 'innerV', 'thin');
  }
}

function buildCover(quote, totals, opts, layout, detail, notes, revisions) {
  const s = newSheet(COVER.sheet, COVER.cols);
  COVER.headRows.forEach((h, r) => setRow(s, r, h));
  coverHeader(s, quote, totals, opts, layout);
  coverTable(s, quote, totals, layout, detail);

  const noteStyle = { size: COVER.fit.note.size, bold: true, color: COVER.red, h: 'left', wrap: true };
  for (let i = 0; i < layout.noteRows; i += 1) {
    const r = layout.notes0 + i;
    const note = notes[i] ?? '';
    setRow(s, r, noteHeight(note));
    blockRow(s, r, i === 0 ? LABEL.cover.notes : null, note, noteStyle);
  }
  if (layout.rev0 !== null) {
    const { size, avail } = COVER.fit.revision;
    revisions.forEach((line, i) => {
      const r = layout.rev0 + i;
      setRow(s, r, COVER.height.line * lineCount(line, size, avail));
      blockRow(s, r, i === 0 ? LABEL.cover.revisions : null, line, { size, h: 'left', wrap: true });
    });
  }

  s.print.area = { r1: 1, c1: CV.B, r2: layout.last, c2: CV.I };
  s.print.fitWidth = 1;
  s.print.fitHeight = 1;
  s.print.margins = { ...COVER.margins };
  s.print.hCenter = true;
  s.view.gridLines = false;
  s.view.freezeRows = 0;
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Detail 내역서
// ---------------------------------------------------------------------------------------------------------------

function buildDetail(quote, totals, opts, layout, cover) {
  const L = LABEL.detail;
  const s = newSheet(DETAIL.sheet, DETAIL.cols);
  const unit = totals.detailUnit === 1 ? 1 : 1000;
  const pricing = quote?.pricing ?? {};
  const groups = quote?.groups ?? [];
  const last = DT.G;
  const F = (r) => cellRef(r, DT.F);

  /** A table row: its height, size 10 on every cell, outer lines thin and inner lines hair. */
  const tableRow = (r, h) => {
    setRow(s, r, h);
    styleRange(s, r, DT.A, r, last, { size: 10 });
    edge(s, r, DT.A, r, last, 'innerV', 'hair');
    edge(s, r, DT.A, r, last, 'l', 'thin');
    edge(s, r, DT.A, r, last, 'r', 'thin');
  };
  const rule = (r, side, kind) => edge(s, r, DT.A, r, last, side, kind);

  setRow(s, 0, DETAIL.height.title);
  put(s, 0, DT.A, `${L.title}${opts.draft === true ? L.draftTail : ''}`,
    { size: 14, bold: true, underline: true, h: 'center' });
  merge(s, 0, DT.A, 0, last);

  tableRow(1, DETAIL.height.head);
  const heads = [
    L.no, L.name, L.spec, L.qty, unit === 1 ? L.priceWon : L.priceThousand,
    unit === 1 ? L.amountWon : L.amountThousand, L.remark,
  ];
  heads.forEach((label, c) => put(s, 1, c, label, { size: 11, bold: true, h: 'center', fill: DETAIL.fill.head }));
  rule(1, 't', 'thin');
  rule(1, 'b', 'thin');

  const sumStyle = { h: 'right', fmt: INT, fill: DETAIL.fill.sum };
  totals.groups.forEach((group, gi) => {
    const at = layout.groups[gi];
    const source = groups[gi] ?? {};

    tableRow(at.header, DETAIL.height.group);
    put(s, at.header, DT.A, group.no, { bold: true, h: 'center' });
    const title = `${group.no}. ${text(source.name)}`.trimEnd();
    const tf = fitLine(title, DETAIL.fit.group, true);
    put(s, at.header, DT.B, title, { ...fitStyle(tf), bold: true, h: 'left' });
    raise(s, at.header, heightOf(tf));
    rule(at.header, 't', 'thin');
    rule(at.header, 'b', 'hair');

    group.rows.forEach((line, ri) => {
      const r = at.rows[ri];
      const row = source.rows?.[ri] ?? {};
      tableRow(r, DETAIL.height.item);
      if (line.kind === 'note') {
        const value = text(row.text);
        const { size, avail } = DETAIL.fit.note;
        edge(s, r, DT.B, r, last, 'innerV', null); // one merged text cell from B to G
        put(s, r, DT.B, value, { h: 'left', wrap: true });
        merge(s, r, DT.B, r, last);
        raise(s, r, rowHeightFor(lineCount(value, size, avail), size, DETAIL.height.note));
      } else {
        const name = text(row.name);
        const spec = text(line.specText);
        const remark = text(row.remark);
        const nf = { size: DETAIL.fit.name.size, lines: lineCount(name, DETAIL.fit.name.size, DETAIL.fit.name.avail) };
        const sf = fitLine(spec, DETAIL.fit.spec);
        const rf = fitLine(remark, DETAIL.fit.remark);
        put(s, r, DT.A, line.no, { h: 'right', fmt: PAREN });
        put(s, r, DT.B, name, { h: 'left', wrap: true });
        put(s, r, DT.C, spec, { ...fitStyle(sf), h: 'center' });
        if (line.qtyMilli === null) put(s, r, DT.D, null, { h: 'center' });
        else put(s, r, DT.D, line.qtyMilli / 1000, { h: 'center', fmt: qtyFormat(line.unit, decimalsOfMilli(line.qtyMilli)) });
        if (line.priceWon === null) put(s, r, DT.E, null, { h: 'right' });
        else put(s, r, DT.E, line.priceWon / unit, { h: 'right', fmt: unitsFormat(line.priceWon, unit) });
        if (line.amountUnits === null) {
          put(s, r, DT.F, null, { h: 'right', fmt: INT }); // not priced: no amount, no formula
        } else {
          putFormula(s, r, DT.F, amountFormula(cellRef(r, DT.E), cellRef(r, DT.D), line.needsRound, unit),
            line.amountUnits, { h: 'right', fmt: INT });
        }
        put(s, r, DT.G, remark, { ...fitStyle(rf), h: 'center' });
        raise(s, r, Math.max(heightOf(nf), heightOf(sf), heightOf(rf)));
      }
      rule(r, 't', 'hair');
      rule(r, 'b', 'hair');
    });

    tableRow(at.subtotal, DETAIL.height.subtotal);
    put(s, at.subtotal, DT.B, `${group.no}${L.subtotalTail}`, { h: 'left' });
    const qty = groupQuantity(group);
    if (qty) {
      putFormula(s, at.subtotal, DT.D, `SUM(${rangeRef(at.rows[0], DT.D, at.rows[at.rows.length - 1], DT.D)})`,
        qty.milli / 1000, { h: 'center', fmt: { k: 'unit', unit: qty.unit, d: qty.d } });
    }
    if (at.rows.length > 0) {
      putFormula(s, at.subtotal, DT.F, `SUM(${rangeRef(at.rows[0], DT.F, at.rows[at.rows.length - 1], DT.F)})`,
        group.subtotalUnits, sumStyle);
    } else {
      put(s, at.subtotal, DT.F, 0, sumStyle); // a group without rows: no SUM over nothing
    }
    rule(at.subtotal, 't', 'hair');
    rule(at.subtotal, 'b', 'thin');
  });

  // 총 소계: the quantity only when every group shows a quantity in the same unit
  const t = layout.total;
  tableRow(t, DETAIL.height.total);
  put(s, t, DT.B, L.total, { size: 12, h: 'left' });
  const qtys = totals.groups.map(groupQuantity);
  if (qtys.length > 0 && qtys.every((q) => q !== null && q.unit === qtys[0].unit)) {
    putFormula(s, t, DT.D, layout.groups.map((g) => cellRef(g.subtotal, DT.D)).join('+'),
      qtys.reduce((sum, q) => sum + q.milli, 0) / 1000,
      { h: 'center', fmt: { k: 'unit', unit: qtys[0].unit, d: Math.max(...qtys.map((q) => q.d)) } });
  }
  const directUnits = totals.groups.reduce((sum, group) => sum + group.subtotalUnits, 0);
  if (layout.groups.length > 0) {
    putFormula(s, t, DT.F, layout.groups.map((g) => F(g.subtotal)).join('+'), directUnits, sumStyle);
  } else {
    put(s, t, DT.F, 0, sumStyle);
  }
  rule(t, 't', 'thin');
  rule(t, 'b', 'thin');

  // tail rows: the cover's mark-ups and total in detail units, and the adjustment that makes them add up
  const coverCell = (r) => `${sheetRef(COVER.sheet)}!${cellRef(r, CV.H)}`;
  const tail = layout.tail;
  if (tail) {
    const toUnits = unit === 1 ? '' : '/1000';
    const tailRow = (r, label, formula, won, sum = false) => {
      tableRow(r, DETAIL.height.tail);
      put(s, r, DT.B, label, sum ? { h: 'left', bold: true } : { h: 'left' });
      const style = { h: 'right', fmt: unitsFormat(won, unit) };
      putFormula(s, r, DT.F, formula, won / unit, sum ? { ...style, bold: true, fill: DETAIL.fill.sum } : style);
      rule(r, 'b', sum ? 'thin' : 'hair');
    };
    if (tail.safety !== null && cover.rSafety !== null) {
      tailRow(tail.safety, `${L.safety} (${rateOf(pricing.safetyRate) ?? 0}%)`,
        `${coverCell(cover.rSafety)}${toUnits}`, totals.safetyWon);
    }
    tailRow(tail.mgmt, `${L.mgmt} (${rateOf(pricing.mgmtRate) ?? 0}%)`, `${coverCell(cover.rM)}${toUnits}`,
      totals.mgmtWon);
    tailRow(tail.profit, `${L.profit} (${rateOf(pricing.profitRate) ?? 0}%)`, `${coverCell(cover.rP)}${toUnits}`,
      totals.profitWon);
    if (tail.adjust !== null) {
      const parts = [t, tail.safety, tail.mgmt, tail.profit].filter((r) => r !== null).map((r) => F(r));
      tailRow(tail.adjust, L.adjust, `${F(tail.sum)}-${parts.join('-')}`, totals.adjustWon);
    }
    tailRow(tail.sum, L.sum, `${coverCell(cover.rT)}${toUnits}`, totals.totalWon, true);
  }

  const g = layout.grand;
  tableRow(g, DETAIL.height.grand);
  put(s, g, DT.B, L.grand, { h: 'left' });
  const grandStyle = { size: 12, bold: true, h: 'right', fmt: INT, fill: DETAIL.fill.grand };
  if (tail) putFormula(s, g, DT.F, coverCell(cover.rT), totals.totalWon, grandStyle);
  else putFormula(s, g, DT.F, `${F(t)}${unit === 1 ? '' : '*1000'}`, directUnits * unit, grandStyle);
  rule(g, 'b', 'thin');

  s.print.area = { r1: 0, c1: DT.A, r2: layout.last, c2: last };
  s.print.titleRows = [...DETAIL.titleRows];
  s.print.fitWidth = 1;
  s.print.fitHeight = 0;
  s.print.margins = { ...DETAIL.margins };
  s.print.hCenter = true;
  s.view.gridLines = false;
  s.view.freezeRows = DETAIL.freezeRows;
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Workbook
// ---------------------------------------------------------------------------------------------------------------

/**
 * The quotation workbook of a quote: sheets 견적갑 and 내역서 in the standard form.
 * @param {object} quote  quote in the form normaliseQuote() returns
 * @param {import('../core/calc.js').Totals} totals  computeTotals(quote)
 * @param {BuildOptions} opts
 * @returns {object} WorkbookSpec (sheet/spec.js), props { title: '견적서 <project>', company, created }
 * @throws {TypeError} when a logo or seal is given without bytes, media type or pixel size
 */
export function buildQuoteWorkbook(quote, totals, opts = {}) {
  const options = opts ?? {};
  const notes = resolveNotes(quote, totals).lines;
  const revisions = Array.isArray(options.revisionLines) ? options.revisionLines.map(text) : [];
  const safety = Number.isFinite(quote?.pricing?.safetyRate);
  const cover = coverLayout(totals.groups.length, notes.map(noteHeight), revisions.length, safety);
  const detail = detailLayout(totals, quote?.pricing?.tailRows === true, safety);
  const project = text(quote?.header?.project).trim();
  const workbook = newWorkbook({
    title: project === '' ? DOC_TITLE : `${DOC_TITLE} ${project}`,
    company: text(options.company?.name),
    created: options.now ?? '',
  });
  workbook.sheets.push(
    buildCover(quote, totals, options, cover, detail, notes, revisions),
    buildDetail(quote, totals, options, detail, cover),
  );
  return workbook;
}
