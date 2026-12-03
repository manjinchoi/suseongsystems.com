// Reader tests (xlsx/xml.js, xlsx/read.js).
// Every workbook here is put together from literal XML and zipped inside the test, in the dialects of different
// producers, so the reader is checked against the file format itself and not against our own writer.
// All names and numbers are invented sample data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from '../../../quote/js/vendor/fflate.js';
import { parseXml, scanXml, XlsxError as XmlModuleError } from '../../../quote/js/xlsx/xml.js';
import { readXlsx, rawCell, XlsxError } from '../../../quote/js/xlsx/read.js';

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const NS_MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const NS_XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_CHART = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

const FMT_ACCT = '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-';
const FMT_DATE_KO = 'yyyy"년"\\ m"월"\\ d"일";@';
const FMT_MD = '#,##0"M/D"';
const PNG = Uint8Array.of(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4);
const JPEG = Uint8Array.of(0xFF, 0xD8, 0xFF, 0xE0, 5, 6, 7, 8);

const MESSAGES = {
  'not-zip': '엑셀(.xlsx) 파일이 아닙니다.',
  encrypted: '암호가 걸렸거나 옛 형식(.xls)인 파일입니다. 엑셀에서 .xlsx로 다시 저장한 뒤 가져오세요.',
  'too-large': '파일이 너무 큽니다.',
  'no-workbook': '엑셀 통합문서를 찾지 못했습니다.',
  'bad-xml': '파일 내용이 깨져 있어 읽지 못했습니다.',
};

// ---------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------

/** Text -> XML attribute value / element text. */
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** { 'xl/workbook.xml': '<xml…>' | Uint8Array | [Uint8Array, zipOptions] } -> xlsx bytes (same bytes on every run). */
function zip(files) {
  const entries = {};
  for (const [name, content] of Object.entries(files)) {
    entries[name] = typeof content === 'string' ? strToU8(content) : content;
  }
  return zipSync(entries, { level: 6, mtime: new Date(2026, 11, 3) });
}

const CONTENT_TYPE = {
  workbook: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  sheet: 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml',
  chartsheet: 'application/vnd.openxmlformats-officedocument.spreadsheetml.chartsheet+xml',
  styles: 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml',
  strings: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml',
  calcChain: 'application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml',
  theme: 'application/vnd.openxmlformats-officedocument.theme+xml',
  drawing: 'application/vnd.openxmlformats-officedocument.drawing+xml',
  chart: 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
  app: 'application/vnd.openxmlformats-officedocument.extended-properties+xml',
};

/** [Content_Types].xml for the given parts ({ 'xl/workbook.xml': 'workbook', … }). */
function contentTypes(parts) {
  const overrides = Object.entries(parts)
    .map(([name, kind]) => `<Override PartName="/${name}" ContentType="${CONTENT_TYPE[kind]}"/>`).join('');
  return `${DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'
    + `<Default Extension="jpeg" ContentType="image/jpeg"/>${overrides}</Types>`;
}

function rel(id, type, target, extra = '') {
  return `<Relationship Id="${id}" Type="${NS_REL}/${type}" Target="${target}"${extra}/>`;
}

function rels(...items) {
  return `${DECL}<Relationships xmlns="${NS_PKG_REL}">${items.join('')}</Relationships>`;
}

/** The smallest package that is still a workbook: one sheet, nothing else unless asked for. */
function tinyPackage(sheetXml, { styles = null, strings = null, workbookInner = '' } = {}) {
  const parts = { 'xl/workbook.xml': 'workbook', 'xl/worksheets/sheet1.xml': 'sheet' };
  const bookRels = [rel('rId1', 'worksheet', 'worksheets/sheet1.xml')];
  const files = {
    '_rels/.rels': rels(rel('rId1', 'officeDocument', 'xl/workbook.xml')),
    'xl/workbook.xml': `${DECL}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">${workbookInner}`
      + '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/worksheets/sheet1.xml': sheetXml,
  };
  if (styles !== null) {
    parts['xl/styles.xml'] = 'styles';
    bookRels.push(rel('rId2', 'styles', 'styles.xml'));
    files['xl/styles.xml'] = styles;
  }
  if (strings !== null) {
    parts['xl/sharedStrings.xml'] = 'strings';
    bookRels.push(rel('rId3', 'sharedStrings', 'sharedStrings.xml'));
    files['xl/sharedStrings.xml'] = strings;
  }
  files['xl/_rels/workbook.xml.rels'] = rels(...bookRels);
  files['[Content_Types].xml'] = contentTypes(parts);
  return files;
}

/** A worksheet part around the given <row> elements (or other sheetData content). */
function sheetXml(rows, after = '') {
  return `${DECL}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheetData>${rows}</sheetData>${after}</worksheet>`;
}

