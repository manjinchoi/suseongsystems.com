// The checks a quote goes through before it leaves the company (design §8): errors block finalizing unless the
// approver records a reason, warnings need an acknowledgement, two manual checks need a tick, and pass lines list
// what was found in order.
//
// A check is acknowledged under a key made of its id, what it points at and its text (title + detail): when the
// numbers in the text change, the key changes and the old acknowledgement no longer applies.
// runChecks is pure and never throws for a quote in the form normaliseQuote() returns.

import { formatInt, milliToText, isIsoDate } from './num.js';
import { matchKey } from './model.js';
import { computeTotals, costVerdict, resolveNotes } from './calc.js';
import { LABELS, HEADER_FIELDS } from './labels.js';
import { diffSnapshot, previousFinal } from './revision.js';

/**
 * @typedef {object} Check
 * @property {string} key  ackKey(id, targetKey, title + detail)
 * @property {string} id   'req.customer', 'row.price', 'cost.over', 'pass.vat', ...
 * @property {'error'|'warn'|'info'|'pass'} level
 * @property {string} group  필수 항목 | 수량·단가 | 합계 | 원가 | 근거 | 문구 | 유출 방지 | 출력 | 직접 확인 | 개정
 * @property {string} title
 * @property {string} detail  may hold '\n' between list lines; '' when the title says it all
 * @property {{tab: 'header'|'items'|'cost'|'checks'|'output', groupId?: string, rowId?: string, field?: string}|null}
 *   target  header fields: the header key, or 'notes'; items: name|spec|qty|unit|price|remark|people|days|text
 *   (group lines: name|spec|remark); cost: cost|basis
 * @property {'ack'|'reason'|'manual'|'fix'|null} resolve  null for info and pass lines
 * @property {boolean} acked
 */

const LEVEL_ORDER = { error: 0, warn: 1, info: 2, pass: 3 };
const LIST_MAX = 20;
const COVER_SCALE_MIN = 0.7;
const FORMULA_START = /^\s*[=+\-@]/;
const MD_PRICE_IN_NOTE = /(\d{1,3}(?:,\d{3})+|\d+)\s*원\s*\/\s*일/g;
const VAT_WORD = /부가가치세|부가세|vat/i;
const VAT_EXTRA = '별도';
const MANUAL = [
  ['drawingQty', '물량을 도면과 대조했습니까?'],
  ['printCheck', '인쇄 화면(PDF)에서 잘림·쪽 나눔을 확인했습니까?'],
];
const NO_SETTINGS = '작업 폴더 없이 열어 원가율 기준·내부 용어 점검은 빠졌습니다';
const ENCODER = new TextEncoder();

// ---------------------------------------------------------------------------------------------------------------------
// keys and text helpers

