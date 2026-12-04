// Builds the in-house cost sheet "[내부] 원가계산서" of a quote: the document the approver reads before a quotation is
// finalised. It shows what the customer workbook never shows — cost, margin, the basis of every price, the checks
// and who acknowledged them, risks, alternative totals and the rows that still need an outside quotation.
// It is never given to a customer: every sheet carries the warning 내부용 · 고객 제출 금지 in its first row, and that
// row is repeated on every printed page.
//
// Amounts are whole won ({k:'int'}), percentages one decimal ({k:'num', d:1}). Sums are SUM formulas that carry the
// value they evaluate to, so verifyWorkbook() finds no difference. The three wide tables (단가 근거표, 점검표,
// 외주 견적 필요) print on a landscape page, the others upright; every sheet is fitted to one page wide.
import {
  newWorkbook, newSheet, setRow, put, putFormula, merge, cellRef, rangeRef,
} from './spec.js';
import { decimalsOfMilli, mulDivRound, toDateSerial, todayLocalISO } from '../core/num.js';
import {
  alternatives, computeTotals, costVerdict, rowQtyMilli, rowSpecText, rowUnit,
} from '../core/calc.js';
import { lineCount, rowHeightFor } from '../core/textfit.js';
import { COST_PART_KEYS, LABELS } from '../core/labels.js';

export const INTERNAL_TITLE = '[내부] 원가계산서';
export const INTERNAL_WARNING = '내부용 · 고객 제출 금지';
export const INTERNAL_SHEETS = Object.freeze(['총괄', '단가 근거표', '점검표', '리스크', '총액 대안', '외주 견적 필요']);

const SIZE = 10;            // body and header text
const TITLE_SIZE = 14;
const WARNING_SIZE = 11;
const BODY_PT = 18;
const HEAD_PT = 21;
const TITLE_PT = 27;
const PAD_PX = 8;           // room the cell leaves around its text
const MARGIN_IN = 0.4;
const HEAD_FILL = 'E1E9F5';
const WARNING_COLOR = 'B42318';

const TEXT = Object.freeze({ k: 'text' });
const INT = Object.freeze({ k: 'int' });
const PCT = Object.freeze({ k: 'num', d: 1 });
const DATE = Object.freeze({ k: 'date' });
const THIN = Object.freeze({ t: 'thin', r: 'thin', b: 'thin', l: 'thin' });

const LEVEL_LABEL = Object.freeze({ error: '오류', warn: '경고', info: '정보', pass: '통과' });
const NO_VALUE = '-';

// ---------------------------------------------------------------------------------------------------------------------
// small helpers

const listOf = (value) => (Array.isArray(value) ? value : []);
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const textOf = (value) => (typeof value === 'string' ? value : (typeof value === 'number' && Number.isFinite(value) ? String(value) : ''));

/** A stored number as the calculation reads it: a whole number, else null. */
function whole(value) {
  if (!Number.isSafeInteger(value)) return null;
  return value === 0 ? 0 : value;
}

/** part / base in percent with one decimal, half away from zero; null when a figure is missing or base <= 0. */
function pctOf(part, base) {
  if (!Number.isSafeInteger(part) || !Number.isSafeInteger(base) || base <= 0) return null;
  return mulDivRound(part, 1000, base) / 10;
}

/** A percentage as text: 39.4 -> '39.4', 100 -> '100'. */
const pctText = (value) => String(value);

/** Unit cost of a row in won: the cost parts added up when there are parts, else the entered unit cost, else null. */
function unitCostOf(cost) {
  if (!isRecord(cost)) return null;
  if (isRecord(cost.parts)) return COST_PART_KEYS.reduce((sum, key) => sum + (whole(cost.parts[key]) ?? 0), 0);
  return whole(cost.unitCost);
}

