// What the screens do. Every change of the app state that needs more than one store.set() goes through here.
// Every action catches its own failures and tells the user with a Korean toast; none of them throws.
// (StoreError and XlsxError carry Korean messages that can be shown as they are.)
import { store, getDocChecker } from './state.js';
import { COMPANY_PUBLIC } from '../config.js';
import {
  defaultSettings, normaliseSettings, settingsProblems,
  canEdit, copyQuoteAsNew, newId, newQuote, normaliseQuote, quoteSummary, sourceLabelOf,
} from '../core/model.js';
import {
  StoreError, folderSupported, pickFolder, rememberFolder, restoreFolder, requestAccess, folderName,
  readSettings, writeSettings,
  listQuoteFiles, readQuoteFile, writeQuoteFile, uniqueQuoteName,
} from '../store/folder.js';
import { getUserName, setUserName as keepUserName } from '../store/session.js';
import { saveSeal, loadSeal, clearSeal } from '../store/seal.js';
import { openFiles, saveBytes } from '../store/files.js';
import { saveDraft, loadDraft, clearDraft } from '../store/draft.js';
import { readXlsx, XlsxError } from '../xlsx/read.js';
import { applyEdit } from '../core/edit.js';
import { computeTotals } from '../core/calc.js';
import { runChecks } from '../core/checks.js';
import { LABELS } from '../core/labels.js';
import { workFileName } from '../core/names.js';
import { tableToTsv } from '../core/paste.js';
import { commitPendingInput } from './widgets.js';

const NARROW_QUERY = '(max-width: 720px)';
const MAX_TOASTS = 5;
const MAX_SEAL_SOURCE_BYTES = 5 * 1024 * 1024; // an old quotation workbook to take the seal from
const PICTURE_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp'];
const PICTURE_ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.bmp,image/png,image/jpeg,image/gif,image/webp,image/bmp';
const MIME_BY_EXTENSION = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
};

const MSG_FAILED = '작업을 마치지 못했습니다. 다시 시도하세요.';
const MSG_NOT_REMEMBERED = '이 브라우저에 작업 폴더를 기억해 두지 못했습니다. 다음에 다시 연결해야 합니다.';
const MSG_NOT_ALLOWED = '폴더 접근을 허용하지 않았습니다. 다시 연결하거나 다른 폴더를 고르세요.';
const MSG_NO_FOLDER = '작업 폴더가 연결되어 있지 않습니다.';
const MSG_SETTINGS_SAVED = '설정을 저장했습니다.';
const MSG_SETTINGS_CHANGED = '다른 사람이 설정을 바꿨습니다. 다시 열어 확인하세요.';
const MSG_NOT_SAVED = '설정을 저장하지 않았습니다.';
const MSG_STILL_BROKEN = '설정 파일을 다시 읽었지만 여전히 읽지 못했습니다.';
const MSG_SEAL_SAVED = '직인을 이 PC에 등록했습니다.';
const MSG_SEAL_REMOVED = '직인을 지웠습니다.';
const MSG_NO_PICTURES = '이 파일에서 직인으로 쓸 그림을 찾지 못했습니다.';
const MSG_RESAVE_AS_XLSX = '엑셀에서 .xlsx로 다시 저장한 뒤 가져오세요.';

let toastSeq = 0;
let dialogSeq = 0;
let sealSeq = 0; // tells a new seal from an old one of the same size
let narrowQuery = null;

/** Tells the user what went wrong. Messages of the store and of the workbook reader are Korean already. */
function report(err) {
  toast('error', err instanceof StoreError || err instanceof XlsxError ? err.message : MSG_FAILED);
}

/** Follows the width of the window: state.narrow is true at 720 px and below. */
function watchNarrow() {
  if (narrowQuery || typeof globalThis.matchMedia !== 'function') return;
  narrowQuery = globalThis.matchMedia(NARROW_QUERY);
  narrowQuery.addEventListener('change', (event) => store.set({ narrow: event.matches }));
  store.set({ narrow: narrowQuery.matches });
}

/** What the state says while the first setup is needed and no settings file can be used. */
function setupWithoutSettings(settingsError = null) {
  return {
    phase: 'setup',
    settings: null,
    settingsProblems: settingsProblems(defaultSettings(COMPANY_PUBLIC)),
    settingsError,
  };
}

/**
 * Reads 설정.json of the folder and moves on: to the work screens when the settings are complete, to the first
 * setup otherwise. A file that exists but cannot be read is never overwritten from here: the setup screen shows its
 * error and offers to read it again or to start a new setup.
 */
async function loadSettingsInto(dir) {
  const read = await readSettings(dir);
  if (!read.found) {
    store.set(setupWithoutSettings());
    return;
  }
  const result = read.error ? { ok: false, error: read.error } : normaliseSettings(read.data);
  if (!result.ok) {
    store.set(setupWithoutSettings(result.error));
    return;
  }
  const problems = settingsProblems(result.settings);
  store.set({
    phase: problems.length > 0 ? 'setup' : 'main',
    settings: result.settings,
    settingsProblems: problems,
    settingsError: null,
  });
}

