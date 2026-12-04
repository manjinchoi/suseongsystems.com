// Two dialogs of the editor that work with the item catalogue (품목단가표.xlsx) of the work folder:
//  - 'picker' (품목 불러오기): one query searches the catalogue and the other quotes of the folder; 넣기 puts a hit
//    into the open quote as an estimate to re-check, with its source. The dialog stays open for more.
//  - 'register' (단가표에 등록): the chosen rows of the open quote go into the catalogue file; for a row the file
//    already has, the user says whether it is updated, added as a new line or skipped. A file the program could not
//    write back without losing something (another sheet, a heading row, formulas …) is explained and not written.
import { html, useEffect, useMemo, useRef, useState } from '../vendor/ui.js';
import { registerDialog, store, useStore } from './state.js';
import { closeDialog, edit, toast } from './actions.js';
import { catalogCandidates, loadCatalog, rebuildIndex, registerCatalogRows } from './actions-catalog.js';
import { Banner, Button, Dialog, Empty, Money, Select, Tag, TextInput } from './widgets.js';
import { canEdit, matchKey, newId } from '../core/model.js';
import { searchItems } from '../core/search.js';
import { formatInt, milliToText } from '../core/num.js';
import { LABELS } from '../core/labels.js';

const HIT_LIMIT = 50;               // hits shown per section; the heading counts all of them
const ISSUES_SHOWN = 3;
const REPEAT_GUARD_MS = 500;        // a double click on 넣기 puts the hit in once

const MSG = Object.freeze({
  note: '넣은 품목은 근거 "추정"으로 들어가고 출처가 붙습니다. 크기·중량·정밀도·수량이 다르면 다시 산정하세요.',
  loading: '불러오는 중…',
  noFolder: '작업 폴더를 연결해야 품목단가표와 과거 견적을 찾을 수 있습니다.',
  noHit: '찾는 품목이 없습니다. 다른 검색어를 넣어 보세요.',
  nothingYet: '품목단가표와 과거 견적에 품목이 아직 없습니다.',
  lump: '일식 그룹에는 행을 넣을 수 없습니다. 일식을 풀고 넣으세요.',
  readOnly: '이 견적은 고칠 수 없어 품목을 넣을 수 없습니다.',
  noPrice: '단가가 없어 등록하지 않습니다',
  noRows: '등록할 행이 없습니다. 내역에서 행을 고르세요.',
  unreadable: '품목단가표를 읽지 못해 등록할 수 없습니다. 파일을 확인한 뒤 다시 여세요.',
  regNoFolder: '작업 폴더를 연결해야 단가표에 등록할 수 있습니다.',
  lossTitle: '이 단가표에는 등록할 수 없습니다',
  loss: '프로그램이 저장하면 아래 내용이 지워지거나 바뀝니다. 엑셀에서 직접 넣거나, 내용을 정리한 뒤 이 창을 다시 여세요 '
    + '(제목 행은 분류 열로, 메모는 비고 열로, 수식은 값으로, 다른 시트는 다른 파일로).',
});

const CHOICES = Object.freeze([
  { value: 'update', label: '기존 행 갱신' },
  { value: 'add', label: '새 행으로 추가' },
  { value: 'skip', label: '건너뛰기' },
]);

// How a basis looks as a tag (as in the rest of the editor): 확인 green, 추정 amber, 가정 dashed.
const BASIS_TAG = Object.freeze({
  confirmed: { kind: 'ok', dashed: false },
  estimated: { kind: 'warn', dashed: false },
  assumed: { kind: 'neutral', dashed: true },
});

/** An amount as text in the detail unit (천원 with only the decimals it needs, or 원), real minus sign; '—' for none. */
function amountText(won, unit) {
  if (typeof won !== 'number' || !Number.isFinite(won)) return '—';
  const text = unit === 1000 ? milliToText(won) : formatInt(won);
  return text.startsWith('-') ? `−${text.slice(1)}` : text;
}

