// Round trip of the two Excel modules: what xlsx/write.js writes, xlsx/read.js must read back unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newWorkbook, newSheet, setRow, put, putFormula, merge, edge, addImage } from '../../../quote/js/sheet/spec.js';
import { fmtCode } from '../../../quote/js/sheet/fmt.js';
import { writeXlsx } from '../../../quote/js/xlsx/write.js';
import { readXlsx, rawCell } from '../../../quote/js/xlsx/read.js';
import { verifyWorkbook } from '../../../quote/js/sheet/formula-eval.js';

// A small valid PNG is not needed: the reader hands picture bytes back without decoding them.
const PICTURE = Uint8Array.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

function sampleBook() {
  const book = newWorkbook({ title: '견적서 시험', company: '테스트산업(주)', created: '2026-12-03T09:00:00.000Z' });
  const detail = newSheet('내역서', [40, 220, 140, 80, 110, 120, 90]);
  setRow(detail, 0, 24);
  put(detail, 0, 0, '내 역 서', { bold: true, size: 14, h: 'center' });
  merge(detail, 0, 0, 0, 6);
  put(detail, 2, 0, 1, { fmt: { k: 'paren' } });
  put(detail, 2, 1, '시험 품목 A', { wrap: true });
  put(detail, 2, 2, '=SUM(A1) 은 글자입니다');
  put(detail, 2, 3, 2.5, { fmt: { k: 'unit', unit: 'M/D', d: 1 } });
  put(detail, 2, 4, 400.5, { fmt: { k: 'num', d: 1 } });
  putFormula(detail, 2, 5, 'ROUND(ROUND(E3*D3,6),0)', 1001, { fmt: { k: 'int' } });
  put(detail, 3, 0, 2, { fmt: { k: 'paren' } });
  put(detail, 3, 1, '  앞뒤 공백과\n줄바꿈  ');
  put(detail, 3, 3, 3, { fmt: { k: 'unit', unit: '식', d: 0 } });
  put(detail, 3, 4, 1200, { fmt: { k: 'int' } });
  putFormula(detail, 3, 5, 'E4*D4', 3600, { fmt: { k: 'int' } });
  put(detail, 4, 1, '소계', { bold: true, fill: 'E1E9F5' });
  putFormula(detail, 4, 5, 'SUM(F3:F4)', 4601, { fmt: { k: 'acct' }, bold: true });
  put(detail, 5, 1, 46359, { fmt: { k: 'date' } });
  edge(detail, 2, 0, 4, 6, 'outer', 'medium');
  edge(detail, 2, 0, 4, 6, 'innerH', 'thin');
  detail.print.area = { r1: 0, c1: 0, r2: 5, c2: 6 };
  detail.print.titleRows = [0, 1];
  detail.view.freezeRows = 2;

  const cover = newSheet('견적갑', [20, 60, 180, 120, 60, 60, 110, 130, 90]);
  put(cover, 1, 1, '見 積 書', { bold: true, size: 20, h: 'center' });
  merge(cover, 1, 1, 1, 8);
  putFormula(cover, 3, 7, "'내역서'!F5*1000", 4601000, { fmt: { k: 'int' } });
  putFormula(cover, 4, 1, '"合計金額 : "&TEXT(H4,"#,##0")&"원정(VAT별도)"', '合計金額 : 4,601,000원정(VAT별도)');
  put(cover, 5, 1, 'a & b < c > "d"');
  addImage(cover, { key: 'logo', mime: 'image/png', bytes: PICTURE, r: 4, c: 5, dx: 4, dy: 12, w: 280, h: 28 });
  cover.print.area = { r1: 1, c1: 1, r2: 6, c2: 8 };
  cover.print.fitHeight = 1;

  book.sheets.push(cover, detail);
  return book;
}

test('the sample workbook is consistent before it is written', () => {
  assert.deepEqual(verifyWorkbook(sampleBook()), []);
});