/** State of a newly chosen work folder: nothing of another folder stays behind. */
function folderPatch(dir) {
  return {
    mode: 'folder', dir, dirName: folderName(dir), permission: 'granted',
    list: [], open: null, catalog: null, index: null, query: '', focus: null,
  };
}

/**
 * Starts the app: reads the user name and the seal of this computer, follows the window width, and reconnects to
 * the work folder this browser remembers. Folder allowed and a name known: the work screens (or the first setup);
 * otherwise the start screen, with the button that asks for the folder again when one is remembered.
 * @returns {Promise<void>}
 */
export async function boot() {
  try {
    watchNarrow();
    const userName = getUserName();
    store.set({ userName });
    refreshSeal();
    const remembered = folderSupported() ? await restoreFolder() : null;
    if (remembered) {
      store.set({ mode: 'folder', dir: remembered.dir, dirName: remembered.name, permission: remembered.permission });
    }
    if (remembered && remembered.permission === 'granted' && userName !== '') {
      await loadSettingsInto(remembered.dir);
    } else {
      store.set({ phase: 'start' });
    }
  } catch (err) {
    report(err);
    store.set({ phase: 'start' });
  } finally {
    store.set({ booting: false });
  }
}

/**
 * Lets the user pick the work folder (call it from a click), remembers it in this browser and reads its settings.
 * A closed picker is not an error.
 * @returns {Promise<void>}
 */
export async function connectFolder() {
  try {
    const dir = await pickFolder();
    if (!dir) return;
    try {
      await rememberFolder(dir);
    } catch {
      toast('warn', MSG_NOT_REMEMBERED);
    }
    store.set(folderPatch(dir));
    await loadSettingsInto(dir);
  } catch (err) {
    report(err);
  }
}

/**
 * Asks the browser again for the remembered work folder (call it from a click) and reads its settings.
 * Without a remembered folder it lets the user pick one.
 * @returns {Promise<void>}
 */
export async function allowFolder() {
  const { dir } = store.get();
  if (!dir) {
    await connectFolder();
    return;
  }
  try {
    const granted = await requestAccess(dir);
    if (!granted) {
      toast('warn', MSG_NOT_ALLOWED);
      return;
    }
    store.set(folderPatch(dir));
    await loadSettingsInto(dir);
  } catch (err) {
    report(err);
  }
}

/**
 * Works without a work folder: single quote files are opened and saved by hand (phones, other browsers).
 * There are no settings in this mode; a quote brings its own rates.
 * @returns {void}
 */
export function useFilesMode() {
  store.set({
    mode: 'files', phase: 'main', settings: null, settingsProblems: [], settingsError: null,
    list: [], open: null, catalog: null, index: null, query: '', focus: null,
  });
}

/**
 * Reads 설정.json of the connected folder again (the "다시 읽기" of a settings file that could not be read).
 * @returns {Promise<void>}
 */
export async function reloadSettings() {
  const { dir } = store.get();
  if (!dir) {
    toast('error', MSG_NO_FOLDER);
    return;
  }
  try {
    await loadSettingsInto(dir);
    if (store.get().settingsError) toast('warn', MSG_STILL_BROKEN);
  } catch (err) {
    report(err);
  }
}

/**
 * Starts the first setup from scratch although 설정.json exists but cannot be read. The file is replaced only when
 * the setup is finished. Ask the user before calling this.
 * @returns {void}
 */
export function startNewSetup() {
  store.set(setupWithoutSettings());
}

/**
 * Remembers the user's name on this computer.
 * @param {string} name
 * @returns {string} the name as it is kept (trimmed)
 */
export function setUserName(name) {
  const kept = keepUserName(name);
  store.set({ userName: kept });
  return kept;
}

/** Settings as they are in the folder now: { missing } | { error } | { settings }. */
async function settingsOnDisk(dir) {
  const read = await readSettings(dir);
  if (!read.found) return { missing: true };
  if (read.error) return { error: read.error };
  const result = normaliseSettings(read.data);
  return result.ok ? { settings: result.settings } : { error: result.error };
}

/**
 * Writes 설정.json and takes the settings into the app (the first setup then goes on to the work screens).
 * Incomplete settings are refused with the first missing item. With `base` (the settings a form was opened with)
 * the file is read again first: when somebody changed it since, nothing is written, the fresh settings are taken
 * into the app and the user is told to look again. A file that cannot be read is never written over.
 * @param {object} settings
 * @param {{base?: object}} [options]
 * @returns {Promise<'saved'|'conflict'|'failed'>}
 */
