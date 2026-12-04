// The tab 미리보기·출력: the paper view of Q1, 엑셀 받기 (file name, formulas with their cached values, the pictures,
// the draft mark, LibreOffice recalculation), the in-house cost workbook, the items table on the clipboard, the
// print (the PDF holds the two pages and nothing else), a final quote with the seal of this PC, the refusal when a
// formula disagrees with the screen, files mode, and a 150-row quote. Every company, customer, name and price here
// is invented; the seal is a generated circle.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { launch, ROOT } = require('./lib.cjs');

const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const WRITER = '작성자';
const APPROVER = '확정자';
const DIR = '견적작업';
const T = 6000;
const DRAFT_NAME = '견적서_테스트산업(주)_조립라인 컨베이어 이설 공사_261203_R0_초안.xlsx';
const FINAL_PROJECT = '포장라인 리프터 개조 공사';
const FINAL_NAME = `견적서_테스트산업(주)_${FINAL_PROJECT}_261203_R1.xlsx`;
const FINAL_DRAFT_NAME = `견적서_테스트산업(주)_${FINAL_PROJECT}_261203_R1_초안.xlsx`;
const FINAL_HERE_LINE = '확정본 R1 · 이 PC에서는 초안으로 나갑니다';
const WRITER_NOTE = "이 PC에서 만든 견적서는 '초안'으로 나갑니다(직인 없음). 정식 견적서는 확정자(확정자)가 작업 폴더를 연결한 PC에서 만듭니다.";
const FILES_NOTE = "이 PC에서 만든 견적서는 '초안'으로 나갑니다(직인 없음). 정식 견적서는 확정자가 작업 폴더를 연결한 PC에서 만듭니다.";
const DRAFT_LINE = '초안 — 파일 이름 끝에 _초안이 붙고 문서에 "초 안"이 찍힙니다';
const MISMATCH = '엑셀 수식과 화면 금액이 달라 만들지 않았습니다';
const TSV_HEAD = 'NO\t품명\t사양\t수량\t단위\t단가\t금액\t비고';

/** Page objects of a PDF made by Chromium. */
function pdfPageCount(buffer) {
  return (buffer.toString('latin1').match(/\/Type\s*\/Page(?!s)\b/g) || []).length;
}

/** Every text value of a parsed sheet. */
function textsOf(sheet) {
  return [...sheet.cells.values()].map((cell) => cell.v).filter((v) => typeof v === 'string');
}