/** The word for the detail unit, for the line above the figures. */
const unitWord = (unit) => (unit === 1 ? '원' : '천원');

function BasisTag({ basis }) {
  const look = BASIS_TAG[basis];
  if (!look) return null;
  return html`<${Tag} kind=${look.kind} dashed=${look.dashed}>${LABELS.basis[basis]}<//>`;
}

/** Problems found while the catalogue file was read (a toast already said when it could not be read at all). */
function CatalogNotice({ catalog }) {
  if (!catalog) return null;
  if (catalog.error) return html`<${Banner} kind="danger" class="pick-banner">${catalog.error}<//>`;
  const issues = Array.isArray(catalog.issues) ? catalog.issues : [];
  if (issues.length === 0) return null;
  const more = issues.length - ISSUES_SHOWN;
  return html`
    <${Banner} kind="warn" class="pick-banner">
      <p class="pick-banner__title">품목단가표를 읽으며 확인할 것이 있습니다</p>
      <ul class="pick-banner__list">
        ${issues.slice(0, ISSUES_SHOWN).map((issue, i) => html`<li key=${i}>${issue}</li>`)}
      </ul>
      ${more > 0 && html`<p class="pick-banner__more">그 밖에 ${more}건</p>`}
    <//>`;
}

/** Why rows cannot go into the catalogue file: what writing it would lose (readCatalog `losses`, one line each). */
function LossNotice({ losses }) {
  return html`
    <${Banner} kind="danger" class="pick-banner">
      <p class="pick-banner__title"><strong>${MSG.lossTitle}</strong></p>
      <p class="pick-banner__note">${MSG.loss}</p>
      <ul class="pick-banner__list">
        ${losses.map((line, i) => html`<li key=${i}>${line}</li>`)}
      </ul>
    <//>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// 품목 불러오기

/** What identifies a hit while the dialog is open (two equal lines of one source count as one). */
const hitKey = (hit) => [hit.origin, hit.sourceLabel, hit.name, hit.spec, hit.unit, hit.price].join('\u0001');

/** Where a hit comes from: 기준일 of the catalogue, or quote, customer and date of a past quote. */
function HitFrom({ hit }) {
  if (hit.origin === 'catalog') {
    return html`
      <span class="pick-hit__from">
        <span class="pick-hit__line">기준일 ${hit.date || '없음'}</span>
        <span class="pick-hit__line">근거 <${BasisTag} basis=${hit.basis} /></span>
      </span>`;
  }
  const suffix = hit.customer ? ` · ${hit.customer}` : '';
  const project = suffix && hit.sourceLabel.endsWith(suffix) ? hit.sourceLabel.slice(0, -suffix.length) : hit.sourceLabel;
  const second = [hit.customer, hit.date].filter((part) => part).join(' · ');
  return html`
    <span class="pick-hit__from">
      <span class="pick-hit__line">${project}</span>
      ${second && html`<span class="pick-hit__line">${second}</span>`}
    </span>`;
}

function HitLine({ hit, unit, done, editable, onInsert }) {
  const label = done ? '넣음' : '넣기';
  return html`
    <li class=${`pick-hit${done ? ' is-done' : ''}`}>
      <span class="pick-hit__item">
        <span class="pick-hit__name">${hit.name}</span>
        ${hit.spec && html`<span class="pick-hit__spec">${hit.spec}</span>`}
      </span>
      <span class="pick-hit__figures">
        <span class="pick-hit__unit">${hit.unit}</span>${' '}<${Money} won=${hit.price} unit=${unit} class="pick-hit__price" />
      </span>
      <${HitFrom} hit=${hit} />
      <span class="pick-hit__act">
        <${Button} size="sm" kind=${done ? 'ghost' : 'default'} disabled=${!editable} ariaLabel=${`${hit.name} ${label}`}
          title=${done ? '한 번 더 누르면 한 줄 더 넣습니다' : undefined} onClick=${() => onInsert(hit)}>${label}<//>
      </span>
    </li>`;
}

function HitSection({ title, count, hits, unit, done, editable, onInsert }) {
  if (count === 0) return null;
  return html`
    <section class="pick-sec">
      <h3 class="pick-sec__title">${title} · ${count}건</h3>
      <ul class="pick-hits">
        ${hits.map((hit, i) => {
          const key = hitKey(hit);
          return html`<${HitLine} key=${`${key}#${i}`} hit=${hit} unit=${unit} done=${done.has(key)} editable=${editable}
            onInsert=${onInsert} />`;
        })}
      </ul>
      ${count > hits.length && html`
        <p class="pick-more">앞의 ${hits.length}건만 보입니다. 검색어를 더 넣어 좁히세요.</p>`}
    </section>`;
}

/**
 * The dialog 'picker'. Opening it reads the catalogue and the work folder again (rebuildIndex).
 * @param {{groupId?: string|null, afterRowId?: string|null}} props  where the rows go: that group, after that row
 *   (null = at the end of the group); without the group the rows go into a new group at the end
 */
function PickerDialog({ groupId = null, afterRowId = null }) {
  const v = useStore((s) => ({ index: s.index, catalog: s.catalog, open: s.open, mode: s.mode }));
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(() => new Set());
  const target = useRef({ groupId, chain: [] });   // chain: ids of the rows put in, oldest first
  const lastClick = useRef({ key: '', at: 0 });

  useEffect(() => {
    let live = true;
    const finish = () => {
      if (live) setLoading(false);
    };
    rebuildIndex().then(finish, finish);
    return () => {
      live = false;
    };
  }, []);

  const result = useMemo(() => (v.index ? searchItems(v.index, query, { limit: HIT_LIMIT }) : null), [v.index, query]);
  const editable = Boolean(v.open) && canEdit(v.open.quote);
  const unit = v.open ? v.open.totals.detailUnit : 1000;

  /** The group the next row goes into and the row it goes after; a new group when there is none. */
  const placeFor = () => {
    let quote = store.get().open?.quote;
    if (!quote) return null;
    let group = quote.groups.find((g) => g.id === target.current.groupId);
    if (!group) {
      const id = newId();
      edit({ type: 'addGroup', group: { id, name: '' } });
      quote = store.get().open?.quote;
      group = quote ? quote.groups.find((g) => g.id === id) : null;
      if (!group) return null;
      target.current = { groupId: id, chain: [] };
    }
    if (group.lump) {
      toast('warn', MSG.lump);
      return null;
    }
    const ids = new Set(group.rows.map((row) => row.id));
    const { chain } = target.current;
    // Below the last row put in that is still there (an undo may have taken some out), else below the asked row.
    for (let i = chain.length - 1; i >= 0; i -= 1) if (ids.has(chain[i])) return { groupId: group.id, afterId: chain[i] };
    return { groupId: group.id, afterId: afterRowId && ids.has(afterRowId) ? afterRowId : null };
  };

  const insert = (hit) => {
    const key = hitKey(hit);
    const now = Date.now();
    if (lastClick.current.key === key && now - lastClick.current.at < REPEAT_GUARD_MS) return;
    lastClick.current = { key, at: now };
    const { open } = store.get();
    if (!open || !canEdit(open.quote)) return;
    const place = placeFor();
    if (!place) return;
    const id = newId();
    edit({ type: 'addRow', groupId: place.groupId, afterId: place.afterId, row: { ...hit.row, id } });
    const group = store.get().open?.quote.groups.find((g) => g.id === place.groupId);
    if (!group || !group.rows.some((row) => row.id === id)) return;   // refused: edit() said why
    target.current.chain.push(id);
    setDone((before) => new Set(before).add(key));
  };

  // Enter puts the hit in when the query leaves exactly one.
  const onEnter = () => {
    if (!result || result.counts.catalog + result.counts.past !== 1) return;
    const only = result.catalog[0] || result.past[0];
    if (only) insert(only);
  };

  let body;
  if (!result) {
    body = loading
      ? html`<p class="pick-status" role="status">${MSG.loading}</p>`
      : html`<${Empty} class="pick-empty" title=${v.mode === 'folder' ? MSG.nothingYet : MSG.noFolder} />`;
  } else if (result.counts.catalog + result.counts.past === 0) {
    body = html`<${Empty} class="pick-empty" title=${query.trim() ? MSG.noHit : MSG.nothingYet} />`;
  } else {
    body = html`
      <${HitSection} title="품목단가표" count=${result.counts.catalog} hits=${result.catalog} unit=${unit} done=${done}
        editable=${editable} onInsert=${insert} />
      <${HitSection} title="과거 견적" count=${result.counts.past} hits=${result.past} unit=${unit} done=${done}
        editable=${editable} onInsert=${insert} />`;
  }

  const footer = html`
    <p class="pick-note">${MSG.note}</p>
    <${Button} onClick=${closeDialog}>닫기<//>`;
  return html`
    <${Dialog} title="품목 불러오기" wide onClose=${closeDialog} footer=${footer} class="pick-dialog">
      <div class="pick-search">
        <${TextInput} value=${query} onInput=${setQuery} onEnter=${onEnter} ariaLabel="품목 검색" autoFocus
          placeholder="품명·사양·거래처·공사명" class="pick-search__input" />
        <span class="pick-search__unit">단가 단위: ${unitWord(unit)}</span>
      </div>
      ${v.open && !editable && html`<${Banner} kind="warn" class="pick-banner">${MSG.readOnly}<//>`}
      <${CatalogNotice} catalog=${v.catalog} />
      ${result && loading && html`<p class="pick-status" role="status">${MSG.loading}</p>`}
      <div class="pick-results">${body}</div>
    <//>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// 단가표에 등록

/** Old and new figures of a row the catalogue already has. */
function diffText(existing, row, unit) {
  return [
    `단가 ${amountText(existing.price, unit)} → ${amountText(row.price, unit)}`,
    `원가 ${amountText(existing.cost, unit)} → ${amountText(row.cost, unit)}`,
    `기준일 ${existing.date || '없음'} → ${row.date || '없음'}`,
  ].join(' · ');
}

function RegisterLine({ entry, pos, existing, unit, choice, onChoice }) {
  const { source, row } = entry;
  const name = String(source.name ?? '').trim() || '(품명 없음)';
  const spec = row ? [row.spec, row.unit].filter((part) => part).join(' · ') : '';
  let state;
  if (!row) state = html`<span class="pick-reg-skip">${MSG.noPrice}</span>`;
  else if (!existing) state = html`<${Tag} kind="brand">새 행<//>`;
  else {
    state = html`
      <span class="pick-reg-diff">${diffText(existing, row, unit)}</span>
      <${Select} size="sm" value=${choice} options=${CHOICES} ariaLabel=${`${name} 처리`} onChange=${onChoice} />`;
  }
  return html`
    <li class=${`pick-reg-row${row ? '' : ' is-skipped'}`}>
      <span class="pick-reg-item">
        <span class="pick-reg-name">${pos && html`<span class="pick-reg-pos">${pos}</span>`}${name}</span>
        ${spec && html`<span class="pick-reg-spec">${spec}</span>`}
      </span>
      <span class="pick-reg-figs">
        ${row && html`단가 ${amountText(row.price, unit)} · 원가 ${amountText(row.cost, unit)}`}
      </span>
      <span class="pick-reg-state">${state}</span>
    </li>`;
}

/**
 * The dialog 'register'. Opening it reads the catalogue file again, so that old and new can be shown.
 * @param {{rowIds?: string[]}} props  ids of rows of the open quote, in screen order
 */
function RegisterDialog({ rowIds = [] }) {
  const v = useStore((s) => ({ catalog: s.catalog, open: s.open, mode: s.mode }));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState(() => new Map());
  const live = useRef(true);

  useEffect(() => {
    const finish = () => {
      if (live.current) setLoading(false);
    };
    loadCatalog().then(finish, finish);
    return () => {
      live.current = false;
    };
  }, []);

  const entries = useMemo(() => catalogCandidates(rowIds), [v.open, rowIds]);
  const firstByKey = useMemo(() => {
    const map = new Map();
    for (const row of v.catalog && Array.isArray(v.catalog.rows) ? v.catalog.rows : []) {
      const key = matchKey(row.name, row.spec, row.unit);
      if (!map.has(key)) map.set(key, row);
    }
    return map;
  }, [v.catalog]);
  const positions = useMemo(() => {
    const map = new Map();
    for (const group of v.open ? v.open.totals.groups : []) {
      for (const line of group.rows) if (line.no !== null && line.no !== undefined && line.no !== '') map.set(line.id, `${group.no}-${line.no}`);
    }
    return map;
  }, [v.open]);

  const unit = v.open ? v.open.totals.detailUnit : 1000;
  const keyOfRow = (row) => matchKey(row.name, row.spec, row.unit);
  const choiceOf = (row) => choices.get(keyOfRow(row)) ?? 'update';
  const priced = entries.filter((entry) => entry.row);
  const folder = v.mode === 'folder';
  const unreadable = Boolean(v.catalog && v.catalog.error);
  const losses = v.catalog && Array.isArray(v.catalog.losses) ? v.catalog.losses : [];
  const anything = priced.some((entry) => !firstByKey.has(keyOfRow(entry.row)) || choiceOf(entry.row) !== 'skip');
  const ready = folder && !loading && !busy && !unreadable && losses.length === 0 && priced.length > 0 && anything;

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    const decide = (existing, incoming) => choices.get(keyOfRow(incoming)) ?? 'update';
    const result = await registerCatalogRows(rowIds, decide);
    if (result) closeDialog();
    else if (live.current) setBusy(false);
  };

  let body;
  if (entries.length === 0) body = html`<${Empty} class="pick-empty" title=${MSG.noRows} />`;
  else if (loading) body = html`<p class="pick-status" role="status">${MSG.loading}</p>`;
  else {
    body = html`
      <ul class="pick-reg-list">
        ${entries.map((entry) => {
          const existing = entry.row ? firstByKey.get(keyOfRow(entry.row)) ?? null : null;
          return html`<${RegisterLine} key=${entry.id} entry=${entry} pos=${positions.get(entry.id) || ''} existing=${existing}
            unit=${unit} choice=${entry.row ? choiceOf(entry.row) : 'update'}
            onChoice=${(value) => setChoices((before) => new Map(before).set(keyOfRow(entry.row), value))} />`;
        })}
      </ul>`;
  }

  let notice;
  if (unreadable) notice = html`<${Banner} kind="danger" class="pick-banner">${MSG.unreadable}<//>`;
  else if (losses.length > 0) notice = html`<${LossNotice} losses=${losses} />`;
  else notice = html`<${CatalogNotice} catalog=${v.catalog} />`;

  const footer = html`
    <${Button} onClick=${closeDialog}>취소<//>
    <${Button} kind="primary" disabled=${!ready} onClick=${submit}>등록<//>`;
  return html`
    <${Dialog} title="단가표에 등록" wide onClose=${closeDialog} footer=${footer} class="pick-dialog">
      <p class="pick-lead">
        고른 행을 품목단가표.xlsx에 넣습니다. 이미 있는 품목(품명·사양·단위가 같은 행)은 어떻게 할지 고르세요.
        바꾸기 전 파일은 품목단가표_이전.xlsx로 남습니다. 단가·원가 단위: ${unitWord(unit)}
      </p>
      ${!folder && html`<${Banner} kind="warn" class="pick-banner">${MSG.regNoFolder}<//>`}
      ${notice}
      ${body}
    <//>`;
}

registerDialog('picker', PickerDialog);
registerDialog('register', RegisterDialog);
