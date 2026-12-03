// The work folder: 설정.json, 품목단가표.xlsx and 견적작업/*.json inside a folder the user picks once
// (File System Access API: Chrome and Edge on a PC). The functions return parsed JSON or bytes as they are on
// disk; the callers normalise them. Every async function resolves, or rejects with a StoreError whose message is
// Korean and can be shown as it is.
import { SETTINGS_FILE, CATALOG_FILE, CATALOG_BACKUP_FILE, WORK_DIR } from '../config.js';
import { StoreError, idbGet, idbSet, idbDel } from './idb.js';

export { StoreError };

const FOLDER_KEY = 'folder';
const PICKER_ID = 'ss-quote-work';
const READ_WRITE = Object.freeze({ mode: 'readwrite' });
const MAX_JSON_BYTES = 20_000_000;
const MAX_NAME_TRIES = 1000;

const CODE_BY_ERROR_NAME = new Map([
  ['NoModificationAllowedError', 'locked'],
  ['InvalidModificationError', 'locked'],
  ['NotFoundError', 'gone'],
  ['NotAllowedError', 'denied'],
  ['SecurityError', 'denied'],
  ['QuotaExceededError', 'quota'],
]);
const MESSAGES = Object.freeze({
  locked: '엑셀이나 다른 프로그램에서 열려 있습니다. 닫고 다시 시도하세요.',
  gone: '파일이나 폴더를 찾지 못했습니다. 지워졌거나 옮겨졌을 수 있습니다.',
  denied: '폴더 접근 허용이 필요합니다.',
  quota: '저장 공간이 부족합니다. 공간을 비우고 다시 시도하세요.',
  unknown: '파일 작업을 마치지 못했습니다. 다시 시도하세요.',
});
const MSG_FOLDER_GONE = '작업 폴더를 찾지 못했습니다. 폴더가 옮겨졌거나 공유폴더 연결이 끊겼을 수 있습니다.';
const MSG_QUOTE_GONE = '견적 파일을 찾지 못했습니다. 다른 사람이 지웠거나 이름을 바꿨을 수 있습니다.';
const MSG_QUOTE_BROKEN = '견적 파일을 읽지 못했습니다. 파일이 깨졌을 수 있습니다.';
const MSG_SETTINGS_BROKEN = '설정 파일을 읽지 못했습니다. 파일이 깨졌을 수 있습니다.';
const MSG_NO_PICKER = '이 브라우저는 폴더에 직접 저장하지 못합니다. 크롬·엣지를 쓰거나 "파일로 열기"를 이용하세요.';
const MSG_NOT_VERIFIED = '저장한 파일을 확인하지 못했습니다. 다시 저장하세요.';
const MSG_NOTHING_TO_SAVE = '저장할 내용이 없습니다.';
const MSG_TOO_MANY_NAMES = '같은 이름의 견적 파일이 너무 많습니다. 공사명을 바꿔 주세요.';
const NAMELESS_FOLDER = '브라우저 임시 폴더';

/**
 * Turns whatever a browser call threw into a StoreError; a StoreError passes through unchanged.
 * NoModificationAllowedError / InvalidModificationError -> 'locked', NotFoundError -> 'gone',
 * NotAllowedError / SecurityError -> 'denied', QuotaExceededError -> 'quota', anything else -> 'unknown'.
 * `messages` holds Korean texts that replace the general one for a code.
 */
function toStoreError(err, messages = {}) {
  if (err instanceof StoreError) return err;
  const code = CODE_BY_ERROR_NAME.get(err ? err.name : '') || 'unknown';
  return new StoreError(code, messages[code] || MESSAGES[code], { cause: err });
}

async function guarded(work, messages) {
  try {
    return await work();
  } catch (err) {
    throw toStoreError(err, messages);
  }
}

function isNotFound(err) {
  return Boolean(err) && err.name === 'NotFoundError';
}

