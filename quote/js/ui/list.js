// The quote list (left pane): the work files of the folder with project, customer, total, status, revision and
// last save; a search over customer and project; "+ 새 견적" and "엑셀 가져오기". Each entry opens its quote; its
// small menu also offers "복사해서 새 견적". In files mode there is no list, only "파일 열기".
import { html, useEffect, useRef, useState } from '../vendor/ui.js';
import { store, useStore } from './state.js';
import {
  copyQuote, newQuoteAction, openQuote, openQuoteFromFile, refreshList, showDialog,
} from './actions.js';
import { Button, Empty, Money, Tag, TextInput, isComposing } from './widgets.js';
import { normaliseText } from '../core/model.js';
import { LABELS } from '../core/labels.js';

const FILES_MODE_LINE = '작업 폴더 없이 여는 중입니다. 새 견적·목록·단가표·가져오기는 작업 폴더를 연결해야 쓸 수 있습니다.';
const STATUS_KIND = Object.freeze({ draft: 'neutral', review: 'warn', final: 'brand', imported: 'neutral' });

/** The search words: lower case, split at spaces. */
function wordsOf(query) {
  return normaliseText(query).toLowerCase().split(' ').filter((word) => word !== '');
}

/** Whether an entry has every search word in its customer or project (an unreadable file: in its name). */
function matches(entry, words) {
  if (words.length === 0) return true;
  const summary = entry.summary;
  const text = summary
    ? `${normaliseText(summary.customer)} ${normaliseText(summary.project)}`.toLowerCase()
    : normaliseText(entry.fileName).toLowerCase();
  return words.every((word) => text.includes(word));
}

/** 'MM.DD' of an ISO time in local time ('' when there is none). */
function monthDay(iso) {
  if (typeof iso !== 'string' || iso === '') return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`;
}

/** The small menu of one entry: 열기 / 복사해서 새 견적. */
function EntryMenu({ entry, label, onClose }) {
  const box = useRef(null);
  useEffect(() => {
    const first = box.current && box.current.querySelector('button');
    if (first) first.focus();
    const outside = (event) => {
      if (box.current && !box.current.parentElement.contains(event.target)) onClose(false);
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, []);
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && !isComposing(event)) {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    }
  };
  const run = (fn) => () => {
    onClose(false);
    fn(entry.fileName);
  };
  return html`
    <div class="list-menu" role="group" aria-label=${`${label} 메뉴`} ref=${box} onKeyDown=${onKeyDown}>
      <button type="button" class="list-menu__item" onClick=${run(openQuote)}>열기</button>
      <button type="button" class="list-menu__item" onClick=${run(copyQuote)}>복사해서 새 견적</button>
    </div>`;
}

/** One quote of the list. */
function Entry({ entry, current, menuOpen, onMenu }) {
  const menuButton = useRef(null);
  const { summary } = entry;
  if (!summary) {
    return html`
      <li class="list-entry is-broken">
        <button type="button" class="ui-list__item list-item" disabled title=${entry.error}>
          <span class="ui-list__title">${entry.fileName}</span>
          <span class="list-item__error">${entry.error}</span>
        </button>
      </li>`;
  }
  const label = summary.project || entry.fileName;
  const closeMenu = (refocus) => {
    onMenu(null);
    if (refocus && menuButton.current) menuButton.current.focus();
  };
  return html`
    <li class="list-entry">
      <button type="button" class="ui-list__item list-item" aria-current=${current ? 'true' : undefined}
        onClick=${() => openQuote(entry.fileName)}>
        <span class="ui-list__title">${summary.project || '(공사명 없음)'}</span>
        <span class="ui-list__meta">
          <span class="list-item__customer">${summary.customer || '(거래처 없음)'}</span>
          <${Money} class="list-item__total" won=${summary.totalWon} />
        </span>
        <span class="ui-list__meta">
          <span class="list-item__state">
            <${Tag} kind=${STATUS_KIND[summary.status] ?? 'neutral'} dashed=${summary.status === 'imported'}>
              ${LABELS.status[summary.status] ?? summary.status}
            <//>
            <span>R${summary.rev}</span>
          </span>
          <span class="list-item__saved">${[monthDay(summary.savedAt), summary.savedBy || ''].filter(Boolean).join(' ')}</span>
        </span>
      </button>
      <button type="button" class="ui-icon-btn list-entry__more" ref=${menuButton} aria-label=${`${label} 메뉴`}
        aria-expanded=${menuOpen ? 'true' : 'false'} onClick=${() => onMenu(menuOpen ? null : entry.fileName)}>…</button>
      ${menuOpen && html`<${EntryMenu} entry=${entry} label=${label} onClose=${closeMenu} />`}
    </li>`;
}

/** Files mode: no list, only the way to open a work file by hand. */
function FilesModeList() {
  return html`
    <aside class="list-root list-root--files" aria-label="견적 파일">
      <div class="list-head">
        <${Button} kind="primary" onClick=${openQuoteFromFile}>파일 열기<//>
        <p class="ui-small ui-muted">${FILES_MODE_LINE}</p>
      </div>
    </aside>`;
}

/**
 * The list of the quotes in the work folder (files mode: the "파일 열기" button). Reads the folder whenever the
 * work folder changes.
 * @returns {any}
 */
export function QuoteList() {
  const v = useStore((s) => ({
    mode: s.mode, dir: s.dir, list: s.list, loading: s.listLoading, query: s.query,
    openName: s.open ? s.open.fileName : null,
  }));
  const [menuFor, setMenuFor] = useState(null);
  useEffect(() => {
    if (v.mode === 'folder' && v.dir) refreshList();
  }, [v.mode, v.dir]);

  if (v.mode !== 'folder') return html`<${FilesModeList} />`;

  const words = wordsOf(v.query);
  const shown = v.list.filter((entry) => matches(entry, words));
  let body;
  if (v.list.length === 0) {
    body = v.loading
      ? html`<p class="list-note ui-small ui-muted" role="status">목록을 읽는 중입니다…</p>`
      : html`<${Empty} class="list-empty" title="견적이 없습니다"><p class="ui-small ui-muted">+ 새 견적으로 시작하세요.</p><//>`;
  } else if (shown.length === 0) {
    body = html`<p class="list-note ui-small ui-muted" role="status">찾는 견적이 없습니다.</p>`;
  } else {
    body = html`
      <ul class="ui-list list-items">
        ${shown.map((entry) => html`
          <${Entry} key=${entry.fileName} entry=${entry} current=${entry.fileName === v.openName}
            menuOpen=${menuFor === entry.fileName} onMenu=${setMenuFor} />`)}
      </ul>`;
  }
  return html`
    <aside class="list-root" aria-label="견적 목록">
      <div class="list-head">
        <${TextInput} type="search" value=${v.query} placeholder="거래처 · 공사명 검색" ariaLabel="견적 검색"
          onInput=${(text) => store.set({ query: text })} />
        <div class="list-actions">
          <${Button} onClick=${newQuoteAction}>+ 새 견적<//>
          <${Button} kind="ghost" onClick=${() => showDialog('import')}>엑셀 가져오기<//>
        </div>
        <div class="list-count ui-small ui-muted">
          <span>${words.length > 0 ? `${shown.length}건 / 전체 ${v.list.length}건` : `견적 ${v.list.length}건`}</span>
          <button type="button" class="list-link" disabled=${v.loading} onClick=${refreshList}>목록 새로 고침</button>
        </div>
      </div>
      ${body}
    </aside>`;
}
