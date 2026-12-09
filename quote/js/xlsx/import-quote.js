// Reads a quotation workbook back into a work file: workbooks this program wrote, and quotations made by hand in
// Excel on the company's old standard form (sheets 견적갑 + 내역서). People inserted rows, typed over formulas and
// wrote notes into the tables, so everything is found by its label, never by a fixed address, and what cannot be
// read is said: rows the table does not explain come back as `unparsed`, doubts as `issues`, and the amounts the
// file shows are set beside the amounts this program calculates (`comparisons`).
//
// The detail sheet gives the rows; the cover gives the group names, specs and remarks, the lines typed only on the
// cover (each becomes a lump group), the rates, the adjustment of the total and the header texts.
//
// Quotations of the Cowork quotation skill have the same two sheets in another shape: groups and their lines on the
// cover, 1SET blocks of cost elements on the detail sheet (rows SUB TOTAL and TOTAL). They are recognised by those
// blocks (or, without any, by an empty detail table under the row of the direct cost the skill puts below its lines)
// and turned into groups by import-cowork.js; header, rates, the adjustment and the comparisons are read as above.
//
// The skill also writes another layout: a cover sheet named 견적서 and a flat detail sheet in 천원 whose sections
// ('A. 기구 설계', 'Ⅰ. 기본 설계') carry their subtotals and whose last rows are the direct cost, the mark-ups (rates
// in the labels), the sum and the proposal. It is recognised by those sections and the row of the direct cost; its
// groups, rates and totals come from the detail sheet (import-flat.js), the header and the notes from the cover.
import { rawCell } from './read.js';
import { cellRef } from '../sheet/spec.js';
import { evalFormula } from '../sheet/formula-eval.js';
import { LABEL } from '../sheet/form.js';
import { formatInt, fromDateSerial, isIsoDate, mulDivRound, roundToUnit } from '../core/num.js';
import {
  FORMAT, VERSION, newId, newGroup, newItemRow, newMdRow, newNoteRow, normaliseQuote, normaliseText,
} from '../core/model.js';
import { computeTotals } from '../core/calc.js';
import { splitSpecUnit } from '../core/paste.js';
import { LABELS, unitsOf } from '../core/labels.js';
import { coworkBlocks, coworkGroups, isDirectLine } from './import-cowork.js';
import { flatGroups, flatSections } from './import-flat.js';

/** The program this program names in the workbooks it writes (XLSX_APPLICATION of write.js; a test keeps both equal). */
const OUR_APPLICATION = '수성시스템스 견적 프로그램';
const COVER_SHEET = '견적갑';
const DETAIL_SHEET = '내역서';

const REASON = Object.freeze({
  noCover: '견적갑 시트를 찾지 못했습니다',
  noDetail: '내역서 시트를 찾지 못했습니다',
  noHeader: '내역서에서 품명·수량·단가 머리글을 찾지 못했습니다',
  noTotal: '갑지에서 合計金額을 찾지 못했습니다',
  broken: '엑셀 파일 내용을 읽지 못했습니다',
});

const ADJUST_UNITS = [1000, 10000, 100000, 1000000];
const ADJUST_LABEL = '조정';
const LUMP_UNIT = '식';
const LUMP_QTY_MILLI = 1000;
const MD_UNIT = 'M/D';
const TEXT_JOIN = ' / ';
const MAX_DEPTH = 400;          // formulas that wait for formulas: deeper chains are reported, not followed
const FIRST_SERIAL = 25569;     // 1970-01-01: a plain number in a date cell is taken as a date only in this range
const LAST_SERIAL = 73050;      // 2099-12-31
const FAILED = Symbol('failed');

/** Text as labels are compared: Unicode NFC without any whitespace. */
const squash = (text) => String(text).normalize('NFC').replace(/\s+/g, '');
const label = (text) => squash(text).replace(/[:\uff1a]$/, '');
const C = LABEL.cover;
const D = LABEL.detail;

// Labels of the cover. The header labels are the form's Chinese characters (anything may follow them) and the
// Korean names of the fields (then only ':' or nothing may follow, so that "참고사항" is not "참고").
const HEADER_LABELS = Object.freeze({
  attention: [{ text: label(C.attention) }, { text: LABELS.header.attention, strict: true }],
  project: [{ text: label(C.project) }, { text: LABELS.header.project, strict: true }],
  delivery: [{ text: label(C.delivery) }, { text: LABELS.header.delivery, strict: true }],
  place: [{ text: label(C.place) }, { text: LABELS.header.place, strict: true }],
  payment: [{ text: label(C.payment) }, { text: '代金指拂防法' }, { text: LABELS.header.payment, strict: true }],
  validity: [{ text: label(C.validity) }, { text: LABELS.header.validity, strict: true }],
});
const DATE_LABELS = Object.freeze([
  { text: label(C.era) }, { text: '見積日字' }, { text: LABELS.header.date, strict: true },
]);
const CUSTOMER_MARKS = Object.freeze([squash(C.customerTail), '귀중']);
const TITLE_KEYS = Object.freeze([squash(C.title), '견적서']);
const COVER_COLUMNS = Object.freeze({
  no: [squash(C.no)],
  name: [squash(C.item), squash(C.itemEn), '품목', '품명'],
  spec: [squash(C.spec), squash(C.specEn), 'DESCRIPTION', '규격', '사양'],
  qty: [squash(C.qty), squash(C.qtyEn), 'QTY', '수량'],
  price: [squash(C.price), squash(C.priceEn), '단가'],
  amount: [squash(C.amount), squash(C.amountEn), '금액'],
  remark: [squash(C.remark), squash(C.remarkEn), '비고'],
});
const TOTAL_KEYS = Object.freeze([squash(C.total), '합계금액']);
const SUBTOTAL_KEY = squash(C.subtotal);
// '관리비', '일반관리비', '관리비 (3%)' - but not a longer word such as '관리비용'
const MGMT_KEY = /^(일반)?관리비(?:[^가-힣].*)?$/s;
const PROFIT_KEY = /^(기업)?이윤(?:[^가-힣].*)?$/s;
// '안전관리비', '안전관리비 (3%)', '산업안전보건관리비'
const SAFETY_KEY = /^(산업안전보건|안전)관리비(?:[^가-힣].*)?$/s;
const NOTES_KEYS = Object.freeze([squash(C.notes), '특기사항']);
const REVISION_KEYS = Object.freeze([squash(C.revisions), '개정이력']);

// Labels of the detail sheet. A label may name two things ('품목 / 작업항목', '규격 / 내용'): any of its parts counts.
const partsOf = (key) => key.split(/[/·・]/).filter((part) => part !== '');
const DETAIL_COLUMNS = Object.freeze({
  no: (key) => [squash(D.no), `${squash(D.no)}.`].includes(key.toUpperCase()) || key === '번호' || key === '순번',
  name: (key) => partsOf(key).some((part) => [squash(D.name), '품목', '품목명'].includes(part)),
  spec: (key) => partsOf(key).some((part) => [squash(D.spec), '규격'].includes(part)),
  qty: (key) => key === squash(D.qty),
  price: (key) => key.startsWith('단가'),
  amount: (key) => key.startsWith('금액'),
  remark: (key) => key === squash(D.remark),
  unit: (key) => key === '단위',
});
const GROUP_HEADER = /^(\d+)\.(?!\d)\s*(.*)$/s;
const SUBTOTAL_ROW = /^(\d+)\.\s*소\s*계$/;
const TOTAL_ROW_KEY = squash(D.total);
const GRAND_KEY = squash(D.grand).toUpperCase();
const TAIL_ROW = new RegExp(`^(${[D.safety, D.mgmt, D.profit, D.adjust, D.sum].map(squash).join('|')})`);

// The cover of the flat layout: table headers in two languages in one cell ('品 目 / ITEM', '單 價 / PRICE (천원)'),
// found by what they contain (單價 before 單位: 'UNIT PRICE' is a price); its lines end at the first summing row.
const FLAT_COVER_COLUMNS = Object.freeze([
  ['no', (key) => [squash(C.no), `${squash(C.no)}.`, '번호'].includes(key)],
  ['name', (key) => ['品目', 'ITEM', '품목', '품명'].some((word) => key.includes(word))],
  ['spec', (key) => ['規格', 'DESCRIPTION', '규격', '사양'].some((word) => key.includes(word))],
  ['qty', (key) => ['數量', "Q'TY", 'QTY', '수량'].some((word) => key.includes(word))],
  ['price', (key) => ['單價', 'PRICE', '단가'].some((word) => key.includes(word))],
  ['unit', (key) => ['單位', 'UNIT', '단위'].some((word) => key.includes(word))],
  ['amount', (key) => ['金額', 'AMOUNT', '금액'].some((word) => key.includes(word))],
  ['remark', (key) => ['備考', 'REMARK', '비고'].some((word) => key.includes(word))],
]);
const FLAT_COVER_END = /^(直接費|직접비|小計|소계|合計|합계|安全管理費|안전관리비|管理費|관리비|企業利潤|기업이윤|特記事項|특기사항)/;

