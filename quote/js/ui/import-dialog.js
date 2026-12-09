// The dialog 'import' (엑셀 가져오기). Quotations made by hand in Excel on the standard form (sheets 견적갑 + 내역서)
// and quotations made by the Cowork quotation skill come in, several at once. Per file it shows plainly whether this program read the same money as the file holds
// (every subtotal and total of the file beside this program's own calculation), what it read (header, groups and
// rows), the lines it could not read as rows (each kept as a note or dropped) and what it read with doubt.
// Only ticked files are saved, as work files with status 가져옴; a file whose amounts differ can be ticked only after
// the user has said that they saw the difference. Nothing is written before "선택한 N건 저장".
import { html, useRef, useState } from '../vendor/ui.js';
import { registerDialog, useStore } from './state.js';
import { closeDialog, toast } from './actions.js';
import { importFiles, saveImported } from './actions-import.js';
import { Banner, Button, Checkbox, Dialog, Money, Tag } from './widgets.js';
import { applyImportChoices } from '../xlsx/import-quote.js';
import { computeTotals } from '../core/calc.js';
import { HEADER_FIELDS, LABELS } from '../core/labels.js';
import { formatInt, milliToText } from '../core/num.js';

const TEXT = Object.freeze({
  intro1: '표준 양식(견적갑 + 내역서 시트)이나 코워크로 만든 .xlsx 견적서를 가져옵니다. 여러 파일을 한 번에 고를 수 있습니다.',
  coworkForm: '코워크 견적 (1SET 내역을 행으로 펼침)',
  coworkFlatForm: '코워크 견적 (내역서 구분을 그룹으로)',
  intro2: '파일마다 읽은 금액을 확인한 뒤, 고른 파일만 "선택한 N건 저장"으로 저장합니다. 그 전에는 아무것도 저장하지 않습니다.',
  needsFolder: '작업 폴더를 연결해야 가져온 견적을 저장할 수 있습니다.',
  reading: '파일을 읽는 중입니다…',
  saving: '저장하는 중입니다…',
  ackHint: '금액 차이를 확인해야 고를 수 있습니다',
  unparsedNote: '"설명 행으로 넣기"를 고른 줄은 그 자리에 글자만 있는 설명 행으로 들어갑니다.',
  noName: '(이름 없음)',
});

/** The words for the kind of workbook read, where it is not the standard form. */
const FORM_TEXT = Object.freeze({ cowork: TEXT.coworkForm, 'cowork-flat': TEXT.coworkFlatForm });

const STATUS = Object.freeze({
  match: Object.freeze({ text: '그대로 일치', kind: 'ok' }),
  diff: Object.freeze({ text: '차이 있음', kind: 'warn' }),
  unreadable: Object.freeze({ text: '읽지 못함', kind: 'danger' }),
});
const STATUS_ORDER = Object.freeze(['match', 'diff', 'unreadable']);

const CHOICES = Object.freeze([
  Object.freeze({ value: 'note', label: '설명 행으로 넣기' }),
  Object.freeze({ value: 'discard', label: '버리기' }),
]);

const cx = (...names) => names.filter(Boolean).join(' ');
const statusOf = (entry) => (STATUS[entry.result?.status] ? entry.result.status : 'unreadable');

/** Whether the file may be ticked: read with the same money, or differing and acknowledged; never twice. */
const canPick = (entry) => !entry.saved && (statusOf(entry) === 'match' || (statusOf(entry) === 'diff' && entry.acked));
const isChosen = (entry) => entry.picked && canPick(entry);

/** The entry with these choices for its unparsed lines, and the quote and totals that follow from them. */
function withChoices(entry, choices) {
  const quote = entry.result?.quote ? applyImportChoices(entry.result, choices) : null;
  return { ...entry, choices, quote, totals: quote ? computeTotals(quote) : null };
}

function entryOf({ name, result }, key) {
  const fresh = { key, name, result, picked: result?.status === 'match', acked: false, saved: false, open: false };
  return withChoices(fresh, {});
}

