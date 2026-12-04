// UI kit: the controls every screen of the quotation program is built from.
// Markup and behaviour live here; the looks are in css/app.css (classes "ui-…").
//
// What holds for every widget:
//  - Looks come from classes only. No widget sets an inline style (the page's security policy forbids style
//    attributes), and none draws with an id.
//  - Key handlers do nothing while an input method (Hangul, Kana, Pinyin …) is composing — see isComposing().
//  - A widget has no visible text of its own; the caller passes every string, in Korean. The only built-in
//    words are names for screen readers ("닫기", "오류" …).
//  - `class` adds class names to the widget's own. Props a widget does not list (data-*, aria-*, id, maxLength …)
//    are passed on to its main element, which each widget names in its comment.
//
// Text fields (TextInput, TextArea, NumberInput) work the same way: what the user types stays in the field and
// is handed to `onCommit` once, when editing ends (Enter or leaving the field) and only if the text changed.
// After that the field shows `value` again, so a caller that refuses the text simply leaves `value` as it was.
import {
  html, render, createContext, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState,
} from '../vendor/ui.js';
import { formatInt, milliToText } from '../core/num.js';

// ---------------------------------------------------------------------------------------------------------
// helpers

/** Joins the class names that are set: cx('ui-btn', small && 'ui-btn--sm') -> 'ui-btn'. */
function cx(...names) {
  return names.filter(Boolean).join(' ');
}

function toText(value) {
  return value === null || value === undefined ? '' : String(value);
}

