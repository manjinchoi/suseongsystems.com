// Splits a sheet into printed A4 pages, the way the print settings written into the workbook ask for.
//
// The paper view draws exactly what this module returns, and the browser prints the paper view, so the page
// count and the scale shown on screen are those of the PDF. Everything is counted in CSS px at 96 px per inch:
// an A4 page is 794 x 1123 px, a column is as wide as sheet.cols says, a row of h points is h x 96 / 72 px tall.
//
//   - Portrait A4, margins from sheet.print.margins (inch). What is printed is sheet.print.area, or the used
//     range when the sheet names no area.
//   - The sheet is always fitted to one page in width: scale = min(1, printable width / table width).
//     Nothing is ever enlarged.
//   - print.fitHeight 1: one page; the scale also has to make the whole height fit.
//   - print.fitHeight 0: the rows fill page after page at that scale. print.titleRows are repeated at the top
//     of every page that starts below them. A page does not end with a group header (a row whose cell in the
//     first printed column is bold and that has a row after it), and rows joined by a merged range are not
//     separated. A row or a merged block taller than a page still gets a page (it runs over it).
//   - Rows of height 0 are hidden rows: they are on no page.
import { getCell, rowHeightPt, usedRange } from './spec.js';

/** Width of an A4 page in px (210 mm at 96 px per inch). */
export const PAGE_W_PX = 794;
/** Height of an A4 page in px (297 mm at 96 px per inch). */
export const PAGE_H_PX = 1123;
/**
 * Width in px of a column that sheet.cols does not list: the width Excel gives a column the file does not
 * mention when the workbook font is 맑은 고딕 11 (8.38 characters).
 */
export const DEFAULT_COL_PX = 72;

const PX_PER_INCH = 96;
// Sums of row heights carry rounding noise in their last bits; a row that fills the page exactly must still fit.
const EPSILON = 1e-6;

function isIndex(n) {
  return Number.isInteger(n) && n >= 0;
}

/**
 * The range of the sheet that is printed: sheet.print.area, or the used range when no (usable) area is set.
 * @param {object} sheet SheetSpec
 * @returns {{ r1: number, c1: number, r2: number, c2: number } | null} null for a sheet with nothing on it
 */
export function printArea(sheet) {
  const a = sheet?.print?.area;
  if (a && isIndex(a.r1) && isIndex(a.c1) && isIndex(a.r2) && isIndex(a.c2) && a.r2 >= a.r1 && a.c2 >= a.c1) {
    return { r1: a.r1, c1: a.c1, r2: a.r2, c2: a.c2 };
  }
  return usedRange(sheet);
}

/**
 * Width of a column in px: what sheet.cols says, or DEFAULT_COL_PX for a column it does not list.
 * @param {object} sheet SheetSpec
 * @param {number} c 0-based column
 * @returns {number}
 */
export function colWidthPx(sheet, c) {
  const w = sheet?.cols?.[c];
  return typeof w === 'number' && Number.isFinite(w) && w >= 0 ? w : DEFAULT_COL_PX;
}

/**
 * Height of a row in px (points x 96 / 72). A row the sheet does not have is as tall as Excel shows it
 * (see rowHeightPt in spec.js).
 * @param {object} sheet SheetSpec
 * @param {number} r 0-based row
 * @returns {number}
 */
export function rowHeightPx(sheet, r) {
  const pt = rowHeightPt(sheet, r);
  return pt > 0 ? (pt * 4) / 3 : 0;
}

/** A margin in px; anything that is not a length counts as no margin. */
function marginPx(inch) {
  return typeof inch === 'number' && Number.isFinite(inch) && inch > 0 ? inch * PX_PER_INCH : 0;
}

/** The first and last title row, or null when the sheet repeats none. */
function titleRange(sheet) {
  const t = sheet?.print?.titleRows;
  return Array.isArray(t) && t.length === 2 && isIndex(t[0]) && isIndex(t[1]) && t[1] >= t[0] ? [t[0], t[1]] : null;
}

/**
 * For every row of the area the last row it is tied to by a merged range that crosses printed columns
 * (the row itself when no merge runs on below it).
 */
function mergeReach(sheet, area) {
  const reach = new Map();
  for (const m of sheet?.merges ?? []) {
    if (!m || m.r2 <= m.r1 || m.c2 < area.c1 || m.c1 > area.c2) continue;
    for (let r = Math.max(m.r1, area.r1); r <= Math.min(m.r2, area.r2); r += 1) {
      if ((reach.get(r) ?? r) < m.r2) reach.set(r, m.r2);
    }
  }
  return reach;
}

