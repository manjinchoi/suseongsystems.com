// The tab 미리보기·출력: the customer documents as they will print (견적갑 + 내역서, drawn by paper.js from the same
// WorkbookSpec that becomes the Excel file), and what can be made from the quote: the Excel file, the PDF (the
// browser's print of these pages), the in-house cost workbook, and the items table for pasting into Excel.
// The pages are made again 200 ms after the quote, the settings or the seal choice changed; until then the old
// pages stay. The paper view keeps its own typography: it is the document, not a part of the app.
// Only the approver, with the work folder connected, makes the official documents of a final quote (ui/roles.js);
// anywhere else the documents are drafts without a seal, and the tab says so.
import { html, useEffect, useLayoutEffect, useRef, useState } from '../vendor/ui.js';
import { useStore } from './state.js';
import { copyTable, setTab } from './actions.js';
import {
  buildCustomerWorkbook, enterPrintMode, exportInternalXlsx, exportQuoteXlsx, printQuote, setIncludeSeal,
} from './actions-output.js';
import { PaperSheets, paperPageCount } from './paper.js';
import { isApprover, isOfficialOutput } from './roles.js';
import { Banner, Button, Checkbox } from './widgets.js';
import { outputBaseName } from '../core/names.js';

const REBUILD_DELAY_MS = 200;
const IMAGES_WAIT_MS = 2000;
const ZOOMS = Object.freeze([{ id: 'fit', label: '폭 맞춤' }, { id: 'actual', label: '100%' }]);

const TEXT = Object.freeze({
  draft: '초안 — 파일 이름 끝에 _초안이 붙고 문서에 "초 안"이 찍힙니다',
  finalHere: '이 PC에서는 초안으로 나갑니다',
  sealHere: '직인: 이 PC에 등록됨',
  sealMissing: '직인: 이 PC에 없음',
  noSealHint: '직인이 이 PC에 없습니다. 설정에서 등록하세요.',
  draftSealHint: '직인은 확정본에만 들어갑니다.',
  draftHere: (approver) => `이 PC에서 만든 견적서는 '초안'으로 나갑니다(직인 없음). 정식 견적서는 확정자${
    approver ? `(${approver})` : ''}가 작업 폴더를 연결한 PC에서 만듭니다.`,
  pdfHint: '인쇄 창의 대상에서 "PDF로 저장"을 고르세요.',
  internalHint: '내부용 원가계산서는 고객에게 보내지 않습니다.',
  building: '미리보기를 만드는 중입니다…',
  failed: '미리보기를 만들지 못했습니다. 내용을 고치면 다시 만듭니다.',
});

const cx = (...names) => names.filter(Boolean).join(' ');

/** Resolves once every picture of the paper view is decoded (or after a while), so that the print shows them. */
function imagesReady(root) {
  const images = root ? [...root.querySelectorAll('img')] : [];
  const decoded = Promise.all(images.map((img) => img.decode().catch(() => null)));
  return Promise.race([decoded, new Promise((resolve) => { setTimeout(resolve, IMAGES_WAIT_MS); })]);
}

/** 'N쪽' per sheet of the shown workbook: 갑지 is the first sheet, 내역서 the second. */
function pagesText(workbook) {
  if (!workbook) return '쪽수를 세는 중입니다';
  const counts = paperPageCount(workbook);
  const [cover, detail] = workbook.sheets.map((sheet) => counts[String(sheet.name)] ?? 0);
  return `갑지 ${cover ?? 0}쪽 · 내역서 ${detail ?? 0}쪽`;
}

function StateLines({ quote, official, approverHere, seal, workbook }) {
  const final = quote.meta?.status === 'final';
  const rev = Number.isSafeInteger(quote.meta?.rev) ? quote.meta.rev : 0;
  let first = TEXT.draft;
  if (official) first = `확정본 R${rev}`;
  else if (final) first = `확정본 R${rev} · ${TEXT.finalHere}`;
  return html`
    <ul class="out-lines">
      <li class=${cx('out-line', official ? 'is-final' : 'is-draft')}>${first}</li>
      ${approverHere && html`<li class=${cx('out-line', !seal && 'is-missing')}>${seal ? TEXT.sealHere : TEXT.sealMissing}</li>`}
      <li class="out-line">${pagesText(workbook)}</li>
      <li class="out-line out-line--file">
        <span class="out-line__label">파일 이름</span>
        <span class="out-line__file">${outputBaseName(quote, { draft: !official })}.xlsx</span>
      </li>
    </ul>`;
}

/**
 * The tab "미리보기·출력" of the editor.
 * @returns {any}
 */
