// Unsaved work, kept in this browser so that a closed window or a failed save loses nothing.
// One record per open quote: { quote, baseSavedAt, at, fileName, tab, mode }. Its key is 'draft:<quote id>' while
// the quote has no file in the work folder (a new quote, and every quote in files mode) and
// 'draft:<quote id>|<file name>' once it has one, so that two files with the same quote id (a file copied by hand)
// never share a draft.
import { StoreError, idbGet, idbSet, idbDel, idbKeys } from './idb.js';

const PREFIX = 'draft:';
const MSG_NO_ID = '임시 보관할 견적을 알 수 없습니다.';

/**
 * The key of the draft of a quote (without the 'draft:' prefix of the storage).
 * @param {string} quoteId
 * @param {string|null} [fileName]  its file in the work folder; null for a quote without one and in files mode
 * @returns {string}
 */
export function draftKey(quoteId, fileName = null) {
  return typeof fileName === 'string' && fileName !== '' ? `${quoteId}|${fileName}` : String(quoteId);
}

/**
 * Keeps the current state of a quote as a draft under `key`, replacing the draft kept there before.
 * @param {string} key  see draftKey
 * @param {{ id: string }} quote
 * @param {{baseSavedAt?: string|null, fileName?: string|null, tab?: string|null, mode?: string, at?: string}} [info]
 *   baseSavedAt = meta.savedAt of the file version the edits started from (null: never saved); fileName = the file
 *   the quote was opened from (null: none); tab = which window keeps it; mode = 'folder' (work folder) or 'files';
 *   at = when it was kept (default: now)
 * @returns {Promise<void>}
 */
export async function saveDraft(key, quote, {
  baseSavedAt = null, fileName = null, tab = null, mode = 'folder', at,
} = {}) {
  const id = quote ? quote.id : null;
  if (typeof id !== 'string' || id === '' || typeof key !== 'string' || key === '') {
    throw new StoreError('unknown', MSG_NO_ID);
  }
  await idbSet(PREFIX + key, {
    quote,
    baseSavedAt: baseSavedAt ?? null,
    at: typeof at === 'string' && at !== '' ? at : new Date().toISOString(),
    fileName: fileName ?? null,
    tab: tab ?? null,
    mode: mode === 'files' ? 'files' : 'folder',
  });
}

function recordOf(key, record) {
  if (!record || typeof record !== 'object' || !record.quote || typeof record.quote !== 'object') return null;
  return {
    key,
    quote: record.quote,
    baseSavedAt: record.baseSavedAt ?? null,
    at: typeof record.at === 'string' ? record.at : '',
    fileName: typeof record.fileName === 'string' && record.fileName !== '' ? record.fileName : null,
    tab: typeof record.tab === 'string' ? record.tab : null,
    mode: record.mode === 'files' ? 'files' : 'folder',
  };
}

/**
 * The draft kept under a key.
 * @param {string} key  see draftKey
 * @returns {Promise<{key: string, quote: object, baseSavedAt: string|null, at: string, fileName: string|null,
 *   tab: string|null, mode: 'folder'|'files'}|null>} `at` = when it was kept (ISO time)
 */
export async function loadDraft(key) {
  return recordOf(key, await idbGet(PREFIX + key));
}

/**
 * Drops the draft kept under a key (after a successful save, or when the user discards it). With `tab` only a draft
 * kept by that window is dropped: a save in one window leaves the draft of another window on the same quote.
 * @param {string} key  see draftKey
 * @param {{tab?: string}} [options]
 * @returns {Promise<boolean>} true when a draft was dropped
 */
export async function clearDraft(key, { tab } = {}) {
  const record = await loadDraft(key);
  if (typeof tab === 'string' && (!record || record.tab !== tab)) return false;
  await idbDel(PREFIX + key);
  return record !== null;
}

/**
 * Every draft kept in this browser.
 * @returns {Promise<{key: string, id: string, fileName: string|null, project: string, customer: string,
 *   at: string, mode: 'folder'|'files'}[]>} newest first
 */
export async function listDrafts() {
  const keys = await idbKeys(PREFIX);
  const records = await Promise.all(keys.map((key) => idbGet(key)));
  const list = [];
  records.forEach((raw, i) => {
    const record = recordOf(keys[i].slice(PREFIX.length), raw);
    if (!record || typeof record.quote.id !== 'string') return;
    const header = record.quote.header && typeof record.quote.header === 'object' ? record.quote.header : {};
    list.push({
      key: record.key,
      id: record.quote.id,
      fileName: record.fileName,
      project: typeof header.project === 'string' ? header.project : '',
      customer: typeof header.customer === 'string' ? header.customer : '',
      at: record.at,
      mode: record.mode,
    });
  });
  return list.sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : a.key < b.key ? -1 : 1));
}
