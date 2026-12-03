import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PAGE_W_PX, PAGE_H_PX, DEFAULT_COL_PX, paginate, printArea, colWidthPx, rowHeightPx,
} from '../../../quote/js/sheet/paginate.js';
import {
  newSheet, setRow, put, merge, getCell, rowHeightPt, usedRange,
} from '../../../quote/js/sheet/spec.js';
import {
  coverLikeSheet, detailLikeSheet, styleProbeSheet, workbookOf, pngOf,
} from './paper-helpers.js';

const PX = 96 / 72; // px per point
const near = (actual, expected, what = 'value') => assert.ok(Math.abs(actual - expected) < 1e-6,
  `${what}: expected ${expected}, got ${actual}`);
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const heightPx = (sheet, rows) => rows.reduce((sum, r) => sum + rowHeightPt(sheet, r) * PX, 0);
/** The rule of the detail sheet: a bold cell in the first printed column, and a row after it. */
const isGroupHeader = (sheet, r, area) => r < area.r2 && getCell(sheet, r, area.c1)?.s?.bold === true;

/** One column of 100 px, `count` rows of `pt` points, printed with the given margins (inch). */
function plainSheet(count, pt, margins = { l: 0, r: 0, t: 0, b: 0 }) {
  const s = newSheet('t', [100, 60, 60]);
  for (let r = 0; r < count; r += 1) {
    setRow(s, r, pt);
    put(s, r, 0, `줄 ${r + 1}`);
  }
  s.print.area = { r1: 0, c1: 0, r2: count - 1, c2: 0 };
  s.print.margins = margins;
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// The tests of the plan (Task 11, Step 1)
// ---------------------------------------------------------------------------------------------------------------

test('cover-like sheet: one page, scaled to the page width', () => {
  const sheet = coverLikeSheet();
  const p = paginate(sheet);
  assert.equal(p.pages.length, 1);
  assert.ok(p.scale > 0.9 && p.scale < 1, `scale ${p.scale}`);
  assert.equal(p.pageWpx, 794);
  assert.equal(p.pageHpx, 1123);
  near(p.margins.l, 67.2, 'left margin');
  near(p.margins.r, 67.2, 'right margin');
  near(p.margins.t, 72, 'top margin');
  near(p.margins.b, 72, 'bottom margin');
  assert.equal(p.tableWpx, 687); // B..I: 50 + 140 + 124 + 38 + 38 + 104 + 117 + 76
  near(p.scale, (794 - 2 * 67.2) / 687, 'scale');
  assert.deepEqual(p.pages[0].rows, range(1, 36));
  assert.deepEqual(p.area, { r1: 1, c1: 1, r2: 36, c2: 8 });
});

test('small detail-like sheet: one page', () => {
  const sheet = detailLikeSheet(2, 3);
  const p = paginate(sheet);
  assert.equal(p.pages.length, 1);
  assert.equal(p.tableWpx, 835);
  near(p.scale, (794 - 2 * 0.394 * 96) / 835, 'scale');
  assert.deepEqual(p.pages[0].rows, range(0, sheet.print.area.r2));
});

test('150 rows paginate with title rows repeated', () => {
  const sheet = detailLikeSheet(10, 13);
  const area = sheet.print.area;
  assert.equal(area.r2, 153); // title, header, 10 x (1 + 13 + 1) rows, two total rows
  const p = paginate(sheet);
  assert.ok(p.pages.length >= 3, `pages ${p.pages.length}`);
  const capacity = (PAGE_H_PX - p.margins.t - p.margins.b) / p.scale;
  const body = [];
  p.pages.forEach((page, i) => {
    if (i > 0) assert.deepEqual(page.rows.slice(0, 2), [0, 1], `page ${i + 1} starts with the title rows`);
    const own = i > 0 ? page.rows.slice(2) : page.rows;
    assert.ok(own.length > 0, `page ${i + 1} has rows of its own`);
    body.push(...own);
    const last = page.rows[page.rows.length - 1];
    assert.ok(!isGroupHeader(sheet, last, area), `page ${i + 1} ends on the group header in row ${last + 1}`);
    assert.ok(heightPx(sheet, page.rows) <= capacity + 1e-6, `page ${i + 1} fits`);
  });
  assert.deepEqual(body, range(0, area.r2)); // every row exactly once, in order
  // pages are filled: the next row did not fit, or it is a group header whose first line did not fit with it
  for (let i = 0; i < p.pages.length - 1; i += 1) {
    const used = heightPx(sheet, p.pages[i].rows);
    const next = p.pages[i + 1].rows[2];
    const withNext = used + rowHeightPt(sheet, next) * PX;
    assert.ok(withNext > capacity
      || (isGroupHeader(sheet, next, area) && withNext + rowHeightPt(sheet, next + 1) * PX > capacity),
    `page ${i + 1} could have taken row ${next + 1}`);
  }
});

test('a cover made 1,400 pt tall still prints on one page', () => {
  const sheet = coverLikeSheet();
  const area = sheet.print.area;
  const factor = 1400 / range(area.r1, area.r2).reduce((sum, r) => sum + rowHeightPt(sheet, r), 0);
  for (const r of range(area.r1, area.r2)) setRow(sheet, r, rowHeightPt(sheet, r) * factor);
  const p = paginate(sheet);
  assert.equal(p.pages.length, 1);
  assert.ok(p.scale < 0.9, `scale ${p.scale}`);
  near(p.scale, (1123 - 144) / (1400 * PX), 'scale');
  assert.deepEqual(p.pages[0].rows, range(1, 36));
});

// ---------------------------------------------------------------------------------------------------------------
// Page geometry
// ---------------------------------------------------------------------------------------------------------------

test('page size, margins in px and the helpers the paper view shares', () => {
  assert.equal(PAGE_W_PX, 794);
  assert.equal(PAGE_H_PX, 1123);
  const s = plainSheet(3, 30, { l: 1, r: 0.5, t: 0.25, b: 2 });
  const p = paginate(s);
  assert.deepEqual(p.margins, { l: 96, r: 48, t: 24, b: 192 });
  assert.equal(p.tableWpx, 100);
  assert.equal(p.scale, 1); // a narrow table is never enlarged
  assert.equal(colWidthPx(s, 0), 100);
  assert.equal(colWidthPx(s, 2), 60);
  assert.equal(colWidthPx(s, 7), DEFAULT_COL_PX); // a column the sheet does not list has Excel's default width
  assert.equal(DEFAULT_COL_PX, 72);
  assert.equal(rowHeightPx(s, 0), 40);
  assert.equal(rowHeightPx(s, 99), 22); // a row the sheet does not have: 16.5 pt
  assert.deepEqual(printArea(s), { r1: 0, c1: 0, r2: 2, c2: 0 });
});

test('fit to one page: the tighter of width and height decides, and nothing is enlarged', () => {
  const wide = newSheet('w', [600, 600]);
  put(wide, 0, 0, 'a');
  put(wide, 0, 1, 'b');
  wide.print.fitHeight = 1;
  near(paginate(wide).scale, (794 - 134.4) / 1200, 'wide sheet');

  const tall = plainSheet(40, 60, { l: 0.7, r: 0.7, t: 0.75, b: 0.75 });
  tall.print.fitHeight = 1;
  const p = paginate(tall);
  near(p.scale, (1123 - 144) / (40 * 80), 'tall sheet');
  assert.equal(p.pages.length, 1);
  assert.deepEqual(p.pages[0].rows, range(0, 39));

  const small = plainSheet(3, 20, { l: 0.7, r: 0.7, t: 0.75, b: 0.75 });
  small.print.fitHeight = 1;
  assert.equal(paginate(small).scale, 1);
});

test('rows fill a page to the last pixel and then go on to the next page', () => {
  // printable height 979 px = 11 rows of 89 px (66.75 pt)
  const s = plainSheet(25, 66.75, { l: 0.7, r: 0.7, t: 0.75, b: 0.75 });
  assert.deepEqual(paginate(s).pages.map((page) => page.rows), [range(0, 10), range(11, 21), range(22, 24)]);
  // at a scale below 1 more rows go on a page: the scale applies to the height too
  const wide = plainSheet(25, 66.75, { l: 0.7, r: 0.7, t: 0.75, b: 0.75 });
  wide.cols[0] = 1319.2; // twice the printable width -> scale 0.5 -> 22 rows per page
  const p = paginate(wide);
  near(p.scale, 0.5, 'scale');
  assert.deepEqual(p.pages.map((page) => page.rows), [range(0, 21), range(22, 24)]);
  // 15 rows of 20 pt are 400 px, but their heights (26.666… px) add up to a hair more in floating point:
  // a page of exactly 400 px must still take all 15
  const thirds = plainSheet(40, 20, { l: 0, r: 0, t: 3.765625, b: 3.765625 });
  assert.deepEqual(paginate(thirds).pages.map((page) => page.rows), [range(0, 14), range(15, 29), range(30, 39)]);
});

test('rows the sheet does not have are as tall as in the Excel file (16.5 pt)', () => {
  const s = newSheet('t', [100]);
  s.print.area = { r1: 0, c1: 0, r2: 99, c2: 0 }; // no row was ever written
  const p = paginate(s);
  // 979 px printable, 22 px per row -> 44 rows on a page (with 15 pt rows it would be 48)
  assert.deepEqual(p.pages.map((page) => page.rows.length), [44, 44, 12]);
  // the same after a JSON round trip, where rows nobody wrote to are null
  setRow(s, 99, 16.5);
  const revived = JSON.parse(JSON.stringify(s));
  assert.equal(revived.rows[0], null);
  assert.deepEqual(paginate(revived).pages.map((page) => page.rows.length), [44, 44, 12]);
});

test('no print area: the used range is printed; an empty sheet has no page', () => {
  const s = newSheet('t', [10, 20, 30, 40, 50]);
  put(s, 2, 1, 'x');
  put(s, 5, 3, 'y');
  merge(s, 6, 3, 7, 4);
  assert.equal(s.print.area, null);
  const p = paginate(s);
  assert.deepEqual(p.area, usedRange(s));
  assert.deepEqual(p.area, { r1: 2, c1: 1, r2: 7, c2: 4 });
  assert.equal(p.tableWpx, 20 + 30 + 40 + 50);
  assert.deepEqual(p.pages, [{ rows: range(2, 7) }]);

  const empty = paginate(newSheet('e', [50]));
  assert.deepEqual(empty.pages, []);
  assert.equal(empty.area, null);
  assert.equal(empty.tableWpx, 0);
  assert.equal(empty.scale, 1);
});

// ---------------------------------------------------------------------------------------------------------------
// Rows that belong together
// ---------------------------------------------------------------------------------------------------------------

test('a page never ends with a group header', () => {
  // 1123 px printable, 40 px rows: 28 rows fit on a page
  const natural = plainSheet(60, 30);
  assert.deepEqual(paginate(natural).pages.map((page) => page.rows), [range(0, 27), range(28, 55), range(56, 59)]);

  const s = plainSheet(60, 30);
  put(s, 27, 0, '1. 그룹', { bold: true }); // would be the last row of page 1
  assert.deepEqual(paginate(s).pages.map((page) => page.rows), [range(0, 26), range(27, 54), range(55, 59)]);

  const two = plainSheet(60, 30);
  put(two, 26, 0, '1. 그룹', { bold: true });
  put(two, 27, 0, '1.1 작은 그룹', { bold: true }); // two headers in a row move together
  assert.deepEqual(paginate(two).pages[0].rows, range(0, 25));

  const lastRow = plainSheet(28, 30);
  put(lastRow, 27, 0, '합계', { bold: true }); // the last row of the print area has nothing to stay with
  assert.deepEqual(paginate(lastRow).pages.map((page) => page.rows), [range(0, 27)]);
});

test('the group header rule looks at the first printed column', () => {
  const s = plainSheet(60, 30);
  s.print.area = { r1: 0, c1: 1, r2: 59, c2: 2 };
  put(s, 27, 0, '인쇄되지 않는 열', { bold: true }); // column A is not printed here
  assert.deepEqual(paginate(s).pages[0].rows, range(0, 27));
  put(s, 27, 1, '1. 그룹', { bold: true });
  assert.deepEqual(paginate(s).pages[0].rows, range(0, 26));
});

test('when every row is a group header the pages are still filled', () => {
  const s = plainSheet(60, 30);
  for (let r = 0; r < 60; r += 1) put(s, r, 0, `${r + 1}. 그룹`, { bold: true });
  assert.deepEqual(paginate(s).pages.map((page) => page.rows), [range(0, 27), range(28, 55), range(56, 59)]);
});

test('rows joined by a merge stay on one page', () => {
  const s = plainSheet(60, 30);
  merge(s, 26, 0, 29, 0); // the natural break after row 28 (index 27) would cut it
  assert.deepEqual(paginate(s).pages.map((page) => page.rows), [range(0, 25), range(26, 53), range(54, 59)]);

  // a merge in a column that is not printed does not matter
  const outside = plainSheet(60, 30);
  merge(outside, 26, 1, 29, 2);
  assert.deepEqual(paginate(outside).pages[0].rows, range(0, 27));

  // a merged block taller than a page cannot be split: it overflows its page rather than being cut
  const huge = plainSheet(60, 30);
  merge(huge, 0, 0, 40, 0);
  assert.deepEqual(paginate(huge).pages.map((page) => page.rows), [range(0, 40), range(41, 59)]);

  // a group header in front of a merged block moves with it
  const both = plainSheet(60, 30);
  put(both, 25, 0, '1. 그룹', { bold: true });
  merge(both, 26, 0, 29, 0);
  assert.deepEqual(paginate(both).pages[0].rows, range(0, 24));
});

test('a row taller than a page gets a page of its own', () => {
  // printable height 163 px
  const s = plainSheet(4, 20, { l: 0, r: 0, t: 5, b: 5 });
  setRow(s, 1, 200);
  assert.deepEqual(paginate(s).pages.map((page) => page.rows), [[0], [1], [2, 3]]);

  s.print.titleRows = [0, 0];
  assert.deepEqual(paginate(s).pages.map((page) => page.rows), [[0], [0, 1], [0, 2, 3]]);

  // title rows that fill the page by themselves: every page still takes one row, and the work ends
  const t = plainSheet(5, 20, { l: 0, r: 0, t: 5, b: 5 });
  setRow(t, 1, 200);
  t.print.titleRows = [0, 1];
  assert.deepEqual(paginate(t).pages.map((page) => page.rows), [[0], [1], [0, 1, 2], [0, 1, 3], [0, 1, 4]]);
});

// ---------------------------------------------------------------------------------------------------------------
// Title rows
// ---------------------------------------------------------------------------------------------------------------

test('title rows repeat on every page after the one they are on, and their height counts', () => {
  const s = plainSheet(60, 30);
  s.print.titleRows = [0, 1];
  // 28 rows per page; pages 2 and 3 give two of them to the titles
  assert.deepEqual(paginate(s).pages.map((page) => page.rows),
    [range(0, 27), [0, 1, ...range(28, 53)], [0, 1, ...range(54, 59)]]);
});

test('title rows above the print area are printed on every page', () => {
  const s = plainSheet(60, 30);
  s.print.area = { r1: 4, c1: 0, r2: 59, c2: 0 };
  s.print.titleRows = [0, 1];
  assert.deepEqual(paginate(s).pages.map((page) => page.rows),
    [[0, 1, ...range(4, 29)], [0, 1, ...range(30, 55)], [0, 1, ...range(56, 59)]]);

  s.print.fitHeight = 1;
  const p = paginate(s);
  assert.deepEqual(p.pages, [{ rows: [0, 1, ...range(4, 59)] }]);
  near(p.scale, 1123 / (58 * 40), 'scale counts the title rows');
});

test('unusable print settings are read as "none"', () => {
  const s = plainSheet(60, 30);
  s.print.titleRows = [3, 1];
  s.print.margins = { l: -1, r: 'x', t: null, b: undefined };
  const p = paginate(s);
  assert.deepEqual(p.margins, { l: 0, r: 0, t: 0, b: 0 });
  assert.deepEqual(p.pages.map((page) => page.rows), [range(0, 27), range(28, 55), range(56, 59)]);
  delete s.print.margins;
  delete s.print.titleRows;
  assert.deepEqual(paginate(s).pages.length, 3);
});

// ---------------------------------------------------------------------------------------------------------------
// Odds and ends
// ---------------------------------------------------------------------------------------------------------------

test('rows of height 0 are hidden: they are not on any page', () => {
  const s = plainSheet(10, 30);
  setRow(s, 3, 0);
  setRow(s, 9, 0);
  assert.deepEqual(paginate(s).pages, [{ rows: [0, 1, 2, 4, 5, 6, 7, 8] }]);
});

test('paginate reads the sheet and changes nothing', () => {
  const sheet = detailLikeSheet(10, 13);
  const before = JSON.stringify(sheet, (key, value) => (value instanceof Uint8Array ? [...value] : value));
  paginate(sheet);
  paginate(sheet);
  assert.equal(JSON.stringify(sheet, (key, value) => (value instanceof Uint8Array ? [...value] : value)), before);
  assert.deepEqual(paginate(sheet), paginate(sheet));
});

test('the sample workbook and its pictures', () => {
  const wb = workbookOf(coverLikeSheet(), detailLikeSheet());
  assert.deepEqual(wb.sheets.map((s) => s.name), ['견적갑', '내역서']);
  const cover = wb.sheets[0];
  assert.equal(getCell(cover, 31, 7).v, 20000000);
  assert.deepEqual(getCell(cover, 31, 7).s.fmt, { k: 'acct' });
  assert.equal(getCell(cover, 31, 7).f, 'ROUND(H31,-6)');
  assert.deepEqual(cover.images.map((img) => img.key), ['logo', 'seal']);
  // a PNG made in code: signature, then the IHDR chunk with the size
  const png = pngOf(3, 2, () => [255, 0, 0, 255]);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  assert.equal(new DataView(png.buffer).getUint32(16), 3);
  assert.equal(new DataView(png.buffer).getUint32(20), 2);
});

test('the style probe sheet: the used range on one page, without its hidden row and at full size', () => {
  const sheet = styleProbeSheet();
  const p = paginate(sheet);
  assert.deepEqual(p.area, { r1: 0, c1: 0, r2: 14, c2: 6 });
  assert.deepEqual(p.pages, [{ rows: [...range(0, 12), 14] }]);
  assert.equal(p.tableWpx, 540); // the hidden column F is 0 px wide
  assert.equal(p.scale, 1);
  assert.deepEqual(p.margins, { l: 48, r: 48, t: 48, b: 48 });
  assert.equal(sheet.print.hCenter, false);
});
