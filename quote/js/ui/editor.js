// The editor of the open quote: the title line with the actions its status allows, the five tabs, and the right
// panel with the totals (and the adjust rule), the cost summary and the open checks. Also the editor's dialogs
// (unsaved changes, save conflict, draft recovery), the keyboard shortcuts and the guard against closing the
// window with unsaved changes.
import { html, useEffect, useState } from '../vendor/ui.js';
import { registerDialog, store, useStore } from './state.js';
import {
  backToDraft, closeDialog, copyQuote, edit, focusCell, redo, reloadOpenQuote, requestReview, save, saveAsFile,
  setTab, showDialog, undo,
} from './actions.js';
import {
  Banner, Button, Count, Dialog, Empty, Field, Mark, Money, NumberInput, Select, Tabs, Tag, TextInput,
  hasPendingInput, isComposing,
} from './widgets.js';
import { canEdit } from '../core/model.js';
import { costVerdict } from '../core/calc.js';
import { formatInt, parseMoney, todayLocalISO } from '../core/num.js';
import { LABELS } from '../core/labels.js';
import { HeaderTab } from './header-tab.js';
import { ItemsTab } from './items-tab.js';
import { CostTab } from './cost-tab.js';
import { ChecksTab } from './checks-tab.js';
import { OutputTab } from './output-tab.js';
import { startRevisionAction } from './actions-review.js';
import { isApprover } from './roles.js';
import './picker.js';
import './import-dialog.js';

const TAB_IDS = Object.freeze(['header', 'items', 'cost', 'checks', 'output']);
const TAB_PANELS = Object.freeze({
  header: HeaderTab, items: ItemsTab, cost: CostTab, checks: ChecksTab, output: OutputTab,
});
const STATUS_KIND = Object.freeze({ draft: 'neutral', review: 'warn', final: 'brand', imported: 'neutral' });
const ADJUST_MODES = Object.freeze(['round', 'floor', 'ceil', 'none', 'manual']);
const ADJUST_UNITS = Object.freeze([1000, 10000, 100000, 1000000]);
const SHOWN_CHECKS = 5;
const FINAL_BANNER = '확정된 견적입니다. 고치려면 개정을 시작하세요.';
const IMPORTED_BANNER = '가져온 견적입니다. 고치려면 복사해서 새 견적으로 만드세요.';
// without the work folder there is no 개정 and no copy (files mode)
const FINAL_BANNER_FILES = '확정된 견적입니다. 고치려면 작업 폴더를 연결한 PC에서 개정을 시작하세요.';
const IMPORTED_BANNER_FILES = '가져온 견적입니다. 고치려면 작업 폴더를 연결한 PC에서 복사해 새 견적으로 만드세요.';
const UNKNOWN_PERSON = '알 수 없는 사람';

