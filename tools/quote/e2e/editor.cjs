// The editor frame: the quote list (totals, search, refresh, files that cannot be read), opening a quote, the right
// panel's totals and adjust rule, the 기본정보 tab, saving with Ctrl+S, undo and redo, status changes and the
// approver's 확정 button, copying the table, new quotes and their file names, the unsaved-changes question, draft
// recovery after a reload, save conflicts (overwrite, reload, save under another name, a removed file), final quotes,
// narrower windows, and files mode. Every company, customer, name and price here is invented.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch, ROOT } = require('./lib.cjs');

const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const USER = '김작성';
const OTHER = '이검토';
const APPROVER = '확정자'; // sampleSettings().approver
const DIR = '견적작업';
const T = 6000;

(async () => {
  const { sampleQuote, sampleSettings } = await mod('tools/quote/tests/helpers.js');
  const { normaliseQuote, VERSION } = await mod('quote/js/core/model.js');
  const { workFileName } = await mod('quote/js/core/names.js');

  const t = await launch();
  const { page, context } = t;
  const url = `${t.base}/quote/`;
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: t.base });

  // ---- helpers ------------------------------------------------------------------------------------------
  const seen = (locator, timeout = T) => locator.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
  const gone = (locator, timeout = T) => locator.first().waitFor({ state: 'hidden', timeout }).then(() => true, () => false);
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  const toast = (p, text) => p.locator('.ui-toast').filter({ hasText: text });
  const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const settle = (p = page) => p.evaluate(() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 50)); }));
  /** Picture of the window as it shows (a dialog is drawn where it is, not on a full-page canvas). */
  const snap = async (name, p = page) => {
    fs.mkdirSync(t.outDir, { recursive: true });
    await p.mouse.move(1, 1);
    await settle(p);
    await p.screenshot({ path: path.join(t.outDir, `${name}.png`) });
  };
  /** Calls one of the app's actions (ui/actions.js) through the test handle. */
  const act = (name, ...args) => page.evaluate(
    ({ n, a }) => window.__SS_QUOTE_TEST__.app.actions[n](...a),
    { n: name, a: args },
  );
  const openState = () => page.evaluate(() => {
    const { open } = window.__SS_QUOTE_TEST__.app.store.get();
    return open ? { fileName: open.fileName, dirty: open.dirty, quote: open.quote, totalWon: open.totals.totalWon } : null;
  });
  const readQuote = async (name) => {
    const bytes = await t.readFile([DIR, name]);
    return bytes === null ? null : JSON.parse(bytes.toString('utf8'));
  };
  const writeQuote = (name, quote) => t.seedFile([DIR, name], `${JSON.stringify(quote, null, 1)}\n`);
  const removeQuoteFile = (name) => page.evaluate(async (n) => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('견적작업');
    await dir.removeEntry(n);
  }, name);
  /** Somebody else saves the file: their name and time, and one changed header field. */
  const otherSaves = async (name, savedAt, header = {}) => {
    const quote = await readQuote(name);
    quote.meta.savedAt = savedAt;
    quote.meta.savedBy = OTHER;
    Object.assign(quote.header, header);
    await writeQuote(name, quote);
  };
  const field = (key) => page.locator(`#ed-h-${key}`);
  /** Waits until the input matched by `selector` holds `text`. */
  const valueIs = (selector, text, p = page) => p.waitForFunction(
    ([sel, want]) => document.querySelector(sel)?.value === want, [selector, text], { timeout: T },
  ).then(() => true, () => false);
  /** Types into a field and commits it with Enter. */
  const typeInto = async (locator, text) => {
    await locator.fill(text);
    await locator.press('Enter');
  };
  const title = page.locator('.ed-title__name');
  const titleMeta = page.locator('.ed-title__meta');
  const dirtyMark = page.locator('.ed-title__dirty');
  const statusTag = page.locator('.ed-title .ui-tag');
  const entries = page.locator('.list-entry');
  const entry = (text) => entries.filter({ hasText: text });
  const sumLine = (label) => page.locator('.ed-sum__line').filter({ hasText: label }).locator('dd');
  const total = page.locator('.ed-total__value');
  const dialogNamed = (name) => page.getByRole('dialog', { name });
  const ctrl = (key) => page.keyboard.press(`Control+${key}`);
  const saveButton = page.getByRole('button', { name: /^저장/ });
  /** Moves the keyboard focus out of the fields (shortcuts then act on the quote, not on a text field). */
  const leaveFields = () => title.click();
  const clearToasts = async (p = page) => {
    await p.evaluate(() => document.querySelectorAll('.ui-toast__close').forEach((b) => b.click()));
    await gone(p.locator('.ui-toast'), 2000);
  };
  /** Runs `fn` and waits for a new toast with `text` (the toasts shown before are closed first). */
  const toastAfter = async (text, fn, p = page) => {
    await clearToasts(p);
    await fn();
    return seen(toast(p, text));
  };
  const collectCsp = async (p) => {
    let csp = [];
    try {
      csp = await p.evaluate(() => window.__SS_CSP__ || []);
    } catch {
      csp = [];
    }
    for (const v of csp) t.problems.push(`CSP violation: ${v}`);
  };

  // ---- the sample work folder ----------------------------------------------------------------------------
  const settings = sampleSettings();
  const q1 = sampleQuote();
  q1.meta.savedAt = '2026-12-03T01:00:00.000Z';
  q1.meta.savedBy = '작성자';
  const Q1 = workFileName(q1); // 테스트산업(주)_조립라인 컨베이어 이설 공사.json
  const q2 = sampleQuote();
  q2.id = 'q2';
  q2.header.customer = '예시전자(주)';
  q2.header.project = '검사기 개조';
  q2.pricing.adjust = { mode: 'none', unit: 1000000, manualTotal: null, label: '조정' };
  q2.meta.savedAt = '2026-12-02T01:00:00.000Z';
  q2.meta.savedBy = OTHER;
  const Q2 = workFileName(q2);

  await page.goto(url);
  await t.seedFile(['설정.json'], JSON.stringify(settings, null, 1));
  await writeQuote(Q1, q1);
  await writeQuote(Q2, q2);

  // ---- 1. the list -----------------------------------------------------------------------------------------
  await page.getByRole('textbox', { name: '이름', exact: true }).fill(USER);
  await button(page, '작업 폴더 연결').click();
  t.check('connecting opens the work frame', await seen(page.locator('.app-main')));
  t.check('the list shows the quotes', await seen(entry('검사기 개조')));
  t.equal('two quotes are listed', await entries.count(), 2);
  t.check('the list counts them', await seen(page.locator('.list-count').filter({ hasText: '견적 2건' })));
  t.check('Q1 is listed with its total', await seen(entry('조립라인 컨베이어 이설 공사').filter({ hasText: '20,000,000' })));
  t.check('Q2 is listed with its total', await seen(entry('검사기 개조').filter({ hasText: '19,547,000' })));
  t.check('the newest save comes first', (await entries.first().textContent()).includes('조립라인 컨베이어 이설 공사'));
  const q1Entry = await entry('조립라인 컨베이어 이설 공사').textContent();
  t.check('an entry shows customer, status, revision and the last save',
    ['테스트산업(주)', '작성중', 'R0', '12.03 작성자'].every((part) => q1Entry.includes(part)), q1Entry);
  t.check('the editor is empty before a quote is opened', await seen(page.getByText('열린 견적이 없습니다')));

  const search = page.getByRole('searchbox', { name: '견적 검색' });
  await search.fill('예시전자');
  t.check('search by customer keeps the match', await seen(entry('검사기 개조')));
  t.check('search hides the others', await gone(entry('조립라인 컨베이어 이설 공사')));
  t.check('search shows how many match', await seen(page.locator('.list-count').filter({ hasText: '1건 / 전체 2건' })));
  await search.fill('컨베이어 테스트산업');
  t.check('two words match project and customer together', await seen(entry('조립라인 컨베이어 이설 공사')));
  t.equal('only Q1 matches both words', await entries.count(), 1);
  await search.fill('없는 견적');
  t.check('no match says so', await seen(page.getByText('찾는 견적이 없습니다.')));
  await search.fill('');
  t.check('clearing the search shows all again', await seen(page.locator('.list-count').filter({ hasText: '견적 2건' })));

  // ---- 2. open Q1: the right panel -------------------------------------------------------------------------
  await entry('조립라인 컨베이어 이설 공사').locator('.list-item').click();
  t.check('Q1 opens', await seen(title.filter({ hasText: '조립라인 컨베이어 이설 공사' })));
  t.equal('the open quote is marked in the list',
    await entry('조립라인 컨베이어 이설 공사').locator('.list-item').getAttribute('aria-current'), 'true');
  t.check('the title line shows customer, date and revision',
    await seen(titleMeta.filter({ hasText: '테스트산업(주) · 견적일 2026-12-03 · R0' })));
  t.check('the 기본정보 tab is shown first', await seen(page.getByRole('tab', { name: '기본정보', selected: true })));
  t.equal('direct costs', (await sumLine('직접비 합계').textContent()).trim(), '17,770,000');
  t.equal('관리비 3%', (await sumLine('관리비 3%').textContent()).trim(), '533,100');
  t.equal('기업이윤 7%', (await sumLine('기업이윤 7%').textContent()).trim(), '1,243,900');
  t.equal('sum', (await sumLine('소계').textContent()).trim(), '19,547,000');
  t.equal('the adjust line names its rule and is signed', (await sumLine('조정 · 백만원 반올림').textContent()).trim(), '+453,000');
  t.equal('合計金額', (await total.textContent()).trim(), '20,000,000');
  t.check('부가가치세 별도 under the total', await seen(page.locator('.ed-total__vat').filter({ hasText: '부가가치세 별도' })));
  t.check('missing costs are pointed out', await seen(page.locator('.ed-side__note').filter({ hasText: '원가 미입력 5건' })));
  t.check('without any cost no ratio is claimed',
    await seen(page.locator('.ed-side').getByText('원가율 —')) && await seen(page.locator('.ed-side').getByText('이익률 —')));
  t.check('the panel lists the checks', await seen(page.locator('#ed-checks-title')));
  t.equal('the header fields show the quote', await field('customer').inputValue(), '테스트산업(주)');
  t.equal('the date field holds the ISO date', await field('date').inputValue(), '2026-12-03');
  t.equal('the notes are listed', await page.locator('#ed-note-1').inputValue(), '▷ 부가가치세 별도');
  t.check('a draft offers 검토 요청', await seen(button(page, '검토 요청')));
  t.equal('no 확정 for somebody who is not the approver', await button(page, '확정').count(), 0);
  await snap('editor-main');

  // ---- 3. edit, Ctrl+S ---------------------------------------------------------------------------------------
  t.equal('nothing unsaved after opening', await dirtyMark.count(), 0);
  await typeInto(field('project'), '조립라인 컨베이어 이설 2차 공사');
  t.check('the title follows the edit', await seen(title.filter({ hasText: '조립라인 컨베이어 이설 2차 공사' })));
  t.check('unsaved changes are marked', await seen(dirtyMark.filter({ hasText: '저장 안 한 변경 있음' })));
  // Typed but not committed: Ctrl+S takes the text first.
  await field('attention').fill('홍길동 책임 (설비팀)');
  t.check('Ctrl+S saves', await toastAfter('저장했습니다.', () => ctrl('s')));
  t.check('the mark goes after the save', await gone(dirtyMark));
  let disk = await readQuote(Q1);
  t.equal('the file keeps its name and has the new project', disk.header.project, '조립라인 컨베이어 이설 2차 공사');
  t.equal('text still being typed is saved too', disk.header.attention, '홍길동 책임 (설비팀)');
  t.equal('savedBy is the user', disk.meta.savedBy, USER);
  t.check('savedAt is set', typeof disk.meta.savedAt === 'string' && disk.meta.savedAt !== q1.meta.savedAt);
  t.check('the list entry follows the save', await seen(entry('조립라인 컨베이어 이설 2차 공사').filter({ hasText: USER })));
  const modifiedBefore = (await page.evaluate(async (n) => {
    const root = await navigator.storage.getDirectory();
    const file = await (await (await root.getDirectoryHandle('견적작업')).getFileHandle(n)).getFile();
    return file.lastModified;
  }, Q1));
  await leaveFields();
  t.check('Ctrl+S without changes says there is nothing to save',
    await toastAfter('바뀐 내용이 없습니다. 이미 저장되어 있습니다.', () => ctrl('s')));
  const modifiedAfter = (await page.evaluate(async (n) => {
    const root = await navigator.storage.getDirectory();
    const file = await (await (await root.getDirectoryHandle('견적작업')).getFileHandle(n)).getFile();
    return file.lastModified;
  }, Q1));
  t.equal('an unchanged quote is not written again', modifiedAfter, modifiedBefore);

  // ---- 3b. 안전관리비: an optional rate, empty means no line ------------------------------------------------
  const safetyLine = page.locator('.ed-sum__line').filter({ hasText: '안전관리비' });
  t.equal('안전관리비 starts empty', await field('safetyRate').inputValue(), '');
  t.equal('no 안전관리비 line while it is empty', await safetyLine.count(), 0);
  await typeInto(field('safetyRate'), '3');
  t.check('안전관리비 3% 533,100', await seen(safetyLine.filter({ hasText: '안전관리비 3%' }).filter({ hasText: '533,100' })));
  t.equal('the sum includes it', (await sumLine('소계').textContent()).trim(), '20,080,100');
  t.equal('合計金額 after rounding', (await total.textContent()).trim(), '20,000,000');
  await typeInto(field('safetyRate'), '');
  t.check('emptying the field removes the line', await gone(safetyLine));
  t.equal('the sum is as before', (await sumLine('소계').textContent()).trim(), '19,547,000');
  await leaveFields();
  await ctrl('z');
  t.check('undo brings the 3% back', await seen(safetyLine.filter({ hasText: '안전관리비 3%' })));
  await ctrl('z');
  t.check('undone to the saved quote, nothing is unsaved', await gone(dirtyMark));

  // ---- 4. undo and redo --------------------------------------------------------------------------------------
  await typeInto(field('customer'), '테스트산업(주) 2공장');
  t.check('the customer edit shows in the title line', await seen(titleMeta.filter({ hasText: '테스트산업(주) 2공장' })));
  await leaveFields();
  await ctrl('z');
  t.check('Ctrl+Z takes the edit back', await seen(titleMeta.filter({ hasText: '테스트산업(주) · 견적일' })));
  t.equal('the field shows the old text again', await field('customer').inputValue(), '테스트산업(주)');
  t.check('back at the saved state nothing is unsaved', await gone(dirtyMark));
  await ctrl('Shift+z');
  t.check('Ctrl+Shift+Z makes it again', await seen(titleMeta.filter({ hasText: '테스트산업(주) 2공장' })));
  await ctrl('z');
  await ctrl('y');
  t.equal('Ctrl+Y redoes too', await field('customer').inputValue(), '테스트산업(주) 2공장');
  await ctrl('z');
  t.check('undone again', await gone(dirtyMark));
  // Typing in a field: Ctrl+Z belongs to the field, the quote stays as it is.
  await field('place').fill('귀사 공장 2동');
  await field('place').press('Control+z');
  t.equal('Ctrl+Z while typing does not undo a quote change', await field('customer').inputValue(), '테스트산업(주)');
  await field('place').press('Escape');
  await leaveFields();

  // ---- 5. the adjust rule ------------------------------------------------------------------------------------
  const mode = page.getByRole('combobox', { name: '조정 방식' });
  await mode.selectOption({ label: '절사' });
  t.check('절사 rounds the total down', await seen(total.filter({ hasText: '19,000,000' })));
  t.equal('the adjust line is negative with a real minus', (await sumLine('조정 · 백만원 절사').textContent()).trim(), '−547,000');
  await page.getByRole('combobox', { name: '조정 단위' }).selectOption({ label: '십만원' });
  t.check('the unit can be changed', await seen(total.filter({ hasText: '19,500,000' })));
  await mode.selectOption({ label: '직접 입력' });
  const manual = page.getByRole('textbox', { name: '合計金額 직접 입력 (원)' });
  t.check('직접 입력 shows the total field', await seen(manual));
  t.equal('the typed total starts at the current total', await manual.inputValue(), '19,500,000');
  t.equal('the unit is hidden for a typed total', await page.getByRole('combobox', { name: '조정 단위' }).count(), 0);
  await typeInto(manual, 'abc');
  t.check('a wrong total is refused at the field', await seen(page.getByText('0 이상의 금액을 원 단위 숫자로 넣으세요.')));
  await typeInto(manual, '19,000,000');
  t.check('a typed total is used', await seen(total.filter({ hasText: '19,000,000' })));
  t.equal('the adjust line shows the difference', (await sumLine('조정 · 직접 입력').textContent()).trim(), '−547,000');
  await typeInto(page.getByRole('textbox', { name: '조정 줄 이름' }), '특별 할인');
  let open = await openState();
  t.equal('the label of the adjust line is kept', open.quote.pricing.adjust.label, '특별 할인');
  t.equal('the typed total is kept', open.quote.pricing.adjust.manualTotal, 19000000);

  // ---- 6. status changes, the approver -----------------------------------------------------------------------
  t.check('검토 요청 saves', await toastAfter('저장했습니다.', () => button(page, '검토 요청').click()));
  t.check('검토 요청 shows the new status', await seen(statusTag.filter({ hasText: '검토요청' })));
  t.check('검토 요청 leaves nothing unsaved', await gone(dirtyMark));
  disk = await readQuote(Q1);
  t.equal('the file has status review', disk.meta.status, 'review');
  t.equal('the file has the typed total', disk.pricing.adjust.manualTotal, 19000000);
  t.check('under review 작성중으로 is offered', await seen(button(page, '작성중으로')));
  t.equal('no 검토 요청 under review', await button(page, '검토 요청').count(), 0);
  t.equal('no 확정 for a writer under review', await button(page, '확정').count(), 0);
  await act('setUserName', APPROVER);
  t.check('the approver sees 확정 under review', await seen(button(page, '확정')));
  t.check('작성중으로 saves', await toastAfter('저장했습니다.', () => button(page, '작성중으로').click()));
  t.check('작성중으로 goes back to draft', await seen(statusTag.filter({ hasText: '작성중' })));
  t.check('the approver sees 확정 on a draft too', await seen(button(page, '확정')));
  disk = await readQuote(Q1);
  t.equal('the draft was saved by the approver', `${disk.meta.status} ${disk.meta.savedBy}`, `draft ${APPROVER}`);
  await act('setUserName', USER);
  t.check('back as the writer 확정 is gone', await gone(button(page, '확정')));

  // ---- 7. copy the table -------------------------------------------------------------------------------------
  t.check('copying the table is confirmed', await toastAfter('내역을 복사했습니다. 엑셀에 붙여 넣으세요.', () => act('copyTable')));
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  t.check('the clipboard holds tab-separated rows starting with NO', clip.startsWith('NO\t'), clip.slice(0, 40));
  t.check('the clipboard holds the rows', clip.includes('구동부 재조립'));

  // ---- 8. the unsaved-changes question -----------------------------------------------------------------------
  await typeInto(field('delivery'), '발주 후 10주');
  await entry('검사기 개조').locator('.list-item').click();
  const unsaved = dialogNamed('저장하지 않은 변경이 있습니다');
  t.check('opening another quote with unsaved changes asks first', await seen(unsaved));
  await button(unsaved, '취소').click();
  t.check('취소 keeps the quote open', await gone(unsaved));
  t.equal('취소 keeps the change', await field('delivery').inputValue(), '발주 후 10주');
  await entry('검사기 개조').locator('.list-item').click();
  await button(unsaved, '버리기').click();
  t.check('버리기 opens the other quote', await seen(title.filter({ hasText: '검사기 개조' })));
  t.equal('the dropped change never reached the file', (await readQuote(Q1)).header.delivery, '발주 후 8주');
  t.equal('Q2 shows its own total', (await total.textContent()).trim(), '19,547,000');
  await typeInto(field('place'), '예시전자 2공장');
  await entry('조립라인 컨베이어 이설 2차 공사').locator('.list-item').click();
  await button(unsaved, '저장').click();
  t.check('저장 in the question opens the other quote', await seen(title.filter({ hasText: '조립라인 컨베이어 이설 2차 공사' })));
  t.equal('저장 in the question saved the first quote', (await readQuote(Q2)).header.place, '예시전자 2공장');

  // ---- 9. draft recovery after a reload -----------------------------------------------------------------------
  await typeInto(field('place'), '시험 장소');
  await page.waitForTimeout(1200); // the draft is kept 500 ms after the last change
  let leaveDialog = null;
  page.once('dialog', (d) => {
    leaveDialog = d.type();
    d.accept();
  });
  await page.reload();
  t.equal('leaving with unsaved changes asks the browser first', leaveDialog, 'beforeunload');
  t.check('after the reload the list is back', await seen(entry('조립라인 컨베이어 이설 2차 공사')));
  await entry('조립라인 컨베이어 이설 2차 공사').locator('.list-item').click();
  const recover = page.getByRole('dialog', { name: /저장하지 않은 작업이 남아 있습니다/ });
  t.check('opening the quote offers the kept draft', await seen(recover));
  t.equal('no note about a newer file', await recover.getByText('그 뒤에 파일이 다시 저장되었습니다', { exact: false }).count(), 0);
  await button(recover, '이어서 작업').click();
  t.equal('이어서 작업 brings the edit back', await field('place').inputValue(), '시험 장소');
  t.check('the recovered edit is unsaved', await seen(dirtyMark));
  await leaveFields();
  await ctrl('z');
  t.equal('undo after recovery goes back to the file', await field('place').inputValue(), '귀사 공장');
  await ctrl('y');
  t.check('the recovered edit can be saved', await toastAfter('저장했습니다.', () => ctrl('s')));
  t.equal('the recovered edit is in the file', (await readQuote(Q1)).header.place, '시험 장소');
  await page.reload();
  await entry('조립라인 컨베이어 이설 2차 공사').locator('.list-item').click();
  t.check('after the save no draft is offered', !(await seen(recover, 1500)));

  // A draft started before somebody else saved the file.
  await typeInto(field('payment'), '현금 100%');
  await page.waitForTimeout(1200);
  page.once('dialog', (d) => d.accept());
  await page.reload();
  await otherSaves(Q1, '2026-12-03T05:00:00.000Z', { attention: '홍길순 책임' });
  await seen(entry('조립라인 컨베이어 이설 2차 공사'));
  await entry('조립라인 컨베이어 이설 2차 공사').locator('.list-item').click();
  t.check('the draft is offered again', await seen(recover));
  t.check('the draft notes that the file was saved since',
    await seen(recover.getByText('그 뒤에 파일이 다시 저장되었습니다', { exact: false })));
  await button(recover, '이어서 작업').click();
  await leaveFields();
  await ctrl('s');
  const conflict = dialogNamed('파일이 바뀌었습니다');
  t.check('saving a draft over a newer file asks first', await seen(conflict));
  await button(conflict, '취소').click();
  t.check('취소 closes the question and keeps the edit', await gone(conflict) && (await field('payment').inputValue()) === '현금 100%');

  // ---- 10. save conflicts ---------------------------------------------------------------------------------------
  await ctrl('s');
  t.check('the conflict is asked again', await seen(conflict));
  t.check('the conflict names the other person and time',
    await seen(conflict.getByText(`다른 사람이 저장했습니다 — ${OTHER} · 2026-12-03 14:00`)));
  await snap('editor-conflict');
  t.check('덮어쓰기 saves', await toastAfter('저장했습니다.', () => button(conflict, '덮어쓰기').click()) && await gone(dirtyMark));
  disk = await readQuote(Q1);
  t.equal('덮어쓰기 wrote the own edit', disk.header.payment, '현금 100%');
  t.equal('덮어쓰기 replaced the other save', `${disk.meta.savedBy} ${disk.header.attention}`, `${USER} 홍길동 책임 (설비팀)`);

  await otherSaves(Q1, '2026-12-03T06:00:00.000Z', { attention: '홍길순 책임' });
  await typeInto(field('delivery'), '발주 후 12주');
  await ctrl('s');
  t.check('a second conflict', await seen(conflict));
  await button(conflict, '다시 불러오기').click();
  t.check('다시 불러오기 opens their version', await valueIs('#ed-h-attention', '홍길순 책임'));
  t.equal('다시 불러오기 drops the own edit', await field('delivery').inputValue(), '발주 후 8주');
  t.equal('다시 불러오기 leaves nothing unsaved', await dirtyMark.count(), 0);
  t.check('the list shows who saved it', await seen(entry('조립라인 컨베이어 이설 2차 공사').filter({ hasText: OTHER })));

  await otherSaves(Q1, '2026-12-03T07:00:00.000Z', { attention: '세 번째 담당' });
  await typeInto(field('delivery'), '발주 후 6주');
  await ctrl('s');
  t.check('a third conflict', await seen(conflict));
  t.check('다른 이름으로 저장 saves',
    await toastAfter('저장했습니다.', () => button(conflict, '다른 이름으로 저장').click()) && await gone(dirtyMark));
  open = await openState();
  const asNewName = '테스트산업(주)_조립라인 컨베이어 이설 2차 공사.json';
  t.equal('다른 이름으로 저장 takes a name from customer and project', open.fileName, asNewName);
  const copyOnDisk = await readQuote(asNewName);
  t.equal('the new file has the own edit', copyOnDisk.header.delivery, '발주 후 6주');
  t.check('the new file is a quote of its own', copyOnDisk.id !== 'q1', copyOnDisk.id);
  t.equal('the old file keeps the other save', (await readQuote(Q1)).header.attention, '세 번째 담당');
  t.equal('both files are listed', await entries.count(), 3);

  await removeQuoteFile(asNewName);
  await typeInto(field('delivery'), '발주 후 7주');
  await ctrl('s');
  const removed = dialogNamed('파일이 지워졌습니다');
  t.check('a removed file is reported', await seen(removed));
  t.equal('a removed file offers no 다시 불러오기', await button(removed, '다시 불러오기').count(), 0);
  t.check('다시 저장 writes the file again', await toastAfter('저장했습니다.', () => button(removed, '다시 저장').click()));
  t.equal('the file is back', (await readQuote(asNewName)).header.delivery, '발주 후 7주');

  // ---- 11. new quotes ---------------------------------------------------------------------------------------
  await button(page, '+ 새 견적').click();
  t.check('+ 새 견적 opens a new quote', await seen(title.filter({ hasText: '새 견적' })));
  t.check('a new quote is unsaved', await seen(dirtyMark));
  t.check('a new quote opens on 기본정보', await seen(page.getByRole('tab', { name: '기본정보', selected: true })));
  t.equal('the 관리비 rate comes from the settings', await field('mgmtRate').inputValue(), '3');
  t.equal('the 기업이윤 rate comes from the settings', await field('profitRate').inputValue(), '7');
  t.equal('the validity comes from the settings', await field('validity').inputValue(), '30일');
  t.equal('the first default note', await page.locator('#ed-note-0').inputValue(), settings.defaults.notes[0]);
  t.equal('the second default note', await page.locator('#ed-note-1').inputValue(), settings.defaults.notes[1]);
  t.equal('the panel starts at zero', (await total.textContent()).trim(), '0');
  await typeInto(field('customer'), '신규고객(주)');
  await typeInto(field('project'), '신규 설비 제작');
  t.check('the new quote is saved', await toastAfter('저장했습니다.', () => ctrl('s')) && await gone(dirtyMark));
  const NEW1 = '신규고객(주)_신규 설비 제작.json';
  const NEW2 = '신규고객(주)_신규 설비 제작 (2).json';
  let names = await t.listDir([DIR]);
  t.check('saving creates <거래처>_<공사명>.json', names.includes(NEW1), names.join(', '));
  const firstNew = await readQuote(NEW1);
  t.equal('the new file is by the user', `${firstNew.meta.createdBy} ${firstNew.meta.savedBy}`, `${USER} ${USER}`);
  await button(page, '+ 새 견적').click();
  await typeInto(field('customer'), '신규고객(주)');
  await typeInto(field('project'), '신규 설비 제작');
  t.check('the second new quote is saved', await toastAfter('저장했습니다.', () => ctrl('s')));
  names = await t.listDir([DIR]);
  t.check('a second new quote with the same names gets (2)', names.includes(NEW2), names.join(', '));
  t.check('the first new file is untouched', (await readQuote(NEW1)).id === firstNew.id);
  t.equal('five quotes are listed', await entries.count(), 5);
  await typeInto(field('project'), '신규 설비 제작 변경');
  t.check('a renamed project is saved', await toastAfter('저장했습니다.', () => ctrl('s')));
  names = await t.listDir([DIR]);
  t.check('the file name stays when the project changes',
    names.includes(NEW2) && !names.some((n) => n.includes('변경')), names.join(', '));

  // A copy of a listed quote.
  await entry('검사기 개조').locator('.list-entry__more').click();
  await page.getByRole('group', { name: '검사기 개조 메뉴' }).getByRole('button', { name: '복사해서 새 견적' }).click();
  t.check('복사해서 새 견적 opens an unsaved copy', await seen(title.filter({ hasText: '검사기 개조' })) && await seen(dirtyMark));
  open = await openState();
  t.check('the copy is a new quote', open.fileName === null && open.quote.id !== 'q2' && open.quote.meta.rev === 0);
  t.check('the copy is saved as a new file', await toastAfter('저장했습니다.', () => saveButton.click()));
  names = await t.listDir([DIR]);
  t.check('the copy gets a free name', names.includes('예시전자(주)_검사기 개조 (2).json'), names.join(', '));

  // ---- 12. files that cannot be read ------------------------------------------------------------------------
  const newer = sampleQuote();
  newer.id = 'q9';
  newer.version = VERSION + 1;
  await t.seedFile([DIR, '깨진 파일.json'], '{oops');
  await writeQuote('새 버전 파일.json', newer);
  await page.getByRole('button', { name: '목록 새로 고침' }).click();
  const broken = page.locator('.list-entry.is-broken');
  t.check('unreadable files are listed', await seen(broken.filter({ hasText: '깨진 파일.json' })));
  t.equal('both unreadable files are listed', await broken.count(), 2);
  t.check('unreadable files come last', (await entries.last().getAttribute('class')).includes('is-broken'));
  for (const name of ['깨진 파일.json', '새 버전 파일.json']) {
    const item = broken.filter({ hasText: name });
    const error = ((await item.locator('.list-item__error').textContent()) || '').trim();
    t.check(`${name}: its error is shown`, error.length > 0);
    t.check(`${name}: it cannot be opened from the list`, await item.locator('.list-item').isDisabled());
  }
  const before = await openState();
  await clearToasts();
  await act('openQuote', '깨진 파일.json');
  t.check('opening a broken file reports an error', await seen(page.locator('.ui-toast--error')));
  t.equal('a broken file leaves the open quote alone', (await openState()).quote.id, before.quote.id);
  await act('openQuote', '새 버전 파일.json');
  t.equal('a file of a newer version is not opened', (await openState()).quote.id, before.quote.id);

  // ---- 13. a final quote ----------------------------------------------------------------------------------------
  const finalQuote = sampleQuote();
  finalQuote.id = 'q3';
  finalQuote.header.customer = '예시물산(주)';
  finalQuote.header.project = '확정된 예시 공사';
  finalQuote.meta.status = 'final';
  finalQuote.meta.savedAt = '2026-12-01T01:00:00.000Z';
  finalQuote.meta.savedBy = APPROVER;
  await writeQuote('예시물산(주)_확정된 예시 공사.json', finalQuote);
  await page.getByRole('button', { name: '목록 새로 고침' }).click();
  await entry('확정된 예시 공사').locator('.list-item').click();
  t.check('a final quote opens with its banner', await seen(page.getByText('확정된 견적입니다. 고치려면 개정을 시작하세요.')));
  t.check('a final quote offers 개정 시작', await seen(button(page, '개정 시작')));
  t.equal('a final quote has no 저장', await saveButton.count(), 0);
  t.check('the fields of a final quote are locked', await field('project').isDisabled());
  t.check('the adjust rule of a final quote is locked', await page.getByRole('combobox', { name: '조정 방식' }).isDisabled());
  t.check('an edit of a final quote is refused', await toastAfter('확정된 견적은 고칠 수 없습니다. 개정을 시작하세요.',
    () => act('edit', { type: 'setHeader', field: 'project', value: '바꾼 공사명' })));
  t.check('the final quote is unchanged', (await title.textContent()).includes('확정된 예시 공사'));

  // ---- 14. narrower windows ---------------------------------------------------------------------------------
  await entry('검사기 개조').first().locator('.list-item').click();
  await page.setViewportSize({ width: 1100, height: 800 });
  await settle();
  const over = await sideways(page);
  t.check('1100 px: no sideways scroll', over <= 0, `${over}px too wide`);
  const widths = await page.evaluate(() => ({
    main: Math.round(document.querySelector('.ed-main').getBoundingClientRect().width),
    side: Math.round(document.querySelector('.ed-side').getBoundingClientRect().width),
  }));
  t.equal('1100 px: the right panel keeps 320 px', widths.side, 320);
  t.check('1100 px: the editor keeps room for the form', widths.main >= 480, `${widths.main}px`);
  await snap('editor-header');
  await page.setViewportSize({ width: 1440, height: 900 });
  await settle();
  await snap('editor-main-q2');

  await collectCsp(page);

  // ---- 15. files mode ------------------------------------------------------------------------------------------
  const filesContext = await t.browser.newContext({
    acceptDownloads: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport: { width: 1440, height: 900 },
  });
  await filesContext.addInitScript(() => {
    window.__SS_CSP__ = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__SS_CSP__.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
    // A browser without the File System Access API (the PC browsers that open files one by one).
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
  t.check('files mode: the work frame shows', await seen(fp.locator('.app-main')));
  t.check('files mode: the list pane offers 파일 열기', await seen(button(fp, '파일 열기')));
  t.check('files mode: the editor says how to start', await seen(fp.getByText('파일 열기로 견적 작업 파일(.json)을 여세요.')));
  const choose = async (file) => {
    const [chooser] = await Promise.all([fp.waitForEvent('filechooser'), button(fp, '파일 열기').click()]);
    await chooser.setFiles(file);
  };
  await choose({ name: '메모.json', mimeType: 'application/json', buffer: Buffer.from('not json') });
  t.check('files mode: a file that is not a quote is refused', await seen(toast(fp, '견적 작업 파일을 읽지 못했습니다.')));
  await choose({ name: Q1, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(q1)) });
  const fpTitle = fp.locator('.ed-title__name');
  t.check('files mode: the chosen file opens', await seen(fpTitle.filter({ hasText: '조립라인 컨베이어 이설 공사' })));
  t.equal('files mode: no 검토 요청 without the folder', await button(fp, '검토 요청').count(), 0);
  await fp.locator('#ed-h-project').fill('파일 모드 공사');
  await fp.locator('#ed-h-project').press('Enter');
  const saved = await t.download(() => fp.getByRole('button', { name: /^파일로 저장/ }).click(), fp);
  t.equal('files mode: the file is named after customer and project', saved.name, '테스트산업(주)_파일 모드 공사.json');
  const savedQuote = normaliseQuote(JSON.parse(saved.bytes.toString('utf8')));
  t.check('files mode: the saved file is a valid quote', savedQuote.ok, savedQuote.error || '');
  t.equal('files mode: the saved file has the edit', savedQuote.ok && savedQuote.quote.header.project, '파일 모드 공사');
  t.equal('files mode: the saved file is by the user', savedQuote.ok && savedQuote.quote.meta.savedBy, USER);
  t.check('files mode: the download is confirmed', await seen(toast(fp, '파일을 내려받았습니다. 내려받은 폴더를 확인하세요.')));
  t.check('files mode: nothing unsaved after the download', await gone(fp.locator('.ed-title__dirty')));
  await fp.locator('#ed-h-place').fill('파일 모드 장소');
  const byKey = await t.download(() => fp.keyboard.press('Control+s'), fp);
  t.equal('files mode: Ctrl+S downloads too', JSON.parse(byKey.bytes.toString('utf8')).header.place, '파일 모드 장소');
  await collectCsp(fp);
  await filesContext.close();

  await t.finish();
})().catch((err) => {
  process.stderr.write(`${err.stack || err}\n`);
  process.exit(1);
});
