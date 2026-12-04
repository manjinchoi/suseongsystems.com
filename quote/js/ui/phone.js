// The phone screen (files mode on a window at most 720 px wide): open a work file, read the summary, make small
// corrections (names, quantities, prices, remarks, header fields, 特記事項) and save the file again. Real authoring
// stays on the PC: rows and groups are never added, removed or moved here, and there is no catalogue, no
// finalizing and no settings.
//
// While it is shown, <html> carries the class "ph-mode" (phone.css): controls 44 px high and 16 px text on the whole
// page, dialogs and messages included, so that phones neither need fingertip precision nor zoom into a field.
import { html, useEffect, useLayoutEffect, useRef, useState } from '../vendor/ui.js';
import { store, useStore } from './state.js';
import { edit, openQuoteFromFile, saveAsFile, undo } from './actions.js';
import { buildCustomerWorkbook } from './actions-output.js';
import { PaperSheets } from './paper.js';
import { Banner, Button, Empty, Field, Money, NumberInput, Tag, TextInput, commitPendingInput } from './widgets.js';
import { canEdit } from '../core/model.js';
import { HEADER_FIELDS, LABELS } from '../core/labels.js';
import { formatInt, milliToText, parseDecimal, parseMoney } from '../core/num.js';

const MODE_CLASS = 'ph-mode';
const HISTORY_KEY = 'ssQuotePhonePreview'; // marks the history entry of the open preview (the back key closes it)
const MD_PRICE_MARK = '{M/D단가}';
const STATUS_KIND = Object.freeze({ draft: 'neutral', review: 'warn', final: 'brand', imported: 'neutral' });

const TEXT = Object.freeze({
  title: '견적 작성',
  open: '파일 열기',
  emptyTitle: '열린 견적이 없습니다',
  empty: 'PC에서 저장한 견적 작업 파일(.json)을 열어 확인하고 고칠 수 있습니다.',
  pcOnly: '견적 목록, 작업 폴더 연결, 엑셀 붙여넣기는 PC 전용입니다.',
  final: '확정된 견적입니다. PC에서 개정을 시작해야 고칠 수 있습니다.',
  imported: '가져온 견적입니다. PC에서 복사해 새 견적으로 만드세요.',
  dirty: '저장 안 한 변경 있음',
  newQuote: '새 견적',
  noCustomer: '거래처 미입력',
  total: '合計金額',
  vat: 'VAT 별도',
  items: '내역',
  noGroups: '그룹이 없습니다.',
  noGroupName: '이름 없는 그룹',
  noRows: '품목이 없습니다.',
  lump: '일식',
  lumpNote: '그룹 전체가 금액 한 줄(1식)로 나갑니다.',
  header: '기본정보',
  notes: '特記事項',
  noNotes: '特記事項이 없습니다.',
  notesHint: '{M/D단가}는 M/D 단가로 바뀝니다.',
  undo: '되돌리기',
  preview: '미리보기',
  save: '파일로 저장',
  close: '닫기',
  fit: '폭 맞춤',
  actual: '100%',
  zoom: '배율',
  pinch: '두 손가락으로 벌려 확대할 수 있습니다.',
  previewWait: '미리보기를 만드는 중입니다…',
  previewFailed: '미리보기를 만들지 못했습니다. 닫고 다시 시도하세요.',
});

// The reasons of a refused number: the same rules and words as the items grid of the PC.
const MSG = Object.freeze({
  nan: '숫자가 아닙니다',
  range: '숫자가 너무 큽니다',
  qtyDecimals: '수량은 소수 셋째 자리까지 넣을 수 있습니다',
  daysDecimals: '일수는 소수 셋째 자리까지 넣을 수 있습니다',
  daysNegative: '일수는 0 이상으로 넣으세요',
  people: '인원은 0 이상의 정수로 넣으세요',
  thousandDecimals: '천원 단위에서는 소수 셋째 자리(원 단위)까지 넣을 수 있습니다',
  wonDecimals: '원 단위에서는 소수를 넣을 수 없습니다',
});

const NUMBER_COLS = Object.freeze(['qty', 'days', 'people', 'price']);

const cx = (...names) => names.filter(Boolean).join(' ');
const unitName = (detailUnit) => (detailUnit === 1 ? '원' : '천원');
const qtyText = (milli) => (Number.isSafeInteger(milli) ? milliToText(milli) : '');
const priceText = (won, detailUnit) => {
  if (!Number.isSafeInteger(won)) return '';
  return detailUnit === 1 ? formatInt(won) : milliToText(won);
};