export function OutputTab() {
  const v = useStore((s) => ({
    open: s.open, settings: s.settings, seal: s.seal, includeSeal: s.includeSeal, mode: s.mode, userName: s.userName,
  }));
  const [workbook, setWorkbook] = useState(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState('fit');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false); // a second click before the screen shows the first as busy
  const seq = useRef(0); // the newest build; an older one that finishes later is dropped
  const shownRef = useRef(null); // the workbook on screen
  const waiting = useRef(null); // { workbook, resolve } of show(): resolved once that workbook is drawn
  const paperRef = useRef(null);

  const quote = v.open?.quote ?? null;
  const totals = v.open?.totals ?? null;
  const official = isOfficialOutput(v, quote);
  const approverHere = v.mode === 'folder' && isApprover(v);
  const includeSeal = v.includeSeal === true && Boolean(v.seal) && official;

  useEffect(() => {
    if (!quote) return undefined;
    seq.current += 1;
    const id = seq.current;
    const timer = setTimeout(async () => {
      try {
        const next = await buildCustomerWorkbook({ includeSeal });
        if (seq.current !== id || !next) return;
        setWorkbook(next);
        setFailed(false);
      } catch {
        if (seq.current === id) setFailed(true);
      }
    }, shownRef.current ? REBUILD_DELAY_MS : 0);
    return () => clearTimeout(timer);
  }, [quote, totals, v.settings, v.seal, includeSeal, v.mode, official]);

  useLayoutEffect(() => {
    shownRef.current = workbook;
    const w = waiting.current;
    if (w && w.workbook === workbook) {
      waiting.current = null;
      imagesReady(paperRef.current).then(w.resolve);
    }
  }, [workbook]);

  // Ctrl+P on this tab prints the pages alone, like the button (without the verification of the button)
  const baseName = quote ? outputBaseName(quote, { draft: !official }) : '';
  useEffect(() => {
    const before = () => {
      if (paperRef.current && paperRef.current.querySelector('.paper-frame')) enterPrintMode(baseName);
    };
    window.addEventListener('beforeprint', before);
    return () => window.removeEventListener('beforeprint', before);
  }, [baseName]);

  if (!quote) return null;

  /** Puts a verified workbook on screen; resolves once its pages (and pictures) are drawn. */
  const show = (next) => new Promise((resolve) => {
    seq.current += 1; // a rebuild on its way must not replace what is about to be printed
    waiting.current = { workbook: next, resolve };
    setWorkbook(next);
  });

  const run = (task) => async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await task();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const errors = (v.open.checks ?? []).filter((check) => check?.level === 'error' && !check.acked).length;
  const final = quote.meta?.status === 'final';
  let sealHint = null;
  if (!v.seal) sealHint = TEXT.noSealHint;
  else if (!final) sealHint = TEXT.draftSealHint;
  const approverName = typeof v.settings?.approver === 'string' ? v.settings.approver : '';

  return html`
    <div class="out-tab">
      <section class="out-view" aria-label="미리보기">
        <div class="out-bar">
          <div class="out-zoom" role="group" aria-label="미리보기 크기">
            ${ZOOMS.map((z) => html`
              <${Button}
                key=${z.id}
                size="sm"
                aria-pressed=${zoom === z.id ? 'true' : 'false'}
                onClick=${() => setZoom(z.id)}
              >${z.label}<//>`)}
          </div>
          ${failed && workbook && html`<p class="out-fail" role="alert">${TEXT.failed}</p>`}
        </div>
        <div class=${cx('out-paper', zoom === 'actual' && 'is-actual')} ref=${paperRef}>
          ${workbook
            ? html`<${PaperSheets} workbook=${workbook} zoom=${zoom === 'actual' ? 1 : 'fit'} />`
            : html`<p class="out-wait">${failed ? TEXT.failed : TEXT.building}</p>`}
        </div>
      </section>

      <aside class="out-side" aria-label="출력">
        ${errors > 0 && html`
          <${Banner}
            kind="warn"
            class="out-banner"
            action=${html`<${Button} size="sm" onClick=${() => setTab('checks')}>점검 탭으로<//>`}
          >오류 ${errors}건이 남아 있습니다. 점검 탭을 확인하세요.<//>`}

        <section class="out-sec" aria-labelledby="out-make-title">
          <h3 class="out-sec__title" id="out-make-title">고객 제출용</h3>
          <div class="out-acts">
            <${Button} kind="primary" disabled=${busy} onClick=${run(() => exportQuoteXlsx({ includeSeal }))}>엑셀 받기<//>
            <${Button} disabled=${busy} onClick=${run(() => printQuote({ includeSeal, show }))}>PDF 저장(인쇄)<//>
          </div>
          <p class="out-note">${TEXT.pdfHint}</p>
          ${approverHere ? html`
            <div class="out-seal">
              <${Checkbox}
                checked=${includeSeal}
                disabled=${!v.seal || !final}
                label="직인 넣기"
                onChange=${(on) => setIncludeSeal(on)}
              />
              ${sealHint && html`<p class=${cx('out-note', !v.seal && 'is-warn')}>${sealHint}</p>`}
            </div>` : html`
            <p class="out-note out-note--draft">${TEXT.draftHere(approverName)}</p>`}
        </section>

        <section class="out-sec" aria-labelledby="out-more-title">
          <h3 class="out-sec__title" id="out-more-title">사내용 · 붙여넣기</h3>
          <div class="out-acts">
            <${Button} disabled=${busy} onClick=${run(() => exportInternalXlsx())}>내부용 원가계산서 받기<//>
            <${Button} kind="ghost" onClick=${() => copyTable()}>내역을 엑셀로 복사<//>
          </div>
          <p class="out-note">${TEXT.internalHint}</p>
        </section>

        <section class="out-sec" aria-labelledby="out-state-title">
          <h3 class="out-sec__title" id="out-state-title">문서 상태</h3>
          <${StateLines}
            quote=${quote}
            official=${official}
            approverHere=${approverHere}
            seal=${v.seal}
            workbook=${workbook}
          />
        </section>
      </aside>
    </div>`;
}
