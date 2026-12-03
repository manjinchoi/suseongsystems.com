// 엑셀 가져오기: reads the quotation workbooks the user chooses (several at once) into import results, and saves the
// ones the user ticked as work files of the folder (status 'imported'). Nothing is written before saveImported().
// Like every action, these catch their own failures and tell the user with a Korean toast; they never throw.
import { store } from './state.js';
import { refreshList, toast } from './actions.js';
import { StoreError, uniqueQuoteName, writeQuoteFile } from '../store/folder.js';
import { openFiles } from '../store/files.js';
import { readXlsx, XlsxError } from '../xlsx/read.js';
import { importQuote } from '../xlsx/import-quote.js';
import { normaliseQuote } from '../core/model.js';
import { workFileName } from '../core/names.js';

const ACCEPT = '.xlsx,.xls';
const SAVE_TRIES = 3; // another tab may take the free name between the look and the write

const MSG = Object.freeze({
  oldFormat: '옛 엑셀 형식(.xls)은 읽지 못합니다. 엑셀에서 .xlsx로 저장한 뒤 가져오세요',
  notXlsx: '.xlsx 파일이 아닙니다. 엑셀에서 .xlsx로 저장한 뒤 가져오세요',
  broken: '엑셀 파일 내용을 읽지 못했습니다',
  failed: '작업을 마치지 못했습니다. 다시 시도하세요.',
  needsFolder: '작업 폴더를 연결해야 가져온 견적을 저장할 수 있습니다.',
  nameTaken: '같은 이름의 파일이 잇따라 생겨 저장하지 못했습니다. 다시 시도하세요.',
  invalid: '가져온 내용이 견적 파일 형식에 맞지 않아 저장하지 않았습니다.',
});

/** The answer for a file that is not read at all: the shape importQuote gives for an unreadable workbook. */
function unreadable(reason) {
  return { status: 'unreadable', reason, quote: null, comparisons: [], unparsed: [], issues: [] };
}

/** A reason as the dialog shows it: one sentence or two, without the closing full stop (as importQuote words them). */
const asReason = (text) => String(text).trim().replace(/\.$/, '');

const extensionOf = (name) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

const nextTask = () => new Promise((resolve) => { setTimeout(resolve, 0); });

function readOne({ name, bytes }, options) {
  const extension = extensionOf(name);
  if (extension === 'xls') return unreadable(MSG.oldFormat);
  if (extension !== 'xlsx') return unreadable(MSG.notXlsx);
  let raw;
  try {
    raw = readXlsx(bytes);
  } catch (err) {
    return unreadable(err instanceof XlsxError ? asReason(err.message) : MSG.broken);
  }
  return importQuote(raw, { ...options, fileName: name });
}

/**
 * Lets the user choose quotation workbooks (several at once; call it from a click) and reads each one into an
 * import result (xlsx/import-quote.js). A file that is not .xlsx, or that the reader refuses, gets the result
 * 'unreadable' with a Korean reason. Nothing is written. Never throws.
 * @returns {Promise<{ name: string, result: ReturnType<typeof importQuote> }[]>} in the order chosen; [] when the
 *   chooser is cancelled, or when the files could not be taken in at all (a toast says why)
 */
export async function importFiles() {
  let files;
  try {
    files = await openFiles({ accept: ACCEPT, multiple: true });
  } catch (err) {
    toast('error', err instanceof StoreError ? err.message : MSG.failed);
    return [];
  }
  const { settings, userName } = store.get();
  const items = [];
  for (const file of files) {
    items.push({ name: file.name, result: readOne(file, { settings, userName, now: new Date() }) });
    await nextTask(); // the screen stays alive between two workbooks
  }
  return items;
}

async function saveOne(dir, item, userName) {
  const name = typeof item?.name === 'string' ? item.name : '';
  try {
    const quote = item?.quote;
    const stamped = { ...quote, meta: { ...quote?.meta, savedAt: new Date().toISOString(), savedBy: userName } };
    if (!normaliseQuote(stamped).ok) {
      toast('error', `${name}: ${MSG.invalid}`);
      return { name, ok: false };
    }
    for (let i = 0; i < SAVE_TRIES; i += 1) {
      const fileName = await uniqueQuoteName(dir, workFileName(stamped));
      const answer = await writeQuoteFile(dir, fileName, stamped, { expect: null });
      if (answer.ok) return { name, ok: true, fileName };
    }
    toast('error', `${name}: ${MSG.nameTaken}`);
  } catch (err) {
    toast('error', `${name}: ${err instanceof StoreError ? err.message : MSG.failed}`);
  }
  return { name, ok: false };
}

/**
 * Saves imported quotes as new work files of the folder, one after the other: '<거래처>_<공사명>.json', or
 * '… (2).json' and so on when the name is taken (nothing is ever overwritten). meta.savedAt / savedBy are set here.
 * A file that cannot be saved is told in a toast that names its workbook, and the others still go on. Then the list
 * is read again and a toast counts the saved ones. Folder mode only.
 * @param {{ name: string, quote: object }[]} items  name: the workbook the quote came from (for the messages)
 * @returns {Promise<{ name: string, ok: boolean, fileName?: string }[]>} one answer per item, in their order
 */
export async function saveImported(items) {
  const list = Array.isArray(items) ? items : [];
  const { mode, dir, userName } = store.get();
  if (mode !== 'folder' || !dir) {
    toast('warn', MSG.needsFolder);
    return list.map((item) => ({ name: typeof item?.name === 'string' ? item.name : '', ok: false }));
  }
  const answers = [];
  for (const item of list) answers.push(await saveOne(dir, item, userName));
  const saved = answers.filter((answer) => answer.ok).length;
  if (saved > 0) {
    await refreshList();
    toast('ok', `${saved}건을 가져왔습니다`);
  }
  return answers;
}
