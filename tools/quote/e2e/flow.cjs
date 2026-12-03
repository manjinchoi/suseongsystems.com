// The whole program in one go, the way the company uses it. Nothing is seeded into the work folder: every file in it
// comes from the screens. An empty folder → the first setup by the approver (seal of this PC included) → cost-ratio
// limits in 설정 → the writer types a quote (M/D rows, item rows, a 일식 group), enters costs, registers a row in the
// catalogue, works through the checks and asks for review → the approver finalizes R0 → the customer workbook and the
// in-house cost workbook, recalculated by LibreOffice → a revision R1 → the R1 workbook taken back in through
// 엑셀 가져오기 → a second quote that picks a row from the catalogue → the phone opens the saved work file.
// Every name and number is invented.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { devices } = require('playwright');
const { launch, ROOT } = require('./lib.cjs');

const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const APPROVER = '이확정';
const WRITER = '김작성';
const FIELD_USER = '현장담당';
const DIR = '견적작업';
const CUSTOMER = '가상상사(주)';
const PROJECT = '시험 설비 이설';
const DATE = '2026-12-03';
const WORK_FILE = `${CUSTOMER}_${PROJECT}.json`;
const R0_BOOK = `견적서_${CUSTOMER}_${PROJECT}_261203_R0.xlsx`;
const R1_BOOK = `견적서_${CUSTOMER}_${PROJECT}_261203_R1.xlsx`;
const REVISION_REASON = '고객 요청으로 구동부 수량 변경';
const PAYMENT = '납품 후 60일 현금 (가상 조건)';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const T = 8000;