const MSG = Object.freeze({
  formula: (where) => `수식을 계산하지 못했습니다 (${where})`,
  date: '견적일을 읽지 못했습니다',
  unit: '내역서 단가 머리글에 단위가 없어 천원으로 읽었습니다',
  lumpQty: (row) => `갑지 수량이 1이 아닌 줄을 일식으로 들여왔습니다 (${row}행)`,
  linkedQty: (row) => `갑지 ${row}행의 수량이 1이 아닙니다. 수량은 내역서를 따랐습니다`,
  linkedAmount: (row, no) => `갑지 ${row}행 금액이 내역서 ${no}. 소계와 다릅니다`,
  noAmount: (row) => `갑지 ${row}행은 금액이 없어 들여오지 않았습니다`,
  amountRounded: (row) => `갑지 ${row}행 금액의 원 단위 아래를 반올림했습니다`,
  extraGroup: (no) => `내역서 ${no}번 그룹이 갑지에 없어 끝에 넣었습니다`,
  looseRows: '내역서에서 그룹 머리글 없이 시작한 행을 한 그룹으로 넣었습니다',
  qtyRounded: (row) => `내역서 ${row}행 수량을 소수 셋째 자리로 반올림했습니다`,
  priceRounded: (row) => `내역서 ${row}행 단가의 원 단위 아래를 반올림했습니다`,
  noTable: '갑지에서 표 머리글(NO·品目)을 찾지 못해 갑지 줄을 읽지 않았습니다',
  noSubtotal: '갑지에서 소계 줄을 찾지 못했습니다',
  rateFromAmount: (name, rate) => `${name} 요율이 적혀 있지 않아 금액에서 계산했습니다 (${rate}%)`,
  rateMissing: (name) => `${name} 요율을 읽지 못해 0%로 들여왔습니다`,
  typedTotal: '合計金額이 수식 없이 숫자로 적혀 있어 직접 입력한 합계로 들여왔습니다',
  unknownTotal: '合計金額 수식을 읽을 수 없어 직접 입력한 합계로 들여왔습니다',
  noTotalAmount: '갑지 合計金額 칸에서 금액을 읽지 못해 조정 없이 들여왔습니다',
  markupRounded: (name, won) => `${name}: 파일이 천원 단위로 반올림해 프로그램 계산과 ${formatInt(won)}원 다릅니다`,
});

// ---------------------------------------------------------------------------------------------------------------
// small tools
// ---------------------------------------------------------------------------------------------------------------

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** No minus zero in a work file (normaliseQuote turns it into 0, and the result must come through unchanged). */
const plain = (n) => (n === 0 ? 0 : n);

/** Whole number that a work file can hold, or null. */
function whole(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const r = Math.round(n);
  return Number.isSafeInteger(r) ? plain(r) : null;
}

/** Whether rounding x to a whole number changed more than the noise of a floating-point product. */
function roundedAway(x) {
  return Math.abs(x - Math.round(x)) > Math.max(1e-6, Math.abs(x) * 1e-12);
}

/** A cell value as a number: numbers, and texts that are only a number ("1,700,000", " 3.5 "); else null. */
function numberOf(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value
    .replace(/[\uff10-\uff19\uff0e\uff0c\uff0b\uff0d]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[\s,]/g, '');
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** A cell value as text for a field: texts trimmed, numbers written out, anything else ''. */
function textOf(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(Number.isInteger(value) ? value : Number(value.toPrecision(12)));
  }
  return '';
}

/** 'A1' of a cell, also for coordinates the sheet module would refuse. */
function a1(r, c) {
  try {
    return cellRef(r, c);
  } catch {
    return `R${r + 1}C${c + 1}`;
  }
}

/** The first section of a number format (the one for positive numbers). */
function firstSection(code) {
  let quoted = false;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '\\') i += 1;
    else if (!quoted && ch === ';') return code.slice(0, i);
  }
  return code;
}

/**
 * The unit a number format writes after the number: `#,##0"SET"` -> 'SET', `##\식` -> '식', `#,##0.0"M/D"` -> 'M/D'.
 * '' for formats without one (plain numbers, percentages, text, currency in front of the number).
 */
function unitFromFormat(code) {
  if (typeof code !== 'string' || code === '' || code === 'General') return '';
  const section = firstSection(code);
  let seenDigit = false;
  let suffix = '';
  for (let i = 0; i < section.length; i += 1) {
    const ch = section[i];
    if (ch === '"') {
      const end = section.indexOf('"', i + 1);
      const part = end < 0 ? section.slice(i + 1) : section.slice(i + 1, end);
      if (seenDigit) suffix += part;
      i = end < 0 ? section.length : end;
    } else if (ch === '\\') {
      if (seenDigit) suffix += section[i + 1] ?? '';
      i += 1;
    } else if (ch === '_' || ch === '*') {
      i += 1;
    } else if (ch === '[') {
      const end = section.indexOf(']', i + 1);
      i = end < 0 ? section.length : end;
    } else if (ch === '#' || ch === '0' || ch === '?') {
      seenDigit = true;
      suffix = '';            // text before a digit placeholder is not a unit after the number
    } else if (ch === '%' || ch === '@') {
      return '';
    } else if ((ch === 'E' || ch === 'e') && (section[i + 1] === '+' || section[i + 1] === '-')) {
      i += 1;
    } else if (ch !== ',' && ch !== '.' && seenDigit) {
      suffix += ch;
    }
  }
  const unit = suffix.trim();
  return /^[\p{P}\p{S}\s]*$/u.test(unit) ? '' : unit;
}

/** Whether a number format shows a percentage (outside quoted text). */
function isPercentFormat(code) {
  return typeof code === 'string' && firstSection(code).replace(/"[^"]*"|\\./g, '').includes('%');
}

/** 'YYYY-MM-DD' from '2026년 12월 3일', '2026-12-03', '2026.12.03', '2026. 12. 3.'; '' when the text is none of them. */
function dateFromText(text) {
  const t = String(text).trim();
  const m = /^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일$/.exec(t)
    || /^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\s*\.?$/.exec(t);
  if (!m) return '';
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isIsoDate(iso) ? iso : '';
}

/**
 * The text after a label at the start of a cell ('參    考 : 홍길동' after '參考' -> '홍길동'). The label is matched
 * without regard to spaces; a ':' after it is dropped. null when the text does not start with the label, or, for a
 * strict label, when something other than ':' follows it.
 */
function afterLabel(text, { text: wanted, strict = false }) {
  const s = String(text).normalize('NFC');
  let i = 0;
  for (const ch of wanted) {
    while (i < s.length && /\s/.test(s[i])) i += 1;
    if (s[i] !== ch) return null;
    i += 1;
  }
  let rest = s.slice(i).trimStart();
  const colon = rest.startsWith(':') || rest.startsWith('\uff1a');
  if (colon) rest = rest.slice(1);
  else if (strict && rest !== '') return null;
  return rest.trim();
}

// ---------------------------------------------------------------------------------------------------------------
// The workbook: values (with formulas worked out where the file has no cached result), texts, merges
// ---------------------------------------------------------------------------------------------------------------

/** The sheets of a workbook from readXlsx that have the shape this module reads. */
function sheetsOf(raw) {
  if (!isRecord(raw) || !Array.isArray(raw.sheets)) return [];
  return raw.sheets.filter((sheet) => isRecord(sheet) && typeof sheet.name === 'string'
    && sheet.cells instanceof Map && Number.isSafeInteger(sheet.maxRow) && Number.isSafeInteger(sheet.maxCol));
}

/**
 * Reading access to the sheets of one workbook. A formula without a cached value (files saved by tools that do not
 * calculate) is evaluated over the raw cells, once, when its value is first needed; one that cannot be evaluated
 * leaves an issue naming the cell, and the formulas that depend on it fail silently (the cause is already reported).
 */
