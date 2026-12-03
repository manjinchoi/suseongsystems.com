// The tab "원가·마진" of the editor: what each row costs us against what it is quoted at, and what is left.
//
// Top: summary cards (직접비 합계, 총원가 (입력분), 合計金額, 이익, 이익률 · 원가율) and the nego simulation (a target
// total → adjustment, profit, margin; "이 금액으로 조정" makes it the manual total). Middle: the rows grouped as in the
// quote, with their cost per unit (typed, or the sum of six cost parts), cost amount, cost ratio with a bar scaled
// 0–120 % and the thresholds of the settings, verdict, basis and reference. Bottom: risk notes. All amounts are in won.
// Nothing here is printed on what the customer gets.
import { html, useEffect, useLayoutEffect, useRef, useState } from '../vendor/ui.js';
import { store, useStore } from './state.js';
import { edit, toast } from './actions.js';
import { Button, Money, NumberInput, Select, Tag, TextInput } from './widgets.js';
import { canEdit } from '../core/model.js';
import { costVerdict, nego } from '../core/calc.js';
import { formatInt, mulDivRound, parseMoney } from '../core/num.js';
import { COST_PART_KEYS, LABELS } from '../core/labels.js';

const SCALE_MAX = 120;             // the bars run from 0 to 120 %
const MIN_TABLE_HEIGHT = 240;
const optionsOf = (labels) => Object.freeze(Object.keys(labels).map((value) => ({ value, label: labels[value] })));
const BASIS_OPTIONS = optionsOf(LABELS.basis);
const REF_OPTIONS = Object.freeze([{ value: '', label: '—' }, ...optionsOf(LABELS.refKind)]);
const RISK_OPTIONS = optionsOf(LABELS.riskKind);
// Verdicts that get a tag (적정 and "기준 없음" stay quiet; 미입력 only on a row that has an amount).
const VERDICT_TAG = Object.freeze({ over: 'danger', tight: 'warn', watch: 'warn', none: 'neutral' });

const REASON = Object.freeze({
  nan: '숫자가 아닙니다',
  range: '숫자가 너무 큽니다',
  decimals: '원 단위로 넣으세요 (소수 없이)',
  negative: '0 이상으로 넣으세요',
  zero: '0보다 큰 금액을 넣으세요',
});

const MSG = Object.freeze({
  recheck: '재확인 필요',
  recheckHint: '다시 산정한 뒤 근거를 "확인"으로 바꾸면 사라집니다',
  partsHint: '구성을 넣으면 그 합이 원가 단가가 됩니다. 모두 지우면 원가 단가를 직접 넣을 수 있습니다.',
  negoNote: '개별 단가는 그대로 두고 조정 줄로만 맞춥니다',
  negoEmpty: '목표 합계를 넣으면 조정액과 남는 이익을 보여 줍니다.',
  negoNoCost: '원가를 넣으면 이익률도 보입니다',
  noRows: '내역에 품목이 없습니다. 내역 탭에서 품목을 넣으세요.',
  noRisks: '공사 중에 생길 수 있는 비용(일정 지연, 추가 작업 등)을 적어 두면 내부용 원가계산서에 함께 나옵니다.',
  foot: '원가율 기준은 설정에서 바꿉니다. 이 화면의 내용은 내부용 원가계산서로 따로 나오며, 고객 제출 파일에는 들어가지 않습니다.',
  footNoThresholds: '설정에 원가율 기준이 없어 100% 초과만 판정합니다. 이 화면의 내용은 고객 제출 파일에 들어가지 않습니다.',
});

// ---------------------------------------------------------------------------------------------------------------------
// small helpers

const pctText = (p) => (typeof p === 'number' && Number.isFinite(p) ? `${p.toFixed(1)}%` : '—');

/** Won as running text: '1,234,000' with a real minus sign; `signed` puts '+' before amounts above zero. */
function wonText(won, { signed = false } = {}) {
  const text = formatInt(won);
  if (text.startsWith('-')) return `−${text.slice(1)}`;
  return signed && won > 0 ? `+${text}` : text;
}

