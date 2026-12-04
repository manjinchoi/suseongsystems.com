// The documents made from the open quote: the customer workbook (견적갑 + 내역서) as an .xlsx file and as the
// browser's print of the paper view (PDF), and the in-house cost workbook. Screen, Excel and PDF come from one
// WorkbookSpec (sheet/build-quote.js), and nothing is handed out before verifyWorkbook() has found every cached
// amount equal to what its formula computes.
//
// The logo is the one the home page shows (same origin), fetched once. Only the official documents of a final quote,
// made by the approver with the work folder connected (ui/roles.js isOfficialOutput), go out without the draft mark;
// everything else is a draft. The seal is the picture kept in this browser (store/seal.js) and goes into an official
// document only, while state.includeSeal is on: on by itself when such a quote is opened on a PC that keeps a seal.
// Like the other actions, these catch their own failures and tell the user with a toast; none of them throws
// (buildCustomerWorkbook excepted, see there).
import { store, setDocChecker } from './state.js';
import { recheck, setTab, toast } from './actions.js';
import { COMPANY_PUBLIC, LOGO_SIZE, LOGO_URL } from '../config.js';
import { buildQuoteWorkbook } from '../sheet/build-quote.js';
import { buildInternalWorkbook } from '../sheet/build-internal.js';
import { verifyWorkbook } from '../sheet/formula-eval.js';
import { paginate } from '../sheet/paginate.js';
import { writeXlsx, XLSX_MIME } from '../xlsx/write.js';
import { outputBaseName } from '../core/names.js';
import { revisionLines } from '../core/revision.js';
import { StoreError } from '../store/folder.js';
import { saveBytes } from '../store/files.js';
import { loadSeal } from '../store/seal.js';
import { isOfficialOutput } from './roles.js';

const MSG = Object.freeze({
  nothingOpen: '열려 있는 견적이 없습니다.',
  mismatch: '엑셀 수식과 화면 금액이 달라 만들지 않았습니다. 점검 탭을 확인하세요.',
  internalMismatch: '내부용 원가계산서의 수식과 금액이 달라 만들지 않았습니다.',
  quoteSaved: '엑셀 파일을 만들었습니다.',
  internalSaved: '내부용 원가계산서를 만들었습니다.',
  downloaded: '내려받은 폴더를 확인하세요.',
  noLogo: '회사 로고를 불러오지 못해 로고 없이 만듭니다.',
  noSeal: '직인을 불러오지 못해 직인 없이 만듭니다.',
  buildFailed: '문서를 만들지 못했습니다. 다시 시도하세요.',
  printFailed: '인쇄 창을 열지 못했습니다. 다시 시도하세요.',
});

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PRINTING_CLASS = 'printing';
// When the browser never says that printing is over (no afterprint event), the page is put back after this long.
// The class only changes the print layout, so leaving it on a while longer does not change the screen.
const PRINT_RESTORE_MS = 60_000;
// How long a print waits at most for the paper view to show the verified pages.
const SHOW_WAIT_MS = 3000;

let logoTask = null; // Promise<Picture|null>: the logo is fetched once
let sealTask = { rev: null, promise: null }; // reading the seal picture of state.seal.rev
let endPrint = null; // puts the page back after printing; null while not printing

// ---------------------------------------------------------------------------------------------------------------
// pictures
// ---------------------------------------------------------------------------------------------------------------

const isPng = (bytes) => bytes.length > PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b);

