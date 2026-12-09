// The first setup (처음 설정): six steps that write 설정.json, shown while the work folder has no usable settings.
// The form pieces are exported for the settings dialog (ui/settings.js), which shows the same fields in one
// scrolling form. There are no company numbers in code: rates, the adjust rule and M/D prices start empty.
import { html, useEffect, useRef, useState } from '../vendor/ui.js';
import { useStore } from './state.js';
import {
  chooseSealPicture, picturesFromWorkbook, registerSeal, reloadSettings, removeSeal, saveSettings, showDialog,
  startNewSetup,
} from './actions.js';
import { Banner, Button, Checkbox, Field, NumberInput, Select, TextArea, TextInput } from './widgets.js';
import { COMPANY_PUBLIC, LABELS, UNIT_DEFAULTS } from '../config.js';
import { defaultSettings } from '../core/model.js';
import { formatInt, milliToText, parseDecimal, parseMoney } from '../core/num.js';
import { loadSeal } from '../store/seal.js';

const ADJUST_MODES = ['round', 'floor', 'ceil', 'none'];
const ADJUST_UNITS = [1000, 10000, 100000, 1000000];
const MAX_PCT_MILLI = 100_000;
const MD_RATE_KEYS = ['name', 'price'];

/** The steps of the first setup, in this order. */
const STEPS = [
  { id: 'company', label: '회사 정보', note: '견적서 갑지에 들어가는 회사 정보입니다.' },
  {
    id: 'rates',
    label: '요율·조정',
    note: '새 견적에 미리 들어가는 관리비·기업이윤 요율과 합계 금액을 맞추는 방식입니다. 견적마다 바꿀 수 있습니다.',
  },
  { id: 'texts', label: '기본 문구', note: '새 견적에 미리 채워지는 문구입니다. 비워 두어도 됩니다.' },
  { id: 'md', label: 'M/D 단가', note: '인건비 품목(투입 인원 × 일수)에 쓰는 하루 단가입니다. 하나 이상 등록하세요.' },
  {
    id: 'lists',
    label: '내부 용어·협력사명',
    note: '고객에게 나가는 문서에 들어가면 안 되는 말입니다. 내보내기 전 점검에서 찾아 알려 줍니다.',
  },
  { id: 'approver', label: '확정자·직인', note: '견적을 확정할 사람과, 확정한 견적에 찍을 직인입니다.' },
];

/** Names of the form fields in the "채워야 할 항목" line. */
const ERROR_LABELS = {
  'company.name': '회사 이름',
  mgmt: '관리비 요율',
  profit: '기업이윤 요율',
  safety: '안전관리비 기본 요율',
  adjustMode: '조정 방식',
  adjustUnit: '조정 단위',
  mdRates: 'M/D 단가',
  approver: '확정자 이름',
  okPct: '적정 기준',
  floorPct: '하한 기준',
};

// ---------------------------------------------------------------------------------------------------------
// the form model (strings as typed; turned into Settings by settingsFromForm)

let mdRowSeq = 0;

function emptyMdRow() {
  mdRowSeq += 1;
  return { key: `md-${mdRowSeq}`, name: '', price: '', extra: {} };
}

/** Entries of a record that the form does not edit (kept as they are when the settings are written back). */
function extrasOf(record, known) {
  const out = {};
  for (const key of Object.keys(record)) {
    if (key !== '__proto__' && !known.includes(key)) out[key] = record[key];
  }
  return out;
}

/** A percent as the form shows it: 3 -> '3', 2.5 -> '2.5', null -> ''. */
function pctText(value) {
  return typeof value === 'number' && Number.isFinite(value) ? milliToText(Math.round(value * 1000), { group: false }) : '';
}

/** A list typed with commas or line breaks -> trimmed, non-empty names. */
function listOf(text) {
  return String(text ?? '').split(/[,\n]/).map((part) => part.trim()).filter((part) => part !== '');
}

const isFilledMdRow = (row) => row.name.trim() !== '' || row.price.trim() !== '';

/**
 * The form of the setup and of the settings dialog, filled from settings (or from the defaults with the public
 * company facts when there are none yet).
 * @param {object|null} settings  normalised settings
 * @param {string} [userName]  becomes the approver when the settings name none
 * @returns {object} the form state
 */
