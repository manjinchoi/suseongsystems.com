// The tab "기본정보": the eight header fields of the cover, the mark-up rates (안전관리비 optional), the unit of the
// detail sheet, the tail lines switch and the 特記事項 lines. Every input is disabled while the quote cannot be changed.
import { html, useEffect, useRef, useState } from '../vendor/ui.js';
import { store, useStore } from './state.js';
import { edit } from './actions.js';
import { Button, Checkbox, Field, NumberInput, Select, TextInput } from './widgets.js';
import { canEdit } from '../core/model.js';
import { HEADER_FIELDS, LABELS } from '../core/labels.js';
import { parseDecimal } from '../core/num.js';

const RATE_MAX_MILLI = 100_000; // 100 %
const RATE_ERROR = '0~100 사이의 숫자를 넣으세요. 소수는 셋째 자리까지 됩니다.';
const NOTE_HINT = '{M/D단가}는 M/D 단가로 바뀝니다.';
const WIDE_FIELDS = Object.freeze(['project']);
const DETAIL_UNIT_OPTIONS = Object.freeze([{ value: 1000, label: '천원' }, { value: 1, label: '원' }]);

const fieldId = (key) => `ed-h-${key}`;
const noteId = (index) => `ed-note-${index}`;

/** One text field of the cover header. */
function HeaderField({ field, value, disabled }) {
  const isDate = field === 'date';
  return html`
    <${Field} label=${LABELS.header[field]} class=${WIDE_FIELDS.includes(field) ? 'ed-form__wide' : ''}>
      <${TextInput} id=${fieldId(field)} type=${isDate ? 'date' : 'text'} value=${value} disabled=${disabled}
        onCommit=${(text) => edit({ type: 'setHeader', field, value: isDate ? text : text.trim() })} />
    <//>`;
}

/**
 * A mark-up rate in percent: 0 to 100 with up to three decimals; a refused text shows why at the field. An
 * `optional` rate may be left empty: that stores null (the quote has no such line).
 */
function RateField({ label, id, rate, patchKey, disabled, optional = false, hint = '' }) {
  const [error, setError] = useState('');
  const commit = (text) => {
    if (optional && text.trim() === '') {
      setError('');
      edit({ type: 'setPricing', patch: { [patchKey]: null } });
      return;
    }
    const parsed = parseDecimal(text, 3);
    if (!parsed.ok || parsed.milli < 0 || parsed.milli > RATE_MAX_MILLI) {
      setError(RATE_ERROR);
      return;
    }
    setError('');
    edit({ type: 'setPricing', patch: { [patchKey]: parsed.milli / 1000 } });
  };
  return html`
    <${Field} label=${label} error=${error} hint=${hint}>
      <${NumberInput} id=${id} value=${typeof rate === 'number' ? String(rate) : ''} disabled=${disabled}
        onCommit=${commit} />
    <//>`;
}

/** The 特記事項 lines: one field per line, add, remove, move up and down. */
function NotesEditor({ notes, disabled, focusLine, onFocused, requestFocus }) {
  const addButton = useRef(null);
  useEffect(() => {
    if (focusLine === null) return;
    const target = document.getElementById(noteId(focusLine)) || addButton.current;
    if (target) target.focus();
    onFocused();
  }, [focusLine]);
  const setNotes = (next) => edit({ type: 'setNotes', notes: next });
  const change = (index, text) => setNotes(notes.map((line, i) => (i === index ? text : line)));
  const remove = (index) => setNotes(notes.filter((_, i) => i !== index));
  const move = (index, dir) => {
    const next = [...notes];
    [next[index], next[index + dir]] = [next[index + dir], next[index]];
    setNotes(next);
  };
  return html`
    <div class="ed-notes" role="group" aria-labelledby="ed-notes-title">
      <div class="ed-notes__head">
        <h3 class="ed-section-title" id="ed-notes-title">特記事項</h3>
        <span class="ui-small ui-muted">${NOTE_HINT}</span>
      </div>
      ${notes.length === 0 && html`<p class="ui-small ui-muted">特記事項이 없습니다.</p>`}
      <ol class="ed-notes__list">
        ${notes.map((line, index) => html`
          <li class="ed-notes__row" key=${index}>
            <span class="ed-notes__no ui-num" aria-hidden="true">${index + 1}</span>
            <${TextInput} id=${noteId(index)} value=${line} disabled=${disabled}
              ariaLabel=${`特記事項 ${index + 1}번째 줄`} onCommit=${(text) => change(index, text)} />
            <${Button} size="sm" kind="ghost" disabled=${disabled || index === 0}
              ariaLabel=${`${index + 1}번째 줄 위로`} onClick=${() => move(index, -1)}>↑<//>
            <${Button} size="sm" kind="ghost" disabled=${disabled || index === notes.length - 1}
              ariaLabel=${`${index + 1}번째 줄 아래로`} onClick=${() => move(index, 1)}>↓<//>
            <${Button} size="sm" kind="ghost" disabled=${disabled}
              ariaLabel=${`${index + 1}번째 줄 지우기`} onClick=${() => remove(index)}>지우기<//>
          </li>`)}
      </ol>
      <div>
        <button type="button" class="ui-btn ui-btn--default ui-btn--sm" ref=${addButton} disabled=${disabled}
          onClick=${() => {
            setNotes([...notes, '']);
            requestFocus(notes.length);
          }}>+ 줄 추가</button>
      </div>
    </div>`;
}