test('round trip: sheets, values, formulas, formats, merges, picture, application', () => {
  const book = sampleBook();
  const bytes = writeXlsx(book);
  assert.ok(bytes instanceof Uint8Array && bytes.length > 500);
  const read = readXlsx(bytes);

  assert.equal(read.application, '수성시스템스 견적 프로그램');
  assert.deepEqual(read.sheets.map((s) => s.name), ['견적갑', '내역서']);
  const [cover, detail] = read.sheets;

  // values
  assert.equal(rawCell(detail, 0, 0).v, '내 역 서');
  assert.equal(rawCell(detail, 2, 0).v, 1);
  assert.equal(rawCell(detail, 2, 1).v, '시험 품목 A');
  assert.equal(rawCell(detail, 2, 2).v, '=SUM(A1) 은 글자입니다');
  assert.equal(rawCell(detail, 2, 2).f, null);
  assert.equal(rawCell(detail, 2, 3).v, 2.5);
  assert.equal(rawCell(detail, 2, 4).v, 400.5);
  assert.equal(rawCell(detail, 3, 1).v, '  앞뒤 공백과\n줄바꿈  ');
  assert.equal(rawCell(cover, 5, 1).v, 'a & b < c > "d"');

  // formulas with their cached values
  assert.equal(rawCell(detail, 2, 5).f, 'ROUND(ROUND(E3*D3,6),0)');
  assert.equal(rawCell(detail, 2, 5).v, 1001);
  assert.equal(rawCell(detail, 3, 5).f, 'E4*D4');
  assert.equal(rawCell(detail, 4, 5).f, 'SUM(F3:F4)');
  assert.equal(rawCell(detail, 4, 5).v, 4601);
  assert.equal(rawCell(cover, 3, 7).f, "'내역서'!F5*1000");
  assert.equal(rawCell(cover, 3, 7).v, 4601000);
  assert.equal(rawCell(cover, 4, 1).f, '"合計金額 : "&TEXT(H4,"#,##0")&"원정(VAT별도)"');
  assert.equal(rawCell(cover, 4, 1).v, '合計金額 : 4,601,000원정(VAT별도)');

  // number formats
  assert.equal(rawCell(detail, 2, 0).fmtCode, fmtCode({ k: 'paren' }));
  assert.equal(rawCell(detail, 2, 3).fmtCode, fmtCode({ k: 'unit', unit: 'M/D', d: 1 }));
  assert.equal(rawCell(detail, 2, 4).fmtCode, fmtCode({ k: 'num', d: 1 }));
  assert.equal(rawCell(detail, 2, 5).fmtCode, fmtCode({ k: 'int' }));
  assert.equal(rawCell(detail, 4, 5).fmtCode, fmtCode({ k: 'acct' }));
  assert.equal(rawCell(detail, 5, 1).fmtCode, fmtCode({ k: 'date' }));
  assert.equal(rawCell(detail, 5, 1).isDate, true);
  assert.equal(rawCell(detail, 5, 1).v, 46359);
  assert.equal(rawCell(detail, 2, 5).isDate, false);

  // merges
  assert.deepEqual(detail.merges, [{ r1: 0, c1: 0, r2: 0, c2: 6 }]);
  assert.deepEqual(cover.merges, [{ r1: 1, c1: 1, r2: 1, c2: 8 }]);

  // the picture
  assert.equal(read.images.length, 1);
  const [image] = read.images;
  assert.equal(image.sheet, '견적갑');
  assert.equal(image.mime, 'image/png');
  assert.deepEqual([image.r, image.c], [4, 5]);
  assert.deepEqual(Array.from(image.bytes), Array.from(PICTURE));
});

test('round trip: what was read verifies with the formula evaluator', () => {
  const read = readXlsx(writeXlsx(sampleBook()));
  // The evaluator wants { sheets: [{ name, rows: [{ cells: { [c]: { v, f } } }] }] }.
  const asSpec = {
    sheets: read.sheets.map((sheet) => {
      const rows = [];
      for (const [key, cell] of sheet.cells) {
        const [r, c] = key.split(',').map(Number);
        rows[r] ??= { cells: {} };
        rows[r].cells[c] = { v: cell.v, f: cell.f };
      }
      return { name: sheet.name, rows };
    }),
  };
  assert.deepEqual(verifyWorkbook(asSpec), []);
});

test('round trip: the same workbook is written byte for byte the same', () => {
  const a = writeXlsx(sampleBook());
  const b = writeXlsx(sampleBook());
  assert.equal(Buffer.compare(Buffer.from(a), Buffer.from(b)), 0);
});