/** 'YYYY-MM-DD HH:MM' of an ISO time in local time ('' when there is none). */
function localStamp(iso) {
  if (typeof iso !== 'string' || iso === '') return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${todayLocalISO(date)} ${hh}:${mm}`;
}

/** A mark-up rate as text: 3 -> '3', 2.5 -> '2.5'. */
function rateText(rate) {
  return typeof rate === 'number' && Number.isFinite(rate) ? String(rate) : '-';
}

/** A percentage with one decimal ('—' when there is none). */
function pctText(pct) {
  return typeof pct === 'number' && Number.isFinite(pct) ? `${pct.toFixed(1)}%` : '—';
}

/** The adjust rule as the total line names it: '백만원 반올림', '조정 없음', '직접 입력'. */
function ruleText(adjust) {
  if (adjust.mode === 'none' || adjust.mode === 'manual') return LABELS.adjustMode[adjust.mode];
  return `${LABELS.adjustUnit[adjust.unit] ?? ''} ${LABELS.adjustMode[adjust.mode] ?? ''}`.trim();
}

/** Errors and warnings that are neither fixed nor acknowledged. */
function openChecks(checks) {
  return (Array.isArray(checks) ? checks : [])
    .filter((check) => (check.level === 'error' || check.level === 'warn') && !check.acked);
}

function countsOf(checks) {
  const list = openChecks(checks);
  const errors = list.filter((check) => check.level === 'error').length;
  return { list, errors, warns: list.length - errors };
}

/** The two counts (errors red, warnings amber) shown on the 점검 tab and in the panel. */
function CheckCounts({ errors, warns }) {
  if (errors + warns === 0) return null;
  return html`
    ${errors > 0 && html`<${Count} kind="danger" label=${`오류 ${errors}건`}>${errors}<//>`}
    ${warns > 0 && html`<${Count} kind="warn" label=${`경고 ${warns}건`}>${warns}<//>`}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// dialogs

/** Unsaved changes before another quote is opened or this one closed: 저장 / 버리기 / 취소. */
function UnsavedDialog({ project, isNew = false, onSave, onDiscard }) {
  const footer = html`
    <${Button} onClick=${closeDialog}>취소<//>
    <${Button} kind="danger" onClick=${onDiscard}>버리기<//>
    <${Button} kind="primary" autoFocus onClick=${onSave}>저장<//>`;
  return html`
    <${Dialog} title="저장하지 않은 변경이 있습니다" onClose=${closeDialog} footer=${footer}>
      <p>
        ${project ? `"${project}"의 ` : ''}바뀐 내용을 저장할까요?
        ${isNew ? ' 아직 한 번도 저장하지 않았습니다. 버리면 이 견적은 없어집니다.' : ' 버리면 마지막으로 저장한 내용만 남습니다.'}
      </p>
    <//>`;
}

/** Somebody else saved (or removed) the file since it was opened: 다시 불러오기 / 다른 이름으로 저장 / 덮어쓰기. */
function ConflictDialog({ conflict }) {
  const hasFile = useStore((s) => Boolean(s.open && s.open.fileName));
  const deleted = Boolean(conflict && conflict.deleted);
  const who = conflict && conflict.savedBy ? conflict.savedBy : UNKNOWN_PERSON;
  const when = localStamp(conflict && conflict.savedAt);
  const run = (fn) => () => {
    closeDialog();
    fn();
  };
  const footer = html`
    <${Button} onClick=${closeDialog}>취소<//>
    ${!deleted && hasFile && html`<${Button} onClick=${run(reloadOpenQuote)}>다시 불러오기<//>`}
    <${Button} onClick=${run(() => save({ asNew: true }))}>다른 이름으로 저장<//>
    <${Button} kind=${deleted ? 'primary' : 'danger'} onClick=${run(() => save({ force: true }))}>
      ${deleted ? '다시 저장' : '덮어쓰기'}
    <//>`;
  if (deleted) {
    return html`
      <${Dialog} title="파일이 지워졌습니다" onClose=${closeDialog} footer=${footer}>
        <p>작업 폴더에서 이 견적 파일이 없어졌습니다. 지금 내용으로 다시 저장하거나 다른 이름으로 저장하세요.</p>
      <//>`;
  }
  return html`
    <${Dialog} title="파일이 바뀌었습니다" onClose=${closeDialog} footer=${footer}>
      <div class="ui-stack ui-stack--sm">
        <p class="ed-conflict__who">다른 사람이 저장했습니다 — ${who}${when ? ` · ${when}` : ''}</p>
        <p class="ui-small">이 견적을 연 뒤에 파일이 다시 저장되었습니다. 어떻게 할지 고르세요.</p>
        <ul class="ed-conflict__list ui-small ui-muted">
          <li>다시 불러오기: 그 사람이 저장한 내용을 엽니다. 지금 고친 내용은 버립니다.</li>
          <li>다른 이름으로 저장: 지금 내용을 새 파일로 저장합니다. 두 파일이 모두 남습니다.</li>
          <li>덮어쓰기: 그 사람이 저장한 내용 대신 지금 내용을 저장합니다.</li>
        </ul>
      </div>
    <//>`;
}

/**
 * Work kept in this browser that the opened file does not hold: 이어서 작업 / 버리기. It has to be answered (no ×,
 * Escape or backdrop): either answer is a choice about that work.
 */
function RecoverDialog({ at, fileChanged, filesMode = false, onResume, onDiscard }) {
  const when = localStamp(at);
  const footer = html`
    <${Button} kind="danger" onClick=${onDiscard}>버리기<//>
    <${Button} kind="primary" autoFocus onClick=${onResume}>이어서 작업<//>`;
  return html`
    <${Dialog} title=${`저장하지 않은 작업이 남아 있습니다${when ? ` (${when})` : ''}`} footer=${footer}>
      <div class="ui-stack ui-stack--sm">
        <p>이 브라우저에 임시로 보관해 둔 작업입니다. 이어서 작업하면 그 내용을 열고, 버리면 파일에 저장된 내용만 남습니다.</p>
        ${fileChanged && !filesMode && html`
          <p class="ui-small">그 뒤에 파일이 다시 저장되었습니다. 이어서 작업한 뒤 저장하면 어느 쪽을 남길지 묻습니다.</p>`}
        ${fileChanged && filesMode && html`
          <p class="ui-small">지금 연 것은 이 작업을 보관한 뒤에 나중에 저장된 파일입니다. 이어서 작업하면 그 파일에서 바뀐
            내용은 빠집니다. 필요하면 버리고 파일 내용으로 작업하세요.</p>`}
      </div>
    <//>`;
}

registerDialog('unsaved', UnsavedDialog);
registerDialog('conflict', ConflictDialog);
registerDialog('recover', RecoverDialog);

// ---------------------------------------------------------------------------------------------------------------------
// right panel

function SumLine({ label, won, signed = false, strong = false }) {
  return html`
    <div class=${`ed-sum__line${strong ? ' is-strong' : ''}`}>
      <dt>${label}</dt>
      <dd><${Money} won=${won} signed=${signed} /></dd>
    </div>`;
}

/** The adjust rule: mode and unit, or a total typed by hand with the label of its cover line. */
function AdjustEditor({ quote, totals, editable }) {
  const adjust = quote.pricing.adjust;
  const [error, setError] = useState('');
  const setAdjust = (patch) => edit({ type: 'setPricing', patch: { adjust: patch } });
  const setMode = (mode) => {
    setError('');
    setAdjust(mode === 'manual' && adjust.manualTotal === null ? { mode, manualTotal: totals.totalWon } : { mode });
  };
  const commitTotal = (text) => {
    const parsed = parseMoney(text);
    if (!parsed.ok || parsed.value < 0) {
      setError('0 이상의 금액을 원 단위 숫자로 넣으세요.');
      return;
    }
    setError('');
    setAdjust({ manualTotal: parsed.value });
  };
  const modeOptions = ADJUST_MODES.map((mode) => ({ value: mode, label: LABELS.adjustMode[mode] }));
  const unitOptions = ADJUST_UNITS.map((unit) => ({ value: unit, label: LABELS.adjustUnit[unit] }));
  const rounding = adjust.mode !== 'none' && adjust.mode !== 'manual';
  return html`
    <div class="ed-adjust" role="group" aria-label="합계 조정 방식">
      <div class="ed-adjust__row">
        ${rounding && html`
          <${Select} size="sm" ariaLabel="조정 단위" value=${adjust.unit} options=${unitOptions} disabled=${!editable}
            onChange=${(unit) => setAdjust({ unit })} />`}
        <${Select} size="sm" ariaLabel="조정 방식" value=${adjust.mode} options=${modeOptions} disabled=${!editable}
          onChange=${setMode} />
      </div>
      ${adjust.mode === 'manual' && html`
        <${Field} label="合計金額 직접 입력 (원)" error=${error}>
          <${NumberInput} size="sm" value=${adjust.manualTotal === null ? '' : formatInt(adjust.manualTotal)}
            disabled=${!editable}
            onCommit=${commitTotal} />
        <//>
        <${Field} label="조정 줄 이름" hint="갑지의 조정 줄에 이 이름이 인쇄됩니다.">
          <${TextInput} size="sm" value=${adjust.label} disabled=${!editable}
            onCommit=${(text) => setAdjust({ label: text.trim() === '' ? '조정' : text.trim() })} />
        <//>`}
    </div>`;
}

function TotalsSection({ quote, totals, editable }) {
  const { pricing } = quote;
  return html`
    <section class="ed-side__section" aria-labelledby="ed-sum-title">
      <h3 class="ed-side__title" id="ed-sum-title">합계 (원)</h3>
      <dl class="ed-sum">
        <${SumLine} label="직접비 합계" won=${totals.directWon} />
        ${typeof pricing.safetyRate === 'number' && html`
          <${SumLine} label=${`안전관리비 ${rateText(pricing.safetyRate)}%`} won=${totals.safetyWon} />`}
        <${SumLine} label=${`관리비 ${rateText(pricing.mgmtRate)}%`} won=${totals.mgmtWon} />
        <${SumLine} label=${`기업이윤 ${rateText(pricing.profitRate)}%`} won=${totals.profitWon} />
        <${SumLine} label="소계" won=${totals.sumWon} strong />
        <${SumLine} label=${pricing.adjust.mode === 'none' ? LABELS.adjustMode.none : `조정 · ${ruleText(pricing.adjust)}`}
          won=${totals.adjustWon} signed />
      </dl>
      <div class="ed-total">
        <span class="ed-total__label">合計金額</span>
        <${Money} class="ed-total__value" won=${totals.totalWon} />
      </div>
      <p class="ed-total__vat">부가가치세 별도</p>
      <${AdjustEditor} quote=${quote} totals=${totals} editable=${editable} />
    </section>`;
}

function CostSection({ totals, thresholds }) {
  const { cost } = totals;
  // No cost typed in at all: a cost ratio of 0 % (and a margin of 100 %) would only mislead.
  const nothing = cost.enteredWon === 0 && cost.missingCount > 0;
  const costPct = nothing ? null : cost.costPct;
  const marginPct = nothing ? null : cost.marginPct;
  const verdict = costPct === null ? 'none' : costVerdict(costPct, thresholds);
  const width = costPct === null ? 0 : Math.min(Math.max(costPct, 0), 100);
  return html`
    <section class="ed-side__section" aria-labelledby="ed-cost-title">
      <h3 class="ed-side__title" id="ed-cost-title">원가 · 마진</h3>
      <div class="ed-kv">
        <span>총원가 (입력분)</span>
        <${Money} won=${cost.enteredWon} />
      </div>
      <div class="ed-bar" role="img" aria-label=${`원가율 ${pctText(costPct)}`}>
        <span class=${`ed-bar__fill is-${verdict}`} style=${{ width: `${width}%` }}></span>
      </div>
      <div class="ed-kv ed-kv--split ui-small">
        <span>원가율 <span class="ui-num">${pctText(costPct)}</span></span>
        <span>이익률 <span class="ui-num">${pctText(marginPct)}</span></span>
      </div>
      ${cost.missingCount > 0 && html`
        <p class="ed-side__note">
          원가 미입력 ${cost.missingCount}건 — ${nothing ? '원가를 넣으면 원가율이 나옵니다' : '실제 원가율은 더 높습니다'}
        </p>`}
    </section>`;
}

function ChecksSection({ checks }) {
  const { list, errors, warns } = countsOf(checks);
  const go = (check) => () => (check.target ? focusCell(check.target) : setTab('checks'));
  return html`
    <section class="ed-side__section" aria-labelledby="ed-checks-title">
      <h3 class="ed-side__title" id="ed-checks-title">
        <span>점검</span>
        <${CheckCounts} errors=${errors} warns=${warns} />
      </h3>
      ${list.length === 0
        ? html`<p class="ui-small ui-muted">남은 오류·경고가 없습니다.</p>`
        : html`
          <ul class="ed-checks">
            ${list.slice(0, SHOWN_CHECKS).map((check) => html`
              <li key=${check.key || check.id}>
                <button type="button" class="ed-check" onClick=${go(check)}>
                  <${Mark} kind=${check.level} />
                  <span class="ed-check__text">${check.title}</span>
                </button>
              </li>`)}
          </ul>`}
      ${list.length > SHOWN_CHECKS && html`
        <button type="button" class="ed-link" onClick=${() => setTab('checks')}>
          나머지 ${list.length - SHOWN_CHECKS}건은 점검 탭에서 보기
        </button>`}
    </section>`;
}

function SidePanel({ open, settings }) {
  const editable = canEdit(open.quote);
  return html`
    <aside class="ed-side" aria-label="합계와 점검">
      <${TotalsSection} quote=${open.quote} totals=${open.totals} editable=${editable} />
      <${CostSection} totals=${open.totals} thresholds=${settings ? settings.thresholds : null} />
      <${ChecksSection} checks=${open.checks} />
    </aside>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// title line, actions, keys

function Actions({ open, mode, isApprover }) {
  const status = open.quote.meta.status;
  const folder = mode === 'folder';
  const saveButton = folder
    ? html`<${Button} kind="primary" onClick=${() => save()}>저장 <kbd>Ctrl+S</kbd><//>`
    : html`<${Button} kind="primary" onClick=${saveAsFile}>파일로 저장 <kbd>Ctrl+S</kbd><//>`;
  if (status === 'draft' || status === 'review') {
    return html`
      <div class="ed-actions">
        ${folder && status === 'draft' && html`<${Button} onClick=${requestReview}>검토 요청<//>`}
        ${folder && status === 'review' && html`<${Button} onClick=${backToDraft}>작성중으로<//>`}
        ${folder && isApprover && html`<${Button} onClick=${() => showDialog('finalize')}>확정<//>`}
        ${saveButton}
      </div>`;
  }
  if (status === 'final') {
    return folder ? html`
      <div class="ed-actions">
        <${Button} kind="primary" onClick=${startRevisionAction}>개정 시작<//>
      </div>` : null;
  }
  if (status === 'imported') {
    return folder ? html`
      <div class="ed-actions">
        <${Button} kind="primary" onClick=${() => copyQuote(open.fileName)}>복사해서 새 견적<//>
      </div>` : null;
  }
  return null;
}

function TitleLine({ open }) {
  const { header, meta } = open.quote;
  const facts = [header.customer || '거래처 미입력', `견적일 ${header.date || '-'}`, `R${meta.rev}`];
  return html`
    <div class="ed-title">
      <h2 class="ed-title__name">${header.project || '새 견적'}</h2>
      <${Tag} kind=${STATUS_KIND[meta.status] ?? 'neutral'} dashed=${meta.status === 'imported'}>
        ${LABELS.status[meta.status] ?? meta.status}
      <//>
      <span class="ed-title__meta">
        ${facts.join(' · ')}
        ${open.dirty && html`<span class="ed-title__dirty"> · 저장 안 한 변경 있음</span>`}
      </span>
    </div>`;
}

/** Ctrl/⌘+S saves, Ctrl/⌘+Z undoes, Ctrl/⌘+Shift+Z and Ctrl/⌘+Y redo (not while a dialog is open or an IME composes). */
function onGlobalKey(event) {
  const s = store.get();
  if (!s.open || !(event.ctrlKey || event.metaKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === 's') {
    event.preventDefault(); // never the browser's "save page", whatever happens next
    if (s.dialog || isComposing(event)) return;
    if (s.mode === 'folder') save();
    else saveAsFile();
    return;
  }
  const isUndo = key === 'z' && !event.shiftKey;
  const isRedo = (key === 'z' && event.shiftKey) || key === 'y';
  if (!isUndo && !isRedo) return;
  if (s.dialog || isComposing(event) || hasPendingInput()) return; // typing in a field: the browser undoes it
  event.preventDefault();
  if (isUndo) undo();
  else redo();
}

function onBeforeUnload(event) {
  const { open } = store.get();
  if (!open || !open.dirty) return;
  event.preventDefault();
  event.returnValue = '';
}

/**
 * The editor pane: the open quote with its tabs and the right panel; an empty state when nothing is open.
 * @returns {any}
 */
export function Editor() {
  const v = useStore((s) => ({
    open: s.open, tab: s.tab, mode: s.mode, userName: s.userName, settings: s.settings,
  }));
  useEffect(() => {
    window.addEventListener('keydown', onGlobalKey);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('keydown', onGlobalKey);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  if (!v.open) {
    return html`
      <section class="ed-empty" aria-label="견적 편집">
        <${Empty} title="열린 견적이 없습니다">
          <p class="ui-small ui-muted">
            ${v.mode === 'folder'
              ? '왼쪽 목록에서 견적을 고르거나 + 새 견적으로 시작하세요.'
              : '파일 열기로 견적 작업 파일(.json)을 여세요.'}
          </p>
        <//>
      </section>`;
  }

  const { open } = v;
  const status = open.quote.meta.status;
  const approverHere = isApprover(v);
  const counts = countsOf(open.checks);
  const tabs = TAB_IDS.map((id) => ({
    id,
    label: LABELS.tab[id],
    badge: id === 'checks' && counts.list.length > 0
      ? html`<${CheckCounts} errors=${counts.errors} warns=${counts.warns} />`
      : undefined,
  }));
  const tab = TAB_IDS.includes(v.tab) ? v.tab : 'header';
  const Panel = TAB_PANELS[tab];
  // key: every quote shown is a session of its own, so no field error or typed text of one quote shows on the next.
  return html`
    <div class="ed-root" key=${open.session}>
      <section class="ed-main" aria-label="견적 편집">
        <header class="ed-head">
          <${TitleLine} open=${open} />
          <${Actions} open=${open} mode=${v.mode} isApprover=${approverHere} />
        </header>
        ${status === 'final' && html`
          <${Banner} kind="warn" class="ed-banner">${v.mode === 'folder' ? FINAL_BANNER : FINAL_BANNER_FILES}<//>`}
        ${status === 'imported' && html`
          <${Banner} kind="warn" class="ed-banner">${v.mode === 'folder' ? IMPORTED_BANNER : IMPORTED_BANNER_FILES}<//>`}
        <${Tabs} class="ed-tabs" items=${tabs} value=${tab} onChange=${setTab} ariaLabel="견적 편집 탭" idBase="ed-tab" />
        <div class="ed-panel" role="tabpanel" id=${`ed-tab-${tab}-panel`} aria-labelledby=${`ed-tab-${tab}`}>
          <${Panel} />
        </div>
      </section>
      <${SidePanel} open=${open} settings=${v.settings} />
    </div>`;
}