(async () => {
  const { normaliseQuote, normaliseSettings } = await mod('quote/js/core/model.js');
  const { readXlsx } = await mod('quote/js/xlsx/read.js');
  const { readCatalog } = await mod('quote/js/xlsx/catalog-io.js');
  const { pngOf } = await mod('tools/quote/tests/paper-helpers.js');

  const t = await launch();
  const { page } = t;
  const url = `${t.base}/quote/`;
  const dlDir = path.join(t.outDir, 'flow');
  fs.rmSync(dlDir, { recursive: true, force: true });
  fs.mkdirSync(dlDir, { recursive: true });

  // ---- helpers ------------------------------------------------------------------------------------------
  const seen = (locator, timeout = T) => locator.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
  const gone = (locator, timeout = T) => locator.first().waitFor({ state: 'hidden', timeout }).then(() => true, () => false);
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  const toast = (p, text) => p.locator('.ui-toast').filter({ hasText: text });
  const settle = (p = page) => p.evaluate(() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 50)); }));
  const until = async (fn, timeout = T) => {
    const end = Date.now() + timeout;
    for (;;) {
      try {
        if (await fn()) return true;
      } catch {
        // not there yet
      }
      if (Date.now() > end) return false;
      await new Promise((done) => { setTimeout(done, 50); });
    }
  };
  const snap = async (name, p = page) => {
    await p.mouse.move(1, 1);
    await settle(p);
    await p.screenshot({ path: path.join(t.outDir, `${name}.png`) });
  };
  const clearToasts = async (p = page) => {
    await p.evaluate(() => document.querySelectorAll('.ui-toast__close').forEach((b) => b.click()));
    await gone(p.locator('.ui-toast'), 2000);
  };
  const textOf = async (locator) => ((await locator.first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const textIs = (locator, text) => until(async () => (await textOf(locator)) === text);
  const openState = () => page.evaluate(() => {
    const { open } = window.__SS_QUOTE_TEST__.app.store.get();
    return open ? { fileName: open.fileName, dirty: open.dirty, quote: open.quote, totalWon: open.totals.totalWon } : null;
  });
  const quoteIs = (test) => until(async () => test((await openState()).quote));
  const savedClean = () => until(async () => {
    const s = await openState();
    return Boolean(s) && !s.dirty;
  });
  const readQuote = async (name) => {
    const bytes = await t.readFile([DIR, name]);
    return bytes === null ? null : JSON.parse(bytes.toString('utf8'));
  };
  const tab = (name) => page.getByRole('tab', { name: new RegExp(`^${name}`) });
  const header = (key) => page.locator(`#ed-h-${key}`);
  const commit = async (locator, text) => {
    await locator.fill(text);
    await locator.press('Enter');
  };
  const press = (key) => page.keyboard.press(key);
  const type = (text) => page.keyboard.type(text);
  const focusIs = (col) => page.waitForFunction(
    (c) => document.activeElement && document.activeElement.dataset && document.activeElement.dataset.col === c,
    col, { timeout: T },
  ).then(() => true, () => false);
  const sumLine = (label) => page.locator('.ed-sum__line').filter({ hasText: label }).locator('dd');
  const sumIs = (label, text) => textIs(sumLine(label), text);
  const total = page.locator('.ed-total__value');
  const totalIs = (text) => textIs(total, text);
  const title = page.locator('.ed-title__name');
  const statusTag = page.locator('.ed-title .ui-tag');
  const editorActions = page.locator('.ed-actions');
  const entries = page.locator('.list-entry');
  const entry = (text) => entries.filter({ hasText: text });
  const settingsDialog = page.getByRole('dialog', { name: '설정' });
  const finalizeDialog = page.getByRole('dialog', { name: '확정' });
  const cost = (pos) => page.getByLabel(`${pos} 원가 단가`, { exact: true });
  const counts = page.locator('.chk-counts');
  const checkLine = (sec, text) => page.locator(`.chk-sec--${sec} .chk-item`)
    .filter({ has: page.locator('.chk-item__title', { hasText: text }) });
  const download = async (name, p = page) => {
    const file = await t.download(() => button(p, name).click(), p);
    fs.writeFileSync(path.join(dlDir, file.name), file.bytes);
    return { ...file, book: readXlsx(new Uint8Array(file.bytes)) };
  };
  const sheet = (book, name) => book.sheets.find((s) => s.name === name);
  const textsOf = (sh) => (sh ? [...sh.cells.values()].map((c) => (typeof c.v === 'string' ? c.v : '')).filter(Boolean) : []);
  /** The cached value of the first formula cell whose formula starts with ROUND(H…, i.e. the 合計金額 of the cover. */
  const coverTotal = (book) => {
    const cover = sheet(book, '견적갑');
    if (!cover) return null;
    for (const c of cover.cells.values()) if (c.f && /^ROUND(DOWN|UP)?\(H\d+,-\d+\)$/.test(c.f)) return c.v;
    return null;
  };
  /** Switches the user of this browser in 설정 → 이 PC → 내 이름 (what two people sharing a PC would do). */
  const becomeUser = async (name) => {
    await button(page, '설정').click();
    await seen(settingsDialog);
    await commit(settingsDialog.getByLabel('내 이름'), name);
    const shown = await seen(page.locator('.app-bar__user').filter({ hasText: name }));
    await settingsDialog.locator('.ui-dialog__foot').getByRole('button', { name: '닫기', exact: true }).click();
    return shown && gone(settingsDialog);
  };
  /** Clicks 확인 on every open warning, one at a time (each click changes the list). */
  const ackAllWarnings = async () => {
    for (let i = 0; i < 15; i += 1) {
      const next = page.locator('.chk-sec--warns .chk-item').filter({ has: button(page, '확인') }).first();
      if ((await next.count()) === 0) return true;
      const text = await textOf(next.locator('.chk-item__title'));
      await button(next, '확인').click();
      await gone(checkLine('warns', text), 3000);
    }
    return false;
  };
  const tickManualChecks = async () => {
    for (const box of await page.locator('.chk-sec--manual').getByRole('checkbox').all()) {
      if (!(await box.isChecked())) await box.check();
    }
  };
  const recalc = (files) => {
    if (spawnSync('which', ['soffice']).status !== 0) {
      process.stdout.write('skip LibreOffice recalculation: soffice is not installed\n');
      return null;
    }
    const run = spawnSync('python3', ['-I', path.join(ROOT, 'tools/quote/scripts/recalc_check.py'), ...files],
      { encoding: 'utf8', timeout: 240000 });
    if (run.status !== 0) process.stdout.write(`${run.stdout}\n${run.stderr}\n`);
    return run.status;
  };

  // ---- 1. an empty folder: the first setup by the approver -------------------------------------------------
  await page.goto(url);
  t.check('a fresh browser shows the start screen', await seen(page.getByRole('heading', { name: '견적 작성', level: 1 })));
  await page.getByRole('textbox', { name: '이름', exact: true }).fill(APPROVER);
  await button(page, '작업 폴더 연결').click();
  t.check('an empty work folder starts the first setup', await seen(page.getByRole('heading', { name: '처음 설정' })));
  const stepTitle = page.locator('.app-setup__title');
  const next = button(page, '다음');
  t.check('step 1 offers the public company facts', await seen(stepTitle.filter({ hasText: '1. 회사 정보' }))
    && (await page.getByLabel('회사 이름').inputValue()) === '주식회사 수성시스템스');
  await next.click();
  t.check('step 2: rates and the rounding', await seen(stepTitle.filter({ hasText: '2. 요율·조정' })));
  await page.getByLabel('관리비 (%)').fill('3');
  await page.getByLabel('기업이윤 (%)').fill('7');
  await page.getByLabel('조정 방식').selectOption({ label: '반올림' });
  await page.getByLabel('조정 단위').selectOption({ label: '백만원' });
  await next.click();
  t.check('step 3: the standard texts', await seen(stepTitle.filter({ hasText: '3. 기본 문구' })));
  await page.getByLabel('유효기간').fill('견적일로부터 30일');
  await page.getByLabel('납기').fill('발주 후 6주');
  await page.getByLabel('대금지불조건').fill(PAYMENT);
  await next.click();
  t.check('step 4: the M/D price', await seen(stepTitle.filter({ hasText: '4. M/D 단가' })));
  await page.getByLabel('M/D 단가 1 이름').fill('기본');
  await page.getByLabel('M/D 단가 1 하루 단가 (원)').fill('300000');
  await next.click();
  t.check('step 5: internal terms and partner names', await seen(stepTitle.filter({ hasText: '5. 내부 용어·협력사명' })));
  await page.getByLabel('협력사명').fill('가상정밀');
  await next.click();
  t.check('step 6: the approver is the user who sets up', await seen(stepTitle.filter({ hasText: '6. 확정자·직인' }))
    && (await page.getByLabel('확정자 이름').inputValue()) === APPROVER);
  const sealPng = pngOf(60, 50, (x, y) => ((x * 3 + y) % 11 === 0 ? [190, 30, 30, 255] : [0, 0, 0, 0]));
  const [sealChooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, '그림 파일로 등록').click()]);
  await sealChooser.setFiles({ name: '직인.png', mimeType: 'image/png', buffer: Buffer.from(sealPng) });
  t.check('the seal of this PC is registered during the setup', await seen(page.getByText('직인이 이 PC에 등록되어 있습니다 (60×50 px).')));
  await button(page, '완료').click();
  t.check('완료 opens the work frame', await seen(page.locator('.app-main')));
  t.check('… with an empty list', await seen(page.getByText('견적이 없습니다')));
  const settingsBytes = await t.readFile(['설정.json']);
  const settingsRead = normaliseSettings(JSON.parse(settingsBytes ? settingsBytes.toString('utf8') : 'null'));
  t.check('설정.json was written and is valid', settingsRead.ok, settingsRead.error);
  t.equal('… the seal is not in the work folder', settingsBytes && /image\/png|base64/.test(settingsBytes.toString('utf8')), false);
  await clearToasts();

  // ---- 2. the approver sets the cost-ratio limits, then the writer takes the PC ----------------------------
  await button(page, '설정').click();
  t.check('설정 opens', await seen(settingsDialog));
  await settingsDialog.getByLabel('적정 (%)').fill('78');
  await settingsDialog.getByLabel('하한 (%)').fill('88');
  await button(settingsDialog, '저장').click();
  t.check('… saving closes it', await gone(settingsDialog));
  const saved = normaliseSettings(JSON.parse((await t.readFile(['설정.json'])).toString('utf8')));
  t.equal('the limits are in 설정.json', saved.ok && JSON.stringify(saved.settings.thresholds),
    JSON.stringify({ ok: 78, floor: 88, max: 100 }));
  t.check('the writer takes over the PC', await becomeUser(WRITER));

  // ---- 3. the writer types the quote -----------------------------------------------------------------------
  await button(page, '+ 새 견적').click();
  t.check('+ 새 견적 opens an unsaved quote', await seen(title.filter({ hasText: '새 견적' })));
  t.equal('the rates come from the setup', `${await header('mgmtRate').inputValue()} ${await header('profitRate').inputValue()}`, '3 7');
  t.equal('… the validity, delivery and payment too',
    [await header('validity').inputValue(), await header('delivery').inputValue(), await header('payment').inputValue()].join(' / '),
    `견적일로부터 30일 / 발주 후 6주 / ${PAYMENT}`);
  t.check('… and the M/D note of the setup', (await page.locator('#ed-note-0').inputValue()).includes('{M/D단가}'));
  await commit(header('customer'), CUSTOMER);
  await commit(header('attention'), '홍길동 과장 (생산기술팀)');
  await commit(header('project'), PROJECT);
  await header('date').fill(DATE);
  await header('date').press('Tab');
  await commit(header('place'), '귀사 제2공장');
  t.check('the title follows the project', await seen(title.filter({ hasText: PROJECT })));

  await tab('내역').click();
  // group 1: 설계, two M/D rows at the setup's M/D price
  await button(page, '+ 그룹').click();
  t.check('+ 그룹 puts the focus in the group name', await focusIs('name'));
  await type('설계');
  await button(page, '+ M/D 품목').click();
  for (const [name, people, days, last] of [['기구 설계', '2', '5', false], ['제어 설계', '1', '6', true]]) {
    await focusIs('name');
    await type(name);
    await press('Tab');
    await type(people);
    await press('Tab');
    await type(days);
    await press('Tab'); // 단가: kept from the M/D price
    await press('Tab'); // 근거
    await press('Tab'); // 비고
    if (!last) await press('Enter');
  }
  t.check('group 1 holds two M/D rows at 300,000', await quoteIs((q) => q.groups[0].rows.length === 2
    && q.groups[0].rows.every((r) => r.kind === 'md' && r.price === 300000)));
  // group 2: 제작, three item rows (Enter after the price starts the next row)
  await button(page, '+ 그룹').click();
  await focusIs('name');
  await type('제작');
  await press('Tab');
  await type('컨베이어 L=18m');
  await button(page, '+ 품목').click();
  const items = [
    ['분리·이동', 'L=18m', '1', '식', '6400'],
    ['구동부 재조립', '3.7kW 모터', '3', 'SET', '1150'],
    ['지지 프레임 보강', 'SS400 □100', '4', 'EA', '780'],
  ];
  for (let i = 0; i < items.length; i += 1) {
    await focusIs('name');
    for (const [j, text] of items[i].entries()) {
      await type(text);
      if (j < 4) await press('Tab');
    }
    await press(i < items.length - 1 ? 'Enter' : 'Tab');
  }
  t.check('group 2 holds the three item rows', await quoteIs((q) => q.groups[1].rows.map((r) => `${r.name}:${r.qtyMilli}:${r.price}`).join('|')
    === '분리·이동:1000:6400000|구동부 재조립:3000:1150000|지지 프레임 보강:4000:780000'));
  // group 3: 시운전, one amount (일식)
  await button(page, '+ 그룹').click();
  await focusIs('name');
  await type('시운전·교육');
  await button(page, '3번 그룹 일식').click();
  t.check('일식 puts the focus in the group amount', await focusIs('amount'));
  await type('1230');
  await press('Enter');
  t.check('… one 1 식 row of 1,230,000', await quoteIs((q) => q.groups[2].lump && q.groups[2].rows.length === 1
    && q.groups[2].rows[0].price === 1230000));

  t.check('직접비 합계 19,000,000', await sumIs('직접비 합계', '19,000,000'));
  t.check('관리비 3% 570,000', await sumIs('관리비 3%', '570,000'));
  t.check('기업이윤 7% 1,330,000', await sumIs('기업이윤 7%', '1,330,000'));
  t.check('소계 20,900,000', await sumIs('소계', '20,900,000'));
  t.check('合計金額 21,000,000 (백만원 반올림)', await totalIs('21,000,000'));
  await snap('flow-items');

  await title.click();
  await clearToasts();
  await press('Control+s');
  t.check('Ctrl+S saves the new quote', await seen(toast(page, '저장했습니다.')) && await savedClean());
  const first = await readQuote(WORK_FILE);
  t.check('the work file is <거래처>_<공사명>.json', first !== null, (await t.listDir([DIR])).join(', '));
  const firstRead = normaliseQuote(first);
  t.check('… and a valid quote', firstRead.ok, firstRead.error);
  t.equal('… written by the writer', first && `${first.meta.createdBy} ${first.meta.savedBy} ${first.meta.status}`, `${WRITER} ${WRITER} draft`);
  t.check('the list shows it with its total', await seen(entry(PROJECT).filter({ hasText: '21,000,000' })));

  // ---- 4. costs --------------------------------------------------------------------------------------------
  await tab('원가·마진').click();
  for (const [pos, unitCost] of [['1-1', '200,000'], ['1-2', '200,000'], ['2-1', '4,900,000'], ['2-2', '900,000'],
    ['2-3', '470,000'], ['3-1', '1,000,000']]) {
    await commit(cost(pos), unitCost);
  }
  const card = (label) => page.locator('.cost-card').filter({ has: page.locator('dt', { hasText: label }) }).locator('dd');
  t.check('총원가 13,680,000', await textIs(card('총원가 (입력분)'), '13,680,000'));
  t.check('이익 7,320,000', await textIs(card('이익'), '7,320,000'));
  t.check('이익률 34.9% · 원가율 65.1%', await textIs(card('이익률 · 원가율'), '34.9% 원가율 65.1%'));
  t.check('the 1,230,000 row at 81.3 % is above the 적정 limit (주의)',
    await textIs(page.locator('tr.cost-row').filter({ hasText: '81.3%' }).locator('.cost-verdict'), '주의'));
  t.check('the right panel shows the ratio', await seen(page.locator('.ed-side').getByText('원가율 65.1%')));

  // ---- 5. a row into the catalogue -------------------------------------------------------------------------
  await tab('내역').click();
  await page.getByRole('checkbox', { name: '2-2 선택', exact: true }).check();
  await button(page, '단가표에 등록 (1)').click();
  const register = page.getByRole('dialog', { name: '단가표에 등록' });
  t.check('단가표에 등록 lists the ticked row', await seen(register.locator('.pick-reg-row').filter({ hasText: '구동부 재조립' })));
  await button(register, '등록').click();
  t.check('… and writes the catalogue file', await seen(toast(page, '단가표에 1건 등록했습니다')));
  const catalogBytes = await t.readFile(['품목단가표.xlsx']);
  const catalog = catalogBytes ? readCatalog(readXlsx(new Uint8Array(catalogBytes))).rows : [];
  t.equal('품목단가표.xlsx holds the row with its price and cost', JSON.stringify(catalog.map((r) => [r.name, r.unit, r.price, r.cost])),
    JSON.stringify([['구동부 재조립', 'SET', 1150000, 900000]]));

  // ---- 6. the checks; the writer asks for review -------------------------------------------------------------
  await tab('점검').click();
  const openChecks = () => page.evaluate(() => window.__SS_QUOTE_TEST__.app.store.get().open.checks
    .filter((c) => c.level === 'error' || c.level === 'warn').map((c) => `${c.level} ${c.id} ${c.title}`).join(' | '));
  t.check('the checks show no error', await until(async () => /^오류 0 · /.test(await textOf(counts))), await openChecks());
  t.check('… the rounding warning with its figure', await seen(checkLine('warns', '반올림으로 합계가 100,000원 올라갑니다')));
  t.check('the writer acknowledges every warning', await ackAllWarnings());
  await tickManualChecks();
  t.check('… ticks the manual checks', await until(async () => {
    const q = (await openState()).quote;
    return q.manualChecks.drawingQty?.by === WRITER && q.manualChecks.printCheck?.by === WRITER;
  }));
  t.check('… and is told to ask the approver', await seen(page.getByText('남은 오류·경고가 없습니다. 확정자에게 검토를 요청하세요.')));
  t.equal('the writer has no 확정 button', await button(editorActions, '확정').count(), 0);
  await clearToasts();
  await button(editorActions, '검토 요청').click();
  t.check('검토 요청 saves the quote', await seen(toast(page, '저장했습니다.')) && await savedClean());
  t.check('… marked 검토요청', await textIs(statusTag, '검토요청'));
  t.equal('… in the work file too', (await readQuote(WORK_FILE)).meta.status, 'review');

  // ---- 7. the approver finalizes R0 ------------------------------------------------------------------------
  t.check('the approver takes over the PC', await becomeUser(APPROVER));
  t.check('the approver sees 확정', await seen(button(editorActions, '확정')));
  await button(editorActions, '확정').click();
  t.check('the finalize dialog shows the total', await seen(finalizeDialog.locator('.chk-fin__total').filter({ hasText: '21,000,000' })));
  t.check('… R0', await seen(finalizeDialog.locator('dd').filter({ hasText: /^R0$/ })));
  t.check('… the seal of this PC', await seen(finalizeDialog.getByText('직인: 이 PC에 등록됨')));
  t.equal('… nothing open blocks it', await finalizeDialog.locator('.chk-fin__block').count(), 0);
  await snap('flow-finalize');
  await clearToasts();
  await button(finalizeDialog, '확정').click();
  t.check('R0으로 확정했습니다', await seen(toast(page, 'R0으로 확정했습니다')));
  t.check('… the quote is final and saved', await textIs(statusTag, '확정') && await savedClean());
  const r0 = await readQuote(WORK_FILE);
  t.equal('the work file is final R0 by the approver', `${r0.meta.status} R${r0.meta.rev} ${r0.meta.savedBy}`, `final R0 ${APPROVER}`);
  t.equal('… with one revision record', r0.revisions.length, 1);
  await tab('기본정보').click();
  t.check('a final quote cannot be typed into', await header('customer').isDisabled());

  // ---- 8. the documents of R0 --------------------------------------------------------------------------------
  await tab('미리보기').click();
  t.check('the preview shows two pages or more', await until(async () => (await page.locator('.out-paper .paper-frame').count()) >= 2));
  t.check('… the seal is put in by itself', await until(() => page.getByRole('checkbox', { name: '직인 넣기', exact: true }).isChecked()));
  t.check('… the M/D price of the setup fills the note', await until(async () => (
    (await page.locator('.out-paper .paper-root').textContent()) || '').includes('단가는 300,000원/일입니다')));
  await snap('flow-output');
  const bookR0 = await download('엑셀 받기');
  t.equal('엑셀 받기: the file name', bookR0.name, R0_BOOK);
  t.equal('… cover and detail', bookR0.book.sheets.map((s) => s.name).join(','), '견적갑,내역서');
  t.equal('… 合計金額 21,000,000', coverTotal(bookR0.book), 21000000);
  t.equal('… logo and seal on the cover', bookR0.book.images.map((i) => i.sheet).join(','), '견적갑,견적갑');
  t.check('… no draft mark', !textsOf(sheet(bookR0.book, '견적갑')).includes('초 안'));
  t.check('… the filled M/D note', textsOf(sheet(bookR0.book, '견적갑')).some((v) => v.includes('300,000원/일')));
  t.check('… no internal word in the customer workbook',
    !bookR0.book.sheets.some((s) => textsOf(s).some((v) => /원가|마진|이익률|가상정밀/.test(v))));
  await clearToasts();
  const internal = await download('내부용 원가계산서 받기');
  t.check('내부용 원가계산서: [내부] … _R0.xlsx', internal.name.startsWith('[내부] 원가계산서_') && internal.name.endsWith('_R0.xlsx'), internal.name);
  t.check('… holds the costs', internal.book.sheets.some((s) => textsOf(s).some((v) => v.includes('단가 근거'))));
  await clearToasts();

  // ---- 9. revision R1 ------------------------------------------------------------------------------------
  await button(editorActions, '개정 시작').click();
  t.check('개정 시작 opens R1 as a draft', await seen(toast(page, '개정 R1 작성을 시작했습니다')) && await textIs(statusTag, '작성중'));
  await tab('내역').click();
  await commit(page.getByLabel('2-2 수량', { exact: true }), '5');
  t.check('5 SET instead of 3: 合計金額 23,000,000', await totalIs('23,000,000'));
  t.check('… 소계 23,430,000', await sumIs('소계', '23,430,000'));
  await tab('점검').click();
  t.check('R1 shows what changed against R0', await seen(page.getByText('직전 제출본 대비 변경')));
  t.check('… warnings acknowledged again', await ackAllWarnings());
  await tickManualChecks();
  await button(editorActions, '확정').click();
  t.check('the dialog names R1 and its predecessor', await seen(finalizeDialog.locator('dd').filter({ hasText: 'R1 (직전 제출본 R0)' })));
  t.check('… and the change against R0', await textIs(finalizeDialog.locator('.chk-fin__diff'),
    '직전 제출본 대비 1곳 변경 · 合計金額 증감 +2,000,000원'));
  await button(finalizeDialog, '확정').click();
  t.check('R1 needs a reason', await seen(finalizeDialog.locator('.ui-field__error').filter({ hasText: '개정본은 변경 사유를 적어야 확정할 수 있습니다' })));
  await finalizeDialog.getByRole('textbox', { name: '변경 사유', exact: true }).fill(REVISION_REASON);
  await clearToasts();
  await button(finalizeDialog, '확정').click();
  t.check('R1로 확정했습니다', await seen(toast(page, 'R1로 확정했습니다')) && await savedClean());
  const r1 = await readQuote(WORK_FILE);
  t.equal('the same work file is now final R1', `${r1.meta.status} R${r1.meta.rev}`, 'final R1');
  t.equal('… with two revision records', r1.revisions.length, 2);
  t.equal('… the second one with the reason', r1.revisions[1].reason, REVISION_REASON);
  await tab('미리보기').click();
  const bookR1 = await download('엑셀 받기');
  t.equal('R1 workbook: the file name', bookR1.name, R1_BOOK);
  t.equal('… 合計金額 23,000,000', coverTotal(bookR1.book), 23000000);
  t.check('… the revision line with the reason', textsOf(sheet(bookR1.book, '견적갑')).some((v) => v.includes(REVISION_REASON)));
  await clearToasts();

  // ---- 10. LibreOffice recalculates every downloaded workbook to the same values ------------------------------
  const status = recalc([bookR0.name, internal.name, bookR1.name].map((name) => path.join(dlDir, name)));
  if (status !== null) t.equal('LibreOffice: every cached value is what the formula gives', status, 0);

  // ---- 11. the R1 workbook comes back in through 엑셀 가져오기 -----------------------------------------------------
  await button(page, '엑셀 가져오기').click();
  const importDialog = page.getByRole('dialog', { name: '엑셀 가져오기' });
  t.check('엑셀 가져오기 opens', await seen(importDialog));
  const [bookChooser] = await Promise.all([page.waitForEvent('filechooser'), button(importDialog, '파일 고르기').click()]);
  await bookChooser.setFiles({ name: bookR1.name, mimeType: XLSX_MIME, buffer: bookR1.bytes });
  const importLine = importDialog.locator('tr.imp-file').filter({ hasText: bookR1.name });
  t.check('… reads the program\'s own workbook', await seen(importLine.locator('.imp-file__total').filter({ hasText: '23,000,000' })));
  t.equal('… with customer and project', `${await textOf(importLine.locator('.imp-file__customer'))} / ${await textOf(importLine.locator('.imp-file__project'))}`,
    `${CUSTOMER} / ${PROJECT}`);
  const saveImport = importDialog.locator('.ui-dialog__foot').getByRole('button', { name: /^선택한 \d+건 저장$/ });
  t.check('… and offers it for saving', await textIs(saveImport, '선택한 1건 저장'));
  await saveImport.click();
  t.check('… saves it', await seen(toast(page, '1건을 가져왔습니다')));
  await importDialog.locator('.ui-dialog__foot').getByRole('button', { name: '닫기', exact: true }).click();
  t.check('… and closes', await gone(importDialog));
  const names = await t.listDir([DIR]);
  const importedName = names.find((n) => n !== WORK_FILE);
  const imported = importedName ? await readQuote(importedName) : null;
  t.check('the imported quote is a second file next to the original', names.length === 2 && Boolean(imported), names.join(', '));
  t.equal('… an imported quote of the same total', imported && `${imported.meta.status} ${imported.pricing.adjust.mode}`, 'imported round');
  t.equal('… with the rows of R1', imported && imported.groups.flatMap((g) => g.rows).map((r) => r.qtyMilli).join(','),
    r1.groups.flatMap((g) => g.rows).map((r) => r.qtyMilli).join(','));
  t.check('the list shows both', await until(async () => (await entries.count()) === 2));
  t.check('… the imported one tagged 가져옴', await seen(entries.locator('.ui-tag').filter({ hasText: '가져옴' })));

  // ---- 12. a second quote picks the catalogue row ---------------------------------------------------------------
  await button(page, '+ 새 견적').click();
  t.check('a second new quote', await seen(title.filter({ hasText: '새 견적' })));
  await commit(header('customer'), '예시기계(주)');
  await commit(header('project'), '가상 컨베이어 보수');
  await tab('내역').click();
  await button(page, '+ 그룹').click();
  await focusIs('name');
  await type('보수');
  await button(page, '품목 불러오기').click();
  const picker = page.getByRole('dialog', { name: '품목 불러오기' });
  t.check('품목 불러오기 opens', await seen(picker));
  await picker.getByRole('textbox', { name: '품목 검색', exact: true }).fill('구동부');
  t.check('… finds the catalogue row', await seen(picker.getByRole('heading', { name: '품목단가표 · 1건' })));
  t.check('… and the row of the past quotes', await seen(picker.getByRole('heading', { name: /^과거 견적 · \d+건$/ })));
  await picker.locator('.pick-hit').filter({ hasText: '구동부 재조립' }).first()
    .getByRole('button', { name: '구동부 재조립 넣기' }).click();
  await button(picker.locator('.ui-dialog__foot'), '닫기').click();
  t.check('the row comes in with its price and cost, to be re-checked', await quoteIs((q) => {
    const row = q.groups[0] && q.groups[0].rows[0];
    return Boolean(row) && row.name === '구동부 재조립' && row.price === 1150000 && row.recheck === true;
  }));
  await title.click();
  await clearToasts();
  await press('Control+s');
  t.check('the second quote is saved', await seen(toast(page, '저장했습니다.')) && await savedClean());
  t.equal('three quotes in the folder', (await t.listDir([DIR])).length, 3);

  // ---- 13. a reload: straight back into the work frame ----------------------------------------------------------
  await page.reload();
  t.check('after a reload the folder and the list come back', await until(async () => (await entries.count()) === 3));
  t.check('… with the approver still the user of this PC', await seen(page.locator('.app-bar__user').filter({ hasText: APPROVER })));

  // ---- 14. the phone opens the work file ---------------------------------------------------------------------
  const phoneContext = await t.browser.newContext({ ...devices['Pixel 7'], acceptDownloads: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  await phoneContext.addInitScript(() => {
    window.__SS_CSP__ = [];
    document.addEventListener('securitypolicyviolation', (e) => { window.__SS_CSP__.push(`${e.violatedDirective} ${e.blockedURI}`); });
    delete window.showDirectoryPicker;
    delete window.showSaveFilePicker;
    delete window.showOpenFilePicker;
  });
  const phone = t.watch(await phoneContext.newPage());
  await phone.goto(url);
  await phone.getByRole('textbox', { name: '이름', exact: true }).fill(FIELD_USER);
  await button(phone, '파일로 열기').click();
  const workBytes = await t.readFile([DIR, WORK_FILE]);
  const [phoneChooser] = await Promise.all([phone.waitForEvent('filechooser'), button(phone, '파일 열기').click()]);
  await phoneChooser.setFiles({ name: WORK_FILE, mimeType: 'application/json', buffer: workBytes });
  t.check('the phone shows the total of R1', await until(async () => (await textOf(phone.locator('.ph-card__total .ui-num'))) === '23,000,000'));
  t.check('… as a final quote that stays read-only', await seen(phone.getByText('확정된 견적입니다. PC에서 개정을 시작해야 고칠 수 있습니다.')));
  await button(phone, '미리보기').click();
  t.check('… and previews its pages', await until(async () => (await phone.locator('.ph-paper .paper-frame').count()) >= 2));
  t.check('… without sideways scrolling', await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await snap('flow-phone', phone);
  for (const v of await phone.evaluate(() => window.__SS_CSP__ || [])) t.problems.push(`CSP violation (phone): ${v}`);
  await phoneContext.close();

  await t.finish();
})().catch((err) => {
  process.stdout.write(`FAIL unexpected: ${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
});
