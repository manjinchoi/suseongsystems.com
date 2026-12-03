// The paper view: a WorkbookSpec drawn as A4 pages, exactly as sheet/paginate.js lays them out.
//
// The same WorkbookSpec becomes the Excel file (xlsx/write.js), so what this view shows is what the workbook
// prints, and the browser's own print of this view is the PDF. Each page is a 794 x 1123 px box (A4 at 96 dpi);
// inside it, at the margins, the printed rows of the sheet as a fixed-layout table, scaled down when the sheet
// asks for it. On screen the pages are zoomed to the width of their container; for printing the output screen
// sets the class "printing" on <html> and paper.css takes everything else off the page.
//
// Looks follow Excel: numbers right and text left unless the cell says otherwise, everything vertically centred
// unless the cell says otherwise, text that does not fit is cut at the cell edge (or runs on over empty cells
// next to it), a number that does not fit shows ####, "shrink to fit" makes the font smaller, an accounting
// number stands at the right with its minus sign at the left edge of the cell.
// Every style goes through class names or the style property (CSSOM), never through style attributes: the page's
// security policy allows no inline styles.
import { html, useState, useEffect, useLayoutEffect, useRef, useMemo } from '../vendor/ui.js';
import { getCell } from '../sheet/spec.js';
import { fmtText } from '../sheet/fmt.js';
import { paginate, colWidthPx, rowHeightPx, PAGE_W_PX } from '../sheet/paginate.js';

const FONT_STACK = '"맑은 고딕","Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",sans-serif';
const BASE_PT = 11;
const PAD_X = 2; // px left and right inside every cell
const PAGE_GAP = 16; // px round and between the pages on screen (paper.css uses the same)
// Room a cell keeps for lines on its edges so that its content never makes the row taller.
const LINE_ROOM = 3;
const BORDER_CSS = {
  thin: '1px solid #000',
  medium: '2px solid #000',
  hair: '1px dotted #666',
  double: '3px double #000',
};
const BORDER_RANK = { hair: 1, thin: 2, medium: 3, double: 4 };
// Characters a cell cannot show: control characters except line breaks; a tab shows as a space.
const UNSHOWABLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const key = (r, c) => `${r},${c}`;

// ---------------------------------------------------------------------------------------------------------------
// measuring text (canvas, the same fonts as the page)
// ---------------------------------------------------------------------------------------------------------------

let measureCtx;

/** Width in px of one line of text at sizePt; null when the browser cannot measure (no canvas). */
function textWidth(text, sizePt, bold) {
  if (measureCtx === undefined) {
    measureCtx = null;
    try {
      measureCtx = globalThis.document?.createElement('canvas').getContext('2d') ?? null;
    } catch {
      measureCtx = null;
    }
  }
  if (!measureCtx) return null;
  measureCtx.font = `${bold ? 'bold ' : ''}${(sizePt * 4) / 3}px ${FONT_STACK}`;
  return measureCtx.measureText(text).width;
}

// ---------------------------------------------------------------------------------------------------------------
// the sheet as the pages draw it
// ---------------------------------------------------------------------------------------------------------------

/** What every page of one sheet needs: the layout, the visible columns, the merges and the column positions. */
function sheetModel(sheet) {
  const layout = paginate(sheet);
  const { area } = layout;
  if (!area || layout.pages.length === 0) return null;
  const cols = [];
  const colX = new Map();
  let x = 0;
  for (let c = area.c1; c <= area.c2; c += 1) {
    const w = colWidthPx(sheet, c);
    colX.set(c, x);
    x += w;
    if (w > 0) cols.push({ c, w });
  }
  const merges = [];
  const mergeOf = new Map();
  for (const m of Array.isArray(sheet.merges) ? sheet.merges : []) {
    if (!isRecord(m) || ![m.r1, m.c1, m.r2, m.c2].every(Number.isInteger) || m.r2 < m.r1 || m.c2 < m.c1) continue;
    const clamped = {
      r1: Math.max(m.r1, area.r1), c1: Math.max(m.c1, area.c1), r2: Math.min(m.r2, area.r2), c2: Math.min(m.c2, area.c2),
      anchor: { r: m.r1, c: m.c1 }, edges: { r1: m.r1, c1: m.c1, r2: m.r2, c2: m.c2 },
    };
    if (clamped.r2 < clamped.r1 || clamped.c2 < clamped.c1) continue;
    merges.push(clamped);
    for (let r = clamped.r1; r <= clamped.r2; r += 1) {
      for (let c = clamped.c1; c <= clamped.c2; c += 1) if (!mergeOf.has(key(r, c))) mergeOf.set(key(r, c), clamped);
    }
  }
  const title = Array.isArray(sheet.print?.titleRows) ? sheet.print.titleRows : null;
  return { sheet, layout, area, cols, colX, tableW: x, mergeOf, title };
}

