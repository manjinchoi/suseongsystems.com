// The item picker (품목 불러오기), the catalogue registration (단가표에 등록) and the cost tab (원가·마진): searching
// the catalogue and a past quote, inserting hits as re-check rows, costs and cost parts, verdicts, the nego
// simulation, risk notes, registering rows into 품목단가표.xlsx (backup, update, locked file, a file the program
// could not write back without losing something), a final quote and files mode. Every company, customer, name and
// price here is invented.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch, ROOT } = require('./lib.cjs');

const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const USER = '김작성';
const DIR = '견적작업';
const CATALOG = '품목단가표.xlsx';
const CATALOG_BACKUP = '품목단가표_이전.xlsx';
const T = 6000;

(async () => {
  const { sampleQuote, sampleSettings } = await mod('tools/quote/tests/helpers.js');
  const { newItemRow } = await mod('quote/js/core/model.js');
  const { workFileName } = await mod('quote/js/core/names.js');
  const { buildCatalogWorkbook, CATALOG_HEADERS, CATALOG_SHEET } = await mod('quote/js/sheet/build-catalog.js');
  const { newWorkbook, newSheet, put } = await mod('quote/js/sheet/spec.js');
  const { writeXlsx } = await mod('quote/js/xlsx/write.js');
  const { readXlsx } = await mod('quote/js/xlsx/read.js');
  const { readCatalog } = await mod('quote/js/xlsx/catalog-io.js');

  const t = await launch();
  const { page } = t;
  const url = `${t.base}/quote/`;

  // ---- helpers ------------------------------------------------------------------------------------------
  const seen = (locator, timeout = T) => locator.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
  const gone = (locator, timeout = T) => locator.first().waitFor({ state: 'hidden', timeout }).then(() => true, () => false);
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  const toast = (p, text) => p.locator('.ui-toast').filter({ hasText: text });
  const settle = (p = page) => p.evaluate(() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 50)); }));
  const snap = async (name, p = page) => {
    fs.mkdirSync(t.outDir, { recursive: true });
    await p.mouse.move(1, 1);
    await settle(p);
    await p.screenshot({ path: path.join(t.outDir, `${name}.png`) });
  };
  const act = (name, ...args) => page.evaluate(
    ({ n, a }) => window.__SS_QUOTE_TEST__.app.actions[n](...a),
    { n: name, a: args },
  );
  const quote = () => page.evaluate(() => window.__SS_QUOTE_TEST__.app.store.get().open.quote);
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
  const quoteIs = (test, arg) => until(async () => test(await quote(), arg));
  const clearToasts = async (p = page) => {
    await p.evaluate(() => document.querySelectorAll('.ui-toast__close').forEach((b) => b.click()));
    await gone(p.locator('.ui-toast'), 2000);
  };
  const writeQuote = (name, q) => t.seedFile([DIR, name], `${JSON.stringify(q, null, 1)}\n`);
  const entry = (text, p = page) => p.locator('.list-entry').filter({ hasText: text });
  const tab = (name, p = page) => p.getByRole('tab', { name, exact: true });
  const press = (key) => page.keyboard.press(key);
  const total = page.locator('.ed-total__value');
  const totalText = async () => ((await total.textContent()) || '').trim();
  const textOf = async (locator) => ((await locator.first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const textIs = (locator, text) => until(async () => (await textOf(locator)) === text);
  const catalogRows = async () => {
    const bytes = await t.readFile([CATALOG]);
    return bytes ? readCatalog(readXlsx(new Uint8Array(bytes))).rows : null;
  };

  // the picker and the cost tab
  const dialog = (name) => page.getByRole('dialog', { name });
  const picker = dialog('품목 불러오기');
  const register = dialog('단가표에 등록');
  const hit = (name) => picker.locator('.pick-hit').filter({ hasText: name });
  const costRow = (id) => page.locator(`tr.cost-row[data-row="${id}"]`);
  const field = (label) => page.getByLabel(label, { exact: true });
  const card = (label) => page.locator('.cost-card').filter({ has: page.locator('dt', { hasText: label }) }).locator('dd');

  // ---- data: settings, a catalogue of three rows, a past quote, Q1 -------------------------------------------
  const catalogue = [
    { category: '', name: '시험 프레임 A', spec: '가상 규격 □100', unit: 'EA', price: 630000, cost: 510000, basis: 'estimated',
      source: '', date: '2026-06-01', remark: '', extra: {} },
    { category: '', name: '가상 받침 프레임', spec: '가상 t9', unit: 'SET', price: 2100000, cost: null, basis: 'confirmed',
      source: '', date: '2026-09-01', remark: '', extra: {} },
    { category: '', name: '가상 볼트 세트', spec: 'M12', unit: 'SET', price: 42000, cost: null, basis: 'estimated',
      source: '', date: '2026-05-01', remark: '', extra: {} },
  ];
  const catalogBytes = Buffer.from(writeXlsx(buildCatalogWorkbook(catalogue, { now: '2026-12-01T00:00:00.000Z' })));

  const past = sampleQuote();
  past.id = 'qpast';
  past.header.customer = '예시모터스(주)';
  past.header.project = '가상 리프터 개조';
  past.header.date = '2026-11-20';
  past.meta.savedAt = '2026-11-20T01:00:00.000Z';
  past.meta.savedBy = '작성자';
  past.groups = [{
    id: 'pg1', name: '개조', spec: '', remark: '', lump: false,
    rows: [
      newItemRow({ id: 'p1', name: '시험 리프터 프레임', spec: 'SS400', qtyMilli: 1000, unit: '식', price: 2900000, basis: 'confirmed' }),
      newItemRow({ id: 'p2', name: '가상 센서 교체', spec: '근접', qtyMilli: 2000, unit: 'EA', price: 120000 }),
    ],
  }];

  const q1 = sampleQuote();
  q1.meta.savedAt = '2026-12-03T01:00:00.000Z';
  q1.meta.savedBy = USER;

  // ---- 1. open Q1 from the work folder ------------------------------------------------------------------
  await page.goto(url);
  await t.seedFile(['설정.json'], JSON.stringify(sampleSettings(), null, 1));
  await t.seedFile([CATALOG], catalogBytes);
  await writeQuote(workFileName(past), past);
  await writeQuote(workFileName(q1), q1);
  await page.getByRole('textbox', { name: '이름', exact: true }).fill(USER);
  await button(page, '작업 폴더 연결').click();
  t.check('connecting opens the work frame', await seen(page.locator('.app-main')));
  await entry('조립라인 컨베이어 이설 공사').locator('.list-item').click();
  t.check('Q1 opens', await seen(page.locator('.ed-title__name').filter({ hasText: '조립라인 컨베이어 이설 공사' })));

  // ---- 2. the picker ------------------------------------------------------------------------------------------
  await act('showDialog', 'picker', { groupId: 'g2', afterRowId: 'r5' });
  t.check('the picker opens', await seen(picker));
  const search = picker.getByRole('textbox', { name: '품목 검색', exact: true });
  t.check('… with the focus in the search field', await until(() => search.evaluate((el) => el === document.activeElement)));
  t.check('… and lists the newest entries before anything is typed', await seen(hit('가상 받침 프레임')));
  await search.fill('프레임');
  t.check('프레임 finds two catalogue rows', await seen(picker.getByRole('heading', { name: '품목단가표 · 2건' })));
  t.check('… and one row of a past quote', await seen(picker.getByRole('heading', { name: '과거 견적 · 1건' })));
  t.equal('… not the row without 프레임', await hit('가상 볼트 세트').count(), 0);
  t.equal('… nor the open quote itself', await hit('지지 프레임 보강').count(), 0);
  t.equal('the catalogue row shows its unit, price in 천원 and 기준일',
    await textOf(hit('시험 프레임 A').locator('.pick-hit__figures')), 'EA 630');
  t.check('… where it comes from', (await textOf(hit('시험 프레임 A').locator('.pick-hit__from'))).includes('기준일 2026-06-01'));
  t.check('… and its basis', (await textOf(hit('시험 프레임 A'))).includes('추정'));
  const pastFrom = await textOf(hit('시험 리프터 프레임').locator('.pick-hit__from'));
  t.check('the past-quote row names the quote, customer and date',
    pastFrom.includes('가상 리프터 개조 R0') && pastFrom.includes('예시모터스(주)') && pastFrom.includes('2026-11-20'), pastFrom);
  t.check('the note says what an inserted price is',
    await seen(picker.locator('.pick-note').filter({ hasText: '넣은 품목은 근거 "추정"으로 들어가고 출처가 붙습니다. 크기·중량·정밀도·수량이 다르면 다시 산정하세요.' })));
  await snap('cost-picker');

  await hit('시험 프레임 A').getByRole('button', { name: '시험 프레임 A 넣기' }).click();
  t.check('넣기 puts the row below the asked row', await quoteIs((q) => q.groups[1].rows.length === 4
    && q.groups[1].rows[2].id === 'r5' && q.groups[1].rows[3].name === '시험 프레임 A'));
  let q = await quote();
  const ins1 = q.groups[1].rows[3];
  t.equal('… as an estimate to re-check, with its source and cost',
    JSON.stringify([ins1.kind, ins1.price, ins1.qtyMilli, ins1.basis, ins1.recheck, ins1.source, ins1.cost]),
    JSON.stringify(['item', 630000, null, 'estimated', true, { type: 'catalog', label: '단가표 2026-06-01', date: '2026-06-01' },
      { unitCost: 510000, parts: null }]));
  t.check('… the dialog stays open and marks the hit', await seen(hit('시험 프레임 A').getByRole('button', { name: '넣음' })));
  await hit('시험 리프터 프레임').getByRole('button', { name: '시험 리프터 프레임 넣기' }).click();
  t.check('the next 넣기 goes below the previous one', await quoteIs((q2) => q2.groups[1].rows.length === 5
    && q2.groups[1].rows[3].name === '시험 프레임 A' && q2.groups[1].rows[4].name === '시험 리프터 프레임'));
  q = await quote();
  const ins2 = q.groups[1].rows[4];
  t.equal('… a past-quote row comes as an estimate without cost',
    JSON.stringify([ins2.price, ins2.basis, ins2.recheck, ins2.source, ins2.cost]),
    JSON.stringify([2900000, 'estimated', true, { type: 'quote', label: '가상 리프터 개조 R0 · 예시모터스(주)', date: '2026-11-20' }, null]));
  await search.fill('볼트');
  t.check('a search with one hit …', await seen(picker.getByRole('heading', { name: '품목단가표 · 1건' })));
  await search.press('Enter');
  t.check('… is put in with Enter', await quoteIs((q2) => q2.groups[1].rows.length === 6 && q2.groups[1].rows[5].name === '가상 볼트 세트'));
  await act('undo');
  t.check('… and undo takes it out again', await quoteIs((q2) => q2.groups[1].rows.length === 5));
  await search.fill('없는 품목 이름');
  t.check('no hit says so', await seen(picker.locator('.pick-empty')));
  await button(picker.locator('.ui-dialog__foot'), '닫기').click();
  t.check('닫기 closes the picker', await gone(picker));
  const checksOf = () => page.evaluate(() => window.__SS_QUOTE_TEST__.app.store.get().open.checks.map((c) => `${c.id} ${c.title}`));
  t.check('the checks count the prices to re-check',
    await until(async () => (await checksOf()).includes('basis.recheck 옮겨 온 단가 2건을 아직 재확인하지 않았습니다')));

  // ---- 3. the cost tab --------------------------------------------------------------------------------------
  await tab('원가·마진').click();
  t.check('the cost tab shows the rows', await seen(costRow('r3')));
  t.equal('… two of them to re-check', await page.locator('.cost-recheck').count(), 2);
  t.check('… with the hint how the mark goes away',
    await seen(costRow(ins1.id).locator('.cost-hint').filter({ hasText: '다시 산정한 뒤 근거를 "확인"으로 바꾸면 사라집니다' })));
  t.equal('the inserted catalogue row brought its cost', await field('2-4 원가 단가').inputValue(), '510,000');
  await field('2-4 근거').selectOption({ label: '확인' });
  t.check('근거 확인 takes the mark away', await gone(costRow(ins1.id).locator('.cost-recheck')));
  t.check('… and the re-check flag', await quoteIs((q2, id) => q2.groups[1].rows.find((r) => r.id === id).recheck === false, ins1.id));
  t.equal('… one row left to re-check', await page.locator('.cost-recheck').count(), 1);

  t.equal('direct total card', await textOf(card('직접비 합계')), '17,770,000');
  t.check('nothing entered: 미입력 5건', (await textOf(page.locator('.cost-card').filter({ hasText: '총원가' }))).includes('미입력 5건'));
  await field('2-1 원가 단가').fill('4,900,000');
  await press('Enter');
  t.check('4,900,000 on the 6,400,000 row gives 76.6%', await textIs(costRow('r3').locator('.cost-ratio'), '76.6%'));
  t.equal('… stored as the unit cost', JSON.stringify((await quote()).groups[1].rows[0].cost), JSON.stringify({ unitCost: 4900000, parts: null }));
  t.equal('… the cost amount', await textOf(costRow('r3').locator('.cost-c-cost')), '4,900,000');
  t.equal('… within the thresholds: no verdict tag', await costRow('r3').locator('.cost-verdict').count(), 0);
  await field('2-2 원가 단가').fill('1219000');
  await press('Enter');
  t.check('a row at 106 % …', await textIs(costRow('r4').locator('.cost-ratio'), '106.0%'));
  t.equal('… is tagged 원가 이하', await textOf(costRow('r4').locator('.cost-verdict')), '원가 이하');
  t.check('… and the checks hold an error', await until(async () => (await checksOf()).includes('cost.over 2-2 구동부 재조립 — 원가율 106%')));
  const fill = await costRow('r4').locator('.cost-bar__fill').evaluate((el) => el.className);
  t.check('… its bar is drawn as over', fill.includes('is-over'), fill);
  t.equal('the bar has a mark per threshold (ok, floor, 100 %)', await costRow('r4').locator('.cost-bar__mark').count(), 3);
  await field('2-1 원가 단가').fill('5,800,000');
  await press('Enter');
  t.check('a row at or above the floor is tagged 여유 없음', await textIs(costRow('r3').locator('.cost-verdict'), '여유 없음'));
  await field('2-1 원가 단가').fill('4,900,000');
  await press('Enter');
  await field('2-1 원가 단가').fill('abc');
  await press('Enter');
  t.check('a cost that is no number is refused with a reason', await seen(toast(page, '원가 단가: 숫자가 아닙니다')));
  t.equal('… and the cost stays', JSON.stringify((await quote()).groups[1].rows[0].cost), JSON.stringify({ unitCost: 4900000, parts: null }));
  await press('Escape');

  // cost parts
  const partsToggle = field('2-3 원가 구성');
  await partsToggle.click();
  t.equal('구성 opens the six parts', await page.locator('tr.cost-parts[data-parts="r5"] input').count(), 6);
  t.equal('… and says it is open', await partsToggle.getAttribute('aria-expanded'), 'true');
  await field('2-3 소재').fill('310,000');
  await press('Tab');
  await field('2-3 가공').fill('160000');
  await press('Tab');
  t.check('the parts add up to the unit cost', await quoteIs((q2) => JSON.stringify(q2.groups[1].rows[2].cost)
    === JSON.stringify({ unitCost: 470000, parts: { material: 310000, machining: 160000, purchased: null, assembly: null, outsourced: null, expense: null } })));
  t.check('… shown in the unit cost field', await until(async () => (await field('2-3 원가 단가').inputValue()) === '470,000'));
  t.check('… which is read-only while there are parts', await field('2-3 원가 단가').isDisabled());
  t.check('… and the ratio follows (4 x 470,000 of 3,120,000)', await textIs(costRow('r5').locator('.cost-ratio'), '60.3%'));
  await field('2-3 소재').fill('');
  await press('Tab');
  await field('2-3 가공').fill('');
  await press('Tab');
  t.check('clearing every part clears the cost', await quoteIs((q2) => q2.groups[1].rows[2].cost === null));
  t.check('… and the unit cost can be typed again', !(await field('2-3 원가 단가').isDisabled()));
  await field('2-3 원가 단가').fill('470,000');
  await press('Enter');
  t.check('… as it is typed', await textIs(costRow('r5').locator('.cost-ratio'), '60.3%'));
  await partsToggle.click();
  t.equal('구성 closes again', await page.locator('tr.cost-parts[data-parts="r5"]').count(), 0);

  // references
  await field('2-1 대조 자료').selectOption({ label: '대리점·외주 견적' });
  await field('2-1 대조 자료 메모').fill('시험 견적서 12.01');
  await press('Enter');
  t.check('the reference kind and memo are stored', await quoteIs((q2) => JSON.stringify(q2.groups[1].rows[0].ref)
    === JSON.stringify({ kind: 'vendor', memo: '시험 견적서 12.01' })));

  // the group line and the cards
  t.equal('a group whose priced rows all have a cost shows its ratio',
    await textOf(page.locator('tr.cost-group[data-group="g2"] .cost-ratio')), '80.5%');
  t.equal('… a group with missing costs shows none', await textOf(page.locator('tr.cost-group[data-group="g1"] .cost-ratio')), '—');
  t.equal('the cards follow the costs', await textOf(card('총원가 (입력분)')), '10,437,000');
  t.check('… 미입력 2건 (the two 설계 rows)', (await textOf(page.locator('.cost-card').filter({ hasText: '총원가' }))).includes('미입력 2건'));
  t.equal('… 合計金額', await textOf(card('合計金額')), '20,000,000');
  t.equal('… 이익', await textOf(card('이익')), '9,563,000');
  t.equal('… 이익률 · 원가율', await textOf(card('이익률 · 원가율')), '47.8% 원가율 52.2%');
  t.equal('the scale header names the thresholds', await textOf(page.locator('.cost-scale')), '0 — 78 · 88 · 100 — 120%');
  await field('1-1 원가 단가').fill('200,000');
  await press('Enter');
  await field('1-2 원가 단가').fill('200000');
  await press('Enter');
  t.check('all costs in: the group ratio shows', await textIs(page.locator('tr.cost-group[data-group="g1"] .cost-ratio'), '66.7%'));
  await page.locator('.cost-scroll').evaluate((el) => { el.scrollLeft = 0; }); // the screenshot shows 품목 … 판정
  await snap('cost-tab');

  // ---- 4. nego simulation ----------------------------------------------------------------------------------------
  const target = field('목표 합계 (원)');
  await target.fill('19000000');
  await press('Enter');
  t.check('a target of 19,000,000 shows the adjustment', await seen(page.locator('.cost-nego__result').filter({ hasText: '조정 −547,000원' })));
  t.check('… with profit, margin and cost ratio',
    (await textOf(page.locator('.cost-nego__result'))).includes('이익 5,363,000원 · 이익률 28.2% · 원가율 71.8%'),
    await textOf(page.locator('.cost-nego__result')));
  t.check('… and the note', await seen(page.locator('.cost-nego').filter({ hasText: '개별 단가는 그대로 두고 조정 줄로만 맞춥니다' })));
  await button(page, '이 금액으로 조정').click();
  t.check('이 금액으로 조정 sets the total', await until(async () => (await totalText()) === '19,000,000'));
  t.equal('… as a manual adjustment', JSON.stringify((await quote()).pricing.adjust),
    JSON.stringify({ mode: 'manual', unit: 1000000, manualTotal: 19000000, label: '조정' }));
  await act('undo');
  t.check('undo brings the rounded total back', await until(async () => (await totalText()) === '20,000,000'));

  // ---- 5. risk notes ---------------------------------------------------------------------------------------------
  await button(page, '+ 리스크 추가').click();
  t.check('+ 리스크 추가 adds a line', await quoteIs((q2) => q2.risks.length === 1));
  await field('리스크 1 내용').fill('시험 설치 지연');
  await press('Enter');
  await field('리스크 1 구분').selectOption({ label: '고객 청구 가능' });
  await field('리스크 1 금액').fill('500,000');
  await press('Enter');
  t.check('… with text, kind and amount', await quoteIs((q2) => q2.risks.length === 1 && q2.risks[0].text === '시험 설치 지연'
    && q2.risks[0].kind === 'billable' && q2.risks[0].amount === 500000));
  await button(page, '+ 리스크 추가').click();
  await button(page, '리스크 2 지우기').click();
  t.check('a line can be removed', await quoteIs((q2) => q2.risks.length === 1));

  // ---- 6. focus requests ------------------------------------------------------------------------------------------
  await tab('내역').click();
  await act('focusCell', { tab: 'cost', groupId: 'g2', rowId: 'r4', field: 'cost' });
  t.check('a check pointing at a cost focuses that field', await until(() => field('2-2 원가 단가').evaluate((el) => el === document.activeElement)));
  await act('focusCell', { tab: 'cost', groupId: 'g2', rowId: ins2.id, field: 'basis' });
  t.check('… and at a basis the 근거 list', await until(() => field('2-5 근거').evaluate((el) => el === document.activeElement)));

  // ---- 7. save, then register rows in the catalogue ----------------------------------------------------------
  await page.locator('.ed-title__name').click();
  await press('Control+s');
  t.check('the quote is saved', await until(() => page.evaluate(() => !window.__SS_QUOTE_TEST__.app.store.get().open.dirty)));
  await clearToasts();
  await act('showDialog', 'register', { rowIds: ['r3', 'r4', ins2.id, 'r1'] });
  t.check('the register dialog opens', await seen(register));
  t.check('… lists the chosen rows', await seen(register.locator('.pick-reg-row').filter({ hasText: '분리·이동' })));
  t.equal('… four of them', await register.locator('.pick-reg-row').count(), 4);
  t.check('… new rows are marked new', await seen(register.locator('.pick-reg-row').filter({ hasText: '구동부 재조립' }).locator('.ui-tag', { hasText: '새 행' })));
  await snap('cost-register');
  await button(register, '등록').click();
  t.check('등록 reports what it did', await seen(toast(page, '단가표에 4건 등록했습니다 (추가 4 · 갱신 0)')));
  t.check('… and closes the dialog', await gone(register));
  let rows = await catalogRows();
  const names = rows.map((r) => r.name);
  t.equal('the catalogue file now has seven rows', rows.length, 7);
  const r3row = rows.find((r) => r.name === '분리·이동');
  t.equal('… the registered row with price, cost, basis, source and date',
    JSON.stringify(r3row && [r3row.spec, r3row.unit, r3row.price, r3row.cost, r3row.basis, r3row.source]),
    JSON.stringify(['L=18m', '식', 6400000, 4900000, 'estimated', '조립라인 컨베이어 이설 공사 R0 · 테스트산업(주)']));
  t.check('… the M/D row with its spec and unit', rows.some((r) => r.name === '기구 설계' && r.spec === '2인 5일' && r.unit === 'M/D'));
  t.check('… the old rows are kept', names.includes('시험 프레임 A') && names.includes('가상 볼트 세트'));
  t.check('the previous file is kept as 품목단가표_이전.xlsx', (await t.listDir([])).includes(CATALOG_BACKUP));
  const backup = await t.readFile([CATALOG_BACKUP]);
  t.check('… with the old content', Boolean(backup) && Buffer.compare(backup, catalogBytes) === 0);

  await act('edit', { type: 'addRow', groupId: 'g2', afterId: null, row: { kind: 'item', name: '단가 없는 시험 품목', id: 'rx' } });
  await act('showDialog', 'register', { rowIds: ['r3', ins1.id, 'rx'] });
  t.check('registering a row again …', await seen(register.locator('.pick-reg-row').filter({ hasText: '분리·이동' })));
  const choice = register.getByLabel('분리·이동 처리', { exact: true });
  t.check('… offers 기존 행 갱신 as the default', await until(async () => (await choice.locator('option:checked').textContent()) === '기존 행 갱신'));
  t.check('… and shows old and new', (await textOf(register.locator('.pick-reg-row').filter({ hasText: '분리·이동' }))).includes('4,900 → 4,900'));
  t.check('a row without price is listed as not registered',
    await seen(register.locator('.pick-reg-row').filter({ hasText: '단가 없는 시험 품목' }).filter({ hasText: '단가가 없어 등록하지 않습니다' })));
  await choice.selectOption({ label: '건너뛰기' });
  await button(register, '등록').click();
  t.check('… skipping it and updating the other', await seen(toast(page, '단가표에 1건 등록했습니다 (추가 0 · 갱신 1)')));
  rows = await catalogRows();
  t.equal('… the file still has seven rows', rows.length, 7);
  const frame = rows.find((r) => r.name === '시험 프레임 A');
  t.equal('… and the updated row has the new basis and source', JSON.stringify(frame && [frame.basis, frame.price, frame.cost]),
    JSON.stringify(['confirmed', 630000, 510000]));

  // a locked file
  const before = await t.readFile([CATALOG]);
  await page.evaluate(() => {
    const proto = FileSystemFileHandle.prototype;
    window.__realCreateWritable = proto.createWritable;
    proto.createWritable = async function locked() {
      throw new DOMException('locked', 'NoModificationAllowedError');
    };
  });
  await clearToasts();
  // (a row the file does not have yet: registering a row again with the same figures leaves the bytes alike, and
  // a file whose bytes would not change is not written at all)
  await act('showDialog', 'register', { rowIds: ['r5'] });
  t.check('register with the file open elsewhere …', await seen(register.locator('.pick-reg-row').filter({ hasText: '지지 프레임 보강' })));
  await button(register, '등록').click();
  t.check('… says so in Korean', await seen(toast(page, '엑셀이나 다른 프로그램에서 열려 있습니다. 닫고 다시 시도하세요.')));
  t.check('… keeps the dialog open', await register.isVisible());
  const after = await t.readFile([CATALOG]);
  t.check('… and leaves the file as it was', Buffer.compare(before, after) === 0);
  await page.evaluate(() => {
    FileSystemFileHandle.prototype.createWritable = window.__realCreateWritable;
  });
  await button(register, '취소').click();
  t.check('취소 closes it', await gone(register));

  // a catalogue the program could not write back without losing something: another sheet and a heading row
  const lossyBook = newWorkbook({ title: '가상 단가표', created: '2026-12-01T00:00:00.000Z' });
  const lossyTable = newSheet(CATALOG_SHEET);
  CATALOG_HEADERS.forEach((text, c) => put(lossyTable, 0, c, text));
  put(lossyTable, 1, 0, '■ 센서류');
  [[1, '가상 근접 센서'], [2, 'M12 가상'], [3, 'EA'], [4, 85], [5, 60], [6, '추정'], [8, '2026-11-01']]
    .forEach(([c, value]) => put(lossyTable, 2, c, value));
  const suppliers = newSheet('공급사');
  put(suppliers, 0, 0, '가상전자(주)');
  put(suppliers, 0, 1, '견적 담당 부서');
  lossyBook.sheets.push(lossyTable, suppliers);
  const lossyBytes = Buffer.from(writeXlsx(lossyBook));
  const backupBefore = await t.readFile([CATALOG_BACKUP]);
  const untouched = async () => Buffer.compare(await t.readFile([CATALOG]), lossyBytes) === 0
    && Buffer.compare(await t.readFile([CATALOG_BACKUP]), backupBefore) === 0;
  const lossNotice = register.locator('.pick-banner').filter({ hasText: '이 단가표에는 등록할 수 없습니다' });
  const lossLine = (text) => lossNotice.locator('li').filter({ hasText: text });

  await t.seedFile([CATALOG], lossyBytes);
  await clearToasts();
  await act('showDialog', 'register', { rowIds: ['r3'] });
  t.check('a catalogue with another sheet and a heading row: the dialog lists the rows …',
    await seen(register.locator('.pick-reg-row').filter({ hasText: '분리·이동' })));
  t.check('… says before any click why it cannot register', await seen(lossNotice));
  t.check('… names the other sheet', await seen(lossLine('다른 시트 1개가 지워집니다: 공급사')));
  t.check('… and the heading row', await seen(lossLine('품명 없는 행의 값 1칸이 지워집니다: A2 "■ 센서류"')));
  t.check('… and keeps 등록 off', await button(register, '등록').isDisabled());
  await snap('cost-register-blocked');
  await button(register, '취소').click();
  t.check('… 취소 closes it', await gone(register));
  t.check('… the file and its backup are as they were', await untouched());

  // the file changes after the dialog read it: 등록 reads it again, writes nothing and shows why
  await t.seedFile([CATALOG], before);
  await act('showDialog', 'register', { rowIds: ['r3'] });
  t.check('a catalogue the program can write back: 등록 is on', await until(() => button(register, '등록').isEnabled()));
  t.check('… and nothing is said against it', (await lossNotice.count()) === 0);
  await t.seedFile([CATALOG], lossyBytes);
  await button(register, '등록').click();
  t.check('… once the file has another sheet, 등록 says it did not register',
    await seen(toast(page, '지워지는 내용이 있어 등록하지 않았습니다')));
  t.check('… keeps the dialog open and now says why', await seen(lossLine('다른 시트 1개가 지워집니다: 공급사')));
  t.check('… with 등록 off', await until(() => button(register, '등록').isDisabled()));
  t.check('… and writes nothing: the file and its backup are as they were', await untouched());
  await button(register, '취소').click();
  t.check('… 취소 closes it', await gone(register));
  await t.seedFile([CATALOG], before);
  await clearToasts();

  // ---- 8. a final quote is read-only ------------------------------------------------------------------------
  const finalQuote = sampleQuote();
  finalQuote.id = 'qf';
  finalQuote.header.customer = '예시물산(주)';
  finalQuote.header.project = '확정된 예시 공사';
  finalQuote.meta.status = 'final';
  finalQuote.meta.savedAt = '2026-12-02T01:00:00.000Z';
  finalQuote.meta.savedBy = '확정자';
  finalQuote.groups[1].rows[0].cost = { unitCost: 4000000, parts: null };
  await writeQuote(workFileName(finalQuote), finalQuote);
  await page.getByRole('button', { name: '목록 새로 고침' }).click();
  await entry('확정된 예시 공사').locator('.list-item').click();
  const unsaved = dialog('저장하지 않은 변경이 있습니다');
  t.check('leaving Q1 with its unsaved row asks first', await seen(unsaved));
  await button(unsaved, '버리기').click();
  t.check('the final quote opens', await seen(page.locator('.ed-title__name').filter({ hasText: '확정된 예시 공사' })));
  await tab('원가·마진').click();
  t.check('its cost tab shows the cost', await textIs(costRow('r3').locator('.cost-ratio'), '62.5%'));
  t.check('… every cost field is disabled', await page.locator('.cost-table input, .cost-table select').evaluateAll(
    (els) => els.length > 0 && els.every((el) => el.disabled)));
  t.check('… the risk notes cannot be added', await button(page, '+ 리스크 추가').isDisabled());
  t.check('… the nego can still be tried', !(await field('목표 합계 (원)').isDisabled()));
  await field('목표 합계 (원)').fill('19000000');
  await press('Enter');
  t.check('… but not applied', await button(page, '이 금액으로 조정').isDisabled());

  // ---- 9. files mode: no settings, only the 100 % mark ---------------------------------------------------------
  const filesContext = await t.browser.newContext({
    acceptDownloads: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport: { width: 1440, height: 900 },
  });
  await filesContext.addInitScript(() => {
    window.__SS_CSP__ = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__SS_CSP__.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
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
  const costed = sampleQuote();
  costed.groups[1].rows[1].cost = { unitCost: 1000000, parts: null };
  const [chooser] = await Promise.all([fp.waitForEvent('filechooser'), button(fp, '파일 열기').click()]);
  await chooser.setFiles({ name: workFileName(costed), mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(costed)) });
  t.check('files mode: the quote opens', await seen(fp.locator('.ed-title__name').filter({ hasText: '조립라인 컨베이어 이설 공사' })));
  await tab('원가·마진', fp).click();
  t.check('files mode: the cost tab works', await seen(fp.locator('tr.cost-row[data-row="r4"] .cost-ratio').filter({ hasText: '87.0%' })));
  t.equal('files mode: the bar shows only the 100 % mark', await fp.locator('tr.cost-row[data-row="r4"] .cost-bar__mark').count(), 1);
  t.equal('files mode: … and no verdict without thresholds', await fp.locator('tr.cost-row[data-row="r4"] .cost-verdict').count(), 0);
  let fpCsp = [];
  try {
    fpCsp = await fp.evaluate(() => window.__SS_CSP__ || []);
  } catch {
    fpCsp = [];
  }
  for (const v of fpCsp) t.problems.push(`CSP violation (files mode): ${v}`);
  await filesContext.close();

  await t.finish();
})();
