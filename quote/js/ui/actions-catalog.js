// The item catalogue (품목단가표.xlsx in the work folder) and the search index of the item picker: loading them, and
// registering rows of the open quote in the catalogue. Folder mode only; every function catches its own errors and
// says what went wrong in a toast.
import { store } from './state.js';
import { toast } from './actions.js';
import { StoreError, listQuoteFiles, readCatalogBytes, readQuoteFile, writeCatalogBytes } from '../store/folder.js';
import { XlsxError, readXlsx } from '../xlsx/read.js';
import { writeXlsx } from '../xlsx/write.js';
import { NO_HEADER_ISSUE, catalogRowFromQuoteRow, mergeCatalog, readCatalog } from '../xlsx/catalog-io.js';
import { buildCatalogWorkbook } from '../sheet/build-catalog.js';
import { buildIndex } from '../core/search.js';
import { normaliseQuote } from '../core/model.js';

// Largest catalogue file read (the price list is a plain table; this leaves room for many thousand rows).
const CATALOG_MAX_BYTES = 8 * 1024 * 1024;

const MSG = Object.freeze({
  unreadable: '품목단가표를 읽지 못했습니다',
  noTable: '품목단가표에서 "품명"·"단가" 머리글을 찾지 못해 등록하지 않았습니다. 파일을 확인하세요.',
  losses: '품목단가표에 프로그램이 저장하면 지워지는 내용이 있어 등록하지 않았습니다. 등록 창의 안내를 확인하세요.',
  pastUnreadable: '과거 견적 목록을 읽지 못했습니다',
  failed: '단가표에 등록하지 못했습니다. 다시 시도하세요.',
  nothing: '단가가 있는 품목이 없어 단가표에 등록하지 않았습니다.',
  skipped: '모두 건너뛰어 단가표를 바꾸지 않았습니다.',
  needsFolder: '작업 폴더를 연결해야 단가표에 등록할 수 있습니다.',
});

/** Korean text for an error: the store's and the xlsx reader's own messages, else `fallback`. */
function messageOf(err, fallback) {
  if (err instanceof StoreError || err instanceof XlsxError) return err.message;
  return fallback;
}

/** The work folder when the app works in folder mode, else null. */
function folderDir() {
  const s = store.get();
  return s.mode === 'folder' && s.dir ? s.dir : null;
}

/**
 * Reads the catalogue file as it is on disk now.
 * @param {FileSystemDirectoryHandle} dir
 * @returns {Promise<{rows: object[], extraHeaders: string[], issues: string[], losses: string[], exists: boolean}>}
 *   rejects with StoreError / XlsxError when the file cannot be opened or is no workbook
 */
async function readCatalogFile(dir) {
  const bytes = await readCatalogBytes(dir);
  if (!bytes) return { rows: [], extraHeaders: [], issues: [], losses: [], exists: false };
  return { ...readCatalog(readXlsx(bytes, { maxBytes: CATALOG_MAX_BYTES })), exists: true };
}

/** `state.catalog` for what readCatalogFile gave. */
function catalogState({ rows, extraHeaders, issues, losses }) {
  return { rows, extraHeaders, issues, losses, loadedAt: new Date().toISOString() };
}

/**
 * Loads 품목단가표.xlsx into `state.catalog` ({ rows, extraHeaders, issues, losses, loadedAt }; losses: what the
 * program would lose by writing the file, see readCatalog); without the file the catalogue is empty. A file that
 * cannot be read gives a toast with the reason and an empty catalogue (`state.catalog.error` holds the reason).
 * @returns {Promise<{rows: object[], extraHeaders: string[], issues: string[], losses: string[], loadedAt: string,
 *   error?: string}|null>} null outside folder mode
 */
export async function loadCatalog() {
  const dir = folderDir();
  if (!dir) return null;
  let catalog;
  try {
    catalog = catalogState(await readCatalogFile(dir));
  } catch (err) {
    const error = `${MSG.unreadable}: ${messageOf(err, '파일을 열 수 없습니다.')}`;
    toast('error', error);
    catalog = { ...catalogState({ rows: [], extraHeaders: [], issues: [], losses: [] }), error };
  }
  if (store.get().dir === dir) store.set({ catalog });
  return catalog;
}

/**
 * Builds the search index of the item picker into `state.index`: the catalogue (loaded again) and every quote of
 * the work folder except the open one. Files that cannot be read or are no quote are left out.
 * @returns {Promise<{catalog: object[], past: object[]}|null>} null outside folder mode
 */
