// The shared price list 품목단가표.xlsx: reading it (after xlsx/read.js unpacked it) into catalogue rows, merging the
// rows a user registers from a quote, and turning a quote row into a catalogue row. sheet/build-catalog.js writes the
// file. People edit the file in Excel, so the reader accepts the usual variations of a hand-kept list: other header
// texts, a title above the table, numbers typed as text, dates as date cells or as text, extra columns.
// The program writes the file from what this reader understood, so the reader also lists what such a rewrite would
// drop or change (other sheets, cells outside the table, formulas, values it could not read, pictures): a file with
// any of that is never written by the program.
import { MAX_WON, fromDateSerial, isIsoDate, milliToText, todayLocalISO } from '../core/num.js';
import { matchKey, normaliseText, sourceLabelOf } from '../core/model.js';
import { COST_PART_KEYS } from '../core/labels.js';
import { cellRef, colName } from '../sheet/spec.js';
import { CATALOG_SHEET, GUIDE_SHEET } from '../sheet/build-catalog.js';

export const NO_HEADER_ISSUE = '품목단가표에서 "품명"·"단가" 머리글을 찾지 못했습니다.';

const HEADER_SCAN_ROWS = 10;
const MAX_ROW_ISSUES = 30;
const MAX_LISTED_ROWS = 10;
const MAX_LISTED_CELLS = 3;         // cells named in one loss line
const MAX_LISTED_SHEETS = 5;
const SHOWN_TEXT = 20;
const BASES = Object.freeze(['confirmed', 'estimated', 'assumed']);
const BASIS_BY_TEXT = new Map([
  ['확인', 'confirmed'], ['추정', 'estimated'], ['가정', 'assumed'],
  ['confirmed', 'confirmed'], ['estimated', 'estimated'], ['assumed', 'assumed'],
]);
const DIGIT_READS_VOWEL = new Set(['2', '4', '5', '9']);   // 이, 사, 오, 구 end in a vowel
const DATE_TEXT = /^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\s*\.?$/;
const DATE_DIGITS = /^(\d{4})(\d{2})(\d{2})$/;
const NUMBER_TEXT = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

/**
 * The header texts the reader knows, as headerKey() turns them out, and the field each one fills. An amount
 * header also says how many won one unit of the column is.
 */
const HEADER_FIELDS = new Map([
  ['분류', { field: 'category' }],
  ['품명', { field: 'name' }],
  ['사양', { field: 'spec' }], ['규격', { field: 'spec' }],
  ['단위', { field: 'unit' }],
  ['단가(천원)', { field: 'price', scale: 1000 }], ['단가(원)', { field: 'price', scale: 1 }],
  ['단가', { field: 'price', scale: 1 }],
  ['원가(천원)', { field: 'cost', scale: 1000 }], ['원가(원)', { field: 'cost', scale: 1 }],
  ['원가', { field: 'cost', scale: 1 }],
  ['근거등급', { field: 'basis' }], ['근거', { field: 'basis' }],
  ['출처', { field: 'source' }],
  ['기준일', { field: 'date' }],
  ['비고', { field: 'remark' }],
]);
const TEXT_FIELDS = Object.freeze(['category', 'spec', 'unit', 'source', 'remark']);
const AMOUNT_LABEL = Object.freeze({ price: '단가', cost: '원가' });
// Where a cell outside the table is, as a loss line names it (in this order).
const OUTSIDE_PLACES = Object.freeze([['above', '머리글 위'], ['unnamed', '머리글 없는 열'], ['nameless', '품명 없는 행']]);

