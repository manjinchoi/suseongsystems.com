// The tab "내역": the items grid of the open quote. Each group is one line of the cover (name, 規格, subtotal, 비고);
// under it come the item rows, the M/D rows (people x days) and the note rows of the detail sheet.
//
// It is typed like a spreadsheet: a cell commits on Enter or when it is left; Tab, Enter and the arrow keys move
// between cells; Enter on the last row of a group starts a new row; ranges copied from Excel can be pasted;
// Alt+Up/Down, Ctrl+D and Ctrl+Delete move, copy and remove rows. Prices and amounts are shown in the unit of the
// detail sheet (천원 or 원) and kept in won. A refused entry keeps the old value and the reason is shown above the grid.
//
// Speed: applyEdit keeps the identity of the rows it does not touch, and each line is drawn from a few plain values
// (its row, its figures, its marks). The vnode of a line whose values did not change is handed to Preact again, and
// Preact skips it, so typing in one row of a 300-row quote draws only that row and the totals.
import { html, useEffect, useLayoutEffect, useMemo, useRef, useState } from '../vendor/ui.js';
import { registerDialog, store, useStore } from './state.js';
import { closeDialog, copyTable, edit, showDialog, toast, undo } from './actions.js';
import {
  Button, Checkbox, Dialog, Mark, Money, NumberInput, Select, Tag, TextInput, commitPendingInput, isComposing,
} from './widgets.js';
import { canEdit, newId, newItemRow, newMdRow, newNoteRow } from '../core/model.js';
import { rowSpecText } from '../core/calc.js';
import { formatInt, milliToText, parseDecimal, parseMoney } from '../core/num.js';
import { LABELS, unitsOf } from '../core/labels.js';
import { parseClipboardTable, rowsFromPaste } from '../core/paste.js';

const UNITS_LIST = 'grid-units';
const NONE = Object.freeze([]);
const TEXT_COLS = Object.freeze(['name', 'spec', 'unit', 'remark', 'text']);
const NUMBER_COLS = Object.freeze(['qty', 'price', 'people', 'days', 'amount']);
const GROUP_TEXT_COLS = Object.freeze(['name', 'spec', 'remark']);
const COL_WORD = Object.freeze({
  name: '품명', spec: '사양', people: '인원', days: '일수', qty: '수량', unit: '단위', price: '단가', amount: '금액',
  remark: '비고', text: '설명', basis: '근거', rate: 'M/D 단가',
});
const GROUP_WORD = Object.freeze({ name: '이름', spec: '규격', amount: '금액', remark: '비고' });
// The grid field a paste starts at, by the cell that has the focus (see rowsFromPaste).
const PASTE_START = Object.freeze({
  name: 'name', text: 'name', spec: 'spec', people: 'spec', days: 'spec', qty: 'qty', unit: 'unit', price: 'price',
  rate: 'price', amount: 'price', basis: 'remark', remark: 'remark',
});
const ROW_FIELDS_OF = Object.freeze({
  item: Object.freeze(['name', 'spec', 'qty', 'unit', 'price', 'basis', 'remark']),
  md: Object.freeze(['name', 'people', 'days', 'price', 'basis', 'remark']),
});
const BASIS_OPTIONS = Object.freeze(Object.keys(LABELS.basis).map((value) => ({ value, label: LABELS.basis[value] })));
const UNIT_CHOICES = Object.freeze([{ value: 1000, label: '천원' }, { value: 1, label: '원' }]);
const WARNINGS_SHOWN = 3;
// Checks that sum up several rows and only point at the first of them: no mark on that one row.
const SUMMARY_CHECKS = Object.freeze(['cost.missing', 'basis.recheck', 'basis.soft']);
const MIN_GRID_HEIGHT = 240;
const LUMP_FIELDS = Object.freeze(['price', 'qty', 'amount', 'unit', 'basis']);

const MSG = Object.freeze({
  nan: '숫자가 아닙니다',
  range: '숫자가 너무 큽니다',
  qtyDecimals: '수량은 소수 셋째 자리까지 넣을 수 있습니다',
  daysDecimals: '일수는 소수 셋째 자리까지 넣을 수 있습니다',
  daysNegative: '일수는 0 이상으로 넣으세요',
  people: '인원은 0 이상의 정수로 넣으세요',
  thousandDecimals: '천원 단위에서는 소수 셋째 자리(원 단위)까지 넣을 수 있습니다',
  wonDecimals: '원 단위에서는 소수를 넣을 수 없습니다',
  rowRemoved: '행을 지웠습니다',
  groupRemoved: '그룹을 지웠습니다',
  undo: '되돌리기',
  undoLate: '그 뒤에 바뀐 내용이 있어 되돌리지 못했습니다. Ctrl+Z로 차례대로 되돌리세요.',
  lumpNoRows: '일식 그룹에는 행을 넣을 수 없습니다. 일식을 풀고 넣으세요.',
  pasteNothing: '붙여 넣을 내용이 없습니다',
  mdPasteSkipped: 'M/D 품목의 사양·수량·단위는 넣지 않았습니다. 인원·일수 칸에 넣으세요',
});

const rowKey = (id) => `r-${id}`;
const groupKey = (id) => `g-${id}`;

// ---------------------------------------------------------------------------------------------------------------------
// values

/**
 * What was typed into a number cell: { ok: true, value } (null when the cell was emptied) or { ok: false, message }
 * with the reason in Korean. Quantities and days are milli-units; prices are typed in the detail unit and kept in
 * whole won (in 천원, three decimals are exactly the won).
 */
function readNumber(col, text, detailUnit) {
  if (String(text).trim() === '') return { ok: true, value: null };
  if (col === 'people') {
    const p = parseDecimal(text, 0);
    if (!p.ok && p.reason === 'empty') return { ok: true, value: null };
    if (!p.ok) return { ok: false, message: p.reason === 'nan' ? MSG.nan : p.reason === 'range' ? MSG.range : MSG.people };
    return p.milli < 0 ? { ok: false, message: MSG.people } : { ok: true, value: p.milli / 1000 };
  }
  if (col === 'qty' || col === 'days') {
    const p = parseDecimal(text, 3);
    if (!p.ok && p.reason === 'empty') return { ok: true, value: null };
    if (!p.ok) {
      const decimals = col === 'qty' ? MSG.qtyDecimals : MSG.daysDecimals;
      return { ok: false, message: p.reason === 'decimals' ? decimals : p.reason === 'range' ? MSG.range : MSG.nan };
    }
    return col === 'days' && p.milli < 0 ? { ok: false, message: MSG.daysNegative } : { ok: true, value: p.milli };
  }
  if (detailUnit === 1) {
    const p = parseMoney(text);
    if (!p.ok && p.reason === 'empty') return { ok: true, value: null };
    if (!p.ok) return { ok: false, message: p.reason === 'decimals' ? MSG.wonDecimals : p.reason === 'range' ? MSG.range : MSG.nan };
    return { ok: true, value: p.value };
  }
  const p = parseDecimal(text, 3);
  if (!p.ok && p.reason === 'empty') return { ok: true, value: null };
  if (!p.ok) {
    return { ok: false, message: p.reason === 'decimals' ? MSG.thousandDecimals : p.reason === 'range' ? MSG.range : MSG.nan };
  }
  return { ok: true, value: p.milli };
}

const qtyText = (milli) => (Number.isSafeInteger(milli) ? milliToText(milli) : '');
const priceText = (won, detailUnit) => {
  if (!Number.isSafeInteger(won)) return '';
  return detailUnit === 1 ? formatInt(won) : milliToText(won);
};

/** Text typed into a text cell, tidied: trimmed (a note keeps its leading spaces); a unit in the list's spelling. */
function tidyText(col, text, settings) {
  if (col === 'text') return text.replace(/\s+$/, '');
  const t = text.trim();
  if (col !== 'unit' || t === '') return t;
  const lower = t.toLowerCase();
  return unitsOf(settings).find((unit) => unit.toLowerCase() === lower) ?? t;
}