function oneOf(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

/** Copy of props without the given names (what is left goes to the DOM element). */
function without(props, names) {
  const rest = {};
  for (const key of Object.keys(props)) {
    if (!names.includes(key)) rest[key] = props[key];
  }
  return rest;
}

function bump(n) {
  return n + 1;
}

let uidSeq = 0;

/** An id that stays the same for the life of one component instance: 'ui-field-7'. */
function useUid(prefix) {
  const ref = useRef('');
  if (!ref.current) {
    uidSeq += 1;
    ref.current = `${prefix}-${uidSeq}`;
  }
  return ref.current;
}

/**
 * True while an input method is composing a character. Every keydown handler that submits, moves the focus
 * or deletes must return early for such events: with a Korean keyboard the Enter that finishes a syllable
 * arrives as a keydown too, and acting on it would cut the syllable off or move away from it.
 * (Safari reports that Enter after the composition has ended, with keyCode 229 — hence the second test.)
 *
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
export function isComposing(event) {
  return Boolean(event.isComposing) || event.keyCode === 229;
}

const TONES = ['neutral', 'brand', 'ok', 'warn', 'danger'];
const TONE_ALIAS = { error: 'danger', pass: 'ok', info: 'brand' };

/** Kind of a Tag / Count; the level names of checks and toasts ('error', 'pass', 'info') are understood too. */
function tone(kind) {
  return oneOf(TONE_ALIAS[kind] || kind, TONES, 'neutral');
}

const LEVELS = ['error', 'warn', 'ok', 'info'];
const LEVEL_ALIAS = { danger: 'error', pass: 'ok' };

/** Kind of a Mark / toast; 'danger' and 'pass' are understood too. */
function level(kind, fallback) {
  return oneOf(LEVEL_ALIAS[kind] || kind, LEVELS, fallback);
}

// ---------------------------------------------------------------------------------------------------------
// Button

const BUTTON_KINDS = ['default', 'primary', 'ghost', 'danger'];

/**
 * A push button. Main element: `<button>`.
 *
 * A toggle is an ordinary Button with `aria-pressed="true"|"false"`; the pressed state is drawn brand-soft.
 *
 * @param {object} props
 * @param {'default'|'primary'|'ghost'|'danger'} [props.kind='default']  default = white with a hairline;
 *   primary = brand fill (one per view: the action the screen is for); ghost = text only (secondary actions
 *   such as "엑셀 가져오기"); danger = red text and hairline (delete, overwrite)
 * @param {'md'|'sm'} [props.size='md']  md is 36 px high; sm is 28 px, for toolbars, table rows and banners
 * @param {'button'|'submit'|'reset'} [props.type='button']
 * @param {boolean} [props.disabled]
 * @param {(event: MouseEvent) => void} [props.onClick]
 * @param {string} [props.title]  tooltip, e.g. the keyboard shortcut
 * @param {string} [props.ariaLabel]  name for screen readers when the content is not text
 * @param {boolean} [props.autoFocus]  the button a Dialog should focus first (instead of its first control)
 * @param {string} [props.class]
 * @param {*} [props.children]  the label; a `<kbd>` inside is drawn as a small shortcut hint
 */
export function Button({
  kind = 'default', size = 'md', type = 'button', disabled = false, onClick, title, ariaLabel, autoFocus = false,
  class: extra, children, ...rest
}) {
  return html`
    <button
      ...${rest}
      type=${type}
      class=${cx('ui-btn', `ui-btn--${oneOf(kind, BUTTON_KINDS, 'default')}`, size === 'sm' && 'ui-btn--sm', extra)}
      disabled=${Boolean(disabled)}
      title=${title}
      aria-label=${ariaLabel}
      autofocus=${Boolean(autoFocus)}
      onClick=${onClick}
    >${children}</button>`;
}

// ---------------------------------------------------------------------------------------------------------
// Field

const FieldContext = createContext(null);
const FIELD_CONTROLS = 'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])';

/** The aria attributes a kit control takes from the Field around it. */
function fieldAttributes(field, ariaLabel, invalid) {
  return {
    'aria-label': ariaLabel || undefined,
    'aria-labelledby': !ariaLabel && field ? field.labelId : undefined,
    'aria-describedby': field ? field.noteId : undefined,
    'aria-invalid': invalid || (field && field.invalid) ? 'true' : undefined,
    'aria-required': field && field.required ? 'true' : undefined,
  };
}

/**
 * A labelled form row: label above the control, hint or error text below. Main element: the wrapping `<div>`.
 *
 * The kit controls inside (TextInput, TextArea, NumberInput, Select) are wired up by themselves: the label
 * names them (so `page.getByLabel('수신')` finds the input), the hint or error describes them, `error` marks them
 * invalid and `required` marks them required. A control with its own `ariaLabel` keeps that name. Any other
 * element placed inside needs its own `aria-labelledby`.
 *
 * @param {object} props
 * @param {*} props.label  text of the label
 * @param {*} [props.hint]  help text below the control
 * @param {*} [props.error]  problem text below the control, in the danger colour; shown instead of the hint
 * @param {boolean} [props.required]  shows a red `*` after the label
 * @param {string} [props.class]
 * @param {*} props.children  the control (or controls) of this row
 */
export function Field({ label, hint, error, required = false, class: extra, children, ...rest }) {
  const uid = useUid('ui-field');
  const box = useRef(null);
  const note = error || hint;
  const hasNote = Boolean(note);
  const invalid = Boolean(error);
  const mustFill = Boolean(required);
  const context = useMemo(() => ({
    labelId: `${uid}-label`,
    noteId: hasNote ? `${uid}-note` : undefined,
    invalid,
    required: mustFill,
  }), [uid, hasNote, invalid, mustFill]);
  const focusControl = () => {
    const control = box.current ? box.current.querySelector(FIELD_CONTROLS) : null;
    if (control) control.focus();
  };
  return html`
    <div ...${rest} class=${cx('ui-field', invalid && 'ui-field--error', extra)}>
      <span class="ui-field__label" id=${context.labelId} onClick=${focusControl}>
        ${label}${mustFill && html`<span class="ui-field__req" aria-hidden="true">*</span>`}
      </span>
      <div class="ui-field__control" ref=${box}>
        <${FieldContext.Provider} value=${context}>${children}<//>
      </div>
      ${hasNote && html`
        <p
          class=${invalid ? 'ui-field__error' : 'ui-field__hint'}
          id=${context.noteId}
          role=${invalid ? 'alert' : undefined}
        >${note}</p>`}
    </div>`;
}

// ---------------------------------------------------------------------------------------------------------
// text fields

let focusedField = null; // { el, commit, isDirty } of the kit text field that has the focus

/**
 * Hands the text being typed in the focused kit text field to its `onCommit` right now, without moving the
 * focus. Call it before anything that reads the data while the cursor may still be in a field — saving with
 * Ctrl+S, a keyboard shortcut that moves or copies a row — otherwise the last thing typed is not in the data yet.
 *
 * @returns {boolean} true when a changed text was committed
 */
export function commitPendingInput() {
  if (!focusedField || document.activeElement !== focusedField.el) return false;
  return focusedField.commit();
}

/**
 * True while the focused kit text field holds text that differs from what its caller has. A global Ctrl+Z
 * handler can use it to leave the key to the browser (which then undoes the typing) and to undo the last change
 * of the data only when nothing is being typed.
 *
 * @returns {boolean}
 */
export function hasPendingInput() {
  return Boolean(focusedField && document.activeElement === focusedField.el && focusedField.isDirty());
}

// How many of the texts typed in one edit are remembered (see shownText() below).
const SEEN_MAX = 200;

/**
 * The editing rules shared by the three text fields. While the user is typing, the DOM element owns the text
 * (the widget never writes into it, so a composing syllable is never disturbed); otherwise the element shows
 * `value`. `latest.current` are the newest props, `redraw` renders the widget again.
 */
function createTextField(el, latest, redraw, { multiline, selectOnFocus }) {
  // While the field holds text its caller has not been handed: { base, seen }. `base` is the text the edit
  // started from, `seen` the texts typed since (the latest SEEN_MAX of them).
  let edit = null;
  let reselect = false;
  let pressedToFocus = false;

  // `value` as the element will hold it: one line for an input, "\n" line breaks for a text area.
  const propText = () => {
    const text = toText(latest.current.value);
    return multiline ? text.replace(/\r\n?/g, '\n') : text.replace(/\r\n?|\n/g, ' ');
  };

  /**
   * Text to render. During an edit that is the element's own text, as long as `value` is the text the edit
   * started from or one the user typed since (a caller that follows onInput, maybe a little behind). When
   * `value` moves to anything else — an undo, another record, a change made elsewhere — the edit is dropped.
   */
  function shownText() {
    const text = propText();
    if (edit && !(el.current && (text === edit.base || edit.seen.has(text)))) edit = null;
    return edit ? el.current.value : text;
  }

  const isDirty = () => Boolean(edit && el.current && el.current.value !== edit.base);

  function commit() {
    if (!edit || !el.current) return false;
    const { base } = edit;
    const text = el.current.value;
    edit = null;
    redraw();
    if (text === base) return false;
    const { onCommit } = latest.current;
    if (onCommit) onCommit(text);
    return true;
  }

  function restore() {
    if (!edit || !el.current) return false;
    const { base } = edit;
    const changed = el.current.value !== base;
    edit = null;
    if (!changed) return false;
    reselect = selectOnFocus;
    redraw();
    const { onInput } = latest.current;
    if (onInput && propText() !== base) onInput(base);
    return true;
  }

  const handlers = {
    ref(node) {
      el.current = node;
      const { inputRef } = latest.current;
      if (typeof inputRef === 'function') inputRef(node);
      else if (inputRef) inputRef.current = node;
    },
    onInput(event) {
      const text = event.currentTarget.value;
      if (!edit) edit = { base: propText(), seen: new Set() };
      edit.seen.delete(text); // typed again: it becomes the newest
      edit.seen.add(text);
      if (edit.seen.size > SEEN_MAX) edit.seen.delete(edit.seen.values().next().value);
      const { onInput } = latest.current;
      if (onInput) onInput(text, event);
    },
    onFocus(event) {
      focusedField = { el: el.current, commit, isDirty };
      if (selectOnFocus) el.current.select();
      const { onFocus } = latest.current;
      if (onFocus) onFocus(event);
    },
    onBlur(event) {
      if (focusedField && focusedField.commit === commit) focusedField = null;
      pressedToFocus = false;
      commit();
      const { onBlur } = latest.current;
      if (onBlur) onBlur(event);
    },
    onMouseDown(event) {
      pressedToFocus = selectOnFocus && document.activeElement !== el.current;
      const { onMouseDown } = latest.current;
      if (onMouseDown) onMouseDown(event);
    },
    onMouseUp(event) {
      // The click that brings the focus must not undo the select-all (some browsers put the caret on mouse-up).
      if (pressedToFocus && el.current.selectionStart === el.current.selectionEnd) {
        event.preventDefault();
        el.current.select();
      }
      pressedToFocus = false;
      const { onMouseUp } = latest.current;
      if (onMouseUp) onMouseUp(event);
    },
    onKeyDown(event) {
      const { onKeyDown, onEnter } = latest.current;
      if (onKeyDown) onKeyDown(event);
      if (event.defaultPrevented || isComposing(event)) return;
      if (event.key === 'Enter' && (!multiline || event.ctrlKey || event.metaKey)) {
        if (multiline) event.preventDefault();
        const text = el.current.value;
        if (commit()) reselect = selectOnFocus;
        if (onEnter) onEnter(text, event);
      } else if (event.key === 'Escape' && restore()) {
        event.preventDefault();
      }
    },
  };

  return {
    handlers,
    shownText,
    afterRender() {
      if (!reselect) return;
      reselect = false;
      if (el.current && document.activeElement === el.current) el.current.select();
    },
    dispose() {
      if (focusedField && focusedField.commit === commit) focusedField = null;
    },
  };
}

const TEXT_FIELD_PROPS = [
  'value', 'onInput', 'onCommit', 'onEnter', 'onKeyDown', 'onFocus', 'onBlur', 'onMouseDown', 'onMouseUp', 'inputRef',
  'placeholder', 'disabled', 'invalid', 'type', 'ariaLabel', 'name', 'size', 'align', 'rows', 'autoFocus', 'class',
  'children',
];

function useTextField(props, options) {
  const el = useRef(null);
  const latest = useRef(props);
  const model = useRef(null);
  const [, redraw] = useReducer(bump, 0);
  latest.current = props;
  if (!model.current) model.current = createTextField(el, latest, redraw, options);
  const { handlers, shownText, afterRender, dispose } = model.current;
  const shown = shownText();
  useLayoutEffect(afterRender);
  useEffect(() => {
    if (latest.current.autoFocus && el.current && document.activeElement !== el.current) el.current.focus();
    return dispose;
  }, []);
  return {
    handlers,
    attributes: {
      ...fieldAttributes(useContext(FieldContext), props.ariaLabel, props.invalid),
      autocomplete: 'off',
      spellcheck: false,
      ...without(props, TEXT_FIELD_PROPS),
      ref: handlers.ref,
      name: props.name,
      value: shown,
      placeholder: props.placeholder,
      disabled: Boolean(props.disabled),
      autofocus: Boolean(props.autoFocus),
      onInput: handlers.onInput,
      onFocus: handlers.onFocus,
      onBlur: handlers.onBlur,
      onKeyDown: handlers.onKeyDown,
      onMouseDown: handlers.onMouseDown,
      onMouseUp: handlers.onMouseUp,
    },
  };
}

const SINGLE_LINE = { multiline: false, selectOnFocus: false };
const MULTI_LINE = { multiline: true, selectOnFocus: false };
const NUMBER_LINE = { multiline: false, selectOnFocus: true };

/**
 * A one-line text field, 36 px high. Main element: `<input>`.
 *
 * Two ways to use it:
 *  - commit style (most forms): pass `value` and `onCommit`; your data changes once per edit.
 *  - live style (search boxes): also pass `onInput` and put its text straight back into `value`.
 * Do not change the text inside `onInput` (trim, upper-case …): writing into a field while a Korean syllable is
 * being composed breaks the syllable. Tidy the text in `onCommit` instead; the field then shows what you kept.
 *
 * Escape puts back the text the edit started with (and eats the key only then, so Escape still closes a dialog
 * when nothing was typed). Browser auto-fill and spell checking are off unless `autocomplete` / `spellcheck`
 * are passed. Text that is still uncommitted when the field is removed from the screen is dropped.
 *
 * @param {object} props
 * @param {string|number|null} props.value  the text to show while the user is not typing
 * @param {(text: string, event?: InputEvent) => void} [props.onInput]  every change of the text. When Escape
 *   puts the old text back and `value` has followed the typing, it is called with that old text and no event.
 * @param {(text: string) => void} [props.onCommit]  editing ended (Enter, leaving the field,
 *   commitPendingInput()) and the text differs from the one the edit started with. Never fires twice for the
 *   same text, never fires while an input method is composing.
 * @param {(text: string, event: KeyboardEvent) => void} [props.onEnter]  Enter was pressed (after onCommit, and
 *   also when nothing changed) — for "Enter means go" fields. Not called while composing.
 * @param {(event: KeyboardEvent) => void} [props.onKeyDown]  runs before the field's own key handling; call
 *   `event.preventDefault()` to take the key over (the field then neither commits nor restores). Test
 *   `isComposing(event)` yourself.
 * @param {(event: FocusEvent) => void} [props.onFocus]
 * @param {(event: FocusEvent) => void} [props.onBlur]  runs after the commit
 * @param {string} [props.placeholder]
 * @param {boolean} [props.disabled]
 * @param {boolean} [props.invalid]  red hairline and aria-invalid (a Field with `error` does this by itself)
 * @param {string} [props.type='text']  'text', 'date', 'search', 'tel', 'email' …
 * @param {string} [props.ariaLabel]  name for screen readers when there is no Field label
 * @param {string} [props.name]
 * @param {'md'|'sm'} [props.size='md']  sm is 28 px high with 13 px text
 * @param {boolean} [props.autoFocus]  takes the focus when it appears; inside a Dialog it is the control that is
 *   focused first
 * @param {{current: any}|((el: HTMLInputElement|null) => void)} [props.inputRef]  gives the caller the element
 * @param {string} [props.class]
 */
export function TextInput(props) {
  const { attributes } = useTextField(props, SINGLE_LINE);
  return html`
    <input
      ...${attributes}
      type=${props.type || 'text'}
      class=${cx('ui-input', props.size === 'sm' && 'ui-input--sm', props.class)}
    />`;
}

/**
 * A text field of several lines. Main element: `<textarea>`.
 *
 * Works like TextInput, except that Enter makes a new line: the text is committed when the field is left or
 * with Ctrl+Enter (⌘+Enter). Escape puts back the text the edit started with.
 * Also understood, as in TextInput: onKeyDown, onFocus, onBlur, autoFocus, inputRef.
 *
 * @param {object} props
 * @param {string|null} props.value
 * @param {(text: string, event: InputEvent) => void} [props.onInput]
 * @param {(text: string) => void} [props.onCommit]  line breaks arrive as '\n'
 * @param {number} [props.rows=3]  height in lines; the user can drag it taller
 * @param {string} [props.placeholder]
 * @param {boolean} [props.disabled]
 * @param {boolean} [props.invalid]
 * @param {string} [props.ariaLabel]
 * @param {string} [props.name]
 * @param {string} [props.class]
 */
export function TextArea(props) {
  const { attributes } = useTextField(props, MULTI_LINE);
  return html`
    <textarea
      ...${attributes}
      rows=${props.rows || 3}
      class=${cx('ui-input', 'ui-textarea', props.class)}
    ></textarea>`;
}

/**
 * A field for a quantity, price or rate. It is a text field (so "1,200", "2.5" and "-300" can be typed, and
 * phones show the number pad) that shows the string `value` in tabular figures. Main element: `<input>`.
 *
 * The widget does not parse: `onCommit` receives the text as typed. Parse it with core/num.js
 * (parseMoney / parseDecimal), store the number and pass the formatted number back as `value`; when the text is
 * no number, leave `value` alone — the field goes back to it — and say why (a Field `error` or a toast).
 *
 * Focusing the field (mouse or keyboard) selects all of it, so typing replaces the number; after a commit with
 * Enter the new number is selected again. Escape restores the shown value and selects it.
 * Also understood, as in TextInput: onInput, onEnter, onKeyDown, onFocus, onBlur, name, autoFocus, inputRef;
 * `inputmode` can be passed to change the phone keyboard (default "decimal", which has no minus key on phones).
 *
 * @param {object} props
 * @param {string|number|null} props.value  the formatted number to show, e.g. '1,200'
 * @param {(text: string) => void} [props.onCommit]  Enter or leaving the field, and only when the text differs
 *   from `value`; never while an input method is composing
 * @param {'right'|'left'|'center'} [props.align='right']
 * @param {boolean} [props.disabled]
 * @param {boolean} [props.invalid]
 * @param {string} [props.placeholder]
 * @param {string} [props.ariaLabel]
 * @param {'md'|'sm'} [props.size='md']
 * @param {string} [props.class]
 */
export function NumberInput(props) {
  const { attributes } = useTextField(props, NUMBER_LINE);
  const align = oneOf(props.align, ['left', 'center', 'right'], 'right');
  return html`
    <input
      inputmode="decimal"
      ...${attributes}
      type="text"
      class=${cx('ui-input', 'ui-num', `ui-input--${align}`, props.size === 'sm' && 'ui-input--sm', props.class)}
    />`;
}

// ---------------------------------------------------------------------------------------------------------
// Select and Checkbox

/**
 * A drop-down list (the browser's own, with the kit's frame). Main element: `<select>`; `class` goes to the
 * wrapper around it, which carries the arrow.
 *
 * @param {object} props
 * @param {*} props.value  value of the chosen option (compared with ===). When no option has it the list shows
 *   blank; add the current value to `options` if it must stay visible.
 * @param {Array<{value: *, label: string, disabled?: boolean}>} props.options  values can be strings, numbers …
 * @param {(value: *, event: Event) => void} [props.onChange]  receives the option's own `value` (a number stays
 *   a number). The list keeps showing `value`: a choice you do not store is undone.
 * @param {boolean} [props.disabled]
 * @param {boolean} [props.invalid]
 * @param {string} [props.ariaLabel]  name for screen readers when there is no Field label
 * @param {string} [props.name]
 * @param {'md'|'sm'} [props.size='md']
 * @param {string} [props.class]
 */
export function Select({
  value, options = [], onChange, disabled = false, invalid = false, ariaLabel, name, size = 'md', class: extra,
  ...rest
}) {
  const field = useContext(FieldContext);
  const el = useRef(null);
  const [, redraw] = useReducer(bump, 0);
  const index = options.findIndex((option) => option.value === value);
  useLayoutEffect(() => {
    if (el.current && el.current.selectedIndex !== index) el.current.selectedIndex = index;
  });
  const handleChange = (event) => {
    const option = options[event.currentTarget.selectedIndex];
    redraw();
    if (option && onChange) onChange(option.value, event);
  };
  return html`
    <span class=${cx('ui-select', size === 'sm' && 'ui-select--sm', extra)}>
      <select
        ...${fieldAttributes(field, ariaLabel, invalid)}
        ...${rest}
        ref=${el}
        class="ui-select__control"
        name=${name}
        disabled=${Boolean(disabled)}
        onChange=${handleChange}
      >
        ${options.map((option) => html`
          <option value=${toText(option.value)} disabled=${Boolean(option.disabled)}>${option.label}</option>`)}
      </select>
    </span>`;
}

/**
 * A check box with its text. Main element: `<input type="checkbox">`; `class` goes to the `<label>` around it.
 *
 * @param {object} props
 * @param {boolean} props.checked
 * @param {(checked: boolean, event: Event) => void} [props.onChange]  the box keeps showing `checked`: a change
 *   you do not store is undone.
 * @param {*} [props.label]  text right of the box; clicking it switches the box
 * @param {boolean} [props.disabled]
 * @param {string} [props.ariaLabel]  name for screen readers when there is no label (row selection boxes)
 * @param {string} [props.name]
 * @param {string} [props.class]
 */
export function Checkbox({
  checked = false, onChange, label, disabled = false, ariaLabel, name, class: extra, ...rest
}) {
  const [, redraw] = useReducer(bump, 0);
  const handleChange = (event) => {
    const next = event.currentTarget.checked;
    redraw();
    if (onChange) onChange(next, event);
  };
  const hasLabel = label !== undefined && label !== null && label !== '';
  return html`
    <label class=${cx('ui-check', disabled && 'is-disabled', extra)}>
      <input
        ...${rest}
        type="checkbox"
        class="ui-check__box"
        name=${name}
        checked=${Boolean(checked)}
        disabled=${Boolean(disabled)}
        aria-label=${ariaLabel}
        onChange=${handleChange}
      />
      ${hasLabel && html`<span class="ui-check__text">${label}</span>`}
    </label>`;
}

// ---------------------------------------------------------------------------------------------------------
// Tabs

function tabBadge(badge) {
  if (badge === null || badge === undefined || badge === false || badge === '') return null;
  return typeof badge === 'string' || typeof badge === 'number' ? html`<${Count}>${badge}<//>` : badge;
}

/**
 * A row of tabs (`role="tablist"`). Main element: the tab list `<div>`.
 *
 * Keyboard: the chosen tab is the only one in the Tab order; ArrowLeft / ArrowRight move to the neighbouring
 * tab and choose it (wrapping around, skipping disabled tabs), Home / End go to the first / last.
 * The list draws its own bottom hairline, and scrolls sideways inside itself when it is wider than its place.
 *
 * @param {object} props
 * @param {Array<{id: string, label: *, badge?: *, disabled?: boolean}>} props.items  `badge`: a number or
 *   string is drawn as a neutral Count (0 is shown — pass null for no badge); anything else is drawn as given,
 *   e.g. html`<${Count} kind="danger" label="오류 1건">1<//>`
 * @param {string} props.value  id of the chosen tab
 * @param {(id: string) => void} [props.onChange]  another tab was chosen (click or keys)
 * @param {string} [props.ariaLabel]  what the tabs switch, for screen readers
 * @param {string} [props.idBase]  when given, tab `id` gets the DOM id `${idBase}-${id}` and
 *   `aria-controls="${idBase}-${id}-panel"`; give your panel `role="tabpanel"`, that id and
 *   `aria-labelledby="${idBase}-${id}"`
 * @param {string} [props.class]
 */
export function Tabs({ items = [], value, onChange, ariaLabel, idBase, class: extra, ...rest }) {
  const list = useRef(null);
  const enabled = items.filter((item) => !item.disabled);
  const reachable = enabled.some((item) => item.id === value) ? value : (enabled[0] || {}).id;
  const choose = (id) => {
    if (id !== value && onChange) onChange(id);
  };
  const onKeyDown = (event) => {
    if (isComposing(event) || event.altKey || event.ctrlKey || event.metaKey) return;
    const buttons = [...list.current.querySelectorAll('[role="tab"]:not([disabled])')];
    const at = buttons.indexOf(event.target.closest('[role="tab"]'));
    let next = -1;
    if (event.key === 'ArrowRight') next = (at + 1) % buttons.length;
    else if (event.key === 'ArrowLeft') next = (at - 1 + buttons.length) % buttons.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    if (at < 0 || next < 0 || !enabled[next]) return;
    event.preventDefault();
    buttons[next].focus();
    choose(enabled[next].id);
  };
  useLayoutEffect(() => {
    const strip = list.current;
    const chosen = strip ? strip.querySelector('[aria-selected="true"]') : null;
    if (!chosen || strip.scrollWidth <= strip.clientWidth) return;
    const outer = strip.getBoundingClientRect();
    const inner = chosen.getBoundingClientRect();
    if (inner.left < outer.left) strip.scrollLeft -= outer.left - inner.left + 8;
    else if (inner.right > outer.right) strip.scrollLeft += inner.right - outer.right + 8;
  }, [value]);
  return html`
    <div
      ...${rest}
      ref=${list}
      class=${cx('ui-tabs', extra)}
      role="tablist"
      aria-label=${ariaLabel}
      onKeyDown=${onKeyDown}
    >
      ${items.map((item) => html`
        <button
          key=${item.id}
          type="button"
          role="tab"
          class="ui-tab"
          id=${idBase ? `${idBase}-${item.id}` : undefined}
          aria-selected=${item.id === value ? 'true' : 'false'}
          aria-controls=${idBase ? `${idBase}-${item.id}-panel` : undefined}
          tabindex=${item.id === reachable && !item.disabled ? 0 : -1}
          disabled=${Boolean(item.disabled)}
          onClick=${() => choose(item.id)}
        >
          <span class="ui-tab__label">${item.label}</span>
          ${tabBadge(item.badge)}
        </button>`)}
    </div>`;
}

// ---------------------------------------------------------------------------------------------------------
// Dialog

const openDialogs = []; // the kit dialogs on screen, oldest first; the last one is on top
const toastHosts = new Set(); // the elements <Toasts> draws into

/** Toasts live inside the top dialog while one is open: everything outside a modal dialog is covered and dead. */
function placeToastHosts() {
  const parent = openDialogs.length > 0 ? openDialogs[openDialogs.length - 1] : document.body;
  for (const host of toastHosts) {
    if (host.parentNode !== parent) parent.appendChild(host);
  }
}

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])', 'select:not([disabled])',
  'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])',
].join(', ');

