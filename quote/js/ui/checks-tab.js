// The tab 점검 of the editor: the gate before a quotation leaves the company. Errors block finalizing unless the
// approver records a reason, warnings need an acknowledgement, the two manual checks need a tick; what was let
// through is listed with who, when and why. From R1 on the tab first shows what changed since the previous
// submission. Also the finalize dialog (확정), opened by the editor's 확정 button.
import { html, useEffect, useMemo, useState } from '../vendor/ui.js';
import { registerDialog, useStore } from './state.js';
import { closeDialog, edit, focusCell, recheck, setTab, toast } from './actions.js';
import { finalizeQuote, finalizeRefusal } from './actions-review.js';
import { isApprover } from './roles.js';
import { Button, Checkbox, Dialog, Field, Mark, Money, TextArea, isComposing } from './widgets.js';
import { canEdit } from '../core/model.js';
import { canFinalize } from '../core/checks.js';
import { diffSnapshot, previousFinal } from '../core/revision.js';
import { todayLocalISO } from '../core/num.js';

const MANUAL_PREFIX = 'manual.';
const BLOCKERS_SHOWN = 8;
const MSG = Object.freeze({
  fixFirst: '고쳐야 확정할 수 있습니다',
  approverOnly: '확정자만 사유를 적어 통과시킬 수 있습니다',
  reasonNeeded: '사유를 적으세요',
  reasonHint: '사유를 적으면 이 오류를 남긴 채 확정할 수 있습니다. 사유는 내부용 원가계산서에 남습니다.',
  manualLead: '프로그램이 볼 수 없는 것입니다. 직접 확인한 뒤 표시하세요.',
  noneOpen: '남은 오류·경고가 없습니다.',
  readOnly: '확정된 견적입니다. 점검 내용은 볼 수만 있습니다.',
  importedReadOnly: '가져온 견적입니다. 점검 내용은 볼 수만 있습니다.',
  hasErrors: '오류가 남아 있으면 확정할 수 없습니다',
  hasWarnings: '경고를 모두 확인하면 확정할 수 있습니다',
  allClear: '남은 오류·경고가 없습니다. 확정할 수 있습니다.',
  allClearWriter: '남은 오류·경고가 없습니다. 확정자에게 검토를 요청하세요.',
  filesOpen: '남은 오류·경고를 처리하세요. 확정은 작업 폴더에서만 합니다.',
  filesClear: '남은 오류·경고가 없습니다. 확정은 작업 폴더에서만 합니다.',
  noDiff: '바뀐 곳이 없습니다.',
  finalLead: '확정하면 이 견적은 고칠 수 없습니다. 고치려면 개정을 시작해야 합니다.',
  checksHint: '점검 탭에서 처리한 뒤 확정하세요',
  revReasonNeeded: '개정본은 변경 사유를 적어야 확정할 수 있습니다',
  revReasonHint: '갑지의 改訂履歷에 인쇄됩니다.',
  firstReasonHint: '첫 제출본(R0)은 비워 두어도 됩니다.',
  sealHere: '직인: 이 PC에 등록됨',
  sealMissing: '직인: 이 PC에 없음 — 설정에서 등록할 수 있습니다',
  noName: '이름 없음',
});