/**
 * What was typed into a number field: { ok: true, value } (null when the field was emptied) or { ok: false, message }.
 * Quantities and days are milli-units; prices are typed in the detail unit and kept in whole won (in 천원, three
 * decimals are exactly the won). The rules of the items grid of the PC.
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

/** The row of the open quote with this id, as it is now (null when it is gone). */
function currentRow(rowId) {
  const { open } = store.get();
  if (!open) return null;
  for (const group of open.quote.groups) {
    const row = group.rows.find((r) => r.id === rowId);
    if (row) return row;
  }
  return null;
}

/** Errors and warnings that are neither fixed nor acknowledged, counted. */
function openCounts(checks) {
  let errors = 0;
  let warns = 0;
  for (const check of Array.isArray(checks) ? checks : []) {
    if (check.acked) continue;
    if (check.level === 'error') errors += 1;
    else if (check.level === 'warn') warns += 1;
  }
  return { errors, warns };
}

// ---------------------------------------------------------------------------------------------------------------------
// the summary

function SummaryCard({ open }) {
  const { quote, totals, checks, dirty } = open;
  const { header, meta } = quote;
  const counts = openCounts(checks);
  const costPct = totals.cost.enteredWon > 0 && typeof totals.cost.costPct === 'number' ? totals.cost.costPct : null;
  const facts = [
    TEXT.vat,
    costPct === null ? '' : `원가율 ${costPct.toFixed(1)}%`,
    `오류 ${counts.errors} · 경고 ${counts.warns}`,
  ].filter(Boolean).join(' · ');
  return html`
    <section class="ph-card" aria-labelledby="ph-card-title">
      <h2 class="ph-card__project" id="ph-card-title">${header.project || TEXT.newQuote}</h2>
      <p class="ph-card__sub">
        ${`${header.customer || TEXT.noCustomer} · R${meta.rev} · `}
        <${Tag} kind=${STATUS_KIND[meta.status] ?? 'neutral'} dashed=${meta.status === 'imported'}>
          ${LABELS.status[meta.status] ?? meta.status}
        <//>
      </p>
      <p class="ph-card__label">${TEXT.total}</p>
      <p class="ph-card__total"><${Money} won=${totals.totalWon} /><span class="ph-card__won">원</span></p>
      <p class="ph-card__facts">${facts}</p>
      ${dirty && html`<p class="ph-card__dirty">${TEXT.dirty}</p>`}
    </section>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// rows

/** A number field of a row: its reason under it when the last entry was refused. */
function NumberField({ label, value, editable, error, onInput, onCommit, suffix }) {
  const input = html`<${NumberInput} value=${value} disabled=${!editable} onInput=${onInput} onCommit=${onCommit} />`;
  return html`
    <${Field} label=${label} error=${error}>
      ${suffix ? html`<div class="ph-unit">${input}<span class="ph-unit__text">${suffix}</span></div>` : input}
    <//>`;
}

function TextField({ label, value, editable, onCommit }) {
  return html`
    <${Field} label=${label}>
      <${TextInput} value=${value} disabled=${!editable} onCommit=${onCommit} />
    <//>`;
}

function RowTop({ label, line, detailUnit }) {
  return html`
    <div class="ph-row__top">
      <span class="ph-row__no ui-num">${label}</span>
      <span class="ph-row__amount">금액 <${Money} won=${line ? line.amountWon : null} unit=${detailUnit} /></span>
    </div>`;
}

