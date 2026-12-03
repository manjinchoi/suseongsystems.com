// Writer tests (xlsx/write.js).
// The workbook is unzipped again and the XML text is checked part by part; three tests hand the file to outside
// programs (xmllint, openpyxl, LibreOffice) and are skipped where those are not installed.
// All names and numbers are invented sample data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
import { unzipSync, strFromU8 } from '../../../quote/js/vendor/fflate.js';
import {
  newWorkbook, newSheet, setRow, put, putFormula, merge, edge, styleRange, addImage,
} from '../../../quote/js/sheet/spec.js';
import { parseXml } from '../../../quote/js/xlsx/xml.js';
import { readXlsx, rawCell } from '../../../quote/js/xlsx/read.js';
import { writeXlsx, XLSX_APPLICATION, XLSX_MIME } from '../../../quote/js/xlsx/write.js';

const WRITER_FILE = new URL('../../../quote/js/xlsx/write.js', import.meta.url);
const OUT_DIR = fileURLToPath(new URL('../out/', import.meta.url));
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CREATED = '2026-12-03T09:00:00.000Z';
const FMT_ACCT = '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-';
const FMT_DATE = 'yyyy"년" m"월" d"일"';

// ---------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------

function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xEDB88320 : crc >>> 1;
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

/** A real (decodable) PNG of one colour, 8-bit RGB. */
function png(width, height, [red, green, blue]) {
  const chunk = (kind, data) => {
    const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [red, green, blue]).flat())]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => line));
  const file = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0)),
  ]);
  return new Uint8Array(file);
}

const PNG8 = png(8, 8, [0, 64, 153]);
const PNG16 = png(16, 16, [200, 0, 0]);
const JPEG = Uint8Array.of(0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xFF, 0xD9);

/** xlsx bytes -> { names (in zip order), bytes(name), text(name), xml(name) }. */
function unpack(bytes) {
  const files = unzipSync(bytes);
  const part = (name) => {
    assert.ok(Object.hasOwn(files, name), `part ${name} is missing (have: ${Object.keys(files).join(', ')})`);
    return files[name];
  };
  return {
    names: Object.keys(files),
    has: (name) => Object.hasOwn(files, name),
    bytes: part,
    text: (name) => strFromU8(part(name)),
    xml: (name) => parseXml(strFromU8(part(name))),
  };
}

const kid = (node, name) => node.children.find((child) => child.name === name);
const kids = (node, name) => node.children.filter((child) => child.name === name);

/** The <c> element of one cell as text, or null. */
function cellXml(sheetXml, ref) {
  const found = new RegExp(`<c r="${ref}"(?: [a-z]+="[^"]*")*(?:/>|>.*?</c>)`, 's').exec(sheetXml);
  return found ? found[0] : null;
}

/** The <row> element of one row (1-based number) as text, or null. */
function rowXml(sheetXml, number) {
  const found = new RegExp(`<row r="${number}"(?: [A-Za-z]+="[^"]*")*(?:/>|>.*?</row>)`, 's').exec(sheetXml);
  return found ? found[0] : null;
}

/** Everything the styles part says about the look of one cell. */
function styleOf(pkg, sheetNumber, ref) {
  const cell = cellXml(pkg.text(`xl/worksheets/sheet${sheetNumber}.xml`), ref);
  assert.ok(cell, `cell ${ref} is not in sheet ${sheetNumber}`);
  const index = Number(/^<c r="[A-Z]+\d+" s="(\d+)"/.exec(cell)?.[1] ?? 0);
  const styles = pkg.xml('xl/styles.xml');
  const xf = kids(kid(styles, 'cellXfs'), 'xf')[index];
  assert.ok(xf, `cell ${ref} points at cell format ${index}, which does not exist`);
  const font = kids(kid(styles, 'fonts'), 'font')[Number(xf.attrs.fontId)];
  const fill = kids(kid(styles, 'fills'), 'fill')[Number(xf.attrs.fillId)];
  const border = kids(kid(styles, 'borders'), 'border')[Number(xf.attrs.borderId)];
  assert.ok(font && fill && border, `cell format ${index} points at a missing font, fill or border`);
  const custom = new Map(kids(kid(styles, 'numFmts') ?? { children: [] }, 'numFmt')
    .map((node) => [node.attrs.numFmtId, node.attrs.formatCode]));
  const side = (name) => kid(border, name)?.attrs.style ?? null;
  return {
    index,
    xf: xf.attrs,
    alignment: kid(xf, 'alignment')?.attrs ?? null,
    font: {
      bold: Boolean(kid(font, 'b')),
      underline: Boolean(kid(font, 'u')),
      size: kid(font, 'sz').attrs.val,
      color: kid(font, 'color')?.attrs.rgb ?? null,
      name: kid(font, 'name').attrs.val,
    },
    fill: kid(kid(fill, 'patternFill'), 'fgColor')?.attrs.rgb ?? null,
    border: { t: side('top'), r: side('right'), b: side('bottom'), l: side('left') },
    numFmtId: xf.attrs.numFmtId,
    fmtCode: custom.get(xf.attrs.numFmtId) ?? { 0: 'General', 3: '#,##0', 49: '@' }[xf.attrs.numFmtId],
  };
}

/** A workbook with one sheet that the callback fills. */
function oneSheet(fill, { name = 't', cols = [80], props = { created: CREATED } } = {}) {
  const wb = newWorkbook(props);
  const sheet = newSheet(name, cols);
  wb.sheets.push(sheet);
  if (fill) fill(sheet, wb);
  return wb;
}

/** The plan's two-sheet workbook: every kind of content the writer has to serialise. */
function sampleWorkbook() {
  const wb = newWorkbook({ title: '시험 견적서', company: '주식회사 예시기계', created: CREATED });

  const a = newSheet('가', [22, 50, 140, 124]);
  setRow(a, 0, 15);
  put(a, 0, 0, 3, { fmt: { k: 'int' }, h: 'right' });                                       // A1
  put(a, 0, 1, '=SUM(A1)', { fmt: { k: 'text' } });                                         // B1
  put(a, 0, 2, 'a\u0001b', { bold: true, underline: true, color: 'FF0000', h: 'center', size: 13 });   // C1
  put(a, 0, 3, ' 앞뒤 공백 ');                                                                // D1, no style
  setRow(a, 1, 45);
  put(a, 1, 0, '줄\r\n바꿈', { wrap: true, v: 'top' });                                       // A2
  put(a, 1, 1, '병합 & <글>', { h: 'center' });                                               // B2
  merge(a, 1, 1, 2, 2);                                                                     // B2:C3
  styleRange(a, 1, 1, 2, 2, { fill: '99CC00' });
  edge(a, 1, 1, 2, 2, 'outer', 'medium');
  setRow(a, 2, 22.5);
  setRow(a, 3, 14.25);
  put(a, 3, 0, 46359, { fmt: { k: 'date' }, h: 'left' });                                   // A4
  put(a, 3, 1, 2.5, { fmt: { k: 'unit', unit: 'M/D', d: 1 }, h: 'center' });                // B4
  put(a, 3, 2, 0, { fmt: { k: 'acct' }, h: 'right' });                                      // C4
  put(a, 3, 3, 1, { fmt: { k: 'paren' }, h: 'right', size: 10 });                           // D4
  setRow(a, 5, 7.5);                                                                        // row 6: a height, no cells
  addImage(a, { key: 'logo', mime: 'image/png', bytes: PNG8, r: 6, c: 1, dx: 4, dy: 12, w: 8, h: 8 });   // in B7
  a.print.area = { r1: 1, c1: 1, r2: 7, c2: 3 };                                            // B2:D8
  a.print.fitHeight = 1;
  wb.sheets.push(a);

  const b = newSheet('내역 서', [46, 262]);
  setRow(b, 0, 30);
  put(b, 0, 0, 'NO', { bold: true, fill: 'CCFFCC', h: 'center', border: { t: 'thin', b: 'thin' } });   // A1
  setRow(b, 1, 24.75);
  putFormula(b, 1, 1, "'가'!A1*1000", 3000, { fmt: { k: 'int' }, h: 'right' });              // B2
  putFormula(b, 2, 1, '"합계 : "&TEXT(B2,"#,##0")&"원"', '합계 : 3,000원', { bold: true });     // B3
  putFormula(b, 3, 1, 'IF(B2<>0,B2,0)', 3000, { fmt: { k: 'int' }, h: 'right' });           // B4
  put(b, 4, 1, 1234.5);                                                                     // B5, no style
  b.print.area = { r1: 0, c1: 0, r2: 12, c2: 6 };                                           // A1:G13
  b.print.titleRows = [0, 1];
  b.print.fitHeight = 0;
  b.print.margins = { l: 0.394, r: 0.394, t: 0.394, b: 0.394 };
  b.view.freezeRows = 2;
  wb.sheets.push(b);
  return wb;
}

const SAMPLE_PARTS = [
  '[Content_Types].xml',
  '_rels/.rels',
  'xl/workbook.xml',
  'xl/_rels/workbook.xml.rels',
  'xl/worksheets/sheet1.xml',
  'xl/worksheets/sheet2.xml',
  'xl/styles.xml',
  'xl/sharedStrings.xml',
  'xl/worksheets/_rels/sheet1.xml.rels',
  'xl/drawings/drawing1.xml',
  'xl/drawings/_rels/drawing1.xml.rels',
  'xl/media/image1.png',
  'docProps/core.xml',
  'docProps/app.xml',
];

/** Is a program there? Runs it with harmless arguments. */
function hasTool(command, args) {
  const done = spawnSync(command, args, { encoding: 'utf8', timeout: 30_000 });
  return !done.error && done.status === 0;
}

const HAS_XMLLINT = hasTool('xmllint', ['--version']);
const HAS_OPENPYXL = hasTool('python3', ['-I', '-c', 'import openpyxl']);
const HAS_SOFFICE = hasTool('soffice', ['--version']);
const HAS_PDFINFO = hasTool('pdfinfo', ['-v']);

/** A fresh folder under tools/quote/out/ (not in git); the caller removes it. */
function workDir() {
  mkdirSync(OUT_DIR, { recursive: true });
  return mkdtempSync(join(OUT_DIR, 'write-test-'));
}