export async function saveSettings(settings, { base } = {}) {
  const { dir } = store.get();
  if (!dir) {
    toast('error', MSG_NO_FOLDER);
    return 'failed';
  }
  try {
    const result = normaliseSettings(settings);
    if (!result.ok) {
      toast('error', result.error);
      return 'failed';
    }
    const problems = settingsProblems(result.settings);
    if (problems.length > 0) {
      toast('error', problems[0].message);
      return 'failed';
    }
    if (base !== undefined) {
      const now = await settingsOnDisk(dir);
      if (now.error) {
        toast('error', `${now.error} ${MSG_NOT_SAVED}`);
        return 'failed';
      }
      if (now.settings && JSON.stringify(now.settings) !== JSON.stringify(base)) {
        const freshProblems = settingsProblems(now.settings);
        store.set({
          settings: now.settings,
          settingsProblems: freshProblems,
          phase: freshProblems.length > 0 ? 'setup' : store.get().phase,
        });
        toast('warn', MSG_SETTINGS_CHANGED);
        return 'conflict';
      }
    }
    await writeSettings(dir, result.settings);
    store.set({ settings: result.settings, settingsProblems: [], settingsError: null, phase: 'main' });
    toast('ok', MSG_SETTINGS_SAVED);
    return 'saved';
  } catch (err) {
    report(err);
    return 'failed';
  }
}

/**
 * Opens a registered dialog (see registerDialog in ui/state.js), in place of the one that is open. Each opening
 * gets its own `id`, so a dialog opened again starts afresh.
 * @param {string} name
 * @param {object} [props]  handed to the dialog component
 * @returns {void}
 */
export function showDialog(name, props = {}) {
  dialogSeq += 1;
  store.set({ dialog: { id: dialogSeq, name, props } });
}

/**
 * Closes the open dialog.
 * @returns {void}
 */
export function closeDialog() {
  store.set({ dialog: null });
}

/**
 * Shows a short message at the bottom of the window. The kit's Toasts widget times it ('ok' 4 s, 'warn' 7 s,
 * 'error' stays until closed). At most the newest five stay on screen.
 * @param {'ok'|'warn'|'error'} kind
 * @param {string} text  Korean
 * @param {{action?: {label: string, onClick: () => void}, duration?: number}} [extra]  a button such as 되돌리기,
 *   or another time on screen in ms (0 = stays)
 * @returns {string} the id of the toast
 */
export function toast(kind, text, extra = {}) {
  toastSeq += 1;
  const id = `toast-${toastSeq}`;
  const item = { id, kind, text };
  if (extra && extra.action) item.action = extra.action;
  if (extra && typeof extra.duration === 'number') item.duration = extra.duration;
  store.set((s) => ({ toasts: [...s.toasts, item].slice(-MAX_TOASTS) }));
  return id;
}

/**
 * Removes a toast. An id that is already gone is ignored.
 * @param {string} id
 * @returns {void}
 */
export function dismissToast(id) {
  store.set((s) => (s.toasts.some((item) => item.id === id) ? { toasts: s.toasts.filter((item) => item.id !== id) } : null));
}

function sealState({ w, h }) {
  sealSeq += 1;
  return { w, h, rev: sealSeq };
}

/**
 * Reads which seal picture this computer keeps (state.seal = its size, or null).
 * @returns {Promise<void>}
 */
export async function refreshSeal() {
  try {
    const seal = await loadSeal();
    store.set({ seal: seal ? sealState(seal) : null });
  } catch {
    store.set({ seal: null });
  }
}

/**
 * Keeps a picture as the seal of this computer.
 * @param {{bytes: Uint8Array, mime?: string}} picture
 * @returns {Promise<boolean>} true when it was kept
 */
export async function registerSeal(picture) {
  try {
    const size = await saveSeal(picture);
    store.set({ seal: sealState(size) });
    toast('ok', MSG_SEAL_SAVED);
    return true;
  } catch (err) {
    report(err);
    return false;
  }
}

function mimeOfName(name) {
  const match = /\.([A-Za-z0-9]+)$/.exec(String(name || ''));
  return match ? MIME_BY_EXTENSION[match[1].toLowerCase()] || '' : '';
}

/**
 * Lets the user choose a picture file and keeps it as the seal of this computer (call it from a click).
 * @returns {Promise<boolean>} true when a seal was kept
 */
export async function chooseSealPicture() {
  try {
    const [file] = await openFiles({ accept: PICTURE_ACCEPT });
    if (!file) return false;
    return await registerSeal({ bytes: file.bytes, mime: mimeOfName(file.name) });
  } catch (err) {
    report(err);
    return false;
  }
}

/**
 * Lets the user choose an old quotation workbook (.xlsx) and returns the pictures in it, so that one of them can be
 * kept as the seal (call it from a click).
 * @returns {Promise<{fileName: string, images: {name: string, mime: string, bytes: Uint8Array, sheet: string}[]}|null>}
 *   null when nothing was chosen or nothing usable was found (the user has been told why)
 */
export async function picturesFromWorkbook() {
  try {
    const [file] = await openFiles({ accept: '.xlsx' });
    if (!file) return null;
    let book;
    try {
      book = readXlsx(file.bytes, { maxBytes: MAX_SEAL_SOURCE_BYTES });
    } catch (err) {
      if (!(err instanceof XlsxError)) throw err;
      const oldFormat = err.code === 'no-workbook' && /\.(xlsb|xls)$/i.test(file.name);
      toast('error', oldFormat ? `${err.message} ${MSG_RESAVE_AS_XLSX}` : err.message);
      return null;
    }
    const images = book.images
      .filter((image) => PICTURE_MIMES.includes(image.mime))
      .map((image) => ({ name: image.name, mime: image.mime, bytes: image.bytes, sheet: image.sheet }));
    if (images.length === 0) {
      toast('warn', MSG_NO_PICTURES);
      return null;
    }
    return { fileName: file.name, images };
  } catch (err) {
    report(err);
    return null;
  }
}