function ItemRow({ row, line, gno, ctx }) {
  const label = `${gno}-${line ? line.no : ''}`;
  const { editable, detailUnit } = ctx;
  return html`
    <div class="ph-row" role="group" aria-label=${`${label} ${row.name}`.trim()}>
      <${RowTop} label=${label} line=${line} detailUnit=${detailUnit} />
      <${TextField} label="품명" value=${row.name} editable=${editable} onCommit=${(text) => ctx.commitRow(row.id, 'name', text)} />
      <${TextField} label="사양" value=${row.spec} editable=${editable} onCommit=${(text) => ctx.commitRow(row.id, 'spec', text)} />
      <div class="ph-pair">
        <${NumberField} label="수량" value=${qtyText(row.qtyMilli)} editable=${editable} suffix=${row.unit}
          error=${ctx.errorOf(row.id, 'qty')} onInput=${() => ctx.clearError(row.id, 'qty')}
          onCommit=${(text) => ctx.commitRow(row.id, 'qty', text)} />
        <${NumberField} label=${`단가 (${unitName(detailUnit)})`} value=${priceText(row.price, detailUnit)}
          editable=${editable} error=${ctx.errorOf(row.id, 'price')} onInput=${() => ctx.clearError(row.id, 'price')}
          onCommit=${(text) => ctx.commitRow(row.id, 'price', text)} />
      </div>
      <${TextField} label="비고" value=${row.remark} editable=${editable} onCommit=${(text) => ctx.commitRow(row.id, 'remark', text)} />
    </div>`;
}

function MdRow({ row, line, gno, ctx }) {
  const label = `${gno}-${line ? line.no : ''}`;
  const { editable, detailUnit } = ctx;
  const qty = line ? qtyText(line.qtyMilli) : '';
  return html`
    <div class="ph-row" role="group" aria-label=${`${label} ${row.name}`.trim()}>
      <${RowTop} label=${label} line=${line} detailUnit=${detailUnit} />
      <${TextField} label="품명" value=${row.name} editable=${editable} onCommit=${(text) => ctx.commitRow(row.id, 'name', text)} />
      <div class="ph-pair">
        <${NumberField} label="인원" value=${row.people === null ? '' : String(row.people)} editable=${editable}
          suffix="인" error=${ctx.errorOf(row.id, 'people')} onInput=${() => ctx.clearError(row.id, 'people')}
          onCommit=${(text) => ctx.commitRow(row.id, 'people', text)} />
        <${NumberField} label="일수" value=${qtyText(row.daysMilli)} editable=${editable} suffix="일"
          error=${ctx.errorOf(row.id, 'days')} onInput=${() => ctx.clearError(row.id, 'days')}
          onCommit=${(text) => ctx.commitRow(row.id, 'days', text)} />
      </div>
      <div class="ph-pair">
        <${Field} label="수량">
          <span class="ph-ro ui-num">${qty === '' ? '—' : `${qty} M/D`}</span>
        <//>
        <${NumberField} label=${`단가 (${unitName(detailUnit)})`} value=${priceText(row.price, detailUnit)}
          editable=${editable} error=${ctx.errorOf(row.id, 'price')} onInput=${() => ctx.clearError(row.id, 'price')}
          onCommit=${(text) => ctx.commitRow(row.id, 'price', text)} />
      </div>
      <${TextField} label="비고" value=${row.remark} editable=${editable} onCommit=${(text) => ctx.commitRow(row.id, 'remark', text)} />
    </div>`;
}

function NoteRow({ row, gno, ctx }) {
  return html`
    <div class="ph-row ph-row--note" role="group" aria-label=${`${gno}번 그룹 설명 행`}>
      <${TextField} label="설명" value=${row.text} editable=${ctx.editable}
        onCommit=${(text) => ctx.commitRow(row.id, 'text', text)} />
    </div>`;
}

const ROW_OF_KIND = Object.freeze({ item: ItemRow, md: MdRow, note: NoteRow });

// ---------------------------------------------------------------------------------------------------------------------
// groups

function LumpBody({ group, ctx }) {
  const row = group.rows.find((r) => r.kind === 'item');
  if (!row) return null;
  return html`
    <div class="ph-lump">
      <p class="ph-lump__note">${TEXT.lumpNote}</p>
      <${NumberField} label=${`금액 (${unitName(ctx.detailUnit)})`} value=${priceText(row.price, ctx.detailUnit)}
        editable=${ctx.editable} error=${ctx.errorOf(row.id, 'price')} onInput=${() => ctx.clearError(row.id, 'price')}
        onCommit=${(text) => ctx.commitRow(row.id, 'price', text)} />
    </div>`;
}