function firstFocusable(root) {
  if (!root) return null;
  for (const node of root.querySelectorAll(FOCUSABLE)) {
    if (node.getClientRects().length > 0) return node;
  }
  return null;
}

function focusInside(dialog) {
  const part = (name) => dialog.querySelector(`:scope > .ui-dialog__panel > .ui-dialog__${name}`);
  const target = dialog.querySelector(':scope > .ui-dialog__panel [autofocus]:not([disabled])')
    || firstFocusable(part('body')) || firstFocusable(part('foot')) || firstFocusable(part('head'));
  if (target) target.focus();
}

/**
 * A modal dialog: a `<dialog>` opened with showModal(), so the rest of the page is covered and cannot be used.
 * Render it while it should be on screen and stop rendering it to close it — there is no `open` prop.
 * Main element: `<dialog>`.
 *
 * Focus: on opening, the focus goes to the control marked `autoFocus` (kit inputs and Button have that prop),
 * else to the first control in the body, else to the first button of the footer. When the dialog goes away the
 * focus returns to whatever had it before (the button that opened the dialog).
 * Toasts shown while a dialog is open are drawn on top of it and stay usable.
 *
 * @param {object} props
 * @param {*} props.title  heading; it also names the dialog for screen readers
 * @param {() => void} [props.onClose]  the user wants out: Escape, a click on the backdrop or the close button
 *   (×) in the corner. The dialog does not close by itself — stop rendering it. Without `onClose` there is no
 *   close button, and Escape and the backdrop do nothing: the dialog must be answered with one of its own
 *   buttons (e.g. a save conflict).
 * @param {*} [props.footer]  the buttons, drawn right-aligned in a bottom bar: cancel first, the main action last
 * @param {boolean} [props.wide]  up to 960 px wide instead of 560 px (tables, the item picker)
 * @param {string} [props.class]
 * @param {*} props.children  the body; it scrolls when it is taller than the window
 */