/** The list with the new entries: one with the name of an entry not yet saved takes its place, others go last. */
function merged(list, fresh) {
  const next = [...list];
  for (const entry of fresh) {
    const at = next.findIndex((old) => old.name === entry.name);
    if (at < 0) next.push(entry);
    else if (!next[at].saved) next[at] = entry;
  }
  return next;
}

function countsText(entries) {
  const parts = [`파일 ${entries.length}개`];
  for (const status of STATUS_ORDER) {
    const n = entries.filter((entry) => statusOf(entry) === status).length;
    if (n > 0) parts.push(`${STATUS[status].text} ${n}`);
  }
  return parts.join(' · ');
}

/** An amount in the detail unit of the quote: 천원 with only the decimals it needs, or 원; real minus sign. */
function amountText(won, unit) {
  if (typeof won !== 'number' || !Number.isFinite(won)) return '';
  const text = unit === 1000 ? milliToText(won) : formatInt(won);
  return text.startsWith('-') ? `−${text.slice(1)}` : text;
}

const qtyText = (milli) => (typeof milli === 'number' && Number.isFinite(milli) ? milliToText(milli) : '');
const rateText = (rate) => (typeof rate === 'number' && Number.isFinite(rate) ? `${rate}%` : '—');

function adjustText(adjust) {
  if (!adjust) return '';
  if (adjust.mode === 'manual') {
    return Number.isSafeInteger(adjust.manualTotal) ? `직접 입력 ${formatInt(adjust.manualTotal)}원` : '직접 입력';
  }
  if (adjust.mode === 'none') return LABELS.adjustMode.none;
  return [LABELS.adjustUnit[adjust.unit], LABELS.adjustMode[adjust.mode]].filter(Boolean).join(' ');
}

// ---------------------------------------------------------------------------------------------------------------
// The detail of one file

function Comparison({ lines }) {
  const difference = (line) => {
    if (line.equal) return '같음';
    if (line.fileWon === null || line.fileWon === undefined) return '파일에 없음';
    if (line.calcWon === null || line.calcWon === undefined) return '계산하지 못함';
    return html`<${Money} won=${line.fileWon - line.calcWon} signed />`;
  };
  return html`
    <table class="imp-table imp-compare">
      <thead>
        <tr>
          <th scope="col">항목</th>
          <th scope="col" class="is-num">파일 금액</th>
          <th scope="col" class="is-num">프로그램 계산</th>
          <th scope="col" class="is-num">차이</th>
        </tr>
      </thead>
      <tbody>
        ${lines.map((line, index) => html`
          <tr key=${index} class=${line.equal ? undefined : 'is-diff'}>
            <td>${line.label}</td>
            <td class="is-num"><${Money} won=${line.fileWon} /></td>
            <td class="is-num"><${Money} won=${line.calcWon} /></td>
            <td class="is-num">${difference(line)}</td>
          </tr>`)}
      </tbody>
    </table>`;
}

function Facts({ quote, form }) {
  const items = [
    ...(FORM_TEXT[form] ? [['양식', FORM_TEXT[form]]] : []),
    ...HEADER_FIELDS.map((field) => [LABELS.header[field], quote.header?.[field]]),
    ['관리비 · 기업이윤', `${rateText(quote.pricing?.mgmtRate)} · ${rateText(quote.pricing?.profitRate)}`],
    ...(typeof quote.pricing?.safetyRate === 'number' ? [['안전관리비', rateText(quote.pricing.safetyRate)]] : []),
    ['合計金額 조정', adjustText(quote.pricing?.adjust)],
  ];
  return html`
    <dl class="imp-facts">
      ${items.map(([label, value]) => html`
        <div key=${label} class="imp-facts__item">
          <dt>${label}</dt>
          <dd>${value || '—'}</dd>
        </div>`)}
    </dl>`;
}