/**
 * Removes the seal from this computer.
 * @returns {Promise<void>}
 */
export async function removeSeal() {
  try {
    await clearSeal();
    store.set({ seal: null });
    toast('ok', MSG_SEAL_REMOVED);
  } catch (err) {
    report(err);
  }
}

// ----- quote actions (added by the editor unit) -----
//
// The open quote lives in state.open = { fileName, quote, totals, checks, stamp, dirty, undo, redo, base }:
//  - fileName  the work file (null until the first save of a new quote; the chosen file's name in files mode)
//  - stamp     what writeQuoteFile/readQuoteFile said about the file on disk (null: no file in the work folder)
//  - base      the quote object as it is on disk; `dirty` is true while the open quote is another object
//  - undo/redo earlier and undone versions of the quote (at most 100 each)

const UNDO_LIMIT = 100;
const DRAFT_DELAY_MS = 500;
const DOC_CHECK_DELAY_MS = 300;
const LIST_READ_BATCH = 8; // quote files read at the same time while the list is built
const TABS = Object.freeze(Object.keys(LABELS.tab));

const MSG_READ_ONLY = '확정된 견적은 고칠 수 없습니다. 개정을 시작하세요.';
const MSG_IMPORTED_READ_ONLY = '가져온 견적은 고칠 수 없습니다. 복사해서 새 견적으로 만드세요.';
const MSG_EDIT_REFUSED = '바꾸지 못했습니다. 입력한 값을 확인하세요.';
const MSG_QUOTE_SAVED = '저장했습니다.';
const MSG_FILE_SAVED = '파일로 저장했습니다.';
const MSG_FILE_DOWNLOADED = '파일을 내려받았습니다. 내려받은 폴더를 확인하세요.';
const MSG_NOT_QUOTE_JSON = '견적 작업 파일을 읽지 못했습니다.';
const MSG_TABLE_COPIED = '내역을 복사했습니다. 엑셀에 붙여 넣으세요.';
const MSG_COPY_REFUSED = '복사하지 못했습니다. 브라우저의 클립보드 허용을 확인하세요.';
const MSG_NEEDS_FOLDER = '작업 폴더를 연결해야 쓸 수 있습니다.';
const MSG_NEEDS_SETTINGS = '설정을 마쳐야 새 견적을 만들 수 있습니다.';
const MSG_NOTHING_OPEN = '열려 있는 견적이 없습니다.';
const MSG_ALREADY_SAVED = '바뀐 내용이 없습니다. 이미 저장되어 있습니다.';
const MSG_NO_DRAFTS = '이 브라우저에 작업을 임시 보관하지 못합니다. 자주 저장하세요.';

let draftTimer = null;
let docTimer = null;
let lastDoc = null; // { quoteId, specMismatches, coverScale } of the last document check
let saving = null; // the save on its way: a second Ctrl+S waits for it instead of writing again
let draftWarned = false;

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function readOnlyMessage(quote) {
  return quote?.meta?.status === 'imported' ? MSG_IMPORTED_READ_ONLY : MSG_READ_ONLY;
}

/**
 * What runChecks needs to know besides the quote. The document measurements (spec mismatches, cover scale) are
 * those of the last document check of the same quote: they are refreshed 300 ms after the last change.
 */
function checkContext(quote) {
  const s = store.get();
  const doc = lastDoc && lastDoc.quoteId === quote.id ? lastDoc : null;
  return {
    specMismatches: doc ? doc.specMismatches : null,
    coverScale: doc ? doc.coverScale : null,
    hasSeal: Boolean(s.seal),
    includeSeal: s.includeSeal === true,
  };
}

/** The figures and the checks of a quote under the app's current settings. */
function evaluate(quote) {
  const totals = computeTotals(quote);
  const checks = runChecks(quote, totals, store.get().settings, checkContext(quote));
  return { totals, checks };
}

function stopTimers() {
  clearTimeout(draftTimer);
  clearTimeout(docTimer);
  draftTimer = null;
  docTimer = null;
}

async function dropDraft(quoteId) {
  try {
    await clearDraft(quoteId);
  } catch {
    // nothing kept, nothing to drop
  }
}

/** Keeps the open quote as a draft in this browser, 500 ms after the last change (drops it when nothing is unsaved). */
function scheduleDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(async () => {
    draftTimer = null;
    const { open } = store.get();
    if (!open) return;
    if (!open.dirty) {
      await dropDraft(open.quote.id);
      return;
    }
    try {
      await saveDraft(open.quote, open.stamp ? open.stamp.savedAt : null);
    } catch {
      if (!draftWarned) toast('warn', MSG_NO_DRAFTS);
      draftWarned = true;
    }
  }, DRAFT_DELAY_MS);
}

