// Harness module of tools/quote/e2e/paper.cjs (loaded by paper.html): the paper view (quote/js/ui/paper.js) of
// hand-built sample workbooks, inside a page frame the Playwright script can change from the outside through
// window.__paper. The frame is laid out through the CSSOM (style objects), which the security policy allows;
// the paper view itself gets its looks from quote/css/paper.css. All names and amounts are invented.
import { html, render } from '../../../quote/js/vendor/ui.js';
import { newSheet } from '../../../quote/js/sheet/spec.js';
import { PaperSheets, paperPageCount } from '../../../quote/js/ui/paper.js';
import {
  coverLikeSheet, detailLikeSheet, styleProbeSheet, workbookOf,
} from '../tests/paper-helpers.js';

// Every object URL the page makes and gives back, in order, so that the script can see that none is left over.
const urls = { made: [], revoked: [] };
const makeUrl = URL.createObjectURL.bind(URL);
const dropUrl = URL.revokeObjectURL.bind(URL);
URL.createObjectURL = (blob) => {
  const url = makeUrl(blob);
  urls.made.push(url);
  return url;
};
URL.revokeObjectURL = (url) => {
  urls.revoked.push(url);
  dropUrl(url);
};

/** The sample workbooks by name. Each call builds a new one (new objects, new picture bytes). */
const BOOKS = {
  both: () => workbookOf(coverLikeSheet(), detailLikeSheet(10, 13)),
  cover: () => workbookOf(coverLikeSheet()),
  detail: () => workbookOf(detailLikeSheet(10, 13)),
  small: () => workbookOf(coverLikeSheet(), detailLikeSheet(2, 3)),
  probe: () => workbookOf(styleProbeSheet()),
  blank: () => workbookOf(newSheet('빈 시트')),
  none: () => workbookOf(),
  missing: () => null,
};

// 'plain': the paper view lies in ordinary blocks, so the whole of it is on a full-page picture.
// 'app': a frame as an application has it — a grid of fixed height whose pane scrolls. Printing must undo all of it.
const FRAMES = {
  plain: { head: {}, main: {}, side: { display: 'none' }, pane: {} },
  app: {
    head: { position: 'sticky', top: '0', padding: '12px 16px' },
    main: {
      display: 'grid', gridTemplateColumns: '220px minmax(0, 1fr)', height: 'calc(100vh - 48px)', overflow: 'hidden',
    },
    side: { padding: '16px', overflow: 'auto' },
    pane: { position: 'relative', overflow: 'auto', minWidth: '0' },
  },
};

const state = { book: 'both', zoom: 'fit', width: null, frame: 'plain', mounted: true };
let workbook = BOOKS[state.book]();

function Harness() {
  const frame = FRAMES[state.frame];
  const pane = { ...frame.pane, ...(state.width ? { width: `${state.width}px` } : {}) };
  return html`
    <header data-test="head" style=${frame.head}>종이 미리보기 확인 — 인쇄할 때 이 줄은 나오지 않습니다</header>
    <main data-test="main" style=${frame.main}>
      <aside data-test="side" style=${frame.side}>옆 칸 — 인쇄할 때 나오지 않습니다</aside>
      <div data-test="pane" style=${pane}>
        ${state.mounted && html`<${PaperSheets} workbook=${workbook} zoom=${state.zoom} />`}
      </div>
    </main>`;
}

const nextFrame = () => new Promise((resolve) => { requestAnimationFrame(() => resolve()); });

/**
 * Changes what the page shows and waits until it is drawn.
 * @param {{ book?: string, zoom?: 'fit'|number, width?: number|null, frame?: 'plain'|'app', mounted?: boolean,
 *           rebuild?: boolean }} [next] book: a name of BOOKS (a new workbook is built when the name changes or
 *   rebuild is true); width: width of the pane round the paper view in px, null for the full width
 * @returns {Promise<number>} time the drawing took in ms (render, layout and the effects of the view)
 */
async function show(next = {}) {
  const { rebuild = false, ...changes } = next;
  if (rebuild || (changes.book !== undefined && changes.book !== state.book)) {
    workbook = BOOKS[changes.book ?? state.book]();
  }
  Object.assign(state, changes);
  const started = performance.now();
  render(html`<${Harness} />`, document.getElementById('paper'));
  document.body.getBoundingClientRect(); // layout
  const took = performance.now() - started;
  // two frames: resize observers report after layout, the view answers, the answer is laid out
  await nextFrame();
  await nextFrame();
  return took;
}

window.__paper = {
  show,
  urls,
  /** Page counts of the workbook on show, as the view reports them. */
  counts: () => paperPageCount(workbook),
  /** paperPageCount of something that is not a workbook must not throw. */
  countsOf: (value) => paperPageCount(value),
};

show();