function Rows({ quote, totals }) {
  const unit = totals.detailUnit;
  const body = quote.groups.flatMap((group, gi) => {
    const sums = totals.groups[gi];
    const head = html`
      <tr key=${group.id} class="is-group">
        <td class="is-num">${gi + 1}</td>
        <td colspan="5">${group.name || TEXT.noName}</td>
        <td class="is-num">${amountText(sums?.subtotalWon, unit)}</td>
      </tr>`;
    const rows = group.rows.map((row, ri) => {
      const line = sums?.rows[ri];
      if (row.kind === 'note' || !line) {
        return html`<tr key=${row.id} class="is-note"><td></td><td colspan="6">${row.text ?? ''}</td></tr>`;
      }
      return html`
        <tr key=${row.id}>
          <td class="is-num">${line.no === null ? '' : `${gi + 1}-${line.no}`}</td>
          <td>${row.name}</td>
          <td>${line.specText}</td>
          <td class="is-num">${qtyText(line.qtyMilli)}</td>
          <td>${line.unit}</td>
          <td class="is-num">${amountText(line.priceWon, unit)}</td>
          <td class="is-num">${amountText(line.amountWon, unit)}</td>
        </tr>`;
    });
    return [head, ...rows];
  });
  return html`
    <table class="imp-table imp-rows">
      <thead>
        <tr>
          <th scope="col" class="is-num">NO</th>
          <th scope="col">품명</th>
          <th scope="col">사양</th>
          <th scope="col" class="is-num">수량</th>
          <th scope="col">단위</th>
          <th scope="col" class="is-num">단가</th>
          <th scope="col" class="is-num">금액</th>
        </tr>
      </thead>
      <tbody>${body}</tbody>
    </table>`;
}

function Unparsed({ lines, choices, locked, onChoose }) {
  return html`
    <ul class="imp-unparsed">
      ${lines.map((line, index) => {
        const choice = choices[index] ?? line.suggested;
        const where = `${line.sheet} ${line.row}행`;
        return html`
          <li key=${index} class="imp-unparsed__line">
            <span class="imp-unparsed__where">${where}</span>
            <span class="imp-unparsed__text">${line.text}</span>
            <span class="imp-unparsed__choice" role="group" aria-label=${`${where} 처리`}>
              ${CHOICES.map((c) => html`
                <${Button}
                  key=${c.value}
                  size="sm"
                  disabled=${locked}
                  aria-pressed=${choice === c.value ? 'true' : 'false'}
                  onClick=${() => onChoose(index, c.value)}
                >${c.label}<//>`)}
            </span>
          </li>`;
      })}
    </ul>`;
}

function Detail({ entry, id, locked, onAck, onChoose }) {
  const { result, quote, totals } = entry;
  const differing = result.comparisons.filter((line) => !line.equal).length;
  const unitWord = totals.detailUnit === 1 ? '원' : '천원';
  return html`
    <div class="imp-detail" id=${id}>
      <div class="imp-detail__top">
        <section class="imp-sec">
          <h4 class="imp-sec__title">금액 비교 <span class="imp-sec__unit">(원)</span></h4>
          <${Comparison} lines=${result.comparisons} />
          ${result.status === 'diff' && html`
            <div class="imp-ack">
              <${Checkbox}
                checked=${entry.acked}
                disabled=${locked || entry.saved}
                label="차이를 확인했습니다"
                onChange=${(on) => onAck(on)}
              />
              <p class="imp-ack__note">금액이 다른 줄이 ${differing}개 있습니다. 저장하면 合計金額 ${formatInt(totals.totalWon)}원으로 들어갑니다.</p>
            </div>`}
        </section>
        <section class="imp-sec">
          <h4 class="imp-sec__title">읽은 기본정보</h4>
          <${Facts} quote=${quote} form=${result.form} />
        </section>
      </div>
      ${result.issues.length > 0 && html`
        <section class="imp-sec">
          <h4 class="imp-sec__title">읽으며 확인할 것</h4>
          <ul class="imp-issues">${result.issues.map((text, index) => html`<li key=${index}>${text}</li>`)}</ul>
        </section>`}
      ${result.unparsed.length > 0 && html`
        <section class="imp-sec">
          <h4 class="imp-sec__title">행으로 읽지 못한 줄 · ${result.unparsed.length}개</h4>
          <p class="imp-sec__note">${TEXT.unparsedNote}</p>
          <${Unparsed}
            lines=${result.unparsed}
            choices=${entry.choices}
            locked=${locked || entry.saved}
            onChoose=${onChoose}
          />
        </section>`}
      <section class="imp-sec">
        <h4 class="imp-sec__title">읽은 내역 <span class="imp-sec__unit">(단가·금액: ${unitWord})</span></h4>
        <${Rows} quote=${quote} totals=${totals} />
      </section>
    </div>`;
}