/** The M/D rates of the settings that can be used ({name, price} with a whole-won price). */
function ratesOf(settings) {
  const rates = settings && Array.isArray(settings.mdRates) ? settings.mdRates : NONE;
  return rates.filter((rate) => rate && Number.isSafeInteger(rate.price) && rate.price >= 0);
}

const firstRate = (settings) => ratesOf(settings)[0] ?? null;

/** The rate a new M/D row next to `row` starts with: the rate of that row when it has one, else the first. */
function rateLike(settings, row) {
  const rates = ratesOf(settings);
  return rates.find((rate) => rate.name === row.mdRateName) ?? rates[0] ?? null;
}

/** The rate name an M/D price belongs to: the row's own rate when the price is still its price, else the first match. */
function rateNameOf(settings, price, current) {
  const rates = ratesOf(settings);
  const own = rates.find((rate) => rate.name === current && rate.price === price);
  if (own) return own.name;
  const same = rates.find((rate) => rate.price === price);
  return same ? same.name : '';
}

/** A row nobody has typed anything into yet (Enter on it does not start another one). */
function isBlank(row) {
  if (row.kind === 'note') return row.text.trim() === '';
  const common = row.name.trim() === '' && row.remark.trim() === '';
  if (row.kind === 'md') return common && row.people === null && row.daysMilli === null;
  return common && row.spec.trim() === '' && row.qtyMilli === null && row.price === null;
}

/** Where a line key ('g-…' group line, 'r-…' row line) is in the quote, or null. */
function locate(quote, key) {
  if (!quote || typeof key !== 'string') return null;
  const id = key.slice(2);
  if (key.startsWith('g-')) {
    const gi = quote.groups.findIndex((group) => group.id === id);
    return gi < 0 ? null : { kind: 'group', gi, ri: -1, group: quote.groups[gi], row: null };
  }
  if (!key.startsWith('r-')) return null;
  for (let gi = 0; gi < quote.groups.length; gi += 1) {
    const ri = quote.groups[gi].rows.findIndex((row) => row.id === id);
    if (ri >= 0) return { kind: 'row', gi, ri, group: quote.groups[gi], row: quote.groups[gi].rows[ri] };
  }
  return null;
}

/** Whether moveRow would move the row: inside its group, or into the next group that is not a lump group. */
function canMoveRow(quote, at, dir) {
  const to = at.ri + dir;
  if (to >= 0 && to < at.group.rows.length) return true;
  for (let gi = at.gi + dir; gi >= 0 && gi < quote.groups.length; gi += dir) {
    if (!quote.groups[gi].lump) return true;
  }
  return false;
}

/** The open error and warning checks per line key, as 'level\ntitle\ntitle…' ('' when none). Checks that sum
 *  up several rows (원가 미입력 N건 …) mark no row: they only point at the first one. */
function marksOf(checks) {
  const byLine = new Map();
  for (const check of Array.isArray(checks) ? checks : NONE) {
    if ((check.level !== 'error' && check.level !== 'warn') || check.acked || !check.target) continue;
    if (SUMMARY_CHECKS.includes(check.id)) continue;
    const { rowId, groupId } = check.target;
    const key = rowId ? rowKey(rowId) : groupId ? groupKey(groupId) : null;
    if (!key) continue;
    const entry = byLine.get(key) || { level: 'warn', titles: [] };
    if (check.level === 'error') entry.level = 'error';
    entry.titles.push(check.title);
    byLine.set(key, entry);
  }
  const marks = new Map();
  for (const [key, entry] of byLine) marks.set(key, [entry.level, ...entry.titles].join('\n'));
  return marks;
}

function mergeMarks(a, b) {
  if (!a || !b) return a || b || '';
  const [levelA, ...titlesA] = a.split('\n');
  const [levelB, ...titlesB] = b.split('\n');
  return [levelA === 'error' || levelB === 'error' ? 'error' : 'warn', ...titlesA, ...titlesB].join('\n');
}

function listWarnings(warnings) {
  const shown = warnings.slice(0, WARNINGS_SHOWN).join(' · ');
  return warnings.length > WARNINGS_SHOWN ? `${shown} 외 ${warnings.length - WARNINGS_SHOWN}건` : shown;
}

/** Puts the focus into a cell (and its text selected, as Tab does), scrolling only as far as needed. */
function focusCell(el) {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (el.tagName === 'INPUT') el.select();
}

/** Puts text where the caret is (over the selection), as typing would: the field keeps it until it commits. */
function insertText(el, text) {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  el.setRangeText(text, start, end, 'end');
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** The box the tab scrolls in (the editor pane), or null. */
function scrollParent(el) {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
  }
  return null;
}

/**
 * Makes the grid box as tall as the editor pane leaves room for below it, so that the pane itself does not scroll
 * and the header row of the grid stays in view. `paneRef` caches the pane and its bottom padding.
 */
function fitHeight(el, paneRef) {
  if (!el || !el.isConnected) return;
  let pane = paneRef.current;
  if (!pane || !pane.node.contains(el)) {
    const node = scrollParent(el);
    if (!node) return;
    pane = { node, padding: parseFloat(getComputedStyle(node).paddingBottom) || 0 };
    paneRef.current = pane;
  }
  const top = el.getBoundingClientRect().top - pane.node.getBoundingClientRect().top + pane.node.scrollTop;
  const room = Math.floor(pane.node.clientHeight - top - pane.padding - 2);
  const height = `${Math.max(MIN_GRID_HEIGHT, room)}px`;
  if (el.style.maxHeight !== height) el.style.maxHeight = height;
}

/** Two line views hold the same values. */
function sameView(a, b) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

// ---------------------------------------------------------------------------------------------------------------------
// what the grid does (one controller per mounted tab; it reads the store when it acts)

