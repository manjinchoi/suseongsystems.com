// The phone screen (files mode on a narrow window): open a work file through the file chooser, read the summary
// card, open a group and change a quantity, undo, a refused number with its reason, a note row and a 特記事項 line,
// the header fields, the preview of the customer documents, 파일로 저장 (a download that normaliseQuote accepts),
// final and imported quotes that cannot be changed, and no sideways scrolling at 360 × 640 in any state.
// Every company, customer and price here is invented.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch, ROOT } = require('./lib.cjs');

const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const USER = '현장담당';
const T = 6000;
const EMPTY_LINE = 'PC에서 저장한 견적 작업 파일(.json)을 열어 확인하고 고칠 수 있습니다.';
const PC_ONLY = '견적 목록, 작업 폴더 연결, 엑셀 붙여넣기는 PC 전용입니다.';
const FINAL_LINE = '확정된 견적입니다. PC에서 개정을 시작해야 고칠 수 있습니다.';
const IMPORTED_LINE = '가져온 견적입니다. PC에서 복사해 새 견적으로 만드세요.';
const QTY_DECIMALS = '수량은 소수 셋째 자리까지 넣을 수 있습니다';
const NAN = '숫자가 아닙니다';
const PEOPLE = '인원은 0 이상의 정수로 넣으세요';
const DOWNLOADED = '파일을 내려받았습니다. 내려받은 폴더를 확인하세요.';
const NOTE_ROW = '※ 설치 일정은 귀사 생산 계획에 맞춰 협의';
const NOTE_ROW_NEW = '※ 설치 일정은 귀사 생산 계획에 맞춰 협의 (주말 작업 가능)';
const VAT_LINE = '▷ 부가가치세 별도';
const VAT_LINE_NEW = '▷ 부가가치세 별도, 현장 설치 후 시운전 1회 포함';
const LONG_PROJECT = '제2공장조립라인컨베이어이설및구동부재조립지지프레임보강공사(야간·주말작업포함)';
const LONG_SPEC = 'SS400□100×100×6t-L=2,400(용접후방청도장2회)';

