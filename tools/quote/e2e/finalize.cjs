// The checks tab (점검) and the way a quote is finalized and revised: what a writer and the approver may do, letting
// an error through with a reason, acknowledging warnings, the manual ticks, an edit that re-opens an
// acknowledgement, the finalize dialog, a save that fails after finalizing, the read-only final quote, 개정 시작,
// the change list from R1 on, the second finalize, the 改訂履歷 line of the cover, an empty quote and files mode.
// Every company, customer, name and price here is invented.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch, ROOT } = require('./lib.cjs');

const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const WRITER = '작성자';
const APPROVER = '확정자';
const DIR = '견적작업';
const T = 6000;
const STAMP = /^(확인|사유 적고 통과) · (작성자|확정자) · \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

(async () => {
  const { sampleQuote, sampleSettings } = await mod('tools/quote/tests/helpers.js');
  const { workFileName } = await mod('quote/js/core/names.js');
  const { computeTotals } = await mod('quote/js/core/calc.js');
  const { revisionLines } = await mod('quote/js/core/revision.js');
  const { buildQuoteWorkbook } = await mod('quote/js/sheet/build-quote.js');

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
  const review = (name, ...args) => page.evaluate(async ({ n, a }) => {
    const m = await import(new URL('js/ui/actions-review.js', window.location.href).href);
    return m[n](...a);
  }, { n: name, a: args });
  const quote = () => page.evaluate(() => window.__SS_QUOTE_TEST__.app.store.get().open.quote);
  const openState = () => page.evaluate(() => {
    const { open } = window.__SS_QUOTE_TEST__.app.store.get();
    return { dirty: open.dirty, status: open.quote.meta.status, rev: open.quote.meta.rev };
  });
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
  const clearToasts = async (p = page) => {
    await p.evaluate(() => document.querySelectorAll('.ui-toast__close').forEach((b) => b.click()));
    await gone(p.locator('.ui-toast'), 2000);
  };
  const textOf = async (locator) => ((await locator.first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const textIs = (locator, text) => until(async () => (await textOf(locator)) === text);
  const tab = (name, p = page) => p.getByRole('tab', { name: new RegExp(`^${name}`) });
  // (by role: getByLabel matches the label's text, which holds the hidden '*' of a required field)
  const field = (label, p = page) => p.getByRole('textbox', { name: label, exact: true });

  // the checks tab and the dialog
  const counts = (p = page) => p.locator('.chk-counts');
  const note = (p = page) => p.locator('.chk-head__note');
  const line = (sec, title, p = page) => p.locator(`.chk-sec--${sec} .chk-item`)
    .filter({ has: p.locator('.chk-item__title', { hasText: title }) });
  const manualBox = (title, p = page) => p.getByRole('checkbox', { name: title, exact: true });
  const finalizeDialog = page.getByRole('dialog', { name: '확정' });
  const editorActions = page.locator('.ed-actions');
  const statusTag = page.locator('.ed-title .ui-tag');
  const ERROR_TITLE = '2-2 구동부 재조립 — 원가율 106%';
  const DRAWING = '물량을 도면과 대조했습니까?';
  const PRINT = '인쇄 화면(PDF)에서 잘림·쪽 나눔을 확인했습니까?';
  /** Clicks 확인 on every open warning (one at a time: each click changes the list). */
  const ackAllWarnings = async () => {
    for (let i = 0; i < 12; i += 1) {
      const next = page.locator('.chk-sec--warns .chk-item').filter({ has: button(page, '확인') }).first();
      if ((await next.count()) === 0) return true;
      const title = await textOf(next.locator('.chk-item__title'));
      await button(next, '확인').click();
      await gone(line('warns', title), 2000);
    }
    return false;
  };
  const passError = async (reason) => {
    const error = line('errors', ERROR_TITLE);
    await button(error, '사유 적고 통과').click();
    await field('통과 사유', error).fill(reason);
    await button(error, '통과').click();
    return gone(line('errors', ERROR_TITLE));
  };

  // ---- data: settings with the approver 확정자, Q1 with costs (2-2 at 106 %, 2-3 without a cost) ---------------
  const q1 = sampleQuote();
  q1.meta.savedAt = '2026-12-03T01:00:00.000Z';
  q1.meta.savedBy = WRITER;
  const costs = { r1: 200000, r2: 200000, r3: 4800000, r4: 1219000 };
  for (const group of q1.groups) {
    for (const row of group.rows) {
      if (costs[row.id]) row.cost = { unitCost: costs[row.id], parts: null };
    }
  }
  const FILE = workFileName(q1);
  const fileQuote = async () => JSON.parse(Buffer.from(await t.readFile([DIR, FILE])).toString('utf8'));

  // ---- 1. the writer opens Q1 ------------------------------------------------------------------------------
  await page.goto(url);
  await t.seedFile(['설정.json'], JSON.stringify(sampleSettings(), null, 1));
  await t.seedFile([DIR, FILE], `${JSON.stringify(q1, null, 1)}\n`);
  await page.getByRole('textbox', { name: '이름', exact: true }).fill(WRITER);
  await button(page, '작업 폴더 연결').click();
  t.check('connecting opens the work frame', await seen(page.locator('.app-main')));
  await page.locator('.list-entry').filter({ hasText: '조립라인 컨베이어 이설 공사' }).locator('.list-item').click();
  t.check('Q1 opens', await seen(page.locator('.ed-title__name').filter({ hasText: '조립라인 컨베이어 이설 공사' })));
  t.check('the writer sees 검토 요청', await seen(button(editorActions, '검토 요청')));
  t.equal('… but no 확정 button', await button(editorActions, '확정').count(), 0);

  await tab('점검').click();
  t.check('the checks tab shows the counts', await textIs(counts(), '오류 1 · 경고 5 · 확인함 0 · 통과 8'));
  t.check('… and says that errors block finalizing', await textIs(note(), '오류가 남아 있으면 확정할 수 없습니다'));
  const error = line('errors', ERROR_TITLE);
  t.check('the 106 % row is an error', await seen(error));
  t.equal('… with its figures', await textOf(error.locator('.chk-item__detail')),
    '원가 3,657,000원이 견적 금액 3,450,000원보다 큽니다');
  t.check('… that only the approver may let through', await seen(error.getByText('확정자만 사유를 적어 통과시킬 수 있습니다')));
  t.equal('… so the writer has no 사유 적고 통과', await button(error, '사유 적고 통과').count(), 0);
  t.check('the warnings are listed', await seen(line('warns', '원가 미입력 1건')));
  t.check('… with the rounding', await seen(line('warns', '반올림으로 합계가 453,000원 올라갑니다')));
  t.check('… and the share of estimated prices', await seen(line('warns', '근거가 추정·가정인 품목이')));
  t.check('the manual checks are tick boxes', await seen(manualBox(DRAWING)) && await seen(manualBox(PRINT)));
  t.check('passed lines show as chips', await seen(page.locator('.chk-pass').filter({ hasText: '필수 항목 8/8' })));

  // 칸으로 이동
  await button(error, '칸으로 이동').click();
  t.check('칸으로 이동 goes to the cost tab', await until(async () => (await tab('원가·마진').getAttribute('aria-selected')) === 'true'));
  t.check('… and focuses the cost of 2-2', await until(() => page.evaluate(
    () => document.activeElement && document.activeElement.getAttribute('data-cell') === 'r4:cost')));
  await tab('점검').click();

  // the writer acknowledges a warning
  await button(line('warns', '원가 미입력 1건'), '확인').click();
  const missingAck = line('acked', '원가 미입력 1건');
  t.check('확인 moves the warning to 확인함', await seen(missingAck));
  t.check('… with who and when', STAMP.test(await textOf(missingAck.locator('.chk-item__who'))) &&
    (await textOf(missingAck.locator('.chk-item__who'))).includes(WRITER));
  t.check('… and the counts follow', await textIs(counts(), '오류 1 · 경고 4 · 확인함 1 · 통과 8'));

  // the writer cannot finalize
  await clearToasts();
  await act('showDialog', 'finalize');
  t.check('the finalize dialog refuses the writer', await seen(toast(page, '확정은 확정자(확정자)만 할 수 있습니다')));
  t.check('… and does not open', await gone(finalizeDialog));
  t.equal('finalizeQuote refuses the writer too', await review('finalizeQuote', '시험'), false);
  t.equal('… and the file stays a draft', (await fileQuote()).meta.status, 'draft');

  // ---- 2. the approver ----------------------------------------------------------------------------------------
  await clearToasts();
  await act('setUserName', APPROVER);
  t.check('the approver sees 확정', await seen(button(editorActions, '확정')));
  t.check('… and 사유 적고 통과', await seen(button(error, '사유 적고 통과')));
  await button(editorActions, '확정').click();
  t.check('확정 opens the dialog', await seen(finalizeDialog));
  t.check('… with the total', await seen(finalizeDialog.locator('.chk-fin__total').filter({ hasText: '20,000,000' })));
  t.check('… the revision it gets', await seen(finalizeDialog.locator('dd').filter({ hasText: /^R0$/ })));
  t.check('… the seal state of this PC', await seen(finalizeDialog.getByText('직인: 이 PC에 없음 — 설정에서 등록할 수 있습니다')));
  t.check('… the open blockers', await textIs(finalizeDialog.locator('.chk-fin__block-title'), '남은 오류·경고 5건'));
  t.check('… among them the 106 % row', await seen(finalizeDialog.locator('.chk-fin__list li').filter({ hasText: ERROR_TITLE })));
  t.check('… the hint', await seen(finalizeDialog.getByText('점검 탭에서 처리한 뒤 확정하세요')));
  t.check('… and a disabled confirm', await button(finalizeDialog, '확정').isDisabled());
  await snap('checks-finalize');
  await button(finalizeDialog, '점검 탭으로').click();
  t.check('점검 탭으로 closes it', await gone(finalizeDialog));

  // let the error through with a reason
  await button(error, '사유 적고 통과').click();
  const reasonBox = field('통과 사유', error);
  t.check('사유 적고 통과 opens a reason field', await seen(reasonBox));
  await snap('checks-tab');
  await page.keyboard.press('Escape');
  t.check('Escape in the empty field closes the form', await gone(reasonBox));
  await button(error, '사유 적고 통과').click();
  t.check('… and it opens again', await seen(reasonBox));
  await button(error, '통과').click();
  t.check('an empty reason is refused', await seen(error.locator('.ui-field__error').filter({ hasText: '사유를 적으세요' })));
  t.check('… and the error stays open', await error.isVisible());
  await reasonBox.fill('고객 사양 확정 뒤 단가를 다시 협의하기로 함');
  await button(error, '통과').click();
  t.check('with a reason the error leaves the errors', await gone(line('errors', ERROR_TITLE)));
  const errorAck = line('acked', ERROR_TITLE);
  t.check('… and is listed under 확인함', await seen(errorAck));
  t.equal('… with the reason', await textOf(errorAck.locator('.chk-item__reason')), '사유: 고객 사양 확정 뒤 단가를 다시 협의하기로 함');
  t.check('… and who let it through', STAMP.test(await textOf(errorAck.locator('.chk-item__who'))) &&
    (await textOf(errorAck.locator('.chk-item__who'))).startsWith(`사유 적고 통과 · ${APPROVER}`));

  // the warnings and the manual checks
  t.check('확인 on each warning', await ackAllWarnings());
  t.check('… leaves no warning in the list', await gone(page.locator('.chk-sec--warns')));
  await manualBox(DRAWING).check();
  await manualBox(PRINT).check();
  t.check('both manual checks ticked', await until(async () => {
    const q = await quote();
    return q.manualChecks.drawingQty?.by === APPROVER && q.manualChecks.printCheck?.by === APPROVER;
  }));
  t.check('… with who and when beside them', await seen(page.locator('.chk-sec--manual .chk-item__who').filter({ hasText: APPROVER })));
  t.check('nothing is left open', await textIs(counts(), '오류 0 · 경고 0 · 확인함 6 · 통과 8'));
  t.check('… and the tab says so', await textIs(note(), '남은 오류·경고가 없습니다. 확정할 수 있습니다.'));

  // an edit that changes the numbers of an acknowledged warning re-opens it
  await act('edit', { type: 'setRow', rowId: 'r3', patch: { price: 6450000 } });
  t.check('a price change re-opens the rounding warning (new figures, new key)',
    await seen(line('warns', '반올림으로 합계가 398,000원 올라갑니다')));
  await act('undo');
  t.check('undo brings back its acknowledgement', await textIs(counts(), '오류 0 · 경고 0 · 확인함 6 · 통과 8'));

  // ---- 3. finalize: the save fails first ---------------------------------------------------------------------
  await clearToasts();
  await page.evaluate(() => {
    const proto = FileSystemFileHandle.prototype;
    window.__realCreateWritable = proto.createWritable;
    proto.createWritable = async function locked() {
      throw new DOMException('locked', 'NoModificationAllowedError');
    };
  });
  await button(editorActions, '확정').click();
  t.check('the dialog has no blockers now', await seen(finalizeDialog) && (await finalizeDialog.locator('.chk-fin__block').count()) === 0);
  t.check('… and its confirm is enabled', !(await button(finalizeDialog, '확정').isDisabled()));
  t.check('… the reason is optional for R0', await seen(finalizeDialog.getByText('첫 제출본(R0)은 비워 두어도 됩니다.')));
  await field('변경 사유', finalizeDialog).fill('최초 제출');
  await button(finalizeDialog, '확정').click();
  t.check('the dialog closes', await gone(finalizeDialog));
  const resave = toast(page, '확정한 내용을 아직 저장하지 못했습니다. 다시 저장하세요.');
  t.check('a failed save is said, with 다시 저장', await seen(resave) && await seen(button(resave, '다시 저장')));
  t.check('… together with the store\'s reason', (await page.locator('.ui-toast--error').count()) >= 2);
  t.check('… the quote is final in the editor but unsaved', await until(async () => {
    const s = await openState();
    return s.status === 'final' && s.dirty === true;
  }));
  t.check('… the title says so', await seen(page.locator('.ed-title__dirty')));
  t.equal('… and the file is still a draft', (await fileQuote()).meta.status, 'draft');
  await page.evaluate(() => {
    FileSystemFileHandle.prototype.createWritable = window.__realCreateWritable;
  });
  await button(resave, '다시 저장').click();
  t.check('다시 저장 saves it: R0으로 확정했습니다', await seen(toast(page, 'R0으로 확정했습니다')));
  const r0 = await fileQuote();
  t.equal('the file is final', r0.meta.status, 'final');
  t.equal('… with one revision record', r0.revisions.length, 1);
  t.equal('… R0 with the total, the approver and the reason',
    JSON.stringify([r0.revisions[0].rev, r0.revisions[0].total, r0.revisions[0].finalizedBy, r0.revisions[0].reason]),
    JSON.stringify([0, 20000000, APPROVER, '최초 제출']));
  t.equal('… and the snapshot of what was submitted', r0.revisions[0].snapshot.groups[1].rows[0].price, 6400000);
  t.check('the status tag reads 확정', await textIs(statusTag, '확정'));
  t.equal('… nothing is unsaved', (await openState()).dirty, false);

  // ---- 4. the final quote is read-only --------------------------------------------------------------------------
  await clearToasts();
  await act('edit', { type: 'setRow', rowId: 'r3', patch: { price: 1 } });
  t.check('an edit is refused', await seen(toast(page, '확정된 견적은 고칠 수 없습니다. 개정을 시작하세요.')));
  t.equal('… and changes nothing', (await quote()).groups[1].rows[0].price, 6400000);
  t.check('the tab says it is read-only', await textIs(note(), '확정된 견적입니다. 점검 내용은 볼 수만 있습니다.'));
  t.equal('… no 확인, 취소 or 사유 buttons', await page.locator('.chk-tab').getByRole('button', { name: /^(확인|취소|사유 적고 통과)$/ }).count(), 0);
  t.check('… the manual boxes are disabled', await manualBox(DRAWING).isDisabled());
  t.check('… and the missing seal of a final quote is a warning', await seen(line('warns', '확정본인데 이 PC에 직인이 없습니다')));
  await clearToasts();
  await act('showDialog', 'finalize');
  t.check('finalizing again is refused', await seen(toast(page, '이미 확정된 견적입니다.')));
  await tab('내역').click();
  const cells = await page.evaluate(() => {
    const all = [...document.querySelectorAll('.grid-table [data-col]')];
    return { all: all.length, enabled: all.filter((el) => !el.disabled).length };
  });
  t.check('the grid inputs are disabled', cells.all > 0 && cells.enabled === 0, JSON.stringify(cells));

  // ---- 5. 개정 시작 -------------------------------------------------------------------------------------------------
  await clearToasts();
  await button(editorActions, '개정 시작').click();
  t.check('개정 시작 says so', await seen(toast(page, '개정 R1 작성을 시작했습니다')));
  t.check('… the title shows R1', await seen(page.locator('.ed-title__meta').filter({ hasText: 'R1' })));
  t.check('… the status is 작성중', await textIs(statusTag, '작성중'));
  const started = await quote();
  t.equal('… the acknowledgements are cleared', Object.keys(started.acks).length, 0);
  t.equal('… and the manual ticks too', JSON.stringify(started.manualChecks), JSON.stringify({ drawingQty: null, printCheck: null }));
  const r1Draft = await fileQuote();
  t.equal('… and it is saved as a draft R1 that keeps R0', JSON.stringify([r1Draft.meta.status, r1Draft.meta.rev, r1Draft.revisions.length]),
    JSON.stringify(['draft', 1, 1]));

  // a price change shows in the change list
  await act('edit', { type: 'setRow', rowId: 'r3', patch: { price: 7400000 } });
  await tab('점검').click();
  const diff = page.locator('.chk-diff');
  t.check('직전 제출본 대비 변경 is shown', await seen(diff));
  const diffRow = diff.locator('tbody tr').filter({ hasText: '분리·이동' });
  t.equal('… with the row', await textOf(diffRow.locator('th')), '제작 › 분리·이동');
  t.equal('… before and after', JSON.stringify(await diffRow.locator('td').allTextContents()),
    JSON.stringify(['단가 6,400,000', '단가 7,400,000', '+1,000,000']));
  t.equal('… and the total line', await textOf(diff.locator('.chk-diff__total')),
    '合計金額 20,000,000 → 21,000,000원 · 증감 +1,000,000원');
  t.equal('… the info line of the same change is not listed twice', await page.locator('.chk-sec--infos').count(), 0);
  t.check('the errors are open again', await seen(line('errors', ERROR_TITLE)));
  await snap('checks-tab-r1');

  // pass everything again; 취소 re-opens an acknowledgement
  t.check('the error passes with a reason again', await passError('고객 요청 범위 변경으로 단가 재협의 예정'));
  t.check('the warnings are acknowledged again', await ackAllWarnings());
  const missingAgain = line('acked', '원가 미입력 1건');
  await button(missingAgain, '취소').click();
  t.check('취소 on an acknowledgement re-opens the warning', await seen(line('warns', '원가 미입력 1건')));
  t.check('… and takes it out of 확인함', await gone(missingAgain));
  t.check('… acknowledged again', await ackAllWarnings());
  await manualBox(DRAWING).check();
  await manualBox(PRINT).check();
  t.check('R1 has nothing open', await textIs(counts(), '오류 0 · 경고 0 · 확인함 6 · 통과 8'));

  // finalize R1: a reason is required
  await clearToasts();
  t.equal('finalizeQuote without a reason is refused from R1', await review('finalizeQuote', '  '), false);
  t.check('… with the reason why', await seen(toast(page, '개정본은 변경 사유를 적어야 확정할 수 있습니다.')));
  await button(editorActions, '확정').click();
  t.check('the dialog shows R1 and its predecessor', await seen(finalizeDialog.locator('dd').filter({ hasText: 'R1 (직전 제출본 R0)' })));
  t.check('… the change against R0', await textIs(finalizeDialog.locator('.chk-fin__diff'), '직전 제출본 대비 1곳 변경 · 合計金額 증감 +1,000,000원'));
  t.check('… the new total', await seen(finalizeDialog.locator('.chk-fin__total').filter({ hasText: '21,000,000' })));
  await button(finalizeDialog, '확정').click();
  t.check('… refuses an empty reason', await seen(finalizeDialog.locator('.ui-field__error').filter({ hasText: '개정본은 변경 사유를 적어야 확정할 수 있습니다' })));
  t.equal('… and finalizes nothing', (await openState()).status, 'draft');
  await field('변경 사유', finalizeDialog).fill('고객 요청으로 이송 범위 변경');
  await snap('checks-finalize-r1');
  await button(finalizeDialog, '확정').click();
  t.check('with a reason R1 is finalized: R1로 확정했습니다', await seen(toast(page, 'R1로 확정했습니다')));
  const r1 = await fileQuote();
  t.equal('the saved file has two revision records', r1.revisions.length, 2);
  t.equal('… R1 with its total and reason', JSON.stringify([r1.revisions[1].rev, r1.revisions[1].total, r1.revisions[1].reason]),
    JSON.stringify([1, 21000000, '고객 요청으로 이송 범위 변경']));
  t.equal('… and it is final', r1.meta.status, 'final');

  // the cover of the R1 workbook carries the revision line
  const lines = revisionLines(r1);
  t.check('revisionLines has the R1 line', lines.length === 1 && /^R1 · \d{4}-\d{2}-\d{2} · 고객 요청으로 이송 범위 변경 · 증감 \+1,000,000원$/.test(lines[0]),
    JSON.stringify(lines));
  const workbook = JSON.stringify(buildQuoteWorkbook(r1, computeTotals(r1), {
    company: sampleSettings().company, revisionLines: lines, now: '2026-12-03T00:00:00.000Z',
  }));
  t.check('… which the cover prints under 改  訂  履  歷', workbook.includes('改  訂  履  歷') && workbook.includes(lines[0]));

  // ---- 6. an empty quote cannot be passed with a reason ------------------------------------------------------------
  await clearToasts();
  await button(page, '+ 새 견적').click();
  t.check('a new quote opens', await seen(page.locator('.ed-title__name').filter({ hasText: '새 견적' })));
  await tab('점검').click();
  const empty = line('errors', '내역이 비어 있습니다');
  t.check('the empty quote is an error', await seen(empty));
  t.check('… that must be fixed', await seen(empty.getByText('고쳐야 확정할 수 있습니다')));
  t.equal('… and cannot be passed with a reason, even by the approver', await button(empty, '사유 적고 통과').count(), 0);
  t.equal('… nor acknowledged', await button(empty, '확인').count(), 0);

  // ---- 7. files mode: the tab works, finalizing is not offered ---------------------------------------------------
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
  await fp.getByRole('textbox', { name: '이름', exact: true }).fill(APPROVER);
  await button(fp, '파일로 열기').click();
  const [chooser] = await Promise.all([fp.waitForEvent('filechooser'), button(fp, '파일 열기').click()]);
  await chooser.setFiles({ name: FILE, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(q1)) });
  t.check('files mode: the quote opens', await seen(fp.locator('.ed-title__name').filter({ hasText: '조립라인 컨베이어 이설 공사' })));
  t.equal('files mode: no 확정 button', await button(fp.locator('.ed-actions'), '확정').count(), 0);
  await tab('점검', fp).click();
  t.check('files mode: the checks tab works', await seen(line('errors', ERROR_TITLE, fp)));
  t.check('files mode: … the error cannot be passed here', await seen(line('errors', ERROR_TITLE, fp).getByText('확정자만 사유를 적어 통과시킬 수 있습니다')));
  t.check('files mode: … the skipped checks are named', await seen(line('infos', '작업 폴더 없이 열어 원가율 기준·내부 용어 점검은 빠졌습니다', fp)));
  await button(line('warns', '원가 미입력 1건', fp), '확인').click();
  t.check('files mode: … 확인 works', await seen(line('acked', '원가 미입력 1건', fp)));
  t.check('files mode: … and the tab says finalizing is done in the work folder',
    await textIs(note(fp), '남은 오류·경고를 처리하세요. 확정은 작업 폴더에서만 합니다.'));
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