/** The rows of one page with their heights and their top in the table. */
function pageRows(model, pageIndex) {
  let y = 0;
  return model.layout.pages[pageIndex].rows.map((r) => {
    const h = rowHeightPx(model.sheet, r);
    const row = { r, h, y };
    y += h;
    return row;
  });
}

/** Whether a cell holds nothing (it lets text of the cell next to it run on over it). */
function isEmptyCell(cell) {
  return !cell || cell.v === null || cell.v === undefined || cell.v === '';
}

/** The strongest line any of the cells gives this side of a merged range. */
function edgeLine(sheet, cells, side) {
  let best = null;
  for (const [r, c] of cells) {
    const kind = getCell(sheet, r, c)?.s?.border?.[side];
    if (kind && BORDER_RANK[kind] && (!best || BORDER_RANK[kind] > BORDER_RANK[best])) best = kind;
  }
  return best;
}

function bordersOf(sheet, merge, cell) {
  if (!merge) return cell?.s?.border ?? null;
  const { r1, c1, r2, c2 } = merge.edges;
  const along = (r, from, to) => Array.from({ length: to - from + 1 }, (_, i) => [r, from + i]);
  const down = (c, from, to) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, c]);
  return {
    t: edgeLine(sheet, along(r1, c1, c2), 't'),
    b: edgeLine(sheet, along(r2, c1, c2), 'b'),
    l: edgeLine(sheet, down(c1, r1, r2), 'l'),
    r: edgeLine(sheet, down(c2, r1, r2), 'r'),
  };
}

/** The text a cell shows, with what decides its look. */
function cellText(cell) {
  const style = cell?.s ?? {};
  const value = cell?.v ?? null;
  let text;
  try {
    text = fmtText(style.fmt, value);
  } catch {
    text = value === null ? '' : String(value);
  }
  text = text.replace(UNSHOWABLE, '').replace(/\t/g, ' ');
  if (!style.wrap) text = text.replace(/\r\n|\r|\n/g, ' ');
  return { text, style, value, isNumber: typeof value === 'number' };
}

/**
 * How far text may run on over empty cells to the left and right of column c in row r (px), within the printed
 * columns; a merged or filled-in cell stops it.
 */
function runOnRoom(model, r, c) {
  const { sheet, area, mergeOf } = model;
  const free = (cc) => !mergeOf.has(key(r, cc)) && isEmptyCell(getCell(sheet, r, cc));
  let right = 0;
  for (let cc = c + 1; cc <= area.c2 && free(cc); cc += 1) right += colWidthPx(sheet, cc);
  let left = 0;
  for (let cc = c - 1; cc >= area.c1 && free(cc); cc -= 1) left += colWidthPx(sheet, cc);
  return { left, right };
}