export function Dialog({ title, onClose, footer, wide = false, class: extra, children, ...rest }) {
  const el = useRef(null);
  const latest = useRef(onClose);
  const pressedBackdrop = useRef(false);
  const titleId = `${useUid('ui-dialog')}-title`;
  latest.current = onClose;
  const requestClose = () => {
    if (latest.current) latest.current();
  };

  useLayoutEffect(() => {
    const dialog = el.current;
    const opener = document.activeElement;
    let mounted = true;
    let forced = false;
    const show = () => {
      if (!dialog.open) dialog.showModal();
      focusInside(dialog);
    };
    const onCancel = (event) => {
      event.preventDefault();
      forced = !event.cancelable;
      requestClose();
    };
    // The browser can close a dialog on its own: after a few Escapes in a row its cancel event can no longer be
    // prevented. The caller has been told by then (or is told here); if it keeps rendering the dialog, the
    // dialog is put back on screen.
    const onNativeClose = () => {
      if (!mounted) return;
      if (!forced) requestClose();
      forced = false;
      setTimeout(() => {
        if (mounted && !dialog.open) show();
      }, 0);
    };
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('close', onNativeClose);
    show();
    openDialogs.push(dialog);
    placeToastHosts();
    return () => {
      mounted = false;
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('close', onNativeClose);
      const at = openDialogs.indexOf(dialog);
      if (at >= 0) openDialogs.splice(at, 1);
      placeToastHosts();
      if (dialog.open) dialog.close();
      const back = opener && opener !== document.body && opener.isConnected && typeof opener.focus === 'function';
      if (back) opener.focus();
    };
  }, []);

  // A click counts as "on the backdrop" only when it also started there: dragging a text selection out of the
  // dialog and letting go outside must not close it.
  const onMouseDown = (event) => {
    pressedBackdrop.current = event.target === el.current;
  };
  const onClick = (event) => {
    const onBackdrop = pressedBackdrop.current && event.target === el.current;
    pressedBackdrop.current = false;
    if (onBackdrop) requestClose();
  };

  return html`
    <dialog
      ...${rest}
      ref=${el}
      class=${cx('ui-dialog', wide && 'ui-dialog--wide', extra)}
      aria-labelledby=${titleId}
      onMouseDown=${onMouseDown}
      onClick=${onClick}
    >
      <div class="ui-dialog__panel">
        <header class="ui-dialog__head">
          <h2 class="ui-dialog__title" id=${titleId}>${title}</h2>
          ${onClose && html`
            <button type="button" class="ui-icon-btn ui-dialog__close" aria-label="닫기" onClick=${requestClose}>
              <span class="ui-x" aria-hidden="true"></span>
            </button>`}
        </header>
        <div class="ui-dialog__body">${children}</div>
        ${footer && html`<footer class="ui-dialog__foot">${footer}</footer>`}
      </div>
    </dialog>`;
}

