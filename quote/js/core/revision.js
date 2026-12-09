// Finalizing a quote and revising it: the record a finalized quote keeps, the next revision, what changed since the
// previous submission, and the lines the cover sheet prints under 改訂履歷.
//
// A revision record is { rev, finalizedAt, finalizedBy, reason, total, snapshot }. The snapshot is a deep copy of
// what was submitted (header, pricing, groups, notes), so later edits never reach it. Every function here is pure:
// a new quote is returned and the argument is not changed.

import { formatInt, milliToText, todayLocalISO } from './num.js';
import { computeTotals } from './calc.js';
import { LABELS, HEADER_FIELDS } from './labels.js';

const EDITABLE = ['draft', 'review'];
const MANUAL_CHECKS = ['drawingQty', 'printCheck'];
const MAX_DEPTH = 64;
const NO_REASON = '사유 미기재';
const ARROW = '›';

/**
 * @typedef {object} Change
 * @property {'row-added'|'row-removed'|'row-changed'|'group-added'|'group-removed'|'group-renamed'|'group-changed'|
 *   'header'|'notes'|'pricing'} kind  'group-changed' = the printed 規格 or 備考 of a group changed
 * @property {string} label   '<group name> › <row name>' for rows, the group name for groups, the field name otherwise
 * @property {string} before  short Korean text ('' when the thing did not exist)
 * @property {string} after   short Korean text ('' when the thing no longer exists)
 * @property {number} deltaWon  change of the direct cost in won (rows and groups); 0 for texts, rates and rules
 */

const listOf = (value) => (Array.isArray(value) ? value : []);
const textOf = (value) => (value === null || value === undefined ? '' : String(value));

/** Deep copy of JSON-like data; a key named "__proto__" is dropped. */
function copyData(value, depth = 0) {
  if (value === null || typeof value !== 'object') return value;
  if (depth > MAX_DEPTH) throw new RangeError('revision: the value is nested too deeply (or refers to itself)');
  if (Array.isArray(value)) return value.map((entry) => copyData(entry, depth + 1));
  const out = {};
  for (const key of Object.keys(value)) {
    if (key !== '__proto__') out[key] = copyData(value[key], depth + 1);
  }
  return out;
}

/** A won amount with its sign: '+1,200,000원', '-500,000원'. */
function signedWon(won) {
  return won > 0 ? `+${formatInt(won)}원` : `${formatInt(won)}원`;
}

// ---------------------------------------------------------------------------------------------------------------------
// finalize, revise

/**
 * Finalizes a draft or a quote under review: records what is submitted and marks the quote final.
 * @param {object} quote  normalised quote with status 'draft' or 'review'
 * @param {object|null} totals  computeTotals(quote); computed here when it is missing
 * @param {{by?: string, at?: string, reason?: string}} [args]  at = ISO time (default: now)
 * @returns {object} a new quote: status 'final', the revision record appended
 * @throws {Error} 'not-editable' when the status is not draft or review
 */
export function finalize(quote, totals, { by = '', at, reason = '' } = {}) {
  if (!EDITABLE.includes(quote?.meta?.status)) throw new Error('not-editable');
  const total = Number.isSafeInteger(totals?.totalWon) ? totals.totalWon : computeTotals(quote).totalWon;
  const record = {
    rev: quote.meta.rev,
    finalizedAt: typeof at === 'string' && at !== '' ? at : new Date().toISOString(),
    finalizedBy: textOf(by),
    reason: textOf(reason),
    total,
    snapshot: {
      header: copyData(quote.header),
      pricing: copyData(quote.pricing),
      groups: copyData(listOf(quote.groups)),
      notes: copyData(listOf(quote.notes)),
    },
  };
  return {
    ...quote,
    meta: { ...quote.meta, status: 'final' },
    revisions: [...listOf(quote.revisions), record],
  };
}

/**
 * Starts the next revision of a final quote: a draft with the next revision number, the same content, no
 * acknowledgements and the manual checks unticked. by/at are accepted for the callers' sake; nothing stores them.
 * @param {object} quote  normalised quote with status 'final'
 * @param {{by?: string, at?: string}} [args]
 * @returns {object} a new quote
 * @throws {Error} 'not-final' when the quote is not final
 */
export function startRevision(quote, { by, at } = {}) { // eslint-disable-line no-unused-vars
  if (quote?.meta?.status !== 'final') throw new Error('not-final');
  const names = [...new Set([...MANUAL_CHECKS, ...Object.keys(quote.manualChecks ?? {})])]
    .filter((name) => name !== '__proto__');
  return {
    ...quote,
    meta: { ...quote.meta, status: 'draft', rev: quote.meta.rev + 1 },
    acks: {},
    manualChecks: Object.fromEntries(names.map((name) => [name, null])),
  };
}