function GroupCard({ group, line, open, onToggle, ctx }) {
  const no = line ? line.no : '';
  const bodyId = `ph-group-${group.id}`;
  const lines = line ? line.rows : [];
  return html`
    <section class=${cx('ph-group', open && 'is-open')}>
      <h3 class="ph-group__h">
        <button type="button" class="ph-group__head" aria-expanded=${open ? 'true' : 'false'}
          aria-controls=${open ? bodyId : undefined} onClick=${onToggle}>
          <span class="ph-group__no ui-num">${no}</span>
          <span class="ph-group__name">${group.name || TEXT.noGroupName}</span>
          ${group.lump && html`<${Tag} class="ph-group__lump">${TEXT.lump}<//>`}
          <${Money} class="ph-group__sum" won=${line ? line.subtotalWon : null} unit=${ctx.detailUnit} />
          <span class="ph-chev" aria-hidden="true"></span>
        </button>
      </h3>
      ${open && html`
        <div class="ph-group__body" id=${bodyId}>
          ${group.spec && html`<p class="ph-group__spec">${group.spec}</p>`}
          ${group.lump
            ? html`<${LumpBody} group=${group} ctx=${ctx} />`
            : group.rows.length === 0
              ? html`<p class="ph-none">${TEXT.noRows}</p>`
              : html`
                <div class="ph-rows">
                  ${group.rows.map((row, ri) => {
                    const Row = ROW_OF_KIND[row.kind];
                    return Row ? html`<${Row} key=${row.id} row=${row} line=${lines[ri]} gno=${no} ctx=${ctx} />` : null;
                  })}
                </div>`}
        </div>`}
    </section>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// header fields and 特記事項

function changeNote(index, text) {
  const { open } = store.get();
  if (!open) return;
  edit({ type: 'setNotes', notes: open.quote.notes.map((line, i) => (i === index ? text : line)) });
}

function HeaderCard({ quote, open, onToggle, editable }) {
  const bodyId = 'ph-header-body';
  const { notes } = quote;
  return html`
    <section class=${cx('ph-group', 'ph-header', open && 'is-open')}>
      <h2 class="ph-group__h">
        <button type="button" class="ph-group__head" aria-expanded=${open ? 'true' : 'false'}
          aria-controls=${open ? bodyId : undefined} onClick=${onToggle}>
          <span class="ph-group__name">${TEXT.header}</span>
          <span class="ph-group__sub">견적일 ${quote.header.date || '-'}</span>
          <span class="ph-chev" aria-hidden="true"></span>
        </button>
      </h2>
      ${open && html`
        <div class="ph-group__body" id=${bodyId}>
          ${HEADER_FIELDS.map((field) => {
            const isDate = field === 'date';
            return html`
              <${Field} key=${field} label=${LABELS.header[field]}>
                <${TextInput} type=${isDate ? 'date' : 'text'} value=${quote.header[field]} disabled=${!editable}
                  onCommit=${(text) => edit({ type: 'setHeader', field, value: isDate ? text : text.trim() })} />
              <//>`;
          })}
          <div class="ph-notes" role="group" aria-labelledby="ph-notes-title">
            <h3 class="ph-notes__title" id="ph-notes-title">${TEXT.notes}</h3>
            ${notes.length === 0
              ? html`<p class="ph-none">${TEXT.noNotes}</p>`
              : html`
                <ol class="ph-notes__list">
                  ${notes.map((line, index) => html`
                    <li class="ph-notes__line" key=${index}>
                      <span class="ph-notes__no ui-num" aria-hidden="true">${index + 1}</span>
                      <${TextInput} value=${line} disabled=${!editable} ariaLabel=${`${TEXT.notes} ${index + 1}`}
                        onCommit=${(text) => changeNote(index, text)} />
                    </li>`)}
                </ol>`}
            ${notes.some((line) => line.includes(MD_PRICE_MARK)) && html`<p class="ph-hint">${TEXT.notesHint}</p>`}
          </div>
        </div>`}
    </section>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// the open quote

function QuoteView({ open, onPreview }) {
  const { quote, totals } = open;
  const editable = canEdit(quote);
  const detailUnit = totals.detailUnit;
  const [expanded, setExpanded] = useState(() => new Set());
  const [headerOpen, setHeaderOpen] = useState(false);
  // The last refused number: its reason shows under its field until the quote changes or the field is typed in.
  const [refused, setRefused] = useState(null);
  const saving = useRef(false);

  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const toggle = (id) => setExpanded((cur) => {
    const next = new Set(cur);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const ctx = {
    editable,
    detailUnit,
    errorOf: (rowId, col) => (refused && refused.quote === quote && refused.rowId === rowId && refused.col === col
      ? refused.message : ''),
    clearError: (rowId, col) => setRefused((cur) => (cur && cur.rowId === rowId && cur.col === col ? null : cur)),
    commitRow(rowId, col, text) {
      const s = store.get();
      const row = currentRow(rowId);
      if (!s.open || !row) return;
      if (!NUMBER_COLS.includes(col)) {
        const value = col === 'text' ? text.replace(/\s+$/, '') : text.trim();
        edit({ type: 'setRow', rowId, patch: { [col]: value } });
        return;
      }
      const read = readNumber(col, text, s.open.quote.pricing.detailUnit);
      if (!read.ok) {
        setRefused({ quote: s.open.quote, rowId, col, message: read.message });
        return;
      }
      let patch;
      if (col === 'qty') patch = { qtyMilli: read.value };
      else if (col === 'days') patch = { daysMilli: read.value };
      else if (col === 'people') patch = { people: read.value };
      else patch = { price: read.value };
      // Without the company settings the new price cannot be matched to a named M/D rate (as on the PC in files mode).
      if (col === 'price' && row.kind === 'md' && read.value !== row.price) patch.mdRateName = '';
      setRefused(null);
      edit({ type: 'setRow', rowId, patch });
    },
  };

  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    try {
      await saveAsFile();
    } finally {
      saving.current = false;
    }
  };

  return html`
    <main class="ph-main">
      <${SummaryCard} open=${open} />
      ${!editable && html`
        <${Banner} kind="warn">${quote.meta.status === 'imported' ? TEXT.imported : TEXT.final}<//>`}
      <section class="ph-sec" aria-labelledby="ph-items-title">
        <div class="ph-sec__head">
          <h2 class="ph-sec__title" id="ph-items-title">${TEXT.items}</h2>
          <span class="ph-sec__unit">단위: ${unitName(detailUnit)}</span>
        </div>
        ${quote.groups.length === 0
          ? html`<p class="ph-none">${TEXT.noGroups}</p>`
          : html`
            <div class="ph-groups">
              ${quote.groups.map((group, gi) => html`
                <${GroupCard} key=${group.id} group=${group} line=${totals.groups[gi]} open=${expanded.has(group.id)}
                  onToggle=${() => toggle(group.id)} ctx=${ctx} />`)}
            </div>`}
      </section>
      <${HeaderCard} quote=${quote} open=${headerOpen} onToggle=${() => setHeaderOpen((on) => !on)}
        editable=${editable} />
      <p class="ph-note">${TEXT.pcOnly}</p>
    </main>
    <div class="ph-bar">
      <${Button} disabled=${!editable || open.undo.length === 0} onClick=${() => undo()}>${TEXT.undo}<//>
      <${Button} onClick=${onPreview}>${TEXT.preview}<//>
      <${Button} kind="primary" onClick=${save}>${TEXT.save}<//>
    </div>`;
}

function Welcome() {
  return html`
    <main class="ph-main">
      <${Empty} title=${TEXT.emptyTitle} class="ph-empty">
        <p class="ph-empty__text">${TEXT.empty}</p>
      <//>
      <p class="ph-note">${TEXT.pcOnly}</p>
    </main>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// the preview

function Preview({ preview, zoom, onZoom, onClose }) {
  const heading = useRef(null);
  // A screen reader starts reading at the new screen's title.
  useLayoutEffect(() => {
    if (heading.current) heading.current.focus({ preventScroll: true });
  }, []);
  let body;
  if (preview.failed) body = html`<p class="ph-preview__fail" role="alert">${TEXT.previewFailed}</p>`;
  else if (!preview.workbook) body = html`<p class="ph-preview__wait" role="status">${TEXT.previewWait}</p>`;
  else {
    body = html`
      <div class=${cx('ph-paper', zoom !== 'fit' && 'is-actual')}>
        <${PaperSheets} workbook=${preview.workbook} zoom=${zoom} />
      </div>`;
  }
  return html`
    <div class="ph-preview">
      <header class="ph-top ph-top--preview">
        <h1 class="ph-top__title" tabindex="-1" ref=${heading}>${TEXT.preview}</h1>
        <${Button} kind="ghost" onClick=${onClose}>${TEXT.close}<//>
      </header>
      <div class="ph-preview__tools">
        <div class="ph-zoom" role="group" aria-label=${TEXT.zoom}>
          <${Button} aria-pressed=${zoom === 'fit' ? 'true' : 'false'} onClick=${() => onZoom('fit')}>${TEXT.fit}<//>
          <${Button} aria-pressed=${zoom === 1 ? 'true' : 'false'} onClick=${() => onZoom(1)}>${TEXT.actual}<//>
        </div>
        <p class="ph-preview__hint">${TEXT.pinch}</p>
      </div>
      ${body}
    </div>`;
}

/**
 * Another file opened: a fresh view (groups closed, top of the page). Edits on the phone never change the id, the
 * status or the revision, so these three tell the files apart.
 */
const viewKey = (quote) => `${quote.id}:${quote.meta.status}:${quote.meta.rev}`;

const previewInHistory = () => Boolean(window.history.state && window.history.state[HISTORY_KEY]);

/**
 * The phone screen: top bar (견적 작성, 파일 열기); with a quote open its summary card, the groups as cards that open
 * into small forms of their rows, the header fields with the 特記事項 lines, and the buttons 되돌리기, 미리보기 and
 * 파일로 저장 at the bottom. The preview shows the customer documents across the screen; 닫기 or the back key of the
 * phone returns.
 * @returns {any}
 */
export function PhoneApp() {
  const open = useStore((s) => s.open);
  const [preview, setPreview] = useState(null); // null, or { workbook: object|null, failed: boolean }
  const [zoom, setZoom] = useState('fit');
  const seq = useRef(0); // a newer preview (or closing it) makes the result of an older one useless
  const previewOn = useRef(false); // set at once, so that a quick second tap does not open a second preview
  // Where the page was (and what had the focus) before the preview, to return there when it closes.
  const scroll = useRef({ back: 0, restore: false, top: false, opener: null });
  const showing = Boolean(preview && open);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add(MODE_CLASS);
    return () => root.classList.remove(MODE_CLASS);
  }, []);

  // Changes that are not saved yet: the browser asks before the page goes (the PC editor does the same).
  useEffect(() => {
    const onBeforeUnload = (event) => {
      const current = store.get().open;
      if (!current || !current.dirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const close = () => {
    seq.current += 1;
    previewOn.current = false;
    scroll.current.restore = true;
    setPreview(null);
  };

  // The back key of the phone closes the preview instead of leaving the program.
  useEffect(() => {
    if (!showing) return undefined;
    const onPop = () => {
      if (!previewInHistory()) close();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [showing]);

  useLayoutEffect(() => {
    if (showing && scroll.current.top) {
      scroll.current.top = false;
      window.scrollTo(0, 0);
    } else if (!showing && scroll.current.restore) {
      scroll.current.restore = false;
      window.scrollTo(0, scroll.current.back);
      const { opener } = scroll.current;
      scroll.current.opener = null;
      if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
    }
  }, [showing]);

  const openPreview = async () => {
    if (previewOn.current) return;
    previewOn.current = true;
    commitPendingInput();
    seq.current += 1;
    const mine = seq.current;
    scroll.current = { back: window.scrollY, restore: false, top: true, opener: document.activeElement };
    setZoom('fit');
    setPreview({ workbook: null, failed: false });
    try {
      window.history.pushState({ ...window.history.state, [HISTORY_KEY]: true }, '');
    } catch {
      // Without the history entry the back key leaves the page as usual; 닫기 still works.
    }
    let workbook = null;
    let failed = false;
    try {
      workbook = await buildCustomerWorkbook({ includeSeal: false });
      failed = !workbook;
    } catch {
      failed = true;
    }
    if (mine === seq.current) setPreview({ workbook, failed });
  };

  const requestClose = () => {
    if (previewInHistory()) window.history.back(); // the popstate above closes the preview
    else close();
  };

  return html`
    <div class="ph-app">
      <div class="ph-screen" hidden=${showing}>
        <header class="ph-top">
          <h1 class="ph-top__title">${TEXT.title}</h1>
          <${Button} kind="ghost" onClick=${() => openQuoteFromFile()}>${TEXT.open}<//>
        </header>
        ${open
          ? html`<${QuoteView} key=${viewKey(open.quote)} open=${open} onPreview=${openPreview} />`
          : html`<${Welcome} />`}
      </div>
      ${showing && html`<${Preview} preview=${preview} zoom=${zoom} onZoom=${setZoom} onClose=${requestClose} />`}
    </div>`;
}