/** Cost per unit of a row in won: the parts added up when there are parts, else the typed unit cost, else null. */
function unitCostOf(cost) {
  if (!cost || typeof cost !== 'object') return null;
  if (cost.parts && typeof cost.parts === 'object') {
    return COST_PART_KEYS.reduce((sum, key) => sum + (Number.isSafeInteger(cost.parts[key]) ? cost.parts[key] : 0), 0);
  }
  return Number.isSafeInteger(cost.unitCost) ? cost.unitCost : null;
}

/** Typed won → { ok, value } (empty = null); a refusal is said in a toast `<what>: <reason>`. */
function readWon(text, what, { positive = false } = {}) {
  const r = parseMoney(text);
  if (!r.ok && r.reason === 'empty') return { ok: true, value: null };
  let reason = r.ok ? null : REASON[r.reason] || REASON.nan;
  if (!reason && r.value < 0) reason = REASON.negative;
  if (!reason && positive && r.value === 0) reason = REASON.zero;
  if (reason) {
    toast('error', `${what}: ${reason}`);
    return { ok: false };
  }
  return { ok: true, value: r.value };
}

/** The threshold marks drawn on the bars: ok, floor and max of the settings (max 100 % without settings). */
function marksOf(settings) {
  const t = settings && settings.thresholds ? settings.thresholds : {};
  const values = [t.ok, t.floor, Number.isFinite(t.max) ? t.max : 100];
  const marks = [];
  for (const value of values) {
    if (Number.isFinite(value) && value > 0 && value <= SCALE_MAX && !marks.includes(value)) marks.push(value);
  }
  return marks.sort((a, b) => a - b);
}

/** Scrolling parent of an element (the editor pane). */
function scrollParent(el) {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
  }
  return null;
}

/** Makes the table box as tall as the pane leaves room for, so that its header row stays in view (as on 내역). */
function fitHeight(el) {
  if (!el || !el.isConnected) return;
  const pane = scrollParent(el);
  if (!pane) return;
  const padding = parseFloat(getComputedStyle(pane).paddingBottom) || 0;
  const top = el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
  const room = Math.floor(pane.clientHeight - top - padding - 2);
  const height = `${Math.max(MIN_TABLE_HEIGHT, room)}px`;
  if (el.style.maxHeight !== height) el.style.maxHeight = height;
}

const setRow = (rowId, patch) => edit({ type: 'setRow', rowId, patch });

// ---------------------------------------------------------------------------------------------------------------------
// summary and nego

function Cards({ totals }) {
  const { cost } = totals;
  const unknown = cost.missingCount > 0 && cost.enteredWon === 0;   // no cost at all yet: profit is not known
  return html`
    <dl class="cost-cards" aria-label="원가 요약">
      <div class="cost-card">
        <dt>직접비 합계</dt>
        <dd class="cost-card__value"><${Money} won=${totals.directWon} /></dd>
      </div>
      <div class="cost-card">
        <dt>총원가 (입력분)</dt>
        <dd class="cost-card__value"><${Money} won=${cost.enteredWon} /></dd>
        ${cost.missingCount > 0 && html`<dd class="cost-card__sub is-warn">미입력 ${cost.missingCount}건</dd>`}
      </div>
      <div class="cost-card">
        <dt>合計金額</dt>
        <dd class="cost-card__value"><${Money} won=${totals.totalWon} /></dd>
      </div>
      <div class="cost-card">
        <dt>이익</dt>
        <dd class="cost-card__value"><${Money} won=${unknown ? null : cost.profitWon} /></dd>
        ${cost.missingCount > 0 && !unknown && html`<dd class="cost-card__sub">미입력분만큼 줄어듭니다</dd>`}
      </div>
      <div class="cost-card">
        <dt>이익률 · 원가율</dt>
        <dd class="cost-card__value">
          <span class="ui-num">${unknown ? '—' : pctText(cost.marginPct)}</span>
          <span class="cost-card__sub">${' '}원가율 ${unknown ? '—' : pctText(cost.costPct)}</span>
        </dd>
      </div>
    </dl>`;
}