// ---------------------------------------------------------------------------------------------------------
// Tag, Count, Mark

/**
 * A small label for a state or grade: 작성중 / 검토요청 / 확정, 확인 / 추정 / 가정, 원가 이하 … Main element: `<span>`.
 *
 * @param {object} props
 * @param {'neutral'|'brand'|'ok'|'warn'|'danger'} [props.kind='neutral']  neutral = white with a hairline
 *   (작성중); warn = amber (검토요청, 추정, 여유 없음); ok = green (확정, 확인, 적정); brand = blue (가져옴);
 *   danger = red (원가 이하, 읽지 못함). 'error', 'pass' and 'info' are read as danger, ok and brand.
 * @param {boolean} [props.dashed]  dashed frame: the sign of something assumed, not known (근거 "가정")
 * @param {string} [props.class]
 * @param {*} props.children  the text; the kind is never the only carrier of the meaning
 */
export function Tag({ kind = 'neutral', dashed = false, class: extra, children, ...rest }) {
  const names = cx('ui-tag', `ui-tag--${tone(kind)}`, dashed && 'ui-tag--dashed', extra);
  return html`<span ...${rest} class=${names}>${children}</span>`;
}

/**
 * A count in a small filled box (open errors on a tab, hits in a heading). Main element: `<span>`.
 *
 * @param {object} props
 * @param {'neutral'|'brand'|'ok'|'warn'|'danger'} [props.kind='neutral']  'error' and 'pass' are read as danger and ok
 * @param {string} [props.label]  what a screen reader should say instead of the bare number, e.g. '오류 1건'
 * @param {string} [props.class]
 * @param {*} props.children  the number
 */