/** Resolves null instead of rejecting when the entry that is looked up does not exist. */
async function orNull(lookup) {
  try {
    return await lookup();
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

/**
 * A missing file and a work folder that is itself gone (moved, share offline) both show up as NotFoundError.
 * Listing the folder tells them apart, so that an unreachable folder is never mistaken for an empty one.
 */
async function assertFolderThere(dir) {
  try {
    await dir.keys().next();
  } catch (err) {
    throw toStoreError(err, { gone: MSG_FOLDER_GONE });
  }
}

/** The 견적작업 folder, or null while it does not exist yet. */
async function findWorkDir(dir) {
  const work = await orNull(() => dir.getDirectoryHandle(WORK_DIR));
  if (!work) await assertFolderThere(dir);
  return work;
}

/** Reads a JSON file. `data` is undefined when the text does not parse (or the file is far too large to be ours). */
async function readJson(handle) {
  const file = await handle.getFile();
  let data;
  if (file.size <= MAX_JSON_BYTES) {
    const text = await file.text();
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
  }
  return { file, data };
}

function metaText(data, key) {
  const meta = data && typeof data === 'object' ? data.meta : null;
  const value = meta && typeof meta === 'object' ? meta[key] : null;
  return typeof value === 'string' ? value : null;
}

function stampOf(file, savedAt) {
  return { lastModified: file.lastModified, size: file.size, savedAt };
}

/** The text of a JSON file. Only an object is a quote or settings; anything else would wipe out what is on disk. */
function jsonBytes(value) {
  const isObject = Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  const text = isObject ? JSON.stringify(value, null, 1) : undefined;
  if (typeof text !== 'string') throw new StoreError('unknown', MSG_NOTHING_TO_SAVE);
  return new TextEncoder().encode(`${text}\n`);
}

/**
 * The bytes of a file that is about to be written or handed to the user.
 * @param {Uint8Array|ArrayBufferView|ArrayBuffer} value
 * @returns {Uint8Array} the same bytes (not a copy).
 *   Throws StoreError 'unknown' (`저장할 내용이 없습니다.`) for anything that is not bytes and for no bytes at all,
 *   so that a mistake of the calling code never ends as an empty or meaningless file.
 */
export function bytesToSave(value) {
  let bytes = null;
  if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
  if (!bytes || bytes.byteLength === 0) throw new StoreError('unknown', MSG_NOTHING_TO_SAVE);
  return bytes;
}

/** Removes the empty file that getFileHandle({ create: true }) left behind when the first write to it failed. */
async function removeIfEmpty(parent, handle, name) {
  try {
    if ((await handle.getFile()).size === 0) await parent.removeEntry(name);
  } catch {
    // The folder cannot be reached either; there is nothing left to tidy up.
  }
}

/**
 * Replaces the content of a file and resolves to the File as it is on disk afterwards.
 * The browser writes into a temporary copy and swaps it in on close(), so a failure at any point leaves the old
 * content untouched. A file whose size on disk is not the size that was written is reported, never passed off
 * as saved.
 */
async function swapIn(handle, bytes) {
  const writable = await handle.createWritable();
  try {
    await writable.write(bytes);
    await writable.close();
  } catch (err) {
    try {
      await writable.abort();
    } catch {
      // The stream is already closed or broken; the temporary copy is gone with it.
    }
    throw err;
  }
  const file = await handle.getFile();
  if (file.size !== bytes.byteLength) throw new StoreError('unknown', MSG_NOT_VERIFIED);
  return file;
}

/**
 * Writes bytes into a file the user chose outside the work folder (the save dialog), the same careful way the
 * work folder is written: all or nothing, and checked afterwards.
 * @param {FileSystemFileHandle} handle
 * @param {Uint8Array} bytes
 * @param {{ locked?: string, gone?: string, denied?: string, quota?: string, unknown?: string }} [messages]
 *   Korean texts that replace the general one for a code
 * @returns {Promise<void>} Rejects with a StoreError (for example 'locked': the file is open in Excel).
 */
export async function writeFileHandle(handle, bytes, messages = {}) {
  await guarded(() => swapIn(handle, bytes), messages);
}

/**
 * Writes a file of the work folder by name and resolves to the File as it is on disk afterwards.
 * A file that was created only for this write is removed again when the write fails.
 */
async function putFile(parent, name, bytes) {
  let handle = await orNull(() => parent.getFileHandle(name));
  const created = !handle;
  if (created) handle = await parent.getFileHandle(name, { create: true });
  try {
    return await swapIn(handle, bytes);
  } catch (err) {
    if (created) await removeIfEmpty(parent, handle, name);
    throw err;
  }
}

/** For each file (by its path in the folder) the end of the write that was asked for last. */
const turns = new Map();

/**
 * Runs `work` once every earlier write of the same file from this tab has ended (a save button clicked twice, a
 * save asked for again while the first is still on its way to a slow share). Two writes at the same time would
 * leave whichever content the disk happened to take last, and both would be reported as saved.
 */
function inTurn(path, work) {
  const run = (turns.get(path) || Promise.resolve()).then(work);
  turns.set(path, run.then(() => {}, () => {})); // the next one waits for the end, whichever way it ends
  return run;
}

function testHook() {
  return globalThis.__SS_QUOTE_TEST__ || null;
}

/**
 * Whether this browser can keep a work folder (File System Access API, or the hook the browser checks install).
 * @returns {boolean}
 */
export function folderSupported() {
  return Boolean(testHook()) || typeof globalThis.showDirectoryPicker === 'function';
}

/** How many folder pickers have not answered yet. */
let folderPickers = 0;

/**
 * Lets the user pick the work folder. Call it from a click handler.
 * @returns {Promise<FileSystemDirectoryHandle|null>} null when the user closes the picker without choosing (also
 *   the answer to the second half of a double click, while the picker of the first half is open).
 *   Rejects with StoreError 'denied' when the browser refuses to show the picker and 'unknown' when it has none.
 */
export async function pickFolder() {
  const pickerOpen = folderPickers > 0;
  folderPickers += 1;
  try {
    const hook = testHook();
    if (hook) return await hook.pickDir();
    if (typeof globalThis.showDirectoryPicker !== 'function') throw new StoreError('unknown', MSG_NO_PICKER);
    return await globalThis.showDirectoryPicker({ id: PICKER_ID, mode: 'readwrite' });
  } catch (err) {
    if (err && err.name === 'AbortError') return null;
    // The second half of a double click: the browser refuses a second picker while the first one is open.
    // That is not an error to show; the picker that is open answers the first call.
    if (pickerOpen) return null;
    throw toStoreError(err);
  } finally {
    folderPickers -= 1;
  }
}

/**
 * Remembers the work folder in this browser so that the next visit can reconnect to it.
 * @param {FileSystemDirectoryHandle} dir
 * @returns {Promise<void>}
 */
export async function rememberFolder(dir) {
  await idbSet(FOLDER_KEY, dir);
}

/**
 * The folder remembered in this browser and what the browser allows right now.
 * 'prompt' means the user has to allow it again: call requestAccess(dir) from a click handler.
 * @returns {Promise<{ dir: FileSystemDirectoryHandle, name: string, permission: 'granted'|'prompt'|'denied' }|null>}
 *   null when nothing is remembered or the remembered handle cannot be used
 */
export async function restoreFolder() {
  try {
    const dir = await idbGet(FOLDER_KEY);
    if (!dir || dir.kind !== 'directory') return null;
    const permission = typeof dir.queryPermission === 'function' ? await dir.queryPermission(READ_WRITE) : 'granted';
    return { dir, name: folderName(dir), permission };
  } catch {
    return null;
  }
}

/**
 * Asks the browser to allow reading and writing the folder (again). Call it from a click handler.
 * @param {FileSystemDirectoryHandle} dir
 * @returns {Promise<boolean>} true when access is granted; false when the user or the browser refuses
 */
export async function requestAccess(dir) {
  try {
    if (!dir) return false;
    const now = typeof dir.queryPermission === 'function' ? await dir.queryPermission(READ_WRITE) : 'granted';
    if (now === 'granted') return true;
    if (typeof dir.requestPermission !== 'function') return false;
    return (await dir.requestPermission(READ_WRITE)) === 'granted';
  } catch (err) {
    const mapped = toStoreError(err);
    if (mapped.code === 'denied') return false;
    throw mapped;
  }
}

/**
 * Forgets the remembered work folder.
 * @returns {Promise<void>}
 */
export async function forgetFolder() {
  await idbDel(FOLDER_KEY);
}

/**
 * The folder's name for the screen.
 * @param {{ name?: string }|null} dir
 * @returns {string} the name, or '브라우저 임시 폴더' for the nameless browser-private folder
 */
export function folderName(dir) {
  return (dir && dir.name) || NAMELESS_FOLDER;
}

/**
 * Reads 설정.json.
 * @param {FileSystemDirectoryHandle} dir
 * @returns {Promise<{ found: false } | { found: true, data: any } | { found: true, error: string }>}
 *   `data` is the parsed JSON, not normalised; `error` is a Korean message when the file does not parse.
 *   Rejects with StoreError 'gone' when the folder itself cannot be found.
 */
export async function readSettings(dir) {
  return guarded(async () => {
    const handle = await orNull(() => dir.getFileHandle(SETTINGS_FILE));
    if (!handle) {
      await assertFolderThere(dir);
      return { found: false };
    }
    const { data } = await readJson(handle);
    return data === undefined ? { found: true, error: MSG_SETTINGS_BROKEN } : { found: true, data };
  }, { gone: MSG_FOLDER_GONE });
}

/**
 * Writes 설정.json (pretty-printed, 1-space indent). Writes that are asked for while one is on its way take turns.
 * @param {FileSystemDirectoryHandle} dir
 * @param {object} settings  anything that is not an object is refused (StoreError 'unknown') and nothing is written
 * @returns {Promise<void>}
 */
export async function writeSettings(dir, settings) {
  await guarded(async () => {
    const bytes = jsonBytes(settings); // the settings as they are now, not when their turn comes
    await inTurn(SETTINGS_FILE, () => putFile(dir, SETTINGS_FILE, bytes));
  }, { gone: MSG_FOLDER_GONE });
}

function isQuoteFileName(name) {
  return /\.json$/i.test(name) && !name.startsWith('.') && !name.startsWith('~');
}

/**
 * Lists the quote work files: 견적작업/*.json whose name does not start with '.' or '~'.
 * @param {FileSystemDirectoryHandle} dir
 * @returns {Promise<{ name: string, lastModified: number, size: number }[]>} sorted by name;
 *   [] while the 견적작업 folder does not exist yet
 */
export async function listQuoteFiles(dir) {
  return guarded(async () => {
    const work = await findWorkDir(dir);
    if (!work) return [];
    const handles = [];
    for await (const [name, handle] of work.entries()) {
      if (handle.kind === 'file' && isQuoteFileName(name)) handles.push(handle);
    }
    // A file that disappears between the listing and the look at it is simply left out.
    const files = await Promise.all(handles.map((handle) => orNull(() => handle.getFile())));
    const list = [];
    files.forEach((file, i) => {
      if (file) list.push({ name: handles[i].name, lastModified: file.lastModified, size: file.size });
    });
    return list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }, { gone: MSG_FOLDER_GONE });
}

/**
 * Reads one quote work file.
 * @param {FileSystemDirectoryHandle} dir
 * @param {string} name  file name inside 견적작업
 * @returns {Promise<{ data: any, stamp: { lastModified: number, size: number, savedAt: string|null } }>}
 *   `data` is the parsed JSON, not normalised. Rejects with StoreError 'gone' when the file does not exist and
 *   'unknown' when it does not parse.
 */
export async function readQuoteFile(dir, name) {
  return guarded(async () => {
    const work = await findWorkDir(dir);
    const handle = work ? await orNull(() => work.getFileHandle(name)) : null;
    if (!handle) throw new StoreError('gone', MSG_QUOTE_GONE);
    const { file, data } = await readJson(handle);
    if (data === undefined) throw new StoreError('unknown', MSG_QUOTE_BROKEN);
    return { data, stamp: stampOf(file, metaText(data, 'savedAt')) };
  }, { gone: MSG_QUOTE_GONE });
}

/**
 * The meta.savedAt values this tab itself has put into each quote file: the one of its last save that went
 * through, and those of every try since. A file that carries one of them was not saved by anybody else.
 */
const ownSaves = new Map();

function isOwnSave(name, savedAt) {
  const own = ownSaves.get(name);
  return Boolean(own) && own.has(savedAt);
}

function conflictOf(name, onDisk, expect) {
  if (!expect) return onDisk ? { exists: true, savedAt: onDisk.savedAt, savedBy: onDisk.savedBy } : null;
  if (!onDisk) return { deleted: true };
  const expected = typeof expect.savedAt === 'string' ? expect.savedAt : null;
  if (onDisk.savedAt === expected) return null;
  // What this tab saved itself is not somebody else's work: a save asked for twice (the second call still
  // carries the stamp from before the first), or a save that reached the disk while its answer got lost.
  if (isOwnSave(name, onDisk.savedAt)) return null;
  return { savedAt: onDisk.savedAt, savedBy: onDisk.savedBy };
}

/**
 * Saves a quote work file, unless the file on disk is not the one the caller last saw.
 * The file on disk is read right before writing:
 *  - expect = null (a new file): an existing file is a conflict { exists: true, savedAt, savedBy };
 *  - expect = the stamp from readQuoteFile / the last writeQuoteFile: a missing file is a conflict { deleted: true },
 *    a file with another meta.savedAt is a conflict { savedAt, savedBy } (who saved it, taken from the file;
 *    null when the file on disk cannot be parsed). A file that carries the savedAt this tab itself saved last
 *    is no conflict, whatever stamp the caller holds: the same save asked for twice, or a save that reached the
 *    disk while its answer got lost;
 *  - force = true skips the comparison and overwrites.
 * Setting quote.meta.savedAt / savedBy before the call is the caller's job.
 * Saves of one file that are asked for while another is still on its way take turns, and each writes the quote as
 * it was when it was asked for.
 * @param {FileSystemDirectoryHandle} dir
 * @param {string} name  file name inside 견적작업 (the folder is created on the first save)
 * @param {object} quote  anything that is not an object is refused (StoreError 'unknown') and nothing is written
 * @param {{ expect?: { savedAt: string|null }|null, force?: boolean }} [options]
 * @returns {Promise<{ ok: true, stamp: { lastModified: number, size: number, savedAt: string|null } }
 *   | { ok: false, conflict: { exists?: true, deleted?: true, savedAt?: string|null, savedBy?: string|null } }>}
 */
export async function writeQuoteFile(dir, name, quote, { expect = null, force = false } = {}) {
  return guarded(async () => {
    const bytes = jsonBytes(quote); // the quote as it is now, not when its turn comes
    const savedAt = metaText(quote, 'savedAt');
    return inTurn(`${WORK_DIR}/${name}`, async () => {
      let work = await findWorkDir(dir);
      if (!force) {
        const handle = work ? await orNull(() => work.getFileHandle(name)) : null;
        const onDisk = handle ? await orNull(() => readJson(handle)) : null;
        const conflict = conflictOf(
          name,
          onDisk ? { savedAt: metaText(onDisk.data, 'savedAt'), savedBy: metaText(onDisk.data, 'savedBy') } : null,
          expect,
        );
        if (conflict) return { ok: false, conflict };
      }
      if (!work) work = await dir.getDirectoryHandle(WORK_DIR, { create: true });
      // From here on the file may carry this savedAt, even when the answer of the disk never arrives.
      // A quote without a savedAt is not remembered: a damaged file has none either and must stay a conflict.
      const own = savedAt === null ? [] : [savedAt];
      ownSaves.set(name, new Set([...(ownSaves.get(name) || []), ...own]));
      const file = await putFile(work, name, bytes);
      ownSaves.set(name, new Set(own));
      return { ok: true, stamp: stampOf(file, savedAt) };
    });
  }, { gone: MSG_FOLDER_GONE });
}

/**
 * Removes a quote work file (used by the browser checks; the program itself never deletes quotes).
 * @param {FileSystemDirectoryHandle} dir
 * @param {string} name
 * @returns {Promise<boolean>} true when a file was removed, false when there was none
 */
export async function deleteQuoteFile(dir, name) {
  return guarded(async () => {
    const work = await findWorkDir(dir);
    if (!work) return false;
    const removed = await orNull(async () => {
      await work.removeEntry(name);
      return true;
    });
    return removed === true;
  }, { gone: MSG_FOLDER_GONE });
}

async function isTaken(work, name) {
  try {
    await work.getFileHandle(name);
    return true;
  } catch (err) {
    if (isNotFound(err)) return false;
    if (err && err.name === 'TypeMismatchError') return true; // a folder has this name
    throw err;
  }
}

/**
 * A file name that is free in 견적작업: the given name when nothing has it, otherwise 'name (2).json', 'name (3).json' …
 * @param {FileSystemDirectoryHandle} dir
 * @param {string} baseName  for example '테스트산업(주)_조립라인 컨베이어 이설.json'
 * @returns {Promise<string>}
 */
export async function uniqueQuoteName(dir, baseName) {
  return guarded(async () => {
    const work = await findWorkDir(dir);
    if (!work) return baseName;
    const dot = baseName.lastIndexOf('.');
    const stem = dot > 0 ? baseName.slice(0, dot) : baseName;
    const ext = dot > 0 ? baseName.slice(dot) : '';
    for (let n = 1; n <= MAX_NAME_TRIES; n += 1) {
      const name = n === 1 ? baseName : `${stem} (${n})${ext}`;
      if (!(await isTaken(work, name))) return name;
    }
    throw new StoreError('unknown', MSG_TOO_MANY_NAMES);
  }, { gone: MSG_FOLDER_GONE });
}

/**
 * Reads 품목단가표.xlsx.
 * @param {FileSystemDirectoryHandle} dir
 * @returns {Promise<Uint8Array|null>} null while the file does not exist
 */
export async function readCatalogBytes(dir) {
  return guarded(async () => {
    const handle = await orNull(() => dir.getFileHandle(CATALOG_FILE));
    if (!handle) {
      await assertFolderThere(dir);
      return null;
    }
    return new Uint8Array(await (await handle.getFile()).arrayBuffer());
  }, { gone: MSG_FOLDER_GONE });
}

function sameBytes(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Writes 품목단가표.xlsx. The file that is there now is first copied to 품목단가표_이전.xlsx; when that copy cannot
 * be made the catalogue is not touched. The copy is the only way back, so it is never given away for nothing:
 * bytes that are already on disk (a double click) are not written again, and a file of 0 bytes is not copied.
 * Writes that are asked for while one is on its way take turns.
 * @param {FileSystemDirectoryHandle} dir
 * @param {Uint8Array} bytes  no bytes at all are refused (StoreError 'unknown') and nothing is written
 * @returns {Promise<void>}
 */
export async function writeCatalogBytes(dir, bytes) {
  await guarded(async () => {
    const data = bytesToSave(bytes);
    await inTurn(CATALOG_FILE, async () => {
      const file = await orNull(async () => (await dir.getFileHandle(CATALOG_FILE)).getFile());
      const current = file ? new Uint8Array(await file.arrayBuffer()) : null;
      if (current && sameBytes(current, data)) return;
      if (current && current.byteLength > 0) await putFile(dir, CATALOG_BACKUP_FILE, current);
      await putFile(dir, CATALOG_FILE, data);
    });
  }, { gone: MSG_FOLDER_GONE });
}
