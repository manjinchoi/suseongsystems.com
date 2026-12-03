// Unsaved work, kept in this browser so that a closed window or a failed save loses nothing.
// One record per quote under the key 'draft:<quote id>': { quote, baseSavedAt, at }.
import { StoreError, idbGet, idbSet, idbDel, idbKeys } from './idb.js';

const PREFIX = 'draft:';
const MSG_NO_ID = '임시 보관할 견적을 알 수 없습니다.';

/**
 * Keeps the current state of a quote as its draft, replacing an older draft of the same quote.
 * @param {{ id: string }} quote
 * @param {string|null} [baseSavedAt]  meta.savedAt of the file version the edits started from (null: never saved)
 * @returns {Promise<void>}
 */
export async function saveDraft(quote, baseSavedAt = null) {
  const id = quote ? quote.id : null;
  if (typeof id !== 'string' || id === '') throw new StoreError('unknown', MSG_NO_ID);
  await idbSet(PREFIX + id, { quote, baseSavedAt: baseSavedAt ?? null, at: new Date().toISOString() });
}

/**
 * The draft kept for a quote.
 * @param {string} quoteId
 * @returns {Promise<{ quote: object, baseSavedAt: string|null, at: string }|null>} `at` = when it was kept (ISO time)
 */
export async function loadDraft(quoteId) {
  const record = await idbGet(PREFIX + quoteId);
  if (!record || typeof record !== 'object' || !record.quote) return null;
  return { quote: record.quote, baseSavedAt: record.baseSavedAt ?? null, at: record.at };
}

/**
 * Drops the draft of a quote (after a successful save, or when the user discards it).
 * @param {string} quoteId
 * @returns {Promise<void>}
 */
export async function clearDraft(quoteId) {
  await idbDel(PREFIX + quoteId);
}

/**
 * Every draft kept in this browser.
 * @returns {Promise<{ id: string, at: string }[]>} newest first
 */
export async function listDrafts() {
  const keys = await idbKeys(PREFIX);
  const records = await Promise.all(keys.map((key) => idbGet(key)));
  const list = [];
  records.forEach((record, i) => {
    if (record && typeof record === 'object' && record.quote) {
      list.push({ id: keys[i].slice(PREFIX.length), at: typeof record.at === 'string' ? record.at : '' });
    }
  });
  return list.sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : a.id < b.id ? -1 : 1));
}