/** Measures the customer documents of the open quote (when a checker is registered) and runs the checks again. */
function runDocCheck() {
  docTimer = null;
  const checker = getDocChecker();
  const { open, settings } = store.get();
  if (!checker || !open) return;
  let result;
  try {
    result = checker(open.quote, open.totals);
  } catch {
    return;
  }
  lastDoc = {
    quoteId: open.quote.id,
    specMismatches: result?.specMismatches ?? null,
    coverScale: Number.isFinite(result?.coverScale) ? result.coverScale : null,
  };
  try {
    const checks = runChecks(open.quote, open.totals, settings, checkContext(open.quote));
    store.set((s) => (s.open && s.open.quote === open.quote ? { open: { ...s.open, checks } } : null));
  } catch {
    // the checks shown stay as they are
  }
}

function scheduleDocCheck() {
  clearTimeout(docTimer);
  docTimer = getDocChecker() ? setTimeout(runDocCheck, DOC_CHECK_DELAY_MS) : null;
}

/** Shows a quote in the editor in place of the open one. */
function showQuote(quote, { fileName = null, stamp = null, dirty = false, tab = null } = {}) {
  stopTimers();
  if (!lastDoc || lastDoc.quoteId !== quote.id) lastDoc = null;
  const { totals, checks } = evaluate(quote);
  store.set({
    open: { fileName, quote, totals, checks, stamp, dirty, undo: [], redo: [], base: dirty ? null : quote },
    focus: null,
    ...(tab ? { tab } : {}),
  });
  scheduleDocCheck();
}

/** Makes `quote` the open quote with the given undo and redo lists (an edit, an undo or a redo). */
function changeQuote(quote, undoList, redoList) {
  const { totals, checks } = evaluate(quote);
  store.set((s) => (s.open
    ? { open: { ...s.open, quote, totals, checks, undo: undoList, redo: redoList, dirty: quote !== s.open.base } }
    : null));
  scheduleDraft();
  scheduleDocCheck();
}

/**
 * Runs `proceed` when nothing is unsaved; otherwise asks first (dialog 'unsaved': 저장 / 버리기 / 취소).
 * `proceed` is called synchronously when nothing has to be asked, so that it may still open a file chooser.
 */
function whenSaved(proceed) {
  const { open } = store.get();
  if (!open || !open.dirty) return proceed();
  showDialog('unsaved', {
    project: open.quote.header.project,
    onSave: async () => {
      closeDialog();
      if (store.get().mode === 'folder') await save();
      else await saveAsFile();
      const after = store.get().open;
      if (!after || !after.dirty) await proceed();
    },
    onDiscard: async () => {
      closeDialog();
      const current = store.get().open;
      if (current) {
        stopTimers();
        await dropDraft(current.quote.id);
      }
      await proceed();
    },
  });
  return undefined;
}

/** Order of the quote list: newest save first, then by file name; files that cannot be read at the end. */
function sortList(entries) {
  const key = (entry) => (entry.summary && typeof entry.summary.savedAt === 'string' ? entry.summary.savedAt : '');
  return [...entries].sort((a, b) => {
    if (Boolean(a.error) !== Boolean(b.error)) return a.error ? 1 : -1;
    const ka = key(a);
    const kb = key(b);
    if (ka !== kb) return ka > kb ? -1 : 1;
    return a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0;
  });
}

async function listEntry(dir, fileName) {
  try {
    const { data, stamp } = await readQuoteFile(dir, fileName);
    const result = normaliseQuote(data);
    if (!result.ok) return { fileName, summary: null, stamp, error: result.error };
    const totals = computeTotals(result.quote);
    return { fileName, summary: quoteSummary(result.quote, totals.totalWon), stamp, error: null };
  } catch (err) {
    return { fileName, summary: null, stamp: null, error: err instanceof StoreError ? err.message : MSG_FAILED };
  }
}

function putListEntry(fileName, quote, totals, stamp) {
  const entry = { fileName, summary: quoteSummary(quote, totals.totalWon), stamp, error: null };
  store.set((s) => ({ list: sortList([...s.list.filter((item) => item.fileName !== fileName), entry]) }));
}

/** After a save: the saved quote becomes the one on disk; edits made while the save was on its way stay unsaved. */
function afterSave(before, saved, fileName, stamp) {
  const { open, mode } = store.get();
  if (!open) return;
  const { totals, checks } = evaluate(saved);
  if (open.quote === before.quote) {
    clearTimeout(draftTimer);
    draftTimer = null;
    store.set({ open: { ...open, fileName, stamp, quote: saved, base: saved, totals, checks, dirty: false } });
    dropDraft(saved.id);
  } else {
    // Changed while the save was on its way: those changes stay unsaved, now under the id of the saved file.
    const quote = open.quote.id === saved.id ? open.quote : { ...open.quote, id: saved.id };
    store.set({ open: { ...open, fileName, stamp, base: saved, quote } });
  }
  if (mode === 'folder') putListEntry(fileName, saved, totals, stamp);
}

function stampedForSave(quote, userName) {
  return { ...quote, meta: { ...quote.meta, savedAt: new Date().toISOString(), savedBy: userName } };
}

/**
 * Reads the quote files of the work folder into state.list ([{ fileName, summary, stamp, error }], newest save
 * first). A file that cannot be read stays in the list with its Korean error. Files mode: the list is empty.
 * @returns {Promise<void>}
 */