function createController() {
  const ctl = {
    table: null,   // the <table>
    last: null,    // line key of the line that had the focus last: new rows go below it
    want: null,    // { line, col } to focus after the next render
    refused: false, // the commit that just ran was refused: the Enter that caused it stays in the cell
    refusedCell: null,
    menu: null,
    setInvalid: () => {},
    setTicks: () => {},
    setMenu: () => {},
  };
  const now = () => store.get().open;
  const settings = () => store.get().settings;

  const undoAction = (after) => ({
    label: MSG.undo,
    onClick: () => {
      const open = now();
      if (open && open.quote === after) undo();
      else toast('warn', MSG.undoLate);
    },
  });

  /** Runs an edit and, when it changed the quote, focuses a cell after the next render. */
  ctl.editThenFocus = (action, line, col) => {
    const before = now() ? now().quote : null;
    edit(action);
    const after = now() ? now().quote : null;
    if (!after || after === before) return false;
    ctl.want = { line, col };
    return true;
  };

  // A refused entry: `refused` holds for the key or blur event that caused it (Enter then stays in the cell),
  // `refusedCell` until the focusout of that same blur (the reason then stays on screen).
  ctl.refuse = (line, col, message) => {
    ctl.refused = true;
    ctl.refusedCell = `${line}|${col}`;
    queueMicrotask(() => {
      ctl.refused = false;
    });
    ctl.setInvalid({ line, col, message });
  };

  ctl.accept = (line, col) => {
    ctl.setInvalid((cur) => (cur && cur.line === line && cur.col === col ? null : cur));
  };

  ctl.remember = (event) => {
    const tr = event.target && event.target.closest ? event.target.closest('tr[data-line]') : null;
    if (tr) ctl.last = tr.dataset.line;
  };

  /** Leaving a cell whose entry was refused earlier: the reason is no longer shown. */
  ctl.onFocusOut = (event) => {
    const el = event.target;
    if (!el || !el.dataset || !el.dataset.col) return;
    const tr = el.closest('tr[data-line]');
    if (!tr) return;
    const cell = `${tr.dataset.line}|${el.dataset.col}`;
    if (ctl.refusedCell === cell) {
      ctl.refusedCell = null; // this very blur refused the entry
      return;
    }
    ctl.accept(tr.dataset.line, el.dataset.col);
  };

  // ---- values --------------------------------------------------------------------------------------------

  ctl.commitRow = (rowId, col, text) => {
    const open = now();
    const line = rowKey(rowId);
    const at = open ? locate(open.quote, line) : null;
    if (!at) return;
    let patch;
    if (TEXT_COLS.includes(col)) {
      patch = { [col]: tidyText(col, text, settings()) };
    } else {
      const read = readNumber(col, text, open.quote.pricing.detailUnit);
      if (!read.ok) {
        ctl.refuse(line, col, read.message);
        return;
      }
      if (col === 'qty') patch = { qtyMilli: read.value };
      else if (col === 'days') patch = { daysMilli: read.value };
      else if (col === 'people') patch = { people: read.value };
      else patch = { price: read.value };
      if (col === 'price' && at.row.kind === 'md') patch.mdRateName = rateNameOf(settings(), read.value, at.row.mdRateName);
    }
    ctl.accept(line, col);
    edit({ type: 'setRow', rowId, patch });
  };

  ctl.commitGroup = (groupId, col, text) => {
    const open = now();
    const line = groupKey(groupId);
    const at = open ? locate(open.quote, line) : null;
    if (!at) return;
    if (col === 'amount') {
      const read = readNumber('price', text, open.quote.pricing.detailUnit);
      if (!read.ok) {
        ctl.refuse(line, col, read.message);
        return;
      }
      const row = at.group.rows.find((r) => r.kind === 'item');
      if (!row) return;
      ctl.accept(line, col);
      edit({ type: 'setRow', rowId: row.id, patch: { price: read.value } });
      return;
    }
    if (!GROUP_TEXT_COLS.includes(col)) return;
    ctl.accept(line, col);
    edit({ type: 'setGroup', groupId, patch: { [col]: text.trim() } });
  };

  ctl.setBasis = (rowId, basis) => edit({ type: 'setRow', rowId, patch: { basis } });

  ctl.chooseRate = (rowId, index) => {
    const rate = ratesOf(settings())[index];
    if (!rate) return;
    edit({ type: 'setRow', rowId, patch: { price: rate.price, mdRateName: rate.name, basis: 'confirmed' } });
  };

  ctl.setUnit = (detailUnit) => {
    commitPendingInput();
    edit({ type: 'setPricing', patch: { detailUnit } });
  };

  ctl.tick = (rowId, on) => {
    ctl.setTicks((cur) => {
      const next = new Set(cur);
      if (on) next.add(rowId);
      else next.delete(rowId);
      return next;
    });
  };

  // ---- adding ------------------------------------------------------------------------------------------------

  /** Where new rows go: below the line that had the focus last (a group line: the end of its group), else at the end
   *  of the last group; null when there is no group. */
  ctl.place = (quote) => {
    const at = locate(quote, ctl.last);
    if (at) return { groupId: at.group.id, afterId: at.row ? at.row.id : null, gi: at.gi };
    const gi = quote.groups.length - 1;
    return gi < 0 ? null : { groupId: quote.groups[gi].id, afterId: null, gi };
  };

  /** The place for new rows; without any group one is made first. null (and a warning) for a lump group. */
  ctl.placeForRows = () => {
    const open = now();
    if (!open || !canEdit(open.quote)) return null;
    let place = ctl.place(open.quote);
    if (!place) {
      const groupId = newId();
      edit({ type: 'addGroup', group: { id: groupId, name: '' } });
      const gi = now().quote.groups.findIndex((group) => group.id === groupId);
      if (gi < 0) return null;
      place = { groupId, afterId: null, gi };
    }
    if (now().quote.groups[place.gi].lump) {
      toast('warn', MSG.lumpNoRows);
      return null;
    }
    return place;
  };

  ctl.addRow = (kind) => {
    commitPendingInput();
    const place = ctl.placeForRows();
    if (!place) return;
    let row;
    if (kind === 'md') row = newMdRow({ mdRate: firstRate(settings()) });
    else if (kind === 'note') row = newNoteRow();
    else row = newItemRow();
    ctl.editThenFocus({ type: 'addRow', groupId: place.groupId, afterId: place.afterId, row },
      rowKey(row.id), kind === 'note' ? 'text' : 'name');
  };

  ctl.addGroup = () => {
    commitPendingInput();
    const open = now();
    if (!open || !canEdit(open.quote)) return;
    const at = locate(open.quote, ctl.last);
    const id = newId();
    ctl.editThenFocus({ type: 'addGroup', afterId: at ? at.group.id : null, group: { id, name: '' } }, groupKey(id), 'name');
  };

  ctl.openPicker = () => {
    commitPendingInput();
    const place = ctl.placeForRows();
    if (place) showDialog('picker', { groupId: place.groupId, afterRowId: place.afterId });
  };

  ctl.register = (rowIds) => {
    commitPendingInput();
    showDialog('register', { rowIds });
  };

  /** Enter on the last row of a group starts a new row of the same kind below it (not when that row is still blank). */
  ctl.addBelowLast = (line) => {
    const open = now();
    if (!open || !canEdit(open.quote)) return false;
    const at = locate(open.quote, line);
    if (!at || at.kind !== 'row' || at.group.lump || at.ri !== at.group.rows.length - 1 || isBlank(at.row)) return false;
    let row;
    if (at.row.kind === 'md') row = newMdRow({ mdRate: rateLike(settings(), at.row) });
    else if (at.row.kind === 'note') row = newNoteRow();
    else row = newItemRow();
    return ctl.editThenFocus({ type: 'addRow', groupId: at.group.id, afterId: at.row.id, row },
      rowKey(row.id), row.kind === 'note' ? 'text' : 'name');
  };

  // ---- changing and removing lines ----------------------------------------------------------------------

  ctl.toggleLump = (groupId) => {
    commitPendingInput();
    const open = now();
    if (!open || !canEdit(open.quote)) return;
    const gi = open.quote.groups.findIndex((group) => group.id === groupId);
    if (gi < 0) return;
    const group = open.quote.groups[gi];
    if (group.lump) {
      edit({ type: 'setLump', groupId, lump: false });
      return;
    }
    const tg = open.totals.groups[gi];
    const priced = tg.rows.some((line) => line.amountWon !== null);
    const count = group.rows.length;
    if (!ctl.editThenFocus({ type: 'setLump', groupId, lump: true, amount: priced ? tg.subtotalWon : null },
      groupKey(groupId), 'amount')) return;
    if (count > 0) {
      toast('ok', `일식으로 바꿨습니다. 행 ${count}개를 금액 한 줄로 합쳤습니다.`, { action: undoAction(now().quote) });
    }
  };

  ctl.convert = (rowId, kind) => {
    commitPendingInput();
    ctl.editThenFocus({ type: 'convertRow', rowId, kind, mdRate: firstRate(settings()) }, rowKey(rowId), 'name');
  };

  ctl.moveLine = (line, dir, col) => {
    commitPendingInput();
    const open = now();
    const at = open ? locate(open.quote, line) : null;
    if (!at) return;
    const action = at.kind === 'group'
      ? { type: 'moveGroup', groupId: at.group.id, dir }
      : { type: 'moveRow', rowId: at.row.id, dir };
    ctl.editThenFocus(action, line, col || 'name');
  };

  ctl.duplicate = (line, col) => {
    commitPendingInput();
    const open = now();
    const at = open ? locate(open.quote, line) : null;
    if (!at || at.kind !== 'row') return;
    edit({ type: 'duplicateRow', rowId: at.row.id });
    const quote = now().quote;
    if (quote === open.quote) return;
    const copy = quote.groups[at.gi].rows[at.ri + 1];
    if (copy) ctl.want = { line: rowKey(copy.id), col: col || 'name' };
  };

  /** The cell to go to when a line goes away: the same column on the line below, else above. */
  ctl.neighbour = (line, col) => {
    const tr = ctl.row(line);
    if (!tr) return null;
    const from = tr.querySelector(`[data-col="${col}"]`) || tr.querySelector('[data-col]');
    if (!from) return null;
    const to = ctl.vertical(from, 1) || ctl.vertical(from, -1);
    return to ? { line: to.closest('tr[data-line]').dataset.line, col: to.dataset.col } : null;
  };

  ctl.removeLine = (line, col) => {
    commitPendingInput();
    const open = now();
    const at = open ? locate(open.quote, line) : null;
    if (!at || !canEdit(open.quote)) return;
    if (at.kind === 'group') {
      ctl.removeGroup(at.group.id);
      return;
    }
    const next = ctl.neighbour(line, col || 'name');
    edit({ type: 'removeRows', rowIds: [at.row.id] });
    const after = now().quote;
    if (after === open.quote) return;
    if (next) ctl.want = next;
    toast('ok', MSG.rowRemoved, { action: undoAction(after) });
  };

  ctl.removeGroup = (groupId) => {
    commitPendingInput();
    const open = now();
    if (!open || !canEdit(open.quote)) return;
    const gi = open.quote.groups.findIndex((group) => group.id === groupId);
    if (gi < 0) return;
    const group = open.quote.groups[gi];
    const run = () => {
      const current = now();
      if (!current) return;
      const groups = current.quote.groups;
      const at = groups.findIndex((g) => g.id === groupId);
      const neighbour = groups[at + 1] || groups[at - 1] || null;
      edit({ type: 'removeGroup', groupId });
      const after = now().quote;
      if (after === current.quote) return;
      if (neighbour) ctl.want = { line: groupKey(neighbour.id), col: 'name' };
      toast('ok', MSG.groupRemoved, { action: undoAction(after) });
    };
    if (group.rows.length === 0) {
      run();
      return;
    }
    const no = open.totals.groups[gi].no;
    showDialog('gridRemoveGroup', {
      title: `${no}. ${group.name.trim() || '이름 없는 그룹'}`, count: group.rows.length, onConfirm: run,
    });
  };

  // ---- row menu ----------------------------------------------------------------------------------------------

  ctl.openMenu = (rowId, anchor, keyboard) => {
    const cur = ctl.menu;
    ctl.setMenu(cur && cur.rowId === rowId ? null : { rowId, anchor, keyboard });
  };

  ctl.closeMenu = (refocus) => {
    const cur = ctl.menu;
    ctl.setMenu(null);
    if (refocus && cur && cur.anchor.isConnected) cur.anchor.focus();
  };

  ctl.menuItems = (rowId) => {
    const open = now();
    const line = rowKey(rowId);
    const at = open ? locate(open.quote, line) : null;
    if (!at) return [];
    const items = [{ label: '복제', keys: 'Ctrl+D', run: () => ctl.duplicate(line, 'name') }];
    if (at.row.kind === 'item') items.push({ label: 'M/D 품목으로 바꾸기', run: () => ctl.convert(rowId, 'md') });
    if (at.row.kind === 'md') items.push({ label: '일반 품목으로 바꾸기', run: () => ctl.convert(rowId, 'item') });
    items.push(
      { label: '위로', keys: 'Alt+↑', disabled: !canMoveRow(open.quote, at, -1), run: () => ctl.moveLine(line, -1, 'name') },
      { label: '아래로', keys: 'Alt+↓', disabled: !canMoveRow(open.quote, at, 1), run: () => ctl.moveLine(line, 1, 'name') },
      { label: '지우기', keys: 'Ctrl+Delete', danger: true, run: () => ctl.removeLine(line, 'name') },
    );
    return items;
  };

  // ---- moving between cells ------------------------------------------------------------------------------

  ctl.row = (line) => (ctl.table ? ctl.table.querySelector(`tr[data-line="${CSS.escape(line)}"]`) : null);

  ctl.cells = () => (ctl.table ? [...ctl.table.querySelectorAll('[data-col]')].filter((el) => !el.disabled) : []);

  /** The cell of the same column on the nearest line above (dir -1) or below (dir 1) that has one, or null. */
  ctl.vertical = (from, dir) => {
    const tr = from.closest('tr[data-line]');
    if (!tr) return null;
    const slot = from.dataset.slot;
    for (let line = dir > 0 ? tr.nextElementSibling : tr.previousElementSibling; line;
      line = dir > 0 ? line.nextElementSibling : line.previousElementSibling) {
      const target = line.querySelector(`[data-slot="${slot}"]:not(:disabled)`);
      if (target) return target;
    }
    return null;
  };

  ctl.focusNow = (line, col) => {
    const tr = ctl.row(line);
    if (!tr) return false;
    const el = tr.querySelector(`[data-col="${col}"]:not(:disabled)`) || tr.querySelector('[data-col]:not(:disabled)');
    if (!el) {
      tr.scrollIntoView({ block: 'nearest' });
      return false;
    }
    focusCell(el);
    return true;
  };

  /** Goes to the place a check (or another screen) points at: { rowId?, groupId?, field? }. */
  ctl.focusTarget = (target) => {
    const open = now();
    if (!open) return;
    let line = null;
    let col = 'name';
    const at = target.rowId ? locate(open.quote, rowKey(target.rowId)) : null;
    if (at && at.group.lump) {
      line = groupKey(at.group.id);
      col = LUMP_FIELDS.includes(target.field) ? 'amount' : 'name';
    } else if (at) {
      line = rowKey(at.row.id);
      if (at.row.kind === 'note') col = 'text';
      else if (at.row.kind === 'md' && target.field === 'qty') col = 'people';
      else if (at.row.kind === 'item' && (target.field === 'people' || target.field === 'days')) col = 'qty';
      else if (ROW_FIELDS_OF[at.row.kind].includes(target.field)) col = target.field;
    } else if (target.groupId) {
      const g = locate(open.quote, groupKey(target.groupId));
      if (g) {
        line = groupKey(g.group.id);
        if (GROUP_TEXT_COLS.includes(target.field)) col = target.field;
      }
    }
    if (line) ctl.focusNow(line, col);
  };

  /** Enter (Shift+Enter up) after a cell committed: the same column one line down, or a new row at a group's end. */
  ctl.enter = (el, up) => {
    if (ctl.refused) {
      ctl.refusedCell = null; // the focus stays: leaving the cell later clears the reason
      return;
    }
    const tr = el.closest('tr[data-line]');
    if (!tr) return;
    ctl.accept(tr.dataset.line, el.dataset.col);
    if (!up && ctl.addBelowLast(tr.dataset.line)) return;
    const target = ctl.vertical(el, up ? -1 : 1);
    if (target) focusCell(target);
  };

  ctl.onEnter = (text, event) => ctl.enter(event.target, event.shiftKey);

  ctl.onKeyDown = (event) => {
    if (isComposing(event)) return;
    const el = event.target;
    if (!el || !el.dataset || !el.dataset.col) return;
    const tr = el.closest('tr[data-line]');
    if (!tr) return;
    const line = tr.dataset.line;
    const col = el.dataset.col;
    const ctrl = event.ctrlKey || event.metaKey;
    const { key } = event;
    if (key === 'Tab' && !ctrl && !event.altKey) {
      const cells = ctl.cells();
      const at = cells.indexOf(el);
      const next = at < 0 ? null : cells[at + (event.shiftKey ? -1 : 1)];
      if (next) {
        event.preventDefault();
        focusCell(next);
      }
      return;
    }
    if (el.tagName === 'SELECT') {
      if (key === 'Enter' && !ctrl && !event.altKey) {
        event.preventDefault();
        ctl.enter(el, event.shiftKey);
        return;
      }
    } else if ((key === 'ArrowUp' || key === 'ArrowDown') && !ctrl && !event.shiftKey) {
      const dir = key === 'ArrowUp' ? -1 : 1;
      if (event.altKey) {
        event.preventDefault();
        ctl.moveLine(line, dir, col);
        return;
      }
      const target = ctl.vertical(el, dir);
      if (target) {
        event.preventDefault();
        focusCell(target);
      }
      return;
    }
    if (!ctrl || event.altKey) return;
    if (key === 'd' || key === 'D') {
      event.preventDefault();
      ctl.duplicate(line, col);
    } else if (key === 'Delete') {
      event.preventDefault();
      ctl.removeLine(line, col);
    }
  };

  // ---- paste ---------------------------------------------------------------------------------------------------

  ctl.onPaste = (event) => {
    const el = event.target;
    if (!el || !el.dataset || !el.dataset.col) return;
    const open = now();
    if (!open || !canEdit(open.quote)) return;
    const text = event.clipboardData ? event.clipboardData.getData('text/plain') : '';
    const col = el.dataset.col;
    if (!/[\t\r\n]/.test(text)) {
      // One plain value pastes as the browser does it; a number cell refuses what is no number at once.
      if (!NUMBER_COLS.includes(col)) return;
      const read = readNumber(col === 'amount' ? 'price' : col, text, open.quote.pricing.detailUnit);
      if (!read.ok) {
        event.preventDefault();
        toast('warn', `${COL_WORD[col]}: ${read.message}`);
      }
      return;
    }
    event.preventDefault();
    ctl.paste(el, text);
  };

  ctl.pasteToast = (count, warnings) => {
    const parts = [];
    if (count > 0) parts.push(`${count}행을 붙여 넣었습니다.`);
    if (warnings.length > 0) parts.push(listWarnings(warnings));
    if (parts.length > 0) toast(warnings.length > 0 ? 'warn' : 'ok', parts.join(' '));
  };

  /** A pasted line written over the focused row, from the focused field on (screen layout). */
  ctl.patchRow = (row, pasted, fields, cells, warnings) => {
    const patch = {};
    if (row.kind === 'note') {
      patch.text = cells.map((cell) => String(cell).trim()).filter((cell) => cell !== '').join(' ');
    } else {
      const allowed = row.kind === 'item'
        ? ['name', 'spec', 'qtyMilli', 'unit', 'price', 'remark']
        : ['name', 'price', 'remark'];
      let skipped = false;
      for (const field of fields) {
        if (allowed.includes(field)) patch[field] = pasted[field];
        else if (pasted[field] !== '' && pasted[field] !== null) skipped = true;
      }
      if (skipped) warnings.push(MSG.mdPasteSkipped);
      if (row.kind === 'md' && Object.hasOwn(patch, 'price')) {
        patch.mdRateName = rateNameOf(settings(), patch.price, row.mdRateName);
      }
    }
    if (Object.keys(patch).length > 0) edit({ type: 'setRow', rowId: row.id, patch });
  };

  ctl.paste = (el, text) => {
    const open = now();
    const tr = el.closest('tr[data-line]');
    const at = open && tr ? locate(open.quote, tr.dataset.line) : null;
    if (!at) return;
    const col = el.dataset.col;
    const matrix = parseClipboardTable(text);
    const filled = matrix.filter((cells) => cells.some((cell) => String(cell).trim() !== ''));
    if (filled.length === 0) return;

    // One cell (Excel copies it with a line break): it goes in where the caret is, as typed text would.
    const line = filled.length === 1 ? filled[0] : null;
    const single = line ? line.filter((cell, i) => line.slice(i).some((c) => String(c).trim() !== '')) : null;
    if (single && single.length === 1) {
      const value = String(single[0]).trim();
      if (el.tagName === 'SELECT') {
        const basis = Object.keys(LABELS.basis).find((key) => LABELS.basis[key] === value);
        if (col === 'basis' && basis && at.row) ctl.setBasis(at.row.id, basis);
        return;
      }
      if (NUMBER_COLS.includes(col)) {
        const read = readNumber(col === 'amount' ? 'price' : col, value, open.quote.pricing.detailUnit);
        if (!read.ok) {
          toast('warn', `${COL_WORD[col]}: ${read.message}`);
          return;
        }
      }
      insertText(el, value);
      return;
    }

    commitPendingInput();
    const s = store.get();
    const detailUnit = open.quote.pricing.detailUnit;
    const startField = at.row && at.row.kind === 'note' ? 'name' : PASTE_START[col] || 'name';
    let result;
    try {
      result = rowsFromPaste(matrix, startField, { units: unitsOf(s.settings), mdRate: firstRate(s.settings), detailUnit });
    } catch {
      result = { rows: [], layout: 'screen', warnings: [], fields: [] };
    }
    const warnings = [...result.warnings];
    if (filled.length === 1 && result.layout === 'screen' && at.kind === 'row') {
      if (result.rows.length === 1) ctl.patchRow(at.row, result.rows[0], result.fields[0], filled[0], warnings);
      ctl.pasteToast(0, warnings);
      return;
    }
    if (result.rows.length === 0) {
      toast('warn', warnings.length > 0 ? listWarnings(warnings) : MSG.pasteNothing);
      return;
    }
    if (at.group.lump) {
      toast('warn', MSG.lumpNoRows);
      return;
    }
    const afterId = at.row ? at.row.id : null;
    edit({ type: 'insertRows', groupId: at.group.id, afterId, rows: result.rows });
    const after = now().quote;
    if (after === open.quote) return;
    const first = after.groups[at.gi].rows[afterId === null ? at.group.rows.length : at.ri + 1];
    if (first) ctl.want = { line: rowKey(first.id), col: first.kind === 'note' ? 'text' : 'name' };
    ctl.pasteToast(result.rows.length, warnings);
  };

  return ctl;
}