/**
 * The last revision record of the quote.
 * @param {object} quote
 * @returns {object|null}
 */
export function lastFinal(quote) {
  const list = listOf(quote?.revisions);
  return list.length > 0 ? list[list.length - 1] : null;
}

/**
 * The submission before the current revision: the last record whose rev is below meta.rev. While R1 is being
 * written this is R0 (= lastFinal); once R1 is final it is still R0, whereas lastFinal is then R1 itself.
 * @param {object} quote
 * @returns {object|null}
 */
export function previousFinal(quote) {
  const rev = quote?.meta?.rev;
  const list = listOf(quote?.revisions).filter((record) => Number.isInteger(record?.rev) && record.rev < rev);
  return list.length > 0 ? list[list.length - 1] : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// what changed

const shown = (text) => (textOf(text).trim() === '' ? '(없음)' : textOf(text));
const qtyText = (milli) => (Number.isFinite(milli) ? milliToText(milli) : '없음');
const wonText = (won) => (Number.isFinite(won) ? formatInt(won) : '없음');
const rateText = (rate) => (Number.isFinite(rate) ? `${rate}%` : '(없음)');

function groupName(group) {
  const name = textOf(group?.name).trim();
  return name === '' ? '(이름 없음)' : name;
}

function rowName(row) {
  if (row?.kind === 'note') return '설명 행';
  const name = textOf(row?.name).trim();
  return name === '' ? '(품명 없음)' : name;
}

const rowLabel = (group, row) => `${groupName(group)} ${ARROW} ${rowName(row)}`;

/** The compared fields of a row: [field label, text]. Only what the customer sees. */
function rowFields(row) {
  if (row?.kind === 'note') return [['설명', shown(row.text)]];
  if (row?.kind === 'md') {
    return [
      ['품명', shown(row.name)],
      ['인원', Number.isFinite(row.people) ? String(row.people) : '없음'],
      ['일수', qtyText(row.daysMilli)],
      ['단가', wonText(row.price)],
      ['비고', shown(row.remark)],
    ];
  }
  return [
    ['품명', shown(row?.name)],
    ['사양', shown(row?.spec)],
    ['수량', qtyText(row?.qtyMilli)],
    ['단위', shown(row?.unit)],
    ['단가', wonText(row?.price)],
    ['비고', shown(row?.remark)],
  ];
}

/** One line describing a whole row: '수량 3 SET · 단가 1,150,000', '2인 5일 · 단가 300,000', or the note text. */
function rowSummary(row) {
  if (row?.kind === 'note') return shown(row.text);
  const price = `단가 ${wonText(row?.price)}`;
  if (row?.kind === 'md') {
    const people = Number.isFinite(row.people) ? `${row.people}인` : '인원 없음';
    const days = Number.isFinite(row.daysMilli) ? `${milliToText(row.daysMilli)}일` : '일수 없음';
    return `${people} ${days} · ${price}`;
  }
  const unit = textOf(row?.unit).trim();
  return `수량 ${qtyText(row?.qtyMilli)}${unit === '' ? '' : ` ${unit}`} · ${price}`;
}

function adjustText(adjust) {
  if (adjust?.mode === 'manual') {
    return Number.isFinite(adjust.manualTotal) ? `직접 입력 ${formatInt(adjust.manualTotal)}원` : '직접 입력 (금액 없음)';
  }
  if (adjust?.mode === 'none') return LABELS.adjustMode.none;
  const unit = LABELS.adjustUnit[adjust?.unit] ?? '';
  const mode = LABELS.adjustMode[adjust?.mode] ?? '';
  return `${unit} ${mode}`.trim() || '(없음)';
}

/** Every group and row of a list of groups with its position, and the amounts computeTotals gives them. */
function indexOf(groups, totals) {
  const groupsById = new Map();
  const rowsById = new Map();
  listOf(groups).forEach((group, gi) => {
    const lines = totals.groups[gi]?.rows ?? [];
    groupsById.set(group?.id, { group, gi, subtotalWon: totals.groups[gi]?.subtotalWon ?? 0 });
    listOf(group?.rows).forEach((row, ri) => {
      rowsById.set(row?.id, { row, group, gi, amountWon: lines[ri]?.amountWon ?? null });
    });
  });
  return { groupsById, rowsById };
}

function headerChanges(before, after) {
  const changes = [];
  for (const field of HEADER_FIELDS) {
    const old = textOf(before?.[field]);
    const now = textOf(after?.[field]);
    if (old !== now) {
      changes.push({ kind: 'header', label: LABELS.header[field], before: shown(old), after: shown(now), deltaWon: 0 });
    }
  }
  return changes;
}

function pricingChanges(before, after) {
  const changes = [];
  const add = (label, old, now) => {
    if (old !== now) changes.push({ kind: 'pricing', label, before: old, after: now, deltaWon: 0 });
  };
  add('안전관리비 요율', rateText(before?.safetyRate), rateText(after?.safetyRate));
  add('관리비 요율', rateText(before?.mgmtRate), rateText(after?.mgmtRate));
  add('기업이윤 요율', rateText(before?.profitRate), rateText(after?.profitRate));
  add('합계 조정', adjustText(before?.adjust), adjustText(after?.adjust));
  if (before?.adjust?.mode === 'manual' || after?.adjust?.mode === 'manual') {
    add('조정 줄 이름', shown(before?.adjust?.label), shown(after?.adjust?.label));
  }
  const unitText = (unit) => (unit === 1 ? '원' : '천원');
  add('내역서 단위', unitText(before?.detailUnit), unitText(after?.detailUnit));
  const tailText = (on) => (on === true ? '있음' : '없음');
  add('내역서 관리비·기업이윤 줄', tailText(before?.tailRows), tailText(after?.tailRows));
  return changes;
}

function noteChanges(before, after) {
  const changes = [];
  const old = listOf(before);
  const now = listOf(after);
  for (let i = 0; i < Math.max(old.length, now.length); i += 1) {
    const a = i < old.length ? textOf(old[i]) : null;
    const b = i < now.length ? textOf(now[i]) : null;
    if (a !== b) {
      changes.push({
        kind: 'notes', label: `特記事項 ${i + 1}번째 줄`, before: a === null ? '' : shown(a), after: b === null ? '' : shown(b),
        deltaWon: 0,
      });
    }
  }
  return changes;
}

/** row-changed entry when a row kept its id but changed what the customer sees (or moved to another group). */
function rowChange(prev, cur) {
  const before = [];
  const after = [];
  if (prev.group?.id !== cur.group?.id) {
    before.push(`그룹 ${groupName(prev.group)}`);
    after.push(`그룹 ${groupName(cur.group)}`);
  }
  if (prev.row?.kind !== cur.row?.kind) {
    before.push(rowSummary(prev.row));
    after.push(rowSummary(cur.row));
  } else {
    const oldFields = rowFields(prev.row);
    const newFields = rowFields(cur.row);
    oldFields.forEach(([label, text], i) => {
      if (text !== newFields[i][1]) {
        before.push(`${label} ${text}`);
        after.push(`${label} ${newFields[i][1]}`);
      }
    });
  }
  // A row whose own fields are unchanged is not listed, even when its amount moved through a pricing change
  // (the detail unit): that change is listed itself.
  if (before.length === 0) return null;
  return {
    kind: 'row-changed', label: rowLabel(cur.group, cur.row), before: before.join(', '), after: after.join(', '),
    deltaWon: (cur.amountWon ?? 0) - (prev.amountWon ?? 0),
  };
}

/**
 * What changed between a submitted snapshot and the quote as it is now. Rows and groups are matched by id. Rows of
 * a group that was added or removed as a whole are not listed one by one (the group entry carries their amounts);
 * a row that moved to another group is a row-changed entry.
 * @param {{header: object, pricing: object, groups: object[], notes: string[]}} prevSnapshot
 * @param {object} quote  the quote now (only header, pricing, groups and notes are read)
 * @returns {{changes: Change[], totalBefore: number, totalAfter: number, deltaWon: number}}  totals = totalWon of
 *   computeTotals on each side
 */
export function diffSnapshot(prevSnapshot, quote) {
  if (prevSnapshot === null || typeof prevSnapshot !== 'object') {
    throw new TypeError('diffSnapshot: a snapshot is required');
  }
  const beforeTotals = computeTotals(prevSnapshot);
  const afterTotals = computeTotals(quote);
  const prev = indexOf(prevSnapshot.groups, beforeTotals);
  const cur = indexOf(quote?.groups, afterTotals);

  const changes = [
    ...headerChanges(prevSnapshot.header, quote?.header),
    ...pricingChanges(prevSnapshot.pricing, quote?.pricing),
  ];

  listOf(quote?.groups).forEach((group) => {
    const old = prev.groupsById.get(group?.id);
    const rows = listOf(group?.rows);
    if (!old) {
      const addedWon = rows.reduce((sum, row) => (
        prev.rowsById.has(row?.id) ? sum : sum + (cur.rowsById.get(row?.id)?.amountWon ?? 0)), 0);
      const lines = rows.filter((row) => row?.kind !== 'note').length;
      changes.push({
        kind: 'group-added', label: groupName(group), before: '',
        after: `품목 ${lines}건 · ${formatInt(cur.groupsById.get(group?.id)?.subtotalWon ?? 0)}원`, deltaWon: addedWon,
      });
    } else {
      if (textOf(old.group.name) !== textOf(group?.name)) {
        changes.push({
          kind: 'group-renamed', label: groupName(group), before: shown(old.group.name), after: shown(group?.name),
          deltaWon: 0,
        });
      }
      const before = [];
      const after = [];
      if (textOf(old.group.spec) !== textOf(group?.spec)) {
        before.push(`규격 ${shown(old.group.spec)}`);
        after.push(`규격 ${shown(group?.spec)}`);
      }
      if (textOf(old.group.remark) !== textOf(group?.remark)) {
        before.push(`비고 ${shown(old.group.remark)}`);
        after.push(`비고 ${shown(group?.remark)}`);
      }
      if (before.length > 0) {
        changes.push({
          kind: 'group-changed', label: groupName(group), before: before.join(', '), after: after.join(', '), deltaWon: 0,
        });
      }
    }
    rows.forEach((row) => {
      const was = prev.rowsById.get(row?.id);
      const now = cur.rowsById.get(row?.id);
      if (was) {
        const change = rowChange(was, now);
        if (change) changes.push(change);
      } else if (old) {
        changes.push({
          kind: 'row-added', label: rowLabel(group, row), before: '', after: rowSummary(row), deltaWon: now.amountWon ?? 0,
        });
      }
    });
    if (old) {
      listOf(old.group.rows).forEach((row) => {
        if (!cur.rowsById.has(row?.id)) {
          changes.push({
            kind: 'row-removed', label: rowLabel(old.group, row), before: rowSummary(row), after: '',
            deltaWon: -(prev.rowsById.get(row?.id)?.amountWon ?? 0),
          });
        }
      });
    }
  });

  listOf(prevSnapshot.groups).forEach((group) => {
    if (cur.groupsById.has(group?.id)) return;
    const removedWon = listOf(group?.rows).reduce((sum, row) => (
      cur.rowsById.has(row?.id) ? sum : sum + (prev.rowsById.get(row?.id)?.amountWon ?? 0)), 0);
    const lines = listOf(group?.rows).filter((row) => row?.kind !== 'note').length;
    changes.push({
      kind: 'group-removed', label: groupName(group),
      before: `품목 ${lines}건 · ${formatInt(prev.groupsById.get(group?.id)?.subtotalWon ?? 0)}원`, after: '',
      deltaWon: -removedWon,
    });
  });

  changes.push(...noteChanges(prevSnapshot.notes, quote?.notes));
  return {
    changes,
    totalBefore: beforeTotals.totalWon,
    totalAfter: afterTotals.totalWon,
    deltaWon: afterTotals.totalWon - beforeTotals.totalWon,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// cover lines

/** The calendar date of a finalize time on this computer's clock: '2026-12-10'. */
function localDate(at) {
  const text = textOf(at);
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(text)) {
    const date = new Date(text);
    if (!Number.isNaN(date.getTime())) return todayLocalISO(date);
  }
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : '';
}

/**
 * The 改訂履歷 lines of the cover sheet: one per finalized revision R1 and later, in order.
 * 'R1 · 2026-12-10 · <reason> · 증감 +1,200,000원' — the change is against the total of the record before it;
 * '증감 없음' when equal, '증감 미상' when a total is missing; a missing reason reads '사유 미기재'.
 * @param {object} quote
 * @returns {string[]}
 */
export function revisionLines(quote) {
  const records = listOf(quote?.revisions);
  const lines = [];
  records.forEach((record, i) => {
    if (!Number.isInteger(record?.rev) || record.rev < 1) return;
    const previous = i > 0 ? records[i - 1] : null;
    let change = '증감 미상';
    if (Number.isSafeInteger(record.total) && Number.isSafeInteger(previous?.total)) {
      const delta = record.total - previous.total;
      change = delta === 0 ? '증감 없음' : `증감 ${signedWon(delta)}`;
    }
    const reason = textOf(record.reason).trim() === '' ? NO_REASON : textOf(record.reason).trim();
    const date = localDate(record.finalizedAt);
    lines.push([`R${record.rev}`, date, reason, change].filter((part) => part !== '').join(' · '));
  });
  return lines;
}