(async () => {
  const { sampleQuote } = await mod('tools/quote/tests/helpers.js');
  const { workFileName } = await mod('quote/js/core/names.js');
  const { computeTotals } = await mod('quote/js/core/calc.js');
  const { finalize } = await mod('quote/js/core/revision.js');
  const { newNoteRow, normaliseQuote } = await mod('quote/js/core/model.js');

  /** Q1 with a note row at the end of group 2 (the total stays 20,000,000). */
  const q1 = () => {
    const q = sampleQuote();
    q.groups[1].rows.push(newNoteRow(NOTE_ROW));
    q.groups[1].rows[3].id = 'n1';
    return q;
  };
  const finalQ1 = finalize(sampleQuote(), computeTotals(sampleQuote()), {
    by: '확정자', at: '2026-12-03T02:00:00.000Z', reason: '',
  });
  const importedQ1 = (() => {
    const q = sampleQuote();
    q.id = 'q-imported';
    q.meta.status = 'imported';
    q.importInfo = { sourceName: '견적서_테스트.xlsx', importedAt: '2026-12-03T03:00:00.000Z', comparisons: [] };
    return q;
  })();
  const costed = (() => {
    const q = sampleQuote();
    q.id = 'q-costed';
    q.groups[1].rows[1].cost = { unitCost: 1000000, parts: null };
    return q;
  })();
  // Long words, a lump group and an empty group: the layout must still fit 360 px.
  const crowded = (() => {
    const q = sampleQuote();
    q.id = 'q-crowded';
    q.header.project = LONG_PROJECT;
    q.header.customer = '테스트산업주식회사제2공장설비기술팀';
    q.groups[1].rows[2].spec = LONG_SPEC;
    q.groups[1].rows[2].name = '지지프레임보강(기존앵커볼트제거후재시공)';
    q.groups.push({
      id: 'g3', name: '시운전·안전교육', spec: '', remark: '', lump: true,
      rows: [{ ...sampleQuote().groups[1].rows[0], id: 'r9', name: '시운전·안전교육', spec: '', qtyMilli: 1000, unit: '식', price: 1234567 }],
    });
    q.groups.push({ id: 'g4', name: '', spec: '', remark: '', lump: false, rows: [] });
    return q;
  })();
  for (const [name, q] of [['q1', q1()], ['final', finalQ1], ['imported', importedQ1], ['costed', costed], ['crowded', crowded]]) {
    const result = normaliseQuote(q);
    if (!result.ok) throw new Error(`fixture ${name} is not a quote file: ${result.error}`);
  }

  const t = await launch({ folderHook: false, device: 'Pixel 7' });
  // A phone browser has no folder access and no save dialog.
  await t.context.addInitScript(() => {
    delete window.showDirectoryPicker;
    delete window.showSaveFilePicker;
    delete window.showOpenFilePicker;
  });
  const { page } = t;
  const url = `${t.base}/quote/`;

  // ---- helpers ------------------------------------------------------------------------------------------
  const seen = (locator, timeout = T) => locator.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
  const gone = (locator, timeout = T) => locator.first().waitFor({ state: 'hidden', timeout }).then(() => true, () => false);
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  const toast = (p, text) => p.locator('.ui-toast').filter({ hasText: text });
  const settle = (p) => p.evaluate(() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 50)); }));
  const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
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
  const total = (p) => p.locator('.ph-card__total .ui-num');
  const totalIs = (p, text) => until(async () => (await total(p).textContent()) === text);
  const group = (p, name) => p.locator('.ph-group').filter({ has: p.getByRole('button', { name: new RegExp(name) }) });
  const groupHead = (p, name) => group(p, name).getByRole('button', { name: new RegExp(name) });
  const row = (p, name) => p.getByRole('group', { name, exact: true });
  const field = (scope, label) => scope.getByLabel(label, { exact: true });
  const valueOf = (locator) => locator.inputValue();
  const openFile = async (p, quote) => {
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), button(p, '파일 열기').click()]);
    await chooser.setFiles({ name: workFileName(quote), mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(quote)) });
  };
  const commit = async (locator, text) => {
    await locator.fill(text);
    await locator.press('Enter');
    await settle(locator.page());
  };
  /** Controls in the phone screen lower than 44 px (visible, enabled ones). */
  const smallTargets = (p) => p.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('.ph-app button, .ph-app input, .ph-app textarea')) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.height < 43.5) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || el.value || '').trim()}" ${box.height.toFixed(1)}px`);
    }
    return out;
  });
  /** Text fields of the phone screen with text smaller than 16 px (phones zoom in on those). */
  const smallText = (p) => p.evaluate(() => [...document.querySelectorAll('.ph-app input, .ph-app textarea')]
    .filter((el) => el.getClientRects().length > 0 && parseFloat(getComputedStyle(el).fontSize) < 16)
    .map((el) => `${el.getAttribute('aria-label') || el.id || el.type} ${getComputedStyle(el).fontSize}`));

  // ---- 1. start screen → files mode → the phone screen -----------------------------------------------------
  await page.goto(url);
  t.check('start screen shows', await seen(page.getByRole('heading', { name: '견적 작성', level: 1 })));
  await page.getByRole('textbox', { name: '이름', exact: true }).fill(USER);
  await button(page, '파일로 열기').click();
  t.check('the phone screen shows its explanation', await seen(page.getByText(EMPTY_LINE)));
  t.check('the phone screen names what stays on the PC', await seen(page.getByText(PC_ONLY)));
  t.check('the top bar names the program', await seen(page.locator('.ph-top').getByRole('heading', { name: '견적 작성' })));
  t.check('the top bar offers 파일 열기', await seen(button(page, '파일 열기')));
  t.equal('no desktop work frame', await page.locator('.app-main').count(), 0);
  t.equal('nothing to preview or save yet', await button(page, '미리보기').count() + await button(page, '파일로 저장').count(), 0);
  t.check('start: no sideways scrolling', (await sideways(page)) <= 0);
  t.equal('start: every control is at least 44 px high', (await smallTargets(page)).join(', '), '');
  await settle(page);
  await t.screenshot('phone-start');

  // ---- 2. open Q1: the summary card ----------------------------------------------------------------------
  await openFile(page, q1());
  t.check('Q1 opens: the card shows the total', await seen(total(page).filter({ hasText: '20,000,000' })));
  const card = page.locator('.ph-card');
  t.check('card: the project', await seen(card.getByText('조립라인 컨베이어 이설 공사')));
  t.check('card: customer · revision · status', await seen(card.getByText('테스트산업(주) · R0 ·', { exact: false })));
  t.check('card: the status tag', await seen(card.locator('.ui-tag').filter({ hasText: '작성중' })));
  const facts = (await card.locator('.ph-card__facts').textContent()).replace(/\s+/g, ' ').trim();
  t.check('card: VAT 별도 and the open checks', /^VAT 별도 · 오류 \d+ · 경고 \d+$/.test(facts), facts);
  t.equal('card: no cost ratio without costs', facts.includes('원가율'), false);
  t.equal('card: nothing unsaved yet', await card.getByText('저장 안 한 변경 있음').count(), 0);
  t.check('groups: 설계 with its subtotal in 천원', await seen(groupHead(page, '설계').filter({ hasText: '4,800' })));
  t.check('groups: 제작 with its subtotal in 천원', await seen(groupHead(page, '제작').filter({ hasText: '12,970' })));
  t.equal('groups start closed', await groupHead(page, '제작').getAttribute('aria-expanded'), 'false');
  t.check('the unit of the detail amounts is named', await seen(page.getByText('단위: 천원', { exact: false })));
  t.check('card: no sideways scrolling', (await sideways(page)) <= 0);
  await settle(page);
  await t.screenshot('phone-card');

  // ---- 3. open 제작, change a quantity ---------------------------------------------------------------------
  await groupHead(page, '제작').click();
  t.equal('제작 opens', await groupHead(page, '제작').getAttribute('aria-expanded'), 'true');
  const r4 = row(page, '2-2 구동부 재조립');
  t.check('row 2-2 shows as a small form', await seen(r4));
  t.equal('2-2: 품명', await valueOf(field(r4, '품명')), '구동부 재조립');
  t.equal('2-2: 사양', await valueOf(field(r4, '사양')), '3.7kW 모터');
  t.equal('2-2: 수량', await valueOf(field(r4, '수량')), '3');
  t.equal('2-2: 단가 in 천원', await valueOf(field(r4, '단가 (천원)')), '1,150');
  t.equal('2-2: numeric keyboard for 수량', await field(r4, '수량').getAttribute('inputmode'), 'decimal');
  t.equal('2-2: numeric keyboard for 단가', await field(r4, '단가 (천원)').getAttribute('inputmode'), 'decimal');
  t.check('2-2: the unit next to the quantity', await seen(r4.getByText('SET', { exact: true })));
  t.check('2-2: the unit stays on one line', (await r4.getByText('SET', { exact: true }).boundingBox()).height < 24);
  t.check('2-2: the amount, read-only', await seen(r4.locator('.ph-row__amount').filter({ hasText: '3,450' })));
  t.check('the note row is one text field', await seen(field(group(page, '제작'), '설명')));
  t.equal('the note row holds its text', await valueOf(field(group(page, '제작'), '설명')), NOTE_ROW);
  t.equal('group open: every control is at least 44 px high', (await smallTargets(page)).join(', '), '');
  t.equal('group open: text fields use 16 px text', (await smallText(page)).join(', '), '');
  await r4.scrollIntoViewIfNeeded();
  await settle(page);
  await t.screenshot('phone-group');

  await commit(field(r4, '수량'), '4');
  t.check('quantity 3 → 4: the total becomes 21,000,000', await totalIs(page, '21,000,000'));
  t.check('… the row amount follows', await seen(r4.locator('.ph-row__amount').filter({ hasText: '4,600' })));
  t.check('… and the group subtotal', await seen(groupHead(page, '제작').filter({ hasText: '14,120' })));
  t.check('… the card says it is not saved', await seen(card.getByText('저장 안 한 변경 있음')));

  await button(page, '되돌리기').click();
  t.check('되돌리기 restores the total', await totalIs(page, '20,000,000'));
  t.check('… and the quantity', await until(async () => (await valueOf(field(r4, '수량'))) === '3'));
  t.equal('nothing left to undo', await button(page, '되돌리기').isDisabled(), true);
  await commit(field(r4, '수량'), '4');
  t.check('quantity 4 again', await totalIs(page, '21,000,000'));

  // ---- 4. refused numbers ----------------------------------------------------------------------------------
  await commit(field(r4, '수량'), '1.2345');
  t.check('four decimals: the reason shows under the field', await seen(r4.getByText(QTY_DECIMALS)));
  t.equal('… the field keeps the old value', await valueOf(field(r4, '수량')), '4');
  t.check('… the total does not change', await totalIs(page, '21,000,000'));
  t.equal('… the field is marked invalid', await field(r4, '수량').getAttribute('aria-invalid'), 'true');
  await commit(field(r4, '수량'), '네개');
  t.check('not a number: the reason shows', await seen(r4.getByText(NAN)));
  await field(r4, '수량').fill('4.5');
  t.check('typing again takes the reason away', await gone(r4.getByText(NAN)));
  await field(r4, '수량').fill('4');
  await field(r4, '수량').press('Enter');
  const r1 = row(page, '1-1 기구 설계');
  await groupHead(page, '설계').click();
  t.check('an M/D row shows 인원 and 일수', await seen(field(r1, '인원')));
  t.equal('M/D: 인원', await valueOf(field(r1, '인원')), '2');
  t.equal('M/D: 일수', await valueOf(field(r1, '일수')), '5');
  t.check('M/D: the quantity is worked out', await seen(r1.getByText('10 M/D')));
  await commit(field(r1, '인원'), '1.5');
  t.check('M/D: half a person is refused with the reason', await seen(r1.getByText(PEOPLE)));
  t.equal('M/D: 인원 keeps its value', await valueOf(field(r1, '인원')), '2');
  t.check('M/D: the total stays', await totalIs(page, '21,000,000'));

  // ---- 5. text: a note row, a header field, a 特記事項 line ----------------------------------------------
  await commit(field(group(page, '제작'), '설명'), NOTE_ROW_NEW);
  t.equal('the note row takes the new text', await valueOf(field(group(page, '제작'), '설명')), NOTE_ROW_NEW);
  await commit(field(r4, '비고'), '모터 재사용');
  t.equal('비고 of 2-2', await valueOf(field(r4, '비고')), '모터 재사용');
  const headerHead = page.getByRole('button', { name: /^기본정보/ });
  t.equal('기본정보 starts closed', await headerHead.getAttribute('aria-expanded'), 'false');
  await headerHead.click();
  const headerBox = page.locator('.ph-header');
  for (const label of ['수신', '참고', '공사명', '납기', '인도장소', '대금지불조건', '유효기간', '견적일']) {
    t.check(`기본정보: ${label}`, await seen(field(headerBox, label)));
  }
  t.equal('기본정보: the date is a date field', await field(headerBox, '견적일').getAttribute('type'), 'date');
  await commit(field(headerBox, '납기'), '발주 후 10주');
  t.equal('기본정보: 납기 changes', await valueOf(field(headerBox, '납기')), '발주 후 10주');
  const vatLine = field(headerBox, '特記事項 2');
  t.equal('特記事項: line 2', await valueOf(vatLine), VAT_LINE);
  await vatLine.fill(VAT_LINE_NEW);
  await vatLine.blur();
  await settle(page);
  t.equal('特記事項: line 2 changes on leaving the field', await valueOf(vatLine), VAT_LINE_NEW);
  t.check('特記事項: the placeholder is explained', await seen(headerBox.getByText('{M/D단가}는 M/D 단가로 바뀝니다.')));
  t.check('all open: no sideways scrolling', (await sideways(page)) <= 0);

  // ---- 6. preview ------------------------------------------------------------------------------------------
  await button(page, '미리보기').click();
  const preview = page.locator('.ph-preview');
  t.check('미리보기 shows the pages', await seen(preview.locator('.paper-page')));
  t.check('… one per page (cover and detail)', await until(async () => (await preview.locator('.paper-page').count()) >= 2));
  t.check('… with the changed total', await seen(preview.locator('.paper-page').getByText('21,000,000', { exact: false })));
  t.check('… the edit screen is out of the way', await gone(page.locator('.ph-card')));
  t.equal('… the focus is on its title', await page.evaluate(() => document.activeElement && document.activeElement.tagName), 'H1');
  t.check('preview: no sideways scrolling', (await sideways(page)) <= 0, `${await sideways(page)}px`);
  t.equal('preview: 폭 맞춤 is on', await button(page, '폭 맞춤').getAttribute('aria-pressed'), 'true');
  await settle(page);
  await t.screenshot('phone-preview');
  await button(page, '100%').click();
  t.equal('preview 100%: pressed', await button(page, '100%').getAttribute('aria-pressed'), 'true');
  t.check('preview 100%: the pages keep their size', await until(async () => {
    const box = await preview.locator('.paper-page').first().boundingBox();
    return box && box.width > 700;
  }));
  t.check('preview 100%: still no sideways page scrolling', (await sideways(page)) <= 0, `${await sideways(page)}px`);
  t.check('preview 100%: the view itself scrolls', await preview.locator('.ph-paper').evaluate((el) => el.scrollWidth > el.clientWidth));
  await button(page, '닫기').click();
  t.check('닫기 returns to the quote', await seen(page.locator('.ph-card')));
  t.equal('… the focus goes back to 미리보기', await page.evaluate(() => document.activeElement && document.activeElement.textContent), '미리보기');
  t.check('… with the change still there', await totalIs(page, '21,000,000'));
  t.equal('… and the group still open', await groupHead(page, '제작').getAttribute('aria-expanded'), 'true');
  await button(page, '미리보기').click();
  t.check('preview again', await seen(preview.locator('.paper-page')));
  await page.goBack();
  t.check('the back key of the phone closes the preview', await seen(page.locator('.ph-card')));
  t.equal('… and stays in the program', page.url(), url);

  // ---- 7. 파일로 저장 ---------------------------------------------------------------------------------------
  const saved = await t.download(() => button(page, '파일로 저장').click());
  t.equal('파일로 저장: the work file name', saved.name, workFileName(q1()));
  const back = normaliseQuote(JSON.parse(saved.bytes.toString('utf8')));
  t.check('파일로 저장: normaliseQuote accepts the file', back.ok, back.error);
  if (back.ok) {
    const g2 = back.quote.groups[1];
    t.equal('saved: the changed quantity', g2.rows[1].qtyMilli, 4000);
    t.equal('saved: 비고', g2.rows[1].remark, '모터 재사용');
    t.equal('saved: the note row', g2.rows[3].text, NOTE_ROW_NEW);
    t.equal('saved: 납기', back.quote.header.delivery, '발주 후 10주');
    t.equal('saved: 特記事項 line 2', back.quote.notes[1], VAT_LINE_NEW);
    t.equal('saved: still a draft', back.quote.meta.status, 'draft');
    t.equal('saved: saved by the phone user', back.quote.meta.savedBy, USER);
    t.equal('saved: the total', computeTotals(back.quote).totalWon, 21000000);
  }
  t.check('파일로 저장: the toast names the download', await seen(toast(page, DOWNLOADED)));
  t.check('파일로 저장: nothing unsaved any more', await gone(card.getByText('저장 안 한 변경 있음')));

  // ---- 8. a final and an imported quote cannot be changed --------------------------------------------------
  // The work of 7 was only downloaded, so this browser still keeps it, and a file of the same quote offers it.
  await openFile(page, finalQ1);
  const recover = page.getByRole('dialog', { name: /저장하지 않은 작업이 남아 있습니다/ });
  t.check('final: the work downloaded in 7 is offered again', await seen(recover));
  t.check('… in words that fit a phone', await seen(recover.getByText(/이 브라우저에 임시로 보관해 둔 작업입니다/)));
  t.check('… the dialog fits the phone', (await sideways(page)) <= 0, `${await sideways(page)}px`);
  await button(recover, '버리기').click();
  t.check('… 버리기 closes it', await gone(recover));
  t.check('final: the banner says why', await seen(page.getByText(FINAL_LINE)));
  t.check('final: the status tag', await seen(card.locator('.ui-tag').filter({ hasText: '확정' })));
  await groupHead(page, '제작').click();
  t.equal('final: 수량 cannot be changed', await field(row(page, '2-2 구동부 재조립'), '수량').isDisabled(), true);
  t.equal('final: 품명 cannot be changed', await field(row(page, '2-2 구동부 재조립'), '품명').isDisabled(), true);
  await page.getByRole('button', { name: /^기본정보/ }).click();
  t.equal('final: 수신 cannot be changed', await field(page.locator('.ph-header'), '수신').isDisabled(), true);
  t.equal('final: 特記事項 cannot be changed', await field(page.locator('.ph-header'), '特記事項 1').isDisabled(), true);
  t.equal('final: nothing to undo', await button(page, '되돌리기').isDisabled(), true);
  t.equal('final: the preview is still there', await button(page, '미리보기').isDisabled(), false);
  t.check('final: no sideways scrolling', (await sideways(page)) <= 0);

  await openFile(page, importedQ1);
  t.check('imported: the banner says why', await seen(page.getByText(IMPORTED_LINE)));
  await groupHead(page, '설계').click();
  t.equal('imported: 일수 cannot be changed', await field(row(page, '1-1 기구 설계'), '일수').isDisabled(), true);

  await openFile(page, costed);
  t.check('costs entered: the card shows the cost ratio', await seen(card.locator('.ph-card__facts').filter({ hasText: '원가율 15.0%' })));

  // ---- 9. 360 × 640: no sideways scrolling in any state ----------------------------------------------------
  const small = t.watch(await t.context.newPage());
  await small.setViewportSize({ width: 360, height: 640 });
  await small.goto(url);
  await small.getByRole('textbox', { name: '이름', exact: true }).fill(USER);
  await button(small, '파일로 열기').click();
  await seen(small.getByText(EMPTY_LINE));
  t.check('360: empty phone screen', (await sideways(small)) <= 0, `${await sideways(small)}px`);
  await openFile(small, crowded);
  await seen(total(small));
  t.check('360: the card with long words', (await sideways(small)) <= 0, `${await sideways(small)}px`);
  for (const name of ['설계', '제작', '시운전']) await groupHead(small, name).click();
  await small.locator('.ph-groups .ph-group').last().getByRole('button').click();
  t.check('360: every group open', (await sideways(small)) <= 0, `${await sideways(small)}px`);
  t.check('360: the lump group is one amount field', await seen(field(group(small, '시운전'), '금액 (천원)')));
  t.equal('360: the lump amount', await valueOf(field(group(small, '시운전'), '금액 (천원)')), '1,234.567');
  t.check('360: an empty group says so', await seen(small.getByText('품목이 없습니다.')));
  t.check('360: the lump group shows its amount in whole 천원', await seen(groupHead(small, '시운전').filter({ hasText: '1,235' })));
  await commit(field(group(small, '시운전'), '금액 (천원)'), '1,300');
  t.check('360: the lump amount changes the group', await seen(groupHead(small, '시운전').filter({ hasText: '1,300' })));
  await small.getByRole('button', { name: /^기본정보/ }).click();
  t.check('360: 기본정보 open', (await sideways(small)) <= 0, `${await sideways(small)}px`);
  t.equal('360: every control is at least 44 px high', (await smallTargets(small)).join(', '), '');
  await button(small, '파일 열기').click();
  const unsaved = small.getByRole('dialog', { name: '저장하지 않은 변경이 있습니다' });
  t.check('360: opening another file asks about the unsaved change', await seen(unsaved));
  t.check('360: the question fits', (await sideways(small)) <= 0, `${await sideways(small)}px`);
  t.equal('360: the buttons of the question are 44 px high', await unsaved.locator('.ui-btn').evaluateAll(
    (buttons) => buttons.filter((b) => b.getBoundingClientRect().height < 43.5).length,
  ), 0);
  await settle(small);
  await small.screenshot({ path: path.join(t.outDir, 'phone-360-unsaved.png') });
  await button(unsaved, '취소').click();
  await button(small, '미리보기').click();
  await seen(small.locator('.ph-preview .paper-page'));
  t.check('360: preview', (await sideways(small)) <= 0, `${await sideways(small)}px`);
  await button(small, '100%').click();
  await settle(small);
  t.check('360: preview at 100%', (await sideways(small)) <= 0, `${await sideways(small)}px`);
  await button(small, '닫기').click();
  await seen(small.locator('.ph-card'));
  await small.evaluate(() => window.scrollTo(0, 0));
  await t.screenshot('phone-360', small);
  const [chooser] = await Promise.all([small.waitForEvent('filechooser'), button(small, '파일 열기').click().then(async () => {
    await button(small.getByRole('dialog'), '버리기').click();
  })]);
  await chooser.setFiles({ name: workFileName(finalQ1), mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(finalQ1)) });
  t.check('360: final quote', await seen(small.getByText(FINAL_LINE)));
  t.check('360: final quote fits', (await sideways(small)) <= 0, `${await sideways(small)}px`);

  let smallCsp = [];
  try {
    smallCsp = await small.evaluate(() => window.__SS_CSP__ || []);
  } catch {
    smallCsp = [];
  }
  for (const v of smallCsp) t.problems.push(`CSP violation (360): ${v}`);
  await t.finish();
})().catch((err) => {
  process.stderr.write(`${err.stack || err}\n`);
  process.exit(1);
});