/**
 * The tab "기본정보" of the open quote. Goes to the field a check points at (state.focus with tab 'header':
 * a header key, or 'notes').
 * @returns {any}
 */
export function HeaderTab() {
  const v = useStore((s) => ({
    quote: s.open ? s.open.quote : null, focus: s.focus, safetyDefault: s.settings?.rates?.safety ?? null,
  }));
  const [focusLine, setFocusLine] = useState(null);

  // A check pointed at a field of this tab.
  useEffect(() => {
    const { focus } = v;
    if (!focus || focus.tab !== 'header') return;
    store.set({ focus: null });
    if (focus.field === 'notes') {
      setFocusLine(0);
      return;
    }
    const target = document.getElementById(fieldId(focus.field));
    if (target) {
      target.focus();
      target.scrollIntoView({ block: 'center' });
    }
  }, [v.focus]);

  if (!v.quote) return null;
  const { quote } = v;
  const disabled = !canEdit(quote);
  const { pricing } = quote;
  const safetyHint = `비워 두면 안전관리비 줄이 없습니다.${
    typeof v.safetyDefault === 'number' ? ` 설정 기본값 ${v.safetyDefault}%` : ''}`;
  return html`
    <div class="ed-tab-body ed-header">
      <section class="ed-section" aria-labelledby="ed-header-title">
        <h3 class="ed-section-title" id="ed-header-title">견적 머리</h3>
        <div class="ed-form">
          ${HEADER_FIELDS.map((field) => html`
            <${HeaderField} key=${field} field=${field} value=${quote.header[field]} disabled=${disabled} />`)}
        </div>
      </section>
      <section class="ed-section" aria-labelledby="ed-pricing-title">
        <h3 class="ed-section-title" id="ed-pricing-title">요율 · 내역서</h3>
        <div class="ed-form ed-form--4">
          <${RateField} label="관리비 (%)" id="ed-h-mgmtRate" rate=${pricing.mgmtRate} patchKey="mgmtRate"
            disabled=${disabled} />
          <${RateField} label="기업이윤 (%)" id="ed-h-profitRate" rate=${pricing.profitRate} patchKey="profitRate"
            disabled=${disabled} />
          <${RateField} label="안전관리비 (%)" id="ed-h-safetyRate" rate=${pricing.safetyRate} patchKey="safetyRate"
            disabled=${disabled} optional hint=${safetyHint} />
          <${Field} label="내역서 단위">
            <${Select} value=${pricing.detailUnit} options=${DETAIL_UNIT_OPTIONS} disabled=${disabled}
              onChange=${(unit) => edit({ type: 'setPricing', patch: { detailUnit: unit } })} />
          <//>
        </div>
        <${Checkbox} checked=${pricing.tailRows} disabled=${disabled} label="내역서 끝에 관리비·이윤·조정 줄 넣기"
          onChange=${(checked) => edit({ type: 'setPricing', patch: { tailRows: checked } })} />
      </section>
      <section class="ed-section">
        <${NotesEditor} notes=${quote.notes} disabled=${disabled} focusLine=${focusLine}
          onFocused=${() => setFocusLine(null)} requestFocus=${setFocusLine} />
      </section>
    </div>`;
}
