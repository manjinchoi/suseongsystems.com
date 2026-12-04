// Reads an .xlsx file into plain values: for every worksheet its cells (value, formula text, number format), its
// merges and its pictures. Nothing is calculated — a formula comes back as text next to the result the file cached.
// Whatever is wrong with a file ends in an XlsxError with a Korean message; no other error leaves this module.
import { Inflate, strFromU8 } from '../vendor/fflate.js';
import { toDateSerial } from '../core/num.js';
import { XlsxError, parseXml, scanXml } from './xml.js';

export { XlsxError };

/**
 * @typedef {{ v: string|number|boolean|null, f: string|null, sharedFormula: boolean, fmtCode: string, isDate: boolean }} RawCell
 * @typedef {{ name: string, hidden: boolean, cells: Map<string, RawCell>, maxRow: number, maxCol: number,
 *             merges: { r1: number, c1: number, r2: number, c2: number }[] }} RawSheet
 * @typedef {{ sheet: string, name: string, mime: string, bytes: Uint8Array, r: number, c: number }} RawImage
 * @typedef {{ application: string, date1904: boolean, sheets: RawSheet[], images: RawImage[] }} RawWorkbook
 */

const MAX_ROWS = 1_048_576;      // the sheet grid: rows 1..1048576, columns A..XFD
const MAX_COLS = 16_384;
const MAX_ENTRIES = 65_535;      // what a classic zip directory can list; a workbook has a few dozen entries
const DATE_1904_SHIFT = 1462;    // a workbook that counts days from 1904 is this many days behind the usual count
const SECONDS_PER_DAY = 86_400;

// The zip format (PKWARE APPNOTE): record signatures, the ZIP64 extra field, the UTF-8 name flag, packing methods.
const ZIP_END = 0x06054B50;
const ZIP64_LOCATOR = 0x07064B50;
const ZIP64_END = 0x06064B50;
const ZIP_DIRECTORY_RECORD = 0x02014B50;
const ZIP_LOCAL_HEADER = 0x04034B50;
const ZIP64_EXTRA = 0x0001;
const ZIP_UTF8_NAME = 0x0800;
const ZIP_ALL_ONES = 0xFFFFFFFF;  // a size or offset given in the ZIP64 extra field instead
const ZIP_STORED = 0;
const ZIP_DEFLATED = 8;
const ZIP_MAX_COMMENT = 0xFFFF;
// Packed data is inflated in pieces of at most this size: one piece of the most compressible data unpacks to about
// 1000 times its size, so a part that unpacks to more than it declared is stopped after at most ~17 MB of extra
// work. The first pieces of a part are smaller (1, 2, 4, 8 KiB), which finds out a part declared small sooner.
const INFLATE_PIECE = 16 * 1024;
const INFLATE_FIRST_PIECE = 1024;
// DEFLATE gives output before this much input has gone in (a stored block holds at most 65,535 bytes); more input
// without output is data after the end of the stream, or no stream a packer writes.
const INFLATE_MAX_STALL = 0x10000 + 2 * INFLATE_PIECE;

// Number formats that have an id but no text in the file (ECMA-376 Part 1, 18.8.30). Ids that mean something else in
// every language (5-8, 27-36, 41-44, 50-58) are listed as Korean Excel shows them; 14 and 22 as Excel displays them.
const BUILTIN_FORMATS = Object.freeze({
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00',
  5: '"₩"#,##0;\\-"₩"#,##0', 6: '"₩"#,##0;[Red]\\-"₩"#,##0',
  7: '"₩"#,##0.00;\\-"₩"#,##0.00', 8: '"₩"#,##0.00;[Red]\\-"₩"#,##0.00',
  9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: 'm/d/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM',
  20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yyyy h:mm',
  27: 'yyyy"年" mm"月" dd"日"', 28: 'mm-dd', 29: 'mm-dd', 30: 'mm-dd-yy', 31: 'yyyy"년" mm"월" dd"일"',
  32: 'h"시" mm"분"', 33: 'h"시" mm"분" ss"초"', 34: 'yyyy-mm-dd', 35: 'yyyy-mm-dd', 36: 'yyyy"年" mm"月" dd"日"',
  37: '#,##0_);(#,##0)', 38: '#,##0_);[Red](#,##0)', 39: '#,##0.00_);(#,##0.00)', 40: '#,##0.00_);[Red](#,##0.00)',
  41: '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-', 42: '_-"₩"* #,##0_-;\\-"₩"* #,##0_-;_-"₩"* "-"_-;_-@_-',
  43: '_-* #,##0.00_-;\\-* #,##0.00_-;_-* "-"??_-;_-@_-',
  44: '_-"₩"* #,##0.00_-;\\-"₩"* #,##0.00_-;_-"₩"* "-"??_-;_-@_-',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@',
  50: 'yyyy"年" mm"月" dd"日"', 51: 'mm-dd', 52: 'yyyy-mm-dd', 53: 'yyyy-mm-dd', 54: 'mm-dd', 55: 'yyyy-mm-dd',
  56: 'yyyy-mm-dd', 57: 'yyyy"年" mm"月" dd"日"', 58: 'mm-dd',
});
const GENERAL = Object.freeze({ code: 'General', isDate: false, isCalendar: false });