// ---------------------------------------------------------------------------------------------------------------
// One line per file

function FileRows({ entry, locked, act }) {
  const status = statusOf(entry);
  const look = STATUS[status];
  const header = entry.quote?.header ?? {};
  const detailId = `imp-detail-${entry.key}`;
  const needsAck = status === 'diff' && !entry.acked && !entry.saved;
  const line = html`
    <tr key="line" class=${cx('imp-file', `is-${status}`, entry.saved && 'is-saved', entry.open && 'is-open')}>
      <td class="imp-file__pick">
        ${entry.saved
          ? html`<${Tag} kind="brand" class="imp-file__saved">저장함<//>`
          : html`
            <${Checkbox}
              checked=${isChosen(entry)}
              disabled=${locked || !canPick(entry)}
              ariaLabel=${`${entry.name} 고르기`}
              onChange=${(on) => act.pick(entry.key, on)}
            />`}
      </td>
      <td class="imp-file__result"><${Tag} kind=${look.kind} class="imp-file__status">${look.text}<//></td>
      <td class="imp-file__file">
        <span class="imp-file__name">${entry.name}</span>
        ${needsAck && html`<span class="imp-file__hint">${TEXT.ackHint}</span>`}
      </td>
      ${status === 'unreadable'
        ? html`<td class="imp-file__reason" colspan="3">${entry.result?.reason ?? ''}</td>`
        : [
          html`<td key="customer" class="imp-file__customer">${header.customer || '—'}</td>`,
          html`<td key="project" class="imp-file__project">${header.project || '—'}</td>`,
          html`<td key="total" class="is-num"><${Money} class="imp-file__total" won=${entry.totals?.totalWon ?? null} /></td>`,
        ]}
      <td class="imp-file__act">
        ${status !== 'unreadable' && html`
          <${Button}
            size="sm"
            kind="ghost"
            class="imp-file__toggle"
            aria-expanded=${entry.open ? 'true' : 'false'}
            aria-controls=${entry.open ? detailId : undefined}
            ariaLabel=${`${entry.name} ${entry.open ? '접기' : '자세히'}`}
            onClick=${() => act.toggle(entry.key)}
          >${entry.open ? '접기' : '자세히'}<//>`}
      </td>
    </tr>`;
  if (!entry.open || !entry.quote) return line;
  return [line, html`
    <tr key="detail" class="imp-detail-row">
      <td colspan="7">
        <${Detail}
          entry=${entry}
          id=${detailId}
          locked=${locked}
          onAck=${(on) => act.ack(entry.key, on)}
          onChoose=${(index, value) => act.choose(entry.key, index, value)}
        />
      </td>
    </tr>`];
}

function FileTable({ entries, locked, act }) {
  return html`
    <div class="ui-table-wrap imp-wrap">
      <table class="ui-table imp-files">
        <thead>
          <tr>
            <th scope="col" class="imp-files__pick">선택</th>
            <th scope="col">결과</th>
            <th scope="col">파일</th>
            <th scope="col">거래처</th>
            <th scope="col">공사명</th>
            <th scope="col" class="is-num">合計金額(원)</th>
            <th scope="col"><span class="ui-sr-only">자세히</span></th>
          </tr>
        </thead>
        <tbody>
          ${entries.map((entry) => html`<${FileRows} key=${entry.key} entry=${entry} locked=${locked} act=${act} />`)}
        </tbody>
      </table>
    </div>`;
}

// ---------------------------------------------------------------------------------------------------------------
// The dialog

function ImportDialog() {
  const mode = useStore((s) => s.mode);
  const [entries, setEntries] = useState([]);
  const [busy, setBusy] = useState(null); // null, 'reading' or 'saving'
  const busyRef = useRef(false); // a second click before the screen shows the first as busy
  const entriesRef = useRef(entries);
  const keySeq = useRef(0);
  entriesRef.current = entries;

  const update = (key, change) => setEntries((list) => list.map((entry) => (entry.key === key ? change(entry) : entry)));
  const act = {
    pick: (key, on) => update(key, (entry) => (canPick(entry) ? { ...entry, picked: on } : entry)),
    ack: (key, on) => update(key, (entry) => (entry.saved ? entry : { ...entry, acked: on, picked: on })),
    toggle: (key) => update(key, (entry) => ({ ...entry, open: !entry.open })),
    choose: (key, index, value) => update(key, (entry) => (
      entry.saved ? entry : withChoices(entry, { ...entry.choices, [index]: value }))),
  };

  const run = async (kind, task) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    try {
      await task();
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const choose = () => run('reading', async () => {
    const items = await importFiles();
    if (items.length === 0) return;
    const saved = new Set(entriesRef.current.filter((entry) => entry.saved).map((entry) => entry.name));
    const fresh = items.filter((item) => !saved.has(item.name)).map((item) => {
      keySeq.current += 1;
      return entryOf(item, keySeq.current);
    });
    setEntries((list) => merged(list, fresh));
    const skipped = items.length - fresh.length;
    if (skipped > 0) toast('warn', `이미 저장한 파일 ${skipped}개는 다시 넣지 않았습니다`);
  });

  const save = () => run('saving', async () => {
    const chosen = entriesRef.current.filter(isChosen);
    if (chosen.length === 0) return;
    const answers = await saveImported(chosen.map((entry) => ({ name: entry.name, quote: entry.quote })));
    const done = new Set(chosen.filter((entry, i) => answers[i]?.ok).map((entry) => entry.key));
    setEntries((list) => list.map((entry) => (done.has(entry.key) ? { ...entry, saved: true, picked: false } : entry)));
  });

  const count = entries.filter(isChosen).length;
  const footer = html`
    <${Button} onClick=${closeDialog}>닫기<//>
    <${Button}
      kind="primary"
      disabled=${count === 0 || busy !== null || mode !== 'folder'}
      onClick=${save}
    >선택한 ${count}건 저장<//>`;

  return html`
    <${Dialog} title="엑셀 가져오기" wide onClose=${closeDialog} footer=${footer} class="imp-dialog">
      <div class="imp-intro">
        <p>${TEXT.intro1}</p>
        <p>${TEXT.intro2}</p>
      </div>
      ${mode !== 'folder' && html`<${Banner} kind="warn" class="imp-banner">${TEXT.needsFolder}<//>`}
      <div class="imp-summary">
        ${entries.length > 0 && html`<p class="imp-summary__counts">${countsText(entries)}</p>`}
        ${busy && html`<p class="imp-summary__busy" role="status">${busy === 'reading' ? TEXT.reading : TEXT.saving}</p>`}
        <${Button}
          kind=${entries.length === 0 ? 'primary' : 'default'}
          class="imp-summary__choose"
          disabled=${busy !== null}
          onClick=${choose}
        >${entries.length === 0 ? '파일 고르기' : '파일 더 고르기'}<//>
      </div>
      ${entries.length > 0 && html`<${FileTable} entries=${entries} locked=${busy === 'saving'} act=${act} />`}
    <//>`;
}

registerDialog('import', ImportDialog);