export async function refreshList() {
  const { dir, mode } = store.get();
  if (mode !== 'folder' || !dir) {
    store.set({ list: [], listLoading: false });
    return;
  }
  store.set({ listLoading: true });
  try {
    const files = await listQuoteFiles(dir);
    const entries = [];
    for (let i = 0; i < files.length; i += LIST_READ_BATCH) {
      const batch = files.slice(i, i + LIST_READ_BATCH);
      entries.push(...await Promise.all(batch.map((file) => listEntry(dir, file.name))));
    }
    if (store.get().dir === dir) store.set({ list: sortList(entries) });
  } catch (err) {
    report(err);
  } finally {
    store.set({ listLoading: false });
  }
}

/**
 * Starts a new quote from the settings (rates, adjust rule, default texts), unsaved, on the 기본정보 tab.
 * Needs the work folder and complete settings.
 * @returns {Promise<void>}
 */
export async function newQuoteAction() {
  await whenSaved(() => {
    try {
      const s = store.get();
      if (s.mode !== 'folder' || !s.dir) {
        toast('warn', MSG_NEEDS_FOLDER);
        return;
      }
      if (!s.settings || settingsProblems(s.settings).length > 0) {
        toast('error', MSG_NEEDS_SETTINGS);
        return;
      }
      const quote = newQuote({ settings: s.settings, userName: s.userName, now: new Date() });
      showQuote(quote, { dirty: true, tab: 'header' });
    } catch (err) {
      report(err);
    }
  });
}

/**
 * Offers the draft kept in this browser for a quote that has just been opened (dialog 'recover'), when it holds
 * something the file does not. "이어서 작업" puts it in place of the file's content; when the file was saved again
 * after the draft was started, the next save reports that as a conflict instead of writing over it.
 */
async function offerDraft(quote) {
  let draft = null;
  try {
    draft = await loadDraft(quote.id);
  } catch {
    return;
  }
  if (!draft) return;
  const result = normaliseQuote(draft.quote);
  if (!result.ok || JSON.stringify(result.quote) === JSON.stringify(quote)) {
    await dropDraft(quote.id);
    return;
  }
  const { open } = store.get();
  if (!open || open.quote !== quote) return;
  const savedAt = quote.meta.savedAt ?? null;
  showDialog('recover', {
    at: typeof draft.at === 'string' ? draft.at : '',
    fileChanged: open.stamp !== null && draft.baseSavedAt !== savedAt,
    onResume: () => {
      closeDialog();
      const { totals, checks } = evaluate(result.quote);
      store.set((s) => {
        if (!s.open || s.open.quote !== quote) return null;
        const stamp = s.open.stamp && draft.baseSavedAt !== savedAt
          ? { ...s.open.stamp, savedAt: draft.baseSavedAt }
          : s.open.stamp;
        return {
          open: { ...s.open, quote: result.quote, totals, checks, stamp, dirty: true, undo: [quote], redo: [] },
        };
      });
      scheduleDocCheck();
    },
    onDiscard: () => {
      closeDialog();
      dropDraft(quote.id);
    },
  });
}

/**
 * Opens a quote file of the work folder (asks first when the open quote has unsaved changes). A file the program
 * cannot read is not opened; its Korean error is shown.
 * @param {string} fileName  name inside 견적작업
 * @returns {Promise<void>}
 */
export async function openQuote(fileName) {
  await whenSaved(async () => {
    try {
      const { dir } = store.get();
      if (!dir) {
        toast('error', MSG_NO_FOLDER);
        return;
      }
      const { data, stamp } = await readQuoteFile(dir, fileName);
      const result = normaliseQuote(data);
      if (!result.ok) {
        toast('error', result.error);
        return;
      }
      showQuote(result.quote, { fileName, stamp });
      await offerDraft(result.quote);
    } catch (err) {
      report(err);
    }
  });
}

/**
 * Files mode: lets the user choose a quote work file (.json) and opens it (call it from a click).
 * @returns {Promise<void>}
 */
export async function openQuoteFromFile() {
  await whenSaved(async () => {
    try {
      const [file] = await openFiles({ accept: '.json,application/json', multiple: false });
      if (!file) return;
      let data;
      try {
        data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(file.bytes));
      } catch {
        toast('error', MSG_NOT_QUOTE_JSON);
        return;
      }
      const result = normaliseQuote(data);
      if (!result.ok) {
        toast('error', result.error);
        return;
      }
      showQuote(result.quote, { fileName: file.name });
      await offerDraft(result.quote);
    } catch (err) {
      report(err);
    }
  });
}

/**
 * "복사해서 새 견적": a new unsaved quote with the content of a quote file (prices marked for re-checking, with the
 * original as their source). Without a work folder the open quote is copied.
 * @param {string} fileName  name inside 견적작업
 * @returns {Promise<void>}
 */