const IMAGE_TYPES = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['gif', 'image/gif'], ['bmp', 'image/bmp'],
  ['webp', 'image/webp'], ['svg', 'image/svg+xml'], ['tif', 'image/tiff'], ['tiff', 'image/tiff'],
  ['emf', 'image/x-emf'], ['wmf', 'image/x-wmf'],
]);

// Written so that no text has two ways to match: a long run of digits with junk after it is refused in one pass.
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const INDEX = /^\d{1,9}$/;
const ISO_DATE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?)?(?:Z|[+-]\d{2}:\d{2})?$/;
const X_ESCAPE = /_x([0-9A-Fa-f]{4})_/g;
// What a number format shows literally: "quoted text", [colour / condition / locale], \x, _x (a gap as wide as x), *x (fill).
const FORMAT_LITERALS = /"[^"]*"?|\[[^\]]*\]?|\\.|_.|\*./g;
const DATE_LETTER = /(?:^|[^0#])[ymd](?![0#])/i;
const CALENDAR_LETTER = /(?:^|[^0#])[yd](?![0#])/i;   // a year or a day: a calendar date, not only a time of day

// ---------------------------------------------------------------------------------------------------------------
// The zip package
// ---------------------------------------------------------------------------------------------------------------

/** '%EB%8F%84%EC%9E%A5%201.gif' -> '도장 1.gif'. Text with a "%" that is not an escape stays as it is. */
function percentDecode(text) {
  if (!text.includes('%')) return text;
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Part names compare the way Office compares them: any case, either slash, no leading slash, %-escapes decoded. */
function partKey(name) {
  return percentDecode(String(name).replace(/\\/g, '/').replace(/^\/+/, '')).toLowerCase();
}

/** Little-endian reads from the file. A read outside it means a broken zip ('bad-xml'). */
function byteReader(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const check = (at, size) => {
    if (!(at >= 0 && at + size <= data.length)) throw new XlsxError('bad-xml');
  };
  return {
    u16(at) {
      check(at, 2);
      return view.getUint16(at, true);
    },
    u32(at) {
      check(at, 4);
      return view.getUint32(at, true);
    },
    /** A 64-bit field as a number: exact up to 2^53, which is far beyond any file this reader accepts. */
    u64(at) {
      check(at, 8);
      return view.getUint32(at, true) + view.getUint32(at + 4, true) * 0x1_0000_0000;
    },
  };
}

/**
 * Where the zip directory starts and how many records it holds, from the end record: the last one in the file,
 * behind the directory and before a comment of at most 65,535 bytes. When a ZIP64 locator sits just before it and
 * points to a ZIP64 end record, the full-width values of that record count.
 */
function findDirectory(data, read) {
  const last = data.length - 22;
  for (let at = last; at >= 0 && last - at <= ZIP_MAX_COMMENT; at -= 1) {
    if (read.u32(at) !== ZIP_END) continue;
    let count = read.u16(at + 10);
    let offset = read.u32(at + 16);
    if (at >= 20 && read.u32(at - 20) === ZIP64_LOCATOR) {
      const end = read.u64(at - 12);
      if (end + 56 <= data.length && read.u32(end) === ZIP64_END) {
        count = read.u64(end + 32);
        offset = read.u64(end + 48);
      }
    }
    return { count, offset };
  }
  throw new XlsxError('bad-xml');
}

/**
 * The zip directory record at `at` -> { name, key, method, packedSize, size, offset, next }: the entry's name and
 * part key, its packing method, its packed and unpacked size, where its local header is and where the next record
 * starts. A size or offset written as all ones is in the ZIP64 extra field (id 1), which holds the values that need
 * it in a fixed order: unpacked size, packed size, offset. Without that field the all-ones value stays, and the
 * size guard or the bounds of the file refuse it.
 */
function readDirectoryRecord(data, read, at) {
  if (read.u32(at) !== ZIP_DIRECTORY_RECORD) throw new XlsxError('bad-xml');
  const flags = read.u16(at + 8);
  const method = read.u16(at + 10);
  let packedSize = read.u32(at + 20);
  let size = read.u32(at + 24);
  const nameEnd = at + 46 + read.u16(at + 28);
  const extraEnd = nameEnd + read.u16(at + 30);
  const next = extraEnd + read.u16(at + 32);
  let offset = read.u32(at + 42);
  if (next > data.length) throw new XlsxError('bad-xml');
  if (size === ZIP_ALL_ONES || packedSize === ZIP_ALL_ONES || offset === ZIP_ALL_ONES) {
    for (let field = nameEnd; field + 4 <= extraEnd; field += 4 + read.u16(field + 2)) {
      if (read.u16(field) !== ZIP64_EXTRA) continue;
      const end = Math.min(field + 4 + read.u16(field + 2), extraEnd);
      let value = field + 4;
      const wide = (narrow) => {
        if (narrow !== ZIP_ALL_ONES || value + 8 > end) return narrow;
        value += 8;
        return read.u64(value - 8);
      };
      size = wide(size);
      packedSize = wide(packedSize);
      offset = wide(offset);
      break;
    }
  }
  // A name is UTF-8 when the entry says so, else taken byte by byte (Latin-1); workbook part names are ASCII anyway.
  const name = strFromU8(data.subarray(at + 46, nameEnd), !(flags & ZIP_UTF8_NAME));
  return { name, key: partKey(name), method, packedSize, size, offset, next };
}

/**
 * Raw DEFLATE data -> its bytes, at most `limit` of them. The data goes into the inflater one piece at a time
 * and the output is counted as it comes: as soon as there is more than `limit`, the work stops with 'too-large'.
 * The work done is therefore bounded by the limit, not by what the data would unpack to.
 */
function inflateLimited(packed, limit) {
  const out = new Uint8Array(limit);
  let size = 0;
  const inflater = new Inflate((piece) => {
    if (piece.length > limit - size) throw new XlsxError('too-large');
    out.set(piece, size);
    size += piece.length;
  });
  let stalled = 0;
  for (let at = 0, piece = INFLATE_FIRST_PIECE; ; at += piece, piece = Math.min(piece * 2, INFLATE_PIECE)) {
    const end = Math.min(at + piece, packed.length);
    const before = size;
    inflater.push(packed.subarray(at, end), end === packed.length);
    if (end === packed.length) break;
    // The inflater keeps (and copies again) input it cannot use yet; input without output has to stop somewhere.
    stalled = size === before ? stalled + (end - at) : 0;
    if (stalled > INFLATE_MAX_STALL) throw new XlsxError('bad-xml');
  }
  return size === out.length ? out : out.subarray(0, size);
}

/**
 * The bytes of one zip entry, at most `limit` of them (more is 'too-large'): a stored entry is copied, a deflated
 * one inflated with a running count. Any other packing method means a file this reader cannot use ('bad-xml').
 */
function unpackEntry(data, read, entry, limit) {
  const header = entry.offset;
  if (read.u32(header) !== ZIP_LOCAL_HEADER) throw new XlsxError('bad-xml');
  const start = header + 30 + read.u16(header + 26) + read.u16(header + 28);
  const end = start + entry.packedSize;
  if (end > data.length) throw new XlsxError('bad-xml');
  const packed = data.subarray(start, end);
  if (entry.method === ZIP_STORED) {
    if (packed.length > limit) throw new XlsxError('too-large');
    return packed.slice();
  }
  if (entry.method !== ZIP_DEFLATED) throw new XlsxError('bad-xml');
  return inflateLimited(packed, limit);
}

/** Bytes of an XML part -> text: UTF-8, or UTF-16 when a byte-order mark says so (a few exporters write that). */
function xmlText(bytes) {
  const littleEndian = bytes[0] === 0xFF && bytes[1] === 0xFE;
  if (!littleEndian && !(bytes[0] === 0xFE && bytes[1] === 0xFF)) return strFromU8(bytes);
  let text = '';
  const units = [];
  for (let i = 2; i + 1 < bytes.length; i += 2) {
    units.push(littleEndian ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1]);
    if (units.length === 8192) {
      text += String.fromCharCode(...units);
      units.length = 0;
    }
  }
  return text + String.fromCharCode(...units);
}

/** Where the relationships of a part are kept: 'xl/workbook.xml' -> 'xl/_rels/workbook.xml.rels', '' -> '_rels/.rels'. */
function relsPath(source) {
  const cut = source.lastIndexOf('/') + 1;
  return `${source.slice(0, cut)}_rels/${source.slice(cut)}.rels`;
}

/** A relationship target ('../media/a.png', '/xl/styles.xml') seen from the part that names it -> part key. */
function resolveTarget(source, target) {
  const segments = /^[\\/]/.test(target) ? [] : source.split('/').slice(0, -1);
  for (const segment of partKey(target).split('/')) {
    if (segment === '..') segments.pop();
    else if (segment !== '' && segment !== '.') segments.push(segment);
  }
  return segments.join('/');
}

/**
 * The relationships of one part: id -> { type, target, file }. `type` is the last word of the type URI in lower case
 * ('worksheet', 'sharedstrings', 'image', …), which is the same in the transitional and the strict flavour of the
 * format; `target` is a part key, or null when it points outside the file; `file` is the target's file name.
 */
function readRels(bytes, source) {
  const found = new Map();
  if (!bytes) return found;
  for (const node of parseXml(xmlText(bytes)).children) {
    const { Id: id, Type: type = '', Target: target, TargetMode: mode } = node.attrs;
    if (node.name !== 'Relationship' || id === undefined || target === undefined) continue;
    found.set(id, {
      type: type.slice(type.lastIndexOf('/') + 1).toLowerCase(),
      target: mode === 'External' ? null : resolveTarget(source, target),
      file: percentDecode(target.slice(Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\')) + 1)),
    });
  }
  return found;
}

/** Targets inside the file of all relationships of one type. */
function targetsOf(rels, type) {
  const targets = [];
  for (const rel of rels.values()) {
    if (rel.type === type && rel.target !== null) targets.push(rel.target);
  }
  return targets;
}

// ---------------------------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------------------------

/** Excel writes characters XML cannot hold as _xHHHH_ (a line break typed on Windows arrives as _x000D_). */
function unescapeText(text) {
  return text.includes('_x') ? text.replace(X_ESCAPE, (whole, hex) => String.fromCharCode(parseInt(hex, 16))) : text;
}

/** Text of a <v> in a number cell -> number, or null when it is not a plain decimal number. */
function toNumber(text) {
  const trimmed = text.trim();
  if (!NUMBER.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  return n === 0 ? 0 : n;   // no negative zero
}

function toBoolean(text) {
  const word = text.trim().toLowerCase();
  if (word === '1' || word === 'true') return true;
  if (word === '0' || word === 'false') return false;
  return null;
}

/** '2026-12-03T12:00:00Z' (a cell of type "d") -> the Excel serial number of that moment, or null. */
function isoToSerial(text) {
  const m = ISO_DATE.exec(text.trim());
  if (m === null) return null;
  const day = toDateSerial(m[1]);
  const [hours, minutes, seconds] = [m[2], m[3], m[4]].map((part) => Number(part ?? 0));
  if (!Number.isFinite(day) || hours > 23 || minutes > 59 || seconds >= 60) return null;
  return day + (hours * 3600 + minutes * 60 + seconds) / SECONDS_PER_DAY;
}

/**
 * 'B5' -> row * MAX_COLS + col (both 0-based), or -1 when the text is not a cell inside the sheet grid.
 * One number instead of a pair keeps the per-cell work of a large sheet free of throw-away objects.
 */
function parseRef(ref) {
  const length = ref.length;
  let i = 0;
  let col = 0;
  let row = 0;
  for (; i < length; i += 1) {
    const letter = ref.charCodeAt(i) | 0x20;   // lower case
    if (letter < 97 || letter > 122) break;
    col = col * 26 + (letter - 96);
    if (col > MAX_COLS) return -1;
  }
  if (i === 0 || i === length) return -1;
  for (; i < length; i += 1) {
    const digit = ref.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return -1;
    row = row * 10 + digit;
    if (row > MAX_ROWS) return -1;
  }
  return row === 0 ? -1 : (row - 1) * MAX_COLS + (col - 1);
}

/** The value of a finished cell, by its type attribute. Text that does not fit the type is no value (null). */
function cellValue(cell, book) {
  const text = cell.value;
  switch (cell.type) {
    case 's': {
      const index = text !== null && INDEX.test(text.trim()) ? Number(text) : -1;
      return index >= 0 && index < book.strings.length ? book.strings[index] : null;
    }
    case 'inlineStr':
      if (cell.inline !== null) return cell.inline;
      return text === null ? null : unescapeText(text);
    case 'str':
      return text === null ? null : unescapeText(text);
    case 'b':
      return text === null ? null : toBoolean(text);
    case 'e':
      return null;
    case 'd':
      return text === null ? null : isoToSerial(text);
    default:
      return text === null ? null : toNumber(text);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------------------------------------------

/**
 * The workbook part -> { date1904, sheets: [the attributes of every <sheet>, in tab order] }.
 * Its start decides whether this is a workbook at all: something that is not XML (the binary .xlsb format) or has
 * another first element (a text document, a presentation) is 'no-workbook' at once, whatever follows.
 */
function readWorkbook(text) {
  if (!/^\uFEFF?\s*</.test(text)) throw new XlsxError('no-workbook');
  const sheets = [];
  let date1904 = false;
  let depth = 0;
  let inSheets = false;
  scanXml(text, {
    open(name, attrs) {
      depth += 1;
      if (depth === 1) {
        if (name !== 'workbook') throw new XlsxError('no-workbook');
      } else if (depth === 2) {
        inSheets = name === 'sheets';
        if (name === 'workbookPr') date1904 = ['1', 'true', 'on'].includes(attrs.date1904);
      } else if (depth === 3 && inSheets && name === 'sheet') {
        sheets.push(attrs);
      }
    },
    close() {
      depth -= 1;
    },
  });
  return { date1904, sheets };
}

/**
 * xl/sharedStrings.xml -> the strings. A string is the text of its <t> and of the <t> of its rich-text runs;
 * phonetic guides (<rPh>, the reading printed above CJK text) are not part of it.
 * Read as a stream: this part can be large and only the text is wanted.
 */
function readSharedStrings(text, maxItems) {
  const strings = [];
  let depth = 0;
  let item = null;    // the <si> being read
  let run = null;     // the <t> being read
  let phonetic = 0;   // > 0 inside <rPh>
  scanXml(text, {
    open(name) {
      depth += 1;
      if (depth === 2 && name === 'si') {
        item = '';
        phonetic = 0;
      } else if (item !== null && name === 'rPh') {
        phonetic += 1;
      } else if (item !== null && name === 't' && phonetic === 0) {
        run = '';
      }
    },
    close(name) {
      if (item !== null) {
        if (depth === 2) {
          if (strings.length >= maxItems) throw new XlsxError('too-large');
          strings.push(item);
          item = null;
          run = null;
        } else if (name === 'rPh') {
          phonetic = Math.max(0, phonetic - 1);
        } else if (name === 't' && run !== null) {
          item += unescapeText(run);
          run = null;
        }
      }
      depth -= 1;
    },
    text(chars) {
      if (run !== null) run += chars;
    },
  });
  return strings;
}

/**
 * What a number-format code makes of a number. `isDate`: it shows a date or a time — with everything it prints
 * literally removed, the code still has a y, d or m that does not sit next to a digit placeholder (0 or #).
 * `isCalendar`: it shows a year or a day, so the number is a day count and not only a time of day or a duration.
 */
function describeFormat(code) {
  const letters = code.replace(FORMAT_LITERALS, '');
  return { code, isDate: DATE_LETTER.test(letters), isCalendar: CALENDAR_LETTER.test(letters) };
}

/** xl/styles.xml -> for every cell format (the `s` of a cell) its number format: { code, isDate, isCalendar }. */
function readFormats(text, maxItems) {
  const custom = new Map();   // numFmtId -> code, as the file defines it
  const ids = [];             // numFmtId of each cell format
  const path = [];
  scanXml(text, {
    open(name, attrs) {
      path.push(name);
      if (path.length !== 3) return;
      if (name === 'numFmt' && path[1] === 'numFmts') custom.set(Number(attrs.numFmtId), attrs.formatCode || 'General');
      else if (name === 'xf' && path[1] === 'cellXfs') ids.push(Number(attrs.numFmtId) || 0);
      if (custom.size > maxItems || ids.length > maxItems) throw new XlsxError('too-large');
    },
    close() {
      path.pop();
    },
  });
  const byId = new Map();
  return ids.map((id) => {
    let format = byId.get(id);
    if (format === undefined) {
      format = describeFormat(custom.get(id) ?? BUILTIN_FORMATS[id] ?? 'General');
      byId.set(id, format);
    }
    return format;
  });
}

/**
 * One worksheet part -> { cells, maxRow, maxCol, merges, drawingId }.
 * Read as a stream (no tree): a sheet can hold a million cells and each needs only a moment of attention.
 * `book` carries what the sheets share: strings, formats, date1904 and the running cell count against maxCells.
 */
function readSheet(text, book) {
  const cells = new Map();
  const merges = [];
  const path = [];
  let maxRow = -1;
  let maxCol = -1;
  let drawingId = '';
  let row = -1;         // counters for rows and cells that do not say where they are
  let col = -1;
  let cell = null;      // the <c> being read
  let grab = '';        // which text is being collected: 'v', 'f', 't' (inline string) or '' for none
  let chars = '';
  let phonetic = 0;     // > 0 inside the <rPh> of an inline string

  const nextRow = (attr) => {
    let index = row + 1;
    if (attr !== undefined) index = /^\d{1,7}$/.test(attr) ? Number(attr) - 1 : -1;
    if (index < 0 || index >= MAX_ROWS) throw new XlsxError('bad-xml');
    return index;
  };

  const startCell = (attrs) => {
    let r = row;
    let c = col + 1;
    if (attrs.r !== undefined) {
      const packed = parseRef(attrs.r);
      if (packed === -1) throw new XlsxError('bad-xml');
      r = Math.floor(packed / MAX_COLS);
      c = packed % MAX_COLS;
    } else if (c >= MAX_COLS) {
      throw new XlsxError('bad-xml');
    }
    col = c;
    cell = {
      r, c, type: attrs.t, style: Number(attrs.s) || 0,
      value: null, formula: null, shared: false, inline: null, filled: false,
    };
  };

  const endCell = () => {
    // A <c> with no <v>, <f> or <is> only carries a style (a border of a merged block, a painted empty area).
    // It is not kept: such cells would stretch maxRow/maxCol far beyond what the sheet says.
    if (cell.filled) {
      book.cellCount += 1;
      if (book.cellCount > book.maxCells) throw new XlsxError('too-large');
      const format = book.formats[cell.style] ?? GENERAL;
      const f = cell.formula === null || cell.formula === '' ? null : cell.formula;
      let v = cellValue(cell, book);
      // A workbook that counts days from 1904 (old Mac files): its dates are handed out in the usual count.
      if (book.date1904 && format.isCalendar && cell.type !== 'd' && typeof v === 'number') v += DATE_1904_SHIFT;
      cells.set(`${cell.r},${cell.c}`, {
        v,
        f,
        sharedFormula: cell.shared && f === null,
        fmtCode: format.code,
        isDate: format.isDate || cell.type === 'd',
      });
      if (cell.r > maxRow) maxRow = cell.r;
      if (cell.c > maxCol) maxCol = cell.c;
    }
    cell = null;
  };

  const addMerge = (ref) => {
    const corners = String(ref ?? '').split(':');
    const a = parseRef(corners[0]);
    const b = corners.length === 1 ? a : parseRef(corners[1]);
    if (corners.length > 2 || a === -1 || b === -1) return;
    if (merges.length >= book.maxCells) throw new XlsxError('too-large');
    const r1 = Math.floor(a / MAX_COLS);
    const r2 = Math.floor(b / MAX_COLS);
    const c1 = a % MAX_COLS;
    const c2 = b % MAX_COLS;
    merges.push({ r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) });
  };

  scanXml(text, {
    open(name, attrs) {
      path.push(name);
      const depth = path.length;
      if (depth === 1) {
        if (name !== 'worksheet') throw new XlsxError('bad-xml');
      } else if (depth === 2) {
        if (name === 'drawing') drawingId = attrs.id ?? '';
      } else if (path[1] === 'mergeCells') {
        if (depth === 3 && name === 'mergeCell') addMerge(attrs.ref);
      } else if (path[1] !== 'sheetData' || path[2] !== 'row') {
        // nothing else in a sheet matters here
      } else if (depth === 3) {
        row = nextRow(attrs.r);
        col = -1;
      } else if (depth === 4) {
        if (name === 'c') startCell(attrs);
      } else if (cell === null) {
        // inside something that is not a cell
      } else if (depth === 5) {
        if (name === 'v' || name === 'f') {
          grab = name;
          chars = '';
          cell.filled = true;
          if (name === 'f') cell.shared = attrs.t === 'shared';
        } else if (name === 'is') {
          cell.inline = '';
          cell.filled = true;
        }
      } else if (path[4] === 'is') {
        if (name === 'rPh') {
          phonetic += 1;
        } else if (name === 't' && phonetic === 0) {
          grab = 't';
          chars = '';
        }
      }
    },
    close(name) {
      const depth = path.length;
      path.pop();
      if (cell === null) return;
      if (depth === 4) {
        endCell();
      } else if (depth === 5) {
        if (grab === 'v') cell.value = chars;
        else if (grab === 'f') cell.formula = chars;
        grab = '';
        phonetic = 0;
      } else if (name === 'rPh') {
        phonetic = Math.max(0, phonetic - 1);
      } else if (name === 't' && grab === 't') {
        cell.inline += unescapeText(chars);
        grab = '';
      }
    },
    text(value) {
      if (grab !== '') chars += value;
    },
  });
  return { cells, maxRow, maxCol, merges, drawingId };
}

/** First child element with that local name (undefined when there is none, or no parent). */
function child(node, name) {
  return node?.children.find((kid) => kid.name === name);
}

/** Text of a drawing's <xdr:col> / <xdr:row> -> 0-based index, or -1. */
function anchorIndex(node, limit) {
  const text = node?.text.trim() ?? '';
  const index = INDEX.test(text) ? Number(text) : -1;
  return index < limit ? index : -1;
}

/**
 * One drawing part -> the pictures in it that sit at a cell and whose bytes are in the file.
 * `rels` are the drawing's relationships, `parts` the unpacked package.
 */
function readImages(sheetName, text, rels, parts) {
  const images = [];
  // anchor: the { r, c } of the cell anchor this node is inside of, or null
  const visit = (node, anchor) => {
    if (node.name === 'AlternateContent') {
      // the same content twice, for programs that do and do not know a newer feature: one of the two is enough
      const branch = child(node, 'Choice') ?? child(node, 'Fallback');
      if (branch !== undefined) visit(branch, anchor);
      return;
    }
    let inside = anchor;
    if (anchor === null && (node.name === 'oneCellAnchor' || node.name === 'twoCellAnchor')) {
      const from = child(node, 'from');
      const r = anchorIndex(child(from, 'row'), MAX_ROWS);
      const c = anchorIndex(child(from, 'col'), MAX_COLS);
      if (r === -1 || c === -1) return;
      inside = { r, c };
    } else if (anchor !== null && node.name === 'blip') {
      const rel = rels.get(node.attrs.embed);
      const packed = rel !== undefined && rel.type === 'image' && rel.target !== null ? parts.get(rel.target) : undefined;
      if (packed !== undefined) {
        const extension = rel.file.slice(rel.file.lastIndexOf('.') + 1).toLowerCase();
        const mime = IMAGE_TYPES.get(extension) ?? 'application/octet-stream';
        // The unzip buffer is as large as the zip directory claimed; a picture gets exactly its own bytes.
        const bytes = packed.byteLength === packed.buffer.byteLength ? packed : packed.slice();
        images.push({ sheet: sheetName, name: rel.file, mime, bytes, r: anchor.r, c: anchor.c });
      }
    }
    for (const kid of node.children) visit(kid, inside);
  };
  visit(parseXml(text), null);
  return images;
}

/** docProps/app.xml -> the name of the program that wrote the file ('' when unknown). */
function readApplication(bytes) {
  if (bytes === undefined) return '';
  try {
    return child(parseXml(xmlText(bytes)), 'Application')?.text.trim() ?? '';
  } catch {
    return '';   // document properties are only a hint; a broken one must not stop the import
  }
}

/** A zip that starts like one -> RawWorkbook. Throws XlsxError, or whatever the inflater throws on broken data. */
function readPackage(data, { maxUnzippedBytes, maxCells }) {
  const read = byteReader(data);
  // Pass 1: look at every record of the zip directory before anything is unpacked. This is the size guard.
  const directory = findDirectory(data, read);
  if (directory.count > MAX_ENTRIES) throw new XlsxError('too-large');
  const entries = [];
  const names = new Set();
  let packed = 0;
  let declared = 0;
  for (let i = 0, at = directory.offset; i < directory.count; i += 1) {
    const entry = readDirectoryRecord(data, read, at);
    at = entry.next;
    packed += entry.packedSize;
    declared += Math.max(entry.packedSize, entry.size);
    if (!(declared <= maxUnzippedBytes)) throw new XlsxError('too-large');
    // More packed bytes than the file has: entries share their data (a bomb built from overlaps) or the directory lies.
    if (packed > data.length) throw new XlsxError('bad-xml');
    entries.push(entry);
    names.add(entry.key);
  }
  // No entry may unpack to more than its record declared, nor to more than is left of maxUnzippedBytes. The
  // declared sizes are not trusted: the count of what comes out stops a part that claims less than it holds.
  let left = maxUnzippedBytes;
  const unpack = (isWanted) => {
    const parts = new Map();
    for (const entry of entries) {
      if (!isWanted(entry.key)) continue;
      const bytes = unpackEntry(data, read, entry, Math.min(entry.size, left));
      left -= bytes.length;
      parts.set(entry.key, bytes);
    }
    return parts;
  };
  // The small relationship parts say which parts make up the workbook; everything else is never unpacked.
  const relParts = unpack((key) => key.endsWith('.rels'));
  const relsCache = new Map();
  const relsOf = (source) => {
    let rels = relsCache.get(source);
    if (rels === undefined) {
      rels = readRels(relParts.get(relsPath(source)), source);
      relsCache.set(source, rels);
    }
    return rels;
  };
  const existing = (rels, type) => targetsOf(rels, type).find((target) => names.has(target));

  const main = existing(relsOf(''), 'officedocument') ?? 'xl/workbook.xml';
  if (!names.has(main)) throw new XlsxError('no-workbook');
  const appPart = existing(relsOf(''), 'extended-properties') ?? 'docprops/app.xml';
  const stringsPart = existing(relsOf(main), 'sharedstrings');
  const stylesPart = existing(relsOf(main), 'styles');

  // Pass 2: unpack exactly the parts that are read below.
  const wanted = new Set([main, appPart, stringsPart, stylesPart]);
  for (const sheetPart of targetsOf(relsOf(main), 'worksheet')) {
    wanted.add(sheetPart);
    for (const drawingPart of targetsOf(relsOf(sheetPart), 'drawing')) {
      wanted.add(drawingPart);
      for (const imagePart of targetsOf(relsOf(drawingPart), 'image')) wanted.add(imagePart);
    }
  }
  const parts = unpack((key) => wanted.has(key));
  const textOf = (part) => {
    const bytes = parts.get(part);
    if (bytes === undefined) throw new XlsxError('bad-xml');
    return xmlText(bytes);
  };

  const workbook = readWorkbook(textOf(main));
  const { date1904 } = workbook;
  const book = {
    strings: stringsPart === undefined ? [] : readSharedStrings(textOf(stringsPart), maxCells),
    formats: stylesPart === undefined ? [] : readFormats(textOf(stylesPart), maxCells),
    date1904,
    maxCells,
    cellCount: 0,
  };

  const sheets = [];
  const images = [];
  for (const { id, name = '', state } of workbook.sheets) {
    const rel = relsOf(main).get(id);
    if (rel === undefined) throw new XlsxError('bad-xml');
    if (rel.type !== 'worksheet') continue;   // chart sheets, dialog sheets and macro sheets have no cells
    if (rel.target === null) throw new XlsxError('bad-xml');
    const { cells, maxRow, maxCol, merges, drawingId } = readSheet(textOf(rel.target), book);
    sheets.push({ name, hidden: state === 'hidden' || state === 'veryHidden', cells, maxRow, maxCol, merges });
    const drawing = relsOf(rel.target).get(drawingId);
    if (drawing !== undefined && drawing.type === 'drawing' && drawing.target !== null && parts.has(drawing.target)) {
      for (const image of readImages(name, textOf(drawing.target), relsOf(drawing.target), parts)) images.push(image);
    }
  }
  return { application: readApplication(parts.get(appPart)), date1904, sheets, images };
}

// ---------------------------------------------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------------------------------------------

/**
 * Reads the bytes of an .xlsx file.
 *
 * Returns RawWorkbook = { application, date1904, sheets, images }:
 * - `application`: the program named in the document properties ('' when the file does not say).
 * - `date1904`: true when the file itself counts days from 1904 (old Mac workbooks). Its dates are already
 *   converted (see `v`); the flag only tells where numbers that are not formatted as dates may come from.
 * - `sheets`: the worksheets in workbook order (chart sheets are left out), each
 *   { name, hidden, cells: Map<'r,c', RawCell>, maxRow, maxCol, merges: [{ r1, c1, r2, c2 }] } with 0-based rows and
 *   columns; maxRow / maxCol are the largest indexes that hold a cell, -1 for an empty sheet.
 * - `images`: the pictures anchored at a cell, { sheet (its name), name (file name), mime, bytes, r, c }.
 *
 * RawCell = { v, f, sharedFormula, fmtCode, isDate }:
 * - `v`: string, number, boolean, or null (an error value, a formula without a cached result, unreadable content).
 *   A date is a number: the serial that counts days from 1900 (2026-12-03 is 46359), also for a file that counts
 *   from 1904 — there 1462 is added to every number whose format shows a year or a day.
 * - `f`: formula text without '=', or null. Formulas are never evaluated here.
 * - `sharedFormula`: true for a cell that takes its formula from another cell (shared formula); its `f` is null.
 * - `fmtCode`: the number-format code ('General' when the file has none); `isDate`: whether that code shows a date
 *   or time. It describes the format only — check that `v` is a number before treating it as a date serial.
 * A cell that only carries a style (no value, no formula) is not in the map; a cell whose content could not be
 * turned into a value (an error, text in a number cell) is, with `v` null.
 *
 * Throws XlsxError with code 'not-zip' (not an .xlsx at all), 'encrypted' (password-protected, or the old .xls
 * format), 'too-large' (the file, what it unpacks to, or its cell count is beyond the limits; also a part that
 * unpacks to more than its zip directory record declared), 'no-workbook' (a zip without a workbook in it) or
 * 'bad-xml' (damaged content). No other error is thrown for any input.
 *
 * The zip is read here (ZIP64 fields and data descriptors included). Unpacking a part stops as soon as it gives more
 * bytes than its record declared, so the work stays bounded by the limits whatever the packed data would unpack to.
 *
 * @param {Uint8Array|ArrayBuffer} bytes
 * @param {{ maxBytes?: number, maxUnzippedBytes?: number, maxCells?: number }} [options]
 *   maxBytes: largest file accepted. maxUnzippedBytes: largest total size the zip directory may declare, checked
 *   before anything is unpacked, and the most that all unpacked parts together may give. maxCells: most cells in
 *   the whole workbook (and most shared strings, merges of a sheet and cell formats).
 * @returns {RawWorkbook}
 */
export function readXlsx(bytes, options) {
  const { maxBytes = 20_000_000, maxUnzippedBytes = 200_000_000, maxCells = 2_000_000 } = options ?? {};
  let data = bytes;
  if (data instanceof ArrayBuffer) data = new Uint8Array(data);
  if (!(data instanceof Uint8Array)) throw new XlsxError('not-zip');
  if (data.length > maxBytes) throw new XlsxError('too-large');
  // An OLE2 compound file: the old binary .xls, or the wrapper Excel puts around a password-protected .xlsx.
  if (data[0] === 0xD0 && data[1] === 0xCF && data[2] === 0x11 && data[3] === 0xE0) throw new XlsxError('encrypted');
  if (data[0] !== 0x50 || data[1] !== 0x4B) throw new XlsxError('not-zip');   // every zip starts with "PK"
  try {
    return readPackage(data, { maxUnzippedBytes, maxCells });
  } catch (err) {
    if (err instanceof XlsxError) throw err;
    // The inflater gave up, or damaged content led somewhere unexpected: for the user it is a broken file.
    throw new XlsxError('bad-xml', { cause: err });
  }
}

/**
 * The cell at a 0-based row and column of a sheet returned by readXlsx (rawCell(sheet, 0, 0) is A1).
 *
 * @param {RawSheet} sheet
 * @param {number} r
 * @param {number} c
 * @returns {RawCell|undefined} undefined when the sheet has no value or formula there
 */
export function rawCell(sheet, r, c) {
  return sheet.cells.get(`${r},${c}`);
}
