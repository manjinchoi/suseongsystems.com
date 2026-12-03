// Files that do not live in the work folder: opening files the user chooses (work files on a phone, workbooks
// to import, a seal picture) and handing a finished file to the user (save dialog, or a download).
import { StoreError, bytesToSave, writeFileHandle } from './folder.js';

const MAX_OPEN_BYTES = 100_000_000; // far above any quote, workbook or picture this program reads
const REVOKE_AFTER_MS = 60_000;
const SAVE_PICKER_ID = 'ss-quote-output';
const DEFAULT_MIME = 'application/octet-stream';
const MSG_CHOOSER = '파일 선택 창을 열지 못했습니다.';
const MSG_DOWNLOAD = '파일을 내려받지 못했습니다.';
const MSG_SAVE_DENIED = '이 위치에는 저장하지 못했습니다. 다른 위치를 골라 주세요.';

/** The file chooser that has not answered yet: { input, settle }. */
let waiting = null;

async function readFile(file) {
  // A file picked by mistake (a video, a disk image) must not be pulled into memory: on a phone that ends the page.
  if (file.size > MAX_OPEN_BYTES) throw new StoreError('unknown', `${file.name} 파일이 너무 큽니다.`);
  try {
    return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
  } catch (err) {
    throw new StoreError('unknown', `${file.name} 파일을 읽지 못했습니다.`, { cause: err });
  }
}

/**
 * Lets the user choose files and reads them into memory. Call it from a click handler.
 * @param {object} [options]
 * @param {string} [options.accept]  what the chooser offers, for example '.xlsx' or '.json'
 * @param {boolean} [options.multiple]  whether several files may be chosen
 * @returns {Promise<{ name: string, bytes: Uint8Array }[]>} in the order chosen; [] when the user cancels.
 *   Rejects with StoreError 'unknown' and a message that names the file when one of them cannot be read or is
 *   larger than 100 MB.
 */
export function openFiles({ accept = '', multiple = false } = {}) {
  return new Promise((resolve, reject) => {
    // Older browsers do not tell when a chooser is cancelled; the next call settles what is still waiting.
    if (waiting) waiting.settle([]);
    let input = null;
    let done = false;
    const settle = (list, error = null) => {
      if (done) return;
      done = true;
      if (input) input.remove();
      if (waiting && waiting.settle === settle) waiting = null;
      if (error) reject(error);
      else resolve(list);
    };
    try {
      input = document.createElement('input');
      input.type = 'file';
      if (accept) input.accept = accept;
      input.multiple = Boolean(multiple);
      input.hidden = true;
      input.addEventListener('change', () => {
        Promise.all(Array.from(input.files || [], readFile)).then((list) => settle(list), (err) => settle(null, err));
      });
      input.addEventListener('cancel', () => settle([]));
      waiting = { input, settle };
      document.body.appendChild(input); // some browsers only report back from an input that is in the page
      input.click();
    } catch (err) {
      settle(null, new StoreError('unknown', MSG_CHOOSER, { cause: err }));
    }
  });
}

function pickerOptions(suggestedName, mime) {
  const options = { id: SAVE_PICKER_ID, suggestedName };
  const extension = /\.[A-Za-z0-9]{1,16}$/.exec(suggestedName);
  if (extension && /^[\w.+-]+\/[\w.+-]+$/.test(mime)) options.types = [{ accept: { [mime]: [extension[0]] } }];
  return options;
}

/** Removes the empty file the save dialog made for a save that then failed (a file with content is left alone). */
async function removeIfEmpty(handle) {
  try {
    if (typeof handle.remove === 'function' && (await handle.getFile()).size === 0) await handle.remove();
  } catch {
    // The file cannot be reached any more; there is nothing left to tidy up.
  }
}

async function writeTo(handle, bytes) {
  try {
    await writeFileHandle(handle, bytes, { denied: MSG_SAVE_DENIED });
  } catch (err) {
    await removeIfEmpty(handle);
    throw err;
  }
}

function download(suggestedName, bytes, mime) {
  try {
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const link = document.createElement('a');
    link.href = url;
    link.download = suggestedName;
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
  } catch (err) {
    throw new StoreError('unknown', MSG_DOWNLOAD, { cause: err });
  }
}

/**
 * Hands a finished file to the user: through the browser's save dialog where there is one, otherwise as a
 * download. Call it from a click handler. When the dialog cannot be shown the file is downloaded instead.
 * @param {string} suggestedName  file name with extension
 * @param {Uint8Array} bytes
 * @param {string} [mime]
 * @returns {Promise<'saved'|'downloaded'|'cancelled'>} 'saved' = written where the user chose,
 *   'downloaded' = sent to the browser's download folder, 'cancelled' = the user closed the save dialog.
 *   Rejects with a StoreError when the chosen file cannot be written (for example 'locked': it is open in Excel)
 *   and when there are no bytes to save.
 */
export async function saveBytes(suggestedName, bytes, mime = DEFAULT_MIME) {
  const data = bytesToSave(bytes);
  const type = mime || DEFAULT_MIME;
  if (typeof globalThis.showSaveFilePicker === 'function' && !globalThis.__SS_QUOTE_TEST__) {
    let handle = null;
    try {
      handle = await globalThis.showSaveFilePicker(pickerOptions(suggestedName, type));
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
      // No click behind the call, an embedded page, an option this browser rejects: the file still has to
      // reach the user, so it goes out as a download.
    }
    if (handle) {
      await writeTo(handle, data);
      return 'saved';
    }
  }
  download(suggestedName, data, type);
  return 'downloaded';
}
