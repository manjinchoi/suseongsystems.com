// Unsaved work is never lost and never lands in the wrong file: another quote opened while a save is still on its
// way, 검토 요청 and a second Ctrl+S during a save, the draft recovery question that needs an answer, drafts of new
// quotes, two files with one quote id, files mode (a newer file than the draft, a download that keeps the draft),
// two windows on one quote, the first setup on two PCs, checks after a settings change, per-quote screen state, the
// unsaved-changes text of a new quote, the conflict question of a quote without a file and two quick opens.
// Every company, customer, name and price here is invented.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch, ROOT } = require('./lib.cjs');

const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const USER = '김작성';
const DIR = '견적작업';
const T = 6000;
const S1 = '2026-12-03T01:00:00.000Z';
const S2 = '2026-12-03T02:00:00.000Z';
const S3 = '2026-12-03T09:00:00.000Z';

(async () => {
  const { sampleQuote, sampleSettings } = await mod('tools/quote/tests/helpers.js');
  const { workFileName } = await mod('quote/js/core/names.js');

  const t = await launch();
  const { page } = t;
  const url = `${t.base}/quote/`;

  // ---- helpers ------------------------------------------------------------------------------------------
  const seen = (locator, timeout = T) => locator.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
  const gone = (locator, timeout = T) => locator.first().waitFor({ state: 'hidden', timeout }).then(() => true, () => false);
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  const toast = (p, text) => p.locator('.ui-toast').filter({ hasText: text });
  const act = (name, ...args) => page.evaluate(
    ({ n, a }) => window.__SS_QUOTE_TEST__.app.actions[n](...a),
    { n: name, a: args },
  );
  /** Starts an action without waiting for it (window.__running holds its promise). */
  const start = (name, ...args) => page.evaluate(
    ({ n, a }) => {
      window.__running = window.__SS_QUOTE_TEST__.app.actions[n](...a);
    },
    { n: name, a: args },
  );
  const finished = () => page.evaluate(() => window.__running);
  const openState = (p = page) => p.evaluate(() => {
    const { open, dialog } = window.__SS_QUOTE_TEST__.app.store.get();
    return {
      dialog: dialog ? dialog.name : null,
      open: open ? { fileName: open.fileName, dirty: open.dirty, quote: open.quote } : null,
    };
  });
  const until = async (fn, timeout = T) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await fn()) return true;
      await page.waitForTimeout(50);
    }
    return false;
  };
  const readQuote = async (name, p = page) => {
    const bytes = await t.readFile([DIR, name], p);
    return bytes === null ? null : JSON.parse(bytes.toString('utf8'));
  };
  const writeQuote = (name, quote, p = page) => t.seedFile([DIR, name], `${JSON.stringify(quote, null, 1)}\n`, p);
  /** Every write of the work folder waits `ms` before it is closed (a slow shared folder); 0 = normal again. */
  const slowWrites = (ms, p = page) => p.evaluate((delay) => {
    window.__slowWrites = delay;
    if (window.__slowWrapped) return;
    window.__slowWrapped = true;
    const proto = FileSystemWritableFileStream.prototype;
    const close = proto.close;
    proto.close = async function slowClose(...args) {
      if (window.__slowWrites) await new Promise((done) => { setTimeout(done, window.__slowWrites); });
      return close.apply(this, args);
    };
  }, ms);
  /** The drafts kept in this browser: [{ key, id, fileName, tab, project, attention, place }]. */
  const drafts = (p = page) => p.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open('ss-quote');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('kv', 'readonly');
      const keys = tx.objectStore('kv').getAllKeys();
      const values = tx.objectStore('kv').getAll();
      tx.oncomplete = () => {
        const out = [];
        keys.result.forEach((key, i) => {
          if (typeof key !== 'string' || !key.startsWith('draft:')) return;
          const v = values.result[i] || {};
          const q = v.quote || {};
          out.push({
            key, id: q.id, fileName: v.fileName ?? null, tab: v.tab ?? null,
            project: q.header?.project, attention: q.header?.attention, place: q.header?.place,
          });
        });
        db.close();
        resolve(out);
      };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  }));
  /** Removes the drafts that `which` picks, straight from the browser storage. */
  const dropDrafts = async (which, p = page) => {
    const keys = (await drafts(p)).filter(which).map((d) => d.key);
    await p.evaluate((list) => new Promise((resolve, reject) => {
      const req = indexedDB.open('ss-quote');
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('kv', 'readwrite');
        for (const key of list) tx.objectStore('kv').delete(key);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    }), keys);
  };
  const typeInto = async (locator, text) => {
    await locator.fill(text);
    await locator.press('Enter');
  };
  const field = (key, p = page) => p.locator(`#ed-h-${key}`);
  const title = (p = page) => p.locator('.ed-title__name');
  const entries = page.locator('.list-entry');
  const entry = (text) => entries.filter({ hasText: text });
  const recover = (p = page) => p.getByRole('dialog', { name: /저장하지 않은 작업이 남아 있습니다/ });
  const unsaved = page.getByRole('dialog', { name: '저장하지 않은 변경이 있습니다' });
  const draftBox = page.locator('.list-drafts');
  /** Reloads the page (the browser's leave question is answered) and waits for the list. */
  const reload = async (p = page) => {
    const answer = (d) => d.accept().catch(() => {});
    p.on('dialog', answer);
    await p.reload();
    p.off('dialog', answer);
    await p.waitForFunction(() => window.__SS_QUOTE_TEST__?.app?.store.get().booting === false, null, { timeout: T });
  };
  const keepDraft = () => page.waitForTimeout(1000); // a draft is kept 500 ms after the last change

  // ---- the sample work folder ----------------------------------------------------------------------------
  const quoteOf = (id, project, savedAt, extra = {}) => {
    const q = sampleQuote();
    q.id = id;
    q.header.project = project;
    q.meta.savedAt = savedAt;
    q.meta.savedBy = '작성자';
    Object.assign(q.header, extra);
    return q;
  };
  const qa = quoteOf('qa', 'A 라인 이설', S1);
  const qb = quoteOf('qb', 'B 검사기 개조', S2, { customer: '샘플모터스(주)' });
  const QA = workFileName(qa);
  const QB = workFileName(qb);

  await page.goto(url);
  await t.seedFile(['설정.json'], JSON.stringify(sampleSettings(), null, 1));
  await writeQuote(QA, qa);
  await writeQuote(QB, qb);
  await page.getByRole('textbox', { name: '이름', exact: true }).fill(USER);
  await button(page, '작업 폴더 연결').click();
  t.check('the list shows both quotes', await seen(entry('A 라인 이설')) && await seen(entry('B 검사기 개조')));

  // ---- 1. another quote opened while a save is on its way --------------------------------------------------
  await act('openQuote', QA);
  await typeInto(field('attention'), '1-A 저장 중');
  await slowWrites(1500);
  await start('save');
  await page.waitForTimeout(150);
  await entry('B 검사기 개조').locator('.list-item').click();
  t.check('1: B opens once the save of A has landed', await seen(title().filter({ hasText: 'B 검사기 개조' })));
  let st = await openState();
  t.equal('1: nothing was asked (A was saved)', st.dialog, null);
  t.equal('1: B is open under its own file', st.open && st.open.fileName, QB);
  t.equal('1: A has its edit on disk', (await readQuote(QA)).header.attention, '1-A 저장 중');
  await slowWrites(0);
  await typeInto(field('attention'), '1-B 수정');
  await act('save');
  t.equal('1: B saves into B', (await readQuote(QB)).header.attention, '1-B 수정');
  t.equal('1: A keeps its own content', (await readQuote(QA)).header.attention, '1-A 저장 중');

  // Edits made during the save stay unsaved and are asked about; 버리기 opens B under B's name.
  await act('openQuote', QA);
  await typeInto(field('attention'), '1-A 두 번째');
  await slowWrites(1500);
  await start('save');
  await page.waitForTimeout(150);
  await typeInto(field('place'), '1-A 저장 중에 고침');
  await entry('B 검사기 개조').locator('.list-item').click();
  t.check('1: edits made during the save are asked about', await seen(unsaved));
  await button(unsaved, '버리기').click();
  t.check('1: 버리기 opens B', await seen(title().filter({ hasText: 'B 검사기 개조' })));
  await finished();
  await slowWrites(0);
  st = await openState();
  t.equal('1: B is still open under its own file after the save of A', st.open.fileName, QB);
  t.equal('1: … with its own id', st.open.quote.id, 'qb');
  t.equal('1: the file of A has what was saved', (await readQuote(QA)).header.attention, '1-A 두 번째');
  t.equal('1: … and not the dropped edit', (await readQuote(QA)).header.place, qa.header.place);

  // 새 견적 while a save is on its way: the new quote is a new file.
  await act('openQuote', QA);
  await typeInto(field('attention'), '1-A 세 번째');
  await slowWrites(1500);
  await start('save');
  await page.waitForTimeout(150);
  await button(page, '+ 새 견적').click();
  t.check('1: the new quote opens after the save', await until(async () => (await openState()).open?.fileName === null));
  await slowWrites(0);
  await typeInto(field('customer'), '가상전자(주)');
  await typeInto(field('project'), '1-새 공사');
  await act('save');
  const afterNew = await t.listDir([DIR]);
  t.check('1: the new quote got a file of its own', afterNew.includes('가상전자(주)_1-새 공사.json'), afterNew.join(', '));
  t.equal('1: A still holds A', (await readQuote(QA)).header.project, 'A 라인 이설');

  // ---- 2. 검토 요청 and a second Ctrl+S during a save ------------------------------------------------------------
  await act('openQuote', QA);
  await typeInto(field('attention'), '2-검토 전');
  await slowWrites(1500);
  await start('save');
  await page.waitForTimeout(150);
  await button(page, '검토 요청').click();
  t.check('2: everything is saved in the end', await until(async () => (await openState()).open?.dirty === false
    && (await readQuote(QA)).meta.status === 'review', 8000));
  t.equal('2: the file is in review', (await readQuote(QA)).meta.status, 'review');
  t.equal('2: … with the edit', (await readQuote(QA)).header.attention, '2-검토 전');
  await slowWrites(0);
  await act('backToDraft');
  await typeInto(field('attention'), '2-둘째 저장 전');
  await slowWrites(1500);
  await start('save');
  await page.waitForTimeout(150);
  await typeInto(field('attention'), '2-저장 중에 고침');
  await act('save');
  t.check('2: a second save during a save writes the later edit',
    await until(async () => (await readQuote(QA)).header.attention === '2-저장 중에 고침', 8000));
  t.equal('2: nothing is left unsaved', (await openState()).open.dirty, false);
  await slowWrites(0);

  // ---- 3. the recovery question needs an answer ----------------------------------------------------------------
  await act('openQuote', QB);
  await typeInto(field('attention'), '3-임시');
  await keepDraft();
  await reload();
  await entry('B 검사기 개조').locator('.list-item').click();
  t.check('3: the kept draft is offered', await seen(recover()));
  t.equal('3: the question has no close button', await recover().locator('.ui-dialog__close').count(), 0);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  t.check('3: Escape does not dismiss it', await recover().isVisible());
  await button(recover(), '이어서 작업').click();
  t.equal('3: 이어서 작업 brings the edit back', await field('attention').inputValue(), '3-임시');
  await act('save');
  t.equal('3: no draft is left after the save', (await drafts()).length, 0);

  // ---- 4. a new quote that was never saved ------------------------------------------------------------------
  await button(page, '+ 새 견적').click();
  await typeInto(field('customer'), '샘플모터스(주)');
  await typeInto(field('project'), '4-새 공사');
  await keepDraft();
  await entry('A 라인 이설').locator('.list-item').click();
  t.check('4: leaving a new quote asks first', await seen(unsaved));
  t.check('4: … and says that the quote would be gone', await seen(unsaved.getByText('버리면 이 견적은 없어집니다', { exact: false })));
  await button(unsaved, '취소').click();
  await reload();
  t.check('4: after a reload the list offers the draft of the new quote', await seen(draftBox.filter({ hasText: '4-새 공사' })));
  await draftBox.locator('.list-draft').filter({ hasText: '4-새 공사' }).getByRole('button', { name: /열기$/ }).click();
  t.check('4: 열기 shows the new quote', await seen(title().filter({ hasText: '4-새 공사' })));
  st = await openState();
  t.check('4: … unsaved and without a file', st.open.dirty === true && st.open.fileName === null);
  t.check('4: the open draft is not listed', await gone(draftBox.filter({ hasText: '4-새 공사' }), 2000));
  await act('save');
  t.check('4: the saved quote has its file', (await t.listDir([DIR])).includes('샘플모터스(주)_4-새 공사.json'));
  t.equal('4: no draft is left after the first save', (await drafts()).filter((d) => d.project === '4-새 공사').length, 0);
  await button(page, '+ 새 견적').click();
  await typeInto(field('project'), '4-버릴 공사');
  await keepDraft();
  await reload();
  const toDrop = draftBox.locator('.list-draft').filter({ hasText: '4-버릴 공사' });
  t.check('4: a second new quote is offered', await seen(toDrop));
  await toDrop.getByRole('button', { name: /버리기$/ }).click();
  t.check('4: 버리기 removes it from the list', await gone(toDrop));
  t.equal('4: … and from the browser', (await drafts()).filter((d) => d.project === '4-버릴 공사').length, 0);
  t.check('4: the toast offers to take it back', await seen(toast(page, '임시본을 버렸습니다')));
  await toast(page, '임시본을 버렸습니다').getByRole('button', { name: '되돌리기' }).click();
  t.check('4: 되돌리기 brings it back', await seen(toDrop));
  await toDrop.getByRole('button', { name: /버리기$/ }).click();
  await gone(toDrop);

  // ---- 5. two files with one quote id (a file copied by hand) -------------------------------------------------
  const COPY = 'A 라인 이설 사본.json';
  await writeQuote(COPY, await readQuote(QA));
  await act('refreshList');
  await act('openQuote', QA);
  await typeInto(field('attention'), '5-A 임시');
  await keepDraft();
  await reload();
  await act('openQuote', COPY);
  t.equal('5: the copy opens without the draft of A', (await openState()).open.fileName, COPY);
  t.check('5: … and no draft is offered', !(await seen(recover(), 1500)));
  t.equal('5: the copy shows its own content', await field('attention').inputValue(), '2-저장 중에 고침');
  await act('openQuote', QA);
  t.check('5: A offers its draft', await seen(recover()));
  await button(recover(), '버리기').click();
  t.equal('5: 버리기 leaves the file content', await field('attention').inputValue(), '2-저장 중에 고침');

  // ---- 6. two windows on one quote: a save drops only its own draft -------------------------------------------
  await act('openQuote', QB);
  const second = t.watch(await t.context.newPage());
  await second.goto(url);
  await second.waitForFunction(() => window.__SS_QUOTE_TEST__?.app?.store.get().booting === false, null, { timeout: T });
  await second.evaluate((n) => window.__SS_QUOTE_TEST__.app.actions.openQuote(n), QB);
  await typeInto(field('attention', second), '6-둘째 창');
  await second.waitForTimeout(1000);
  await typeInto(field('place'), '6-첫 창');
  await act('save');
  const kept = (await drafts()).filter((d) => d.id === 'qb');
  t.equal('6: the draft of the other window stays', kept.length === 1 && kept[0].attention, '6-둘째 창');
  await second.close({ runBeforeUnload: false });
  await dropDrafts((d) => d.id === 'qb'); // the other window is gone: its draft is not needed in the next sections

  // ---- 7. the first setup on two PCs ---------------------------------------------------------------------------
  // The setup of a second PC started before the first PC wrote 설정.json (its form has no settings to start from).
  const setupPage = t.watch(await t.context.newPage());
  await setupPage.goto(url);
  await setupPage.waitForFunction(() => window.__SS_QUOTE_TEST__?.app?.store.get().booting === false, null, { timeout: T });
  const firstPc = JSON.parse((await t.readFile(['설정.json'])).toString('utf8'));
  const secondPc = { ...firstPc, company: { ...firstPc.company, name: '두번째 PC 회사' } };
  const finishSetup = (s) => setupPage.evaluate((x) => window.__SS_QUOTE_TEST__.app.actions.saveSettings(x, { base: null }), s);
  t.equal('7: settings written meanwhile are not replaced', await finishSetup(secondPc), 'conflict');
  t.equal('7: … the file keeps the first PC\'s settings',
    JSON.parse((await t.readFile(['설정.json'])).toString('utf8')).company.name, firstPc.company.name);
  await t.seedFile(['설정.json'], '{ 고장 난 파일');
  t.equal('7: a new setup still replaces a file that cannot be read', await finishSetup(firstPc), 'saved');
  t.equal('7: … with the new settings', JSON.parse((await t.readFile(['설정.json'])).toString('utf8')).company.name,
    firstPc.company.name);
  await setupPage.close();

  // ---- 8. the checks follow a settings change -------------------------------------------------------------------
  await act('openQuote', QA);
  const partnerWarned = () => page.evaluate(() => (window.__SS_QUOTE_TEST__.app.store.get().open.checks || [])
    .some((c) => c.id === 'leak.term'));
  t.equal('8: no partner name in the checks yet', await partnerWarned(), false);
  const settingsNow = await page.evaluate(() => window.__SS_QUOTE_TEST__.app.store.get().settings);
  await page.evaluate(async (s) => {
    const { actions } = window.__SS_QUOTE_TEST__.app;
    await actions.saveSettings({ ...s, partnerNames: ['테스트산업'] }, { base: s });
  }, settingsNow);
  t.check('8: saving the settings checks the open quote again', await until(partnerWarned, 3000));

  // ---- 9. screen state belongs to one quote ---------------------------------------------------------------------
  await act('setTab', 'header');
  const rate = page.locator('#ed-h-mgmtRate');
  await typeInto(rate, '3%');
  const fieldError = page.locator('.ed-header .ui-field__error');
  t.check('9: a refused rate shows its error', await seen(fieldError));
  await entry('B 검사기 개조').locator('.list-item').click();
  if (await seen(unsaved, 1000)) await button(unsaved, '버리기').click();
  await seen(title().filter({ hasText: 'B 검사기 개조' }));
  t.check('9: another quote does not show that error', await gone(fieldError, 2000));

  // ---- 10. the conflict question of a quote without a file ---------------------------------------------------------
  await button(page, '+ 새 견적').click();
  await until(async () => (await openState()).open?.fileName === null);
  await page.evaluate(() => window.__SS_QUOTE_TEST__.app.actions.showDialog('conflict', {
    conflict: { deleted: false, savedBy: '이검토', savedAt: '2026-12-03T05:00:00.000Z' }, fileName: '아무개.json',
  }));
  const conflict = page.getByRole('dialog', { name: '파일이 바뀌었습니다' });
  t.check('10: the conflict question shows', await seen(conflict));
  t.equal('10: … without 다시 불러오기 for a quote that has no file', await button(conflict, '다시 불러오기').count(), 0);
  await button(conflict, '취소').click();
  await act('closeQuote');
  if (await seen(unsaved, 1000)) await button(unsaved, '버리기').click();
  t.check('10: 버리기 closes the new quote', await until(async () => (await openState()).open === null));

  // ---- 11. two quick opens: the later one wins ---------------------------------------------------------------------
  await page.evaluate((slowName) => {
    const proto = FileSystemFileHandle.prototype;
    const getFile = proto.getFile;
    proto.getFile = async function slowGetFile(...args) {
      if (this.name === slowName && window.__slowRead) await new Promise((done) => { setTimeout(done, 800); });
      return getFile.apply(this, args);
    };
    window.__slowRead = true;
  }, QA);
  await page.evaluate(({ a, b }) => {
    const { actions } = window.__SS_QUOTE_TEST__.app;
    window.__running = Promise.all([actions.openQuote(a), new Promise((done) => { setTimeout(done, 50); }).then(() => actions.openQuote(b))]);
  }, { a: QA, b: QB });
  await finished();
  await page.evaluate(() => { window.__slowRead = false; });
  t.equal('11: the quote opened last is the one shown', (await openState()).open.fileName, QB);

  // ---- 12. files mode ------------------------------------------------------------------------------------------------
  const filesContext = await t.browser.newContext({
    acceptDownloads: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport: { width: 1440, height: 900 },
  });
  await filesContext.addInitScript(() => {
    window.__SS_CSP__ = [];
    for (const name of ['showDirectoryPicker', 'showSaveFilePicker', 'showOpenFilePicker']) {
      try {
        delete window[name];
      } catch {
        // overwritten below
      }
      if (typeof window[name] === 'function') Object.defineProperty(window, name, { value: undefined, configurable: true });
    }
  });
  const fp = t.watch(await filesContext.newPage());
  await fp.goto(url);
  await fp.getByRole('textbox', { name: '이름', exact: true }).fill(USER);
  await button(fp, '파일로 열기').click();
  const choose = async (name, quote) => {
    const [chooser] = await Promise.all([fp.waitForEvent('filechooser'), button(fp, '파일 열기').click()]);
    await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(quote)) });
  };
  const reloadFiles = async () => {
    const answer = (d) => d.accept().catch(() => {});
    fp.on('dialog', answer);
    await fp.reload();
    fp.off('dialog', answer);
    await fp.getByRole('textbox', { name: '이름', exact: true }).fill(USER);
    await button(fp, '파일로 열기').click();
  };
  const qf = quoteOf('qf', '12-파일 견적', S2);
  await choose(workFileName(qf), qf);
  await seen(title(fp).filter({ hasText: '12-파일 견적' }));
  await typeInto(field('attention', fp), '12-임시');
  await fp.waitForTimeout(1000);
  await reloadFiles();
  const newer = quoteOf('qf', '12-파일 견적', S3, { attention: '12-동료가 고침' });
  await choose(workFileName(newer), newer);
  t.check('12: a draft is offered for a newer copy of the file', await seen(recover(fp)));
  t.check('12: … and the question says the file is newer', await seen(recover(fp).getByText('나중에 저장된 파일', { exact: false })));
  await button(recover(fp), '버리기').click();
  await typeInto(field('place', fp), '12-내려받기 전');
  await fp.waitForTimeout(1000);
  const down = await t.download(() => fp.getByRole('button', { name: /^파일로 저장/ }).click(), fp);
  t.equal('12: the download has the edit', JSON.parse(down.bytes.toString('utf8')).header.place, '12-내려받기 전');
  t.equal('12: the draft stays after a download', (await drafts(fp)).filter((d) => d.id === 'qf').length, 1);
  await reloadFiles();
  await choose(workFileName(newer), newer);
  t.check('12: the older file offers the work of the download', await seen(recover(fp)));
  t.equal('12: … without saying the file is newer',
    await recover(fp).getByText('나중에 저장된 파일', { exact: false }).count(), 0);
  await button(recover(fp), '이어서 작업').click();
  t.equal('12: 이어서 작업 brings the downloaded edit back', await field('place', fp).inputValue(), '12-내려받기 전');
  await reloadFiles();
  await choose(down.name, JSON.parse(down.bytes.toString('utf8')));
  t.check('12: the downloaded file itself offers nothing', !(await seen(recover(fp), 1500)));
  t.equal('12: … and its draft is gone', (await drafts(fp)).filter((d) => d.id === 'qf').length, 0);
  await filesContext.close();

  await t.finish();
})().catch((err) => {
  process.stderr.write(`${err.stack || err}\n`);
  process.exit(1);
});