export function formFromSettings(settings, userName = '') {
  const s = settings || defaultSettings(COMPANY_PUBLIC);
  const mdRates = s.mdRates.map((rate) => ({
    ...emptyMdRow(), name: rate.name, price: formatInt(rate.price), extra: extrasOf(rate, MD_RATE_KEYS),
  }));
  return {
    company: {
      name: s.company.name, ceo: s.company.ceo, address: s.company.address, tel: s.company.tel, fax: s.company.fax,
    },
    mgmt: pctText(s.rates.mgmt),
    profit: pctText(s.rates.profit),
    safety: pctText(s.rates.safety),
    adjustMode: s.adjust ? s.adjust.mode : '',
    adjustUnit: s.adjust ? s.adjust.unit : '',
    detailUnit: s.detailUnit === 1 ? 1 : 1000,
    tailRows: s.tailRows === true,
    validity: s.defaults.validity,
    payment: s.defaults.payment,
    delivery: s.defaults.delivery,
    place: s.defaults.place,
    notes: [...s.defaults.notes],
    mdRates: mdRates.length > 0 ? mdRates : [emptyMdRow()],
    units: s.units.join(', '),
    okPct: pctText(s.thresholds.ok),
    floorPct: pctText(s.thresholds.floor),
    internalTerms: s.internalTerms.join(', '),
    partnerNames: s.partnerNames.join(', '),
    approver: s.approver !== '' ? s.approver : String(userName ?? '').trim(),
  };
}

function rateProblem(text, label) {
  const parsed = parseDecimal(text, 3);
  if (!parsed.ok) {
    if (parsed.reason === 'empty') return `${label} 요율을 입력하세요`;
    if (parsed.reason === 'decimals') return '소수점 아래 셋째 자리까지 입력할 수 있습니다';
    if (parsed.reason === 'nan') return '숫자로 입력하세요';
    return '0에서 100 사이로 입력하세요';
  }
  return parsed.milli < 0 || parsed.milli > MAX_PCT_MILLI ? '0에서 100 사이로 입력하세요' : null;
}

function optionalPctProblem(text) {
  if (String(text ?? '').trim() === '') return null;
  const parsed = parseDecimal(text, 3);
  if (!parsed.ok) return parsed.reason === 'decimals' ? '소수점 아래 셋째 자리까지 입력할 수 있습니다' : '0에서 100 사이의 숫자로 입력하세요';
  return parsed.milli < 0 || parsed.milli > MAX_PCT_MILLI ? '0에서 100 사이로 입력하세요' : null;
}

function moneyProblem(text) {
  const parsed = parseMoney(text);
  if (!parsed.ok) {
    if (parsed.reason === 'empty') return '단가를 입력하세요';
    if (parsed.reason === 'decimals') return '원 단위 정수로 입력하세요';
    if (parsed.reason === 'range') return '금액이 너무 큽니다';
    return '금액을 숫자로 입력하세요';
  }
  return parsed.value > 0 ? null : '0보다 큰 금액을 입력하세요';
}

/**
 * What is wrong with the form, by field: 'company.name', 'mgmt', 'profit', 'adjustMode', 'adjustUnit', 'mdRates',
 * 'md.<row key>.name', 'md.<row key>.price', 'approver' and, with `full` (the settings dialog), 'safety', 'okPct'
 * and 'floorPct'. Messages are Korean.
 * @param {object} form
 * @param {{full?: boolean}} [options]
 * @returns {Object<string, string>}
 */
export function formErrors(form, { full = false } = {}) {
  const errors = {};
  const add = (key, message) => {
    if (message) errors[key] = message;
  };
  if (form.company.name.trim() === '') add('company.name', '회사 이름을 입력하세요');
  add('mgmt', rateProblem(form.mgmt, '관리비'));
  add('profit', rateProblem(form.profit, '기업이윤'));
  if (!ADJUST_MODES.includes(form.adjustMode)) add('adjustMode', '조정 방식을 고르세요');
  else if (form.adjustMode !== 'none' && !ADJUST_UNITS.includes(form.adjustUnit)) add('adjustUnit', '조정 단위를 고르세요');
  const filled = form.mdRates.filter(isFilledMdRow);
  if (filled.length === 0) add('mdRates', 'M/D 단가를 하나 이상 등록하세요');
  const names = new Set();
  for (const row of filled) {
    const name = row.name.trim();
    if (name === '') add(`md.${row.key}.name`, '이름을 입력하세요');
    else if (names.has(name)) add(`md.${row.key}.name`, '같은 이름이 이미 있습니다');
    names.add(name);
    add(`md.${row.key}.price`, moneyProblem(row.price));
  }
  if (form.approver.trim() === '') add('approver', '확정자 이름을 입력하세요');
  if (full) {
    add('safety', optionalPctProblem(form.safety));
    add('okPct', optionalPctProblem(form.okPct));
    add('floorPct', optionalPctProblem(form.floorPct));
    if (!errors.okPct && !errors.floorPct && form.okPct.trim() !== '' && form.floorPct.trim() !== ''
      && parseDecimal(form.okPct, 3).milli > parseDecimal(form.floorPct, 3).milli) {
      add('floorPct', '하한은 적정 기준과 같거나 커야 합니다');
    }
  }
  return errors;
}