function Nego({ totals, editable }) {
  const [target, setTarget] = useState(null);
  const commit = (text) => {
    const r = readWon(text, '목표 합계', { positive: true });
    if (r.ok) setTarget(r.value);
  };
  const apply = () => {
    if (target === null) return;
    edit({ type: 'setPricing', patch: { adjust: { mode: 'manual', manualTotal: target } } });
  };

  let result = MSG.negoEmpty;
  if (target !== null) {
    const n = nego(totals, target);
    const parts = [`조정 ${wonText(n.adjustWon, { signed: true })}원`];
    if (totals.cost.missingCount > 0 && totals.cost.enteredWon === 0) parts.push(MSG.negoNoCost);
    else {
      parts.push(`이익 ${wonText(n.profitWon)}원`, `이익률 ${pctText(n.marginPct)}`, `원가율 ${pctText(n.costPct)}`);
    }
    result = parts.join(' · ');
  }
  const partial = target !== null && totals.cost.missingCount > 0 && totals.cost.enteredWon > 0;
  return html`
    <section class="cost-nego" aria-labelledby="cost-nego-title">
      <div class="cost-nego__row">
        <h3 class="cost-sec-title" id="cost-nego-title">네고 시뮬레이션</h3>
        <label class="cost-nego__label" for="cost-nego-target">목표 합계 (원)</label>
        <${NumberInput} id="cost-nego-target" size="sm" class="cost-nego__input" value=${target === null ? '' : formatInt(target)}
          placeholder=${formatInt(totals.totalWon)} onCommit=${commit} />
        <${Button} size="sm" disabled=${!editable || target === null || target === totals.totalWon} onClick=${apply}>
          이 금액으로 조정<//>
        <p class="cost-nego__result" role="status">${result}</p>
      </div>
      <p class="cost-nego__note">
        ${MSG.negoNote}${partial && html`<span class="cost-nego__warn"> · 원가 미입력 ${totals.cost.missingCount}건 — 실제 이익은 더 적습니다</span>`}
      </p>
    </section>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// the table

function Bar({ pct, verdict, marks }) {
  const width = pct === null ? 0 : (Math.max(0, Math.min(pct, SCALE_MAX)) / SCALE_MAX) * 100;
  return html`
    <span class="cost-bar" aria-hidden="true">
      ${pct !== null && html`<span class=${`cost-bar__fill is-${verdict}`} style=${{ width: `${width}%` }}></span>`}
      ${marks.map((mark) => html`<span key=${mark} class="cost-bar__mark" style=${{ left: `${(mark / SCALE_MAX) * 100}%` }}></span>`)}
    </span>`;
}

function GroupLine({ group, tg }) {
  const costed = tg.rows.some((line) => line.costWon !== null);
  const ratio = tg.costMissing === 0 && tg.subtotalWon > 0 && costed ? mulDivRound(tg.costWon, 1000, tg.subtotalWon) / 10 : null;
  return html`
    <tr class="cost-group" data-group=${group.id}>
      <th scope="rowgroup" class="cost-c-item">
        <span class="cost-group__no">${tg.no}</span> ${group.name || '(이름 없는 그룹)'}
      </th>
      <td class="cost-c-amount"><${Money} won=${tg.subtotalWon} /></td>
      <td class="cost-c-unit"></td>
      <td class="cost-c-cost"><${Money} won=${costed ? tg.costWon : null} /></td>
      <td class="cost-c-ratio"><div class="cost-rate"><span class="cost-ratio">${pctText(ratio)}</span></div></td>
      <td class="cost-c-verdict"></td>
      <td class="cost-c-basis"></td>
      <td class="cost-c-ref"></td>
    </tr>`;
}

function RowLine({ row, line, pos, marks, thresholds, editable, partsOpen, onToggleParts }) {
  const unitCost = unitCostOf(row.cost);
  const hasParts = Boolean(row.cost && row.cost.parts);
  const priced = line.amountWon !== null;
  const verdict = priced ? costVerdict(line.costPct, thresholds) : null;
  const showVerdict = verdict && VERDICT_TAG[verdict] && !(verdict === 'none' && line.costWon !== null);
  const ref = row.ref && typeof row.ref === 'object' ? row.ref : { kind: '', memo: '' };
  const source = row.source && typeof row.source === 'object' && row.source.label ? row.source : null;
  // '단가표 2026-06-01' already holds its date; a past quote's label does not.
  const sourceText = source && source.date && !source.label.includes(source.date) ? `${source.label} · ${source.date}` : source?.label;
  const setRef = (kind, memo) => setRow(row.id, { ref: kind === '' && memo === '' ? null : { kind, memo } });
  const commitUnit = (text) => {
    const r = readWon(text, '원가 단가');
    if (r.ok) setRow(row.id, { cost: r.value === null ? null : { unitCost: r.value, parts: null } });
  };
  return html`
    <tr class="cost-row" data-row=${row.id}>
      <td class="cost-c-item">
        <div class="cost-item">
          <span class="cost-item__no">${line.no})</span>
          <span class="cost-item__text">
            <span class="cost-item__name">${row.name || '(품명 없음)'}</span>
            ${line.specText && html`<span class="cost-item__spec">${line.specText}</span>`}
            ${(row.recheck || source) && html`
              <span class="cost-item__meta">
                ${row.recheck && html`<${Tag} kind="warn" class="cost-recheck">${MSG.recheck}<//>`}
                ${source && html`<span class="cost-item__source">출처 ${sourceText}</span>`}
              </span>`}
            ${row.recheck && html`<span class="cost-hint">${MSG.recheckHint}</span>`}
          </span>
        </div>
      </td>
      <td class="cost-c-amount"><${Money} won=${line.amountWon} /></td>
      <td class="cost-c-unit">
        <div class="cost-unit">
          <${NumberInput} size="sm" value=${unitCost === null ? '' : formatInt(unitCost)} ariaLabel=${`${pos} 원가 단가`}
            placeholder=${editable ? '입력' : ''} disabled=${!editable || hasParts} data-cell=${`${row.id}:cost`}
            onCommit=${commitUnit} />
          <button type="button" class=${`cost-parts-btn${hasParts ? ' is-set' : ''}`} aria-label=${`${pos} 원가 구성`}
            aria-expanded=${partsOpen ? 'true' : 'false'} aria-controls=${`cost-parts-${row.id}`}
            title=${hasParts ? '원가 구성으로 넣었습니다 (소재·가공·구매품·조립검사·외주·경비)' : '원가를 소재·가공·구매품·조립검사·외주·경비로 나눠 넣습니다'}
            onClick=${() => onToggleParts(row.id)}>구성</button>
        </div>
      </td>
      <td class="cost-c-cost"><${Money} won=${line.costWon} /></td>
      <td class="cost-c-ratio">
        <div class="cost-rate">
          <span class="cost-ratio">${pctText(line.costPct)}</span>
          ${priced && html`<${Bar} pct=${line.costPct} verdict=${verdict} marks=${marks} />`}
        </div>
      </td>
      <td class="cost-c-verdict">
        ${showVerdict && html`<${Tag} kind=${VERDICT_TAG[verdict]} class="cost-verdict">${LABELS.verdict[verdict]}<//>`}
      </td>
      <td class="cost-c-basis">
        <${Select} size="sm" class="cost-select" value=${row.basis} options=${BASIS_OPTIONS} disabled=${!editable}
          ariaLabel=${`${pos} 근거`} data-cell=${`${row.id}:basis`} onChange=${(basis) => setRow(row.id, { basis })} />
      </td>
      <td class="cost-c-ref">
        <div class="cost-ref">
          <${Select} size="sm" class="cost-select cost-ref__kind" value=${ref.kind || ''} options=${REF_OPTIONS}
            disabled=${!editable} ariaLabel=${`${pos} 대조 자료`} data-cell=${`${row.id}:ref`}
            onChange=${(kind) => setRef(kind, ref.memo || '')} />
          <${TextInput} size="sm" class="cost-ref__memo" value=${ref.memo || ''} disabled=${!editable}
            ariaLabel=${`${pos} 대조 자료 메모`} placeholder="메모"
            onCommit=${(text) => setRef(ref.kind || '', text.trim())} />
        </div>
      </td>
    </tr>`;
}

function PartsLine({ row, pos, editable }) {
  const parts = row.cost && row.cost.parts ? row.cost.parts : null;
  const sum = parts ? unitCostOf(row.cost) : null;
  const commitPart = (key) => (text) => {
    const r = readWon(text, `${LABELS.costParts[key]}`);
    if (!r.ok) return;
    const next = {};
    for (const k of COST_PART_KEYS) next[k] = parts && Number.isSafeInteger(parts[k]) ? parts[k] : null;
    next[key] = r.value;
    const empty = COST_PART_KEYS.every((k) => next[k] === null);
    setRow(row.id, { cost: empty ? null : { unitCost: null, parts: next } });
  };
  return html`
    <tr class="cost-parts" data-parts=${row.id} id=${`cost-parts-${row.id}`}>
      <td colspan="8">
        <div class="cost-parts__box">
          ${COST_PART_KEYS.map((key, i) => html`
            <label key=${key} class="cost-part">
              <span class="cost-part__label">${LABELS.costParts[key]}</span>
              <${NumberInput} size="sm" value=${parts && Number.isSafeInteger(parts[key]) ? formatInt(parts[key]) : ''}
                ariaLabel=${`${pos} ${LABELS.costParts[key]}`} disabled=${!editable}
                data-cell=${i === 0 ? `${row.id}:part` : undefined} onCommit=${commitPart(key)} />
            </label>`)}
          <span class="cost-parts__sum">합계 <${Money} won=${sum} /></span>
          <p class="cost-parts__hint">${MSG.partsHint} 단위: 원 (1단위당)</p>
        </div>
      </td>
    </tr>`;
}

function CostTable({ quote, totals, settings, editable, openParts, onToggleParts, boxRef }) {
  const marks = marksOf(settings);
  const thresholds = settings && settings.thresholds ? settings.thresholds : null;
  const lines = [];
  quote.groups.forEach((group, gi) => {
    const tg = totals.groups[gi];
    if (!tg) return;
    lines.push(html`<${GroupLine} key=${`g-${group.id}`} group=${group} tg=${tg} />`);
    group.rows.forEach((row, ri) => {
      const line = tg.rows[ri];
      if (!line || (row.kind !== 'item' && row.kind !== 'md')) return;
      const pos = `${tg.no}-${line.no}`;
      const partsOpen = openParts.has(row.id);
      lines.push(html`<${RowLine} key=${`r-${row.id}`} row=${row} line=${line} pos=${pos} marks=${marks}
        thresholds=${thresholds} editable=${editable} partsOpen=${partsOpen} onToggleParts=${onToggleParts} />`);
      if (partsOpen) lines.push(html`<${PartsLine} key=${`p-${row.id}`} row=${row} pos=${pos} editable=${editable} />`);
    });
  });
  const scale = `0 — ${marks.join(' · ')} — ${SCALE_MAX}%`;
  const scaleTitle = `막대는 0~${SCALE_MAX}%, 눈금은 원가율 기준 (${marks.join(' · ')}%)`;
  return html`
    <div class="cost-scroll" ref=${boxRef}>
      <table class="cost-table" aria-label="원가">
        <colgroup>
          <col class="cost-w-item" /><col class="cost-w-amount" /><col class="cost-w-unit" /><col class="cost-w-cost" />
          <col class="cost-w-ratio" /><col class="cost-w-verdict" /><col class="cost-w-basis" /><col class="cost-w-ref" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" class="cost-c-item">품목</th>
            <th scope="col" class="cost-th-num">견적 금액</th>
            <th scope="col" class="cost-th-num">원가 단가</th>
            <th scope="col" class="cost-th-num">원가 금액</th>
            <th scope="col" class="cost-th-rate" title=${scaleTitle}>
              <span class="cost-th-rate__name">원가율</span>
              <span class="cost-scale">${scale}</span>
            </th>
            <th scope="col">판정</th>
            <th scope="col">근거</th>
            <th scope="col">대조 자료</th>
          </tr>
        </thead>
        <tbody>
          ${lines}
          ${lines.length === 0 && html`<tr class="cost-empty"><td colspan="8">${MSG.noRows}</td></tr>`}
        </tbody>
      </table>
    </div>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// risk notes

function Risks({ risks, editable }) {
  const want = useRef(-1);   // index of the line whose text field gets the focus after the next drawing
  const list = useRef(null);
  useLayoutEffect(() => {
    if (want.current < 0 || !list.current) return;
    const el = list.current.querySelector(`[data-risk="${want.current}"]`);
    want.current = -1;
    if (el) el.focus();
  });
  const put = (next) => edit({ type: 'setRisks', risks: next });
  const change = (index, patch) => put(risks.map((risk, i) => (i === index ? { ...risk, ...patch } : risk)));
  const add = () => {
    want.current = risks.length;
    put([...risks, { text: '', kind: 'ours', amount: null }]);
  };
  const remove = (index) => put(risks.filter((_, i) => i !== index));
  const commitAmount = (index, text) => {
    const r = readWon(text, `리스크 ${index + 1} 금액`);
    if (r.ok) change(index, { amount: r.value });
  };
  const sumOf = (kind) => risks.reduce((sum, risk) => sum + (risk.kind === kind && Number.isSafeInteger(risk.amount) ? risk.amount : 0), 0);
  const ours = sumOf('ours');
  const billable = sumOf('billable');
  return html`
    <section class="cost-risks" aria-labelledby="cost-risks-title">
      <div class="cost-sec-head">
        <h3 class="cost-sec-title" id="cost-risks-title">리스크 메모</h3>
        <${Button} size="sm" disabled=${!editable} onClick=${add}>+ 리스크 추가<//>
      </div>
      ${risks.length === 0
        ? html`<p class="cost-risks__empty">${MSG.noRisks}</p>`
        : html`
          <ol class="cost-risks__list" ref=${list}>
            ${risks.map((risk, i) => html`
              <li key=${risk.id} class="cost-risk">
                <span class="cost-risk__no">${i + 1}</span>
                <${TextInput} size="sm" class="cost-risk__text" value=${risk.text} disabled=${!editable}
                  ariaLabel=${`리스크 ${i + 1} 내용`} placeholder="내용" data-risk=${i}
                  onCommit=${(text) => change(i, { text: text.trim() })} />
                <${Select} size="sm" class="cost-risk__kind" value=${risk.kind} options=${RISK_OPTIONS} disabled=${!editable}
                  ariaLabel=${`리스크 ${i + 1} 구분`} onChange=${(kind) => change(i, { kind })} />
                <${NumberInput} size="sm" class="cost-risk__amount" value=${Number.isSafeInteger(risk.amount) ? formatInt(risk.amount) : ''}
                  disabled=${!editable} ariaLabel=${`리스크 ${i + 1} 금액`} placeholder="금액 (원, 선택)"
                  onCommit=${(text) => commitAmount(i, text)} />
                <${Button} size="sm" kind="ghost" disabled=${!editable} ariaLabel=${`리스크 ${i + 1} 지우기`}
                  onClick=${() => remove(i)}>지우기<//>
              </li>`)}
          </ol>
          ${(ours > 0 || billable > 0) && html`
            <p class="cost-risks__sum">
              당사 부담 <${Money} won=${ours} />원 · 고객 청구 가능 <${Money} won=${billable} />원
            </p>`}`}
    </section>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// the tab

/**
 * The tab "원가·마진" of the open quote. Goes to the field a check points at (state.focus with tab 'cost':
 * { rowId?, field? 'cost'|'basis'|'ref' }; a cost entered as parts opens the parts and focuses the first one).
 * Everything that changes the quote is disabled when the quote cannot be edited; the nego can still be tried.
 * @returns {any}
 */
export function CostTab() {
  const v = useStore((s) => ({ open: s.open, focus: s.focus, settings: s.settings }));
  const [openParts, setOpenParts] = useState(() => new Set());
  const box = useRef(null);
  const want = useRef(null);   // { rowId, field } to focus after the next drawing

  const toggleParts = (rowId) => setOpenParts((before) => {
    const next = new Set(before);
    if (next.has(rowId)) next.delete(rowId);
    else next.add(rowId);
    return next;
  });

  // The table box fills the room left in the editor pane; refitted after each drawing and when the pane changes size.
  useLayoutEffect(() => fitHeight(box.current));
  const hasQuote = Boolean(v.open);
  useEffect(() => {
    const el = box.current;
    const pane = el && scrollParent(el);
    if (!pane) return undefined;
    const observer = new ResizeObserver(() => fitHeight(box.current));
    observer.observe(pane);
    for (const child of pane.children) if (!child.contains(el)) observer.observe(child);
    return () => observer.disconnect();
  }, [hasQuote]);

  /** Focuses the control `<rowId>:<field>` (data-cell) when it is drawn; false when it is not there (yet). */
  const focusNow = (rowId, field) => {
    const el = box.current ? box.current.querySelector(`[data-cell="${CSS.escape(`${rowId}:${field}`)}"]`) : null;
    if (!el) return false;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (!el.disabled) el.focus({ preventScroll: true });
    return true;
  };

  // A check (or another screen) pointed at a field of this tab.
  useEffect(() => {
    const target = v.focus;
    if (!target || target.tab !== 'cost') return;
    store.set({ focus: null });
    const quote = store.get().open?.quote;
    const row = quote && target.rowId
      ? quote.groups.flatMap((group) => group.rows).find((r) => r.id === target.rowId)
      : null;
    if (!row) {
      if (box.current) box.current.scrollIntoView({ block: 'nearest' });
      return;
    }
    let field = target.field === 'basis' || target.field === 'ref' ? target.field : 'cost';
    if (field === 'cost' && row.cost && row.cost.parts) {
      field = 'part';
      if (!openParts.has(row.id)) {
        // The parts line is drawn first; the layout effect below focuses its first field then.
        want.current = { rowId: row.id, field };
        setOpenParts((before) => new Set(before).add(row.id));
        return;
      }
    }
    focusNow(row.id, field);
  }, [v.focus]);

  useLayoutEffect(() => {
    if (want.current && focusNow(want.current.rowId, want.current.field)) want.current = null;
  });

  if (!v.open) return null;
  const { quote, totals } = v.open;
  const editable = canEdit(quote);
  const thresholds = v.settings && v.settings.thresholds ? v.settings.thresholds : null;
  const rated = Boolean(thresholds) && (Number.isFinite(thresholds.ok) || Number.isFinite(thresholds.floor));
  return html`
    <div class="cost-tab">
      <${Cards} totals=${totals} />
      <${Nego} key=${quote.id} totals=${totals} editable=${editable} />
      <${CostTable} quote=${quote} totals=${totals} settings=${v.settings} editable=${editable} openParts=${openParts}
        onToggleParts=${toggleParts} boxRef=${box} />
      <${Risks} risks=${Array.isArray(quote.risks) ? quote.risks : []} editable=${editable} />
      <p class="cost-foot">${rated ? MSG.foot : MSG.footNoThresholds}</p>
    </div>`;
}