export function Count({ kind = 'neutral', label, class: extra, children, ...rest }) {
  return html`
    <span ...${rest} class=${cx('ui-count', `ui-count--${tone(kind)}`, extra)}>
      ${label ? html`<span aria-hidden="true">${children}</span><span class="ui-sr-only">${label}</span>` : children}
    </span>`;
}

const MARKS = {
  error: ['×', '오류'],
  warn: ['!', '경고'],
  ok: ['✓', '통과'],
  info: ['i', '정보'],
};

/**
 * The 16 px square sign in front of a check line, a table row or a toast: × error, ! warning, ✓ passed, i note.
 * Main element: `<span role="img">`.
 *
 * @param {object} props
 * @param {'error'|'warn'|'ok'|'info'} [props.kind='info']  the `level` of a check can be passed as it is
 *   ('pass' is read as ok, 'danger' as error)
 * @param {string} [props.label]  name for screen readers; default 오류 / 경고 / 통과 / 정보
 * @param {string} [props.class]
 */
export function Mark({ kind = 'info', label, class: extra, ...rest }) {
  const name = level(kind, 'info');
  const [glyph, text] = MARKS[name];
  return html`
    <span ...${rest} class=${cx('ui-mark', `ui-mark--${name}`, extra)} role="img" aria-label=${label || text}>
      ${glyph}
    </span>`;
}