export async function copyQuote(fileName) {
  await whenSaved(async () => {
    try {
      const s = store.get();
      let source = null;
      if (s.mode === 'folder' && s.dir && typeof fileName === 'string' && fileName !== '') {
        const { data } = await readQuoteFile(s.dir, fileName);
        const result = normaliseQuote(data);
        if (!result.ok) {
          toast('error', result.error);
          return;
        }
        source = result.quote;
      } else if (s.open) {
        source = s.open.quote;
      }
      if (!source) return;
      const copy = copyQuoteAsNew(source, { userName: s.userName, now: new Date(), sourceLabel: sourceLabelOf(source) });
      showQuote(copy, { dirty: true, tab: 'header' });
    } catch (err) {
      report(err);
    }
  });
}

/**
 * Closes the open quote (asks first when it has unsaved changes).
 * @returns {Promise<void>}
 */
export async function closeQuote() {
  await whenSaved(() => {
    stopTimers();
    lastDoc = null;
    store.set({ open: null, focus: null });
  });
}

/**
 * One change to the open quote (synchronous): applyEdit, totals, checks; the previous quote goes on the undo list
 * (the last 100 are kept) and the redo list is emptied; the draft is kept 500 ms later. A final or imported quote
 * refuses the change with a toast. Nothing happens when the action changes nothing.
 * @param {object} action  see core/edit.js applyEdit
 * @returns {void}
 */
export function edit(action) {
  try {
    const { open } = store.get();
    if (!open) return;
    let next;
    try {
      next = applyEdit(open.quote, action);
    } catch (err) {
      toast('error', err instanceof Error && err.message === 'read-only' ? readOnlyMessage(open.quote) : MSG_EDIT_REFUSED);
      return;
    }
    if (next === open.quote) return;
    changeQuote(next, [...open.undo, open.quote].slice(-UNDO_LIMIT), []);
  } catch (err) {
    report(err);
  }
}

/**
 * Puts another version of the open quote in place (finalize, revision start, import): totals and checks are worked
 * out again, the undo and redo lists start afresh. With `dirty: false` the quote counts as the one on disk.
 * @param {object} quote  normalised quote
 * @param {{dirty?: boolean}} [options]
 * @returns {void}
 */
export function replaceOpenQuote(quote, { dirty = true } = {}) {
  try {
    const { open } = store.get();
    if (!open) return;
    const { totals, checks } = evaluate(quote);
    store.set((s) => (s.open
      ? { open: { ...s.open, quote, totals, checks, undo: [], redo: [], dirty, base: dirty ? s.open.base : quote } }
      : null));
    scheduleDraft();
    scheduleDocCheck();
  } catch (err) {
    report(err);
  }
}

/**
 * Takes back the last change of the open quote.
 * @returns {void}
 */
export function undo() {
  try {
    const { open } = store.get();
    if (!open || open.undo.length === 0) return;
    const previous = open.undo[open.undo.length - 1];
    changeQuote(previous, open.undo.slice(0, -1), [...open.redo, open.quote].slice(-UNDO_LIMIT));
  } catch (err) {
    report(err);
  }
}

/**
 * Makes the last undone change again.
 * @returns {void}
 */
export function redo() {
  try {
    const { open } = store.get();
    if (!open || open.redo.length === 0) return;
    const next = open.redo[open.redo.length - 1];
    changeQuote(next, [...open.undo, open.quote].slice(-UNDO_LIMIT), open.redo.slice(0, -1));
  } catch (err) {
    report(err);
  }
}

/**
 * Shows another tab of the editor (the text typed into the focused field is kept first).
 * @param {'header'|'items'|'cost'|'checks'|'output'} tab
 * @returns {void}
 */
export function setTab(tab) {
  if (!TABS.includes(tab)) return;
  commitPendingInput();
  store.set({ tab });
}

/**
 * Goes to the place a check points at: shows its tab and sets state.focus; the tab that owns the place focuses
 * the matching control and then clears state.focus.
 * @param {{tab: string, groupId?: string, rowId?: string, field?: string}} target
 * @returns {void}
 */
export function focusCell(target) {
  if (!isRecord(target)) return;
  commitPendingInput();
  const tab = TABS.includes(target.tab) ? target.tab : store.get().tab;
  store.set({ tab, focus: { ...target, tab } });
}

async function writeOpenQuote({ force, asNew }) {
  commitPendingInput();
  const s = store.get();
  const { open } = s;
  if (!open) return;
  if (s.mode !== 'folder' || !s.dir) {
    await saveAsFile();
    return;
  }
  if (!open.dirty && open.fileName && !force && !asNew) {
    // Writing the same content again would only change who saved it last, and tell the others it changed.
    toast('ok', MSG_ALREADY_SAVED);
    return;
  }
  // Saved under another name, a quote that has a file becomes a second quote with an id of its own, so that the
  // drafts kept in this browser never mix up the two files.
  const renamed = asNew && Boolean(open.fileName);
  const quote = stampedForSave(renamed ? { ...open.quote, id: newId() } : open.quote, s.userName);
  const fresh = asNew || !open.fileName;
  let name = fresh ? await uniqueQuoteName(s.dir, workFileName(quote)) : open.fileName;
  let result = await writeQuoteFile(s.dir, name, quote, { expect: fresh ? null : open.stamp, force });
  if (!result.ok && fresh && result.conflict.exists) {
    // Somebody took the free name a moment ago: take the next one.
    name = await uniqueQuoteName(s.dir, workFileName(quote));
    result = await writeQuoteFile(s.dir, name, quote, { expect: null });
  }
  if (!result.ok) {
    showDialog('conflict', { conflict: result.conflict, fileName: name });
    return;
  }
  afterSave(open, quote, name, result.stamp);
  if (renamed) {
    // The edits now live in the new file: the old file keeps no draft, and its list entry shows what is on disk.
    dropDraft(open.quote.id);
    const { dir } = s;
    listEntry(dir, open.fileName).then((entry) => {
      if (store.get().dir !== dir) return;
      store.set((st) => ({ list: sortList([...st.list.filter((item) => item.fileName !== entry.fileName), entry]) }));
    });
  }
  toast('ok', MSG_QUOTE_SAVED);
}