function throwsKorean(fn, pattern) {
  assert.throws(fn, (err) => {
    assert.equal(Object.getPrototypeOf(err), Error.prototype, 'a plain Error is expected');
    assert.match(err.message, /[가-힣]/, 'the message is Korean');
    assert.match(err.message, pattern);
    return true;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The package
// ---------------------------------------------------------------------------------------------------------------

test('the result is a Uint8Array holding a zip with exactly the expected parts, [Content_Types].xml first', () => {
  const bytes = writeXlsx(sampleWorkbook());
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(strFromU8(bytes.subarray(0, 2)), 'PK');
  assert.deepEqual(unpack(bytes).names, SAMPLE_PARTS);
});

test('part names are ASCII, and the third part lies in xl/ (how file-type detection recognises a workbook)', () => {
  const wb = sampleWorkbook();
  wb.sheets[1].name = '내역서';
  const { names } = unpack(writeXlsx(wb));
  for (const name of names) assert.match(name, /^[\x21-\x7e]+$/, name);
  assert.equal(names[0], '[Content_Types].xml');
  assert.equal(names[1], '_rels/.rels');
  assert.match(names[2], /^xl\//);
});

test('content types: four defaults, one override per XML part, nothing listed that is not there', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  const types = pkg.xml('[Content_Types].xml');
  assert.deepEqual(kids(types, 'Default').map((node) => [node.attrs.Extension, node.attrs.ContentType]), [
    ['rels', 'application/vnd.openxmlformats-package.relationships+xml'],
    ['xml', 'application/xml'],
    ['png', 'image/png'],
    ['jpeg', 'image/jpeg'],
  ]);
  const base = 'application/vnd.openxmlformats-officedocument';
  assert.deepEqual(kids(types, 'Override').map((node) => [node.attrs.PartName, node.attrs.ContentType]), [
    ['/docProps/app.xml', `${base}.extended-properties+xml`],
    ['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'],
    ['/xl/styles.xml', `${base}.spreadsheetml.styles+xml`],
    ['/xl/workbook.xml', `${base}.spreadsheetml.sheet.main+xml`],
    ['/xl/worksheets/sheet1.xml', `${base}.spreadsheetml.worksheet+xml`],
    ['/xl/worksheets/sheet2.xml', `${base}.spreadsheetml.worksheet+xml`],
    ['/xl/drawings/drawing1.xml', `${base}.drawing+xml`],
    ['/xl/sharedStrings.xml', `${base}.spreadsheetml.sharedStrings+xml`],
  ]);
  // every part has a content type, and every override names a part of the package
  const overridden = new Set(kids(types, 'Override').map((node) => node.attrs.PartName.slice(1)));
  for (const name of overridden) assert.ok(pkg.has(name), `${name} has a content type but is not in the zip`);
  for (const name of pkg.names) {
    if (name === '[Content_Types].xml') continue;
    const extension = name.slice(name.lastIndexOf('.') + 1);
    assert.ok(overridden.has(name) || ['rels', 'png', 'jpeg'].includes(extension), `${name} has no content type`);
  }
});

test('relationships: every target exists, ids are unique, and the parts point at each other', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  const relsOf = (name) => kids(pkg.xml(name), 'Relationship').map((node) => node.attrs);
  const type = (word) => `${NS_REL}/${word}`;
  assert.deepEqual(relsOf('_rels/.rels'), [
    { Id: 'rId1', Type: type('officeDocument'), Target: 'xl/workbook.xml' },
    { Id: 'rId2', Type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', Target: 'docProps/core.xml' },
    { Id: 'rId3', Type: type('extended-properties'), Target: 'docProps/app.xml' },
  ]);
  assert.deepEqual(relsOf('xl/_rels/workbook.xml.rels'), [
    { Id: 'rId1', Type: type('worksheet'), Target: 'worksheets/sheet1.xml' },
    { Id: 'rId2', Type: type('worksheet'), Target: 'worksheets/sheet2.xml' },
    { Id: 'rId3', Type: type('styles'), Target: 'styles.xml' },
    { Id: 'rId4', Type: type('sharedStrings'), Target: 'sharedStrings.xml' },
  ]);
  assert.deepEqual(relsOf('xl/worksheets/_rels/sheet1.xml.rels'), [
    { Id: 'rId1', Type: type('drawing'), Target: '../drawings/drawing1.xml' },
  ]);
  assert.deepEqual(relsOf('xl/drawings/_rels/drawing1.xml.rels'), [
    { Id: 'rId1', Type: type('image'), Target: '../media/image1.png' },
  ]);
  assert.ok(!pkg.has('xl/worksheets/_rels/sheet2.xml.rels'), 'a sheet without pictures has no relationships part');
  // resolve every target against the folder of its source part
  for (const name of pkg.names.filter((n) => n.endsWith('.rels'))) {
    const source = name.replace(/_rels\/([^/]*)\.rels$/, '$1');
    const folder = source.split('/').slice(0, -1);
    const ids = new Set();
    for (const rel of relsOf(name)) {
      assert.ok(!ids.has(rel.Id), `${name}: ${rel.Id} twice`);
      ids.add(rel.Id);
      const path = [...folder];
      for (const step of rel.Target.split('/')) {
        if (step === '..') path.pop();
        else path.push(step);
      }
      assert.ok(pkg.has(path.join('/')), `${name}: target ${rel.Target} is not in the zip`);
    }
  }
  const sheets = kids(kid(pkg.xml('xl/workbook.xml'), 'sheets'), 'sheet').map((node) => node.attrs);
  assert.deepEqual(sheets, [{ name: '가', sheetId: '1', id: 'rId1' }, { name: '내역 서', sheetId: '2', id: 'rId2' }]);
});

test('every XML part is well formed and starts with the XML declaration', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  for (const name of pkg.names) {
    if (name.endsWith('.png')) continue;
    const text = pkg.text(name);
    assert.ok(text.startsWith(DECL), `${name} does not start with the declaration`);
    assert.doesNotThrow(() => parseXml(text), `${name} is not well formed`);
    assert.doesNotMatch(text, /\r/, `${name} holds a carriage return`);
    assert.ok(text.endsWith('>'), `${name} has text after its root element`);
  }
});

test('two writes of the same content are byte-identical', () => {
  const first = writeXlsx(sampleWorkbook());
  const second = writeXlsx(sampleWorkbook());
  assert.equal(first.length, second.length);
  assert.ok(Buffer.from(first).equals(Buffer.from(second)));
  const spec = sampleWorkbook();
  assert.ok(Buffer.from(writeXlsx(spec)).equals(Buffer.from(writeXlsx(spec))), 'writing twice from one object');
});

test('the zip is stamped with the UTC clock time of props.created, not with the clock of the machine', () => {
  // the time stamps of all entries (local headers, then the directory at the end), each distinct one once
  const zipStamps = (bytes) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const found = new Set();
    const note = (time, date) => found.add([(date >> 9) + 1980, (date >> 5) & 15, date & 31,
      time >> 11, (time >> 5) & 63, (time & 31) * 2].join(' '));
    let at = 0;
    let entries = 0;
    while (view.getUint32(at, true) === 0x04034B50) {
      note(view.getUint16(at + 10, true), view.getUint16(at + 12, true));
      at += 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true) + view.getUint32(at + 18, true);
      entries += 1;
    }
    while (view.getUint32(at, true) === 0x02014B50) {
      note(view.getUint16(at + 12, true), view.getUint16(at + 14, true));
      at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      entries += 1;
    }
    assert.equal(view.getUint32(at, true), 0x06054B50, 'the end record follows the directory');
    assert.equal(entries, 2 * unpack(bytes).names.length);
    return [...found];
  };
  const spec = (created) => oneSheet((sheet) => put(sheet, 0, 0, 1), { props: { created } });
  assert.deepEqual(zipStamps(writeXlsx(spec('2026-12-03T09:00:00.000Z'))), ['2026 12 3 9 0 0']);
  assert.deepEqual(zipStamps(writeXlsx(spec('2026-12-03T18:30:10+09:00'))), ['2026 12 3 9 30 10']);
  assert.deepEqual(zipStamps(writeXlsx(spec('2026-06-30T23:59:59.999Z'))), ['2026 6 30 23 59 58']);
  assert.deepEqual(zipStamps(writeXlsx(sampleWorkbook())), ['2026 12 3 9 0 0']);
  // no usable date: the first moment a zip can name, and the document properties carry no date
  for (const created of ['', 'not a date', '1979-12-31T23:59:59Z', '2100-01-01T00:00:00Z']) {
    const bytes = writeXlsx(spec(created));
    assert.deepEqual(zipStamps(bytes), ['1980 1 1 0 0 0'], created);
    assert.doesNotMatch(unpack(bytes).text('docProps/core.xml'), /dcterms:(created|modified)/, created);
  }

  // The same bytes in other time zones: a child process per zone writes the same content.
  // (Not covered, because it depends on the zone: a clock time that the zone of the machine skips when its summer
  // time starts cannot be stamped there; the entries then carry the next clock time that exists.)
  const script = `
    import { createHash } from 'node:crypto';
    import { writeXlsx } from ${JSON.stringify(WRITER_FILE.href)};
    const bytes = writeXlsx(JSON.parse(process.argv[1]));
    process.stdout.write(createHash('sha256').update(bytes).digest('hex'));`;
  const json = JSON.stringify(spec(CREATED));
  const here = createHash('sha256').update(writeXlsx(JSON.parse(json))).digest('hex');
  for (const zone of ['Asia/Seoul', 'America/New_York', 'Pacific/Chatham', 'UTC']) {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, json], {
      encoding: 'utf8', env: { ...process.env, TZ: zone },
    });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout, here, `time zone ${zone}`);
  }
});

test('the spec is only read: writing changes nothing in it', () => {
  const spec = sampleWorkbook();
  const before = structuredClone(spec);
  writeXlsx(spec);
  assert.deepEqual(spec, before);
});

test('a spec that went through JSON (null rows, text keys) is written like the original', () => {
  const build = () => oneSheet((sheet) => {
    put(sheet, 0, 0, '가', { bold: true });
    put(sheet, 4, 2, 12.5, { fmt: { k: 'num', d: 1 } });
    putFormula(sheet, 6, 0, 'C5*2', 25);
    merge(sheet, 0, 0, 0, 1);
  }, { cols: [80, 90, 100] });
  const original = writeXlsx(build());
  const copy = JSON.parse(JSON.stringify(build()));
  assert.equal(copy.sheets[0].rows[1], null);
  assert.ok(Buffer.from(writeXlsx(copy)).equals(Buffer.from(original)));
});

// ---------------------------------------------------------------------------------------------------------------
// Workbook part and document properties
// ---------------------------------------------------------------------------------------------------------------

test('workbook.xml of the smallest workbook, character by character', () => {
  const pkg = unpack(writeXlsx(oneSheet((sheet) => put(sheet, 0, 0, 1))));
  assert.equal(pkg.text('xl/workbook.xml'), `${DECL}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">`
    + '<workbookPr/><bookViews><workbookView xWindow="240" yWindow="15" windowWidth="16095" windowHeight="9660"/></bookViews>'
    + '<sheets><sheet name="t" sheetId="1" r:id="rId1"/></sheets>'
    + '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>');
});

test('defined names: print area and print titles per sheet, absolute, sheet name quoted, then full calculation on load', () => {
  const xml = unpack(writeXlsx(sampleWorkbook())).text('xl/workbook.xml');
  assert.ok(xml.includes('<definedNames>'
    + '<definedName name="_xlnm.Print_Area" localSheetId="0">\'가\'!$B$2:$D$8</definedName>'
    + '<definedName name="_xlnm.Print_Area" localSheetId="1">\'내역 서\'!$A$1:$G$13</definedName>'
    + '<definedName name="_xlnm.Print_Titles" localSheetId="1">\'내역 서\'!$1:$2</definedName>'
    + '</definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/>'), xml);
  assert.match(xml, /fullCalcOnLoad="1"/);
  assert.ok(xml.indexOf('<sheets>') < xml.indexOf('<definedNames>'));
  assert.doesNotMatch(xml, /theme|fileVersion/i);
});

test('a sheet without a print area or title rows gets no defined name; unusable ones are left out', () => {
  const noNames = unpack(writeXlsx(oneSheet((sheet) => put(sheet, 0, 0, 1)))).text('xl/workbook.xml');
  assert.doesNotMatch(noNames, /definedName/);
  const odd = oneSheet((sheet) => {
    put(sheet, 0, 0, 1);
    sheet.print.area = { r1: 3, c1: 0, r2: 1, c2: 2 };   // bottom-up
    sheet.print.titleRows = [2, 1];
  });
  assert.doesNotMatch(unpack(writeXlsx(odd)).text('xl/workbook.xml'), /definedName/);
  const second = oneSheet((sheet) => {
    put(sheet, 0, 0, 1);
    sheet.print.titleRows = [0, 0];
  }, { name: "It's" });
  assert.match(unpack(writeXlsx(second)).text('xl/workbook.xml'),
    /<definedName name="_xlnm\.Print_Titles" localSheetId="0">'It''s'!\$1:\$1<\/definedName>/);
});