// ---------------------------------------------------------------------------------------------------------
// Banner

/**
 * A notice across the top of a view that stays until its reason is gone ("확정된 견적입니다. 고치려면 개정을
 * 시작하세요."). Main element: `<div>` with role="status" (role="alert" for danger).
 *
 * @param {object} props
 * @param {'info'|'warn'|'danger'} [props.kind='info']  info = blue (something to know); warn = amber (read-only,
 *   needs attention); danger = red (something failed or was refused)
 * @param {*} [props.action]  one or two small buttons on the right, e.g. html`<${Button} size="sm">개정 시작<//>`
 * @param {string} [props.class]
 * @param {*} props.children  the message
 */
export function Banner({ kind = 'info', action, class: extra, children, ...rest }) {
  const name = oneOf(kind, ['info', 'warn', 'danger'], 'info');
  return html`
    <div
      ...${rest}
      class=${cx('ui-banner', `ui-banner--${name}`, extra)}
      role=${name === 'danger' ? 'alert' : 'status'}
    >
      <div class="ui-banner__text">${children}</div>
      ${action && html`<div class="ui-banner__action">${action}</div>`}
    </div>`;
}

// ---------------------------------------------------------------------------------------------------------
// Toasts

const TOAST_KINDS = ['ok', 'warn', 'error'];
const TOAST_MS = { ok: 4000, warn: 7000, error: 0 };
const TOAST_WORDS = { ok: '완료', warn: '주의', error: '오류' };

