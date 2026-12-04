// The app frame: start screen, first setup (처음 설정), the work frame with the placeholder panes, the settings dialog
// (save, conflict, read-only for non-approvers, seal of this computer), an unreadable 설정.json, files mode on a
// PC without folder access and on a phone, and narrow windows.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { devices } = require('playwright');
const { launch, ROOT } = require('./lib.cjs');

const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const USER = '김작성';
const OTHER = '이검토';
const SETTINGS = ['설정.json'];
const T = 6000;

(async () => {
  const { normaliseSettings } = await mod('quote/js/core/model.js');
  const { pngOf, coverLikeSheet, workbookOf } = await mod('tools/quote/tests/paper-helpers.js');
  const { writeXlsx } = await mod('quote/js/xlsx/write.js');

  const t = await launch();
  const { page } = t;
  const url = `${t.base}/quote/`;

  // ---- helpers ------------------------------------------------------------------------------------------
  const seen = (locator, timeout = T) => locator.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
  const gone = (locator, timeout = T) => locator.first().waitFor({ state: 'hidden', timeout }).then(() => true, () => false);
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  // The footer's 닫기 (the corner × and the toasts' close buttons are also named 닫기).
  const closeBtn = (d) => d.locator('.ui-dialog__foot').getByRole('button', { name: '닫기', exact: true });
  const toast = (p, text) => p.locator('.ui-toast').filter({ hasText: text });
  const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const settingsOnDisk = async (p = page) => {
    const bytes = await t.readFile(SETTINGS, p);
    return bytes === null ? null : bytes.toString('utf8');
  };
  /** Picture of the window as it shows (a dialog is drawn where it is, not on a full-page canvas). */
  const snap = async (name, p = page) => {
    fs.mkdirSync(t.outDir, { recursive: true });
    await p.mouse.move(1, 1);
    await p.evaluate(() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 50)); }));
    await p.screenshot({ path: path.join(t.outDir, `${name}.png`) });
  };
  /** A further browser context like the one launch() makes (same CSP capture; optional folder hook). */
  const extraPages = [];
  const openContext = async ({ folderHook = false, noPicker = false, device = null, viewport = null } = {}) => {
    const context = await t.browser.newContext({
      acceptDownloads: true,
      locale: 'ko-KR',
      timezoneId: 'Asia/Seoul',
      ...(device ? devices[device] : { viewport: viewport || { width: 1440, height: 900 } }),
    });
    await context.addInitScript(() => {
      window.__SS_CSP__ = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__SS_CSP__.push(`${e.violatedDirective} ${e.blockedURI}`);
      });
    });
    if (folderHook) {
      await context.addInitScript(() => {
        window.__SS_QUOTE_TEST__ = { pickDir: () => navigator.storage.getDirectory() };
      });
    }
    if (noPicker) {
      await context.addInitScript(() => {
        try {
          delete window.showDirectoryPicker;
        } catch {
          // fall through to the overwrite below
        }
        if (typeof window.showDirectoryPicker === 'function') {
          Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true });
        }
      });
    }
    const p = t.watch(await context.newPage());
    extraPages.push(p);
    return p;
  };
  const collectCsp = async (p) => {
    try {
      for (const v of await p.evaluate(() => window.__SS_CSP__ || [])) t.problems.push(`CSP violation: ${v}`);
    } catch {
      // the page is gone
    }
  };

  /**
   * Goes through the six steps of the first setup with the binding sample values. With `narrow` it also measures
   * every step for sideways scrolling; with `shot` it takes the picture of the refused rates step.
   */
  async function runWizard({ approver, narrow = false, shot = false, label = '' }) {
    const next = button(page, '다음');
    const title = page.locator('.app-setup__title');
    const missing = page.locator('.app-setup__missing');
    const at = async (text) => (await seen(title.filter({ hasText: text }))) || (await title.innerText().catch(() => '?'));
    const measure = async (step) => {
      if (!narrow) return;
      const over = await sideways(page);
      t.check(`${label}360 px: no sideways scroll on the setup step ${step}`, over <= 0, `${over}px too wide`);
    };

    t.equal(`${label}step 1 is 회사 정보`, await at('1. 회사 정보'), true);
    t.equal(`${label}company name is prefilled from the public company facts`,
      await page.getByLabel('회사 이름').inputValue(), '주식회사 수성시스템스');
    t.equal(`${label}FAX is optional and starts empty`, await page.getByLabel('FAX').inputValue(), '');
    await measure(1);
    await next.click();

    t.equal(`${label}step 2 is 요율·조정`, await at('2. 요율·조정'), true);
    t.equal(`${label}rates start empty (no company numbers in code)`,
      [await page.getByLabel('관리비 (%)').inputValue(), await page.getByLabel('기업이윤 (%)').inputValue()].join('|'), '|');
    await next.click();
    t.check(`${label}rates step refuses to go on and names what is missing`,
      await seen(missing.filter({ hasText: '관리비 요율, 기업이윤 요율, 조정 방식' })),
      await missing.innerText().catch(() => 'no list'));
    t.equal(`${label}still on step 2 after the refusal`, await at('2. 요율·조정'), true);
    t.check(`${label}the missing rate is marked at its field`, await seen(page.getByText('관리비 요율을 입력하세요')));
    await measure('2 (refused)');
    if (shot) await snap('shell-setup');
    await page.getByLabel('관리비 (%)').fill('3');
    await page.getByLabel('기업이윤 (%)').fill('7.5000');
    await page.getByLabel('조정 방식').selectOption({ label: '반올림' });
    t.check(`${label}the unit is still required after the mode`, await seen(page.getByText('조정 단위를 고르세요')));
    await page.getByLabel('조정 단위').selectOption({ label: '백만원' });
    await page.getByLabel('기업이윤 (%)').fill('7');
    await page.getByLabel('기업이윤 (%)').press('Tab');
    t.check(`${label}the adjust rule is spelt out`,
      await seen(page.getByText('합계 금액(合計金額)을 백만원 단위로 반올림합니다.')));
    t.check(`${label}no error line once the rates are complete`, await gone(missing));
    await next.click();

    t.equal(`${label}step 3 is 기본 문구`, await at('3. 기본 문구'), true);
    t.check(`${label}the {M/D단가} hint is shown`, await seen(page.getByText('{M/D단가}는 견적에 쓴 M/D 단가(원)로 바뀝니다', { exact: false })));
    t.check(`${label}the default 特記事項 lines are there`, (await page.locator('.app-notes__row').count()) >= 1);
    await page.getByLabel('유효기간').fill('견적일로부터 30일');
    await measure(3);
    await next.click();

    t.equal(`${label}step 4 is M/D 단가`, await at('4. M/D 단가'), true);
    await next.click();
    t.check(`${label}M/D step refuses to go on without a price`, await seen(missing.filter({ hasText: 'M/D 단가' })));
    await page.getByLabel('M/D 단가 1 이름').fill('기본');
    await page.getByLabel('M/D 단가 1 하루 단가 (원)').fill('300000');
    await page.getByLabel('M/D 단가 1 하루 단가 (원)').press('Tab');
    t.equal(`${label}the price is shown with thousands separators after the edit`,
      await page.getByLabel('M/D 단가 1 하루 단가 (원)').inputValue(), '300,000');
    await button(page, '+ 단가 추가').click();
    await page.getByLabel('M/D 단가 2 이름').fill('기본');
    await page.getByLabel('M/D 단가 2 하루 단가 (원)').fill('12.5');
    await next.click();
    t.check(`${label}a second price with the same name is refused`, await seen(page.getByText('같은 이름이 이미 있습니다')));
    t.check(`${label}a price with decimals is refused`, await seen(page.getByText('원 단위 정수로 입력하세요')));
    await button(page, 'M/D 단가 2 지우기').click();
    await measure(4);
    await next.click();

    t.equal(`${label}step 5 is 내부 용어·협력사명`, await at('5. 내부 용어·협력사명'), true);
    t.check(`${label}an empty partner list is flagged`, await seen(page.getByText('협력사명이 비어 있으면', { exact: false })));
    await measure(5);
    await next.click();

    t.equal(`${label}step 6 is 확정자·직인`, await at('6. 확정자·직인'), true);
    t.equal(`${label}the approver defaults to the user's name`, await page.getByLabel('확정자 이름').inputValue(), approver);
    t.check(`${label}seal registration is offered (optional)`, await seen(button(page, '그림 파일로 등록')));
    await measure(6);
    await button(page, '이전').click();
    t.equal(`${label}이전 goes back a step`, await at('5. 내부 용어·협력사명'), true);
    await next.click();
    await button(page, '완료').click();
  }

  // ---- 1. start screen ----------------------------------------------------------------------------------
  const res = await page.goto(url);
  t.equal('page answers 200', res.status(), 200);
  t.check('fresh profile shows the start screen', await seen(page.getByRole('heading', { name: '견적 작성', level: 1 })));
  t.check('start screen offers 작업 폴더 연결', await seen(button(page, '작업 폴더 연결')));
  t.check('start screen offers 파일로 열기', await seen(button(page, '파일로 열기')));
  t.check('no reconnect button without a remembered folder', (await page.getByRole('button', { name: '폴더 다시 연결' }).count()) === 0);
  await snap('shell-start');
  await button(page, '작업 폴더 연결').click();
  t.check('connecting without a name is refused', await seen(page.getByText('이름을 입력하세요.')));
  t.check('nothing was written without a name', (await settingsOnDisk()) === null);

  // ---- 2. connect and first setup -----------------------------------------------------------------------
  await page.getByRole('textbox', { name: '이름', exact: true }).fill(USER);
  await button(page, '작업 폴더 연결').click();
  t.check('a folder without 설정.json opens the first setup', await seen(page.getByRole('heading', { name: '처음 설정' })));
  t.check('the top bar shows the connected folder', await seen(page.locator('.app-bar__folder').filter({ hasText: '작업 폴더 · 브라우저 임시 폴더 · 연결됨' })));
  t.equal('no 설정 button during the first setup', await button(page, '설정').count(), 0);
  await runWizard({ approver: USER, shot: true });

  // ---- 3. the work frame --------------------------------------------------------------------------------
  t.check('완료 enters the work frame', await seen(page.locator('.app-main')));
  t.check('the empty quote list is shown', await seen(page.getByText('견적이 없습니다')));
  t.check('the empty editor is shown', await seen(page.getByText('열린 견적이 없습니다')));
  t.check('saving the settings is confirmed', await seen(toast(page, '설정을 저장했습니다.')));
  t.check('the top bar shows the user', await seen(page.locator('.app-bar__user').filter({ hasText: USER })));
  const frame = await page.evaluate(() => {
    const list = document.querySelector('.app-pane--list').getBoundingClientRect();
    const root = getComputedStyle(document.querySelector('.app-root.is-main'));
    return { list: Math.round(list.width), minWidth: root.minWidth };
  });
  t.equal('the list pane is 280 px wide', frame.list, 280);
  t.equal('the work frame is at least 1080 px wide', frame.minWidth, '1080px');
  await snap('shell-main');

  const firstText = await settingsOnDisk();
  t.check('설정.json was written into the work folder', firstText !== null);
  const first = normaliseSettings(JSON.parse(firstText || 'null'));
  t.check('설정.json is accepted by normaliseSettings', first.ok, first.error);
  if (first.ok) {
    const s = first.settings;
    t.equal('settings: company name', s.company.name, '주식회사 수성시스템스');
    t.equal('settings: rates 3 and 7, no 안전관리비 default', JSON.stringify(s.rates),
      JSON.stringify({ mgmt: 3, profit: 7, safety: null }));
    t.equal('settings: 백만원 반올림', JSON.stringify(s.adjust), JSON.stringify({ mode: 'round', unit: 1000000 }));
    t.equal('settings: one M/D price 기본 300,000', JSON.stringify(s.mdRates), JSON.stringify([{ name: '기본', price: 300000 }]));
    t.equal('settings: approver is the user', s.approver, USER);
    t.equal('settings: validity as typed', s.defaults.validity, '견적일로부터 30일');
    t.equal('settings: thresholds untouched', JSON.stringify(s.thresholds), JSON.stringify({ ok: null, floor: null, max: 100 }));
    t.check('settings: the default 特記事項 lines are kept', s.defaults.notes.length > 0
      && s.defaults.notes.some((line) => line.includes('{M/D단가}')));
  }

  // ---- 4. reload: straight into the work frame ----------------------------------------------------------
  await page.reload();
  t.check('after a reload the work frame comes back', await seen(page.locator('.app-main')));
  t.equal('no first setup after a reload', await page.getByRole('heading', { name: '처음 설정' }).count(), 0);

  // ---- 5. settings dialog: change and save --------------------------------------------------------------
  await button(page, '설정').click();
  const dialog = page.getByRole('dialog', { name: '설정' });
  t.check('설정 opens the settings dialog', await seen(dialog));
  t.equal('the approver can edit: 저장 is offered', await button(dialog, '저장').count(), 1);
  t.equal('the dialog shows the saved validity', await dialog.getByLabel('유효기간').inputValue(), '견적일로부터 30일');
  t.check('the dialog shows the program version', await seen(dialog.getByText('프로그램 버전', { exact: false })));
  await dialog.getByLabel('유효기간').fill('견적일로부터 60일');
  await snap('shell-settings');
  await button(dialog, '저장').click();
  t.check('saving closes the dialog', await gone(dialog));
  const second = normaliseSettings(JSON.parse((await settingsOnDisk()) || 'null'));
  t.equal('the changed validity is in 설정.json', second.ok && second.settings.defaults.validity, '견적일로부터 60일');
  t.equal('the rest of 설정.json is unchanged', second.ok && JSON.stringify(second.settings.mdRates),
    JSON.stringify([{ name: '기본', price: 300000 }]));

  // Closing with unsaved changes asks first.
  await button(page, '설정').click();
  await dialog.getByLabel('납기').fill('발주 후 8주');
  await closeBtn(dialog).click();
  t.check('closing with unsaved changes asks first', await seen(dialog.getByText('저장하지 않은 변경이 있습니다', { exact: false })));
  await button(dialog, '버리고 닫기').click();
  t.check('버리고 닫기 closes without saving', await gone(dialog));
  const afterDiscard = normaliseSettings(JSON.parse((await settingsOnDisk()) || 'null'));
  t.equal('nothing was written by 버리고 닫기', afterDiscard.ok && afterDiscard.settings.defaults.delivery, '');

  // ---- 6. settings dialog: somebody else changed 설정.json meanwhile -----------------------------------
  await button(page, '설정').click();
  await dialog.getByLabel('납기').fill('발주 후 8주');
  const theirs = JSON.parse(await settingsOnDisk());
  theirs.defaults.validity = '견적일로부터 90일';
  await t.seedFile(SETTINGS, JSON.stringify(theirs, null, 1));
  await button(dialog, '저장').click();
  t.check('a conflicting save is refused with a message',
    await seen(toast(page, '다른 사람이 설정을 바꿨습니다. 다시 열어 확인하세요.')));
  t.check('the dialog closes after the conflict', await gone(dialog));
  const kept = normaliseSettings(JSON.parse((await settingsOnDisk()) || 'null'));
  t.equal('the other change is kept on disk', kept.ok && kept.settings.defaults.validity, '견적일로부터 90일');
  t.equal('our change was not written', kept.ok && kept.settings.defaults.delivery, '');
  await button(page, '설정').click();
  t.equal('the dialog now shows the other change', await dialog.getByLabel('유효기간').inputValue(), '견적일로부터 90일');

  // ---- 7. another user: read-only; the seal of this computer --------------------------------------------
  await dialog.getByLabel('내 이름').fill(OTHER);
  await dialog.getByLabel('내 이름').press('Enter');
  t.check('a user who is not the approver sees the read-only line',
    await seen(dialog.getByText(`설정은 확정자(${USER})만 바꿀 수 있습니다.`)));
  t.equal('no 저장 for a non-approver', await button(dialog, '저장').count(), 0);
  t.equal('company fields are read-only for a non-approver', await dialog.getByLabel('회사 이름').isDisabled(), true);
  t.equal('the own name stays editable', await dialog.getByLabel('내 이름').isDisabled(), false);
  t.check('the top bar follows the new name', await seen(page.locator('.app-bar__user').filter({ hasText: OTHER })));
  const sealNote = `직인은 확정자(${USER})가 작업 폴더를 연결한 PC에서 등록합니다. 이 PC에서 만든 견적서에는 직인이 들어가지 않고 '초안'으로 나갑니다.`;
  t.check('a non-approver gets the note where the seal is registered', await seen(dialog.getByText(sealNote)));
  t.equal('… and no seal buttons', await button(dialog, '그림 파일로 등록').count(), 0);

  // the approver registers the seal of this computer
  await dialog.getByLabel('내 이름').fill(USER);
  await dialog.getByLabel('내 이름').press('Enter');
  t.check('the approver gets the seal buttons', await seen(button(dialog, '그림 파일로 등록')));
  const sealFile = pngOf(60, 50, (x, y) => ((x + y) % 7 === 0 ? [180, 20, 20, 255] : [0, 0, 0, 0]));
  const [pictureChooser] = await Promise.all([page.waitForEvent('filechooser'), button(dialog, '그림 파일로 등록').click()]);
  await pictureChooser.setFiles({ name: '직인.png', mimeType: 'image/png', buffer: Buffer.from(sealFile) });
  t.check('a picture file becomes the seal of this computer', await seen(dialog.getByText('직인이 이 PC에 등록되어 있습니다 (60×50 px).')));
  t.check('the registered seal is shown', await seen(dialog.getByRole('img', { name: '등록된 직인' })));
  t.check('registering the seal is confirmed', await seen(toast(page, '직인을 이 PC에 등록했습니다.')));

  const book = writeXlsx(workbookOf(coverLikeSheet()));
  const [bookChooser] = await Promise.all([page.waitForEvent('filechooser'), button(dialog, '엑셀 견적서에서 고르기').click()]);
  await bookChooser.setFiles({
    name: '지난견적.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(book),
  });
  const choices = dialog.locator('.app-seal__choice');
  t.check('the pictures of an old quotation workbook are offered', await seen(choices));
  t.equal('both pictures of the workbook are offered (logo and seal)', await choices.count(), 2);
  await dialog.getByRole('button', { name: '그림 2 (견적갑) 직인으로 등록' }).click();
  t.check('a picture out of the workbook becomes the seal', await seen(dialog.getByText('직인이 이 PC에 등록되어 있습니다 (40×40 px).')));
  t.check('the picture list closes after the choice', await gone(choices));
  const shown = await dialog.getByRole('img', { name: '등록된 직인' }).evaluate((img) => new Promise((done) => {
    const size = () => done([img.naturalWidth, img.naturalHeight]);
    if (img.complete && img.naturalWidth > 0) size();
    else img.addEventListener('load', size, { once: true });
  }));
  t.equal('the shown seal is the new picture', shown.join('x'), '40x40');

  // another user again: a seal kept here can still be seen and removed
  await dialog.getByLabel('내 이름').fill(OTHER);
  await dialog.getByLabel('내 이름').press('Enter');
  t.check('a seal kept here stays visible to another user', await seen(dialog.getByText('직인이 이 PC에 등록되어 있습니다 (40×40 px).')));
  await closeBtn(dialog).click();
  t.check('a read-only dialog closes without asking', await gone(dialog));
  await page.reload();
  t.check('after a reload the other user is in the work frame', await seen(page.locator('.app-bar__user').filter({ hasText: OTHER })));
  await button(page, '설정').click();
  t.check('the other user still sees the settings read-only', await seen(dialog.getByText(`설정은 확정자(${USER})만 바꿀 수 있습니다.`)));
  t.check('the seal is still registered after a reload', await seen(dialog.getByText('직인이 이 PC에 등록되어 있습니다 (40×40 px).')));
  await button(dialog, '직인 지우기').click();
  t.check('직인 지우기 removes the seal (the other user then gets the note)', await seen(dialog.getByText(sealNote)));
  await closeBtn(dialog).click();
  await gone(dialog);

  // ---- 8. an unreadable 설정.json is never overwritten silently -----------------------------------------
  await t.seedFile(SETTINGS, '{oops');
  await page.reload();
  t.check('a broken 설정.json shows the error', await seen(page.getByRole('heading', { name: '설정 파일을 읽지 못했습니다' })));
  t.check('the error offers 다시 읽기', await seen(button(page, '다시 읽기')));
  t.check('the error offers 새로 설정', await seen(button(page, '새로 설정')));
  await button(page, '다시 읽기').click();
  t.check('다시 읽기 says the file is still unreadable', await seen(toast(page, '여전히 읽지 못했습니다')));
  await page.reload();
  t.check('after a reload the error is shown again', await seen(page.getByRole('heading', { name: '설정 파일을 읽지 못했습니다' })));
  t.equal('the broken file was not overwritten', await settingsOnDisk(), '{oops');
  await button(page, '새로 설정').click();
  const confirm = page.getByRole('dialog', { name: '설정을 새로 만들까요?' });
  t.check('새로 설정 asks for a confirmation first', await seen(confirm));
  await button(confirm, '취소').click();
  t.check('취소 keeps the error screen', await seen(page.getByRole('heading', { name: '설정 파일을 읽지 못했습니다' })));
  await button(page, '새로 설정').click();
  await button(confirm, '새로 설정').click();
  t.check('after the confirmation the first setup starts', await seen(page.getByRole('heading', { name: '처음 설정' })));
  t.equal('the broken file is still untouched while the setup runs', await settingsOnDisk(), '{oops');

  // ---- 9. the first setup in a 360 px window ------------------------------------------------------------
  await page.setViewportSize({ width: 360, height: 780 });
  await runWizard({ approver: OTHER, narrow: true, label: 'narrow: ' });
  t.check('narrow: the setup finishes', await seen(toast(page, '설정을 저장했습니다.')));
  const redone = normaliseSettings(JSON.parse((await settingsOnDisk()) || 'null'));
  t.check('the new setup replaced the broken file with readable settings', redone.ok && redone.settings.approver === OTHER);
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---- 10. start screen at 360 px -----------------------------------------------------------------------
  const small = await openContext({ folderHook: true, viewport: { width: 360, height: 780 } });
  await small.goto(url);
  t.check('360 px: start screen shows', await seen(small.getByRole('heading', { name: '견적 작성', level: 1 })));
  const overStart = await sideways(small);
  t.check('360 px: no sideways scroll on the start screen', overStart <= 0, `${overStart}px too wide`);
  t.equal('360 px: folder work is not offered on a narrow screen', await button(small, '작업 폴더 연결').count(), 0);
  t.check('360 px: the PC-only line is shown', await seen(small.getByText('견적 목록과 작업 폴더 연결은 PC 전용입니다.')));
  await collectCsp(small);

  // ---- 11. files mode on a PC browser without folder access ---------------------------------------------
  const plain = await openContext({ noPicker: true });
  await plain.goto(url);
  t.check('no folder access: start screen shows', await seen(plain.getByRole('heading', { name: '견적 작성', level: 1 })));
  t.check('no folder access: 파일로 열기 is offered', await seen(button(plain, '파일로 열기')));
  t.equal('no folder access: no connect button', await button(plain, '작업 폴더 연결').count(), 0);
  t.check('no folder access: the browser limit is explained',
    await seen(plain.getByText('이 브라우저는 폴더에 직접 저장하지 못합니다.', { exact: false })));
  await plain.getByRole('textbox', { name: '이름', exact: true }).fill(USER);
  await button(plain, '파일로 열기').click();
  t.check('files mode enters the work frame', await seen(plain.locator('.app-main')));
  t.check('files mode is shown in the top bar', await seen(plain.locator('.app-bar__folder').filter({ hasText: '파일로 열기 모드' })));
  await button(plain, '설정').click();
  const filesDialog = plain.getByRole('dialog', { name: '설정' });
  t.check('files mode: the settings dialog explains why company settings are missing',
    await seen(filesDialog.getByText('파일로 열기 모드에서는 회사 설정을 바꿀 수 없습니다.', { exact: false })));
  t.equal('files mode: no 저장 in the settings dialog', await button(filesDialog, '저장').count(), 0);
  t.check('files mode: no seal here, the note says where it is registered', await seen(filesDialog.getByText(
    "직인은 확정자가 작업 폴더를 연결한 PC에서 등록합니다. 이 PC에서 만든 견적서에는 직인이 들어가지 않고 '초안'으로 나갑니다.")));
  t.equal('files mode: … and no seal buttons', await button(filesDialog, '그림 파일로 등록').count(), 0);
  await closeBtn(filesDialog).click();
  await collectCsp(plain);

  // ---- 12. a phone --------------------------------------------------------------------------------------
  const phone = await openContext({ device: 'Pixel 7' });
  await phone.goto(url);
  t.check('phone: start screen shows', await seen(phone.getByRole('heading', { name: '견적 작성', level: 1 })));
  t.check('phone: only 파일로 열기 is offered', await seen(button(phone, '파일로 열기')));
  t.equal('phone: no connect button', await button(phone, '작업 폴더 연결').count(), 0);
  t.check('phone: the PC-only line is shown', await seen(phone.getByText('견적 목록과 작업 폴더 연결은 PC 전용입니다.')));
  const overPhone = await sideways(phone);
  t.check('phone: no sideways scroll on the start screen', overPhone <= 0, `${overPhone}px too wide`);
  await phone.getByRole('textbox', { name: '이름', exact: true }).fill(USER);
  await button(phone, '파일로 열기').click();
  t.check('phone: files mode renders the phone screen',
    await seen(phone.getByText('PC에서 저장한 견적 작업 파일(.json)을 열어 확인하고 고칠 수 있습니다.')));
  t.equal('phone: no desktop work frame', await phone.locator('.app-main').count(), 0);
  await collectCsp(phone);

  for (const p of extraPages) await p.context().close();
  await t.finish();
})().catch((err) => {
  process.stderr.write(`${err.stack || err}\n`);
  process.exit(1);
});