/**
 * The step of the first setup an error key belongs to.
 * @param {string} key
 * @returns {string} a step id, or 'other'
 */
function stepOfError(key) {
  if (key.startsWith('company.')) return 'company';
  if (['mgmt', 'profit', 'safety', 'adjustMode', 'adjustUnit'].includes(key)) return 'rates';
  if (key === 'mdRates' || key.startsWith('md.')) return 'md';
  if (key === 'approver') return 'approver';
  return 'other';
}

/**
 * The names of the fields behind some error keys, each once: '관리비 요율, M/D 단가'.
 * @param {string[]} keys
 * @returns {string}
 */
export function errorLabels(keys) {
  const labels = keys.map((key) => (key.startsWith('md.') ? ERROR_LABELS.mdRates : ERROR_LABELS[key] || key));
  return [...new Set(labels)].join(', ');
}

function pctValue(text) {
  const parsed = parseDecimal(text, 3);
  return parsed.ok ? parsed.milli / 1000 : null;
}

/**
 * Settings from a form that formErrors() finds nothing wrong with. Everything the form does not edit is taken over
 * from `base` (including keys this version does not know).
 * @param {object} form
 * @param {object|null} base  the settings the form was filled from
 * @returns {object} settings (not yet normalised)
 */
export function settingsFromForm(form, base) {
  const out = structuredClone(base || defaultSettings(COMPANY_PUBLIC));
  const text = (value) => String(value ?? '').trim();
  out.company = {
    ...out.company,
    name: text(form.company.name),
    ceo: text(form.company.ceo),
    address: text(form.company.address),
    tel: text(form.company.tel),
    fax: text(form.company.fax),
  };
  out.rates = { ...out.rates, mgmt: pctValue(form.mgmt), profit: pctValue(form.profit), safety: pctValue(form.safety) };
  if (ADJUST_MODES.includes(form.adjustMode)) {
    // "조정 없음" rounds nothing; the unit it keeps only fills the place in the file.
    const unit = ADJUST_UNITS.includes(form.adjustUnit) ? form.adjustUnit : out.adjust?.unit;
    out.adjust = { ...(out.adjust || {}), mode: form.adjustMode, unit: ADJUST_UNITS.includes(unit) ? unit : ADJUST_UNITS[0] };
  } else {
    out.adjust = null;
  }
  out.detailUnit = form.detailUnit === 1 ? 1 : 1000;
  out.tailRows = form.tailRows === true;
  out.defaults = {
    ...out.defaults,
    validity: text(form.validity),
    payment: text(form.payment),
    delivery: text(form.delivery),
    place: text(form.place),
    notes: form.notes.filter((line) => String(line).trim() !== ''),
  };
  out.mdRates = form.mdRates.filter(isFilledMdRow).map((row) => ({
    ...row.extra, name: text(row.name), price: parseMoney(row.price).value,
  }));
  out.units = listOf(form.units);
  out.thresholds = { ...out.thresholds, ok: pctValue(form.okPct), floor: pctValue(form.floorPct) };
  out.internalTerms = listOf(form.internalTerms);
  out.partnerNames = listOf(form.partnerNames);
  out.approver = text(form.approver);
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// field groups (shared with the settings dialog). Each takes { form, update, err, disabled }:
// update(patch | form => patch) changes the form, err(key) is the message to show for a field (or undefined).

/**
 * 회사 정보: name (required), CEO, address, phone, FAX (optional).
 * @param {object} props
 * @returns {any}
 */
export function CompanyFields({ form, update, err, disabled = false }) {
  const set = (key) => (value) => update((f) => ({ company: { ...f.company, [key]: value } }));
  return html`
    <div class="app-form-grid">
      <${Field} label="회사 이름" required error=${err('company.name')} class="app-form-wide">
        <${TextInput} value=${form.company.name} onInput=${set('name')} disabled=${disabled} />
      <//>
      <${Field} label="대표자">
        <${TextInput} value=${form.company.ceo} onInput=${set('ceo')} disabled=${disabled} />
      <//>
      <${Field} label="전화">
        <${TextInput} type="tel" value=${form.company.tel} onInput=${set('tel')} disabled=${disabled} />
      <//>
      <${Field} label="주소" class="app-form-wide">
        <${TextInput} value=${form.company.address} onInput=${set('address')} disabled=${disabled} />
      <//>
      <${Field} label="FAX" hint="없으면 비워 두세요.">
        <${TextInput} type="tel" value=${form.company.fax} onInput=${set('fax')} disabled=${disabled} />
      <//>
    </div>`;
}

const MODE_OPTIONS = [
  { value: '', label: '고르세요', disabled: true },
  ...ADJUST_MODES.map((mode) => ({ value: mode, label: LABELS.adjustMode[mode] })),
];
const UNIT_OPTIONS = [
  { value: '', label: '고르세요', disabled: true },
  ...ADJUST_UNITS.map((unit) => ({ value: unit, label: LABELS.adjustUnit[unit] })),
];
const DETAIL_UNIT_OPTIONS = [{ value: 1000, label: '천원' }, { value: 1, label: '원' }];
const MODE_VERBS = { round: '반올림합니다', floor: '절사합니다', ceil: '올림합니다' };

function adjustSentence(form) {
  if (form.adjustMode === 'none') return '합계 금액을 조정하지 않습니다.';
  if (!MODE_VERBS[form.adjustMode] || !ADJUST_UNITS.includes(form.adjustUnit)) return '';
  return `합계 금액(合計金額)을 ${LABELS.adjustUnit[form.adjustUnit]} 단위로 ${MODE_VERBS[form.adjustMode]}.`;
}

/**
 * 요율·조정: 관리비 %, 기업이윤 %, adjust mode and unit, detail unit; with `full` also the default 안전관리비 % and
 * the tail rows switch.
 * @param {object} props
 * @returns {any}
 */
export function RateFields({ form, update, err, disabled = false, full = false }) {
  const tidy = (key) => (text) => {
    const parsed = parseDecimal(text, 3);
    if (parsed.ok) update({ [key]: milliToText(parsed.milli, { group: false }) });
  };
  const sentence = adjustSentence(form);
  return html`
    <div class="app-form-grid">
      <${Field} label="관리비 (%)" required error=${err('mgmt')} hint="소수점 아래 셋째 자리까지">
        <${NumberInput} value=${form.mgmt} onInput=${(text) => update({ mgmt: text })} onCommit=${tidy('mgmt')} disabled=${disabled} />
      <//>
      <${Field} label="기업이윤 (%)" required error=${err('profit')} hint="소수점 아래 셋째 자리까지">
        <${NumberInput} value=${form.profit} onInput=${(text) => update({ profit: text })} onCommit=${tidy('profit')} disabled=${disabled} />
      <//>
      ${full && html`
        <${Field} label="안전관리비 기본 (%)" error=${err('safety')}
          hint="견적에서 안전관리비를 넣을 때 보여 주는 값입니다. 새 견적에는 들어가지 않습니다. 비워 두어도 됩니다.">
          <${NumberInput} value=${form.safety} onInput=${(text) => update({ safety: text })} onCommit=${tidy('safety')}
            disabled=${disabled} />
        <//>`}
      <${Field} label="조정 방식" required error=${err('adjustMode')}>
        <${Select} value=${form.adjustMode} options=${MODE_OPTIONS} onChange=${(value) => update({ adjustMode: value })} disabled=${disabled} />
      <//>
      <${Field} label="조정 단위" required=${form.adjustMode !== 'none'} error=${err('adjustUnit')}>
        <${Select}
          value=${form.adjustUnit}
          options=${UNIT_OPTIONS}
          onChange=${(value) => update({ adjustUnit: value })}
          disabled=${disabled || form.adjustMode === 'none'}
        />
      <//>
      <${Field} label="내역서 단위" hint="내역서의 단가·금액을 천원 또는 원으로 적습니다.">
        <${Select} value=${form.detailUnit} options=${DETAIL_UNIT_OPTIONS} onChange=${(value) => update({ detailUnit: value })} disabled=${disabled} />
      <//>
      ${full && html`
        <div class="app-form-check">
          <${Checkbox}
            checked=${form.tailRows}
            onChange=${(checked) => update({ tailRows: checked })}
            label="내역서 끝에 관리비·이윤·조정 줄 넣기"
            disabled=${disabled}
          />
        </div>`}
    </div>
    ${sentence && html`<p class="ui-small ui-muted">${sentence}</p>`}`;
}

function replaceAt(list, at, value) {
  return list.map((entry, i) => (i === at ? value : entry));
}

function removeAt(list, at) {
  return list.filter((_, i) => i !== at);
}

function moveUp(list, at) {
  if (at <= 0) return list;
  const next = [...list];
  [next[at - 1], next[at]] = [next[at], next[at - 1]];
  return next;
}

function NoteLines({ lines, onChange, disabled }) {
  return html`
    <div class="app-notes">
      <div class="ui-label" id="app-notes-label">特記事項</div>
      <p class="ui-small ui-muted">새 견적의 特記事項 줄입니다. 문구 안의 {M/D단가}는 견적에 쓴 M/D 단가(원)로 바뀝니다.</p>
      <ol class="app-notes__list" aria-labelledby="app-notes-label">
        ${lines.map((line, i) => html`
          <li class="app-notes__row" key=${i}>
            <${TextInput}
              value=${line}
              ariaLabel=${`特記事項 ${i + 1}째 줄`}
              onInput=${(text) => onChange(replaceAt(lines, i, text))}
              disabled=${disabled}
            />
            <${Button}
              kind="ghost"
              size="sm"
              ariaLabel=${`${i + 1}째 줄을 위로`}
              disabled=${disabled || i === 0}
              onClick=${() => onChange(moveUp(lines, i))}
            >↑<//>
            <${Button} kind="ghost" size="sm" ariaLabel=${`${i + 1}째 줄 지우기`} disabled=${disabled} onClick=${() => onChange(removeAt(lines, i))}>
              지우기
            <//>
          </li>`)}
      </ol>
      <div>
        <${Button} size="sm" disabled=${disabled} onClick=${() => onChange([...lines, ''])}>+ 줄 추가<//>
      </div>
    </div>`;
}

/**
 * 기본 문구: validity, payment terms, delivery, place and the 特記事項 lines of new quotes.
 * @param {object} props
 * @returns {any}
 */
export function TextFields({ form, update, disabled = false }) {
  return html`
    <div class="app-form-grid">
      <${Field} label="유효기간">
        <${TextInput} value=${form.validity} onInput=${(text) => update({ validity: text })} disabled=${disabled} />
      <//>
      <${Field} label="납기">
        <${TextInput} value=${form.delivery} onInput=${(text) => update({ delivery: text })} disabled=${disabled} />
      <//>
      <${Field} label="대금지불조건" class="app-form-wide">
        <${TextInput} value=${form.payment} onInput=${(text) => update({ payment: text })} disabled=${disabled} />
      <//>
      <${Field} label="인도장소">
        <${TextInput} value=${form.place} onInput=${(text) => update({ place: text })} disabled=${disabled} />
      <//>
    </div>
    <${NoteLines} lines=${form.notes} onChange=${(notes) => update({ notes })} disabled=${disabled} />`;
}

/**
 * M/D 단가: rows of name + price (won per day); at least one.
 * @param {object} props
 * @returns {any}
 */
export function MdRateFields({ form, update, err, disabled = false }) {
  const setRow = (key, patch) => update((f) => ({
    mdRates: f.mdRates.map((row) => (row.key === key ? { ...row, ...patch } : row)),
  }));
  const remove = (key) => update((f) => {
    const rest = f.mdRates.filter((row) => row.key !== key);
    return { mdRates: rest.length > 0 ? rest : [emptyMdRow()] };
  });
  const tidyPrice = (key) => (text) => {
    const parsed = parseMoney(text);
    if (parsed.ok) setRow(key, { price: formatInt(parsed.value) });
  };
  const listError = err('mdRates');
  return html`
    <div class="app-md">
      <div class="app-md__head" aria-hidden="true">
        <span class="ui-label">이름</span><span class="ui-label">단가 (원/일)</span><span></span>
      </div>
      ${form.mdRates.map((row, i) => {
        const nameError = err(`md.${row.key}.name`);
        const priceError = err(`md.${row.key}.price`);
        return html`
          <div class="app-md__row" key=${row.key}>
            <div class="app-md__cell">
              <${TextInput}
                value=${row.name}
                ariaLabel=${`M/D 단가 ${i + 1} 이름`}
                placeholder="예: 기본"
                invalid=${Boolean(nameError)}
                onInput=${(text) => setRow(row.key, { name: text })}
                disabled=${disabled}
              />
              ${nameError && html`<p class="ui-field__error">${nameError}</p>`}
            </div>
            <div class="app-md__cell">
              <${NumberInput}
                value=${row.price}
                ariaLabel=${`M/D 단가 ${i + 1} 하루 단가 (원)`}
                invalid=${Boolean(priceError)}
                onInput=${(text) => setRow(row.key, { price: text })}
                onCommit=${tidyPrice(row.key)}
                disabled=${disabled}
              />
              ${priceError && html`<p class="ui-field__error">${priceError}</p>`}
            </div>
            <${Button} kind="ghost" size="sm" ariaLabel=${`M/D 단가 ${i + 1} 지우기`} disabled=${disabled} onClick=${() => remove(row.key)}>
              지우기
            <//>
          </div>`;
      })}
      ${listError && html`<p class="ui-field__error" role="alert">${listError}</p>`}
      <div>
        <${Button} size="sm" disabled=${disabled} onClick=${() => update((f) => ({ mdRates: [...f.mdRates, emptyMdRow()] }))}>
          + 단가 추가
        <//>
      </div>
    </div>`;
}

/**
 * 내부 용어·협력사명: two lists separated by commas or line breaks.
 * @param {object} props
 * @returns {any}
 */
export function ListFields({ form, update, disabled = false }) {
  const noPartners = listOf(form.partnerNames).length === 0;
  return html`
    <div class="ui-stack">
      <${Field} label="내부 용어" hint="쉼표나 줄바꿈으로 나눕니다.">
        <${TextArea} value=${form.internalTerms} rows=${3} onInput=${(text) => update({ internalTerms: text })} disabled=${disabled} />
      <//>
      <${Field} label="협력사명" hint="외주·구매처 이름입니다. 쉼표나 줄바꿈으로 나눕니다.">
        <${TextArea} value=${form.partnerNames} rows=${3} onInput=${(text) => update({ partnerNames: text })} disabled=${disabled} />
      <//>
      ${noPartners && html`
        <${Banner} kind="warn">협력사명이 비어 있으면 견적서에 협력사 이름이 들어가도 점검에서 찾아내지 못합니다.<//>`}
    </div>`;
}

/**
 * 확정자: the name whose user sees the 확정 button.
 * @param {object} props
 * @returns {any}
 */
export function ApproverField({ form, update, err, disabled = false }) {
  return html`
    <${Field}
      label="확정자 이름"
      required
      error=${err('approver')}
      hint="확정 버튼은 이 이름으로 들어온 사람에게만 보입니다. 보안 장치가 아니라 실수를 막는 장치입니다."
    >
      <${TextInput} value=${form.approver} onInput=${(text) => update({ approver: text })} disabled=${disabled} />
    <//>`;
}

/**
 * 단위 목록 (settings dialog): the units offered in the item grid; empty = the built-in list.
 * @param {object} props
 * @returns {any}
 */
export function UnitFields({ form, update, disabled = false }) {
  return html`
    <${Field} label="단위 목록" hint=${`쉼표나 줄바꿈으로 나눕니다. 비워 두면 기본 목록(${UNIT_DEFAULTS.join(', ')})을 씁니다.`}>
      <${TextArea} value=${form.units} rows=${2} onInput=${(text) => update({ units: text })} disabled=${disabled} />
    <//>`;
}

/**
 * 점검 기준 (settings dialog): cost-ratio limits 적정 % and 하한 %; the maximum is fixed at 100 %.
 * @param {object} props
 * @returns {any}
 */
export function ThresholdFields({ form, update, err, disabled = false }) {
  return html`
    <div class="app-form-grid app-form-grid--3">
      <${Field} label="적정 (%)" error=${err('okPct')}>
        <${NumberInput} value=${form.okPct} onInput=${(text) => update({ okPct: text })} disabled=${disabled} />
      <//>
      <${Field} label="하한 (%)" error=${err('floorPct')}>
        <${NumberInput} value=${form.floorPct} onInput=${(text) => update({ floorPct: text })} disabled=${disabled} />
      <//>
      <${Field} label="최대 (%)" hint="100으로 고정">
        <${NumberInput} value="100" disabled />
      <//>
    </div>
    <p class="ui-small ui-muted">
      원가율이 적정 이하면 "적정", 하한 이상이면 "여유 없음", 100%를 넘으면 "원가 이하"로 표시합니다. 비워 두면 판정하지 않습니다.
    </p>`;
}

// ---------------------------------------------------------------------------------------------------------
// seal of this computer

/**
 * The seal of this computer for the approver, who alone makes official documents (ui/roles.js); for anybody else a
 * note where the seal is registered. A seal already kept here is shown all the same, so that it can be removed.
 * @param {{approver: string}} props  the approver's name (as the form has it in the setup, as saved in the settings)
 * @returns {any}
 */
export function SealOrNote({ approver }) {
  const userName = useStore((s) => s.userName);
  const seal = useStore((s) => s.seal);
  const name = String(approver ?? '').trim();
  if ((name !== '' && name === userName) || seal) return html`<${SealSection} />`;
  return html`
    <p class="ui-small ui-muted">
      직인은 확정자${name === '' ? '' : `(${name})`}가 작업 폴더를 연결한 PC에서 등록합니다. 이 PC에서 만든 견적서에는 직인이
      들어가지 않고 '초안'으로 나갑니다.
    </p>`;
}

/**
 * 직인 등록 (this computer only): the registered seal, a picture file or a picture out of an old quotation
 * workbook, and removal.
 * @returns {any}
 */
export function SealSection() {
  const seal = useStore((s) => s.seal);
  const [url, setUrl] = useState(null);
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    let made = null;
    if (seal) {
      loadSeal().then((kept) => {
        if (!live || !kept) return;
        made = URL.createObjectURL(new Blob([kept.bytes], { type: kept.mime }));
        setUrl(made);
      }, () => {});
    } else {
      setUrl(null);
    }
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [seal]);

  useEffect(() => () => {
    if (found) found.images.forEach((image) => URL.revokeObjectURL(image.url));
  }, [found]);

  const run = (work) => async () => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  const fromFile = run(async () => {
    if (await chooseSealPicture()) setFound(null);
  });
  const fromWorkbook = run(async () => {
    const result = await picturesFromWorkbook();
    if (!result) return;
    setFound({
      fileName: result.fileName,
      images: result.images.map((image) => ({
        ...image, url: URL.createObjectURL(new Blob([image.bytes], { type: image.mime })),
      })),
    });
  });
  const choose = (image) => run(async () => {
    if (await registerSeal({ bytes: image.bytes, mime: image.mime })) setFound(null);
  })();

  return html`
    <div class="app-seal">
      <div class="app-seal__box">
        ${seal && url
          ? html`<img class="app-seal__img" src=${url} alt="등록된 직인" />`
          : html`<span class="ui-small ui-muted">${seal ? '' : '없음'}</span>`}
      </div>
      <div class="ui-stack ui-stack--sm">
        <p>${seal ? `직인이 이 PC에 등록되어 있습니다 (${seal.w}×${seal.h} px).` : '이 PC에 등록된 직인이 없습니다.'}</p>
        <p class="ui-small ui-muted">
          직인은 이 PC의 브라우저에만 저장되고 작업 폴더에는 올라가지 않습니다. 확정자가 이 PC에서 확정본을 내보낼 때만 찍힙니다.
        </p>
        <div class="ui-row">
          <${Button} size="sm" disabled=${busy} onClick=${fromFile}>그림 파일로 등록<//>
          <${Button} size="sm" disabled=${busy} onClick=${fromWorkbook}>엑셀 견적서에서 고르기<//>
          ${seal && html`<${Button} size="sm" kind="danger" disabled=${busy} onClick=${run(removeSeal)}>직인 지우기<//>`}
        </div>
      </div>
    </div>
    ${found && html`
      <div class="app-seal__pick">
        <p class="ui-small">${found.fileName}에서 찾은 그림입니다. 직인으로 쓸 그림을 누르세요.</p>
        <ul class="app-seal__list">
          ${found.images.map((image, i) => html`
            <li key=${i}>
              <button
                type="button"
                class="app-seal__choice"
                disabled=${busy}
                aria-label=${`그림 ${i + 1} (${image.sheet}) 직인으로 등록`}
                onClick=${() => choose(image)}
              ><img src=${image.url} alt="" /></button>
            </li>`)}
        </ul>
        <div>
          <${Button} size="sm" kind="ghost" onClick=${() => setFound(null)}>그만두기<//>
        </div>
      </div>`}`;
}

// ---------------------------------------------------------------------------------------------------------
// screens

/** 설정.json is there but cannot be read: never overwrite it without the user's word. */
function BrokenSettings({ message }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await reloadSettings();
    } finally {
      setBusy(false);
    }
  };
  const startOver = () => showDialog('confirm', {
    title: '설정을 새로 만들까요?',
    text: '읽지 못한 설정.json은 처음 설정을 마칠 때 새 설정으로 바뀝니다. 필요하면 먼저 그 파일을 다른 곳에 복사해 두세요.',
    confirmLabel: '새로 설정',
    danger: true,
    onConfirm: startNewSetup,
  });
  return html`
    <main class="app-setup">
      <section class="app-setup__card" aria-labelledby="app-setup-title">
        <div class="app-setup__body">
          <h1 class="ui-title" id="app-setup-title">설정 파일을 읽지 못했습니다</h1>
          <${Banner} kind="danger">${message}<//>
          <p>작업 폴더의 설정.json이 깨졌거나 다른 프로그램이 바꿨을 수 있습니다. 파일을 고친 뒤 다시 읽거나, 처음부터 새로 설정하세요.</p>
          <div class="ui-row">
            <${Button} kind="primary" disabled=${busy} onClick=${retry}>다시 읽기<//>
            <${Button} disabled=${busy} onClick=${startOver}>새로 설정<//>
          </div>
        </div>
      </section>
    </main>`;
}

function firstErrorStep(errors) {
  const keys = Object.keys(errors);
  return STEPS.findIndex((step) => keys.some((key) => stepOfError(key) === step.id));
}

function Wizard({ base, userName }) {
  const [form, setForm] = useState(() => formFromSettings(base, userName));
  const errors = formErrors(form);
  // A setup that repairs existing settings starts where something is missing; a new one starts at the beginning.
  const [step, setStep] = useState(() => (base ? Math.max(0, firstErrorStep(errors)) : 0));
  const [tried, setTried] = useState(() => new Set());
  const [saving, setSaving] = useState(false);
  const body = useRef(null);
  const started = useRef(false);
  const current = STEPS[step];
  const here = Object.keys(errors).filter((key) => stepOfError(key) === current.id);
  const show = tried.has(current.id);
  const err = (key) => (show ? errors[key] : undefined);
  const update = (patch) => setForm((f) => ({ ...f, ...(typeof patch === 'function' ? patch(f) : patch) }));
  const last = step === STEPS.length - 1;

  useEffect(() => {
    // After a step change the keyboard focus goes to the first field of the new step.
    if (!started.current) {
      started.current = true;
      return;
    }
    const first = body.current ? body.current.querySelector('input:not([disabled]), select:not([disabled]), textarea:not([disabled])') : null;
    if (first) first.focus();
    if (body.current && typeof body.current.scrollIntoView === 'function') body.current.scrollIntoView({ block: 'nearest' });
  }, [step]);

  const refuse = (index) => {
    setTried((was) => new Set(was).add(STEPS[index].id));
    setStep(index);
  };
  const next = () => {
    if (here.length > 0) refuse(step);
    else setStep(step + 1);
  };
  const back = () => setStep(Math.max(0, step - 1));
  const finish = async () => {
    const wrong = firstErrorStep(errors);
    if (wrong >= 0) {
      refuse(wrong);
      return;
    }
    setSaving(true);
    // base null: the file is read again first, so a setup finished on another PC meanwhile is not written over.
    const result = await saveSettings(settingsFromForm(form, base), { base: base ?? null });
    if (result !== 'saved') setSaving(false);
  };

  const parts = { form, update, err };
  const fields = {
    company: () => html`<${CompanyFields} ...${parts} />`,
    rates: () => html`<${RateFields} ...${parts} />`,
    texts: () => html`<${TextFields} ...${parts} />`,
    md: () => html`<${MdRateFields} ...${parts} />`,
    lists: () => html`<${ListFields} ...${parts} />`,
    approver: () => html`
      <div class="ui-stack">
        <${ApproverField} ...${parts} />
        <div class="ui-stack ui-stack--sm">
          <h3 class="ui-label">직인 (선택)</h3>
          <${SealOrNote} approver=${form.approver} />
        </div>
      </div>`,
  };

  return html`
    <main class="app-setup">
      <section class="app-setup__card" aria-labelledby="app-setup-title">
        <header class="app-setup__head">
          <h1 class="ui-title" id="app-setup-title">처음 설정</h1>
          <p class="ui-small ui-muted">작업 폴더에 설정.json을 만듭니다. 나중에 [설정]에서 바꿀 수 있습니다.</p>
          <ol class="app-steps">
            ${STEPS.map((item, i) => html`
              <li class=${i < step ? 'app-steps__item is-done' : 'app-steps__item'} aria-current=${i === step ? 'step' : undefined}>
                <span class="app-steps__num">${i + 1}</span><span class="app-steps__label">${item.label}</span>
              </li>`)}
          </ol>
        </header>
        <div class="app-setup__body" ref=${body}>
          <div class="app-setup__step">
            <h2 class="app-setup__title">${step + 1}. ${current.label}</h2>
            <p class="ui-small ui-muted">${current.note}</p>
          </div>
          ${fields[current.id]()}
          ${show && here.length > 0 && html`<p class="app-setup__missing" role="alert">채워야 할 항목: ${errorLabels(here)}</p>`}
        </div>
        <footer class="app-setup__foot">
          <${Button} disabled=${step === 0 || saving} onClick=${back}>이전<//>
          <span class="ui-spacer"></span>
          <span class="ui-small ui-muted">${step + 1} / ${STEPS.length}</span>
          ${last
            ? html`<${Button} kind="primary" disabled=${saving} onClick=${finish}>완료<//>`
            : html`<${Button} kind="primary" onClick=${next}>다음<//>`}
        </footer>
      </section>
    </main>`;
}

/**
 * The first setup: six steps (회사 정보 → 요율·조정 → 기본 문구 → M/D 단가 → 내부 용어·협력사명 → 확정자·직인).
 * 요율·조정 and M/D 단가 (and the company name and the approver) cannot be passed while required values are
 * missing. 완료 writes 설정.json and enters the work screens. When 설정.json exists but cannot be read, the error is
 * shown instead, with 다시 읽기 and 새로 설정 (after a confirmation).
 * @returns {any}
 */
export function SetupWizard() {
  const view = useStore((s) => ({ settings: s.settings, settingsError: s.settingsError, userName: s.userName }));
  if (view.settingsError) return html`<${BrokenSettings} message=${view.settingsError} />`;
  return html`<${Wizard} base=${view.settings} userName=${view.userName} />`;
}
