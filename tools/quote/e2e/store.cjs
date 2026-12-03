// Browser check of quote/js/store/*: the work folder, the browser-side key-value store, drafts, the seal picture,
// the small session values and the file open/save helpers.
//   node tools/quote/e2e/store.cjs
// The work folder is the browser's private file system (the test hook of lib.cjs), so no real folder is touched.
// Storage failures (a file open in Excel, a full disk, a revoked permission) are simulated by making the browser
// call reject with the DOMException the real situation produces. All data here is invented.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// Headless Chromium on Linux turns a non-ASCII download name into "download" unless the process locale is UTF-8.
if (!/utf-?8/i.test(process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG || '')) process.env.LC_ALL = 'C.UTF-8';

const { launch, ROOT } = require('./lib.cjs');

const WORK = '견적작업';
const SETTINGS_FILE = '설정.json';
const CATALOG = '품목단가표.xlsx';
const CATALOG_BACKUP = '품목단가표_이전.xlsx';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MSG_LOCKED = '엑셀이나 다른 프로그램에서 열려 있습니다. 닫고 다시 시도하세요.';
const MSG_DENIED = '폴더 접근 허용이 필요합니다.';
const MSG_NOTHING = '저장할 내용이 없습니다.';
const NAME = '테스트산업(주)_조립라인 컨베이어 이설 공사.json';

const EXPORTS = {
  idb: ['idbGet', 'idbSet', 'idbDel', 'idbKeys'],
  folder: [
    'StoreError', 'folderSupported', 'pickFolder', 'rememberFolder', 'restoreFolder', 'requestAccess', 'forgetFolder',
    'folderName', 'readSettings', 'writeSettings', 'listQuoteFiles', 'readQuoteFile', 'writeQuoteFile',
    'deleteQuoteFile', 'uniqueQuoteName', 'readCatalogBytes', 'writeCatalogBytes',
  ],
  files: ['openFiles', 'saveBytes'],
  draft: ['draftKey', 'saveDraft', 'loadDraft', 'clearDraft', 'listDrafts'],
  seal: ['loadSeal', 'saveSeal', 'clearSeal'],
  session: ['getUserName', 'setUserName', 'getPref', 'setPref'],
};

const SETTINGS = {
  format: 'ss-quote-settings',
  version: 1,
  company: { name: '시험회사(주)', ceo: '', address: '', tel: '', fax: '' },
  rates: { mgmt: 3, profit: 7 },
  adjust: { mode: 'round', unit: 1000000 },
  detailUnit: 1000,
  tailRows: false,
  defaults: { validity: '견적일로부터 14일', payment: '', delivery: '', place: '', notes: ['부가가치세 별도'] },
  mdRates: [{ name: '기본', price: 300000 }],
  units: ['식', 'EA', 'M/D'],
  thresholds: { ok: null, floor: null, max: 100 },
  internalTerms: [],
  partnerNames: [],
  approver: '작성자B',
};

function quote({ id = 'q-0001', savedBy = '작성자A', savedAt = '2026-12-03T01:00:00.000Z', price = 300000, project = '조립라인 컨베이어 이설 공사' } = {}) {
  return {
    format: 'ss-quote',
    version: 1,
    id,
    meta: { createdAt: '2026-12-03T00:30:00.000Z', createdBy: '작성자A', savedAt, savedBy, status: 'draft', rev: 0 },
    header: {
      customer: '테스트산업(주)', attention: '', project, delivery: '', place: '', payment: '', validity: '', date: '2026-12-03',
    },
    pricing: {
      mgmtRate: 3, profitRate: 7, adjust: { mode: 'round', unit: 1000000, manualTotal: null, label: '조정' }, detailUnit: 1000, tailRows: false,
    },
    groups: [{
      id: 'g1',
      name: '설계',
      spec: '',
      remark: '',
      lump: false,
      rows: [{
        id: 'r1', kind: 'md', name: '기구 설계', people: 2, daysMilli: 5000, price, mdRateName: '기본', remark: '',
        basis: 'estimated', source: null, recheck: false, cost: null, ref: null,
      }],
    }],
    notes: ['부가가치세 별도'],
    risks: [],
    acks: {},
    manualChecks: { drawingQty: null, printCheck: null },
    revisions: [],
    importInfo: null,
  };
}

const jsonText = (value) => `${JSON.stringify(value, null, 1)}\n`;