function cellVNode(model, r, c, span) {
  const { sheet } = model;
  const merge = span?.merge ?? null;
  const at = merge ? merge.anchor : { r, c };
  const cell = getCell(sheet, at.r, at.c);
  const { text, style, isNumber } = cellText(cell);
  const width = span ? span.width : colWidthPx(sheet, c);
  const height = span ? span.height : rowHeightPx(sheet, r);
  const avail = Math.max(0, width - 2 * PAD_X);
  const sizePt = typeof style.size === 'number' ? style.size : BASE_PT;
  const acct = style.fmt?.k === 'acct';
  const borders = bordersOf(sheet, merge, cell);

  const tdStyle = {};
  for (const [side, prop] of [['t', 'borderTop'], ['r', 'borderRight'], ['b', 'borderBottom'], ['l', 'borderLeft']]) {
    const kind = borders?.[side];
    if (kind && BORDER_CSS[kind]) tdStyle[prop] = BORDER_CSS[kind];
  }
  if (style.fill) tdStyle.background = `#${style.fill}`;
  let align = style.h ?? (isNumber ? 'right' : 'left');
  if (acct) align = isNumber ? 'right' : 'left';
  tdStyle.textAlign = align;
  tdStyle.verticalAlign = style.v === 'top' ? 'top' : style.v === 'bottom' ? 'bottom' : 'middle';

  const boxStyle = { maxHeight: `${Math.max(0, height - LINE_ROOM)}px` };
  let fontPt = sizePt;
  let shown = text;
  let sign = '';
  if (acct && isNumber && shown.startsWith('-') && shown !== '-') {
    sign = '-';
    shown = shown.slice(1);
  }
  const classes = ['paper-cell'];
  if (style.wrap) {
    classes.push('is-wrap');
  } else if (shown !== '') {
    const measured = textWidth(sign + shown, sizePt, style.bold === true);
    if (measured !== null && measured > avail + 0.5) {
      if (style.shrink) {
        fontPt = Math.max(1, (sizePt * avail) / measured);
      } else if (isNumber) {
        const hash = textWidth('#', sizePt, style.bold === true) || 1;
        shown = '#'.repeat(Math.max(1, Math.floor(avail / hash)));
        sign = '';
      } else if (!merge) {
        // text runs on over empty cells beside it, the way Excel shows it
        const room = runOnRoom(model, r, c);
        let extraLeft = 0;
        let extraRight = 0;
        if (align === 'left') extraRight = room.right;
        else if (align === 'right') extraLeft = room.left;
        else extraLeft = extraRight = Math.min(room.left, room.right);
        if (extraLeft + extraRight > 0) {
          boxStyle.width = `${avail + extraLeft + extraRight}px`;
          if (extraLeft > 0) boxStyle.marginLeft = `${-extraLeft}px`;
          classes.push('is-run-on');
        }
      }
    }
  }
  if (fontPt !== BASE_PT) tdStyle.fontSize = `${fontPt}pt`;
  if (style.bold) tdStyle.fontWeight = 'bold';
  if (style.underline) tdStyle.textDecoration = 'underline';
  if (style.color) tdStyle.color = `#${style.color}`;
  if (acct) classes.push(isNumber ? 'is-acct' : 'is-acct-text');

  return html`<td
    class="paper-td"
    colspan=${span && span.cols > 1 ? span.cols : undefined}
    rowspan=${span && span.rows > 1 ? span.rows : undefined}
    style=${tdStyle}
  ><div class=${classes.join(' ')} style=${boxStyle}>${sign && html`<span class="paper-acct-sign">${sign}</span>`}${shown}</div></td>`;
}

/** The images of a sheet that belong on one page, placed over the table. */
function pageImages(model, rows, pageIndex, urls) {
  const { sheet, area, colX } = model;
  const images = Array.isArray(sheet.images) ? sheet.images : [];
  if (images.length === 0) return [];
  // On later pages the repeated title rows carry no pictures (Excel does not repeat them either).
  const repeated = new Set();
  if (pageIndex > 0 && model.title) {
    for (const { r } of rows) if (r >= model.title[0] && r <= model.title[1]) repeated.add(r);
  }
  const top = new Map(rows.map((row) => [row.r, row.y]));
  const out = [];
  images.forEach((image, index) => {
    const url = urls.get(image);
    if (!url || !top.has(image.r) || repeated.has(image.r) || image.c > area.c2) return;
    let x = 0;
    if (image.c >= area.c1) x = colX.get(image.c);
    else for (let c = image.c; c < area.c1; c += 1) x -= colWidthPx(sheet, c);
    out.push(html`<img
      class="paper-img"
      key=${index}
      src=${url}
      alt=""
      draggable="false"
      style=${{ left: `${x + (image.dx ?? 0)}px`, top: `${top.get(image.r) + (image.dy ?? 0)}px`, width: `${image.w}px`, height: `${image.h}px` }}
    />`);
  });
  return out;
}