async function fetchLogo() {
  try {
    const response = await fetch(LOGO_URL);
    if (!response.ok) throw new Error(`the logo answered HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!isPng(bytes)) throw new Error('the logo is not a PNG picture');
    return { bytes, mime: 'image/png', w: LOGO_SIZE.w, h: LOGO_SIZE.h };
  } catch {
    toast('warn', MSG.noLogo);
    return null;
  }
}

/** The company logo as a Picture, fetched the first time (null when it cannot be had; the user was told once). */
function companyLogo() {
  if (!logoTask) logoTask = fetchLogo();
  return logoTask;
}

async function readSeal() {
  try {
    const seal = await loadSeal();
    if (seal) return { bytes: seal.bytes, mime: seal.mime, w: seal.w, h: seal.h };
  } catch {
    // told below
  }
  toast('warn', MSG.noSeal);
  return null;
}

/**
 * The seal kept in this browser as a Picture (null when it cannot be read; the user is told once per picture). It
 * is read again only when another picture was kept (state.seal.rev).
 */
function sealPicture() {
  const info = store.get().seal;
  if (!info) return Promise.resolve(null);
  if (sealTask.rev !== info.rev) sealTask = { rev: info.rev, promise: readSeal() };
  return sealTask.promise;
}

// ---------------------------------------------------------------------------------------------------------------
// the customer workbook
// ---------------------------------------------------------------------------------------------------------------

/**
 * What buildQuoteWorkbook needs besides the quote: company block, draft mark (every document but an official one),
 * revision lines, pictures.
 */
function buildOptions(quote, settings, official, pictures = {}) {
  return {
    company: settings?.company ?? COMPANY_PUBLIC,
    logo: pictures.logo ?? null,
    seal: pictures.seal ?? null,
    draft: official !== true,
    now: new Date().toISOString(),
    revisionLines: revisionLines(quote),
  };
}

/**
 * The customer workbook of the quote open now, with the quote it was made from (taken before any picture is
 * awaited, so that name and content belong to the same version).
 */
async function customerWorkbookOf({ includeSeal = false, withImages = true } = {}) {
  const state = store.get();
  const { open, settings } = state;
  if (!open) return null;
  const { quote, totals } = open;
  const official = isOfficialOutput(state, quote);
  const useSeal = includeSeal === true && official;
  const logo = withImages ? await companyLogo() : null;
  const seal = withImages && useSeal ? await sealPicture() : null;
  const workbook = buildQuoteWorkbook(quote, totals, buildOptions(quote, settings, official, { logo, seal }));
  return { workbook, quote, official };
}

/**
 * The customer workbook (sheets 견적갑 and 내역서) of the open quote, as the paper view shows it and as the Excel
 * file and the print are made. Company facts come from the settings (the public ones in files mode), every document
 * but an official one carries the draft mark, the cover lists the revisions of the quote.
 * @param {{includeSeal?: boolean, withImages?: boolean}} [options]  includeSeal: draw the seal of this PC (official
 *   documents only, and only when this PC keeps one); withImages false: no logo and no seal (for measuring)
 * @returns {Promise<object|null>} WorkbookSpec; null when no quote is open.
 *   Rejects when the builder fails (the caller tells the user).
 */
export async function buildCustomerWorkbook(options = {}) {
  const made = await customerWorkbookOf(options);
  return made ? made.workbook : null;
}

/** The cells whose cached value differs from what their formula computes; null when the check itself failed. */
function mismatchesOf(workbook) {
  try {
    return verifyWorkbook(workbook);
  } catch {
    return null;
  }
}

/**
 * The customer workbook, verified, with the base name of its files; null (after telling the user) when it cannot
 * be handed out: nothing open, the builder failed, or a cached amount is not what its formula computes.
 */
async function verifiedCustomerWorkbook({ includeSeal }) {
  let made;
  try {
    made = await customerWorkbookOf({ includeSeal });
  } catch {
    toast('error', MSG.buildFailed);
    return null;
  }
  if (!made) {
    toast('warn', MSG.nothingOpen);
    return null;
  }
  const mismatches = mismatchesOf(made.workbook);
  if (mismatches === null) {
    toast('error', MSG.buildFailed);
    return null;
  }
  if (mismatches.length > 0) {
    toast('error', MSG.mismatch);
    recheck();
    setTab('checks');
    return null;
  }
  return { workbook: made.workbook, baseName: outputBaseName(made.quote, { draft: !made.official }) };
}

/** Writes a workbook and hands it to the user; true when it was saved or downloaded. */
async function handOut(workbook, fileName, savedText) {
  try {
    const bytes = writeXlsx(workbook);
    const result = await saveBytes(fileName, bytes, XLSX_MIME);
    if (result === 'cancelled') return false;
    toast('ok', result === 'downloaded' ? `${savedText} ${MSG.downloaded}` : savedText);
    return true;
  } catch (err) {
    toast('error', err instanceof StoreError ? err.message : MSG.buildFailed);
    return false;
  }
}

/**
 * "엑셀 받기": the customer workbook of the open quote as '<outputBaseName>.xlsx' (save dialog or download; call it
 * from a click). When a cached amount differs from what its formula computes no file is made: the user is told and
 * taken to the checks tab, where the check match.sheets says so.
 * @param {{includeSeal?: boolean}} [options]  includeSeal: with the seal of this PC (state.includeSeal)
 * @returns {Promise<boolean>} true when the file was saved or downloaded
 */
export async function exportQuoteXlsx({ includeSeal = false } = {}) {
  const ready = await verifiedCustomerWorkbook({ includeSeal });
  if (!ready) return false;
  return handOut(ready.workbook, `${ready.baseName}.xlsx`, MSG.quoteSaved);
}

/**
 * "내부용 원가계산서 받기": the in-house cost workbook of the open quote as '[내부] 원가계산서_….xlsx' (call it from a
 * click). It is verified like the customer workbook.
 * @returns {Promise<boolean>} true when the file was saved or downloaded
 */
export async function exportInternalXlsx() {
  const { open, settings } = store.get();
  if (!open) {
    toast('warn', MSG.nothingOpen);
    return false;
  }
  let workbook;
  try {
    workbook = buildInternalWorkbook(open.quote, open.totals, open.checks, settings, { now: new Date() });
  } catch {
    toast('error', MSG.buildFailed);
    return false;
  }
  const mismatches = mismatchesOf(workbook);
  if (mismatches === null || mismatches.length > 0) {
    toast('error', mismatches === null ? MSG.buildFailed : MSG.internalMismatch);
    return false;
  }
  return handOut(workbook, `${outputBaseName(open.quote, { internal: true })}.xlsx`, MSG.internalSaved);
}

// ---------------------------------------------------------------------------------------------------------------
// printing
// ---------------------------------------------------------------------------------------------------------------

/**
 * Prepares the page for printing the paper view: the document title becomes `title` (the browser offers it as the
 * name of the PDF) and <html> gets the class "printing", with which paper.css prints the paper view alone. Both are
 * put back when the browser says printing is over (afterprint), or after a minute at the latest. Does nothing while
 * the page is prepared already.
 * @param {string} title  e.g. outputBaseName(quote)
 * @returns {void}
 */
export function enterPrintMode(title) {
  if (endPrint || typeof document === 'undefined') return;
  const root = document.documentElement;
  const before = document.title;
  document.title = String(title);
  root.classList.add(PRINTING_CLASS);
  let timer = null;
  const end = () => {
    if (endPrint !== end) return;
    endPrint = null;
    clearTimeout(timer);
    window.removeEventListener('afterprint', end);
    document.title = before;
    root.classList.remove(PRINTING_CLASS);
  };
  endPrint = end;
  window.addEventListener('afterprint', end);
  timer = setTimeout(end, PRINT_RESTORE_MS);
}

function waitAtMost(promise, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    Promise.resolve(promise).then(() => {
      clearTimeout(timer);
      resolve();
    }, () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * "PDF 저장(인쇄)": verifies the customer workbook of the open quote like exportQuoteXlsx, lets the paper view show
 * exactly these pages, and opens the browser's print dialog with the document title set to the base name of the
 * files (the dialog's "PDF로 저장" then proposes '<outputBaseName>.pdf').
 * @param {{includeSeal?: boolean, show?: (workbook: object) => Promise<void>}} [options]  includeSeal as for
 *   exportQuoteXlsx; show: puts the workbook into the paper view and resolves once its pages are drawn
 * @returns {Promise<boolean>} true when the print dialog was opened
 */
export async function printQuote({ includeSeal = false, show } = {}) {
  const ready = await verifiedCustomerWorkbook({ includeSeal });
  if (!ready) return false;
  if (typeof show === 'function') await waitAtMost(show(ready.workbook), SHOW_WAIT_MS);
  if (endPrint) endPrint();
  enterPrintMode(ready.baseName);
  try {
    window.print();
    return true;
  } catch {
    if (endPrint) endPrint();
    toast('error', MSG.printFailed);
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// the seal choice
// ---------------------------------------------------------------------------------------------------------------

/**
 * Switches the seal of the customer documents on or off ("직인 넣기") and works out the checks again.
 * @param {boolean} on
 * @returns {void}
 */
export function setIncludeSeal(on) {
  const s = store.get();
  const next = on === true && Boolean(s.seal) && isOfficialOutput(s, s.open?.quote ?? null);
  if (s.includeSeal !== next) store.set({ includeSeal: next });
  recheck();
}

let followed = { key: undefined, hasSeal: undefined, official: undefined };

/**
 * Chooses the seal for every newly opened quote (and when it is finalized, revised, the seal comes or goes, or the
 * approver changes): on for an official document (ui/roles.js) on a PC that keeps a seal, off otherwise. In between
 * the user decides with the check box.
 */
function followOpenQuote(state) {
  const quote = state.open?.quote ?? null;
  const key = quote ? `${quote.id}\u0000${quote.meta?.status}\u0000${quote.meta?.rev}` : null;
  const hasSeal = Boolean(state.seal);
  const official = isOfficialOutput(state, quote);
  if (key === followed.key && hasSeal === followed.hasSeal && official === followed.official) return;
  followed = { key, hasSeal, official };
  const wanted = hasSeal && official;
  if (state.includeSeal === wanted) return;
  // after the current change has reached every subscriber
  queueMicrotask(() => {
    if (followed.key !== key || store.get().includeSeal === wanted) return;
    store.set({ includeSeal: wanted });
    recheck();
  });
}

// ---------------------------------------------------------------------------------------------------------------
// measuring the documents for the checks
// ---------------------------------------------------------------------------------------------------------------

/**
 * Measures the customer documents of a quote for the checks: how many formula cells disagree with their cached value
 * (check match.sheets), how much the cover is scaled down to fit one page (output.coverScale), and the pages of both
 * sheets. Built without pictures; never throws.
 * @param {object} quote
 * @param {object} totals  computeTotals(quote)
 * @returns {{specMismatches: number|null, coverScale: number|null, pages: {cover: number, detail: number}|null}}
 */
export function measureDocuments(quote, totals) {
  try {
    const state = store.get();
    const options = buildOptions(quote, state.settings, isOfficialOutput(state, quote));
    const workbook = buildQuoteWorkbook(quote, totals, options);
    const specMismatches = verifyWorkbook(workbook).length;
    const [cover, detail] = workbook.sheets.map((sheet) => paginate(sheet));
    return { specMismatches, coverScale: cover.scale, pages: { cover: cover.pages.length, detail: detail.pages.length } };
  } catch {
    return { specMismatches: null, coverScale: null, pages: null };
  }
}

setDocChecker(measureDocuments);
store.subscribe(followOpenQuote);
followOpenQuote(store.get());
