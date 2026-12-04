// The items grid (tab 내역): the reference quote Q1 typed in through the grid and saved, the order of Tab, Enter and
// the arrow keys, Enter at the end of a group, pasting from Excel, IME composition, decimals, refused entries, check
// marks, removing and restoring rows and groups, moving rows, the row menu, 일식, the 천원/원 toggle, focus requests,
// the picker and register buttons, a 300-row quote, a final quote and files mode.
// Every company, customer, name and price here is invented.
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { pathToFileURL } = require('node:url');
const { launch, ROOT } = require('./lib.cjs');

const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const USER = '김작성';
const DIR = '견적작업';
const T = 6000;

(async () => {
  const { sampleQuote, sampleSettings } = await mod('tools/quote/tests/helpers.js');
  const { computeTotals } = await mod('quote/js/core/calc.js');
  const { newItemRow } = await mod('quote/js/core/model.js');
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
  /** Picture of the window as it shows. */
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
  const appState = (p = page) => p.evaluate(() => {
    const s = window.__SS_QUOTE_TEST__.app.store.get();
    return {
      dialog: s.dialog, focus: s.focus,
      open: s.open ? { fileName: s.open.fileName, dirty: s.open.dirty, quote: s.open.quote } : null,
    };
  });
  const quote = async () => (await appState()).open.quote;
  const rowsOf = async (gi) => (await quote()).groups[gi].rows;
  /** Polls `fn` (async, run here in Node) until it returns true; false after the timeout. */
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
  /** Waits until the open quote passes `test(quote, arg)`. */
  const quoteIs = (test, arg) => until(async () => test(await quote(), arg));
  const rowsAre = (gi, n) => quoteIs((q, a) => Boolean(q.groups[a.gi]) && q.groups[a.gi].rows.length === a.n, { gi, n });
  const namesAre = (gi, names) => quoteIs(
    (q, a) => Boolean(q.groups[a.gi]) && q.groups[a.gi].rows.map((r) => r.name || r.text).join('|') === a.names,
    { gi, names: names.join('|') },
  );
  const groupsAre = (names) => quoteIs((q, a) => q.groups.map((g) => g.name).join('|') === a, names.join('|'));
  const clearToasts = async (p = page) => {
    await p.evaluate(() => document.querySelectorAll('.ui-toast__close').forEach((b) => b.click()));
    await gone(p.locator('.ui-toast'), 2000);
  };
  const writeQuote = (name, q) => t.seedFile([DIR, name], `${JSON.stringify(q, null, 1)}\n`);
  const entry = (text, p = page) => p.locator('.list-entry').filter({ hasText: text });
  const sumLine = (label) => page.locator('.ed-sum__line').filter({ hasText: label }).locator('dd');
  const sumIs = (label, text) => until(async () => ((await sumLine(label).textContent()) || '').trim() === text);
  const total = page.locator('.ed-total__value');
  const totalText = async () => ((await total.textContent()) || '').trim();
  const tab = (name, p = page) => p.getByRole('tab', { name, exact: true });
  const press = (key) => page.keyboard.press(key);
  const type = (text) => page.keyboard.type(text);
  const paste = async (text) => {
    await page.evaluate((s) => navigator.clipboard.writeText(s), text);
    await press('Control+V');
  };

  // the grid
  const R = (id) => `r-${id}`;
  const G = (id) => `g-${id}`;
  const sel = (line, col) => `tr[data-line="${line}"] [data-col="${col}"]`;
  const cell = (line, col) => page.locator(sel(line, col));
  const lineOf = (line) => page.locator(`tr[data-line="${line}"]`);
  const gridError = page.locator('.grid-error');
  /** The focused grid cell: { line, col, value }, or null. */
  const focused = () => page.evaluate(() => {
    const el = document.activeElement;
    if (!el || !el.dataset || !el.dataset.col) return null;
    const tr = el.closest('tr[data-line]');
    return { line: tr ? tr.dataset.line : null, col: el.dataset.col, value: 'value' in el ? el.value : null };
  });
  /** Waits for the focus on a cell; a line ending in '*' is a prefix ('r-*' = any item line). */
  const focusIs = (line, col) => page.waitForFunction(([l, c]) => {
    const el = document.activeElement;
    const tr = el && el.closest ? el.closest('tr[data-line]') : null;
    if (!el || !el.dataset || el.dataset.col !== c || !tr) return false;
    return l.endsWith('*') ? tr.dataset.line.startsWith(l.slice(0, -1)) : tr.dataset.line === l;
  }, [line, col], { timeout: T }).then(() => true, () => false);
  const valueIs = (selector, text, p = page) => p.waitForFunction(
    ([s, want]) => document.querySelector(s)?.value === want, [selector, text], { timeout: T },
  ).then(() => true, () => false);
  const textIs = (selector, text, p = page) => p.waitForFunction(
    ([s, want]) => (document.querySelector(s)?.textContent || '').trim() === want, [selector, text], { timeout: T },
  ).then(() => true, () => false);
  const amountSel = (line) => `tr[data-line="${line}"] .grid-c-amount`;
  /** Presses keys one by one and returns where the focus went after each, named by `names`. */
  const walk = async (keys, names) => {
    const seenCells = [];
    for (const key of keys) {
      await press(key);
      const f = await focused();
      seenCells.push(f ? `${names[f.line] || f.line}:${f.col}` : 'none');
    }
    return seenCells.join(' ');
  };

  // ---- 1. a new quote --------------------------------------------------------------------------------------
  await page.goto(url);
  await t.seedFile(['설정.json'], JSON.stringify(sampleSettings(), null, 1));
  await page.getByRole('textbox', { name: '이름', exact: true }).fill(USER);
  await button(page, '작업 폴더 연결').click();
  t.check('connecting opens the work frame', await seen(page.locator('.app-main')));
  await button(page, '+ 새 견적').click();
  t.check('+ 새 견적 opens a new quote', await seen(page.locator('.ed-title__name').filter({ hasText: '새 견적' })));
  for (const [key, value] of [['customer', '시험상사(주)'], ['project', '내역 표 시험 공사']]) {
    await page.locator(`#ed-h-${key}`).fill(value);
    await page.locator(`#ed-h-${key}`).press('Enter');
  }
  await tab('내역').click();
  t.check('an empty quote says how to start', await seen(page.locator('.grid-empty').filter({ hasText: '아직 내역이 없습니다' })));
  t.check('the header names the unit', await seen(page.locator('.grid-table th').filter({ hasText: '단가 (천원)' })));
  t.check('the unit toggle shows 천원', (await button(page, '천원').getAttribute('aria-pressed')) === 'true');

  // ---- 2. group 1: 설계 with two M/D rows ------------------------------------------------------------------
  await button(page, '+ 그룹').click();
  t.check('+ 그룹 focuses the name of the new group', await focusIs('g-*', 'name'));
  await type('설계');
  await press('Tab');
  t.check('Tab goes from the group name to its 規格', await focusIs('g-*', 'spec'));
  await type('M/D 기준');
  await press('Tab');
  t.check('… and on to the group 비고', await focusIs('g-*', 'remark'));
  let q = await quote();
  t.equal('the group keeps its name and 規格', `${q.groups[0].name} / ${q.groups[0].spec}`, '설계 / M/D 기준');

  await button(page, '+ M/D 품목').click();
  t.check('+ M/D 품목 adds a row to the group', await rowsAre(0, 1));
  const md1 = (await rowsOf(0))[0];
  t.equal('the M/D row takes the first M/D rate', `${md1.kind} ${md1.price} ${md1.mdRateName} ${md1.basis}`, 'md 300000 기본 confirmed');
  t.check('… and its 품명 has the focus', await focusIs(R(md1.id), 'name'));
  await type('기구 설계');
  await press('Tab');
  t.check('Tab goes from 품명 to 인원', await focusIs(R(md1.id), 'people'));
  await type('2');
  await press('Tab');
  t.check('… then to 일수', await focusIs(R(md1.id), 'days'));
  await type('5');
  await press('Tab');
  t.check('… then to 단가', await focusIs(R(md1.id), 'price'));
  t.check('2인 5일 gives the quantity 10', await textIs(`tr[data-line="${R(md1.id)}"] .grid-c-qty`, '10'));
  t.check('… and the amount 3,000', await textIs(amountSel(R(md1.id)), '3,000'));
  t.check('… and the 사양 2인 5일', (await lineOf(R(md1.id)).locator('.grid-md').getAttribute('title')).includes('2인 5일'));
  await press('Tab');
  t.check('… then to 근거', await focusIs(R(md1.id), 'basis'));
  await press('Tab');
  t.check('… then to 비고', await focusIs(R(md1.id), 'remark'));
  await press('Enter');
  t.check('Enter on the last row of a group adds a row', await rowsAre(0, 2));
  const md2 = (await rowsOf(0))[1];
  t.equal('… of the same kind', md2.kind, 'md');
  t.check('… and focuses its 품명', await focusIs(R(md2.id), 'name'));
  await press('Enter');
  await settle();
  t.equal('Enter on a row nobody has typed into adds no other', (await rowsOf(0)).length, 2);
  await type('제어 설계');
  await press('Tab');
  await type('1');
  await press('Tab');
  await type('6');
  await press('Tab');
  t.check('1인 6일 gives the quantity 6', await textIs(`tr[data-line="${R(md2.id)}"] .grid-c-qty`, '6'));
  t.check('… and the amount 1,800', await textIs(amountSel(R(md2.id)), '1,800'));

  // ---- 3. group 2: 제작 with three item rows (Enter after the price starts the next row) --------------------
  await button(page, '+ 그룹').click();
  t.check('+ 그룹 adds a second group', await quoteIs((qq) => qq.groups.length === 2));
  t.check('… and focuses its name', await focusIs('g-*', 'name'));
  await type('제작');
  await press('Tab');
  await type('컨베이어 L=18m');
  await button(page, '+ 품목').click(); // leaving the 規格 field commits it
  t.check('+ 품목 adds a row to the group being worked on', await rowsAre(1, 1));
  const items = [
    ['분리·이동', 'L=18m', '1', '식', '6400'],
    ['구동부 재조립', '3.7kW 모터', '3', 'SET', '1150'],
    ['지지 프레임 보강', 'SS400 □100', '4', 'EA', '780'],
  ];
  for (let i = 0; i < items.length; i += 1) {
    const row = (await rowsOf(1))[i];
    t.check(`item ${i + 1}: its 품명 has the focus`, await focusIs(R(row.id), 'name'));
    const [name, spec, qty, unit, price] = items[i];
    await type(name);
    await press('Tab');
    await type(spec);
    await press('Tab');
    await type(qty);
    await press('Tab');
    await type(unit);
    await press('Tab');
    await type(price);
    await press(i < items.length - 1 ? 'Enter' : 'Tab');
    if (i < items.length - 1) t.check(`Enter after the price of item ${i + 1} starts the next row`, await rowsAre(1, i + 2));
  }
  q = await quote();
  t.equal('the second group keeps its 規格', q.groups[1].spec, '컨베이어 L=18m');
  const amounts = [];
  for (const row of q.groups[1].rows) amounts.push(((await page.locator(amountSel(R(row.id))).textContent()) || '').trim());
  t.equal('the item rows show their amounts', amounts.join(' / '), '6,400 / 3,450 / 3,120');
  t.check('group 1 shows its subtotal', await textIs(amountSel(G(q.groups[0].id)), '4,800'));
  t.check('group 2 shows its subtotal', await textIs(amountSel(G(q.groups[1].id)), '12,970'));

  // ---- 4. the right panel ---------------------------------------------------------------------------------------
  t.check('직접비 합계 17,770,000', await sumIs('직접비 합계', '17,770,000'));
  t.check('관리비 3% 533,100', await sumIs('관리비 3%', '533,100'));
  t.check('기업이윤 7% 1,243,900', await sumIs('기업이윤 7%', '1,243,900'));
  t.check('소계 19,547,000', await sumIs('소계', '19,547,000'));
  t.equal('合計金額 20,000,000', await totalText(), '20,000,000');
  await snap('grid-main');
  await page.setViewportSize({ width: 1100, height: 800 });
  await settle();
  const over = await sideways(page);
  t.check('1100 px: the page does not scroll sideways', over <= 0, `${over}px too wide`);
  const box = await page.evaluate(() => {
    const scroller = document.querySelector('.grid-scroll');
    return { scrolls: scroller.scrollWidth > scroller.clientWidth, width: Math.round(scroller.getBoundingClientRect().width) };
  });
  t.check('1100 px: the grid scrolls sideways inside its own box', box.scrolls, JSON.stringify(box));
  await snap('grid-main-1100');
  await page.setViewportSize({ width: 1440, height: 900 });
  await settle();

  // ---- 5. Ctrl+S, the saved file, reload ----------------------------------------------------------------------
  await page.locator('.ed-title__name').click();
  await clearToasts();
  await press('Control+s');
  t.check('Ctrl+S saves', await seen(toast(page, '저장했습니다.')));
  const state = (await appState()).open;
  t.equal('the file is named after customer and project', state.fileName, workFileName(state.quote));
  const saved = JSON.parse((await t.readFile([DIR, state.fileName])).toString('utf8'));
  const shape = (qq) => qq.groups.map((g) => ({
    name: g.name,
    spec: g.spec,
    lump: g.lump,
    rows: g.rows.map((r) => (r.kind === 'md'
      ? [r.kind, r.name, r.people, r.daysMilli, r.price, r.mdRateName, r.basis, r.remark]
      : [r.kind, r.name, r.spec, r.qtyMilli, r.unit, r.price, r.basis, r.remark])),
  }));
  t.check('the saved groups and rows are those of Q1', isDeepStrictEqual(shape(saved), shape(sampleQuote())),
    JSON.stringify(shape(saved)));
  t.check('the saved pricing is that of Q1', isDeepStrictEqual(saved.pricing, sampleQuote().pricing), JSON.stringify(saved.pricing));
  t.equal('the saved file totals 20,000,000', computeTotals(saved).totalWon, 20000000);

  await page.reload();
  t.check('after the reload the quote is listed', await seen(entry('내역 표 시험 공사')));
  await entry('내역 표 시험 공사').locator('.list-item').click();
  t.check('the quote opens again', await seen(page.locator('.ed-title__name').filter({ hasText: '내역 표 시험 공사' })));
  t.equal('… with the same total', await totalText(), '20,000,000');
  t.check('… and the same direct costs', await sumIs('직접비 합계', '17,770,000'));
  await tab('내역').click();
  q = await quote();
  const [m1, m2] = q.groups[0].rows.map((r) => R(r.id));
  const [i1, i2, i3] = q.groups[1].rows.map((r) => R(r.id));
  const G1 = G(q.groups[0].id);
  const G2 = G(q.groups[1].id);
  const names = { [G1]: 'G1', [G2]: 'G2', [m1]: 'm1', [m2]: 'm2', [i1]: 'i1', [i2]: 'i2', [i3]: 'i3' };
  t.check('the grid shows the saved rows', await valueIs(sel(i3, 'name'), '지지 프레임 보강'));

  // ---- 6. Tab, Enter and the arrow keys -------------------------------------------------------------------------
  await cell(i1, 'name').click();
  t.equal('Tab walks an item row and on to the next row',
    await walk(Array(7).fill('Tab'), names), 'i1:spec i1:qty i1:unit i1:price i1:basis i1:remark i2:name');
  t.equal('Shift+Tab goes back', await walk(['Shift+Tab'], names), 'i1:remark');
  await cell(m1, 'name').click();
  t.equal('Tab walks an M/D row through 인원 and 일수',
    await walk(Array(6).fill('Tab'), names), 'm1:people m1:days m1:price m1:basis m1:remark m2:name');
  await cell(m2, 'remark').click();
  t.equal('Tab from the last row of a group goes to the next group line', await walk(['Tab', 'Tab'], names), 'G2:name G2:spec');
  await cell(i1, 'name').click();
  t.equal('Enter moves down in the same column, Shift+Enter up', await walk(['Enter', 'Enter', 'Shift+Enter'], names),
    'i2:name i3:name i2:name');
  await cell(i1, 'qty').click();
  t.equal('… also from 수량', await walk(['Enter'], names), 'i2:qty');
  await cell(i1, 'price').click();
  t.equal('ArrowDown and ArrowUp move between lines', await walk(['ArrowDown', 'ArrowDown', 'ArrowUp'], names),
    'i2:price i3:price i2:price');
  await cell(m1, 'people').click();
  t.equal('… 인원 lines up with 인원 and with the group 規格', await walk(['ArrowDown', 'ArrowDown'], names), 'm2:people G2:spec');

  // ---- 7. paste -------------------------------------------------------------------------------------------------
  await cell(i3, 'name').click();
  await clearToasts();
  await paste('시운전 지원\t2인 4일\t8\t300\t2,400\t\n안전 펜스\t1.2m\t5\t120\t600\t비고 시험');
  t.check('pasting a block from a detail sheet says how many rows came in', await seen(toast(page, '2행을 붙여 넣었습니다.')));
  t.check('… two rows after the focused one', await rowsAre(1, 5));
  let rows = await rowsOf(1);
  t.equal('… an M/D row and an item row', rows.map((r) => r.kind).join(','), 'item,item,item,md,item');
  t.equal('the labour line became an M/D row', `${rows[3].name} ${rows[3].people} ${rows[3].daysMilli} ${rows[3].price} ${rows[3].mdRateName}`,
    '시운전 지원 2 4000 300000 기본');
  t.equal('the other line became an item row', `${rows[4].name} ${rows[4].spec} ${rows[4].qtyMilli} ${rows[4].price} ${rows[4].remark}`,
    '안전 펜스 1.2m 5000 120000 비고 시험');
  t.check('the pasted M/D row shows 2,400', await textIs(amountSel(R(rows[3].id)), '2,400'));
  t.check('the focus goes to the first pasted row', await focusIs(R(rows[3].id), 'name'));
  await act('undo');
  t.check('one undo takes the pasted rows out again', await rowsAre(1, 3));

  await cell(i2, 'qty').click();
  await paste('7\tEA');
  t.check('a pasted line of cells writes over the focused row from the focused cell', await quoteIs(
    (qq, a) => qq.groups[1].rows[1].qtyMilli === 7000 && qq.groups[1].rows[1].unit === 'EA' && qq.groups[1].rows.length === a, 3));
  await act('undo');
  t.check('… and undo takes it back', await quoteIs((qq) => qq.groups[1].rows[1].qtyMilli === 3000 && qq.groups[1].rows[1].unit === 'SET'));

  await cell(i1, 'qty').click();
  const before = JSON.stringify(await quote());
  await clearToasts();
  await paste('abc');
  t.check('pasting abc into 수량 warns', await seen(toast(page, '수량: 숫자가 아닙니다')));
  t.equal('… leaves the field as it was', await cell(i1, 'qty').inputValue(), '1');
  t.check('… and changes nothing', JSON.stringify(await quote()) === before);
  await cell(i1, 'name').click();
  await cell(i1, 'qty').click(); // the focus comes in: the number is selected
  await paste('12\r\n');
  t.equal('one cell copied from Excel goes in as typed text', await cell(i1, 'qty').inputValue(), '12');
  await press('Escape');
  t.equal('… and Escape takes it back out', await cell(i1, 'qty').inputValue(), '1');
  t.check('… without changing the quote', JSON.stringify(await quote()) === before);

  // ---- 8. IME composition ------------------------------------------------------------------------------------------
  await cell(i1, 'name').click();
  await page.evaluate(() => {
    const el = document.activeElement;
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
  });
  await settle();
  const during = await focused();
  t.check('IME composition does not move focus', Boolean(during) && during.line === i1 && during.col === 'name', JSON.stringify(during));
  t.equal('… and leaves the text as it was', during && during.value, '분리·이동');
  await page.evaluate(() => document.activeElement.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })));
  await press('Enter');
  t.check('after the composition Enter moves down', await focusIs(i2, 'name'));

  // ---- 9. decimals, check marks, refused entries ------------------------------------------------------------------
  await cell(i3, 'name').click();
  await button(page, '+ 품목').click();
  t.check('+ 품목 adds a row below the focused row', await rowsAre(1, 4));
  const i4 = R((await rowsOf(1))[3].id);
  names[i4] = 'i4';
  t.check('… and focuses its 품명', await focusIs(i4, 'name'));
  t.check('an empty row is marked as an error', await seen(lineOf(i4).locator('.grid-mark.ui-mark--error')));
  const markTitle = (await lineOf(i4).locator('.grid-mark').getAttribute('title')) || '';
  t.check('… whose tooltip names the problems', markTitle.includes('수량') && markTitle.includes('단가'), markTitle);
  await type('시험 품목 A');
  await press('Tab');
  await press('Tab');
  await type('2.5');
  await press('Tab');
  await type('EA');
  await press('Tab');
  await type('400.5');
  await press('Tab');
  t.check('2.5 × 400.5 gives 1,001', await textIs(amountSel(i4), '1,001'));
  let r4 = (await rowsOf(1))[3];
  t.equal('the quantity and the price are kept exactly', `${r4.qtyMilli} ${r4.price}`, '2500 400500');
  t.check('a price that is no whole 천원 is marked as a warning', await seen(lineOf(i4).locator('.grid-mark.ui-mark--warn')));
  t.check('… with the check title as its tooltip',
    ((await lineOf(i4).locator('.grid-mark').getAttribute('title')) || '').includes('천원 단위로 떨어지지 않습니다'));

  await cell(i4, 'price').fill('12a');
  await press('Enter');
  t.check('an invalid price shows the reason', await seen(gridError.filter({ hasText: '2-4 단가: 숫자가 아닙니다' })));
  t.check('… keeps the old value', await valueIs(sel(i4, 'price'), '400.5'));
  t.equal('… marks the field', await cell(i4, 'price').getAttribute('aria-invalid'), 'true');
  t.equal('… keeps the price', (await rowsOf(1))[3].price, 400500);
  const still = await focused();
  t.check('… keeps the focus in the cell', Boolean(still) && still.line === i4 && still.col === 'price', JSON.stringify(still));
  t.equal('… and the Enter adds no row', (await rowsOf(1)).length, 4);
  await cell(i4, 'price').fill('400.5555');
  await press('Enter');
  t.check('four decimals in 천원 are refused with their own reason',
    await seen(gridError.filter({ hasText: '천원 단위에서는 소수 셋째 자리(원 단위)까지 넣을 수 있습니다' })));
  await cell(i4, 'remark').click();
  t.check('leaving the cell takes the reason away', await gone(gridError));
  t.check('… and the mark', (await cell(i4, 'price').getAttribute('aria-invalid')) === null);
  await cell(i4, 'qty').fill('1.2345');
  await press('Tab');
  t.check('a quantity with four decimals is refused', await seen(gridError.filter({ hasText: '수량은 소수 셋째 자리까지 넣을 수 있습니다' })));
  t.check('… the reason stays while the next cell is typed in', await focusIs(i4, 'unit') && await gridError.isVisible());
  t.check('… and the quantity is kept', await valueIs(sel(i4, 'qty'), '2.5'));
  await cell(i4, 'qty').fill('3');
  await press('Tab');
  t.check('a valid entry takes the reason away', await gone(gridError));
  t.check('3 × 400.5 gives 1,202', await textIs(amountSel(i4), '1,202'));

  // ---- 10. remove and restore, move, the row menu -----------------------------------------------------------------
  await cell(i4, 'name').click();
  await clearToasts();
  await press('Control+Delete');
  t.check('Ctrl+Delete removes the row', await rowsAre(1, 3));
  t.check('… the focus moves to the row above', await focusIs(i3, 'name'));
  const removed = toast(page, '행을 지웠습니다');
  t.check('… and says so', await seen(removed));
  await removed.getByRole('button', { name: '되돌리기' }).click();
  t.check('되돌리기 brings the row back', await rowsAre(1, 4));
  t.equal('… the same row', (await rowsOf(1))[3].name, '시험 품목 A');

  await cell(i2, 'name').click();
  await press('Alt+ArrowDown');
  t.check('Alt+ArrowDown moves the row down', await namesAre(1, ['분리·이동', '지지 프레임 보강', '구동부 재조립', '시험 품목 A']));
  t.check('… and the focus stays on it', await focusIs(i2, 'name'));
  await press('Alt+ArrowUp');
  t.check('Alt+ArrowUp moves it back', await namesAre(1, ['분리·이동', '구동부 재조립', '지지 프레임 보강', '시험 품목 A']));
  await press('Control+d');
  t.check('Ctrl+D duplicates the row below it', await namesAre(1, ['분리·이동', '구동부 재조립', '구동부 재조립', '지지 프레임 보강', '시험 품목 A']));
  const copy = R((await rowsOf(1))[2].id);
  t.check('… and focuses the copy', await focusIs(copy, 'name'));
  await press('Control+Delete');
  t.check('… which Ctrl+Delete removes again', await rowsAre(1, 4));

  const menuButton = page.getByRole('button', { name: '2-4 메뉴' });
  await menuButton.click();
  const menu = page.getByRole('menu', { name: '행 메뉴' });
  t.check('the row menu opens', await seen(menu));
  const menuItems = (await menu.getByRole('menuitem').allTextContents()).map((text) => text.replace(/\s+/g, ' ').trim());
  t.equal('… with its items and keys', menuItems.join(' | '),
    '복제Ctrl+D | M/D 품목으로 바꾸기 | 위로Alt+↑ | 아래로Alt+↓ | 지우기Ctrl+Delete');
  t.check('… 아래로 is off on the last row', await menu.getByRole('menuitem', { name: /^아래로/ }).isDisabled());
  await menu.getByRole('menuitem', { name: 'M/D 품목으로 바꾸기' }).click();
  t.check('the menu turns an item row into an M/D row', await quoteIs((qq) => qq.groups[1].rows[3].kind === 'md'));
  t.check('… and closes', await gone(menu));
  await menuButton.click();
  await menu.getByRole('menuitem', { name: '일반 품목으로 바꾸기' }).click();
  t.check('… and back', await quoteIs((qq) => qq.groups[1].rows[3].kind === 'item'));
  await menuButton.click();
  await press('Escape');
  t.check('Escape closes the menu', await gone(menu));
  await menuButton.click();
  await menu.getByRole('menuitem', { name: /^지우기/ }).click();
  t.check('지우기 in the menu removes the row', await rowsAre(1, 3));

  // ---- 11. groups: move, remove (with its question), restore --------------------------------------------------------
  await page.getByRole('button', { name: '2번 그룹 위로' }).click();
  t.check('the group buttons move a group', await groupsAre(['제작', '설계']));
  t.check('… and number the groups again', await textIs(`tr[data-line="${G2}"] .grid-c-no`, '1'));
  await page.getByRole('button', { name: '2번 그룹 위로' }).click();
  t.check('… and back', await groupsAre(['설계', '제작']));
  await cell(G2, 'name').click();
  await button(page, '+ 그룹').click();
  t.check('+ 그룹 adds a group after the focused one', await quoteIs((qq) => qq.groups.length === 3));
  await type('임시 그룹');
  await press('Tab');
  await button(page, '+ 품목').click();
  t.check('+ 품목 goes into the new group', await rowsAre(2, 1));
  await type('임시 품목');
  await press('Tab');
  await page.getByRole('button', { name: '3번 그룹 지우기' }).click();
  const ask = page.getByRole('dialog', { name: '그룹을 지울까요?' });
  t.check('removing a group with rows asks first', await seen(ask));
  t.check('… and says how many rows go with it', await seen(ask.getByText('행 1개')));
  await clearToasts();
  await button(ask, '지우기').click();
  t.check('지우기 removes the group', await groupsAre(['설계', '제작']));
  const groupGone = toast(page, '그룹을 지웠습니다');
  t.check('… and says so', await seen(groupGone));
  await groupGone.getByRole('button', { name: '되돌리기' }).click();
  t.check('되돌리기 brings the group back', await groupsAre(['설계', '제작', '임시 그룹']));
  await page.getByRole('button', { name: '3번 그룹 지우기' }).click();
  await button(ask, '취소').click();
  t.check('취소 keeps the group', await gone(ask) && (await quote()).groups.length === 3);
  await act('edit', { type: 'removeRows', rowIds: [(await rowsOf(2))[0].id] });
  await page.getByRole('button', { name: '3번 그룹 지우기' }).click();
  t.check('an empty group goes without a question', await groupsAre(['설계', '제작']));
  t.equal('… and no dialog was shown', (await appState()).dialog, null);

  // ---- 12. 일식 --------------------------------------------------------------------------------------------------------
  const lump = page.getByRole('button', { name: '1번 그룹 일식' });
  await clearToasts();
  await lump.click();
  t.check('일식 says what it did', await seen(toast(page, '일식으로 바꿨습니다. 행 2개를 금액 한 줄로 합쳤습니다.')));
  t.equal('… the button shows it is on', await lump.getAttribute('aria-pressed'), 'true');
  t.check('… the group shows one amount with its subtotal', await valueIs(sel(G1, 'amount'), '4,800'));
  t.equal('… and no rows', await lineOf(m1).count(), 0);
  t.equal('… the total stays', await totalText(), '20,000,000');
  t.check('… and the amount has the focus', await focusIs(G1, 'amount'));
  await cell(G1, 'amount').fill('4,700');
  await press('Enter');
  t.check('the 일식 amount can be changed', await sumIs('직접비 합계', '17,670,000'));
  await lump.click();
  t.equal('일식 off: the button is off', await lump.getAttribute('aria-pressed'), 'false');
  t.check('… one item row stays with the amount', await quoteIs((qq) => qq.groups[0].rows.length === 1
    && qq.groups[0].rows[0].kind === 'item' && qq.groups[0].rows[0].name === '설계' && qq.groups[0].rows[0].price === 4700000));
  const lumpRow = R((await rowsOf(0))[0].id);
  t.check('… and shows it', await textIs(amountSel(lumpRow), '4,700'));
  await act('undo');
  await act('undo');
  await act('undo');
  t.check('undo brings the M/D rows back', await quoteIs((qq) => qq.groups[0].rows.map((r) => r.kind).join() === 'md,md'));
  t.equal('… and the total', await totalText(), '20,000,000');

  // ---- 13. 천원 / 원 -----------------------------------------------------------------------------------------------------
  await button(page, '원').click();
  t.check('the unit toggle to 원 shows 300,000', await valueIs(sel(m1, 'price'), '300,000'));
  t.check('… the amounts in won', await textIs(amountSel(m1), '3,000,000'));
  t.check('… the header says 원', await seen(page.locator('.grid-table th').filter({ hasText: '단가 (원)' })));
  t.equal('… and the quote keeps it', (await quote()).pricing.detailUnit, 1);
  await cell(i1, 'price').fill('6,400,000.5');
  await press('Enter');
  t.check('in 원 no decimals are taken', await seen(gridError.filter({ hasText: '원 단위에서는 소수를 넣을 수 없습니다' })));
  await cell(i1, 'remark').click();
  await button(page, '천원').click();
  t.check('back to 천원: 300', await valueIs(sel(m1, 'price'), '300'));

  // ---- 14. focus requests, picker and register, copy ---------------------------------------------------------------
  await tab('기본정보').click();
  q = await quote();
  await act('focusCell', { tab: 'items', rowId: q.groups[1].rows[1].id, field: 'price' });
  t.check('a focus request opens 내역 and focuses the cell', await focusIs(i2, 'price'));
  t.equal('… and is used up', (await appState()).focus, null);
  await act('focusCell', { tab: 'items', rowId: q.groups[0].rows[0].id, field: 'qty' });
  t.check('a request for the quantity of an M/D row goes to 인원', await focusIs(m1, 'people'));
  await act('focusCell', { tab: 'items', groupId: q.groups[1].id, field: 'spec' });
  t.check('a request for a group goes to its line', await focusIs(G2, 'spec'));

  await cell(i1, 'name').click();
  await button(page, '품목 불러오기').click();
  let dialog = (await appState()).dialog;
  t.check('품목 불러오기 opens the picker below the focused row',
    Boolean(dialog) && dialog.name === 'picker' && dialog.props.groupId === q.groups[1].id && dialog.props.afterRowId === q.groups[1].rows[0].id,
    JSON.stringify(dialog));
  await act('closeDialog');
  const register = page.getByRole('button', { name: /^단가표에 등록/ });
  t.check('단가표에 등록 waits for ticked rows', await register.isDisabled());
  await page.getByRole('checkbox', { name: '2-1 선택' }).check();
  t.check('… a tick turns it on', await register.isEnabled());
  t.check('… and it counts the ticks', ((await register.textContent()) || '').includes('(1)'));
  await register.click();
  dialog = (await appState()).dialog;
  t.check('… it opens the registration for the ticked rows', Boolean(dialog) && dialog.name === 'register'
    && isDeepStrictEqual(dialog.props.rowIds, [q.groups[1].rows[0].id]), JSON.stringify(dialog));
  await act('closeDialog');
  await clearToasts();
  await button(page, '엑셀로 복사').click();
  t.check('엑셀로 복사 copies the table', await seen(toast(page, '내역을 복사했습니다. 엑셀에 붙여 넣으세요.')));
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  t.check('… as tab-separated rows', clip.startsWith('NO\t') && clip.includes('지지 프레임 보강'), clip.slice(0, 40));
  t.check('the undone tests leave the rows of Q1',
    isDeepStrictEqual(shape(await quote()), shape(sampleQuote())), JSON.stringify(shape(await quote())));
  await page.locator('.ed-title__name').click();
  await press('Control+s');
  t.check('… which are saved again', await until(async () => !(await appState()).open.dirty));

  // ---- 15. 300 rows ----------------------------------------------------------------------------------------------------
  const big = sampleQuote();
  big.id = 'q300';
  big.header.customer = '대량시험(주)';
  big.header.project = '삼백 행 시험';
  big.meta.savedAt = '2026-12-03T02:00:00.000Z';
  big.meta.savedBy = '작성자';
  big.pricing.adjust = { mode: 'none', unit: 1000000, manualTotal: null, label: '조정' };
  big.groups = Array.from({ length: 10 }, (_, g) => ({
    id: `bg${g}`,
    name: `시험 그룹 ${g + 1}`,
    spec: '',
    remark: '',
    lump: false,
    rows: Array.from({ length: 30 }, (__, r) => newItemRow({
      id: `b${g}x${r}`, name: `시험 품목 ${g + 1}-${r + 1}`, spec: '가상 규격', qtyMilli: 1000 * (1 + (r % 4)),
      unit: 'EA', price: 10000 * (1 + r),
    })),
  }));
  await writeQuote(workFileName(big), big);
  await page.getByRole('button', { name: '목록 새로 고침' }).click();
  await entry('삼백 행 시험').locator('.list-item').click();
  t.check('the 300-row quote opens', await seen(page.locator('.ed-title__name').filter({ hasText: '삼백 행 시험' })));
  await tab('내역').click();
  t.check('… and shows its 300 rows', await page.waitForFunction(() => document.querySelectorAll('tr.grid-row').length === 300,
    null, { timeout: T }).then(() => true, () => false));
  const times = [];
  for (let k = 0; k < 5; k += 1) {
    const line = R(`b9x${29 - k}`);
    await cell(line, 'price').click();
    const ms = await page.evaluate(async ({ s, value }) => {
      const input = document.querySelector(s);
      const totalEl = document.querySelector('.ed-total__value');
      const was = totalEl.textContent;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return new Promise((resolve) => {
        let t0 = 0;
        const timer = setTimeout(() => {
          observer.disconnect();
          resolve(-1);
        }, 3000);
        const observer = new MutationObserver(() => {
          if (totalEl.textContent === was) return;
          observer.disconnect();
          clearTimeout(timer);
          resolve(performance.now() - t0);
        });
        observer.observe(totalEl, { childList: true, characterData: true, subtree: true });
        t0 = performance.now();
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      });
    }, { s: sel(line, 'price'), value: String(777 + k) });
    times.push(ms);
  }
  const sorted = [...times].sort((a, b) => a - b);
  const median = sorted[2];
  t.check('300 rows: a committed price changes the total within 200 ms (median of 5)', median >= 0 && median < 200,
    times.map((ms) => ms.toFixed(1)).join(', '));
  process.stdout.write(`     300-row commit → total: ${times.map((ms) => `${ms.toFixed(1)} ms`).join(', ')}\n`);
  await snap('grid-300');

  // Nothing above the grid gives way when the grid fills the pane: the tab strip keeps its height when a reason shows
  // or the window gets smaller; the pane scrolls only when even the smallest grid does not fit.
  const layout = () => page.evaluate(() => {
    const main = document.querySelector('.ed-main');
    const tabs = main.querySelector('.ui-tabs').getBoundingClientRect().height;
    return { tabs: Math.round(tabs), over: main.scrollHeight - main.clientHeight };
  });
  let lay = await layout();
  const tabsHeight = lay.tabs;
  t.check('300 rows: the grid fills the pane, the pane itself does not scroll', tabsHeight >= 30 && lay.over <= 0,
    JSON.stringify(lay));
  await cell(R('b0x2'), 'price').fill('12a');
  await press('Enter');
  await seen(gridError);
  lay = await layout();
  t.check('… a reason above the grid makes the grid shorter, the tabs keep their height',
    lay.tabs === tabsHeight && lay.over <= 0, JSON.stringify(lay));
  await cell(R('b0x2'), 'price').fill('30');
  await press('Enter');
  await gone(gridError);
  await page.setViewportSize({ width: 1100, height: 800 });
  await settle();
  lay = await layout();
  t.check('… 1100 × 800: the grid fits the smaller pane, the tabs keep their height',
    lay.tabs === tabsHeight && lay.over <= 0, JSON.stringify(lay));
  await snap('grid-300-1100');
  await page.setViewportSize({ width: 1440, height: 420 });
  await settle();
  lay = await layout();
  t.check('… a very low window: the pane scrolls, the tabs keep their height', lay.tabs === tabsHeight && lay.over > 0,
    JSON.stringify(lay));
  await tab('기본정보').click();
  await settle();
  lay = await layout();
  t.check('… on 기본정보 too', lay.tabs === tabsHeight && lay.over > 0, JSON.stringify(lay));
  await page.setViewportSize({ width: 1440, height: 900 });
  await tab('내역').click();
  await settle();

  // ---- 16. a final quote -----------------------------------------------------------------------------------------------
  const finalQuote = sampleQuote();
  finalQuote.id = 'qf';
  finalQuote.header.customer = '예시물산(주)';
  finalQuote.header.project = '확정된 예시 공사';
  finalQuote.meta.status = 'final';
  finalQuote.meta.savedAt = '2026-12-01T01:00:00.000Z';
  finalQuote.meta.savedBy = '확정자';
  await writeQuote(workFileName(finalQuote), finalQuote);
  await page.getByRole('button', { name: '목록 새로 고침' }).click();
  await entry('확정된 예시 공사').locator('.list-item').click();
  const unsaved = page.getByRole('dialog', { name: '저장하지 않은 변경이 있습니다' });
  t.check('leaving the changed 300-row quote asks first', await seen(unsaved));
  await button(unsaved, '버리기').click();
  t.check('the final quote opens', await seen(page.getByText('확정된 견적입니다. 고치려면 개정을 시작하세요.')));
  await tab('내역').click();
  t.check('a final quote shows its rows', await seen(page.locator('tr.grid-row')));
  const cells = await page.evaluate(() => {
    const all = [...document.querySelectorAll('.grid-table [data-col]')];
    return { all: all.length, enabled: all.filter((el) => !el.disabled).length };
  });
  t.check('… with every cell disabled', cells.all > 0 && cells.enabled === 0, JSON.stringify(cells));
  t.equal('… no + 품목', await button(page, '+ 품목').count(), 0);
  t.equal('… no + 그룹', await button(page, '+ 그룹').count(), 0);
  t.equal('… no 품목 불러오기', await button(page, '품목 불러오기').count(), 0);
  t.equal('… no row menus', await page.locator('.grid-menu-btn').count(), 0);
  t.check('… the unit as text', await seen(page.locator('.grid-unit__label').filter({ hasText: '단위: 천원' })));
  t.check('… and 엑셀로 복사 still there', await seen(button(page, '엑셀로 복사')));

  // ---- 17. files mode -----------------------------------------------------------------------------------------------------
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
  const [chooser] = await Promise.all([fp.waitForEvent('filechooser'), button(fp, '파일 열기').click()]);
  await chooser.setFiles({ name: workFileName(sampleQuote()), mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sampleQuote())) });
  t.check('files mode: the quote opens', await seen(fp.locator('.ed-title__name').filter({ hasText: '조립라인 컨베이어 이설 공사' })));
  await tab('내역', fp).click();
  t.check('files mode: the grid can be typed in', await seen(button(fp, '+ 품목')));
  t.equal('files mode: no 품목 불러오기', await button(fp, '품목 불러오기').count(), 0);
  t.equal('files mode: no 단가표에 등록', await fp.getByRole('button', { name: /^단가표에 등록/ }).count(), 0);
  let fpCsp = [];
  try {
    fpCsp = await fp.evaluate(() => window.__SS_CSP__ || []);
  } catch {
    fpCsp = [];
  }
  for (const v of fpCsp) t.problems.push(`CSP violation (files mode): ${v}`);
  await filesContext.close();

  await t.finish();
})().catch((err) => {
  process.stdout.write(`FAIL ${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
});
