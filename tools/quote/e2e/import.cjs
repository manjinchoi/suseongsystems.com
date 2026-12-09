// The dialog 엑셀 가져오기: six workbooks on the old standard form (the fixtures), a text file named .xlsx and an
// .xls name chosen at once; the result per file (그대로 일치 / 차이 있음 / 읽지 못함 with the reason), the comparison
// of a file with typed-over totals, the lines that are not rows (kept as notes or dropped), the acknowledgement a
// differing file needs before it can be ticked, choosing more files (the same name replaces the earlier entry, a
// saved one stays), saving (one work file each, status 가져옴), a quotation of the Cowork skill (read as such, its
// 1SET blocks as rows), one on its other form (a detail sheet in 천원, its sections as groups) and one on its
// standard form of 2026-12 (unit lines opened into their 1 SET rows, rates in their own column), the list, the
// read-only imported quote and the item picker that finds an imported row.
// Every company, customer, name and price here is invented.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch, ROOT } = require('./lib.cjs');

const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const WRITER = '작성자';
const DIR = '견적작업';
const T = 6000;
const FIXTURES = path.join(ROOT, 'tools', 'quote', 'fixtures');
const MATCHING = [
  'legacy-normal.xlsx', 'legacy-inserted-rows.xlsx', 'legacy-openpyxl-nocache.xlsx', 'legacy-direct-row.xlsx',
  'legacy-text-rows.xlsx',
];
const DIFFERING = 'legacy-overwritten.xlsx';
const TEXT_FILE = '메모.xlsx';
const OLD_FILE = '옛 견적.xls';
const CUSTOMER = '테스트산업(주)';
const PROJECT = '조립라인 컨베이어 이설 공사';
const DIFF_LABELS = ['2. 소계', '직접비', '관리비', '기업이윤', '소계', '合計金額'];
const TYPED_TOTAL_ISSUE = '合計金額이 수식 없이 숫자로 적혀 있어 직접 입력한 합계로 들여왔습니다';
const NOTE_KEPT = '※ 기존 컨베이어 철거·반출은 귀사 범위';
const NOTE_DROPPED = '(모터는 기존품 재사용)';
const IMPORTED_BANNER = '가져온 견적입니다. 고치려면 복사해서 새 견적으로 만드세요.';
const COWORK = 'cowork-nocache.xlsx';
const COWORK_FORM = '코워크 견적 (1SET 내역을 행으로 펼침)';
const COWORK_NOTES = ['가이드 롤러 교체 / 롤러 φ60 — 3SET (1SET 300,000원)', '시험 브래킷 추가 — 2SET (1SET 93,000원)'];
const COWORK_FLAT = 'cowork-flat.xlsx';
const COWORK_FLAT_FORM = '코워크 견적 (내역서 구분을 그룹으로)';
const COWORK_FLAT_GROUPS = ['기구 설계', '제작 · 조립', '운송'];
const COWORK_STD = 'cowork-std-nocache.xlsx';
const COWORK_STD_NOTE = '컨베이어 프레임 / L2,000 × W500 — 2SET (1SET 880,000원)';
const COWORK_STD_GROUPS = ['설계', '제작·구매 (기구)', '현장 설치·시운전'];