/** One printed page of one sheet. */
function PaperPage({ model, pageIndex, pageCount, urls }) {
  const { sheet, layout, cols } = model;
  const rows = pageRows(model, pageIndex);
  const tableH = rows.reduce((sum, row) => sum + row.h, 0);

  // the part of every merged range that lies on this page
  const spans = new Map();
  const spanOf = (merge) => {
    if (spans.has(merge)) return spans.get(merge);
    const onPage = rows.filter((row) => row.r >= merge.r1 && row.r <= merge.r2);
    const visible = cols.filter((col) => col.c >= merge.c1 && col.c <= merge.c2);
    const span = onPage.length === 0 || visible.length === 0 ? null : {
      merge,
      first: { r: onPage[0].r, c: visible[0].c },
      rows: onPage.length,
      cols: visible.length,
      height: onPage.reduce((sum, row) => sum + row.h, 0),
      width: visible.reduce((sum, col) => sum + col.w, 0),
    };
    spans.set(merge, span);
    return span;
  };

  const body = rows.map(({ r, h }) => {
    const tds = [];
    for (const { c } of cols) {
      const merge = model.mergeOf.get(key(r, c));
      if (merge) {
        const span = spanOf(merge);
        if (!span || span.first.r !== r || span.first.c !== c) continue;
        tds.push(cellVNode(model, r, c, span));
      } else {
        tds.push(cellVNode(model, r, c, null));
      }
    }
    return html`<tr key=${r} style=${{ height: `${h}px` }}>${tds}</tr>`;
  });

  const { margins, scale, pageWpx } = layout;
  const printableW = pageWpx - margins.l - margins.r;
  const scaledW = model.tableW * scale;
  const offsetX = sheet.print?.hCenter ? Math.max(0, (printableW - scaledW) / 2) : 0;
  return html`<div class="paper-frame">
    <div class="paper-page" role="img" aria-label=${`${sheet.name} ${pageIndex + 1}/${pageCount}쪽`}>
      <div class="paper-box" style=${{
        left: `${margins.l + offsetX}px`, top: `${margins.t}px`, width: `${scaledW}px`, height: `${tableH * scale}px`,
      }}>
        <div class="paper-sheet" style=${{ width: `${model.tableW}px`, transform: scale === 1 ? undefined : `scale(${scale})` }}>
          <table class="paper-table" style=${{ width: `${model.tableW}px` }}>
            <colgroup>${cols.map(({ c, w }) => html`<col key=${c} style=${{ width: `${w}px` }} />`)}</colgroup>
            <tbody>${body}</tbody>
          </table>
          ${pageImages(model, rows, pageIndex, urls)}
        </div>
      </div>
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------------------------------------------
// public
// ---------------------------------------------------------------------------------------------------------------

const sheetsOf = (workbook) => (isRecord(workbook) && Array.isArray(workbook.sheets) ? workbook.sheets.filter(isRecord) : []);

/**
 * Pages per sheet as the paper view (and the print) shows them.
 * @param {object} workbook WorkbookSpec
 * @returns {Object<string, number>} sheet name -> number of pages (0 for an empty sheet); {} for anything else
 */
export function paperPageCount(workbook) {
  const out = {};
  for (const sheet of sheetsOf(workbook)) {
    let pages = 0;
    try {
      pages = paginate(sheet).pages.length;
    } catch {
      pages = 0;
    }
    out[String(sheet.name)] = pages;
  }
  return out;
}

/** An object URL for every picture of the workbook (keyed by the picture record). */
function pictureUrls(workbook) {
  const urls = new Map();
  for (const sheet of sheetsOf(workbook)) {
    for (const image of Array.isArray(sheet.images) ? sheet.images : []) {
      if (!isRecord(image) || !(image.bytes instanceof Uint8Array) || urls.has(image)) continue;
      try {
        urls.set(image, URL.createObjectURL(new Blob([image.bytes], { type: String(image.mime || 'image/png') })));
      } catch {
        // a picture that cannot be shown is left out
      }
    }
  }
  return urls;
}

/**
 * The pages of every sheet of a workbook, one under the other.
 * @param {{ workbook: object, zoom?: 'fit'|number }} props  zoom: 'fit' = as wide as the container allows
 *   (never above 100 %), a number = that factor
 */
export function PaperSheets({ workbook, zoom = 'fit' }) {
  const rootRef = useRef(null);
  const [fit, setFit] = useState(1);
  const models = useMemo(() => sheetsOf(workbook).map((sheet) => {
    try {
      return sheetModel(sheet);
    } catch {
      return null;
    }
  }).filter(Boolean), [workbook]);
  const urls = useMemo(() => pictureUrls(workbook), [workbook]);
  useEffect(() => () => {
    for (const url of urls.values()) URL.revokeObjectURL(url);
  }, [urls]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || zoom !== 'fit') return undefined;
    const measure = () => {
      const width = root.clientWidth - 2 * PAGE_GAP;
      const next = width > 0 ? Math.min(1, width / PAGE_W_PX) : 1;
      setFit((old) => (Math.abs(old - next) < 0.001 ? old : next));
    };
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [zoom]);

  const pages = useMemo(() => models.flatMap((model) => model.layout.pages.map((_, pageIndex) => html`<${PaperPage}
    key=${`${model.sheet.name}:${pageIndex}`}
    model=${model}
    pageIndex=${pageIndex}
    pageCount=${model.layout.pages.length}
    urls=${urls}
  />`)), [models, urls]);

  const factor = zoom === 'fit' ? fit : typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return html`<div class="paper-root" ref=${rootRef} style=${{ '--paper-zoom': String(factor) }}>
    ${pages.length > 0 ? pages : html`<p class="paper-empty">미리 볼 내용이 없습니다.</p>`}
  </div>`;
}