/** FNV-1a, 32 bits, over the UTF-8 bytes of the text: 8 hex digits. */
function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (const byte of ENCODER.encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * The key under which the acknowledgement of a check is stored in quote.acks.
 * @param {string} id  check id
 * @param {string} targetKey  row id, group id, field name or ''
 * @param {string} text  title + detail of the check
 * @returns {string}  '<id>:<8 hex digits>'
 */
export function ackKey(id, targetKey, text) {
  const part = (value) => (value === null || value === undefined ? '' : String(value));
  return `${part(id)}:${fnv1a(`${part(targetKey)}\u0001${part(text)}`)}`;
}

const listOf = (value) => (Array.isArray(value) ? value : []);
const textOf = (value) => (value === null || value === undefined ? '' : String(value));
const isLine = (row) => row?.kind === 'item' || row?.kind === 'md';

/** The subject particle that follows a word: '이' after a final consonant, '가' after a vowel, else '이(가)'. */
function particle(word) {
  const text = textOf(word);
  const code = text.charCodeAt(text.length - 1);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 === 0 ? '가' : '이';
  return '이(가)';
}

/** A word with its subject particle: '수신이', '참고가'. */
const subject = (word) => `${textOf(word)}${particle(word)}`;

/** A percentage as the totals give it (one decimal at most): 96 -> '96', 57.1 -> '57.1'. */
const pct = (value) => value.toFixed(1).replace(/\.0$/, '');

/** The first LIST_MAX entries, one per line, and '외 N건' for the rest. */
function listLines(entries, joiner = '\n') {
  const shown = entries.slice(0, LIST_MAX);
  if (entries.length > LIST_MAX) shown.push(`외 ${entries.length - LIST_MAX}건`);
  return shown.join(joiner);
}

function groupName(group) {
  const name = textOf(group?.name).trim();
  return name === '' ? '(이름 없음)' : name;
}

function rowName(row) {
  const name = textOf(row?.name).trim();
  return name === '' ? '(품명 없음)' : name;
}

// ---------------------------------------------------------------------------------------------------------------------
// the list being built

function collector(quote) {
  const acks = quote?.acks !== null && typeof quote?.acks === 'object' ? quote.acks : {};
  const manual = quote?.manualChecks !== null && typeof quote?.manualChecks === 'object' ? quote.manualChecks : {};
  const checks = [];
  const add = ({ id, level, group, title, detail = '', target = null, resolve = null, targetKey = '', manualName }) => {
    const key = ackKey(id, targetKey, `${title}${detail}`);
    let acked = false;
    if (resolve === 'ack') acked = Object.hasOwn(acks, key);
    if (resolve === 'reason') acked = Object.hasOwn(acks, key) && textOf(acks[key]?.reason).trim() !== '';
    if (resolve === 'manual') acked = manual[manualName] !== null && manual[manualName] !== undefined;
    checks.push({ key, id, level, group, title, detail, target, resolve, acked });
  };
  const pass = (id, group, title) => add({ id, level: 'pass', group, title });
  return { checks, add, pass };
}

/** Whether a check with this id (or one of these ids) was added. */
const has = (checks, ...ids) => checks.some((check) => ids.includes(check.id));

// ---------------------------------------------------------------------------------------------------------------------
// the sections, in document order

function headerChecks(quote, c) {
  const header = quote?.header ?? {};
  for (const field of HEADER_FIELDS) {
    const value = textOf(header[field]);
    const target = { tab: 'header', field };
    const base = { id: `req.${field}`, level: 'error', group: '필수 항목', target, resolve: 'reason', targetKey: field };
    if (value.trim() === '') c.add({ ...base, title: `${subject(LABELS.header[field])} 비어 있습니다` });
    else if (field === 'date' && !isIsoDate(value)) c.add({ ...base, title: '견적일이 올바른 날짜가 아닙니다', detail: value });
  }
  if (!has(c.checks, ...HEADER_FIELDS.map((field) => `req.${field}`))) {
    c.pass('pass.required', '필수 항목', `필수 항목 ${HEADER_FIELDS.length}/${HEADER_FIELDS.length}`);
  }
}

/** The figure checks of one item or M/D row. */
function rowChecks(c, { group, row, label, line, thresholds, settings }) {
  const target = (field) => ({ tab: 'items', groupId: group.id, rowId: row.id, field });
  const base = { group: '수량·단가', resolve: 'reason', targetKey: row.id };
  const md = row.kind === 'md';
  const qty = line.qtyMilli;
  const price = line.priceWon;

  if (qty === null || qty === 0) {
    const what = md ? '인원·일수' : '수량';
    const field = md ? (row.people === null || row.people === 0 ? 'people' : 'days') : 'qty';
    c.add({ ...base, id: 'row.qty', level: 'error', target: target(field),
      title: `${label} — ${subject(what)} ${qty === null ? '비어 있습니다' : '0입니다'}` });
  }
  if (price === null || price === 0) {
    c.add({ ...base, id: 'row.price', level: 'error', target: target('price'),
      title: `${label} — 단가가 ${price === null ? '비어 있습니다' : '0입니다'}` });
  }
  const negatives = [];
  if (md ? row.people < 0 || row.daysMilli < 0 : qty !== null && qty < 0) negatives.push('수량');
  if (price !== null && price < 0) negatives.push('단가');
  if (negatives.length > 0) {
    const shown = (value, format) => (value === null || value === undefined ? '없음' : format(value));
    const figures = md
      ? `인원 ${shown(row.people, String)} · 일수 ${shown(row.daysMilli, milliToText)} · 단가 ${shown(price, formatInt)}`
      : `수량 ${shown(qty, milliToText)} · 단가 ${shown(price, formatInt)}`;
    let field = 'qty';
    if (md) field = row.people < 0 ? 'people' : 'days';
    if (negatives[0] === '단가') field = 'price';
    c.add({ ...base, id: 'row.negative', level: 'error', target: target(field),
      title: `${label} — ${subject(negatives.join('·'))} 음수입니다`, detail: figures });
  }
  if (qty !== null && qty !== 0 && price !== null && price !== 0 && line.amountUnits === 0) {
    c.add({ ...base, id: 'row.zero', level: 'error', target: target('qty'), title: `${label} — 금액이 0입니다`,
      detail: `수량 ${milliToText(qty)} × 단가 ${formatInt(price)}원이 내역서에 0으로 나갑니다` });
  }
  if (line.detailUnit === 1000 && price !== null && price % 1000 !== 0) {
    c.add({ id: 'row.priceUnit', level: 'warn', group: '수량·단가', resolve: 'ack', targetKey: row.id,
      target: target('price'), title: `${label} — 단가가 천원 단위로 떨어지지 않습니다`,
      detail: `단가 ${formatInt(price)}원 → 내역서 ${milliToText(price)}천원` });
  }
  // A price in whole 천원 times a quantity with decimals can still miss whole 천원 (2.5 x 3,000원 = 7.5천원), and the
  // 천원 sheet rounds that amount. A price off whole 천원 is reported just above, an amount rounded to 0 by row.zero.
  const exactWon = line.detailUnit === 1000 && qty !== null && price !== null && price % 1000 === 0
    ? qty * (price / 1000) : null;
  if (exactWon !== null && exactWon % 1000 !== 0 && line.amountUnits !== 0) {
    const rounded = `${formatInt(line.amountUnits)}천원`;
    c.add({ id: 'row.amountRound', level: 'warn', group: '수량·단가', resolve: 'ack', targetKey: row.id,
      target: target(md ? 'days' : 'qty'),
      title: `${label} — 수량×단가가 천원 단위로 떨어지지 않아 금액을 반올림합니다 (${milliToText(exactWon)} → ${rounded})`,
      detail: `수량 ${milliToText(qty)} × 단가 ${formatInt(price)}원 = ${formatInt(exactWon)}원 → 내역서 ${rounded}` });
  }

  const verdict = costVerdict(line.costPct, thresholds);
  const costTarget = { tab: 'cost', groupId: group.id, rowId: row.id, field: 'cost' };
  if (verdict === 'over') {
    c.add({ id: 'cost.over', level: 'error', group: '원가', resolve: 'reason', targetKey: row.id, target: costTarget,
      title: `${label} — 원가율 ${pct(line.costPct)}%`,
      detail: `원가 ${formatInt(line.costWon)}원이 견적 금액 ${formatInt(line.amountWon)}원보다 큽니다` });
  }
  if (verdict === 'tight' && settings) {
    c.add({ id: 'cost.floor', level: 'warn', group: '원가', resolve: 'ack', targetKey: row.id, target: costTarget,
      title: `${label} — 원가율 ${pct(line.costPct)}%, 여유 없음`,
      detail: `하한 기준(${pct(thresholds.floor)}%) 이상입니다` });
  }
}

function itemChecks(quote, totals, settings, c) {
  const groups = listOf(quote?.groups);
  const thresholds = settings?.thresholds ?? null;
  if (groups.length === 0) {
    c.add({ id: 'quote.empty', level: 'error', group: '수량·단가', resolve: 'fix', target: { tab: 'items' },
      title: '내역이 비어 있습니다', detail: '그룹(갑지 한 줄)을 하나 이상 넣으세요' });
    return;
  }
  const byKey = new Map();
  groups.forEach((group, gi) => {
    const tg = totals.groups[gi];
    const rows = listOf(group?.rows);
    if (!rows.some(isLine)) {
      c.add({ id: 'group.empty', level: 'error', group: '수량·단가', resolve: 'reason', targetKey: group.id,
        target: { tab: 'items', groupId: group.id, field: 'name' },
        title: `${tg.no}. ${groupName(group)} — 품목이 없습니다`, detail: '품목을 넣거나 그룹을 지우세요' });
    }
    rows.forEach((row, ri) => {
      if (!isLine(row)) return;
      const line = { ...tg.rows[ri], detailUnit: totals.detailUnit };
      const label = `${tg.no}-${line.no} ${rowName(row)}`;
      rowChecks(c, { group, row, label, line, thresholds, settings });
      if (line.priceWon !== null && textOf(row.name).trim() !== '') {
        const key = matchKey(row.name, row.kind === 'item' ? row.spec : '', '');
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push({ group, row, label, price: line.priceWon });
      }
    });
  });
  for (const entries of byKey.values()) {
    if (new Set(entries.map((entry) => entry.price)).size < 2) continue;
    const [first] = entries;
    const spec = first.row.kind === 'item' ? textOf(first.row.spec).trim() : '';
    c.add({ id: 'row.dupPrice', level: 'warn', group: '수량·단가', resolve: 'ack', targetKey: first.row.id,
      target: { tab: 'items', groupId: first.group.id, rowId: first.row.id, field: 'price' },
      title: `${rowName(first.row)}${spec === '' ? '' : ` (${spec})`} — 같은 품명·사양인데 단가가 다릅니다`,
      detail: listLines(entries.map((entry) => `${entry.label}: ${formatInt(entry.price)}원`)) });
  }
  if (!has(c.checks, 'quote.empty', 'group.empty', 'row.qty', 'row.price', 'row.negative', 'row.zero')) {
    c.pass('pass.amounts', '수량·단가', '수량·단가 빈 칸 없음');
  }
}

/** Rows that carry an amount, with their labels: [{ group, row, line, label }]. */
function pricedRows(quote, totals) {
  const out = [];
  listOf(quote?.groups).forEach((group, gi) => {
    const tg = totals.groups[gi];
    listOf(group?.rows).forEach((row, ri) => {
      const line = tg.rows[ri];
      if (!isLine(row)) return;
      const pos = `${tg.no}-${line.no}`;
      out.push({ group, row, line, pos, label: `${pos} ${rowName(row)}` });
    });
  });
  return out;
}

function totalChecks(quote, totals, settings, ctx, c) {
  if (totals.overflow) {
    c.add({ id: 'calc.overflow', level: 'error', group: '합계', resolve: 'fix', target: { tab: 'items' },
      title: '금액이 너무 커서 정확히 계산할 수 없습니다', detail: '수량·단가·요율을 확인하세요' });
  }
  const mismatches = Number.isFinite(ctx.specMismatches) ? ctx.specMismatches : null;
  if (mismatches !== null && mismatches > 0) {
    c.add({ id: 'match.sheets', level: 'error', group: '합계', resolve: 'fix', target: { tab: 'output' },
      title: '엑셀 수식과 화면 금액이 다릅니다', detail: `다른 곳 ${formatInt(mismatches)}곳` });
  }
  if (mismatches === 0) {
    const n = totals.groups.length;
    if (n > 0) c.pass('pass.coverLines', '합계', `갑지 줄 = 내역서 소계 ${n}/${n}`);
    c.pass('pass.screenTotal', '합계', '화면 합계 = 엑셀 합계');
  }
  const sums = `소계 ${formatInt(totals.sumWon)}원 → 合計 ${formatInt(totals.totalWon)}원`;
  if (totals.roundedUp) {
    c.add({ id: 'total.roundedUp', level: 'warn', group: '합계', resolve: 'ack',
      title: `반올림으로 합계가 ${formatInt(totals.adjustWon)}원 올라갑니다`, detail: sums });
  }
  const adjust = quote?.pricing?.adjust;
  if (adjust?.mode === 'manual' && totals.totalWon > totals.sumWon) {
    c.add({ id: 'total.manualAbove', level: 'warn', group: '합계', resolve: 'ack',
      title: `직접 입력한 합계가 소계보다 ${formatInt(totals.adjustWon)}원 큽니다`, detail: sums });
  }
  // Without an amount the total falls back to the sum (calc.js), which nobody chose: it has to be typed or the mode
  // changed. A copy made with copyQuoteAsNew is in this state when the original had its total typed by hand.
  if (adjust?.mode === 'manual' && !Number.isSafeInteger(adjust.manualTotal)) {
    c.add({ id: 'total.manualEmpty', level: 'error', group: '합계', resolve: 'fix',
      title: '合計金額을 직접 입력하도록 되어 있는데 금액이 비어 있습니다',
      detail: `지금은 소계 ${formatInt(totals.sumWon)}원이 그대로 合計金額으로 나갑니다. 금액을 넣거나 조정 방식을 바꾸세요` });
  }

  const thresholds = settings?.thresholds ?? null;
  const { cost } = totals;
  if (costVerdict(cost.costPct, thresholds) === 'over') {
    c.add({ id: 'cost.over', level: 'error', group: '원가', resolve: 'reason', target: { tab: 'cost' },
      title: `전체 원가율 ${pct(cost.costPct)}%`,
      detail: `총원가(입력분) ${formatInt(cost.enteredWon)}원이 合計金額 ${formatInt(totals.totalWon)}원보다 큽니다` });
  }

  const rows = pricedRows(quote, totals);
  const missing = rows.filter(({ line }) => line.amountUnits !== null && line.costWon === null);
  if (missing.length > 0) {
    const first = missing[0];
    c.add({ id: 'cost.missing', level: 'warn', group: '원가', resolve: 'ack',
      target: { tab: 'cost', groupId: first.group.id, rowId: first.row.id, field: 'cost' },
      title: `원가 미입력 ${missing.length}건`, detail: listLines(missing.map(({ label }) => label)) });
  }
  const recheck = rows.filter(({ row }) => row.recheck === true);
  if (recheck.length > 0) {
    const first = recheck[0];
    const entry = ({ row, label }) => {
      const source = textOf(row.source?.label).trim();
      return source === '' ? label : `${label}(${source})`;
    };
    c.add({ id: 'basis.recheck', level: 'warn', group: '근거', resolve: 'ack',
      target: { tab: 'items', groupId: first.group.id, rowId: first.row.id, field: 'price' },
      title: `옮겨 온 단가 ${recheck.length}건을 아직 재확인하지 않았습니다`, detail: listLines(recheck.map(entry), ', ') });
  }
  const soft = totals.basis.softPct;
  if (soft !== null && soft > 0) {
    const list = rows.filter(({ row, line }) => line.amountWon !== null && row.basis !== 'confirmed');
    const first = list[0];
    c.add({ id: 'basis.soft', level: 'warn', group: '근거', resolve: 'ack',
      target: first ? { tab: 'cost', groupId: first.group.id, rowId: first.row.id, field: 'basis' } : { tab: 'cost' },
      title: `근거가 추정·가정인 품목이 직접비의 ${pct(soft)}%입니다`,
      detail: `계약 전에 근거를 확인할 품목: ${listLines(list.map(({ pos }) => pos), ', ')}` });
  }

  const previous = previousFinal(quote);
  if (quote?.meta?.rev >= 1 && previous?.snapshot) {
    const diff = diffSnapshot(previous.snapshot, quote);
    const n = diff.changes.length;
    const total = diff.deltaWon === 0 ? '합계 변동 없음'
      : `합계 ${diff.deltaWon > 0 ? '+' : ''}${formatInt(diff.deltaWon)}원`;
    const line = (change) => {
      if (change.before === '') return `${change.label}: 추가 (${change.after})`;
      if (change.after === '') return `${change.label}: 삭제 (${change.before})`;
      return `${change.label}: ${change.before} → ${change.after}`;
    };
    c.add({ id: 'rev.diff', level: 'info', group: '개정',
      title: n === 0 ? `직전 제출본(R${previous.rev}) 대비 변경 없음`
        : `직전 제출본(R${previous.rev}) 대비 ${n}곳 변경, ${total}`,
      detail: listLines(diff.changes.map(line)) });
  }
}

/** Every text that goes to the customer: [{ text, place, target }]. */
function customerTexts(quote, totals) {
  const texts = [];
  const header = quote?.header ?? {};
  for (const field of HEADER_FIELDS) {
    texts.push({ text: textOf(header[field]), place: `기본정보 ${LABELS.header[field]}`, target: { tab: 'header', field } });
  }
  const groupFields = [['name', '이름'], ['spec', '규격'], ['remark', '비고']];
  listOf(quote?.groups).forEach((group, gi) => {
    const tg = totals.groups[gi];
    for (const [field, word] of groupFields) {
      texts.push({ text: textOf(group?.[field]), place: `${tg.no}번 그룹 ${word}`,
        target: { tab: 'items', groupId: group.id, field } });
    }
    let noteNo = 0;
    listOf(group?.rows).forEach((row, ri) => {
      const target = (field) => ({ tab: 'items', groupId: group.id, rowId: row.id, field });
      if (row?.kind === 'note') {
        noteNo += 1;
        texts.push({ text: textOf(row.text), place: `${tg.no}번 그룹 ${noteNo}번째 설명 행`, target: target('text') });
        return;
      }
      const pos = `${tg.no}-${tg.rows[ri].no}`;
      const fields = row?.kind === 'item' ? [['name', '품명'], ['spec', '사양'], ['remark', '비고']]
        : [['name', '품명'], ['remark', '비고']];
      for (const [field, word] of fields) {
        texts.push({ text: textOf(row[field]), place: `${pos} ${word}`, target: target(field) });
      }
    });
  });
  listOf(quote?.notes).forEach((line, i) => {
    texts.push({ text: textOf(line), place: `特記事項 ${i + 1}번째 줄`, target: { tab: 'header', field: 'notes' } });
  });
  const adjust = quote?.pricing?.adjust;
  if (adjust?.mode === 'manual' && totals.adjustWon !== 0) {
    texts.push({ text: textOf(adjust.label), place: '조정 줄 이름', target: null });
  }
  return texts.filter((entry) => entry.text !== '');
}

function textChecks(quote, totals, settings, c) {
  const texts = customerTexts(quote, totals);

  if (settings) {
    const partners = new Set(listOf(settings.partnerNames).map((name) => textOf(name).trim())
      .filter((name) => name !== ''));
    const terms = [...new Set([...listOf(settings.internalTerms), ...partners].map((term) => textOf(term).trim()))]
      .filter((term) => term !== '');
    const lowered = texts.map((entry) => entry.text.normalize('NFC').toLowerCase());
    for (const term of terms) {
      const needle = term.normalize('NFC').toLowerCase();
      const places = texts.filter((entry, i) => lowered[i].includes(needle));
      if (places.length === 0) continue;
      const kind = partners.has(term) ? '협력사명' : '내부 용어';
      c.add({ id: 'leak.term', level: 'error', group: '유출 방지', resolve: 'reason', target: places[0].target,
        title: `고객에게 나가는 글에 ${kind} "${term}"${particle(term)} 있습니다`,
        detail: listLines(places.map((entry) => entry.place)) });
    }
    if (partners.size === 0) {
      c.add({ id: 'leak.noPartners', level: 'warn', group: '유출 방지', resolve: 'ack',
        title: '협력사명 목록이 비어 있습니다', detail: '유출 점검이 일부만 동작합니다. 설정에서 협력사명을 넣으세요' });
    }
    if (!has(c.checks, 'leak.term')) c.pass('pass.terms', '유출 방지', '내부 용어 0건');
  }

  const formulaLike = texts.filter((entry) => FORMULA_START.test(entry.text));
  if (formulaLike.length > 0) {
    const short = (text) => (text.length > 20 ? `${text.slice(0, 20)}…` : text);
    c.add({ id: 'excel.formulaText', level: 'warn', group: '문구', resolve: 'ack', target: formulaLike[0].target,
      title: `엑셀이 수식으로 읽을 수 있는 글자 ${formulaLike.length}곳`,
      detail: `글자로 저장합니다. 의도한 글인지 확인하세요\n${
        listLines(formulaLike.map((entry) => `${entry.place}: ${short(entry.text.trim())}`))}` });
  } else {
    c.pass('pass.formulaText', '문구', '수식으로 읽힐 글자 0건');
  }

  const notes = listOf(quote?.notes).map(textOf);
  const notesTarget = { tab: 'header', field: 'notes' };
  const prices = totals.mdPrices;
  notes.forEach((line, i) => {
    const written = new Set([...line.matchAll(MD_PRICE_IN_NOTE)].map((match) => Number(match[1].replaceAll(',', ''))));
    for (const won of written) {
      if (prices.includes(won)) continue;
      c.add({ id: 'notes.mdPrice', level: 'warn', group: '문구', resolve: 'ack', target: notesTarget, targetKey: 'notes',
        title: `特記事項 ${i + 1}번째 줄의 M/D 단가 ${formatInt(won)}원/일이 내역과 다릅니다`,
        detail: prices.length === 0 ? '내역에 M/D 품목이 없습니다'
          : `내역의 M/D 단가: ${prices.map(formatInt).join(', ')}원` });
    }
  });
  const { placeholder } = resolveNotes(quote, totals);
  if (placeholder === 'multi') {
    c.add({ id: 'notes.mdMulti', level: 'warn', group: '문구', resolve: 'ack', target: notesTarget, targetKey: 'notes',
      title: 'M/D 단가가 여럿이라 特記事項의 {M/D단가}를 채우지 못했습니다',
      detail: `내역의 M/D 단가: ${prices.map(formatInt).join(', ')}원. 特記事項에 직접 적으세요` });
  }
  if (placeholder === 'no-md') {
    c.add({ id: 'notes.mdNone', level: 'warn', group: '문구', resolve: 'ack', target: notesTarget, targetKey: 'notes',
      title: '내역에 M/D 품목이 없어 特記事項의 {M/D단가}를 채우지 못했습니다', detail: '그 줄을 지우거나 단가를 직접 적으세요' });
  }
  if (notes.some((line) => VAT_WORD.test(line) && line.includes(VAT_EXTRA))) {
    c.pass('pass.vat', '문구', '"부가가치세 별도" 문구 있음');
  } else {
    c.add({ id: 'notes.vat', level: 'warn', group: '문구', resolve: 'ack', target: notesTarget, targetKey: 'notes',
      title: '特記事項에 "부가가치세 별도" 문구가 없습니다' });
  }
}

function outputChecks(quote, ctx, c) {
  const status = quote?.meta?.status;
  const target = { tab: 'output' };
  // Only the approver's PC makes the official documents of a final quote (ui/roles.js); anywhere else they are
  // drafts without a seal, so a missing seal matters there alone. A draft never takes the seal.
  if (status === 'final' && ctx.approverHere === true && !ctx.hasSeal) {
    c.add({ id: 'output.sealMissing', level: 'warn', group: '출력', resolve: 'ack', target,
      title: '확정본인데 이 PC에 직인이 없습니다', detail: '설정에서 직인을 등록하세요' });
  }
  const scale = Number.isFinite(ctx.coverScale) ? ctx.coverScale : null;
  if (scale !== null && scale < COVER_SCALE_MIN) {
    const percent = Math.floor(Math.round(scale * 10000) / 100);
    c.add({ id: 'output.coverScale', level: 'warn', group: '출력', resolve: 'ack', target,
      title: `갑지가 ${percent}%로 축소 인쇄됩니다. 글자가 작아집니다.` });
  } else if (scale !== null) {
    c.pass('pass.coverPage', '출력', '갑지 1쪽');
  }
}

function manualChecks(c) {
  for (const [name, title] of MANUAL) {
    c.add({ id: `manual.${name}`, level: 'warn', group: '직접 확인', resolve: 'manual', targetKey: name, manualName: name,
      title });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// entry points

/**
 * Runs every check of a quote. Pure; never throws for a normalised quote.
 * @param {object} quote  normalised quote
 * @param {object|null} totals  computeTotals(quote) (computed here when it is missing or does not fit the quote)
 * @param {object|null} settings  normalised settings; null = opened without the work folder: the cost floor and
 *   the internal-term checks are skipped and one info line says so (cost.over still uses 100 %)
 * @param {{specMismatches?: number|null, coverScale?: number|null, hasSeal?: boolean, approverHere?: boolean}} [ctx]
 *   hasSeal: this PC keeps a seal; approverHere: this PC makes the official documents of a final quote (the approver,
 *   with the work folder connected; ui/roles.js)
 * @returns {Check[]}  errors, then warnings, then info, then pass lines; each level in document order
 *   (header → groups and rows → totals → texts and notes → output → manual checks)
 */
export function runChecks(quote, totals, settings, ctx) {
  const context = { specMismatches: null, coverScale: null, hasSeal: false, approverHere: false, ...(ctx ?? {}) };
  const fits = totals && Array.isArray(totals.groups) && totals.groups.length === listOf(quote?.groups).length
    && totals.groups.every((group, gi) => group.rows.length === listOf(quote.groups[gi]?.rows).length);
  const t = fits ? totals : computeTotals(quote);
  const c = collector(quote);
  if (!settings) c.add({ id: 'info.noSettings', level: 'info', group: '원가', title: NO_SETTINGS });
  headerChecks(quote, c);
  itemChecks(quote, t, settings, c);
  totalChecks(quote, t, settings, context, c);
  textChecks(quote, t, settings, c);
  outputChecks(quote, context, c);
  manualChecks(c);
  return c.checks
    .map((check, index) => ({ check, index }))
    .sort((a, b) => LEVEL_ORDER[a.check.level] - LEVEL_ORDER[b.check.level] || a.index - b.index)
    .map(({ check }) => check);
}

/**
 * Whether a quote with these checks may be finalized: no error or warning left open.
 * @param {Check[]} checks
 * @returns {{ok: boolean, blockers: Check[]}}  blockers = errors and warnings that are not acknowledged
 */
export function canFinalize(checks) {
  const blockers = listOf(checks).filter((check) => (check?.level === 'error' || check?.level === 'warn') && !check.acked);
  return { ok: blockers.length === 0, blockers };
}