(async () => {
  const { sampleSettings } = await mod('tools/quote/tests/helpers.js');
  const { normaliseQuote } = await mod('quote/js/core/model.js');

  const t = await launch();
  const { page } = t;
  const url = `${t.base}/quote/`;

  // ---- helpers ------------------------------------------------------------------------------------------
  const seen = (locator, timeout = T) => locator.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
  const gone = (locator, timeout = T) => locator.first().waitFor({ state: 'hidden', timeout }).then(() => true, () => false);
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  const toast = (text) => page.locator('.ui-toast').filter({ hasText: text });
  const settle = () => page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 50)); }));
  const snap = async (name) => {
    await page.mouse.move(1, 1);
    await settle();
    await page.screenshot({ path: path.join(t.outDir, `${name}.png`) });
  };
  const until = async (fn, timeout = T) => {
    const end = Date.now() + timeout;
    for (;;) {
      try {
        if (await fn()) return true;
      } catch {
        // not there yet
      }
      if (Date.now() > end) return false;
      await page.waitForTimeout(50);
    }
  };
  const clearToasts = async () => {
    await page.evaluate(() => document.querySelectorAll('.ui-toast__close').forEach((b) => b.click()));
    await gone(page.locator('.ui-toast'), 2000);
  };
  const textOf = async (locator) => ((await locator.first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const textsOf = async (locator) => (await locator.allTextContents()).map((s) => s.replace(/\s+/g, ' ').trim());

  const dialog = page.getByRole('dialog', { name: '엑셀 가져오기' });
  const footer = dialog.locator('.ui-dialog__foot');
  const saveButton = footer.getByRole('button', { name: /^선택한 \d+건 저장$/ });
  const line = (name) => dialog.locator('tr.imp-file').filter({ has: page.locator('.imp-file__name', { hasText: name }) });
  const tick = (name) => dialog.getByRole('checkbox', { name: `${name} 고르기`, exact: true });
  // the detail of an opened file: the element its 자세히 button controls
  const detail = async (name) => dialog.locator(`[id="${await toggle(name).getAttribute('aria-controls')}"]`);
  const toggle = (name) => line(name).locator('.imp-file__toggle');
  const statusOf = (name) => textOf(line(name).locator('.imp-file__status'));
  const choose = async (trigger, files) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(dialog, trigger).click()]);
    await chooser.setFiles(files);
    return chooser;
  };
  // the chooser takes either paths or buffers, not both: every file is handed over as a buffer
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const fixture = (name) => ({ name, mimeType: XLSX_MIME, buffer: fs.readFileSync(path.join(FIXTURES, name)) });

  // ---- 1. the work folder: settings only -----------------------------------------------------------------
  await page.goto(url);
  await t.seedFile(['설정.json'], JSON.stringify(sampleSettings(), null, 1));
  await page.getByRole('textbox', { name: '이름', exact: true }).fill(WRITER);
  await button(page, '작업 폴더 연결').click();
  t.check('connecting opens the work frame', await seen(page.locator('.app-main')));
  t.check('… with an empty list', await seen(page.locator('.list-empty')));

  // ---- 2. the dialog before any file ------------------------------------------------------------------------
  await button(page, '엑셀 가져오기').click();
  t.check('엑셀 가져오기 opens the dialog', await seen(dialog));
  t.check('… wide', await dialog.evaluate((el) => el.classList.contains('ui-dialog--wide')));
  const intro = await textsOf(dialog.locator('.imp-intro p'));
  t.equal('… two lines of explanation', intro.length, 2);
  t.check('… what can be imported', /견적갑/.test(intro[0]) && /내역서/.test(intro[0]) && /\.xlsx/.test(intro[0]), intro[0]);
  t.check('… and that nothing is saved before the button', /선택한 N건 저장/.test(intro[1] || ''), intro[1]);
  t.check('… 파일 고르기', await seen(button(dialog, '파일 고르기')));
  t.equal('… the save button counts none', await textOf(saveButton), '선택한 0건 저장');
  t.check('… and is disabled', await saveButton.isDisabled());

  // ---- 3. eight files at once -----------------------------------------------------------------------------
  const chooser = await choose('파일 고르기', [
    ...MATCHING.map(fixture),
    fixture(DIFFERING),
    { name: TEXT_FILE, mimeType: 'text/plain', buffer: Buffer.from('가져오기 시험용 글자 파일\n', 'utf8') },
    { name: OLD_FILE, mimeType: 'application/vnd.ms-excel', buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) },
  ]);
  t.check('the chooser takes several files', chooser.isMultiple());
  t.check('one line per file', await until(async () => (await dialog.locator('tr.imp-file').count()) === 8));
  for (const name of MATCHING) t.equal(`${name}: 그대로 일치`, await statusOf(name), '그대로 일치');
  t.equal(`${DIFFERING}: 차이 있음`, await statusOf(DIFFERING), '차이 있음');
  t.equal(`${TEXT_FILE}: 읽지 못함`, await statusOf(TEXT_FILE), '읽지 못함');
  t.equal(`${OLD_FILE}: 읽지 못함`, await statusOf(OLD_FILE), '읽지 못함');
  t.equal('… the text file: not an xlsx', await textOf(line(TEXT_FILE).locator('.imp-file__reason')), '엑셀(.xlsx) 파일이 아닙니다');
  t.check('… the .xls name: save it as .xlsx first',
    /\.xlsx로 저장한 뒤 가져오세요$/.test(await textOf(line(OLD_FILE).locator('.imp-file__reason'))));
  t.equal('… unreadable lines cannot be opened', await line(TEXT_FILE).locator('.imp-file__toggle').count(), 0);
  const normal = line('legacy-normal.xlsx');
  t.equal('a line names the customer', await textOf(normal.locator('.imp-file__customer')), CUSTOMER);
  t.equal('… the project', await textOf(normal.locator('.imp-file__project')), PROJECT);
  t.equal('… and the total in won', await textOf(normal.locator('.imp-file__total')), '21,000,000');
  t.equal('the summary counts the results', await textOf(dialog.locator('.imp-summary__counts')),
    '파일 8개 · 그대로 일치 5 · 차이 있음 1 · 읽지 못함 2');
  let ticks = true;
  for (const name of MATCHING) ticks = ticks && await tick(name).isChecked();
  t.check('matching files are ticked', ticks);
  t.check('the differing file is not, and cannot be yet', !(await tick(DIFFERING).isChecked()) && await tick(DIFFERING).isDisabled());
  t.check('… its line says why', /금액 차이를 확인해야 고를 수 있습니다/.test(await textOf(line(DIFFERING))));
  t.check('unreadable files cannot be ticked', await tick(TEXT_FILE).isDisabled() && await tick(OLD_FILE).isDisabled());
  t.equal('the save button counts five', await textOf(saveButton), '선택한 5건 저장');
  t.check('… and is enabled', await saveButton.isEnabled());
  await snap('import-list');

  // ---- 4. the differing file ----------------------------------------------------------------------------
  await toggle(DIFFERING).click();
  const diff = await detail(DIFFERING);
  t.check('자세히 opens the detail', await seen(diff));
  t.equal('… the button says so', await toggle(DIFFERING).getAttribute('aria-expanded'), 'true');
  t.equal('the comparison highlights exactly the differing lines',
    (await textsOf(diff.locator('.imp-compare tbody tr.is-diff td:first-child'))).join(' | '), DIFF_LABELS.join(' | '));
  const compareRow = (label) => diff.locator('.imp-compare tbody tr').filter({
    has: page.locator('td:first-child', { hasText: new RegExp(`^${label.replace(/[.]/g, '\\.')}$`) }),
  });
  t.equal('… 2. 소계: file, program, difference',
    (await textsOf(compareRow('2. 소계').locator('td'))).join(' | '), '2. 소계 | 12,870,000 | 12,970,000 | −100,000');
  t.equal('… 合計金額: file, program, difference',
    (await textsOf(compareRow('合計金額').locator('td'))).join(' | '), '合計金額 | 21,000,000 | 21,417,000 | −417,000');
  t.equal('… an equal line says so', (await textsOf(compareRow('1. 소계').locator('td'))).slice(-1)[0], '같음');
  t.check('the issues are listed', (await textsOf(diff.locator('.imp-issues li'))).includes(TYPED_TOTAL_ISSUE));
  const fact = (label) => diff.locator('.imp-facts > div').filter({ has: page.locator('dt', { hasText: label }) }).locator('dd');
  t.equal('the header as read: 수신', await textOf(fact('수신')), CUSTOMER);
  t.equal('… 참고', await textOf(fact('참고')), '홍길동 책임 (생산기술팀)');
  t.equal('… 견적일', await textOf(fact('견적일')), '2026-12-03');
  t.equal('… the typed total', await textOf(fact('合計金額 조정')), '직접 입력 21,000,000원');
  t.equal('the rows as read: the groups',
    (await textsOf(diff.locator('.imp-rows tr.is-group td:nth-child(2)'))).join(' | '), '설계 | 제작 | 현장 가설');
  t.check('… and a row', await seen(diff.locator('.imp-rows tr').filter({ hasText: '분리·이동' })));
  const ack = diff.getByRole('checkbox', { name: '차이를 확인했습니다', exact: true });
  t.check('차이를 확인했습니다 is there, not ticked', await seen(ack) && !(await ack.isChecked()));
  t.check('… with the total it would be saved with', /合計金額 21,000,000원/.test(await textOf(diff.locator('.imp-ack'))));
  await ack.check();
  t.check('ticking it ticks the file', await until(async () => await tick(DIFFERING).isChecked() && await tick(DIFFERING).isEnabled()));
  t.equal('… six now', await textOf(saveButton), '선택한 6건 저장');
  t.check('… and the hint on the line is gone', !/금액 차이를 확인해야/.test(await textOf(line(DIFFERING))));
  await ack.uncheck();
  t.check('unticking it takes the file out again', await until(async () => !(await tick(DIFFERING).isChecked()) && await tick(DIFFERING).isDisabled()));
  t.equal('… five', await textOf(saveButton), '선택한 5건 저장');
  await ack.check();
  t.equal('… six again', await textOf(saveButton), '선택한 6건 저장');
  await diff.locator('.imp-compare').scrollIntoViewIfNeeded();
  await snap('import-detail');
  await toggle(DIFFERING).click();
  t.check('접기 closes the detail', await gone(diff));

  // ---- 5. the lines that are not rows -------------------------------------------------------------------------
  const TEXT_ROWS = 'legacy-text-rows.xlsx';
  await toggle(TEXT_ROWS).click();
  const rows = await detail(TEXT_ROWS);
  t.check('the detail of the file with notes', await seen(rows));
  const lines = rows.locator('.imp-unparsed li');
  t.equal('three lines were not rows', await lines.count(), 3);
  t.equal('… where they stood', (await textsOf(lines.locator('.imp-unparsed__where'))).join(' | '),
    '내역서 9행 | 내역서 11행 | 내역서 12행');
  t.equal('… their text', (await textsOf(lines.locator('.imp-unparsed__text'))).slice(0, 2).join(' | '),
    `${NOTE_KEPT} | ${NOTE_DROPPED}`);
  const pressed = async (i) => textOf(lines.nth(i).locator('button[aria-pressed="true"]'));
  t.equal('… the suggestion of the first: a note', await pressed(0), '설명 행으로 넣기');
  t.equal('… of the second: a note', await pressed(1), '설명 행으로 넣기');
  t.equal('… of the third: dropped', await pressed(2), '버리기');
  const notes = rows.locator('.imp-rows tr.is-note');
  t.equal('the rows show the two suggested notes', (await textsOf(notes)).join(' | '), `${NOTE_KEPT} | ${NOTE_DROPPED}`);
  await button(lines.nth(1), '버리기').click();
  t.equal('dropping the second', await pressed(1), '버리기');
  t.check('… leaves one note in the rows', await until(async () => (await textsOf(notes)).join(' | ') === NOTE_KEPT));
  t.equal('… and the total as it was', await textOf(line(TEXT_ROWS).locator('.imp-file__total')), '21,000,000');
  await rows.locator('.imp-unparsed').scrollIntoViewIfNeeded();
  await snap('import-unparsed');
  await toggle(TEXT_ROWS).click();

  // ---- 6. choosing more: the same name replaces the earlier entry ---------------------------------------------
  await tick('legacy-normal.xlsx').uncheck();
  t.equal('unticking a file', await textOf(saveButton), '선택한 5건 저장');
  await choose('파일 더 고르기', [fixture('legacy-normal.xlsx')]);
  t.check('choosing it again replaces its line', await until(async () => await tick('legacy-normal.xlsx').isChecked()));
  t.equal('… still eight lines', await dialog.locator('tr.imp-file').count(), 8);
  t.equal('… six chosen', await textOf(saveButton), '선택한 6건 저장');

  // ---- 7. saving ------------------------------------------------------------------------------------------------
  await saveButton.click();
  t.check('saving says how many came in', await seen(toast('6건을 가져왔습니다')));
  t.check('the saved lines say so', await until(async () => (await dialog.locator('tr.imp-file .imp-file__saved').count()) === 6));
  t.equal('… and have no tick box any more', await dialog.locator('tr.imp-file.is-saved input[type="checkbox"]').count(), 0);
  t.equal('nothing is chosen now', await textOf(saveButton), '선택한 0건 저장');
  t.check('… so the button is disabled', await saveButton.isDisabled());
  await snap('import-saved');
  const files = await t.listDir([DIR]);
  t.equal('the work folder has six new files', files.length, 6);
  t.equal('… named after customer and project', files.filter((name) => name.startsWith(`${CUSTOMER}_${PROJECT}`)).length, 6);
  const quotes = [];
  for (const name of files) {
    const data = JSON.parse((await t.readFile([DIR, name])).toString('utf8'));
    quotes.push({ name, data, checked: normaliseQuote(data) });
  }
  t.check('… each passes normaliseQuote', quotes.every((q) => q.checked.ok), quotes.filter((q) => !q.checked.ok).map((q) => q.name).join(', '));
  t.check('… each is an imported quote', quotes.every((q) => q.data.meta.status === 'imported'));
  t.check('… saved by the user', quotes.every((q) => q.data.meta.savedBy === WRITER && typeof q.data.meta.savedAt === 'string'));
  t.equal('… one from each chosen workbook', quotes.map((q) => q.data.importInfo.sourceName).sort().join(','),
    [...MATCHING, DIFFERING].sort().join(','));
  t.equal('… six different ids', new Set(quotes.map((q) => q.data.id)).size, 6);
  const fromText = quotes.find((q) => q.data.importInfo.sourceName === TEXT_ROWS);
  const noteTexts = fromText ? fromText.data.groups.flatMap((g) => g.rows).filter((r) => r.kind === 'note').map((r) => r.text) : [];
  t.equal('… the notes as chosen', noteTexts.join(' | '), NOTE_KEPT);
  const fromDiff = quotes.find((q) => q.data.importInfo.sourceName === DIFFERING);
  t.equal('… the typed total kept', fromDiff && fromDiff.data.pricing.adjust.manualTotal, 21000000);
  await clearToasts();

  // a file saved in this dialog is not taken in a second time
  await choose('파일 더 고르기', [fixture('legacy-normal.xlsx')]);
  t.check('choosing a saved file again is refused with a word', await seen(toast('이미 저장한 파일 1개는 다시 넣지 않았습니다')));
  t.check('… it stays saved', await seen(line('legacy-normal.xlsx').locator('.imp-file__saved')));
  t.equal('… nothing is chosen', await textOf(saveButton), '선택한 0건 저장');
  await clearToasts();

  // ---- 7b. a quotation of the Cowork skill: its 1SET blocks become rows -------------------------------------------
  await choose('파일 더 고르기', [fixture(COWORK)]);
  t.check('a Cowork quotation: 그대로 일치', await until(async () => (await statusOf(COWORK)) === '그대로 일치'));
  t.equal('… its total in won', await textOf(line(COWORK).locator('.imp-file__total')), '3,550,000');
  await toggle(COWORK).click();
  const coworkDetail = await detail(COWORK);
  t.check('… its detail', await seen(coworkDetail));
  const coworkFact = (label) => coworkDetail.locator('.imp-facts > div')
    .filter({ has: page.locator('dt', { hasText: label }) }).locator('dd');
  t.equal('… read as a Cowork quotation', await textOf(coworkFact('양식')), COWORK_FORM);
  t.equal('… with its 안전관리비', await textOf(coworkFact('안전관리비')), '3%');
  t.equal('… and its total cut to 10,000 won', await textOf(coworkFact('合計金額 조정')), '만원 절사');
  t.equal('… a line priced from a block is a note above its cost elements',
    (await textsOf(coworkDetail.locator('.imp-rows tr.is-note'))).join(' | '), COWORK_NOTES.join(' | '));
  t.check('… and a cost element is a row', await seen(coworkDetail.locator('.imp-rows tr').filter({ hasText: '베어링 6204' })));
  t.equal('… nothing read with doubt', await coworkDetail.locator('.imp-issues').count(), 0);
  await coworkDetail.locator('.imp-facts').scrollIntoViewIfNeeded();
  await snap('import-cowork');
  await toggle(COWORK).click();
  await tick(COWORK).uncheck();
  t.equal('… and left out of saving here', await textOf(saveButton), '선택한 0건 저장');

  // ---- 7c. a Cowork quotation on its other form: a detail sheet in 천원 whose sections become groups ---------------
  await choose('파일 더 고르기', [fixture(COWORK_FLAT)]);
  t.check('a flat Cowork quotation: 그대로 일치', await until(async () => (await statusOf(COWORK_FLAT)) === '그대로 일치'));
  t.equal('… its total in won', await textOf(line(COWORK_FLAT).locator('.imp-file__total')), '5,600,000');
  await toggle(COWORK_FLAT).click();
  const flatDetail = await detail(COWORK_FLAT);
  t.check('… its detail', await seen(flatDetail));
  const flatFact = (label) => flatDetail.locator('.imp-facts > div')
    .filter({ has: page.locator('dt', { hasText: label }) }).locator('dd');
  t.equal('… read as a Cowork quotation on its other form', await textOf(flatFact('양식')), COWORK_FLAT_FORM);
  t.equal('… with its 안전관리비', await textOf(flatFact('안전관리비')), '1.5%');
  t.equal('… and its total rounded to 100,000 won', await textOf(flatFact('合計金額 조정')), '십만원 반올림');
  t.equal('… each section a group', (await textsOf(flatDetail.locator('.imp-rows tr.is-group td:nth-child(2)'))).join(' | '),
    COWORK_FLAT_GROUPS.join(' | '));
  t.check('… its prices in 천원', await seen(flatDetail.locator('.imp-sec__unit', { hasText: '(단가·금액: 천원)' })));
  t.check('… a line of people and days is a row', await seen(flatDetail.locator('.imp-rows tr').filter({ hasText: '현장 설치 · 시운전' })));
  t.equal('… nothing read with doubt', await flatDetail.locator('.imp-issues').count(), 0);
  await toggle(COWORK_FLAT).click();
  await tick(COWORK_FLAT).uncheck();
  t.equal('… and left out of saving here', await textOf(saveButton), '선택한 0건 저장');

  // ---- 7d. the standard form of 2026-12: unit lines open into their 1 SET rows, the rates in their own column ------
  await choose('파일 더 고르기', [fixture(COWORK_STD)]);
  t.check('a Cowork quotation on the 2026-12 form: 차이 있음 (mark-ups the file rounds to 천원)',
    await until(async () => (await statusOf(COWORK_STD)) === '차이 있음'));
  t.equal('… its total in won', await textOf(line(COWORK_STD).locator('.imp-file__total')), '7,700,000');
  await toggle(COWORK_STD).click();
  const stdDetail = await detail(COWORK_STD);
  t.check('… its detail', await seen(stdDetail));
  const stdFact = (label) => stdDetail.locator('.imp-facts > div')
    .filter({ has: page.locator('dt', { hasText: label }) }).locator('dd');
  t.equal('… read as the flat form', await textOf(stdFact('양식')), COWORK_FLAT_FORM);
  t.equal('… its 안전관리비 from the rate column', await textOf(stdFact('안전관리비')), '2.23%');
  t.equal('… each section a group', (await textsOf(stdDetail.locator('.imp-rows tr.is-group td:nth-child(2)'))).join(' | '),
    COWORK_STD_GROUPS.join(' | '));
  t.equal('… a unit line is a note above its 1 SET rows',
    (await textsOf(stdDetail.locator('.imp-rows tr.is-note'))).join(' | '), COWORK_STD_NOTE);
  t.check('… and a 1 SET row is a row', await seen(stdDetail.locator('.imp-rows tr').filter({ hasText: '레벨 풋' })));
  t.equal('… only the rounding of the file is reported', (await textsOf(stdDetail.locator('.imp-issues li'))).length, 2);
  await toggle(COWORK_STD).click();
  t.check('… and it is not ticked before its differences are acknowledged', !(await tick(COWORK_STD).isChecked()));

  // ---- 8. the list, an imported quote, the item picker ------------------------------------------------------------
  await footer.getByRole('button', { name: '닫기', exact: true }).click();
  t.check('닫기 closes the dialog', await gone(dialog));
  const entries = page.locator('.list-entry');
  t.check('the list shows the six quotes', await until(async () => (await entries.count()) === 6));
  t.equal('… each tagged 가져옴', (await textsOf(entries.locator('.ui-tag'))).filter((s) => s === '가져옴').length, 6);
  await entries.first().locator('.list-item').click();
  t.check('an imported quote opens', await seen(page.locator('.ed-title__name').filter({ hasText: PROJECT })));
  t.check('… read-only, with the banner', await seen(page.getByText(IMPORTED_BANNER)));

  await button(page, '+ 새 견적').click();
  t.check('a new quote', await seen(page.locator('.ed-title__name').filter({ hasText: '새 견적' })));
  await page.getByRole('tab', { name: /^내역/ }).click();
  await button(page, '품목 불러오기').click();
  const picker = page.getByRole('dialog', { name: '품목 불러오기' });
  t.check('the item picker opens', await seen(picker));
  await picker.getByRole('textbox', { name: '품목 검색', exact: true }).fill('분리');
  t.check('… and finds the imported row', await seen(picker.locator('.pick-hit').filter({ hasText: '분리·이동' })));
  t.check('… among the past quotes', await seen(picker.getByRole('heading', { name: /^과거 견적 · \d+건$/ })));

  fs.mkdirSync(t.outDir, { recursive: true });
  await t.finish();
})().catch((err) => {
  process.stdout.write(`FAIL unexpected: ${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
});