// ---------------------------------------------------------------------------------------------------------------------
// lines

/** data-* of a cell: its line, its column, and the column it lines up with for Enter and the arrow keys. */
const cellOf = (line, col, slot = col) => ({ 'data-line': line, 'data-col': col, 'data-slot': slot });

function LineMark({ mark }) {
  if (!mark) return null;
  const [level, ...titles] = mark.split('\n');
  return html`<${Mark} kind=${level} label=${titles.join(' · ')} title=${titles.join('\n')} class="grid-mark" />`;
}

function MenuButton({ label, rowId, ctl }) {
  return html`
    <button type="button" class="ui-icon-btn grid-menu-btn" aria-label=${`${label} 메뉴`} aria-haspopup="menu"
      title="행 메뉴" onClick=${(event) => ctl.openMenu(rowId, event.currentTarget, event.detail === 0)}>
      <span aria-hidden="true">⋯</span>
    </button>`;
}

function BasisCell({ row, label, line, editable, ctl }) {
  const source = row.source && typeof row.source === 'object' ? row.source : null;
  const sourceText = source ? [source.label, source.date].filter((part) => part).join(' · ') : '';
  return html`
    <div class="grid-basis">
      <${Select} size="sm" class="grid-select" value=${row.basis} options=${BASIS_OPTIONS} disabled=${!editable}
        ariaLabel=${`${label} 근거`} onChange=${(basis) => ctl.setBasis(row.id, basis)} ...${cellOf(line, 'basis')} />
      ${sourceText && html`<span class="grid-source" title=${sourceText}>${sourceText}</span>`}
      ${row.recheck && html`<${Tag} kind="warn" class="grid-recheck">재확인 필요<//>`}
    </div>`;
}

function GroupLine({ view, ctl }) {
  const { id, no, editable, detailUnit, invalidCol } = view;
  const line = groupKey(id);
  const label = `${no}번 그룹`;
  const commit = (col) => (text) => ctl.commitGroup(id, col, text);
  return html`
    <tr class=${`grid-group${view.lump ? ' is-lump' : ''}`} data-line=${line}>
      <td class="grid-c-tick"></td>
      <td class="grid-c-no ui-num">${no}</td>
      <td class="grid-c-name">
        <div class="grid-cell">
          <${LineMark} mark=${view.mark} />
          <${TextInput} size="sm" value=${view.name} disabled=${!editable} ariaLabel=${`${label} 이름`}
            placeholder="그룹 이름 (갑지 한 줄)" invalid=${invalidCol === 'name'} onCommit=${commit('name')}
            onEnter=${ctl.onEnter} ...${cellOf(line, 'name')} />
        </div>
      </td>
      <td class="grid-c-spec">
        <${TextInput} size="sm" value=${view.spec} disabled=${!editable} ariaLabel=${`${label} 규격`} placeholder="규격"
          onCommit=${commit('spec')} onEnter=${ctl.onEnter} ...${cellOf(line, 'spec')} />
      </td>
      <td class="grid-c-lump" colspan="2">
        <${Button} size="sm" class="grid-lump" aria-pressed=${view.lump ? 'true' : 'false'} disabled=${!editable}
          ariaLabel=${`${label} 일식`} title=${view.lump ? '일식을 풀면 금액 한 줄이 일반 품목으로 남습니다' : '그룹 전체를 금액 한 줄(1식)로 씁니다'}
          onClick=${() => ctl.toggleLump(id)}>일식<//>
      </td>
      <td class="grid-c-price"></td>
      <td class="grid-c-amount">
        ${view.lump
          ? html`<${NumberInput} size="sm" value=${priceText(view.lumpPrice, detailUnit)} disabled=${!editable}
              ariaLabel=${`${label} 금액`} invalid=${invalidCol === 'amount'} onCommit=${commit('amount')}
              onEnter=${ctl.onEnter} ...${cellOf(line, 'amount')} />`
          : html`<${Money} class="grid-sum" won=${view.subtotalWon} unit=${detailUnit} />`}
      </td>
      <td class="grid-c-basis">
        ${editable && html`
          <span class="grid-moves">
            <button type="button" class="ui-icon-btn" disabled=${view.first} aria-label=${`${label} 위로`}
              title="위로 (Alt+↑)" onClick=${() => ctl.moveLine(line, -1, 'name')}>↑</button>
            <button type="button" class="ui-icon-btn" disabled=${view.last} aria-label=${`${label} 아래로`}
              title="아래로 (Alt+↓)" onClick=${() => ctl.moveLine(line, 1, 'name')}>↓</button>
          </span>`}
      </td>
      <td class="grid-c-remark">
        <${TextInput} size="sm" value=${view.remark} disabled=${!editable} ariaLabel=${`${label} 비고`}
          onCommit=${commit('remark')} onEnter=${ctl.onEnter} ...${cellOf(line, 'remark')} />
      </td>
      <td class="grid-c-menu">
        ${editable && html`
          <button type="button" class="ui-icon-btn grid-remove" aria-label=${`${label} 지우기`} title="그룹 지우기"
            onClick=${() => ctl.removeGroup(id)}><span class="ui-x" aria-hidden="true"></span></button>`}
      </td>
    </tr>`;
}

function TickCell({ view, label, ctl }) {
  return html`
    <td class="grid-c-tick">
      <${Checkbox} class="grid-tick" checked=${view.ticked} ariaLabel=${`${label} 선택`}
        onChange=${(on) => ctl.tick(view.row.id, on)} />
    </td>`;
}

function ItemLine({ view, ctl }) {
  const { row, editable, detailUnit, invalidCol } = view;
  const line = rowKey(row.id);
  const label = `${view.gno}-${view.no}`;
  const commit = (col) => (text) => ctl.commitRow(row.id, col, text);
  return html`
    <tr class="grid-row" data-line=${line}>
      <${TickCell} view=${view} label=${label} ctl=${ctl} />
      <td class="grid-c-no ui-num">${view.no})</td>
      <td class="grid-c-name">
        <div class="grid-cell">
          <${LineMark} mark=${view.mark} />
          <${TextInput} size="sm" value=${row.name} disabled=${!editable} ariaLabel=${`${label} 품명`}
            onCommit=${commit('name')} onEnter=${ctl.onEnter} ...${cellOf(line, 'name')} />
        </div>
      </td>
      <td class="grid-c-spec">
        <${TextInput} size="sm" value=${row.spec} disabled=${!editable} ariaLabel=${`${label} 사양`}
          onCommit=${commit('spec')} onEnter=${ctl.onEnter} ...${cellOf(line, 'spec')} />
      </td>
      <td class="grid-c-qty">
        <${NumberInput} size="sm" value=${qtyText(row.qtyMilli)} disabled=${!editable} ariaLabel=${`${label} 수량`}
          invalid=${invalidCol === 'qty'} onCommit=${commit('qty')} onEnter=${ctl.onEnter} ...${cellOf(line, 'qty')} />
      </td>
      <td class="grid-c-unit">
        <${TextInput} size="sm" value=${row.unit} disabled=${!editable} ariaLabel=${`${label} 단위`} list=${UNITS_LIST}
          onCommit=${commit('unit')} onEnter=${ctl.onEnter} ...${cellOf(line, 'unit')} />
      </td>
      <td class="grid-c-price">
        <${NumberInput} size="sm" value=${priceText(row.price, detailUnit)} disabled=${!editable}
          ariaLabel=${`${label} 단가`} invalid=${invalidCol === 'price'} onCommit=${commit('price')}
          onEnter=${ctl.onEnter} ...${cellOf(line, 'price')} />
      </td>
      <td class="grid-c-amount"><${Money} won=${view.amountWon} unit=${detailUnit} empty="" /></td>
      <td class="grid-c-basis">
        <${BasisCell} row=${row} label=${label} line=${line} editable=${editable} ctl=${ctl} />
      </td>
      <td class="grid-c-remark">
        <${TextInput} size="sm" value=${row.remark} disabled=${!editable} ariaLabel=${`${label} 비고`}
          onCommit=${commit('remark')} onEnter=${ctl.onEnter} ...${cellOf(line, 'remark')} />
      </td>
      <td class="grid-c-menu">${editable && html`<${MenuButton} label=${label} rowId=${row.id} ctl=${ctl} />`}</td>
    </tr>`;
}

function MdLine({ view, ctl }) {
  const { row, editable, detailUnit, invalidCol, rates } = view;
  const line = rowKey(row.id);
  const label = `${view.gno}-${view.no}`;
  const commit = (col) => (text) => ctl.commitRow(row.id, col, text);
  const rateAt = rates.findIndex((rate) => rate.name === row.mdRateName && rate.price === row.price);
  const rateOptions = [
    { value: -1, label: '단가 선택', disabled: true },
    ...rates.map((rate, i) => ({ value: i, label: rate.name || `단가 ${i + 1}` })),
  ];
  const spec = rowSpecText(row);
  return html`
    <tr class="grid-row grid-row--md" data-line=${line}>
      <${TickCell} view=${view} label=${label} ctl=${ctl} />
      <td class="grid-c-no ui-num">${view.no})</td>
      <td class="grid-c-name">
        <div class="grid-cell">
          <${LineMark} mark=${view.mark} />
          <${TextInput} size="sm" value=${row.name} disabled=${!editable} ariaLabel=${`${label} 품명`}
            onCommit=${commit('name')} onEnter=${ctl.onEnter} ...${cellOf(line, 'name')} />
        </div>
      </td>
      <td class="grid-c-spec">
        <div class="grid-md" title=${spec ? `사양: ${spec}` : '인원과 일수를 넣으면 사양과 수량이 채워집니다'}>
          <${NumberInput} size="sm" align="center" class="grid-md__num" value=${row.people === null ? '' : String(row.people)}
            disabled=${!editable} ariaLabel=${`${label} 인원`} invalid=${invalidCol === 'people'}
            onCommit=${commit('people')} onEnter=${ctl.onEnter} ...${cellOf(line, 'people', 'spec')} />
          <span class="grid-md__unit" aria-hidden="true">인</span>
          <${NumberInput} size="sm" align="center" class="grid-md__num" value=${qtyText(row.daysMilli)}
            disabled=${!editable} ariaLabel=${`${label} 일수`} invalid=${invalidCol === 'days'}
            onCommit=${commit('days')} onEnter=${ctl.onEnter} ...${cellOf(line, 'days', 'spec')} />
          <span class="grid-md__unit" aria-hidden="true">일</span>
        </div>
      </td>
      <td class="grid-c-qty"><span class="grid-ro ui-num">${qtyText(view.qtyMilli)}</span></td>
      <td class="grid-c-unit"><span class="grid-ro">M/D</span></td>
      <td class="grid-c-price">
        <div class="grid-price">
          <${NumberInput} size="sm" value=${priceText(row.price, detailUnit)} disabled=${!editable}
            ariaLabel=${`${label} 단가`} invalid=${invalidCol === 'price'} onCommit=${commit('price')}
            onEnter=${ctl.onEnter} ...${cellOf(line, 'price')} />
          ${rates.length > 1 && html`
            <${Select} size="sm" class="grid-select grid-rate" value=${rateAt} options=${rateOptions}
              disabled=${!editable} ariaLabel=${`${label} M/D 단가 고르기`}
              onChange=${(index) => ctl.chooseRate(row.id, index)} ...${cellOf(line, 'rate')} />`}
        </div>
      </td>
      <td class="grid-c-amount"><${Money} won=${view.amountWon} unit=${detailUnit} empty="" /></td>
      <td class="grid-c-basis">
        <${BasisCell} row=${row} label=${label} line=${line} editable=${editable} ctl=${ctl} />
      </td>
      <td class="grid-c-remark">
        <${TextInput} size="sm" value=${row.remark} disabled=${!editable} ariaLabel=${`${label} 비고`}
          onCommit=${commit('remark')} onEnter=${ctl.onEnter} ...${cellOf(line, 'remark')} />
      </td>
      <td class="grid-c-menu">${editable && html`<${MenuButton} label=${label} rowId=${row.id} ctl=${ctl} />`}</td>
    </tr>`;
}

function NoteLine({ view, ctl }) {
  const { row, editable } = view;
  const line = rowKey(row.id);
  const label = `${view.gno}번 그룹 설명 행`;
  return html`
    <tr class="grid-row grid-row--note" data-line=${line}>
      <td class="grid-c-tick"></td>
      <td class="grid-c-no" aria-hidden="true">※</td>
      <td class="grid-c-note" colspan="8">
        <div class="grid-cell">
          <${LineMark} mark=${view.mark} />
          <${TextInput} size="sm" value=${row.text} disabled=${!editable} ariaLabel=${label}
            placeholder="설명 (금액 없이 글만 나갑니다)" onCommit=${(text) => ctl.commitRow(row.id, 'text', text)}
            onEnter=${ctl.onEnter} ...${cellOf(line, 'text', 'name')} />
        </div>
      </td>
      <td class="grid-c-menu">${editable && html`<${MenuButton} label=${label} rowId=${row.id} ctl=${ctl} />`}</td>
    </tr>`;
}

const LINE_OF_KIND = { item: ItemLine, md: MdLine, note: NoteLine };

// ---------------------------------------------------------------------------------------------------------------------
// row menu and the remove-group question

function RowMenu({ menu, ctl }) {
  const box = useRef(null);
  const items = ctl.menuItems(menu.rowId);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const rect = menu.anchor.getBoundingClientRect();
    const gap = 4;
    let top = rect.bottom + gap;
    if (top + el.offsetHeight > window.innerHeight - 8) top = Math.max(8, rect.top - el.offsetHeight - gap);
    el.style.top = `${top}px`;
    el.style.left = `${Math.max(8, rect.right - el.offsetWidth)}px`;
    if (menu.keyboard) {
      const first = el.querySelector('button:not(:disabled)');
      if (first) first.focus();
    }
  }, [menu]);
  // Attached at once (not after the next paint), so that a key pressed right after the menu opens reaches it.
  useLayoutEffect(() => {
    const away = (event) => {
      if (box.current && !box.current.contains(event.target) && !menu.anchor.contains(event.target)) ctl.closeMenu(false);
    };
    const close = () => ctl.closeMenu(false);
    // A scroll that moves the ⋯ button closes the menu (a nudge of a pixel or two, as focusing can cause, does not).
    const start = menu.anchor.getBoundingClientRect();
    const moved = () => {
      const now = menu.anchor.getBoundingClientRect();
      if (Math.abs(now.top - start.top) > 4 || Math.abs(now.left - start.left) > 4) close();
    };
    // Escape closes the menu wherever the focus is (after a click it stays on the ⋯ button).
    const escape = (event) => {
      if (event.key !== 'Escape' || isComposing(event)) return;
      event.preventDefault();
      event.stopPropagation();
      ctl.closeMenu(true);
    };
    document.addEventListener('mousedown', away, true);
    document.addEventListener('keydown', escape, true);
    document.addEventListener('scroll', moved, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', away, true);
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', close);
    };
  }, [menu]);
  if (items.length === 0) return null;
  const onKeyDown = (event) => {
    if (isComposing(event)) return;
    const buttons = [...box.current.querySelectorAll('button:not(:disabled)')];
    const at = buttons.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = buttons[(at + step + buttons.length) % buttons.length];
      if (next) next.focus();
    } else if (event.key === 'Tab') {
      ctl.closeMenu(false);
    }
  };
  return html`
    <div class="grid-menu" role="menu" aria-label="행 메뉴" ref=${box} onKeyDown=${onKeyDown}>
      ${items.map((item) => html`
        <button type="button" role="menuitem" class=${`grid-menu__item${item.danger ? ' is-danger' : ''}`}
          disabled=${Boolean(item.disabled)} onClick=${() => {
            ctl.closeMenu(false);
            item.run();
          }}>
          <span>${item.label}</span>
          ${item.keys && html`<kbd class="grid-menu__keys">${item.keys}</kbd>`}
        </button>`)}
    </div>`;
}

/** Removing a group that still has rows: 취소 / 지우기. */
function RemoveGroupDialog({ title, count, onConfirm }) {
  const footer = html`
    <${Button} onClick=${closeDialog}>취소<//>
    <${Button} kind="danger" onClick=${() => {
      closeDialog();
      onConfirm();
    }}>지우기<//>`;
  return html`
    <${Dialog} title="그룹을 지울까요?" onClose=${closeDialog} footer=${footer}>
      <p><b>${title}</b></p>
      <p>이 그룹과 그 안의 행 ${count}개를 지웁니다. 지운 뒤에도 Ctrl+Z로 되돌릴 수 있습니다.</p>
    <//>`;
}