export async function rebuildIndex() {
  const dir = folderDir();
  if (!dir) return null;
  const catalog = await loadCatalog();
  const quotes = [];
  try {
    const files = await listQuoteFiles(dir);
    const read = await Promise.all(files.map(async ({ name }) => {
      try {
        const { data } = await readQuoteFile(dir, name);
        const result = normaliseQuote(data);
        return result.ok ? { fileName: name, quote: result.quote } : null;
      } catch {
        return null;
      }
    }));
    for (const entry of read) if (entry) quotes.push(entry);
  } catch (err) {
    toast('error', `${MSG.pastUnreadable}: ${messageOf(err, '작업 폴더를 확인하세요.')}`);
  }
  const { open } = store.get();
  const index = buildIndex({ catalog: catalog ? catalog.rows : [], quotes, excludeId: open ? open.quote.id : null });
  if (store.get().dir === dir) store.set({ index });
  return index;
}

/**
 * The catalogue rows the given rows of the open quote become, in the given order (note rows and unknown ids left
 * out). Rows without a price are listed with `row: null`.
 * @param {string[]} rowIds
 * @returns {{id: string, source: object, row: object|null}[]}  source = the quote row
 */
export function catalogCandidates(rowIds) {
  const { open } = store.get();
  if (!open) return [];
  const lines = new Map();
  const rows = new Map();
  for (const group of open.totals.groups) for (const line of group.rows) lines.set(line.id, line);
  for (const group of open.quote.groups) for (const row of group.rows) rows.set(row.id, row);
  const list = [];
  for (const id of Array.isArray(rowIds) ? rowIds : []) {
    const source = rows.get(id);
    const row = source ? catalogRowFromQuoteRow(source, lines.get(id) ?? null, open.quote) : null;
    if (!row) continue;
    list.push({ id, source, row: row.price === null ? null : row });
  }
  return list;
}

/**
 * Registers rows of the open quote in 품목단가표.xlsx. The file is read again right before writing (never taken
 * from memory); rows without a price are left out; for a row whose name/spec/unit the file already has,
 * `decide(existing, incoming)` says 'update', 'add' or 'skip' (mergeCatalog). The previous file is kept as
 * 품목단가표_이전.xlsx (store/folder.js). A file that cannot be read, whose table cannot be found, or that holds
 * anything the rewrite would lose (readCatalog `losses`: other sheets, cells outside the table, formulas, values
 * that could not be read, pictures) is not written; for the last, `state.catalog` takes what was read, so that the
 * register dialog shows why. Afterwards the catalogue is loaded again.
 * @param {string[]} rowIds  ids of rows of the open quote
 * @param {(existing: object, incoming: object) => 'update'|'add'|'skip'} decide
 * @returns {Promise<{added: number, updated: number}|null>} null when nothing was written
 */
export async function registerCatalogRows(rowIds, decide) {
  const dir = folderDir();
  if (!store.get().open) return null;
  if (!dir) {
    toast('warn', MSG.needsFolder);
    return null;
  }
  try {
    const incoming = catalogCandidates(rowIds).map((entry) => entry.row).filter(Boolean);
    if (incoming.length === 0) {
      toast('warn', MSG.nothing);
      return null;
    }
    const current = await readCatalogFile(dir);
    if (current.exists && current.rows.length === 0 && current.issues.includes(NO_HEADER_ISSUE)) {
      toast('error', MSG.noTable);
      return null;
    }
    if (current.losses.length > 0) {
      // The file may have changed since the dialog read it: show what is in it now.
      if (store.get().dir === dir) store.set({ catalog: catalogState(current) });
      toast('error', MSG.losses);
      return null;
    }
    const merged = mergeCatalog(current.rows, incoming, decide);
    if (merged.added + merged.updated === 0) {
      toast('warn', MSG.skipped);
      return null;
    }
    const workbook = buildCatalogWorkbook(merged.rows, { extraHeaders: current.extraHeaders, now: new Date() });
    await writeCatalogBytes(dir, writeXlsx(workbook));
    toast('ok', `단가표에 ${merged.added + merged.updated}건 등록했습니다 (추가 ${merged.added} · 갱신 ${merged.updated})`);
    await loadCatalog();
    return { added: merged.added, updated: merged.updated };
  } catch (err) {
    toast('error', messageOf(err, MSG.failed));
    return null;
  }
}