test('document properties: our application name, the company as creator, created = modified = props.created', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  assert.equal(XLSX_APPLICATION, '수성시스템스 견적 프로그램');
  assert.equal(XLSX_MIME, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(pkg.text('docProps/core.xml'), `${DECL}<cp:coreProperties`
    + ' xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"'
    + ' xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/"'
    + ' xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + '<dc:title>시험 견적서</dc:title><dc:creator>주식회사 예시기계</dc:creator>'
    + '<cp:lastModifiedBy>주식회사 예시기계</cp:lastModifiedBy>'
    + '<dcterms:created xsi:type="dcterms:W3CDTF">2026-12-03T09:00:00Z</dcterms:created>'
    + '<dcterms:modified xsi:type="dcterms:W3CDTF">2026-12-03T09:00:00Z</dcterms:modified></cp:coreProperties>');
  assert.equal(pkg.text('docProps/app.xml'), `${DECL}<Properties`
    + ' xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"'
    + ' xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
    + '<Application>수성시스템스 견적 프로그램</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop>'
    + '<HeadingPairs><vt:vector size="4" baseType="variant">'
    + '<vt:variant><vt:lpstr>Worksheets</vt:lpstr></vt:variant><vt:variant><vt:i4>2</vt:i4></vt:variant>'
    + '<vt:variant><vt:lpstr>Named Ranges</vt:lpstr></vt:variant><vt:variant><vt:i4>3</vt:i4></vt:variant>'
    + '</vt:vector></HeadingPairs>'
    + '<TitlesOfParts><vt:vector size="5" baseType="lpstr"><vt:lpstr>가</vt:lpstr><vt:lpstr>내역 서</vt:lpstr>'
    + "<vt:lpstr>'가'!Print_Area</vt:lpstr><vt:lpstr>'내역 서'!Print_Area</vt:lpstr><vt:lpstr>'내역 서'!Print_Titles</vt:lpstr>"
    + '</vt:vector></TitlesOfParts><Company>주식회사 예시기계</Company>'
    + '<LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged>'
    + '</Properties>');
});

test('document properties without title, company and date; text in them is escaped', () => {
  const bare = unpack(writeXlsx(oneSheet((sheet) => put(sheet, 0, 0, 1), { props: {} })));
  assert.doesNotMatch(bare.text('docProps/core.xml'), /dc:title|dc:creator|lastModifiedBy|dcterms:created/);
  assert.doesNotMatch(bare.text('docProps/app.xml'), /<Company>/);
  assert.match(bare.text('docProps/app.xml'), /<vt:vector size="2" baseType="variant">.*<vt:vector size="1" baseType="lpstr"><vt:lpstr>t<\/vt:lpstr>/);
  const odd = unpack(writeXlsx(oneSheet((sheet) => put(sheet, 0, 0, 1), {
    props: { title: 'A & B <1>\u0002', company: '"가" & 나', created: '2026-12-03T23:59:59.999+09:00' },
  })));
  assert.match(odd.text('docProps/core.xml'), /<dc:title>A &amp; B &lt;1&gt;<\/dc:title><dc:creator>"가" &amp; 나<\/dc:creator>/);
  assert.match(odd.text('docProps/core.xml'), /<dcterms:created xsi:type="dcterms:W3CDTF">2026-12-03T14:59:59Z</);
  assert.match(odd.text('docProps/app.xml'), /<Company>"가" &amp; 나<\/Company>/);
});

// ---------------------------------------------------------------------------------------------------------------
// Worksheet part
// ---------------------------------------------------------------------------------------------------------------

test('worksheet of the smallest workbook, character by character', () => {
  const pkg = unpack(writeXlsx(oneSheet((sheet) => put(sheet, 0, 0, 1))));
  assert.equal(pkg.text('xl/worksheets/sheet1.xml'), `${DECL}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">`
    + '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1"/>'
    + '<sheetViews><sheetView showGridLines="0" tabSelected="1" workbookViewId="0"/></sheetViews>'
    + '<sheetFormatPr defaultRowHeight="16.5"/>'
    + '<cols><col min="1" max="1" width="10" customWidth="1"/></cols>'
    + '<sheetData><row r="1" ht="15" customHeight="1"><c r="A1"><v>1</v></c></row></sheetData>'
    + '<printOptions horizontalCentered="1"/>'
    + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>'
    + '<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/></worksheet>');
});