(async () => {
  const { sampleQuote, sampleSettings } = await mod('tools/quote/tests/helpers.js');
  const { workFileName } = await mod('quote/js/core/names.js');
  const { computeTotals } = await mod('quote/js/core/calc.js');
  const { finalize, startRevision } = await mod('quote/js/core/revision.js');
  const { newItemRow } = await mod('quote/js/core/model.js');
  const { readXlsx } = await mod('quote/js/xlsx/read.js');
  const { COMPANY_PUBLIC } = await mod('quote/js/config.js');

  const t = await launch();
  const { page } = t;
  const url = `${t.base}/quote/`;
  const stubPrint = () => {
    window.print = () => {
      window.__printed = (window.__printed || 0) + 1;
    };
  };
  await page.addInitScript(stubPrint);
  await t.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: t.base });
  const dlDir = path.join(t.outDir, 'output-dl');
  fs.rmSync(dlDir, { recursive: true, force: true });
  fs.mkdirSync(dlDir, { recursive: true });

  // ---- helpers ------------------------------------------------------------------------------------------
  const seen = (locator, timeout = T) => locator.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
  const gone = (locator, timeout = T) => locator.first().waitFor({ state: 'hidden', timeout }).then(() => true, () => false);
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  const toast = (p, text) => p.locator('.ui-toast').filter({ hasText: text });
  const settle = (p = page) => p.evaluate(() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 50)); }));
  const snap = async (name, p = page) => {
    await p.mouse.move(1, 1);
    await settle(p);
    await p.screenshot({ path: path.join(t.outDir, `${name}.png`) });
  };
  const act = (name, ...args) => page.evaluate(
    ({ n, a }) => window.__SS_QUOTE_TEST__.app.actions[n](...a),
    { n: name, a: args },
  );
  const until = async (fn, timeout = T, p = page) => {
    const end = Date.now() + timeout;
    for (;;) {
      try {
        if (await fn()) return true;
      } catch {
        // not there yet
      }
      if (Date.now() > end) return false;
      await p.waitForTimeout(50);
    }
  };
  const clearToasts = async (p = page) => {
    await p.evaluate(() => document.querySelectorAll('.ui-toast__close').forEach((b) => b.click()));
    await gone(p.locator('.ui-toast'), 2000);
  };
  const textOf = async (locator) => ((await locator.first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const tab = (name, p = page) => p.getByRole('tab', { name: new RegExp(`^${name}`) });
  const frames = (p = page) => p.locator('.out-paper .paper-frame');
  const paperImages = (p = page) => p.locator('.out-paper img.paper-img');
  const lines = (p = page) => p.locator('.out-lines .out-line');
  const sealBox = (p = page) => p.getByRole('checkbox', { name: '직인 넣기', exact: true });
  const download = async (name, p = page) => {
    const file = await t.download(() => button(p, name).click(), p);
    return { ...file, book: readXlsx(new Uint8Array(file.bytes)) };
  };
  const openFromList = async (project, p = page) => {
    await p.locator('.list-entry').filter({ hasText: project }).locator('.list-item').first().click();
    return seen(p.locator('.ed-title__name').filter({ hasText: project }));
  };
  const pageTexts = async (p = page) => (await p.locator('.out-paper .paper-root').textContent()) || '';
  const sheet = (book, name) => book.sheets.find((s) => s.name === name);

  // ---- data -------------------------------------------------------------------------------------------------
  // Q1 with costs: 2-2 at 106 % (an error), 2-3 without a cost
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

  // a final R1 of another project: R0 finalized, revised (2-1 dearer), R1 finalized with a reason
  let qf = sampleQuote();
  qf.id = 'qf';
  qf.header.project = FINAL_PROJECT;
  qf = finalize(qf, computeTotals(qf), { by: APPROVER, at: '2026-12-03T02:00:00.000Z', reason: '' });
  qf = startRevision(qf, { by: APPROVER, at: '2026-12-03T03:00:00.000Z' });
  qf.groups[1].rows[0].price = 6900000;
  qf = finalize(qf, computeTotals(qf), { by: APPROVER, at: '2026-12-03T04:00:00.000Z', reason: '분리·이동 범위 변경' });
  qf.meta.savedAt = '2026-12-03T04:00:00.000Z';
  qf.meta.savedBy = APPROVER;
  const FILE_F = workFileName(qf);

  // 150 item rows in three groups
  const big = sampleQuote();
  big.id = 'big';
  big.header.project = '대형 설비 150품목 시험';
  big.groups = [1, 2, 3].map((g) => ({
    id: `bg${g}`, name: `설비 묶음 ${g}`, spec: '', remark: '', lump: false,
    rows: Array.from({ length: 50 }, (_, i) => newItemRow({
      id: `b${g}-${i + 1}`, name: `부품 ${g}-${i + 1}`, spec: `규격 ${i + 1}`, qtyMilli: 1000, unit: 'EA', price: (i + 1) * 1000,
    })),
  }));
  const FILE_BIG = workFileName(big);

  // ---- 1. Q1: the preview ------------------------------------------------------------------------------------
  await page.goto(url);
  await t.seedFile(['설정.json'], JSON.stringify(sampleSettings(), null, 1));
  await t.seedFile([DIR, FILE], `${JSON.stringify(q1, null, 1)}\n`);
  await t.seedFile([DIR, FILE_F], `${JSON.stringify(qf, null, 1)}\n`);
  await t.seedFile([DIR, FILE_BIG], `${JSON.stringify(big, null, 1)}\n`);
  await page.getByRole('textbox', { name: '이름', exact: true }).fill(WRITER);
  await button(page, '작업 폴더 연결').click();
  t.check('connecting opens the work frame', await seen(page.locator('.app-main')));
  t.check('Q1 opens', await openFromList('조립라인 컨베이어 이설 공사'));
  await tab('미리보기').click();
  t.check('the preview shows two pages', await until(async () => (await frames().count()) === 2));
  t.equal('… 견적갑 first, then 내역서', await page.locator('.out-paper .paper-page').evaluateAll(
    (els) => els.map((el) => el.getAttribute('aria-label')).join(' | '),
  ), '견적갑 1/1쪽 | 내역서 1/1쪽');
  t.check('… with the total 20,000,000', (await pageTexts()).includes('20,000,000'));
  t.check('… and the company of the settings', (await pageTexts()).includes(sampleSettings().company.address));
  t.equal('… one picture (the logo)', await paperImages().count(), 1);
  t.check('… zoomed to the width of the view', await until(async () => {
    const zoom = await page.locator('.out-paper .paper-root').evaluate((el) => Number(el.style.getPropertyValue('--paper-zoom')));
    return zoom > 0.3 && zoom < 1;
  }));
  t.equal('state: draft', await textOf(lines().nth(0)), DRAFT_LINE);
  t.equal('state: pages', await textOf(lines().nth(1)), '갑지 1쪽 · 내역서 1쪽');
  t.equal('state: no seal line on a writer\'s PC', await page.locator('.out-line', { hasText: '직인' }).count(), 0);
  t.equal('state: the file name', await textOf(page.locator('.out-line__file')), DRAFT_NAME);
  t.equal('no seal box on a writer\'s PC', await sealBox().count(), 0);
  t.check('… but the note that the documents made here are drafts', await seen(page.getByText(WRITER_NOTE)));
  const banner = page.locator('.out-banner');
  t.equal('the open error is named above the actions', await textOf(banner.locator('.ui-banner__text')),
    '오류 1건이 남아 있습니다. 점검 탭을 확인하세요.');
  t.check('the main pane does not scroll sideways', await page.locator('.ed-main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await snap('output-tab');

  await button(page, '100%').click();
  t.check('100%: the pages keep their size', await until(async () => {
    const w = await frames().first().evaluate((el) => el.getBoundingClientRect().width);
    return Math.abs(w - 794) < 1;
  }));
  t.check('… and the view scrolls sideways inside itself', await page.locator('.out-paper').evaluate((el) => el.scrollWidth > el.clientWidth));
  t.check('… while the main pane does not', await page.locator('.ed-main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await button(page, '폭 맞춤').click();
  t.check('폭 맞춤 again', await until(async () => (await frames().first().evaluate((el) => el.getBoundingClientRect().width)) < 790));

  // ---- 2. 엑셀 받기 (draft) ---------------------------------------------------------------------------------------
  const draft = await download('엑셀 받기');
  t.equal('엑셀 받기: the file name', draft.name, DRAFT_NAME);
  t.check('… said so', await seen(toast(page, '엑셀 파일을 만들었습니다')));
  t.equal('… sheets', draft.book.sheets.map((s) => s.name).join(','), '견적갑,내역서');
  const cover = sheet(draft.book, '견적갑');
  const h32 = cover && cover.cells.get('31,7');
  t.equal('… H32 is a formula', h32 && h32.f, 'ROUND(H31,-6)');
  t.equal('… with its cached value', h32 && h32.v, 20000000);
  t.check('… the cover carries the draft mark', textsOf(cover).includes('초 안'));
  t.check('… and so does the detail title', textsOf(sheet(draft.book, '내역서')).some((v) => v.includes('(초안)')));
  t.equal('… one picture, the logo, on the cover', draft.book.images.map((i) => `${i.sheet}:${i.mime}`).join(','), '견적갑:image/png');
  fs.writeFileSync(path.join(dlDir, 'draft.xlsx'), draft.bytes);
  await clearToasts();

  // ---- 3. the in-house cost workbook --------------------------------------------------------------------------
  const internal = await download('내부용 원가계산서 받기');
  t.check('내부용 원가계산서: the name', internal.name.startsWith('[내부] 원가계산서_'), internal.name);
  t.check('… ends in _초안.xlsx for a draft', internal.name.endsWith('_R0_초안.xlsx'), internal.name);
  t.check('… has the sheet 단가 근거표', internal.book.sheets.some((s) => s.name === '단가 근거표'));
  t.check('… said so', await seen(toast(page, '내부용 원가계산서를 만들었습니다')));
  fs.writeFileSync(path.join(dlDir, 'internal.xlsx'), internal.bytes);
  await clearToasts();

  // ---- 4. the items table on the clipboard ---------------------------------------------------------------------
  await button(page, '내역을 엑셀로 복사').click();
  t.check('내역을 엑셀로 복사: said so', await seen(toast(page, '내역을 복사했습니다')));
  const tsv = await page.evaluate(() => navigator.clipboard.readText());
  t.equal('… the first line is the header', tsv.split('\n')[0].replace(/\r$/, ''), TSV_HEAD);
  t.check('… and the rows follow', tsv.includes('구동부 재조립'));
  await clearToasts();

  // ---- 5. the print: only the two pages --------------------------------------------------------------------------
  const before = await page.title();
  await button(page, 'PDF 저장(인쇄)').click();
  t.check('PDF 저장: the print dialog was asked for', await until(() => page.evaluate(() => window.__printed === 1)));
  t.check('… with the page prepared for printing', await page.evaluate(() => document.documentElement.classList.contains('printing')));
  t.equal('… and the title as the PDF name', await page.title(), DRAFT_NAME.replace(/\.xlsx$/, ''));
  await page.emulateMedia({ media: 'print' });
  const stray = await page.evaluate(() => {
    const root = document.querySelector('.out-paper .paper-root');
    const out = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (!root || root.contains(el) || el.contains(root)) continue;
      const box = el.getBoundingClientRect();
      if (box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden') out.push(el.className || el.tagName);
    }
    return out.slice(0, 8);
  });
  t.equal('print: nothing but the paper is laid out', stray.join(' '), '');
  const pdf = await page.pdf({ format: 'A4', printBackground: true });
  fs.writeFileSync(path.join(t.outDir, 'output-print.pdf'), pdf);
  t.equal('print: the PDF has exactly two pages', pdfPageCount(pdf), 2);
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  t.check('after printing the page is put back', await page.evaluate(() => !document.documentElement.classList.contains('printing')));
  t.equal('… with its title', await page.title(), before);
  // Ctrl+P on the tab prepares the page the same way
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  t.check('Ctrl+P: the page is prepared too', await page.evaluate(() => document.documentElement.classList.contains('printing')));
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  t.check('… and put back', await page.evaluate(() => !document.documentElement.classList.contains('printing')));
  await clearToasts();

  // ---- 6. the banner leads to the checks -------------------------------------------------------------------
  await button(banner, '점검 탭으로').click();
  t.check('점검 탭으로 opens the checks', await seen(page.locator('.chk-tab')));
  await tab('미리보기').click();
  t.check('back on the output tab', await until(async () => (await frames().count()) === 2));

  // ---- 7. a seal on this PC; a draft keeps it off ---------------------------------------------------------------
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    ctx.strokeStyle = '#c8102e';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(80, 80, 70, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#c8102e';
    ctx.font = 'bold 40px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('시험', 80, 82);
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/png'); });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const seal = await import(new URL('js/store/seal.js', window.location.href).href);
    await seal.saveSeal({ bytes, mime: 'image/png' });
    await window.__SS_QUOTE_TEST__.app.actions.refreshSeal();
  });
  t.check('a seal on a writer\'s PC changes nothing: still the note', await seen(page.getByText(WRITER_NOTE)));
  t.equal('… and no seal box', await sealBox().count(), 0);

  // ---- 8. a final quote on a writer's PC is still made as a draft, without the seal ----------------------------
  await act('openQuote', FILE_F);
  t.check('the final quote opens', await seen(page.locator('.ed-title__name').filter({ hasText: FINAL_PROJECT })));
  await tab('미리보기').click();
  t.equal('writer: final R1, made here as a draft', await textOf(lines().nth(0)), FINAL_HERE_LINE);
  t.equal('writer: the file name keeps _초안', await textOf(page.locator('.out-line__file')), FINAL_DRAFT_NAME);
  t.check('writer: the preview has the draft mark', await until(async () => (await pageTexts()).includes('초 안')));
  t.equal('writer: … and the logo only', await paperImages().count(), 1);
  const writerFinal = await download('엑셀 받기');
  t.equal('writer: the file name', writerFinal.name, FINAL_DRAFT_NAME);
  t.equal('writer: … only the logo in the file', writerFinal.book.images.length, 1);
  t.check('writer: … and the draft mark on the cover', textsOf(sheet(writerFinal.book, '견적갑')).includes('초 안'));
  t.equal('writer: the checks do not ask for a seal', await page.evaluate(() => window.__SS_QUOTE_TEST__.app.store.get()
    .open.checks.some((c) => c.id === 'output.sealMissing')), false);
  await clearToasts();

  // ---- 8b. the approver on this PC: the seal goes in, the draft mark goes away -----------------------------------
  await page.evaluate((name) => window.__SS_QUOTE_TEST__.app.actions.setUserName(name), APPROVER);
  t.check('approver: 직인 넣기 is on by itself', await until(() => sealBox().isChecked()));
  t.check('… and can be switched', !(await sealBox().isDisabled()));
  t.equal('… the note is gone', await page.getByText(WRITER_NOTE).count(), 0);
  t.equal('state: final R1', await textOf(lines().nth(0)), '확정본 R1');
  t.equal('state: the seal is here', await textOf(lines().nth(1)), '직인: 이 PC에 등록됨');
  t.equal('state: the file name has no _초안', await textOf(page.locator('.out-line__file')), FINAL_NAME);
  t.check('the preview shows logo and seal', await until(async () => (await paperImages().count()) === 2));
  t.check('… and no draft mark', await until(async () => !(await pageTexts()).includes('초 안')));
  t.check('… but the revision block', (await pageTexts()).includes('분리·이동 범위 변경'));
  await snap('output-final');

  const final = await download('엑셀 받기');
  t.equal('final: the file name', final.name, FINAL_NAME);
  t.equal('final: two pictures, both on the cover', final.book.images.map((i) => i.sheet).join(','), '견적갑,견적갑');
  t.check('final: no draft mark on the cover', !textsOf(sheet(final.book, '견적갑')).includes('초 안'));
  t.check('final: … nor in the detail title', !textsOf(sheet(final.book, '내역서')).some((v) => v.includes('(초안)')));
  t.check('final: the revision line is in the workbook', textsOf(sheet(final.book, '견적갑')).some((v) => v.includes('분리·이동 범위 변경')));
  fs.writeFileSync(path.join(dlDir, 'final.xlsx'), final.bytes);
  await clearToasts();

  await sealBox().uncheck();
  t.check('without the seal the preview has the logo only', await until(async () => (await paperImages().count()) === 1));
  const plain = await download('엑셀 받기');
  t.equal('… and so has the file', plain.book.images.length, 1);
  await clearToasts();
  await sealBox().check();
  t.check('the seal comes back', await until(async () => (await paperImages().count()) === 2));

  // ---- 9. LibreOffice recalculates the downloads to the same values ------------------------------------------------
  if (fs.existsSync('/usr/bin/soffice') || spawnSync('which', ['soffice']).status === 0) {
    const files = ['draft.xlsx', 'final.xlsx', 'internal.xlsx'].map((name) => path.join(dlDir, name));
    const run = spawnSync('python3', ['-I', path.join(ROOT, 'tools/quote/scripts/recalc_check.py'), ...files],
      { encoding: 'utf8', timeout: 180000 });
    t.equal('LibreOffice: every cached value is what the formula gives', run.status, 0);
    if (run.status !== 0) process.stdout.write(`${run.stdout}\n${run.stderr}\n`);
  } else {
    process.stdout.write('note: soffice is not installed; the LibreOffice recalculation was skipped\n');
  }

  // ---- 10. back to the draft: the seal is off again --------------------------------------------------------------
  await act('openQuote', FILE);
  t.check('Q1 again', await seen(page.locator('.ed-title__name').filter({ hasText: '조립라인 컨베이어 이설 공사' })));
  await tab('미리보기').click();
  t.check('… 직인 넣기 is off for the draft', await until(async () => !(await sealBox().isChecked())));
  t.check('… and cannot be switched on', await sealBox().isDisabled());
  t.check('… with the hint that seals are for final quotes', await seen(page.getByText('직인은 확정본에만 들어갑니다.')));
  t.check('… and the preview has the logo only', await until(async () => (await paperImages().count()) === 1));

  // ---- 10b. Ctrl+P outside 미리보기·출력 prints a note, not the screen -------------------------------------------
  await tab('기본정보').click();
  await page.emulateMedia({ media: 'print' });
  t.check('print elsewhere: the note is printed', await page.locator('.app-print-note').isVisible());
  t.equal('… it says where to print', (await textOf(page.locator('.app-print-note'))).trim(),
    "견적서 인쇄는 '미리보기·출력' 탭의 'PDF 저장(인쇄)' 단추로 하세요.");
  t.check('… and nothing of the app', !(await page.locator('#app').isVisible()));
  await page.emulateMedia({ media: 'screen' });
  t.check('… on screen the note stays hidden', !(await page.locator('.app-print-note').isVisible()));
  t.check('… and the app is back', await page.locator('#app').isVisible());

  // ---- 11. 150 rows: more detail pages, and a quick rebuild ---------------------------------------------------
  await act('openQuote', FILE_BIG);
  t.check('the 150-row quote opens', await seen(page.locator('.ed-title__name').filter({ hasText: big.header.project })));
  await tab('미리보기').click();
  t.check('… its detail runs to three pages or more', await until(async () => (await page.locator('.out-paper .paper-page[aria-label^="내역서"]').count()) >= 3));
  t.check('… the price used below is not on the pages yet', !(await pageTexts()).includes('9,876'));
  const rebuildMs = await page.evaluate(async () => {
    const { actions } = window.__SS_QUOTE_TEST__.app;
    const root = document.querySelector('.out-paper');
    const started = performance.now();
    actions.edit({ type: 'setRow', rowId: 'b2-7', patch: { price: 9876000 } });
    return new Promise((resolve) => {
      const tick = () => {
        if (root.textContent.includes('9,876')) resolve(performance.now() - started);
        else if (performance.now() - started > 5000) resolve(-1);
        else requestAnimationFrame(tick);
      };
      tick();
    });
  });
  t.check('… an edit shows on the pages within 500 ms', rebuildMs > 0 && rebuildMs < 500, `${Math.round(rebuildMs)} ms`);
  process.stdout.write(`note: rebuild after an edit of the 150-row quote took ${Math.round(rebuildMs)} ms\n`);
  await act('undo');
  await until(async () => !(await pageTexts()).includes('9,876'));

  // ---- 12. refusal: a formula that disagrees with the screen ------------------------------------------------------
  const p2 = t.watch(await t.context.newPage());
  await p2.addInitScript(stubPrint);
  let patched = false;
  await p2.route('**/quote/js/sheet/formula-eval.js', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const body = source.replace('export function verifyWorkbook(',
      "export function verifyWorkbook() {\n  return [{ sheet: '견적갑', ref: 'H32', cached: 0, recalculated: 1 }];\n}\nfunction verifyWorkbookAsShipped(");
    patched = body !== source;
    const headers = { ...response.headers() };
    delete headers['content-length'];
    await route.fulfill({ response, body, headers });
  });
  let p2Downloads = 0;
  p2.on('download', () => { p2Downloads += 1; });
  await p2.goto(url);
  const connect = button(p2, '작업 폴더 연결');
  if (await seen(connect, 3000)) {
    const name = p2.getByRole('textbox', { name: '이름', exact: true });
    if ((await name.inputValue()) === '') await name.fill(WRITER);
    await connect.click();
  }
  t.check('refusal: the second window opens the work folder', await seen(p2.locator('.app-main')));
  t.check('refusal: verifyWorkbook was replaced', patched);
  t.check('refusal: Q1 opens', await openFromList('조립라인 컨베이어 이설 공사', p2));
  await tab('미리보기', p2).click();
  t.check('refusal: the preview is there', await until(async () => (await frames(p2).count()) === 2, T, p2));
  await button(p2, '엑셀 받기').click();
  t.check('refusal: 엑셀 받기 says why it made nothing', await seen(toast(p2, MISMATCH)));
  t.check('refusal: … and opens the checks', await seen(p2.locator('.chk-tab')));
  t.check('refusal: … where match.sheets is an error', await seen(p2.locator('.chk-sec--errors .chk-item__title', { hasText: '엑셀 수식과 화면 금액이 다릅니다' })));
  t.check('refusal: … in the checks of the quote', await p2.evaluate(() => window.__SS_QUOTE_TEST__.app.store.get().open.checks
    .some((c) => c.id === 'match.sheets' && c.level === 'error')));
  await clearToasts(p2);
  await tab('미리보기', p2).click();
  await button(p2, 'PDF 저장(인쇄)').click();
  t.check('refusal: PDF 저장 refuses too', await seen(toast(p2, MISMATCH)));
  t.check('refusal: … without printing', await p2.evaluate(() => !window.__printed && !document.documentElement.classList.contains('printing')));
  await p2.waitForTimeout(300);
  t.equal('refusal: no file was handed out', p2Downloads, 0);
  const p2Csp = await p2.evaluate(() => window.__SS_CSP__ || []).catch(() => []);
  for (const v of p2Csp) t.problems.push(`CSP violation (refusal window): ${v}`);
  await p2.close();

  // ---- 13. files mode: the public company, no seal ---------------------------------------------------------------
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
  await fp.getByRole('textbox', { name: '이름', exact: true }).fill(WRITER);
  await button(fp, '파일로 열기').click();
  const [chooser] = await Promise.all([fp.waitForEvent('filechooser'), button(fp, '파일 열기').click()]);
  await chooser.setFiles({ name: FILE, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(q1)) });
  t.check('files mode: the quote opens', await seen(fp.locator('.ed-title__name').filter({ hasText: '조립라인 컨베이어 이설 공사' })));
  await tab('미리보기', fp).click();
  t.check('files mode: the preview shows two pages', await until(async () => (await frames(fp).count()) === 2, T, fp));
  t.check('files mode: … with the public company facts', (await pageTexts(fp)).includes(COMPANY_PUBLIC.address));
  t.equal('files mode: no seal box', await sealBox(fp).count(), 0);
  t.equal('files mode: no seal line', await fp.locator('.out-line', { hasText: '직인' }).count(), 0);
  t.check('files mode: the note that the documents made here are drafts', await seen(fp.getByText(FILES_NOTE)));
  const filesDraft = await t.download(() => button(fp, '엑셀 받기').click(), fp);
  t.equal('files mode: 엑셀 받기 works', filesDraft.name, DRAFT_NAME);
  const filesInternal = await t.download(() => button(fp, '내부용 원가계산서 받기').click(), fp);
  t.check('files mode: … and so does the internal workbook', filesInternal.name.startsWith('[내부] 원가계산서_'), filesInternal.name);
  const [finalChooser] = await Promise.all([fp.waitForEvent('filechooser'), button(fp, '파일 열기').click()]);
  await finalChooser.setFiles({ name: FILE_F, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(qf)) });
  t.check('files mode: the final quote opens', await seen(fp.locator('.ed-title__name').filter({ hasText: FINAL_PROJECT })));
  await tab('미리보기', fp).click();
  t.equal('files mode: a final quote is made as a draft', await textOf(lines(fp).nth(0)), FINAL_HERE_LINE);
  const filesFinal = await t.download(() => button(fp, '엑셀 받기').click(), fp);
  t.equal('files mode: … its file name keeps _초안', filesFinal.name, FINAL_DRAFT_NAME);
  t.check('files mode: the final banner points to a PC with the work folder',
    await seen(fp.getByText('확정된 견적입니다. 고치려면 작업 폴더를 연결한 PC에서 개정을 시작하세요.')));
  t.equal('files mode: … and offers no 개정 시작', await button(fp, '개정 시작').count(), 0);
  const imported = sampleQuote();
  imported.id = 'q-imported';
  imported.meta.status = 'imported';
  imported.importInfo = { sourceName: '견적서_테스트.xlsx', importedAt: '2026-12-03T03:00:00.000Z', comparisons: [] };
  const [importedChooser] = await Promise.all([fp.waitForEvent('filechooser'), button(fp, '파일 열기').click()]);
  await importedChooser.setFiles({ name: workFileName(imported), mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(imported)) });
  t.check('files mode: an imported quote opens with its banner',
    await seen(fp.getByText('가져온 견적입니다. 고치려면 작업 폴더를 연결한 PC에서 복사해 새 견적으로 만드세요.')));
  t.equal('files mode: … and without 복사해서 새 견적', await button(fp, '복사해서 새 견적').count(), 0);
  const fpCsp = await fp.evaluate(() => window.__SS_CSP__ || []).catch(() => []);
  for (const v of fpCsp) t.problems.push(`CSP violation (files mode): ${v}`);
  await filesContext.close();

  await t.finish();
})();