/**
 * Saves the open quote into the work folder (files mode: saveAsFile). Sets meta.savedAt and meta.savedBy. A quote
 * without unsaved changes is not written again (a toast says so). A new quote (or `asNew`) gets a free name from
 * workFileName; the name of a saved quote never changes, and a quote saved under another name gets a new id. When
 * somebody else saved or removed the file meanwhile, nothing is written and the dialog 'conflict' asks what to do
 * (다시 불러오기 / 다른 이름으로 저장 / 덮어쓰기). A failure keeps the draft and shows the store's message.
 * @param {{force?: boolean, asNew?: boolean}} [options]  force = write over the file on disk
 * @returns {Promise<void>}
 */
export function save({ force = false, asNew = false } = {}) {
  if (saving) return saving;
  saving = writeOpenQuote({ force, asNew })
    .catch((err) => report(err))
    .finally(() => {
      saving = null;
    });
  return saving;
}

/**
 * The conflict dialog's "다시 불러오기": opens the file as it is on disk now; the unsaved changes are dropped.
 * @returns {Promise<void>}
 */
export async function reloadOpenQuote() {
  try {
    const { open, dir } = store.get();
    if (!open || !open.fileName || !dir) return;
    const { data, stamp } = await readQuoteFile(dir, open.fileName);
    const result = normaliseQuote(data);
    if (!result.ok) {
      toast('error', result.error);
      return;
    }
    await dropDraft(open.quote.id);
    showQuote(result.quote, { fileName: open.fileName, stamp });
    const { totals } = store.get().open;
    putListEntry(open.fileName, result.quote, totals, stamp);
  } catch (err) {
    report(err);
  }
}

/**
 * Files mode: hands the open quote to the user as a work file (save dialog or download), named by workFileName.
 * @returns {Promise<void>}
 */
export async function saveAsFile() {
  try {
    commitPendingInput();
    const s = store.get();
    const { open } = s;
    if (!open) return;
    const quote = stampedForSave(open.quote, s.userName);
    const bytes = new TextEncoder().encode(`${JSON.stringify(quote, null, 1)}\n`);
    const how = await saveBytes(workFileName(quote), bytes, 'application/json');
    if (how === 'cancelled') return;
    afterSave(open, quote, open.fileName ?? workFileName(quote), open.stamp);
    toast('ok', how === 'saved' ? MSG_FILE_SAVED : MSG_FILE_DOWNLOADED);
  } catch (err) {
    report(err);
  }
}

async function setStatusAndSave(status) {
  commitPendingInput();
  edit({ type: 'setStatus', status });
  if (store.get().open?.quote.meta.status !== status) return;
  await save();
}

/**
 * "검토 요청": status review, then save.
 * @returns {Promise<void>}
 */
export async function requestReview() {
  await setStatusAndSave('review');
}

/**
 * "작성중으로": status draft, then save.
 * @returns {Promise<void>}
 */
export async function backToDraft() {
  await setStatusAndSave('draft');
}

/**
 * Works out the totals and checks of the open quote again from the current settings, seal and state.includeSeal,
 * without changing `dirty` or the undo list. Screens call it after changing something the checks depend on.
 * @returns {void}
 */
export function recheck() {
  try {
    const { open } = store.get();
    if (!open) return;
    const { totals, checks } = evaluate(open.quote);
    store.set((s) => (s.open && s.open.quote === open.quote ? { open: { ...s.open, totals, checks } } : null));
    scheduleDocCheck();
  } catch (err) {
    report(err);
  }
}

/**
 * Copies the items table of the open quote as tab-separated text, ready to paste into Excel.
 * @returns {Promise<void>}
 */
export async function copyTable() {
  const { open } = store.get();
  if (!open) {
    toast('warn', MSG_NOTHING_OPEN);
    return;
  }
  let text;
  try {
    text = tableToTsv(open.quote, open.totals);
  } catch (err) {
    report(err);
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('ok', MSG_TABLE_COPIED);
  } catch {
    toast('error', MSG_COPY_REFUSED);
  }
}

/**
 * Whether the open quote may be changed (draft or review).
 * @returns {boolean}
 */
export function openIsEditable() {
  const { open } = store.get();
  return Boolean(open) && canEdit(open.quote);
}