test('worksheet elements come in the order Excel wants', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  const order = ['<sheetPr>', '<dimension ', '<sheetViews>', '<sheetFormatPr ', '<cols>', '<sheetData>', '<mergeCells ',
    '<printOptions ', '<pageMargins ', '<pageSetup ', '<drawing '];
  const xml = pkg.text('xl/worksheets/sheet1.xml');
  const at = order.map((tag) => xml.indexOf(tag));
  assert.ok(at.every((index) => index > 0), `missing element: ${JSON.stringify(at)}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  for (const tag of order) assert.equal(xml.split(tag).length, 2, `${tag} more than once`);
  assert.deepEqual(pkg.xml('xl/worksheets/sheet1.xml').children.map((node) => node.name),
    ['sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'mergeCells', 'printOptions',
      'pageMargins', 'pageSetup', 'drawing']);
  assert.deepEqual(pkg.xml('xl/worksheets/sheet2.xml').children.map((node) => node.name),
    ['sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'printOptions', 'pageMargins', 'pageSetup']);
});

test('formula cells: formula text without "=", cached number plain, cached text as t="str"', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  const xml = pkg.text('xl/worksheets/sheet2.xml');
  assert.match(cellXml(xml, 'B2'), /^<c r="B2" s="\d+"><f>'가'!A1\*1000<\/f><v>3000<\/v><\/c>$/);
  assert.match(cellXml(xml, 'B3'),
    /^<c r="B3" s="\d+" t="str"><f>"합계 : "&amp;TEXT\(B2,"#,##0"\)&amp;"원"<\/f><v>합계 : 3,000원<\/v><\/c>$/);
  assert.match(cellXml(xml, 'B4'), /^<c r="B4" s="\d+"><f>IF\(B2&lt;&gt;0,B2,0\)<\/f><v>3000<\/v><\/c>$/);
  assert.equal(cellXml(xml, 'B5'), '<c r="B5"><v>1234.5</v></c>');

  const more = unpack(writeXlsx(oneSheet((sheet) => {
    putFormula(sheet, 0, 0, '=B1&""', '');            // an empty text result is still a text result
    putFormula(sheet, 1, 0, 'B2*2', null);            // result not known
    putFormula(sheet, 2, 0, 'B3*2', 0);
    putFormula(sheet, 3, 0, '"a"&"\u0001<"', ' x\r\ny _x0041_');
    putFormula(sheet, 4, 0, 'B5', '=1+1');            // a text result that looks like a formula
  }))).text('xl/worksheets/sheet1.xml');
  assert.equal(cellXml(more, 'A1'), '<c r="A1" t="str"><f>B1&amp;""</f><v></v></c>');
  assert.equal(cellXml(more, 'A2'), '<c r="A2"><f>B2*2</f></c>');
  assert.equal(cellXml(more, 'A3'), '<c r="A3"><f>B3*2</f><v>0</v></c>');
  assert.equal(cellXml(more, 'A4'), '<c r="A4" t="str"><f>"a"&amp;"&lt;"</f><v> x\ny _x005F_x0041_</v></c>');
  assert.equal(cellXml(more, 'A5'), '<c r="A5" t="str"><f>B5</f><v>=1+1</v></c>');
});

test('control characters and formula-like strings stay text', () => {
  const texts = ['=SUM(A1)', '+82-10-0000-0000', '-1', '@here', '=cmd|\' /C calc\'!A0', 'a\u0001b',
    '\u0000\u0008\u000B\u000C\u000E\u001Fx\uFFFE\uFFFF', 'tab\there', 'cr\rlf\r\nend', '<b> & "q" \'s\'',
    'lone \uD83D high', 'lone \uDE00 low', 'pair \uD83D\uDE00 ok', '_x000D_ and _x0041_x0042_'];
  const pkg = unpack(writeXlsx(oneSheet((sheet) => texts.forEach((text, r) => put(sheet, r, 0, text)))));
  const sheet = pkg.text('xl/worksheets/sheet1.xml');
  assert.doesNotMatch(sheet, /<f>/, 'no text became a formula');
  texts.forEach((text, r) => assert.equal(cellXml(sheet, `A${r + 1}`), `<c r="A${r + 1}" t="s"><v>${r}</v></c>`));
  const strings = pkg.text('xl/sharedStrings.xml');
  assert.equal(strings, `${DECL}<sst xmlns="${NS_MAIN}" count="14" uniqueCount="14">`
    + '<si><t>=SUM(A1)</t></si><si><t>+82-10-0000-0000</t></si><si><t>-1</t></si><si><t>@here</t></si>'
    + '<si><t>=cmd|\' /C calc\'!A0</t></si><si><t>ab</t></si><si><t>x</t></si><si><t>tab\there</t></si>'
    + '<si><t xml:space="preserve">cr\nlf\nend</t></si><si><t>&lt;b&gt; &amp; "q" \'s\'</t></si>'
    + '<si><t>lone  high</t></si><si><t>lone  low</t></si><si><t>pair \uD83D\uDE00 ok</t></si>'
    + '<si><t>_x005F_x000D_ and _x005F_x0041_x005F_x0042_</t></si></sst>');
  // an independent reader gets the cleaned texts back as text
  const back = readXlsx(writeXlsx(oneSheet((s) => texts.forEach((text, r) => put(s, r, 0, text))))).sheets[0];
  assert.equal(rawCell(back, 0, 0).v, '=SUM(A1)');
  assert.equal(rawCell(back, 0, 0).f, null);
  assert.equal(rawCell(back, 5, 0).v, 'ab');
  assert.equal(rawCell(back, 8, 0).v, 'cr\nlf\nend');
  assert.equal(rawCell(back, 13, 0).v, '_x000D_ and _x0041_x0042_');
});

test('shared strings: one entry per distinct text in order of first use, count = uses, white space preserved', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  assert.equal(pkg.text('xl/sharedStrings.xml'), `${DECL}<sst xmlns="${NS_MAIN}" count="6" uniqueCount="6">`
    + '<si><t>=SUM(A1)</t></si><si><t>ab</t></si><si><t xml:space="preserve"> 앞뒤 공백 </t></si>'
    + '<si><t xml:space="preserve">줄\n바꿈</t></si><si><t>병합 &amp; &lt;글&gt;</t></si><si><t>NO</t></si></sst>');
  const sheet1 = pkg.text('xl/worksheets/sheet1.xml');
  assert.match(cellXml(sheet1, 'B1'), /^<c r="B1" s="\d+" t="s"><v>0<\/v><\/c>$/);
  assert.equal(cellXml(sheet1, 'D1'), '<c r="D1" t="s"><v>2</v></c>');
  assert.match(cellXml(pkg.text('xl/worksheets/sheet2.xml'), 'A1'), /^<c r="A1" s="\d+" t="s"><v>5<\/v><\/c>$/);

  const repeated = unpack(writeXlsx(oneSheet((sheet) => {
    ['나', '가', '나', ' 가', '가 ', '가', '\t가'].forEach((text, r) => put(sheet, r, 0, text));
  })));
  assert.equal(repeated.text('xl/sharedStrings.xml'), `${DECL}<sst xmlns="${NS_MAIN}" count="7" uniqueCount="5">`
    + '<si><t>나</t></si><si><t>가</t></si><si><t xml:space="preserve"> 가</t></si>'
    + '<si><t xml:space="preserve">가 </t></si><si><t xml:space="preserve">\t가</t></si></sst>');
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => /<v>(\d+)<\/v>/.exec(cellXml(repeated.text('xl/worksheets/sheet1.xml'), `A${n}`))[1]),
    ['0', '1', '0', '2', '3', '1', '4']);

  const none = unpack(writeXlsx(oneSheet((sheet) => put(sheet, 0, 0, 1))));
  assert.equal(none.text('xl/sharedStrings.xml'), `${DECL}<sst xmlns="${NS_MAIN}" count="0" uniqueCount="0"/>`);
});

test('texts that end up empty are blank cells, and a text is cut at 32,767 characters', () => {
  const wb = oneSheet((sheet) => {
    put(sheet, 0, 0, '\u0001\u0002', { bold: true });
    put(sheet, 0, 1, '\u0003');
    put(sheet, 0, 2, 'x');
    sheet.rows[0].cells[2].v = '';                    // hand-made: an empty text
    put(sheet, 0, 3, 'y');
    sheet.rows[0].cells[3].v = `${'가'.repeat(32766)}\uD83D\uDE00끝`;   // hand-made: longer than Excel allows
  });
  const pkg = unpack(writeXlsx(wb));
  const sheet = pkg.text('xl/worksheets/sheet1.xml');
  assert.match(cellXml(sheet, 'A1'), /^<c r="A1" s="1"\/>$/);
  assert.equal(cellXml(sheet, 'B1'), null);
  assert.equal(cellXml(sheet, 'C1'), null);
  assert.equal(cellXml(sheet, 'D1'), '<c r="D1" t="s"><v>0</v></c>');
  assert.equal(pkg.text('xl/sharedStrings.xml'),
    `${DECL}<sst xmlns="${NS_MAIN}" count="1" uniqueCount="1"><si><t>${'가'.repeat(32766)}</t></si></sst>`);
});

test('numbers are written as plain decimals that read back exactly', () => {
  const numbers = [0, -5, 1234.5, 0.1, 46359, 999999999999999, 100000000000000, 1e15, 123456789012345680000,
    0.30000000000000004, 1 / 3, -1234567.891, 1e21, 1.5e300, 1e-7, 2.5e-10, -1e-7];
  const expected = ['0', '-5', '1234.5', '0.1', '46359', '999999999999999', '100000000000000', '1000000000000000',
    '123456789012345680000', '0.30000000000000004', '0.3333333333333333', '-1234567.891', '1E+21', '1.5E+300',
    '1E-7', '2.5E-10', '-1E-7'];
  const sheet = unpack(writeXlsx(oneSheet((s) => numbers.forEach((n, r) => put(s, r, 0, n))))).text('xl/worksheets/sheet1.xml');
  numbers.forEach((n, r) => {
    assert.equal(cellXml(sheet, `A${r + 1}`), `<c r="A${r + 1}"><v>${expected[r]}</v></c>`);
    assert.equal(Number(expected[r]), n);
  });
  assert.doesNotMatch(sheet, /<v>[^<]*e/, 'no lower-case exponent');
  const back = readXlsx(writeXlsx(oneSheet((s) => numbers.forEach((n, r) => put(s, r, 0, n))))).sheets[0];
  numbers.forEach((n, r) => assert.equal(rawCell(back, r, 0).v, n));
});

test('values Excel cannot hold are left out, the cell keeps its style', () => {
  const wb = oneSheet((sheet) => {
    put(sheet, 0, 0, 1, { bold: true });
    put(sheet, 0, 1, 2, { bold: true });
    put(sheet, 0, 2, 3);
    put(sheet, 0, 3, 4, { bold: true });
    putFormula(sheet, 0, 4, 'A1', 5);
    sheet.rows[0].cells[0].v = NaN;
    sheet.rows[0].cells[1].v = Infinity;
    sheet.rows[0].cells[2].v = -Infinity;
    sheet.rows[0].cells[3].v = true;
    sheet.rows[0].cells[4].v = NaN;
  });
  const sheet = unpack(writeXlsx(wb)).text('xl/worksheets/sheet1.xml');
  assert.equal(cellXml(sheet, 'A1'), '<c r="A1" s="1"/>');
  assert.equal(cellXml(sheet, 'B1'), '<c r="B1" s="1"/>');
  assert.equal(cellXml(sheet, 'C1'), null);
  assert.equal(cellXml(sheet, 'D1'), '<c r="D1" s="1"/>');
  assert.equal(cellXml(sheet, 'E1'), '<c r="E1"><f>A1</f></c>');
  assert.doesNotMatch(sheet, /NaN|Infinity|true/);
});

test('rows: a row of the spec carries its height even without cells, a missing row is not written', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  const xml = pkg.text('xl/worksheets/sheet1.xml');
  assert.match(rowXml(xml, 1), /^<row r="1" ht="15" customHeight="1"><c r="A1"/);
  assert.match(rowXml(xml, 2), /^<row r="2" ht="45" customHeight="1">/);
  assert.match(rowXml(xml, 3), /^<row r="3" ht="22.5" customHeight="1">/);
  assert.match(rowXml(xml, 4), /^<row r="4" ht="14.25" customHeight="1">/);
  assert.equal(rowXml(xml, 5), null);
  assert.equal(rowXml(xml, 6), '<row r="6" ht="7.5" customHeight="1"/>');
  assert.equal(rowXml(xml, 7), null);
  assert.deepEqual([...xml.matchAll(/<row r="(\d+)"/g)].map((m) => Number(m[1])), [1, 2, 3, 4, 6]);
  assert.match(xml, /<dimension ref="A1:D4"\/>/);
  assert.match(pkg.text('xl/worksheets/sheet2.xml'), /<dimension ref="A1:B5"\/>/);
});

test('row heights: at most two decimals, never above 409.5, height 0 is a hidden row', () => {
  const wb = oneSheet((sheet) => {
    setRow(sheet, 0, 14.256);
    setRow(sheet, 1, 18);
    setRow(sheet, 2, 409);
    setRow(sheet, 3, 0);
    setRow(sheet, 4, 33.3333333);
    setRow(sheet, 5, 20);
    sheet.rows[5].h = 500;                            // hand-made: taller than Excel allows
    setRow(sheet, 6, 20);
    sheet.rows[6].h = 'tall';                         // hand-made: not a number
  });
  const xml = unpack(writeXlsx(wb)).text('xl/worksheets/sheet1.xml');
  assert.equal(rowXml(xml, 1), '<row r="1" ht="14.26" customHeight="1"/>');
  assert.equal(rowXml(xml, 2), '<row r="2" ht="18" customHeight="1"/>');
  assert.equal(rowXml(xml, 3), '<row r="3" ht="409" customHeight="1"/>');
  assert.equal(rowXml(xml, 4), '<row r="4" ht="0" hidden="1" customHeight="1"/>');
  assert.equal(rowXml(xml, 5), '<row r="5" ht="33.33" customHeight="1"/>');
  assert.equal(rowXml(xml, 6), '<row r="6" ht="409.5" customHeight="1"/>');
  assert.equal(rowXml(xml, 7), '<row r="7"/>');
  assert.match(xml, /<dimension ref="A1"\/>/);
});

test('cells of a row are written in column order, rows in row order, each cell once', () => {
  const wb = oneSheet((sheet) => {
    for (const c of [30, 2, 11, 0, 27, 1, 10, 26]) put(sheet, 3, c, c);
    put(sheet, 0, 5, 'x');
    put(sheet, 12, 0, 'y');
  }, { cols: [] });
  const xml = unpack(writeXlsx(wb)).text('xl/worksheets/sheet1.xml');
  assert.deepEqual([...xml.matchAll(/<c r="([A-Z]+\d+)"/g)].map((m) => m[1]),
    ['F1', 'A4', 'B4', 'C4', 'K4', 'L4', 'AA4', 'AB4', 'AE4', 'A13']);
  assert.match(xml, /<dimension ref="A1:AE13"\/>/);
  assert.doesNotMatch(xml, /<cols/, 'no column list for a sheet without column widths');
});

test('columns: one <col> each, width = px / 8, at most 255, width 0 is a hidden column', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  assert.ok(pkg.text('xl/worksheets/sheet1.xml').includes('<cols>'
    + '<col min="1" max="1" width="2.75" customWidth="1"/><col min="2" max="2" width="6.25" customWidth="1"/>'
    + '<col min="3" max="3" width="17.5" customWidth="1"/><col min="4" max="4" width="15.5" customWidth="1"/></cols>'));
  assert.ok(pkg.text('xl/worksheets/sheet2.xml').includes('<cols>'
    + '<col min="1" max="1" width="5.75" customWidth="1"/><col min="2" max="2" width="32.75" customWidth="1"/></cols>'));
  const odd = unpack(writeXlsx(oneSheet(null, { cols: [117, 0, 2100, 27.5, 85, 100 / 3] }))).text('xl/worksheets/sheet1.xml');
  assert.ok(odd.includes('<cols><col min="1" max="1" width="14.625" customWidth="1"/>'
    + '<col min="2" max="2" width="0" hidden="1" customWidth="1"/><col min="3" max="3" width="255" customWidth="1"/>'
    + '<col min="4" max="4" width="3.4375" customWidth="1"/><col min="5" max="5" width="10.625" customWidth="1"/>'
    + '<col min="6" max="6" width="4.1667" customWidth="1"/></cols>'), odd);
  assert.match(odd, /<sheetData\/>/);
});

test('merged ranges are listed after the sheet data; their empty cells are written for the frame', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  const xml = pkg.text('xl/worksheets/sheet1.xml');
  assert.ok(xml.includes('</sheetData><mergeCells count="1"><mergeCell ref="B2:C3"/></mergeCells><printOptions'));
  assert.match(cellXml(xml, 'B2'), /^<c r="B2" s="\d+" t="s"><v>4<\/v><\/c>$/);
  for (const ref of ['C2', 'B3', 'C3']) assert.match(cellXml(xml, ref), /^<c r="[BC][23]" s="\d+"\/>$/, ref);
  assert.deepEqual(styleOf(pkg, 1, 'B2').border, { t: 'medium', r: null, b: null, l: 'medium' });
  assert.deepEqual(styleOf(pkg, 1, 'C2').border, { t: 'medium', r: 'medium', b: null, l: null });
  assert.deepEqual(styleOf(pkg, 1, 'B3').border, { t: null, r: null, b: 'medium', l: 'medium' });
  assert.deepEqual(styleOf(pkg, 1, 'C3').border, { t: null, r: 'medium', b: 'medium', l: null });
  for (const ref of ['B2', 'C2', 'B3', 'C3']) assert.equal(styleOf(pkg, 1, ref).fill, 'FF99CC00', ref);
  assert.doesNotMatch(pkg.text('xl/worksheets/sheet2.xml'), /mergeCells/);

  const many = unpack(writeXlsx(oneSheet((sheet) => {
    merge(sheet, 4, 0, 4, 6);
    merge(sheet, 0, 0, 1, 1);
    sheet.merges.push({ r1: 9, c1: 9, r2: 9, c2: 9 });   // hand-made: a merge of one cell is no merge
  }))).text('xl/worksheets/sheet1.xml');
  assert.ok(many.includes('<mergeCells count="2"><mergeCell ref="A5:G5"/><mergeCell ref="A1:B2"/></mergeCells>'));
  assert.match(many, /<dimension ref="A1:G5"\/>/);
});

test('sheet view: grid lines, the first sheet is the selected one, frozen title rows', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  assert.ok(pkg.text('xl/worksheets/sheet1.xml')
    .includes('<sheetViews><sheetView showGridLines="0" tabSelected="1" workbookViewId="0"/></sheetViews>'));
  assert.ok(pkg.text('xl/worksheets/sheet2.xml').includes('<sheetViews><sheetView showGridLines="0" workbookViewId="0">'
    + '<pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/>'
    + '</sheetView></sheetViews>'));
  const lines = oneSheet((sheet) => {
    sheet.view.gridLines = true;
    sheet.view.freezeRows = 1;
  });
  assert.ok(unpack(writeXlsx(lines)).text('xl/worksheets/sheet1.xml').includes('<sheetView tabSelected="1" workbookViewId="0">'
    + '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView>'));
});

test('print set-up: fit to page, A4 portrait, margins of the spec with header and footer 0.3, centred when asked', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  const cover = pkg.text('xl/worksheets/sheet1.xml');
  assert.ok(cover.includes('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'));
  assert.ok(cover.includes('<printOptions horizontalCentered="1"/>'
    + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>'
    + '<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="1"/>'));
  const detail = pkg.text('xl/worksheets/sheet2.xml');
  assert.ok(detail.includes('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'));
  assert.ok(detail.includes('<printOptions horizontalCentered="1"/>'
    + '<pageMargins left="0.394" right="0.394" top="0.394" bottom="0.394" header="0.3" footer="0.3"/>'
    + '<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>'));
  const plain = oneSheet((sheet) => {
    sheet.print.hCenter = false;
    sheet.print.margins = { l: 0.25, r: -1, t: 'x', b: 1 / 3 };   // unusable numbers fall back to the usual margins
  });
  const xml = unpack(writeXlsx(plain)).text('xl/worksheets/sheet1.xml');
  assert.doesNotMatch(xml, /printOptions/);
  assert.ok(xml.includes('<pageMargins left="0.25" right="0.7" top="0.75" bottom="0.3333" header="0.3" footer="0.3"/>'), xml);
  // a wide table can ask for landscape; anything but true stays upright
  const wide = unpack(writeXlsx(oneSheet((sheet) => { sheet.print.landscape = true; }))).text('xl/worksheets/sheet1.xml');
  assert.ok(wide.includes('<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'), wide);
  const odd = unpack(writeXlsx(oneSheet((sheet) => { sheet.print.landscape = 'yes'; }))).text('xl/worksheets/sheet1.xml');
  assert.ok(odd.includes('orientation="portrait"'), odd);
});

// ---------------------------------------------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------------------------------------------

test('styles.xml of a workbook without styles, character by character', () => {
  const pkg = unpack(writeXlsx(oneSheet((sheet) => put(sheet, 0, 0, 1))));
  assert.equal(pkg.text('xl/styles.xml'), `${DECL}<styleSheet xmlns="${NS_MAIN}">`
    + '<fonts count="1"><font><sz val="11"/><name val="맑은 고딕"/><family val="2"/><charset val="129"/></font></fonts>'
    + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
    + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>'
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    + '<dxfs count="0"/>'
    + '<tableStyles count="0" defaultTableStyle="TableStyleMedium9" defaultPivotStyle="PivotStyleLight16"/></styleSheet>');
});

test('every cell points at an existing cell format, and every count attribute is true', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  const styles = pkg.xml('xl/styles.xml');
  assert.deepEqual(styles.children.map((node) => node.name),
    ['numFmts', 'fonts', 'fills', 'borders', 'cellStyleXfs', 'cellXfs', 'cellStyles', 'dxfs', 'tableStyles']);
  for (const [list, item] of [['numFmts', 'numFmt'], ['fonts', 'font'], ['fills', 'fill'], ['borders', 'border'],
    ['cellStyleXfs', 'xf'], ['cellXfs', 'xf'], ['cellStyles', 'cellStyle']]) {
    const node = kid(styles, list);
    assert.equal(Number(node.attrs.count), kids(node, item).length, list);
    assert.equal(node.children.length, kids(node, item).length, list);
  }
  const xfCount = Number(kid(styles, 'cellXfs').attrs.count);
  let cells = 0;
  for (const name of ['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) {
    for (const [, s] of pkg.text(name).matchAll(/<c r="[A-Z]+\d+" s="(\d+)"/g)) {
      cells += 1;
      assert.ok(Number(s) >= 1 && Number(s) < xfCount, `${name}: s="${s}" with ${xfCount} cell formats`);
    }
    assert.doesNotMatch(pkg.text(name), / s="0"/, 'the default format is not written');
  }
  assert.ok(cells >= 15);
  const fonts = kids(kid(styles, 'fonts'), 'font').length;
  const fills = kids(kid(styles, 'fills'), 'fill').length;
  const borders = kids(kid(styles, 'borders'), 'border').length;
  const fmtIds = new Set(['0', '3', '49', ...kids(kid(styles, 'numFmts'), 'numFmt').map((node) => node.attrs.numFmtId)]);
  for (const xf of kids(kid(styles, 'cellXfs'), 'xf')) {
    assert.ok(Number(xf.attrs.fontId) < fonts && Number(xf.attrs.fillId) < fills && Number(xf.attrs.borderId) < borders);
    assert.ok(fmtIds.has(xf.attrs.numFmtId), `number format ${xf.attrs.numFmtId} is not defined`);
    assert.equal(xf.attrs.xfId, '0');
  }
});

test('cell formats: font, fill, border, number format and alignment as the spec says', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  const base = { bold: false, underline: false, size: '11', color: null, name: '맑은 고딕' };

  const a1 = styleOf(pkg, 1, 'A1');
  assert.equal(a1.index, 1);
  assert.equal(a1.fmtCode, '#,##0');
  assert.deepEqual(a1.xf, { numFmtId: '3', fontId: '0', fillId: '0', borderId: '0', xfId: '0', applyNumberFormat: '1', applyAlignment: '1' });
  assert.deepEqual(a1.alignment, { horizontal: 'right', vertical: 'center' });
  assert.deepEqual(a1.font, base);
  assert.equal(a1.fill, null);

  const b1 = styleOf(pkg, 1, 'B1');
  assert.equal(b1.fmtCode, '@');
  assert.equal(b1.numFmtId, '49');
  assert.deepEqual(b1.alignment, { vertical: 'center' });
  assert.deepEqual(b1.border, { t: null, r: null, b: 'medium', l: null });   // the frame of the merge below it
  assert.equal(b1.xf.applyBorder, '1');

  const c1 = styleOf(pkg, 1, 'C1');
  assert.deepEqual(c1.font, { bold: true, underline: true, size: '13', color: 'FFFF0000', name: '맑은 고딕' });
  assert.equal(c1.xf.applyFont, '1');
  assert.equal(c1.fmtCode, 'General');
  assert.equal(c1.xf.applyNumberFormat, undefined);
  assert.deepEqual(c1.alignment, { horizontal: 'center', vertical: 'center' });

  assert.equal(cellXml(pkg.text('xl/worksheets/sheet1.xml'), 'D1'), '<c r="D1" t="s"><v>2</v></c>');   // no style: format 0

  assert.deepEqual(styleOf(pkg, 1, 'A2').alignment, { vertical: 'top', wrapText: '1' });
  assert.deepEqual(styleOf(pkg, 1, 'B2').alignment, { horizontal: 'center', vertical: 'center' });
  assert.equal(styleOf(pkg, 1, 'B2').xf.applyFill, '1');

  assert.equal(styleOf(pkg, 1, 'A4').fmtCode, FMT_DATE);
  assert.equal(styleOf(pkg, 1, 'B4').fmtCode, '#,##0.0"M/D"');
  assert.equal(styleOf(pkg, 1, 'C4').fmtCode, FMT_ACCT);
  assert.equal(styleOf(pkg, 1, 'D4').fmtCode, '##\\)');
  assert.deepEqual(styleOf(pkg, 1, 'D4').font, { ...base, size: '10' });
  assert.deepEqual(['A4', 'B4', 'C4', 'D4'].map((ref) => styleOf(pkg, 1, ref).numFmtId), ['164', '165', '166', '167']);

  const head = styleOf(pkg, 2, 'A1');
  assert.deepEqual(head.font, { ...base, bold: true });
  assert.equal(head.fill, 'FFCCFFCC');
  assert.deepEqual(head.border, { t: 'thin', r: null, b: 'thin', l: null });
  assert.equal(styleOf(pkg, 2, 'B2').index, styleOf(pkg, 2, 'B4').index, 'equal styles share one cell format');
  assert.equal(styleOf(pkg, 2, 'B2').index, styleOf(pkg, 1, 'A1').index, 'also across sheets');

  const styles = pkg.text('xl/styles.xml');
  assert.ok(styles.includes('<numFmts count="4">'
    + '<numFmt numFmtId="164" formatCode="yyyy&quot;년&quot; m&quot;월&quot; d&quot;일&quot;"/>'
    + '<numFmt numFmtId="165" formatCode="#,##0.0&quot;M/D&quot;"/>'
    + '<numFmt numFmtId="166" formatCode="_-* #,##0_-;\\-* #,##0_-;_-* &quot;-&quot;_-;_-@_-"/>'
    + '<numFmt numFmtId="167" formatCode="##\\)"/></numFmts>'), styles);
  assert.ok(styles.includes('<font><b/><u/><sz val="13"/><color rgb="FFFF0000"/><name val="맑은 고딕"/><family val="2"/><charset val="129"/></font>'));
  assert.ok(styles.includes('<fill><patternFill patternType="solid"><fgColor rgb="FF99CC00"/><bgColor indexed="64"/></patternFill></fill>'));
  assert.ok(styles.includes('<border><left style="medium"><color auto="1"/></left><right/>'
    + '<top style="medium"><color auto="1"/></top><bottom/><diagonal/></border>'));
  assert.doesNotMatch(styles, /theme=|<scheme/);
});

test('cell formats are shared: equal styles give one format, whatever the order of their keys', () => {
  const wb = oneSheet((sheet) => {
    for (let r = 0; r < 60; r += 1) {
      put(sheet, r, 0, r, { bold: true, fill: 'FFFF00', h: 'right', fmt: { k: 'int' }, border: { t: 'hair', b: 'hair' } });
      put(sheet, r, 1, r, { border: { b: 'hair', t: 'hair' }, fmt: { k: 'int' }, h: 'right', fill: 'ffff00', bold: true, size: 11, v: 'center' });
      put(sheet, r, 2, r, { underline: false, wrap: false, shrink: false, bold: false });   // says nothing: only "centred"
      put(sheet, r, 3, r);
    }
  });
  const pkg = unpack(writeXlsx(wb));
  const styles = pkg.xml('xl/styles.xml');
  assert.equal(kid(styles, 'cellXfs').attrs.count, '3');
  assert.equal(kid(styles, 'fonts').attrs.count, '2');
  assert.equal(kid(styles, 'fills').attrs.count, '3');
  assert.equal(kid(styles, 'borders').attrs.count, '2');
  assert.equal(kid(styles, 'numFmts'), undefined);
  assert.equal(styleOf(pkg, 1, 'A1').index, 1);
  assert.equal(styleOf(pkg, 1, 'B60').index, 1);
  assert.equal(styleOf(pkg, 1, 'C7').index, 2);
  assert.deepEqual(styleOf(pkg, 1, 'C7').xf, { numFmtId: '0', fontId: '0', fillId: '0', borderId: '0', xfId: '0', applyAlignment: '1' });
  assert.deepEqual(styleOf(pkg, 1, 'C7').alignment, { vertical: 'center' });
  assert.equal(cellXml(pkg.text('xl/worksheets/sheet1.xml'), 'D7'), '<c r="D7"><v>6</v></c>');
});

test('alignment, border kinds and number formats one by one', () => {
  const wb = oneSheet((sheet) => {
    put(sheet, 0, 0, 1, { v: 'top' });
    put(sheet, 0, 1, 1, { v: 'center' });
    put(sheet, 0, 2, 1, { v: 'bottom' });
    put(sheet, 0, 3, 1, { h: 'left', wrap: true, shrink: true });
    put(sheet, 0, 4, 1, { border: { t: 'thin', r: 'medium', b: 'hair', l: 'double' } });
    put(sheet, 0, 5, 1, { fmt: { k: 'general' } });
    put(sheet, 0, 6, 1, { fmt: { k: 'num', d: 2 } });
    put(sheet, 0, 7, 1, { fmt: { k: 'unit', unit: '식', d: 0 } });
    put(sheet, 0, 8, 1, { fmt: { k: 'num', d: 2 }, bold: true });
    put(sheet, 0, 9, 1, { fmt: { k: 'unit', unit: 'a&b<c>', d: 0 } });
    put(sheet, 0, 10, 1, { size: 10.5, color: '004099' });
  }, { cols: [] });
  const pkg = unpack(writeXlsx(wb));
  assert.deepEqual(styleOf(pkg, 1, 'A1').alignment, { vertical: 'top' });
  assert.deepEqual(styleOf(pkg, 1, 'B1').alignment, { vertical: 'center' });
  assert.deepEqual(styleOf(pkg, 1, 'C1').alignment, { vertical: 'bottom' });
  assert.deepEqual(styleOf(pkg, 1, 'D1').alignment, { horizontal: 'left', vertical: 'center', wrapText: '1', shrinkToFit: '1' });
  assert.deepEqual(styleOf(pkg, 1, 'E1').border, { t: 'thin', r: 'medium', b: 'hair', l: 'double' });
  assert.equal(styleOf(pkg, 1, 'F1').numFmtId, '0');
  assert.equal(styleOf(pkg, 1, 'F1').index, styleOf(pkg, 1, 'B1').index, 'General and centred is the plain centred format');
  assert.deepEqual([styleOf(pkg, 1, 'G1').numFmtId, styleOf(pkg, 1, 'G1').fmtCode], ['164', '#,##0.00']);
  assert.deepEqual([styleOf(pkg, 1, 'H1').numFmtId, styleOf(pkg, 1, 'H1').fmtCode], ['165', '#,##0"식"']);
  assert.equal(styleOf(pkg, 1, 'I1').numFmtId, '164', 'one id per distinct code');
  assert.equal(styleOf(pkg, 1, 'J1').fmtCode, '#,##0"a&b<c>"');
  assert.ok(pkg.text('xl/styles.xml').includes('<numFmt numFmtId="166" formatCode="#,##0&quot;a&amp;b&lt;c&gt;&quot;"/>'));
  assert.deepEqual(styleOf(pkg, 1, 'K1').font, { bold: false, underline: false, size: '10.5', color: 'FF004099', name: '맑은 고딕' });
  assert.ok(pkg.text('xl/styles.xml').includes('<border><left style="double"><color auto="1"/></left>'
    + '<right style="medium"><color auto="1"/></right><top style="thin"><color auto="1"/></top>'
    + '<bottom style="hair"><color auto="1"/></bottom><diagonal/></border>'));
});

test('hand-made styles with unusable values are written as if those values were missing', () => {
  const wb = oneSheet((sheet) => {
    for (let c = 0; c < 4; c += 1) put(sheet, 0, c, 1, { bold: true });
    sheet.rows[0].cells[0].s = { color: 'red', fill: '#12', size: 'big', h: 'middle', v: 'up', border: { t: 'thick', x: 'thin' } };
    sheet.rows[0].cells[1].s = { fmt: { k: 'nope' }, size: 5000 };
    sheet.rows[0].cells[2].s = {};
    sheet.rows[0].cells[3].s = { color: '#FF0000', fill: '00ff00' };
  });
  const pkg = unpack(writeXlsx(wb));
  for (const ref of ['A1', 'B1', 'C1']) {
    const style = styleOf(pkg, 1, ref);
    assert.deepEqual(style.xf, { numFmtId: '0', fontId: '0', fillId: '0', borderId: '0', xfId: '0', applyAlignment: '1' }, ref);
    assert.deepEqual(style.alignment, { vertical: 'center' }, ref);
  }
  assert.equal(styleOf(pkg, 1, 'D1').font.color, 'FFFF0000');
  assert.equal(styleOf(pkg, 1, 'D1').fill, 'FF00FF00');
  assert.doesNotMatch(pkg.text('xl/styles.xml'), /rgb="(?![0-9A-F]{8}")/);
});

// ---------------------------------------------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------------------------------------------

test('a picture: one-cell anchor in EMU, embedded through the drawing relationship, bytes unchanged', () => {
  const pkg = unpack(writeXlsx(sampleWorkbook()));
  assert.ok(pkg.text('xl/worksheets/sheet1.xml').endsWith('<drawing r:id="rId1"/></worksheet>'));
  assert.doesNotMatch(pkg.text('xl/worksheets/sheet2.xml'), /<drawing/);
  assert.deepEqual(Array.from(pkg.bytes('xl/media/image1.png')), Array.from(PNG8));
  assert.equal(pkg.text('xl/drawings/drawing1.xml'), `${DECL}<xdr:wsDr`
    + ' xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"'
    + ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
    + '<xdr:oneCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:colOff>38100</xdr:colOff>'
    + '<xdr:row>6</xdr:row><xdr:rowOff>114300</xdr:rowOff></xdr:from><xdr:ext cx="76200" cy="76200"/>'
    + '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Picture 1"/>'
    + '<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>'
    + `<xdr:blipFill><a:blip xmlns:r="${NS_REL}" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>`
    + '<xdr:spPr><a:xfrm><a:off x="247650" y="1647825"/><a:ext cx="76200" cy="76200"/></a:xfrm>'
    + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>');
});

test('pictures: equal bytes are stored once, jpeg gets its own extension, drawings are numbered like their sheets', () => {
  const wb = newWorkbook({ created: CREATED });
  const first = newSheet('첫째', [100, 100]);
  put(first, 0, 0, 1);
  const second = newSheet('둘째', [100, 100]);
  addImage(second, { key: 'logo', mime: 'image/png', bytes: PNG8, r: 0, c: 0, w: 280, h: 27.5 });
  addImage(second, { key: 'photo', mime: 'image/jpeg', bytes: JPEG, r: 2, c: 1, dx: 10, dy: 2, w: 56, h: 56 });
  addImage(second, { key: 'logo-again', mime: 'image/png', bytes: new Uint8Array(PNG8), r: 5, c: 0, w: 8, h: 8 });
  const third = newSheet('셋째', [100]);
  addImage(third, { key: 'other', mime: 'image/png', bytes: PNG16, r: 1, c: 0, w: 16, h: 16 });
  addImage(third, { key: 'seal', mime: 'image/png', bytes: Buffer.from(PNG8), r: 3, c: 0, w: 8, h: 8 });
  wb.sheets.push(first, second, third);
  const pkg = unpack(writeXlsx(wb));
  assert.deepEqual(pkg.names.filter((name) => /drawings|media|worksheets\/_rels/.test(name)), [
    'xl/worksheets/_rels/sheet2.xml.rels', 'xl/worksheets/_rels/sheet3.xml.rels',
    'xl/drawings/drawing2.xml', 'xl/drawings/drawing3.xml',
    'xl/drawings/_rels/drawing2.xml.rels', 'xl/drawings/_rels/drawing3.xml.rels',
    'xl/media/image1.png', 'xl/media/image2.jpeg', 'xl/media/image3.png',
  ]);
  assert.deepEqual(Array.from(pkg.bytes('xl/media/image2.jpeg')), Array.from(JPEG));
  assert.deepEqual(Array.from(pkg.bytes('xl/media/image3.png')), Array.from(PNG16));
  const targets = (name) => kids(pkg.xml(name), 'Relationship').map((node) => `${node.attrs.Id}=${node.attrs.Target}`);
  assert.deepEqual(targets('xl/worksheets/_rels/sheet2.xml.rels'), ['rId1=../drawings/drawing2.xml']);
  assert.deepEqual(targets('xl/worksheets/_rels/sheet3.xml.rels'), ['rId1=../drawings/drawing3.xml']);
  assert.deepEqual(targets('xl/drawings/_rels/drawing2.xml.rels'), ['rId1=../media/image1.png', 'rId2=../media/image2.jpeg']);
  assert.deepEqual(targets('xl/drawings/_rels/drawing3.xml.rels'), ['rId1=../media/image3.png', 'rId2=../media/image1.png']);
  const drawing2 = pkg.text('xl/drawings/drawing2.xml');
  assert.deepEqual([...drawing2.matchAll(/r:embed="(rId\d+)"/g)].map((m) => m[1]), ['rId1', 'rId2', 'rId1']);
  assert.deepEqual([...drawing2.matchAll(/<xdr:cNvPr id="(\d+)" name="([^"]+)"\/>/g)].map((m) => [m[1], m[2]]),
    [['2', 'Picture 1'], ['3', 'Picture 2'], ['4', 'Picture 3']]);
  assert.ok(drawing2.includes('<xdr:ext cx="2667000" cy="261938"/>'), 'fractions of a pixel are rounded to whole EMU');
  assert.ok(drawing2.includes('<xdr:from><xdr:col>1</xdr:col><xdr:colOff>95250</xdr:colOff><xdr:row>2</xdr:row><xdr:rowOff>19050</xdr:rowOff></xdr:from>'));
  assert.doesNotMatch(pkg.text('xl/worksheets/sheet1.xml'), /<drawing/);
  assert.ok(pkg.text('xl/worksheets/sheet3.xml').endsWith('<drawing r:id="rId1"/></worksheet>'));
  const types = pkg.text('[Content_Types].xml');
  assert.ok(types.includes('<Override PartName="/xl/drawings/drawing2.xml"') && types.includes('<Override PartName="/xl/drawings/drawing3.xml"'));
  // an independent reader finds the pictures where the spec put them
  assert.deepEqual(readXlsx(writeXlsx(wb)).images.map((image) => [image.sheet, image.name, image.mime, image.r, image.c, image.bytes.length]), [
    ['둘째', 'image1.png', 'image/png', 0, 0, PNG8.length], ['둘째', 'image2.jpeg', 'image/jpeg', 2, 1, JPEG.length],
    ['둘째', 'image1.png', 'image/png', 5, 0, PNG8.length], ['셋째', 'image3.png', 'image/png', 1, 0, PNG16.length],
    ['셋째', 'image1.png', 'image/png', 3, 0, PNG8.length],
  ]);
});

test('pictures: the kind of file is read from the bytes first, then from the stated type', () => {
  const build = (mime, bytes) => oneSheet((sheet) => addImage(sheet, { key: 'k', mime, bytes, r: 0, c: 0, w: 8, h: 8 }));
  assert.ok(unpack(writeXlsx(build('image/jpg', JPEG))).has('xl/media/image1.jpeg'));
  assert.ok(unpack(writeXlsx(build('application/octet-stream', PNG8))).has('xl/media/image1.png'));
  assert.ok(unpack(writeXlsx(build('image/png', JPEG))).has('xl/media/image1.jpeg'), 'the bytes win over the label');
  assert.ok(unpack(writeXlsx(build('image/png', Uint8Array.of(1, 2, 3)))).has('xl/media/image1.png'), 'unknown bytes: the label decides');
  assert.ok(unpack(writeXlsx(build('IMAGE/JPEG', Uint8Array.of(1, 2, 3)))).has('xl/media/image1.jpeg'));
  const gif = Uint8Array.from('GIF89a', (ch) => ch.charCodeAt(0));
  throwsKorean(() => writeXlsx(build('image/gif', gif)), /그림/);
  throwsKorean(() => writeXlsx(build('image/png', new Uint8Array(0))), /그림/);
  const noBytes = JSON.parse(JSON.stringify(build('image/png', PNG8)));
  throwsKorean(() => writeXlsx(noBytes), /그림/);
});

test('pictures: an offset larger than its cell moves the anchor to the cell the corner really lies in', () => {
  const wb = oneSheet((sheet) => {
    setRow(sheet, 0, 15);                             // 20 px
    setRow(sheet, 1, 30);                             // 40 px; row 3 is not in the spec: 16.5 pt = 22 px
    addImage(sheet, { key: 'a', mime: 'image/png', bytes: PNG8, r: 0, c: 0, dx: 60, dy: 70, w: 8, h: 8 });
    addImage(sheet, { key: 'b', mime: 'image/png', bytes: PNG8, r: 0, c: 0, dx: 50, dy: 20, w: 8, h: 8 });
    addImage(sheet, { key: 'c', mime: 'image/png', bytes: PNG8, r: 0, c: 2, dx: 250, dy: 0, w: 8, h: 8 });
  }, { cols: [50, 0, 100] });
  const anchors = [...unpack(writeXlsx(wb)).text('xl/drawings/drawing1.xml')
    .matchAll(/<xdr:col>(\d+)<\/xdr:col><xdr:colOff>(\d+)<\/xdr:colOff><xdr:row>(\d+)<\/xdr:row><xdr:rowOff>(\d+)<\/xdr:rowOff>.*?<a:off x="(\d+)" y="(\d+)"\/>/g)]
    .map((m) => m.slice(1).map(Number));
  assert.deepEqual(anchors, [
    [2, 10 * 9525, 2, 10 * 9525, 60 * 9525, 70 * 9525],
    [2, 0, 1, 0, 50 * 9525, 20 * 9525],
    [5, 6 * 9525, 0, 0, 300 * 9525, 0],              // columns beyond the list are 72 px wide
  ]);
});

// ---------------------------------------------------------------------------------------------------------------
// What the writer refuses
// ---------------------------------------------------------------------------------------------------------------

test('a workbook without sheets, or with sheet names Excel refuses, is an Error with a Korean message', () => {
  throwsKorean(() => writeXlsx(newWorkbook({ created: CREATED })), /시트/);
  throwsKorean(() => writeXlsx(null), /시트/);
  throwsKorean(() => writeXlsx({}), /시트/);
  const named = (name) => {
    const wb = oneSheet((sheet) => put(sheet, 0, 0, 1));
    wb.sheets[0].name = name;
    return wb;
  };
  for (const name of ['', 'a'.repeat(32), 'a[b', 'a]b', 'a:b', 'a*b', 'a?b', 'a/b', 'a\\b', "'a", "a'", 'a\u0001b', 'a\nb', 42, null]) {
    throwsKorean(() => writeXlsx(named(name)), /시트 이름/);
  }
  for (const name of ['a'.repeat(31), '견적갑', "it's", 'A & B <1> "x"', 'a b.c-d_e(1)']) {
    assert.doesNotThrow(() => writeXlsx(named(name)), name);
  }
  const wb = sampleWorkbook();
  wb.sheets[1].name = '가';
  throwsKorean(() => writeXlsx(wb), /시트 이름.*겹/);
  const cased = newWorkbook({ created: CREATED });
  cased.sheets.push(newSheet('Total'), newSheet('TOTAL'));
  throwsKorean(() => writeXlsx(cased), /시트 이름.*겹/);
});

test('sheet names are escaped where they appear', () => {
  const wb = oneSheet((sheet) => {
    put(sheet, 0, 0, 1);
    sheet.print.area = { r1: 0, c1: 0, r2: 1, c2: 1 };
  }, { name: 'A & B <1> "x"' });
  const pkg = unpack(writeXlsx(wb));
  assert.ok(pkg.text('xl/workbook.xml').includes('<sheet name="A &amp; B &lt;1&gt; &quot;x&quot;" sheetId="1" r:id="rId1"/>'));
  assert.ok(pkg.text('xl/workbook.xml').includes('<definedName name="_xlnm.Print_Area" localSheetId="0">\'A &amp; B &lt;1&gt; "x"\'!$A$1:$B$2</definedName>'));
  assert.ok(pkg.text('docProps/app.xml').includes('<vt:lpstr>A &amp; B &lt;1&gt; "x"</vt:lpstr>'));
  assert.equal(readXlsx(writeXlsx(wb)).sheets[0].name, 'A & B <1> "x"');
});

test('cells or merges outside the sheet, and merges that overlap, are an Error with a Korean message', () => {
  const broken = (change) => {
    const wb = oneSheet((sheet) => put(sheet, 0, 0, 1));
    change(wb.sheets[0]);
    return wb;
  };
  throwsKorean(() => writeXlsx(broken((sheet) => { sheet.rows[0].cells[16384] = { v: 1, f: null, s: null }; })), /셀/);
  throwsKorean(() => writeXlsx(broken((sheet) => { sheet.rows[0].cells.x = { v: 1, f: null, s: null }; })), /셀/);
  throwsKorean(() => writeXlsx(broken((sheet) => { sheet.rows[1048576] = { h: 15, cells: {} }; })), /행/);
  throwsKorean(() => writeXlsx(broken((sheet) => { sheet.cols = new Array(16385).fill(10); })), /열/);
  throwsKorean(() => writeXlsx(broken((sheet) => { sheet.merges.push({ r1: 0, c1: 0, r2: 1, c2: 1 }, { r1: 1, c1: 1, r2: 2, c2: 2 }); })), /병합/);
  throwsKorean(() => writeXlsx(broken((sheet) => { sheet.merges.push({ r1: 2, c1: 0, r2: 1, c2: 1 }); })), /병합/);
  throwsKorean(() => writeXlsx(broken((sheet) => { sheet.merges.push({ r1: 0, c1: 0, r2: 0, c2: 16384 }); })), /병합/);
  throwsKorean(() => writeXlsx(broken((sheet) => { sheet.merges.push({ r1: 0, c1: 0, r2: 0.5, c2: 1 }); })), /병합/);
  assert.doesNotThrow(() => writeXlsx(broken((sheet) => { sheet.rows[1048575] = { h: 15, cells: { 16383: { v: 1, f: null, s: null } } }; })));
});

// ---------------------------------------------------------------------------------------------------------------
// The module itself
// ---------------------------------------------------------------------------------------------------------------

test('the module is pure: only the three allowed imports, no browser or Node objects, no console', () => {
  const source = readFileSync(WRITER_FILE, 'utf8');
  const imports = [...source.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+'([^']+)'/gm)].map((m) => m[1]).sort();
  assert.deepEqual(imports, ['../sheet/fmt.js', '../sheet/spec.js', '../vendor/fflate.js']);
  assert.doesNotMatch(source, /\bimport\s*\(/);
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const word of ['window', 'document', 'DOMParser', 'Blob', 'fetch', 'localStorage', 'navigator', 'process', 'Buffer',
    'require', 'console', 'alert', 'confirm', 'prompt', 'eval', 'Function', 'Date.now', 'Math.random', 'TextEncoder']) {
    assert.doesNotMatch(code, new RegExp(`(?<![.\\w'])${word.replace('.', '\\.')}\\b(?!')`), `${word} is used`);
  }
  assert.doesNotMatch(source, /\r/);
  assert.ok(source.endsWith('\n'));
});

test('a larger sheet (3,000 rows) is written whole and reads back', () => {
  const wb = oneSheet((sheet) => {
    for (let r = 0; r < 3000; r += 1) {
      put(sheet, r, 0, r + 1, { fmt: { k: 'paren' }, h: 'right', size: 10 });
      put(sheet, r, 1, `시험 품목 ${r % 40}`, { wrap: true, border: { t: 'hair', b: 'hair' } });
      put(sheet, r, 2, 2.5, { fmt: { k: 'unit', unit: 'EA', d: 1 }, h: 'center' });
      put(sheet, r, 3, 300, { fmt: { k: 'int' }, h: 'right' });
      putFormula(sheet, r, 4, `D${r + 1}*C${r + 1}`, 750, { fmt: { k: 'int' }, h: 'right' });
    }
  }, { cols: [46, 262, 62, 85, 140] });
  const bytes = writeXlsx(wb);
  const pkg = unpack(bytes);
  assert.equal(pkg.text('xl/worksheets/sheet1.xml').split('<row ').length - 1, 3000);
  assert.match(pkg.text('xl/sharedStrings.xml'), /count="3000" uniqueCount="40"/);
  assert.equal(pkg.xml('xl/styles.xml').children.find((node) => node.name === 'cellXfs').attrs.count, '5');
  const back = readXlsx(bytes).sheets[0];
  assert.equal(back.maxRow, 2999);
  assert.equal(rawCell(back, 2999, 4).f, 'D3000*C3000');
  assert.equal(rawCell(back, 2999, 4).v, 750);
  assert.equal(rawCell(back, 2999, 1).v, '시험 품목 39');
});

test('an independent reader (xlsx/read.js) returns what was written', () => {
  const raw = readXlsx(writeXlsx(sampleWorkbook()));
  assert.equal(raw.application, XLSX_APPLICATION);
  assert.equal(raw.date1904, false);
  assert.deepEqual(raw.sheets.map((sheet) => sheet.name), ['가', '내역 서']);
  const [a, b] = raw.sheets;
  const cell = (sheet, r, c) => {
    const found = rawCell(sheet, r, c);
    return found ? [found.v, found.f, found.fmtCode] : null;
  };
  assert.deepEqual(cell(a, 0, 0), [3, null, '#,##0']);
  assert.deepEqual(cell(a, 0, 1), ['=SUM(A1)', null, '@']);
  assert.deepEqual(cell(a, 0, 2), ['ab', null, 'General']);
  assert.deepEqual(cell(a, 0, 3), [' 앞뒤 공백 ', null, 'General']);
  assert.deepEqual(cell(a, 1, 0), ['줄\n바꿈', null, 'General']);
  assert.deepEqual(cell(a, 1, 1), ['병합 & <글>', null, 'General']);
  assert.deepEqual(cell(a, 3, 0), [46359, null, FMT_DATE]);
  assert.equal(rawCell(a, 3, 0).isDate, true);
  assert.deepEqual(cell(a, 3, 1), [2.5, null, '#,##0.0"M/D"']);
  assert.deepEqual(cell(a, 3, 2), [0, null, FMT_ACCT]);
  assert.deepEqual(cell(a, 3, 3), [1, null, '##\\)']);
  assert.deepEqual(a.merges, [{ r1: 1, c1: 1, r2: 2, c2: 2 }]);
  assert.deepEqual(cell(b, 1, 1), [3000, "'가'!A1*1000", '#,##0']);
  assert.deepEqual(cell(b, 2, 1), ['합계 : 3,000원', '"합계 : "&TEXT(B2,"#,##0")&"원"', 'General']);
  assert.deepEqual(cell(b, 3, 1), [3000, 'IF(B2<>0,B2,0)', '#,##0']);
  assert.deepEqual(cell(b, 4, 1), [1234.5, null, 'General']);
  assert.equal(raw.images.length, 1);
  assert.deepEqual([raw.images[0].sheet, raw.images[0].name, raw.images[0].mime, raw.images[0].r, raw.images[0].c],
    ['가', 'image1.png', 'image/png', 6, 1]);
  assert.deepEqual(Array.from(raw.images[0].bytes), Array.from(PNG8));
});

// ---------------------------------------------------------------------------------------------------------------
// Outside programs
// ---------------------------------------------------------------------------------------------------------------

test('xmllint accepts every XML part', { skip: HAS_XMLLINT ? false : 'xmllint is not installed' }, () => {
  const wb = sampleWorkbook();
  put(wb.sheets[0], 8, 0, '\u0000\u000B <&> "q" \uD83D \uD83D\uDE00 _x0041_', { fmt: { k: 'unit', unit: 'a&b<c>', d: 0 } });
  wb.sheets[0].name = 'A & B <1> "x"';
  const pkg = unpack(writeXlsx(wb));
  let checked = 0;
  for (const name of pkg.names) {
    if (name.endsWith('.png')) continue;
    const done = spawnSync('xmllint', ['--noout', '-'], { input: pkg.bytes(name), encoding: 'utf8', timeout: 30_000 });
    assert.equal(done.status, 0, `${name}: ${done.stderr}`);
    assert.equal(done.stderr, '', name);
    checked += 1;
  }
  assert.equal(checked, SAMPLE_PARTS.length - 1);
});

const OPENPYXL_SCRIPT = `
import json, sys, warnings
warnings.simplefilter('always')
import openpyxl
try:
    import PIL
    has_pil = True
except ImportError:
    has_pil = False
path = sys.argv[1]
book = openpyxl.load_workbook(path)
cached = openpyxl.load_workbook(path, data_only=True)
out = {'sheets': book.sheetnames, 'cells': {}, 'cached': {}, 'formats': {}, 'merges': {}, 'widths': {}, 'heights': {},
       'area': {}, 'titles': {}, 'page': {}, 'margins': {}, 'view': {}, 'images': {}, 'look': {}}
for ws in book.worksheets:
    name = ws.title
    cells = [c for row in ws.iter_rows() for c in row if c.value is not None]
    out['cells'][name] = {c.coordinate: [c.data_type, c.value] for c in cells}
    out['cached'][name] = {c.coordinate: cached[name][c.coordinate].value for c in cells if c.data_type == 'f'}
    out['formats'][name] = {c.coordinate: c.number_format for c in cells}
    out['merges'][name] = sorted(str(r) for r in ws.merged_cells.ranges)
    out['widths'][name] = {k: [d.width, bool(d.customWidth)] for k, d in sorted(ws.column_dimensions.items())}
    out['heights'][name] = {str(k): d.height for k, d in sorted(ws.row_dimensions.items()) if d.height is not None}
    out['area'][name] = ws.print_area
    out['titles'][name] = ws.print_title_rows
    setup = ws.page_setup
    out['page'][name] = [bool(ws.sheet_properties.pageSetUpPr.fitToPage), setup.fitToWidth, setup.fitToHeight,
                         setup.paperSize, setup.orientation, bool(ws.print_options.horizontalCentered)]
    m = ws.page_margins
    out['margins'][name] = [m.left, m.right, m.top, m.bottom, m.header, m.footer]
    out['view'][name] = [bool(ws.sheet_view.showGridLines), ws.freeze_panes]
    if has_pil:
        out['images'][name] = [[i.anchor._from.col, i.anchor._from.colOff, i.anchor._from.row, i.anchor._from.rowOff,
                                i.anchor.ext.cx, i.anchor.ext.cy, i.format.lower(), i.width, i.height] for i in ws._images]
    else:
        out['images'][name] = None
first, second = book.worksheets
c1 = first['C1']
out['look']['C1'] = [c1.font.name, c1.font.sz, bool(c1.font.b), c1.font.u, c1.font.color.rgb,
                     c1.alignment.horizontal, c1.alignment.vertical]
a1 = first['A1']
out['look']['A1'] = [a1.font.name, a1.font.sz, bool(a1.font.b), a1.font.u, a1.font.color, a1.alignment.horizontal]
a2 = first['A2']
out['look']['A2'] = [bool(a2.alignment.wrap_text), a2.alignment.vertical, a2.border.right.style]
b1 = first['B1']
out['look']['B1'] = [b1.border.top.style, b1.border.right.style, b1.border.bottom.style, b1.border.left.style]
b2 = first['B2']
out['look']['B2'] = [b2.fill.fill_type, b2.fill.fgColor.rgb, b2.border.top.style, b2.border.left.style]
d1 = first['D1']
out['look']['D1'] = [d1.style_id, d1.alignment.vertical, d1.fill.fill_type]
head = second['A1']
out['look']['head'] = [head.fill.fgColor.rgb, bool(head.font.b), head.border.top.style, head.border.bottom.style,
                       head.border.left.style, head.alignment.horizontal, head.alignment.vertical]
p = book.properties
out['props'] = [p.title, p.creator, p.lastModifiedBy, str(p.created), str(p.modified)]
json.dump(out, sys.stdout, ensure_ascii=False, default=str)
`;

test('openpyxl loads the workbook and reports the same content', { skip: HAS_OPENPYXL ? false : 'python3 with openpyxl is not installed' }, (t) => {
  const dir = workDir();
  try {
    const file = join(dir, 'sample.xlsx');
    writeFileSync(file, writeXlsx(sampleWorkbook()));
    const done = spawnSync('python3', ['-I', '-c', OPENPYXL_SCRIPT, file], { encoding: 'utf8', timeout: 60_000 });
    assert.equal(done.status, 0, done.stderr);
    assert.equal(done.stderr, '', 'openpyxl has nothing to warn about');
    const got = JSON.parse(done.stdout);

    assert.deepEqual(got.sheets, ['가', '내역 서']);
    assert.deepEqual(got.cells['가'], {
      A1: ['n', 3], B1: ['s', '=SUM(A1)'], C1: ['s', 'ab'], D1: ['s', ' 앞뒤 공백 '],
      A2: ['s', '줄\n바꿈'], B2: ['s', '병합 & <글>'],
      A4: ['d', '2026-12-03 00:00:00'], B4: ['n', 2.5], C4: ['n', 0], D4: ['n', 1],
    });
    assert.deepEqual(got.cells['내역 서'], {
      A1: ['s', 'NO'], B2: ['f', "='가'!A1*1000"], B3: ['f', '="합계 : "&TEXT(B2,"#,##0")&"원"'],
      B4: ['f', '=IF(B2<>0,B2,0)'], B5: ['n', 1234.5],
    });
    assert.deepEqual(got.cached['내역 서'], { B2: 3000, B3: '합계 : 3,000원', B4: 3000 });
    assert.deepEqual(got.formats['가'], {
      A1: '#,##0', B1: '@', C1: 'General', D1: 'General', A2: 'General', B2: 'General',
      A4: FMT_DATE, B4: '#,##0.0"M/D"', C4: FMT_ACCT, D4: '##\\)',
    });
    assert.deepEqual(got.formats['내역 서'], { A1: 'General', B2: '#,##0', B3: 'General', B4: '#,##0', B5: 'General' });
    assert.deepEqual(got.merges, { 가: ['B2:C3'], '내역 서': [] });
    assert.deepEqual(got.widths['가'], { A: [2.75, true], B: [6.25, true], C: [17.5, true], D: [15.5, true] });
    assert.deepEqual(got.widths['내역 서'], { A: [5.75, true], B: [32.75, true] });
    assert.deepEqual(got.heights['가'], { 1: 15, 2: 45, 3: 22.5, 4: 14.25, 6: 7.5 });
    assert.deepEqual(got.heights['내역 서'], { 1: 30, 2: 24.75, 3: 15, 4: 15, 5: 15 });
    assert.deepEqual(got.area, { 가: "'가'!$B$2:$D$8", '내역 서': "'내역 서'!$A$1:$G$13" });
    assert.deepEqual(got.titles, { 가: null, '내역 서': '$1:$2' });
    assert.deepEqual(got.page, { 가: [true, 1, 1, 9, 'portrait', true], '내역 서': [true, 1, 0, 9, 'portrait', true] });
    assert.deepEqual(got.margins, { 가: [0.7, 0.7, 0.75, 0.75, 0.3, 0.3], '내역 서': [0.394, 0.394, 0.394, 0.394, 0.3, 0.3] });
    assert.deepEqual(got.view, { 가: [false, null], '내역 서': [false, 'A3'] });
    assert.deepEqual(got.look.C1, ['맑은 고딕', 13, true, 'single', 'FFFF0000', 'center', 'center']);
    assert.deepEqual(got.look.A1, ['맑은 고딕', 11, false, null, null, 'right']);
    assert.deepEqual(got.look.A2, [true, 'top', 'medium']);
    assert.deepEqual(got.look.B1, [null, null, 'medium', null]);
    // (openpyxl gives the first cell of a merge the right and bottom line of its last cell: only top and left are compared)
    assert.deepEqual(got.look.B2, ['solid', 'FF99CC00', 'medium', 'medium']);
    assert.deepEqual(got.look.D1, [0, null, null], 'a cell without a style has the plain format');
    assert.deepEqual(got.look.head, ['FFCCFFCC', true, 'thin', 'thin', null, 'center', 'center']);
    assert.deepEqual(got.props, ['시험 견적서', '주식회사 예시기계', '주식회사 예시기계', '2026-12-03 09:00:00', '2026-12-03 09:00:00']);
    if (got.images['가'] === null) {
      t.diagnostic('Pillow is not installed: openpyxl could not look at the picture');
    } else {
      assert.deepEqual(got.images, { 가: [[1, 38100, 6, 114300, 76200, 76200, 'png', 8, 8]], '내역 서': [] });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('LibreOffice converts the workbook to a PDF', { skip: HAS_SOFFICE ? false : 'soffice (LibreOffice) is not installed' }, (t) => {
  const dir = workDir();
  try {
    const file = join(dir, 'sample.xlsx');
    writeFileSync(file, writeXlsx(sampleWorkbook()));
    const profile = pathToFileURL(join(dir, 'profile')).href;
    const done = spawnSync('soffice', [`-env:UserInstallation=${profile}`, '--headless', '--norestore',
      '--convert-to', 'pdf', '--outdir', dir, file], {
      encoding: 'utf8', timeout: 60_000, env: { ...process.env, HOME: process.env.HOME || dir },
    });
    assert.equal(done.error, undefined, String(done.error));
    assert.equal(done.status, 0, done.stderr || done.stdout);
    const pdf = readFileSync(join(dir, 'sample.pdf'));
    assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(pdf.length > 2000, `the PDF has only ${pdf.length} bytes`);
    if (HAS_PDFINFO) {
      const info = spawnSync('pdfinfo', [join(dir, 'sample.pdf')], { encoding: 'utf8', timeout: 30_000 });
      assert.equal(info.status, 0, info.stderr);
      // one page per sheet: both print areas are fitted to one page
      assert.match(info.stdout, /^Pages:\s+2$/m);
      assert.match(info.stdout, /^Page size:\s+595\.\d* x 841\.\d* pts \(A4\)/m);
    } else {
      t.diagnostic('pdfinfo is not installed: the page count was not checked');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
