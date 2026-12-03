// What the screens do. Every change of the app state that needs more than one store.set() goes through here.
// Every action catches its own failures and tells the user with a Korean toast; none of them throws.
// (StoreError and XlsxError carry Korean messages that can be shown as they are.)
import { store } from './state.js';
import { COMPANY_PUBLIC } from '../config.js';
import { defaultSettings, normaliseSettings, settingsProblems } from '../core/model.js';
import {
  StoreError, folderSupported, pickFolder, rememberFolder, restoreFolder, requestAccess, folderName,
  readSettings, writeSettings,
} from '../store/folder.js';
import { getUserName, setUserName as keepUserName } from '../store/session.js';
import { saveSeal, loadSeal, clearSeal } from '../store/seal.js';
import { openFiles } from '../store/files.js';
import { readXlsx, XlsxError } from '../xlsx/read.js';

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