function same(actual, expected) {
  try {
    assert.deepStrictEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

function cspOf(htmlText) {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(htmlText);
  return m ? m[1] : null;
}

(async () => {
  const t = await launch();
  const { page } = t;
  const url = `${t.base}/tools/quote/e2e/store.html`;

  const deep = (name, actual, expected) => t.check(name, same(actual, expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  /** A rejected call must carry a StoreError with the given code (and message, when one is given). */
  const rejected = (name, outcome, code, message = null) => t.check(
    name,
    Boolean(outcome) && outcome.ok === false && outcome.storeError === true && outcome.name === 'StoreError'
      && outcome.code === code && (message === null ? /[가-힣]/.test(outcome.message || '') : outcome.message === message),
    `expected StoreError ${code}${message ? ` "${message}"` : ''}, got ${JSON.stringify(outcome)}`,
  );
  const refusedAsNothing = (outcome) => Boolean(outcome) && outcome.ok === false && outcome.storeError === true
    && outcome.code === 'unknown' && outcome.message === MSG_NOTHING;
  /** A part of the check that throws is reported as one failed check; the other parts still run. */
  async function section(title, fn) {
    try {
      await fn();
    } catch (err) {
      t.check(`${title}: ran to the end`, false, String(err && err.message ? err.message : err).split('\n')[0]);
    }
  }
  const ready = (p) => p.waitForFunction(() => Boolean(window.__store), null, { timeout: 15000 }).then(() => true, () => false);
  /**
   * How a promise the page keeps under window[key] ended (the armed click of the harness page).
   * One that never ends is reported after a while instead of being waited for.
   */
  const kept = (key = '__click', p = page) => p.evaluate((k) => Promise.race([
    window[k],
    new Promise((resolve) => { setTimeout(() => resolve({ ok: false, neverEnded: true }), 5000); }),
  ]), key);
  /** Like t.download, but gives up after a few seconds: null when the page offers no file. */
  const offeredFile = async (fn, p = page) => {
    const offer = p.waitForEvent('download', { timeout: 5000 }).catch(() => null);
    await fn();
    const dl = await offer;
    return dl ? { name: dl.suggestedFilename(), bytes: fs.readFileSync(await dl.path()) } : null;
  };

  // ---------------------------------------------------------------------------------------------- harness
  const appCsp = cspOf(fs.readFileSync(path.join(ROOT, 'quote', 'index.html'), 'utf8'));
  const harnessCsp = cspOf(fs.readFileSync(path.join(ROOT, 'tools', 'quote', 'e2e', 'store.html'), 'utf8'));
  t.check('harness page carries the same security policy as the app', Boolean(appCsp) && appCsp === harnessCsp, `${harnessCsp}`);

  await page.goto(url);
  if (!t.check('harness loaded the store modules', await ready(page))) {
    await t.finish();
    return;
  }

  await section('exports', async () => {
    const missing = await page.evaluate((wanted) => {
      const out = [];
      for (const [mod, names] of Object.entries(wanted)) {
        for (const name of names) {
          if (typeof window.__store[mod][name] !== 'function') out.push(`${mod}.${name}`);
        }
      }
      return out;
    }, EXPORTS);
    deep('every agreed function is exported', missing, []);
  });

  // ------------------------------------------------------------------------------------------------- idb
  await section('idb', async () => {
    const r = await page.evaluate(async () => {
      const { idbGet, idbSet, idbDel, idbKeys } = window.__store.idb;
      const out = {};
      out.missingIsUndefined = (await idbGet('시험:없음')) === undefined;
      await idbSet('시험:b', { n: 2, list: ['가', '나'], nested: { ok: true } });
      await idbSet('시험:a', new Uint8Array([1, 2, 250]));
      await idbSet('다른:c', 'x');
      const a = await idbGet('시험:a');
      out.object = await idbGet('시험:b');
      out.bytes = a instanceof Uint8Array ? Array.from(a) : null;
      out.keys = await idbKeys('시험:');
      await idbSet('시험:b', 'replaced');
      out.replaced = await idbGet('시험:b');
      await idbDel('시험:a');
      await idbDel('시험:없음');
      out.afterDelete = [await idbKeys('시험:'), (await idbGet('시험:a')) === undefined];
      await idbDel('시험:b');
      await idbDel('다른:c');
      out.cleaned = (await idbKeys('')).filter((k) => k.startsWith('시험:') || k.startsWith('다른:'));
      return out;
    });
    t.equal('idb: a missing key reads as undefined', r.missingIsUndefined, true);
    deep('idb: an object comes back as stored', r.object, { n: 2, list: ['가', '나'], nested: { ok: true } });
    deep('idb: bytes come back as a Uint8Array', r.bytes, [1, 2, 250]);
    deep('idb: keys are listed by prefix, in order', r.keys, ['시험:a', '시험:b']);
    t.equal('idb: a second set replaces the value', r.replaced, 'replaced');
    deep('idb: a deleted key is gone', r.afterDelete, [['시험:b'], true]);
    deep('idb: nothing is left behind', r.cleaned, []);
  });

  // ---------------------------------------------------------------------------------------------- folder
  await section('folder', async () => {
    const r = await page.evaluate(async () => {
      const F = window.__store.folder;
      const { caught } = window.__t;
      const root = await navigator.storage.getDirectory();
      const out = {};
      out.supportedWithHook = F.folderSupported();
      out.beforeRemember = await F.restoreFolder();
      const dir = await F.pickFolder();
      out.pickedHookFolder = await dir.isSameEntry(root);
      await F.rememberFolder(dir);
      const restored = await F.restoreFolder();
      out.restored = restored && {
        name: restored.name, permission: restored.permission, same: await restored.dir.isSameEntry(root),
      };
      out.names = [F.folderName(dir), F.folderName({ name: '견적프로그램' })];
      out.access = await F.requestAccess(dir);
      out.accessAfterPrompt = await F.requestAccess({ queryPermission: async () => 'prompt', requestPermission: async () => 'granted' });
      out.accessRefused = await F.requestAccess({ queryPermission: async () => 'prompt', requestPermission: async () => 'denied' });
      out.accessWithoutClick = await caught(() => F.requestAccess({
        queryPermission: async () => 'prompt',
        requestPermission: async () => { throw new DOMException('User activation is required', 'SecurityError'); },
      }));

      // without the test hook the browser's own folder picker decides
      const hook = window.__SS_QUOTE_TEST__;
      const own = Object.getOwnPropertyDescriptor(window, 'showDirectoryPicker');
      try {
        window.showDirectoryPicker = undefined;
        out.supportedByHookAlone = F.folderSupported();
        delete window.__SS_QUOTE_TEST__;
        let options = null;
        window.showDirectoryPicker = async (o) => { options = o; return root; };
        out.supportedWithPicker = F.folderSupported();
        out.pickedBrowserFolder = await (await F.pickFolder()).isSameEntry(root);
        out.pickerMode = options ? options.mode : null;
        window.showDirectoryPicker = async () => { throw new DOMException('the user closed the picker', 'AbortError'); };
        out.cancelled = await caught(() => F.pickFolder());
        // a double click: the browser refuses a second picker while the first is open
        let release = null;
        let pickers = 0;
        window.showDirectoryPicker = () => {
          pickers += 1;
          if (pickers > 1) return Promise.reject(new DOMException('File picker already active.', 'NotAllowedError'));
          return new Promise((resolve) => { release = resolve; });
        };
        const firstHalf = caught(() => F.pickFolder());
        out.secondHalf = await caught(() => F.pickFolder());
        release(root);
        const chosen = await firstHalf;
        out.firstHalf = chosen.ok && Boolean(chosen.value) && await chosen.value.isSameEntry(root);
        // (after the double click: a picker that is refused on its own is an error again)
        window.showDirectoryPicker = async () => { throw new DOMException('no user gesture', 'SecurityError'); };
        out.refused = await caught(() => F.pickFolder());
        window.showDirectoryPicker = undefined;
        out.supportedWithout = F.folderSupported();
        out.noPicker = await caught(() => F.pickFolder());
      } finally {
        if (own) Object.defineProperty(window, 'showDirectoryPicker', own);
        else delete window.showDirectoryPicker;
        window.__SS_QUOTE_TEST__ = hook;
      }
      return out;
    });
    deep('folderSupported: true with the test hook, also in a browser without a folder picker', [r.supportedWithHook, r.supportedByHookAlone], [true, true]);
    deep('folderSupported: follows showDirectoryPicker without the hook', [r.supportedWithPicker, r.supportedWithout], [true, false]);
    t.equal('pickFolder: returns the folder of the test hook', r.pickedHookFolder, true);
    deep('pickFolder: asks the browser for a read-write folder', [r.pickedBrowserFolder, r.pickerMode], [true, 'readwrite']);
    deep('pickFolder: resolves null when the user closes the picker', r.cancelled, { ok: true, value: null });
    deep('pickFolder: the second half of a double click is no error, and the picker that is open answers the first half', [r.secondHalf, r.firstHalf], [{ ok: true, value: null }, true]);
    rejected('pickFolder: a refused picker is a StoreError "denied"', r.refused, 'denied', MSG_DENIED);
    rejected('pickFolder: a browser without folder access explains itself', r.noPicker, 'unknown');
    t.equal('restoreFolder: null before a folder is remembered', r.beforeRemember, null);
    deep('restoreFolder: the remembered folder with permission "granted"', r.restored, { name: '브라우저 임시 폴더', permission: 'granted', same: true });
    deep('folderName: the folder name, or a Korean label for the nameless browser folder', r.names, ['브라우저 임시 폴더', '견적프로그램']);
    deep('requestAccess: true when granted, false when refused', [r.access, r.accessAfterPrompt, r.accessRefused], [true, true, false]);
    deep('requestAccess: outside a click it resolves false', r.accessWithoutClick, { ok: true, value: false });
  });

  // -------------------------------------------------------------------------------------------- settings
  await section('settings', async () => {
    const r = await page.evaluate(async (settings) => {
      const F = window.__store.folder;
      const dir = await F.pickFolder();
      const out = {};
      out.none = await F.readSettings(dir);
      out.written = await F.writeSettings(dir, settings);
      out.read = await F.readSettings(dir);
      return out;
    }, SETTINGS);
    deep('readSettings: found false while there is no 설정.json', r.none, { found: false });
    t.equal('writeSettings: 설정.json holds JSON with a 1-space indent', ((await t.readFile([SETTINGS_FILE])) || '').toString('utf8'), jsonText(SETTINGS));
    deep('readSettings: found true with the parsed data', r.read, { found: true, data: SETTINGS });

    await t.seedFile([SETTINGS_FILE], '{ "format": "ss-quote-settings", "rates": ');
    const broken = await page.evaluate(async () => {
      const F = window.__store.folder;
      return window.__t.caught(async () => F.readSettings(await F.pickFolder()));
    });
    deep('readSettings: a broken file is reported in Korean, not thrown', broken, {
      ok: true, value: { found: true, error: '설정 파일을 읽지 못했습니다. 파일이 깨졌을 수 있습니다.' },
    });
    await t.seedFile([SETTINGS_FILE], '');
    const emptyFile = await page.evaluate(async () => {
      const F = window.__store.folder;
      return F.readSettings(await F.pickFolder());
    });
    t.check('readSettings: an empty file counts as broken', emptyFile.found === true && typeof emptyFile.error === 'string' && !('data' in emptyFile));
    // a text editor on Windows may put a byte-order mark in front of the text
    await t.seedFile([SETTINGS_FILE], Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(SETTINGS), 'utf8')]));
    const withMark = await page.evaluate(async () => {
      const F = window.__store.folder;
      return F.readSettings(await F.pickFolder());
    });
    deep('readSettings: a byte-order mark in front of the text does not matter', withMark, { found: true, data: SETTINGS });
    await page.evaluate(async (settings) => {
      const F = window.__store.folder;
      await F.writeSettings(await F.pickFolder(), settings);
    }, SETTINGS);
    t.equal('writeSettings: replaces a broken file', ((await t.readFile([SETTINGS_FILE])) || '').toString('utf8'), jsonText(SETTINGS));
  });

  // ----------------------------------------------------------------------------------------- quote files
  const q1 = quote();
  const other = quote({ savedBy: '작성자B', savedAt: '2026-12-03T02:00:00.000Z', price: 310000 });
  const mine = quote({ savedBy: '작성자A', savedAt: '2026-12-03T03:00:00.000Z', price: 320000 });
  let lastStamp = null;

  await section('quote files', async () => {
    const empty = await page.evaluate(async (name) => {
      const F = window.__store.folder;
      const dir = await F.pickFolder();
      return { list: await F.listQuoteFiles(dir), unique: await F.uniqueQuoteName(dir, name) };
    }, NAME);
    deep('listQuoteFiles: empty before the 견적작업 folder exists', empty.list, []);
    t.equal('uniqueQuoteName: a free name stays as it is', empty.unique, NAME);
    t.equal('reading does not create the 견적작업 folder', (await t.listDir()).includes(WORK), false);

    const first = await page.evaluate(async ({ name, q }) => {
      const F = window.__store.folder;
      const dir = await F.pickFolder();
      const written = await F.writeQuoteFile(dir, name, q, { expect: null });
      return { written, list: await F.listQuoteFiles(dir), read: await F.readQuoteFile(dir, name) };
    }, { name: NAME, q: q1 });
    t.equal('writeQuoteFile: a new quote is written', first.written.ok, true);
    t.equal('the work file holds JSON with a 1-space indent and a final newline', ((await t.readFile([WORK, NAME])) || '').toString('utf8'), jsonText(q1));
    const stamp1 = first.written.stamp;
    deep('stamp: savedAt of the quote, size and time of the file', [stamp1.savedAt, stamp1.size, typeof stamp1.lastModified], [q1.meta.savedAt, Buffer.byteLength(jsonText(q1)), 'number']);
    deep('listQuoteFiles shows the file', first.list, [{ name: NAME, lastModified: stamp1.lastModified, size: stamp1.size }]);
    deep('readQuoteFile returns the parsed quote', first.read.data, q1);
    deep('readQuoteFile returns the same stamp', first.read.stamp, stamp1);

    await t.seedFile([WORK, '.숨김.json'], '{}');
    await t.seedFile([WORK, '~$잠금.json'], '{}');
    await t.seedFile([WORK, '메모.txt'], 'x');
    await t.seedFile([WORK, '가상전자(주)_대문자 확장자.JSON'], '{}');
    await t.seedFile([WORK, '폴더.json', '안.json'], '{}');
    await t.seedFile([WORK, '깨진 견적.json'], '{ "format": "ss-quote", "meta": {');
    for (const mark of ['다', '가', '마', '나', '라']) await t.seedFile([WORK, `정렬 ${mark}.json`], '{}');
    const listed = await page.evaluate(async () => {
      const F = window.__store.folder;
      const { caught } = window.__t;
      const dir = await F.pickFolder();
      const names = (await F.listQuoteFiles(dir)).map((f) => f.name);
      const missing = await caught(() => F.readQuoteFile(dir, '없는 견적.json'));
      const broken = await caught(() => F.readQuoteFile(dir, '깨진 견적.json'));
      const work = await (await navigator.storage.getDirectory()).getDirectoryHandle('견적작업');
      const extra = ['.숨김.json', '~$잠금.json', '메모.txt', '가상전자(주)_대문자 확장자.JSON', '폴더.json'];
      for (const name of [...extra, ...names.filter((n) => n.startsWith('정렬 '))]) {
        await work.removeEntry(name, { recursive: true });
      }
      return { names, missing, broken };
    });
    deep(
      'listQuoteFiles: only *.json files, none starting with "." or "~", sorted by name',
      listed.names,
      [
        '가상전자(주)_대문자 확장자.JSON', '깨진 견적.json',
        '정렬 가.json', '정렬 나.json', '정렬 다.json', '정렬 라.json', '정렬 마.json', NAME,
      ],
    );
    rejected('readQuoteFile: a missing file is "gone"', listed.missing, 'gone');
    rejected('readQuoteFile: broken JSON is reported in Korean', listed.broken, 'unknown', '견적 파일을 읽지 못했습니다. 파일이 깨졌을 수 있습니다.');

    const c = await page.evaluate(async ({ name, otherQuote, myQuote, stamp }) => {
      const F = window.__store.folder;
      const { readText } = window.__t;
      const dir = await F.pickFolder();
      const out = {};
      out.asNew = await F.writeQuoteFile(dir, name, myQuote, { expect: null });
      out.diskAfterAsNew = await readText(['견적작업', name]);
      // the second writer: another PC puts its version into the folder
      const theirs = await (await (await dir.getDirectoryHandle('견적작업')).getFileHandle(name)).createWritable();
      await theirs.write(`${JSON.stringify(otherQuote, null, 1)}\n`);
      await theirs.close();
      out.stale = await F.writeQuoteFile(dir, name, myQuote, { expect: stamp });
      out.diskAfterStale = await readText(['견적작업', name]);
      out.forced = await F.writeQuoteFile(dir, name, myQuote, { expect: stamp, force: true });
      out.diskAfterForce = await readText(['견적작업', name]);
      const next = { ...myQuote, meta: { ...myQuote.meta, savedAt: '2026-12-03T04:00:00.000Z' } };
      out.next = await F.writeQuoteFile(dir, name, next, { expect: out.forced.stamp });  // my own following save
      out.nextText = await readText(['견적작업', name]);
      out.overBroken = await F.writeQuoteFile(dir, '깨진 견적.json', myQuote, { expect: { savedAt: '2026-12-03T00:00:00.000Z' } });
      out.newOverBroken = await F.writeQuoteFile(dir, '깨진 견적.json', myQuote);
      return out;
    }, { name: NAME, otherQuote: other, myQuote: mine, stamp: stamp1 });
    deep('conflict is detected: saving as new over an existing file', c.asNew, {
      ok: false, conflict: { exists: true, savedAt: q1.meta.savedAt, savedBy: '작성자A' },
    });
    t.equal('… and the file is left alone', c.diskAfterAsNew, jsonText(q1));
    deep('conflict is detected: a stale stamp names the other writer', c.stale, {
      ok: false, conflict: { savedAt: other.meta.savedAt, savedBy: '작성자B' },
    });
    t.equal('… and the other writer\'s file is left alone', c.diskAfterStale, jsonText(other));
    deep('force overwrites', [c.forced.ok, c.forced.stamp.savedAt, c.diskAfterForce], [true, mine.meta.savedAt, jsonText(mine)]);
    deep('the stamp of a save lets the next save through', [c.next.ok, c.next.stamp.savedAt], [true, '2026-12-03T04:00:00.000Z']);
    deep('a damaged file on disk is a conflict, never a silent overwrite', [c.overBroken, c.newOverBroken], [
      { ok: false, conflict: { savedAt: null, savedBy: null } },
      { ok: false, conflict: { exists: true, savedAt: null, savedBy: null } },
    ]);
    lastStamp = c.next.stamp;

    const d = await page.evaluate(async ({ name, q }) => {
      const F = window.__store.folder;
      const dir = await F.pickFolder();
      const out = {};
      const written = await F.writeQuoteFile(dir, '지울 견적.json', q, { expect: null });
      out.removed = [await F.deleteQuoteFile(dir, '지울 견적.json'), await F.deleteQuoteFile(dir, '지울 견적.json')];
      out.afterDelete = await F.writeQuoteFile(dir, '지울 견적.json', q, { expect: written.stamp });
      out.second = await F.uniqueQuoteName(dir, name);
      await F.writeQuoteFile(dir, out.second, q, { expect: null });
      out.third = await F.uniqueQuoteName(dir, name);
      out.noExtension = await F.uniqueQuoteName(dir, '깨진 견적.json'.replace('.json', ''));
      await F.deleteQuoteFile(dir, out.second);
      await F.deleteQuoteFile(dir, '깨진 견적.json');
      out.names = (await F.listQuoteFiles(dir)).map((f) => f.name);
      return out;
    }, { name: NAME, q: q1 });
    deep('deleteQuoteFile: true when a file was removed, false when there was none', d.removed, [true, false]);
    deep('conflict is detected: the file was deleted since it was opened', d.afterDelete, { ok: false, conflict: { deleted: true } });
    deep('uniqueQuoteName appends " (2)", then " (3)"', [d.second, d.third], [NAME.replace('.json', ' (2).json'), NAME.replace('.json', ' (3).json')]);
    t.equal('uniqueQuoteName: a name without extension that is free stays', d.noExtension, '깨진 견적');
    deep('a refused save creates no file', d.names, [NAME]);
  });

  // ----------------------------------------------------------------------- two tabs on the same quote
  const page2 = t.watch(await t.context.newPage());
  await section('two tabs', async () => {
    await page2.goto(url);
    t.check('second tab loaded', await ready(page2));
    const opened2 = await page2.evaluate(async (name) => {
      const F = window.__store.folder;
      const restored = await F.restoreFolder();                 // the folder the first tab remembered
      window.__opened = await F.readQuoteFile(restored.dir, name);
      return { permission: restored.permission, stamp: window.__opened.stamp };
    }, NAME);
    deep('second tab: restores the same folder and opens the quote', [opened2.permission, opened2.stamp], ['granted', lastStamp]);

    const tabA = quote({ savedBy: '작성자A', savedAt: '2026-12-03T05:00:00.000Z', price: 330000 });
    const tabB = quote({ savedBy: '작성자B', savedAt: '2026-12-03T05:00:30.000Z', price: 340000 });
    const saved1 = await page.evaluate(async ({ name, q, stamp }) => {
      const F = window.__store.folder;
      return F.writeQuoteFile(await F.pickFolder(), name, q, { expect: stamp });
    }, { name: NAME, q: tabA, stamp: lastStamp });
    t.equal('first tab saves', saved1.ok, true);
    const saved2 = await page2.evaluate(async ({ name, q }) => {
      const F = window.__store.folder;
      const restored = await F.restoreFolder();
      return F.writeQuoteFile(restored.dir, name, q, { expect: window.__opened.stamp });
    }, { name: NAME, q: tabB });
    deep('second tab with the stale stamp gets a conflict that names the first tab', saved2, {
      ok: false, conflict: { savedAt: tabA.meta.savedAt, savedBy: '작성자A' },
    });
    t.equal('… and the first tab\'s save is still on disk', ((await t.readFile([WORK, NAME])) || '').toString('utf8'), jsonText(tabA));
    const forced2 = await page2.evaluate(async ({ name, q }) => {
      const F = window.__store.folder;
      const restored = await F.restoreFolder();
      return F.writeQuoteFile(restored.dir, name, q, { expect: window.__opened.stamp, force: true });
    }, { name: NAME, q: tabB });
    const again1 = await page.evaluate(async ({ name, q, stamp }) => {
      const F = window.__store.folder;
      return F.writeQuoteFile(await F.pickFolder(), name, q, { expect: stamp });
    }, { name: NAME, q: tabA, stamp: saved1.stamp });
    deep('after the second tab overwrote, the first tab is the one that is warned', [forced2.ok, again1], [
      true, { ok: false, conflict: { savedAt: tabB.meta.savedAt, savedBy: '작성자B' } },
    ]);
    lastStamp = forced2.stamp;
    deep('second tab: no security-policy violations', await page2.evaluate(() => window.__SS_CSP__ || []), []);
  });

  // --------------------------------------------------------------------- the same tab saving more than once
  await section('own saves', async () => {
    const versions = [331000, 332000, 333000, 334000, 335000, 336000, 337000, 338000, 339000, 340000].map(
      (price, i) => quote({ savedBy: '작성자A', savedAt: `2026-12-03T05:10:0${i}.000Z`, price }),
    );
    const r = await page.evaluate(async ({ name, v, settings }) => {
      const F = window.__store.folder;
      const { caught, overlapping, readText } = window.__t;
      const dir = await F.pickFolder();
      const work = await dir.getDirectoryHandle('견적작업');
      const text = (q) => `${JSON.stringify(q, null, 1)}\n`;
      const onDisk = async (q) => (await readText(['견적작업', name])) === text(q);
      const opened = async () => (await F.readQuoteFile(dir, name)).stamp;
      const out = {};

      // the same save asked for twice (a double click): the second still carries the stamp from before the first
      let stamp = await opened();
      out.twice = [await F.writeQuoteFile(dir, name, v[0], { expect: stamp }), await F.writeQuoteFile(dir, name, v[1], { expect: stamp })];
      out.afterTwice = await onDisk(v[1]);

      // a save that reached the disk while its answer got lost on the way back: saving again is no conflict
      stamp = await opened();
      const realClose = FileSystemWritableFileStream.prototype.close;
      FileSystemWritableFileStream.prototype.close = async function close() {
        await realClose.call(this);
        throw new DOMException('simulated by the test', 'NetworkError');
      };
      try {
        out.lost = await caught(() => F.writeQuoteFile(dir, name, v[2], { expect: stamp }));
      } finally {
        FileSystemWritableFileStream.prototype.close = realClose;
      }
      out.reachedDisk = await onDisk(v[2]);
      out.afterLost = await F.writeQuoteFile(dir, name, v[3], { expect: stamp });

      // an older save of this tab that somebody put back into the folder is somebody's doing: a conflict as ever
      stamp = await opened();
      const fourth = await F.writeQuoteFile(dir, name, v[4], { expect: stamp });
      const fifth = await F.writeQuoteFile(dir, name, v[5], { expect: fourth.stamp });
      const restorer = await (await work.getFileHandle(name)).createWritable();
      await restorer.write(text(v[4]));
      await restorer.close();
      out.putBack = await F.writeQuoteFile(dir, name, v[6], { expect: fifth.stamp });

      // a file without a save time (a damaged one has none) is never taken for an own save, not even after this
      // tab saved a quote that carried none
      const bare = '저장 시각 없는 견적.json';
      const noTime = { ...v[0], meta: { ...v[0].meta, savedAt: undefined } };
      out.bareSaved = (await F.writeQuoteFile(dir, bare, noTime, { expect: null })).ok;
      const breaker = await (await work.getFileHandle(bare)).createWritable();
      await breaker.write('{ "format": "ss-quote", "meta": {');
      await breaker.close();
      out.overDamaged = await F.writeQuoteFile(dir, bare, v[0], { expect: { savedAt: '2026-12-03T00:00:00.000Z' } });
      await work.removeEntry(bare);

      // two saves on their way at the same time go one after the other; the one asked for last is what stays
      // (and what is saved is the quote as it was when the save was asked for, not as it is when its turn comes)
      stamp = await opened();
      out.together = await overlapping(
        () => F.writeQuoteFile(dir, name, v[6], { expect: stamp }),
        () => {
          const editedOn = structuredClone(v[7]);
          const saving = F.writeQuoteFile(dir, name, editedOn, { expect: stamp });
          editedOn.header.project = '저장을 누른 뒤에 고친 공사명';
          editedOn.meta.savedAt = '2026-12-03T05:10:59.000Z';
          return saving;
        },
      );
      out.afterTogether = await onDisk(v[7]);

      // a save that is held up does not hold up the save of another quote
      stamp = await opened();
      const another = '다른 견적.json';
      out.apart = await overlapping(
        () => F.writeQuoteFile(dir, name, v[8], { expect: stamp }),
        () => F.writeQuoteFile(dir, another, v[9], { expect: null }),
        10000, // it does not wait: the check goes on as soon as the other file is opened for writing
      );
      await F.deleteQuoteFile(dir, another);
      out.stamp = await opened();

      // the settings the same way
      out.settingsTogether = await overlapping(
        () => F.writeSettings(dir, { ...settings, approver: '먼저 누른 저장' }),
        () => {
          const editedOn = { ...settings, approver: '나중에 누른 저장' };
          const saving = F.writeSettings(dir, editedOn);
          editedOn.approver = '저장을 누른 뒤에 고친 이름';
          return saving;
        },
      );
      out.settingsAfter = (await F.readSettings(dir)).data.approver;
      await F.writeSettings(dir, settings);
      return out;
    }, { name: NAME, v: versions, settings: SETTINGS });
    const savedAs = (q) => ({ ok: true, savedAt: q.meta.savedAt });
    const brief = (result) => (result && result.ok ? { ok: true, savedAt: result.stamp.savedAt } : result);
    const briefly = (outcome) => (outcome && outcome.ok ? brief(outcome.value) : outcome);
    deep('a save asked for twice (a double click) is no conflict with oneself', [r.twice.map(brief), r.afterTwice], [
      [savedAs(versions[0]), savedAs(versions[1])], true,
    ]);
    rejected('a save whose answer gets lost on the way back is reported as failed', r.lost, 'unknown');
    deep('… and saving again is no conflict with what did reach the disk', [r.reachedDisk, brief(r.afterLost)], [true, savedAs(versions[3])]);
    deep('an older save of this tab that somebody put back is a conflict as ever', r.putBack, {
      ok: false, conflict: { savedAt: versions[4].meta.savedAt, savedBy: '작성자A' },
    });
    deep('a damaged file is a conflict also after this tab saved a quote without a save time', [r.bareSaved, r.overDamaged], [
      true, { ok: false, conflict: { savedAt: null, savedBy: null } },
    ]);
    deep('two saves of one quote on their way at the same time go one after the other', [r.together.writersMeanwhile, r.together.outcomes.map(briefly)], [
      1, [savedAs(versions[6]), savedAs(versions[7])],
    ]);
    t.equal('… and the one asked for last is what stays on disk', r.afterTogether, true);
    deep('a save that is held up does not hold up the save of another quote', [r.apart.writersMeanwhile, r.apart.outcomes.map(briefly)], [
      2, [savedAs(versions[8]), savedAs(versions[9])],
    ]);
    deep('two saves of the settings at the same time: the one asked for last stays', [r.settingsTogether.writersMeanwhile, r.settingsTogether.outcomes.map((o) => o.ok), r.settingsAfter], [
      1, [true, true], '나중에 누른 저장',
    ]);
    lastStamp = r.stamp;
  });

  // ------------------------------------------------------------------------- storage that fails mid-way
  await section('failures', async () => {
    const newer = quote({ savedBy: '작성자A', savedAt: '2026-12-03T06:00:00.000Z', price: 350000 });
    const r = await page.evaluate(async ({ name, q }) => {
      const F = window.__store.folder;
      const D = window.__store.draft;
      const { caught, failing, readText } = window.__t;
      const dir = await F.pickFolder();
      const out = {};
      const base = await F.readQuoteFile(dir, name);
      out.before = await readText(['견적작업', name]);
      const key = D.draftKey(q.id, name);
      await D.saveDraft(key, q, { baseSavedAt: base.stamp.savedAt, fileName: name }); // what the editor keeps
      const save = () => caught(() => F.writeQuoteFile(dir, name, q, { expect: base.stamp }));
      out.lockedAtOpen = await failing(FileSystemFileHandle.prototype, 'createWritable', 'NoModificationAllowedError', save);
      out.lockedAtClose = await failing(FileSystemWritableFileStream.prototype, 'close', 'NoModificationAllowedError', save);
      out.lockedOtherName = await failing(FileSystemWritableFileStream.prototype, 'close', 'InvalidModificationError', save);
      out.full = await failing(FileSystemWritableFileStream.prototype, 'write', 'QuotaExceededError', save);
      out.afterFailures = await readText(['견적작업', name]);
      out.draft = await D.loadDraft(key);
      out.newFile = await failing(FileSystemWritableFileStream.prototype, 'write', 'QuotaExceededError',
        () => caught(() => F.writeQuoteFile(dir, '새 견적.json', q, { expect: null })));
      out.namesAfterNewFile = (await F.listQuoteFiles(dir)).map((f) => f.name);
      // another PC saves a quote under the same new name at the very moment this save fails: its file stays
      const theirText = '{"meta":{"savedAt":"2026-12-03T07:00:00.000Z","savedBy":"작성자B"}}';
      const realWrite = FileSystemWritableFileStream.prototype.write;
      FileSystemWritableFileStream.prototype.write = async function write() {
        FileSystemWritableFileStream.prototype.write = realWrite;
        const work = await (await navigator.storage.getDirectory()).getDirectoryHandle('견적작업');
        const theirs = await (await work.getFileHandle('겹친 견적.json')).createWritable();
        await theirs.write(theirText);
        await theirs.close();
        throw new DOMException('simulated by the test', 'QuotaExceededError');
      };
      try {
        out.raced = await caught(() => F.writeQuoteFile(dir, '겹친 견적.json', q, { expect: null }));
      } finally {
        FileSystemWritableFileStream.prototype.write = realWrite;
      }
      out.racedKept = (await readText(['견적작업', '겹친 견적.json'])) === theirText;
      await F.deleteQuoteFile(dir, '겹친 견적.json');
      out.denied = await failing(FileSystemDirectoryHandle.prototype, 'getDirectoryHandle', 'NotAllowedError', save);
      out.deniedRead = await failing(FileSystemDirectoryHandle.prototype, 'getFileHandle', 'SecurityError', () => caught(() => F.readSettings(dir)));
      out.deniedList = await failing(FileSystemDirectoryHandle.prototype, 'getDirectoryHandle', 'NotAllowedError', () => caught(() => F.listQuoteFiles(dir)));
      out.unlisted = await failing(FileSystemFileHandle.prototype, 'getFile', 'NotReadableError', () => caught(() => F.readQuoteFile(dir, name)));
      out.settingsLocked = await failing(FileSystemWritableFileStream.prototype, 'close', 'NoModificationAllowedError',
        () => caught(() => F.writeSettings(dir, { broken: true })));
      out.settingsAfter = await F.readSettings(dir);
      out.retry = await F.writeQuoteFile(dir, name, q, { expect: base.stamp });
      out.afterRetry = await readText(['견적작업', name]);
      return out;
    }, { name: NAME, q: newer });
    rejected('locked file reports "locked" (the browser refuses the writer)', r.lockedAtOpen, 'locked', MSG_LOCKED);
    rejected('locked file reports "locked" (the browser refuses to put the new content in place)', r.lockedAtClose, 'locked', MSG_LOCKED);
    rejected('InvalidModificationError is "locked" too', r.lockedOtherName, 'locked', MSG_LOCKED);
    t.equal('the browser error is kept as the cause', r.lockedAtOpen.cause, 'NoModificationAllowedError');
    rejected('a full disk reports "quota"', r.full, 'quota');
    t.equal('a failed save leaves the old file as it was', r.afterFailures, r.before);
    deep('draft survives failed save', r.draft && [r.draft.quote, r.draft.baseSavedAt], [newer, lastStamp.savedAt]);
    rejected('a new file that cannot be written reports the error', r.newFile, 'quota');
    deep('… and leaves no empty file behind', r.namesAfterNewFile, [NAME]);
    rejected('a new file that fails while another PC saves the same name reports the error', r.raced, 'quota');
    t.equal('… and the other PC\'s file is not taken for the empty leftover', r.racedKept, true);
    rejected('a revoked permission reports "denied" on save', r.denied, 'denied', MSG_DENIED);
    rejected('… on reading the settings', r.deniedRead, 'denied', MSG_DENIED);
    rejected('… on listing', r.deniedList, 'denied', MSG_DENIED);
    rejected('any other browser error is a StoreError "unknown" with a Korean message', r.unlisted, 'unknown');
    rejected('writeSettings: a locked 설정.json reports "locked"', r.settingsLocked, 'locked', MSG_LOCKED);
    deep('… and keeps the old settings', r.settingsAfter, { found: true, data: SETTINGS });
    deep('after the failures the same save goes through', [r.retry.ok, r.afterRetry], [true, jsonText(newer)]);

    const gone = await page.evaluate(async (settings) => {
      const F = window.__store.folder;
      const { caught } = window.__t;
      const root = await navigator.storage.getDirectory();
      const moved = await root.getDirectoryHandle('옮겨질 폴더', { create: true });
      await F.writeSettings(moved, settings);
      const out = { before: (await F.readSettings(moved)).found };
      await root.removeEntry('옮겨질 폴더', { recursive: true });   // the share went offline / the folder was moved
      out.settings = await caught(() => F.readSettings(moved));
      out.list = await caught(() => F.listQuoteFiles(moved));
      out.catalog = await caught(() => F.readCatalogBytes(moved));
      out.read = await caught(() => F.readQuoteFile(moved, 'a.json'));
      out.unique = await caught(() => F.uniqueQuoteName(moved, 'a.json'));
      out.writeSettings = await caught(() => F.writeSettings(moved, settings));
      out.writeQuote = await caught(() => F.writeQuoteFile(moved, 'a.json', { id: 'x', meta: {} }, { expect: null }));
      out.writeCatalog = await caught(() => F.writeCatalogBytes(moved, new Uint8Array([1])));
      out.rootNames = [];
      for await (const name of root.keys()) out.rootNames.push(name);
      return out;
    }, SETTINGS);
    t.equal('a living folder reads its settings', gone.before, true);
    rejected('a folder that is gone is "gone", not "no settings yet"', gone.settings, 'gone');
    rejected('… not "no quotes"', gone.list, 'gone');
    rejected('… not "no catalogue"', gone.catalog, 'gone');
    rejected('… readQuoteFile', gone.read, 'gone');
    rejected('… uniqueQuoteName', gone.unique, 'gone');
    rejected('… writeSettings', gone.writeSettings, 'gone');
    rejected('… writeQuoteFile', gone.writeQuote, 'gone');
    rejected('… writeCatalogBytes', gone.writeCatalog, 'gone');
    t.equal('nothing was created in its place', gone.rootNames.includes('옮겨질 폴더'), false);
  });

  // ------------------------------------------------------------------------------------------- catalogue
  await section('catalogue', async () => {
    const v1 = [80, 75, 3, 4, 1, 0, 255];
    const v2 = [80, 75, 3, 4, 2, 0, 254, 7];
    const a = await page.evaluate(async (bytes) => {
      const F = window.__store.folder;
      const dir = await F.pickFolder();
      const out = { none: await F.readCatalogBytes(dir) };
      const part = new Uint8Array([9, 9, ...bytes, 9]).subarray(2, 2 + bytes.length);   // bytes that sit inside a larger buffer
      out.written = await F.writeCatalogBytes(dir, part);
      const read = await F.readCatalogBytes(dir);
      out.read = { isBytes: read instanceof Uint8Array, bytes: Array.from(read) };
      return out;
    }, v1);
    t.equal('readCatalogBytes: null while there is no 품목단가표.xlsx', a.none, null);
    deep('catalog bytes round trip', a.read, { isBytes: true, bytes: v1 });
    t.equal('the first write makes no backup', (await t.listDir()).includes(CATALOG_BACKUP), false);
    const b = await page.evaluate(async (bytes) => {
      const F = window.__store.folder;
      const { caught, failing } = window.__t;
      const dir = await F.pickFolder();
      const out = {};
      await F.writeCatalogBytes(dir, new Uint8Array(bytes).buffer);   // an ArrayBuffer is taken as well
      out.read = Array.from(await F.readCatalogBytes(dir));
      out.locked = await failing(FileSystemWritableFileStream.prototype, 'close', 'NoModificationAllowedError',
        () => caught(() => F.writeCatalogBytes(dir, new Uint8Array([9, 9, 9]))));
      out.afterLocked = Array.from(await F.readCatalogBytes(dir));
      return out;
    }, v2);
    deep('the second write replaces the catalogue', b.read, v2);
    deep('the backup file exists after the second write and holds the previous bytes', Array.from((await t.readFile([CATALOG_BACKUP])) || []), v1);
    rejected('a catalogue open in Excel reports "locked"', b.locked, 'locked', MSG_LOCKED);
    deep('… and both files stay as they were', [b.afterLocked, Array.from((await t.readFile([CATALOG_BACKUP])) || [])], [v2, v1]);

    // the same catalogue again (a double click on the button that saves it): nothing is written, so the backup
    // keeps the last version that was different
    const again = await page.evaluate(async ({ bytes, previous, backupName }) => {
      const F = window.__store.folder;
      const { caught, failing } = window.__t;
      const dir = await F.pickFolder();
      const out = {};
      // (were anything written, the simulated lock would make the call fail)
      out.outcome = await failing(FileSystemFileHandle.prototype, 'createWritable', 'NoModificationAllowedError',
        () => caught(() => F.writeCatalogBytes(dir, new Uint8Array([7, ...bytes]).subarray(1))));
      await caught(() => F.writeCatalogBytes(dir, new Uint8Array(bytes)));   // and once more without the lock
      out.read = Array.from(await F.readCatalogBytes(dir));
      out.backup = Array.from(new Uint8Array(await (await (await dir.getFileHandle(backupName)).getFile()).arrayBuffer()));
      // "the same" means every byte: a catalogue that only begins like the one on disk, or differs in its last
      // or its first byte, is a new one
      await F.writeCatalogBytes(dir, new Uint8Array([...bytes, 9]));
      out.longer = Array.from(await F.readCatalogBytes(dir));
      await F.writeCatalogBytes(dir, new Uint8Array([...bytes, 8]));
      out.lastByte = Array.from(await F.readCatalogBytes(dir));
      await F.writeCatalogBytes(dir, new Uint8Array([81, ...bytes.slice(1), 8]));
      out.firstByte = Array.from(await F.readCatalogBytes(dir));
      // (back to the two files the checks below expect)
      await F.writeCatalogBytes(dir, new Uint8Array(previous));
      await F.writeCatalogBytes(dir, new Uint8Array(bytes));
      return out;
    }, { bytes: v2, previous: v1, backupName: CATALOG_BACKUP });
    deep('the same catalogue again is not written a second time', [again.outcome.ok, again.read], [true, v2]);
    deep('… so the backup keeps the last version that was different', again.backup, v1);
    deep('a catalogue that only goes on longer than the one on disk, or differs in a single byte, is written', [again.longer, again.lastByte, again.firstByte], [
      [...v2, 9], [...v2, 8], [81, ...v2.slice(1), 8],
    ]);
    deep('(the catalogue and its backup are as before)', [Array.from((await t.readFile([CATALOG])) || []), Array.from((await t.readFile([CATALOG_BACKUP])) || [])], [v2, v1]);

    // a catalogue that some accident left empty is not worth keeping: the last good copy stays where it is
    const c = await page.evaluate(async ({ fileName, bytes }) => {
      const F = window.__store.folder;
      const dir = await F.pickFolder();
      const emptied = await (await dir.getFileHandle(fileName)).createWritable();
      await emptied.close();   // the catalogue is now a file of 0 bytes
      const out = { emptied: Array.from(await F.readCatalogBytes(dir)) };
      await F.writeCatalogBytes(dir, new Uint8Array(bytes));
      out.read = Array.from(await F.readCatalogBytes(dir));
      return out;
    }, { fileName: CATALOG, bytes: v2 });
    deep('an emptied catalogue is written anew', [c.emptied, c.read], [[], v2]);
    deep('… and the empty file does not take the place of the last good copy', Array.from((await t.readFile([CATALOG_BACKUP])) || []), v1);

    // two saves of the catalogue on their way at the same time go one after the other
    const both = await page.evaluate(async ({ bytes, previous, backupName }) => {
      const F = window.__store.folder;
      const dir = await F.pickFolder();
      const out = await window.__t.overlapping(
        () => F.writeCatalogBytes(dir, new Uint8Array([...bytes, 1])),
        () => F.writeCatalogBytes(dir, new Uint8Array([...bytes, 2])),
      );
      out.read = Array.from(await F.readCatalogBytes(dir));
      out.backup = Array.from(new Uint8Array(await (await (await dir.getFileHandle(backupName)).getFile()).arrayBuffer()));
      // (back to the two files the checks below expect)
      await F.writeCatalogBytes(dir, new Uint8Array(previous));
      await F.writeCatalogBytes(dir, new Uint8Array(bytes));
      return out;
    }, { bytes: v2, previous: v1, backupName: CATALOG_BACKUP });
    deep('two saves of the catalogue at the same time: the one asked for last stays, with the earlier one as its backup', [
      both.writersMeanwhile, both.outcomes.map((o) => o.ok), both.read, both.backup,
    ], [1, [true, true], [...v2, 2], [...v2, 1]]);
    deep('the folder holds exactly the agreed names', await t.listDir(), [WORK, SETTINGS_FILE, CATALOG, CATALOG_BACKUP].sort());
  });

  // ------------------------------------------------------------------------------------------ odd files
  await section('odd files', async () => {
    const r = await page.evaluate(async ({ name, q }) => {
      const F = window.__store.folder;
      const { caught } = window.__t;
      const dir = await F.pickFolder();
      const work = await (await navigator.storage.getDirectory()).getDirectoryHandle('견적작업');
      const out = {};

      await work.getDirectoryHandle('폴더 이름.json', { create: true });
      out.nameOfAFolder = await F.uniqueQuoteName(dir, '폴더 이름.json');
      await work.removeEntry('폴더 이름.json');

      // a *.json far too large to be a quote is not parsed at all
      const big = new Uint8Array(20_000_001).fill(32);
      big.set(new TextEncoder().encode('{"meta":{"savedAt":"2026-12-03T00:00:00.000Z","savedBy":"작성자B"}}'));
      const bigHandle = await work.getFileHandle('너무 큰 파일.json', { create: true });
      const bigWriter = await bigHandle.createWritable();
      await bigWriter.write(big);
      await bigWriter.close();
      out.bigRead = await caught(() => F.readQuoteFile(dir, '너무 큰 파일.json'));
      out.bigListed = (await F.listQuoteFiles(dir)).filter((f) => f.name === '너무 큰 파일.json').map((f) => f.size);
      out.bigSave = await F.writeQuoteFile(dir, '너무 큰 파일.json', q, { expect: null });
      await work.removeEntry('너무 큰 파일.json');

      // a file that vanishes between the listing and the look at it
      const kept = await F.writeQuoteFile(dir, '남는 견적.json', q, { expect: null });
      const realGetFile = FileSystemFileHandle.prototype.getFile;
      FileSystemFileHandle.prototype.getFile = function getFile() {
        return this.name === name ? Promise.reject(new DOMException('simulated by the test', 'NotFoundError')) : realGetFile.call(this);
      };
      try {
        out.vanished = (await F.listQuoteFiles(dir)).map((f) => f.name);
      } finally {
        FileSystemFileHandle.prototype.getFile = realGetFile;
      }

      // the browser reports success but the file on disk is shorter than what was written
      const realWrite = FileSystemWritableFileStream.prototype.write;
      FileSystemWritableFileStream.prototype.write = function write(data) {
        return realWrite.call(this, data.subarray(0, data.byteLength - 7));
      };
      try {
        out.shortWrite = await caught(() => F.writeQuoteFile(dir, '남는 견적.json', q, { expect: kept.stamp }));
      } finally {
        FileSystemWritableFileStream.prototype.write = realWrite;
      }
      out.afterShortWrite = await F.writeQuoteFile(dir, '남는 견적.json', q, { expect: kept.stamp });
      out.repaired = (await F.writeQuoteFile(dir, '남는 견적.json', q, { expect: kept.stamp, force: true })).ok;
      out.readBack = (await F.readQuoteFile(dir, '남는 견적.json')).data.id;
      await F.deleteQuoteFile(dir, '남는 견적.json');

      // what is no quote, no settings and no workbook is never written
      out.nothing = await caught(() => F.writeQuoteFile(dir, '빈 견적.json', undefined, { expect: null }));
      const quoteBefore = await window.__t.readText(['견적작업', name]);
      out.notAQuote = [];
      for (const junk of [null, '글자', 42, true, [q]]) {
        out.notAQuote.push(await caught(() => F.writeQuoteFile(dir, '빈 견적.json', junk, { expect: null })));
        out.notAQuote.push(await caught(() => F.writeQuoteFile(dir, name, junk, { force: true })));
        out.notAQuote.push(await caught(() => F.writeSettings(dir, junk)));
      }
      out.quoteKept = quoteBefore !== null && (await window.__t.readText(['견적작업', name])) === quoteBefore;
      out.settingsKept = await F.readSettings(dir);
      out.noBytes = await caught(() => F.writeCatalogBytes(dir, undefined));
      out.emptyBytes = await caught(() => F.writeCatalogBytes(dir, new Uint8Array(0)));
      out.textForBytes = await caught(() => F.writeCatalogBytes(dir, 'PK'));
      out.catalogKept = Array.from(await F.readCatalogBytes(dir));
      out.names = (await F.listQuoteFiles(dir)).map((f) => f.name);
      return out;
    }, { name: NAME, q: q1 });
    t.equal('uniqueQuoteName: a folder that has the name counts as taken', r.nameOfAFolder, '폴더 이름 (2).json');
    rejected('a *.json far too large to be a quote is refused without parsing', r.bigRead, 'unknown', '견적 파일을 읽지 못했습니다. 파일이 깨졌을 수 있습니다.');
    deep('… it is still listed, and saving over it is a conflict', [r.bigListed, r.bigSave], [[20000001], { ok: false, conflict: { exists: true, savedAt: null, savedBy: null } }]);
    deep('listQuoteFiles leaves out a file that vanished meanwhile', r.vanished, ['남는 견적.json']);
    rejected('a save the disk did not take completely is reported', r.shortWrite, 'unknown', '저장한 파일을 확인하지 못했습니다. 다시 저장하세요.');
    deep('… the damaged file is then a conflict, and force repairs it', [r.afterShortWrite, r.repaired, r.readBack], [
      { ok: false, conflict: { savedAt: null, savedBy: null } }, true, q1.id,
    ]);
    rejected('writeQuoteFile: nothing to save is refused', r.nothing, 'unknown', MSG_NOTHING);
    t.check('writeQuoteFile / writeSettings: null, a text, a number, true and a list are refused the same way', r.notAQuote.length === 15 && r.notAQuote.every(refusedAsNothing), JSON.stringify(r.notAQuote));
    deep('… and the quote and the settings on disk stay as they were', [r.quoteKept, r.settingsKept], [true, { found: true, data: SETTINGS }]);
    rejected('writeCatalogBytes: nothing to save is refused', r.noBytes, 'unknown', MSG_NOTHING);
    t.check('writeCatalogBytes: no bytes at all and a text are refused the same way', [r.emptyBytes, r.textForBytes].every(refusedAsNothing), JSON.stringify([r.emptyBytes, r.textForBytes]));
    deep('… and the catalogue and its backup stay as they were', [r.catalogKept, Array.from((await t.readFile([CATALOG_BACKUP])) || [])], [[80, 75, 3, 4, 2, 0, 254, 7], [80, 75, 3, 4, 1, 0, 255]]);
    deep('… and none of this leaves a file behind', [r.names, (await t.listDir()).sort()], [[NAME], [WORK, SETTINGS_FILE, CATALOG, CATALOG_BACKUP].sort()]);
  });

  // ---------------------------------------------------------------------------------------------- drafts
  const draftA = quote({ id: 'q-draft-a', project: '초안 가' });
  const draftB = quote({ id: 'q-draft-b', project: '초안 나', savedAt: null, savedBy: '' });
  const DRAFT_A_FILE = '테스트산업(주)_초안 가.json';
  const DRAFT_A_KEY = `${draftA.id}|${DRAFT_A_FILE}`;
  await section('drafts', async () => {
    const r = await page.evaluate(async ({ a, b, fileA }) => {
      const D = window.__store.draft;
      const { caught } = window.__t;
      for (const d of await D.listDrafts()) await D.clearDraft(d.key);
      const out = {};
      out.keys = [D.draftKey('q1'), D.draftKey('q1', null), D.draftKey('q1', ''), D.draftKey('q1', '가.json')];
      const keyA = D.draftKey(a.id, fileA);
      const keyB = D.draftKey(b.id);
      out.none = [await D.loadDraft('없는-id'), await D.listDrafts()];
      const t0 = Date.now();
      await D.saveDraft(keyA, a, { baseSavedAt: '2026-12-03T01:00:00.000Z', fileName: fileA, tab: 'tab-1' });
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      await D.saveDraft(keyB, b, { tab: 'tab-2', mode: 'files' });
      const t1 = Date.now();
      out.a = await D.loadDraft(keyA);
      out.b = await D.loadDraft(keyB);
      out.atWithinRun = [out.a.at, out.b.at].every((at) => typeof at === 'string' && Date.parse(at) >= t0 && Date.parse(at) <= t1 && new Date(at).toISOString() === at);
      out.list = await D.listDrafts();
      await D.saveDraft(keyA, { ...a, header: { ...a.header, project: '초안 가 (고침)' } }, {
        baseSavedAt: '2026-12-03T01:00:00.000Z', fileName: fileA, tab: 'tab-1',
      });
      out.replaced = [(await D.loadDraft(keyA)).quote.header.project, (await D.listDrafts()).length];
      out.otherTab = [await D.clearDraft(keyB, { tab: 'tab-1' }), Boolean(await D.loadDraft(keyB))];
      out.ownTab = [await D.clearDraft(keyB, { tab: 'tab-2' }), await D.loadDraft(keyB)];
      await D.saveDraft(keyB, b, { at: '2026-12-01T00:00:00.000Z' });
      out.givenAt = (await D.loadDraft(keyB)).at;
      out.anyTab = [await D.clearDraft(keyB), await D.clearDraft('없는-id')];
      out.afterClear = [await D.loadDraft(keyB), (await D.listDrafts()).map((d) => d.key)];
      out.noId = await caught(() => D.saveDraft('x', { header: {} }));
      out.noKey = await caught(() => D.saveDraft('', a));
      return out;
    }, { a: draftA, b: draftB, fileA: DRAFT_A_FILE });
    deep('draftKey: the quote id, with the file name when there is one', r.keys, ['q1', 'q1', 'q1', 'q1|가.json']);
    deep('loadDraft: null without a draft, listDrafts: empty', r.none, [null, []]);
    deep('saveDraft / loadDraft keep the quote, its base, its file, the window and the mode',
      [r.a.key, r.a.quote, r.a.baseSavedAt, r.a.fileName, r.a.tab, r.a.mode],
      [DRAFT_A_KEY, draftA, '2026-12-03T01:00:00.000Z', DRAFT_A_FILE, 'tab-1', 'folder']);
    deep('… also for a quote without a file kept in files mode',
      [r.b.key, r.b.quote, r.b.baseSavedAt, r.b.fileName, r.b.tab, r.b.mode], [draftB.id, draftB, null, null, 'tab-2', 'files']);
    t.equal('a draft carries the time it was kept (ISO)', r.atWithinRun, true);
    deep('listDrafts: key, id, file, project, customer, time and mode, newest first', r.list, [
      { key: draftB.id, id: draftB.id, fileName: null, project: '초안 나', customer: '테스트산업(주)', at: r.b.at, mode: 'files' },
      { key: DRAFT_A_KEY, id: draftA.id, fileName: DRAFT_A_FILE, project: '초안 가', customer: '테스트산업(주)', at: r.a.at, mode: 'folder' },
    ]);
    deep('a newer draft replaces the older one under the same key', r.replaced, ['초안 가 (고침)', 2]);
    deep('clearDraft for another window leaves the draft', r.otherTab, [false, true]);
    deep('clearDraft for its own window drops it', r.ownTab, [true, null]);
    t.equal('saveDraft keeps a given time', r.givenAt, '2026-12-01T00:00:00.000Z');
    deep('clearDraft without a window drops any draft; none there: false', r.anyTab, [true, false]);
    deep('clearDraft removes one draft', r.afterClear, [null, [DRAFT_A_KEY]]);
    rejected('saveDraft: a quote without id is refused', r.noId, 'unknown');
    rejected('saveDraft: an empty key is refused', r.noKey, 'unknown');
  });

  // ------------------------------------------------------------------------------------------------ seal
  await section('seal', async () => {
    const r = await page.evaluate(async () => {
      const { saveSeal, loadSeal, clearSeal } = window.__store.seal;
      const { caught, picture, pngInfo, pixel } = window.__t;
      await clearSeal();
      const out = { none: await loadSeal() };
      out.saved = await saveSeal({ bytes: await picture({ w: 1200, h: 800 }), mime: 'image/png' });
      const wide = await loadSeal();
      out.wide = { mime: wide.mime, w: wide.w, h: wide.h, isBytes: wide.bytes instanceof Uint8Array, info: pngInfo(wide.bytes) };
      out.corner = await pixel(wide.bytes, 0, 0);
      out.centre = await pixel(wide.bytes, 300, 200);
      out.small = await saveSeal({ bytes: await picture({ w: 120, h: 60 }), mime: 'image/png' });
      out.smallInfo = pngInfo((await loadSeal()).bytes);
      out.tall = await saveSeal({ bytes: await picture({ w: 300, h: 900, type: 'image/jpeg' }), mime: 'image/jpeg' });
      const tall = await loadSeal();
      out.tallLoaded = { mime: tall.mime, w: tall.w, h: tall.h, info: pngInfo(tall.bytes) };
      out.notAPicture = await caught(() => saveSeal({ bytes: new TextEncoder().encode('그림이 아닌 글자'), mime: 'image/png' }));
      out.nothing = await caught(() => saveSeal({}));
      out.keptAfterFailure = (await loadSeal()).h;
      await clearSeal();
      out.cleared = await loadSeal();
      await saveSeal({ bytes: await picture({ w: 1200, h: 800 }), mime: 'image/png' });   // stays for the reload check
      return out;
    });
    t.equal('loadSeal: null while no seal is kept', r.none, null);
    deep('saveSeal: a 1200 x 800 picture is scaled to 600 x 400', r.saved, { w: 600, h: 400 });
    deep('seal save/load returns a PNG with the right dimensions', r.wide, { mime: 'image/png', w: 600, h: 400, isBytes: true, info: { png: true, w: 600, h: 400 } });
    t.check('the transparent ground stays transparent, the mark stays red', r.corner[3] === 0 && r.centre[3] === 255 && r.centre[0] > 150 && r.centre[1] < 90, JSON.stringify([r.corner, r.centre]));
    deep('a small picture keeps its size', [r.small, r.smallInfo], [{ w: 120, h: 60 }, { png: true, w: 120, h: 60 }]);
    deep('a tall JPEG becomes a 200 x 600 PNG', [r.tall, r.tallLoaded], [{ w: 200, h: 600 }, { mime: 'image/png', w: 200, h: 600, info: { png: true, w: 200, h: 600 } }]);
    rejected('saveSeal: bytes that are no picture are refused in Korean', r.notAPicture, 'unknown', '그림 파일을 읽지 못했습니다.');
    rejected('saveSeal: nothing to save is refused the same way', r.nothing, 'unknown', '그림 파일을 읽지 못했습니다.');
    t.equal('a refused picture leaves the kept seal alone', r.keptAfterFailure, 600);
    t.equal('clearSeal removes it', r.cleared, null);
  });

  // ------------------------------------------------------------------- where the browser keeps all this
  await section('browser database', async () => {
    const r = await page.evaluate(async (draftKey) => {
      const answer = (request) => new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const db = await answer(indexedDB.open('ss-quote'));
      try {
        const out = { version: db.version, stores: Array.from(db.objectStoreNames), keys: null, draftFields: null };
        if (out.stores.includes('kv')) {
          const store = db.transaction('kv', 'readonly').objectStore('kv');
          out.keys = await answer(store.getAllKeys());
          const draft = await answer(store.get(`draft:${draftKey}`));
          out.draftFields = draft && typeof draft === 'object' ? Object.keys(draft).sort() : null;
        }
        return out;
      } finally {
        db.close();
      }
    }, DRAFT_A_KEY);
    deep('the browser database is "ss-quote" with the one object store "kv"', [r.version, r.stores], [1, ['kv']]);
    deep('it holds the folder, the seal and each draft under "draft:<quote id>|<file>"', r.keys, [`draft:${DRAFT_A_KEY}`, 'folder', 'seal']);
    deep('a draft is kept as { quote, baseSavedAt, at, fileName, tab, mode }', r.draftFields, ['at', 'baseSavedAt', 'fileName', 'mode', 'quote', 'tab']);
  });

  // --------------------------------------------------------------------------------------------- session
  await section('session', async () => {
    const r = await page.evaluate(() => {
      const S = window.__store.session;
      const out = {};
      out.atFirst = [S.getUserName(), S.getPref('unit', 'fallback')];
      out.trimmed = [S.setUserName('  작성자A \n'), S.getUserName(), localStorage.getItem('ss-quote:user')];
      S.setPref('unit', 1000);
      S.setPref('panel', { open: true, tabs: ['cost'] });
      S.setPref('flag', false);
      out.kept = [S.getUserName(), S.getPref('unit', 1), S.getPref('panel', null), S.getPref('flag', true)];
      S.setPref('flag', undefined);
      out.removed = S.getPref('flag', 'fallback');
      const proto = Storage.prototype;
      const { setItem, getItem, removeItem } = proto;
      proto.setItem = () => { throw new DOMException('simulated by the test', 'QuotaExceededError'); };
      try {
        S.setUserName('작성자B');
        S.setPref('unit', 1);
        out.whileWritesFail = [S.getUserName(), S.getPref('unit', 0)];
        proto.getItem = () => { throw new DOMException('simulated by the test', 'SecurityError'); };
        proto.removeItem = () => { throw new DOMException('simulated by the test', 'SecurityError'); };
        S.setPref('panel', undefined);
        out.whileAllFails = [S.getUserName(), S.getPref('unit', 0), S.getPref('panel', 'fallback'), S.getPref('없는값', 'fallback')];
      } finally {
        proto.setItem = setItem;
        proto.getItem = getItem;
        proto.removeItem = removeItem;
      }
      S.setUserName('작성자A');
      S.setPref('unit', 1000);
      out.afterRecovery = [S.getUserName(), S.getPref('unit', 0)];
      return out;
    });
    deep('session: empty name and the fallback at first', r.atFirst, ['', 'fallback']);
    deep('session: the name is kept without the spaces around it', r.trimmed, ['작성자A', '작성자A', '작성자A']);
    deep('session: name and preferences are kept with their types', r.kept, ['작성자A', 1000, { open: true, tabs: ['cost'] }, false]);
    t.equal('session: undefined removes a preference', r.removed, 'fallback');
    deep('session: memory takes over while localStorage refuses writes', r.whileWritesFail, ['작성자B', 1]);
    deep('session: … and while it refuses everything', r.whileAllFails, ['작성자B', 1, 'fallback', 'fallback']);
    deep('session: back on localStorage afterwards', r.afterRecovery, ['작성자A', 1000]);
  });

  // ----------------------------------------------------------------------------------------------- files
  await section('files', async () => {
    const arm = (options) => page.evaluate((o) => {
      window.__t.onClick(async () => {
        const list = await window.__store.files.openFiles(o);
        return list.map((f) => ({ name: f.name, isBytes: f.bytes instanceof Uint8Array, bytes: Array.from(f.bytes) }));
      });
    }, options);
    const inputs = () => page.evaluate(() => document.querySelectorAll('input[type="file"]').length);

    const jsonBytes = Buffer.from(jsonText(q1), 'utf8');
    await arm({ accept: '.json', multiple: false });
    const [one] = await Promise.all([page.waitForEvent('filechooser'), page.click('#gesture')]);
    deep('openFiles: one file, the accept filter reaches the chooser', [one.isMultiple(), await one.element().getAttribute('accept')], [false, '.json']);
    await one.setFiles([{ name: NAME, mimeType: 'application/json', buffer: jsonBytes }]);
    deep('openFiles with a file chooser returns the name and the bytes', await kept(), {
      ok: true, value: [{ name: NAME, isBytes: true, bytes: Array.from(jsonBytes) }],
    });
    t.equal('openFiles: the temporary input is removed', await inputs(), 0);

    const x1 = Buffer.from([80, 75, 3, 4, 0, 255, 1]);
    const x2 = Buffer.from([80, 75, 3, 4, 0, 254, 2, 2]);
    await arm({ accept: '.xlsx', multiple: true });
    const [many] = await Promise.all([page.waitForEvent('filechooser'), page.click('#gesture')]);
    t.equal('openFiles: several files when asked', many.isMultiple(), true);
    await many.setFiles([
      { name: '견적서_샘플모터스(주)_가.xlsx', mimeType: XLSX_MIME, buffer: x1 },
      { name: '견적서_가상전자(주)_나.xlsx', mimeType: XLSX_MIME, buffer: x2 },
    ]);
    deep('openFiles: every chosen file comes back in order', await kept(), {
      ok: true,
      value: [
        { name: '견적서_샘플모터스(주)_가.xlsx', isBytes: true, bytes: Array.from(x1) },
        { name: '견적서_가상전자(주)_나.xlsx', isBytes: true, bytes: Array.from(x2) },
      ],
    });

    await arm({ accept: '.json', multiple: false });
    await Promise.all([page.waitForEvent('filechooser'), page.click('#gesture')]);
    await page.evaluate(() => document.querySelector('input[type="file"]').dispatchEvent(new Event('cancel')));
    deep('openFiles: resolves [] when the user cancels', await kept(), { ok: true, value: [] });
    t.equal('openFiles: no input is left after a cancel', await inputs(), 0);

    // a double click: one chooser only, and what the user chooses in it reaches the first call
    await page.evaluate((o) => {
      const button = document.getElementById('gesture');
      let clicks = 0;
      const onClick = () => {
        clicks += 1;
        window[clicks === 1 ? '__firstHalf' : '__secondHalf'] = window.__t.caught(
          async () => (await window.__store.files.openFiles(o)).map((f) => f.name),
        );
        if (clicks === 2) button.removeEventListener('click', onClick);
      };
      button.addEventListener('click', onClick);
    }, { accept: '.json', multiple: false });
    const [onlyChooser] = await Promise.all([page.waitForEvent('filechooser'), page.dblclick('#gesture')]);
    deep('openFiles: the second half of a double click asks for no second chooser', [await kept('__secondHalf'), await inputs()], [{ ok: true, value: [] }, 1]);
    await onlyChooser.setFiles([{ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from('{}') }]);
    deep('… and the file chosen in the one chooser reaches the first half', [await kept('__firstHalf'), await inputs()], [{ ok: true, value: ['a.json'] }, 0]);

    // a browser that does not tell when a chooser is cancelled: a second later the user tries again
    await arm({ accept: '.json', multiple: false });
    await Promise.all([page.waitForEvent('filechooser'), page.click('#gesture')]);
    await page.evaluate(() => {
      window.__abandoned = window.__click;
      const real = performance.now.bind(performance);
      performance.now = () => real() + 1000;   // the clock of the page runs a second ahead from here
    });
    await arm({ accept: '.json', multiple: false });
    const [second] = await Promise.all([page.waitForEvent('filechooser'), page.click('#gesture')]);
    await page.evaluate(() => { delete performance.now; });
    deep('openFiles: a chooser that never answered is settled by the next one', await kept('__abandoned'), { ok: true, value: [] });
    await second.setFiles([{ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from('{}') }]);
    const afterSecond = await kept();
    deep('… and the next one works', [afterSecond.ok && afterSecond.value.length, await inputs()], [1, 0]);

    // a new request while a chosen file is still being read does not take that file away
    await arm({ accept: '.xlsx', multiple: false });
    const [slow] = await Promise.all([page.waitForEvent('filechooser'), page.click('#gesture')]);
    await page.evaluate(() => {
      const real = Blob.prototype.arrayBuffer;
      const gate = new Promise((resolve) => { window.__releaseRead = resolve; });
      window.__restoreBlob = () => { Blob.prototype.arrayBuffer = real; };
      Blob.prototype.arrayBuffer = function arrayBuffer() {
        return gate.then(() => real.call(this));
      };
      window.__reading = window.__click;
      const now = performance.now.bind(performance);
      performance.now = () => now() + 1000;   // well after the chooser was opened
    });
    await slow.setFiles([{ name: '읽는 중인 파일.xlsx', mimeType: XLSX_MIME, buffer: x1 }]);
    await arm({ accept: '.xlsx', multiple: false });
    const [next] = await Promise.all([page.waitForEvent('filechooser'), page.click('#gesture')]);
    await page.evaluate(() => {
      delete performance.now;
      window.__releaseRead();
    });
    deep('openFiles: a request made while a chosen file is still being read does not take it away', await kept('__reading'), {
      ok: true, value: [{ name: '읽는 중인 파일.xlsx', isBytes: true, bytes: Array.from(x1) }],
    });
    await page.evaluate(() => window.__restoreBlob());
    await next.setFiles([{ name: '그다음 파일.xlsx', mimeType: XLSX_MIME, buffer: x2 }]);
    const afterReading = await kept();
    deep('… and the new request gets its own file', [afterReading.ok && afterReading.value.map((f) => f.name), await inputs()], [['그다음 파일.xlsx'], 0]);

    // exactly where the line is: up to a second after an unanswered chooser a new request is a double click
    const line = await page.evaluate(async () => {
      const { openFiles } = window.__store.files;
      const count = () => document.querySelectorAll('input[type="file"]').length;
      const soon = (promise) => Promise.race([promise, new Promise((resolve) => { setTimeout(() => resolve('never ended'), 2000); })]);
      let time = 80000;
      HTMLInputElement.prototype.click = () => {};   // no chooser is asked for: only the bookkeeping is looked at
      performance.now = () => time;                  // a clock the check moves by hand
      try {
        const first = openFiles({ accept: '.json' });
        time += 999;
        const within = openFiles({ accept: '.json' });
        const out = { within: await soon(within), inputsWithin: count() };
        time += 1;
        const later = openFiles({ accept: '.json' });
        out.first = await soon(first);
        out.inputsLater = count();
        for (const input of document.querySelectorAll('input[type="file"]')) input.dispatchEvent(new Event('cancel'));
        out.later = await soon(later);
        out.inputsAtTheEnd = count();
        return out;
      } finally {
        delete performance.now;                      // the browser's own clock and click are on the prototypes above
        delete HTMLInputElement.prototype.click;
      }
    });
    deep('openFiles: 999 ms after an unanswered chooser a request is still a double click, at 1000 ms the old chooser counts as abandoned', line, {
      within: [], inputsWithin: 1, first: [], inputsLater: 1, later: [], inputsAtTheEnd: 0,
    });

    await arm({ accept: '.xlsx', multiple: true });
    const [mixed] = await Promise.all([page.waitForEvent('filechooser'), page.click('#gesture')]);
    await page.evaluate(() => {
      const real = Blob.prototype.arrayBuffer;
      window.__restoreBlob = () => { Blob.prototype.arrayBuffer = real; };
      Blob.prototype.arrayBuffer = function arrayBuffer() {
        return this.name === '읽을 수 없는 파일.xlsx' ? Promise.reject(new DOMException('simulated by the test', 'NotReadableError')) : real.call(this);
      };
    });
    await mixed.setFiles([
      { name: '읽히는 파일.xlsx', mimeType: XLSX_MIME, buffer: x1 },
      { name: '읽을 수 없는 파일.xlsx', mimeType: XLSX_MIME, buffer: x2 },
    ]);
    const unreadable = await kept();
    await page.evaluate(() => window.__restoreBlob());
    rejected('openFiles: a file that cannot be read is named in the error', unreadable, 'unknown', '읽을 수 없는 파일.xlsx 파일을 읽지 못했습니다.');
    t.equal('… and no input is left', await inputs(), 0);

    // a file far too large for this program (a video picked by mistake) is refused before it is read into memory
    await arm({ accept: '.xlsx', multiple: true });
    const [huge] = await Promise.all([page.waitForEvent('filechooser'), page.click('#gesture')]);
    await page.evaluate(() => {
      const size = Object.getOwnPropertyDescriptor(Blob.prototype, 'size');
      const read = Blob.prototype.arrayBuffer;
      const pretended = { '한도까지인 파일.xlsx': 100_000_000, '너무 큰 파일.xlsx': 100_000_001 };
      window.__reads = [];
      window.__restoreBlob = () => {
        Object.defineProperty(Blob.prototype, 'size', size);
        Blob.prototype.arrayBuffer = read;
      };
      Object.defineProperty(Blob.prototype, 'size', {
        configurable: true,
        enumerable: true,
        get() { return pretended[this.name] || size.get.call(this); },
      });
      Blob.prototype.arrayBuffer = function arrayBuffer() {
        window.__reads.push(this.name);
        return read.call(this);
      };
    });
    await huge.setFiles([
      { name: '한도까지인 파일.xlsx', mimeType: XLSX_MIME, buffer: x1 },
      { name: '너무 큰 파일.xlsx', mimeType: XLSX_MIME, buffer: x2 },
    ]);
    const tooLarge = await kept();
    const reads = await page.evaluate(() => {
      window.__restoreBlob();
      return window.__reads;
    });
    rejected('openFiles: a file far too large is refused by name', tooLarge, 'unknown', '너무 큰 파일.xlsx 파일이 너무 큽니다.');
    deep('… without reading it into memory (100 MB is the limit)', reads, ['한도까지인 파일.xlsx']);
    t.equal('… and no input is left then either', await inputs(), 0);

    // saveBytes: with the test hook it always downloads
    const outName = '견적서_테스트산업(주)_조립라인 컨베이어 이설 공사_261203_R0_초안.xlsx';
    const outBytes = [80, 75, 3, 4, 20, 0, 0, 255, 128, 7];
    let result = null;
    const got = await t.download(async () => {
      result = await page.evaluate(({ name, bytes, mime }) => {
        // Watch the address the file is offered under: when it is made and when it is given back.
        // Timers of a second and more are kept and run by the check itself, so that it need not sit them out.
        const seen = { made: [], revoked: [], timers: [] };
        const real = { setTimeout: window.setTimeout, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
        URL.createObjectURL = (blob) => {
          const made = real.create.call(URL, blob);
          seen.made.push(made);
          return made;
        };
        URL.revokeObjectURL = (address) => {
          seen.revoked.push(address);
          real.revoke.call(URL, address);
        };
        window.setTimeout = (fn, ms, ...rest) => {
          if (!(ms >= 1000)) return real.setTimeout.call(window, fn, ms, ...rest);
          seen.timers.push({ fn, ms });
          return 0;
        };
        window.__address = { seen, real };
        // The browser's save dialog must not be asked for while the hook is there.
        const ownPicker = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
        let dialogs = 0;
        window.showSaveFilePicker = async () => {
          dialogs += 1;
          throw new DOMException('not expected: the test hook is there', 'AbortError');
        };
        const part = new Uint8Array([9, 9, ...bytes, 9]).subarray(2, 2 + bytes.length);   // bytes that sit inside a larger buffer
        return window.__store.files.saveBytes(name, part, mime).then((outcome) => ({ outcome, dialogs })).finally(() => {
          if (ownPicker) Object.defineProperty(window, 'showSaveFilePicker', ownPicker);
          else delete window.showSaveFilePicker;
        });
      }, { name: outName, bytes: outBytes, mime: XLSX_MIME });
    });
    deep('saveBytes: "downloaded" with the test hook, without asking for the save dialog', result, { outcome: 'downloaded', dialogs: 0 });
    t.equal('saveBytes: the download carries the suggested name', got.name, outName);
    deep('saveBytes: the download carries the bytes', Array.from(got.bytes), outBytes);
    t.equal('saveBytes: no link is left in the page', await page.evaluate(() => document.querySelectorAll('a[download]').length), 0);
    const address = await page.evaluate(() => {
      const { seen, real } = window.__address;
      const out = { made: seen.made.length, givenBackEarly: seen.revoked.length, after: seen.timers.map((timer) => timer.ms) };
      for (const timer of seen.timers) timer.fn();
      out.givenBack = seen.revoked.length === 1 && seen.revoked[0] === seen.made[0];
      window.setTimeout = real.setTimeout;
      URL.createObjectURL = real.create;
      URL.revokeObjectURL = real.revoke;
      delete window.__address;
      return out;
    });
    deep('saveBytes: the address of the file is kept until the download is done and given back after 60 s', address, {
      made: 1, givenBackEarly: 0, after: [60000], givenBack: true,
    });

    // saveBytes: without the hook the browser's save dialog is used (stubbed here: it cannot be driven headless)
    const picker = await page.evaluate(async ({ name, bytes, mime }) => {
      const { saveBytes } = window.__store.files;
      const { caught, failing } = window.__t;
      const hook = window.__SS_QUOTE_TEST__;
      const own = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
      const root = await navigator.storage.getDirectory();
      const target = '고른 자리.xlsx';
      const read = async (fileName = target) => {
        try {
          return Array.from(new Uint8Array(await (await (await root.getFileHandle(fileName)).getFile()).arrayBuffer()));
        } catch {
          return null;   // the file is not there
        }
      };
      /** Runs fn while a download is only noted, not carried out: how fn ended and what the page offered. */
      const noted = async (fn) => {
        const offered = { name: null, blob: null };
        const realCreate = URL.createObjectURL;
        HTMLAnchorElement.prototype.click = function click() { offered.name = this.download; };
        URL.createObjectURL = (blob) => {
          offered.blob = blob;
          return realCreate.call(URL, blob);
        };
        try {
          const outcome = await fn();
          const bytesOffered = offered.blob ? Array.from(new Uint8Array(await offered.blob.arrayBuffer())) : null;
          return { outcome, name: offered.name, bytes: bytesOffered };
        } finally {
          delete HTMLAnchorElement.prototype.click;   // the browser's own click is on the prototype above
          URL.createObjectURL = realCreate;
        }
      };
      const out = {};
      let time = 60000;
      delete window.__SS_QUOTE_TEST__;
      performance.now = () => time;   // a clock the check moves by hand: how long a dialog stayed open
      try {
        let seen = null;
        window.showSaveFilePicker = async (options) => { seen = options; return root.getFileHandle(target, { create: true }); };
        out.saved = await caught(() => saveBytes(name, new Uint8Array([9, ...bytes, 9, 9]).subarray(1, 1 + bytes.length), mime));
        out.options = seen;
        out.written = await read();
        out.savedBuffer = await caught(() => saveBytes(name, new Uint8Array([...bytes, 77]).buffer, mime));
        out.writtenBuffer = await read();
        await saveBytes(name, new Uint8Array(bytes), mime);
        const closedAfter = (ms) => async () => {
          time += ms;
          throw new DOMException('The user aborted a request.', 'AbortError');
        };
        window.showSaveFilePicker = closedAfter(200);
        out.cancelled = await noted(() => caught(() => saveBytes(name, new Uint8Array([1]), mime)));
        // sooner than anyone could close a dialog: the browser did not show one (blocked by a policy, a phone app)
        window.showSaveFilePicker = closedAfter(199);
        out.neverShown = await noted(() => caught(() => saveBytes(name, new Uint8Array(bytes), mime)));
        // a dialog the browser refuses is never a cancel, however long the refusal took
        window.showSaveFilePicker = async () => {
          time += 5000;
          throw new DOMException('User activation required.', 'NotAllowedError');
        };
        out.refusedLate = await noted(() => caught(() => saveBytes(name, new Uint8Array(bytes), mime)));
        window.showSaveFilePicker = async () => root.getFileHandle(target);
        out.locked = await failing(FileSystemWritableFileStream.prototype, 'close', 'NoModificationAllowedError',
          () => caught(() => saveBytes(name, new Uint8Array([1]), mime)));
        out.afterLocked = await read();
        out.refused = await failing(FileSystemFileHandle.prototype, 'createWritable', 'NotAllowedError',
          () => caught(() => saveBytes(name, new Uint8Array([1]), mime)));
        // the browser reports success but the chosen file is shorter than what was written
        const realWrite = FileSystemWritableFileStream.prototype.write;
        FileSystemWritableFileStream.prototype.write = function write(data) {
          return realWrite.call(this, data.subarray(0, data.byteLength - 3));
        };
        try {
          out.short = await caught(() => saveBytes(name, new Uint8Array(bytes), mime));
        } finally {
          FileSystemWritableFileStream.prototype.write = realWrite;
        }
        // a file the dialog has just made for this save does not stay behind empty when the save fails
        const fresh = '새로 만든 자리.xlsx';
        window.showSaveFilePicker = async () => root.getFileHandle(fresh, { create: true });
        out.full = await failing(FileSystemWritableFileStream.prototype, 'write', 'QuotaExceededError',
          () => caught(() => saveBytes(name, new Uint8Array(bytes), mime)));
        out.freshLeft = await root.getFileHandle(fresh).then(() => true, () => false);
        if (out.freshLeft) await root.removeEntry(fresh);
        // a double click: the browser refuses a second dialog while the first is open
        const twice = '두 번 누른 자리.xlsx';
        let release = null;
        let dialogs = 0;
        window.showSaveFilePicker = () => {
          dialogs += 1;
          if (dialogs > 1) return Promise.reject(new DOMException('File picker already active.', 'NotAllowedError'));
          return new Promise((resolve) => { release = resolve; });
        };
        const firstHalf = caught(() => saveBytes(name, new Uint8Array([...bytes, 1]), mime));
        out.secondHalf = await noted(() => caught(() => saveBytes(name, new Uint8Array([...bytes, 2]), mime)));
        release(await root.getFileHandle(twice, { create: true }));
        out.firstHalf = [await firstHalf, await read(twice)];
        await root.removeEntry(twice).catch(() => {});
        // (after the double click: a dialog that is refused on its own is a download again)
        window.showSaveFilePicker = async () => { throw new DOMException('User activation required.', 'NotAllowedError'); };
        out.afterDouble = await noted(() => caught(() => saveBytes(name, new Uint8Array(bytes), mime)));
      } finally {
        delete performance.now;   // the browser's own clock is on the prototype above
        if (own) Object.defineProperty(window, 'showSaveFilePicker', own);
        else delete window.showSaveFilePicker;
        window.__SS_QUOTE_TEST__ = hook;
        await root.removeEntry(target).catch(() => {});
      }
      return out;
    }, { name: outName, bytes: outBytes, mime: XLSX_MIME });
    deep('saveBytes: "saved" through the save dialog, bytes in the chosen file', [picker.saved, picker.written], [{ ok: true, value: 'saved' }, outBytes]);
    deep('saveBytes: an ArrayBuffer is taken as well', [picker.savedBuffer, picker.writtenBuffer], [{ ok: true, value: 'saved' }, [...outBytes, 77]]);
    deep('saveBytes: the dialog gets the suggested name and the file type', [picker.options.suggestedName, picker.options.types], [outName, [{ accept: { [XLSX_MIME]: ['.xlsx'] } }]]);
    const nothingOffered = (value) => ({ outcome: { ok: true, value }, name: null, bytes: null });
    const offeredAsDownload = { outcome: { ok: true, value: 'downloaded' }, name: outName, bytes: outBytes };
    deep('saveBytes: "cancelled" when the user closes the dialog, and nothing is downloaded', picker.cancelled, nothingOffered('cancelled'));
    deep('saveBytes: a dialog "closed" within 0.2 s was never shown: the file is downloaded instead', picker.neverShown, offeredAsDownload);
    deep('saveBytes: a dialog the browser refuses is a download however long the refusal took', picker.refusedLate, offeredAsDownload);
    rejected('saveBytes: a target open in Excel reports "locked"', picker.locked, 'locked', MSG_LOCKED);
    deep('… and the target keeps its content', picker.afterLocked, outBytes);
    rejected('saveBytes: a place the browser may not write to asks for another place', picker.refused, 'denied', '이 위치에는 저장하지 못했습니다. 다른 위치를 골라 주세요.');
    rejected('saveBytes: a save the disk did not take completely is reported', picker.short, 'unknown', '저장한 파일을 확인하지 못했습니다. 다시 저장하세요.');
    rejected('saveBytes: a full disk reports "quota"', picker.full, 'quota');
    t.equal('… and the file the dialog made for this save is not left behind empty', picker.freshLeft, false);
    deep('saveBytes: the second half of a double click neither downloads the file nor fails', picker.secondHalf, nothingOffered('cancelled'));
    deep('… and the dialog that is open saves the first half', picker.firstHalf, [{ ok: true, value: 'saved' }, [...outBytes, 1]]);
    deep('… and afterwards a dialog the browser refuses is a download again', picker.afterDouble, offeredAsDownload);

    let result2 = null;
    const got2 = await t.download(async () => {
      result2 = await page.evaluate(async () => {
        const hook = window.__SS_QUOTE_TEST__;
        const own = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
        delete window.__SS_QUOTE_TEST__;
        try {
          window.showSaveFilePicker = async () => { throw new DOMException('no user gesture', 'SecurityError'); };
          return await window.__store.files.saveBytes('테스트산업(주)_조립라인 컨베이어 이설 공사.json', new TextEncoder().encode('{}\n'), 'application/json');
        } finally {
          if (own) Object.defineProperty(window, 'showSaveFilePicker', own);
          else delete window.showSaveFilePicker;
          window.__SS_QUOTE_TEST__ = hook;
        }
      });
    });
    deep('saveBytes: when the dialog cannot be shown the file is downloaded instead', [result2, got2.name, got2.bytes.toString('utf8')], ['downloaded', NAME, '{}\n']);

    // The real thing, as a check without the hook meets it (files mode on a phone layout): this headless browser
    // refuses the save dialog at once, and the file reaches the user all the same.
    let real = null;
    let realOutcome = null;
    await page.evaluate(({ name, bytes, mime }) => {
      window.__hookAside = window.__SS_QUOTE_TEST__;
      delete window.__SS_QUOTE_TEST__;
      window.__t.onClick(() => window.__store.files.saveBytes(name, new Uint8Array(bytes), mime));
    }, { name: outName, bytes: outBytes, mime: XLSX_MIME });
    try {
      real = await offeredFile(() => page.click('#gesture'));
      realOutcome = await kept();
    } finally {
      await page.evaluate(() => {
        window.__SS_QUOTE_TEST__ = window.__hookAside;
        delete window.__hookAside;
      });
    }
    deep('saveBytes: the save dialog this headless browser refuses at once ends as a download too', [realOutcome, real && real.name, real && Array.from(real.bytes)], [
      { ok: true, value: 'downloaded' }, outName, outBytes,
    ]);

    // nothing to save: no dialog, no download, no empty file for the user to send on
    const nothing = await page.evaluate(async (mime) => {
      const { saveBytes } = window.__store.files;
      const { caught } = window.__t;
      const hook = window.__SS_QUOTE_TEST__;
      const own = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
      const realCreate = URL.createObjectURL;
      const out = { outcomes: [], addresses: 0, dialogs: 0 };
      URL.createObjectURL = (blob) => {
        out.addresses += 1;
        return realCreate.call(URL, blob);
      };
      try {
        for (const junk of [undefined, null, 'PK', [80, 75], new Uint8Array(0), new ArrayBuffer(0)]) {
          out.outcomes.push(await caught(() => saveBytes('a.xlsx', junk, mime)));
        }
        delete window.__SS_QUOTE_TEST__;
        window.showSaveFilePicker = async () => {
          out.dialogs += 1;
          throw new DOMException('the user closed the dialog', 'AbortError');
        };
        out.outcomes.push(await caught(() => saveBytes('a.xlsx', undefined, mime)));
        out.outcomes.push(await caught(() => saveBytes('a.xlsx', new Uint8Array(0), mime)));
      } finally {
        if (own) Object.defineProperty(window, 'showSaveFilePicker', own);
        else delete window.showSaveFilePicker;
        window.__SS_QUOTE_TEST__ = hook;
        URL.createObjectURL = realCreate;
      }
      return out;
    }, XLSX_MIME);
    t.check('saveBytes: nothing to save (no bytes, a text, a list, empty bytes) is refused', nothing.outcomes.length === 8 && nothing.outcomes.every(refusedAsNothing), JSON.stringify(nothing.outcomes));
    deep('… before any dialog or download', [nothing.dialogs, nothing.addresses], [0, 0]);
  });

  // --------------------------------------------------------------------------------------- after a reload
  await section('reload', async () => {
    await page.reload();
    t.check('page reloaded', await ready(page));
    const r = await page.evaluate(async (draftKey) => {
      const S = window.__store;
      const root = await navigator.storage.getDirectory();
      const restored = await S.folder.restoreFolder();
      const sealNow = await S.seal.loadSeal();
      const draft = await S.draft.loadDraft(draftKey);
      const out = {
        restored: restored && { name: restored.name, permission: restored.permission, kind: restored.dir.kind, same: await restored.dir.isSameEntry(root) },
        settingsFound: restored ? (await S.folder.readSettings(restored.dir)).found : null,
        seal: sealNow && { w: sealNow.w, h: sealNow.h, png: window.__t.pngInfo(sealNow.bytes).png },
        draftProject: draft && draft.quote.header.project,
        session: [S.session.getUserName(), S.session.getPref('unit', null), S.session.getPref('panel', null)],
      };
      await S.idb.idbSet('folder', 'not a folder handle');
      out.unusable = await S.folder.restoreFolder();
      await S.folder.rememberFolder(root);
      await S.folder.forgetFolder();
      out.forgotten = await S.folder.restoreFolder();
      return out;
    }, DRAFT_A_KEY);
    deep('restoreFolder after reload returns the handle with permission "granted"', r.restored, { name: '브라우저 임시 폴더', permission: 'granted', kind: 'directory', same: true });
    t.equal('… and the handle reads the folder', r.settingsFound, true);
    deep('the seal is still there after a reload', r.seal, { w: 600, h: 400, png: true });
    t.equal('the draft is still there after a reload', r.draftProject, '초안 가 (고침)');
    deep('name and preferences are still there after a reload', r.session, ['작성자A', 1000, { open: true, tabs: ['cost'] }]);
    t.equal('restoreFolder: null when the remembered value is unusable', r.unusable, null);
    t.equal('forgetFolder: nothing is remembered afterwards', r.forgotten, null);
  });

  // --------------------------------------------------------------------- browser storage that fails
  const page3 = t.watch(await t.context.newPage());
  await section('browser storage', async () => {
    await page3.goto(url);
    t.check('third tab loaded', await ready(page3));
    const r = await page3.evaluate(async (q) => {
      const S = window.__store;
      const { caught } = window.__t;
      const realOpen = IDBFactory.prototype.open;
      const realSetTimeout = window.setTimeout;
      const realPut = IDBObjectStore.prototype.put;
      const realBound = IDBKeyRange.bound;
      const realTransaction = IDBDatabase.prototype.transaction;
      const orGiveUp = (promise) => Promise.race([
        promise,
        new Promise((resolve) => { realSetTimeout(() => resolve('still waiting'), 5000); }),
      ]);
      const out = {};
      try {
        // the browser never answers the request to open the database
        IDBFactory.prototype.open = () => ({});
        window.setTimeout = (fn) => realSetTimeout(fn, 0);   // the check does not sit out the real time limit
        out.silent = await orGiveUp(caught(() => S.idb.idbGet('시험')));
        window.setTimeout = realSetTimeout;

        // the browser refuses to keep data for this site
        IDBFactory.prototype.open = () => { throw new DOMException('simulated by the test', 'SecurityError'); };
        out.refused = await orGiveUp(caught(() => S.idb.idbSet('시험', 1)));
        out.restore = await orGiveUp(S.folder.restoreFolder());
        out.remember = await orGiveUp(caught(async () => S.folder.rememberFolder(await navigator.storage.getDirectory())));
        out.saveDraft = await orGiveUp(caught(() => S.draft.saveDraft(q.id, q)));
        out.listDrafts = await orGiveUp(caught(() => S.draft.listDrafts()));
        out.loadSeal = await orGiveUp(caught(() => S.seal.loadSeal()));

        // it works again: nothing is stuck from before
        IDBFactory.prototype.open = realOpen;
        out.again = await orGiveUp(caught(() => S.idb.idbGet('시험')));

        // the browser's storage is full
        IDBObjectStore.prototype.put = () => { throw new DOMException('simulated by the test', 'QuotaExceededError'); };
        out.full = await orGiveUp(caught(() => S.draft.saveDraft(q.id, q)));
        IDBObjectStore.prototype.put = realPut;

        // the browser closed the connection behind the program's back: the call opens it again by itself
        IDBDatabase.prototype.transaction = function transaction(...args) {
          IDBDatabase.prototype.transaction = realTransaction;
          this.close();
          return realTransaction.apply(this, args);   // throws InvalidStateError: the connection is closing
        };
        out.reopened = await orGiveUp(caught(async () => {
          await S.idb.idbSet('시험:다시', '열림');
          return S.idb.idbGet('시험:다시');
        }));
        await orGiveUp(caught(() => S.idb.idbDel('시험:다시')));

        // a request the database refuses outright
        IDBKeyRange.bound = () => { throw new DOMException('simulated by the test', 'DataError'); };
        out.badRequest = await orGiveUp(caught(() => S.idb.idbKeys('시험')));
        IDBKeyRange.bound = realBound;
        out.afterBadRequest = await orGiveUp(caught(() => S.idb.idbKeys('시험:없는 것')));
      } finally {
        IDBFactory.prototype.open = realOpen;
        window.setTimeout = realSetTimeout;
        IDBObjectStore.prototype.put = realPut;
        IDBKeyRange.bound = realBound;
        IDBDatabase.prototype.transaction = realTransaction;
      }
      return out;
    }, draftB);
    rejected('a database that never answers ends in a StoreError, not in waiting forever', r.silent, 'unknown');
    rejected('refused browser storage is a StoreError "unknown" (not the folder\'s "denied")', r.refused, 'unknown');
    t.equal('restoreFolder: null while browser storage is refused', r.restore, null);
    rejected('rememberFolder rejects with a StoreError then', r.remember, 'unknown');
    rejected('saveDraft too', r.saveDraft, 'unknown');
    rejected('listDrafts too', r.listDrafts, 'unknown');
    rejected('loadSeal too', r.loadSeal, 'unknown');
    t.check('once the browser answers again the next call works', Boolean(r.again) && r.again.ok === true, JSON.stringify(r.again));
    rejected('a full browser storage reports "quota"', r.full, 'quota');
    deep('a connection the browser closed is opened again without the caller noticing', r.reopened, { ok: true, value: '열림' });
    rejected('a request the database refuses is a StoreError too', r.badRequest, 'unknown');
    deep('… and the next request works', r.afterBadRequest, { ok: true, value: [] });

    // Last of all (it leaves the database at a version this code cannot open): a newer version of the program
    // in another tab upgrades the database while this tab holds it open.
    const v = await page3.evaluate(async () => {
      const { idbGet, idbSet } = window.__store.idb;
      const { caught } = window.__t;
      const holding = await Promise.race([
        idbSet('시험:버전', 1).then(() => true),
        new Promise((resolve) => { setTimeout(() => resolve(false), 5000); }),
      ]);
      if (!holding) return { upgrade: 'this tab could not open the database', after: null };
      const upgrade = await new Promise((resolve) => {
        let blocked = false;
        const request = indexedDB.open('ss-quote', 2);
        const giveUp = setTimeout(() => resolve({ blocked, answered: false }), 5000);
        request.onblocked = () => { blocked = true; };
        request.onsuccess = () => {
          clearTimeout(giveUp);
          request.result.close();
          resolve({ blocked });
        };
        request.onerror = (event) => {
          clearTimeout(giveUp);
          event.preventDefault();
          resolve({ blocked, error: request.error ? request.error.name : 'error' });
        };
      });
      return { upgrade, after: await caught(() => idbGet('시험:버전')) };
    });
    deep('an open tab does not block a later upgrade of the database', v.upgrade, { blocked: false });
    rejected('… and then reports its storage as unusable instead of failing oddly', v.after, 'unknown');
    deep('third tab: no security-policy violations', await page3.evaluate(() => window.__SS_CSP__ || []), []);
  });

  await t.finish();
})().catch((err) => {
  process.stderr.write(`${err.stack || err}\n`);
  process.exit(1);
});