registerDialog('gridRemoveGroup', RemoveGroupDialog);

// ---------------------------------------------------------------------------------------------------------------------
// the tab

function Toolbar({ ctl, editable, folder, detailUnit, ticked }) {
  return html`
    <div class="grid-tools" role="toolbar" aria-label="내역 도구">
      ${editable && html`
        <${Button} size="sm" onClick=${() => ctl.addRow('item')}>+ 품목<//>
        <${Button} size="sm" onClick=${() => ctl.addRow('md')}>+ M/D 품목<//>
        <${Button} size="sm" onClick=${() => ctl.addRow('note')}>+ 설명 행<//>
        <${Button} size="sm" onClick=${ctl.addGroup}>+ 그룹<//>
        ${folder && html`<${Button} size="sm" onClick=${ctl.openPicker}>품목 불러오기<//>`}`}
      ${folder && html`
        <${Button} size="sm" disabled=${ticked.length === 0} title="고른 행의 단가를 품목단가표에 등록합니다"
          onClick=${() => ctl.register(ticked)}>단가표에 등록${ticked.length > 0 ? ` (${ticked.length})` : ''}<//>`}
      <span class="grid-tools__gap"></span>
      ${editable
        ? html`
          <div class="grid-unit" role="group" aria-label="내역서 단위">
            <span class="grid-unit__label">단위:</span>
            ${UNIT_CHOICES.map((choice) => html`
              <${Button} size="sm" key=${choice.value} aria-pressed=${detailUnit === choice.value ? 'true' : 'false'}
                onClick=${() => ctl.setUnit(choice.value)}>${choice.label}<//>`)}
          </div>`
        : html`<span class="grid-unit__label">단위: ${detailUnit === 1 ? '원' : '천원'}</span>`}
      <${Button} size="sm" kind="ghost" onClick=${copyTable}>엑셀로 복사<//>
    </div>`;
}

/** The text above the grid that says why an entry was refused: '2-1 수량: …'. */
function invalidText(quote, totals, invalid) {
  const at = locate(quote, invalid.line);
  if (!at) return null;
  const no = totals.groups[at.gi].no;
  if (at.kind === 'group') return `${no}번 그룹 ${GROUP_WORD[invalid.col] || ''}: ${invalid.message}`;
  if (at.row.kind === 'note') return `${no}번 그룹 설명 행: ${invalid.message}`;
  return `${no}-${totals.groups[at.gi].rows[at.ri].no} ${COL_WORD[invalid.col] || ''}: ${invalid.message}`;
}

/** The vnode of a line, reused when its view holds the same values as last time (Preact then skips the line). */
function lineVnode(cache, next, key, view, make) {
  const hit = cache.get(key);
  const entry = hit && sameView(hit.view, view) ? hit : { view, vnode: make() };
  next.set(key, entry);
  return entry.vnode;
}

/**
 * The tab "내역" of the open quote: toolbar, items grid, row menu. Goes to the cell a check points at
 * (state.focus with tab 'items': { groupId?, rowId?, field? }).
 * @returns {any}
 */
export function ItemsTab() {
  const v = useStore((s) => ({ open: s.open, focus: s.focus, settings: s.settings, mode: s.mode }));
  const ctlRef = useRef(null);
  if (!ctlRef.current) ctlRef.current = createController();
  const ctl = ctlRef.current;
  const [invalid, setInvalid] = useState(null);
  const [ticks, setTicks] = useState(() => new Set());
  const [menu, setMenu] = useState(null);
  const cache = useRef(new Map());
  const scroller = useRef(null);
  const pane = useRef(null);
  ctl.setInvalid = setInvalid;
  ctl.setTicks = setTicks;
  ctl.setMenu = setMenu;
  ctl.menu = menu;

  // Same arrays while the settings stay the same, so that the M/D lines are not drawn again for nothing.
  const rates = useMemo(() => ratesOf(v.settings), [v.settings]);
  const units = useMemo(() => unitsOf(v.settings), [v.settings]);

  // A cell asked for by the last action (new row, moved row, …) gets the focus once it is drawn.
  useLayoutEffect(() => {
    if (!ctl.want) return;
    const { line, col } = ctl.want;
    ctl.want = null;
    ctl.focusNow(line, col);
  });

  // The grid box fills the room left in the editor pane: after each drawing, and whenever the pane or a part of the
  // editor above this tab changes size (the window, a header line that wraps, a notice that shows).
  useLayoutEffect(() => fitHeight(scroller.current, pane));
  const hasQuote = Boolean(v.open);
  useEffect(() => {
    const el = scroller.current;
    const node = el && scrollParent(el);
    if (!node) return undefined;
    const observer = new ResizeObserver(() => fitHeight(scroller.current, pane));
    observer.observe(node);
    for (const child of node.children) if (!child.contains(el)) observer.observe(child);
    return () => observer.disconnect();
  }, [hasQuote]);

  // A check (or another screen) pointed at a cell of this tab.
  useEffect(() => {
    const target = v.focus;
    if (!target || target.tab !== 'items') return;
    store.set({ focus: null });
    ctl.focusTarget(target);
  }, [v.focus]);

  if (!v.open) return null;
  const { quote, totals, checks } = v.open;
  const editable = canEdit(quote);
  const folder = v.mode === 'folder';
  const detailUnit = totals.detailUnit;
  const marks = marksOf(checks);

  const lineIds = new Set();
  const lines = [];
  const next = new Map();
  quote.groups.forEach((group, gi) => {
    const tg = totals.groups[gi];
    const gKey = groupKey(group.id);
    const lumpRow = group.lump ? group.rows.find((row) => row.kind === 'item') || null : null;
    const gView = {
      id: group.id, no: tg.no, name: group.name, spec: group.spec, remark: group.remark, lump: group.lump,
      lumpPrice: lumpRow ? lumpRow.price : null, subtotalWon: tg.subtotalWon, detailUnit, editable,
      mark: mergeMarks(marks.get(gKey), lumpRow ? marks.get(rowKey(lumpRow.id)) : ''),
      invalidCol: invalid && invalid.line === gKey ? invalid.col : '',
      first: gi === 0, last: gi === quote.groups.length - 1,
    };
    lineIds.add(gKey);
    lines.push(lineVnode(cache.current, next, gKey, gView,
      () => html`<${GroupLine} key=${gKey} view=${gView} ctl=${ctl} />`));
    if (group.lump) return;
    group.rows.forEach((row, ri) => {
      const t = tg.rows[ri];
      const key = rowKey(row.id);
      const Line = LINE_OF_KIND[row.kind];
      if (!Line) return;
      lineIds.add(key);
      const view = {
        row, gno: tg.no, no: t.no, qtyMilli: t.qtyMilli, amountWon: t.amountWon, detailUnit, editable,
        mark: marks.get(key) || '', ticked: ticks.has(row.id),
        invalidCol: invalid && invalid.line === key ? invalid.col : '',
        rates: row.kind === 'md' ? rates : NONE,
      };
      lines.push(lineVnode(cache.current, next, key, view, () => html`<${Line} key=${key} view=${view} ctl=${ctl} />`));
    });
  });
  cache.current = next;

  const ticked = [...ticks].filter((id) => lineIds.has(rowKey(id)));
  const message = invalid && lineIds.has(invalid.line) ? invalidText(quote, totals, invalid) : null;
  const unitWord = detailUnit === 1 ? '원' : '천원';

  return html`
    <div class="grid-tab">
      <${Toolbar} ctl=${ctl} editable=${editable} folder=${folder} detailUnit=${detailUnit} ticked=${ticked} />
      ${message && html`
        <p class="grid-error" role="alert"><${Mark} kind="error" label="입력 오류" /><span>${message}</span></p>`}
      <div class="grid-scroll" ref=${scroller}>
        <table class="grid-table" aria-label="내역" ref=${(el) => { ctl.table = el; }}
          onKeyDown=${ctl.onKeyDown} onPaste=${ctl.onPaste} onFocusIn=${ctl.remember} onFocusOut=${ctl.onFocusOut}
          onMouseDown=${ctl.remember}>
          <colgroup>
            <col class="grid-w-tick" /><col class="grid-w-no" /><col class="grid-w-name" /><col class="grid-w-spec" />
            <col class="grid-w-qty" /><col class="grid-w-unit" /><col class="grid-w-price" /><col class="grid-w-amount" />
            <col class="grid-w-basis" /><col class="grid-w-remark" /><col class="grid-w-menu" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col"><span class="ui-sr-only">선택</span></th>
              <th scope="col">No</th>
              <th scope="col">품명</th>
              <th scope="col">사양</th>
              <th scope="col" class="grid-th-num">수량</th>
              <th scope="col">단위</th>
              <th scope="col" class="grid-th-num">단가 (${unitWord})</th>
              <th scope="col" class="grid-th-num">금액 (${unitWord})</th>
              <th scope="col">근거</th>
              <th scope="col">비고</th>
              <th scope="col"><span class="ui-sr-only">메뉴</span></th>
            </tr>
          </thead>
          <tbody>
            ${lines}
            ${quote.groups.length === 0 && html`
              <tr class="grid-empty">
                <td colspan="11">
                  ${editable
                    ? html`아직 내역이 없습니다. <b>+ 그룹</b>으로 갑지 한 줄을 만들고 <b>+ 품목</b>·<b>+ M/D 품목</b>으로
                      내역을 넣으세요. 엑셀에서 복사한 표를 붙여 넣어도 됩니다.`
                    : '내역이 없습니다.'}
                </td>
              </tr>`}
          </tbody>
        </table>
      </div>
      <datalist id=${UNITS_LIST}>${units.map((unit) => html`<option key=${unit} value=${unit}></option>`)}</datalist>
      ${menu && html`<${RowMenu} menu=${menu} ctl=${ctl} />`}
    </div>`;
}