function Toast({ item, onDismiss }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const latest = useRef(onDismiss);
  latest.current = onDismiss;
  const kind = oneOf(level(item.kind, 'ok'), TOAST_KINDS, 'ok');
  const ms = typeof item.duration === 'number' ? item.duration : TOAST_MS[kind];
  const held = hovered || focused;
  const dismiss = () => {
    if (latest.current) latest.current(item.id);
  };
  useEffect(() => {
    if (held || !(ms > 0)) return undefined;
    const timer = setTimeout(dismiss, ms);
    return () => clearTimeout(timer);
  }, [item.id, ms, held]);
  const act = () => {
    item.action.onClick();
    dismiss();
  };
  return html`
    <div
      class=${`ui-toast ui-toast--${kind}`}
      role=${kind === 'error' ? 'alert' : 'status'}
      onMouseEnter=${() => setHovered(true)}
      onMouseLeave=${() => setHovered(false)}
      onFocusIn=${() => setFocused(true)}
      onFocusOut=${() => setFocused(false)}
    >
      <${Mark} kind=${kind} label=${TOAST_WORDS[kind]} />
      <span class="ui-toast__text">${item.text}</span>
      ${item.action && html`
        <button type="button" class="ui-toast__action" onClick=${act}>${item.action.label}</button>`}
      <button type="button" class="ui-toast__close" aria-label="닫기" onClick=${dismiss}>
        <span class="ui-x" aria-hidden="true"></span>
      </button>
    </div>`;
}

/**
 * The stack of short messages at the bottom of the window ("저장했습니다"). Render one `<Toasts>` for the whole
 * app. It draws nothing where it is placed: the stack is a `div.ui-toasts` fixed to the window (and moved into
 * the open Dialog, if any, so that messages stay visible and clickable above it).
 *
 * @param {object} props
 * @param {Array<{id: string|number, kind: 'ok'|'warn'|'error', text: string, duration?: number,
 *   action?: {label: string, onClick: () => void}}>} props.items  oldest first; each is drawn with
 *   role="status", errors with role="alert". `duration` (ms) overrides how long the toast stays: by default an
 *   'ok' toast dismisses itself after 4 s, a 'warn' toast after 7 s, and an 'error' toast stays until the user
 *   closes it (0 = stay). The clock stops while the mouse is over the toast or the keyboard focus is in it.
 *   `action` adds one text button (e.g. 되돌리기); using it also dismisses the toast.
 * @param {(id: string|number) => void} props.onDismiss  remove the item with this id from `items` (called by
 *   the close button, by the timer and after the action)
 */
export function Toasts({ items = [], onDismiss }) {
  const host = useRef(null);
  useLayoutEffect(() => {
    if (!host.current) {
      host.current = document.createElement('div');
      host.current.className = 'ui-toasts';
      toastHosts.add(host.current);
      placeToastHosts();
    }
    render(items.map((item) => html`<${Toast} key=${item.id} item=${item} onDismiss=${onDismiss} />`), host.current);
  });
  useEffect(() => () => {
    const node = host.current;
    if (!node) return;
    render(null, node);
    toastHosts.delete(node);
    node.remove();
    host.current = null;
  }, []);
  return null;
}

// ---------------------------------------------------------------------------------------------------------
// Empty and Money

/**
 * What a list or pane shows when it has nothing to show. Main element: `<div>`.
 *
 * @param {object} props
 * @param {*} [props.title]  what is missing, e.g. '견적이 없습니다'
 * @param {string} [props.class]
 * @param {*} [props.children]  what to do about it: a sentence, buttons
 */
export function Empty({ title, class: extra, children, ...rest }) {
  return html`
    <div ...${rest} class=${cx('ui-empty', extra)}>
      ${title && html`<p class="ui-empty__title">${title}</p>`}
      ${children}
    </div>`;
}

/**
 * An amount of money as text in tabular figures: `<span class="ui-num">17,770,000</span>`. Main element: `<span>`.
 * It draws the number only — write "원" or "천원" next to it yourself.
 * Negative amounts are written with a real minus sign ('−547,000', U+2212), the way the screens are specified
 * ("조정 −547,000원") — not with the hyphen that formatInt() returns.
 *
 * @param {object} props
 * @param {number|null} props.won  integer won
 * @param {1|1000} [props.unit=1]  1 shows won ('1,234,500'); 1000 shows thousand-won with only the decimals
 *   the amount needs ('1,234.5')
 * @param {boolean} [props.signed]  put '+' in front of amounts above zero (differences between two revisions)
 * @param {string} [props.empty='—']  shown when `won` is null, undefined or not a number
 * @param {string} [props.class]
 */
export function Money({ won, unit = 1, signed = false, empty = '—', class: extra, ...rest }) {
  let text = empty;
  if (typeof won === 'number' && Number.isFinite(won)) {
    text = unit === 1000 ? milliToText(won) : formatInt(won);
    if (text.startsWith('-')) text = `−${text.slice(1)}`;
    else if (signed && won > 0) text = `+${text}`;
  }
  return html`<span ...${rest} class=${cx('ui-num', extra)}>${text}</span>`;
}