/** A moment as people read it on this computer: '2026-12-03 09:30'; a text that is not a moment stays as it is. */
function stampText(value) {
  const date = value instanceof Date ? value : (typeof value === 'string' && value.includes('T') ? new Date(value) : null);
  if (date === null || Number.isNaN(date.getTime())) return textOf(value);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${todayLocalISO(date)} ${hh}:${mm}`;
}

/** 'by · when' of an acknowledgement or a manual tick ('' when there is neither). */
function recordText(record) {
  if (!isRecord(record)) return '';
  return [textOf(record.by).trim(), stampText(record.at)].filter((part) => part !== '').join(' · ');
}

/** The totals of the quote: the given ones when their groups and rows fit the quote, else worked out here. */
function totalsFor(quote, totals) {
  const groups = listOf(quote?.groups);
  const fits = isRecord(totals) && Array.isArray(totals.groups) && totals.groups.length === groups.length
    && totals.groups.every((group, gi) => listOf(group?.rows).length === listOf(groups[gi]?.rows).length);
  return fits ? totals : computeTotals(quote);
}

/** The exact sum of whole numbers (null values count 0). */
function sumOf(values) {
  let total = 0n;
  for (const value of values) if (Number.isSafeInteger(value)) total += BigInt(value);
  return Number(total);
}

// ---------------------------------------------------------------------------------------------------------------------
// cells

/** Style of a body cell of the given kind. */
function bodyStyle(kind, extra = {}) {
  const base = { size: SIZE, v: 'center', border: THIN };
  switch (kind) {
    case 'int': return { ...base, fmt: INT, ...extra };
    case 'pct': return { ...base, fmt: PCT, ...extra };
    case 'center': return { ...base, h: 'center', fmt: TEXT, ...extra };
    case 'no': return { ...base, h: 'center', fmt: INT, ...extra };
    default: return { ...base, wrap: true, fmt: TEXT, ...extra };
  }
}

const HEAD_STYLE = Object.freeze({
  size: SIZE, bold: true, fill: HEAD_FILL, h: 'center', v: 'center', wrap: true, border: THIN, fmt: TEXT,
});

/** The height a row needs for its wrapped texts: [{ text, px, size?, bold? }]. */
function heightFor(texts, basePt) {
  let pt = basePt;
  for (const { text, px, size = SIZE, bold = false } of texts) {
    if (typeof text !== 'string' || text === '') continue;
    const lines = lineCount(text, size, Math.max(px - PAD_PX, 1), bold);
    pt = Math.max(pt, rowHeightFor(lines, size, basePt));
  }
  return pt;
}

/** Width in px of columns c1..c2 of a sheet. */
const widthOf = (sheet, c1, c2) => sheet.cols.slice(c1, c2 + 1).reduce((sum, px) => sum + px, 0);

/**
 * Row 1 of every sheet: the title (14 pt bold, over all columns but the last two) and the warning (bold, red, right
 * aligned, over the last two columns; the last one when the sheet has two columns).
 */
function titleRow(sheet, title) {
  const last = sheet.cols.length - 1;
  const warnFrom = Math.max(1, last - 1);
  put(sheet, 0, 0, title, { size: TITLE_SIZE, bold: true, v: 'center', wrap: true, fmt: TEXT });
  if (warnFrom - 1 > 0) merge(sheet, 0, 0, 0, warnFrom - 1);
  put(sheet, 0, warnFrom, INTERNAL_WARNING, {
    size: WARNING_SIZE, bold: true, color: WARNING_COLOR, h: 'right', v: 'center', fmt: TEXT,
  });
  if (last > warnFrom) merge(sheet, 0, warnFrom, 0, last);
  setRow(sheet, 0, heightFor([{ text: title, px: widthOf(sheet, 0, warnFrom - 1), size: TITLE_SIZE, bold: true }],
    TITLE_PT));
}

/** A header row of a table. */
function headRow(sheet, r, heads, c0 = 0) {
  heads.forEach((text, i) => put(sheet, r, c0 + i, text, HEAD_STYLE));
  setRow(sheet, r, heightFor(heads.map((text, i) => ({ text, px: sheet.cols[c0 + i], bold: true })), HEAD_PT));
}

/** One line over the whole width with a message (an empty table). */
function messageRow(sheet, r, text) {
  const last = sheet.cols.length - 1;
  put(sheet, r, 0, text, bodyStyle('text'));
  for (let c = 1; c <= last; c += 1) put(sheet, r, c, null, bodyStyle('text'));
  if (last > 0) merge(sheet, r, 0, r, last);
  setRow(sheet, r, BODY_PT);
}

/** Print set-up and view of a sheet whose content ends at row `lastRow`; wide tables print on a landscape page. */
function finish(sheet, lastRow, { titleRows, freezeRows, landscape = false }) {
  sheet.print.area = { r1: 0, c1: 0, r2: lastRow, c2: sheet.cols.length - 1 };
  if (landscape) sheet.print.landscape = true;
  sheet.print.titleRows = titleRows;
  sheet.print.fitWidth = 1;
  sheet.print.fitHeight = 0;
  sheet.print.margins = { l: MARGIN_IN, r: MARGIN_IN, t: MARGIN_IN, b: MARGIN_IN };
  sheet.print.hCenter = true;
  sheet.view.gridLines = true;
  sheet.view.freezeRows = freezeRows;
}

// ---------------------------------------------------------------------------------------------------------------------
// tables

/**
 * @typedef {object} Column
 * @property {string} head
 * @property {number} px
 * @property {'text'|'center'|'int'|'pct'|'qty'|'no'} kind  'qty' takes milli-units and shows their decimals
 */

/** Writes one value into a table cell of the given column. */
function putValue(sheet, r, c, column, value) {
  if (column.kind === 'qty') {
    const milli = whole(value);
    const d = milli === null ? 0 : decimalsOfMilli(milli);
    put(sheet, r, c, milli === null ? null : milli / 1000, bodyStyle('int', { fmt: d === 0 ? INT : { k: 'num', d } }));
    return;
  }
  if (column.kind === 'int' || column.kind === 'no' || column.kind === 'pct') {
    put(sheet, r, c, typeof value === 'number' && Number.isFinite(value) ? value : null, bodyStyle(column.kind));
    return;
  }
  put(sheet, r, c, textOf(value), bodyStyle(column.kind));
}

/**
 * A sheet with one table: title row, header row, one line per entry of `lines` (values in column order), an
 * optional sum line (SUM formulas under the given columns) and `empty` as the only line when there are no lines.
 * @returns {{ sheet: object, firstBody: number, lastBody: number }}
 */
function tableSheet(name, title, columns, lines, { empty, sumColumns = null, sumLabel = '합계', landscape = false }) {
  const sheet = newSheet(name, columns.map((column) => column.px));
  titleRow(sheet, title);
  headRow(sheet, 1, columns.map((column) => column.head));
  let r = 2;
  if (lines.length === 0) {
    messageRow(sheet, r, empty);
    r += 1;
  }
  for (const values of lines) {
    columns.forEach((column, c) => putValue(sheet, r, c, column, values[c]));
    setRow(sheet, r, heightFor(columns.map((column, c) => (
      column.kind === 'text' ? { text: textOf(values[c]), px: column.px } : {}
    )), BODY_PT));
    r += 1;
  }
  if (sumColumns && lines.length > 0) {
    const first = 2;
    const last = r - 1;
    columns.forEach((column, c) => {
      if (sumColumns.includes(c)) {
        const cached = sumOf(lines.map((values) => values[c]));
        putFormula(sheet, r, c, `SUM(${rangeRef(first, c, last, c)})`, cached, bodyStyle('int', { bold: true }));
      } else {
        put(sheet, r, c, c === 0 ? sumLabel : null, bodyStyle(column.kind === 'text' ? 'center' : column.kind, { bold: true }));
      }
    });
    setRow(sheet, r, BODY_PT);
    r += 1;
  }
  finish(sheet, r - 1, { titleRows: [0, 1], freezeRows: 2, landscape });
  return sheet;
}

// ---------------------------------------------------------------------------------------------------------------------
// 총괄

const SUMMARY_COLS = Object.freeze([170, 130, 130, 110, 110]);

/** A label cell of the summary blocks. */
function labelCell(sheet, r, text) {
  put(sheet, r, 0, text, bodyStyle('text', { bold: true, fill: HEAD_FILL }));
}

/** A label and a text over the rest of the width. */
function textLine(sheet, r, label, text) {
  labelCell(sheet, r, label);
  put(sheet, r, 1, text, bodyStyle('text'));
  for (let c = 2; c < SUMMARY_COLS.length; c += 1) put(sheet, r, c, null, bodyStyle('text'));
  merge(sheet, r, 1, r, SUMMARY_COLS.length - 1);
  setRow(sheet, r, heightFor([{ text, px: widthOf(sheet, 1, SUMMARY_COLS.length - 1) }], BODY_PT));
}

/** A label, a figure (or a formula with its value) in B and a note over C..E. */
function figureLine(sheet, r, label, figure, note = '', kind = 'int') {
  labelCell(sheet, r, label);
  if (isRecord(figure)) putFormula(sheet, r, 1, figure.f, figure.v, bodyStyle(kind, { bold: figure.bold === true }));
  else if (typeof figure === 'number' && Number.isFinite(figure)) put(sheet, r, 1, figure, bodyStyle(kind));
  else put(sheet, r, 1, NO_VALUE, bodyStyle('center'));
  put(sheet, r, 2, note, bodyStyle('text'));
  for (let c = 3; c < SUMMARY_COLS.length; c += 1) put(sheet, r, c, null, bodyStyle('text'));
  merge(sheet, r, 2, r, SUMMARY_COLS.length - 1);
  setRow(sheet, r, BODY_PT);
}

/** '적정 ≤ 78% · 하한 ≥ 88% · 최대 100%', '-' for a missing figure; '-' without settings. */
function thresholdText(settings) {
  if (!isRecord(settings)) return NO_VALUE;
  const t = isRecord(settings.thresholds) ? settings.thresholds : {};
  const part = (value) => (typeof value === 'number' && Number.isFinite(value) ? `${pctText(value)}%` : NO_VALUE);
  return `적정 ≤ ${part(t.ok)} · 하한 ≥ ${part(t.floor)} · 최대 ${part(t.max ?? 100)}`;
}

/** The note of the 조정 line: the adjust rule, or that the total was typed by hand (with the label of its line). */
function adjustNote(pricing) {
  const adjust = isRecord(pricing?.adjust) ? pricing.adjust : {};
  if (adjust.mode === 'manual') {
    const label = textOf(adjust.label).trim();
    let detail = label === '' ? '' : ` (${label})`;
    if (!Number.isSafeInteger(adjust.manualTotal)) detail = ' (금액 없음)';
    return `合計金額 ${LABELS.adjustMode.manual}${detail}`;
  }
  if (adjust.mode === 'none' || !LABELS.adjustMode[adjust.mode]) return LABELS.adjustMode.none;
  return `${LABELS.adjustUnit[adjust.unit] ?? ''} ${LABELS.adjustMode[adjust.mode]}`.trim();
}

/** A mark-up rate as text: 3 -> '3%', 2.5 -> '2.5%'; '' when there is no usable rate. */
function rateText(rate) {
  return typeof rate === 'number' && Number.isFinite(rate) ? `${pctText(rate)}%` : '';
}

function summarySheet(quote, t, settings, now) {
  const sheet = newSheet(INTERNAL_SHEETS[0], [...SUMMARY_COLS]);
  const header = isRecord(quote?.header) ? quote.header : {};
  const meta = isRecord(quote?.meta) ? quote.meta : {};
  const project = textOf(header.project).trim();
  titleRow(sheet, project === '' ? INTERNAL_TITLE : `${INTERNAL_TITLE} — ${project}`);

  // facts
  let r = 2;
  textLine(sheet, r++, '거래처', textOf(header.customer));
  textLine(sheet, r++, '공사명', textOf(header.project));
  const serial = toDateSerial(header.date);
  labelCell(sheet, r, '견적일');
  if (Number.isFinite(serial)) put(sheet, r, 1, serial, bodyStyle('text', { fmt: DATE, wrap: false, h: 'left' }));
  else put(sheet, r, 1, textOf(header.date), bodyStyle('text'));
  for (let c = 2; c < SUMMARY_COLS.length; c += 1) put(sheet, r, c, null, bodyStyle('text'));
  merge(sheet, r, 1, r, SUMMARY_COLS.length - 1);
  setRow(sheet, r++, BODY_PT);
  textLine(sheet, r++, '개정', `R${Number.isSafeInteger(meta.rev) ? meta.rev : 0}`);
  textLine(sheet, r++, '상태', LABELS.status[meta.status] ?? textOf(meta.status));
  const saved = meta.savedAt ? [textOf(meta.savedBy).trim(), stampText(meta.savedAt)].filter(Boolean).join(' · ') : '저장 전';
  textLine(sheet, r++, '저장', saved);
  textLine(sheet, r++, '출력 시각', stampText(now));

  // money
  r += 1;
  headRow(sheet, r, ['금액', '원', '비고']);
  merge(sheet, r, 2, r, SUMMARY_COLS.length - 1);
  for (let c = 3; c < SUMMARY_COLS.length; c += 1) put(sheet, r, c, null, HEAD_STYLE);
  r += 1;
  // The block adds up in every adjust mode: 소계 is the calculated sum, 조정 = 合計金額 − 소계 (a total typed by hand
  // only moves 조정), and 合計金額 is the total of the quote.
  const pricing = isRecord(quote?.pricing) ? quote.pricing : {};
  const rDirect = r;
  figureLine(sheet, r++, '직접비', t.directWon);
  if (Number.isFinite(pricing.safetyRate)) {
    figureLine(sheet, r++, '안전관리비', t.safetyWon, rateText(pricing.safetyRate));
  }
  figureLine(sheet, r++, '관리비', t.mgmtWon, rateText(pricing.mgmtRate));
  const rProfit = r;
  figureLine(sheet, r++, '기업이윤', t.profitWon, rateText(pricing.profitRate));
  const rSub = r;
  figureLine(sheet, r++, '소계', { f: `SUM(${rangeRef(rDirect, 1, rProfit, 1)})`, v: t.sumWon, bold: true });
  const rAdj = r;
  figureLine(sheet, r++, '조정', t.adjustWon, adjustNote(pricing));
  const rTotal = r;
  figureLine(sheet, r++, '合計金額', { f: `${cellRef(rSub, 1)}+${cellRef(rAdj, 1)}`, v: t.totalWon, bold: true },
    '부가가치세 별도');

  // cost
  r += 1;
  headRow(sheet, r, ['원가', '값', '비고']);
  merge(sheet, r, 2, r, SUMMARY_COLS.length - 1);
  for (let c = 3; c < SUMMARY_COLS.length; c += 1) put(sheet, r, c, null, HEAD_STYLE);
  r += 1;
  const cost = isRecord(t.cost) ? t.cost : {};
  const rCost = r;
  figureLine(sheet, r++, '총원가(입력분)', cost.enteredWon, '원가를 넣은 품목만 더한 값');
  figureLine(sheet, r++, '원가 미입력', cost.missingCount, '건');
  figureLine(sheet, r++, '이익', { f: `${cellRef(rTotal, 1)}-${cellRef(rCost, 1)}`, v: cost.profitWon }, '合計金額 − 총원가(입력분)');
  figureLine(sheet, r++, '이익률(%)', cost.marginPct, '合計金額 대비', 'pct');
  figureLine(sheet, r++, '원가율(%)', cost.costPct, '合計金額 대비', 'pct');
  textLine(sheet, r++, '기준', thresholdText(settings));
  textLine(sheet, r++, '판정', LABELS.verdict[costVerdict(cost.costPct ?? null, settings?.thresholds)]);

  // groups
  r += 1;
  headRow(sheet, r, ['그룹', '금액', '원가(입력분)', '원가율(%)', '미입력 건수']);
  r += 1;
  const groups = listOf(t.groups);
  const first = r;
  if (groups.length === 0) messageRow(sheet, r++, '그룹이 없습니다');
  for (const group of groups) {
    const name = `${group.no}. ${textOf(group.name)}`.trim();
    const hasCost = listOf(group.rows).some((line) => line.costWon !== null);
    put(sheet, r, 0, name, bodyStyle('text'));
    put(sheet, r, 1, group.subtotalWon, bodyStyle('int'));
    put(sheet, r, 2, group.costWon, bodyStyle('int'));
    put(sheet, r, 3, hasCost ? pctOf(group.costWon, group.subtotalWon) : null, bodyStyle('pct'));
    put(sheet, r, 4, group.costMissing, bodyStyle('int'));
    setRow(sheet, r, heightFor([{ text: name, px: SUMMARY_COLS[0] }], BODY_PT));
    r += 1;
  }
  if (groups.length > 0) {
    const last = r - 1;
    const sums = [1, 2, 4].map((c) => [c, sumOf(groups.map((g) => [null, g.subtotalWon, g.costWon, null, g.costMissing][c]))]);
    put(sheet, r, 0, '합계', bodyStyle('center', { bold: true }));
    for (const [c, value] of sums) putFormula(sheet, r, c, `SUM(${rangeRef(first, c, last, c)})`, value, bodyStyle('int', { bold: true }));
    const anyCost = groups.some((group) => listOf(group.rows).some((line) => line.costWon !== null));
    put(sheet, r, 3, anyCost ? pctOf(sums[1][1], sums[0][1]) : null, bodyStyle('pct', { bold: true }));
    setRow(sheet, r, BODY_PT);
    r += 1;
    put(sheet, r, 0, '그룹별 원가율은 그룹 금액(직접비) 대비입니다. 위의 원가율은 合計金額 대비입니다.', {
      size: 9, v: 'center', fmt: TEXT,
    });
    setRow(sheet, r, BODY_PT);
    r += 1;
  }
  finish(sheet, r - 1, { titleRows: [0, 0], freezeRows: 1 });
  return sheet;
}

// ---------------------------------------------------------------------------------------------------------------------
// the other sheets

// 17 columns: kept narrow (long texts wrap) so that the landscape page shows them at about two thirds of their size.
const BASIS_COLUMNS = Object.freeze([
  { head: '그룹', px: 110, kind: 'text' },
  { head: 'No', px: 40, kind: 'no' },
  { head: '품명', px: 170, kind: 'text' },
  { head: '사양', px: 130, kind: 'text' },
  { head: '수량', px: 60, kind: 'qty' },
  { head: '단위', px: 50, kind: 'center' },
  { head: '견적 단가', px: 95, kind: 'int' },
  { head: '견적 금액', px: 100, kind: 'int' },
  { head: '원가 단가', px: 95, kind: 'int' },
  { head: '원가 금액', px: 100, kind: 'int' },
  { head: '원가율(%)', px: 65, kind: 'pct' },
  { head: '판정', px: 72, kind: 'center' },
  { head: '근거 등급', px: 62, kind: 'center' },
  { head: '대조 자료 종류', px: 100, kind: 'text' },
  { head: '대조 자료 메모', px: 180, kind: 'text' },
  { head: '출처', px: 150, kind: 'text' },
  { head: '재확인', px: 50, kind: 'center' },
]);

const CHECK_COLUMNS = Object.freeze([
  { head: '구분', px: 60, kind: 'center' },
  { head: '묶음', px: 90, kind: 'text' },
  { head: '항목', px: 300, kind: 'text' },
  { head: '내용', px: 360, kind: 'text' },
  { head: '상태', px: 70, kind: 'center' },
  { head: '확인자·시각', px: 160, kind: 'text' },
  { head: '통과 사유', px: 240, kind: 'text' },
]);

const RISK_COLUMNS = Object.freeze([
  { head: '내용', px: 400, kind: 'text' },
  { head: '구분', px: 130, kind: 'center' },
  { head: '금액', px: 110, kind: 'int' },
]);

const ALTERNATIVE_COLUMNS = Object.freeze([
  { head: '대안', px: 140, kind: 'text' },
  { head: '합계', px: 120, kind: 'int' },
  { head: '이익', px: 120, kind: 'int' },
  { head: '이익률(%)', px: 80, kind: 'pct' },
]);

const OUTSIDE_COLUMNS = Object.freeze([
  { head: '그룹', px: 140, kind: 'text' },
  { head: '품명', px: 220, kind: 'text' },
  { head: '사양', px: 160, kind: 'text' },
  { head: '수량', px: 70, kind: 'qty' },
  { head: '단위', px: 50, kind: 'center' },
  { head: '견적 단가', px: 110, kind: 'int' },
  { head: '견적 금액', px: 110, kind: 'int' },
  { head: '근거 등급', px: 70, kind: 'center' },
  { head: '대조 자료 메모', px: 240, kind: 'text' },
]);

/** Every item and M/D row of the quote with its group and its line of the totals. */
function lineRows(quote, t) {
  const out = [];
  listOf(quote?.groups).forEach((group, gi) => {
    const groupLine = t.groups[gi];
    const groupName = `${groupLine?.no ?? gi + 1}. ${textOf(group?.name)}`.trim();
    listOf(group?.rows).forEach((row, ri) => {
      if (row?.kind !== 'item' && row?.kind !== 'md') return;
      out.push({ row, line: groupLine?.rows?.[ri] ?? {}, groupName });
    });
  });
  return out;
}

function titleOf(sheetName, quote) {
  const project = textOf(quote?.header?.project).trim();
  return project === '' ? `[내부] ${sheetName}` : `[내부] ${sheetName} — ${project}`;
}

function basisSheet(quote, t, settings) {
  const thresholds = settings?.thresholds ?? null;
  const lines = lineRows(quote, t).map(({ row, line, groupName }) => [
    groupName,
    line.no ?? null,
    textOf(row.name),
    rowSpecText(row),
    rowQtyMilli(row),
    rowUnit(row),
    whole(row.price),
    line.amountWon ?? null,
    unitCostOf(row.cost),
    line.costWon ?? null,
    line.costPct ?? null,
    line.costPct === null || line.costPct === undefined ? '' : LABELS.verdict[costVerdict(line.costPct, thresholds)],
    LABELS.basis[row.basis] ?? '',
    LABELS.refKind[row.ref?.kind] ?? '',
    textOf(row.ref?.memo),
    textOf(row.source?.label),
    row.recheck === true ? '필요' : '',
  ]);
  return tableSheet(INTERNAL_SHEETS[1], titleOf(INTERNAL_SHEETS[1], quote), BASIS_COLUMNS, lines, {
    empty: '품목이 없습니다', sumColumns: [7, 9], landscape: true,
  });
}

function checkSheet(quote, checks) {
  const acks = isRecord(quote?.acks) ? quote.acks : {};
  const manualChecks = isRecord(quote?.manualChecks) ? quote.manualChecks : {};
  const lines = listOf(checks).filter(isRecord).map((check) => {
    const level = check.level;
    let state = '열림';
    if (level === 'pass') state = '통과';
    else if (level === 'info') state = NO_VALUE;
    else if (check.acked === true) state = '확인함';
    let who = '';
    let reason = '';
    if (level === 'error' || level === 'warn') {
      if (check.resolve === 'manual') {
        who = recordText(manualChecks[textOf(check.id).replace(/^manual\./, '')]);
      } else if (typeof check.key === 'string' && Object.hasOwn(acks, check.key)) {
        who = recordText(acks[check.key]);
        reason = textOf(acks[check.key]?.reason);
      }
    }
    return [LEVEL_LABEL[level] ?? textOf(level), textOf(check.group), textOf(check.title), textOf(check.detail), state,
      who, reason];
  });
  return tableSheet(INTERNAL_SHEETS[2], titleOf(INTERNAL_SHEETS[2], quote), CHECK_COLUMNS, lines, {
    empty: '점검 결과가 없습니다', landscape: true,
  });
}

function riskSheet(quote) {
  const lines = listOf(quote?.risks).filter(isRecord).map((risk) => [
    textOf(risk.text), LABELS.riskKind[risk.kind] ?? textOf(risk.kind), whole(risk.amount),
  ]);
  return tableSheet(INTERNAL_SHEETS[3], titleOf(INTERNAL_SHEETS[3], quote), RISK_COLUMNS, lines, {
    empty: '등록된 리스크가 없습니다', sumColumns: [2],
  });
}

function alternativeSheet(quote, t) {
  const lines = alternatives(quote, t).map((alt) => [alt.label, alt.totalWon, alt.profitWon, alt.marginPct]);
  return tableSheet(INTERNAL_SHEETS[4], titleOf(INTERNAL_SHEETS[4], quote), ALTERNATIVE_COLUMNS, lines, {
    empty: '대안이 없습니다',
  });
}

/** Whether a row still needs an outside quotation: its basis is not confirmed and it has no outside reference. */
function needsOutsideQuote(row) {
  if (row.basis === 'confirmed') return false;
  const kind = row.ref?.kind;
  return kind === 'own' || kind === '' || kind === undefined || kind === null;
}

function outsideSheet(quote, t) {
  const lines = lineRows(quote, t).filter(({ row }) => needsOutsideQuote(row)).map(({ row, line, groupName }) => [
    groupName,
    textOf(row.name),
    rowSpecText(row),
    rowQtyMilli(row),
    rowUnit(row),
    whole(row.price),
    line.amountWon ?? null,
    LABELS.basis[row.basis] ?? '',
    textOf(row.ref?.memo),
  ]);
  return tableSheet(INTERNAL_SHEETS[5], titleOf(INTERNAL_SHEETS[5], quote), OUTSIDE_COLUMNS, lines, {
    empty: '해당 품목이 없습니다', landscape: true,
  });
}

/**
 * The in-house cost sheet of a quote (never for a customer).
 * Sheets: 총괄, 단가 근거표, 점검표, 리스크, 총액 대안, 외주 견적 필요 (INTERNAL_SHEETS).
 * @param {object} quote normalised quote
 * @param {object|null} totals computeTotals(quote) (worked out here when missing or not fitting the quote)
 * @param {object[]|null} checks runChecks(...) of the quote, in the order to list them
 * @param {object|null} settings normalised settings; null: thresholds shown as '-', company name ''
 * @param {{ now?: string|Date }} [options] now = the moment the sheet is made (default: the current time)
 * @returns {object} WorkbookSpec
 */
export function buildInternalWorkbook(quote, totals, checks, settings, { now } = {}) {
  const t = totalsFor(quote, totals);
  const moment = now ?? new Date();
  const project = textOf(quote?.header?.project).trim();
  const workbook = newWorkbook({
    title: project === '' ? INTERNAL_TITLE : `${INTERNAL_TITLE} ${project}`,
    company: textOf(settings?.company?.name),
    created: moment,
  });
  workbook.sheets.push(
    summarySheet(quote, t, settings, moment),
    basisSheet(quote, t, settings),
    checkSheet(quote, checks),
    riskSheet(quote),
    alternativeSheet(quote, t),
    outsideSheet(quote, t),
  );
  return workbook;
}