// ---------------------------------------------------------------------------------------------------------------------
// small helpers

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A header or sheet name as it is compared: compatibility forms folded (full-width brackets), no spaces, lower case. */
function headerKey(text) {
  return normaliseText(text).normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

/** The object particle for a word: '협의를', '미정을'; '을(를)' when the last character does not tell. */
function objectParticle(word) {
  const last = word.at(-1) ?? '';
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 === 0 ? '를' : '을';
  if (/\d/.test(last)) return DIGIT_READS_VOWEL.has(last) ? '를' : '을';
  return '을(를)';
}

/** A text as it is quoted in an issue: at most SHOWN_TEXT characters, then '…'. */
function shown(text) {
  const chars = [...text];
  return chars.length > SHOWN_TEXT ? `${chars.slice(0, SHOWN_TEXT).join('')}…` : text;
}

/** A number as people read it: at most 15 significant digits (what Excel shows), without exponent noise. */
function numberText(value) {
  return String(Number(value.toPrecision(15)));
}

/** The cell at row r, column c (0-based) of a sheet unpacked by readXlsx, or undefined. */
function cellAt(sheet, r, c) {
  return sheet.cells.get(`${r},${c}`);
}

/** The text a cell shows in a text column: text trimmed, a number as its digits (a date as YYYY-MM-DD), else ''. */
function cellText(cell) {
  const v = cell?.v;
  if (typeof v === 'string') return v.normalize('NFC').trim();
  if (typeof v === 'number' && Number.isFinite(v)) return cell.isDate ? fromDateSerial(v) : numberText(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return '';
}

/** A finite number's decimal digits without sign and exponent: 1.5e-7 -> { int: '0', frac: '00000015' }. */
function decimalDigits(value) {
  const m = /^(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(Math.abs(value)));
  let int = m[1];
  let frac = m[2] ?? '';
  const exp = Number(m[3] ?? 0);
  if (exp > 0) {
    const moved = frac.padEnd(exp, '0');
    int += moved.slice(0, exp);
    frac = moved.slice(exp);
  } else if (exp < 0) {
    const padded = int.padStart(1 - exp, '0');
    int = padded.slice(0, padded.length + exp);
    frac = padded.slice(padded.length + exp) + frac;
  }
  return { int, frac };
}

/**
 * An amount of a catalogue column in whole won. The value is first taken to 15 significant digits (what Excel
 * shows and stores as typed), then multiplied by the scale on its decimal digits and rounded half away from zero.
 * @param {number} value
 * @param {1|1000} scale won per unit of the column
 * @returns {{ won: number, whole: boolean }|null} whole = no rounding was needed; null beyond MAX_WON
 */
function toWon(value, scale) {
  if (!Number.isFinite(value)) return null;
  const typed = Number(value.toPrecision(15));
  const shift = scale === 1000 ? 3 : 0;
  const { int, frac } = decimalDigits(typed);
  const padded = frac.padEnd(shift, '0');
  const rest = padded.slice(shift);
  let won = BigInt(int + padded.slice(0, shift));
  if (rest !== '' && rest[0] >= '5') won += 1n;
  if (won > BigInt(MAX_WON)) return null;
  const amount = typed < 0 ? -Number(won) : Number(won);
  return { won: amount === 0 ? 0 : amount, whole: /^0*$/.test(rest) };
}

/** A whole number as the calculation reads it, else null. */
function whole(value) {
  if (!Number.isSafeInteger(value)) return null;
  return value === 0 ? 0 : value;
}

const textOf = (value) => (typeof value === 'string' ? value : '');

// ---------------------------------------------------------------------------------------------------------------------
// reading

/** Whether the value looks like a sheet of a RawWorkbook. */
function isRawSheet(sheet) {
  return isRecord(sheet) && sheet.cells instanceof Map && Number.isInteger(sheet.maxRow)
    && Number.isInteger(sheet.maxCol);
}

/** The 0-based row of the header (the first of the top 10 rows with 품명 and a price header), or null. */
function headerRowOf(sheet) {
  const lastRow = Math.min(sheet.maxRow, HEADER_SCAN_ROWS - 1);
  for (let r = 0; r <= lastRow; r += 1) {
    let name = false;
    let price = false;
    for (let c = 0; c <= sheet.maxCol; c += 1) {
      const v = cellAt(sheet, r, c)?.v;
      if (typeof v !== 'string') continue;
      const field = HEADER_FIELDS.get(headerKey(v))?.field;
      if (field === 'name') name = true;
      if (field === 'price') price = true;
    }
    if (name && price) return r;
  }
  return null;
}

/** The sheet named 품목단가표 (spaces ignored) when it has a header row, else the first visible sheet that has one. */
function findTable(raw) {
  const sheets = (Array.isArray(raw?.sheets) ? raw.sheets : []).filter(isRawSheet);
  const target = headerKey(CATALOG_SHEET);
  const named = sheets.find((sheet) => headerKey(sheet.name) === target);
  const namedRow = named ? headerRowOf(named) : null;
  if (namedRow !== null) return { sheet: named, headerRow: namedRow };
  for (const sheet of sheets) {
    if (sheet === named || sheet.hidden === true) continue;
    const headerRow = headerRowOf(sheet);
    if (headerRow !== null) return { sheet, headerRow };
  }
  return null;
}

/**
 * The columns of the table: the first column whose header names a field fills that field; every other column with a
 * header is an extra column (a repeated header text gets ' (2)', ' (3)' …); columns without a header are not read.
 */
function mapColumns(sheet, headerRow) {
  const fields = {};
  const extras = [];
  const unnamed = [];
  const taken = new Set();
  for (let c = 0; c <= sheet.maxCol; c += 1) {
    const text = cellText(cellAt(sheet, headerRow, c));
    if (headerKey(text) === '') {
      unnamed.push(c);
      continue;
    }
    const known = HEADER_FIELDS.get(headerKey(text));
    if (known && !fields[known.field]) {
      fields[known.field] = { c, scale: known.scale ?? 1 };
      continue;
    }
    let header = normaliseText(text);
    for (let n = 2; taken.has(header); n += 1) header = `${normaliseText(text)} (${n})`;
    taken.add(header);
    extras.push({ c, header });
  }
  return { fields, extras, unnamed };
}

/** Collects the issues of one read: row issues up to MAX_ROW_ISSUES, rounded amounts and unread columns. */
function issueLog() {
  const rowIssues = [];
  let hidden = 0;
  const rounded = [];
  return {
    row(text) {
      if (rowIssues.length < MAX_ROW_ISSUES) rowIssues.push(text);
      else hidden += 1;
    },
    rounded(excelRow) {
      if (rounded.at(-1) !== excelRow) rounded.push(excelRow);
    },
    lines(head) {
      const out = [...head, ...rowIssues];
      if (hidden > 0) out.push(`그 밖에 읽지 못한 값이 ${hidden}건 더 있습니다.`);
      if (rounded.length > 0) {
        const listed = rounded.slice(0, MAX_LISTED_ROWS).map((r) => `${r}행`).join(', ');
        const more = rounded.length > MAX_LISTED_ROWS ? ` 외 ${rounded.length - MAX_LISTED_ROWS}행` : '';
        out.push(`원 단위 아래 값이 있는 단가·원가를 원 단위로 반올림했습니다: ${listed}${more}`);
      }
      return out;
    },
  };
}

/** A price or cost cell in whole won; null for an empty cell and for a value that cannot be read (reported). */
function readAmount(cell, scale, label, excelRow, log) {
  if (!cell) return null;
  const v = cell.v;
  let value;
  if (typeof v === 'number') value = v;
  else if (typeof v === 'string') {
    const text = v.normalize('NFKC').replace(/[\s,]/g, '');
    if (text === '') return null;
    if (!NUMBER_TEXT.test(text)) {
      const quoted = shown(v.trim());
      log.row(`${excelRow}행: ${label} "${quoted}"${objectParticle(quoted)} 읽지 못했습니다`);
      return null;
    }
    value = Number(text);
  } else if (typeof v === 'boolean') {
    const quoted = v ? 'TRUE' : 'FALSE';
    log.row(`${excelRow}행: ${label} "${quoted}"${objectParticle(quoted)} 읽지 못했습니다`);
    return null;
  } else {
    if ((cell.f !== null && cell.f !== undefined) || cell.sharedFormula === true) {
      log.row(`${excelRow}행: ${label} 수식의 값을 읽지 못했습니다`);
    }
    return null;
  }
  const amount = toWon(value, scale);
  if (amount === null) {
    log.row(`${excelRow}행: ${label} 값이 너무 커서 읽지 못했습니다`);
    return null;
  }
  if (!amount.whole) log.rounded(excelRow);
  return amount.won;
}

/** The basis of a row: 확인/추정/가정 (or the stored keys); '' for an empty cell and an unknown text (reported). */
function readBasis(cell, excelRow, log) {
  const text = cellText(cell);
  if (text === '') return '';
  const basis = BASIS_BY_TEXT.get(headerKey(text));
  if (basis) return basis;
  const quoted = shown(text);
  log.row(`${excelRow}행: 근거 등급 "${quoted}"${objectParticle(quoted)} 확인·추정·가정으로 읽지 못해 비워 두었습니다`);
  return '';
}

/** 'YYYY-MM-DD' when the parts make a real date, else ''. */
function isoOf(y, m, d) {
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isIsoDate(iso) ? iso : '';
}

/** The date of a row from a date cell or a text (2026-12-03, 2026.12.03, 2026/1/5, 2026. 12. 3., 20261203). */
function readDate(cell, excelRow, log) {
  const v = cell?.v;
  if (v === null || v === undefined || v === '') return '';
  let iso = '';
  if (typeof v === 'number' && Number.isFinite(v)) {
    if (cell.isDate && v >= 1) iso = fromDateSerial(v);
    else {
      const m = DATE_DIGITS.exec(String(v));
      if (m) iso = isoOf(m[1], Number(m[2]), Number(m[3]));
    }
  } else if (typeof v === 'string') {
    const text = v.normalize('NFKC').trim();
    if (text === '') return '';
    const m = DATE_TEXT.exec(text) ?? DATE_DIGITS.exec(text);
    if (m) iso = isoOf(m[1], Number(m[2]), Number(m[3]));
  }
  if (iso !== '' && isIsoDate(iso)) return iso;
  const quoted = shown(cellText(cell));
  log.row(`${excelRow}행: 기준일 "${quoted}"${objectParticle(quoted)} 날짜로 읽지 못해 비워 두었습니다`);
  return '';
}

/** The value of an extra column: text (trimmed), a number (a date as YYYY-MM-DD text), or undefined when empty. */
function readExtra(cell) {
  const v = cell?.v;
  if (typeof v === 'string') return v.trim() === '' ? undefined : v.normalize('NFC').trim();
  if (typeof v === 'number' && Number.isFinite(v)) return cell.isDate ? fromDateSerial(v) : v;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// losses: what writing the file back would drop or change

/** Whether a cell has a formula of its own or takes one from another cell (a shared formula). */
function hasFormula(cell) {
  return (typeof cell.f === 'string' && cell.f !== '') || cell.sharedFormula === true;
}

/**
 * Whether a cell holds something a rewrite could lose: a value that shows, a formula, or no value at all (readXlsx
 * keeps a cell without a value only when it had content: an error value, a formula without a stored result).
 */
function hasContent(cell) {
  return isRecord(cell) && (cell.v === null || cellText(cell) !== '' || hasFormula(cell));
}

/** A cell as a loss line quotes it: its text or its formula (shortened), else what kind of cell it is. */
function excerptOf(cell) {
  const text = cellText(cell);
  if (text !== '') return `"${shown(text)}"`;
  if (typeof cell.f === 'string' && cell.f !== '') return `"${shown(`=${cell.f}`)}"`;
  return cell.sharedFormula === true ? '(수식)' : '(오류)';
}

/**
 * The cells of one kind of loss: how many there are and the first MAX_LISTED_CELLS of them (top to bottom, then
 * left to right); with `perRow`, the first cell of each of the first rows.
 */
function lossTally(perRow = false) {
  return { count: 0, first: [], perRow };
}

/** Counts a cell into a tally (in any order: the cells of a sheet need not come sorted). */
function tallyCell(tally, r, c, cell) {
  tally.count += 1;
  const { first } = tally;
  if (tally.perRow) {
    const same = first.findIndex((place) => place.r === r);
    if (same !== -1) {
      if (c < first[same].c) first[same] = { r, c, cell };
      return;
    }
  }
  let at = first.length;
  while (at > 0 && (first[at - 1].r > r || (first[at - 1].r === r && first[at - 1].c > c))) at -= 1;
  if (at >= MAX_LISTED_CELLS) return;
  first.splice(at, 0, { r, c, cell });
  if (first.length > MAX_LISTED_CELLS) first.pop();
}

/** 'A3 "■ 센서류", J5 "※ 위 단가는…" 외 2칸': the listed cells of a tally (`quote`: with what they hold), then the rest. */
function placesOf(tally, quote) {
  const listed = tally.first.map(({ r, c, cell }) => (quote ? `${cellRef(r, c)} ${excerptOf(cell)}` : cellRef(r, c)));
  const more = tally.count - tally.first.length;
  return more > 0 ? `${listed.join(', ')} 외 ${more}칸` : listed.join(', ');
}

/**
 * Whether the content of a cell in a row of the table comes back when the program writes that row: a 품명, text or
 * extra-column value does (an error value does not); an amount, 근거 등급 or 기준일 only when it could be read.
 */
function takenOver(cell, role, row) {
  if (cell.v !== null && cellText(cell) === '') return true;   // nothing to take over: an empty formula result
  if (role === 'price' || role === 'cost') return row[role] !== null;
  if (role === 'basis' || role === 'date') return row[role] !== '';
  return cell.v !== null;
}

/**
 * Goes once over the cells of the table sheet: what a rewrite drops (cells above the header row, in columns
 * without a header, in rows without 품명), what it empties (values of the table the reader could not take over)
 * and what it changes (formulas whose value is kept). Each cell counts once, in the first of these that fits.
 * @param {object} sheet RawSheet
 * @param {number} headerRow
 * @param {Map<number, string>} roles column -> the field it fills or 'extra'; columns without a header are not in it
 * @param {Map<number, object>} rowAt sheet row -> the catalogue row read from it
 * @returns {{ lines: string[], unnamedShown: Set<number> }} unnamedShown: columns without a header that show a
 *   value below the header row
 */
function scanTable(sheet, headerRow, roles, rowAt) {
  const outside = lossTally(true);
  const places = new Set();
  const unread = lossTally();
  const formulas = lossTally();
  const unnamedShown = new Set();
  for (const [key, cell] of sheet.cells) {
    if (!hasContent(cell)) continue;
    const comma = key.indexOf(',');
    const r = Number(key.slice(0, comma));
    const c = Number(key.slice(comma + 1));
    const role = roles.get(c);
    let place = '';
    if (r < headerRow) place = 'above';
    else if (role === undefined) place = 'unnamed';
    else if (r > headerRow && !rowAt.has(r)) place = 'nameless';
    if (place !== '') {
      places.add(place);
      tallyCell(outside, r, c, cell);
      if (place === 'unnamed' && r > headerRow && cellText(cell) !== '') unnamedShown.add(c);
    } else if (r > headerRow && !takenOver(cell, role, rowAt.get(r))) {
      tallyCell(unread, r, c, cell);
    } else if (hasFormula(cell)) {
      tallyCell(formulas, r, c, cell);
    }
  }
  const lines = [];
  if (outside.count > 0) {
    const where = OUTSIDE_PLACES.filter(([place]) => places.has(place)).map(([, label]) => label).join('·');
    lines.push(`${where}의 값 ${outside.count}칸이 지워집니다: ${placesOf(outside, true)}`);
  }
  if (formulas.count > 0) lines.push(`수식 ${formulas.count}칸이 값으로 바뀝니다: ${placesOf(formulas, false)}`);
  if (unread.count > 0) lines.push(`읽지 못한 값 ${unread.count}칸이 빈칸이 됩니다: ${placesOf(unread, true)}`);
  return { lines, unnamedShown };
}

/** The loss line of the sheets besides the table that hold something (안내 is not counted: the program writes it). */
function sheetLosses(raw, table) {
  const guide = headerKey(GUIDE_SHEET);
  const names = [];
  for (const sheet of raw.sheets) {
    if (!isRawSheet(sheet) || sheet === table || headerKey(sheet.name) === guide) continue;
    let content = false;
    for (const cell of sheet.cells.values()) {
      if (hasContent(cell)) {
        content = true;
        break;
      }
    }
    if (content) names.push(sheet.hidden === true ? `${sheet.name}(숨김)` : String(sheet.name));
  }
  if (names.length === 0) return [];
  const more = names.length > MAX_LISTED_SHEETS ? ` 외 ${names.length - MAX_LISTED_SHEETS}개` : '';
  return [`다른 시트 ${names.length}개가 지워집니다: ${names.slice(0, MAX_LISTED_SHEETS).join(', ')}${more}`];
}

// ---------------------------------------------------------------------------------------------------------------------
// the table

/** Reads the table of a sheet whose header row is known; `losses` holds the loss lines of the sheet's cells. */
function readTable(sheet, headerRow) {
  const { fields, extras, unnamed } = mapColumns(sheet, headerRow);
  const log = issueLog();
  const at = (r, field) => (fields[field] ? cellAt(sheet, r, fields[field].c) : undefined);
  const rows = [];
  const rowAt = new Map();
  for (let r = headerRow + 1; r <= sheet.maxRow; r += 1) {
    const name = cellText(at(r, 'name'));
    if (name === '') continue;
    const excelRow = r + 1;
    const row = {
      category: '', name, spec: '', unit: '', price: null, cost: null, basis: '', source: '', date: '', remark: '',
      extra: {},
    };
    for (const field of TEXT_FIELDS) row[field] = cellText(at(r, field));
    for (const field of ['price', 'cost']) {
      if (fields[field]) row[field] = readAmount(at(r, field), fields[field].scale, AMOUNT_LABEL[field], excelRow, log);
    }
    row.basis = readBasis(at(r, 'basis'), excelRow, log);
    row.date = readDate(at(r, 'date'), excelRow, log);
    for (const { c, header } of extras) {
      const value = readExtra(cellAt(sheet, r, c));
      if (value !== undefined) row.extra[header] = value;
    }
    rows.push(row);
    rowAt.set(r, row);
  }
  const roles = new Map(Object.entries(fields).map(([field, { c }]) => [c, field]));
  for (const { c } of extras) roles.set(c, 'extra');
  const { lines, unnamedShown } = scanTable(sheet, headerRow, roles, rowAt);
  const lost = unnamed.filter((c) => unnamedShown.has(c)).map(colName);
  const head = lost.length > 0 ? [`머리글이 없는 열(${lost.join(', ')})의 값은 읽지 않았습니다. 머리글을 넣으면 읽습니다.`] : [];
  return { rows, extraHeaders: extras.map((extra) => extra.header), issues: log.lines(head), losses: lines };
}

/** What readCatalog gives for a workbook without a table. */
function noTable() {
  return { rows: [], extraHeaders: [], issues: [NO_HEADER_ISSUE], losses: [] };
}

/**
 * The rows of the price list in a workbook unpacked by readXlsx. Never throws.
 * The table is on the sheet named 품목단가표 (spaces ignored) or else on the first visible sheet that has a header
 * row: the first of the top 10 rows holding 품명 and 단가 (header texts compared without spaces and case;
 * 사양|규격, 단가(천원)|단가(원)|단가, 원가(천원)|원가(원)|원가, 근거 등급|근거 are accepted). Rows without 품명 are left
 * out, duplicates are kept, columns with an unknown header come back as extra columns (in column order).
 *
 * `losses` lists what the program would drop or change if it wrote the file back from these rows (with
 * sheet/build-catalog.js), one Korean line per kind, in this order: other sheets that hold something (a sheet named
 * 안내 is not counted: the program writes its own); cells above the header row, in columns without a header and in
 * rows without 품명; formulas whose value is kept; values the reader could not take over (unreadable amounts,
 * 근거 등급 and 기준일, error values, formulas without a stored value); pictures. Each cell counts once, and a line
 * names its first cells (A1 references, with what they hold). Number formats, colours, widths, merges and comments
 * are not counted. A file the program wrote itself has no losses. Without a table, `losses` is empty (the table
 * is missing; nothing is written then either).
 * @param {object} raw RawWorkbook
 * @returns {{ rows: object[], extraHeaders: string[], issues: string[], losses: string[] }} rows: CatalogRow[] with
 *   prices and costs in whole won; issues: what could not be read, in Korean, Excel row numbers 1-based;
 *   losses: see above, [] when a rewrite loses nothing
 */
export function readCatalog(raw) {
  try {
    const table = findTable(raw);
    if (!table) return noTable();
    const result = readTable(table.sheet, table.headerRow);
    const pictures = Array.isArray(raw.images) ? raw.images.length : 0;
    result.losses = [
      ...sheetLosses(raw, table.sheet),
      ...result.losses,
      ...(pictures > 0 ? [`그림 ${pictures}개가 지워집니다`] : []),
    ];
    return result;
  } catch {
    return noTable();
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// merging and registering

/** A copy of a catalogue row that shares nothing with it. */
function copyRow(row) {
  return { ...row, extra: isRecord(row.extra) ? { ...row.extra } : {} };
}

/** The "same item" key of a catalogue row. */
const keyOf = (row) => matchKey(row.name, row.spec, row.unit);

/**
 * Adds rows to the price list. An incoming row with the key (matchKey of name, spec, unit) of a row the list
 * already had is put to decide(existing, incoming): 'update' replaces price, cost, basis, source, date and remark
 * of the FIRST such row (its category, texts and extra columns stay), 'add' appends the incoming row as a new
 * line, anything else ('skip') leaves it out. Rows without a key match are appended; so are incoming rows that
 * only match each other. Incoming rows without 품명 are left out (the file could not hold them). Nothing given is
 * changed.
 * @param {object[]} rows CatalogRow[] of the list as it is
 * @param {object[]} incoming CatalogRow[] to register
 * @param {(existing: object, incoming: object) => 'update'|'add'|'skip'} decide
 * @returns {{ rows: object[], added: number, updated: number }}
 */
export function mergeCatalog(rows, incoming, decide) {
  const out = (Array.isArray(rows) ? rows : []).filter(isRecord).map(copyRow);
  const first = new Map();
  out.forEach((row, index) => {
    const key = keyOf(row);
    if (!first.has(key)) first.set(key, index);
  });
  let added = 0;
  let updated = 0;
  for (const row of Array.isArray(incoming) ? incoming : []) {
    if (!isRecord(row) || normaliseText(row.name) === '') continue;
    const index = first.get(keyOf(row));
    const choice = index === undefined ? 'add' : (typeof decide === 'function' ? decide(out[index], row) : 'skip');
    if (choice === 'update' && index !== undefined) {
      const { price, cost, basis, source, date, remark } = row;
      out[index] = { ...out[index], price, cost, basis, source, date, remark };
      updated += 1;
    } else if (choice === 'add') {
      out.push(copyRow(row));
      added += 1;
    }
  }
  return { rows: out, added, updated };
}

/** Unit cost of a row in won: the cost parts added up when there are parts, else the entered unit cost, else null. */
function unitCostOf(cost) {
  if (!isRecord(cost)) return null;
  if (isRecord(cost.parts)) return COST_PART_KEYS.reduce((sum, key) => sum + (whole(cost.parts[key]) ?? 0), 0);
  return whole(cost.unitCost);
}

/** The specification text of an M/D row: '2인 5일' ('' until people and days are both entered). */
function mdSpecText(row) {
  const people = whole(row.people);
  const daysMilli = whole(row.daysMilli);
  return people === null || daysMilli === null ? '' : `${people}인 ${milliToText(daysMilli)}일`;
}

/**
 * The catalogue row a quote row becomes when it is registered in the price list ("단가표에 등록").
 * @param {object} row ItemRow | MdRow | NoteRow of the quote
 * @param {object|null} totalsRow the row's line of computeTotals(quote) (spec text and unit of an M/D row)
 * @param {object} quote the quote the row belongs to (source = '<project> R<rev> · <customer>')
 * @param {{ today?: string }} [options] today = 'YYYY-MM-DD' (default: today on this computer)
 * @returns {object|null} CatalogRow; null for a note row (and anything that is not an item or M/D row)
 */
export function catalogRowFromQuoteRow(row, totalsRow, quote, { today } = {}) {
  if (!isRecord(row) || (row.kind !== 'item' && row.kind !== 'md')) return null;
  const md = row.kind === 'md';
  const line = isRecord(totalsRow) ? totalsRow : {};
  const spec = md ? (typeof line.specText === 'string' ? line.specText : mdSpecText(row)) : textOf(row.spec);
  const unit = typeof line.unit === 'string' ? line.unit : (md ? 'M/D' : textOf(row.unit));
  return {
    category: '',
    name: textOf(row.name).trim(),
    spec: spec.trim(),
    unit: unit.trim(),
    price: whole(row.price),
    cost: unitCostOf(row.cost),
    basis: BASES.includes(row.basis) ? row.basis : '',
    source: sourceLabelOf(quote),
    date: isIsoDate(today) ? today : todayLocalISO(),
    remark: textOf(row.remark).trim(),
    extra: {},
  };
}