/** A styles part whose cell formats 1..n use the given number-format ids; `custom` maps id -> format code. */
function stylesXml(numFmtIds, custom = {}) {
  const numFmts = Object.entries(custom)
    .map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`).join('');
  const xf = (id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`;
  return `${DECL}<styleSheet xmlns="${NS_MAIN}">`
    + (numFmts ? `<numFmts count="${Object.keys(custom).length}">${numFmts}</numFmts>` : '')
    + '<fonts count="1"><font><sz val="11"/><name val="맑은 고딕"/></font></fonts>'
    + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
    + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${numFmtIds.length + 1}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
    + `${numFmtIds.map(xf).join('')}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="표준" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
}

/** 'H32' -> the cell at that address (addresses read better than indexes in the assertions). */
function at(sheet, ref) {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  let col = 0;
  for (const ch of m[1]) col = col * 26 + ch.charCodeAt(0) - 64;
  return rawCell(sheet, Number(m[2]) - 1, col - 1);
}

/** Runs fn and returns what it threw; fails when it returned normally. */
function thrown(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  return assert.fail('expected the call to throw');
}

/** The XlsxError code fn fails with; anything else thrown fails the test. */
function codeOf(fn) {
  const err = thrown(fn);
  assert.ok(err instanceof XlsxError, `expected an XlsxError, got ${err && err.stack ? err.stack : err}`);
  assert.equal(err.message, MESSAGES[err.code]);
  return err.code;
}

/** Offset of the zip directory record of an entry. */
function directoryOffset(bytes, entryName) {
  const name = strToU8(entryName);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = bytes.length - 46; i >= 0; i -= 1) {
    if (view.getUint32(i, true) !== 0x02014b50 || view.getUint16(i + 28, true) !== name.length) continue;
    if (name.every((b, k) => bytes[i + 46 + k] === b)) return i;
  }
  throw new Error(`no zip directory record for ${entryName}`);
}

/** Makes the zip directory claim another unpacked size for an entry (the packed data stays as it is). */
function declareSize(bytes, entryName, size) {
  const out = bytes.slice();
  new DataView(out.buffer).setUint32(directoryOffset(out, entryName) + 24, size, true);
  return out;
}

/** Makes the zip directory claim another packed size for an entry. */
function declarePackedSize(bytes, entryName, size) {
  const out = bytes.slice();
  new DataView(out.buffer).setUint32(directoryOffset(out, entryName) + 20, size, true);
  return out;
}

/** Offset of the packed data of an entry. */
function dataOffset(bytes, entryName) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const local = view.getUint32(directoryOffset(bytes, entryName) + 42, true);
  return local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
}

/** Breaks the packed data of an entry: the first block gets a type that does not exist in DEFLATE. */
function breakEntry(bytes, entryName) {
  const out = bytes.slice();
  out[dataOffset(out, entryName)] = 0x07;
  return out;
}

/** Makes the local header and the zip directory both claim another unpacked size for an entry (data unchanged). */
function declareSizeEverywhere(bytes, entryName, size) {
  const out = declareSize(bytes, entryName, size);
  const view = new DataView(out.buffer);
  view.setUint32(view.getUint32(directoryOffset(out, entryName) + 42, true) + 22, size, true);
  return out;
}

/** The entries of a zip written by zipSync (no ZIP64 fields, no data descriptors), with their packed data. */
function zipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (view.getUint32(end, true) !== 0x06054b50) end -= 1;
  const entries = [];
  for (let i = 0, at = view.getUint32(end + 16, true); i < view.getUint16(end + 10, true); i += 1) {
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const packedSize = view.getUint32(at + 20, true);
    entries.push({
      flags: view.getUint16(at + 8, true),
      method: view.getUint16(at + 10, true),
      stamp: view.getUint32(at + 12, true),
      crc: view.getUint32(at + 16, true),
      packedSize,
      size: view.getUint32(at + 24, true),
      name: bytes.slice(at + 46, at + 46 + nameLength),
      data: bytes.slice(start, start + packedSize),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

/**
 * The same entries written again the way other zip writers do it.
 * zip64: 'local' | 'central' | 'all' — sizes (and offsets) given as 0xFFFFFFFF with the real values in a ZIP64
 *   extra field: in the local headers, in the zip directory (without a ZIP64 end record), or in both (with one);
 * descriptors: CRC and sizes left out of the local headers (flag bit 3) and written after the packed data;
 * tail: { entryName: bytes } added after the packed data of that entry (its packed size includes them).
 */
function rezip(bytes, { zip64 = '', descriptors = false, tail = {} } = {}) {
  const local64 = zip64 === 'local' || zip64 === 'all';
  const central64 = zip64 === 'central' || zip64 === 'all';
  const chunks = [];
  let offset = 0;
  const put = (part) => {
    chunks.push(part);
    offset += part.length;
  };
  const record = (size, fill) => {
    const part = new Uint8Array(size);
    fill(new DataView(part.buffer));
    return part;
  };
  const u64 = (view, at, value) => {
    view.setUint32(at, value % 0x100000000, true);
    view.setUint32(at + 4, Math.floor(value / 0x100000000), true);
  };
  const directory = [];
  for (const original of zipEntries(bytes)) {
    const extraData = tail[new TextDecoder().decode(original.name)];
    const entry = { ...original };
    if (extraData) {
      entry.data = new Uint8Array(original.data.length + extraData.length);
      entry.data.set(original.data);
      entry.data.set(extraData, original.data.length);
      entry.packedSize = entry.data.length;
    }
    const at = offset;
    const flags = entry.flags | (descriptors ? 8 : 0);
    const extra = !local64 ? new Uint8Array(0) : record(20, (v) => {
      v.setUint16(0, 1, true);
      v.setUint16(2, 16, true);
      u64(v, 4, descriptors ? 0 : entry.size);
      u64(v, 12, descriptors ? 0 : entry.packedSize);
    });
    put(record(30, (v) => {
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(4, 45, true);
      v.setUint16(6, flags, true);
      v.setUint16(8, entry.method, true);
      v.setUint32(10, entry.stamp, true);
      v.setUint32(14, descriptors ? 0 : entry.crc, true);
      v.setUint32(18, local64 ? 0xFFFFFFFF : (descriptors ? 0 : entry.packedSize), true);
      v.setUint32(22, local64 ? 0xFFFFFFFF : (descriptors ? 0 : entry.size), true);
      v.setUint16(26, entry.name.length, true);
      v.setUint16(28, extra.length, true);
    }));
    put(entry.name);
    put(extra);
    put(entry.data);
    if (descriptors) {
      put(record(local64 ? 24 : 16, (v) => {
        v.setUint32(0, 0x08074b50, true);
        v.setUint32(4, entry.crc, true);
        if (local64) {
          u64(v, 8, entry.packedSize);
          u64(v, 16, entry.size);
        } else {
          v.setUint32(8, entry.packedSize, true);
          v.setUint32(12, entry.size, true);
        }
      }));
    }
    directory.push({ ...entry, flags, at });
  }
  const start = offset;
  for (const entry of directory) {
    const extra = !central64 ? new Uint8Array(0) : record(28, (v) => {
      v.setUint16(0, 1, true);
      v.setUint16(2, 24, true);
      u64(v, 4, entry.size);
      u64(v, 12, entry.packedSize);
      u64(v, 20, entry.at);
    });
    put(record(46, (v) => {
      v.setUint32(0, 0x02014b50, true);
      v.setUint16(4, 45, true);
      v.setUint16(6, 45, true);
      v.setUint16(8, entry.flags, true);
      v.setUint16(10, entry.method, true);
      v.setUint32(12, entry.stamp, true);
      v.setUint32(16, entry.crc, true);
      v.setUint32(20, central64 ? 0xFFFFFFFF : entry.packedSize, true);
      v.setUint32(24, central64 ? 0xFFFFFFFF : entry.size, true);
      v.setUint16(28, entry.name.length, true);
      v.setUint16(30, extra.length, true);
      v.setUint32(42, central64 ? 0xFFFFFFFF : entry.at, true);
    }));
    put(entry.name);
    put(extra);
  }
  const size = offset - start;
  const count = directory.length;
  if (zip64 === 'all') {
    const end64 = offset;
    put(record(56, (v) => {
      v.setUint32(0, 0x06064b50, true);
      u64(v, 4, 44);
      v.setUint16(12, 45, true);
      v.setUint16(14, 45, true);
      u64(v, 24, count);
      u64(v, 32, count);
      u64(v, 40, size);
      u64(v, 48, start);
    }));
    put(record(20, (v) => {
      v.setUint32(0, 0x07064b50, true);
      u64(v, 8, end64);
      v.setUint32(16, 1, true);
    }));
  }
  const wide = zip64 === 'all';
  put(record(22, (v) => {
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, wide ? 0xFFFF : count, true);
    v.setUint16(10, wide ? 0xFFFF : count, true);
    v.setUint32(12, wide ? 0xFFFFFFFF : size, true);
    v.setUint32(16, wide ? 0xFFFFFFFF : start, true);
  }));
  const out = new Uint8Array(offset);
  let at = 0;
  for (const part of chunks) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

let zerosCache = null;
/** 64 MiB of zero bytes: DEFLATE packs them about 1000 to 1. */
function zeros() {
  zerosCache ??= new Uint8Array(64 * 1024 * 1024);
  return zerosCache;
}

function utf16(text, littleEndian) {
  const out = new Uint8Array(2 + text.length * 2);
  out.set(littleEndian ? [0xFF, 0xFE] : [0xFE, 0xFF]);
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    out[2 + i * 2] = littleEndian ? unit & 0xFF : unit >> 8;
    out[3 + i * 2] = littleEndian ? unit >> 8 : unit & 0xFF;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Dialect 1: what Excel (Korean) writes — shared strings, styles with numFmts, merges, cached formula results
// ---------------------------------------------------------------------------------------------------------------

const EXCEL_STRINGS = [
  '견적일', '테스트산업(주)  貴中', '설계', '식', 'A&B <특수> "따옴표"', ' 앞뒤 공백 ',
  '1. 설계', '기구 설계', '2인 5일', '전장 설계', '1. 소계', '관리비',
];
const S = (text) => {
  const index = EXCEL_STRINGS.indexOf(text);
  assert.notEqual(index, -1, `fixture string missing: ${text}`);
  return index;
};

function excelLike() {
  const ns = `xmlns="${NS_MAIN}" xmlns:r="${NS_REL}" xmlns:mc="${NS_MC}" mc:Ignorable="x14ac xr" `
    + 'xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac" '
    + 'xmlns:xr="http://schemas.microsoft.com/office/spreadsheetml/2014/revision" '
    + 'xr:uid="{00000000-0001-0000-0000-000000000000}"';
  const row = (n, cells) => `<row r="${n}" spans="2:9" x14ac:dyDescent="0.3">${cells}</row>`;
  const tail = '<phoneticPr fontId="1" type="noConversion"/>'
    + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>'
    + '<pageSetup paperSize="9" orientation="portrait"/>';
  const xf = (id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1">`
    + '<alignment vertical="center"/></xf>';
  return {
    '[Content_Types].xml': contentTypes({
      'xl/workbook.xml': 'workbook', 'xl/worksheets/sheet1.xml': 'sheet', 'xl/worksheets/sheet2.xml': 'sheet',
      'xl/theme/theme1.xml': 'theme', 'xl/styles.xml': 'styles', 'xl/sharedStrings.xml': 'strings',
      'xl/calcChain.xml': 'calcChain', 'docProps/app.xml': 'app',
    }),
    '_rels/.rels': rels(
      rel('rId3', 'extended-properties', 'docProps/app.xml'), rel('rId1', 'officeDocument', 'xl/workbook.xml'),
    ),
    'docProps/app.xml': `${DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" `
      + 'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Microsoft Excel</Application>'
      + '<DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop><AppVersion>16.0300</AppVersion></Properties>',
    'xl/workbook.xml': `${DECL}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}" xmlns:mc="${NS_MC}" mc:Ignorable="x15" `
      + 'xmlns:x15="http://schemas.microsoft.com/office/spreadsheetml/2010/11/main">'
      + '<fileVersion appName="xl" lastEdited="7" lowestEdited="7" rupBuild="22228"/><workbookPr defaultThemeVersion="166925"/>'
      + '<mc:AlternateContent><mc:Choice Requires="x15"><x15ac:absPath url="C:\\견적\\" '
      + 'xmlns:x15ac="http://schemas.microsoft.com/office/spreadsheetml/2010/11/ac"/></mc:Choice></mc:AlternateContent>'
      + '<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="12300"/></bookViews>'
      + '<sheets><sheet name="견적갑" sheetId="1" r:id="rId1"/><sheet name="내역서" sheetId="2" r:id="rId2"/></sheets>'
      + '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">견적갑!$B$2:$I$37</definedName></definedNames>'
      + '<calcPr calcId="191029"/></workbook>',
    'xl/_rels/workbook.xml.rels': rels(
      rel('rId3', 'theme', 'theme/theme1.xml'), rel('rId2', 'worksheet', 'worksheets/sheet2.xml'),
      rel('rId1', 'worksheet', 'worksheets/sheet1.xml'), rel('rId6', 'calcChain', 'calcChain.xml'),
      rel('rId5', 'sharedStrings', 'sharedStrings.xml'), rel('rId4', 'styles', 'styles.xml'),
    ),
    'xl/theme/theme1.xml': `${DECL}<a:theme xmlns:a="${NS_A}" name="Office 테마"><a:themeElements>`
      + `${'<a:clrScheme name="Office"/>'.repeat(40)}</a:themeElements></a:theme>`,
    'xl/calcChain.xml': `${DECL}<calcChain xmlns="${NS_MAIN}"><c r="H32" i="1" l="1"/><c r="H31"/><c r="H27"/></calcChain>`,
    'xl/styles.xml': `${DECL}<styleSheet xmlns="${NS_MAIN}">`
      + `<numFmts count="3"><numFmt numFmtId="41" formatCode="${esc(FMT_ACCT)}"/>`
      + `<numFmt numFmtId="176" formatCode="${esc(FMT_DATE_KO)}"/><numFmt numFmtId="177" formatCode="${esc(FMT_MD)}"/></numFmts>`
      + '<fonts count="2"><font><sz val="11"/><color theme="1"/><name val="맑은 고딕"/><family val="2"/><charset val="129"/>'
      + '<scheme val="minor"/></font><font><sz val="8"/><name val="맑은 고딕"/><family val="2"/><charset val="129"/>'
      + '<scheme val="minor"/></font></fonts>'
      + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
      + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
      + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"><alignment vertical="center"/></xf></cellStyleXfs>'
      + '<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"><alignment vertical="center"/></xf>'
      + `${[3, 176, 177, 14, 41].map(xf).join('')}</cellXfs>`
      + '<cellStyles count="1"><cellStyle name="표준" xfId="0" builtinId="0"/></cellStyles>'
      + '<dxfs count="1"><dxf><numFmt numFmtId="178" formatCode="0.0"/></dxf></dxfs>'
      + '<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>',
    'xl/sharedStrings.xml': `${DECL}<sst xmlns="${NS_MAIN}" count="${EXCEL_STRINGS.length}" uniqueCount="${EXCEL_STRINGS.length}">`
      + EXCEL_STRINGS.map((t) => `<si><t${t.trim() === t ? '' : ' xml:space="preserve"'}>${esc(t)}</t>`
        + '<phoneticPr fontId="1" type="noConversion"/></si>').join('')
      + '</sst>',
    'xl/worksheets/sheet1.xml': `${DECL}<worksheet ${ns}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="B4:I32"/>`
      + '<sheetViews><sheetView showGridLines="0" tabSelected="1" workbookViewId="0"><selection activeCell="B5" sqref="B5"/>'
      + '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="16.5" x14ac:dyDescent="0.3"/>'
      + '<cols><col min="1" max="1" width="2.75" customWidth="1"/><col min="2" max="9" width="12.625" customWidth="1"/></cols>'
      + '<sheetData>'
      + row(4, `<c r="B4" t="s"><v>${S('견적일')}</v></c><c r="C4" s="2"><v>46359</v></c><c r="D4" s="2"/>`)
      + row(5, `<c r="B5" t="s"><v>${S('테스트산업(주)  貴中')}</v></c>`)
      + row(12, '<c r="B12" t="str"><f>"合計金額 : "&amp;TEXT(H32,"#,##0")&amp;"원정(VAT별도)"</f>'
        + '<v>合計金額 : 20,000,000원정(VAT별도)</v></c><c r="H12" s="5"><f>H32</f><v>20000000</v></c>')
      + row(16, `<c r="B16"><v>1</v></c><c r="C16" t="s"><v>${S('설계')}</v></c><c r="E16" t="s"><v>${S('식')}</v></c>`
        + '<c r="F16"><v>1</v></c><c r="G16" s="1"><f>H16</f><v>4800000</v></c>'
        + '<c r="H16" s="1"><f>\'내역서\'!F6*1000</f><v>4800000</v></c>')
      + row(17, `<c r="C17" t="s"><v>${S('A&B <특수> "따옴표"')}</v></c><c r="D17" t="s"><v>${S(' 앞뒤 공백 ')}</v></c>`
        + '<c r="E17"><v>0.125</v></c><c r="F17"><v>1.5E-3</v></c>'
        + '<c r="G17" t="str"><f>IF(F16&lt;&gt;1,"확인","")</f><v></v></c><c r="H17" s="1"><v>12970000</v></c>')
      + row(27, `<c r="B27"><v>3</v></c><c r="C27" t="s"><v>${S('관리비')}</v></c><c r="F27"><v>3</v></c>`
        + '<c r="H27" s="1"><f>ROUND(SUM(H16:H26)*F27/100,0)</f><v>533100</v></c>')
      + row(28, '<c r="F28"><v>7</v></c><c r="H28" s="1"><f>ROUND(SUM(H16:H26)*F28/100,0)</f><v>1243900</v></c>')
      + row(31, '<c r="H31" s="1"><f>SUM(H16:H30)</f><v>19547000</v></c>')
      + row(32, '<c r="H32" s="5"><f>ROUND(H31,-6)</f><v>20000000</v></c><c r="I32" s="5"/>')
      + `</sheetData><mergeCells count="2"><mergeCell ref="C4:D4"/><mergeCell ref="B12:G12"/></mergeCells>${tail}</worksheet>`,
    'xl/worksheets/sheet2.xml': `${DECL}<worksheet ${ns}><dimension ref="A3:G6"/>`
      + '<sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="16.5" x14ac:dyDescent="0.3"/>'
      + '<sheetData>'
      + row(3, `<c r="A3"><v>1</v></c><c r="B3" t="s"><v>${S('1. 설계')}</v></c><c r="G3" s="4"><v>46359</v></c>`)
      + row(4, `<c r="B4" t="s"><v>${S('기구 설계')}</v></c><c r="C4" t="s"><v>${S('2인 5일')}</v></c>`
        + '<c r="D4" s="3"><v>10</v></c><c r="E4" s="1"><v>300</v></c><c r="F4" s="1"><f>E4*D4</f><v>3000</v></c>')
      + row(5, `<c r="B5" t="s"><v>${S('전장 설계')}</v></c><c r="D5" s="3"><v>6</v></c><c r="E5" s="1"><v>300</v></c>`
        + '<c r="F5" s="1"><f>E5*D5</f><v>1800</v></c>')
      + row(6, `<c r="B6" t="s"><v>${S('1. 소계')}</v></c><c r="D6" s="3"><f>SUM(D4:D5)</f><v>16</v></c>`
        + '<c r="F6" s="1"><f>SUM(F4:F5)</f><v>4800</v></c>')
      + `</sheetData>${tail}</worksheet>`,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Dialect 2: a report generator — "x:" prefix on every element, inline strings, absolute targets, no cell addresses
// ---------------------------------------------------------------------------------------------------------------

function prefixedLike() {
  const sheet = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<x:worksheet xmlns:x="${NS_MAIN}">`,
    '  <!-- made by a report generator -->',
    '  <x:sheetData>',
    '    <x:row>',
    '      <x:c t="inlineStr"><x:is><x:t>품명</x:t></x:is></x:c>',
    '      <x:c t="inlineStr"><x:is><x:t>수량</x:t></x:is></x:c>',
    "      <x:c t='inlineStr'><x:is><x:t><![CDATA[단가 <천원> & 비고]]></x:t></x:is></x:c>",
    '    </x:row>',
    '    <x:row r="3">',
    '      <x:c r="B3" t="inlineStr"><x:is><x:r><x:rPr><x:b/></x:rPr><x:t xml:space="preserve">굵은 </x:t></x:r>'
      + '<x:r><x:t>글자</x:t></x:r></x:is></x:c>',
    '      <x:c s="1"><x:v>46359</x:v></x:c>',
    '      <x:c><x:v>12.5</x:v></x:c>',
    '    </x:row>',
    '    <x:row>',
    '      <x:c t="str"><x:f>B3&amp;"!"</x:f><x:v>굵은 글자!</x:v></x:c>',
    '      <x:c t="n"><x:v>abc</x:v></x:c>',
    '      <x:c><x:f>C3+1</x:f></x:c>',
    '      <x:c r="F4"><x:v>7</x:v></x:c>',
    '      <x:c><x:v>8</x:v></x:c>',
    '    </x:row>',
    '  </x:sheetData>',
    '</x:worksheet>',
  ].join('\r\n');
  const styles = '<?xml version="1.0" encoding="utf-8"?>'
    + `<x:styleSheet xmlns:x="${NS_MAIN}"><x:fonts count="1"><x:font><x:sz val="11"/><x:name val="Calibri"/></x:font></x:fonts>`
    + '<x:fills count="2"><x:fill><x:patternFill patternType="none"/></x:fill><x:fill><x:patternFill patternType="gray125"/>'
    + '</x:fill></x:fills><x:borders count="1"><x:border><x:left/><x:right/><x:top/><x:bottom/><x:diagonal/></x:border></x:borders>'
    + '<x:cellStyleXfs count="1"><x:xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></x:cellStyleXfs>'
    + '<x:cellXfs count="2"><x:xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    + '<x:xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></x:cellXfs></x:styleSheet>';
  return {
    '[Content_Types].xml': contentTypes({
      'xl/workbook.xml': 'workbook', 'xl/worksheets/sheet.xml': 'sheet', 'xl/styles.xml': 'styles',
    }),
    '_rels/.rels': '<?xml version="1.0" encoding="utf-8"?>'
      + `<Relationships xmlns="${NS_PKG_REL}"><Relationship Type="${NS_REL}/officeDocument" Target="/xl/workbook.xml" Id="R0"/>`
      + '</Relationships>',
    'xl/workbook.xml': '<?xml version="1.0" encoding="utf-8"?>'
      + `<x:workbook xmlns:x="${NS_MAIN}"><x:sheets>`
      + `<x:sheet name="단가 &amp; 수량" sheetId="1" r:id="Rabc1" xmlns:r="${NS_REL}"/></x:sheets></x:workbook>`,
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="utf-8"?>'
      + `<Relationships xmlns="${NS_PKG_REL}">`
      + `<Relationship Type="${NS_REL}/worksheet" Target="/xl/worksheets/sheet.xml" Id="Rabc1"/>`
      + `<Relationship Type="${NS_REL}/styles" Target="/xl/styles.xml" Id="Rabc2"/></Relationships>`,
    'xl/worksheets/sheet.xml': sheet,
    'xl/styles.xml': styles,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Dialect 3: rich text with phonetic runs, shared formulas, errors, booleans, _x escapes, a picture, a chart sheet
// ---------------------------------------------------------------------------------------------------------------

function richLike() {
  const strings = [
    '<si><r><rPr><b/><sz val="11"/><rFont val="맑은 고딕"/></rPr><t>見積</t></r><r><t xml:space="preserve"> 金額</t></r>'
      + '<rPh sb="0" eb="2"><t>ミツモリ</t></rPh><phoneticPr fontId="1"/></si>',
    '<si><t>納期</t><rPh sb="0" eb="2"><t>ノウキ</t></rPh><phoneticPr fontId="1"/></si>',
    '<si><t>1행_x000D_\n2행</t></si>',
    '<si><t>_x005F_x000D_ 그대로</t></si>',
  ];
  const anchor = '<xdr:from><xdr:col>8</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>5</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>'
    + '<xdr:to><xdr:col>9</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>8</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>';
  return {
    '[Content_Types].xml': contentTypes({
      'xl/workbook.xml': 'workbook', 'xl/chartsheets/sheet1.xml': 'chartsheet', 'xl/worksheets/sheet1.xml': 'sheet',
      'xl/worksheets/sheet2.xml': 'sheet', 'xl/sharedStrings.xml': 'strings', 'xl/drawings/drawing1.xml': 'drawing',
      'xl/drawings/drawing2.xml': 'drawing', 'xl/charts/chart1.xml': 'chart', 'docProps/app.xml': 'app',
    }),
    '_rels/.rels': rels(
      rel('rId1', 'officeDocument', 'xl/workbook.xml'), rel('rId2', 'extended-properties', 'docProps/app.xml'),
    ),
    'docProps/app.xml': `${DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">`
      + '<TotalTime>0</TotalTime><Application>LibreOffice/24.2</Application></Properties>',
    'xl/workbook.xml': `${DECL}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheets>`
      + '<sheet name="그래프" sheetId="1" r:id="rId1"/><sheet name="견적갑" sheetId="2" state="visible" r:id="rId2"/>'
      + '<sheet name="원본" sheetId="3" state="hidden" r:id="rId3"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': rels(
      rel('rId1', 'chartsheet', 'chartsheets/sheet1.xml'), rel('rId2', 'worksheet', 'worksheets/sheet1.xml'),
      rel('rId3', 'worksheet', 'worksheets/sheet2.xml'), rel('rId4', 'sharedStrings', 'sharedStrings.xml'),
    ),
    // the chart sheet, complete with its own drawing and chart (none of which is a picture of a worksheet)
    'xl/chartsheets/sheet1.xml': `${DECL}<chartsheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheetPr/>`
      + '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'
      + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><drawing r:id="rId1"/></chartsheet>',
    'xl/chartsheets/_rels/sheet1.xml.rels': rels(rel('rId1', 'drawing', '../drawings/drawing2.xml')),
    'xl/drawings/drawing2.xml': `${DECL}<xdr:wsDr xmlns:xdr="${NS_XDR}" xmlns:a="${NS_A}"><xdr:absoluteAnchor><xdr:pos x="0" y="0"/>`
      + '<xdr:ext cx="9308969" cy="6078325"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/>'
      + '<xdr:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></xdr:cNvGraphicFramePr></xdr:nvGraphicFramePr>'
      + '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic>'
      + `<a:graphicData uri="${NS_CHART}"><c:chart xmlns:c="${NS_CHART}" xmlns:r="${NS_REL}" r:id="rId1"/></a:graphicData>`
      + '</a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:absoluteAnchor></xdr:wsDr>',
    'xl/drawings/_rels/drawing2.xml.rels': rels(rel('rId1', 'chart', '../charts/chart1.xml')),
    'xl/charts/chart1.xml': `${DECL}<c:chartSpace xmlns:c="${NS_CHART}" xmlns:a="${NS_A}" xmlns:r="${NS_REL}"><c:chart><c:plotArea>`
      + '<c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:ser><c:idx val="0"/><c:order val="0"/>'
      + "<c:val><c:numRef><c:f>'견적갑'!$F$4:$F$5</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val=\"2\"/>"
      + '<c:pt idx="0"><c:v>3000</c:v></c:pt><c:pt idx="1"><c:v>1800</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>'
      + '<c:axId val="50010001"/><c:axId val="50010002"/></c:barChart><c:catAx><c:axId val="50010001"/><c:scaling>'
      + '<c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:tickLblPos val="nextTo"/><c:crossAx val="50010002"/>'
      + '<c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx><c:valAx>'
      + '<c:axId val="50010002"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:majorGridlines/>'
      + '<c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="50010001"/>'
      + '<c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:plotVisOnly val="1"/></c:chart>'
      + '</c:chartSpace>',
    'xl/sharedStrings.xml': `${DECL}<sst xmlns="${NS_MAIN}" count="4" uniqueCount="4">${strings.join('')}</sst>`,
    'xl/worksheets/sheet1.xml': sheetXml(
      '<row r="1" customFormat="false" ht="12.8" hidden="false" customHeight="false" outlineLevel="0" collapsed="false">'
      + '<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>'
      + '<row r="4"><c r="D4"><v>10</v></c><c r="E4"><v>300</v></c>'
      + '<c r="F4"><f t="shared" ref="F4:F5" si="0">E4*D4</f><v>3000</v></c>'
      + '<c r="G4" t="e"><f aca="false">F4/0</f><v>#DIV/0!</v></c><c r="H4" t="b"><v>1</v></c><c r="I4" t="b"><v>0</v></c></row>'
      + '<row r="5"><c r="D5"><v>6</v></c><c r="E5"><v>300</v></c><c r="F5"><f t="shared" si="0"/><v>1800</v></c>'
      + '<c r="G5" t="e"><v>#N/A</v></c></row>'
      + '<row r="6"><c r="F6"><f aca="false">SUM(F4:F5)</f></c></row>',
      '<drawing r:id="rId1"/>',
    ),
    'xl/worksheets/_rels/sheet1.xml.rels': rels(rel('rId1', 'drawing', '../drawings/drawing1.xml')),
    'xl/worksheets/sheet2.xml': `${DECL}<worksheet xmlns="${NS_MAIN}"><sheetData/></worksheet>`,
    'xl/drawings/drawing1.xml': `${DECL}<xdr:wsDr xmlns:xdr="${NS_XDR}" xmlns:a="${NS_A}"><xdr:twoCellAnchor editAs="oneCell">`
      + `${anchor}<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="그림 1"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/>`
      + `</xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="${NS_REL}" r:embed="rId1"/><a:stretch><a:fillRect/>`
      + '</a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>'
      + '<xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>',
    'xl/drawings/_rels/drawing1.xml.rels': rels(rel('rId1', 'image', '../media/image1.png')),
    'xl/media/image1.png': [PNG, { level: 0 }],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// XlsxError and the XML reader
// ---------------------------------------------------------------------------------------------------------------

test('XlsxError carries a code and a Korean message', () => {
  assert.equal(XmlModuleError, XlsxError);
  for (const [code, message] of Object.entries(MESSAGES)) {
    const err = new XlsxError(code);
    assert.ok(err instanceof Error);
    assert.equal(err.name, 'XlsxError');
    assert.equal(err.code, code);
    assert.equal(err.message, message);
  }
});

test('parseXml builds a tree of local names, attributes and direct text', () => {
  const root = parseXml('<?xml version="1.0"?><a x="1" y=\'two "words"\' z = "">one<b k="v"/>two<c>three</c></a>\n');
  assert.deepEqual(root, {
    name: 'a',
    attrs: { x: '1', y: 'two "words"', z: '' },
    text: 'onetwo',
    children: [
      { name: 'b', attrs: { k: 'v' }, children: [], text: '' },
      { name: 'c', attrs: {}, children: [], text: 'three' },
    ],
  });
});

test('parseXml decodes entities, keeps CDATA and skips comments and processing instructions', () => {
  const root = parseXml('<a t="&lt;&amp;&gt;&quot;&apos;&#65;&#x1F600;">&lt;b&gt; &amp;amp; &#44032;&#xAC01;'
    + '<![CDATA[<raw & text>]]><!-- no <b/> here --><?pi neither?></a>');
  assert.equal(root.attrs.t, '<&>"\'A\u{1F600}');
  assert.equal(root.text, '<b> &amp; 가각<raw & text>');
  assert.deepEqual(root.children, []);
  // things that are not entities stay as they were written; impossible code points become U+FFFD
  assert.equal(parseXml('<a>R&D &nbsp; &#xZZ; &#1114112; &#xD800;</a>').text, 'R&D &nbsp; &#xZZ; \uFFFD \uFFFD');
  assert.equal(parseXml('<a b="x > y"/>').attrs.b, 'x > y');
});

test('parseXml drops namespace prefixes and namespace declarations', () => {
  const root = parseXml('<x:a xmlns:x="urn:main" xmlns="urn:default" xmlns:r="urn:rel" r:id="rId1" xml:space="preserve">'
    + '<x:b r:id="prefixed" id="plain"/><x:c id="plain" r:id="prefixed"/></x:a>');
  assert.equal(root.name, 'a');
  assert.deepEqual(root.attrs, { id: 'rId1', space: 'preserve' });
  assert.deepEqual(root.children.map((n) => [n.name, n.attrs]), [['b', { id: 'plain' }], ['c', { id: 'plain' }]]);
});

test('parseXml normalises line ends and tolerates a byte-order mark', () => {
  const root = parseXml('\uFEFF<?xml version="1.0"?>\r\n<a>1\r\n2\r3&#13;4</a>\r\n');
  assert.equal(root.text, '1\n2\n3\r4');
});

test('parseXml refuses input that is not one well-formed element', () => {
  const bad = [
    '<a><b></a>', '<a>', '</a>', '', '   ', 'plain text', '<a></a><b></b>', '<a/>trailing', 'leading<a/>',
    '<a b></a>', '<a b=1></a>', '<a b="1></a>', '<a b="1"c="2"/>', '<a><!-- open</a>', '<a><![CDATA[open</a>',
    '<a><?pi</a>', '<!DOCTYPE a><a/>', '<a></a ', '<x:a></a>', '< a/>', '<a/', '<a', '<', '<a></b>', '<![CDATA[x]]><a/>',
  ];
  for (const text of bad) {
    assert.equal(codeOf(() => parseXml(text)), 'bad-xml', JSON.stringify(text));
  }
});

test('parseXml refuses absurdly deep or large documents', () => {
  assert.equal(parseXml('<a>'.repeat(200) + '</a>'.repeat(200)).name, 'a');
  assert.equal(codeOf(() => parseXml('<a>'.repeat(300) + '</a>'.repeat(300))), 'bad-xml');
  const wide = `<a>${'<b/>'.repeat(11)}</a>`;
  assert.equal(parseXml(wide, { maxNodes: 12 }).children.length, 11);
  assert.equal(codeOf(() => parseXml(wide, { maxNodes: 11 })), 'too-large');
});

test('scanXml reports elements and text in document order', () => {
  const seen = [];
  scanXml('<a x="1"><b/>t<n:c>u&amp;v</n:c></a>', {
    open: (name, attrs) => seen.push(['open', name, attrs]),
    close: (name) => seen.push(['close', name]),
    text: (chars) => seen.push(['text', chars]),
  });
  assert.deepEqual(seen, [
    ['open', 'a', { x: '1' }], ['open', 'b', {}], ['close', 'b'], ['text', 't'],
    ['open', 'c', {}], ['text', 'u&v'], ['close', 'c'], ['close', 'a'],
  ]);
  scanXml('<a><b/></a>', {});   // every handler is optional
});

test('every cut-off document is refused with bad-xml', () => {
  const doc = '<?xml version="1.0"?><a b="1"><!-- c --><b><![CDATA[x]]></b>t&amp;u<c d=\'2\'/></a>';
  assert.equal(parseXml(doc).children.length, 2);
  for (let n = 0; n < doc.length; n += 1) {
    assert.equal(codeOf(() => parseXml(doc.slice(0, n))), 'bad-xml', `cut at ${n}`);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// The three dialects
// ---------------------------------------------------------------------------------------------------------------

test('Excel dialect: sheets, shared strings, numbers and formulas with their cached values', () => {
  const wb = readXlsx(zip(excelLike()));
  assert.equal(wb.application, 'Microsoft Excel');
  assert.equal(wb.date1904, false);
  assert.deepEqual(wb.sheets.map((s) => s.name), ['견적갑', '내역서']);
  assert.deepEqual(wb.sheets.map((s) => s.hidden), [false, false]);
  assert.deepEqual(wb.images, []);
  const [cover, detail] = wb.sheets;

  assert.ok(cover.cells instanceof Map);
  assert.equal(at(cover, 'B4').v, '견적일');
  assert.equal(at(cover, 'B5').v, '테스트산업(주)  貴中');
  assert.equal(at(cover, 'C17').v, 'A&B <특수> "따옴표"');
  assert.equal(at(cover, 'D17').v, ' 앞뒤 공백 ');
  assert.equal(at(cover, 'B16').v, 1);
  assert.equal(at(cover, 'E17').v, 0.125);
  assert.equal(at(cover, 'F17').v, 0.0015);
  assert.deepEqual(at(cover, 'H17'), { v: 12970000, f: null, sharedFormula: false, fmtCode: '#,##0', isDate: false });

  // formulas come back as text (entities decoded, no "="), together with the value Excel cached; nothing is computed here
  assert.deepEqual(at(cover, 'H16'), {
    v: 4800000, f: "'내역서'!F6*1000", sharedFormula: false, fmtCode: '#,##0', isDate: false,
  });
  assert.equal(at(cover, 'G16').f, 'H16');
  assert.equal(at(cover, 'H27').f, 'ROUND(SUM(H16:H26)*F27/100,0)');
  assert.equal(at(cover, 'H27').v, 533100);
  assert.equal(at(cover, 'H31').v, 19547000);
  assert.equal(at(cover, 'H32').f, 'ROUND(H31,-6)');
  assert.equal(at(cover, 'B12').f, '"合計金額 : "&TEXT(H32,"#,##0")&"원정(VAT별도)"');
  assert.equal(at(cover, 'B12').v, '合計金額 : 20,000,000원정(VAT별도)');
  assert.equal(at(cover, 'G17').f, 'IF(F16<>1,"확인","")');
  assert.equal(at(cover, 'G17').v, '');

  assert.equal(at(detail, 'A3').v, 1);
  assert.equal(at(detail, 'B4').v, '기구 설계');
  assert.equal(at(detail, 'C4').v, '2인 5일');
  assert.equal(at(detail, 'D4').v, 10);
  assert.equal(at(detail, 'F4').f, 'E4*D4');
  assert.equal(at(detail, 'F4').v, 3000);
  assert.equal(at(detail, 'D6').f, 'SUM(D4:D5)');
  assert.equal(at(detail, 'F6').v, 4800);
});

test('Excel dialect: positions, extents, number formats, dates and merges', () => {
  const [cover, detail] = readXlsx(zip(excelLike())).sheets;

  // keys are "row,col", both 0-based, in the order of the file; rawCell takes the same two numbers
  assert.deepEqual([...detail.cells.keys()].slice(0, 5), ['2,0', '2,1', '2,6', '3,1', '3,2']);
  assert.equal(rawCell(detail, 2, 0), detail.cells.get('2,0'));
  assert.equal(rawCell(detail, 0, 0), undefined);
  assert.equal(rawCell(detail, -1, 0), undefined);
  assert.equal(rawCell(detail, 2000000, 0), undefined);

  // cells that only carry a style (D4, I32) are not cells: they do not stretch the sheet
  assert.equal(at(cover, 'D4'), undefined);
  assert.equal(at(cover, 'I32'), undefined);
  assert.deepEqual([cover.maxRow, cover.maxCol], [31, 7]);
  assert.deepEqual([detail.maxRow, detail.maxCol], [5, 6]);
  assert.equal(cover.cells.size, 25);
  assert.equal(detail.cells.size, 15);

  assert.deepEqual(at(cover, 'C4'), { v: 46359, f: null, sharedFormula: false, fmtCode: FMT_DATE_KO, isDate: true });
  assert.deepEqual(at(detail, 'G3'), { v: 46359, f: null, sharedFormula: false, fmtCode: 'm/d/yyyy', isDate: true });
  assert.deepEqual(at(detail, 'D4'), { v: 10, f: null, sharedFormula: false, fmtCode: FMT_MD, isDate: false });
  assert.equal(at(detail, 'E4').fmtCode, '#,##0');
  assert.equal(at(cover, 'H32').fmtCode, FMT_ACCT);
  assert.equal(at(cover, 'H32').isDate, false);
  assert.equal(at(cover, 'B16').fmtCode, 'General');
  assert.equal(at(cover, 'B4').fmtCode, 'General');

  assert.deepEqual(cover.merges, [{ r1: 3, c1: 2, r2: 3, c2: 3 }, { r1: 11, c1: 1, r2: 11, c2: 6 }]);
  assert.deepEqual(detail.merges, []);
});

test('prefixed dialect: inline strings, counted positions, absolute targets, a built-in date format', () => {
  const wb = readXlsx(zip(prefixedLike()));
  assert.equal(wb.application, '');
  assert.deepEqual(wb.sheets.map((s) => s.name), ['단가 & 수량']);
  const [sheet] = wb.sheets;

  // first row has no r at all: A1, B1, C1
  assert.equal(at(sheet, 'A1').v, '품명');
  assert.equal(at(sheet, 'B1').v, '수량');
  assert.equal(at(sheet, 'C1').v, '단가 <천원> & 비고');
  // a cell without r follows the one before it
  assert.equal(at(sheet, 'B3').v, '굵은 글자');
  assert.deepEqual(at(sheet, 'C3'), { v: 46359, f: null, sharedFormula: false, fmtCode: 'm/d/yyyy', isDate: true });
  assert.equal(at(sheet, 'D3').v, 12.5);
  // a row without r follows the row before it
  assert.deepEqual(at(sheet, 'A4'), { v: '굵은 글자!', f: 'B3&"!"', sharedFormula: false, fmtCode: 'General', isDate: false });
  assert.deepEqual(at(sheet, 'B4'), { v: null, f: null, sharedFormula: false, fmtCode: 'General', isDate: false });
  assert.deepEqual(at(sheet, 'C4'), { v: null, f: 'C3+1', sharedFormula: false, fmtCode: 'General', isDate: false });
  assert.equal(at(sheet, 'D4'), undefined);
  assert.equal(at(sheet, 'F4').v, 7);
  assert.equal(at(sheet, 'G4').v, 8);
  assert.deepEqual([sheet.maxRow, sheet.maxCol], [3, 6]);
  assert.equal(sheet.cells.size, 11);
  assert.deepEqual(sheet.merges, []);
});

test('rich text: runs are joined, phonetic text is left out, _x escapes are decoded', () => {
  const sheet = readXlsx(zip(richLike())).sheets[0];
  assert.equal(at(sheet, 'A1').v, '見積 金額');
  assert.equal(at(sheet, 'B1').v, '納期');
  assert.equal(at(sheet, 'C1').v, '1행\r\n2행');
  assert.equal(at(sheet, 'D1').v, '_x000D_ 그대로');
});

test('shared formulas, cached errors, booleans and a formula without a cached value', () => {
  const sheet = readXlsx(zip(richLike())).sheets[0];
  const general = { fmtCode: 'General', isDate: false };
  // the cell that owns the shared formula has its text; the cell that only points at it has none
  assert.deepEqual(at(sheet, 'F4'), { v: 3000, f: 'E4*D4', sharedFormula: false, ...general });
  assert.deepEqual(at(sheet, 'F5'), { v: 1800, f: null, sharedFormula: true, ...general });
  assert.deepEqual(at(sheet, 'G4'), { v: null, f: 'F4/0', sharedFormula: false, ...general });
  assert.deepEqual(at(sheet, 'G5'), { v: null, f: null, sharedFormula: false, ...general });
  assert.equal(at(sheet, 'H4').v, true);
  assert.equal(at(sheet, 'I4').v, false);
  assert.deepEqual(at(sheet, 'F6'), { v: null, f: 'SUM(F4:F5)', sharedFormula: false, ...general });
  assert.deepEqual([sheet.maxRow, sheet.maxCol], [5, 8]);
});

test('only worksheets come back, in workbook order, with their tab names', () => {
  const wb = readXlsx(zip(richLike()));
  assert.equal(wb.application, 'LibreOffice/24.2');
  assert.deepEqual(wb.sheets.map((s) => s.name), ['견적갑', '원본']);   // the chart sheet "그래프" is not a worksheet
  assert.deepEqual(wb.sheets.map((s) => s.hidden), [false, true]);
  const empty = wb.sheets[1];
  assert.equal(empty.cells.size, 0);
  assert.deepEqual([empty.maxRow, empty.maxCol], [-1, -1]);
  assert.deepEqual(empty.merges, []);
});

test('a picture comes back with its bytes and the cell it is anchored at', () => {
  const wb = readXlsx(zip(richLike()));
  assert.deepEqual(wb.images, [{ sheet: '견적갑', name: 'image1.png', mime: 'image/png', bytes: PNG, r: 5, c: 8 }]);
});

test('a picture owns its bytes, whatever size the zip directory claimed for it', () => {
  const files = richLike();
  const picture = new Uint8Array(600).fill(7);
  picture.set(PNG);
  files['xl/media/image1.png'] = picture;   // packed this time
  const [honest] = readXlsx(zip(files)).images;
  assert.deepEqual(honest.bytes, picture);
  const [padded] = readXlsx(declareSize(zip(files), 'xl/media/image1.png', 5000)).images;
  assert.deepEqual(padded.bytes, picture);
  assert.equal(padded.bytes.buffer.byteLength, picture.length);
  assert.equal(padded.bytes.byteOffset, 0);
});

test('pictures: one per anchor and blip; no cell or no bytes means no picture', () => {
  const from = (col, row) => `<xdr:from><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row>`
    + '<xdr:rowOff>0</xdr:rowOff></xdr:from>';
  const pic = (attr) => `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="p"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill>`
    + `<a:blip ${attr}/></xdr:blipFill><xdr:spPr/></xdr:pic>`;
  const ext = '<xdr:ext cx="95250" cy="95250"/>';
  const files = richLike();
  files['xl/drawings/drawing1.xml'] = `${DECL}<xdr:wsDr xmlns:xdr="${NS_XDR}" xmlns:a="${NS_A}" xmlns:r="${NS_REL}" xmlns:mc="${NS_MC}">`
    + `<xdr:oneCellAnchor>${from(1, 2)}${ext}${pic('r:embed="rId2"')}<xdr:clientData/></xdr:oneCellAnchor>`
    // the same anchor twice, for programs that do and do not understand a newer feature: it is one picture
    + `<mc:AlternateContent><mc:Choice Requires="a14"><xdr:oneCellAnchor>${from(3, 4)}${ext}${pic('r:embed="rId1"')}`
    + `<xdr:clientData/></xdr:oneCellAnchor></mc:Choice><mc:Fallback><xdr:oneCellAnchor>${from(3, 4)}${ext}`
    + `${pic('r:embed="rId1"')}<xdr:clientData/></xdr:oneCellAnchor></mc:Fallback></mc:AlternateContent>`
    // not anchored at a cell, linked to a file outside the workbook, pointing at nothing
    + `<xdr:absoluteAnchor><xdr:pos x="0" y="0"/>${ext}${pic('r:embed="rId1"')}<xdr:clientData/></xdr:absoluteAnchor>`
    + `<xdr:oneCellAnchor>${from(5, 6)}${ext}${pic('r:link="rId3"')}<xdr:clientData/></xdr:oneCellAnchor>`
    + `<xdr:oneCellAnchor>${from(7, 8)}${ext}${pic('r:embed="rId9"')}<xdr:clientData/></xdr:oneCellAnchor>`
    // a file name written the way a link writes it (%-escapes); the picture is named as a person would read it
    + `<xdr:oneCellAnchor>${from(9, 10)}${ext}${pic('r:embed="rId4"')}<xdr:clientData/></xdr:oneCellAnchor>`
    + '</xdr:wsDr>';
  files['xl/drawings/_rels/drawing1.xml.rels'] = rels(
    rel('rId1', 'image', '../media/image1.png'), rel('rId2', 'image', '/xl/media/photo.JPEG'),
    rel('rId3', 'image', 'file:///C:/logo.png', ' TargetMode="External"'),
    rel('rId4', 'image', '../media/%EB%8F%84%EC%9E%A5%201.gif'),
  );
  files['xl/media/photo.JPEG'] = JPEG;
  files['xl/media/도장 1.gif'] = PNG;
  assert.deepEqual(readXlsx(zip(files)).images, [
    { sheet: '견적갑', name: 'photo.JPEG', mime: 'image/jpeg', bytes: JPEG, r: 2, c: 1 },
    { sheet: '견적갑', name: 'image1.png', mime: 'image/png', bytes: PNG, r: 4, c: 3 },
    { sheet: '견적갑', name: '도장 1.gif', mime: 'image/gif', bytes: PNG, r: 10, c: 9 },
  ]);
});

// ---------------------------------------------------------------------------------------------------------------
// Smaller rules
// ---------------------------------------------------------------------------------------------------------------

test('a workbook without styles, shared strings and document properties still reads', () => {
  const files = tinyPackage(sheetXml(
    '<row r="2"><c r="B2"><v>300</v></c><c r="C2" s="7" t="s"><v>0</v></c><c r="D2" t="inlineStr"><is><t>글</t></is></c></row>',
  ));
  delete files['_rels/.rels'];           // some packages even lack the root relationships: xl/workbook.xml is the default
  const wb = readXlsx(zip(files));
  assert.equal(wb.application, '');
  const [sheet] = wb.sheets;
  assert.deepEqual(at(sheet, 'B2'), { v: 300, f: null, sharedFormula: false, fmtCode: 'General', isDate: false });
  assert.deepEqual(at(sheet, 'C2'), { v: null, f: null, sharedFormula: false, fmtCode: 'General', isDate: false });
  assert.equal(at(sheet, 'D2').v, '글');
});

test('built-in number formats are known without a numFmts entry', () => {
  const expected = [
    [0, 'General', false], [1, '0', false], [2, '0.00', false], [3, '#,##0', false], [4, '#,##0.00', false],
    [9, '0%', false], [10, '0.00%', false], [14, 'm/d/yyyy', true], [20, 'h:mm', true], [22, 'm/d/yyyy h:mm', true],
    [31, 'yyyy"년" mm"월" dd"일"', true], [41, FMT_ACCT, false], [46, '[h]:mm:ss', true], [49, '@', false],
    [57, 'yyyy"年" mm"月" dd"日"', true], [999, 'General', false],
  ];
  const cells = expected.map((_, i) => `<c s="${i + 1}"><v>1</v></c>`).join('');
  const files = tinyPackage(sheetXml(`<row>${cells}</row><row><c s="500"><v>1</v></c></row>`), {
    styles: stylesXml(expected.map(([id]) => id)),
  });
  const [sheet] = readXlsx(zip(files)).sheets;
  expected.forEach(([id, code, isDate], i) => {
    assert.deepEqual([rawCell(sheet, 0, i).fmtCode, rawCell(sheet, 0, i).isDate], [code, isDate], `numFmtId ${id}`);
  });
  assert.equal(rawCell(sheet, 1, 0).fmtCode, 'General');   // a style index the file does not define
});

test('date formats are told apart from unit suffixes and colours', () => {
  const expected = [
    ['yyyy-mm-dd', true], ['YYYY/MM/DD', true], ['[$-412]yyyy"년" m"월" d"일"', true], ['m"월" d"일"', true],
    ['d-mmm-yy', true], ['h:mm', true], ['[h]:mm:ss', true], ['mm:ss.0', true], ['[$-409]h:mm AM/PM;@', true],
    ['#,##0"M/D"', false], ['##\\식', false], ['##"EA"', false], ['0.0\\m', false], ['0"d"', false], ['#,##0d', false],
    ['[Red]#,##0', false], ['0.00E+00', false], ['@', false], [FMT_ACCT, false], ['"date: "0', false],
    ['#,##0_d', false], ['0.0%', false], ['# ?/?', false],
  ];
  const custom = Object.fromEntries(expected.map(([code], i) => [200 + i, code]));
  const cells = expected.map((_, i) => `<c s="${i + 1}"><v>1</v></c>`).join('');
  const files = tinyPackage(sheetXml(`<row>${cells}</row>`), { styles: stylesXml(expected.map((_, i) => 200 + i), custom) });
  const [sheet] = readXlsx(zip(files)).sheets;
  expected.forEach(([code, isDate], i) => {
    assert.deepEqual([rawCell(sheet, 0, i).fmtCode, rawCell(sheet, 0, i).isDate], [code, isDate], code);
  });
});

test('a number format the file defines wins over the built-in one with the same id', () => {
  const files = tinyPackage(sheetXml('<row><c s="1"><v>1</v></c></row>'), { styles: stylesXml([14], { 14: 'yyyy-mm-dd' }) });
  assert.equal(rawCell(readXlsx(zip(files)).sheets[0], 0, 0).fmtCode, 'yyyy-mm-dd');
});

test('numbers are read strictly; anything else in a number cell is no value', () => {
  const texts = [' 42 ', '-0', '1e3', '.5', '5.', '-12.75', '', '0x10', 'Infinity', '1,000', '１２', '1e999', 'NaN', '--1'];
  const expected = [42, 0, 1000, 0.5, 5, -12.75, null, null, null, null, null, null, null, null];
  const cells = texts.map((t, i) => `<c${i % 2 ? ' t="n"' : ''}><v>${t}</v></c>`).join('');
  const [sheet] = readXlsx(zip(tinyPackage(sheetXml(`<row>${cells}</row>`)))).sheets;
  assert.deepEqual(texts.map((_, i) => rawCell(sheet, 0, i).v), expected);
  assert.ok(Object.is(rawCell(sheet, 0, 1).v, 0));
});

test('a very long run of digits is settled at once, however it ends', () => {
  const digits = '9'.repeat(100_000);
  const rows = `<row><c><v>${digits}x</v></c><c><v>0.${digits}</v></c><c><v>${digits}</v></c><c><v>1e${digits}x</v></c></row>`;
  const started = performance.now();
  const [sheet] = readXlsx(zip(tinyPackage(sheetXml(rows)))).sheets;
  const elapsed = performance.now() - started;
  assert.deepEqual([0, 1, 2, 3].map((c) => rawCell(sheet, 0, c).v), [null, 1, null, null]);
  assert.ok(elapsed < 2000, `reading took ${Math.round(elapsed)} ms`);
});

test('string, boolean and shared-string cells with odd content give no value instead of a guess', () => {
  const strings = `${DECL}<sst xmlns="${NS_MAIN}"><si><t>영</t></si><si/><si><t/></si></sst>`;
  const rows = '<row>'
    + '<c t="s"><v>0</v></c><c t="s"><v> 1 </v></c><c t="s"><v>2</v></c><c t="s"><v>3</v></c><c t="s"><v>-1</v></c>'
    + '<c t="s"><v>0.5</v></c><c t="s"><v>x</v></c><c t="b"><v>true</v></c><c t="b"><v>2</v></c><c t="str"><v>3</v></c>'
    + '<c t="inlineStr"><is/></c><c t="inlineStr"><v>값</v></c><c t="str"><f>A1</f></c><c t="wrong"><v>5</v></c>'
    + '</row>';
  const [sheet] = readXlsx(zip(tinyPackage(sheetXml(rows), { strings }))).sheets;
  const values = [];
  for (let c = 0; c <= sheet.maxCol; c += 1) values.push(rawCell(sheet, 0, c).v);
  assert.deepEqual(values, ['영', '', '', null, null, null, null, true, null, '3', '', '값', null, 5]);
});

test('ISO date cells become serial numbers', () => {
  const rows = '<row><c t="d"><v>2026-12-03</v></c><c t="d"><v>2026-12-03T12:00:00Z</v></c><c t="d"><v>2026-12-03T06:00:00.000</v></c>'
    + '<c t="d"><v>soon</v></c><c t="d"><v>2026-02-30</v></c><c t="d"><v>2026-12-03T25:00:00</v></c>'
    + '<c t="d"><v>2026-12-03T10:61:00</v></c><c t="d"><v>2026-12-03T10:00:60</v></c></row>';
  const [sheet] = readXlsx(zip(tinyPackage(sheetXml(rows)))).sheets;
  const cells = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => rawCell(sheet, 0, c));
  assert.deepEqual(cells.map((cell) => cell.v), [46359, 46359.5, 46359.25, null, null, null, null, null]);
  assert.ok(cells.every((cell) => cell.isDate));
  assert.equal(cells[0].fmtCode, 'General');
});

test('dates of a workbook that counts from 1904 come back as everyone else counts them', () => {
  // 2026-12-03 is day 46359 counted from 1900 and day 44897 counted from 1904 (old Mac workbooks)
  const rows = '<row><c s="1"><v>44897</v></c><c s="2"><v>44897.5</v></c><c s="3"><v>0.5</v></c><c s="4"><v>1.5</v></c>'
    + '<c><v>44897</v></c><c s="1" t="d"><v>2026-12-03</v></c><c s="1" t="str"><v>44897</v></c>'
    + '<c s="1"><f>A1+30</f><v>44927</v></c></row>';
  const styles = stylesXml([14, 22, 20, 46]);   // a date, a date with time, a time of day, a duration
  const values = (wb) => [0, 1, 2, 3, 4, 5, 6, 7].map((c) => rawCell(wb.sheets[0], 0, c).v);

  const mac = readXlsx(zip(tinyPackage(sheetXml(rows), { styles, workbookInner: '<workbookPr date1904="1"/>' })));
  assert.equal(mac.date1904, true);
  assert.deepEqual(values(mac), [46359, 46359.5, 0.5, 1.5, 44897, 46359, '44897', 46389]);

  for (const workbookInner of ['', '<workbookPr date1904="0"/>', '<workbookPr date1904="false"/>']) {
    const usual = readXlsx(zip(tinyPackage(sheetXml(rows), { styles, workbookInner })));
    assert.equal(usual.date1904, false);
    assert.deepEqual(values(usual), [44897, 44897.5, 0.5, 1.5, 44897, 46359, '44897', 44927]);
  }
  assert.equal(readXlsx(zip(tinyPackage(sheetXml(rows), { styles, workbookInner: '<workbookPr date1904="true"/>' }))).date1904, true);
});

test('parts written as UTF-16 are read', () => {
  const sheet = '<?xml version="1.0" encoding="UTF-16"?>'
    + `<worksheet xmlns="${NS_MAIN}"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c>`
    + '<c r="B1" t="inlineStr"><is><t>가상전자(주) \u{1F600}</t></is></c></row></sheetData></worksheet>';
  const strings = `<?xml version="1.0" encoding="UTF-16"?><sst xmlns="${NS_MAIN}"><si><t>샘플모터스(주)</t></si></sst>`;
  const files = tinyPackage(utf16(sheet, true), { strings: utf16(strings, false) });
  const [read] = readXlsx(zip(files)).sheets;
  assert.equal(at(read, 'A1').v, '샘플모터스(주)');
  assert.equal(at(read, 'B1').v, '가상전자(주) \u{1F600}');
});

test('part names match the way Office matches them: any case, either slash, percent escapes', () => {
  const files = tinyPackage(sheetXml('<row><c><v>5</v></c></row>'));
  const renamed = {
    '[Content_Types].xml': files['[Content_Types].xml'],
    '_rels/.rels': files['_rels/.rels'],
    'xl/Workbook.xml': files['xl/workbook.xml'],
    'xl\\_rels\\workbook.xml.rels': rels(rel('rId1', 'worksheet', 'WorkSheets/Sheet%201.xml')),
    'xl/worksheets/sheet 1.xml': files['xl/worksheets/sheet1.xml'],
  };
  assert.equal(rawCell(readXlsx(zip(renamed)).sheets[0], 0, 0).v, 5);
});

test('the main part is found through the package relationships, wherever it is', () => {
  const files = tinyPackage(sheetXml('<row><c><v>5</v></c></row>'));
  const moved = {
    '_rels/.rels': rels(rel('rId1', 'officeDocument', 'book/main.xml')),
    'book/main.xml': files['xl/workbook.xml'],
    'book/_rels/main.xml.rels': rels(rel('rId1', 'worksheet', '../sheets/one.xml')),
    'sheets/one.xml': files['xl/worksheets/sheet1.xml'],
  };
  assert.equal(rawCell(readXlsx(zip(moved)).sheets[0], 0, 0).v, 5);
});

test('merges: single cells and reversed corners are normalised, nonsense is skipped', () => {
  const after = '<mergeCells><mergeCell ref="B2"/><mergeCell ref="D5:B3"/><mergeCell ref="oops"/><mergeCell/>'
    + '<mergeCell ref="A1:ZZZZ9"/></mergeCells>';
  const [sheet] = readXlsx(zip(tinyPackage(sheetXml('<row><c><v>1</v></c></row>', after)))).sheets;
  assert.deepEqual(sheet.merges, [{ r1: 1, c1: 1, r2: 1, c2: 1 }, { r1: 2, c1: 1, r2: 4, c2: 3 }]);
});

test('cells outside the sheet grid mean a broken file', () => {
  const read = (rows) => readXlsx(zip(tinyPackage(sheetXml(rows))));
  const corner = read('<row r="1048576"><c r="XFD1048576"><v>1</v></c></row>').sheets[0];
  assert.deepEqual([corner.maxRow, corner.maxCol], [1048575, 16383]);
  assert.equal(rawCell(corner, 1048575, 16383).v, 1);
  const lower = read('<row r="2"><c r="b2"><v>1</v></c></row>').sheets[0];
  assert.equal(rawCell(lower, 1, 1).v, 1);
  for (const rows of [
    '<row r="1048577"><c><v>1</v></c></row>', '<row r="0"><c><v>1</v></c></row>', '<row r="x"><c><v>1</v></c></row>',
    '<row><c r="XFE1"><v>1</v></c></row>', '<row><c r="A0"><v>1</v></c></row>', '<row><c r="1A"><v>1</v></c></row>',
    '<row><c r="A1048577"><v>1</v></c></row>', '<row><c r=""><v>1</v></c></row>',
    `<row><c r="XFD1"><v>1</v></c><c><v>2</v></c></row>`,
  ]) {
    assert.equal(codeOf(() => read(rows)), 'bad-xml', rows);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Files that are not what they claim
// ---------------------------------------------------------------------------------------------------------------

test('rejects non-zip: text, a picture, nothing at all, values that are not bytes', () => {
  assert.equal(codeOf(() => readXlsx(strToU8('hello'))), 'not-zip');
  assert.equal(codeOf(() => readXlsx(PNG)), 'not-zip');
  assert.equal(codeOf(() => readXlsx(new Uint8Array(0))), 'not-zip');
  assert.equal(codeOf(() => readXlsx(strToU8('P'))), 'not-zip');
  assert.equal(codeOf(() => readXlsx('PK\u0003\u0004')), 'not-zip');   // text, not bytes
  assert.equal(codeOf(() => readXlsx(null)), 'not-zip');
  assert.equal(codeOf(() => readXlsx()), 'not-zip');
});

test('rejects encrypted: a password-protected workbook, an .xls renamed .xlsx', () => {
  // both are OLE2 compound files and start with the same eight bytes
  const ole = new Uint8Array(512);
  ole.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
  assert.equal(codeOf(() => readXlsx(ole)), 'encrypted');
  assert.equal(codeOf(() => readXlsx(ole.subarray(0, 4))), 'encrypted');
});

test('rejects oversized: a file above maxBytes is not even looked into', () => {
  assert.equal(codeOf(() => readXlsx(new Uint8Array(21_000_000))), 'too-large');
  const workbookSized = new Uint8Array(30_000_000);
  workbookSized.set([0x50, 0x4B, 0x03, 0x04]);
  assert.equal(codeOf(() => readXlsx(workbookSized)), 'too-large');
  const good = zip(excelLike());
  assert.equal(codeOf(() => readXlsx(good, { maxBytes: good.length - 1 })), 'too-large');
  assert.equal(readXlsx(good, { maxBytes: good.length }).sheets.length, 2);
});

test('rejects packages without a workbook: an empty zip, other office files, the binary .xlsb format', () => {
  assert.equal(codeOf(() => readXlsx(zipSync({}))), 'no-workbook');
  assert.equal(codeOf(() => readXlsx(zip({ 'word/document.xml': '<w:document xmlns:w="urn:w"/>' }))), 'no-workbook');
  const notBook = tinyPackage(sheetXml(''));
  notBook['xl/workbook.xml'] = '<document/>';
  assert.equal(codeOf(() => readXlsx(zip(notBook))), 'no-workbook');
  // another kind of office file: its first element settles it, whatever comes after
  const letter = zip({
    '_rels/.rels': rels(rel('rId1', 'officeDocument', 'word/document.xml')),
    'word/document.xml': '<w:document xmlns:w="urn:w"><w:body><w:p>',
  });
  assert.equal(codeOf(() => readXlsx(letter)), 'no-workbook');
  // the binary workbook format (.xlsb) is a package too, but its workbook is not XML
  const binary = zip({
    '_rels/.rels': rels(rel('rId1', 'officeDocument', 'xl/workbook.bin')),
    'xl/workbook.bin': Uint8Array.of(0x83, 0x01, 0x00, 0x80, 0x01, 0x14, 0x00, 0x3C, 0x77),
  });
  assert.equal(codeOf(() => readXlsx(binary)), 'no-workbook');
});

test('bytes may come as a Buffer or an ArrayBuffer', () => {
  const good = zip(excelLike());
  assert.equal(readXlsx(Buffer.from(good)).sheets.length, 2);
  assert.equal(readXlsx(good.buffer.slice(good.byteOffset, good.byteOffset + good.byteLength)).sheets.length, 2);
});

test('a damaged zip is reported as an XlsxError, never as a raw unzip error', () => {
  const good = zip(excelLike());
  for (let cut = 2; cut < good.length; cut += 61) {
    assert.equal(codeOf(() => readXlsx(good.subarray(0, cut))), 'bad-xml', `cut at ${cut}`);
  }
  assert.equal(codeOf(() => readXlsx(strToU8('PK is not always a zip'))), 'bad-xml');
  assert.equal(codeOf(() => readXlsx(breakEntry(good, 'xl/worksheets/sheet1.xml'))), 'bad-xml');
  assert.equal(codeOf(() => readXlsx(breakEntry(good, 'xl/_rels/workbook.xml.rels'))), 'bad-xml');
  // a packing method this reader cannot undo
  const odd = good.slice();
  new DataView(odd.buffer).setUint16(directoryOffset(odd, 'xl/workbook.xml') + 10, 9, true);
  assert.equal(codeOf(() => readXlsx(odd)), 'bad-xml');
});

test('parts the reader does not need are never unpacked', () => {
  const good = zip(excelLike());
  for (const name of ['xl/theme/theme1.xml', 'xl/calcChain.xml', '[Content_Types].xml']) {
    assert.equal(readXlsx(breakEntry(good, name)).sheets.length, 2, name);
  }
  // a chart sheet, its drawing and its chart are not read either
  const charted = zip(richLike());
  for (const name of ['xl/chartsheets/sheet1.xml', 'xl/drawings/drawing2.xml', 'xl/charts/chart1.xml']) {
    const wb = readXlsx(breakEntry(charted, name));
    assert.deepEqual([wb.sheets.length, wb.images.length], [2, 1], name);
  }
});

test('broken XML inside the package is bad-xml', () => {
  const broken = (name, text) => codeOf(() => readXlsx(zip({ ...excelLike(), [name]: text })));
  assert.equal(broken('xl/worksheets/sheet2.xml', '<worksheet><sheetData><row></sheetData></worksheet>'), 'bad-xml');
  assert.equal(broken('xl/worksheets/sheet2.xml', 'not xml at all'), 'bad-xml');
  assert.equal(broken('xl/worksheets/sheet2.xml', `<chartsheet xmlns="${NS_MAIN}"/>`), 'bad-xml');
  assert.equal(broken('xl/sharedStrings.xml', '<sst><si><t>열림</si></sst>'), 'bad-xml');
  assert.equal(broken('xl/styles.xml', '<styleSheet><cellXfs>'), 'bad-xml');
  assert.equal(broken('xl/workbook.xml', '<workbook><sheets></workbook>'), 'bad-xml');
  assert.equal(broken('xl/_rels/workbook.xml.rels', '<Relationships'), 'bad-xml');
  // a sheet the workbook lists but the package cannot deliver
  const files = excelLike();
  delete files['xl/worksheets/sheet2.xml'];
  assert.equal(codeOf(() => readXlsx(zip(files))), 'bad-xml');
  const lost = excelLike();
  lost['xl/_rels/workbook.xml.rels'] = rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml'));
  assert.equal(codeOf(() => readXlsx(zip(lost))), 'bad-xml');
  // document properties are only a hint: a broken app.xml does not stop the import
  assert.equal(readXlsx(zip({ ...excelLike(), 'docProps/app.xml': '<Properties><Application>' })).application, '');
});

test('decompression bombs are refused before anything is unpacked', () => {
  const good = zip(excelLike());
  // one entry that claims 201 MB
  assert.equal(codeOf(() => readXlsx(declareSize(good, 'xl/theme/theme1.xml', 201_000_000))), 'too-large');
  assert.equal(codeOf(() => readXlsx(declareSize(good, 'xl/worksheets/sheet1.xml', 0xFFFFFFF0))), 'too-large');
  // entries that only together claim more than 200 MB
  let spread = good;
  for (const name of ['xl/theme/theme1.xml', 'xl/calcChain.xml', 'docProps/app.xml']) spread = declareSize(spread, name, 70_000_000);
  assert.equal(codeOf(() => readXlsx(spread)), 'too-large');
  // below the limit, a big part nobody needs is simply left alone
  assert.equal(readXlsx(declareSize(good, 'xl/theme/theme1.xml', 150_000_000)).sheets.length, 2);

  // entries that claim more packed bytes than the file has: they overlap, or the directory is wrong
  assert.equal(codeOf(() => readXlsx(declarePackedSize(good, 'xl/theme/theme1.xml', good.length))), 'bad-xml');
  assert.equal(codeOf(() => readXlsx(declarePackedSize(good, 'xl/worksheets/sheet1.xml', good.length))), 'bad-xml');

  // the same guard with a real, highly compressible part and a lower limit
  const padded = zip({ ...excelLike(), 'xl/theme/theme1.xml': ' '.repeat(300_000) });
  assert.ok(padded.length < 20_000);
  assert.equal(codeOf(() => readXlsx(padded, { maxUnzippedBytes: 100_000 })), 'too-large');
  assert.equal(readXlsx(padded).sheets.length, 2);
});

test('a part that unpacks to more than its directory entry says is stopped early: too-large, well under a second', () => {
  // _rels/.rels is always unpacked; sheet1.xml is a part the workbook needs. Each holds 64 MiB of zeros (about
  // 64 KB packed) while the local header and the zip directory both claim 1,000 bytes.
  for (const name of ['_rels/.rels', 'xl/worksheets/sheet1.xml']) {
    const bomb = declareSizeEverywhere(zip({ ...excelLike(), [name]: zeros() }), name, 1000);
    assert.ok(bomb.length < 100_000, `${name}: ${bomb.length} bytes`);
    const start = performance.now();
    assert.equal(codeOf(() => readXlsx(bomb)), 'too-large', name);
    const ms = performance.now() - start;
    assert.ok(ms < 500, `${name}: ${Math.round(ms)} ms`);
  }
});

test('an entry may unpack to exactly the size it declares, not one byte more, packed or stored', () => {
  const sheet = sheetXml('<row r="1"><c r="A1"><v>1</v></c></row>');
  const size = strToU8(sheet).length;
  const name = 'xl/worksheets/sheet1.xml';
  for (const content of [sheet, [strToU8(sheet), { level: 0 }]]) {
    const good = zip(tinyPackage(content));
    assert.equal(at(readXlsx(declareSizeEverywhere(good, name, size)).sheets[0], 'A1').v, 1);
    assert.equal(codeOf(() => readXlsx(declareSizeEverywhere(good, name, size - 1))), 'too-large');
    // claiming more than there is stays harmless: the part is what the data holds
    assert.equal(readXlsx(declareSizeEverywhere(good, name, size + 5000)).sheets[0].cells.size, 1);
  }
});

test('zip variants of other writers read the same: ZIP64 extra fields, data descriptors', () => {
  for (const files of [richLike(), excelLike()]) {
    const plain = zip(files);
    const expected = readXlsx(plain);
    for (const options of [
      { zip64: 'all' }, { zip64: 'local' }, { zip64: 'central' }, { descriptors: true },
      { descriptors: true, zip64: 'all' }, { descriptors: true, zip64: 'local' },
    ]) {
      const variant = rezip(plain, options);
      assert.notDeepEqual(variant, plain);
      assert.deepEqual(readXlsx(variant), expected, JSON.stringify(options));
    }
  }
  // a ZIP64 field that is missing leaves the all-ones value, which no file of ours can have
  const lost = rezip(zip(tinyPackage(sheetXml(''))), { zip64: 'central' });
  const view = new DataView(lost.buffer);
  const record = directoryOffset(lost, 'xl/worksheets/sheet1.xml');
  view.setUint16(record + 46 + view.getUint16(record + 28, true), 0x5455, true);   // the extra field gets another id
  assert.equal(codeOf(() => readXlsx(lost)), 'too-large');
});

test('bytes after the end of a packed part are left alone, but not without limit', () => {
  const name = 'xl/worksheets/sheet1.xml';
  const plain = zip(tinyPackage(sheetXml('<row r="1"><c r="A1"><v>1</v></c></row>')));
  const junk = (length) => new Uint8Array(length).fill(0x55);
  assert.equal(at(readXlsx(rezip(plain, { tail: { [name]: junk(1000) } })).sheets[0], 'A1').v, 1);
  // a long run of input that gives no output is no stream a packer writes (and costs the inflater a copy each time)
  const long = rezip(plain, { tail: { [name]: junk(5_000_000) } });
  const start = performance.now();
  assert.equal(codeOf(() => readXlsx(long)), 'bad-xml');
  const ms = performance.now() - start;
  assert.ok(ms < 500, `${Math.round(ms)} ms`);
});

test('the number of cells, merges and shared strings is capped', () => {
  const rows = `<row>${'<c><v>1</v></c>'.repeat(30)}</row><row>${'<c><v>2</v></c>'.repeat(20)}</row>`;
  const files = tinyPackage(sheetXml(rows));
  assert.equal(readXlsx(zip(files), { maxCells: 50 }).sheets[0].cells.size, 50);
  assert.equal(codeOf(() => readXlsx(zip(files), { maxCells: 49 })), 'too-large');
  // the cap is for the whole workbook, not per sheet
  assert.equal(codeOf(() => readXlsx(zip(excelLike()), { maxCells: 30 })), 'too-large');
  assert.equal(readXlsx(zip(excelLike()), { maxCells: 45 }).sheets.length, 2);

  const merged = tinyPackage(sheetXml('', `<mergeCells>${'<mergeCell ref="A1:B2"/>'.repeat(6)}</mergeCells>`));
  assert.equal(codeOf(() => readXlsx(zip(merged), { maxCells: 5 })), 'too-large');
  const strings = `${DECL}<sst xmlns="${NS_MAIN}">${'<si><t>가</t></si>'.repeat(6)}</sst>`;
  assert.equal(codeOf(() => readXlsx(zip(tinyPackage(sheetXml(''), { strings })), { maxCells: 5 })), 'too-large');
});

test('random damage gives a workbook or an XlsxError, nothing else', () => {
  let seed = 20261203;
  const random = (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed % n;
  };
  for (const build of [excelLike, prefixedLike, richLike]) {
    const good = zip(build());
    for (let round = 0; round < 400; round += 1) {
      const bad = good.slice();
      for (let k = 0; k <= round % 3; k += 1) bad[random(bad.length)] = random(256);
      try {
        const wb = readXlsx(bad);
        assert.ok(Array.isArray(wb.sheets));
      } catch (err) {
        assert.ok(err instanceof XlsxError, `round ${round}: ${err && err.stack ? err.stack : err}`);
      }
    }
  }
});