/**
 * Lays a sheet out on A4 pages.
 * @param {object} sheet SheetSpec (see spec.js); it is only read
 * @returns {{ scale: number, pageWpx: number, pageHpx: number, margins: { l: number, r: number, t: number, b: number },
 *             tableWpx: number, area: { r1: number, c1: number, r2: number, c2: number } | null,
 *             pages: { rows: number[] }[] }}
 *   scale: factor the table is drawn at (1 or less); margins: px; tableWpx: width of the printed columns before
 *   scaling; area: the printed range (null for an empty sheet); pages[i].rows: the 0-based sheet rows drawn on
 *   page i from top to bottom, repeated title rows included. An empty sheet has no pages.
 */
export function paginate(sheet) {
  if (typeof sheet !== 'object' || sheet === null) throw new TypeError('paginate: a SheetSpec is required');
  const print = sheet.print ?? {};
  const margins = {
    l: marginPx(print.margins?.l),
    r: marginPx(print.margins?.r),
    t: marginPx(print.margins?.t),
    b: marginPx(print.margins?.b),
  };
  const result = { scale: 1, pageWpx: PAGE_W_PX, pageHpx: PAGE_H_PX, margins, tableWpx: 0, area: null, pages: [] };
  const area = printArea(sheet);
  if (!area) return result;
  result.area = area;

  let tableW = 0;
  for (let c = area.c1; c <= area.c2; c += 1) tableW += colWidthPx(sheet, c);
  result.tableWpx = tableW;
  const printableW = Math.max(1, PAGE_W_PX - margins.l - margins.r);
  const printableH = Math.max(1, PAGE_H_PX - margins.t - margins.b);
  const scaleW = tableW > 0 ? Math.min(1, printableW / tableW) : 1;
  result.scale = scaleW;

  // the rows that can be seen, with their heights
  const body = [];
  const heights = [];
  for (let r = area.r1; r <= area.r2; r += 1) {
    const h = rowHeightPx(sheet, r);
    if (h > 0) {
      body.push(r);
      heights.push(h);
    }
  }
  const n = body.length;
  if (n === 0) return result;

  const titles = titleRange(sheet);
  /** The title rows a page shows above its own rows: only on pages that start below them. */
  const titlesAbove = (firstRow) => {
    const rows = [];
    if (titles && firstRow > titles[1]) {
      for (let r = titles[0]; r <= titles[1]; r += 1) if (rowHeightPx(sheet, r) > 0) rows.push(r);
    }
    return rows;
  };
  const heightOf = (rows) => rows.reduce((sum, r) => sum + rowHeightPx(sheet, r), 0);

  if (print.fitHeight === 1) {
    const rows = [...titlesAbove(body[0]), ...body];
    const tableH = heightOf(rows);
    result.scale = Math.min(scaleW, tableH > 0 ? printableH / tableH : 1);
    result.pages.push({ rows });
    return result;
  }

  const capacity = printableH / scaleW; // height of a page in px of the unscaled sheet
  const reach = mergeReach(sheet, area);
  /** May the page not end after body row j? True when a merged range ties it to the next row. */
  const tied = (j) => (reach.get(body[j]) ?? body[j]) >= body[j + 1];
  const isHeader = (j) => getCell(sheet, body[j], area.c1)?.s?.bold === true;
  /** The row a page that holds body rows s..k (and has more rows after it) ends with. */
  const lastRowOfPage = (s, k) => {
    for (let j = k; j >= s; j -= 1) if (!tied(j) && !isHeader(j)) return j;
    // nothing but group headers to end with: fill the page as far as the merges allow
    for (let j = k; j >= s; j -= 1) if (!tied(j)) return j;
    // one merged block from the first row past the end of the page: it stays whole and runs over the page
    let j = k + 1;
    while (j < n - 1 && tied(j)) j += 1;
    return j;
  };

  let s = 0;
  while (s < n) {
    const above = titlesAbove(body[s]);
    let used = heightOf(above) + heights[s]; // the first row always goes on the page, however tall it is
    let k = s;
    while (k + 1 < n && used + heights[k + 1] <= capacity + EPSILON) {
      k += 1;
      used += heights[k];
    }
    const end = k < n - 1 ? lastRowOfPage(s, k) : k;
    result.pages.push({ rows: [...above, ...body.slice(s, end + 1)] });
    s = end + 1;
  }
  return result;
}