/** 'YYYY-MM-DD HH:MM' of an ISO time in local time ('' when there is none). */
function localStamp(iso) {
  if (typeof iso !== 'string' || iso === '') return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${todayLocalISO(date)} ${hh}:${mm}`;
}

/** Who and when, for the record of an acknowledgement or a tick: '확정자 · 2026-12-03 10:21'. */
function whoWhen(entry) {
  const who = typeof entry?.by === 'string' && entry.by.trim() !== '' ? entry.by.trim() : MSG.noName;
  const when = localStamp(entry?.at);
  return when === '' ? who : `${who} · ${when}`;
}

const isOpenIssue = (check) => (check.level === 'error' || check.level === 'warn') && !check.acked;
const isManual = (check) => check.resolve === 'manual';
const manualName = (check) => check.id.slice(MANUAL_PREFIX.length);
const nowIso = () => new Date().toISOString();

/** The numbers of the headline: open errors and warnings (manual ticks included), acknowledged items, passed lines. */
function countsOf(checks) {
  const counts = { errors: 0, warns: 0, acked: 0, passed: 0 };
  for (const check of checks) {
    if (check.level === 'pass') counts.passed += 1;
    else if (check.level === 'error' || check.level === 'warn') {
      if (check.acked) counts.acked += 1;
      else if (check.level === 'error') counts.errors += 1;
      else counts.warns += 1;
    }
  }
  return counts;
}

// ---------------------------------------------------------------------------------------------------------------------
// what changed since the previous submission

/** The change list of a quote from R1 on (null before R1 or without the previous record). */
function useDiff(quote) {
  return useMemo(() => {
    const previous = previousFinal(quote);
    if (!(quote.meta.rev >= 1) || !previous?.snapshot) return null;
    try {
      return { previous, ...diffSnapshot(previous.snapshot, quote) };
    } catch {
      return null;
    }
  }, [quote]);
}

function DiffSection({ quote, diff }) {
  return html`
    <section class="chk-sec chk-diff" aria-labelledby="chk-diff-title">
      <h3 class="chk-sec__title" id="chk-diff-title">
        직전 제출본 대비 변경
        <span class="chk-sec__sub">R${diff.previous.rev} → R${quote.meta.rev}</span>
      </h3>
      ${diff.changes.length === 0
        ? html`<p class="chk-sec__empty">${MSG.noDiff}</p>`
        : html`
          <div class="chk-diff__scroll">
            <table class="chk-diff__table">
              <thead>
                <tr><th scope="col">항목</th><th scope="col">이전</th><th scope="col">이후</th>
                  <th scope="col" class="is-num">증감 (원)</th></tr>
              </thead>
              <tbody>
                ${diff.changes.map((change, i) => html`
                  <tr key=${i} class="chk-diff__row" data-kind=${change.kind}>
                    <th scope="row">${change.label}</th>
                    <td>${change.before === '' ? '(없음)' : change.before}</td>
                    <td>${change.after === '' ? '(삭제)' : change.after}</td>
                    <td class="is-num">${change.deltaWon === 0 ? '—' : html`<${Money} won=${change.deltaWon} signed />`}</td>
                  </tr>`)}
              </tbody>
            </table>
          </div>`}
      <p class="chk-diff__total">
        合計金額 <${Money} won=${diff.totalBefore} /> → <${Money} won=${diff.totalAfter} />원<span
          class="chk-diff__delta"> · 증감 ${diff.deltaWon === 0 ? '없음' : html`<${Money} won=${diff.deltaWon} signed />원`}</span>
      </p>
    </section>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// one check

/** The small form under an error that the approver lets through: a required reason. */
function ReasonForm({ check, userName, onClose }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const submit = (event) => {
    if (event) event.preventDefault();
    const reason = text.trim();
    if (reason === '') {
      setError(MSG.reasonNeeded);
      return;
    }
    edit({ type: 'setAck', key: check.key, ack: { by: userName, at: nowIso(), reason } });
    onClose();
  };
  // Escape in the empty field closes the form (with text in it, Escape first takes the text back out).
  const onKeyDown = (event) => {
    if (event.key !== 'Escape' || isComposing(event) || event.currentTarget.value !== '') return;
    event.preventDefault();
    onClose();
  };
  return html`
    <form class="chk-reason" onSubmit=${submit} noValidate>
      <${Field} label="통과 사유" required error=${error} hint=${MSG.reasonHint}>
        <${TextArea} value=${text} rows=${2} autoFocus onKeyDown=${onKeyDown}
          onInput=${(value) => {
            setText(value);
            if (error) setError('');
          }}
          onEnter=${() => submit(null)} />
      <//>
      <div class="chk-reason__acts">
        <${Button} size="sm" onClick=${onClose}>취소<//>
        <${Button} size="sm" kind="primary" type="submit">통과<//>
      </div>
    </form>`;
}

function OpenCheck({ check, editable, approver, userName, reasonOpen, onReason, onReasonClose }) {
  const ack = () => edit({ type: 'setAck', key: check.key, ack: { by: userName, at: nowIso(), reason: '' } });
  const passable = editable && check.resolve === 'reason';
  return html`
    <li class=${`chk-item is-${check.level}`} data-check=${check.id}>
      <${Mark} kind=${check.level} />
      <div class="chk-item__body">
        <p class="chk-item__title">${check.title}</p>
        ${check.detail && html`<p class="chk-item__detail">${check.detail}</p>`}
        ${check.resolve === 'fix' && html`<p class="chk-item__note">${MSG.fixFirst}</p>`}
        ${passable && !approver && html`<p class="chk-item__note">${MSG.approverOnly}</p>`}
      </div>
      <div class="chk-item__acts">
        ${check.target && html`
          <${Button} size="sm" kind="ghost" onClick=${() => focusCell(check.target)}>칸으로 이동<//>`}
        ${editable && check.resolve === 'ack' && html`<${Button} size="sm" onClick=${ack}>확인<//>`}
        ${passable && approver && !reasonOpen && html`
          <${Button} size="sm" onClick=${onReason}>사유 적고 통과<//>`}
      </div>
      ${reasonOpen && html`<${ReasonForm} check=${check} userName=${userName} onClose=${onReasonClose} />`}
    </li>`;
}

function AckedCheck({ check, entry, editable }) {
  const reason = typeof entry?.reason === 'string' ? entry.reason.trim() : '';
  const undo = () => edit({ type: 'setAck', key: check.key, ack: null });
  return html`
    <li class=${`chk-item is-acked is-${check.level}`} data-check=${check.id}>
      <${Mark} kind=${check.level} />
      <div class="chk-item__body">
        <p class="chk-item__title">${check.title}</p>
        ${check.detail && html`<p class="chk-item__detail">${check.detail}</p>`}
        <p class="chk-item__who">${reason === '' ? '확인' : '사유 적고 통과'} · ${whoWhen(entry)}</p>
        ${reason !== '' && html`<p class="chk-item__reason">사유: ${reason}</p>`}
      </div>
      <div class="chk-item__acts">
        ${editable && html`<${Button} size="sm" kind="ghost" onClick=${undo}>취소<//>`}
      </div>
    </li>`;
}

function ManualCheck({ check, entry, editable, userName }) {
  const name = manualName(check);
  const toggle = (on) => edit({ type: 'setManualCheck', name, value: on ? { by: userName, at: nowIso() } : null });
  return html`
    <li class=${`chk-item chk-item--manual${check.acked ? ' is-acked' : ''}`} data-check=${check.id}>
      <${Checkbox} class="chk-manual" checked=${check.acked} disabled=${!editable} label=${check.title}
        onChange=${toggle} />
      ${check.acked && html`<span class="chk-item__who">${whoWhen(entry)}</span>`}
    </li>`;
}

function Section({ id, title, mark, count, lead, children }) {
  return html`
    <section class=${`chk-sec chk-sec--${id}`} aria-labelledby=${`chk-${id}-title`}>
      <h3 class="chk-sec__title" id=${`chk-${id}-title`}>
        ${mark && html`<${Mark} kind=${mark} />`}
        <span>${title}</span>${count !== undefined && html` <span class="chk-sec__count ui-num">${count}</span>`}
      </h3>
      ${lead && html`<p class="chk-sec__lead">${lead}</p>`}
      ${children}
    </section>`;
}

/** What the headline says beside the counts. */
function headlineNote(counts, status, folder, approver) {
  const open = counts.errors + counts.warns > 0;
  if (status === 'final') return MSG.readOnly;
  if (status === 'imported') return MSG.importedReadOnly;
  if (!folder) return open ? MSG.filesOpen : MSG.filesClear;
  if (counts.errors > 0) return MSG.hasErrors;
  if (counts.warns > 0) return MSG.hasWarnings;
  return approver ? MSG.allClear : MSG.allClearWriter;
}

function Headline({ counts, note }) {
  const parts = [
    ['오류', counts.errors, 'is-error'], ['경고', counts.warns, 'is-warn'], ['확인함', counts.acked, 'is-acked'],
    ['통과', counts.passed, 'is-pass'],
  ];
  return html`
    <div class="chk-head">
      <p class="chk-counts">
        ${parts.map(([name, value, cls], i) => html`
          ${i > 0 && html`<span class="chk-counts__sep"> · </span>`}
          <span class=${`chk-count${value > 0 ? ` ${cls}` : ''}`}>${name} <b class="ui-num">${value}</b></span>`)}
      </p>
      <p class="chk-head__note" role="status">${note}</p>
    </div>`;
}

/**
 * The tab "점검" of the editor.
 * @returns {any}
 */
export function ChecksTab() {
  const v = useStore((s) => ({ open: s.open, mode: s.mode, userName: s.userName, settings: s.settings }));
  const [reasonKey, setReasonKey] = useState(null);
  const quote = v.open ? v.open.quote : null;
  const checks = v.open && Array.isArray(v.open.checks) ? v.open.checks : [];
  const diff = useDiff(quote ?? { meta: { rev: 0 }, revisions: [] });
  const openKeys = checks.filter(isOpenIssue).map((check) => check.key).join('\n');
  useEffect(() => {
    if (reasonKey !== null && !openKeys.split('\n').includes(reasonKey)) setReasonKey(null);
  }, [openKeys, reasonKey]);
  if (!quote) return null;

  const editable = canEdit(quote);
  const approver = isApprover(v);
  const counts = countsOf(checks);
  const errors = checks.filter((check) => check.level === 'error' && !check.acked);
  const warns = checks.filter((check) => check.level === 'warn' && !check.acked && !isManual(check));
  const manual = checks.filter(isManual);
  const acked = checks.filter((check) => (check.level === 'error' || check.level === 'warn') && check.acked
    && !isManual(check));
  const infos = checks.filter((check) => check.level === 'info' && !(diff && check.id === 'rev.diff'));
  const passes = checks.filter((check) => check.level === 'pass');
  const acks = quote.acks ?? {};
  const ticks = quote.manualChecks ?? {};

  const openLine = (check) => html`
    <${OpenCheck} key=${check.key} check=${check} editable=${editable} approver=${approver} userName=${v.userName}
      reasonOpen=${reasonKey === check.key} onReason=${() => setReasonKey(check.key)}
      onReasonClose=${() => setReasonKey(null)} />`;

  return html`
    <div class="chk-tab">
      <${Headline} counts=${counts} note=${headlineNote(counts, quote.meta.status, v.mode === 'folder', approver)} />
      ${diff && html`<${DiffSection} quote=${quote} diff=${diff} />`}
      ${errors.length > 0 && html`
        <${Section} id="errors" title="오류" mark="error" count=${errors.length}>
          <ul class="chk-list">${errors.map(openLine)}</ul>
        <//>`}
      ${warns.length > 0 && html`
        <${Section} id="warns" title="경고" mark="warn" count=${warns.length}>
          <ul class="chk-list">${warns.map(openLine)}</ul>
        <//>`}
      ${errors.length + warns.length === 0 && html`<p class="chk-none">${MSG.noneOpen}</p>`}
      ${manual.length > 0 && html`
        <${Section} id="manual" title="직접 확인" lead=${MSG.manualLead}>
          <ul class="chk-list">
            ${manual.map((check) => html`
              <${ManualCheck} key=${check.key} check=${check} entry=${ticks[manualName(check)]} editable=${editable}
                userName=${v.userName} />`)}
          </ul>
        <//>`}
      ${acked.length > 0 && html`
        <${Section} id="acked" title="확인함" mark="ok" count=${acked.length}>
          <ul class="chk-list">
            ${acked.map((check) => html`
              <${AckedCheck} key=${check.key} check=${check} entry=${acks[check.key]} editable=${editable} />`)}
          </ul>
        <//>`}
      ${infos.length > 0 && html`
        <${Section} id="infos" title="정보" mark="info">
          <ul class="chk-list">
            ${infos.map((check) => html`
              <li key=${check.key} class="chk-item is-info" data-check=${check.id}>
                <${Mark} kind="info" />
                <div class="chk-item__body">
                  <p class="chk-item__title">${check.title}</p>
                  ${check.detail && html`<p class="chk-item__detail">${check.detail}</p>`}
                </div>
              </li>`)}
          </ul>
        <//>`}
      ${passes.length > 0 && html`
        <${Section} id="passes" title="통과" mark="ok" count=${passes.length}>
          <ul class="chk-passes">
            ${passes.map((check) => html`<li key=${check.key} class="chk-pass" data-check=${check.id}>${check.title}</li>`)}
          </ul>
        <//>`}
    </div>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// finalize dialog

function FinalizeDialog() {
  const v = useStore((s) => ({
    open: s.open, mode: s.mode, userName: s.userName, settings: s.settings, seal: s.seal,
  }));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const refusal = finalizeRefusal(v);
  const quote = v.open ? v.open.quote : null;
  const diff = useDiff(quote ?? { meta: { rev: 0 }, revisions: [] });
  useEffect(() => {
    recheck(); // the gate below follows the settings and the seal as they are now
  }, []);
  useEffect(() => {
    if (!refusal) return;
    toast('warn', refusal);
    closeDialog();
  }, [refusal]);
  if (refusal) return null;

  const { totals, checks } = v.open;
  const { header, meta } = quote;
  const gate = canFinalize(checks);
  const needsReason = meta.rev >= 1;
  const confirm = () => {
    const text = reason.trim();
    if (needsReason && text === '') {
      setError(MSG.revReasonNeeded);
      return;
    }
    closeDialog();
    finalizeQuote(text);
  };
  const goChecks = () => {
    closeDialog();
    setTab('checks');
  };
  const footer = html`
    <${Button} onClick=${closeDialog}>취소<//>
    <${Button} kind="primary" disabled=${!gate.ok} onClick=${confirm}>확정<//>`;
  const shown = gate.blockers.slice(0, BLOCKERS_SHOWN);
  return html`
    <${Dialog} title="확정" onClose=${closeDialog} footer=${footer} class="chk-fin-dialog">
      <div class="chk-fin">
        <p class="chk-fin__lead">${MSG.finalLead}</p>
        <dl class="chk-fin__facts">
          <div><dt>프로젝트</dt><dd>${header.project || '(이름 없음)'}</dd></div>
          <div><dt>거래처</dt><dd>${header.customer || '(미입력)'}</dd></div>
          <div>
            <dt>合計金額</dt>
            <dd><${Money} class="chk-fin__total" won=${totals.totalWon} />원 <span class="chk-fin__vat">부가가치세 별도</span></dd>
          </div>
          <div>
            <dt>확정 번호</dt>
            <dd>R${meta.rev}${diff ? ` (직전 제출본 R${diff.previous.rev})` : ''}</dd>
          </div>
        </dl>
        ${diff && html`
          <p class="chk-fin__diff">
            직전 제출본 대비 ${diff.changes.length}곳 변경 · 合計金額 증감
            ${diff.deltaWon === 0 ? ' 없음' : html` <${Money} won=${diff.deltaWon} signed />원`}
          </p>`}
        ${!gate.ok && html`
          <div class="chk-fin__block">
            <p class="chk-fin__block-title">남은 오류·경고 ${gate.blockers.length}건</p>
            <ul class="chk-fin__list">
              ${shown.map((check) => html`
                <li key=${check.key}><${Mark} kind=${check.level} /><span>${check.title}</span></li>`)}
              ${gate.blockers.length > shown.length && html`
                <li class="chk-fin__more">외 ${gate.blockers.length - shown.length}건</li>`}
            </ul>
            <div class="chk-fin__hint">
              <span>${MSG.checksHint}</span>
              <${Button} size="sm" onClick=${goChecks}>점검 탭으로<//>
            </div>
          </div>`}
        <${Field} label="변경 사유" required=${needsReason} error=${error}
          hint=${needsReason ? MSG.revReasonHint : MSG.firstReasonHint}>
          <${TextArea} value=${reason} rows=${2}
            onInput=${(value) => {
              setReason(value);
              if (error) setError('');
            }} />
        <//>
        <p class=${`chk-fin__seal${v.seal ? '' : ' is-missing'}`}>${v.seal ? MSG.sealHere : MSG.sealMissing}</p>
      </div>
    <//>`;
}

registerDialog('finalize', FinalizeDialog);