function openBook(sheets, issues) {
  const byName = new Map();
  for (const sheet of sheets) {
    const key = sheet.name.toLowerCase();
    if (!byName.has(key)) byName.set(key, sheet);
  }
  const memo = new Map();       // sheet -> Map('r,c' -> value | FAILED)
  const busy = new Map();       // sheet -> Set('r,c') of formulas being evaluated
  const reported = new Set();
  const indexes = new Map();    // sheet -> { rows, strings, merges }
  let depth = 0;

  const report = (sheet, r, c) => {
    const where = `${sheet.name}!${a1(r, c)}`;
    if (reported.has(where)) return;
    reported.add(where);
    issues.push(MSG.formula(where));
  };

  function evaluate(sheet, r, c, formula) {
    let cache = memo.get(sheet);
    if (!cache) {
      cache = new Map();
      memo.set(sheet, cache);
    }
    const key = `${r},${c}`;
    if (cache.has(key)) return cache.get(key);
    let running = busy.get(sheet);
    if (!running) {
      running = new Set();
      busy.set(sheet, running);
    }
    if (running.has(key) || depth >= MAX_DEPTH) {
      report(sheet, r, c);     // a circular reference, or a chain too deep to follow
      return FAILED;
    }
    running.add(key);
    depth += 1;
    let dependencyFailed = false;
    let result;
    try {
      result = evalFormula(formula, {
        sheet: sheet.name,
        get: (name, rr, cc) => {
          const target = byName.get(String(name).toLowerCase());
          if (!target) return { error: '#REF!' };
          const v = resolve(target, rr, cc);
          if (v === FAILED) {
            dependencyFailed = true;
            return { error: '#VALUE!' };
          }
          return v;
        },
        formula: (name, rr, cc) => {
          const target = byName.get(String(name).toLowerCase());
          const cell = target ? rawCell(target, rr, cc) : null;
          return isRecord(cell) && typeof cell.f === 'string' ? cell.f : null;
        },
      });
    } finally {
      depth -= 1;
      running.delete(key);
    }
    let value = result;
    if (result === null || result === undefined || typeof result === 'object') {
      if (!dependencyFailed) report(sheet, r, c);
      value = FAILED;
    }
    cache.set(key, value);
    return value;
  }

  /** The value of a cell: its cached value, else its formula worked out; null when empty; FAILED when unknown. */
  function resolve(sheet, r, c) {
    const cell = rawCell(sheet, r, c);
    if (!isRecord(cell)) return null;
    const { v } = cell;
    if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof cell.f === 'string' && cell.f !== '') return evaluate(sheet, r, c, cell.f);
    if (cell.sharedFormula === true) report(sheet, r, c);
    return FAILED;              // an error value, or a formula this reader cannot see
  }

  /** Rows that hold cells (ascending), the label texts of every row, and the merges by their top-left cell. */
  function indexOf(sheet) {
    let index = indexes.get(sheet);
    if (index) return index;
    const rows = new Map();
    const strings = new Map();
    for (const [key, cell] of sheet.cells) {
      const [r, c] = key.split(',').map(Number);
      if (!Number.isSafeInteger(r) || !Number.isSafeInteger(c)) continue;
      if (!rows.has(r)) rows.set(r, []);
      rows.get(r).push(c);
      if (isRecord(cell) && typeof cell.v === 'string' && cell.v.trim() !== '') {
        if (!strings.has(r)) strings.set(r, []);
        strings.get(r).push({ c, text: cell.v, key: squash(cell.v) });
      }
    }
    for (const list of strings.values()) list.sort((x, y) => x.c - y.c);
    for (const list of rows.values()) list.sort((x, y) => x - y);
    const merges = new Map();
    for (const m of Array.isArray(sheet.merges) ? sheet.merges : []) {
      if (isRecord(m) && Number.isSafeInteger(m.r1) && Number.isSafeInteger(m.c1)) merges.set(`${m.r1},${m.c1}`, m);
    }
    index = { rowNumbers: [...rows.keys()].sort((x, y) => x - y), rows, strings, merges };
    indexes.set(sheet, index);
    return index;
  }

  return {
    /** Value of a cell; null when empty or unknown. */
    value(sheet, r, c) {
      if (!Number.isSafeInteger(c) || c < 0) return null;
      const v = resolve(sheet, r, c);
      return v === FAILED ? null : v;
    },
    /** Field text of a cell ('' when empty). */
    text(sheet, r, c) {
      if (!Number.isSafeInteger(c) || c < 0) return '';
      const v = resolve(sheet, r, c);
      return v === FAILED ? '' : textOf(v);
    },
    /** Whether a cell holds something whose value is unknown (an error, a formula that could not be worked out). */
    failed: (sheet, r, c) => Number.isSafeInteger(c) && c >= 0 && resolve(sheet, r, c) === FAILED,
    cell: (sheet, r, c) => (Number.isSafeInteger(c) && c >= 0 ? rawCell(sheet, r, c) : undefined),
    index: indexOf,
    /** The merge whose top-left cell is (r, c), or null. */
    mergeAt: (sheet, r, c) => indexOf(sheet).merges.get(`${r},${c}`) ?? null,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Finding the sheets and the header of the detail sheet
// ---------------------------------------------------------------------------------------------------------------

/** The detail header: the first row holding 품명, 수량 and 단가; with the columns of every label found in it. */
function findDetailHeader(book, sheet) {
  const { strings } = book.index(sheet);
  const rowNumbers = [...strings.keys()].sort((x, y) => x - y);
  for (const r of rowNumbers) {
    const cols = {};
    const keys = {};
    for (const { c, key } of strings.get(r)) {
      for (const [name, test] of Object.entries(DETAIL_COLUMNS)) {
        if (cols[name] === undefined && test(key)) {
          cols[name] = c;
          keys[name] = key;
          break;
        }
      }
    }
    if (cols.name !== undefined && cols.qty !== undefined && cols.price !== undefined) return { row: r, cols, keys };
  }
  return null;
}

function hasTitle(book, sheet) {
  for (const list of book.index(sheet).strings.values()) {
    if (list.some(({ key }) => TITLE_KEYS.includes(key))) return true;
  }
  return false;
}

function findSheets(book, sheets) {
  const named = (name) => {
    const found = sheets.filter((sheet) => squash(sheet.name) === name);
    return found.find((sheet) => !sheet.hidden) ?? found[0] ?? null;
  };
  let cover = named(COVER_SHEET);
  let detail = named(DETAIL_SHEET);
  if (!cover) cover = sheets.find((sheet) => sheet !== detail && hasTitle(book, sheet)) ?? null;
  if (!detail) detail = sheets.find((sheet) => sheet !== cover && findDetailHeader(book, sheet) !== null) ?? null;
  return { cover, detail };
}

/** 원 or 천원 from the 단가 (else 금액) header: 1 or 1000, and whether it said so. */
function detailUnitOf(keys) {
  for (const key of [keys.price, keys.amount]) {
    if (typeof key !== 'string') continue;
    if (key.includes('천원')) return { unit: 1000, known: true };
    if (key.includes('(원)') || key.endsWith('원')) return { unit: 1, known: true };
  }
  return { unit: 1000, known: false };
}

// ---------------------------------------------------------------------------------------------------------------
// Cover
// ---------------------------------------------------------------------------------------------------------------

/** Every cell (top to bottom, left to right) at or after row `from` and before `to` whose label `test` accepts. */
function findLabels(book, sheet, test, from = 0, to = Infinity) {
  const { strings } = book.index(sheet);
  const rowNumbers = [...strings.keys()].filter((r) => r >= from && r < to).sort((x, y) => x - y);
  const hits = [];
  for (const r of rowNumbers) {
    for (const { c, text, key } of strings.get(r)) if (test(key)) hits.push({ r, c, text });
  }
  return hits;
}

/** The first of findLabels, or null. */
function findLabel(book, sheet, test, from = 0, to = Infinity) {
  return findLabels(book, sheet, test, from, to)[0] ?? null;
}

/** The 合計金額 label of the cover: the first one below the table header, else the first one at all. */
function findTotal(book, sheet) {
  const hits = findLabels(book, sheet, (key) => TOTAL_KEYS.includes(key));
  if (hits.length === 0) return null;
  const table = findCoverTable(book, sheet, Infinity);
  return (table && hits.find((hit) => hit.r > table.last)) ?? hits[0];
}

/** The cell right of a cell (right of its merge when it is the top-left of one). */
function rightOf(book, sheet, r, c) {
  const merge = book.mergeAt(sheet, r, c);
  return merge && Number.isSafeInteger(merge.c2) ? merge.c2 + 1 : c + 1;
}

/** The table header of the cover: one or two rows with NO and 品目/ITEM; the columns of every label in them. */
function findCoverTable(book, sheet, before) {
  const { strings } = book.index(sheet);
  const rowNumbers = [...strings.keys()].filter((r) => r < before).sort((x, y) => x - y);
  const columnsOf = (r) => {
    const cols = {};
    for (const { c, key } of strings.get(r) ?? []) {
      const upper = key.toUpperCase();
      for (const [name, keys] of Object.entries(COVER_COLUMNS)) {
        if (cols[name] === undefined && keys.includes(upper)) {
          cols[name] = c;
          break;
        }
      }
    }
    return cols;
  };
  for (const r of rowNumbers) {
    const cols = columnsOf(r);
    if (cols.no === undefined || cols.name === undefined) continue;
    let last = r;
    const next = strings.has(r + 1) && r + 1 < before ? columnsOf(r + 1) : {};
    if (Object.keys(next).filter((name) => name !== 'no').length >= 2) {
      last = r + 1;
      for (const [name, c] of Object.entries(next)) if (cols[name] === undefined) cols[name] = c;
    }
    // the quantity area: from 數量 up to the column before 單價 (E:F in the form, merged)
    const qtyFrom = cols.qty;
    let qtyTo = qtyFrom;
    if (qtyFrom !== undefined) {
      const merge = book.mergeAt(sheet, r, qtyFrom);
      if (cols.price !== undefined && cols.price > qtyFrom) qtyTo = cols.price - 1;
      else if (merge && Number.isSafeInteger(merge.c2)) qtyTo = merge.c2;
    }
    return { row: r, last, cols, qtyFrom, qtyTo };
  }
  return null;
}

/** The first number in the columns from..to of a row, with the cell it came from. */
function numberIn(book, sheet, r, from, to) {
  if (from === undefined) return null;
  for (let c = from; c <= to; c += 1) {
    const v = book.value(sheet, r, c);
    const n = typeof v === 'string' && /%\s*$/.test(v) ? numberOf(v.replace(/%\s*$/, '')) : numberOf(v);
    if (n !== null) return { n, c, percentText: typeof v === 'string' && /%\s*$/.test(v) };
  }
  return null;
}

/** The first text (not a number) in the columns from..to of a row. */
function textIn(book, sheet, r, from, to) {
  if (from === undefined) return '';
  for (let c = from; c <= to; c += 1) {
    const v = book.value(sheet, r, c);
    if (typeof v === 'string' && v.trim() !== '' && numberOf(v) === null) return v.trim();
  }
  return '';
}

/** The eight header texts and the date of the cover, read from the rows above the table. */
function readCoverHeader(book, sheet, before, issues) {
  const header = {
    customer: '', attention: '', project: '', delivery: '', place: '', payment: '', validity: '', date: '',
  };
  const { strings } = book.index(sheet);
  const rowNumbers = [...strings.keys()].filter((r) => r < before).sort((x, y) => x - y);
  const cells = rowNumbers.flatMap((r) => strings.get(r).map((entry) => ({ r, ...entry })));

  const find = (labels) => {
    for (const cell of cells) {
      for (const wanted of labels) {
        const rest = afterLabel(cell.text, wanted);
        if (rest !== null) return { ...cell, rest };
      }
    }
    return null;
  };

  // A label alone in its cell ('工事名 :') has its value in the next cell. A label cell merged over three or more
  // columns ('納      期 : ' over B:F) is where the value is written: an empty rest is an empty value (the cell to
  // its right belongs to something else, e.g. the company block of the form).
  const valueColumn = (hit) => {
    const merge = book.mergeAt(sheet, hit.r, hit.c);
    if (merge && Number.isSafeInteger(merge.c2) && merge.c2 - hit.c >= 2) return null;
    return rightOf(book, sheet, hit.r, hit.c);
  };
  for (const [field, labels] of Object.entries(HEADER_LABELS)) {
    const hit = find(labels);
    if (!hit) continue;
    const c = hit.rest === '' ? valueColumn(hit) : null;
    header[field] = c === null ? hit.rest : book.text(sheet, hit.r, c);
  }

  const mark = cells.find(({ key }) => CUSTOMER_MARKS.some((m) => key.includes(m)));
  if (mark) {
    const text = mark.text.normalize('NFC');
    const at = Math.min(...[C.customerTail.trim(), '귀중'].map((m) => text.indexOf(m)).filter((i) => i >= 0));
    const before = Number.isFinite(at) ? text.slice(0, at).trim() : '';
    header.customer = before !== '' ? before : book.text(sheet, mark.r, mark.c - 1);
  }

  const era = find(DATE_LABELS);
  if (era) {
    const c = era.rest === '' ? valueColumn(era) : null;
    if (c === null) {
      header.date = dateFromText(era.rest);
    } else {
      const v = book.value(sheet, era.r, c);
      const cell = book.cell(sheet, era.r, c);
      if (typeof v === 'number' && (cell?.isDate === true || (v >= FIRST_SERIAL && v <= LAST_SERIAL))) {
        const iso = fromDateSerial(v);
        header.date = isIsoDate(iso) ? iso : '';
      } else if (typeof v === 'string') {
        header.date = dateFromText(v);
      }
    }
  }
  if (header.date === '') issues.push(MSG.date);
  return header;
}

/**
 * The 特記事項 lines: the cells right of the label, from its row down to 改訂履歷 or the first empty cell that is
 * not a line of the block (the form merges every line of the block over D:I, so its empty lines are kept between
 * written ones). Empty lines at the end are dropped.
 */
function readNotes(book, sheet, from) {
  const hit = findLabel(book, sheet, (key) => NOTES_KEYS.includes(key), from)
    ?? findLabel(book, sheet, (key) => NOTES_KEYS.includes(key));
  if (!hit) return [];
  const col = rightOf(book, sheet, hit.r, hit.c);
  const { strings } = book.index(sheet);
  const notes = [];
  for (let r = hit.r; r <= sheet.maxRow; r += 1) {
    const labels = (strings.get(r) ?? []).filter(({ c }) => c < col);
    if (r > hit.r && labels.some(({ key }) => REVISION_KEYS.includes(key))) break;
    const text = book.text(sheet, r, col);
    if (text === '' && book.mergeAt(sheet, r, col) === null) break;
    notes.push(text);
  }
  while (notes.length > 0 && notes[notes.length - 1] === '') notes.pop();
  return notes;
}

/**
 * Everything the cover says: header, notes, the item lines of its table, the mark-up rows with their rates, the
 * manual adjustment row, 소계 and 合計金額 (amounts in won as the file shows them, null when missing).
 */
function readCover(book, sheet, totalHit, issues) {
  const table = findCoverTable(book, sheet, totalHit.r);
  const headerEnd = table ? table.row : totalHit.r;
  const header = readCoverHeader(book, sheet, headerEnd, issues);
  const notes = readNotes(book, sheet, totalHit.r + 1);

  // the amount column: 金額 of the table header, else where the number of the 合計金額 row stands
  let amountCol = table?.cols.amount;
  if (amountCol === undefined) {
    const cols = book.index(sheet).rows.get(totalHit.r) ?? [];
    amountCol = [...cols].reverse().find((c) => numberOf(book.value(sheet, totalHit.r, c)) !== null);
  }
  const amountAt = (r) => (amountCol === undefined ? null : numberOf(book.value(sheet, r, amountCol)));

  const start = table ? table.last + 1 : totalHit.r;
  const safety = findLabel(book, sheet, (key) => SAFETY_KEY.test(key), start, totalHit.r);
  const mgmt = findLabel(book, sheet, (key) => MGMT_KEY.test(key), start, totalHit.r);
  const profit = findLabel(book, sheet, (key) => PROFIT_KEY.test(key), mgmt ? mgmt.r + 1 : start, totalHit.r);
  let subtotal = null;
  for (let r = totalHit.r - 1; r >= start && !subtotal; r -= 1) {
    const hit = (book.index(sheet).strings.get(r) ?? []).find(({ key }) => key === SUBTOTAL_KEY);
    if (hit) subtotal = { r, c: hit.c };
  }
  if (!subtotal) issues.push(MSG.noSubtotal);

  // item lines: between the table header and the first of 안전관리비 / 관리비 / 기업이윤 / 소계 / 合計金額
  const items = [];
  if (table) {
    const end = Math.min(...[safety?.r, mgmt?.r, profit?.r, subtotal?.r, totalHit.r].filter(Number.isSafeInteger));
    const { cols } = table;
    const rowsWithCells = book.index(sheet).rowNumbers.filter((r) => r >= start && r < end);
    for (const r of rowsWithCells) {
      const name = book.text(sheet, r, cols.name);
      let amount = amountAt(r);
      const failed = amount === null && amountCol !== undefined && book.failed(sheet, r, amountCol);
      const qty = numberIn(book, sheet, r, table.qtyFrom, table.qtyTo);
      if (amount === null && !failed && cols.price !== undefined) {
        const price = numberOf(book.value(sheet, r, cols.price));
        if (price !== null) amount = price * (qty ? qty.n : 1);
      }
      const n = numberOf(book.value(sheet, r, cols.no));
      const no = n !== null && Number.isSafeInteger(n) && n > 0 ? n : null;
      // a line with neither name nor amount is kept only for its number (it may stand for an unnamed detail group)
      const blank = name === '' && (amount === null || amount === 0) && !failed;
      if (blank && no === null) continue;
      const priceCell = book.cell(sheet, r, cols.price);
      items.push({
        row: r,
        no,
        name,
        spec: book.text(sheet, r, cols.spec),
        remark: book.text(sheet, r, cols.remark),
        qty: qty ? qty.n : null,
        unit: textIn(book, sheet, r, table.qtyFrom, table.qtyTo),
        price: numberOf(book.value(sheet, r, cols.price)),
        priceFormula: isRecord(priceCell) && typeof priceCell.f === 'string' && priceCell.f !== '' ? priceCell.f : null,
        priceShared: isRecord(priceCell) && priceCell.sharedFormula === true,
        amount,
        failed,
        blank,
      });
    }
  } else {
    issues.push(MSG.noTable);
  }

  // rates: the number in the quantity area of the mark-up row (a percentage format or text "3%" is read as such)
  const rateOf = (hit) => {
    if (!hit || !table) return null;
    const found = numberIn(book, sheet, hit.r, table.qtyFrom, table.qtyTo);
    if (!found) return null;
    const percent = !found.percentText && isPercentFormat(book.cell(sheet, hit.r, found.c)?.fmtCode);
    return percent ? found.n * 100 : found.n;
  };

  // the manual adjustment: a number between the last mark-up row and 소계 (the box rows of the form)
  let box = null;
  const marks = [safety, mgmt, profit].filter(Boolean).map((hit) => hit.r);
  if (marks.length > 0 && subtotal) {
    for (let r = Math.max(...marks) + 1; r < subtotal.r && !box; r += 1) {
      const amount = amountAt(r);
      if (amount !== null && amount !== 0) {
        box = { row: r, amount, label: table ? book.text(sheet, r, table.cols.name) : '' };
      }
    }
  }

  const totalCell = amountCol === undefined ? undefined : book.cell(sheet, totalHit.r, amountCol);
  return {
    header,
    notes,
    items,
    tableFound: table !== null,
    safety: { found: safety !== null, rate: rateOf(safety), amount: safety ? amountAt(safety.r) : null },
    mgmt: { found: mgmt !== null, rate: rateOf(mgmt), amount: mgmt ? amountAt(mgmt.r) : null },
    profit: { found: profit !== null, rate: rateOf(profit), amount: profit ? amountAt(profit.r) : null },
    box,
    subtotal: subtotal ? amountAt(subtotal.r) : null,
    total: amountAt(totalHit.r),
    totalFormula: isRecord(totalCell) && typeof totalCell.f === 'string' ? totalCell.f : null,
  };
}

/**
 * The adjustment rule a 合計金額 formula stands for: rounding (TRUNC cuts like ROUNDDOWN: the total is never
 * negative), none (a plain reference) or null (anything else). `scale` is won per unit of the formula's values
 * (1000 for a total in 천원, so that ROUND(x,-2) rounds to 100,000 won).
 */
function adjustOfFormula(formula, scale = 1) {
  if (typeof formula !== 'string') return null;
  const f = formula.replace(/\s+/g, '').replace(/^=/, '');
  const fn = /^(ROUND|ROUNDDOWN|ROUNDUP|TRUNC)\((.+),(-?\d+)\)$/i.exec(f);
  if (fn) {
    const unit = scale * 10 ** -Number(fn[3]);
    if (!ADJUST_UNITS.includes(unit)) return null;
    const mode = { ROUND: 'round', ROUNDDOWN: 'floor', ROUNDUP: 'ceil', TRUNC: 'floor' }[fn[1].toUpperCase()];
    return { mode, unit };
  }
  const ref = String.raw`(?:(?:'[^']+'|[^!'()]+)!)?\$?[A-Z]{1,3}\$?\d+`;
  if (new RegExp(`^${ref}$`, 'i').test(f) || new RegExp(`^SUM\\(${ref}\\)$`, 'i').test(f)) {
    return { mode: 'none' };
  }
  return null;
}

/** The table header of a cover of the flat layout: the first row with NO and 品目/ITEM; its columns and labels. */
function findFlatCoverTable(book, sheet) {
  const { strings } = book.index(sheet);
  for (const r of [...strings.keys()].sort((x, y) => x - y)) {
    const cols = {};
    const keys = {};
    for (const { c, key } of strings.get(r)) {
      const upper = key.toUpperCase();
      const hit = FLAT_COVER_COLUMNS.find(([name, test]) => cols[name] === undefined && test(upper));
      if (hit) {
        cols[hit[0]] = c;
        keys[hit[0]] = key;
      }
    }
    if (cols.no !== undefined && cols.name !== undefined) return { row: r, cols, keys };
  }
  return null;
}

/** The item lines of a cover of the flat layout: the rows below its table header that have a name or an amount. */
function flatCoverLines(book, sheet, table) {
  const { cols } = table;
  const lines = [];
  for (const r of book.index(sheet).rowNumbers.filter((n) => n > table.row)) {
    const noText = book.text(sheet, r, cols.no);
    const name = book.text(sheet, r, cols.name);
    if ([noText, name].some((text) => numberOf(text) === null && FLAT_COVER_END.test(squash(text)))) break;
    const amount = numberOf(book.value(sheet, r, cols.amount));
    if (name === '' && amount === null && !book.failed(sheet, r, cols.amount)) continue;
    lines.push({
      row: r, noText, name, spec: book.text(sheet, r, cols.spec), remark: book.text(sheet, r, cols.remark), amount,
    });
  }
  return lines;
}

/**
 * The 特記事項 lines of a cover of the flat layout: the rows below the label down to the first empty one (the texts
 * of a row joined); on the old form's arrangement, the lines right of the label (readNotes).
 */
function readFlatNotes(book, sheet, from) {
  const hit = findLabel(book, sheet, (key) => NOTES_KEYS.includes(key), from)
    ?? findLabel(book, sheet, (key) => NOTES_KEYS.includes(key));
  if (!hit) return [];
  if (book.text(sheet, hit.r, rightOf(book, sheet, hit.r, hit.c)) !== '') return readNotes(book, sheet, from);
  const { strings } = book.index(sheet);
  const notes = [];
  for (let r = hit.r + 1; r <= sheet.maxRow; r += 1) {
    const texts = (strings.get(r) ?? []).filter(({ c, text }) => c >= hit.c && text.trim() !== '');
    if (texts.length === 0 || texts.some(({ key }) => REVISION_KEYS.includes(key))) break;
    notes.push(texts.map(({ text }) => text.trim()).join(' '));
  }
  return notes;
}

/**
 * What a workbook of the flat layout says beside its groups, in the shape readCover returns: header and notes from
 * the cover; the mark-ups (rates from their labels), 소계 (the sum) and 合計金額 (the proposal, else the sum) from
 * the detail sheet, in won; the adjustment its proposal formula stands for.
 */
function readFlatCover(book, sheet, table, found, unit, issues) {
  const header = readCoverHeader(book, sheet, table ? table.row : sheet.maxRow + 1, issues);
  const notes = readFlatNotes(book, sheet, table ? table.row + 1 : 0);
  if (!table) issues.push(MSG.noTable);
  const won = (line) => (line && !line.amountFailed && line.amount !== null ? line.amount * unit : null);
  const part = (mark) => ({
    found: mark !== null, rate: mark ? mark.rate : null, amount: mark ? won(mark.line) : null,
  });
  const totalLine = found.proposal ?? found.sum;
  let adjustRule = null;
  if (found.proposal) adjustRule = adjustOfFormula(found.proposal.amountFormula, unit);
  else if (found.sum) adjustRule = { mode: 'none' };
  return {
    header,
    notes,
    lines: table ? flatCoverLines(book, sheet, table) : [],
    safety: part(found.safety),
    mgmt: part(found.mgmt),
    profit: part(found.profit),
    box: null,
    subtotal: won(found.sum),
    total: won(totalLine),
    totalFormula: totalLine ? totalLine.amountFormula : null,
    adjustRule,
  };
}

/** 원 or 천원 of a workbook of the flat layout: its detail header, else the 單價 / 金額 header of its cover. */
function flatUnitOf(keys, table) {
  const read = detailUnitOf(keys);
  return read.known || !table ? read : detailUnitOf({ price: table.keys.price, amount: table.keys.amount });
}

// ---------------------------------------------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------------------------------------------

/**
 * The rows of the detail sheet below its header, sorted into groups.
 * @returns {{groups: object[], unparsed: object[], tailRows: boolean}} groups: { number, name, rows, fileUnits,
 *   unparsedCount, implicit }; unparsed lines refer to their group object (null before the first group)
 */
function readDetail(book, sheet, head, ctx) {
  const { cols } = head;
  const { unit, ours, units, settings, source, issues } = ctx;
  const tableCols = Object.values(cols);
  const firstCol = Math.min(...tableCols);
  const lastCol = Math.max(...tableCols);
  const groups = [];
  const unparsed = [];
  let current = null;       // the open group (after its header, before its subtotal)
  let last = null;          // the group rows outside any group are counted with
  let tailRows = false;

  const mdRateName = (price) => {
    const rates = Array.isArray(settings?.mdRates) ? settings.mdRates : [];
    const rate = rates.find((entry) => isRecord(entry) && entry.price === price);
    return rate && typeof rate.name === 'string' ? rate.name : '';
  };
  const openGroup = (number, name, implicit = false) => {
    current = { number, name, rows: [], fileUnits: null, fileFailed: false, unparsedCount: 0, implicit };
    groups.push(current);
    last = current;
    return current;
  };
  const addUnparsed = (r, suggested) => {
    const texts = [];
    for (let c = firstCol; c <= lastCol; c += 1) {
      if (c === cols.no && numberOf(book.value(sheet, r, c)) !== null) continue;   // a running number
      const text = book.text(sheet, r, c);
      if (text !== '') texts.push(text);
    }
    if (texts.length === 0) return;     // nothing but a number in the NO column, or values that could not be read
    const group = current ?? last;
    if (group) group.unparsedCount += 1;
    unparsed.push({
      sheet: sheet.name, row: r + 1, text: texts.join(TEXT_JOIN), suggested, group, afterRows: group ? group.rows.length : 0,
    });
  };

  const rowNumbers = book.index(sheet).rowNumbers.filter((r) => r > head.row);
  for (const r of rowNumbers) {
    const name = book.text(sheet, r, cols.name);
    const noText = book.text(sheet, r, cols.no);
    const rowLabel = name !== '' ? name : (numberOf(noText) === null ? noText : '');
    const key = squash(rowLabel);
    const qty = numberOf(book.value(sheet, r, cols.qty));
    const price = numberOf(book.value(sheet, r, cols.price));
    const amount = numberOf(book.value(sheet, r, cols.amount));
    const spec = book.text(sheet, r, cols.spec);
    const remark = book.text(sheet, r, cols.remark);
    const blank = rowLabel === '' && noText === '' && spec === '' && remark === ''
      && qty === null && price === null && amount === null
      && book.text(sheet, r, cols.qty) === '' && book.text(sheet, r, cols.price) === ''
      && book.text(sheet, r, cols.amount) === '';
    if (blank) continue;

    if (key.toUpperCase() === GRAND_KEY) break;
    if (DETAIL_COLUMNS.name(key) && DETAIL_COLUMNS.qty(squash(book.text(sheet, r, cols.qty)))) continue;   // header again
    if (key === TOTAL_ROW_KEY) {
      current = null;
      continue;
    }
    if (SUBTOTAL_ROW.test(rowLabel)) {
      if (current) {
        current.fileUnits = amount;
        current.fileFailed = amount === null && book.failed(sheet, r, cols.amount);
      }
      current = null;
      continue;
    }
    if (!current && TAIL_ROW.test(key) && qty === null && price === null) {
      tailRows = true;
      continue;
    }
    const header = GROUP_HEADER.exec(rowLabel);
    if (header && qty === null && price === null) {
      openGroup(Number(header[1]), header[2].trim());
      continue;
    }

    // An item: a name with a quantity and a unit price. This program numbers every item and M/D row of its own
    // files, so there a numbered row is an item even while its quantity or price is still empty (a draft).
    const numbered = ours && current !== null && numberOf(book.value(sheet, r, cols.no)) !== null;
    if (name !== '' && ((qty !== null && price !== null) || numbered)) {
      const qtyMilli = qty === null ? null : whole(qty * 1000);
      const priceWon = price === null ? null : whole(price * unit);
      if ((qty === null || qtyMilli !== null) && (price === null || priceWon !== null)) {
        if (!current) {
          openGroup(null, '', true);
          issues.push(MSG.looseRows);
        }
        if (qty !== null && roundedAway(qty * 1000)) issues.push(MSG.qtyRounded(r + 1));
        if (price !== null && roundedAway(price * unit)) issues.push(MSG.priceRounded(r + 1));
        const qtyCell = book.cell(sheet, r, cols.qty);
        const suffix = qtyCell?.isDate === true ? '' : unitFromFormat(qtyCell?.fmtCode);
        let md = null;
        let rowUnit = suffix;
        let rowSpec = spec;
        if (ours) {
          if (suffix === MD_UNIT) {
            const split = splitSpecUnit(spec, qtyMilli, units);
            if (split.kind === 'md') md = split;
          }
        } else {
          const split = splitSpecUnit(spec, qtyMilli, units);
          if (split.kind === 'md') md = split;
          else if (split.kind === 'unit') {
            rowUnit = split.unit;
            rowSpec = '';
          } else if (rowUnit === '') rowUnit = LUMP_UNIT;
        }
        const grounds = { basis: 'estimated', source: { ...source }, recheck: true, cost: null, ref: null };
        current.rows.push(md
          ? newMdRow({ init: {
            name, people: md.people, daysMilli: md.daysMilli, price: priceWon, mdRateName: mdRateName(priceWon), remark,
            ...grounds,
          } })
          : newItemRow({ name, spec: rowSpec, qtyMilli, unit: rowUnit, price: priceWon, remark, ...grounds }));
        continue;
      }
    }

    const hasNumber = qty !== null || price !== null || amount !== null;
    const merge = book.mergeAt(sheet, r, cols.name);
    const isNoteRow = ours && current && !hasNumber && name !== '' && noText === ''
      && merge !== null && merge.c2 >= lastCol;
    if (isNoteRow) {
      current.rows.push(newNoteRow(name));
      continue;
    }
    addUnparsed(r, hasNumber ? 'discard' : 'note');
  }
  return { groups, unparsed, tailRows };
}

/** The rows of the detail table below its header that are not empty, as plain values (for import-cowork.js). */
function detailLines(book, sheet, head) {
  const { cols } = head;
  const lines = [];
  for (const r of book.index(sheet).rowNumbers.filter((n) => n > head.row)) {
    const line = {
      row: r,
      no: numberOf(book.value(sheet, r, cols.no)),
      name: book.text(sheet, r, cols.name),
      spec: book.text(sheet, r, cols.spec),
      qty: numberOf(book.value(sheet, r, cols.qty)),
      price: numberOf(book.value(sheet, r, cols.price)),
      amount: numberOf(book.value(sheet, r, cols.amount)),
      remark: book.text(sheet, r, cols.remark),
    };
    const empty = line.no === null && line.name === '' && line.spec === '' && line.remark === ''
      && line.qty === null && line.price === null && line.amount === null;
    if (!empty) lines.push(line);
  }
  return lines;
}

/** The rows of the detail table below its header that are not empty, as the flat layout reads them (import-flat.js). */
function flatLines(book, sheet, head) {
  const { cols } = head;
  const tableCols = Object.values(cols);
  const firstCol = Math.min(...tableCols);
  const lastCol = Math.max(...tableCols);
  const lines = [];
  for (const r of book.index(sheet).rowNumbers.filter((n) => n > head.row)) {
    const texts = [];
    for (let c = firstCol; c <= lastCol; c += 1) {
      if (c === cols.no && numberOf(book.value(sheet, r, c)) !== null) continue;   // a running number
      const text = book.text(sheet, r, c);
      if (text !== '') texts.push(text);
    }
    const amountCell = book.cell(sheet, r, cols.amount);
    const line = {
      row: r,
      noText: book.text(sheet, r, cols.no),
      no: numberOf(book.value(sheet, r, cols.no)),
      name: book.text(sheet, r, cols.name),
      spec: book.text(sheet, r, cols.spec),
      qty: numberOf(book.value(sheet, r, cols.qty)),
      unit: book.text(sheet, r, cols.unit),
      price: numberOf(book.value(sheet, r, cols.price)),
      amount: numberOf(book.value(sheet, r, cols.amount)),
      amountFormula: isRecord(amountCell) && typeof amountCell.f === 'string' && amountCell.f !== ''
        ? amountCell.f : null,
      amountFailed: book.failed(sheet, r, cols.amount),
      remark: book.text(sheet, r, cols.remark),
      text: texts.join(TEXT_JOIN),
    };
    const empty = line.text === '' && line.no === null && line.qty === null && line.price === null
      && line.amount === null && !line.amountFailed;
    if (!empty) lines.push(line);
  }
  return lines;
}

/** The 1SET blocks of a quotation of the Cowork skill (rows named SUB TOTAL and TOTAL), or null. */
function findBlocks(book, sheet, head) {
  const marked = findLabel(book, sheet, (key) => key.toUpperCase() === 'SUBTOTAL', head.row + 1);
  return marked ? coworkBlocks(detailLines(book, sheet, head)) : null;
}

/** Whether the detail table holds nothing below its header (its cells as written, nothing worked out). */
function detailIsEmpty(book, sheet, head) {
  const tableCols = Object.values(head.cols);
  const firstCol = Math.min(...tableCols);
  const lastCol = Math.max(...tableCols);
  const { rows, rowNumbers } = book.index(sheet);
  return rowNumbers.filter((r) => r > head.row).every((r) => rows.get(r).every((c) => {
    if (c < firstCol || c > lastCol) return true;
    const cell = book.cell(sheet, r, c);
    if (!isRecord(cell)) return true;
    const written = (typeof cell.v === 'string' && cell.v.trim() !== '') || typeof cell.v === 'number'
      || typeof cell.v === 'boolean' || (typeof cell.f === 'string' && cell.f !== '') || cell.sharedFormula === true;
    return !written;
  }));
}

/** A group's subtotal in won as this program works it out from the rows (for a group the file gives none of). */
function computedWon(rows, unit) {
  let units = 0;
  for (const row of rows) {
    let qtyMilli = null;
    if (row.kind === 'item') qtyMilli = row.qtyMilli;
    else if (row.kind === 'md' && row.people !== null && row.daysMilli !== null) qtyMilli = row.people * row.daysMilli;
    if (!Number.isSafeInteger(qtyMilli) || !Number.isSafeInteger(row.price)) continue;
    units += mulDivRound(qtyMilli, row.price, 1000 * unit);
  }
  return whole(units * unit);
}

/**
 * The groups of a workbook on the old standard form or of this program: the cover's lines in their order (linked to
 * the detail group of the same number, or as lump groups), then the detail groups no cover line names.
 * @returns {{groups: object[], fileWons: (number|null)[], unparsed: object[], fileDirect: number|null,
 *   directRaw: number|null, tailRows: boolean}}
 */
function legacyGroups(book, detail, head, coverInfo, ctx) {
  const { unit, source, issues } = ctx;
  const detailInfo = readDetail(book, detail, head, ctx);
  const byNumber = new Map();
  for (const group of detailInfo.groups) {
    if (group.number !== null && !byNumber.has(group.number)) byNumber.set(group.number, group);
  }
  for (const group of detailInfo.groups) {
    if (group.implicit && !byNumber.has(1)) {
      group.number = 1;
      byNumber.set(1, group);
    }
  }
  // a group's amount in the file: its subtotal row; without one what its rows give; unknown when it failed
  const fileUnitsWon = (group) => {
    if (group.fileFailed) return null;
    return group.fileUnits !== null ? whole(group.fileUnits * unit) : computedWon(group.rows, unit);
  };
  const placed = [];
  const linked = new Set();
  coverInfo.items.forEach((item, index) => {
    const number = item.no ?? index + 1;
    const coverRow = item.row + 1;
    const found = byNumber.get(number);
    const amountWon = item.amount === null ? null : whole(item.amount);
    if (item.amount !== null && amountWon !== null && roundedAway(item.amount)) issues.push(MSG.amountRounded(coverRow));
    if (found && !linked.has(found)) {
      linked.add(found);
      const subtotalWon = fileUnitsWon(found);
      if (item.qty !== null && item.qty !== 1) issues.push(MSG.linkedQty(coverRow));
      if (amountWon !== null && subtotalWon !== null && subtotalWon !== amountWon) {
        issues.push(MSG.linkedAmount(coverRow, found.number));
      }
      placed.push({
        detail: found, name: item.name !== '' ? item.name : found.name, spec: item.spec, remark: item.remark,
        fileWon: item.failed ? null : amountWon ?? subtotalWon,
      });
    } else if (item.blank) {
      // a numbered line of the form with neither name nor amount: nothing to bring in
    } else if (amountWon !== null) {
      if (item.qty !== null && item.qty !== 1) issues.push(MSG.lumpQty(coverRow));
      placed.push({ detail: null, name: item.name, spec: item.spec, remark: item.remark, fileWon: amountWon, price: amountWon });
    } else {
      issues.push(MSG.noAmount(coverRow));
    }
  });
  for (const group of detailInfo.groups) {
    if (linked.has(group)) continue;
    issues.push(group.number === null ? MSG.looseRows : MSG.extraGroup(group.number));
    placed.push({ detail: group, name: group.name, spec: '', remark: '', fileWon: fileUnitsWon(group) });
  }

  const grounds = { basis: 'estimated', source, recheck: true, cost: null, ref: null };
  const groups = placed.map((entry) => {
    const group = newGroup(entry.name);
    group.spec = entry.spec;
    group.remark = entry.remark;
    if (entry.detail) {
      const { rows } = entry.detail;
      const only = rows.length === 1 ? rows[0] : null;
      group.rows = rows;
      group.lump = Boolean(only) && only.kind === 'item' && entry.detail.unparsedCount === 0
        && only.qtyMilli === LUMP_QTY_MILLI && only.unit === LUMP_UNIT
        && normaliseText(only.name) === normaliseText(entry.name);
    } else {
      group.lump = true;
      group.rows = [newItemRow({
        name: entry.name, spec: '', qtyMilli: LUMP_QTY_MILLI, unit: LUMP_UNIT, price: entry.price, remark: '',
        ...grounds, source: { ...source },
      })];
    }
    return group;
  });
  const indexOfDetail = new Map(placed.map((entry, i) => [entry.detail, i]));
  const unparsed = detailInfo.unparsed.map(({ group, ...line }) => ({
    ...line, groupIndex: group ? indexOfDetail.get(group) ?? -1 : -1,
  }));

  // the file's direct cost: the cover lines (an unknown line makes it unknown); without a cover table the groups
  const coverDirect = coverInfo.items.reduce((sum, item) => sum + (item.amount ?? 0), 0);
  let fileDirect = null;
  if (coverInfo.tableFound) {
    fileDirect = coverInfo.items.some((item) => item.failed) ? null : whole(coverDirect);
  } else if (placed.length > 0 && placed.every((entry) => entry.fileWon !== null)) {
    fileDirect = whole(placed.reduce((sum, entry) => sum + entry.fileWon, 0));
  }
  return {
    groups,
    fileWons: placed.map((entry) => entry.fileWon),
    unparsed,
    fileDirect,
    directRaw: fileDirect,
    tailRows: detailInfo.tailRows,
  };
}

/**
 * The 소계 of a Cowork cover as this program counts it. The skill sums its mark-ups unrounded and this program
 * rounds each one to whole won first: when the file's 소계 is just the sum of its rows, it is set against the sum of
 * those rows as they are shown (in whole won); otherwise it stays as it is.
 */
function coworkSubtotal(coverInfo, directRaw) {
  const { subtotal } = coverInfo;
  const marks = [coverInfo.safety, coverInfo.mgmt, coverInfo.profit].filter((part) => part.found);
  if (subtotal === null || directRaw === null || marks.some((part) => part.amount === null)) return subtotal;
  const sum = marks.reduce((total, part) => total + part.amount, directRaw);
  if (Math.abs(subtotal - sum) >= 0.5) return subtotal;
  return marks.reduce((total, part) => total + whole(part.amount), whole(directRaw));
}

// ---------------------------------------------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------------------------------------------

function unreadable(reason) {
  return { status: 'unreadable', reason, quote: null, comparisons: [], unparsed: [], issues: [] };
}

function stampOf(now) {
  if (typeof now === 'string' && now !== '') return now;
  const date = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  return date.toISOString();
}

function importWorkbook(raw, options) {
  const { fileName, settings, userName, now } = options;
  const issues = [];
  const sheets = sheetsOf(raw);
  const book = openBook(sheets, issues);

  const { cover, detail } = findSheets(book, sheets);
  if (!cover) return unreadable(REASON.noCover);
  if (!detail) return unreadable(REASON.noDetail);
  const head = findDetailHeader(book, detail);
  if (!head) return unreadable(REASON.noHeader);
  const ours = isRecord(raw) && raw.application === OUR_APPLICATION;
  const found = ours ? null : findBlocks(book, detail, head);
  // the flat layout of the Cowork skill: sections that carry their subtotals and the row of the direct cost
  const flat = ours || found ? null : flatSections(flatLines(book, detail, head));
  let coverInfo;
  let unit = 1;
  if (flat) {
    const table = findFlatCoverTable(book, cover);
    const read = flatUnitOf(head.keys, table);
    unit = read.unit;
    if (!read.known) issues.push(MSG.unit);
    coverInfo = readFlatCover(book, cover, table, flat, unit, issues);
  } else {
    const totalHit = findTotal(book, cover);
    if (!totalHit) return unreadable(REASON.noTotal);
    coverInfo = readCover(book, cover, totalHit, issues);
  }

  const at = stampOf(now);
  const user = typeof userName === 'string' ? userName : '';
  const sourceName = typeof fileName === 'string' ? fileName : '';
  // a quotation of the Cowork skill: 1SET blocks on the detail sheet; without any, an empty detail table under a
  // cover whose lines end with the row of the direct cost
  const blocks = flat ? null : found ?? (!ours && isDirectLine(coverInfo.items[coverInfo.items.length - 1])
    && detailIsEmpty(book, detail, head) ? { byRow: new Map(), list: [], outside: [] } : null);
  if (!blocks && !flat) {
    const read = detailUnitOf(head.keys);
    unit = read.unit;
    if (!read.known) issues.push(MSG.unit);
  }
  const { header } = coverInfo;
  const source = { type: 'import', label: sourceName, date: header.date };
  const units = unitsOf(settings);
  let built;
  if (flat) {
    built = {
      ...flatGroups(flat, coverInfo.lines, { unit, units, settings, source, issues, detailSheet: detail.name }),
      tailRows: true,
    };
  } else if (blocks) {
    built = {
      ...coworkGroups(coverInfo.items, blocks, {
        detailSheet: detail.name, sheetNames: sheets.map((sheet) => sheet.name), units, settings, source, issues,
      }),
      unparsed: [],
      tailRows: false,
    };
  } else {
    built = legacyGroups(book, detail, head, coverInfo, { unit, ours, units, settings, source, issues });
  }
  const { groups, fileWons, unparsed, fileDirect } = built;

  // rates: the cover's numbers; when one is missing, its amount over the direct cost
  const rateFor = (part, name) => {
    if (part.rate !== null) return plain(Math.round(part.rate * 1000) / 1000);
    if (part.amount !== null && fileDirect) {
      const rate = plain(Math.round((part.amount / fileDirect) * 100 * 1000) / 1000);
      issues.push(MSG.rateFromAmount(name, rate));
      return rate;
    }
    issues.push(MSG.rateMissing(name));
    return 0;
  };
  const safetyRate = coverInfo.safety.found ? rateFor(coverInfo.safety, C.safety) : null;
  const mgmtRate = rateFor(coverInfo.mgmt, C.mgmt);
  const profitRate = rateFor(coverInfo.profit, C.profit);

  // the adjustment of the total
  const fallbackUnit = ADJUST_UNITS.includes(settings?.adjust?.unit) ? settings.adjust.unit : 1000;
  const totalWon = coverInfo.total === null ? null : whole(coverInfo.total);
  let adjust;
  let typedTotal = false;
  if (coverInfo.box) {
    const boxLabel = coverInfo.box.label !== '' ? coverInfo.box.label : ADJUST_LABEL;
    adjust = { mode: 'manual', unit: fallbackUnit, manualTotal: totalWon, label: boxLabel };
  } else {
    const rule = flat ? coverInfo.adjustRule : adjustOfFormula(coverInfo.totalFormula);
    if (rule && rule.mode !== 'none') {
      adjust = { mode: rule.mode, unit: rule.unit, manualTotal: null, label: ADJUST_LABEL };
    } else if (rule) {
      adjust = { mode: 'none', unit: fallbackUnit, manualTotal: null, label: ADJUST_LABEL };
    } else if (totalWon === null) {
      adjust = { mode: 'none', unit: fallbackUnit, manualTotal: null, label: ADJUST_LABEL };
      issues.push(MSG.noTotalAmount);
    } else {
      adjust = { mode: 'manual', unit: fallbackUnit, manualTotal: totalWon, label: ADJUST_LABEL };
      typedTotal = true;
      issues.push(coverInfo.totalFormula === null ? MSG.typedTotal : MSG.unknownTotal);
    }
  }

  const quote = {
    format: FORMAT,
    version: VERSION,
    id: newId(),
    meta: { createdAt: at, createdBy: user, savedAt: at, savedBy: user, status: 'imported', rev: 0 },
    header,
    pricing: {
      mgmtRate, profitRate, safetyRate, adjust, detailUnit: flat ? built.detailUnit : unit, tailRows: built.tailRows,
    },
    groups,
    notes: coverInfo.notes,
    risks: [],
    acks: {},
    manualChecks: { drawingQty: null, printCheck: null },
    revisions: [],
    importInfo: null,
  };

  // the file's amounts beside this program's; a total typed by hand is set against the calculated sum
  const totals = computeTotals(quote);
  const shown = typedTotal
    ? computeTotals({ ...quote, pricing: { ...quote.pricing, adjust: { ...adjust, mode: 'none', manualTotal: null } } })
    : totals;
  const line = (text, fileWon, calcWon) => {
    const file = fileWon === null || fileWon === undefined ? null : whole(fileWon);
    const calc = calcWon === null || calcWon === undefined ? null : plain(calcWon);
    return { label: text, fileWon: file, calcWon: calc, equal: file !== null && calc !== null && file === calc };
  };
  const comparisons = [
    ...fileWons.map((fileWon, i) => line(`${i + 1}${D.subtotalTail}`, fileWon, totals.groups[i]?.subtotalWon)),
    line('직접비', fileDirect, shown.directWon),
    ...(safetyRate === null ? [] : [line(C.safety, coverInfo.safety.amount, shown.safetyWon)]),
    line(C.mgmt, coverInfo.mgmt.amount, shown.mgmtWon),
    line(C.profit, coverInfo.profit.amount, shown.profitWon),
    line(squash(C.subtotal), blocks ? coworkSubtotal(coverInfo, built.directRaw) : coverInfo.subtotal,
      shown.subtotalWon),
    line(squash(C.total), coverInfo.total, shown.totalWon),
  ];
  // the flat layout rounds its mark-ups to whole 천원; this program keeps them in won
  if (flat) {
    for (const [part, name, calcWon] of [
      [coverInfo.safety, C.safety, shown.safetyWon], [coverInfo.mgmt, C.mgmt, shown.mgmtWon],
      [coverInfo.profit, C.profit, shown.profitWon],
    ]) {
      const fileWon = part.amount === null ? null : whole(part.amount);
      if (!part.found || fileWon === null || fileWon === calcWon) continue;
      if (roundToUnit(calcWon, 1000, 'round') === fileWon) {
        issues.push(MSG.markupRounded(name, Math.abs(fileWon - calcWon)));
      }
    }
  }
  const uniqueIssues = [...new Set(issues)];
  quote.importInfo = { sourceName, importedAt: at, comparisons, issues: uniqueIssues };

  const checked = normaliseQuote(quote);
  if (!checked.ok) return unreadable(REASON.broken);
  return {
    status: comparisons.every((entry) => entry.equal) ? 'match' : 'diff',
    reason: '',
    form: flat ? 'cowork-flat' : blocks ? 'cowork' : ours ? 'ours' : 'legacy',
    quote,
    comparisons,
    unparsed,
    issues: uniqueIssues,
  };
}

/**
 * Turns a workbook read by readXlsx into an imported quote. Never throws.
 *
 * Result: { status, reason, form, quote, comparisons, unparsed, issues }
 * - status 'match' (every amount of the file equals this program's), 'diff', or 'unreadable' (then `reason` is a
 *   Korean sentence, `quote` null, the lists empty and there is no `form`).
 * - form: the kind of workbook read: 'ours' (written by this program), 'cowork' (made by the Cowork quotation skill;
 *   a line priced from a 1SET block comes in as a note row and one row per cost element), 'cowork-flat' (the other
 *   layout of that skill, a detail sheet in 천원: every section is a group and every work line a row) or 'legacy'
 *   (the old form).
 * - quote: status 'imported', rows with basis 'estimated', source { type: 'import', label: fileName, date } and
 *   recheck true, no cost; importInfo holds the comparisons and issues. It passes normaliseQuote unchanged.
 * - comparisons: [{ label, fileWon, calcWon, equal }] in won: '<n>. 소계' per group, then 직접비, 안전관리비 (only
 *   when the file has that line), 관리비, 기업이윤, 소계, 合計金額. A missing file value is null (and not equal). A
 *   total typed by hand (no formula) is set against the calculated sum, so that it shows as a difference although the
 *   quote keeps it as its manual total. The 소계 of a Cowork file, whose mark-ups are not rounded, is set against the
 *   sum of its rows in whole won when it is just that sum. The flat layout rounds its mark-ups to whole 천원: such a
 *   difference is also said in `issues`.
 * - unparsed: [{ sheet, row (1-based), text, suggested: 'note'|'discard', groupIndex (-1 before the first group),
 *   afterRows }] rows of the detail table that are neither group header, item, subtotal nor total.
 * - issues: Korean sentences about what was read with doubt (rounded values, a missing date, formulas that could
 *   not be evaluated, cover lines brought in as lump groups ...).
 *
 * @param {object} raw  RawWorkbook from readXlsx
 * @param {{fileName?: string, settings?: object|null, userName?: string, now?: Date|string}} [options]
 *   settings: for the unit list, the M/D rate names and the adjust unit of totals that are not rounded
 * @returns {{status: 'match'|'diff'|'unreadable', reason: string, form?: 'ours'|'cowork'|'legacy', quote: object|null,
 *   comparisons: {label: string, fileWon: number|null, calcWon: number|null, equal: boolean}[],
 *   unparsed: {sheet: string, row: number, text: string, suggested: 'note'|'discard', groupIndex: number,
 *     afterRows: number}[], issues: string[]}}
 */
export function importQuote(raw, options = {}) {
  try {
    const { fileName = '', settings = null, userName = '', now = new Date() } = isRecord(options) ? options : {};
    return importWorkbook(raw, { fileName, settings, userName, now });
  } catch {
    return unreadable(REASON.broken);
  }
}

/**
 * The quote of an import result with the user's choice for every unparsed row: 'note' puts the row's text back as a
 * note row where it stood (after `afterRows` rows of its group; rows before the first group go to the start of the
 * first group that takes rows), 'discard' leaves it out. Rows without a choice follow their `suggested` value.
 * The result is not changed.
 * @param {ReturnType<typeof importQuote>} result
 * @param {Object<number, 'note'|'discard'>|Map<number, 'note'|'discard'>} [choices]  by index into result.unparsed
 * @returns {object|null} a new quote; null when the result has none
 */
export function applyImportChoices(result, choices = {}) {
  if (!isRecord(result) || !isRecord(result.quote)) return null;
  const quote = JSON.parse(JSON.stringify(result.quote));
  const lines = Array.isArray(result.unparsed) ? result.unparsed : [];
  const pick = (index) => {
    const value = choices instanceof Map ? choices.get(index) : isRecord(choices) ? choices[index] : undefined;
    return value === 'note' || value === 'discard' ? value : undefined;
  };
  const added = new Map();
  lines.forEach((line, index) => {
    if (!isRecord(line) || (pick(index) ?? line.suggested) !== 'note') return;
    let gi = line.groupIndex;
    let after = Number.isSafeInteger(line.afterRows) && line.afterRows > 0 ? line.afterRows : 0;
    if (!Number.isSafeInteger(gi) || gi < 0 || gi >= quote.groups.length || quote.groups[gi].lump) {
      gi = quote.groups.findIndex((group) => !group.lump);
      after = 0;
      if (gi < 0) return;
    }
    const group = quote.groups[gi];
    const before = added.get(gi) ?? 0;
    group.rows.splice(Math.min(after + before, group.rows.length), 0, newNoteRow(textOf(line.text)));
    added.set(gi, before + 1);
  });
  return quote;
}
